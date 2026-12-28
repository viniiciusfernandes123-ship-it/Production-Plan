import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Copy,
  Filter,
  GitFork,
  Trash2,
} from 'lucide-react';
import {
  BIORREATOR_OPTIONS,
  MAQUINA_ENVASE_OPTIONS,
  PLAN_COLUMNS,
  STATUS_PA_OPTIONS,
  STATUS_PI_OPTIONS,
  TIPO_PERDA_OPTIONS,
  type ColumnFilter,
  type ColumnFilters,
  type PlanColumnDef,
  type PlanFieldKey,
  type PlanRow,
  type PlanRowFields,
  type ProductCatalogEntry,
  type SortConfig,
  type SortDirection,
} from '../types/plan';
import {
  buildPiBatchGroups,
  findProductByName,
  formatCellValueForDisplay,
  formatRowsToTsv,
  getPiBatchGroupKey,
  isNonStandardStatus,
  mapMatrixToIncomingRows,
  normalizeCellString,
  parseDelimitedMatrix,
} from '../utils/planLogic';
import { ColumnFilterPopover } from './ColumnFilterPopover';

interface ActiveCell {
  rowId: string;
  colIndex: number; // 0..35
}

interface PlanSpreadsheetProps {
  allRows: PlanRow[];
  visibleRows: PlanRow[];
  products: ProductCatalogEntry[];
  loading: boolean;
  columnWidths: Record<PlanFieldKey, number>;
  filters: ColumnFilters;
  sort: SortConfig | null;
  selectedRowIds: Set<string>;
  onResizeColumn: (key: PlanFieldKey, width: number) => void;
  onResetColumnWidth: (key: PlanFieldKey) => void;
  onSetFilter: (key: PlanFieldKey, filter: ColumnFilter | undefined) => void;
  onSetSort: (sort: SortConfig | null) => void;
  onToggleRowSelection: (rowId: string) => void;
  onToggleSelectAllVisible: () => void;
  onUpdateCell: (rowId: string, key: PlanFieldKey, value: string) => void;
  onPasteMatrixAtCell: (startRowIndex: number, startColIndex: number, rows: Partial<PlanRowFields>[]) => void;
  onDuplicateRow: (rowId: string) => void;
  onCreateMixedOrder: (rowId: string) => void;
  onDeleteRow: (rowId: string) => void;
  onNotify: (msg: string) => void;
  onAddEmptyRow: () => void;
  onOpenImport: () => void;
  onLoadDemoRows: () => void;
}

const HEADER_TONE_CLASSES: Record<PlanColumnDef['tone'], string> = {
  pi: 'bg-slate-100 border-t-2 border-t-blue-700/70',
  pa: 'bg-slate-100 border-t-2 border-t-slate-500/70',
  loss_pi: 'bg-amber-50/80 border-t-2 border-t-amber-600/70',
  loss_pa: 'bg-rose-50/75 border-t-2 border-t-rose-600/70',
};

function getStatusCellStyle(key: PlanFieldKey, raw: string): string {
  const s = raw.trim().toLowerCase();
  if (!s) return '';
  if (
    (key === 'statusPi' || key === 'statusPa') &&
    isNonStandardStatus(key, raw)
  ) {
    return 'bg-amber-50/95 text-amber-950 font-medium';
  }
  if (s === 'liberado p/ embalo' || s === 'finalizado') {
    return 'bg-emerald-50/90 text-emerald-900 font-medium';
  }
  if (s === 'em linha') {
    return 'bg-blue-50/90 text-blue-900 font-medium';
  }
  if (s === 'reprovado' || s === 'envase cancelado') {
    return 'bg-rose-50/90 text-rose-900 font-medium';
  }
  if (s === 'análise cq' || s === 'analise cq') {
    return 'bg-amber-50/90 text-amber-900 font-medium';
  }
  if (s === 'envase programado') {
    return 'bg-slate-100/90 text-slate-800';
  }
  return 'text-slate-800';
}

const MANUAL_PRODUCT_SENTINEL = '__MANUAL_PRODUCT__';
const MANUAL_SKU_PA_SENTINEL = '__MANUAL_SKU_PA__';

function getDatalistId(
  col: PlanColumnDef,
  productName: string | undefined,
  products: ProductCatalogEntry[],
): string | undefined {
  if (col.key === 'statusPi') return 'pcp-datalist-status-pi';
  if (col.key === 'statusPa') return 'pcp-datalist-status-pa';
  if (col.key === 'biorreator') return 'pcp-datalist-biorreator';
  if (col.key === 'maquinaEnvase') return 'pcp-datalist-maquina-envase';
  if (col.key === 'tipoPerdaPi' || col.key === 'tipoPerdaPa') return 'pcp-datalist-tipo-perda';
  if (col.key === 'produto') return 'pcp-datalist-produtos';
  if (col.key === 'skuPa' && productName) {
    const product = findProductByName(productName, products);
    if (product) return `pcp-datalist-sku-pa-${product.id}`;
  }
  return undefined;
}

export function PlanSpreadsheet({
  allRows,
  visibleRows,
  products,
  loading,
  columnWidths,
  filters,
  sort,
  selectedRowIds,
  onResizeColumn,
  onResetColumnWidth,
  onSetFilter,
  onSetSort,
  onToggleRowSelection,
  onToggleSelectAllVisible,
  onUpdateCell,
  onPasteMatrixAtCell,
  onDuplicateRow,
  onCreateMixedOrder,
  onDeleteRow,
  onNotify,
  onAddEmptyRow,
  onOpenImport,
  onLoadDemoRows,
}: PlanSpreadsheetProps) {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const editorInputRef = useRef<HTMLInputElement>(null);
  const editorSelectRef = useRef<HTMLSelectElement>(null);
  const [activeCell, setActiveCell] = useState<ActiveCell | null>(null);
  const [editing, setEditing] = useState(false);
  const [manualProductMode, setManualProductMode] = useState(false);
  const [manualSkuPaMode, setManualSkuPaMode] = useState(false);
  const [draftValue, setDraftValue] = useState('');
  const [filterPopover, setFilterPopover] = useState<{
    col: PlanColumnDef;
    rect: DOMRect;
  } | null>(null);
  const resizeStateRef = useRef<{
    key: PlanFieldKey;
    startX: number;
    startWidth: number;
  } | null>(null);

  const visibleRowIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    visibleRows.forEach((r, idx) => map.set(r.id, idx));
    return map;
  }, [visibleRows]);

  const activeRow = useMemo(
    () => (activeCell ? visibleRows.find((r) => r.id === activeCell.rowId) ?? null : null),
    [activeCell, visibleRows],
  );
  const activeCol = activeCell ? PLAN_COLUMNS[activeCell.colIndex] : null;
  const activeCellValue = activeRow && activeCol ? activeRow[activeCol.key] ?? '' : '';

  const allVisibleSelected =
    visibleRows.length > 0 && visibleRows.every((r) => selectedRowIds.has(r.id));

  const piBatchGroups = useMemo(() => buildPiBatchGroups(allRows), [allRows]);

  const totalTableWidth = useMemo(() => {
    const colsWidth = PLAN_COLUMNS.reduce((sum, c) => sum + (columnWidths[c.key] ?? c.defaultWidth), 0);
    // checkbox (36) + row index (44) + actions (86)
    return 36 + 44 + 86 + colsWidth;
  }, [columnWidths]);

  // Focus inline editor when entering edit mode
  useEffect(() => {
    if (!editing) return;
    if (editorSelectRef.current) {
      editorSelectRef.current.focus();
      return;
    }
    if (editorInputRef.current) {
      editorInputRef.current.focus();
      // Place cursor at end if user didn't overwrite with a single typed char
      if (editorInputRef.current.type !== 'date') {
        const len = editorInputRef.current.value.length;
        editorInputRef.current.setSelectionRange(len, len);
      }
    }
  }, [editing, manualProductMode, manualSkuPaMode, activeCell?.rowId, activeCell?.colIndex]);

  // Commit draft helper
  const commitEdit = useCallback(
    (rowId: string, key: PlanFieldKey, value: string) => {
      const targetRow = visibleRows.find((r) => r.id === rowId);
      if (!targetRow) return;
      const cleaned = normalizeCellString(value, key);
      if ((targetRow[key] ?? '') !== cleaned) {
        onUpdateCell(rowId, key, cleaned);
      }
    },
    [visibleRows, onUpdateCell],
  );

  // Move focus helper
  const moveActiveCell = useCallback(
    (dRow: number, dCol: number) => {
      if (!activeCell || visibleRows.length === 0) return;
      const curRowIdx = visibleRowIndexMap.get(activeCell.rowId) ?? 0;
      const nextRowIdx = Math.max(0, Math.min(visibleRows.length - 1, curRowIdx + dRow));
      const nextColIdx = Math.max(0, Math.min(PLAN_COLUMNS.length - 1, activeCell.colIndex + dCol));
      const nextRow = visibleRows[nextRowIdx];
      setActiveCell({ rowId: nextRow.id, colIndex: nextColIdx });
      setEditing(false);

      // Ensure cell scrolls into view cleanly
      requestAnimationFrame(() => {
        const el = scrollContainerRef.current?.querySelector(
          `[data-cell="${nextRow.id}:${nextColIdx}"]`,
        ) as HTMLElement | null;
        el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      });
    },
    [activeCell, visibleRows, visibleRowIndexMap],
  );

  // Start editing a specific cell
  const startEditing = useCallback(
    (rowId: string, colIndex: number, initialOverride?: string) => {
      const row = visibleRows.find((r) => r.id === rowId);
      const col = PLAN_COLUMNS[colIndex];
      if (!row || !col) return;
      setActiveCell({ rowId, colIndex });
      setDraftValue(initialOverride !== undefined ? initialOverride : row[col.key] ?? '');
      // If user started typing directly into Produto or SKU PA, open manual text mode; otherwise open dropdown
      setManualProductMode(col.key === 'produto' && initialOverride !== undefined);
      setManualSkuPaMode(col.key === 'skuPa' && initialOverride !== undefined);
      setEditing(true);
    },
    [visibleRows],
  );

  // Column resize pointer handlers
  useEffect(() => {
    function handlePointerMove(e: PointerEvent) {
      const st = resizeStateRef.current;
      if (!st) return;
      const nextWidth = Math.max(72, Math.min(720, Math.round(st.startWidth + (e.clientX - st.startX))));
      onResizeColumn(st.key, nextWidth);
    }
    function handlePointerUp() {
      if (resizeStateRef.current) {
        resizeStateRef.current = null;
        document.body.style.cursor = '';
      }
    }
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [onResizeColumn]);

  const handleResizeStart = (e: React.PointerEvent, col: PlanColumnDef) => {
    e.preventDefault();
    e.stopPropagation();
    resizeStateRef.current = {
      key: col.key,
      startX: e.clientX,
      startWidth: columnWidths[col.key] ?? col.defaultWidth,
    };
    document.body.style.cursor = 'col-resize';
  };

  // Global grid keyboard shortcuts (navigation, copy, paste)
  const handleGridKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const isInput =
      target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT';

    // Let active inline editor or formula bar handle typing
    if (isInput || editing || !activeCell || !activeRow || !activeCol) return;

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      if (selectedRowIds.size > 0) {
        const chosen = visibleRows.filter((r) => selectedRowIds.has(r.id));
        const tsv = formatRowsToTsv(chosen, false);
        void navigator.clipboard?.writeText(tsv);
        onNotify(`${chosen.length} linha(s) copiada(s) para a área de transferência.`);
      } else {
        const val = activeRow[activeCol.key] ?? '';
        void navigator.clipboard?.writeText(val);
        onNotify(`Célula "${activeCol.label}" copiada.`);
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      moveActiveCell(1, 0);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      moveActiveCell(-1, 0);
    } else if (e.key === 'ArrowRight' || (e.key === 'Tab' && !e.shiftKey)) {
      e.preventDefault();
      moveActiveCell(0, 1);
    } else if (e.key === 'ArrowLeft' || (e.key === 'Tab' && e.shiftKey)) {
      e.preventDefault();
      moveActiveCell(0, -1);
    } else if (e.key === 'Enter' || e.key === 'F2') {
      e.preventDefault();
      startEditing(activeCell.rowId, activeCell.colIndex);
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault();
      onUpdateCell(activeCell.rowId, activeCol.key, '');
    } else if (
      e.key.length === 1 &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      activeCol.kind !== 'date'
    ) {
      e.preventDefault();
      startEditing(activeCell.rowId, activeCell.colIndex, e.key);
    }
  };

  // Native paste directly onto the spreadsheet grid
  const handleGridPaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const isInput = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA';
    if (isInput || editing) return;
    if (!activeCell) return;

    const text = e.clipboardData.getData('text/plain');
    if (!text) return;

    const rowIdx = visibleRowIndexMap.get(activeCell.rowId) ?? 0;
    const hasTabsOrLines = text.includes('\t') || text.trimEnd().includes('\n');

    e.preventDefault();
    if (!hasTabsOrLines) {
      const col = PLAN_COLUMNS[activeCell.colIndex];
      onUpdateCell(activeCell.rowId, col.key, normalizeCellString(text.trim(), col.key));
      return;
    }

    const matrix = parseDelimitedMatrix(text, '\t');
    const mapped = mapMatrixToIncomingRows(matrix, activeCell.colIndex);
    if (mapped.rows.length > 0) {
      onPasteMatrixAtCell(rowIdx, activeCell.colIndex, mapped.rows);
    }
  };

  return (
    <div className="flex flex-col flex-1 min-h-0 bg-white border-t border-slate-200">
      {/* Shared datalists for editable dropdown columns (allows preset or custom text) */}
      <datalist id="pcp-datalist-status-pi">
        {STATUS_PI_OPTIONS.map((opt) => (
          <option key={opt} value={opt} />
        ))}
      </datalist>
      <datalist id="pcp-datalist-status-pa">
        {STATUS_PA_OPTIONS.map((opt) => (
          <option key={opt} value={opt} />
        ))}
      </datalist>
      <datalist id="pcp-datalist-biorreator">
        {BIORREATOR_OPTIONS.map((opt) => (
          <option key={opt} value={opt} />
        ))}
      </datalist>
      <datalist id="pcp-datalist-maquina-envase">
        {MAQUINA_ENVASE_OPTIONS.map((opt) => (
          <option key={opt} value={opt} />
        ))}
      </datalist>
      <datalist id="pcp-datalist-tipo-perda">
        {TIPO_PERDA_OPTIONS.map((opt) => (
          <option key={opt} value={opt} />
        ))}
      </datalist>
      <datalist id="pcp-datalist-produtos">
        {products.map((p) => (
          <option key={p.id} value={p.name} />
        ))}
      </datalist>
      {products.map((p) => (
        <datalist key={p.id} id={`pcp-datalist-sku-pa-${p.id}`}>
          {p.skuPaVariants.map((v, i) => (
            <option key={`${v.market}-${v.skuPa}-${i}`} value={v.skuPa}>
              {`${v.skuPa} - ${v.market}`}
            </option>
          ))}
        </datalist>
      ))}

      {/* Formula Bar estilo Excel */}
      <div className="flex items-center gap-2 px-3 py-1.5 border-b border-slate-200 bg-slate-50/90 shrink-0 text-xs">
        <div
          className="px-2 py-1 min-w-[116px] sm:min-w-[190px] max-w-[150px] sm:max-w-[260px] truncate bg-white border border-slate-300 rounded font-mono text-[11px] text-slate-700 shrink-0"
          title={activeCol ? `${activeCol.index}. ${activeCol.label}` : 'Nenhuma célula selecionada'}
        >
          {activeRow && activeCol
            ? `L${(visibleRowIndexMap.get(activeRow.id) ?? 0) + 1} · C${activeCol.index} · ${activeCol.label}`
            : 'Célula'}
        </div>
        <span aria-hidden="true" className="text-slate-400 font-mono text-[11px] select-none shrink-0">
          fx
        </span>
        <input
          type={activeCol?.kind === 'date' ? 'date' : 'text'}
          list={activeCol ? getDatalistId(activeCol, activeRow?.produto, products) : undefined}
          disabled={!activeRow || !activeCol}
          value={
            editing
              ? draftValue
              : activeCellValue
          }
          onChange={(e) => {
            if (!activeRow || !activeCol) return;
            const val = e.target.value;
            if (editing) {
              setDraftValue(val);
            } else {
              onUpdateCell(activeRow.id, activeCol.key, val);
            }
          }}
          onKeyDown={(e) => {
            if (!activeRow || !activeCol) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              if (editing) {
                commitEdit(activeRow.id, activeCol.key, draftValue);
                setEditing(false);
              }
              moveActiveCell(1, 0);
            }
          }}
          aria-label="Barra de edição da célula ativa"
          placeholder={
            activeRow && activeCol
              ? `Editar "${activeCol.label}"...`
              : 'Clique em qualquer célula para editar diretamente'
          }
          className="flex-1 min-w-0 px-2.5 py-1 bg-white border border-slate-300 rounded text-xs font-mono text-slate-900 placeholder:font-sans placeholder:text-slate-400 disabled:bg-slate-100 disabled:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
        />
        <span className="hidden lg:inline text-[11px] text-slate-500 whitespace-nowrap shrink-0">
          Setas navegam · Enter edita · Ctrl+V cola do Excel
        </span>
      </div>

      {/* Main Continuous 36-Column Grid Container */}
      <div
        ref={scrollContainerRef}
        tabIndex={0}
        onKeyDown={handleGridKeyDown}
        onPaste={handleGridPaste}
        className="flex-1 overflow-auto sheet-scroll relative focus:outline-none"
        data-testid="plan-spreadsheet-scroll"
      >
        <table
          style={{ width: totalTableWidth, minWidth: '100%' }}
          className="table-fixed border-separate border-spacing-0 text-xs text-slate-900"
        >
          <colgroup>
            <col style={{ width: 36 }} />
            <col style={{ width: 44 }} />
            {PLAN_COLUMNS.map((col) => (
              <col key={col.key} style={{ width: columnWidths[col.key] ?? col.defaultWidth }} />
            ))}
            <col style={{ width: 86 }} />
          </colgroup>

          <thead className="sticky top-0 z-20 select-none">
            <tr>
              {/* Select all sticky checkbox */}
              <th
                scope="col"
                className="sticky left-0 z-30 bg-slate-100 border-t-2 border-t-slate-400 border-r border-b border-slate-300 px-1 py-2 text-center align-middle"
              >
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={onToggleSelectAllVisible}
                  aria-label="Selecionar todas as linhas visíveis"
                  className="rounded border-slate-400 text-blue-700 focus:ring-blue-600 cursor-pointer"
                />
              </th>

              {/* Row number sticky column */}
              <th
                scope="col"
                className="sticky left-[36px] z-30 bg-slate-100 border-t-2 border-t-slate-400 border-r border-b border-slate-300 shadow-[2px_0_4px_-2px_rgba(15,23,42,0.12)] px-1 py-2 text-center text-[11px] font-mono font-medium text-slate-500 align-middle"
              >
                #
              </th>

              {/* All 36 Required Columns in exact original sequence */}
              {PLAN_COLUMNS.map((col) => {
                const isSorted = sort?.key === col.key;
                const activeFilter = filters[col.key];
                const hasFilter = Boolean(
                  activeFilter &&
                    ((activeFilter.search && activeFilter.search.trim()) ||
                      activeFilter.selectedValues !== undefined),
                );
                return (
                  <th
                    key={col.key}
                    scope="col"
                    data-col-header={col.index}
                    className={`relative group border-r border-b border-slate-300 px-2 py-1.5 text-left align-middle font-semibold text-slate-800 ${HEADER_TONE_CLASSES[col.tone]}`}
                  >
                    <div className="flex items-start justify-between gap-1 pr-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          const nextDir: SortDirection | null =
                            !isSorted ? 'asc' : sort.direction === 'asc' ? 'desc' : null;
                          onSetSort(nextDir ? { key: col.key, direction: nextDir } : null);
                        }}
                        title={`Clique para ordenar por ${col.label}`}
                        className="text-left flex-1 min-w-0 cursor-pointer hover:text-blue-800 transition-colors"
                      >
                        <span className="block text-[10px] font-mono font-normal text-slate-500 leading-none mb-0.5 tabular-nums">
                          {col.index}
                        </span>
                        <span className="flex items-center gap-1 text-[11px] leading-tight text-slate-900">
                          <span className="line-clamp-2">{col.label}</span>
                          {isSorted &&
                            (sort.direction === 'asc' ? (
                              <ArrowUp className="w-3 h-3 text-blue-700 shrink-0" />
                            ) : (
                              <ArrowDown className="w-3 h-3 text-blue-700 shrink-0" />
                            ))}
                        </span>
                      </button>

                      <button
                        type="button"
                        aria-label={`Filtrar e ordenar ${col.label}`}
                        onClick={(e) => {
                          const rect = (e.currentTarget as HTMLButtonElement).getBoundingClientRect();
                          setFilterPopover((prev) =>
                            prev?.col.key === col.key ? null : { col, rect },
                          );
                        }}
                        className={`p-1 rounded shrink-0 transition-colors cursor-pointer ${
                          hasFilter
                            ? 'bg-blue-700 text-white'
                            : 'text-slate-400 hover:text-slate-800 hover:bg-slate-200/80'
                        }`}
                      >
                        <Filter className="w-3 h-3" />
                      </button>
                    </div>

                    {/* Resize handle */}
                    <div
                      role="separator"
                      aria-orientation="vertical"
                      aria-label={`Redimensionar coluna ${col.label}`}
                      onPointerDown={(e) => handleResizeStart(e, col)}
                      onDoubleClick={() => onResetColumnWidth(col.key)}
                      title="Arraste para ajustar largura (duplo clique para restaurar)"
                      className="w-2 h-full absolute top-0 right-0 cursor-col-resize hover:bg-blue-500/40 active:bg-blue-600/60"
                    />
                  </th>
                );
              })}

              {/* Sticky right row actions column on md+ */}
              <th
                scope="col"
                className="md:sticky md:right-0 z-30 bg-slate-100 border-t-2 border-t-slate-400 border-l border-b border-slate-300 md:shadow-[-2px_0_4px_-2px_rgba(15,23,42,0.12)] px-1 py-2 text-center text-[11px] font-medium text-slate-600 align-middle"
              >
                Ações
              </th>
            </tr>
          </thead>

          <tbody className="bg-white">
            {loading ? (
              Array.from({ length: 6 }).map((_, rIdx) => (
                <tr key={`skeleton-${rIdx}`} className="h-9">
                  <td className="sticky left-0 z-10 bg-white border-r border-slate-200" />
                  <td className="sticky left-[36px] z-10 bg-white border-r border-slate-200" />
                  {PLAN_COLUMNS.slice(0, 36).map((col) => (
                    <td key={col.key} className="border-r border-slate-200 px-2">
                      <div className="h-3.5 bg-slate-100 rounded animate-pulse" />
                    </td>
                  ))}
                  <td className="sticky right-0 z-10 bg-white border-l border-slate-200" />
                </tr>
              ))
            ) : visibleRows.length === 0 ? (
              <tr>
                <td colSpan={PLAN_COLUMNS.length + 3} className="py-16 px-6 text-left md:text-center bg-white">
                  <div className="max-w-md mx-auto">
                    <p className="text-sm font-semibold text-slate-800">
                      {allRows.length === 0
                        ? 'Nenhuma linha cadastrada no plano ainda'
                        : 'Nenhuma linha corresponde aos filtros ativos'}
                    </p>
                    <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                      {allRows.length === 0
                        ? 'Adicione uma nova linha para começar a programar, importe sua planilha Excel com as 36 colunas ou carregue exemplos de referência.'
                        : 'Ajuste os filtros das colunas ou limpe a busca para visualizar os registros.'}
                    </p>
                    {allRows.length === 0 && (
                      <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={onAddEmptyRow}
                          className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded transition-colors cursor-pointer"
                        >
                          Nova linha
                        </button>
                        <button
                          type="button"
                          onClick={onOpenImport}
                          className="px-3.5 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded transition-colors cursor-pointer"
                        >
                          Importar Excel
                        </button>
                        <button
                          type="button"
                          onClick={onLoadDemoRows}
                          className="px-3.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded transition-colors cursor-pointer"
                        >
                          Carregar exemplos
                        </button>
                      </div>
                    )}
                  </div>
                </td>
              </tr>
            ) : (
              visibleRows.map((row, rowIdx) => {
                const isSelected = selectedRowIds.has(row.id);
                const rowBg = isSelected ? 'bg-blue-50/70' : rowIdx % 2 === 1 ? 'bg-slate-50/45' : 'bg-white';
                const batchKey = getPiBatchGroupKey(row);
                const linkedGroup = batchKey ? piBatchGroups.get(batchKey) : undefined;
                const isMixedLinked = Boolean(linkedGroup && linkedGroup.length >= 2);
                const rowIndexTooltip = isMixedLinked
                  ? `ID: ${row.id} · Ordem mista vinculada (${linkedGroup!.length} linhas no mesmo lote PI)`
                  : `ID: ${row.id}`;

                return (
                  <tr
                    key={row.id}
                    data-testid="plan-row"
                    data-row-id={row.id}
                    data-batch-linked={isMixedLinked ? 'true' : undefined}
                    className={`group h-9 ${rowBg} hover:bg-blue-50/40 transition-colors`}
                  >
                    {/* Sticky Checkbox */}
                    <td
                      className={`sticky left-0 z-10 border-r border-b border-slate-200 px-1 text-center ${
                        isSelected ? 'bg-blue-50' : rowIdx % 2 === 1 ? 'bg-slate-50' : 'bg-white'
                      } group-hover:bg-blue-50/60`}
                    >
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => onToggleRowSelection(row.id)}
                        aria-label={`Selecionar linha ${rowIdx + 1}`}
                        className="rounded border-slate-300 text-blue-700 focus:ring-blue-600 cursor-pointer"
                      />
                    </td>

                    {/* Sticky Row Index + subtle PI batch traceability marker */}
                    <td
                      title={rowIndexTooltip}
                      className={`sticky left-[36px] z-10 border-r border-b border-slate-300 shadow-[2px_0_4px_-2px_rgba(15,23,42,0.08)] px-0.5 text-center font-mono text-[11px] tabular-nums ${
                        isMixedLinked ? 'text-blue-700 font-semibold' : 'text-slate-500'
                      } ${
                        isSelected ? 'bg-blue-50' : rowIdx % 2 === 1 ? 'bg-slate-50' : 'bg-white'
                      } group-hover:bg-blue-50/60`}
                    >
                      <div className="flex items-center justify-center gap-0.5">
                        {isMixedLinked && (
                          <GitFork
                            aria-label="Ordem mista vinculada"
                            className="w-2.5 h-2.5 text-blue-700 shrink-0"
                          />
                        )}
                        <span>{rowIdx + 1}</span>
                      </div>
                    </td>

                    {/* 36 Editable Cells */}
                    {PLAN_COLUMNS.map((col, colIdx) => {
                      const isActive = activeCell?.rowId === row.id && activeCell.colIndex === colIdx;
                      const isEditingThis = isActive && editing;
                      const rawValue = row[col.key] ?? '';
                      const displayValue = formatCellValueForDisplay(rawValue, col);
                      const isMono = col.kind === 'code' || col.kind === 'number' || col.kind === 'date';
                      const statusTint = col.kind === 'status' ? getStatusCellStyle(col.key, rawValue) : '';
                      const needsStatusReview =
                        (col.key === 'statusPi' || col.key === 'statusPa') &&
                        isNonStandardStatus(col.key, rawValue);
                      const hasRoundedDiff =
                        col.kind === 'number' &&
                        rawValue !== '' &&
                        (rawValue.includes(',') || (rawValue.includes('.') && !/^\d{1,3}(\.\d{3})+$/.test(rawValue.trim())));
                      const cellTooltip = needsStatusReview
                        ? `${rawValue} — Valor fora da lista oficial. Revise manualmente.`
                        : hasRoundedDiff
                          ? `Exibido: ${displayValue} · Valor exato: ${rawValue}`
                          : displayValue || undefined;

                      return (
                        <td
                          key={col.key}
                          data-cell={`${row.id}:${colIdx}`}
                          data-review-required={needsStatusReview ? 'true' : undefined}
                          onClick={() => {
                            if (isEditingThis) return;
                            if (isActive) {
                              startEditing(row.id, colIdx);
                            } else {
                              setActiveCell({ rowId: row.id, colIndex: colIdx });
                              setEditing(false);
                            }
                          }}
                          onDoubleClick={() => startEditing(row.id, colIdx)}
                          title={cellTooltip}
                          className={`border-r border-b border-slate-200 p-0 relative cursor-cell ${statusTint} ${
                            needsStatusReview ? 'outline-1 -outline-offset-1 outline-amber-400/80' : ''
                          } ${
                            isActive ? 'ring-2 ring-inset ring-blue-700 z-[5]' : ''
                          }`}
                        >
                          {isEditingThis ? (
                            col.key === 'produto' && !manualProductMode ? (
                              <select
                                ref={editorSelectRef}
                                value={draftValue}
                                onChange={(e) => {
                                  const selected = e.target.value;
                                  if (selected === MANUAL_PRODUCT_SENTINEL) {
                                    setManualProductMode(true);
                                    return;
                                  }
                                  setDraftValue(selected);
                                  commitEdit(row.id, col.key, selected);
                                  setEditing(false);
                                }}
                                onBlur={() => {
                                  setEditing(false);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Escape') {
                                    e.preventDefault();
                                    setDraftValue(rawValue);
                                    setEditing(false);
                                  } else if (e.key === 'Tab') {
                                    e.preventDefault();
                                    setEditing(false);
                                    moveActiveCell(0, e.shiftKey ? -1 : 1);
                                  }
                                }}
                                aria-label={`Selecionar Produto da linha ${rowIdx + 1}`}
                                className="w-full h-9 px-1.5 bg-white text-xs text-slate-900 focus:outline-none cursor-pointer"
                              >
                                <option value="">Selecione um produto...</option>
                                {products.map((p) => (
                                  <option key={p.id} value={p.name}>
                                    {p.name}
                                  </option>
                                ))}
                                {draftValue !== '' &&
                                  !products.some((p) => p.name === draftValue) && (
                                    <option value={draftValue}>{draftValue}</option>
                                  )}
                                <option value={MANUAL_PRODUCT_SENTINEL}>
                                  Digitar manualmente...
                                </option>
                              </select>
                            ) : col.key === 'skuPa' &&
                              !manualSkuPaMode &&
                              Boolean(findProductByName(row.produto, products)?.skuPaVariants.length) ? (
                              <select
                                ref={editorSelectRef}
                                value={draftValue}
                                onChange={(e) => {
                                  const selected = e.target.value;
                                  if (selected === MANUAL_SKU_PA_SENTINEL) {
                                    setManualSkuPaMode(true);
                                    return;
                                  }
                                  setDraftValue(selected);
                                  commitEdit(row.id, col.key, selected);
                                  setEditing(false);
                                }}
                                onBlur={() => {
                                  setEditing(false);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Escape') {
                                    e.preventDefault();
                                    setDraftValue(rawValue);
                                    setEditing(false);
                                  } else if (e.key === 'Tab') {
                                    e.preventDefault();
                                    setEditing(false);
                                    moveActiveCell(0, e.shiftKey ? -1 : 1);
                                  }
                                }}
                                aria-label={`Selecionar SKU PA da linha ${rowIdx + 1}`}
                                className="w-full h-9 px-1.5 bg-white text-xs font-mono text-slate-900 focus:outline-none cursor-pointer"
                              >
                                <option value="">Selecione o SKU PA...</option>
                                {(findProductByName(row.produto, products)?.skuPaVariants ?? []).map((v, i) => (
                                  <option key={`${v.market}-${v.skuPa}-${i}`} value={v.skuPa}>
                                    {`${v.skuPa} - ${v.market}`}
                                  </option>
                                ))}
                                {draftValue !== '' &&
                                  !(findProductByName(row.produto, products)?.skuPaVariants ?? []).some(
                                    (v) => v.skuPa === draftValue,
                                  ) && (
                                    <option value={draftValue}>{draftValue}</option>
                                  )}
                                <option value={MANUAL_SKU_PA_SENTINEL}>
                                  Digitar manualmente...
                                </option>
                              </select>
                            ) : col.key === 'statusPi' || col.key === 'statusPa' ? (
                              <select
                                ref={editorSelectRef}
                                value={draftValue}
                                onChange={(e) => {
                                  const selected = e.target.value;
                                  setDraftValue(selected);
                                  commitEdit(row.id, col.key, selected);
                                  setEditing(false);
                                }}
                                onBlur={() => {
                                  setEditing(false);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Escape') {
                                    e.preventDefault();
                                    setDraftValue(rawValue);
                                    setEditing(false);
                                  } else if (e.key === 'Tab') {
                                    e.preventDefault();
                                    setEditing(false);
                                    moveActiveCell(0, e.shiftKey ? -1 : 1);
                                  }
                                }}
                                aria-label={`Selecionar ${col.label} da linha ${rowIdx + 1}`}
                                className="w-full h-9 px-1.5 bg-white text-xs text-slate-900 focus:outline-none cursor-pointer"
                              >
                                <option value="">(Vazio)</option>
                                {(col.key === 'statusPi' ? STATUS_PI_OPTIONS : STATUS_PA_OPTIONS).map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                                {draftValue !== '' &&
                                  isNonStandardStatus(col.key, draftValue) && (
                                    <option value={draftValue}>
                                      {`${draftValue} (revisar)`}
                                    </option>
                                  )}
                              </select>
                            ) : col.key === 'biorreator' ? (
                              <select
                                ref={editorSelectRef}
                                value={draftValue}
                                onChange={(e) => {
                                  const selected = e.target.value;
                                  setDraftValue(selected);
                                  commitEdit(row.id, col.key, selected);
                                  setEditing(false);
                                }}
                                onBlur={() => {
                                  setEditing(false);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Escape') {
                                    e.preventDefault();
                                    setDraftValue(rawValue);
                                    setEditing(false);
                                  } else if (e.key === 'Tab') {
                                    e.preventDefault();
                                    setEditing(false);
                                    moveActiveCell(0, e.shiftKey ? -1 : 1);
                                  }
                                }}
                                aria-label={`Selecionar Biorreator da linha ${rowIdx + 1}`}
                                className="w-full h-9 px-1.5 bg-white text-xs text-slate-900 focus:outline-none cursor-pointer"
                              >
                                <option value="">(Vazio)</option>
                                {BIORREATOR_OPTIONS.map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                                {draftValue !== '' &&
                                  !BIORREATOR_OPTIONS.includes(draftValue) && (
                                    <option value={draftValue}>{draftValue}</option>
                                  )}
                              </select>
                            ) : (
                              <input
                                ref={editorInputRef}
                                type={col.kind === 'date' ? 'date' : 'text'}
                                list={getDatalistId(col, row.produto, products)}
                                maxLength={col.maxLength}
                                value={draftValue}
                                onChange={(e) => setDraftValue(e.target.value)}
                                onBlur={() => {
                                  commitEdit(row.id, col.key, draftValue);
                                  setEditing(false);
                                  setManualProductMode(false);
                                  setManualSkuPaMode(false);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    commitEdit(row.id, col.key, draftValue);
                                    setEditing(false);
                                    setManualProductMode(false);
                                    setManualSkuPaMode(false);
                                    moveActiveCell(e.shiftKey ? -1 : 1, 0);
                                  } else if (e.key === 'Tab') {
                                    e.preventDefault();
                                    commitEdit(row.id, col.key, draftValue);
                                    setEditing(false);
                                    setManualProductMode(false);
                                    setManualSkuPaMode(false);
                                    moveActiveCell(0, e.shiftKey ? -1 : 1);
                                  } else if (e.key === 'Escape') {
                                    e.preventDefault();
                                    setDraftValue(rawValue);
                                    setEditing(false);
                                    setManualProductMode(false);
                                    setManualSkuPaMode(false);
                                  }
                                }}
                                aria-label={`Editar ${col.label} da linha ${rowIdx + 1}`}
                                className={`w-full h-9 px-2 bg-white text-xs text-slate-900 focus:outline-none ${
                                  isMono ? 'font-mono tabular-nums' : 'font-sans'
                                } ${col.align === 'right' ? 'text-right' : 'text-left'}`}
                              />
                            )
                          ) : (
                            <div
                              className={`h-9 px-2 flex items-center gap-1 text-xs ${
                                col.align === 'right' ? 'justify-end text-right' : 'justify-start text-left'
                              } ${isMono ? 'font-mono tabular-nums' : 'font-sans'}`}
                            >
                              {needsStatusReview && (
                                <AlertTriangle
                                  aria-label="Valor fora da lista oficial"
                                  className="w-3 h-3 text-amber-700 shrink-0"
                                />
                              )}
                              <span
                                className={`truncate flex-1 ${
                                  rawValue ? (statusTint ? '' : 'text-slate-900') : 'text-slate-300'
                                }`}
                              >
                                {displayValue}
                              </span>
                              {(col.key === 'produto' ||
                                col.key === 'biorreator' ||
                                col.key === 'statusPi' ||
                                col.key === 'statusPa' ||
                                (col.key === 'skuPa' &&
                                  Boolean(findProductByName(row.produto, products)?.skuPaVariants.length))) && (
                                <ChevronDown
                                  aria-hidden="true"
                                  className="w-3 h-3 text-slate-400 shrink-0 opacity-60 group-hover:opacity-100"
                                />
                              )}
                            </div>
                          )}
                        </td>
                      );
                    })}

                    {/* Sticky Row Actions on md+ */}
                    <td
                      className={`md:sticky md:right-0 z-10 border-l border-b border-slate-300 md:shadow-[-2px_0_4px_-2px_rgba(15,23,42,0.08)] px-1 text-center ${
                        isSelected ? 'bg-blue-50' : rowIdx % 2 === 1 ? 'bg-slate-50' : 'bg-white'
                      } group-hover:bg-blue-50/60`}
                    >
                      <div className="flex items-center justify-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => onCreateMixedOrder(row.id)}
                          aria-label={`Criar ordem mista na linha ${rowIdx + 1}`}
                          title="Ordem mista: adicionar outro destino PA ao mesmo lote PI (sem duplicar volume PI)"
                          className="p-1 text-slate-500 hover:text-blue-700 hover:bg-blue-100/70 rounded transition-colors cursor-pointer"
                        >
                          <GitFork className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDuplicateRow(row.id)}
                          aria-label={`Duplicar linha ${rowIdx + 1}`}
                          title="Duplicar linha (cópia completa)"
                          className="p-1 text-slate-500 hover:text-blue-700 hover:bg-blue-100/70 rounded transition-colors cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteRow(row.id)}
                          aria-label={`Excluir linha ${rowIdx + 1}`}
                          title="Excluir linha"
                          className="p-1 text-slate-500 hover:text-rose-700 hover:bg-rose-100/70 rounded transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Quiet horizontal section jump bar (single continuous table, smooth scroll only) */}
      <div className="px-3 py-1.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-4 text-[11px] text-slate-600 shrink-0 overflow-x-auto">
        <div className="flex items-center gap-3 whitespace-nowrap">
          <span className="text-slate-400">Rolar para:</span>
          {[
            { label: 'PI (1–14)', colIndex: 1 },
            { label: 'PA (15–28)', colIndex: 15 },
            { label: 'Perdas PI (29–32)', colIndex: 29 },
            { label: 'Perdas PA (33–36)', colIndex: 33 },
          ].map((sec, idx) => (
            <span key={sec.colIndex} className="inline-flex items-center gap-3">
              {idx > 0 && (
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
              )}
              <button
                type="button"
                onClick={() => {
                  const scroller = scrollContainerRef.current;
                  const target = scroller?.querySelector(
                    `th[data-col-header="${sec.colIndex}"]`,
                  ) as HTMLElement | null;
                  if (scroller && target) {
                    const leftOffset = sec.colIndex === 1 ? 0 : Math.max(0, target.offsetLeft - 82);
                    scroller.scrollTo({ left: leftOffset, behavior: 'smooth' });
                  }
                }}
                className="hover:text-blue-700 hover:underline transition-colors cursor-pointer"
              >
                {sec.label}
              </button>
            </span>
          ))}
        </div>
        <span className="hidden md:inline text-slate-400 whitespace-nowrap">
          Arraste a borda do cabeçalho para ajustar largura · Duplo clique restaura
        </span>
      </div>

      {/* Filter & Sort Popover */}
      {filterPopover && (
        <ColumnFilterPopover
          column={filterPopover.col}
          rows={allRows}
          anchorRect={filterPopover.rect}
          currentFilter={filters[filterPopover.col.key]}
          currentSortDir={sort?.key === filterPopover.col.key ? sort.direction : null}
          onApplyFilter={(f) => onSetFilter(filterPopover.col.key, f)}
          onSort={(dir) => onSetSort(dir ? { key: filterPopover.col.key, direction: dir } : null)}
          onClose={() => setFilterPopover(null)}
        />
      )}
    </div>
  );
}
