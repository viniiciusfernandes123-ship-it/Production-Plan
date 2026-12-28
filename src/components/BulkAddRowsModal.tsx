import { useState } from 'react';
import { Plus, Table2, Trash2, X } from 'lucide-react';
import {
  BIORREATOR_OPTIONS,
  STATUS_PA_OPTIONS,
  STATUS_PI_OPTIONS,
  type PlanFieldKey,
  type PlanRow,
  type PlanRowFields,
  type ProductCatalogEntry,
} from '../types/plan';
import {
  computeCellUpdatePatch,
  createNewPlanRow,
  extractFields,
  findProductByName,
} from '../utils/planLogic';

interface BulkAddRowsModalProps {
  products: ProductCatalogEntry[];
  onConfirmRows: (rows: PlanRowFields[]) => void;
  onOpenImport: (mode: 'excel' | 'paste') => void;
  onClose: () => void;
}

export function BulkAddRowsModal({
  products,
  onConfirmRows,
  onOpenImport,
  onClose,
}: BulkAddRowsModalProps) {
  const [count, setCount] = useState('5');
  const [editMode, setEditMode] = useState(false);
  const [draftRows, setDraftRows] = useState<PlanRow[]>([]);

  const parsed = Math.min(200, Math.max(1, Math.floor(Number(count) || 0)));

  function buildInitialDrafts(qty: number): PlanRow[] {
    return Array.from({ length: qty }, (_, i) => createNewPlanRow(i));
  }

  function handleEnterEditMode() {
    setDraftRows(buildInitialDrafts(parsed));
    setEditMode(true);
  }

  function handleUpdateDraftCell(rowId: string, key: PlanFieldKey, value: string) {
    setDraftRows((prev) =>
      prev.map((row) => {
        if (row.id !== rowId) return row;
        const patch = computeCellUpdatePatch(row, key, value, products, {
          replaceExisting: false,
        });
        return { ...row, ...patch };
      }),
    );
  }

  function handleAddOneDraft() {
    if (draftRows.length >= 200) return;
    setDraftRows((prev) => [...prev, createNewPlanRow(prev.length)]);
  }

  function handleRemoveDraft(rowId: string) {
    setDraftRows((prev) => prev.filter((r) => r.id !== rowId));
  }

  function handleSubmit() {
    if (editMode) {
      if (draftRows.length === 0) return;
      onConfirmRows(draftRows.map((r) => extractFields(r)));
      onClose();
      return;
    }
    if (parsed >= 1) {
      onConfirmRows(buildInitialDrafts(parsed).map((r) => extractFields(r)));
      onClose();
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Adicionar linhas em massa"
    >
      <div
        className={`w-full ${
          editMode ? 'max-w-6xl max-h-[90vh] flex flex-col' : 'max-w-md'
        } bg-white border border-slate-300 rounded-md shadow-xl overflow-hidden`}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 bg-slate-50 shrink-0">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 font-display">
              Inclusão de linhas em massa
            </h2>
            {editMode && (
              <p className="text-xs text-slate-500 mt-0.5">
                Cada linha é independente (produto, biorreator, data, volume, ordem, lote e status). Datas não são copiadas automaticamente.
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela"
            className="p-1 text-slate-500 hover:text-slate-900 rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!editMode ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSubmit();
            }}
            className="p-4 space-y-4"
          >
            <div>
              <label htmlFor="bulk-row-count" className="block text-xs font-medium text-slate-700 mb-1.5">
                Quantidade de novas linhas (1 a 200)
              </label>
              <input
                id="bulk-row-count"
                type="number"
                min={1}
                max={200}
                value={count}
                onChange={(e) => setCount(e.target.value)}
                autoFocus
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
              />
              <div className="mt-2 flex items-center gap-1.5">
                {[5, 10, 20, 50].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setCount(String(preset))}
                    className={`px-2.5 py-1 text-xs font-mono tabular-nums border rounded transition-colors cursor-pointer ${
                      Number(count) === preset
                        ? 'bg-blue-50 border-blue-600 text-blue-800'
                        : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    +{preset}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={handleEnterEditMode}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded transition-colors cursor-pointer"
              >
                <Table2 className="w-3.5 h-3.5" />
                Editar registros antes de salvar
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenImport('paste');
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded transition-colors cursor-pointer"
              >
                Colar do Excel
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenImport('excel');
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded transition-colors cursor-pointer"
              >
                Importar XLSX
              </button>
            </div>

            <p className="text-xs text-slate-500 leading-relaxed">
              As novas linhas recebem <strong className="font-medium text-slate-700">Status PI</strong> e{' '}
              <strong className="font-medium text-slate-700">Status PA</strong> como{' '}
              <span className="font-medium text-slate-700">Envase programado</span>,{' '}
              <strong className="font-medium text-slate-700">Máquina de Envase</strong> como{' '}
              <span className="font-medium text-slate-700">Quality</span> e{' '}
              <strong className="font-medium text-slate-700">Biorreator</strong> vazio. Todos os campos permanecem editáveis.
            </p>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={parsed < 1}
                className="px-4 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded transition-colors cursor-pointer"
              >
                Adicionar {parsed} {parsed === 1 ? 'linha' : 'linhas'}
              </button>
            </div>
          </form>
        ) : (
          <>
            <div className="flex-1 overflow-auto p-4">
              <div className="border border-slate-200 rounded overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs min-w-[1100px]">
                  <thead className="bg-slate-100 border-b border-slate-200 sticky top-0 z-10">
                    <tr>
                      <th className="px-2 py-2 font-mono text-slate-500 w-9 text-center">#</th>
                      <th className="px-2 py-2 font-medium text-slate-700 w-48">Produto</th>
                      <th className="px-2 py-2 font-medium text-slate-700 w-36">SKU PA</th>
                      <th className="px-2 py-2 font-medium text-slate-700 w-36">Biorreator</th>
                      <th className="px-2 py-2 font-medium text-slate-700 w-36">Data de envase (PI)</th>
                      <th className="px-2 py-2 font-medium text-slate-700 w-20 text-center">Sem. PI</th>
                      <th className="px-2 py-2 font-medium text-slate-700 w-32">Vol. PI (Doses)</th>
                      <th className="px-2 py-2 font-medium text-slate-700 w-28">Ordem (PI)</th>
                      <th className="px-2 py-2 font-medium text-slate-700 w-24">Lote (PI)</th>
                      <th className="px-2 py-2 font-medium text-slate-700 w-36">Status PI</th>
                      <th className="px-2 py-2 font-medium text-slate-700 w-36">Status PA</th>
                      <th className="px-1 py-2 w-9" aria-label="Remover" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {draftRows.map((row, idx) => {
                      const product = findProductByName(row.produto, products);
                      return (
                        <tr key={row.id} className="hover:bg-slate-50/70">
                          <td className="px-2 py-1 text-center font-mono text-[11px] text-slate-500 tabular-nums">
                            {idx + 1}
                          </td>
                          <td className="p-1">
                            <select
                              aria-label={`Produto da linha ${idx + 1}`}
                              value={row.produto}
                              onChange={(e) => handleUpdateDraftCell(row.id, 'produto', e.target.value)}
                              className="w-full px-1.5 py-1 text-xs border border-slate-300 rounded bg-white focus:outline-none focus:border-blue-600"
                            >
                              <option value="">Selecione...</option>
                              {products.map((p) => (
                                <option key={p.id} value={p.name}>
                                  {p.name}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="p-1">
                            {product && product.skuPaVariants.length > 0 ? (
                              <select
                                aria-label={`SKU PA da linha ${idx + 1}`}
                                value={row.skuPa}
                                onChange={(e) => handleUpdateDraftCell(row.id, 'skuPa', e.target.value)}
                                className="w-full px-1.5 py-1 text-xs font-mono border border-slate-300 rounded bg-white focus:outline-none focus:border-blue-600"
                              >
                                <option value="">Selecione...</option>
                                {product.skuPaVariants.map((v, i) => (
                                  <option key={`${v.market}-${v.skuPa}-${i}`} value={v.skuPa}>
                                    {`${v.skuPa} - ${v.market}`}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <input
                                type="text"
                                aria-label={`SKU PA da linha ${idx + 1}`}
                                value={row.skuPa}
                                onChange={(e) => handleUpdateDraftCell(row.id, 'skuPa', e.target.value)}
                                className="w-full px-1.5 py-1 text-xs font-mono border border-slate-300 rounded focus:outline-none focus:border-blue-600"
                              />
                            )}
                          </td>
                          <td className="p-1">
                            <select
                              aria-label={`Biorreator da linha ${idx + 1}`}
                              value={row.biorreator}
                              onChange={(e) => handleUpdateDraftCell(row.id, 'biorreator', e.target.value)}
                              className="w-full px-1.5 py-1 text-xs border border-slate-300 rounded bg-white focus:outline-none focus:border-blue-600"
                            >
                              <option value="">(Vazio)</option>
                              {BIORREATOR_OPTIONS.map((b) => (
                                <option key={b} value={b}>
                                  {b}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="p-1">
                            <input
                              type="date"
                              aria-label={`Data de envase PI da linha ${idx + 1}`}
                              value={row.dataEnvasePi}
                              onChange={(e) => handleUpdateDraftCell(row.id, 'dataEnvasePi', e.target.value)}
                              className="w-full px-1.5 py-1 text-xs font-mono border border-slate-300 rounded focus:outline-none focus:border-blue-600"
                            />
                          </td>
                          <td className="px-2 py-1 text-center font-mono text-slate-600 tabular-nums">
                            {row.semanaPi || '—'}
                          </td>
                          <td className="p-1">
                            <input
                              type="text"
                              aria-label={`Plano Volume PI da linha ${idx + 1}`}
                              value={row.planoVolumePiDoses}
                              onChange={(e) =>
                                handleUpdateDraftCell(row.id, 'planoVolumePiDoses', e.target.value)
                              }
                              className="w-full px-1.5 py-1 text-xs font-mono text-right border border-slate-300 rounded focus:outline-none focus:border-blue-600"
                            />
                          </td>
                          <td className="p-1">
                            <input
                              type="text"
                              aria-label={`Ordem PI da linha ${idx + 1}`}
                              value={row.ordemPi}
                              onChange={(e) => handleUpdateDraftCell(row.id, 'ordemPi', e.target.value)}
                              placeholder="00048500"
                              className="w-full px-1.5 py-1 text-xs font-mono border border-slate-300 rounded focus:outline-none focus:border-blue-600"
                            />
                          </td>
                          <td className="p-1">
                            <input
                              type="text"
                              aria-label={`Lote PI da linha ${idx + 1}`}
                              value={row.lotePi}
                              onChange={(e) => handleUpdateDraftCell(row.id, 'lotePi', e.target.value)}
                              placeholder="001400"
                              className="w-full px-1.5 py-1 text-xs font-mono border border-slate-300 rounded focus:outline-none focus:border-blue-600"
                            />
                          </td>
                          <td className="p-1">
                            <select
                              aria-label={`Status PI da linha ${idx + 1}`}
                              value={row.statusPi}
                              onChange={(e) => handleUpdateDraftCell(row.id, 'statusPi', e.target.value)}
                              className="w-full px-1.5 py-1 text-xs border border-slate-300 rounded bg-white focus:outline-none focus:border-blue-600"
                            >
                              {STATUS_PI_OPTIONS.map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="p-1">
                            <select
                              aria-label={`Status PA da linha ${idx + 1}`}
                              value={row.statusPa}
                              onChange={(e) => handleUpdateDraftCell(row.id, 'statusPa', e.target.value)}
                              className="w-full px-1.5 py-1 text-xs border border-slate-300 rounded bg-white focus:outline-none focus:border-blue-600"
                            >
                              {STATUS_PA_OPTIONS.map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="p-1 text-center">
                            <button
                              type="button"
                              onClick={() => handleRemoveDraft(row.id)}
                              disabled={draftRows.length <= 1}
                              aria-label={`Remover linha ${idx + 1}`}
                              className="p-1 text-slate-400 hover:text-rose-700 disabled:opacity-30 rounded cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={handleAddOneDraft}
                  disabled={draftRows.length >= 200}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 disabled:opacity-50 rounded transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Adicionar linha ao lote
                </button>
                <span className="text-[11px] text-slate-500">
                  SKU PI, conversões ÷ 20, Previsão de liberação (PA) e semanas são calculados automaticamente ao preencher cada linha.
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 px-4 py-3 border-t border-slate-200 bg-slate-50 shrink-0">
              <button
                type="button"
                onClick={() => setEditMode(false)}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-200 rounded transition-colors cursor-pointer"
              >
                Voltar
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-200 rounded transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={draftRows.length === 0}
                  onClick={handleSubmit}
                  className="px-4 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded transition-colors cursor-pointer"
                >
                  Confirmar {draftRows.length} {draftRows.length === 1 ? 'linha' : 'linhas'}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
