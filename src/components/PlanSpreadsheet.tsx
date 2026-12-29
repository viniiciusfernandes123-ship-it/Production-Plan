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
  DECIMAL_PRESERVING_NUMBER_KEYS,
  findProductByName,
  formatCellValueForDisplay,
  formatRowsToTsv,
  getPiBatchGroupKey,
  isNonStandardStatus,
  normalizeCellString,
} from '../utils/planLogic';
import {
  getMixedOrderDestinationLabel,
  isMixedOrderRow,
} from '../utils/mixedOrderLogic';
import {
  buildBulkPastePlan,
  buildClearSelectionPatches,
  cellCoordKey,
  countUniqueSelectedCells,
  getSelectionEdges,
  isMultiCellClipboardText,
  parseClipboardTsv,
  serializeSelectionToTsv,
  type BatchRowPatch,
  type CellCoord,
  type InvalidPasteCell,
  type SelectionRange,
} from '../utils/spreadsheetGridLogic';
import { ColumnFilterPopover } from './ColumnFilterPopover';

interface ActiveCell {
  rowId: string;
  colIndex: number; // 0..36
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
  onApplyBatchPatches: (patches: BatchRowPatch[], label: string) => void;
  onUndo: () => void;
  onPasteMatrixAtCell: (startRowIndex: number, startColIndex: number, rows: Partial<PlanRowFields>[]) => void;
  onDuplicateRow: (rowId: string) => void;
  onCreateMixedOrder: (rowId: string) => void;
  onDeleteRow: (rowId: string) => void;
  onNotify: (msg: string) => void;
  onValidationError: (msg: string) => void;
  onAddEmptyRow: () => void;
  onOpenImport: () => void;
  onLoadDemoRows: () => void;
  readOnly?: boolean;
}

interface PlanHeaderGroupDef {
  id: PlanColumnDef['tone'];
  label: string;
  colSpan: number;
  startIndex: number;
  endIndex: number;
  className: string;
}

const PLAN_COLUMN_GROUPS: PlanHeaderGroupDef[] = [
  {
    id: 'pi',
    label: 'Planejamento e Execução de PI',
    colSpan: 14,
    startIndex: 1,
    endIndex: 14,
    className: 'bg-[#DBEAFE] text-[#0d2137] border-r-2 border-r-slate-300',
  },
  {
    id: 'pa',
    label: 'Planejamento e Execução de PA',
    colSpan: 14,
    startIndex: 15,
    endIndex: 28,
    className: 'bg-[#DCFCE7] text-[#14532D] border-r-2 border-r-slate-300',
  },
  {
    id: 'loss_pi',
    label: 'Impactos e Desvios de PI',
    colSpan: 5,
    startIndex: 29,
    endIndex: 33,
    className: 'bg-[#FFEDD5] text-[#7C2D12] border-r-2 border-r-slate-300',
  },
  {
    id: 'loss_pa',
    label: 'Impactos e Desvios de PA',
    colSpan: 4,
    startIndex: 34,
    endIndex: 37,
    className: 'bg-[#FEE2E2] text-[#7F1D1D]',
  },
];

const GROUP_END_INDICES = new Set(PLAN_COLUMN_GROUPS.slice(0, -1).map((g) => g.endIndex));

const HEADER_TONE_CLASSES: Record<PlanColumnDef['tone'], string> = {
  pi: 'bg-slate-50',
  pa: 'bg-slate-50',
  loss_pi: 'bg-slate-50',
  loss_pa: 'bg-slate-50',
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
  if (col.key === 'biorreator' || col.key === 'biorreatorImpactadoPi') return 'pcp-datalist-biorreator';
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
  onApplyBatchPatches,
  onUndo,
  onDuplicateRow,
  onCreateMixedOrder,
  onDeleteRow,
  onNotify,
  onValidationError,
  onAddEmptyRow,
  onOpenImport,
  onLoadDemoRows,
  readOnly = false,
}: PlanSpreadsheetProps) {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const editorInputRef = useRef<HTMLInputElement>(null);
  const editorSelectRef = useRef<HTMLSelectElement>(null);
  const [activeCell, setActiveCell] = useState<ActiveCell | null>(null);
  const [anchorCoord, setAnchorCoord] = useState<CellCoord | null>(null);
  const [selectionRanges, setSelectionRanges] = useState<SelectionRange[]>([]);
  const [invalidCells, setInvalidCells] = useState<Map<string, InvalidPasteCell>>(() => new Map());
  const [editing, setEditing] = useState(false);
  const [manualProductMode, setManualProductMode] = useState(false);
  const [manualSkuPaMode, setManualSkuPaMode] = useState(false);
  const [draftValue, setDraftValue] = useState('');
  const [formulaBarDraft, setFormulaBarDraft] = useState<string | null>(null);
  const [filterPopover, setFilterPopover] = useState<{
    col: PlanColumnDef;
    rect: DOMRect;
  } | null>(null);
  const skipNextInlineBlurRef = useRef(false);
  const skipNextFormulaBlurRef = useRef(false);
  const isDraggingRef = useRef(false);
  const dragBaseRangesRef = useRef<SelectionRange[]>([]);
  const dragStartRef = useRef<CellCoord | null>(null);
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
  const activeRowIndex = activeCell ? visibleRowIndexMap.get(activeCell.rowId) ?? -1 : -1;

  const effectiveRanges = useMemo<SelectionRange[]>(() => {
    if (selectionRanges.length > 0) return selectionRanges;
    if (activeCell && activeRowIndex >= 0) {
      const coord: CellCoord = { rowIndex: activeRowIndex, colIndex: activeCell.colIndex };
      return [{ start: coord, end: coord }];
    }
    return [];
  }, [selectionRanges, activeCell, activeRowIndex]);

  const selectedCellCount = useMemo(
    () => countUniqueSelectedCells(effectiveRanges, visibleRows.length, PLAN_COLUMNS.length),
    [effectiveRanges, visibleRows.length],
  );

  // Stop drag selection reliably on pointer/mouse release anywhere in the window
  useEffect(() => {
    const handleMouseUp = () => {
      if (isDraggingRef.current) {
        isDraggingRef.current = false;
        dragStartRef.current = null;
      }
    };
    window.addEventListener('mouseup', handleMouseUp);
    return () => window.removeEventListener('mouseup', handleMouseUp);
  }, []);

  // Immediately leave inline edit mode if the session is downgraded to read-only
  useEffect(() => {
    if (readOnly && editing) {
      setEditing(false);
    }
  }, [readOnly, editing]);

  // Clear invalid cell highlight when row set shrinks/changes filters
  useEffect(() => {
    setInvalidCells((prev) => {
      if (prev.size === 0) return prev;
      const validIds = new Set(visibleRows.map((r) => r.id));
      let changed = false;
      const next = new Map(prev);
      for (const [k, v] of next.entries()) {
        if (!validIds.has(v.rowId)) {
          next.delete(k);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [visibleRows]);

  const allVisibleSelected =
    visibleRows.length > 0 && visibleRows.every((r) => selectedRowIds.has(r.id));

  const piBatchGroups = useMemo(() => buildPiBatchGroups(allRows), [allRows]);

  const totalTableWidth = useMemo(() => {
    const colsWidth = PLAN_COLUMNS.reduce((sum, c) => sum + (columnWidths[c.key] ?? c.defaultWidth), 0);
    // checkbox (36) + row index (44) + actions (86 when editable)
    return 36 + 44 + (readOnly ? 0 : 86) + colsWidth;
  }, [columnWidths, readOnly]);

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
      if (readOnly) return;
      const targetRow = visibleRows.find((r) => r.id === rowId);
      if (!targetRow) return;
      const cleaned = normalizeCellString(value, key);
      if ((targetRow[key] ?? '') !== cleaned) {
        onUpdateCell(rowId, key, cleaned);
      }
      if (invalidCells.size > 0) {
        setInvalidCells(new Map());
      }
    },
    [readOnly, visibleRows, onUpdateCell, invalidCells.size],
  );

  // Move focus helper (supports wrapping on Tab and range extension on Shift+Arrow)
  const moveActiveCell = useCallback(
    (dRow: number, dCol: number, options?: { extend?: boolean; wrapHorizontal?: boolean }) => {
      if (!activeCell || visibleRows.length === 0) return;
      const curRowIdx = visibleRowIndexMap.get(activeCell.rowId) ?? 0;
      let nextRowIdx = curRowIdx + dRow;
      let nextColIdx = activeCell.colIndex + dCol;

      if (options?.wrapHorizontal) {
        if (nextColIdx >= PLAN_COLUMNS.length) {
          if (nextRowIdx < visibleRows.length - 1) {
            nextColIdx = 0;
            nextRowIdx += 1;
          } else {
            nextColIdx = PLAN_COLUMNS.length - 1;
          }
        } else if (nextColIdx < 0) {
          if (nextRowIdx > 0) {
            nextColIdx = PLAN_COLUMNS.length - 1;
            nextRowIdx -= 1;
          } else {
            nextColIdx = 0;
          }
        }
      }

      nextRowIdx = Math.max(0, Math.min(visibleRows.length - 1, nextRowIdx));
      nextColIdx = Math.max(0, Math.min(PLAN_COLUMNS.length - 1, nextColIdx));
      const nextRow = visibleRows[nextRowIdx];
      const nextCoord: CellCoord = { rowIndex: nextRowIdx, colIndex: nextColIdx };

      setActiveCell({ rowId: nextRow.id, colIndex: nextColIdx });
      setEditing(false);

      if (options?.extend) {
        const base = anchorCoord ?? { rowIndex: curRowIdx, colIndex: activeCell.colIndex };
        if (!anchorCoord) setAnchorCoord(base);
        setSelectionRanges([{ start: base, end: nextCoord }]);
      } else {
        setAnchorCoord(nextCoord);
        setSelectionRanges([{ start: nextCoord, end: nextCoord }]);
      }

      // Ensure cell scrolls into view cleanly
      requestAnimationFrame(() => {
        const el = scrollContainerRef.current?.querySelector(
          `[data-cell="${nextRow.id}:${nextColIdx}"]`,
        ) as HTMLElement | null;
        el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      });
    },
    [activeCell, anchorCoord, visibleRows, visibleRowIndexMap],
  );

  // Start editing a specific cell
  const startEditing = useCallback(
    (rowId: string, colIndex: number, initialOverride?: string) => {
      if (readOnly) return;
      const row = visibleRows.find((r) => r.id === rowId);
      const col = PLAN_COLUMNS[colIndex];
      if (!row || !col) return;
      const rIdx = visibleRowIndexMap.get(rowId) ?? 0;
      const coord: CellCoord = { rowIndex: rIdx, colIndex };
      setActiveCell({ rowId, colIndex });
      setAnchorCoord(coord);
      setSelectionRanges([{ start: coord, end: coord }]);
      setDraftValue(initialOverride !== undefined ? initialOverride : row[col.key] ?? '');
      // If user started typing directly into Produto or SKU PA, open manual text mode; otherwise open dropdown
      setManualProductMode(col.key === 'produto' && initialOverride !== undefined);
      setManualSkuPaMode(col.key === 'skuPa' && initialOverride !== undefined);
      setEditing(true);
    },
    [readOnly, visibleRows, visibleRowIndexMap],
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

  // Global grid keyboard shortcuts (navigation, selection, copy, cut, undo, clear)
  const handleGridKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const isInput =
      target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT';

    // Let active inline editor or formula bar handle typing
    if (isInput || editing) return;

    const mod = e.ctrlKey || e.metaKey;
    const keyLower = e.key.toLowerCase();

    // Ctrl+Z: Atomic Undo (works even if active cell was cleared)
    if (mod && keyLower === 'z' && !e.shiftKey) {
      if (readOnly) return;
      e.preventDefault();
      setInvalidCells(new Map());
      onUndo();
      return;
    }

    if (!activeCell || !activeRow || !activeCol) return;

    // Ctrl+C: Copy selected cell range (or checked rows if no cell range > 1)
    if (mod && keyLower === 'c') {
      e.preventDefault();
      if (selectedCellCount > 1) {
        const res = serializeSelectionToTsv(visibleRows, effectiveRanges, PLAN_COLUMNS);
        void navigator.clipboard?.writeText(res.tsv);
        onNotify(
          `${res.cellCount} célula(s) copiada(s) (${res.rowCount}×${res.colCount}) no formato Excel.`,
        );
      } else if (selectedRowIds.size > 0) {
        const chosen = visibleRows.filter((r) => selectedRowIds.has(r.id));
        const tsv = formatRowsToTsv(chosen, false);
        void navigator.clipboard?.writeText(tsv);
        onNotify(`${chosen.length} linha(s) copiada(s) para a área de transferência.`);
      } else {
        const res = serializeSelectionToTsv(visibleRows, effectiveRanges, PLAN_COLUMNS);
        void navigator.clipboard?.writeText(res.tsv);
        onNotify(`Célula "${activeCol.label}" copiada.`);
      }
      return;
    }

    // Ctrl+X: Cut selected cells (copy + clear undoably)
    if (mod && keyLower === 'x') {
      if (readOnly) return;
      e.preventDefault();
      const res = serializeSelectionToTsv(visibleRows, effectiveRanges, PLAN_COLUMNS);
      void navigator.clipboard?.writeText(res.tsv);
      const { patches, clearedCells } = buildClearSelectionPatches(
        visibleRows,
        effectiveRanges,
        PLAN_COLUMNS,
      );
      if (patches.length > 0) {
        onApplyBatchPatches(patches, 'recorte de células');
      }
      setInvalidCells(new Map());
      onNotify(
        clearedCells > 0
          ? `${res.cellCount} célula(s) recortada(s) (${clearedCells} limpa(s)). Use Ctrl+Z para desfazer.`
          : `${res.cellCount} célula(s) copiada(s).`,
      );
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      moveActiveCell(1, 0, { extend: e.shiftKey });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      moveActiveCell(-1, 0, { extend: e.shiftKey });
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      moveActiveCell(0, 1, { extend: e.shiftKey });
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      moveActiveCell(0, -1, { extend: e.shiftKey });
    } else if (e.key === 'Tab') {
      e.preventDefault();
      moveActiveCell(0, e.shiftKey ? -1 : 1, { wrapHorizontal: true });
    } else if (e.key === 'Enter') {
      // Enter avança para a célula abaixo (edição é via duplo clique ou digitação)
      e.preventDefault();
      moveActiveCell(e.shiftKey ? -1 : 1, 0);
    } else if (e.key === 'F2') {
      if (readOnly) return;
      e.preventDefault();
      startEditing(activeCell.rowId, activeCell.colIndex);
    } else if (e.key === 'Escape') {
      if (invalidCells.size > 0) {
        setInvalidCells(new Map());
      } else if (activeRowIndex >= 0) {
        const coord: CellCoord = { rowIndex: activeRowIndex, colIndex: activeCell.colIndex };
        setAnchorCoord(coord);
        setSelectionRanges([{ start: coord, end: coord }]);
      }
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      if (readOnly) return;
      e.preventDefault();
      if (selectedCellCount > 1) {
        const { patches, clearedCells } = buildClearSelectionPatches(
          visibleRows,
          effectiveRanges,
          PLAN_COLUMNS,
        );
        if (patches.length > 0) {
          onApplyBatchPatches(patches, 'exclusão de células');
          onNotify(`${clearedCells} célula(s) limpa(s). Use Ctrl+Z para desfazer.`);
        }
      } else if ((activeRow[activeCol.key] ?? '') !== '') {
        onUpdateCell(activeCell.rowId, activeCol.key, '');
      }
      if (invalidCells.size > 0) {
        setInvalidCells(new Map());
      }
    } else if (
      !readOnly &&
      e.key.length === 1 &&
      !mod &&
      !e.altKey &&
      activeCol.kind !== 'date'
    ) {
      e.preventDefault();
      startEditing(activeCell.rowId, activeCell.colIndex, e.key);
    }
  };

  // Reset buffered formula-bar draft whenever active cell changes
  useEffect(() => {
    setFormulaBarDraft(null);
  }, [activeCell?.rowId, activeCell?.colIndex]);

  const executeClipboardPaste = useCallback(
    (rawText: string, anchor: CellCoord, rangesOverride?: SelectionRange[]) => {
      if (readOnly || !rawText) return;
      const matrix = parseClipboardTsv(rawText);
      if (matrix.length === 0) return;

      const plan = buildBulkPastePlan({
        visibleRows,
        activeCell: anchor,
        ranges: rangesOverride ?? effectiveRanges,
        matrix,
        products,
        columns: PLAN_COLUMNS,
      });

      if (!plan.ok) {
        const nextInvalid = new Map<string, InvalidPasteCell>();
        for (const inv of plan.invalidCells) {
          nextInvalid.set(cellCoordKey(inv.rowId, inv.colIndex), inv);
        }
        setInvalidCells(nextInvalid);
        onValidationError(plan.errorMessage ?? 'Colagem bloqueada por dados inválidos.');
        return;
      }

      setInvalidCells(new Map());

      // Highlight pasted destination rectangle when pasting a multi-cell matrix
      if (plan.mode === 'matrix' && (matrix.length > 1 || (matrix[0]?.length ?? 0) > 1)) {
        const maxCols = Math.max(...matrix.map((r) => r.length));
        const endCoord: CellCoord = {
          rowIndex: Math.min(visibleRows.length - 1, anchor.rowIndex + matrix.length - 1),
          colIndex: Math.min(PLAN_COLUMNS.length - 1, anchor.colIndex + maxCols - 1),
        };
        setAnchorCoord(anchor);
        setSelectionRanges([{ start: anchor, end: endCoord }]);
      }

      if (plan.patches.length === 0) {
        onNotify('Os valores colados já correspondem aos dados atuais.');
        return;
      }

      const label = plan.mode === 'single-fill' ? 'preenchimento em massa' : 'colagem em massa';
      onApplyBatchPatches(plan.patches, label);

      const statusNotes: string[] = [];
      if (plan.statusPiAutoUpdatedCount > 0) {
        statusNotes.push(`${plan.statusPiAutoUpdatedCount} Status PI → Análise CQ`);
      }
      if (plan.statusPaAutoUpdatedCount > 0) {
        statusNotes.push(`${plan.statusPaAutoUpdatedCount} Status PA → Finalizado`);
      }
      const suffix = statusNotes.length > 0 ? ` (${statusNotes.join(', ')})` : '';
      onNotify(
        `Colagem concluída: ${plan.affectedCells} célula(s) em ${plan.patches.length} linha(s)${suffix}.`,
      );
    },
    [
      effectiveRanges,
      onApplyBatchPatches,
      onNotify,
      onValidationError,
      products,
      readOnly,
      visibleRows,
    ],
  );

  // Native paste directly onto the spreadsheet grid (atomic validation + single-fill + matrix paste)
  const handleGridPaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    if (readOnly) return;
    const target = e.target as HTMLElement;
    const isInput = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA';
    if (isInput || editing) return;
    if (!activeCell || activeRowIndex < 0) return;

    const text = e.clipboardData.getData('text/plain');
    if (!text) return;

    e.preventDefault();
    executeClipboardPaste(text, { rowIndex: activeRowIndex, colIndex: activeCell.colIndex });
  };

  return (
    <div className="flex flex-col flex-1 min-h-0 mx-3 my-2.5 bg-white border border-slate-200 rounded-lg overflow-hidden">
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
          disabled={readOnly || !activeRow || !activeCol}
          value={
            editing
              ? draftValue
              : formulaBarDraft !== null
                ? formulaBarDraft
                : activeCellValue
          }
          onChange={(e) => {
            if (readOnly || !activeRow || !activeCol) return;
            const val = e.target.value;
            if (editing) {
              setDraftValue(val);
            } else if (activeCol.kind === 'date') {
              setFormulaBarDraft(null);
              commitEdit(activeRow.id, activeCol.key, val);
            } else {
              setFormulaBarDraft(val);
            }
          }}
          onPaste={(e) => {
            if (readOnly || !activeCell || activeRowIndex < 0) return;
            const pastedText = e.clipboardData.getData('text/plain');
            if (isMultiCellClipboardText(pastedText)) {
              e.preventDefault();
              e.stopPropagation();
              skipNextFormulaBlurRef.current = true;
              setFormulaBarDraft(null);
              setEditing(false);
              setManualProductMode(false);
              setManualSkuPaMode(false);
              const anchor: CellCoord = {
                rowIndex: activeRowIndex,
                colIndex: activeCell.colIndex,
              };
              executeClipboardPaste(pastedText, anchor, [{ start: anchor, end: anchor }]);
              e.currentTarget.blur();
            }
          }}
          onBlur={() => {
            if (skipNextFormulaBlurRef.current) {
              skipNextFormulaBlurRef.current = false;
              return;
            }
            if (readOnly || !activeRow || !activeCol) return;
            if (!editing && formulaBarDraft !== null) {
              const valueToCommit = formulaBarDraft;
              setFormulaBarDraft(null);
              commitEdit(activeRow.id, activeCol.key, valueToCommit);
            }
          }}
          onKeyDown={(e) => {
            if (readOnly || !activeRow || !activeCol) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              skipNextFormulaBlurRef.current = true;
              if (editing) {
                commitEdit(activeRow.id, activeCol.key, draftValue);
                setEditing(false);
              } else if (formulaBarDraft !== null) {
                const valueToCommit = formulaBarDraft;
                setFormulaBarDraft(null);
                commitEdit(activeRow.id, activeCol.key, valueToCommit);
              }
              moveActiveCell(1, 0);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              skipNextFormulaBlurRef.current = true;
              setFormulaBarDraft(null);
              if (editing) {
                setDraftValue(activeCellValue);
                setEditing(false);
              }
              e.currentTarget.blur();
            }
          }}
          aria-label="Barra de edição da célula ativa"
          placeholder={
            readOnly
              ? 'Modo consulta — somente leitura'
              : activeRow && activeCol
                ? `Editar "${activeCol.label}"...`
                : 'Clique em qualquer célula para editar diretamente'
          }
          className="flex-1 min-w-0 px-2.5 py-1 bg-white border border-slate-300 rounded text-xs font-mono text-slate-900 placeholder:font-sans placeholder:text-slate-400 disabled:bg-slate-100 disabled:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
        />
        {selectedCellCount > 1 && (
          <span
            data-testid="selected-cells-count"
            className="px-1.5 py-0.5 bg-blue-50 border border-blue-200 rounded text-[11px] font-mono tabular-nums text-blue-800 whitespace-nowrap shrink-0"
          >
            {selectedCellCount} cél.
          </span>
        )}
        <span className="hidden lg:inline text-[11px] text-slate-500 whitespace-nowrap shrink-0">
          {readOnly
            ? 'Setas navegam · Shift/Ctrl seleciona · Ctrl+C copia · Somente leitura'
            : 'Setas navegam · Shift/Ctrl seleciona · Enter desce · Duplo clique edita · Ctrl+C/V/X/Z'}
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
            {!readOnly && <col style={{ width: 86 }} />}
          </colgroup>

          <thead className="sticky top-0 z-20 select-none">
            {/* Nível 1: Agrupamento visual por etapas do processo produtivo */}
            <tr>
              {/* Select all sticky checkbox (auxiliary column, outside 36-column count) */}
              <th
                scope="col"
                rowSpan={2}
                className="sticky left-0 z-30 bg-slate-50 border-r border-b border-slate-200 px-1 py-2 text-center align-middle"
              >
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={onToggleSelectAllVisible}
                  aria-label="Selecionar todas as linhas visíveis"
                  className="rounded border-slate-400 text-[#0d2137] focus:ring-[#0d2137] cursor-pointer"
                />
              </th>

              {/* Row number sticky column (auxiliary column, outside 36-column count) */}
              <th
                scope="col"
                rowSpan={2}
                className="sticky left-[36px] z-30 bg-slate-50 border-r border-b border-slate-200 shadow-[2px_0_4px_-2px_rgba(15,23,42,0.08)] px-1 py-2 text-center text-[11px] font-mono font-medium text-slate-500 align-middle"
              >
                #
              </th>

              {PLAN_COLUMN_GROUPS.map((group) => (
                <th
                  key={group.id}
                  scope="colgroup"
                  colSpan={group.colSpan}
                  data-group-header={group.id}
                  className={`px-2 py-1.5 text-center align-middle text-[11px] font-bold tracking-wide leading-tight border-b border-slate-300 whitespace-nowrap overflow-hidden text-ellipsis ${group.className}`}
                >
                  {group.label}
                </th>
              ))}

              {/* Sticky right row actions column on md+ (auxiliary column, outside 36-column count) */}
              {!readOnly && (
                <th
                  scope="col"
                  rowSpan={2}
                  className="md:sticky md:right-0 z-30 bg-slate-50 border-l border-b border-slate-200 md:shadow-[-2px_0_4px_-2px_rgba(15,23,42,0.08)] px-1 py-2 text-center text-[11px] font-medium text-slate-600 align-middle"
                >
                  Ações
                </th>
              )}
            </tr>

            {/* Nível 2: Nomes individuais das 36 colunas originais */}
            <tr>
              {PLAN_COLUMNS.map((col) => {
                const isSorted = sort?.key === col.key;
                const activeFilter = filters[col.key];
                const hasFilter = Boolean(
                  activeFilter &&
                    ((activeFilter.search && activeFilter.search.trim()) ||
                      activeFilter.selectedValues !== undefined),
                );
                const isGroupEnd = GROUP_END_INDICES.has(col.index);
                return (
                  <th
                    key={col.key}
                    scope="col"
                    data-col-header={col.index}
                    className={`relative group border-b border-slate-200 ${
                      isGroupEnd ? 'border-r-2 border-r-slate-300' : 'border-r border-slate-200'
                    } px-2 py-2 text-left align-middle font-semibold text-slate-700 ${HEADER_TONE_CLASSES[col.tone]}`}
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
            </tr>
          </thead>

          <tbody className="bg-white">
            {loading ? (
              Array.from({ length: 6 }).map((_, rIdx) => (
                <tr key={`skeleton-${rIdx}`} className="h-9">
                  <td className="sticky left-0 z-10 bg-white border-r border-slate-200" />
                  <td className="sticky left-[36px] z-10 bg-white border-r border-slate-200" />
                  {PLAN_COLUMNS.map((col) => (
                    <td key={col.key} className="border-r border-slate-200 px-2">
                      <div className="h-3.5 bg-slate-100 rounded animate-pulse" />
                    </td>
                  ))}
                  {!readOnly && <td className="sticky right-0 z-10 bg-white border-l border-slate-200" />}
                </tr>
              ))
            ) : visibleRows.length === 0 ? (
              <tr>
                <td colSpan={PLAN_COLUMNS.length + (readOnly ? 2 : 3)} className="py-16 px-0 bg-white">
                  <div className="sticky left-0 w-[calc(100vw-2rem)] max-w-full px-6 flex flex-col items-center text-center">
                    <div className="max-w-md">
                    <p className="text-sm font-semibold text-slate-800">
                      {allRows.length === 0
                        ? 'Nenhuma linha cadastrada no plano ainda'
                        : 'Nenhuma linha corresponde aos filtros ativos'}
                    </p>
                    <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                      {allRows.length === 0
                        ? readOnly
                          ? 'Aguarde um planejador ou administrador incluir os registros do plano de produção.'
                          : 'Adicione uma nova linha para começar a programar, importe sua planilha Excel com as 37 colunas ou carregue exemplos de referência.'
                        : 'Ajuste os filtros das colunas ou limpe a busca para visualizar os registros.'}
                    </p>
                    {allRows.length === 0 && !readOnly && (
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
                  </div>
                </td>
              </tr>
            ) : (
              visibleRows.map((row, rowIdx) => {
                const isSelected = selectedRowIds.has(row.id);
                const isActiveRow = activeCell?.rowId === row.id;
                const rowBg = isSelected
                  ? 'bg-blue-50/80'
                  : isActiveRow
                    ? 'bg-blue-50/45'
                    : rowIdx % 2 === 1
                      ? 'bg-slate-50/60'
                      : 'bg-white';
                const stickyBg = isSelected
                  ? 'bg-blue-50'
                  : isActiveRow
                    ? 'bg-blue-50/75'
                    : rowIdx % 2 === 1
                      ? 'bg-slate-50'
                      : 'bg-white';
                const isFormalMixedOrder = isMixedOrderRow(row);
                const batchKey = getPiBatchGroupKey(row);
                const linkedGroup = batchKey ? piBatchGroups.get(batchKey) : undefined;
                const isMixedLinked = isFormalMixedOrder || Boolean(linkedGroup && linkedGroup.length >= 2);
                const rowIndexTooltip = isFormalMixedOrder
                  ? `ID: ${row.id} · Ordem Mista · ${getMixedOrderDestinationLabel(row)}`
                  : isMixedLinked
                    ? `ID: ${row.id} · Ordem mista vinculada (${linkedGroup!.length} linhas no mesmo lote PI)`
                    : `ID: ${row.id}`;

                return (
                  <tr
                    key={row.id}
                    data-testid="plan-row"
                    data-row-id={row.id}
                    data-batch-linked={isMixedLinked ? 'true' : undefined}
                    data-mixed-order={isFormalMixedOrder ? 'true' : undefined}
                    data-mixed-order-destination={row.mixedOrderDestination || undefined}
                    data-active-row={isActiveRow ? 'true' : undefined}
                    className={`group h-9 ${rowBg} hover:bg-blue-50/50 transition-colors`}
                  >
                    {/* Sticky Checkbox */}
                    <td
                      className={`sticky left-0 z-10 border-r border-b border-slate-200 px-1 text-center ${stickyBg} group-hover:bg-blue-50/70`}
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
                        isFormalMixedOrder
                          ? 'text-[#7C3AED] font-semibold'
                          : isMixedLinked
                            ? 'text-blue-700 font-semibold'
                            : isActiveRow
                              ? 'text-blue-800 font-semibold'
                              : 'text-slate-500'
                      } ${stickyBg} group-hover:bg-blue-50/70`}
                    >
                      <div className="flex items-center justify-center gap-0.5">
                        {isMixedLinked && (
                          <GitFork
                            aria-label={
                              isFormalMixedOrder
                                ? `Ordem Mista · ${getMixedOrderDestinationLabel(row)}`
                                : 'Ordem mista vinculada'
                            }
                            className={`w-2.5 h-2.5 shrink-0 ${
                              isFormalMixedOrder ? 'text-[#7C3AED]' : 'text-blue-700'
                            }`}
                          />
                        )}
                        <span>{rowIdx + 1}</span>
                      </div>
                    </td>

                    {/* 37 Editable Cells */}
                    {PLAN_COLUMNS.map((col, colIdx) => {
                      const coord: CellCoord = { rowIndex: rowIdx, colIndex: colIdx };
                      const isActive = activeCell?.rowId === row.id && activeCell.colIndex === colIdx;
                      const isEditingThis = isActive && editing;
                      const edges = getSelectionEdges(coord, effectiveRanges);
                      const isInSelection = edges.selected;
                      const invalidInfo = invalidCells.get(cellCoordKey(row.id, colIdx));
                      const rawValue = row[col.key] ?? '';
                      const displayValue = formatCellValueForDisplay(rawValue, col);
                      const isMono = col.kind === 'code' || col.kind === 'number' || col.kind === 'date';
                      const statusTint = col.kind === 'status' ? getStatusCellStyle(col.key, rawValue) : '';
                      const needsStatusReview =
                        (col.key === 'statusPi' || col.key === 'statusPa') &&
                        isNonStandardStatus(col.key, rawValue);
                      const hasRoundedDiff =
                        col.kind === 'number' &&
                        !DECIMAL_PRESERVING_NUMBER_KEYS.has(col.key) &&
                        rawValue !== '' &&
                        (rawValue.includes(',') || (rawValue.includes('.') && !/^\d{1,3}(\.\d{3})+$/.test(rawValue.trim())));
                      const cellTooltip = invalidInfo
                        ? `Erro de validação: ${invalidInfo.error}`
                        : needsStatusReview
                          ? `${rawValue} — Valor fora da lista oficial. Revise manualmente.`
                          : hasRoundedDiff
                            ? `Exibido: ${displayValue} · Valor exato: ${rawValue}`
                            : displayValue || undefined;

                      const selectionBg = invalidInfo
                        ? 'bg-rose-100/90'
                        : isInSelection && !isActive && selectedCellCount > 1
                          ? 'bg-blue-100/60'
                          : '';

                      return (
                        <td
                          key={col.key}
                          data-cell={`${row.id}:${colIdx}`}
                          data-selected={isInSelection ? 'true' : undefined}
                          data-invalid={invalidInfo ? 'true' : undefined}
                          data-review-required={needsStatusReview ? 'true' : undefined}
                          onMouseDown={(e) => {
                            if (e.button !== 0 || isEditingThis) return;
                            // Keep focus on the grid container for keyboard shortcuts & paste
                            scrollContainerRef.current?.focus({ preventScroll: true });
                            if (invalidCells.size > 0 && !e.shiftKey && !(e.ctrlKey || e.metaKey)) {
                              setInvalidCells(new Map());
                            }
                            setEditing(false);
                            setActiveCell({ rowId: row.id, colIndex: colIdx });

                            if (e.shiftKey) {
                              const base = anchorCoord ?? coord;
                              if (!anchorCoord) setAnchorCoord(base);
                              setSelectionRanges([{ start: base, end: coord }]);
                              isDraggingRef.current = true;
                              dragStartRef.current = base;
                              dragBaseRangesRef.current = [];
                            } else if (e.ctrlKey || e.metaKey) {
                              const nextRange: SelectionRange = { start: coord, end: coord };
                              const nextBase = [...effectiveRanges, nextRange];
                              setAnchorCoord(coord);
                              setSelectionRanges(nextBase);
                              isDraggingRef.current = true;
                              dragStartRef.current = coord;
                              dragBaseRangesRef.current = effectiveRanges;
                            } else {
                              setAnchorCoord(coord);
                              setSelectionRanges([{ start: coord, end: coord }]);
                              isDraggingRef.current = true;
                              dragStartRef.current = coord;
                              dragBaseRangesRef.current = [];
                            }
                          }}
                          onMouseEnter={() => {
                            if (!isDraggingRef.current || !dragStartRef.current) return;
                            const nextRange: SelectionRange = {
                              start: dragStartRef.current,
                              end: coord,
                            };
                            setSelectionRanges([...dragBaseRangesRef.current, nextRange]);
                          }}
                          onDoubleClick={() => {
                            if (!readOnly) startEditing(row.id, colIdx);
                          }}
                          title={cellTooltip}
                          className={`border-r border-b border-slate-200 p-0 relative ${
                            readOnly ? 'cursor-default' : 'cursor-cell'
                          } ${
                            isEditingThis ? '' : 'select-none'
                          } ${selectionBg || statusTint} ${
                            needsStatusReview && !invalidInfo ? 'outline-1 -outline-offset-1 outline-amber-400/80' : ''
                          } ${
                            invalidInfo
                              ? 'ring-2 ring-inset ring-rose-600 z-[8]'
                              : isActive
                                ? 'z-[7]'
                                : isInSelection
                                  ? 'z-[5]'
                                  : ''
                          }`}
                        >
                          {/* Crisp Excel-like outer selection borders (pure Tailwind, zero layout shift) */}
                          {!isEditingThis && !invalidInfo && edges.selected && (
                            <>
                              {edges.top && (
                                <span
                                  aria-hidden="true"
                                  className="pointer-events-none absolute top-0 left-0 right-0 h-[2px] bg-blue-700 z-[6]"
                                />
                              )}
                              {edges.bottom && (
                                <span
                                  aria-hidden="true"
                                  className="pointer-events-none absolute bottom-0 left-0 right-0 h-[2px] bg-blue-700 z-[6]"
                                />
                              )}
                              {edges.left && (
                                <span
                                  aria-hidden="true"
                                  className="pointer-events-none absolute top-0 bottom-0 left-0 w-[2px] bg-blue-700 z-[6]"
                                />
                              )}
                              {edges.right && (
                                <span
                                  aria-hidden="true"
                                  className="pointer-events-none absolute top-0 bottom-0 right-0 w-[2px] bg-blue-700 z-[6]"
                                />
                              )}
                            </>
                          )}
                          {/* Inner active-cell border when multiple cells are selected */}
                          {!isEditingThis && !invalidInfo && isActive && selectedCellCount > 1 && (
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute inset-0 ring-2 ring-inset ring-blue-700/85 z-[7]"
                            />
                          )}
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
                            ) : col.key === 'biorreator' || col.key === 'biorreatorImpactadoPi' ? (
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
                                onPaste={(e) => {
                                  if (readOnly) return;
                                  const pastedText = e.clipboardData.getData('text/plain');
                                  if (isMultiCellClipboardText(pastedText)) {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    skipNextInlineBlurRef.current = true;
                                    setEditing(false);
                                    setManualProductMode(false);
                                    setManualSkuPaMode(false);
                                    const anchor: CellCoord = {
                                      rowIndex: rowIdx,
                                      colIndex: colIdx,
                                    };
                                    executeClipboardPaste(pastedText, anchor, [
                                      { start: anchor, end: anchor },
                                    ]);
                                  }
                                }}
                                onBlur={() => {
                                  if (skipNextInlineBlurRef.current) {
                                    skipNextInlineBlurRef.current = false;
                                    return;
                                  }
                                  commitEdit(row.id, col.key, draftValue);
                                  setEditing(false);
                                  setManualProductMode(false);
                                  setManualSkuPaMode(false);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    skipNextInlineBlurRef.current = true;
                                    commitEdit(row.id, col.key, draftValue);
                                    setEditing(false);
                                    setManualProductMode(false);
                                    setManualSkuPaMode(false);
                                    moveActiveCell(e.shiftKey ? -1 : 1, 0);
                                  } else if (e.key === 'Tab') {
                                    e.preventDefault();
                                    skipNextInlineBlurRef.current = true;
                                    commitEdit(row.id, col.key, draftValue);
                                    setEditing(false);
                                    setManualProductMode(false);
                                    setManualSkuPaMode(false);
                                    moveActiveCell(0, e.shiftKey ? -1 : 1);
                                  } else if (e.key === 'Escape') {
                                    e.preventDefault();
                                    skipNextInlineBlurRef.current = true;
                                    setDraftValue(rawValue);
                                    setEditing(false);
                                    setManualProductMode(false);
                                    setManualSkuPaMode(false);
                                  }
                                }}
                                aria-label={`Editar ${col.label} da linha ${rowIdx + 1}`}
                                className={`w-full h-9 px-2 bg-white text-xs text-slate-900 focus:outline-none ${
                                  isMono ? 'font-mono tabular-nums' : 'font-sans'
                                } ${
                                  col.kind === 'date'
                                    ? 'text-center'
                                    : col.align === 'right'
                                      ? 'text-right'
                                      : 'text-left'
                                }`}
                              />
                            )
                          ) : (
                            <div
                              className={`h-9 px-2 flex items-center gap-1 text-xs ${
                                col.kind === 'date'
                                  ? 'justify-center text-center'
                                  : col.align === 'right'
                                    ? 'justify-end text-right'
                                    : 'justify-start text-left'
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
                                  rawValue
                                    ? isFormalMixedOrder
                                      ? '!text-[#7C3AED]'
                                      : statusTint
                                        ? ''
                                        : 'text-slate-900'
                                    : 'text-slate-300'
                                }`}
                              >
                                {displayValue}
                              </span>
                              {!readOnly &&
                                (col.key === 'produto' ||
                                  col.key === 'biorreator' ||
                                  col.key === 'biorreatorImpactadoPi' ||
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
                    {!readOnly && (
                      <td
                        className={`md:sticky md:right-0 z-10 border-l border-b border-slate-300 md:shadow-[-2px_0_4px_-2px_rgba(15,23,42,0.08)] px-1 text-center ${stickyBg} group-hover:bg-blue-50/70`}
                      >
                        <div className="flex items-center justify-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => onCreateMixedOrder(row.id)}
                            aria-label={
                              isFormalMixedOrder
                                ? `Ajustar volume total da Ordem Mista na linha ${rowIdx + 1}`
                                : `Criar ordem mista na linha ${rowIdx + 1}`
                            }
                            title={
                              isFormalMixedOrder
                                ? 'Ajustar volume total planejado da Ordem Mista'
                                : 'Ordem mista: adicionar outro destino PA ao mesmo lote PI (sem duplicar volume PI)'
                            }
                            className={`p-1 rounded transition-colors cursor-pointer ${
                              isFormalMixedOrder
                                ? 'text-[#7C3AED] hover:text-[#6D28D9] hover:bg-violet-100/70'
                                : 'text-slate-500 hover:text-blue-700 hover:bg-blue-100/70'
                            }`}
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
                    )}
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
            { label: 'Perdas PI (29–33)', colIndex: 29 },
            { label: 'Perdas PA (34–37)', colIndex: 34 },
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
