import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, RotateCcw } from 'lucide-react';
import type { PlanRow, ProductCatalogEntry } from '../types/plan';
import {
  computeDashboardMetrics,
  DEFAULT_DASHBOARD_FILTERS,
  formatPtBrLiters,
  formatPtBrNumber,
  formatPtBrPercent,
  getDashboardFilterOptions,
  getTodayIsoLocal,
  type DashboardFilters,
  type DashboardMode,
  type EvolutionGranularity,
  type ImpactMetricMode,
  type ImpactRankingItem,
  type ReleaseBucketId,
  type VolumeToProduceItem,
} from '../utils/productionDashboardLogic';
import {
  computeProductionProgressReport,
  type AnnualProjectionStoreByYear,
  type AnnualProjectionYearStore,
} from '../utils/productionProgressLogic';
import {
  loadLocalAnnualProjections,
  saveLocalAnnualProjections,
  saveWorkspaceAnnualProjection,
  subscribeWorkspaceAnnualProjections,
} from '../services/annualProjectionRepository';
import { ProductionEvolutionChart } from './ProductionEvolutionChart';
import { QualityImpactsModal } from './QualityImpactsModal';
import { ProductionProgressView } from './ProductionProgressView';
import { AnnualProjectionModal } from './AnnualProjectionModal';

type DashboardViewTab = DashboardMode | 'AVANCO';

interface ProductionDashboardProps {
  rows: PlanRow[];
  products: ProductCatalogEntry[];
  lastSyncedAtMs: number | null;
  loading?: boolean;
  userUid?: string | null;
  userEmail?: string | null;
  canEditProjections?: boolean;
}

function formatUpdatedTimestamp(lastSyncedAtMs: number | null, rows: PlanRow[]): string {
  let latestMs = lastSyncedAtMs ?? 0;
  for (const row of rows) {
    if (typeof row.updatedAtMs === 'number' && row.updatedAtMs > latestMs) {
      latestMs = row.updatedAtMs;
    }
  }
  const dt = latestMs > 0 ? new Date(latestMs) : new Date();
  const dd = String(dt.getDate()).padStart(2, '0');
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const yyyy = dt.getFullYear();
  const hh = String(dt.getHours()).padStart(2, '0');
  const min = String(dt.getMinutes()).padStart(2, '0');
  return `Atualizado em ${dd}/${mm}/${yyyy} às ${hh}:${min}`;
}

function sortImpactRanking(
  items: ImpactRankingItem[],
  metricMode: ImpactMetricMode,
): ImpactRankingItem[] {
  return [...items].sort((a, b) => {
    if (metricMode === 'liters') {
      if (b.liters !== a.liters) return b.liters - a.liters;
      if (b.occurrences !== a.occurrences) return b.occurrences - a.occurrences;
    } else {
      if (b.occurrences !== a.occurrences) return b.occurrences - a.occurrences;
      if (b.liters !== a.liters) return b.liters - a.liters;
    }
    return a.label.localeCompare(b.label, 'pt-BR');
  });
}

const BUCKET_STYLES: Record<
  ReleaseBucketId,
  { badgeClass: string; rowBgClass: string; emptyClass: string }
> = {
  today: {
    badgeClass: 'bg-[#DBEAFE] text-[#1D4ED8]',
    rowBgClass: 'bg-[#EFF6FF]',
    emptyClass: 'bg-[#EFF6FF]/50 text-[#64748B]',
  },
  tomorrow: {
    badgeClass: 'bg-[#FEF3C7] text-[#B45309]',
    rowBgClass: 'bg-[#FEF3C7]/45',
    emptyClass: 'bg-[#FEF9C3]/35 text-[#64748B]',
  },
  next5: {
    badgeClass: 'bg-[#E2E8F0] text-[#334155]',
    rowBgClass: 'bg-[#F1F5F9]',
    emptyClass: 'bg-[#F8FAFC] text-[#64748B]',
  },
};

export function ProductionDashboard({
  rows,
  products,
  lastSyncedAtMs,
  loading = false,
  userUid = null,
  userEmail = null,
  canEditProjections = false,
}: ProductionDashboardProps) {
  const [viewTab, setViewTab] = useState<DashboardViewTab>('PI');
  const mode: DashboardMode = viewTab === 'PA' ? 'PA' : 'PI';
  const isAvancoTab = viewTab === 'AVANCO';

  const [filters, setFilters] = useState<DashboardFilters>(DEFAULT_DASHBOARD_FILTERS);
  const [granularity, setGranularity] = useState<EvolutionGranularity>('acumulado');
  const [impactMetric, setImpactMetric] = useState<ImpactMetricMode>('liters');
  const [hoveredVpItem, setHoveredVpItem] = useState<VolumeToProduceItem | null>(null);
  const [impactsModalState, setImpactsModalState] = useState<{
    open: boolean;
    category: string;
    tank: string;
  }>({ open: false, category: '', tank: '' });

  // Annual projection persistence (Firestore shared collection + localStorage mirror)
  const [projectionStoreByYear, setProjectionStoreByYear] = useState<AnnualProjectionStoreByYear>(
    () => loadLocalAnnualProjections(),
  );
  const [progressCutoffOverride, setProgressCutoffOverride] = useState<number | null>(null);
  const [projectionModalOpen, setProjectionModalOpen] = useState(false);
  const [savingProjection, setSavingProjection] = useState(false);

  useEffect(() => {
    if (!userUid) return;
    const unsubscribe = subscribeWorkspaceAnnualProjections(
      (cloudStore) => {
        setProjectionStoreByYear((prev) => {
          const merged = { ...prev, ...cloudStore };
          saveLocalAnnualProjections(merged);
          return merged;
        });
      },
      () => {
        // Keep local cache gracefully if Firestore subscription encounters a transient error
      },
    );
    return () => unsubscribe();
  }, [userUid]);

  const todayIso = useMemo(() => getTodayIsoLocal(), []);
  const currentSystemYear = todayIso.slice(0, 4);

  const filterOptions = useMemo(() => {
    if (!isAvancoTab) {
      return getDashboardFilterOptions(rows, products, mode);
    }
    const piOpts = getDashboardFilterOptions(rows, products, 'PI');
    const paOpts = getDashboardFilterOptions(rows, products, 'PA');
    const yearsSet = new Set<string>([
      currentSystemYear,
      ...piOpts.years,
      ...paOpts.years,
      ...Object.keys(projectionStoreByYear),
    ]);
    const productsSet = new Set<string>([...piOpts.products, ...paOpts.products]);
    const marketsSet = new Set<string>([...piOpts.markets, ...paOpts.markets]);
    return {
      years: Array.from(yearsSet).sort().reverse(),
      months: piOpts.months,
      weeks: piOpts.weeks,
      products: Array.from(productsSet).sort((a, b) => a.localeCompare(b, 'pt-BR')),
      markets: Array.from(marketsSet).sort((a, b) => a.localeCompare(b, 'pt-BR')),
    };
  }, [rows, products, mode, isAvancoTab, currentSystemYear, projectionStoreByYear]);

  const metrics = useMemo(
    () => computeDashboardMetrics(rows, products, mode, filters, todayIso),
    [rows, products, mode, filters, todayIso],
  );

  const targetProgressYear = filters.year || currentSystemYear;
  const activeYearProjection = projectionStoreByYear[targetProgressYear] ?? null;

  const progressReport = useMemo(
    () =>
      computeProductionProgressReport({
        rows,
        products,
        filters: {
          year: filters.year,
          product: filters.product,
          market: filters.market,
        },
        projectionStore: activeYearProjection,
        cutoffMonthIndex: progressCutoffOverride,
        referenceDateIso: todayIso,
      }),
    [
      rows,
      products,
      filters.year,
      filters.product,
      filters.market,
      activeYearProjection,
      progressCutoffOverride,
      todayIso,
    ],
  );

  const updatedLabel = useMemo(
    () => formatUpdatedTimestamp(lastSyncedAtMs, rows),
    [lastSyncedAtMs, rows],
  );

  const activeFilterCount = useMemo(
    () =>
      (isAvancoTab
        ? [filters.year, filters.product, filters.market]
        : [filters.year, filters.month, filters.week, filters.product, filters.market]
      ).filter(Boolean).length,
    [filters, isAvancoTab],
  );

  const {
    kpis,
    dailyEvolution,
    annualEvolution,
    productComparison,
    volumeToProduce,
    principalImpacts,
    upcomingReleases,
  } = metrics;

  const maxProductVal = useMemo(() => {
    let max = 1;
    for (const item of productComparison) {
      if (item.planejado > max) max = item.planejado;
      if (item.realizado > max) max = item.realizado;
    }
    return max;
  }, [productComparison]);

  const vpMaxVal = useMemo(() => {
    if (volumeToProduce.items.length === 0) return 1;
    return Math.max(...volumeToProduce.items.map((i) => i.totalAProduzir), 1);
  }, [volumeToProduce.items]);

  const rankedLossTypes = useMemo(
    () => sortImpactRanking(principalImpacts.lossTypes, impactMetric).slice(0, 5),
    [principalImpacts.lossTypes, impactMetric],
  );

  const rankedTanks = useMemo(
    () => sortImpactRanking(principalImpacts.contaminatedTanks, impactMetric).slice(0, 6),
    [principalImpacts.contaminatedTanks, impactMetric],
  );

  const maxLossVal = useMemo(() => {
    if (rankedLossTypes.length === 0) return 1;
    return Math.max(
      ...rankedLossTypes.map((i) => (impactMetric === 'liters' ? i.liters : i.occurrences)),
      1,
    );
  }, [rankedLossTypes, impactMetric]);

  const maxTankVal = useMemo(() => {
    if (rankedTanks.length === 0) return 1;
    return Math.max(
      ...rankedTanks.map((i) => (impactMetric === 'liters' ? i.liters : i.occurrences)),
      1,
    );
  }, [rankedTanks, impactMetric]);

  const handleViewTabChange = (nextTab: DashboardViewTab) => {
    setViewTab(nextTab);
    if (nextTab === 'PI' || nextTab === 'PA') {
      setFilters((prev) => ({ ...prev, week: '' }));
    }
  };

  const handleSaveAnnualProjection = async (nextYearStore: AnnualProjectionYearStore) => {
    setSavingProjection(true);
    try {
      setProjectionStoreByYear((prev) => {
        const updated = { ...prev, [nextYearStore.year]: nextYearStore };
        saveLocalAnnualProjections(updated);
        return updated;
      });
      if (canEditProjections && userUid && userEmail) {
        await saveWorkspaceAnnualProjection(userUid, userEmail, nextYearStore);
      }
    } finally {
      setSavingProjection(false);
    }
  };

  const openImpactsModal = (category = '', tank = '') => {
    setImpactsModalState({ open: true, category, tank });
  };

  if (loading && rows.length === 0) {
    return (
      <div className="flex-1 overflow-y-auto bg-[#F1F5F9]">
        <div className="max-w-[1380px] mx-auto px-4 sm:px-6 py-5 space-y-4">
          <div className="h-9 w-72 bg-slate-200 rounded-lg animate-pulse" />
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-10 bg-white border border-slate-200 rounded-[10px] animate-pulse" />
            ))}
          </div>
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="flex-1 overflow-y-auto bg-[#F1F5F9] text-[#0F172A] tabular-nums"
      data-testid="production-dashboard"
    >
      <div className="max-w-[1380px] mx-auto px-4 sm:px-6 py-5 pb-9">
        {/* Subheader */}
        <section className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex flex-wrap items-baseline gap-3">
            <h2 className="font-display text-[22px] font-bold tracking-[-0.4px] text-[#0F172A] leading-tight">
              Acompanhamento da Produção
            </h2>
            <span className="text-xs text-[#64748B]" data-testid="dashboard-updated-at">
              {updatedLabel}
            </span>
          </div>

          <div
            className="inline-flex bg-[#E2E8F0] p-[3px] rounded-[10px] gap-0.5 flex-wrap"
            role="tablist"
            aria-label="Modo de acompanhamento"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewTab === 'PI'}
              data-testid="dashboard-mode-pi"
              onClick={() => handleViewTabChange('PI')}
              className={`px-4 sm:px-5 py-[7px] rounded-[8px] text-[13px] font-semibold transition-all cursor-pointer whitespace-nowrap ${
                viewTab === 'PI'
                  ? 'bg-[#0070F3] text-white shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              PI (Intermediário)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewTab === 'PA'}
              data-testid="dashboard-mode-pa"
              onClick={() => handleViewTabChange('PA')}
              className={`px-4 sm:px-5 py-[7px] rounded-[8px] text-[13px] font-semibold transition-all cursor-pointer whitespace-nowrap ${
                viewTab === 'PA'
                  ? 'bg-[#0070F3] text-white shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              PA (Acabado)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewTab === 'AVANCO'}
              data-testid="dashboard-mode-avanco"
              onClick={() => handleViewTabChange('AVANCO')}
              className={`px-4 sm:px-5 py-[7px] rounded-[8px] text-[13px] font-semibold transition-all cursor-pointer whitespace-nowrap ${
                viewTab === 'AVANCO'
                  ? 'bg-[#0070F3] text-white shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              Avanço (PI e PA)
            </button>
          </div>
        </section>

        {/* Filter Bar */}
        <section
          className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mb-[18px]"
          aria-label="Filtros do dashboard"
        >
          {/* Ano */}
          <label className="relative bg-white border border-[#E2E8F0] rounded-[10px] px-3 py-2 flex items-center justify-between gap-2 text-[13px] hover:border-slate-300 transition-colors">
            <span className="text-xs text-[#64748B] shrink-0">Ano</span>
            <div className="relative flex items-center min-w-0">
              <select
                aria-label="Filtrar por Ano"
                value={filters.year}
                onChange={(e) => {
                  setFilters((f) => ({ ...f, year: e.target.value }));
                  if (isAvancoTab) setProgressCutoffOverride(null);
                }}
                className="appearance-none bg-transparent pr-5 text-right font-semibold text-[#0F172A] focus:outline-none cursor-pointer truncate max-w-[140px]"
              >
                <option value="">Todos</option>
                {filterOptions.years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-[#64748B] pointer-events-none absolute right-0" />
            </div>
          </label>

          {/* Mês (em Avanço, sincronizado com o seletor de Corte interno) */}
          <label className="relative bg-white border border-[#E2E8F0] rounded-[10px] px-3 py-2 flex items-center justify-between gap-2 text-[13px] hover:border-slate-300 transition-colors">
            <span className="text-xs text-[#64748B] shrink-0">
              {isAvancoTab ? 'Corte (Mês)' : 'Mês'}
            </span>
            <div className="relative flex items-center min-w-0">
              <select
                aria-label={isAvancoTab ? 'Sincronizar mês de corte' : 'Filtrar por Mês'}
                value={
                  isAvancoTab
                    ? String(progressReport.cutoffMonthIndex + 1).padStart(2, '0')
                    : filters.month
                }
                onChange={(e) => {
                  const val = e.target.value;
                  if (isAvancoTab) {
                    setProgressCutoffOverride(val ? Number(val) - 1 : null);
                  } else {
                    setFilters((f) => ({ ...f, month: val }));
                  }
                }}
                className="appearance-none bg-transparent pr-5 text-right font-semibold text-[#0F172A] focus:outline-none cursor-pointer truncate max-w-[140px]"
              >
                {!isAvancoTab && <option value="">Todos</option>}
                {filterOptions.months.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-[#64748B] pointer-events-none absolute right-0" />
            </div>
          </label>

          {/* Semana (desabilitada na visão anual Jan-Dez de Avanço) */}
          <label
            title={
              isAvancoTab
                ? 'A visão de Avanço é anual (Jan–Dez) controlada pelo seletor de Corte.'
                : undefined
            }
            className={`relative bg-white border border-[#E2E8F0] rounded-[10px] px-3 py-2 flex items-center justify-between gap-2 text-[13px] transition-colors ${
              isAvancoTab
                ? 'opacity-50 bg-slate-50 cursor-not-allowed'
                : 'hover:border-slate-300'
            }`}
          >
            <span className="text-xs text-[#64748B] shrink-0">Semana</span>
            <div className="relative flex items-center min-w-0">
              <select
                aria-label="Filtrar por Semana"
                disabled={isAvancoTab}
                value={isAvancoTab ? '' : filters.week}
                onChange={(e) => setFilters((f) => ({ ...f, week: e.target.value }))}
                className={`appearance-none bg-transparent pr-5 text-right font-semibold text-[#0F172A] focus:outline-none truncate max-w-[140px] ${
                  isAvancoTab ? 'cursor-not-allowed text-slate-400' : 'cursor-pointer'
                }`}
              >
                <option value="">{isAvancoTab ? 'Anual' : 'Todas'}</option>
                {filterOptions.weeks.map((w) => (
                  <option key={w} value={w}>
                    {w}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-[#64748B] pointer-events-none absolute right-0" />
            </div>
          </label>

          {/* Produto */}
          <label className="relative bg-white border border-[#E2E8F0] rounded-[10px] px-3 py-2 flex items-center justify-between gap-2 text-[13px] hover:border-slate-300 transition-colors">
            <span className="text-xs text-[#64748B] shrink-0">Produto</span>
            <div className="relative flex items-center min-w-0 flex-1 justify-end">
              <select
                aria-label="Filtrar por Produto"
                value={filters.product}
                onChange={(e) => setFilters((f) => ({ ...f, product: e.target.value }))}
                className="appearance-none bg-transparent pr-5 text-right font-semibold text-[#0F172A] focus:outline-none cursor-pointer truncate max-w-[165px]"
              >
                <option value="">Todos</option>
                {filterOptions.products.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-[#64748B] pointer-events-none absolute right-0" />
            </div>
          </label>

          {/* Mercado */}
          <label className="relative bg-white border border-[#E2E8F0] rounded-[10px] px-3 py-2 flex items-center justify-between gap-2 text-[13px] hover:border-slate-300 transition-colors">
            <span className="text-xs text-[#64748B] shrink-0">Mercado</span>
            <div className="relative flex items-center min-w-0 flex-1 justify-end">
              <select
                aria-label="Filtrar por Mercado"
                value={filters.market}
                onChange={(e) => setFilters((f) => ({ ...f, market: e.target.value }))}
                className="appearance-none bg-transparent pr-5 text-right font-semibold text-[#0F172A] focus:outline-none cursor-pointer truncate max-w-[155px]"
              >
                <option value="">Todos</option>
                {filterOptions.markets.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-[#64748B] pointer-events-none absolute right-0" />
            </div>
          </label>
        </section>

        {activeFilterCount > 0 && (
          <div className="flex items-center justify-end -mt-2 mb-3">
            <button
              type="button"
              onClick={() => {
                setFilters(DEFAULT_DASHBOARD_FILTERS);
                setProgressCutoffOverride(null);
              }}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0070F3] hover:text-blue-700 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              Limpar {activeFilterCount} filtro(s) ativo(s)
            </button>
          </div>
        )}

        {isAvancoTab ? (
          <ProductionProgressView
            report={progressReport}
            onChangeCutoffMonth={(mIdx) => setProgressCutoffOverride(mIdx)}
            onOpenProjectionModal={() => setProjectionModalOpen(true)}
          />
        ) : (
          <>
        {/* Top Row — 5 Uniform KPI Cards */}
        <section
          className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3 mb-4"
          aria-label="Indicadores principais de produção"
        >
          {/* 1. Planejado */}
          <article className="relative bg-white border border-[#E2E8F0] rounded-xl px-4 py-3.5 overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <span className="absolute top-0 left-0 right-0 h-[3px] bg-[#0070F3]" aria-hidden="true" />
            <div className="flex items-center justify-between mb-2">
              <span className="text-[12.5px] font-semibold text-[#475569]">Planejado</span>
              <span className="w-2 h-2 rounded-full bg-[#0070F3]" aria-hidden="true" />
            </div>
            <div
              className="text-[24px] font-bold tracking-[-0.5px] text-[#0F172A] leading-tight"
              data-testid="kpi-planejado"
            >
              {formatPtBrNumber(kpis.planejado)}
            </div>
            <div className="text-xs text-[#64748B] mt-1 flex items-center justify-between gap-1.5">
              <span>doses</span>
              {kpis.demanda > 0 && (
                <span className="truncate text-[11px]">
                  Demanda: {formatPtBrNumber(kpis.demanda)}
                </span>
              )}
            </div>
          </article>

          {/* 2. Realizado */}
          <article className="relative bg-white border border-[#E2E8F0] rounded-xl px-4 py-3.5 overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <span className="absolute top-0 left-0 right-0 h-[3px] bg-[#0F2C67]" aria-hidden="true" />
            <div className="flex items-center justify-between mb-2">
              <span className="text-[12.5px] font-semibold text-[#475569]">Realizado</span>
              <span className="w-2 h-2 rounded-full bg-[#0F2C67]" aria-hidden="true" />
            </div>
            <div
              className="text-[24px] font-bold tracking-[-0.5px] text-[#0F172A] leading-tight"
              data-testid="kpi-realizado"
            >
              {formatPtBrNumber(kpis.realizado)}
            </div>
            <div className="text-xs text-[#64748B] mt-1 flex items-center justify-between gap-1.5">
              <span>doses</span>
              {kpis.cutoffDateIso && (
                <span className="truncate text-[11px]">Até {kpis.cutoffLabel}</span>
              )}
            </div>
          </article>

          {/* 3. Volume a Produzir */}
          <article className="relative bg-white border border-[#E2E8F0] rounded-xl px-4 py-3.5 overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <span className="absolute top-0 left-0 right-0 h-[3px] bg-[#F97316]" aria-hidden="true" />
            <div className="flex items-center justify-between mb-2">
              <span className="text-[12.5px] font-semibold text-[#475569]">Volume a Produzir</span>
              <span className="w-2 h-2 rounded-full bg-[#F97316]" aria-hidden="true" />
            </div>
            <div
              className="text-[24px] font-bold tracking-[-0.5px] text-[#0F172A] leading-tight"
              data-testid="kpi-volume-produzir"
            >
              {formatPtBrNumber(kpis.volumeAProduzir)}
            </div>
            <div className="text-xs text-[#64748B] mt-1 flex items-center justify-between gap-1.5">
              <span>doses</span>
              {kpis.volumeReposicaoTotal > 0 && (
                <span className="text-[#DC2626] font-semibold truncate text-[11px]">
                  Inclui {formatPtBrNumber(kpis.volumeReposicaoTotal)} rep.
                </span>
              )}
            </div>
          </article>

          {/* 4. Aderência ao Plano */}
          <article className="relative bg-white border border-[#E2E8F0] rounded-xl px-4 py-3.5 overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <span className="absolute top-0 left-0 right-0 h-[3px] bg-[#16A34A]" aria-hidden="true" />
            <div className="flex items-center justify-between mb-2">
              <span className="text-[12.5px] font-semibold text-[#475569]">Aderência ao Plano</span>
              <span className="w-2 h-2 rounded-full bg-[#16A34A]" aria-hidden="true" />
            </div>
            <div
              className="text-[24px] font-bold tracking-[-0.5px] text-[#0F172A] leading-tight"
              data-testid="kpi-aderencia"
            >
              {formatPtBrPercent(kpis.aderenciaPct, 2)}
            </div>
            <div className="h-[7px] bg-[#E2E8F0] rounded-full overflow-hidden mt-2.5">
              <div
                className="h-full bg-[#16A34A] rounded-full transition-all duration-300"
                style={{ width: `${Math.max(0, Math.min(100, kpis.aderenciaPct))}%` }}
              />
            </div>
          </article>

          {/* 5. Reprovados + Impactados (Unified Card) */}
          <article className="relative bg-white border border-[#E2E8F0] rounded-xl px-4 py-3.5 overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)] col-span-2 md:col-span-1">
            <span className="absolute top-0 left-0 right-0 h-[3px] bg-[#7C3AED]" aria-hidden="true" />
            <div className="flex items-center justify-between mb-2">
              <span className="text-[12.5px] font-semibold text-[#475569]">
                Reprovados + Impactados
              </span>
              <span className="w-2 h-2 rounded-full bg-[#7C3AED]" aria-hidden="true" />
            </div>
            <div
              className="text-[24px] font-bold tracking-[-0.5px] text-[#0F172A] leading-tight"
              data-testid="kpi-reprovados-impactados"
            >
              {formatPtBrNumber(kpis.reprovadosImpactadosDoses)}
            </div>
            <div
              className="text-xs text-[#64748B] mt-1 font-medium"
              data-testid="kpi-reprovados-impactados-litros"
            >
              Volume total: {formatPtBrLiters(kpis.reprovadosImpactadosLitros)}
            </div>
          </article>
        </section>

        {/* Middle Row — 2 Production Charts */}
        <section className="grid grid-cols-1 xl:grid-cols-[1.55fr_1fr] gap-4 mb-4">
          {/* Left: Evolução da Produção */}
          <div className="bg-white border border-[#E2E8F0] rounded-xl px-5 py-[18px] shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2.5 mb-3">
              <div className="flex items-center gap-3 flex-wrap">
                <h3 className="text-[15px] font-bold text-[#0F172A]">Evolução da Produção</h3>
                <div className="inline-flex bg-[#F1F5F9] p-0.5 rounded-lg border border-[#E2E8F0]">
                  <button
                    type="button"
                    data-testid="evolution-btn-diario"
                    onClick={() => setGranularity('diario')}
                    className={`px-3 py-1 text-xs font-semibold rounded-[6px] transition-all cursor-pointer ${
                      granularity === 'diario'
                        ? 'bg-white text-[#0F172A] shadow-xs border border-[#CBD5E1]/70'
                        : 'text-[#64748B] hover:text-[#0F172A]'
                    }`}
                  >
                    Diário
                  </button>
                  <button
                    type="button"
                    data-testid="evolution-btn-acumulado"
                    onClick={() => setGranularity('acumulado')}
                    className={`px-3 py-1 text-xs font-semibold rounded-[6px] transition-all cursor-pointer ${
                      granularity === 'acumulado'
                        ? 'bg-white text-[#0F172A] shadow-xs border border-[#CBD5E1]/70'
                        : 'text-[#64748B] hover:text-[#0F172A]'
                    }`}
                  >
                    Acumulado
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-3.5 text-xs text-[#475569] font-medium">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-[3px] bg-[#0070F3] inline-block" />
                  Planejado
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-[3px] bg-[#0A2540] inline-block" />
                  Realizado
                </span>
              </div>
            </div>

            <div className="flex-1 flex flex-col justify-center">
              <ProductionEvolutionChart
                granularity={granularity}
                dailySeries={dailyEvolution}
                annualSeries={annualEvolution}
              />
            </div>
          </div>

          {/* Right: Planejado × Realizado (por produto) */}
          <div className="bg-white border border-[#E2E8F0] rounded-xl px-5 py-[18px] shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h3 className="text-[15px] font-bold text-[#0F172A]">
                Planejado × Realizado (por produto)
              </h3>
              <div className="flex items-center gap-3 text-xs text-[#475569] font-medium shrink-0">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-[3px] bg-[#0070F3] inline-block" />
                  Planejado
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-[3px] bg-[#0F2C67] inline-block" />
                  Realizado
                </span>
              </div>
            </div>

            {productComparison.length === 0 ? (
              <div className="flex-1 flex items-center justify-center py-10 text-xs text-[#64748B] text-center">
                Nenhum produto com volume planejado ou realizado neste recorte.
              </div>
            ) : (
              <div className="flex flex-col gap-4 justify-center flex-1 max-h-[260px] overflow-y-auto pr-1">
                {productComparison.map((item) => {
                  const planWidthPct = (item.planejado / maxProductVal) * 68;
                  const realWidthPct = (item.realizado / maxProductVal) * 68;
                  return (
                    <div
                      key={item.produto}
                      className="grid grid-cols-[96px_1fr] gap-3 items-center"
                    >
                      <div
                        className="text-[13px] font-semibold text-[#1E293B] text-right truncate"
                        title={item.produto}
                      >
                        {item.shortName}
                      </div>
                      <div className="flex flex-col gap-1.5 min-w-0">
                        <div className="flex items-center gap-2">
                          <div
                            className="h-3.5 rounded-[5px] bg-[#0070F3] transition-all duration-300 shrink-0"
                            style={{
                              width: `${item.planejado > 0 ? Math.max(2, planWidthPct) : 0}%`,
                            }}
                          />
                          <span className="text-xs font-semibold text-[#1E293B] whitespace-nowrap">
                            {formatPtBrNumber(item.planejado)}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <div
                            className="h-3.5 rounded-[5px] bg-[#0F2C67] transition-all duration-300 shrink-0"
                            style={{
                              width: `${item.realizado > 0 ? Math.max(2, realWidthPct) : 0}%`,
                            }}
                          />
                          <span className="text-xs font-semibold text-[#1E293B] whitespace-nowrap">
                            {formatPtBrNumber(item.realizado)}
                          </span>
                          <span
                            className={`text-[11px] font-bold px-2 py-[1px] rounded-[6px] whitespace-nowrap ${
                              item.isOverTarget
                                ? 'bg-[#D1FAE5] text-[#059669]'
                                : 'bg-[#EFF6FF] text-[#1E293B]'
                            }`}
                          >
                            {formatPtBrPercent(item.aderenciaPct, 1)}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Bottom Row — 3 Operational Analysis Cards */}
        <section className="grid grid-cols-1 xl:grid-cols-3 gap-4">
          {/* 1. Volume a Produzir (Consolidated segmented bar — no Geral/Reposições buttons) */}
          <div className="relative bg-white border border-[#E2E8F0] rounded-xl px-5 py-[18px] shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <h3 className="text-[15px] font-bold text-[#0F172A]">Volume a Produzir</h3>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 mb-4 text-xs">
              <div className="flex items-center gap-3 text-[#475569] font-medium">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-[3px] bg-[#F97316] inline-block" />
                  Saldo do plano regular
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-[3px] bg-[#EF4444] inline-block" />
                  Saldo de reposição
                </span>
              </div>
              <strong className="text-[#0F172A] text-[12.5px]">
                Total: {formatPtBrNumber(volumeToProduce.totalGeral)} doses
              </strong>
            </div>

            <div
              className="flex flex-col gap-4 justify-center flex-1 py-1 relative"
              onMouseLeave={() => setHoveredVpItem(null)}
            >
              {volumeToProduce.items.length === 0 ? (
                <div className="text-[13px] text-[#64748B] text-center py-8">
                  Nenhum volume pendente a produzir neste período.
                </div>
              ) : (
                volumeToProduce.items.map((item) => {
                  const totalBarPct = (item.totalAProduzir / vpMaxVal) * 100;
                  const baseShareOfBar =
                    item.totalAProduzir > 0 ? (item.saldoPlano / item.totalAProduzir) * 100 : 0;
                  const repShareOfBar =
                    item.totalAProduzir > 0
                      ? (item.volumeReposicao / item.totalAProduzir) * 100
                      : 0;
                  const baseWidthPct = (item.saldoPlano / vpMaxVal) * 100;
                  const repWidthPct = (item.volumeReposicao / vpMaxVal) * 100;

                  return (
                    <div
                      key={item.produto}
                      onMouseEnter={() => setHoveredVpItem(item)}
                      className="grid grid-cols-[88px_1fr_auto] items-center gap-3 cursor-default group"
                    >
                      <span
                        className="text-[13px] font-semibold text-[#0F172A] truncate"
                        title={item.produto}
                      >
                        {item.shortName}
                      </span>

                      <div className="w-full flex items-center">
                        <div
                          className="flex items-center h-7 rounded-[7px] overflow-hidden transition-all duration-300"
                          style={{ width: `${Math.max(10, totalBarPct)}%` }}
                        >
                          {item.saldoPlano > 0 && (
                            <div
                              className="h-full bg-gradient-to-r from-[#FB923C] to-[#EA580C] flex items-center justify-center px-1.5 overflow-hidden"
                              style={{ width: `${baseShareOfBar}%` }}
                            >
                              {baseWidthPct >= 22 && (
                                <span className="text-[11px] font-bold text-white whitespace-nowrap">
                                  {formatPtBrNumber(item.saldoPlano)}
                                </span>
                              )}
                            </div>
                          )}
                          {item.volumeReposicao > 0 && (
                            <div
                              className="h-full bg-[#EF4444] flex items-center justify-center px-1.5 overflow-hidden min-w-[10px]"
                              style={{ width: `${repShareOfBar}%` }}
                            >
                              {repWidthPct >= 14 && (
                                <span className="text-[11px] font-bold text-white whitespace-nowrap">
                                  {formatPtBrNumber(item.volumeReposicao)}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      <span className="text-[13.5px] font-bold text-[#0F172A] text-right whitespace-nowrap">
                        {formatPtBrNumber(item.totalAProduzir)}
                      </span>
                    </div>
                  );
                })
              )}

              {hoveredVpItem && (
                <div className="pointer-events-none absolute -top-2 right-0 bg-slate-900/95 text-white text-[11.5px] rounded-lg px-3 py-2 shadow-lg border border-slate-700 tabular-nums z-20">
                  <div className="font-semibold text-slate-100 mb-1">{hoveredVpItem.produto}</div>
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-orange-300">Saldo do plano regular:</span>
                    <span className="font-bold">
                      {formatPtBrNumber(hoveredVpItem.saldoPlano)} doses
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-rose-300">Saldo de reposição:</span>
                    <span className="font-bold">
                      {formatPtBrNumber(hoveredVpItem.volumeReposicao)} doses
                    </span>
                  </div>
                  <div className="mt-1 pt-1 border-t border-slate-700 flex items-center justify-between gap-4">
                    <span className="text-slate-200">Total a produzir:</span>
                    <span className="font-bold">
                      {formatPtBrNumber(hoveredVpItem.totalAProduzir)} doses
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div className="mt-4 pt-3 border-t border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 text-xs text-[#475569]">
              <span>
                Saldo do plano regular:{' '}
                <strong className="text-[#0F172A]">
                  {formatPtBrNumber(volumeToProduce.totalSaldoPlano)} doses
                </strong>
              </span>
              <span className="text-slate-300 hidden sm:inline">|</span>
              <span>
                Saldo de reposições:{' '}
                <strong className="text-[#0F172A]">
                  {formatPtBrNumber(volumeToProduce.totalReposicao)} doses
                </strong>
              </span>
            </div>
          </div>

          {/* 2. Principais Impactos (Tipos de perda + Tanques contaminados) */}
          <div className="bg-white border border-[#E2E8F0] rounded-xl px-5 py-[18px] shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col">
            <h3 className="text-[15px] font-bold text-[#0F172A] mb-3">Principais Impactos</h3>

            {/* 2-button Analysis Selector */}
            <div
              className="grid grid-cols-2 bg-[#F8FAFC] p-0.5 rounded-lg border border-[#E2E8F0] mb-3.5"
              role="tablist"
              aria-label="Métrica dos principais impactos"
            >
              <button
                type="button"
                role="tab"
                aria-selected={impactMetric === 'liters'}
                data-testid="impacts-metric-liters"
                onClick={() => setImpactMetric('liters')}
                className={`px-2.5 py-1.5 text-xs font-semibold rounded-[6px] transition-all cursor-pointer truncate ${
                  impactMetric === 'liters'
                    ? 'bg-[#EFF6FF] text-[#1D4ED8] border border-[#93C5FD] shadow-2xs'
                    : 'text-[#475569] hover:text-[#0F172A] border border-transparent'
                }`}
              >
                Volume perdido (L)
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={impactMetric === 'occurrences'}
                data-testid="impacts-metric-occurrences"
                onClick={() => setImpactMetric('occurrences')}
                className={`px-2.5 py-1.5 text-xs font-semibold rounded-[6px] transition-all cursor-pointer truncate ${
                  impactMetric === 'occurrences'
                    ? 'bg-[#EFF6FF] text-[#1D4ED8] border border-[#93C5FD] shadow-2xs'
                    : 'text-[#475569] hover:text-[#0F172A] border border-transparent'
                }`}
              >
                Quantidade de ocorrências
              </button>
            </div>

            <div className="flex flex-col gap-3 flex-1">
              {/* Section 1: Tipos de perda */}
              <div className="rounded-lg border border-[#E2E8F0] overflow-hidden">
                <div className="px-3 py-1.5 bg-[#F1F5F9] border-b border-[#E2E8F0] text-xs font-bold text-[#0F172A]">
                  Tipos de perda
                </div>
                <div className="p-2.5 space-y-2.5" data-testid="impacts-loss-types-list">
                  {rankedLossTypes.length === 0 ? (
                    <p className="text-xs text-[#64748B] text-center py-2">
                      Nenhuma perda ou desvio registrado nos filtros ativos.
                    </p>
                  ) : (
                    rankedLossTypes.map((item, idx) => {
                      const val =
                        impactMetric === 'liters' ? item.liters : item.occurrences;
                      const pct = maxLossVal > 0 ? (val / maxLossVal) * 100 : 0;
                      const displayVal =
                        impactMetric === 'liters'
                          ? formatPtBrLiters(item.liters)
                          : `${formatPtBrNumber(item.occurrences)} ocorr.`;

                      return (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => openImpactsModal(item.label, '')}
                          title={`Ver lotes de "${item.label}"`}
                          className="w-full grid grid-cols-[minmax(0,1.2fr)_auto_78px] items-center gap-2 text-left hover:bg-slate-50 rounded px-1 py-0.5 transition-colors cursor-pointer"
                        >
                          <span className="text-xs font-medium text-[#1E293B] truncate">
                            {idx + 1}. {item.label}
                          </span>
                          <span className="text-xs font-bold text-[#0F172A] whitespace-nowrap">
                            {displayVal}
                          </span>
                          <div className="h-2.5 bg-[#E2E8F0] rounded-full overflow-hidden">
                            <div
                              className="h-full bg-gradient-to-r from-[#2563EB] to-[#0070F3] rounded-full transition-all duration-300"
                              style={{ width: `${val > 0 ? Math.max(8, pct) : 0}%` }}
                            />
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Section 2: Tanques contaminados */}
              <div className="rounded-lg border border-[#E2E8F0] overflow-hidden">
                <div className="px-3 py-1.5 bg-[#F1F5F9] border-b border-[#E2E8F0] text-xs font-bold text-[#0F172A]">
                  Tanques contaminados
                </div>
                <div className="p-2.5 space-y-2.5" data-testid="impacts-tanks-list">
                  {rankedTanks.length === 0 ? (
                    <p className="text-xs text-[#64748B] text-center py-2">
                      Nenhuma contaminação de tanque registrada nos filtros ativos.
                    </p>
                  ) : (
                    rankedTanks.map((tank) => {
                      const val =
                        impactMetric === 'liters' ? tank.liters : tank.occurrences;
                      const pct = maxTankVal > 0 ? (val / maxTankVal) * 100 : 0;
                      const displayVal =
                        impactMetric === 'liters'
                          ? formatPtBrLiters(tank.liters)
                          : `${formatPtBrNumber(tank.occurrences)} ocorr.`;

                      return (
                        <button
                          key={tank.key}
                          type="button"
                          onClick={() => openImpactsModal('', tank.label)}
                          title={`Ver lotes contaminados no tanque ${tank.label}`}
                          className="w-full grid grid-cols-[minmax(0,1.2fr)_auto_78px] items-center gap-2 text-left hover:bg-slate-50 rounded px-1 py-0.5 transition-colors cursor-pointer"
                        >
                          <span className="text-xs font-semibold text-[#1E293B] truncate">
                            {tank.label}
                          </span>
                          <span className="text-xs font-bold text-[#0F172A] whitespace-nowrap">
                            {displayVal}
                          </span>
                          <div className="h-2.5 bg-[#E2E8F0] rounded-full overflow-hidden">
                            <div
                              className="h-full bg-gradient-to-r from-[#2563EB] to-[#0070F3] rounded-full transition-all duration-300"
                              style={{ width: `${val > 0 ? Math.max(8, pct) : 0}%` }}
                            />
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            </div>

            <div className="mt-3 pt-2.5 border-t border-[#E2E8F0] flex items-center justify-between gap-2 text-[11.5px] text-[#64748B]">
              <span>
                {principalImpacts.totalOccurrences === 1
                  ? '1 ocorrência distinta'
                  : `${formatPtBrNumber(principalImpacts.totalOccurrences)} ocorrências distintas`}
              </span>
              <button
                type="button"
                data-testid="quality-view-all-btn"
                onClick={() => openImpactsModal('', '')}
                className="text-[#0070F3] hover:text-blue-700 font-semibold text-xs cursor-pointer"
              >
                Consultar lotes →
              </button>
            </div>
          </div>

          {/* 3. Próximas Liberações (Hoje, Amanhã, Demais 5 dias) */}
          <div className="bg-white border border-[#E2E8F0] rounded-xl px-5 py-[18px] shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h3 className="text-[15px] font-bold text-[#0F172A]">Próximas Liberações</h3>
              <span className="bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE] text-xs font-bold px-2.5 py-0.5 rounded-full whitespace-nowrap">
                Próximos 7 dias
              </span>
            </div>

            {/* Column Header */}
            <div
              className={`grid gap-2 px-2.5 pb-2 border-b border-[#E2E8F0] text-[11.5px] font-semibold text-[#475569] ${
                mode === 'PA'
                  ? 'grid-cols-[76px_1fr_82px_66px]'
                  : 'grid-cols-[86px_1fr_92px]'
              }`}
            >
              <span className="whitespace-nowrap">Data prevista</span>
              <span className="whitespace-nowrap">Produto</span>
              <span className="text-right whitespace-nowrap">Volume (doses)</span>
              {mode === 'PA' && <span className="text-right whitespace-nowrap">Volume (SH)</span>}
            </div>

            {/* Period Buckets: Hoje / Amanhã / Demais 5 dias */}
            <div className="flex-1 flex flex-col gap-2.5 py-2.5" data-testid="upcoming-releases-list">
              {upcomingReleases.buckets.map((bucket) => {
                const styles = BUCKET_STYLES[bucket.id];
                return (
                  <div key={bucket.id} className="space-y-1">
                    <span
                      className={`inline-block text-[11px] font-bold px-2.5 py-0.5 rounded-full ${styles.badgeClass}`}
                    >
                      {bucket.label}
                    </span>

                    {bucket.rows.length === 0 ? (
                      <div
                        className={`px-2.5 py-1.5 rounded-lg text-[11.5px] italic ${styles.emptyClass}`}
                      >
                        Sem liberações previstas
                      </div>
                    ) : (
                      <div className="space-y-1">
                        {bucket.rows.map((row) => (
                          <div
                            key={row.key}
                            className={`grid gap-2 items-center px-2.5 py-2 rounded-lg text-[12.5px] ${styles.rowBgClass} ${
                              mode === 'PA'
                                ? 'grid-cols-[76px_1fr_82px_66px]'
                                : 'grid-cols-[86px_1fr_92px]'
                            }`}
                          >
                            <span className="font-medium text-[#1E293B] whitespace-nowrap">
                              {row.dateDisplay}
                            </span>
                            <span
                              className="font-medium text-[#0F172A] truncate"
                              title={row.produto}
                            >
                              {row.shortName}
                            </span>
                            <span className="text-right font-bold text-[#0F172A] whitespace-nowrap">
                              {formatPtBrNumber(row.volumeDoses)}
                            </span>
                            {mode === 'PA' && (
                              <span className="text-right font-semibold text-[#334155] whitespace-nowrap">
                                {formatPtBrNumber(row.volumeSh)}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Footer Total */}
            <div
              className="mt-auto px-3 py-2.5 rounded-lg bg-[#F1F5F9] border border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 text-[12.5px]"
              data-testid="upcoming-releases-footer"
            >
              <span className="font-bold text-[#0F172A]">Total previsto (7 dias)</span>
              <span className="font-bold text-[#0F172A] whitespace-nowrap">
                {mode === 'PA'
                  ? `${formatPtBrNumber(upcomingReleases.totalDoses)} doses | ${formatPtBrNumber(upcomingReleases.totalSh)} SH`
                  : `${formatPtBrNumber(upcomingReleases.totalDoses)} doses`}
              </span>
            </div>
          </div>
        </section>
          </>
        )}
      </div>

      {impactsModalState.open && (
        <QualityImpactsModal
          mode={mode}
          items={principalImpacts.allItems}
          initialCategoryFilter={impactsModalState.category}
          initialTankFilter={impactsModalState.tank}
          onClose={() => setImpactsModalState({ open: false, category: '', tank: '' })}
        />
      )}

      <AnnualProjectionModal
        open={projectionModalOpen}
        report={progressReport}
        currentStore={activeYearProjection}
        canSaveToCloud={Boolean(canEditProjections && userUid && userEmail)}
        saving={savingProjection}
        onClose={() => setProjectionModalOpen(false)}
        onSave={handleSaveAnnualProjection}
      />
    </div>
  );
}
