import { useState } from 'react';
import { GitFork, Plus, Trash2, X } from 'lucide-react';
import {
  DEFAULT_STATUS_PA,
  type PlanRow,
  type PlanRowFields,
  type ProductCatalogEntry,
} from '../types/plan';
import {
  findProductByName,
  formatDateForDisplay,
  generateRowId,
  stripThousandSeparatorsForStorage,
} from '../utils/planLogic';

interface DestinationDraft {
  draftId: string;
  skuPa: string;
  planoDemandaPaDoses: string;
  planoVolumePaDoses: string;
  ordemPa: string;
  lotePa: string;
  detalhesPlano: string;
}

interface MixedOrderModalProps {
  sourceRow: PlanRow;
  existingBatchRows: PlanRow[];
  products: ProductCatalogEntry[];
  onConfirm: (destinations: Partial<PlanRowFields>[]) => Promise<void>;
  onClose: () => void;
}

export function MixedOrderModal({
  sourceRow,
  existingBatchRows,
  products,
  onConfirm,
  onClose,
}: MixedOrderModalProps) {
  const product = findProductByName(sourceRow.produto, products);
  const existingSkuPas = new Set(existingBatchRows.map((r) => r.skuPa.trim()).filter(Boolean));
  const availableVariants = (product?.skuPaVariants ?? []).filter(
    (v) => !existingSkuPas.has(v.skuPa.trim()),
  );

  const [destinations, setDestinations] = useState<DestinationDraft[]>(() => {
    if (availableVariants.length > 0) {
      return availableVariants.map((v) => ({
        draftId: generateRowId('dest'),
        skuPa: v.skuPa,
        planoDemandaPaDoses: '',
        planoVolumePaDoses: '',
        ordemPa: '',
        lotePa: '',
        detalhesPlano: `Ordem mista — ${v.market}`,
      }));
    }
    return [
      {
        draftId: generateRowId('dest'),
        skuPa: '',
        planoDemandaPaDoses: '',
        planoVolumePaDoses: '',
        ordemPa: '',
        lotePa: '',
        detalhesPlano: '',
      },
    ];
  });
  const [submitting, setSubmitting] = useState(false);

  function updateDraft(draftId: string, patch: Partial<DestinationDraft>) {
    setDestinations((prev) => prev.map((d) => (d.draftId === draftId ? { ...d, ...patch } : d)));
  }

  function addBlankDestination() {
    setDestinations((prev) => [
      ...prev,
      {
        draftId: generateRowId('dest'),
        skuPa: '',
        planoDemandaPaDoses: '',
        planoVolumePaDoses: '',
        ordemPa: '',
        lotePa: '',
        detalhesPlano: '',
      },
    ]);
  }

  function removeDestination(draftId: string) {
    setDestinations((prev) => prev.filter((d) => d.draftId !== draftId));
  }

  async function handleSubmit() {
    if (destinations.length === 0) return;
    setSubmitting(true);
    try {
      await onConfirm(
        destinations.map((d) => ({
          skuPa: d.skuPa.trim(),
          planoDemandaPaDoses: stripThousandSeparatorsForStorage(d.planoDemandaPaDoses.trim()),
          planoVolumePaDoses: stripThousandSeparatorsForStorage(d.planoVolumePaDoses.trim()),
          ordemPa: d.ordemPa.trim(),
          lotePa: d.lotePa.trim(),
          detalhesPlano: d.detalhesPlano.trim(),
          statusPa: DEFAULT_STATUS_PA,
        })),
      );
      onClose();
    } finally {
      setSubmitting(false);
    }
  }

  const allVariants = product?.skuPaVariants ?? [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Criar destinos de ordem mista"
    >
      <div className="w-full max-w-4xl max-h-[90vh] flex flex-col bg-white border border-slate-300 rounded-md shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 bg-slate-50 shrink-0">
          <div className="flex items-center gap-2">
            <GitFork className="w-4 h-4 text-blue-700 shrink-0" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 font-display">
                Ordem mista — adicionar destinos PA
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Cria uma nova linha por destino vinculada ao mesmo lote PI, sem duplicar ou distribuir volumes PI automaticamente.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar ordem mista"
            className="p-1 text-slate-500 hover:text-slate-900 rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Shared PI batch context */}
        <div className="px-5 py-3 bg-blue-50/60 border-b border-blue-200/80 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs shrink-0">
          <div>
            <span className="block text-[10px] uppercase tracking-wider text-slate-500">Produto</span>
            <span className="font-medium text-slate-900 truncate block">{sourceRow.produto || '—'}</span>
          </div>
          <div>
            <span className="block text-[10px] uppercase tracking-wider text-slate-500">Ordem (PI) / Lote (PI)</span>
            <span className="font-mono text-slate-900">
              {sourceRow.ordemPi || '—'} / {sourceRow.lotePi || '—'}
            </span>
          </div>
          <div>
            <span className="block text-[10px] uppercase tracking-wider text-slate-500">Data de envase (PI)</span>
            <span className="font-mono text-slate-900">
              {sourceRow.dataEnvasePi ? formatDateForDisplay(sourceRow.dataEnvasePi) : '—'}
            </span>
          </div>
          <div>
            <span className="block text-[10px] uppercase tracking-wider text-slate-500">ID interno origem</span>
            <span className="font-mono text-[11px] text-slate-600">{sourceRow.id}</span>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          {existingBatchRows.length > 0 && (
            <div className="text-xs text-slate-600">
              Destinos já cadastrados neste lote PI:{' '}
              <span className="font-mono text-slate-800">
                {existingBatchRows
                  .map((r) => {
                    const variant = allVariants.find((v) => v.skuPa === r.skuPa);
                    return variant ? `${r.skuPa} (${variant.market})` : r.skuPa || '(SKU PA vazio)';
                  })
                  .join(' · ')}
              </span>
            </div>
          )}

          <div className="border border-slate-200 rounded overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs min-w-[700px]">
              <thead className="bg-slate-100 border-b border-slate-200">
                <tr>
                  <th className="px-2.5 py-2 font-medium text-slate-700 w-44">SKU PA</th>
                  <th className="px-2.5 py-2 font-medium text-slate-700 w-36">Demanda PA (Doses)</th>
                  <th className="px-2.5 py-2 font-medium text-slate-700 w-36">Volume PA (Doses)</th>
                  <th className="px-2.5 py-2 font-medium text-slate-700 w-28">Ordem (PA)</th>
                  <th className="px-2.5 py-2 font-medium text-slate-700 w-28">Lote (PA)</th>
                  <th className="px-2.5 py-2 font-medium text-slate-700">Detalhes de plano</th>
                  <th className="px-2 py-2 w-10" aria-label="Remover" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {destinations.map((dest, idx) => (
                  <tr key={dest.draftId}>
                    <td className="p-1.5">
                      {allVariants.length > 0 ? (
                        <select
                          aria-label={`SKU PA do destino ${idx + 1}`}
                          value={dest.skuPa}
                          onChange={(e) => updateDraft(dest.draftId, { skuPa: e.target.value })}
                          className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded bg-white focus:outline-none focus:border-blue-600"
                        >
                          <option value="">Selecione...</option>
                          {allVariants.map((v, i) => (
                            <option key={`${v.market}-${v.skuPa}-${i}`} value={v.skuPa}>
                              {`${v.skuPa} - ${v.market}`}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          aria-label={`SKU PA do destino ${idx + 1}`}
                          value={dest.skuPa}
                          onChange={(e) => updateDraft(dest.draftId, { skuPa: e.target.value })}
                          placeholder="Ex.: 1000636"
                          className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded focus:outline-none focus:border-blue-600"
                        />
                      )}
                    </td>
                    <td className="p-1.5">
                      <input
                        type="text"
                        aria-label={`Plano Demanda PA do destino ${idx + 1}`}
                        value={dest.planoDemandaPaDoses}
                        onChange={(e) =>
                          updateDraft(dest.draftId, { planoDemandaPaDoses: e.target.value })
                        }
                        placeholder="Opcional"
                        className="w-full px-2 py-1.5 text-xs font-mono text-right border border-slate-300 rounded focus:outline-none focus:border-blue-600"
                      />
                    </td>
                    <td className="p-1.5">
                      <input
                        type="text"
                        aria-label={`Plano Volume PA do destino ${idx + 1}`}
                        value={dest.planoVolumePaDoses}
                        onChange={(e) =>
                          updateDraft(dest.draftId, { planoVolumePaDoses: e.target.value })
                        }
                        placeholder="Opcional"
                        className="w-full px-2 py-1.5 text-xs font-mono text-right border border-slate-300 rounded focus:outline-none focus:border-blue-600"
                      />
                    </td>
                    <td className="p-1.5">
                      <input
                        type="text"
                        aria-label={`Ordem PA do destino ${idx + 1}`}
                        value={dest.ordemPa}
                        onChange={(e) => updateDraft(dest.draftId, { ordemPa: e.target.value })}
                        placeholder="00079012"
                        className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded focus:outline-none focus:border-blue-600"
                      />
                    </td>
                    <td className="p-1.5">
                      <input
                        type="text"
                        aria-label={`Lote PA do destino ${idx + 1}`}
                        value={dest.lotePa}
                        onChange={(e) => updateDraft(dest.draftId, { lotePa: e.target.value })}
                        placeholder="005413"
                        className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded focus:outline-none focus:border-blue-600"
                      />
                    </td>
                    <td className="p-1.5">
                      <input
                        type="text"
                        aria-label={`Detalhes do destino ${idx + 1}`}
                        value={dest.detalhesPlano}
                        onChange={(e) => updateDraft(dest.draftId, { detalhesPlano: e.target.value })}
                        placeholder="Ex.: Exportação Paraguai"
                        className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded focus:outline-none focus:border-blue-600"
                      />
                    </td>
                    <td className="p-1.5 text-center">
                      <button
                        type="button"
                        onClick={() => removeDestination(dest.draftId)}
                        disabled={destinations.length <= 1}
                        aria-label={`Remover destino ${idx + 1}`}
                        className="p-1 text-slate-400 hover:text-rose-700 disabled:opacity-30 rounded cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={addBlankDestination}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Adicionar outro destino
            </button>
            <span className="text-[11px] text-slate-500">
              Volumes físicos de PI permanecem vazios nas novas linhas de destino para evitar duplicidade.
            </span>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-slate-200 bg-slate-50 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-200 rounded transition-colors cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={destinations.length === 0 || submitting}
            onClick={() => void handleSubmit()}
            className="px-4 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded transition-colors cursor-pointer"
          >
            {submitting
              ? 'Criando...'
              : `Criar ${destinations.length} ${destinations.length === 1 ? 'destino' : 'destinos'}`}
          </button>
        </div>
      </div>
    </div>
  );
}
