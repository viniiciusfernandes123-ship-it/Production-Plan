import { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import {
  formatPtBrLiters,
  formatPtBrNumber,
  normalizeTextNoAccents,
  type DashboardMode,
  type QualityImpactItem,
} from '../utils/productionDashboardLogic';

interface QualityImpactsModalProps {
  mode: DashboardMode;
  items: QualityImpactItem[];
  initialCategoryFilter?: string;
  initialTankFilter?: string;
  onClose: () => void;
}

export function QualityImpactsModal({
  mode,
  items,
  initialCategoryFilter = '',
  initialTankFilter = '',
  onClose,
}: QualityImpactsModalProps) {
  const [kindFilter, setKindFilter] = useState<'all' | 'reprovado' | 'impactado'>('all');
  const [categoryFilter, setCategoryFilter] = useState(initialCategoryFilter);
  const [tankFilter, setTankFilter] = useState(initialTankFilter);
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = normalizeTextNoAccents(search);
    const catNorm = normalizeTextNoAccents(categoryFilter);
    const tankNorm = normalizeTextNoAccents(tankFilter);
    return items.filter((item) => {
      if (kindFilter !== 'all' && item.kind !== kindFilter) return false;
      if (catNorm && normalizeTextNoAccents(item.lossCategory) !== catNorm) return false;
      if (
        tankNorm &&
        normalizeTextNoAccents(item.tankCode) !== tankNorm &&
        normalizeTextNoAccents(item.bioreactor) !== tankNorm
      ) {
        return false;
      }
      if (!q) return true;
      return (
        normalizeTextNoAccents(item.lotLabel).includes(q) ||
        normalizeTextNoAccents(item.produto).includes(q) ||
        normalizeTextNoAccents(item.associatedProduct ?? '').includes(q) ||
        normalizeTextNoAccents(item.lossCategory).includes(q) ||
        normalizeTextNoAccents(item.description).includes(q) ||
        normalizeTextNoAccents(item.tankCode).includes(q) ||
        normalizeTextNoAccents(item.bioreactor).includes(q) ||
        normalizeTextNoAccents(item.scaleTag ?? '').includes(q) ||
        item.dateDisplay.includes(q)
      );
    });
  }, [items, kindFilter, categoryFilter, tankFilter, search]);

  const totals = useMemo(() => {
    let doses = 0;
    let liters = 0;
    let litersWithoutDoses = 0;
    for (const item of filtered) {
      doses += item.volumeDoses;
      liters = Math.round((liters + item.volumeLitros) * 100) / 100;
      if (item.volumeDoses <= 0 && item.volumeLitros > 0) {
        litersWithoutDoses = Math.round((litersWithoutDoses + item.volumeLitros) * 100) / 100;
      }
    }
    return { doses, liters, litersWithoutDoses };
  }, [filtered]);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quality-impacts-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-4xl max-h-[85vh] bg-white rounded-xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div>
            <h2
              id="quality-impacts-modal-title"
              className="text-base font-bold text-slate-900"
            >
              Principais Impactos — Lotes relacionados ({mode})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {items.length} ocorrência(s) distinta(s) nos filtros ativos
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela"
            className="p-1.5 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Filter & Search Bar */}
        <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex bg-white p-0.5 rounded-lg border border-slate-200">
              {(
                [
                  { id: 'all', label: `Todos (${items.length})` },
                  {
                    id: 'reprovado',
                    label: `Reprovados (${items.filter((i) => i.kind === 'reprovado').length})`,
                  },
                  {
                    id: 'impactado',
                    label: `Impactados (${items.filter((i) => i.kind === 'impactado').length})`,
                  },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setKindFilter(opt.id)}
                  className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    kindFilter === opt.id
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {categoryFilter && (
              <button
                type="button"
                onClick={() => setCategoryFilter('')}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 cursor-pointer"
              >
                Motivo: {categoryFilter}
                <X className="w-3 h-3" />
              </button>
            )}

            {tankFilter && (
              <button
                type="button"
                onClick={() => setTankFilter('')}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-purple-700 bg-purple-50 border border-purple-200 rounded-md hover:bg-purple-100 cursor-pointer"
              >
                Tanque: {tankFilter}
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar lote, tanque, motivo, produto..."
              className="w-full h-8 pl-8 pr-3 text-xs bg-white border border-slate-300 rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
            />
          </div>
        </div>

        {/* Table */}
        <div className="flex-1 overflow-y-auto">
          {filtered.length === 0 ? (
            <div className="py-12 px-6 text-center text-sm text-slate-500">
              Nenhuma ocorrência encontrada para os critérios selecionados.
            </div>
          ) : (
            <table className="w-full border-collapse text-xs">
              <thead className="sticky top-0 bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-2.5 font-semibold text-slate-500">Data</th>
                  <th className="text-left px-4 py-2.5 font-semibold text-slate-500">Lote / Produto</th>
                  <th className="text-left px-4 py-2.5 font-semibold text-slate-500">Tanque</th>
                  <th className="text-left px-4 py-2.5 font-semibold text-slate-500">Tipo de perda / Detalhes</th>
                  <th className="text-left px-4 py-2.5 font-semibold text-slate-500">Status</th>
                  <th className="text-right px-4 py-2.5 font-semibold text-slate-500">Volume (L)</th>
                  <th className="text-right px-4 py-2.5 font-semibold text-slate-500">Volume (doses)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((item) => (
                  <tr key={item.occurrenceKey} className="hover:bg-slate-50/80">
                    <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap tabular-nums">
                      {item.dateDisplay}
                    </td>
                    <td className="px-4 py-2.5 font-semibold text-slate-900">
                      {item.lotLabel}
                    </td>
                    <td className="px-4 py-2.5 text-slate-700 whitespace-nowrap font-medium">
                      {item.tankCode || '—'}
                    </td>
                    <td className="px-4 py-2.5 text-slate-600 max-w-xs">
                      <div className="font-semibold text-slate-800">{item.lossCategory}</div>
                      {item.description !== item.lossCategory && (
                        <div className="text-[11px] text-slate-500 mt-0.5">{item.description}</div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <span
                        className={`inline-block text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                          item.kind === 'reprovado'
                            ? 'bg-[#FEE2E2] text-[#DC2626]'
                            : 'bg-[#EDE9FE] text-[#6D28D9]'
                        }`}
                      >
                        {item.badgeLabel}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right font-bold text-slate-900 whitespace-nowrap tabular-nums">
                      {formatPtBrLiters(item.volumeLitros)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold text-slate-700 whitespace-nowrap tabular-nums">
                      {formatPtBrNumber(item.volumeDoses)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs tabular-nums">
          <div className="flex flex-wrap items-center gap-4 text-slate-600">
            <span>
              Ocorrências exibidas:{' '}
              <strong className="text-slate-900">{formatPtBrNumber(filtered.length)}</strong>
            </span>
            <span>
              Total em litros:{' '}
              <strong className="text-[#6D28D9]">{formatPtBrLiters(totals.liters)}</strong>
            </span>
            <span>
              Total em doses:{' '}
              <strong className="text-slate-900">{formatPtBrNumber(totals.doses)} doses</strong>
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
}
