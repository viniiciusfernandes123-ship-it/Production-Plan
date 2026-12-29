import * as XLSX from 'xlsx';
import { PLAN_COLUMNS, type PlanFieldKey, type PlanRow, type PlanRowFields } from '../types/plan';
import { normalizeCellString, normalizeDateToIso, resolveColumnKeyFromHeader } from './planLogic';

/**
 * Converte data serial do Excel ou texto em YYYY-MM-DD se for coluna de data.
 */
function formatExcelCellValue(cell: XLSX.CellObject | undefined, key: PlanFieldKey, isDateCol: boolean): string {
  if (!cell || cell.v === undefined || cell.v === null) return '';

  // Se a célula possui texto formatado (w), priorizamos ele para preservar zeros à esquerda!
  if (isDateCol) {
    if (typeof cell.v === 'number') {
      const parsed = XLSX.SSF.parse_date_code(cell.v);
      if (parsed && parsed.y && parsed.m && parsed.d) {
        const y = String(parsed.y).padStart(4, '0');
        const m = String(parsed.m).padStart(2, '0');
        const d = String(parsed.d).padStart(2, '0');
        return `${y}-${m}-${d}`;
      }
    }
    if (typeof cell.v === 'string') {
      return normalizeDateToIso(cell.v) || normalizeCellString(cell.v, key);
    }
    if (cell.w) {
      return normalizeDateToIso(cell.w) || normalizeCellString(cell.w, key);
    }
  }

  // Para colunas de código (SKU, Ordem, Lote, Semana), sempre preservar string formatada (zeros à esquerda)
  if (cell.t === 's') {
    return normalizeCellString(cell.v, key);
  }
  if (typeof cell.w === 'string' && cell.w.length > 0) {
    return normalizeCellString(cell.w, key);
  }
  return normalizeCellString(cell.v, key);
}

/**
 * Lê arquivo .xlsx, .xls ou .csv mantendo exatamente o mapeamento das 37 colunas
 * (com compatibilidade retroativa para planilhas antigas de 36 colunas) e preservando zeros à esquerda.
 */
export async function parseExcelFile(file: File): Promise<{
  rows: Partial<PlanRowFields>[];
  sheetName: string;
  matchedColumns: number;
  matchedHeaderLabels: string[];
  unmatchedHeaders: string[];
}> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, {
    type: 'array',
    raw: false,
    cellText: true,
    cellNF: true,
    cellDates: false,
  });

  const preferredSheet =
    workbook.SheetNames.find((n) => n.toLowerCase().includes('gest') || n.toLowerCase().includes('plano')) ??
    workbook.SheetNames[0];

  if (!preferredSheet) {
    throw new Error('O arquivo Excel não possui nenhuma aba legível.');
  }

  const sheet = workbook.Sheets[preferredSheet];
  const ref = sheet['!ref'];
  if (!ref) {
    return {
      rows: [],
      sheetName: preferredSheet,
      matchedColumns: 0,
      matchedHeaderLabels: [],
      unmatchedHeaders: [],
    };
  }

  const range = XLSX.utils.decode_range(ref);
  const headerRowIdx = range.s.r;

  const colKeyByIndex: (PlanFieldKey | null)[] = [];
  const matchedHeaderLabels: string[] = [];
  const unmatchedHeaders: string[] = [];
  let matchedColumns = 0;

  for (let c = range.s.c; c <= range.e.c; c++) {
    const addr = XLSX.utils.encode_cell({ r: headerRowIdx, c });
    const cell = sheet[addr] as XLSX.CellObject | undefined;
    const rawHeader = cell ? String(cell.w ?? cell.v ?? '').trim() : '';
    const resolved = rawHeader ? resolveColumnKeyFromHeader(rawHeader) : null;
    if (resolved) {
      matchedColumns++;
      colKeyByIndex.push(resolved);
      const colDef = PLAN_COLUMNS.find((col) => col.key === resolved);
      if (colDef) matchedHeaderLabels.push(colDef.label);
    } else {
      if (rawHeader) unmatchedHeaders.push(rawHeader);
      colKeyByIndex.push(null);
    }
  }

  // Fallback posicional caso nenhuma coluna tenha cabeçalho reconhecido
  // Compatibilidade retroativa: se o arquivo antigo sem cabeçalho tiver exatamente 36 colunas,
  // pula a coluna "biorreatorImpactadoPi" deixando-a vazia sem deslocar as colunas 31–36.
  const usePositional = matchedColumns === 0;
  const totalSheetCols = range.e.c - range.s.c + 1;
  const positionalColumns =
    usePositional && totalSheetCols === PLAN_COLUMNS.length - 1
      ? PLAN_COLUMNS.filter((c) => c.key !== 'biorreatorImpactadoPi')
      : PLAN_COLUMNS;
  const startDataRow = usePositional ? headerRowIdx : headerRowIdx + 1;

  const rows: Partial<PlanRowFields>[] = [];
  for (let r = startDataRow; r <= range.e.r; r++) {
    const obj: Partial<PlanRowFields> = {};
    let hasValue = false;

    for (let c = range.s.c; c <= range.e.c; c++) {
      const idx = c - range.s.c;
      const key = usePositional ? positionalColumns[idx]?.key ?? null : colKeyByIndex[idx];
      if (!key) continue;

      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = sheet[addr] as XLSX.CellObject | undefined;
      const colDef = PLAN_COLUMNS.find((col) => col.key === key);
      const val = formatExcelCellValue(cell, key, colDef?.kind === 'date');
      if (val !== '') hasValue = true;
      obj[key] = val;
    }

    if (hasValue) {
      rows.push(obj);
    }
  }

  const finalMatchedCount = usePositional
    ? Math.min(positionalColumns.length, totalSheetCols)
    : matchedColumns;
  const finalLabels = usePositional
    ? positionalColumns.slice(0, finalMatchedCount).map((c) => c.label)
    : matchedHeaderLabels;

  return {
    rows,
    sheetName: preferredSheet,
    matchedColumns: finalMatchedCount,
    matchedHeaderLabels: finalLabels,
    unmatchedHeaders,
  };
}

/**
 * Exporta o plano completo (ou filtrado) para .xlsx preservando TODAS as 37 colunas
 * exatamente na sequência oficial e forçando formato texto ('@') nas colunas com zeros à esquerda.
 */
export function exportPlanToExcel(rows: PlanRow[], filename?: string): void {
  const header = PLAN_COLUMNS.map((c) => c.label);
  const aoa: string[][] = [header];

  for (const row of rows) {
    aoa.push(PLAN_COLUMNS.map((c) => row[c.key] ?? ''));
  }

  const ws = XLSX.utils.aoa_to_sheet(aoa);

  // Força todas as células de dados como string explícita (t: 's') com formato texto ('@')
  // para garantir que o Excel nunca remova zeros à esquerda de Ordem, Lote ou SKU.
  for (let r = 1; r <= rows.length; r++) {
    for (let c = 0; c < PLAN_COLUMNS.length; c++) {
      const col = PLAN_COLUMNS[c];
      const addr = XLSX.utils.encode_cell({ r, c });
      const existing = ws[addr] as XLSX.CellObject | undefined;
      const val = existing?.v !== undefined && existing?.v !== null ? String(existing.v) : '';
      ws[addr] = {
        t: 's',
        v: val,
        z: col.preserveLeadingZeros || col.kind === 'code' || col.kind === 'date' ? '@' : undefined,
      };
    }
  }

  // Ajusta larguras amigáveis no Excel
  ws['!cols'] = PLAN_COLUMNS.map((c) => ({
    wch: Math.max(12, Math.round(c.defaultWidth / 7.5)),
  }));

  // Ativa AutoFilter nas 37 colunas
  const lastCol = XLSX.utils.encode_col(PLAN_COLUMNS.length - 1);
  ws['!autofilter'] = { ref: `A1:${lastCol}${Math.max(1, rows.length + 1)}` };

  // Congela o cabeçalho
  ws['!freeze'] = { xSplit: 0, ySplit: 1 };

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Gestão do Plano');

  const stamp = new Date().toISOString().slice(0, 10);
  const targetName = filename ?? `gestao_do_plano_pcp_${stamp}.xlsx`;
  XLSX.writeFile(wb, targetName);
}

/**
 * Baixa modelo Excel vazio apenas com os 37 cabeçalhos oficiais e colunas de código em formato texto.
 */
export function exportTemplateExcel(): void {
  exportPlanToExcel([], 'modelo_gestao_do_plano_pcp.xlsx');
}
