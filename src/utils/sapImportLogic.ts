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
  normalizeHeaderName,
  stripThousandSeparatorsForStorage,
} from './planLogic';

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
 * Converte Qtd.fornecida do SAP em string numérica limpa (sem pontos de milhar),
 * preservando vírgula decimal se houver. Rejeita vazio, texto inválido ou negativos.
 */
export function parseSapQuantity(raw: string): {
  ok: boolean;
  storageValue: string;
  canonicalKey: string;
  errorCode?: 'empty_quantity' | 'invalid_quantity';
  message?: string;
} {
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

  const hasDot = unsigned.includes('.');
  const hasComma = unsigned.includes(',');

  let canonicalDot = unsigned;
  if (hasDot && hasComma) {
    if (unsigned.lastIndexOf(',') > unsigned.lastIndexOf('.')) {
      canonicalDot = unsigned.replace(/\./g, '').replace(',', '.');
    } else {
      canonicalDot = unsigned.replace(/,/g, '');
    }
  } else if (hasComma) {
    const parts = unsigned.split(',');
    if (parts.length > 2) {
      if (parts.slice(1).every((p) => p.length === 3)) {
        canonicalDot = unsigned.replace(/,/g, '');
      } else {
        return {
          ok: false,
          storageValue: '',
          canonicalKey: '',
          errorCode: 'invalid_quantity',
          message: `Quantidade inválida ("${cleaned}").`,
        };
      }
    } else {
      canonicalDot = unsigned.replace(',', '.');
    }
  } else if (hasDot) {
    const parts = unsigned.split('.');
    if (parts.length > 2) {
      if (parts.slice(1).every((p) => p.length === 3)) {
        canonicalDot = unsigned.replace(/\./g, '');
      } else {
        return {
          ok: false,
          storageValue: '',
          canonicalKey: '',
          errorCode: 'invalid_quantity',
          message: `Quantidade inválida ("${cleaned}").`,
        };
      }
    } else if (parts[1].length === 3 && parts[0].length >= 1 && !unsigned.startsWith('0.')) {
      canonicalDot = unsigned.replace(/\./g, '');
    }
  }

  if (!/^\d+(\.\d+)?$/.test(canonicalDot)) {
    return {
      ok: false,
      storageValue: '',
      canonicalKey: '',
      errorCode: 'invalid_quantity',
      message: `Quantidade inválida ("${cleaned}").`,
    };
  }

  const [rawInt, rawFrac = ''] = canonicalDot.split('.');
  const cleanInt = rawInt.replace(/^0+(?=\d)/, '') || '0';
  const cleanFrac = rawFrac.replace(/0+$/, '');
  const canonicalKey = cleanFrac ? `${cleanInt}.${cleanFrac}` : cleanInt;
  const rawStorage = cleanFrac ? `${cleanInt},${cleanFrac}` : cleanInt;
  const storageValue = stripThousandSeparatorsForStorage(rawStorage);

  if (storageValue.length > 64) {
    return {
      ok: false,
      storageValue: '',
      canonicalKey: '',
      errorCode: 'invalid_quantity',
      message: 'Quantidade excede o tamanho máximo permitido.',
    };
  }

  return {
    ok: true,
    storageValue,
    canonicalKey,
  };
}

function buildDuplicateSignature(row: SapRawRow): string {
  const ordem = normalizeSapCode(row.ordem);
  const material = normalizeSapCode(row.material);
  const produto = normalizeSapProductText(row.textoBreve);
  const unit = validateSapUnit(row.unidadeMedida).normalizedUnit || normalizeSapCode(row.unidadeMedida).toUpperCase();
  const qty = parseSapQuantity(row.qtdFornecida);
  const qtySig = qty.ok ? `OK:${qty.canonicalKey}` : `ERR:${row.qtdFornecida.trim()}`;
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
    const qtyResult = parseSapQuantity(qtdRaw);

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
      >,
    ): SapPreviewItem => ({
      sourceRowNumber: sr.sourceRowNumber,
      ordem,
      material,
      textoBreve,
      qtdFornecidaRaw: qtdRaw,
      unidadeMedida,
      normalizedQuantity: qtyResult.ok ? qtyResult.storageValue : '',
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

      // Ordem mista com SKU e Produto compatíveis -> Revisão necessária (amarelo), preserva ordens mistas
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
          statusMessage: `Mais de uma linha do plano (${orderMatches.length}) vinculada à mesma ordem PI. Atualização automática bloqueada para preservar ordens mistas e não duplicar volumes.`,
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
          inconsistencyCode: (qtyResult.errorCode ?? 'invalid_quantity') as SapInconsistencyCode,
          statusMessage: qtyResult.message ?? 'Quantidade inválida.',
        }),
      );
      continue;
    }

    if (valuesAreEqualForIdempotency(currentVolume, qtyResult.storageValue)) {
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
          status: 'unchanged',
          validationResult: 'REVISÃO NECESSÁRIA',
          tone: 'yellow',
          checks: { ordem: 'approved', sku: 'approved', produto: 'approved' },
          statusMessage: 'As 3 verificações passaram, mas o volume já está igual na base (sem alteração).',
        }),
      );
      continue;
    }

    readyToUpdate++;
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
        status: 'ready_to_update',
        validationResult: 'APROVADO',
        tone: 'green',
        checks: { ordem: 'approved', sku: 'approved', produto: 'approved' },
        statusMessage: productCheck.viaAlias
          ? 'Ordem, SKU e produto aprovados (descrição SAP reconhecida via cadastro).'
          : 'Ordem, SKU e produto aprovados.',
      }),
    );
  }

  const inconsistencies = items.filter((it) => it.tone === 'red' || it.validationResult === 'ORDEM MISTA');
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
 * somente a coluna `volumeRealizadoPiDoses`.
 */
export function buildSapUpdateOperations(
  preview: SapImportPreview,
  existingRows: PlanRow[],
): SapVolumeUpdateOp[] {
  const rowMap = new Map(existingRows.map((r) => [r.id, r]));
  const ops: SapVolumeUpdateOp[] = [];
  for (const item of preview.items) {
    if (item.status !== 'ready_to_update' || item.validationResult !== 'APROVADO' || !item.matchedRowId) {
      continue;
    }
    const existing = rowMap.get(item.matchedRowId);
    if (!existing) continue;
    ops.push({
      rowId: existing.id,
      newVolumeRealizadoPiDoses: item.newVolume,
      change: {
        rowId: existing.id,
        ordemPi: existing.ordemPi,
        skuPi: existing.skuPi,
        produto: existing.produto,
        previousValue: existing.volumeRealizadoPiDoses ?? '',
        newValue: item.newVolume,
      },
    });
  }
  return ops;
}

/**
 * Aplica exclusivamente `volumeRealizadoPiDoses` nas linhas correspondentes,
 * preservando intactos os demais 35 campos e os IDs originais.
 */
export function applySapVolumeUpdatesToRows(
  rows: PlanRow[],
  ops: SapVolumeUpdateOp[],
  nowMs = Date.now(),
): PlanRow[] {
  if (ops.length === 0) return rows;
  const updateMap = new Map(ops.map((op) => [op.rowId, op.newVolumeRealizadoPiDoses]));
  return rows.map((row) => {
    const nextVol = updateMap.get(row.id);
    if (nextVol === undefined) return row;
    return {
      ...row,
      volumeRealizadoPiDoses: nextVol,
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
    })),
  };
}
