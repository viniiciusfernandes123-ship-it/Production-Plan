import {
  PRODUCT_CATALOG,
  type PlanRow,
  type ProductCatalogEntry,
} from '../types/plan';
import type {
  SapFieldKey,
  SapImportHistoryRecord,
  SapImportPreview,
  SapInconsistencyCode,
  SapPreviewItem,
  SapRawRow,
  SapVolumeUpdateOp,
} from '../types/sapImport';
import {
  decimalsEqual,
  formatIntegerWithThousandDots,
  normalizeHeaderName,
  stripThousandSeparatorsForStorage,
} from './planLogic';
import {
  distributeSapPiRealizedForMixedOrder,
  resolveMixedOrderPair,
} from './mixedOrderLogic';

export const SAP_REQUIRED_FIELD_LABELS: Record<SapFieldKey, string> = {
  ordem: 'Ordem',
  material: 'Material',
  textoBreve: 'Texto breve material',
  qtdFornecida: 'Qtd.fornecida',
  unidadeMedida: 'Unidade de medida',
};

const SAP_HEADER_ALIASES: Record<SapFieldKey, string[]> = {
  ordem: [
    'ordem',
    'n ordem',
    'no ordem',
    'num ordem',
    'numero da ordem',
    'ordem de producao',
    'ordem producao',
    'ordem pi',
    'ordem (pi)',
  ],
  material: [
    'material',
    'cod material',
    'cod. material',
    'codigo material',
    'codigo do material',
    'sku',
    'sku pi',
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
};

function normalizeSapHeaderToken(raw: string): string {
  return normalizeHeaderName(raw)
    .replace(/[._/\\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const NORMALIZED_SAP_HEADER_MAP: Map<string, SapFieldKey> = new Map(
  (Object.entries(SAP_HEADER_ALIASES) as [SapFieldKey, string[]][]).flatMap(([key, aliases]) =>
    aliases.map((alias) => [normalizeSapHeaderToken(alias), key] as [string, SapFieldKey]),
  ),
);

export function resolveSapFieldFromHeader(header: string): SapFieldKey | null {
  const token = normalizeSapHeaderToken(header);
  if (!token) return null;
  return NORMALIZED_SAP_HEADER_MAP.get(token) ?? null;
}

/**
 * Normaliza códigos (Ordem, Material/SKU) ignorando espaços extras e caracteres invisíveis,
 * mas preservando zeros à esquerda originais.
 */
export function normalizeSapCode(raw: string): string {
  return String(raw ?? '')
    .replace(/[\u00A0\t\r\n]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Normaliza texto do produto para comparação semântica exata:
 * ignora acentos, caixa e espaços extras, mas preserva palavras, parênteses e números distintos.
 * Não executa aproximação/fuzzy matching.
 */
export function normalizeSapProductText(raw: string): string {
  return String(raw ?? '')
    .replace(/[\u00A0\t\r\n]+/g, ' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Verifica se a descrição SAP (Texto breve material) corresponde ao Produto do aplicativo
 * utilizando EXCLUSIVAMENTE:
 * 1. Correspondência exata normalizada com o campo Produto da linha no app; ou
 * 2. Correspondência exata normalizada com o nome ou descrições SAP equivalentes (`sapAliases`)
 *    previamente cadastradas no cadastro de produtos para aquele produto/SKU.
 *
 * Nunca aceita correspondências aproximadas (fuzzy/substring) sem associação cadastrada.
 */
export function matchSapProductAgainstCatalog(
  sapTextoBreve: string,
  appRow: Pick<PlanRow, 'produto' | 'skuPi'>,
  products: ProductCatalogEntry[],
): { matched: boolean; viaAlias: boolean; matchedAlias?: string } {
  const sapKey = normalizeSapProductText(sapTextoBreve);
  if (!sapKey) return { matched: false, viaAlias: false };

  const appProductKey = normalizeSapProductText(appRow.produto);
  if (appProductKey && sapKey === appProductKey) {
    return { matched: true, viaAlias: false };
  }

  // Localiza o produto no cadastro por nome exato normalizado (prioritário) ou SKU PI exato
  const appSkuKey = normalizeSapCode(appRow.skuPi);
  const catalogEntry =
    products.find((p) => appProductKey && normalizeSapProductText(p.name) === appProductKey) ??
    products.find((p) => appSkuKey && normalizeSapCode(p.skuPi) === appSkuKey);

  if (!catalogEntry) {
    return { matched: false, viaAlias: false };
  }

  const catalogNameKey = normalizeSapProductText(catalogEntry.name);
  if (catalogNameKey && sapKey === catalogNameKey) {
    return { matched: true, viaAlias: false };
  }

  const aliases = catalogEntry.sapAliases ?? [];
  for (const alias of aliases) {
    if (normalizeSapProductText(alias) === sapKey) {
      return { matched: true, viaAlias: true, matchedAlias: alias };
    }
  }

  return { matched: false, viaAlias: false };
}

/**
 * Normaliza unidade de medida para validação (aceita exclusivamente DO / doses).
 * Não inventa fator de conversão L -> DO.
 */
export function validateSapUnit(rawUnit: string): {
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
      message: 'Unidade de medida vazia (esperado: DO).',
    };
  }

  if (cleaned === 'DO' || cleaned === 'DOS' || cleaned === 'DOSE' || cleaned === 'DOSES') {
    return { ok: true, normalizedUnit: 'DO' };
  }

  if (cleaned === 'L' || cleaned === 'LT' || cleaned === 'LTS' || cleaned === 'LITRO' || cleaned === 'LITROS') {
    return {
      ok: false,
      normalizedUnit: cleaned,
      message:
        'Unidade de medida incompatível (L): nenhuma regra de conversão de Litros para Doses está configurada no aplicativo. Esperado: DO.',
    };
  }

  return {
    ok: false,
    normalizedUnit: cleaned,
    message: `Unidade de medida incompatível ("${rawUnit.trim()}"). Esperado: DO.`,
  };
}

/**
 * Converte Qtd.fornecida do SAP em string de doses inteiras (sem pontos de milhar).
 * - Quando a célula Excel é numérica (`cellType === 'n'`), utiliza diretamente o valor numérico
 *   original (`numericValue`), sem depender da string formatada (`cell.w`).
 * - Quando é texto, interpreta separadores de milhar no padrão brasileiro (ex.: "49.000" -> "49000",
 *   "49.720" -> "49720", "1.250.000" -> "1250000").
 * - Formatos ambíguos (ex.: texto "49,000") ou doses fracionadas (ex.: 49.72, "49,5") não são
 *   convertidos automaticamente e são marcados como `ambiguous_quantity` para revisão.
 */
export function parseSapQuantity(
  raw: string,
  numericValue?: number,
  cellType?: 'n' | 's' | 'other',
): {
  ok: boolean;
  storageValue: string;
  canonicalKey: string;
  errorCode?: 'empty_quantity' | 'invalid_quantity' | 'ambiguous_quantity';
  needsReview?: boolean;
  message?: string;
} {
  // Caminho 1: célula numérica do Excel (usa cell.v original, nunca cell.w)
  if (cellType === 'n' && numericValue !== undefined) {
    if (!Number.isFinite(numericValue)) {
      return {
        ok: false,
        storageValue: '',
        canonicalKey: '',
        errorCode: 'invalid_quantity',
        message: `Quantidade inválida ("${String(raw ?? '')}").`,
      };
    }
    if (numericValue < 0) {
      return {
        ok: false,
        storageValue: '',
        canonicalKey: '',
        errorCode: 'invalid_quantity',
        message: `Quantidade negativa não permitida ("${String(numericValue)}").`,
      };
    }
    if (!Number.isInteger(numericValue)) {
      return {
        ok: false,
        storageValue: '',
        canonicalKey: '',
        errorCode: 'ambiguous_quantity',
        needsReview: true,
        message: `Quantidade não inteira (${String(numericValue).replace('.', ',')}). Confira se representa doses inteiras ou separador de milhar antes de atualizar.`,
      };
    }
    if (!Number.isSafeInteger(numericValue)) {
      return {
        ok: false,
        storageValue: '',
        canonicalKey: '',
        errorCode: 'invalid_quantity',
        message: 'Quantidade excede o limite numérico seguro.',
      };
    }
    const intStr = Math.trunc(numericValue).toFixed(0);
    return {
      ok: true,
      storageValue: intStr,
      canonicalKey: intStr,
    };
  }

  // Caminho 2: célula textual / string
  const cleaned = String(raw ?? '')
    .replace(/[\u00A0\t\r\n]+/g, ' ')
    .trim();

  if (!cleaned) {
    return {
      ok: false,
      storageValue: '',
      canonicalKey: '',
      errorCode: 'empty_quantity',
      message: 'Quantidade vazia ou não informada.',
    };
  }

  const compact = cleaned.replace(/\s+/g, '');

  if (!/^[-+]?[\d.,]+$/.test(compact)) {
    return {
      ok: false,
      storageValue: '',
      canonicalKey: '',
      errorCode: 'invalid_quantity',
      message: `Quantidade inválida ("${cleaned}").`,
    };
  }

  if (compact.startsWith('-')) {
    return {
      ok: false,
      storageValue: '',
      canonicalKey: '',
      errorCode: 'invalid_quantity',
      message: `Quantidade negativa não permitida ("${cleaned}").`,
    };
  }

  const unsigned = compact.startsWith('+') ? compact.slice(1) : compact;
  if (!/\d/.test(unsigned)) {
    return {
      ok: false,
      storageValue: '',
      canonicalKey: '',
      errorCode: 'invalid_quantity',
      message: `Quantidade inválida ("${cleaned}").`,
    };
  }

  const makeAmbiguous = (detail?: string) => ({
    ok: false,
    storageValue: '',
    canonicalKey: '',
    errorCode: 'ambiguous_quantity' as const,
    needsReview: true,
    message:
      detail ??
      `Formato numérico ambíguo ("${cleaned}"). Confira se representa separador de milhar ou decimal antes de atualizar.`,
  });

  const makeIntegerOk = (digits: string) => {
    const cleanInt = digits.replace(/^0+(?=\d)/, '') || '0';
    const storageValue = stripThousandSeparatorsForStorage(cleanInt);
    if (storageValue.length > 64) {
      return {
        ok: false,
        storageValue: '',
        canonicalKey: '',
        errorCode: 'invalid_quantity' as const,
        message: 'Quantidade excede o tamanho máximo permitido.',
      };
    }
    return {
      ok: true,
      storageValue,
      canonicalKey: storageValue,
    };
  };

  // 1. Inteiro puro sem separadores: "850", "49000", "1250000"
  if (/^\d+$/.test(unsigned)) {
    return makeIntegerOk(unsigned);
  }

  // 2. Milhar pt-BR com ponto(s): "49.000", "49.720", "105.000", "1.250.000", "12.500"
  if (/^[1-9]\d{0,2}(\.\d{3})+$/.test(unsigned)) {
    return makeIntegerOk(unsigned.replace(/\./g, ''));
  }

  // 3. Milhar pt-BR + parte decimal com zeros: "49.000,000", "1.250.000,00"
  if (/^[1-9]\d{0,2}(\.\d{3})+,0+$/.test(unsigned)) {
    return makeIntegerOk(unsigned.split(',')[0].replace(/\./g, ''));
  }

  // 4. Milhar EN inequívoco (2+ grupos de milhar com vírgula ou vírgula + decimal .0+):
  //    ex.: "1,250,000", "49,000.00", "1,250,000.000"
  if (/^[1-9]\d{0,2}(,\d{3}){2,}(\.0+)?$/.test(unsigned) || /^[1-9]\d{0,2}(,\d{3})+\.0+$/.test(unsigned)) {
    return makeIntegerOk(unsigned.split('.')[0].replace(/,/g, ''));
  }

  // 5. Texto com vírgula única e exatamente 3 dígitos (ex.: "49,000", "49,720", "12,500"):
  //    ambíguo entre milhar EN (49000) e decimal pt-BR (49) -> exige revisão manual!
  if (/^[1-9]\d{0,2},\d{3}$/.test(unsigned)) {
    return makeAmbiguous(
      `Formato numérico ambíguo ("${cleaned}"). Pode representar milhar no padrão inglês ou decimal no padrão brasileiro; atualização automática bloqueada para revisão.`,
    );
  }

  // 6. Decimal com parte fracionária zerada e sem ambiguidade de milhar:
  //    ex.: "49000,00", "49,00", "49,0", "49000.00", "49000.0", "0,00", "0.00"
  if (/^\d+,0+$/.test(unsigned)) {
    return makeIntegerOk(unsigned.split(',')[0]);
  }
  if (/^\d+\.0+$/.test(unsigned)) {
    const [intPart, fracPart] = unsigned.split('.');
    if (!(fracPart.length === 3 && /^[1-9]\d{0,2}$/.test(intPart))) {
      // Se fosse "0.000" com 3 zeros, é ambíguo; "0.0" / "0.00" / "49000.00" é inteiro exato
      if (intPart === '0' && fracPart.length === 3) {
        return makeAmbiguous();
      }
      return makeIntegerOk(intPart);
    }
  }

  // 7. Parte decimal não-zero (ex.: "49.000,5", "49,5", "50,027.50", "12,34") ou ponto ambíguo (ex.: "1234.567", "0.500")
  if (
    /^\d+[.,]\d+$/.test(unsigned) ||
    /^[1-9]\d{0,2}(\.\d{3})+,\d+$/.test(unsigned) ||
    /^[1-9]\d{0,2}(,\d{3})+\.\d+$/.test(unsigned)
  ) {
    return makeAmbiguous(
      `Quantidade não inteira ou formato ambíguo ("${cleaned}"). Doses realizadas devem ser números inteiros; confira o valor no SAP antes de atualizar.`,
    );
  }

  return {
    ok: false,
    storageValue: '',
    canonicalKey: '',
    errorCode: 'invalid_quantity',
    message: `Quantidade inválida ("${cleaned}").`,
  };
}

function buildDuplicateSignature(row: SapRawRow): string {
  const ordem = normalizeSapCode(row.ordem);
  const material = normalizeSapCode(row.material);
  const produto = normalizeSapProductText(row.textoBreve);
  const unit = validateSapUnit(row.unidadeMedida).normalizedUnit || normalizeSapCode(row.unidadeMedida).toUpperCase();
  const qty = parseSapQuantity(row.qtdFornecida, row.qtdFornecidaNumeric, row.qtdFornecidaCellType);
  const qtySig = qty.ok ? `OK:${qty.canonicalKey}` : `ERR:${qty.errorCode ?? 'inv'}:${row.qtdFornecida.trim()}`;
  return `${ordem}||${material}||${produto}||${unit}||${qtySig}`;
}

function valuesAreEqualForIdempotency(existingVal: string, incomingVal: string): boolean {
  const a = existingVal.trim();
  const b = incomingVal.trim();
  if (!a && !b) return true;
  if (a === b) return true;
  return decimalsEqual(a, b);
}

function summarizeUniqueValues(rows: PlanRow[], getter: (r: PlanRow) => string): string {
  const uniq = Array.from(new Set(rows.map((r) => getter(r).trim()).filter(Boolean)));
  return uniq.join(' / ');
}

/**
 * Executa validação cruzada obrigatória em 3 etapas:
 *   1. Ordem:   SAP Ordem = APP Ordem (PI) (exato, preservando zeros à esquerda)
 *   2. SKU:     SAP Material = APP SKU PI (exato, preservando zeros à esquerda)
 *   3. Produto: SAP Texto breve material reconhecido pelo cadastro de produtos (sem fuzzy matching)
 *
 * Classifica cada linha como: APROVADO, DIVERGÊNCIA DE ORDEM, DIVERGÊNCIA DE SKU,
 * DIVERGÊNCIA DE PRODUTO, ORDEM MISTA, REVISÃO NECESSÁRIA ou DIVERGÊNCIA.
 */
export function buildSapImportPreview(
  sapRows: SapRawRow[],
  existingRows: PlanRow[],
  products: ProductCatalogEntry[] = PRODUCT_CATALOG,
): SapImportPreview {
  const byOrder = new Map<string, PlanRow[]>();
  for (const row of existingRows) {
    const key = normalizeSapCode(row.ordemPi);
    if (!key) continue;
    const list = byOrder.get(key);
    if (list) list.push(row);
    else byOrder.set(key, [row]);
  }

  // Detecta ordens duplicadas dentro do próprio relatório SAP
  const orderGroups = new Map<string, SapRawRow[]>();
  for (const sr of sapRows) {
    const orderKey = normalizeSapCode(sr.ordem);
    if (!orderKey) continue;
    const list = orderGroups.get(orderKey);
    if (list) list.push(sr);
    else orderGroups.set(orderKey, [sr]);
  }

  const conflictingOrders = new Set<string>();
  const firstOccurrenceByOrder = new Map<string, number>();
  for (const [orderKey, group] of orderGroups.entries()) {
    if (group.length > 1) {
      const signatures = new Set(group.map(buildDuplicateSignature));
      if (signatures.size > 1) {
        conflictingOrders.add(orderKey);
      } else {
        firstOccurrenceByOrder.set(orderKey, group[0].sourceRowNumber);
      }
    }
  }

  const items: SapPreviewItem[] = [];
  let matchedInBase = 0;
  let readyToUpdate = 0;
  let unchangedCount = 0;
  let mixedOrderCount = 0;
  let reviewCount = 0;
  let notFoundCount = 0;
  let inconsistencyCount = 0;
  let divergenceCount = 0;
  let duplicateIgnoredCount = 0;

  for (const sr of sapRows) {
    const ordem = normalizeSapCode(sr.ordem);
    const material = normalizeSapCode(sr.material);
    const textoBreve = normalizeSapCode(sr.textoBreve);
    const unidadeMedida = normalizeSapCode(sr.unidadeMedida);
    const qtdRaw = sr.qtdFornecida ?? '';

    const unitResult = validateSapUnit(unidadeMedida);
    const qtyResult = parseSapQuantity(qtdRaw, sr.qtdFornecidaNumeric, sr.qtdFornecidaCellType);

    const makeItem = (
      partial: Omit<
        SapPreviewItem,
        | 'sourceRowNumber'
        | 'ordem'
        | 'material'
        | 'textoBreve'
        | 'qtdFornecidaRaw'
        | 'unidadeMedida'
        | 'normalizedQuantity'
        | 'currentStatusPi'
        | 'newStatusPi'
        | 'shouldUpdateStatusPi'
      > & {
        currentStatusPi?: string;
        newStatusPi?: string;
        shouldUpdateStatusPi?: boolean;
      },
    ): SapPreviewItem => ({
      sourceRowNumber: sr.sourceRowNumber,
      ordem,
      material,
      textoBreve,
      qtdFornecidaRaw: qtdRaw,
      unidadeMedida,
      normalizedQuantity: qtyResult.ok ? qtyResult.storageValue : '',
      currentStatusPi: partial.currentStatusPi ?? '',
      newStatusPi: partial.newStatusPi ?? '',
      shouldUpdateStatusPi: partial.shouldUpdateStatusPi ?? false,
      ...partial,
    });

    // Duplicata idêntica no relatório SAP (revisão: ignorada sem duplicar)
    if (ordem && firstOccurrenceByOrder.has(ordem) && firstOccurrenceByOrder.get(ordem) !== sr.sourceRowNumber) {
      duplicateIgnoredCount++;
      reviewCount++;
      items.push(
        makeItem({
          appOrdemPi: '',
          appSkuPi: '',
          appProduto: '',
          matchedViaAlias: false,
          matchedRowCount: 0,
          matchedRowId: null,
          currentVolume: '',
          newVolume: '',
          status: 'duplicate_ignored',
          validationResult: 'REVISÃO NECESSÁRIA',
          tone: 'yellow',
          checks: { ordem: 'review', sku: 'pending', produto: 'pending' },
          statusMessage: 'Linha duplicada idêntica no relatório SAP (ignorada para não duplicar volumes).',
        }),
      );
      continue;
    }

    // Verificação 1 — Ordem obrigatória
    if (!ordem) {
      inconsistencyCount++;
      divergenceCount++;
      items.push(
        makeItem({
          appOrdemPi: '',
          appSkuPi: '',
          appProduto: '',
          matchedViaAlias: false,
          matchedRowCount: 0,
          matchedRowId: null,
          currentVolume: '',
          newVolume: '',
          status: 'inconsistency',
          validationResult: 'DIVERGÊNCIA DE ORDEM',
          tone: 'red',
          checks: { ordem: 'mismatch', sku: 'pending', produto: 'pending' },
          inconsistencyCode: 'missing_order',
          statusMessage: 'Número da Ordem não informado no relatório SAP.',
        }),
      );
      continue;
    }

    // Ordem duplicada com informações conflitantes no relatório SAP
    if (conflictingOrders.has(ordem)) {
      inconsistencyCount++;
      divergenceCount++;
      const orderMatches = byOrder.get(ordem) ?? [];
      items.push(
        makeItem({
          appOrdemPi: summarizeUniqueValues(orderMatches, (r) => r.ordemPi),
          appSkuPi: summarizeUniqueValues(orderMatches, (r) => r.skuPi),
          appProduto: summarizeUniqueValues(orderMatches, (r) => r.produto),
          matchedViaAlias: false,
          matchedRowCount: orderMatches.length,
          matchedRowId: null,
          currentVolume: '',
          newVolume: '',
          status: 'inconsistency',
          validationResult: 'DIVERGÊNCIA',
          tone: 'red',
          checks: {
            ordem: 'mismatch',
            sku: 'pending',
            produto: 'pending',
          },
          inconsistencyCode: 'duplicate_conflict',
          statusMessage: 'Ordem duplicada no relatório SAP com informações conflitantes.',
        }),
      );
      continue;
    }

    // Verificação 1 — SAP Ordem = APP Ordem (PI) (exato)
    const orderMatches = byOrder.get(ordem) ?? [];
    if (orderMatches.length === 0) {
      notFoundCount++;
      divergenceCount++;
      items.push(
        makeItem({
          appOrdemPi: '',
          appSkuPi: '',
          appProduto: '',
          matchedViaAlias: false,
          matchedRowCount: 0,
          matchedRowId: null,
          currentVolume: '',
          newVolume: '',
          status: 'not_found',
          validationResult: 'DIVERGÊNCIA DE ORDEM',
          tone: 'red',
          checks: { ordem: 'mismatch', sku: 'pending', produto: 'pending' },
          statusMessage: 'Ordem não localizada na base.',
        }),
      );
      continue;
    }

    const appOrdemSummary = summarizeUniqueValues(orderMatches, (r) => r.ordemPi);
    const appSkuSummary = summarizeUniqueValues(orderMatches, (r) => r.skuPi);
    const appProductSummary = summarizeUniqueValues(orderMatches, (r) => r.produto);

    // Verifica SKU (Verificação 2) e Produto (Verificação 3) sobre as linhas encontradas
    const skuMatches = material
      ? orderMatches.filter((r) => normalizeSapCode(r.skuPi) === material)
      : [];

    const productCheckDetails = skuMatches.map((r) => ({
      row: r,
      res: matchSapProductAgainstCatalog(textoBreve, r, products),
    }));
    const productMatches = productCheckDetails.filter((d) => d.res.matched);

    // Caso especial: ORDEM MISTA (> 1 linha do plano vinculada à mesma Ordem PI)
    if (orderMatches.length > 1) {
      const linkedMixedPair = resolveMixedOrderPair(orderMatches);

      if (linkedMixedPair) {
        const { groupId, exportRow, nationalRow } = linkedMixedPair;
        const pairSkuOk = Boolean(material) && skuMatches.length === 2;
        const pairProdOk = Boolean(textoBreve) && productMatches.length === 2;

        if (!pairSkuOk) {
          inconsistencyCount++;
          divergenceCount++;
          items.push(
            makeItem({
              appOrdemPi: appOrdemSummary,
              appSkuPi: appSkuSummary,
              appProduto: appProductSummary,
              matchedViaAlias: false,
              matchedRowCount: 2,
              matchedRowId: null,
              currentVolume: '',
              newVolume: '',
              status: 'inconsistency',
              validationResult: 'DIVERGÊNCIA DE SKU',
              tone: 'red',
              checks: { ordem: 'approved', sku: 'mismatch', produto: 'pending' },
              inconsistencyCode: material ? 'sku_mismatch' : 'missing_sku',
              statusMessage: material
                ? `Ordem Mista vinculada com SKU divergente (SAP: ${material} · Base: ${appSkuSummary || '—'}).`
                : `SKU (Material) não informado no relatório SAP.`,
            }),
          );
          continue;
        }

        if (!pairProdOk) {
          inconsistencyCount++;
          divergenceCount++;
          items.push(
            makeItem({
              appOrdemPi: appOrdemSummary,
              appSkuPi: appSkuSummary,
              appProduto: appProductSummary,
              matchedViaAlias: false,
              matchedRowCount: 2,
              matchedRowId: null,
              currentVolume: '',
              newVolume: '',
              status: 'inconsistency',
              validationResult: 'DIVERGÊNCIA DE PRODUTO',
              tone: 'red',
              checks: { ordem: 'approved', sku: 'approved', produto: 'mismatch' },
              inconsistencyCode: textoBreve ? 'product_mismatch' : 'missing_product',
              statusMessage: textoBreve
                ? `Ordem Mista vinculada com descrição de produto não reconhecida no cadastro.`
                : `Texto breve material não informado no relatório SAP.`,
            }),
          );
          continue;
        }

        matchedInBase++;
        const matchedViaAlias = productMatches.some((d) => d.res.viaAlias);

        if (!unitResult.ok) {
          inconsistencyCount++;
          divergenceCount++;
          items.push(
            makeItem({
              appOrdemPi: appOrdemSummary,
              appSkuPi: appSkuSummary,
              appProduto: appProductSummary,
              matchedViaAlias,
              matchedRowCount: 2,
              matchedRowId: exportRow.id,
              currentVolume: '',
              newVolume: '',
              status: 'inconsistency',
              validationResult: 'DIVERGÊNCIA',
              tone: 'red',
              checks: { ordem: 'approved', sku: 'approved', produto: 'approved' },
              inconsistencyCode: 'incompatible_unit',
              statusMessage: unitResult.message ?? 'Unidade de medida incompatível.',
            }),
          );
          continue;
        }

        if (!qtyResult.ok) {
          inconsistencyCount++;
          const isAmbiguous = qtyResult.errorCode === 'ambiguous_quantity';
          if (isAmbiguous) {
            reviewCount++;
          } else {
            divergenceCount++;
          }
          items.push(
            makeItem({
              appOrdemPi: appOrdemSummary,
              appSkuPi: appSkuSummary,
              appProduto: appProductSummary,
              matchedViaAlias,
              matchedRowCount: 2,
              matchedRowId: exportRow.id,
              currentVolume: '',
              newVolume: '',
              status: 'inconsistency',
              validationResult: isAmbiguous ? 'REVISÃO NECESSÁRIA' : 'DIVERGÊNCIA',
              tone: isAmbiguous ? 'yellow' : 'red',
              checks: { ordem: 'approved', sku: 'approved', produto: 'approved' },
              inconsistencyCode: (qtyResult.errorCode ?? 'invalid_quantity') as SapInconsistencyCode,
              statusMessage: qtyResult.message ?? 'Quantidade inválida.',
            }),
          );
          continue;
        }

        const sapQtyNum = Number(qtyResult.storageValue.replace(',', '.'));
        const dist = distributeSapPiRealizedForMixedOrder(sapQtyNum, exportRow, nationalRow);
        const newExportStr = String(dist.exportRealizedDoses);
        const newNationalStr = String(dist.nationalRealizedDoses);
        const currentExportVolume = exportRow.volumeRealizadoPiDoses ?? '';
        const currentNationalVolume = nationalRow.volumeRealizadoPiDoses ?? '';
        const exportCurrentStatusPi = (exportRow.statusPi ?? '').trim();
        const nationalCurrentStatusPi = (nationalRow.statusPi ?? '').trim();

        const isPositiveTotal = dist.sapQtyDoses > 0;
        const exportShouldUpdateStatusPi = isPositiveTotal && exportCurrentStatusPi !== 'Análise CQ';
        const nationalShouldUpdateStatusPi = isPositiveTotal && nationalCurrentStatusPi !== 'Análise CQ';
        const exportNewStatusPi = exportShouldUpdateStatusPi ? 'Análise CQ' : exportCurrentStatusPi;
        const nationalNewStatusPi = nationalShouldUpdateStatusPi ? 'Análise CQ' : nationalCurrentStatusPi;

        const exportVolChanged = !valuesAreEqualForIdempotency(currentExportVolume, newExportStr);
        const nationalVolChanged = !valuesAreEqualForIdempotency(currentNationalVolume, newNationalStr);
        const anyChange =
          exportVolChanged ||
          nationalVolChanged ||
          exportShouldUpdateStatusPi ||
          nationalShouldUpdateStatusPi;

        const exportMarket =
          exportRow.mixedOrderMarket === 'PY' || exportRow.mixedOrderMarket === 'EU'
            ? exportRow.mixedOrderMarket
            : 'EXP';

        const mixedOrderDistribution = {
          groupId,
          exportRowId: exportRow.id,
          nationalRowId: nationalRow.id,
          exportMarket,
          plannedExportDoses: String(dist.plannedExportDoses),
          plannedNationalDoses: String(dist.plannedNationalDoses),
          plannedTotalDoses: String(dist.plannedTotalDoses),
          currentExportVolume,
          currentNationalVolume,
          newExportVolume: newExportStr,
          newNationalVolume: newNationalStr,
          exportCurrentStatusPi,
          nationalCurrentStatusPi,
          exportNewStatusPi,
          nationalNewStatusPi,
          exportShouldUpdateStatusPi,
          nationalShouldUpdateStatusPi,
          exceededPlannedTotal: dist.exceededPlannedTotal,
        };

        mixedOrderCount++;

        if (!anyChange) {
          unchangedCount++;
          reviewCount++;
          items.push(
            makeItem({
              appOrdemPi: appOrdemSummary,
              appSkuPi: appSkuSummary,
              appProduto: appProductSummary,
              matchedViaAlias,
              matchedRowCount: 2,
              matchedRowId: exportRow.id,
              currentVolume: String(
                (Number(currentExportVolume) || 0) + (Number(currentNationalVolume) || 0),
              ),
              newVolume: qtyResult.storageValue,
              currentStatusPi: exportCurrentStatusPi,
              newStatusPi: exportCurrentStatusPi,
              shouldUpdateStatusPi: false,
              status: 'unchanged',
              validationResult: 'REVISÃO NECESSÁRIA',
              tone: 'yellow',
              checks: { ordem: 'approved', sku: 'approved', produto: 'approved' },
              statusMessage:
                'Ordem Mista já atualizada com a mesma distribuição Exportação/Nacional e Status PI na base.',
              mixedOrderDistribution,
            }),
          );
          continue;
        }

        readyToUpdate++;
        const excessAlert = dist.exceededPlannedTotal
          ? ` Atenção: quantidade SAP (${formatIntegerWithThousandDots(String(dist.sapQtyDoses))}) excede o total planejado (${formatIntegerWithThousandDots(String(dist.plannedTotalDoses))}); excedente alocado na linha Nacional.`
          : '';
        const statusSummary =
          exportShouldUpdateStatusPi || nationalShouldUpdateStatusPi
            ? ' Status PI → "Análise CQ" nas duas linhas.'
            : !isPositiveTotal
              ? ' Quantidade zero mantém Status PI existente.'
              : '';

        items.push(
          makeItem({
            appOrdemPi: appOrdemSummary,
            appSkuPi: appSkuSummary,
            appProduto: appProductSummary,
            matchedViaAlias,
            matchedRowCount: 2,
            matchedRowId: exportRow.id,
            currentVolume:
              currentExportVolume || currentNationalVolume
                ? String(
                    (Number(currentExportVolume) || 0) + (Number(currentNationalVolume) || 0),
                  )
                : '',
            newVolume: qtyResult.storageValue,
            currentStatusPi: exportCurrentStatusPi,
            newStatusPi: isPositiveTotal ? 'Análise CQ' : exportCurrentStatusPi,
            shouldUpdateStatusPi: exportShouldUpdateStatusPi || nationalShouldUpdateStatusPi,
            status: 'ready_to_update',
            validationResult: 'APROVADO',
            tone: 'green',
            checks: { ordem: 'approved', sku: 'approved', produto: 'approved' },
            statusMessage: `Ordem Mista (${exportMarket}/BR): Exportação ${formatIntegerWithThousandDots(newExportStr)} · Nacional ${formatIntegerWithThousandDots(newNationalStr)}.${statusSummary}${excessAlert}`,
            mixedOrderDistribution,
          }),
        );
        continue;
      }

      // Caso legado/ambíguo: >1 linha com mesma Ordem PI SEM vínculo formal de Ordem Mista
      const skuCheckState = !material
        ? 'mismatch'
        : skuMatches.length > 0
          ? 'approved'
          : 'mismatch';
      const prodCheckState =
        skuMatches.length === 0
          ? 'pending'
          : !textoBreve
            ? 'mismatch'
            : productMatches.length > 0
              ? 'approved'
              : 'mismatch';

      // Se SKU ou produto divergirem claramente, reporta a divergência; se compatíveis, classifica como ORDEM MISTA (amarelo)
      if (skuCheckState === 'mismatch') {
        inconsistencyCount++;
        divergenceCount++;
        items.push(
          makeItem({
            appOrdemPi: appOrdemSummary,
            appSkuPi: appSkuSummary,
            appProduto: appProductSummary,
            matchedViaAlias: false,
            matchedRowCount: orderMatches.length,
            matchedRowId: null,
            currentVolume: '',
            newVolume: '',
            status: 'inconsistency',
            validationResult: 'DIVERGÊNCIA DE SKU',
            tone: 'red',
            checks: { ordem: 'review', sku: 'mismatch', produto: 'pending' },
            inconsistencyCode: material ? 'sku_mismatch' : 'missing_sku',
            statusMessage: material
              ? `Ordem mista (${orderMatches.length} linhas) com SKU divergente (SAP: ${material} · Base: ${appSkuSummary || '—'}).`
              : `SKU (Material) não informado no relatório SAP.`,
          }),
        );
        continue;
      }

      if (prodCheckState === 'mismatch') {
        inconsistencyCount++;
        divergenceCount++;
        items.push(
          makeItem({
            appOrdemPi: appOrdemSummary,
            appSkuPi: appSkuSummary,
            appProduto: appProductSummary,
            matchedViaAlias: false,
            matchedRowCount: orderMatches.length,
            matchedRowId: null,
            currentVolume: '',
            newVolume: '',
            status: 'inconsistency',
            validationResult: 'DIVERGÊNCIA DE PRODUTO',
            tone: 'red',
            checks: { ordem: 'review', sku: 'approved', produto: 'mismatch' },
            inconsistencyCode: textoBreve ? 'product_mismatch' : 'missing_product',
            statusMessage: textoBreve
              ? `Ordem mista (${orderMatches.length} linhas) com descrição de produto não reconhecida no cadastro.`
              : `Texto breve material não informado no relatório SAP.`,
          }),
        );
        continue;
      }

      // Linhas duplicadas sem vínculo formal -> Revisão necessária (amarelo), bloqueia atualização automática
      mixedOrderCount++;
      reviewCount++;
      inconsistencyCount++;
      items.push(
        makeItem({
          appOrdemPi: appOrdemSummary,
          appSkuPi: summarizeUniqueValues(productMatches.map((d) => d.row), (r) => r.skuPi),
          appProduto: summarizeUniqueValues(productMatches.map((d) => d.row), (r) => r.produto),
          matchedViaAlias: productMatches.some((d) => d.res.viaAlias),
          matchedRowCount: orderMatches.length,
          matchedRowId: null,
          currentVolume: '',
          newVolume: '',
          status: 'inconsistency',
          validationResult: 'ORDEM MISTA',
          tone: 'yellow',
          checks: { ordem: 'review', sku: 'approved', produto: 'approved' },
          inconsistencyCode: 'ambiguous_base_match',
          statusMessage: `Mais de uma linha do plano (${orderMatches.length}) vinculada à mesma ordem PI sem vínculo formal de Ordem Mista. Atualização automática bloqueada para não duplicar volumes.`,
        }),
      );
      continue;
    }

    // Única linha localizada pela Ordem (PI)
    const matchedRow = orderMatches[0];

    // Verificação 2 — SKU (SAP Material = APP SKU PI exato)
    if (!material) {
      inconsistencyCount++;
      divergenceCount++;
      items.push(
        makeItem({
          appOrdemPi: matchedRow.ordemPi,
          appSkuPi: matchedRow.skuPi,
          appProduto: matchedRow.produto,
          matchedViaAlias: false,
          matchedRowCount: 1,
          matchedRowId: null,
          currentVolume: matchedRow.volumeRealizadoPiDoses ?? '',
          newVolume: '',
          status: 'inconsistency',
          validationResult: 'DIVERGÊNCIA DE SKU',
          tone: 'red',
          checks: { ordem: 'approved', sku: 'mismatch', produto: 'pending' },
          inconsistencyCode: 'missing_sku',
          statusMessage: 'SKU (Material) não informado no relatório SAP.',
        }),
      );
      continue;
    }

    if (skuMatches.length === 0) {
      inconsistencyCount++;
      divergenceCount++;
      items.push(
        makeItem({
          appOrdemPi: matchedRow.ordemPi,
          appSkuPi: matchedRow.skuPi,
          appProduto: matchedRow.produto,
          matchedViaAlias: false,
          matchedRowCount: 1,
          matchedRowId: null,
          currentVolume: matchedRow.volumeRealizadoPiDoses ?? '',
          newVolume: '',
          status: 'inconsistency',
          validationResult: 'DIVERGÊNCIA DE SKU',
          tone: 'red',
          checks: { ordem: 'approved', sku: 'mismatch', produto: 'pending' },
          inconsistencyCode: 'sku_mismatch',
          statusMessage: `Ordem localizada, mas SKU diferente (SAP: ${material} · APP: ${matchedRow.skuPi || 'vazio'}).`,
        }),
      );
      continue;
    }

    // Verificação 3 — Produto (via cadastro de produtos / descrições equivalentes cadastradas)
    if (!textoBreve) {
      inconsistencyCount++;
      divergenceCount++;
      items.push(
        makeItem({
          appOrdemPi: matchedRow.ordemPi,
          appSkuPi: matchedRow.skuPi,
          appProduto: matchedRow.produto,
          matchedViaAlias: false,
          matchedRowCount: 1,
          matchedRowId: null,
          currentVolume: matchedRow.volumeRealizadoPiDoses ?? '',
          newVolume: '',
          status: 'inconsistency',
          validationResult: 'DIVERGÊNCIA DE PRODUTO',
          tone: 'red',
          checks: { ordem: 'approved', sku: 'approved', produto: 'mismatch' },
          inconsistencyCode: 'missing_product',
          statusMessage: 'Descrição do produto (Texto breve material) não informada no relatório SAP.',
        }),
      );
      continue;
    }

    const productCheck = productCheckDetails[0].res;
    if (!productCheck.matched) {
      inconsistencyCount++;
      divergenceCount++;
      items.push(
        makeItem({
          appOrdemPi: matchedRow.ordemPi,
          appSkuPi: matchedRow.skuPi,
          appProduto: matchedRow.produto,
          matchedViaAlias: false,
          matchedRowCount: 1,
          matchedRowId: null,
          currentVolume: matchedRow.volumeRealizadoPiDoses ?? '',
          newVolume: '',
          status: 'inconsistency',
          validationResult: 'DIVERGÊNCIA DE PRODUTO',
          tone: 'red',
          checks: { ordem: 'approved', sku: 'approved', produto: 'mismatch' },
          inconsistencyCode: 'product_mismatch',
          statusMessage: `Descrição não reconhecida no cadastro de produtos (SAP: ${textoBreve} · APP: ${matchedRow.produto || 'vazio'}). Cadastre a associação em "Produtos" se forem equivalentes.`,
        }),
      );
      continue;
    }

    // As 3 verificações (Ordem, SKU, Produto) foram APROVADAS!
    matchedInBase++;
    const currentVolume = matchedRow.volumeRealizadoPiDoses ?? '';

    if (!unitResult.ok) {
      inconsistencyCount++;
      divergenceCount++;
      items.push(
        makeItem({
          appOrdemPi: matchedRow.ordemPi,
          appSkuPi: matchedRow.skuPi,
          appProduto: matchedRow.produto,
          matchedViaAlias: productCheck.viaAlias,
          matchedRowCount: 1,
          matchedRowId: matchedRow.id,
          currentVolume,
          newVolume: '',
          status: 'inconsistency',
          validationResult: 'DIVERGÊNCIA',
          tone: 'red',
          checks: { ordem: 'approved', sku: 'approved', produto: 'approved' },
          inconsistencyCode: 'incompatible_unit',
          statusMessage: unitResult.message ?? 'Unidade de medida incompatível.',
        }),
      );
      continue;
    }

    if (!qtyResult.ok) {
      inconsistencyCount++;
      const isAmbiguous = qtyResult.errorCode === 'ambiguous_quantity';
      if (isAmbiguous) {
        reviewCount++;
      } else {
        divergenceCount++;
      }
      items.push(
        makeItem({
          appOrdemPi: matchedRow.ordemPi,
          appSkuPi: matchedRow.skuPi,
          appProduto: matchedRow.produto,
          matchedViaAlias: productCheck.viaAlias,
          matchedRowCount: 1,
          matchedRowId: matchedRow.id,
          currentVolume,
          newVolume: '',
          status: 'inconsistency',
          validationResult: isAmbiguous ? 'REVISÃO NECESSÁRIA' : 'DIVERGÊNCIA',
          tone: isAmbiguous ? 'yellow' : 'red',
          checks: { ordem: 'approved', sku: 'approved', produto: 'approved' },
          inconsistencyCode: (qtyResult.errorCode ?? 'invalid_quantity') as SapInconsistencyCode,
          statusMessage: qtyResult.message ?? 'Quantidade inválida.',
        }),
      );
      continue;
    }

    const currentStatusPi = (matchedRow.statusPi ?? '').trim();
    const isPositiveQty = (() => {
      const cleaned = qtyResult.storageValue.trim();
      if (!cleaned) return false;
      if (/^\d+$/.test(cleaned)) return BigInt(cleaned) > 0n;
      const num = Number(cleaned.replace(',', '.'));
      return Number.isFinite(num) && num > 0;
    })();
    const shouldUpdateStatusPi = isPositiveQty && currentStatusPi !== 'Análise CQ';
    const nextStatusPi = shouldUpdateStatusPi ? 'Análise CQ' : currentStatusPi;
    const volumeChanged = !valuesAreEqualForIdempotency(currentVolume, qtyResult.storageValue);

    if (!volumeChanged && !shouldUpdateStatusPi) {
      unchangedCount++;
      reviewCount++;
      items.push(
        makeItem({
          appOrdemPi: matchedRow.ordemPi,
          appSkuPi: matchedRow.skuPi,
          appProduto: matchedRow.produto,
          matchedViaAlias: productCheck.viaAlias,
          matchedRowCount: 1,
          matchedRowId: matchedRow.id,
          currentVolume,
          newVolume: qtyResult.storageValue,
          currentStatusPi,
          newStatusPi: currentStatusPi,
          shouldUpdateStatusPi: false,
          status: 'unchanged',
          validationResult: 'REVISÃO NECESSÁRIA',
          tone: 'yellow',
          checks: { ordem: 'approved', sku: 'approved', produto: 'approved' },
          statusMessage: isPositiveQty
            ? 'As 3 verificações passaram; o volume e o Status PI ("Análise CQ") já correspondem à base.'
            : 'As 3 verificações passaram; o volume já está igual na base (quantidade zero mantém o Status PI existente).',
        }),
      );
      continue;
    }

    readyToUpdate++;
    const statusMessage =
      !volumeChanged && shouldUpdateStatusPi
        ? 'Volume já está igual na base. Confirme para atualizar Status PI para "Análise CQ".'
        : shouldUpdateStatusPi
          ? productCheck.viaAlias
            ? 'Ordem, SKU e produto aprovados (descrição SAP reconhecida). Status PI → "Análise CQ".'
            : 'Ordem, SKU e produto aprovados. Status PI → "Análise CQ".'
          : !isPositiveQty
            ? 'Ordem, SKU e produto aprovados (quantidade zero — Status PI existente preservado).'
            : productCheck.viaAlias
              ? 'Ordem, SKU e produto aprovados (descrição SAP reconhecida via cadastro).'
              : 'Ordem, SKU e produto aprovados.';

    items.push(
      makeItem({
        appOrdemPi: matchedRow.ordemPi,
        appSkuPi: matchedRow.skuPi,
        appProduto: matchedRow.produto,
        matchedViaAlias: productCheck.viaAlias,
        matchedRowCount: 1,
        matchedRowId: matchedRow.id,
        currentVolume,
        newVolume: qtyResult.storageValue,
        currentStatusPi,
        newStatusPi: nextStatusPi,
        shouldUpdateStatusPi,
        status: 'ready_to_update',
        validationResult: 'APROVADO',
        tone: 'green',
        checks: { ordem: 'approved', sku: 'approved', produto: 'approved' },
        statusMessage,
      }),
    );
  }

  const inconsistencies = items.filter(
    (it) =>
      it.tone === 'red' ||
      it.validationResult === 'ORDEM MISTA' ||
      it.inconsistencyCode === 'ambiguous_quantity',
  );
  const reviewItems = items.filter((it) => it.tone === 'yellow');

  return {
    items,
    inconsistencies,
    reviewItems,
    summary: {
      totalSapRows: sapRows.length,
      matchedInBase,
      readyToUpdate,
      unchangedCount,
      mixedOrderCount,
      reviewCount,
      notFoundCount,
      inconsistencyCount,
      divergenceCount,
      duplicateIgnoredCount,
    },
  };
}

/**
 * Gera operações atômicas exclusivamente para os registros APROVADOS, alterando
 * `volumeRealizadoPiDoses` e, quando o volume for válido e > 0, `statusPi` para "Análise CQ".
 */
export function buildSapUpdateOperations(
  preview: SapImportPreview,
  existingRows: PlanRow[],
): SapVolumeUpdateOp[] {
  const rowMap = new Map(existingRows.map((r) => [r.id, r]));
  const ops: SapVolumeUpdateOp[] = [];
  for (const item of preview.items) {
    if (item.status !== 'ready_to_update' || item.validationResult !== 'APROVADO') {
      continue;
    }

    if (item.mixedOrderDistribution) {
      const dist = item.mixedOrderDistribution;
      const exportRow = rowMap.get(dist.exportRowId);
      const nationalRow = rowMap.get(dist.nationalRowId);
      if (exportRow) {
        const prevStatus = exportRow.statusPi ?? '';
        const nextStatus = dist.exportShouldUpdateStatusPi ? dist.exportNewStatusPi : prevStatus;
        ops.push({
          rowId: exportRow.id,
          newVolumeRealizadoPiDoses: dist.newExportVolume,
          shouldUpdateStatusPi: dist.exportShouldUpdateStatusPi,
          newStatusPi: nextStatus,
          change: {
            rowId: exportRow.id,
            ordemPi: exportRow.ordemPi,
            skuPi: exportRow.skuPi,
            produto: `${exportRow.produto} [Ordem Mista · Exportação ${dist.exportMarket}]`,
            previousValue: exportRow.volumeRealizadoPiDoses ?? '',
            newValue: dist.newExportVolume,
            previousStatusPi: prevStatus,
            newStatusPi: nextStatus,
          },
        });
      }
      if (nationalRow) {
        const prevStatus = nationalRow.statusPi ?? '';
        const nextStatus = dist.nationalShouldUpdateStatusPi ? dist.nationalNewStatusPi : prevStatus;
        ops.push({
          rowId: nationalRow.id,
          newVolumeRealizadoPiDoses: dist.newNationalVolume,
          shouldUpdateStatusPi: dist.nationalShouldUpdateStatusPi,
          newStatusPi: nextStatus,
          change: {
            rowId: nationalRow.id,
            ordemPi: nationalRow.ordemPi,
            skuPi: nationalRow.skuPi,
            produto: `${nationalRow.produto} [Ordem Mista · Nacional BR]`,
            previousValue: nationalRow.volumeRealizadoPiDoses ?? '',
            newValue: dist.newNationalVolume,
            previousStatusPi: prevStatus,
            newStatusPi: nextStatus,
          },
        });
      }
      continue;
    }

    if (!item.matchedRowId) continue;
    const existing = rowMap.get(item.matchedRowId);
    if (!existing) continue;
    const prevStatusPi = existing.statusPi ?? '';
    const nextStatusPi = item.shouldUpdateStatusPi ? item.newStatusPi : prevStatusPi;
    ops.push({
      rowId: existing.id,
      newVolumeRealizadoPiDoses: item.newVolume,
      shouldUpdateStatusPi: item.shouldUpdateStatusPi,
      newStatusPi: nextStatusPi,
      change: {
        rowId: existing.id,
        ordemPi: existing.ordemPi,
        skuPi: existing.skuPi,
        produto: existing.produto,
        previousValue: existing.volumeRealizadoPiDoses ?? '',
        newValue: item.newVolume,
        previousStatusPi: prevStatusPi,
        newStatusPi: nextStatusPi,
      },
    });
  }
  return ops;
}

/**
 * Aplica `volumeRealizadoPiDoses` e (quando `shouldUpdateStatusPi` for verdadeiro)
 * `statusPi` nas linhas correspondentes, preservando intactos os demais campos e IDs originais.
 */
export function applySapVolumeUpdatesToRows(
  rows: PlanRow[],
  ops: SapVolumeUpdateOp[],
  nowMs = Date.now(),
): PlanRow[] {
  if (ops.length === 0) return rows;
  const updateMap = new Map(ops.map((op) => [op.rowId, op]));
  return rows.map((row) => {
    const op = updateMap.get(row.id);
    if (!op) return row;
    return {
      ...row,
      volumeRealizadoPiDoses: op.newVolumeRealizadoPiDoses,
      ...(op.shouldUpdateStatusPi ? { statusPi: op.newStatusPi } : {}),
      updatedAtMs: nowMs,
    };
  });
}

export function generateSapImportId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `sapimp_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
}

export function buildSapImportHistoryRecord(params: {
  fileName: string;
  userEmail: string;
  userName: string;
  preview: SapImportPreview;
  ops: SapVolumeUpdateOp[];
  now?: Date;
}): SapImportHistoryRecord {
  const now = params.now ?? new Date();
  return {
    id: generateSapImportId(),
    fileName: params.fileName.trim().slice(0, 240) || 'relatorio_sap.xlsx',
    importedAtIso: now.toISOString(),
    importedAtMs: now.getTime(),
    userEmail: params.userEmail.slice(0, 160),
    userName: params.userName.slice(0, 160),
    totalSapRows: params.preview.summary.totalSapRows,
    matchedInBase: params.preview.summary.matchedInBase,
    updatedCount: params.ops.length,
    unchangedCount: params.preview.summary.unchangedCount,
    notFoundCount: params.preview.summary.notFoundCount,
    inconsistencyCount: params.preview.summary.inconsistencyCount,
    changes: params.ops.slice(0, 490).map((op) => ({
      rowId: op.change.rowId.slice(0, 128),
      ordemPi: op.change.ordemPi.slice(0, 120),
      skuPi: op.change.skuPi.slice(0, 120),
      produto: op.change.produto.slice(0, 240),
      previousValue: op.change.previousValue.slice(0, 64),
      newValue: op.change.newValue.slice(0, 64),
      previousStatusPi: (op.change.previousStatusPi ?? '').slice(0, 64),
      newStatusPi: (op.change.newStatusPi ?? '').slice(0, 64),
    })),
  };
}
