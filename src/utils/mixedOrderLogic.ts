import {
  DEFAULT_MAQUINA_ENVASE,
  DEFAULT_STATUS_PA,
  DEFAULT_STATUS_PI,
  PRODUCT_CATALOG,
  type MixedOrderDestination,
  type MixedOrderExportMarket,
  type MixedOrderMarket,
  type MixedOrderMetadata,
  type PlanFieldKey,
  type PlanRow,
  type PlanRowFields,
  type PlanRowUpdatePatch,
  type ProductCatalogEntry,
} from '../types/plan';
import {
  computeCellUpdatePatch,
  computePrevisaoLiberacaoPa,
  computeWeekNumExcel2,
  createNewPlanRow,
  divideBy20Exact,
  formatIntegerWithThousandDots,
  normalizeDateToIso,
  parseFlexibleNumber,
} from './planLogic';

/** Exact purple text color specified for linked Mixed Order rows. */
export const MIXED_ORDER_TEXT_COLOR = '#7C3AED';

/**
 * PI-process fields that MUST stay bidirectionally synchronized between the two linked rows
 * of an Ordem Mista (never includes planned volumes, realized volumes, or PA fields).
 */
export const MIXED_ORDER_SHARED_PI_FIELDS: readonly PlanFieldKey[] = [
  'skuPi',
  'biorreator',
  'produto',
  'dataEnvasePi',
  'semanaPi',
  'ordemPi',
  'lotePi',
  'maquinaEnvase',
  'statusPi',
] as const;

export const MIXED_ORDER_SHARED_PI_FIELD_SET: ReadonlySet<PlanFieldKey> = new Set(
  MIXED_ORDER_SHARED_PI_FIELDS,
);

/**
 * Planned volume fields distributed between Exportação and Nacional so that
 * Exportação + Nacional = Volume Total Planejado de PI across all related columns.
 */
export const MIXED_ORDER_DISTRIBUTED_PLANNED_FIELDS: readonly PlanFieldKey[] = [
  'planoDemandaPiDoses',
  'planoDemandaPiSh',
  'planoVolumePiDoses',
  'planoVolumePiSache',
  'planoDemandaPaDoses',
  'planoVolumePaDoses',
] as const;

export const MIXED_ORDER_DISTRIBUTED_PLANNED_FIELD_SET: ReadonlySet<PlanFieldKey> = new Set(
  MIXED_ORDER_DISTRIBUTED_PLANNED_FIELDS,
);

export const MIXED_ORDER_SH_PLANNED_FIELD_SET: ReadonlySet<PlanFieldKey> = new Set<PlanFieldKey>([
  'planoDemandaPiSh',
  'planoVolumePiSache',
]);

/**
 * PA-process fields that are strictly independent per row and MUST NEVER be synchronized
 * between linked Mixed Order rows.
 */
export const MIXED_ORDER_INDEPENDENT_PA_FIELDS: readonly PlanFieldKey[] = [
  'skuPa',
  'ordemPa',
  'lotePa',
  'previsaoLiberacaoPa',
  'dataRealizadoPa',
  'semanaPa',
  'statusPa',
  'volumePaDoses',
  'volumePaSh',
  'volumePaL',
  'detalhesPlano',
  'perdaPaLitros',
  'perdaPaDoses',
  'tipoPerdaPa',
  'comentariosPa',
] as const;

export function generateMixedOrderGroupId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `mix_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  return `mix_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function isMixedOrderRow(row: Pick<PlanRow, 'mixedOrderGroupId'> | null | undefined): boolean {
  return Boolean(row?.mixedOrderGroupId && row.mixedOrderGroupId.trim() !== '');
}

export function getMixedOrderDestinationLabel(row: Pick<PlanRow, 'mixedOrderDestination' | 'mixedOrderMarket'>): string {
  if (row.mixedOrderDestination === 'exportacao') {
    const market = row.mixedOrderMarket === 'PY' || row.mixedOrderMarket === 'EU' ? row.mixedOrderMarket : 'EXP';
    return `Exportação (${market})`;
  }
  if (row.mixedOrderDestination === 'nacional') {
    return 'Nacional (BR)';
  }
  return 'Ordem Mista';
}

export function findMixedOrderSibling(row: PlanRow, allRows: PlanRow[]): PlanRow | null {
  if (!isMixedOrderRow(row)) return null;
  const groupId = row.mixedOrderGroupId!.trim();
  return (
    allRows.find(
      (candidate) =>
        candidate.id !== row.id && (candidate.mixedOrderGroupId ?? '').trim() === groupId,
    ) ?? null
  );
}

/**
 * Resolves a linked Mixed Order pair (exportRow + nationalRow) from an array of rows.
 * Returns null if the rows do not form a valid 2-row linked pair sharing the same mixedOrderGroupId.
 */
export function resolveMixedOrderPair(
  rows: PlanRow[],
): { groupId: string; exportRow: PlanRow; nationalRow: PlanRow } | null {
  if (rows.length !== 2) return null;
  const [first, second] = rows;
  const groupA = (first.mixedOrderGroupId ?? '').trim();
  const groupB = (second.mixedOrderGroupId ?? '').trim();
  if (!groupA || groupA !== groupB) return null;

  if (first.mixedOrderDestination === 'exportacao' && second.mixedOrderDestination === 'nacional') {
    return { groupId: groupA, exportRow: first, nationalRow: second };
  }
  if (second.mixedOrderDestination === 'exportacao' && first.mixedOrderDestination === 'nacional') {
    return { groupId: groupA, exportRow: second, nationalRow: first };
  }
  return null;
}

/**
 * Resolves the appropriate SKU PA from a catalog product for a given market (PY, EU, or BR).
 */
export function resolveProductMarketSkuPa(
  product: ProductCatalogEntry | undefined,
  market: MixedOrderMarket,
): string {
  if (!product) return '';
  const variants = product.skuPaVariants ?? [];

  if (market === 'BR') {
    if (product.skuPaNacional?.trim()) return product.skuPaNacional.trim();
    const brVariant = variants.find((v) => /nacional|\bbr\b|brasil/i.test(v.market));
    return brVariant?.skuPa.trim() ?? '';
  }

  if (market === 'PY') {
    const pyVariant = variants.find((v) => /paraguai|paraguay|\bpy\b/i.test(v.market));
    return pyVariant?.skuPa.trim() ?? '';
  }

  if (market === 'EU') {
    const euVariant = variants.find((v) => /europa|europe|\beu\b/i.test(v.market));
    return euVariant?.skuPa.trim() ?? '';
  }

  return '';
}

/**
 * Parses a positive whole number of doses from flexible pt-BR / integer input.
 * Rejects fractional values, zero, negative numbers, or non-numeric strings.
 */
export function parsePositiveWholeDoses(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = parseFlexibleNumber(trimmed);
  if (parsed === null || !Number.isFinite(parsed) || parsed <= 0) return null;
  if (!Number.isInteger(parsed)) return null;
  return parsed;
}

export function getRowPlannedDoses(row: Pick<PlanRowFields, 'planoVolumePiDoses' | 'planoDemandaPiDoses' | 'planoVolumePaDoses' | 'planoDemandaPaDoses'>): number {
  const candidates = [
    row.planoVolumePiDoses,
    row.planoDemandaPiDoses,
    row.planoVolumePaDoses,
    row.planoDemandaPaDoses,
  ];
  for (const candidate of candidates) {
    const num = parseFlexibleNumber(candidate ?? '');
    if (num !== null && Number.isFinite(num) && num >= 0) {
      return Math.round(num);
    }
  }
  return 0;
}

export function buildDistributedPlannedFields(doses: number): Pick<
  PlanRowFields,
  | 'planoDemandaPiDoses'
  | 'planoDemandaPiSh'
  | 'planoVolumePiDoses'
  | 'planoVolumePiSache'
  | 'planoDemandaPaDoses'
  | 'planoVolumePaDoses'
> {
  const dosesStr = String(Math.max(0, Math.round(doses)));
  const shStr = divideBy20Exact(dosesStr);
  return {
    planoDemandaPiDoses: dosesStr,
    planoDemandaPiSh: shStr,
    planoVolumePiDoses: dosesStr,
    planoVolumePiSache: shStr,
    planoDemandaPaDoses: dosesStr,
    planoVolumePaDoses: dosesStr,
  };
}

export interface CreateMixedOrderInput {
  produto: string;
  biorreator: string;
  dataEnvasePi: string;
  exportMarket: MixedOrderExportMarket;
  totalPiDoses: string;
  exportPiDoses: string;
  skuPaExportOverride?: string;
  skuPaNationalOverride?: string;
  startRowOrder: number;
  products?: ProductCatalogEntry[];
  groupId?: string;
}

export interface MixedOrderDraftValidation {
  ok: boolean;
  error?: string;
  totalDoses: number;
  exportDoses: number;
  nationalDoses: number;
  exportSh: string;
  nationalSh: string;
  totalSh: string;
  skuPi: string;
  skuPaExport: string;
  skuPaNational: string;
  isoDate: string;
  semanaPi: string;
  previsaoLiberacaoPa: string;
  semanaPa: string;
}

export function validateMixedOrderDraft(
  input: Omit<CreateMixedOrderInput, 'startRowOrder' | 'groupId'>,
): MixedOrderDraftValidation {
  const catalog = input.products ?? PRODUCT_CATALOG;
  const produtoTrimmed = input.produto.trim();
  const productEntry = catalog.find(
    (p) => p.name.trim().toUpperCase() === produtoTrimmed.toUpperCase(),
  );

  const skuPi = productEntry?.skuPi ?? '';
  const skuPaExport =
    input.skuPaExportOverride?.trim() ||
    resolveProductMarketSkuPa(productEntry, input.exportMarket);
  const skuPaNational =
    input.skuPaNationalOverride?.trim() || resolveProductMarketSkuPa(productEntry, 'BR');

  const isoDate = normalizeDateToIso(input.dataEnvasePi);
  const semanaPi = isoDate ? computeWeekNumExcel2(isoDate) : '';
  const previsaoLiberacaoPa = isoDate ? computePrevisaoLiberacaoPa(isoDate) : '';
  const semanaPa = previsaoLiberacaoPa ? computeWeekNumExcel2(previsaoLiberacaoPa) : '';

  const totalDoses = parsePositiveWholeDoses(input.totalPiDoses) ?? 0;
  const exportDoses = parsePositiveWholeDoses(input.exportPiDoses) ?? 0;
  const nationalDoses = totalDoses > exportDoses ? totalDoses - exportDoses : 0;

  const baseResult = {
    totalDoses,
    exportDoses,
    nationalDoses,
    exportSh: exportDoses > 0 ? divideBy20Exact(String(exportDoses)) : '',
    nationalSh: nationalDoses > 0 ? divideBy20Exact(String(nationalDoses)) : '',
    totalSh: totalDoses > 0 ? divideBy20Exact(String(totalDoses)) : '',
    skuPi,
    skuPaExport,
    skuPaNational,
    isoDate,
    semanaPi,
    previsaoLiberacaoPa,
    semanaPa,
  };

  if (!produtoTrimmed) {
    return { ...baseResult, ok: false, error: 'Selecione o produto para a Ordem Mista.' };
  }
  if (!input.biorreator.trim()) {
    return { ...baseResult, ok: false, error: 'Selecione o biorreator para a Ordem Mista.' };
  }
  if (!isoDate) {
    return { ...baseResult, ok: false, error: 'Informe uma Data de envase PI válida.' };
  }
  if (input.exportMarket !== 'PY' && input.exportMarket !== 'EU') {
    return { ...baseResult, ok: false, error: 'Selecione o destino de exportação (PY ou EU).' };
  }
  if (totalDoses <= 0) {
    return {
      ...baseResult,
      ok: false,
      error: 'Informe um Volume total planejado de PI (Doses) inteiro e maior que zero.',
    };
  }
  if (exportDoses <= 0) {
    return {
      ...baseResult,
      ok: false,
      error: 'O volume planejado para Exportação (Doses) deve ser maior que zero.',
    };
  }
  if (exportDoses >= totalDoses) {
    return {
      ...baseResult,
      ok: false,
      error:
        'O volume de Exportação deve ser menor que o Volume total planejado de PI para que o volume Nacional seja maior que zero.',
    };
  }

  return { ...baseResult, ok: true };
}

/**
 * Creates the two consecutive linked rows of an Ordem Mista:
 * - Row 1 (always first): Exportação (PY or EU)
 * - Row 2 (always second): Nacional (BR)
 *
 * Both rows share the same internal `mixedOrderGroupId`, `mixedOrderTotalPiDoses`,
 * and PI process attributes while keeping PA fields strictly separate.
 */
export function createLinkedMixedOrderRows(
  input: CreateMixedOrderInput,
): { exportRow: PlanRow; nationalRow: PlanRow } {
  const validation = validateMixedOrderDraft(input);
  if (!validation.ok) {
    throw new Error(validation.error ?? 'Dados inválidos para criação de Ordem Mista.');
  }

  const groupId = input.groupId?.trim() || generateMixedOrderGroupId();
  const totalStr = String(validation.totalDoses);
  const sharedPi: Partial<PlanRowFields> = {
    skuPi: validation.skuPi,
    biorreator: input.biorreator.trim(),
    produto: input.produto.trim(),
    dataEnvasePi: validation.isoDate,
    semanaPi: validation.semanaPi,
    maquinaEnvase: DEFAULT_MAQUINA_ENVASE,
    statusPi: DEFAULT_STATUS_PI,
    previsaoLiberacaoPa: validation.previsaoLiberacaoPa,
    semanaPa: validation.semanaPa,
    statusPa: DEFAULT_STATUS_PA,
  };

  const exportRowBase = createNewPlanRow(input.startRowOrder, {
    ...sharedPi,
    ...buildDistributedPlannedFields(validation.exportDoses),
    skuPa: validation.skuPaExport,
  });

  const nationalRowBase = createNewPlanRow(input.startRowOrder + 1, {
    ...sharedPi,
    ...buildDistributedPlannedFields(validation.nationalDoses),
    skuPa: validation.skuPaNational,
  });

  const exportRow: PlanRow = {
    ...exportRowBase,
    mixedOrderGroupId: groupId,
    mixedOrderDestination: 'exportacao',
    mixedOrderMarket: input.exportMarket,
    mixedOrderTotalPiDoses: totalStr,
  };

  const nationalRow: PlanRow = {
    ...nationalRowBase,
    mixedOrderGroupId: groupId,
    mixedOrderDestination: 'nacional',
    mixedOrderMarket: 'BR',
    mixedOrderTotalPiDoses: totalStr,
  };

  return { exportRow, nationalRow };
}

export interface MixedOrderLinkedUpdateResult {
  ok: boolean;
  error?: string;
  primaryPatch: PlanRowUpdatePatch;
  siblingId?: string;
  siblingPatch?: PlanRowUpdatePatch;
}

/**
 * Resolves the canonical total planned PI doses for a linked pair.
 */
export function resolveMixedOrderTotalDoses(rowA: PlanRow, rowB: PlanRow): number {
  const fromA = parsePositiveWholeDoses(rowA.mixedOrderTotalPiDoses ?? '');
  if (fromA !== null) return fromA;
  const fromB = parsePositiveWholeDoses(rowB.mixedOrderTotalPiDoses ?? '');
  if (fromB !== null) return fromB;
  return getRowPlannedDoses(rowA) + getRowPlannedDoses(rowB);
}

/**
 * Computes synchronized updates when a cell is edited on a row that may belong to an Ordem Mista:
 * - Standard row (not linked): delegates identically to `computeCellUpdatePatch`.
 * - Linked Mixed Order row:
 *   1. Distributed planned volume field edited:
 *      - Keeps Total constant, recalculates sibling = Total - Edited.
 *      - Rejects invalid values (<= 0 or >= Total) so both Exportação and Nacional remain > 0.
 *      - Updates all 6 distributed planned columns on both rows with exact ÷20 conversion.
 *   2. Shared PI field edited (`skuPi`, `biorreator`, `produto`, `dataEnvasePi`, `semanaPi`,
 *      `ordemPi`, `lotePi`, `maquinaEnvase`, `statusPi`):
 *      - Applies standard automation on edited row (except never overwriting distributed planned volumes
 *        automatically during a product switch!).
 *      - Syncs ONLY the shared PI fields to the sibling row (never PA dates, SKU PA, or PA volumes).
 *   3. Independent PA / realized / loss field edited:
 *      - Updates ONLY the edited row; sibling is never touched.
 */
export function computeMixedOrderLinkedCellUpdate(params: {
  row: PlanRow;
  allRows: PlanRow[];
  key: PlanFieldKey;
  rawValue: string;
  products: ProductCatalogEntry[];
  options?: { replaceExisting?: boolean };
}): MixedOrderLinkedUpdateResult {
  const { row, allRows, key, rawValue, products, options } = params;
  const sibling = findMixedOrderSibling(row, allRows);

  if (!sibling) {
    return {
      ok: true,
      primaryPatch: computeCellUpdatePatch(row, key, rawValue, products, options),
    };
  }

  // Case 1: Distributed planned volume field edited
  if (MIXED_ORDER_DISTRIBUTED_PLANNED_FIELD_SET.has(key)) {
    const totalDoses = resolveMixedOrderTotalDoses(row, sibling);
    if (totalDoses <= 1) {
      return {
        ok: false,
        error:
          'Volume total planejado da Ordem Mista inválido. Use "Ajustar volume total" para redefinir o total do lote.',
        primaryPatch: {},
      };
    }

    const parsedInput = parseFlexibleNumber(rawValue.trim());
    if (parsedInput === null || !Number.isFinite(parsedInput)) {
      return {
        ok: false,
        error: 'Informe um volume numérico válido para a Ordem Mista.',
        primaryPatch: {},
      };
    }

    const editedDoses = MIXED_ORDER_SH_PLANNED_FIELD_SET.has(key)
      ? Math.round(parsedInput * 20)
      : Math.round(parsedInput);

    if (editedDoses <= 0) {
      return {
        ok: false,
        error:
          'Na Ordem Mista, o volume planejado de Exportação e Nacional deve ser sempre maior que zero.',
        primaryPatch: {},
      };
    }

    if (editedDoses >= totalDoses) {
      return {
        ok: false,
        error: `O volume informado (${formatIntegerWithThousandDots(String(editedDoses))} doses) deve ser menor que o total do lote (${formatIntegerWithThousandDots(String(totalDoses))} doses). Para aumentar o lote, ajuste o volume total da Ordem Mista.`,
        primaryPatch: {},
      };
    }

    const siblingDoses = totalDoses - editedDoses;
    const totalStr = String(totalDoses);
    return {
      ok: true,
      primaryPatch: {
        ...buildDistributedPlannedFields(editedDoses),
        mixedOrderTotalPiDoses: totalStr,
      },
      siblingId: sibling.id,
      siblingPatch: {
        ...buildDistributedPlannedFields(siblingDoses),
        mixedOrderTotalPiDoses: totalStr,
      },
    };
  }

  // Case 2: Standard patch computation on edited row
  const basePatch = computeCellUpdatePatch(row, key, rawValue, products, options);

  // When changing produto on a linked Mixed Order, preserve the planned volume distribution
  // (do not let product default volume overwrite one half of the split!) and resolve market-specific SKU PA
  if (key === 'produto') {
    delete basePatch.planoVolumePiDoses;
    delete basePatch.planoVolumePiSache;

    const newProductEntry = products.find(
      (p) => p.name.trim().toUpperCase() === (basePatch.produto ?? '').trim().toUpperCase(),
    );

    const siblingPatch: PlanRowUpdatePatch = {};
    for (const sharedKey of MIXED_ORDER_SHARED_PI_FIELDS) {
      if (basePatch[sharedKey] !== undefined) {
        siblingPatch[sharedKey] = basePatch[sharedKey];
      }
    }

    if (newProductEntry) {
      if (row.mixedOrderMarket) {
        const ownSkuPa = resolveProductMarketSkuPa(newProductEntry, row.mixedOrderMarket);
        if (ownSkuPa && (options?.replaceExisting || !row.skuPa.trim())) {
          basePatch.skuPa = ownSkuPa;
        } else if (!options?.replaceExisting && row.skuPa.trim()) {
          delete basePatch.skuPa;
        }
      }
      if (sibling.mixedOrderMarket) {
        const siblingSkuPa = resolveProductMarketSkuPa(newProductEntry, sibling.mixedOrderMarket);
        if (siblingSkuPa && (options?.replaceExisting || !sibling.skuPa.trim())) {
          siblingPatch.skuPa = siblingSkuPa;
        }
      }
    } else {
      delete basePatch.skuPa;
    }

    return {
      ok: true,
      primaryPatch: basePatch,
      siblingId: Object.keys(siblingPatch).length > 0 ? sibling.id : undefined,
      siblingPatch: Object.keys(siblingPatch).length > 0 ? siblingPatch : undefined,
    };
  }

  // Case 3: Shared PI field edited -> sync ONLY shared PI fields to sibling (never PA fields!)
  if (MIXED_ORDER_SHARED_PI_FIELD_SET.has(key)) {
    const siblingPatch: PlanRowUpdatePatch = {};
    for (const sharedKey of MIXED_ORDER_SHARED_PI_FIELDS) {
      if (basePatch[sharedKey] !== undefined) {
        siblingPatch[sharedKey] = basePatch[sharedKey];
      }
    }
    return {
      ok: true,
      primaryPatch: basePatch,
      siblingId: Object.keys(siblingPatch).length > 0 ? sibling.id : undefined,
      siblingPatch: Object.keys(siblingPatch).length > 0 ? siblingPatch : undefined,
    };
  }

  // Case 4: PA / realized / loss field -> strictly independent
  return {
    ok: true,
    primaryPatch: basePatch,
  };
}

/**
 * Updates the total planned PI volume of an existing linked Mixed Order:
 * keeps the Exportação volume unchanged and automatically recalculates Nacional = Total - Exportação.
 */
export function computeMixedOrderTotalUpdate(
  exportRow: PlanRow,
  nationalRow: PlanRow,
  newTotalRaw: string,
): {
  ok: boolean;
  error?: string;
  totalDoses?: number;
  exportDoses?: number;
  nationalDoses?: number;
  exportPatch?: PlanRowUpdatePatch;
  nationalPatch?: PlanRowUpdatePatch;
} {
  const newTotal = parsePositiveWholeDoses(newTotalRaw);
  if (newTotal === null) {
    return {
      ok: false,
      error: 'Informe um Volume total planejado de PI (Doses) inteiro e maior que zero.',
    };
  }

  const exportDoses = getRowPlannedDoses(exportRow);
  if (exportDoses <= 0) {
    return {
      ok: false,
      error: 'O volume atual da linha Exportação está zerado ou inválido.',
    };
  }
  if (newTotal <= exportDoses) {
    return {
      ok: false,
      error: `O volume total deve ser maior que o volume planejado da Exportação (${formatIntegerWithThousandDots(String(exportDoses))} doses) para manter o volume Nacional maior que zero.`,
    };
  }

  const nationalDoses = newTotal - exportDoses;
  const totalStr = String(newTotal);

  return {
    ok: true,
    totalDoses: newTotal,
    exportDoses,
    nationalDoses,
    exportPatch: {
      ...buildDistributedPlannedFields(exportDoses),
      mixedOrderTotalPiDoses: totalStr,
    },
    nationalPatch: {
      ...buildDistributedPlannedFields(nationalDoses),
      mixedOrderTotalPiDoses: totalStr,
    },
  };
}

/**
 * Expands a batch of cell patches (e.g. copy/paste or bulk edit) so that any shared PI fields
 * edited on one row of a linked Mixed Order are also propagated to its sibling row
 * (unless the sibling row already has an explicit patch for that field).
 */
export function expandBatchPatchesWithMixedOrderSync(
  patches: Array<{ rowId: string; patch: PlanRowUpdatePatch }>,
  allRows: PlanRow[],
): Array<{ rowId: string; patch: PlanRowUpdatePatch }> {
  const rowMap = new Map(allRows.map((r) => [r.id, r]));
  const mergedMap = new Map<string, PlanRowUpdatePatch>();

  for (const item of patches) {
    const prev = mergedMap.get(item.rowId) ?? {};
    mergedMap.set(item.rowId, { ...prev, ...item.patch });
  }

  // Propagate shared PI fields to linked siblings
  const initialIds = Array.from(mergedMap.keys());
  for (const rowId of initialIds) {
    const row = rowMap.get(rowId);
    if (!row || !isMixedOrderRow(row)) continue;
    const sibling = findMixedOrderSibling(row, allRows);
    if (!sibling) continue;

    const patch = mergedMap.get(rowId)!;
    const siblingSync: PlanRowUpdatePatch = {};
    for (const sharedKey of MIXED_ORDER_SHARED_PI_FIELDS) {
      if (patch[sharedKey] !== undefined) {
        siblingSync[sharedKey] = patch[sharedKey];
      }
    }

    if (Object.keys(siblingSync).length > 0) {
      const existingSiblingPatch = mergedMap.get(sibling.id) ?? {};
      mergedMap.set(sibling.id, { ...siblingSync, ...existingSiblingPatch });
    }
  }

  return Array.from(mergedMap.entries()).map(([rowId, patch]) => ({ rowId, patch }));
}

export interface SapPiMixedOrderDistribution {
  sapQtyDoses: number;
  plannedExportDoses: number;
  plannedNationalDoses: number;
  plannedTotalDoses: number;
  exportRealizedDoses: number;
  nationalRealizedDoses: number;
  exceededPlannedTotal: boolean;
}

/**
 * Priority distribution rule for SAP PI import on a linked Mixed Order:
 * 1. Exportação receives priority up to its planned volume: MIN(SAP, Planejado Exportação)
 * 2. Nacional receives the remainder: MAX(0, SAP - Realizado Exportação)
 * 3. Flags `exceededPlannedTotal` when SAP quantity exceeds total planned PI volume.
 */
export function distributeSapPiRealizedForMixedOrder(
  sapQtyDoses: number,
  exportRow: PlanRow,
  nationalRow: PlanRow,
): SapPiMixedOrderDistribution {
  const safeSap = Math.max(0, Math.round(sapQtyDoses));
  const plannedExportDoses = getRowPlannedDoses(exportRow);
  const plannedNationalDoses = getRowPlannedDoses(nationalRow);
  const plannedTotalDoses = plannedExportDoses + plannedNationalDoses;

  const exportRealizedDoses = Math.min(safeSap, plannedExportDoses);
  const nationalRealizedDoses = Math.max(0, safeSap - exportRealizedDoses);
  const exceededPlannedTotal = plannedTotalDoses > 0 && safeSap > plannedTotalDoses;

  return {
    sapQtyDoses: safeSap,
    plannedExportDoses,
    plannedNationalDoses,
    plannedTotalDoses,
    exportRealizedDoses,
    nationalRealizedDoses,
    exceededPlannedTotal,
  };
}

/**
 * Clears all internal Mixed Order link metadata on a surviving row when only one
 * row of a linked pair is deleted. Preserves all 36 visible columns untouched.
 */
export function buildUnlinkMixedOrderPatch(): MixedOrderMetadata {
  return {
    mixedOrderGroupId: '',
    mixedOrderDestination: '',
    mixedOrderMarket: '',
    mixedOrderTotalPiDoses: '',
  };
}

export interface DeduplicatedPiMetrics {
  /** Total visible rows (= total PA processes). */
  totalPaProcesses: number;
  /** Unique physical PI batches (each linked 2-row Mixed Order counts as 1 PI batch). */
  uniquePiBatches: number;
  /** Number of active linked Mixed Order batches present in the set. */
  mixedOrderBatchesCount: number;
  /** Total planned PI doses without double-counting. */
  totalPlannedPiDoses: number;
  /** Total realized PI doses without double-counting. */
  totalRealizedPiDoses: number;
  /** Planned doses allocated to Exportação lines of Mixed Orders. */
  exportPlannedPiDoses: number;
  /** Planned doses allocated to Nacional lines of Mixed Orders. */
  nationalPlannedPiDoses: number;
  /** Realized doses allocated to Exportação lines of Mixed Orders. */
  exportRealizedPiDoses: number;
  /** Realized doses allocated to Nacional lines of Mixed Orders. */
  nationalRealizedPiDoses: number;
}

/**
 * Computes deduplicated PI metrics and separate PA process counts across plan rows.
 * Guarantees that linked Mixed Order pairs count as a single PI batch and never duplicate
 * planned or realized PI volumes.
 */
export function computeDeduplicatedPiMetrics(rows: PlanRow[]): DeduplicatedPiMetrics {
  const seenMixedGroups = new Set<string>();
  let uniquePiBatches = 0;
  let totalPlannedPiDoses = 0;
  let totalRealizedPiDoses = 0;
  let exportPlannedPiDoses = 0;
  let nationalPlannedPiDoses = 0;
  let exportRealizedPiDoses = 0;
  let nationalRealizedPiDoses = 0;

  for (const row of rows) {
    const plannedDoses = getRowPlannedDoses(row);
    const realizedParsed = parseFlexibleNumber(row.volumeRealizadoPiDoses ?? '');
    const realizedDoses =
      realizedParsed !== null && Number.isFinite(realizedParsed) && realizedParsed > 0
        ? Math.round(realizedParsed)
        : 0;

    totalPlannedPiDoses += plannedDoses;
    totalRealizedPiDoses += realizedDoses;

    if (isMixedOrderRow(row)) {
      const groupId = row.mixedOrderGroupId!.trim();
      if (!seenMixedGroups.has(groupId)) {
        seenMixedGroups.add(groupId);
        uniquePiBatches += 1;
      }
      if (row.mixedOrderDestination === 'exportacao') {
        exportPlannedPiDoses += plannedDoses;
        exportRealizedPiDoses += realizedDoses;
      } else if (row.mixedOrderDestination === 'nacional') {
        nationalPlannedPiDoses += plannedDoses;
        nationalRealizedPiDoses += realizedDoses;
      }
    } else {
      uniquePiBatches += 1;
    }
  }

  return {
    totalPaProcesses: rows.length,
    uniquePiBatches,
    mixedOrderBatchesCount: seenMixedGroups.size,
    totalPlannedPiDoses,
    totalRealizedPiDoses,
    exportPlannedPiDoses,
    nationalPlannedPiDoses,
    exportRealizedPiDoses,
    nationalRealizedPiDoses,
  };
}
