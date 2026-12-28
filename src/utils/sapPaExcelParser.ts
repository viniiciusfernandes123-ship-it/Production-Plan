import * as XLSX from 'xlsx';
import type { SapPaFieldKey, SapPaParsedWorkbook, SapPaRawRow } from '../types/sapPaImport';
import {
  isSapPaTotalRow,
  resolveSapPaFieldFromHeader,
  SAP_PA_REQUIRED_FIELD_LABELS,
} from './sapPaImportLogic';
import { normalizeSapCode } from './sapImportLogic';

const REQUIRED_KEYS: SapPaFieldKey[] = [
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
  if (typeof cell.w === 'string' && cell.w.trim().length > 0) {
    return cell.w;
  }
  if (preserveLeadingZeros && typeof cell.v === 'number' && Number.isFinite(cell.v)) {
    return Number.isSafeInteger(cell.v) ? cell.v.toFixed(0) : String(cell.v);
  }
  return String(cell.v);
}

/**
 * Lê células de Qtd.fornecida preservando o valor numérico bruto (cell.v) quando a célula
 * do Excel é numérica (`cell.t === 'n'`), evitando interpretações equivocadas de separadores
 * de milhar em padrão US (ex.: "2,475" lido como decimal em vez de 2475).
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
 * Lê células da coluna "Data real do fim" preservando o número serial bruto do Excel
 * (`cell.t === 'n'`) ou o texto exato (`cell.t === 's'`), evitando distorções de fuso horário
 * ou ambiguidade entre DD/MM/AAAA e MM/DD/AAAA no `cell.w` gerado pelo SheetJS.
 */
function readDateCell(cell: XLSX.CellObject | undefined): {
  text: string;
  cellType: 'n' | 's' | 'd' | 'other';
  numericValue?: number;
} {
  if (!cell || cell.v === undefined || cell.v === null) {
    return { text: '', cellType: 'other' };
  }
  if (cell.t === 'n' && typeof cell.v === 'number' && Number.isFinite(cell.v)) {
    const rawDisplay =
      typeof cell.w === 'string' && cell.w.trim().length > 0 ? cell.w.trim() : String(cell.v);
    return {
      text: rawDisplay,
      cellType: 'n',
      numericValue: cell.v,
    };
  }
  if (cell.t === 'd' && cell.v instanceof Date && !Number.isNaN(cell.v.getTime())) {
    const y = String(cell.v.getFullYear()).padStart(4, '0');
    const m = String(cell.v.getMonth() + 1).padStart(2, '0');
    const d = String(cell.v.getDate()).padStart(2, '0');
    return {
      text: `${d}/${m}/${y}`,
      cellType: 'd',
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
 * Lê relatório Excel (.xlsx / .xls) do SAP de Produto Acabado (PA) localizando
 * colunas dinamicamente pelos nomes dos cabeçalhos, ignorando linhas em branco e totalizadores.
 */
export async function parseSapPaExcelFile(file: File): Promise<SapPaParsedWorkbook> {
  const lower = file.name.toLowerCase();
  if (!lower.endsWith('.xlsx') && !lower.endsWith('.xls')) {
    throw new Error('Formato não suportado. Selecione um arquivo Excel (.xlsx ou .xls).');
  }

  const buffer = await file.arrayBuffer();
  return parseSapPaExcelBuffer(buffer, file.name);
}

/**
 * Função desacoplada para leitura e testes unitários diretos sobre buffers XLSX/XLS de PA.
 */
export function parseSapPaExcelBuffer(
  buffer: ArrayBuffer | Uint8Array,
  fileName: string,
): SapPaParsedWorkbook {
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

  let bestSheetName = workbook.SheetNames[0];
  let bestHeaderRow = -1;
  let bestMap: Partial<Record<SapPaFieldKey, { columnIndex: number; headerLabel: string }>> = {};
  let bestRequiredCount = 0;
  let bestTotalCount = 0;

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    const ref = sheet?.['!ref'];
    if (!ref) continue;
    const range = XLSX.utils.decode_range(ref);
    const maxScanRow = Math.min(range.e.r, range.s.r + 20);

    for (let r = range.s.r; r <= maxScanRow; r++) {
      const candidateMap: Partial<Record<SapPaFieldKey, { columnIndex: number; headerLabel: string }>> = {};
      let reqCount = 0;
      let totalCount = 0;

      for (let c = range.s.c; c <= range.e.c; c++) {
        const addr = XLSX.utils.encode_cell({ r, c });
        const cell = sheet[addr] as XLSX.CellObject | undefined;
        const label = normalizeSapCode(readCellText(cell, false));
        if (!label) continue;
        const fieldKey = resolveSapPaFieldFromHeader(label);
        if (fieldKey && !candidateMap[fieldKey]) {
          candidateMap[fieldKey] = { columnIndex: c, headerLabel: label };
          totalCount++;
          if (REQUIRED_KEYS.includes(fieldKey)) reqCount++;
        }
      }

      if (
        reqCount > bestRequiredCount ||
        (reqCount === bestRequiredCount && totalCount > bestTotalCount)
      ) {
        bestRequiredCount = reqCount;
        bestTotalCount = totalCount;
        bestSheetName = sheetName;
        bestHeaderRow = r;
        bestMap = candidateMap;
      }
      if (reqCount === REQUIRED_KEYS.length && totalCount === 8) break;
    }
    if (bestRequiredCount === REQUIRED_KEYS.length && bestTotalCount === 8) break;
  }

  const missingRequiredHeaders = REQUIRED_KEYS.filter((k) => !bestMap[k]).map(
    (k) => SAP_PA_REQUIRED_FIELD_LABELS[k],
  );

  if (bestHeaderRow === -1 || bestTotalCount === 0) {
    throw new Error(
      `Não foi possível localizar os cabeçalhos obrigatórios do SAP de PA (${REQUIRED_KEYS.map((k) => SAP_PA_REQUIRED_FIELD_LABELS[k]).join(', ')}).`,
    );
  }

  if (missingRequiredHeaders.length > 0) {
    return {
      fileName,
      sheetName: bestSheetName,
      headerRowNumber: bestHeaderRow + 1,
      resolvedColumns: bestMap,
      missingRequiredHeaders,
      skippedTotalRowsCount: 0,
      rows: [],
    };
  }

  const sheet = workbook.Sheets[bestSheetName];
  const range = XLSX.utils.decode_range(sheet['!ref'] as string);
  const rows: SapPaRawRow[] = [];
  let skippedTotalRowsCount = 0;

  for (let r = bestHeaderRow + 1; r <= range.e.r; r++) {
    const get = (key: SapPaFieldKey, preserveLeadingZeros: boolean) => {
      const col = bestMap[key];
      if (!col) return '';
      const addr = XLSX.utils.encode_cell({ r, c: col.columnIndex });
      return readCellText(sheet[addr] as XLSX.CellObject | undefined, preserveLeadingZeros);
    };

    const ordem = get('ordem', true);
    const lote = get('lote', true);
    const material = get('material', true);
    const textoBreve = get('textoBreve', false);
    const quantidadeOrdem = get('quantidadeOrdem', false);
    const unidadeMedida = get('unidadeMedida', false);

    const qtdCol = bestMap['qtdFornecida'];
    const qtdCell = qtdCol
      ? (sheet[XLSX.utils.encode_cell({ r, c: qtdCol.columnIndex })] as XLSX.CellObject | undefined)
      : undefined;
    const qtdInfo = readQuantityCell(qtdCell);
    const qtdFornecida = qtdInfo.text;

    const dataCol = bestMap['dataRealFim'];
    const dataCell = dataCol
      ? (sheet[XLSX.utils.encode_cell({ r, c: dataCol.columnIndex })] as XLSX.CellObject | undefined)
      : undefined;
    const dataInfo = readDateCell(dataCell);

    // Ignora linhas totalmente em branco
    const hasAny =
      normalizeSapCode(ordem) !== '' ||
      normalizeSapCode(lote) !== '' ||
      normalizeSapCode(material) !== '' ||
      normalizeSapCode(textoBreve) !== '' ||
      normalizeSapCode(quantidadeOrdem) !== '' ||
      normalizeSapCode(qtdFornecida) !== '' ||
      normalizeSapCode(unidadeMedida) !== '' ||
      normalizeSapCode(dataInfo.text) !== '';

    if (!hasAny) continue;

    // Coleta também valores brutos das demais células da linha para detecção de totalizadores SAP
    const allLineTexts: string[] = [];
    for (let c = range.s.c; c <= range.e.c; c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cellVal = readCellText(sheet[addr] as XLSX.CellObject | undefined, false);
      if (cellVal.trim()) allLineTexts.push(cellVal);
    }

    const candidateRow: SapPaRawRow = {
      sourceRowNumber: r + 1,
      ordem,
      lote,
      material,
      textoBreve,
      quantidadeOrdem,
      qtdFornecida,
      qtdFornecidaCellType: qtdInfo.cellType,
      ...(qtdInfo.numericValue !== undefined ? { qtdFornecidaNumeric: qtdInfo.numericValue } : {}),
      unidadeMedida,
      ...(dataCol
        ? {
            dataRealFim: dataInfo.text,
            dataRealFimCellType: dataInfo.cellType,
            ...(dataInfo.numericValue !== undefined ? { dataRealFimNumeric: dataInfo.numericValue } : {}),
          }
        : {}),
    };

    if (isSapPaTotalRow(candidateRow, allLineTexts)) {
      skippedTotalRowsCount++;
      continue;
    }

    rows.push(candidateRow);
  }

  return {
    fileName,
    sheetName: bestSheetName,
    headerRowNumber: bestHeaderRow + 1,
    resolvedColumns: bestMap,
    missingRequiredHeaders: [],
    skippedTotalRowsCount,
    rows,
  };
}
