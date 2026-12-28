import * as XLSX from 'xlsx';
import type { SapFieldKey, SapParsedWorkbook, SapRawRow } from '../types/sapImport';
import {
  normalizeSapCode,
  resolveSapFieldFromHeader,
  SAP_REQUIRED_FIELD_LABELS,
} from './sapImportLogic';

const REQUIRED_KEYS: SapFieldKey[] = [
  'ordem',
  'material',
  'textoBreve',
  'qtdFornecida',
  'unidadeMedida',
];

function readCellText(cell: XLSX.CellObject | undefined, preserveLeadingZeros: boolean): string {
  if (!cell || cell.v === undefined || cell.v === null) return '';
  if (cell.t === 's') {
    return String(cell.v);
  }
  // Prioriza texto formatado (w) para preservar zeros à esquerda e formatação SAP
  if (typeof cell.w === 'string' && cell.w.trim().length > 0) {
    return cell.w;
  }
  if (preserveLeadingZeros && typeof cell.v === 'number' && Number.isFinite(cell.v)) {
    return String(cell.v);
  }
  return String(cell.v);
}

/**
 * Lê células de quantidade (Qtd.fornecida) sem depender da formatação de exibição (cell.w)
 * quando a célula do Excel for numérica (`cell.t === 'n'`), evitando que separadores de milhar
 * em padrão US (ex.: "49,000") sejam confundidos com decimais.
 */
function readQuantityCell(cell: XLSX.CellObject | undefined): {
  text: string;
  cellType: 'n' | 's' | 'other';
  numericValue?: number;
} {
  if (!cell || cell.v === undefined || cell.v === null) {
    return { text: '', cellType: 'other' };
  }
  if (cell.t === 'n' && typeof cell.v === 'number' && Number.isFinite(cell.v)) {
    const exactText = Number.isSafeInteger(cell.v) ? cell.v.toFixed(0) : String(cell.v);
    return {
      text: exactText,
      cellType: 'n',
      numericValue: cell.v,
    };
  }
  if (cell.t === 's') {
    return {
      text: String(cell.v),
      cellType: 's',
    };
  }
  const fallback =
    typeof cell.w === 'string' && cell.w.trim().length > 0 ? cell.w : String(cell.v);
  return {
    text: fallback,
    cellType: 'other',
  };
}

/**
 * Lê relatório Excel (.xlsx / .xls) do SAP identificando colunas dinamicamente
 * pelo nome do cabeçalho (independente da ordem das colunas e de linhas de título acima).
 */
export async function parseSapExcelFile(file: File): Promise<SapParsedWorkbook> {
  const lower = file.name.toLowerCase();
  if (!lower.endsWith('.xlsx') && !lower.endsWith('.xls')) {
    throw new Error('Formato não suportado. Selecione um arquivo Excel (.xlsx ou .xls).');
  }

  const buffer = await file.arrayBuffer();
  return parseSapExcelBuffer(buffer, file.name);
}

/**
 * Função auxiliar desacoplada para permitir testes unitários diretos sobre buffers XLSX/XLS.
 */
export function parseSapExcelBuffer(buffer: ArrayBuffer | Uint8Array, fileName: string): SapParsedWorkbook {
  const workbook = XLSX.read(buffer, {
    type: 'array',
    raw: false,
    cellText: true,
    cellNF: true,
    cellDates: false,
  });

  if (workbook.SheetNames.length === 0) {
    throw new Error('O arquivo Excel não possui nenhuma aba legível.');
  }

  // Procura a melhor aba e linha de cabeçalho (varrendo até as primeiras 20 linhas)
  let bestSheetName = workbook.SheetNames[0];
  let bestHeaderRow = -1;
  let bestMap: Partial<Record<SapFieldKey, { columnIndex: number; headerLabel: string }>> = {};
  let bestCount = 0;

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    const ref = sheet?.['!ref'];
    if (!ref) continue;
    const range = XLSX.utils.decode_range(ref);
    const maxScanRow = Math.min(range.e.r, range.s.r + 20);

    for (let r = range.s.r; r <= maxScanRow; r++) {
      const candidateMap: Partial<Record<SapFieldKey, { columnIndex: number; headerLabel: string }>> = {};
      let count = 0;
      for (let c = range.s.c; c <= range.e.c; c++) {
        const addr = XLSX.utils.encode_cell({ r, c });
        const cell = sheet[addr] as XLSX.CellObject | undefined;
        const label = normalizeSapCode(readCellText(cell, false));
        if (!label) continue;
        const fieldKey = resolveSapFieldFromHeader(label);
        if (fieldKey && !candidateMap[fieldKey]) {
          candidateMap[fieldKey] = { columnIndex: c, headerLabel: label };
          count++;
        }
      }
      if (count > bestCount) {
        bestCount = count;
        bestSheetName = sheetName;
        bestHeaderRow = r;
        bestMap = candidateMap;
      }
      if (count === REQUIRED_KEYS.length) break;
    }
    if (bestCount === REQUIRED_KEYS.length) break;
  }

  const missingRequiredHeaders = REQUIRED_KEYS.filter((k) => !bestMap[k]).map(
    (k) => SAP_REQUIRED_FIELD_LABELS[k],
  );

  if (bestHeaderRow === -1 || bestCount === 0) {
    throw new Error(
      `Não foi possível localizar os cabeçalhos obrigatórios do SAP (${REQUIRED_KEYS.map((k) => SAP_REQUIRED_FIELD_LABELS[k]).join(', ')}).`,
    );
  }

  if (missingRequiredHeaders.length > 0) {
    return {
      fileName,
      sheetName: bestSheetName,
      headerRowNumber: bestHeaderRow + 1,
      resolvedColumns: bestMap,
      missingRequiredHeaders,
      rows: [],
    };
  }

  const sheet = workbook.Sheets[bestSheetName];
  const range = XLSX.utils.decode_range(sheet['!ref'] as string);
  const rows: SapRawRow[] = [];

  for (let r = bestHeaderRow + 1; r <= range.e.r; r++) {
    const get = (key: SapFieldKey, preserveLeadingZeros: boolean) => {
      const col = bestMap[key];
      if (!col) return '';
      const addr = XLSX.utils.encode_cell({ r, c: col.columnIndex });
      return readCellText(sheet[addr] as XLSX.CellObject | undefined, preserveLeadingZeros);
    };

    const ordem = get('ordem', true);
    const material = get('material', true);
    const textoBreve = get('textoBreve', false);
    const qtdCol = bestMap['qtdFornecida'];
    const qtdCell = qtdCol
      ? (sheet[XLSX.utils.encode_cell({ r, c: qtdCol.columnIndex })] as XLSX.CellObject | undefined)
      : undefined;
    const qtdInfo = readQuantityCell(qtdCell);
    const qtdFornecida = qtdInfo.text;
    const unidadeMedida = get('unidadeMedida', false);

    // Ignora linhas totalmente em branco
    const hasAny =
      normalizeSapCode(ordem) !== '' ||
      normalizeSapCode(material) !== '' ||
      normalizeSapCode(textoBreve) !== '' ||
      normalizeSapCode(qtdFornecida) !== '' ||
      normalizeSapCode(unidadeMedida) !== '';

    if (!hasAny) continue;

    rows.push({
      sourceRowNumber: r + 1,
      ordem,
      material,
      textoBreve,
      qtdFornecida,
      qtdFornecidaCellType: qtdInfo.cellType,
      ...(qtdInfo.numericValue !== undefined ? { qtdFornecidaNumeric: qtdInfo.numericValue } : {}),
      unidadeMedida,
    });
  }

  return {
    fileName,
    sheetName: bestSheetName,
    headerRowNumber: bestHeaderRow + 1,
    resolvedColumns: bestMap,
    missingRequiredHeaders: [],
    rows,
  };
}
