import { useState } from 'react';
import { Pencil, Plus, Trash2, X } from 'lucide-react';
import type { ProductCatalogEntry, ProductSkuPaVariant } from '../types/plan';
import {
  divideBy20Exact,
  formatIntegerWithThousandDots,
  generateRowId,
  stripThousandSeparatorsForStorage,
} from '../utils/planLogic';

interface ProductCatalogModalProps {
  products: ProductCatalogEntry[];
  onSaveProduct: (product: ProductCatalogEntry, isNew: boolean) => Promise<void>;
  onDeleteProduct: (productId: string) => Promise<void>;
  onClose: () => void;
}

interface ExtraVariantDraft {
  market: string;
  skuPa: string;
}

export function ProductCatalogModal({
  products,
  onSaveProduct,
  onDeleteProduct,
  onClose,
}: ProductCatalogModalProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  const [name, setName] = useState('');
  const [skuPi, setSkuPi] = useState('');
  const [skuPaNacional, setSkuPaNacional] = useState('');
  const [skuPaParaguai, setSkuPaParaguai] = useState('');
  const [skuPaEuropa, setSkuPaEuropa] = useState('');
  const [extraVariants, setExtraVariants] = useState<ExtraVariantDraft[]>([]);
  const [volumePadraoPi, setVolumePadraoPi] = useState('');
  const [sapAliasesText, setSapAliasesText] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const showForm = isCreating || editingId !== null;
  const volumeSachePreview = divideBy20Exact(volumePadraoPi);

  function resetForm() {
    setEditingId(null);
    setIsCreating(false);
    setName('');
    setSkuPi('');
    setSkuPaNacional('');
    setSkuPaParaguai('');
    setSkuPaEuropa('');
    setExtraVariants([]);
    setVolumePadraoPi('');
    setSapAliasesText('');
    setErrorMsg('');
  }

  function startCreate() {
    resetForm();
    setIsCreating(true);
    setConfirmDeleteId(null);
  }

  function startEdit(product: ProductCatalogEntry) {
    setIsCreating(false);
    setEditingId(product.id);
    setConfirmDeleteId(null);
    setErrorMsg('');
    setName(product.name);
    setSkuPi(product.skuPi);
    setSkuPaNacional(product.skuPaNacional);
    setVolumePadraoPi(product.volumePadraoPi);

    let paraguai = '';
    let europa = '';
    const extras: ExtraVariantDraft[] = [];

    for (const v of product.skuPaVariants) {
      const mLower = v.market.trim().toLowerCase();
      if (mLower === 'nacional' && v.skuPa === product.skuPaNacional) continue;
      if (mLower === 'paraguai' && !paraguai) {
        paraguai = v.skuPa;
        continue;
      }
      if (mLower === 'europa' && !europa) {
        europa = v.skuPa;
        continue;
      }
      extras.push({ market: v.market, skuPa: v.skuPa });
    }

    setSkuPaParaguai(paraguai);
    setSkuPaEuropa(europa);
    setExtraVariants(extras);
    setSapAliasesText((product.sapAliases ?? []).join('\n'));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorMsg('Informe o nome do produto.');
      return;
    }

    const duplicate = products.find(
      (p) =>
        p.id !== editingId &&
        p.name.trim().toLowerCase() === trimmedName.toLowerCase(),
    );
    if (duplicate) {
      setErrorMsg('Já existe um produto cadastrado com este nome.');
      return;
    }

    const variants: ProductSkuPaVariant[] = [];
    const seenCodes = new Set<string>();
    const pushVariant = (market: string, skuPa: string) => {
      const m = market.trim();
      const s = skuPa.trim();
      if (!m || !s) return;
      const key = `${m.toLowerCase()}||${s}`;
      if (seenCodes.has(key)) return;
      seenCodes.add(key);
      variants.push({ market: m, skuPa: s });
    };

    pushVariant('Nacional', skuPaNacional);
    pushVariant('Paraguai', skuPaParaguai);
    pushVariant('Europa', skuPaEuropa);
    for (const extra of extraVariants) {
      pushVariant(extra.market, extra.skuPa);
    }

    const sapAliases = Array.from(
      new Set(
        sapAliasesText
          .split(/\r?\n/)
          .map((s) => s.trim().slice(0, 240))
          .filter(Boolean),
      ),
    ).slice(0, 30);

    const existing = editingId ? products.find((p) => p.id === editingId) : undefined;
    const entry: ProductCatalogEntry = {
      id: existing ? existing.id : generateRowId('prod'),
      name: trimmedName.slice(0, 240),
      skuPi: skuPi.trim().slice(0, 120),
      skuPaNacional: skuPaNacional.trim().slice(0, 120),
      skuPaVariants: variants.slice(0, 20),
      volumePadraoPi: stripThousandSeparatorsForStorage(volumePadraoPi.trim()).slice(0, 64),
      sapAliases,
      isSystemDefault: existing?.isSystemDefault ?? false,
    };

    setSaving(true);
    setErrorMsg('');
    try {
      await onSaveProduct(entry, !existing);
      resetForm();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao salvar produto.');
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirmDelete(id: string) {
    setSaving(true);
    setErrorMsg('');
    try {
      await onDeleteProduct(id);
      setConfirmDeleteId(null);
      if (editingId === id) resetForm();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao remover produto.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Cadastro de produtos"
    >
      <div className="w-full max-w-3xl max-h-[90vh] flex flex-col bg-white border border-slate-300 rounded-md shadow-xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 bg-slate-50 shrink-0">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 font-display">
              Cadastro de Produtos
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Define SKU PI, SKU PA Nacional padrão, códigos compatíveis (Paraguai/Europa) e volume padrão PI (1 sachê = 20 doses).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar cadastro de produtos"
            className="p-1 text-slate-500 hover:text-slate-900 rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {errorMsg && (
            <div className="text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded px-3 py-2">
              {errorMsg}
            </div>
          )}

          {/* Toolbar inside modal */}
          {!showForm && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-slate-600 tabular-nums">
                {products.length} {products.length === 1 ? 'produto cadastrado' : 'produtos cadastrados'}
              </span>
              <button
                type="button"
                onClick={startCreate}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Novo produto
              </button>
            </div>
          )}

          {/* Add / Edit Form */}
          {showForm && (
            <form
              onSubmit={(e) => void handleSubmit(e)}
              className="border border-slate-200 bg-slate-50/70 rounded-md p-4 space-y-3.5"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-900">
                  {isCreating ? 'Adicionar novo produto' : 'Editar produto'}
                </h3>
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  Cancelar edição
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label htmlFor="prod-name" className="block text-[11px] font-medium text-slate-700 mb-1">
                    Nome do produto *
                  </label>
                  <input
                    id="prod-name"
                    type="text"
                    required
                    maxLength={240}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ex.: MASTERFIX L PREMIER (2000 ML)"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
                  />
                </div>

                <div>
                  <label htmlFor="prod-sku-pi" className="block text-[11px] font-medium text-slate-700 mb-1">
                    SKU PI padrão
                  </label>
                  <input
                    id="prod-sku-pi"
                    type="text"
                    maxLength={120}
                    value={skuPi}
                    onChange={(e) => setSkuPi(e.target.value)}
                    placeholder="Ex.: 2000269"
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
                  />
                </div>

                <div>
                  <label htmlFor="prod-vol-pi" className="block text-[11px] font-medium text-slate-700 mb-1">
                    Volume padrão PI (Doses)
                  </label>
                  <input
                    id="prod-vol-pi"
                    type="text"
                    maxLength={64}
                    value={volumePadraoPi}
                    onChange={(e) => setVolumePadraoPi(e.target.value)}
                    placeholder="Ex.: 50027"
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
                  />
                  {volumeSachePreview && (
                    <span className="block mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
                      Equivale a {formatIntegerWithThousandDots(volumeSachePreview)} sachês (exato: {volumeSachePreview})
                    </span>
                  )}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200 space-y-2.5">
                <p className="text-[11px] font-medium text-slate-700">
                  SKUs PA compatíveis (Nacional é sempre o padrão inicial)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="prod-sku-pa-nac" className="block text-[11px] text-slate-600 mb-1">
                      SKU PA Nacional (padrão)
                    </label>
                    <input
                      id="prod-sku-pa-nac"
                      type="text"
                      maxLength={120}
                      value={skuPaNacional}
                      onChange={(e) => setSkuPaNacional(e.target.value)}
                      placeholder="Ex.: 1000613"
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
                    />
                  </div>
                  <div>
                    <label htmlFor="prod-sku-pa-py" className="block text-[11px] text-slate-600 mb-1">
                      SKU PA Paraguai (opcional)
                    </label>
                    <input
                      id="prod-sku-pa-py"
                      type="text"
                      maxLength={120}
                      value={skuPaParaguai}
                      onChange={(e) => setSkuPaParaguai(e.target.value)}
                      placeholder="Ex.: 1000636"
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
                    />
                  </div>
                  <div>
                    <label htmlFor="prod-sku-pa-eu" className="block text-[11px] text-slate-600 mb-1">
                      SKU PA Europa (opcional)
                    </label>
                    <input
                      id="prod-sku-pa-eu"
                      type="text"
                      maxLength={120}
                      value={skuPaEuropa}
                      onChange={(e) => setSkuPaEuropa(e.target.value)}
                      placeholder="Ex.: 1000660"
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
                    />
                  </div>
                </div>

                {extraVariants.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    {extraVariants.map((variant, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <input
                          type="text"
                          maxLength={60}
                          value={variant.market}
                          onChange={(e) =>
                            setExtraVariants((prev) =>
                              prev.map((v, i) => (i === idx ? { ...v, market: e.target.value } : v)),
                            )
                          }
                          placeholder="Mercado (ex.: Uruguai)"
                          aria-label={`Mercado adicional ${idx + 1}`}
                          className="flex-1 px-2.5 py-1 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:border-blue-600"
                        />
                        <input
                          type="text"
                          maxLength={120}
                          value={variant.skuPa}
                          onChange={(e) =>
                            setExtraVariants((prev) =>
                              prev.map((v, i) => (i === idx ? { ...v, skuPa: e.target.value } : v)),
                            )
                          }
                          placeholder="SKU PA"
                          aria-label={`SKU PA adicional ${idx + 1}`}
                          className="flex-1 px-2.5 py-1 text-xs font-mono bg-white border border-slate-300 rounded focus:outline-none focus:border-blue-600"
                        />
                        <button
                          type="button"
                          onClick={() => setExtraVariants((prev) => prev.filter((_, i) => i !== idx))}
                          aria-label={`Remover variante adicional ${idx + 1}`}
                          className="p-1 text-slate-400 hover:text-rose-700 rounded cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setExtraVariants((prev) => [...prev, { market: '', skuPa: '' }])}
                  className="text-[11px] font-medium text-blue-700 hover:underline cursor-pointer"
                >
                  + Adicionar outro SKU PA regional
                </button>
              </div>

              <div className="pt-2 border-t border-slate-200 space-y-1.5">
                <label htmlFor="prod-sap-aliases" className="block text-[11px] font-medium text-slate-700">
                  Descrições SAP equivalentes — Texto breve material (opcional, uma por linha)
                </label>
                <textarea
                  id="prod-sap-aliases"
                  rows={3}
                  value={sapAliasesText}
                  onChange={(e) => setSapAliasesText(e.target.value)}
                  placeholder={'Ex.:\nMASTERFIX L PREMIER 2000 ML\nMASTERFIX L PREMIER 2000ML'}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600 resize-y"
                />
                <p className="text-[11px] text-slate-500">
                  Usado exclusivamente na validação cruzada da importação SAP para reconhecer descrições equivalentes sem aceitar correspondências aproximadas.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={resetForm}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-200/70 rounded transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded transition-colors cursor-pointer"
                >
                  {saving ? 'Salvando...' : isCreating ? 'Cadastrar produto' : 'Salvar alterações'}
                </button>
              </div>
            </form>
          )}

          {/* Catalog table */}
          <div className="border border-slate-200 rounded overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-100 border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2 font-semibold text-slate-700">Produto</th>
                  <th className="px-3 py-2 font-semibold text-slate-700 w-24">SKU PI</th>
                  <th className="px-3 py-2 font-semibold text-slate-700">SKUs PA compatíveis</th>
                  <th className="px-3 py-2 font-semibold text-slate-700 text-right w-32">Vol. padrão PI</th>
                  <th className="px-3 py-2 font-semibold text-slate-700 text-center w-20">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {products.map((product) => {
                  const isConfirming = confirmDeleteId === product.id;
                  const sache = divideBy20Exact(product.volumePadraoPi);
                  return (
                    <tr key={product.id} className="hover:bg-slate-50/80">
                      <td className="px-3 py-2.5 font-medium text-slate-900 align-top">
                        <div>{product.name}</div>
                        {product.sapAliases && product.sapAliases.length > 0 && (
                          <div className="text-[10px] font-normal text-slate-500 mt-1">
                            SAP: {product.sapAliases.join(' · ')}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 font-mono tabular-nums text-slate-700 align-top">
                        {product.skuPi || '—'}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-slate-700 align-top">
                        {product.skuPaVariants.length > 0 ? (
                          <div className="space-y-0.5">
                            {product.skuPaVariants.map((v, i) => (
                              <div key={`${v.market}-${v.skuPa}-${i}`}>
                                <span className="text-slate-900">{v.skuPa}</span>
                                <span className="font-sans text-slate-500">{` - ${v.market}`}</span>
                                {v.skuPa === product.skuPaNacional && (
                                  <span className="font-sans text-blue-700 ml-1">(padrão)</span>
                                )}
                              </div>
                            ))}
                          </div>
                        ) : product.skuPaNacional ? (
                          <span>{`${product.skuPaNacional} - Nacional`}</span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-3 py-2.5 font-mono tabular-nums text-right text-slate-800 align-top">
                        <div>{product.volumePadraoPi ? formatIntegerWithThousandDots(product.volumePadraoPi) : '—'}</div>
                        {sache && (
                          <div className="text-[11px] text-slate-500" title={`Exato: ${sache} SH`}>
                            {`${formatIntegerWithThousandDots(sache)} SH`}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-center align-top">
                        {isConfirming ? (
                          <div className="flex flex-col items-center gap-1">
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => void handleConfirmDelete(product.id)}
                              className="px-2 py-0.5 text-[11px] font-medium text-white bg-rose-700 hover:bg-rose-800 rounded cursor-pointer"
                            >
                              Excluir
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="text-[11px] text-slate-500 hover:text-slate-800 cursor-pointer"
                            >
                              Cancelar
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => startEdit(product)}
                              aria-label={`Editar ${product.name}`}
                              title="Editar produto"
                              className="p-1 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded transition-colors cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(product.id)}
                              aria-label={`Excluir ${product.name}`}
                              title="Excluir produto"
                              className="p-1 text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-slate-500">
            Alterações no cadastro aplicam-se apenas a novas seleções de produto e nunca sobrescrevem automaticamente linhas já cadastradas.
          </p>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end px-5 py-3 border-t border-slate-200 bg-slate-50 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded transition-colors cursor-pointer"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
}
