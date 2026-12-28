import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownAZ, ArrowUpZA, Check, Search, X } from 'lucide-react';
import type { ColumnFilter, PlanColumnDef, PlanRow, SortDirection } from '../types/plan';
import { EMPTY_FILTER_SENTINEL, getUniqueColumnValues } from '../utils/planLogic';

interface ColumnFilterPopoverProps {
  column: PlanColumnDef;
  rows: PlanRow[];
  anchorRect: DOMRect;
  currentFilter?: ColumnFilter;
  currentSortDir?: SortDirection | null;
  onApplyFilter: (filter: ColumnFilter | undefined) => void;
  onSort: (direction: SortDirection | null) => void;
  onClose: () => void;
}

export function ColumnFilterPopover({
  column,
  rows,
  anchorRect,
  currentFilter,
  currentSortDir,
  onApplyFilter,
  onSort,
  onClose,
}: ColumnFilterPopoverProps) {
  const popoverRef = useRef<HTMLDivElement>(null);
  const [searchText, setSearchText] = useState(currentFilter?.search ?? '');
  const uniqueValues = useMemo(() => getUniqueColumnValues(rows, column.key), [rows, column.key]);

  const [selectedSet, setSelectedSet] = useState<Set<string>>(() => {
    if (currentFilter?.selectedValues !== undefined) {
      return new Set(currentFilter.selectedValues);
    }
    return new Set(uniqueValues.map((u) => u.value));
  });

  // Track whether user interacted with checkboxes (if all remain selected, keep undefined)
  const [selectionTouched, setSelectionTouched] = useState(currentFilter?.selectedValues !== undefined);

  useEffect(() => {
    function handlePointerDown(e: MouseEvent) {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        onClose();
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  const filteredOptions = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return uniqueValues;
    return uniqueValues.filter((u) => u.label.toLowerCase().includes(q));
  }, [uniqueValues, searchText]);

  const popWidth = 276;
  const maxLeft = Math.max(8, window.innerWidth - popWidth - 12);
  const left = Math.min(Math.max(8, anchorRect.left), maxLeft);
  const top = Math.min(anchorRect.bottom + 4, Math.max(8, window.innerHeight - 410));

  function toggleValue(val: string) {
    setSelectionTouched(true);
    setSelectedSet((prev) => {
      const next = new Set(prev);
      if (next.has(val)) {
        next.delete(val);
      } else {
        next.add(val);
      }
      return next;
    });
  }

  function handleSelectAllVisible() {
    setSelectionTouched(true);
    setSelectedSet((prev) => {
      const next = new Set(prev);
      for (const opt of filteredOptions) next.add(opt.value);
      return next;
    });
  }

  function handleClearVisible() {
    setSelectionTouched(true);
    setSelectedSet((prev) => {
      const next = new Set(prev);
      for (const opt of filteredOptions) next.delete(opt.value);
      return next;
    });
  }

  function handleApply() {
    const trimmedSearch = searchText.trim();
    const allSelected = selectedSet.size === uniqueValues.length && uniqueValues.every((u) => selectedSet.has(u.value));

    const nextFilter: ColumnFilter = {};
    if (trimmedSearch) {
      nextFilter.search = trimmedSearch;
    }
    if (selectionTouched && !allSelected) {
      nextFilter.selectedValues = Array.from(selectedSet);
    }

    if (!nextFilter.search && nextFilter.selectedValues === undefined) {
      onApplyFilter(undefined);
    } else {
      onApplyFilter(nextFilter);
    }
    onClose();
  }

  function handleClearFilter() {
    onApplyFilter(undefined);
    onClose();
  }

  return (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label={`Filtro da coluna ${column.label}`}
      style={{ top, left, width: popWidth }}
      className="fixed z-50 bg-white border border-slate-300 rounded-md shadow-lg text-slate-900 overflow-hidden"
    >
      <div className="flex items-center justify-between px-3 py-2 border-b border-slate-200 bg-slate-50">
        <span className="text-xs font-semibold text-slate-800 truncate pr-2">
          {column.index}. {column.label}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar filtro"
          className="p-0.5 text-slate-500 hover:text-slate-900 rounded cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Ordenação */}
      <div className="p-2 border-b border-slate-200 flex flex-col gap-1">
        <button
          type="button"
          onClick={() => {
            onSort(currentSortDir === 'asc' ? null : 'asc');
            onClose();
          }}
          className={`flex items-center gap-2 px-2 py-1.5 text-xs rounded text-left transition-colors cursor-pointer ${
            currentSortDir === 'asc' ? 'bg-blue-50 text-blue-800 font-medium' : 'hover:bg-slate-100 text-slate-700'
          }`}
        >
          <ArrowDownAZ className="w-3.5 h-3.5 shrink-0" />
          <span className="whitespace-nowrap">
            {column.kind === 'number' ? 'Ordenar menor → maior' : 'Ordenar A → Z'}
          </span>
          {currentSortDir === 'asc' && <Check className="w-3.5 h-3.5 ml-auto" />}
        </button>
        <button
          type="button"
          onClick={() => {
            onSort(currentSortDir === 'desc' ? null : 'desc');
            onClose();
          }}
          className={`flex items-center gap-2 px-2 py-1.5 text-xs rounded text-left transition-colors cursor-pointer ${
            currentSortDir === 'desc' ? 'bg-blue-50 text-blue-800 font-medium' : 'hover:bg-slate-100 text-slate-700'
          }`}
        >
          <ArrowUpZA className="w-3.5 h-3.5 shrink-0" />
          <span className="whitespace-nowrap">
            {column.kind === 'number' ? 'Ordenar maior → menor' : 'Ordenar Z → A'}
          </span>
          {currentSortDir === 'desc' && <Check className="w-3.5 h-3.5 ml-auto" />}
        </button>
      </div>

      {/* Busca e valores */}
      <div className="p-2 space-y-2">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Filtrar texto ou valor..."
            aria-label={`Buscar em ${column.label}`}
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleApply();
            }}
            className="w-full pl-7 pr-2 py-1.5 text-xs border border-slate-300 rounded focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
          />
        </div>

        <div className="flex items-center justify-between text-[11px] text-slate-600 px-0.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSelectAllVisible}
              className="text-blue-700 hover:underline cursor-pointer"
            >
              Marcar todos
            </button>
            <span aria-hidden="true" className="text-slate-300">
              |
            </span>
            <button
              type="button"
              onClick={handleClearVisible}
              className="text-slate-600 hover:underline cursor-pointer"
            >
              Desmarcar
            </button>
          </div>
          <span className="tabular-nums text-slate-500">{filteredOptions.length} valores</span>
        </div>

        <div className="max-h-48 overflow-y-auto border border-slate-200 rounded bg-white divide-y divide-slate-100">
          {filteredOptions.length === 0 ? (
            <div className="px-2.5 py-4 text-xs text-slate-500 text-center">Nenhum valor encontrado</div>
          ) : (
            filteredOptions.map((opt) => {
              const checked = selectedSet.has(opt.value);
              return (
                <label
                  key={opt.value}
                  className="flex items-center gap-2 px-2 py-1.5 text-xs hover:bg-slate-50 cursor-pointer select-none"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleValue(opt.value)}
                    className="rounded border-slate-300 text-blue-700 focus:ring-blue-600 shrink-0"
                  />
                  <span
                    className={`truncate flex-1 ${
                      opt.value === EMPTY_FILTER_SENTINEL
                        ? 'italic text-slate-400'
                        : column.kind === 'code' || column.kind === 'number'
                          ? 'font-mono text-slate-800'
                          : 'text-slate-800'
                    }`}
                  >
                    {opt.label}
                  </span>
                  <span className="text-[11px] text-slate-400 tabular-nums shrink-0">{opt.count}</span>
                </label>
              );
            })
          )}
        </div>
      </div>

      {/* Ações */}
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-t border-slate-200 bg-slate-50">
        <button
          type="button"
          onClick={handleClearFilter}
          className="text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
        >
          Limpar filtro
        </button>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onClose}
            className="px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-200 rounded transition-colors cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleApply}
            className="px-3 py-1 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded transition-colors cursor-pointer"
          >
            Aplicar
          </button>
        </div>
      </div>
    </div>
  );
}
