import { useMemo, useState } from 'react';
import { AlertCircle, GitFork, X } from 'lucide-react';
import {
  BIORREATOR_OPTIONS,
  type MixedOrderExportMarket,
  type PlanRow,
  type ProductCatalogEntry,
} from '../types/plan';
import {
  computeMixedOrderTotalUpdate,
  getRowPlannedDoses,
  resolveMixedOrderTotalDoses,
  resolveProductMarketSkuPa,
  validateMixedOrderDraft,
} from '../utils/mixedOrderLogic';
import {
  formatDateForDisplay,
  formatIntegerWithThousandDots,
} from '../utils/planLogic';

interface CreateMixedOrderModalProps {
  products: ProductCatalogEntry[];
  onConfirm: (draft: {
    produto: string;
    biorreator: string;
    dataEnvasePi: string;
    exportMarket: MixedOrderExportMarket;
    totalPiDoses: string;
    exportPiDoses: string;
    skuPaExportOverride?: string;
    skuPaNationalOverride?: string;
  }) => Promise<void> | void;
  onClose: () => void;
}

export function CreateMixedOrderModal({
  products,
  onConfirm,
  onClose,
}: CreateMixedOrderModalProps) {
  const defaultProduct = products[0];
  const [produto, setProduto] = useState(defaultProduct?.name ?? '');
  const [biorreator, setBiorreator] = useState(
    BIORREATOR_OPTIONS.includes('BIO-11 (5000L)') ? 'BIO-11 (5000L)' : (BIORREATOR_OPTIONS[0] ?? ''),
  );
  const [dataEnvasePi, setDataEnvasePi] = useState(() => {
    const today = new Date();
    const yyyy = today.getFullYear();
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const dd = String(today.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  });
  const [exportMarket, setExportMarket] = useState<MixedOrderExportMarket>('PY');
  const [totalPiDoses, setTotalPiDoses] = useState(defaultProduct?.volumePadraoPi ?? '');
  const [exportPiDoses, setExportPiDoses] = useState('');
  const [skuPaExportOverride, setSkuPaExportOverride] = useState('');
  const [skuPaNationalOverride, setSkuPaNationalOverride] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submittedOnce, setSubmittedOnce] = useState(false);

  const selectedProduct = useMemo(
    () => products.find((p) => p.name === produto),
    [products, produto],
  );

  const catalogSkuPaExport = useMemo(
    () => resolveProductMarketSkuPa(selectedProduct, exportMarket),
    [selectedProduct, exportMarket],
  );
  const catalogSkuPaNational = useMemo(
    () => resolveProductMarketSkuPa(selectedProduct, 'BR'),
    [selectedProduct],
  );

  const validation = useMemo(
    () =>
      validateMixedOrderDraft({
        produto,
        biorreator,
        dataEnvasePi,
        exportMarket,
        totalPiDoses,
        exportPiDoses,
        skuPaExportOverride,
        skuPaNationalOverride,
        products,
      }),
    [
      produto,
      biorreator,
      dataEnvasePi,
      exportMarket,
      totalPiDoses,
      exportPiDoses,
      skuPaExportOverride,
      skuPaNationalOverride,
      products,
    ],
  );

  const handleProductChange = (nextName: string) => {
    setProduto(nextName);
    const found = products.find((p) => p.name === nextName);
    if (found?.volumePadraoPi) {
      setTotalPiDoses(found.volumePadraoPi);
    }
    setSkuPaExportOverride('');
    setSkuPaNationalOverride('');
  };

  const handleMarketChange = (nextMarket: MixedOrderExportMarket) => {
    setExportMarket(nextMarket);
    setSkuPaExportOverride('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittedOnce(true);
    if (!validation.ok || submitting) return;
    setSubmitting(true);
    try {
      await onConfirm({
        produto,
        biorreator,
        dataEnvasePi,
        exportMarket,
        totalPiDoses: String(validation.totalDoses),
        exportPiDoses: String(validation.exportDoses),
        skuPaExportOverride: skuPaExportOverride.trim() || undefined,
        skuPaNationalOverride: skuPaNationalOverride.trim() || undefined,
      });
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const showError =
    !validation.ok && (submittedOnce || (exportPiDoses.trim() !== '' && totalPiDoses.trim() !== ''));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Criar Ordem Mista"
    >
      <div className="w-full max-w-2xl max-h-[92vh] bg-white border border-slate-300 rounded-md shadow-xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#0d2137] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-7 h-7 rounded bg-violet-500/20 border border-violet-300/40 flex items-center justify-center shrink-0">
              <GitFork className="w-4 h-4 text-violet-200" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold font-display leading-tight">
                Nova Ordem Mista
              </h2>
              <p className="text-[11px] text-slate-300 mt-0.5 truncate">
                Um único lote de PI vinculado a dois destinos de PA: Exportação (PY ou EU) e Nacional (BR).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar modal de Ordem Mista"
            className="p-1 text-slate-300 hover:text-white hover:bg-white/10 rounded transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={(e) => void handleSubmit(e)} className="flex-1 overflow-y-auto p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {/* Produto */}
            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className="text-xs font-medium text-slate-700">Produto *</span>
              <select
                aria-label="Produto da Ordem Mista"
                value={produto}
                onChange={(e) => handleProductChange(e.target.value)}
                required
                className="h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-[#7C3AED] focus:ring-1 focus:ring-[#7C3AED]/25"
              >
                <option value="">Selecione um produto...</option>
                {products.map((p) => (
                  <option key={p.id} value={p.name}>
                    {p.name} (SKU PI: {p.skuPi})
                  </option>
                ))}
              </select>
            </label>

            {/* Biorreator */}
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-700">Biorreator *</span>
              <select
                aria-label="Biorreator da Ordem Mista"
                value={biorreator}
                onChange={(e) => setBiorreator(e.target.value)}
                required
                className="h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-[#7C3AED] focus:ring-1 focus:ring-[#7C3AED]/25"
              >
                <option value="">Selecione o biorreator...</option>
                {BIORREATOR_OPTIONS.map((bio) => (
                  <option key={bio} value={bio}>
                    {bio}
                  </option>
                ))}
              </select>
            </label>

            {/* Data de envase PI */}
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-700">Data de envase PI *</span>
              <input
                type="date"
                aria-label="Data de envase PI da Ordem Mista"
                value={dataEnvasePi}
                onChange={(e) => setDataEnvasePi(e.target.value)}
                required
                className="h-9 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-[#7C3AED] focus:ring-1 focus:ring-[#7C3AED]/25"
              />
            </label>

            {/* Destino de exportação */}
            <div className="flex flex-col gap-1 sm:col-span-2">
              <span className="text-xs font-medium text-slate-700">Destino de exportação *</span>
              <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Destino de exportação">
                {(
                  [
                    { code: 'PY' as const, label: 'PY — Paraguai' },
                    { code: 'EU' as const, label: 'EU — Europa' },
                  ]
                ).map((opt) => {
                  const active = exportMarket === opt.code;
                  const marketSku = resolveProductMarketSkuPa(selectedProduct, opt.code);
                  return (
                    <button
                      key={opt.code}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => handleMarketChange(opt.code)}
                      className={`px-3 py-2 rounded-md border text-left transition-colors cursor-pointer ${
                        active
                          ? 'border-[#7C3AED] bg-violet-50/70 text-[#7C3AED]'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <div className="text-xs font-semibold">{opt.label}</div>
                      <div className="text-[11px] font-mono opacity-80 mt-0.5">
                        SKU PA: {marketSku || 'Informar manualmente'}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Volume total planejado de PI */}
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-700">
                Volume total planejado de PI (Doses) *
              </span>
              <input
                type="text"
                inputMode="numeric"
                aria-label="Volume total planejado de PI em Doses"
                value={totalPiDoses}
                onChange={(e) => setTotalPiDoses(e.target.value)}
                placeholder="Ex.: 50027"
                required
                className="h-9 px-2.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-[#7C3AED] focus:ring-1 focus:ring-[#7C3AED]/25"
              />
            </label>

            {/* Volume planejado Exportação */}
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-700">
                Volume planejado Exportação ({exportMarket}) (Doses) *
              </span>
              <input
                type="text"
                inputMode="numeric"
                aria-label="Volume planejado para Exportação em Doses"
                value={exportPiDoses}
                onChange={(e) => setExportPiDoses(e.target.value)}
                placeholder="Ex.: 15000"
                required
                className="h-9 px-2.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-[#7C3AED] focus:ring-1 focus:ring-[#7C3AED]/25"
              />
            </label>

            {/* Volume planejado Nacional (calculado automaticamente) */}
            <div className="sm:col-span-2 px-3.5 py-2.5 rounded-md border border-violet-200 bg-violet-50/40 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-[#7C3AED]">
                  Volume planejado Nacional (BR) — calculado automaticamente
                </div>
                <div className="text-[11px] text-slate-600">
                  Volume Total Planejado − Volume Exportação
                </div>
              </div>
              <div className="text-right font-mono tabular-nums">
                <div
                  data-testid="mixed-order-national-preview"
                  className="text-sm font-bold text-[#7C3AED]"
                >
                  {validation.nationalDoses > 0
                    ? `${formatIntegerWithThousandDots(String(validation.nationalDoses))} Doses`
                    : '—'}
                </div>
                {validation.nationalSh && (
                  <div className="text-[11px] text-slate-600">
                    {formatIntegerWithThousandDots(validation.nationalSh)} SH / Sachê
                  </div>
                )}
              </div>
            </div>

            {/* Optional SKU PA override if product lacks pre-registered market SKU */}
            {(!catalogSkuPaExport || !catalogSkuPaNational) && (
              <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                {!catalogSkuPaExport && (
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-slate-600">
                      SKU PA Exportação ({exportMarket}) (opcional)
                    </span>
                    <input
                      type="text"
                      value={skuPaExportOverride}
                      onChange={(e) => setSkuPaExportOverride(e.target.value)}
                      placeholder="Informe o SKU PA de exportação"
                      className="h-8 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-[#7C3AED]"
                    />
                  </label>
                )}
                {!catalogSkuPaNational && (
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-slate-600">
                      SKU PA Nacional (BR) (opcional)
                    </span>
                    <input
                      type="text"
                      value={skuPaNationalOverride}
                      onChange={(e) => setSkuPaNationalOverride(e.target.value)}
                      placeholder="Informe o SKU PA nacional"
                      className="h-8 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-[#7C3AED]"
                    />
                  </label>
                )}
              </div>
            )}
          </div>

          {/* Validation error */}
          {showError && validation.error && (
            <div
              role="alert"
              className="px-3 py-2 rounded-md border border-rose-200 bg-rose-50 text-xs text-rose-800 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{validation.error}</span>
            </div>
          )}

          {/* Live 2-row creation preview */}
          <div className="border border-slate-200 rounded-md overflow-hidden">
            <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="font-semibold text-slate-800">
                Prévia das 2 linhas vinculadas (texto em roxo #7C3AED)
              </span>
              <span className="font-mono text-slate-600 tabular-nums">
                SKU PI: {validation.skuPi || '—'} · Sem. PI: {validation.semanaPi || '—'} · Prev. PA:{' '}
                {validation.previsaoLiberacaoPa ? formatDateForDisplay(validation.previsaoLiberacaoPa) : '—'}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-100/80 border-b border-slate-200 text-[11px] text-slate-600">
                  <tr>
                    <th className="px-3 py-1.5 font-medium">Ordem</th>
                    <th className="px-3 py-1.5 font-medium">Destino</th>
                    <th className="px-3 py-1.5 font-medium">SKU PA</th>
                    <th className="px-3 py-1.5 font-medium text-right">Doses (PI / PA)</th>
                    <th className="px-3 py-1.5 font-medium text-right">SH / Sachê (÷20)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-[#7C3AED]">
                  <tr>
                    <td className="px-3 py-2 font-mono font-semibold">1ª linha</td>
                    <td className="px-3 py-2 font-semibold">Exportação ({exportMarket})</td>
                    <td className="px-3 py-2 font-mono">{validation.skuPaExport || '—'}</td>
                    <td className="px-3 py-2 font-mono tabular-nums text-right">
                      {validation.exportDoses > 0
                        ? formatIntegerWithThousandDots(String(validation.exportDoses))
                        : '—'}
                    </td>
                    <td className="px-3 py-2 font-mono tabular-nums text-right">
                      {validation.exportSh ? formatIntegerWithThousandDots(validation.exportSh) : '—'}
                    </td>
                  </tr>
                  <tr className="bg-slate-50/50">
                    <td className="px-3 py-2 font-mono font-semibold">2ª linha</td>
                    <td className="px-3 py-2 font-semibold">Nacional (BR)</td>
                    <td className="px-3 py-2 font-mono">{validation.skuPaNational || '—'}</td>
                    <td className="px-3 py-2 font-mono tabular-nums text-right">
                      {validation.nationalDoses > 0
                        ? formatIntegerWithThousandDots(String(validation.nationalDoses))
                        : '—'}
                    </td>
                    <td className="px-3 py-2 font-mono tabular-nums text-right">
                      {validation.nationalSh ? formatIntegerWithThousandDots(validation.nationalSh) : '—'}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Footer actions */}
          <div className="pt-2 border-t border-slate-200 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={!validation.ok || submitting}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-50 disabled:cursor-not-allowed rounded-md transition-colors cursor-pointer"
            >
              <GitFork className="w-3.5 h-3.5" />
              {submitting ? 'Criando Ordem Mista...' : 'Criar Ordem Mista (2 linhas)'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface AdjustMixedOrderTotalModalProps {
  exportRow: PlanRow;
  nationalRow: PlanRow;
  onConfirm: (newTotalDoses: string) => Promise<void> | void;
  onClose: () => void;
}

export function AdjustMixedOrderTotalModal({
  exportRow,
  nationalRow,
  onConfirm,
  onClose,
}: AdjustMixedOrderTotalModalProps) {
  const currentTotal = resolveMixedOrderTotalDoses(exportRow, nationalRow);
  const currentExport = getRowPlannedDoses(exportRow);
  const [newTotal, setNewTotal] = useState(String(currentTotal));
  const [submitting, setSubmitting] = useState(false);

  const check = useMemo(
    () => computeMixedOrderTotalUpdate(exportRow, nationalRow, newTotal),
    [exportRow, nationalRow, newTotal],
  );

  const exportMarket =
    exportRow.mixedOrderMarket === 'PY' || exportRow.mixedOrderMarket === 'EU'
      ? exportRow.mixedOrderMarket
      : 'EXP';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!check.ok || submitting) return;
    setSubmitting(true);
    try {
      await onConfirm(String(check.totalDoses));
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Ajustar Volume Total da Ordem Mista"
    >
      <div className="w-full max-w-md bg-white border border-slate-300 rounded-md shadow-xl overflow-hidden">
        <div className="px-4 py-3 bg-[#0d2137] text-white flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <GitFork className="w-4 h-4 text-violet-300 shrink-0" />
            <h2 className="text-sm font-semibold font-display truncate">
              Ajustar Volume Total da Ordem Mista
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="p-1 text-slate-300 hover:text-white hover:bg-white/10 rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-4 space-y-3.5">
          <p className="text-xs text-slate-600 leading-relaxed">
            Ao alterar o volume total planejado de PI, o volume da linha{' '}
            <strong className="text-[#7C3AED]">Exportação ({exportMarket})</strong> é mantido e o volume{' '}
            <strong className="text-[#7C3AED]">Nacional (BR)</strong> é recalculado automaticamente.
          </p>

          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-700">
              Novo Volume Total Planejado de PI (Doses)
            </span>
            <input
              type="text"
              inputMode="numeric"
              value={newTotal}
              onChange={(e) => setNewTotal(e.target.value)}
              className="h-9 px-2.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-[#7C3AED] focus:ring-1 focus:ring-[#7C3AED]/25"
            />
          </label>

          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="p-2.5 rounded border border-slate-200 bg-slate-50">
              <div className="text-[11px] text-slate-500">Exportação ({exportMarket}) — mantido</div>
              <div className="font-mono font-semibold tabular-nums text-[#7C3AED] mt-0.5">
                {formatIntegerWithThousandDots(String(currentExport))} Doses
              </div>
            </div>
            <div className="p-2.5 rounded border border-violet-200 bg-violet-50/50">
              <div className="text-[11px] text-slate-600">Nacional (BR) — novo</div>
              <div className="font-mono font-semibold tabular-nums text-[#7C3AED] mt-0.5">
                {check.ok && check.nationalDoses
                  ? `${formatIntegerWithThousandDots(String(check.nationalDoses))} Doses`
                  : '—'}
              </div>
            </div>
          </div>

          {!check.ok && check.error && (
            <div
              role="alert"
              className="px-3 py-2 rounded border border-rose-200 bg-rose-50 text-xs text-rose-800 flex items-start gap-2"
            >
              <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
              <span>{check.error}</span>
            </div>
          )}

          <div className="pt-2 border-t border-slate-200 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={!check.ok || submitting}
              className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-50 rounded cursor-pointer"
            >
              {submitting ? 'Atualizando...' : 'Aplicar novo total'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
