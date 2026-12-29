import {
  BIORREATOR_OPTIONS,
  MAQUINA_ENVASE_OPTIONS,
  PLAN_COLUMNS,
  STATUS_PA_OPTIONS,
  STATUS_PI_OPTIONS,
  type PlanColumnDef,
  type PlanFieldKey,
  type PlanRow,
  type PlanRowFields,
  type ProductCatalogEntry,
} from '../types/plan';
import {
  formatCellValueForDisplay,
  formatDateForDisplay,
  normalizeCellString,
} from './planLogic';

export interface CellCoord {
  rowIndex: number; // 0-based index in visibleRows
  colIndex: number; // 0-based index in PLAN_COLUMNS (0..35)
}

export interface SelectionRange {
  start: CellCoord;
  end: CellCoord;
}

export interface NormalizedRange {
  minRow: number;
  maxRow: number;
  minCol: number;
  maxCol: number;
}

export interface SelectionEdges {
  selected: boolean;
  top: boolean;
  right: boolean;
  bottom: boolean;
  left: boolean;
}

export interface InvalidPasteCell {
  rowId: string;
  rowIndex: number;
  colIndex: number;
  colKey: PlanFieldKey;
  colLabel: string;
  rawValue: string;
  error: string;
}

export interface BatchRowPatch {
  rowId: string;
  patch: Partial<PlanRowFields>;
}

export interface BulkPastePlanResult {
  ok: boolean;
  mode: 'single-fill' | 'matrix';
  affectedCells: number;
  patches: BatchRowPatch[];
  invalidCells: InvalidPasteCell[];
  statusPiAutoUpdatedCount: number;
  statusPaAutoUpdatedCount: number;
  errorMessage?: string;
}

export const AUTO_STATUS_PI = 'Análise CQ';
export const AUTO_STATUS_PA = 'Finalizado';

export function cellCoordKey(rowId: string, colIndex: number): string {
  return `${rowId}:${colIndex}`;
}

export function normalizeRange(range: SelectionRange): NormalizedRange {
  return {
    minRow: Math.min(range.start.rowIndex, range.end.rowIndex),
    maxRow: Math.max(range.start.rowIndex, range.end.rowIndex),
    minCol: Math.min(range.start.colIndex, range.end.colIndex),
    maxCol: Math.max(range.start.colIndex, range.end.colIndex),
  };
}

export function isCoordInRange(coord: CellCoord, range: SelectionRange): boolean {
  const n = normalizeRange(range);
  return (
    coord.rowIndex >= n.minRow &&
    coord.rowIndex <= n.maxRow &&
    coord.colIndex >= n.minCol &&
    coord.colIndex <= n.maxCol
  );
}

export function isCoordInRanges(coord: CellCoord, ranges: SelectionRange[]): boolean {
  for (let i = 0; i < ranges.length; i++) {
    if (isCoordInRange(coord, ranges[i])) return true;
  }
  return false;
}

export function getSelectionEdges(coord: CellCoord, ranges: SelectionRange[]): SelectionEdges {
  const selected = isCoordInRanges(coord, ranges);
  if (!selected) {
    return { selected: false, top: false, right: false, bottom: false, left: false };
  }
  return {
    selected: true,
    top: !isCoordInRanges({ rowIndex: coord.rowIndex - 1, colIndex: coord.colIndex }, ranges),
    right: !isCoordInRanges({ rowIndex: coord.rowIndex, colIndex: coord.colIndex + 1 }, ranges),
    bottom: !isCoordInRanges({ rowIndex: coord.rowIndex + 1, colIndex: coord.colIndex }, ranges),
    left: !isCoordInRanges({ rowIndex: coord.rowIndex, colIndex: coord.colIndex - 1 }, ranges),
  };
}

export function getUniqueSelectedCoords(
  ranges: SelectionRange[],
  rowCount: number,
  colCount: number,
): CellCoord[] {
  if (ranges.length === 0 || rowCount <= 0 || colCount <= 0) return [];
  const seen = new Set<string>();
  const coords: CellCoord[] = [];
  for (const r of ranges) {
    const n = normalizeRange(r);
    const rMin = Math.max(0, n.minRow);
    const rMax = Math.min(rowCount - 1, n.maxRow);
    const cMin = Math.max(0, n.minCol);
    const cMax = Math.min(colCount - 1, n.maxCol);
    for (let rowIdx = rMin; rowIdx <= rMax; rowIdx++) {
      for (let colIdx = cMin; colIdx <= cMax; colIdx++) {
        const key = `${rowIdx}:${colIdx}`;
        if (seen.has(key)) continue;
        seen.add(key);
        coords.push({ rowIndex: rowIdx, colIndex: colIdx });
      }
    }
  }
  coords.sort((a, b) => a.rowIndex - b.rowIndex || a.colIndex - b.colIndex);
  return coords;
}

export function countUniqueSelectedCells(
  ranges: SelectionRange[],
  rowCount: number,
  colCount: number,
): number {
  return getUniqueSelectedCoords(ranges, rowCount, colCount).length;
}

/**
 * Parses clipboard TSV text (from Excel, Google Sheets, or this app).
 * Supports RFC-4180 quoted cells containing tabs, newlines, and escaped quotes.
 * Removes trailing empty row emitted by Excel on copy.
 */
export function parseClipboardTsv(rawText: string): string[][] {
  if (!rawText) return [];
  const text = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field === '') {
      inQuotes = true;
    } else if (ch === '\t') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  row.push(field);
  rows.push(row);

  // Strip single trailing empty line emitted by Excel/Sheets copy
  while (rows.length > 1 && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === '') {
    rows.pop();
  }

  return rows;
}

/**
 * Detects whether raw clipboard text represents a multi-cell Excel/Sheets block
 * (contains tab column separators or spans 2+ rows after stripping a trailing newline).
 */
export function isMultiCellClipboardText(raw: string): boolean {
  if (!raw) return false;
  if (raw.includes('\t')) return true;
  const matrix = parseClipboardTsv(raw);
  return matrix.length > 1 || (matrix.length === 1 && matrix[0].length > 1);
}

function escapeTsvCell(val: string): string {
  if (val.includes('\t') || val.includes('\n') || val.includes('\r') || val.includes('"')) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

/**
 * Serializes the selected cell range(s) into Excel-compatible TSV preserving
 * relative row/column offsets, DD/MM/AAAA dates, pt-BR thousand dots on numbers,
 * and leading zeros on codes.
 */
export function serializeSelectionToTsv(
  visibleRows: PlanRow[],
  ranges: SelectionRange[],
  columns: PlanColumnDef[] = PLAN_COLUMNS,
): { tsv: string; cellCount: number; rowCount: number; colCount: number } {
  const coords = getUniqueSelectedCoords(ranges, visibleRows.length, columns.length);
  if (coords.length === 0) {
    return { tsv: '', cellCount: 0, rowCount: 0, colCount: 0 };
  }

  let minRow = coords[0].rowIndex;
  let maxRow = coords[0].rowIndex;
  let minCol = coords[0].colIndex;
  let maxCol = coords[0].colIndex;
  const selectedSet = new Set<string>();

  for (const c of coords) {
    if (c.rowIndex < minRow) minRow = c.rowIndex;
    if (c.rowIndex > maxRow) maxRow = c.rowIndex;
    if (c.colIndex < minCol) minCol = c.colIndex;
    if (c.colIndex > maxCol) maxCol = c.colIndex;
    selectedSet.add(`${c.rowIndex}:${c.colIndex}`);
  }

  const lines: string[] = [];
  for (let r = minRow; r <= maxRow; r++) {
    const row = visibleRows[r];
    const parts: string[] = [];
    for (let c = minCol; c <= maxCol; c++) {
      if (!selectedSet.has(`${r}:${c}`)) {
        parts.push('');
        continue;
      }
      const col = columns[c];
      const raw = row[col.key] ?? '';
      let formatted = '';
      if (col.kind === 'date') {
        formatted = raw ? formatDateForDisplay(raw) : '';
      } else if (col.kind === 'number') {
        formatted = raw ? formatCellValueForDisplay(raw, col) : '';
      } else {
        formatted = raw;
      }
      parts.push(escapeTsvCell(formatted));
    }
    lines.push(parts.join('\t'));
  }

  return {
    tsv: lines.join('\n'),
    cellCount: coords.length,
    rowCount: maxRow - minRow + 1,
    colCount: maxCol - minCol + 1,
  };
}

function normalizeMatchToken(raw: string): string {
  return raw
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function parseStrictDateToIso(raw: string): { ok: true; iso: string } | { ok: false; error: string } {
  const s = raw.trim();
  const build = (y: number, m: number, d: number) => {
    if (y < 1900 || y > 9999 || m < 1 || m > 12 || d < 1 || d > 31) {
      return { ok: false as const, error: `Data inválida ("${s}"). Use DD/MM/AAAA.` };
    }
    const check = new Date(Date.UTC(y, m - 1, d));
    if (
      check.getUTCFullYear() !== y ||
      check.getUTCMonth() !== m - 1 ||
      check.getUTCDate() !== d
    ) {
      return { ok: false as const, error: `Data inexistente no calendário ("${s}").` };
    }
    return {
      ok: true as const,
      iso: `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
    };
  };

  // YYYY-MM-DD (optional time suffix)
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/.exec(s);
  if (isoMatch) {
    return build(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
  }

  // DD/MM/YYYY, DD.MM.YYYY, DD-MM-YYYY (optional time suffix)
  const brMatch = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:\s.*)?$/.exec(s);
  if (brMatch) {
    return build(Number(brMatch[3]), Number(brMatch[2]), Number(brMatch[1]));
  }

  // Compact YYYYMMDD
  const compactMatch = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (compactMatch) {
    return build(Number(compactMatch[1]), Number(compactMatch[2]), Number(compactMatch[3]));
  }

  return { ok: false, error: `Formato de data inválido ("${s}"). Use DD/MM/AAAA ou AAAA-MM-DD.` };
}

function parseStrictNonNegativeNumber(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const s = raw.trim();
  if (s.startsWith('-')) {
    return { ok: false, error: `Valor negativo não permitido ("${s}").` };
  }
  // Reject anything containing letters or unexpected symbols
  if (!/^\d[\d.,]*$/.test(s)) {
    return { ok: false, error: `Valor numérico inválido ("${s}"). Informe apenas números inteiros ou decimais.` };
  }

  // Validate punctuation structure:
  // - pure digits: 49000
  // - pt-BR thousands: 49.000 or 1.250.000 (optional ,decimal)
  // - decimal with comma: 2501,35
  // - single decimal with dot (not 3-digit group): 12.5 or 12.34
  const pureDigits = /^\d+$/.test(s);
  const ptThousands = /^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s);
  const ptDecimal = /^\d+,\d+$/.test(s);
  const dotDecimal = /^\d+\.\d{1,2}$/.test(s);

  if (!pureDigits && !ptThousands && !ptDecimal && !dotDecimal) {
    return { ok: false, error: `Formato numérico inválido ("${s}"). Use ponto para milhar (ex.: 49.000).` };
  }

  return { ok: true, value: s };
}

function isPositiveNumericValue(raw: string | undefined): boolean {
  if (!raw) return false;
  const s = raw.trim();
  if (!s) return false;
  if (/^\d+$/.test(s)) return BigInt(s) > 0n;
  const normalized = /^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)
    ? s.replace(/\./g, '').replace(',', '.')
    : s.replace(',', '.');
  const num = Number(normalized);
  return Number.isFinite(num) && num > 0;
}

/**
 * Validates a single value against the destination column type before applying any change.
 */
export function validateCellPasteValue(
  col: PlanColumnDef,
  rawValue: string,
  products: ProductCatalogEntry[],
): { ok: true; normalizedValue: string } | { ok: false; error: string } {
  const trimmed = rawValue.trim();
  if (trimmed === '') {
    return { ok: true, normalizedValue: '' };
  }

  if (col.kind === 'date') {
    const parsed = parseStrictDateToIso(trimmed);
    if (!parsed.ok) return parsed;
    return { ok: true, normalizedValue: parsed.iso };
  }

  if (col.kind === 'number') {
    const parsed = parseStrictNonNegativeNumber(trimmed);
    if (!parsed.ok) return parsed;
    const normalized = normalizeCellString(parsed.value, col.key);
    return { ok: true, normalizedValue: normalized };
  }

  if (col.key === 'statusPi') {
    const token = normalizeMatchToken(trimmed);
    const matched = STATUS_PI_OPTIONS.find((opt) => normalizeMatchToken(opt) === token);
    if (!matched) {
      return {
        ok: false,
        error: `Status PI inválido ("${trimmed}"). Opções: ${STATUS_PI_OPTIONS.join(', ')}.`,
      };
    }
    return { ok: true, normalizedValue: matched };
  }

  if (col.key === 'statusPa') {
    const token = normalizeMatchToken(trimmed);
    const matched = STATUS_PA_OPTIONS.find((opt) => normalizeMatchToken(opt) === token);
    if (!matched) {
      return {
        ok: false,
        error: `Status PA inválido ("${trimmed}"). Opções: ${STATUS_PA_OPTIONS.join(', ')}.`,
      };
    }
    return { ok: true, normalizedValue: matched };
  }

  if (col.key === 'biorreator' || col.key === 'biorreatorImpactadoPi') {
    const token = normalizeMatchToken(trimmed);
    const matched = BIORREATOR_OPTIONS.find((opt) => normalizeMatchToken(opt) === token);
    if (!matched) {
      return {
        ok: false,
        error: `${col.label} inválido ("${trimmed}"). Opções: ${BIORREATOR_OPTIONS.join(', ')}.`,
      };
    }
    return { ok: true, normalizedValue: matched };
  }

  if (col.key === 'maquinaEnvase') {
    const token = normalizeMatchToken(trimmed);
    const matched = MAQUINA_ENVASE_OPTIONS.find((opt) => normalizeMatchToken(opt) === token);
    if (!matched) {
      return {
        ok: false,
        error: `Máquina de Envase inválida ("${trimmed}"). Opção válida: ${MAQUINA_ENVASE_OPTIONS.join(', ')}.`,
      };
    }
    return { ok: true, normalizedValue: matched };
  }

  if (col.key === 'produto') {
    const token = normalizeMatchToken(trimmed);
    const matched = products.find((p) => normalizeMatchToken(p.name) === token);
    return {
      ok: true,
      normalizedValue: matched ? matched.name : normalizeCellString(trimmed, col.key),
    };
  }

  if (col.kind === 'code') {
    if (/[\u0000-\u001F\u007F]/.test(trimmed)) {
      return { ok: false, error: `Código contém caracteres inválidos ("${trimmed}").` };
    }
    if (trimmed.length > col.maxLength) {
      return { ok: false, error: `Código excede o limite de ${col.maxLength} caracteres.` };
    }
    // Preserve leading zeros verbatim
    return { ok: true, normalizedValue: trimmed };
  }

  if (trimmed.length > col.maxLength) {
    return { ok: false, error: `Texto excede o limite de ${col.maxLength} caracteres.` };
  }
  return { ok: true, normalizedValue: normalizeCellString(trimmed, col.key) };
}

/**
 * Builds an atomic paste plan for single-value fill across a multi-cell selection
 * OR multi-row × multi-column matrix paste anchored at `activeCell`.
 *
 * Guarantees:
 * - Validates ALL destination cells BEFORE returning any patches.
 * - On ANY validation failure or out-of-bounds matrix, returns zero patches (no partial writes).
 * - Never shifts rows, reorders columns, or touches cells outside destination range,
 *   except for automatic Status PI ("Análise CQ") and Status PA ("Finalizado") rules
 *   when those status columns are not explicitly included in the pasted block.
 */
export function buildBulkPastePlan(params: {
  visibleRows: PlanRow[];
  activeCell: CellCoord;
  ranges: SelectionRange[];
  matrix: string[][];
  products: ProductCatalogEntry[];
  columns?: PlanColumnDef[];
}): BulkPastePlanResult {
  const columns = params.columns ?? PLAN_COLUMNS;
  const { visibleRows, activeCell, ranges, matrix, products } = params;

  if (matrix.length === 0 || visibleRows.length === 0) {
    return {
      ok: false,
      mode: 'matrix',
      affectedCells: 0,
      patches: [],
      invalidCells: [],
      statusPiAutoUpdatedCount: 0,
      statusPaAutoUpdatedCount: 0,
      errorMessage: 'Nenhum dado para colar.',
    };
  }

  const selectedCoords = getUniqueSelectedCoords(ranges, visibleRows.length, columns.length);
  const isSingleValueMatrix = matrix.length === 1 && matrix[0].length === 1;
  const mode: 'single-fill' | 'matrix' =
    isSingleValueMatrix && selectedCoords.length > 1 ? 'single-fill' : 'matrix';

  const targets: { rowIndex: number; colIndex: number; rawValue: string }[] = [];

  if (mode === 'single-fill') {
    const val = matrix[0][0] ?? '';
    for (const coord of selectedCoords) {
      targets.push({ rowIndex: coord.rowIndex, colIndex: coord.colIndex, rawValue: val });
    }
  } else {
    const maxMatrixCols = Math.max(...matrix.map((r) => r.length));
    const endRow = activeCell.rowIndex + matrix.length - 1;
    const endCol = activeCell.colIndex + maxMatrixCols - 1;

    if (endRow >= visibleRows.length || endCol >= columns.length) {
      const reasons: string[] = [];
      if (endRow >= visibleRows.length) {
        reasons.push(
          `linhas (${matrix.length} coladas a partir da linha ${activeCell.rowIndex + 1}, mas há ${visibleRows.length} linha(s) visível(is))`,
        );
      }
      if (endCol >= columns.length) {
        reasons.push(
          `colunas (${maxMatrixCols} coladas a partir da coluna ${activeCell.colIndex + 1}, mas o plano possui ${columns.length} colunas)`,
        );
      }
      return {
        ok: false,
        mode,
        affectedCells: 0,
        patches: [],
        invalidCells: [],
        statusPiAutoUpdatedCount: 0,
        statusPaAutoUpdatedCount: 0,
        errorMessage: `Colagem bloqueada: o bloco excede o limite de ${reasons.join(' e ')}. Nenhuma célula foi alterada.`,
      };
    }

    for (let dr = 0; dr < matrix.length; dr++) {
      const srcRow = matrix[dr];
      for (let dc = 0; dc < srcRow.length; dc++) {
        targets.push({
          rowIndex: activeCell.rowIndex + dr,
          colIndex: activeCell.colIndex + dc,
          rawValue: srcRow[dc] ?? '',
        });
      }
    }
  }

  // Phase 1: strict validation of ALL target cells before producing any patch
  const invalidCells: InvalidPasteCell[] = [];
  const validatedByRow = new Map<
    string,
    { row: PlanRow; updates: Partial<PlanRowFields>; explicitKeys: Set<PlanFieldKey> }
  >();

  for (const t of targets) {
    const row = visibleRows[t.rowIndex];
    const col = columns[t.colIndex];
    if (!row || !col) continue;

    const validation = validateCellPasteValue(col, t.rawValue, products);
    if (!validation.ok) {
      invalidCells.push({
        rowId: row.id,
        rowIndex: t.rowIndex,
        colIndex: t.colIndex,
        colKey: col.key,
        colLabel: col.label,
        rawValue: t.rawValue,
        error: validation.error,
      });
      continue;
    }

    let bucket = validatedByRow.get(row.id);
    if (!bucket) {
      bucket = { row, updates: {}, explicitKeys: new Set<PlanFieldKey>() };
      validatedByRow.set(row.id, bucket);
    }
    bucket.updates[col.key] = validation.normalizedValue;
    bucket.explicitKeys.add(col.key);
  }

  if (invalidCells.length > 0) {
    const first = invalidCells[0];
    const extra = invalidCells.length > 1 ? ` (+${invalidCells.length - 1} célula(s) inválida(s))` : '';
    return {
      ok: false,
      mode,
      affectedCells: 0,
      patches: [],
      invalidCells,
      statusPiAutoUpdatedCount: 0,
      statusPaAutoUpdatedCount: 0,
      errorMessage: `Colagem bloqueada — L${first.rowIndex + 1} · ${first.colLabel}: ${first.error}${extra} Nenhuma célula foi alterada.`,
    };
  }

  // Phase 2: apply automatic Status PI / Status PA rules when not explicitly overwritten
  const patches: BatchRowPatch[] = [];
  let statusPiAutoUpdatedCount = 0;
  let statusPaAutoUpdatedCount = 0;

  for (const { row, updates, explicitKeys } of validatedByRow.values()) {
    const nextPatch: Partial<PlanRowFields> = { ...updates };

    // Auto-status PI: volumeRealizadoPiDoses > 0 -> Status PI = "Análise CQ"
    if (explicitKeys.has('volumeRealizadoPiDoses') && !explicitKeys.has('statusPi')) {
      if (
        isPositiveNumericValue(nextPatch.volumeRealizadoPiDoses) &&
        (row.statusPi ?? '').trim() !== AUTO_STATUS_PI
      ) {
        nextPatch.statusPi = AUTO_STATUS_PI;
        statusPiAutoUpdatedCount++;
      }
    }

    // Auto-status PA: when all 3 PA volumes are valid and > 0 -> Status PA = "Finalizado"
    const touchedPaVolume =
      explicitKeys.has('volumePaDoses') ||
      explicitKeys.has('volumePaSh') ||
      explicitKeys.has('volumePaL');
    if (touchedPaVolume && !explicitKeys.has('statusPa')) {
      const effDoses = explicitKeys.has('volumePaDoses') ? nextPatch.volumePaDoses : row.volumePaDoses;
      const effSh = explicitKeys.has('volumePaSh') ? nextPatch.volumePaSh : row.volumePaSh;
      const effL = explicitKeys.has('volumePaL') ? nextPatch.volumePaL : row.volumePaL;
      if (
        isPositiveNumericValue(effDoses) &&
        isPositiveNumericValue(effSh) &&
        isPositiveNumericValue(effL) &&
        (row.statusPa ?? '').trim() !== AUTO_STATUS_PA
      ) {
        nextPatch.statusPa = AUTO_STATUS_PA;
        statusPaAutoUpdatedCount++;
      }
    }

    // Drop unchanged keys so no-op edits don't pollute history
    const diffPatch: Partial<PlanRowFields> = {};
    for (const [k, v] of Object.entries(nextPatch) as [PlanFieldKey, string | undefined][]) {
      if (v !== undefined && (row[k] ?? '') !== v) {
        diffPatch[k] = v;
      }
    }

    if (Object.keys(diffPatch).length > 0) {
      patches.push({ rowId: row.id, patch: diffPatch });
    }
  }

  return {
    ok: true,
    mode,
    affectedCells: targets.length,
    patches,
    invalidCells: [],
    statusPiAutoUpdatedCount,
    statusPaAutoUpdatedCount,
  };
}

/**
 * Generates atomic clear patches (set to '') for every selected cell in ranges.
 */
export function buildClearSelectionPatches(
  visibleRows: PlanRow[],
  ranges: SelectionRange[],
  columns: PlanColumnDef[] = PLAN_COLUMNS,
): { patches: BatchRowPatch[]; clearedCells: number } {
  const coords = getUniqueSelectedCoords(ranges, visibleRows.length, columns.length);
  const byRow = new Map<string, Partial<PlanRowFields>>();
  let clearedCells = 0;

  for (const c of coords) {
    const row = visibleRows[c.rowIndex];
    const col = columns[c.colIndex];
    if (!row || !col) continue;
    if ((row[col.key] ?? '') === '') continue;
    let patch = byRow.get(row.id);
    if (!patch) {
      patch = {};
      byRow.set(row.id, patch);
    }
    patch[col.key] = '';
    clearedCells++;
  }

  const patches: BatchRowPatch[] = Array.from(byRow.entries()).map(([rowId, patch]) => ({
    rowId,
    patch,
  }));
  return { patches, clearedCells };
}
