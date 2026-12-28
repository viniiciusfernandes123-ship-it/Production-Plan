import {
  PRODUCT_CATALOG,
  type PlanRow,
  type ProductCatalogEntry,
} from '../types/plan';
import type {
  SapPaDateParseStatus,
  SapPaFieldKey,
  SapPaImportHistoryRecord,
  SapPaImportPreview,
  SapPaInconsistencyCode,
  SapPaPreviewItem,
  SapPaRawRow,
  SapPaVolumeUpdateOp,
} from '../types/sapPaImport';
import {
  decimalsEqual,
  formatDateForDisplay,
  normalizeDateToIso,
  normalizeHeaderName,
} from './planLogic';
import {
  normalizeSapCode,
  normalizeSapProductText,
  parseSapQuantity,
} from './sapImportLogic';

export const SAP_PA_AUTO_STATUS = 'Finalizado';

export const SAP_PA_REQUIRED_FIELD_LABELS: Record<SapPaFieldKey, string> = {
  ordem: 'Ordem',
  lote: 'Lote',
  material: 'Material',
  textoBreve: 'Texto breve material',
  quantidadeOrdem: 'Quantidade da ordem',
  qtdFornecida: 'Qtd.fornecida',
  unidadeMedida: 'Unidade de medida',
  dataRealFim: 'Data real do fim',
};

const SAP_PA_HEADER_ALIASES: Record<SapPaFieldKey, string[]> = {
  ordem: [
    'ordem',
    'n ordem',
    'no ordem',
    'num ordem',
    'numero da ordem',
    'ordem de producao',
    'ordem producao',
    'ordem pa',
    'ordem (pa)',
  ],
  lote: [
    'lote',
    'lote pa',
    'lote (pa)',
    'num lote',
    'numero lote',
    'numero do lote',
    'batch',
  ],
  material: [
    'material',
    'cod material',
    'cod. material',
    'codigo material',
    'codigo do material',
    'sku',
    'sku pa',
  ],
  textoBreve: [
    'texto breve material',
    'texto breve de material',
    'texto breve do material',
    'texto breve',
    'descricao material',
    'descricao do material',
    'produto',
  ],
  quantidadeOrdem: [
    'quantidade da ordem',
    'quantidade ordem',
    'qtd da ordem',
    'qtd. da ordem',
    'qtde da ordem',
    'qtde. da ordem',
    'qtd ordem',
    'qtd.ordem',
    'volume da ordem',
  ],
  qtdFornecida: [
    'qtd.fornecida',
    'qtd. fornecida',
    'qtd fornecida',
    'qtde fornecida',
    'qtde. fornecida',
    'quantidade fornecida',
    'qtd fornec',
    'qtd.fornec.',
  ],
  unidadeMedida: [
    'unidade de medida',
    'unidade medida',
    'unid. medida',
    'unid medida',
    'un. medida',
    'un medida',
    'unidade',
    'um',
    'u.m.',
    'uom',
  ],
  // NUNCA incluir "Data início real" como alias
  dataRealFim: [
    'data real do fim',
    'data real de fim',
    'data real fim',
    'data fim real',
    'data do fim real',
    'data de fim real',
    'dt real do fim',
    'dt. real do fim',
    'dt real fim',
    'dt. real fim',
    'fim real',
    'actual finish date',
    'actual finish',
  ],
};

function normalizeSapPaHeaderToken(raw: string): string {
  return normalizeHeaderName(raw)
    .replace(/[._/\\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const NORMALIZED_SAP_PA_HEADER_MAP: Map<string, SapPaFieldKey> = new Map(
  (Object.entries(SAP_PA_HEADER_ALIASES) as [SapPaFieldKey, string[]][]).flatMap(([key, aliases]) =>
    aliases.map((alias) => [normalizeSapPaHeaderToken(alias), key] as [string, SapPaFieldKey]),
  ),
);

export function resolveSapPaFieldFromHeader(header: string): SapPaFieldKey | null {
  const token = normalizeSapPaHeaderToken(header);
  if (!token) return null;
  return NORMALIZED_SAP_PA_HEADER_MAP.get(token) ?? null;
}

/**
 * Identifica linhas de totalização/rodapé exportadas pelo SAP para que nunca sejam
 * tratadas como ordens de produção nem somadas indevidamente.
 */
export function isSapPaTotalRow(row: SapPaRawRow, allLineTexts: string[] = []): boolean {
  const ordemNorm = normalizeSapProductText(row.ordem);
  const textoNorm = normalizeSapProductText(row.textoBreve);
  const materialNorm = normalizeSapProductText(row.material);

  const isTotalToken = (token: string): boolean => {
    if (!token) return false;
    if (/^\*+$/.test(token)) return true;
    return /^(TOTAL|TOTAL GERAL|SUBTOTAL|SUB-TOTAL|SUB TOTAL|SOMA|RESUMO|SOMATORIO)\b/.test(token);
  };

  // Caso 1: coluna Ordem contém marcador de total (*, **, TOTAL, SUBTOTAL, etc.)
  if (isTotalToken(ordemNorm)) return true;
  if (ordemNorm.startsWith('*') && !/\d/.test(ordemNorm)) return true;

  // Caso 2: linha sem Ordem e sem Material, contendo palavra de totalização em qualquer texto
  if (!ordemNorm && !materialNorm) {
    if (isTotalToken(textoNorm)) return true;
    if (allLineTexts.some((txt) => isTotalToken(normalizeSapProductText(txt)))) return true;
    // Linha de resumo numérico solto (sem Ordem, sem Material, sem Produto, mas com Qtd.fornecida)
    if (!textoNorm && normalizeSapCode(row.qtdFornecida) !== '') return true;
  }

  return false;
}

/**
 * Normaliza descrição de produto para comparação tolerante apenas a formatação
 * (acentos, caixa, espaços extras, parênteses e hífens), preservando todas as palavras
 * e números (ex.: "2000 ML" vs "1000 ML" permanecem distintos).
 */
export function normalizeSapPaProductFormat(raw: string): string {
  return normalizeSapProductText(raw)
    .replace(/[()[\]{}\-_/.,;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Verifica correspondência do produto SAP (Texto breve material) com o produto cadastrado no plano PA:
 * - Tolerante a maiúsculas/minúsculas, acentos, espaços extras e pontuação de formatação (ex.: parênteses).
 * - Reconhece também aliases SAP (`sapAliases`) cadastrados para o produto/SKU PA no catálogo.
 * - NÃO aceita produtos diferentes (palavras ou litragens distintas são bloqueadas).
 */
export function matchSapPaProduct(
  sapTextoBreve: string,
  appRow: Pick<PlanRow, 'produto' | 'skuPa'>,
  products: ProductCatalogEntry[],
): { matched: boolean; viaAlias: boolean; matchedAlias?: string } {
  const sapStrict = normalizeSapProductText(sapTextoBreve);
  const sapFmt = normalizeSapPaProductFormat(sapTextoBreve);
  if (!sapStrict || !sapFmt) return { matched: false, viaAlias: false };

  const appProductStrict = normalizeSapProductText(appRow.produto);
  const appProductFmt = normalizeSapPaProductFormat(appRow.produto);

  if (appProductStrict && sapStrict === appProductStrict) {
    return { matched: true, viaAlias: false };
  }
  if (appProductFmt && sapFmt === appProductFmt) {
    return { matched: true, viaAlias: true };
  }

  // Também reconhece compactação de número+unidade como "2000ML" vs "2000 ML"
  const compactUnit = (s: string) => s.replace(/(\d)\s+(ML|L|G|KG|SH|DO)\b/g, '$1$2');
  if (appProductFmt && compactUnit(sapFmt) === compactUnit(appProductFmt)) {
    return { matched: true, viaAlias: true };
  }

  const appSkuPa = normalizeSapCode(appRow.skuPa);
  const catalogEntry =
    products.find((p) => appProductFmt && normalizeSapPaProductFormat(p.name) === appProductFmt) ??
    products.find(
      (p) =>
        appSkuPa &&
        (normalizeSapCode(p.skuPaNacional) === appSkuPa ||
          p.skuPaVariants.some((v) => normalizeSapCode(v.skuPa) === appSkuPa)),
    );

  if (!catalogEntry) {
    return { matched: false, viaAlias: false };
  }

  const catFmt = normalizeSapPaProductFormat(catalogEntry.name);
  if (catFmt && (sapFmt === catFmt || compactUnit(sapFmt) === compactUnit(catFmt))) {
    return { matched: true, viaAlias: sapStrict !== normalizeSapProductText(catalogEntry.name) };
  }

  for (const alias of catalogEntry.sapAliases ?? []) {
    const aliasFmt = normalizeSapPaProductFormat(alias);
    if (aliasFmt && (sapFmt === aliasFmt || compactUnit(sapFmt) === compactUnit(aliasFmt))) {
      return { matched: true, viaAlias: true, matchedAlias: alias };
    }
  }

  return { matched: false, viaAlias: false };
}

/**
 * Valida que a unidade de medida no relatório SAP de PA seja exclusivamente SH.
 */
export function validateSapPaUnit(rawUnit: string): {
  ok: boolean;
  normalizedUnit: string;
  message?: string;
} {
  const cleaned = normalizeSapCode(rawUnit)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();

  if (!cleaned) {
    return {
      ok: false,
      normalizedUnit: '',
      message: 'Unidade de medida vazia (esperado: SH).',
    };
  }

  if (cleaned === 'SH') {
    return { ok: true, normalizedUnit: 'SH' };
  }

  return {
    ok: false,
    normalizedUnit: cleaned,
    message: `Unidade de medida incompatível ("${rawUnit.trim()}"). Esperado: SH.`,
  };
}

/**
 * Calcula exatamente os três volumes de PA a partir de `Qtd.fornecida` inteira em SH,
 * utilizando aritmética inteira exata (BigInt) para evitar erro de ponto flutuante:
 * - Volume PA (SH)    = Qtd.fornecida SAP
 * - Volume PA (Doses) = Volume PA (SH) × 20
 * - Volume PA (L)     = Volume PA (SH) × 2
 */
export function computePaVolumesFromSh(shIntegerString: string): {
  volumePaSh: string;
  volumePaDoses: string;
  volumePaL: string;
} {
  const cleaned = shIntegerString.trim();
  if (!/^\d+$/.test(cleaned)) {
    throw new Error(`Valor SH inválido para conversão PA: "${shIntegerString}"`);
  }
  const shBig = BigInt(cleaned);
  return {
    volumePaSh: shBig.toString(),
    volumePaDoses: (shBig * 20n).toString(),
    volumePaL: (shBig * 2n).toString(),
  };
}

export interface SapPaParsedDateResult {
  status: SapPaDateParseStatus;
  isoDate: string; // YYYY-MM-DD (formato interno do app para cálculos, filtros e input date)
  displayDate: string; // DD/MM/AAAA
  rawText: string;
  message?: string;
}

function buildValidDateResult(year: number, month: number, day: number, rawText: string): SapPaParsedDateResult {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    year < 1900 ||
    year > 9999 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return {
      status: 'invalid',
      isoDate: '',
      displayDate: '',
      rawText,
      message: `Data real do fim inválida ("${rawText}").`,
    };
  }
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return {
      status: 'invalid',
      isoDate: '',
      displayDate: '',
      rawText,
      message: `Data real do fim inválida ("${rawText}").`,
    };
  }
  const y = String(year).padStart(4, '0');
  const m = String(month).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return {
    status: 'valid',
    isoDate: `${y}-${m}-${d}`,
    displayDate: `${d}/${m}/${y}`,
    rawText,
  };
}

function decodeExcelSerialDate(serial: number): { y: number; m: number; d: number } | null {
  const days = Math.floor(serial);
  if (!Number.isFinite(days) || days <= 0 || days >= 2958466 || days === 60) {
    return null;
  }
  // Sistema 1900 do Excel: dia 61 = 01/03/1900; dias 1..59 = 01/01/1900..28/02/1900
  const adjustedDays = days < 60 ? days + 1 : days;
  const utcMs = Date.UTC(1899, 11, 30) + adjustedDays * 86_400_000;
  const dt = new Date(utcMs);
  return {
    y: dt.getUTCFullYear(),
    m: dt.getUTCMonth() + 1,
    d: dt.getUTCDate(),
  };
}

/**
 * Converte "Data real do fim" do relatório SAP para data válida (ISO interna `YYYY-MM-DD`
 * e exibição `DD/MM/AAAA`). Suporta serial numérico do Excel, `DD/MM/AAAA`, `DD.MM.AAAA`,
 * `DD-MM-AAAA`, `AAAA-MM-DD` e `AAAAMMDD` do SAP. Ignora vazios e zeros (`00000000`).
 * Datas vazias ou inválidas nunca sobrescrevem a data existente no aplicativo.
 */
export function parseSapPaFinishDate(
  rawInput?: string,
  numericValue?: number,
  cellType?: 'n' | 's' | 'd' | 'other',
): SapPaParsedDateResult {
  const rawText = (rawInput ?? '').trim();

  // Caso 1: serial numérico do Excel (ex.: 46464 -> 18/03/2027)
  if (cellType === 'n' && typeof numericValue === 'number' && Number.isFinite(numericValue)) {
    if (numericValue === 0) {
      return { status: 'empty', isoDate: '', displayDate: '', rawText };
    }
    const parsed = decodeExcelSerialDate(numericValue);
    if (parsed) {
      return buildValidDateResult(parsed.y, parsed.m, parsed.d, rawText || String(numericValue));
    }
    return {
      status: 'invalid',
      isoDate: '',
      displayDate: '',
      rawText: rawText || String(numericValue),
      message: `Data real do fim inválida ("${rawText || String(numericValue)}").`,
    };
  }

  if (!rawText) {
    return { status: 'empty', isoDate: '', displayDate: '', rawText: '' };
  }

  // Placeholders vazios comuns exportados pelo SAP
  if (/^(0{8}|0{1,2}[/.-]0{1,2}[/.-]0{2,4}|-+|—)$/.test(rawText)) {
    return { status: 'empty', isoDate: '', displayDate: '', rawText };
  }

  // Caso 2: ISO YYYY-MM-DD (com ou sem hora após T ou espaço)
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/.exec(rawText);
  if (isoMatch) {
    return buildValidDateResult(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]), rawText);
  }

  // Caso 3: Padrão BR/SAP DD/MM/AAAA, DD.MM.AAAA ou DD-MM-AAAA (com ou sem hora)
  const brMatch = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:\s.*)?$/.exec(rawText);
  if (brMatch) {
    return buildValidDateResult(Number(brMatch[3]), Number(brMatch[2]), Number(brMatch[1]), rawText);
  }

  // Caso 4: Compacto SAP AAAAMMDD (8 dígitos)
  const compactMatch = /^(\d{4})(\d{2})(\d{2})$/.exec(rawText);
  if (compactMatch) {
    return buildValidDateResult(
      Number(compactMatch[1]),
      Number(compactMatch[2]),
      Number(compactMatch[3]),
      rawText,
    );
  }

  return {
    status: 'invalid',
    isoDate: '',
    displayDate: '',
    rawText,
    message: `Data real do fim inválida ("${rawText}").`,
  };
}

function buildPaDuplicateSignature(row: SapPaRawRow): string {
  const ordem = normalizeSapCode(row.ordem);
  const material = normalizeSapCode(row.material);
  const produto = normalizeSapPaProductFormat(row.textoBreve);
  const unit = validateSapPaUnit(row.unidadeMedida).normalizedUnit || normalizeSapCode(row.unidadeMedida).toUpperCase();
  const qty = parseSapQuantity(row.qtdFornecida, row.qtdFornecidaNumeric, row.qtdFornecidaCellType);
  const qtySig = qty.ok ? `OK:${qty.canonicalKey}` : `ERR:${qty.errorCode ?? 'inv'}:${row.qtdFornecida.trim()}`;
  const dateRes = parseSapPaFinishDate(row.dataRealFim, row.dataRealFimNumeric, row.dataRealFimCellType);
  const dateSig = dateRes.status === 'valid' ? `D:${dateRes.isoDate}` : `D:${dateRes.status}:${dateRes.rawText}`;
  return `${ordem}||${material}||${produto}||${unit}||${qtySig}||${dateSig}`;
}

function valuesEqualInteger(existingVal: string, expectedVal: string): boolean {
  const a = existingVal.trim();
  const b = expectedVal.trim();
  if (a === '' || b === '') return a === b;
  if (a === b) return true;
  return decimalsEqual(a, b);
}

function summarizeUnique(rows: PlanRow[], getter: (r: PlanRow) => string): string {
  return Array.from(new Set(rows.map((r) => getter(r).trim()).filter(Boolean))).join(' / ');
}

/**
 * Executa a conferência e validação completa do relatório SAP de PA antes da confirmação:
 * - Identificador principal: SAP Ordem = APP Ordem (PA)
 * - Critérios adicionais:   SAP Material = APP SKU PA, SAP Texto breve material ≈ Produto cadastrado
 * - Unidade obrigatória:    SH
 * - Quantidade fornecida:   Inteira >= 0 (0 explícito é válido; vazio/inválido/ambíguo é bloqueado)
 * - Ignora `Quantidade da ordem` (referência apenas) e nunca soma ordens duplicadas.
 */
export function buildSapPaImportPreview(
  sapRows: SapPaRawRow[],
  existingRows: PlanRow[],
  products: ProductCatalogEntry[] = PRODUCT_CATALOG,
): SapPaImportPreview {
  const byOrderPa = new Map<string, PlanRow[]>();
  for (const row of existingRows) {
    const key = normalizeSapCode(row.ordemPa);
    if (!key) continue;
    const list = byOrderPa.get(key);
    if (list) list.push(row);
    else byOrderPa.set(key, [row]);
  }

  // Detecta ordens duplicadas no próprio relatório SAP
  const orderGroups = new Map<string, SapPaRawRow[]>();
  for (const sr of sapRows) {
    const key = normalizeSapCode(sr.ordem);
    if (!key) continue;
    const list = orderGroups.get(key);
    if (list) list.push(sr);
    else orderGroups.set(key, [sr]);
  }

  const conflictingOrders = new Set<string>();
  const firstOccurrenceByOrder = new Map<string, number>();
  for (const [key, group] of orderGroups.entries()) {
    if (group.length > 1) {
      const signatures = new Set(group.map(buildPaDuplicateSignature));
      if (signatures.size > 1) {
        conflictingOrders.add(key);
      } else {
        firstOccurrenceByOrder.set(key, group[0].sourceRowNumber);
      }
    }
  }

  const items: SapPaPreviewItem[] = [];
  let validatedCount = 0;
  let divergenceCount = 0;
  let notFoundCount = 0;
  let unchangedCount = 0;

  for (const sr of sapRows) {
    const ordem = normalizeSapCode(sr.ordem);
    const lote = normalizeSapCode(sr.lote);
    const material = normalizeSapCode(sr.material);
    const textoBreve = normalizeSapCode(sr.textoBreve);
    const quantidadeOrdemRef = normalizeSapCode(sr.quantidadeOrdem);
    const unidadeMedida = normalizeSapCode(sr.unidadeMedida);
    const qtdRaw = sr.qtdFornecida ?? '';

    const unitResult = validateSapPaUnit(unidadeMedida);
    const qtyResult = parseSapQuantity(qtdRaw, sr.qtdFornecidaNumeric, sr.qtdFornecidaCellType);
    const dateResult = parseSapPaFinishDate(
      sr.dataRealFim,
      sr.dataRealFimNumeric,
      sr.dataRealFimCellType,
    );
    const computed = qtyResult.ok ? computePaVolumesFromSh(qtyResult.storageValue) : null;

    const makeItem = (
      partial: Omit<
        SapPaPreviewItem,
        | 'sourceRowNumber'
        | 'ordem'
        | 'lote'
        | 'material'
        | 'textoBreve'
        | 'quantidadeOrdemRef'
        | 'qtdFornecidaRaw'
        | 'unidadeMedida'
        | 'dataRealFimRaw'
        | 'dataRealFimStatus'
        | 'dataRealFimIso'
        | 'dataRealFimDisplay'
        | 'currentStatusPa'
        | 'newStatusPa'
        | 'shouldUpdateStatusPa'
      > & {
        currentStatusPa?: string;
        newStatusPa?: string;
        shouldUpdateStatusPa?: boolean;
      },
    ): SapPaPreviewItem => ({
      sourceRowNumber: sr.sourceRowNumber,
      ordem,
      lote,
      material,
      textoBreve,
      quantidadeOrdemRef,
      qtdFornecidaRaw: qtdRaw,
      unidadeMedida,
      dataRealFimRaw: dateResult.rawText,
      dataRealFimStatus: dateResult.status,
      dataRealFimIso: dateResult.isoDate,
      dataRealFimDisplay: dateResult.displayDate,
      currentStatusPa: partial.currentStatusPa ?? '',
      newStatusPa: partial.newStatusPa ?? '',
      shouldUpdateStatusPa: partial.shouldUpdateStatusPa ?? false,
      ...partial,
    });

    // Duplicata idêntica no relatório SAP (ignorada sem duplicar/somar volumes)
    if (ordem && firstOccurrenceByOrder.has(ordem) && firstOccurrenceByOrder.get(ordem) !== sr.sourceRowNumber) {
      unchangedCount++;
      items.push(
        makeItem({
          appOrdemPa: '',
          appLotePa: '',
          appSkuPa: '',
          appProduto: '',
          matchedRowId: null,
          matchedRowCount: 0,
          matchedViaAlias: false,
          currentSh: '',
          currentDoses: '',
          currentL: '',
          currentDataRealizadoPa: '',
          newSh: '',
          newDoses: '',
          newL: '',
          newDataRealizadoPa: '',
          shouldUpdateDate: false,
          status: 'sem_alteracao',
          statusLabel: 'Sem alteração',
          tone: 'slate',
          checks: { ordem: 'review', sku: 'pending', produto: 'pending', unidade: 'pending', data: 'pending' },
          inconsistencyCode: 'duplicate_identical',
          statusMessage: 'Ordem duplicada com dados idênticos no relatório SAP (ignorada para não somar volumes).',
        }),
      );
      continue;
    }

    // Ordem obrigatória
    if (!ordem) {
      divergenceCount++;
      items.push(
        makeItem({
          appOrdemPa: '',
          appLotePa: '',
          appSkuPa: '',
          appProduto: '',
          matchedRowId: null,
          matchedRowCount: 0,
          matchedViaAlias: false,
          currentSh: '',
          currentDoses: '',
          currentL: '',
          currentDataRealizadoPa: '',
          newSh: '',
          newDoses: '',
          newL: '',
          newDataRealizadoPa: '',
          shouldUpdateDate: false,
          status: 'divergencia',
          statusLabel: 'Divergência',
          tone: 'red',
          checks: { ordem: 'mismatch', sku: 'pending', produto: 'pending', unidade: 'pending', data: 'pending' },
          inconsistencyCode: 'missing_order',
          statusMessage: 'Número da Ordem PA não informado no relatório SAP.',
        }),
      );
      continue;
    }

    // Ordem duplicada conflitante no SAP (nunca soma automaticamente)
    if (conflictingOrders.has(ordem)) {
      const orderMatches = byOrderPa.get(ordem) ?? [];
      divergenceCount++;
      items.push(
        makeItem({
          appOrdemPa: summarizeUnique(orderMatches, (r) => r.ordemPa),
          appLotePa: summarizeUnique(orderMatches, (r) => r.lotePa),
          appSkuPa: summarizeUnique(orderMatches, (r) => r.skuPa),
          appProduto: summarizeUnique(orderMatches, (r) => r.produto),
          matchedRowId: null,
          matchedRowCount: orderMatches.length,
          matchedViaAlias: false,
          currentSh: '',
          currentDoses: '',
          currentL: '',
          currentDataRealizadoPa: '',
          newSh: '',
          newDoses: '',
          newL: '',
          newDataRealizadoPa: '',
          shouldUpdateDate: false,
          status: 'divergencia',
          statusLabel: 'Divergência',
          tone: 'red',
          checks: { ordem: 'mismatch', sku: 'pending', produto: 'pending', unidade: 'pending', data: 'pending' },
          inconsistencyCode: 'duplicate_conflict',
          statusMessage: 'Ordem duplicada no relatório SAP com informações conflitantes (volumes não somados automaticamente).',
        }),
      );
      continue;
    }

    // Localiza Ordem PA no plano
    const orderMatches = byOrderPa.get(ordem) ?? [];
    if (orderMatches.length === 0) {
      notFoundCount++;
      items.push(
        makeItem({
          appOrdemPa: '',
          appLotePa: '',
          appSkuPa: '',
          appProduto: '',
          matchedRowId: null,
          matchedRowCount: 0,
          matchedViaAlias: false,
          currentSh: '',
          currentDoses: '',
          currentL: '',
          currentDataRealizadoPa: '',
          newSh: '',
          newDoses: '',
          newL: '',
          newDataRealizadoPa: '',
          shouldUpdateDate: false,
          status: 'nao_localizado',
          statusLabel: 'Não localizado',
          tone: 'amber',
          checks: { ordem: 'mismatch', sku: 'pending', produto: 'pending', unidade: 'pending', data: 'pending' },
          statusMessage: 'Ordem de PA não localizada no plano de produção.',
        }),
      );
      continue;
    }

    // Ordem associada a mais de uma linha no plano -> bloqueia para conferência manual
    if (orderMatches.length > 1) {
      divergenceCount++;
      items.push(
        makeItem({
          appOrdemPa: summarizeUnique(orderMatches, (r) => r.ordemPa),
          appLotePa: summarizeUnique(orderMatches, (r) => r.lotePa),
          appSkuPa: summarizeUnique(orderMatches, (r) => r.skuPa),
          appProduto: summarizeUnique(orderMatches, (r) => r.produto),
          matchedRowId: null,
          matchedRowCount: orderMatches.length,
          matchedViaAlias: false,
          currentSh: '',
          currentDoses: '',
          currentL: '',
          currentDataRealizadoPa: '',
          newSh: computed?.volumePaSh ?? '',
          newDoses: computed?.volumePaDoses ?? '',
          newL: computed?.volumePaL ?? '',
          newDataRealizadoPa: '',
          shouldUpdateDate: false,
          status: 'divergencia',
          statusLabel: 'Divergência',
          tone: 'amber',
          checks: {
            ordem: 'review',
            sku: 'pending',
            produto: 'pending',
            unidade: unitResult.ok ? 'approved' : 'mismatch',
            data: dateResult.status === 'valid' ? 'approved' : dateResult.status === 'invalid' ? 'review' : 'pending',
          },
          inconsistencyCode: 'ambiguous_base_match',
          statusMessage: `A mesma Ordem PA está vinculada a ${orderMatches.length} linhas do plano. Atualização automática bloqueada para conferência manual e evitar duplicidade de volumes.`,
        }),
      );
      continue;
    }

    // Única linha localizada
    const matchedRow = orderMatches[0];
    const currentSh = matchedRow.volumePaSh ?? '';
    const currentDoses = matchedRow.volumePaDoses ?? '';
    const currentL = matchedRow.volumePaL ?? '';
    const currentDataRealizadoPa = matchedRow.dataRealizadoPa ?? '';
    const currentDateIso = normalizeDateToIso(currentDataRealizadoPa);

    // Validação 2: SKU PA (SAP Material = APP SKU PA)
    if (!material) {
      divergenceCount++;
      items.push(
        makeItem({
          appOrdemPa: matchedRow.ordemPa,
          appLotePa: matchedRow.lotePa,
          appSkuPa: matchedRow.skuPa,
          appProduto: matchedRow.produto,
          matchedRowId: matchedRow.id,
          matchedRowCount: 1,
          matchedViaAlias: false,
          currentSh,
          currentDoses,
          currentL,
          currentDataRealizadoPa,
          newSh: '',
          newDoses: '',
          newL: '',
          newDataRealizadoPa: currentDataRealizadoPa,
          shouldUpdateDate: false,
          status: 'divergencia',
          statusLabel: 'Divergência',
          tone: 'red',
          checks: { ordem: 'approved', sku: 'mismatch', produto: 'pending', unidade: 'pending', data: 'pending' },
          inconsistencyCode: 'missing_sku',
          statusMessage: 'SKU PA (Material) não informado no relatório SAP.',
        }),
      );
      continue;
    }

    if (normalizeSapCode(matchedRow.skuPa) !== material) {
      divergenceCount++;
      items.push(
        makeItem({
          appOrdemPa: matchedRow.ordemPa,
          appLotePa: matchedRow.lotePa,
          appSkuPa: matchedRow.skuPa,
          appProduto: matchedRow.produto,
          matchedRowId: matchedRow.id,
          matchedRowCount: 1,
          matchedViaAlias: false,
          currentSh,
          currentDoses,
          currentL,
          currentDataRealizadoPa,
          newSh: '',
          newDoses: '',
          newL: '',
          newDataRealizadoPa: currentDataRealizadoPa,
          shouldUpdateDate: false,
          status: 'divergencia',
          statusLabel: 'Divergência',
          tone: 'red',
          checks: { ordem: 'approved', sku: 'mismatch', produto: 'pending', unidade: 'pending', data: 'pending' },
          inconsistencyCode: 'sku_mismatch',
          statusMessage: `Divergência de SKU PA (SAP: ${material} · Plano: ${matchedRow.skuPa || 'vazio'}).`,
        }),
      );
      continue;
    }

    // Validação 3: Produto (Texto breve material ≈ Produto no plano / catálogo)
    if (!textoBreve) {
      divergenceCount++;
      items.push(
        makeItem({
          appOrdemPa: matchedRow.ordemPa,
          appLotePa: matchedRow.lotePa,
          appSkuPa: matchedRow.skuPa,
          appProduto: matchedRow.produto,
          matchedRowId: matchedRow.id,
          matchedRowCount: 1,
          matchedViaAlias: false,
          currentSh,
          currentDoses,
          currentL,
          currentDataRealizadoPa,
          newSh: '',
          newDoses: '',
          newL: '',
          newDataRealizadoPa: currentDataRealizadoPa,
          shouldUpdateDate: false,
          status: 'divergencia',
          statusLabel: 'Divergência',
          tone: 'red',
          checks: { ordem: 'approved', sku: 'approved', produto: 'mismatch', unidade: 'pending', data: 'pending' },
          inconsistencyCode: 'missing_product',
          statusMessage: 'Descrição do produto (Texto breve material) não informada no relatório SAP.',
        }),
      );
      continue;
    }

    const productCheck = matchSapPaProduct(textoBreve, matchedRow, products);
    if (!productCheck.matched) {
      divergenceCount++;
      items.push(
        makeItem({
          appOrdemPa: matchedRow.ordemPa,
          appLotePa: matchedRow.lotePa,
          appSkuPa: matchedRow.skuPa,
          appProduto: matchedRow.produto,
          matchedRowId: matchedRow.id,
          matchedRowCount: 1,
          matchedViaAlias: false,
          currentSh,
          currentDoses,
          currentL,
          currentDataRealizadoPa,
          newSh: '',
          newDoses: '',
          newL: '',
          newDataRealizadoPa: currentDataRealizadoPa,
          shouldUpdateDate: false,
          status: 'divergencia',
          statusLabel: 'Divergência',
          tone: 'red',
          checks: { ordem: 'approved', sku: 'approved', produto: 'mismatch', unidade: 'pending', data: 'pending' },
          inconsistencyCode: 'product_mismatch',
          statusMessage: `Divergência de produto (SAP: ${textoBreve} · Plano: ${matchedRow.produto || 'vazio'}).`,
        }),
      );
      continue;
    }

    // Validação 4: Unidade de medida deve ser SH
    if (!unitResult.ok) {
      divergenceCount++;
      items.push(
        makeItem({
          appOrdemPa: matchedRow.ordemPa,
          appLotePa: matchedRow.lotePa,
          appSkuPa: matchedRow.skuPa,
          appProduto: matchedRow.produto,
          matchedRowId: matchedRow.id,
          matchedRowCount: 1,
          matchedViaAlias: productCheck.viaAlias,
          currentSh,
          currentDoses,
          currentL,
          currentDataRealizadoPa,
          newSh: '',
          newDoses: '',
          newL: '',
          newDataRealizadoPa: currentDataRealizadoPa,
          shouldUpdateDate: false,
          status: 'divergencia',
          statusLabel: 'Divergência',
          tone: 'red',
          checks: { ordem: 'approved', sku: 'approved', produto: 'approved', unidade: 'mismatch', data: 'pending' },
          inconsistencyCode: 'incompatible_unit',
          statusMessage: unitResult.message ?? 'Unidade de medida incompatível (esperado: SH).',
        }),
      );
      continue;
    }

    // Validação 5: Qtd.fornecida (vazio, inválido, negativo ou ambíguo/fracionado bloqueiam atualização)
    if (!qtyResult.ok || !computed) {
      divergenceCount++;
      const code = (qtyResult.errorCode ?? 'invalid_quantity') as SapPaInconsistencyCode;
      items.push(
        makeItem({
          appOrdemPa: matchedRow.ordemPa,
          appLotePa: matchedRow.lotePa,
          appSkuPa: matchedRow.skuPa,
          appProduto: matchedRow.produto,
          matchedRowId: matchedRow.id,
          matchedRowCount: 1,
          matchedViaAlias: productCheck.viaAlias,
          currentSh,
          currentDoses,
          currentL,
          currentDataRealizadoPa,
          newSh: '',
          newDoses: '',
          newL: '',
          newDataRealizadoPa: currentDataRealizadoPa,
          shouldUpdateDate: false,
          status: 'divergencia',
          statusLabel: 'Divergência',
          tone: code === 'ambiguous_quantity' ? 'amber' : 'red',
          checks: { ordem: 'approved', sku: 'approved', produto: 'approved', unidade: 'approved', data: 'pending' },
          inconsistencyCode: code,
          statusMessage:
            code === 'empty_quantity'
              ? 'Quantidade fornecida vazia no SAP (valores existentes não serão apagados).'
              : qtyResult.message ?? 'Quantidade fornecida inválida no SAP.',
        }),
      );
      continue;
    }

    // Regra da 4ª coluna (Data real do fim -> Data realizado (PA)):
    // Se vazia ou inválida no SAP, NÃO modifica a data existente no aplicativo.
    const shouldUpdateDate = dateResult.status === 'valid';
    const nextDataRealizadoPa = shouldUpdateDate ? dateResult.isoDate : currentDataRealizadoPa;
    const dateCheckState =
      dateResult.status === 'valid'
        ? 'approved'
        : dateResult.status === 'invalid'
          ? 'review'
          : 'pending';

    // Regra automática do Status PA: quando as 3 colunas (SH, Doses, L) forem válidas e > 0,
    // atualizar Status PA para "Finalizado". Se qualquer uma for 0, preservar status existente.
    const currentStatusPa = (matchedRow.statusPa ?? '').trim();
    const allThreePositive =
      BigInt(computed.volumePaSh) > 0n &&
      BigInt(computed.volumePaDoses) > 0n &&
      BigInt(computed.volumePaL) > 0n;
    const shouldUpdateStatusPa = allThreePositive && currentStatusPa !== SAP_PA_AUTO_STATUS;
    const nextStatusPa = shouldUpdateStatusPa ? SAP_PA_AUTO_STATUS : currentStatusPa;

    // Idempotência: compara as 4 colunas + Status PA simultaneamente
    const sameSh = valuesEqualInteger(currentSh, computed.volumePaSh);
    const sameDoses = valuesEqualInteger(currentDoses, computed.volumePaDoses);
    const sameL = valuesEqualInteger(currentL, computed.volumePaL);
    const sameDate = shouldUpdateDate ? currentDateIso === dateResult.isoDate : true;
    const sameStatusPa = !shouldUpdateStatusPa;

    const dateNote =
      dateResult.status === 'invalid'
        ? ` Data real do fim inválida ("${dateResult.rawText}") — data existente preservada.`
        : dateResult.status === 'empty'
          ? ' Data real do fim vazia no SAP — data existente preservada.'
          : '';

    if (sameSh && sameDoses && sameL && sameDate && sameStatusPa) {
      unchangedCount++;
      items.push(
        makeItem({
          appOrdemPa: matchedRow.ordemPa,
          appLotePa: matchedRow.lotePa,
          appSkuPa: matchedRow.skuPa,
          appProduto: matchedRow.produto,
          matchedRowId: matchedRow.id,
          matchedRowCount: 1,
          matchedViaAlias: productCheck.viaAlias,
          currentSh,
          currentDoses,
          currentL,
          currentDataRealizadoPa,
          currentStatusPa,
          newSh: computed.volumePaSh,
          newDoses: computed.volumePaDoses,
          newL: computed.volumePaL,
          newDataRealizadoPa: nextDataRealizadoPa,
          newStatusPa: currentStatusPa,
          shouldUpdateDate: false,
          shouldUpdateStatusPa: false,
          status: 'sem_alteracao',
          statusLabel: 'Sem alteração',
          tone: 'slate',
          checks: {
            ordem: 'approved',
            sku: 'approved',
            produto: 'approved',
            unidade: 'approved',
            data: dateCheckState,
          },
          statusMessage:
            dateResult.status === 'valid'
              ? allThreePositive
                ? 'Os três volumes PA, a Data realizado (PA) e o Status PA ("Finalizado") já correspondem.'
                : 'Os três volumes PA e a Data realizado (PA) já correspondem aos valores do SAP (quantidade zero mantém o Status PA existente).'
              : `Os três volumes PA já correspondem aos valores calculados do SAP.${dateNote}`,
        }),
      );
      continue;
    }

    // Tudo validado e há diferença em pelo menos uma coluna (ou Status PA pendente -> "Finalizado")
    validatedCount++;
    const isZero = computed.volumePaSh === '0';
    const onlyStatusChanged = sameSh && sameDoses && sameL && sameDate && shouldUpdateStatusPa;
    const onlyDateChanged = sameSh && sameDoses && sameL && !sameDate && !shouldUpdateStatusPa;
    const baseMsg = onlyStatusChanged
      ? 'Volumes e data já atualizados. Confirme para atualizar Status PA para "Finalizado".'
      : onlyDateChanged
        ? `Volumes já atualizados. Confirme para atualizar Data realizado (PA) para ${dateResult.displayDate}.`
        : isZero
          ? 'Quantidade zero registrada explicitamente no SAP. Confirme para atualizar os volumes para 0 (Status PA existente preservado).'
          : productCheck.viaAlias
            ? `Ordem PA, SKU PA, produto e unidade SH validados (variação reconhecida). Status PA → "Finalizado".`
            : `Ordem PA, SKU PA, produto e unidade SH validados. Status PA → "Finalizado".`;

    items.push(
      makeItem({
        appOrdemPa: matchedRow.ordemPa,
        appLotePa: matchedRow.lotePa,
        appSkuPa: matchedRow.skuPa,
        appProduto: matchedRow.produto,
        matchedRowId: matchedRow.id,
        matchedRowCount: 1,
        matchedViaAlias: productCheck.viaAlias,
        currentSh,
        currentDoses,
        currentL,
        currentDataRealizadoPa,
        currentStatusPa,
        newSh: computed.volumePaSh,
        newDoses: computed.volumePaDoses,
        newL: computed.volumePaL,
        newDataRealizadoPa: nextDataRealizadoPa,
        newStatusPa: nextStatusPa,
        shouldUpdateDate: shouldUpdateDate && !sameDate,
        shouldUpdateStatusPa,
        status: 'validado',
        statusLabel: 'Validado',
        tone: 'green',
        checks: {
          ordem: 'approved',
          sku: 'approved',
          produto: 'approved',
          unidade: 'approved',
          data: dateCheckState,
        },
        statusMessage: `${baseMsg}${dateNote}`,
      }),
    );
  }

  const pendingItems = items.filter((it) => it.status === 'divergencia' || it.status === 'nao_localizado');

  return {
    items,
    pendingItems,
    summary: {
      totalOrdersAnalyzed: sapRows.length,
      validatedCount,
      divergenceCount,
      notFoundCount,
      unchangedCount,
    },
  };
}

/**
 * Constrói operações de atualização exclusivamente para os registros com status `validado`.
 */
export function buildSapPaUpdateOperations(
  preview: SapPaImportPreview,
  existingRows: PlanRow[],
): SapPaVolumeUpdateOp[] {
  const rowMap = new Map(existingRows.map((r) => [r.id, r]));
  const ops: SapPaVolumeUpdateOp[] = [];
  for (const item of preview.items) {
    if (item.status !== 'validado' || !item.matchedRowId) continue;
    const existing = rowMap.get(item.matchedRowId);
    if (!existing) continue;
    const prevDate = existing.dataRealizadoPa ?? '';
    const nextDate = item.shouldUpdateDate ? item.newDataRealizadoPa : prevDate;
    const prevStatusPa = existing.statusPa ?? '';
    const nextStatusPa = item.shouldUpdateStatusPa ? item.newStatusPa : prevStatusPa;
    ops.push({
      rowId: existing.id,
      newVolumePaSh: item.newSh,
      newVolumePaDoses: item.newDoses,
      newVolumePaL: item.newL,
      shouldUpdateDate: item.shouldUpdateDate,
      newDataRealizadoPa: nextDate,
      shouldUpdateStatusPa: item.shouldUpdateStatusPa,
      newStatusPa: nextStatusPa,
      change: {
        rowId: existing.id,
        ordemPa: existing.ordemPa,
        skuPa: existing.skuPa,
        produto: existing.produto,
        previousSh: existing.volumePaSh ?? '',
        newSh: item.newSh,
        previousDoses: existing.volumePaDoses ?? '',
        newDoses: item.newDoses,
        previousL: existing.volumePaL ?? '',
        newL: item.newL,
        previousDataRealizadoPa: prevDate,
        newDataRealizadoPa: nextDate,
        previousStatusPa: prevStatusPa,
        newStatusPa: nextStatusPa,
      },
    });
  }
  return ops;
}

/**
 * Aplica simultaneamente EXCLUSIVAMENTE `volumePaSh`, `volumePaDoses`, `volumePaL`,
 * (quando `shouldUpdateDate` for verdadeiro) `dataRealizadoPa`, e
 * (quando `shouldUpdateStatusPa` for verdadeiro) `statusPa`, preservando intactas
 * todas as demais colunas, IDs e sequência original (`rowOrder`).
 */
export function applySapPaVolumeUpdatesToRows(
  rows: PlanRow[],
  ops: SapPaVolumeUpdateOp[],
  nowMs = Date.now(),
): PlanRow[] {
  if (ops.length === 0) return rows;
  const updateMap = new Map(ops.map((op) => [op.rowId, op]));
  return rows.map((row) => {
    const op = updateMap.get(row.id);
    if (!op) return row;
    return {
      ...row,
      volumePaSh: op.newVolumePaSh,
      volumePaDoses: op.newVolumePaDoses,
      volumePaL: op.newVolumePaL,
      ...(op.shouldUpdateDate ? { dataRealizadoPa: op.newDataRealizadoPa } : {}),
      ...(op.shouldUpdateStatusPa ? { statusPa: op.newStatusPa } : {}),
      updatedAtMs: nowMs,
    };
  });
}

export function generateSapPaImportId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `sappa_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
}

export function buildSapPaImportHistoryRecord(params: {
  fileName: string;
  userEmail: string;
  userName: string;
  preview: SapPaImportPreview;
  ops: SapPaVolumeUpdateOp[];
  now?: Date;
}): SapPaImportHistoryRecord {
  const now = params.now ?? new Date();
  return {
    id: generateSapPaImportId(),
    fileName: params.fileName.trim().slice(0, 240) || 'relatorio_sap_pa.xlsx',
    importedAtIso: now.toISOString(),
    importedAtMs: now.getTime(),
    userEmail: params.userEmail.slice(0, 160),
    userName: params.userName.slice(0, 160),
    totalSapRows: params.preview.summary.totalOrdersAnalyzed,
    validatedCount: params.preview.summary.validatedCount,
    updatedCount: params.ops.length,
    unchangedCount: params.preview.summary.unchangedCount,
    notFoundCount: params.preview.summary.notFoundCount,
    divergenceCount: params.preview.summary.divergenceCount,
    changes: params.ops.slice(0, 490).map((op) => ({
      rowId: op.change.rowId.slice(0, 128),
      ordemPa: op.change.ordemPa.slice(0, 120),
      skuPa: op.change.skuPa.slice(0, 120),
      produto: op.change.produto.slice(0, 240),
      previousSh: op.change.previousSh.slice(0, 64),
      newSh: op.change.newSh.slice(0, 64),
      previousDoses: op.change.previousDoses.slice(0, 64),
      newDoses: op.change.newDoses.slice(0, 64),
      previousL: op.change.previousL.slice(0, 64),
      newL: op.change.newL.slice(0, 64),
      previousDataRealizadoPa: op.change.previousDataRealizadoPa.slice(0, 32),
      newDataRealizadoPa: op.change.newDataRealizadoPa.slice(0, 32),
      previousStatusPa: (op.change.previousStatusPa ?? '').slice(0, 64),
      newStatusPa: (op.change.newStatusPa ?? '').slice(0, 64),
    })),
  };
}

export { formatDateForDisplay };
