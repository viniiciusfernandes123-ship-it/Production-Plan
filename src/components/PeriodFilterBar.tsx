import { AlertCircle, CheckCircle2, Loader2, RotateCcw, WifiOff } from 'lucide-react';
import {
  getDayOptions,
  getPeriodDateFieldLabel,
  MONTH_OPTIONS,
  PERIOD_DATE_FIELD_OPTIONS,
  sanitizePeriodFilter,
  type PeriodDateField,
  type PeriodFilter,
} from '../utils/periodFilterLogic';
import {
  formatSyncTimestamp,
  SYNC_STATUS_LABELS,
  type SyncStatus,
} from '../utils/syncLogic';

interface PeriodFilterBarProps {
  filter: PeriodFilter;
  availableYears: string[];
  availableProducts: string[];
  availableBioreactors: string[];
  availableStatusesPi: string[];
  availableStatusesPa: string[];
  totalRows: number;
  visibleRows: number;
  uniquePiBatches?: number;
  mixedOrderBatchesCount?: number;
  totalActiveFilterCount: number;
  syncStatus: SyncStatus;
  syncErrorDetail?: string;
  lastSyncedAtMs?: number | null;
  onChangeFilter: (next: PeriodFilter) => void;
  onClearAllFilters: () => void;
}

export function PeriodFilterBar({
  filter,
  availableYears,
  availableProducts,
  availableBioreactors,
  availableStatusesPi,
  availableStatusesPa,
  totalRows,
  visibleRows,
  uniquePiBatches,
  mixedOrderBatchesCount,
  totalActiveFilterCount,
  syncStatus,
  syncErrorDetail,
  lastSyncedAtMs,
  onChangeFilter,
  onClearAllFilters,
}: PeriodFilterBarProps) {
  const dayOptions = getDayOptions(filter.year, filter.month);
  const hasAnyActiveFilter = totalActiveFilterCount > 0;

  const yearOptions =
    filter.year && !availableYears.includes(filter.year)
      ? [...availableYears, filter.year].sort((a, b) => a.localeCompare(b))
      : availableYears;

  const updateFilter = (patch: Partial<PeriodFilter>) => {
    const next = sanitizePeriodFilter({ ...filter, ...patch });
    onChangeFilter(next);
  };

  const selectClass = (active: boolean) =>
    `w-full h-8 px-2.5 text-xs bg-white border rounded-md transition-colors focus:outline-none focus:border-[#0d2137] focus:ring-1 focus:ring-[#0d2137]/20 cursor-pointer truncate ${
      active
        ? 'border-[#0d2137] text-[#0d2137] font-semibold bg-blue-50/40'
        : 'border-slate-300 text-slate-800 hover:border-slate-400'
    }`;

  return (
    <section
      role="region"
      aria-label="Filtros do plano de produção"
      className="mx-3 mt-2.5 bg-white border border-slate-200 rounded-lg px-3.5 py-2.5 shrink-0"
    >
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-[minmax(160px,1.2fr)_92px_118px_82px_minmax(155px,1.35fr)_minmax(130px,1fr)_minmax(130px,1fr)_minmax(130px,1fr)_auto] gap-2 items-end">
        {/* Filtrar por */}
        <label className="flex flex-col gap-1 min-w-0">
          <span className="text-[11px] font-medium text-slate-500 leading-none">
            Filtrar por
          </span>
          <select
            aria-label="Filtrar por coluna de data"
            value={filter.dateField}
            onChange={(e) =>
              updateFilter({ dateField: e.target.value as PeriodDateField })
            }
            className={selectClass(false)}
          >
            {PERIOD_DATE_FIELD_OPTIONS.map((opt) => (
              <option key={opt.key} value={opt.key}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        {/* Ano */}
        <label className="flex flex-col gap-1 min-w-0">
          <span className="text-[11px] font-medium text-slate-500 leading-none">
            Ano
          </span>
          <select
            aria-label="Filtrar por ano"
            value={filter.year}
            onChange={(e) => updateFilter({ year: e.target.value })}
            className={`${selectClass(Boolean(filter.year))} tabular-nums`}
          >
            <option value="">Todos</option>
            {yearOptions.map((year) => (
              <option key={year} value={year}>
                {year}
              </option>
            ))}
          </select>
        </label>

        {/* Mês */}
        <label className="flex flex-col gap-1 min-w-0">
          <span className="text-[11px] font-medium text-slate-500 leading-none">
            Mês
          </span>
          <select
            aria-label="Filtrar por mês"
            value={filter.month}
            onChange={(e) => updateFilter({ month: e.target.value })}
            className={selectClass(Boolean(filter.month))}
          >
            <option value="">Todos</option>
            {MONTH_OPTIONS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </label>

        {/* Dia */}
        <label className="flex flex-col gap-1 min-w-0">
          <span className="text-[11px] font-medium text-slate-500 leading-none">
            Dia
          </span>
          <select
            aria-label="Filtrar por dia"
            value={filter.day}
            onChange={(e) => updateFilter({ day: e.target.value })}
            className={`${selectClass(Boolean(filter.day))} tabular-nums`}
          >
            <option value="">Todos</option>
            {dayOptions.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>

        {/* Produto */}
        <label className="flex flex-col gap-1 min-w-0">
          <span className="text-[11px] font-medium text-slate-500 leading-none">
            Produto
          </span>
          <select
            aria-label="Filtrar por produto"
            value={filter.produto}
            onChange={(e) => updateFilter({ produto: e.target.value })}
            className={selectClass(Boolean(filter.produto))}
          >
            <option value="">Todos</option>
            {availableProducts.map((prod) => (
              <option key={prod} value={prod}>
                {prod}
              </option>
            ))}
          </select>
        </label>

        {/* Biorreator */}
        <label className="flex flex-col gap-1 min-w-0">
          <span className="text-[11px] font-medium text-slate-500 leading-none">
            Biorreator
          </span>
          <select
            aria-label="Filtrar por biorreator"
            value={filter.biorreator}
            onChange={(e) => updateFilter({ biorreator: e.target.value })}
            className={selectClass(Boolean(filter.biorreator))}
          >
            <option value="">Todos</option>
            {availableBioreactors.map((bio) => (
              <option key={bio} value={bio}>
                {bio}
              </option>
            ))}
          </select>
        </label>

        {/* Status PI */}
        <label className="flex flex-col gap-1 min-w-0">
          <span className="text-[11px] font-medium text-slate-500 leading-none">
            Status PI
          </span>
          <select
            aria-label="Filtrar por Status PI"
            value={filter.statusPi}
            onChange={(e) => updateFilter({ statusPi: e.target.value })}
            className={selectClass(Boolean(filter.statusPi))}
          >
            <option value="">Todos</option>
            {availableStatusesPi.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
        </label>

        {/* Status PA */}
        <label className="flex flex-col gap-1 min-w-0">
          <span className="text-[11px] font-medium text-slate-500 leading-none">
            Status PA
          </span>
          <select
            aria-label="Filtrar por Status PA"
            value={filter.statusPa}
            onChange={(e) => updateFilter({ statusPa: e.target.value })}
            className={selectClass(Boolean(filter.statusPa))}
          >
            <option value="">Todos</option>
            {availableStatusesPa.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
        </label>

        {/* Limpar filtros */}
        <button
          type="button"
          onClick={onClearAllFilters}
          disabled={!hasAnyActiveFilter}
          className={`h-8 px-3 inline-flex items-center justify-center gap-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
            hasAnyActiveFilter
              ? 'text-[#0d2137] bg-white border-slate-300 hover:bg-slate-50 hover:border-slate-400 cursor-pointer'
              : 'text-slate-400 bg-slate-50/70 border-slate-200 cursor-default'
          }`}
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Limpar filtros
          {totalActiveFilterCount > 0 ? ` (${totalActiveFilterCount})` : ''}
        </button>
      </div>

      {/* Quiet caption + record count matching reference card */}
      <div className="mt-2 pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
        <span>
          Referência de data:{' '}
          <strong className="font-medium text-slate-700">
            {getPeriodDateFieldLabel(filter.dateField)}
          </strong>
          <span aria-hidden="true" className="mx-1.5 text-slate-300">
            ·
          </span>
          Filtros combinados com a busca e os filtros das colunas.
        </span>
        <div
          data-testid="period-filter-count"
          className="flex items-center gap-1.5 whitespace-nowrap tabular-nums"
        >
          <span
            className={
              visibleRows !== totalRows
                ? 'font-semibold text-[#0d2137]'
                : 'font-medium text-slate-700'
            }
          >
            {visibleRows === 1
              ? '1 registro encontrado'
              : `${visibleRows} registros encontrados`}
          </span>
          {visibleRows !== totalRows && (
            <>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span>de {totalRows} no plano</span>
            </>
          )}
          {mixedOrderBatchesCount !== undefined &&
            mixedOrderBatchesCount > 0 &&
            uniquePiBatches !== undefined && (
              <>
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
                <span
                  title={`${mixedOrderBatchesCount} Ordem(ns) Mista(s) vinculada(s) contabilizada(s) como lote PI único (sem duplicar volumes)`}
                  className="font-medium text-[#7C3AED]"
                >
                  {uniquePiBatches === 1 ? '1 lote PI' : `${uniquePiBatches} lotes PI`}
                </span>
              </>
            )}
          <span aria-hidden="true" className="hidden md:inline text-slate-300">
            ·
          </span>
          <span className="hidden md:inline">36 colunas</span>
          <span aria-hidden="true" className="text-slate-300">
            ·
          </span>
          <span
            data-testid="sync-status-indicator"
            data-sync-status={syncStatus}
            role="status"
            aria-live="polite"
            title={
              syncStatus === 'error' && syncErrorDetail
                ? syncErrorDetail
                : syncStatus === 'synced' && lastSyncedAtMs
                  ? `Confirmado na base centralizada em ${formatSyncTimestamp(lastSyncedAtMs)}`
                  : SYNC_STATUS_LABELS[syncStatus]
            }
            className={`inline-flex items-center gap-1 font-medium whitespace-nowrap ${
              syncStatus === 'synced'
                ? 'text-emerald-700'
                : syncStatus === 'saving'
                  ? 'text-blue-700'
                  : syncStatus === 'error'
                    ? 'text-rose-700'
                    : 'text-amber-700'
            }`}
          >
            {syncStatus === 'saving' && (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
            )}
            {syncStatus === 'synced' && (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            )}
            {syncStatus === 'error' && (
              <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            )}
            {syncStatus === 'offline' && (
              <WifiOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{SYNC_STATUS_LABELS[syncStatus]}</span>
          </span>
        </div>
      </div>
    </section>
  );
}
