import { useEffect, useMemo, useState } from 'react';
import { RefreshCw, Save, X } from 'lucide-react';
import { formatPtBrNumber } from '../utils/productionDashboardLogic';
import {
  createEmptyMonthArray,
  PROGRESS_SHORT_MONTHS,
  type AnnualProjectionStageMap,
  type AnnualProjectionYearStore,
  type ProductionProgressReport,
  type ProgressStage,
} from '../utils/productionProgressLogic';

interface AnnualProjectionModalProps {
  open: boolean;
  report: ProductionProgressReport;
  currentStore: AnnualProjectionYearStore | null;
  canSaveToCloud: boolean;
  saving?: boolean;
  onClose: () => void;
  onSave: (nextYearStore: AnnualProjectionYearStore) => Promise<void> | void;
}

type DraftGrid = Record<ProgressStage, Record<string, string[]>>;

function parseInputDoses(raw: string): number | null {
  const cleaned = raw.trim().replace(/\./g, '').replace(/\s+/g, '').replace(',', '.');
  if (!cleaned) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num);
}

function formatInputDoses(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '';
  return formatPtBrNumber(Math.round(val));
}

export function AnnualProjectionModal({
  open,
  report,
  currentStore,
  canSaveToCloud,
  saving = false,
  onClose,
  onSave,
}: AnnualProjectionModalProps) {
  const [activeStage, setActiveStage] = useState<ProgressStage>('PI');
  const [draft, setDraft] = useState<DraftGrid>({ PI: {}, PA: {} });
  const [saveError, setSaveError] = useState<string>('');

  const modalSignature = useMemo(
    () =>
      [
        ...report.modalMatrices.PI.products.map((p) => `PI:${p.produto}`),
        ...report.modalMatrices.PA.products.map((p) => `PA:${p.produto}`),
      ].join('|'),
    [report.modalMatrices],
  );

  // Initialize editable string matrix whenever modal opens or year/products change
  useEffect(() => {
    if (!open) return;
    setSaveError('');
    const next: DraftGrid = { PI: {}, PA: {} };
    for (const stage of ['PI', 'PA'] as ProgressStage[]) {
      const stageMatrix = report.modalMatrices[stage];
      for (const row of stageMatrix.products) {
        const manualArr = currentStore?.[stage]?.[row.produto];
        next[stage][row.produto] = Array.from({ length: 12 }, (_, mIdx) => {
          const manualVal = manualArr?.[mIdx];
          if (typeof manualVal === 'number' && Number.isFinite(manualVal)) {
            return formatInputDoses(manualVal);
          }
          return '';
        });
      }
    }
    setDraft(next);
  }, [open, report.year, modalSignature]);

  const stageMatrix = report.modalMatrices[activeStage];
  const refMonthIdx = report.isCurrentSystemYear ? report.refMonthIndex : -1;

  const computedPreview = useMemo(() => {
    const monthlyTotals = new Array<number>(12).fill(0);
    const productTotals: Record<string, number> = {};

    for (const row of stageMatrix.products) {
      let prodTotal = 0;
      const draftRow = draft[activeStage][row.produto] ?? [];
      for (let m = 0; m < 12; m += 1) {
        const parsedManual = parseInputDoses(draftRow[m] ?? '');
        const b = row.months[m];
        const autoFallback =
          m === refMonthIdx
            ? b.currentMonthRevised
            : b.basePlanned > 0
              ? b.basePlanned
              : report.isCurrentSystemYear && m < refMonthIdx
                ? b.baseRealized
                : 0;
        const effective = parsedManual !== null ? parsedManual : autoFallback;
        prodTotal += effective;
        monthlyTotals[m] += effective;
      }
      productTotals[row.produto] = prodTotal;
    }

    const grandTotal = monthlyTotals.reduce((s, v) => s + v, 0);
    return { monthlyTotals, productTotals, grandTotal };
  }, [stageMatrix, draft, activeStage, refMonthIdx, report.isCurrentSystemYear]);

  if (!open) return null;

  const handleCellChange = (produto: string, monthIdx: number, rawValue: string) => {
    // Allow digits, dots, spaces while typing
    const sanitized = rawValue.replace(/[^\d.\s]/g, '');
    setDraft((prev) => {
      const stageMap = { ...prev[activeStage] };
      const rowArr = [...(stageMap[produto] ?? Array.from({ length: 12 }, () => ''))];
      rowArr[monthIdx] = sanitized;
      stageMap[produto] = rowArr;
      return { ...prev, [activeStage]: stageMap };
    });
  };

  const handleCellBlur = (produto: string, monthIdx: number) => {
    setDraft((prev) => {
      const currentRaw = prev[activeStage][produto]?.[monthIdx] ?? '';
      if (!currentRaw.trim()) return prev;
      const parsed = parseInputDoses(currentRaw);
      const formatted = parsed !== null ? formatInputDoses(parsed) : '';
      const stageMap = { ...prev[activeStage] };
      const rowArr = [...(stageMap[produto] ?? Array.from({ length: 12 }, () => ''))];
      rowArr[monthIdx] = formatted;
      stageMap[produto] = rowArr;
      return { ...prev, [activeStage]: stageMap };
    });
  };

  // Clears manual overrides for the current month so it pulls live revised values from the database
  const handleSyncCurrentMonthFromBase = () => {
    if (refMonthIdx < 0) return;
    setDraft((prev) => {
      const stageMap = { ...prev[activeStage] };
      for (const row of stageMatrix.products) {
        const rowArr = [...(stageMap[row.produto] ?? Array.from({ length: 12 }, () => ''))];
        rowArr[refMonthIdx] = '';
        stageMap[row.produto] = rowArr;
      }
      return { ...prev, [activeStage]: stageMap };
    });
  };

  // Pre-fills empty/all months in the active stage using the live base values where available
  const handleFillMonthWithBaseForSimulation = () => {
    if (refMonthIdx < 0) return;
    setDraft((prev) => {
      const stageMap = { ...prev[activeStage] };
      for (const row of stageMatrix.products) {
        const rowArr = [...(stageMap[row.produto] ?? Array.from({ length: 12 }, () => ''))];
        const baseVal = row.months[refMonthIdx]?.currentMonthRevised ?? 0;
        rowArr[refMonthIdx] = baseVal > 0 ? formatInputDoses(baseVal) : '0';
        stageMap[row.produto] = rowArr;
      }
      return { ...prev, [activeStage]: stageMap };
    });
  };

  const handleSubmit = async () => {
    setSaveError('');
    const buildStagePayload = (stage: ProgressStage): AnnualProjectionStageMap => {
      const out: AnnualProjectionStageMap = {};
      for (const row of report.modalMatrices[stage].products) {
        const draftRow = draft[stage][row.produto] ?? [];
        const parsedArr = createEmptyMonthArray();
        let hasAnyManual = false;
        for (let m = 0; m < 12; m += 1) {
          const val = parseInputDoses(draftRow[m] ?? '');
          parsedArr[m] = val;
          if (val !== null) hasAnyManual = true;
        }
        if (hasAnyManual) {
          out[row.produto] = parsedArr;
        }
      }
      return out;
    };

    const nextStore: AnnualProjectionYearStore = {
      year: report.year,
      PI: buildStagePayload('PI'),
      PA: buildStagePayload('PA'),
      updatedAtMs: Date.now(),
    };

    try {
      await onSave(nextStore);
      onClose();
    } catch (err) {
      setSaveError(
        err instanceof Error
          ? err.message
          : 'Não foi possível salvar a projeção anual. Tente novamente.',
      );
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-2 sm:p-3"
      role="dialog"
      aria-modal="true"
      aria-label={`Plano / Projeção Anual ${report.year}`}
      data-testid="annual-projection-modal"
    >
      <div className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-[1380px] max-h-[92vh] flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div>
            <h3 className="text-base font-bold text-[#0F172A]">
              Plano / Projeção Anual — {report.year}
            </h3>
            <p className="text-xs text-[#64748B] mt-0.5">
              Valores em Doses (Jan–Dez). Células em branco herdam automaticamente o plano/revisão
              da base; digite valores para projeção inicial ou simulação manual.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <div
              className="inline-flex bg-[#F1F5F9] p-0.5 rounded-lg border border-[#E2E8F0]"
              role="tablist"
              aria-label="Estágio da projeção"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeStage === 'PI'}
                data-testid="projection-tab-pi"
                onClick={() => setActiveStage('PI')}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-[6px] transition-all cursor-pointer whitespace-nowrap ${
                  activeStage === 'PI'
                    ? 'bg-[#0070F3] text-white shadow-xs'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                PI (HALB)
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeStage === 'PA'}
                data-testid="projection-tab-pa"
                onClick={() => setActiveStage('PA')}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-[6px] transition-all cursor-pointer whitespace-nowrap ${
                  activeStage === 'PA'
                    ? 'bg-[#0F766E] text-white shadow-xs'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                PA (FERT)
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar modal"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Current-Month Sync Helper Strip */}
        {refMonthIdx >= 0 && (
          <div className="px-5 py-2.5 bg-[#F8FAFC] border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
            <div className="text-[#334155]">
              <span className="font-semibold text-[#0070F3]">
                {PROGRESS_SHORT_MONTHS[refMonthIdx]}/{report.year} · Vigente (da base):
              </span>{' '}
              revisão automática da base soma{' '}
              <strong className="tabular-nums text-[#0F172A]">
                {formatPtBrNumber(stageMatrix.monthlyBaseTotals[refMonthIdx] ?? 0)} doses
              </strong>{' '}
              (realizado + a produzir sem reprovas).
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSyncCurrentMonthFromBase}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11.5px] font-semibold text-[#0070F3] bg-white border border-blue-200 hover:bg-blue-50 rounded-md transition-colors cursor-pointer whitespace-nowrap"
              >
                <RefreshCw className="w-3 h-3" />
                Sincronizar vigente com a base
              </button>
              <button
                type="button"
                onClick={handleFillMonthWithBaseForSimulation}
                className="px-2.5 py-1 text-[11.5px] font-medium text-[#475569] bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors cursor-pointer whitespace-nowrap"
              >
                Copiar base p/ simular
              </button>
            </div>
          </div>
        )}

        {/* Matrix Grid */}
        <div className="flex-1 overflow-auto">
          {stageMatrix.products.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500">
              Nenhum produto cadastrado ou encontrado na base de produção.
            </div>
          ) : (
            <table className="w-full table-fixed border-collapse text-xs tabular-nums min-w-[1040px]">
              <colgroup>
                <col className="w-[156px]" />
                {PROGRESS_SHORT_MONTHS.map((mLabel) => (
                  <col key={mLabel} className="w-[65px]" />
                ))}
                <col className="w-[104px]" />
              </colgroup>
              <thead className="sticky top-0 z-20 bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="text-left font-semibold text-[#334155] px-2.5 py-2.5 sticky left-0 z-30 bg-slate-50 border-r border-slate-200">
                    Produto
                  </th>
                  {PROGRESS_SHORT_MONTHS.map((mLabel, mIdx) => {
                    const isVigente = mIdx === refMonthIdx;
                    const baseTotal = stageMatrix.monthlyBaseTotals[mIdx] ?? 0;
                    return (
                      <th
                        key={mLabel}
                        className={`text-right font-semibold px-1 py-2 border-r border-slate-100 ${
                          isVigente
                            ? 'bg-blue-50/90 text-[#0070F3]'
                            : 'text-[#475569]'
                        }`}
                      >
                        <div className="text-[11.5px]">{mLabel}</div>
                        {isVigente && (
                          <div className="text-[9px] font-semibold text-[#0070F3] leading-[1.15] mt-0.5">
                            Vigente
                            <span className="block font-normal">(da base)</span>
                          </div>
                        )}
                        {baseTotal > 0 && (
                          <div
                            className="text-[9px] font-normal text-slate-500 leading-tight mt-0.5 truncate"
                            title={`Base: ${formatPtBrNumber(baseTotal)}`}
                          >
                            {formatPtBrNumber(baseTotal)}
                          </div>
                        )}
                      </th>
                    );
                  })}
                  <th className="text-right font-bold text-[#0F172A] px-2.5 py-2 sticky right-0 z-30 bg-slate-100 border-l border-slate-200 leading-tight">
                    <div>Meta Anual</div>
                    <div className="text-[10px] font-semibold text-slate-500">(100%)</div>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {stageMatrix.products.map((row) => {
                  const draftRow = draft[activeStage][row.produto] ?? [];
                  return (
                    <tr
                      key={row.produto}
                      className={
                        row.exportMarket
                          ? 'bg-teal-50/25 hover:bg-teal-50/45'
                          : 'hover:bg-slate-50/70'
                      }
                    >
                      <td
                        className={`px-2.5 py-2 font-semibold text-[#0F172A] sticky left-0 z-10 border-r border-slate-200 truncate ${
                          row.exportMarket ? 'bg-[#F4FBF9]' : 'bg-white'
                        }`}
                        title={row.produto}
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="truncate">{row.shortName}</span>
                          {row.exportMarket && (
                            <span className="inline-flex items-center px-1 py-0.2 text-[9px] font-bold rounded bg-teal-100 text-[#0F766E] border border-teal-200 shrink-0">
                              {row.exportMarket}
                            </span>
                          )}
                        </div>
                        <div
                          className={`text-[9.5px] font-normal truncate ${
                            row.exportMarket ? 'text-[#0F766E]/80' : 'text-slate-400'
                          }`}
                        >
                          {row.subtitle ?? row.produto}
                        </div>
                      </td>
                      {row.months.map((mBreakdown, mIdx) => {
                        const isVigente = mIdx === refMonthIdx;
                        const cellVal = draftRow[mIdx] ?? '';
                        const isManual = cellVal.trim().length > 0;
                        const autoHint =
                          isVigente
                            ? mBreakdown.currentMonthRevised
                            : mBreakdown.basePlanned > 0
                              ? mBreakdown.basePlanned
                              : report.isCurrentSystemYear && mIdx < refMonthIdx
                                ? mBreakdown.baseRealized
                                : 0;

                        return (
                          <td
                            key={mIdx}
                            className={`px-1 py-1.5 border-r border-slate-100 align-middle ${
                              isVigente ? 'bg-blue-50/40' : ''
                            }`}
                          >
                            <input
                              type="text"
                              inputMode="numeric"
                              aria-label={`${row.shortName} ${mBreakdown.monthFull} ${activeStage}`}
                              value={cellVal}
                              placeholder={autoHint > 0 ? formatPtBrNumber(autoHint) : '0'}
                              onChange={(e) => handleCellChange(row.produto, mIdx, e.target.value)}
                              onBlur={() => handleCellBlur(row.produto, mIdx)}
                              className={`w-full text-right text-[11px] px-1 py-1 rounded border transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500/30 ${
                                isManual
                                  ? activeStage === 'PI'
                                    ? 'bg-blue-50/60 border-blue-300 font-semibold text-[#0F172A]'
                                    : 'bg-teal-50/60 border-teal-300 font-semibold text-[#0F172A]'
                                  : 'bg-white border-slate-200 text-slate-700 placeholder:text-slate-400'
                              }`}
                            />
                            {isVigente && mBreakdown.baseRemainingReposicao > 0 && (
                              <div className="text-[9px] text-amber-700 text-right mt-0.5 truncate">
                                Rep.: {formatPtBrNumber(mBreakdown.baseRemainingReposicao)}
                              </div>
                            )}
                          </td>
                        );
                      })}
                      <td
                        className={`px-2.5 py-2 text-right font-bold text-[#0F172A] sticky right-0 z-10 border-l border-slate-200 whitespace-nowrap ${
                          row.exportMarket ? 'bg-[#ECF8F5]' : 'bg-slate-50'
                        }`}
                      >
                        {formatPtBrNumber(computedPreview.productTotals[row.produto] ?? 0)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="sticky bottom-0 z-20 bg-slate-100 border-t border-slate-300 font-bold text-[#0F172A]">
                <tr>
                  <td className="px-2.5 py-2.5 sticky left-0 z-30 bg-slate-100 border-r border-slate-200 truncate">
                    Total {activeStage} (Doses)
                  </td>
                  {computedPreview.monthlyTotals.map((total, mIdx) => (
                    <td
                      key={mIdx}
                      className={`px-1 py-2.5 text-right text-[11px] border-r border-slate-200/70 truncate ${
                        mIdx === refMonthIdx ? 'bg-blue-100/70 text-[#0070F3]' : ''
                      }`}
                    >
                      {formatPtBrNumber(total)}
                    </td>
                  ))}
                  <td className="px-2.5 py-2.5 text-right text-[12.5px] text-[#0F172A] sticky right-0 z-30 bg-slate-200 border-l border-slate-300 whitespace-nowrap">
                    {formatPtBrNumber(computedPreview.grandTotal)}
                  </td>
                </tr>
              </tfoot>
            </table>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/80 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="text-[11.5px] text-slate-500">
            {saveError ? (
              <span className="text-red-600 font-semibold">{saveError}</span>
            ) : canSaveToCloud ? (
              <span>
                As alterações serão salvas na nuvem e sincronizadas para a equipe sem modificar a
                base principal.
              </span>
            ) : (
              <span>
                Modo simulação local: as alterações ficam salvas neste navegador sem alterar a base
                principal.
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 text-xs font-semibold text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={saving}
              data-testid="projection-save-btn"
              onClick={() => void handleSubmit()}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-[#0070F3] hover:bg-[#005CC5] disabled:opacity-60 rounded-lg shadow-xs transition-colors cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Salvando...' : 'Salvar Projeção Anual'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
