import type { PlanRow, ProductCatalogEntry } from '../types/plan';
import { MONTH_OPTIONS } from './periodFilterLogic';
import { getPiBatchGroupKey, parseFlexibleNumber } from './planLogic';
import {
  formatPtBrNumber,
  getTodayIsoLocal,
  normalizeTextNoAccents,
  resolveRowMarket,
  type DashboardFilters,
} from './productionDashboardLogic';

export type ProgressStage = 'PI' | 'PA';
export type ExportMarketCode = 'PY' | 'EU';
export type ProductFamilyCode = 'PREMIER' | 'DUAL_FORCE';

export const PREMIER_PY_KEY = 'MASTERFIX L PREMIER (2000 ML) PY';
export const PREMIER_EU_KEY = 'MASTERFIX L PREMIER (2.000 ML) EU';
export const DUAL_FORCE_PY_KEY = 'MASTERFIX L DUAL FORCE (2000ML) PY';

export interface ProductExportPaSpec {
  key: string;
  shortName: string;
  parentFamily: ProductFamilyCode;
  exportCode: ExportMarketCode;
  subLabel: 'PY' | 'EU';
}

export const PRODUCT_EXPORT_PA_SPECS: ReadonlyArray<ProductExportPaSpec> = [
  {
    key: DUAL_FORCE_PY_KEY,
    shortName: 'Dual Force PY',
    parentFamily: 'DUAL_FORCE',
    exportCode: 'PY',
    subLabel: 'PY',
  },
  {
    key: PREMIER_PY_KEY,
    shortName: 'Premier PY',
    parentFamily: 'PREMIER',
    exportCode: 'PY',
    subLabel: 'PY',
  },
  {
    key: PREMIER_EU_KEY,
    shortName: 'Premier EU',
    parentFamily: 'PREMIER',
    exportCode: 'EU',
    subLabel: 'EU',
  },
];

const PRODUCT_EXPORT_PA_KEY_SET = new Set<string>(PRODUCT_EXPORT_PA_SPECS.map((s) => s.key));
const LEGACY_GENERIC_EXPORT_KEYS = new Set<string>([
  'Exportação — PY (Paraguai)',
  'Exportação — EU (Europa)',
]);

export interface AnnualProjectionStageMap {
  /** productName -> array of 12 nullable manual dose values (null = auto from base / 0) */
  [productName: string]: Array<number | null>;
}

export interface AnnualProjectionYearStore {
  year: string;
  PI: AnnualProjectionStageMap;
  PA: AnnualProjectionStageMap;
  updatedAtMs?: number;
  updatedByEmail?: string;
}

export type AnnualProjectionStoreByYear = Record<string, AnnualProjectionYearStore>;

export interface ProductMonthBreakdown {
  monthIndex: number; // 0..11
  monthShort: string;
  monthFull: string;
  baseRealized: number;
  basePlanned: number;
  baseRemaining: number; // Unproduced rows (realized <= 0, non-reprovado, non-canceled, not deducting impactados)
  baseRemainingReposicao: number; // Subset of baseRemaining where Detalhes de Plano contains "reposicao"
  currentMonthRevised: number; // baseRealized + baseRemaining
  manualValue: number | null;
  effectiveMeta: number; // Target value contributing to Meta Anual (100%)
  effectiveSource: 'manual' | 'base_revised' | 'base_plan' | 'base_realized' | 'empty';
}

export interface ProgressGaugeSummary {
  stage: ProgressStage;
  title: string;
  shortTag: string;
  alreadyRealized: number;
  remainingCurrentMonth: number;
  remainingCurrentMonthReposicao: number;
  nextMonthProjected: number;
  projectedIncrement: number;
  projectedTotal: number;
  metaAnual: number;
  realizedPct: number;
  projectedPct: number;
  expectedPacePct: number;
  deltaPp: number;
  statusLabel: string;
  statusTone: 'on_track' | 'ahead' | 'behind_warn' | 'behind_alert' | 'neutral';
  incrementLabel: string;
}

export interface TrajectoryMonthPoint {
  monthIndex: number; // 0..11
  monthValue: string; // '01'..'12'
  monthShort: string; // 'Jan'..'Dez'
  monthFull: string;
  piRealizedCum: number | null;
  piRealizedPct: number | null;
  piProjectedCum: number | null;
  piProjectedPct: number | null;
  piMetaCum: number;
  piMetaPct: number;
  paRealizedCum: number | null;
  paRealizedPct: number | null;
  paProjectedCum: number | null;
  paProjectedPct: number | null;
  paMetaCum: number;
  paMetaPct: number;
}

export interface ProductProgressStageRow {
  stage: ProgressStage;
  subLabel: string; // 'HALB' | 'FERT' | 'PY' | 'EU'
  exportKey?: string | null;
  exportMarket?: ExportMarketCode | null;
  alreadyRealized: number;
  projectedIncrement: number;
  projectedTotal: number;
  metaAnual: number;
  realizedPct: number;
  projectedPct: number;
  expectedPacePct: number;
}

export interface ProductProgressCardItem {
  produto: string;
  shortName: string;
  pi: ProductProgressStageRow;
  pa: ProductProgressStageRow;
  exportPaRows: ProductProgressStageRow[];
  isInactive: boolean; // true when PI, regular PA, and all export PA rows are 0% -> 0%
}

export interface StageModalMatrix {
  stage: ProgressStage;
  products: Array<{
    produto: string;
    shortName: string;
    subtitle?: string;
    exportMarket?: ExportMarketCode | null;
    months: ProductMonthBreakdown[];
    metaAnual: number;
  }>;
  monthlyTotals: number[];
  monthlyBaseTotals: number[];
  grandTotalMeta: number;
}

export interface ProductionProgressReport {
  year: string;
  isCurrentSystemYear: boolean;
  refYear: string;
  refMonthIndex: number; // 0..11
  cutoffMonthIndex: number; // 0..11
  cutoffMonthShort: string;
  cutoffMonthFull: string;
  projectedMonthIndex: number; // 0..11 (cutoff + 1, or 11 when cutoff is Dec)
  projectedMonthShort: string;
  projectedMonthFull: string;
  isDecemberClosing: boolean;
  subtitle: string;
  incrementColumnLabel: string;
  projectedColumnLabel: string;
  piGauge: ProgressGaugeSummary;
  paGauge: ProgressGaugeSummary;
  trajectory: TrajectoryMonthPoint[];
  maxChartPct: number;
  productCards: ProductProgressCardItem[];
  modalMatrices: {
    PI: StageModalMatrix;
    PA: StageModalMatrix;
  };
  allProductNames: string[];
}

export interface VerticalSlotInput {
  id: string;
  targetY: number;
  height: number;
}

export interface VerticalSlotResult {
  id: string;
  y: number; // top Y
  centerY: number;
  height: number;
}

export const PROGRESS_SHORT_MONTHS = [
  'Jan',
  'Fev',
  'Mar',
  'Abr',
  'Mai',
  'Jun',
  'Jul',
  'Ago',
  'Set',
  'Out',
  'Nov',
  'Dez',
] as const;

export const PROGRESS_FULL_MONTHS = MONTH_OPTIONS.map((m) => m.label);

export function createEmptyYearProjection(year: string): AnnualProjectionYearStore {
  return {
    year,
    PI: {},
    PA: {},
  };
}

export function createEmptyMonthArray(): Array<number | null> {
  return Array.from({ length: 12 }, () => null);
}

/**
 * Checks whether Detalhes de Plano contains "Reposição" (case-insensitive & accent-tolerant)
 * as specified for current-month revision inside Controle de Avanço.
 */
export function containsReposicaoText(detalhesPlano: string | undefined | null): boolean {
  const norm = normalizeTextNoAccents(detalhesPlano);
  return norm.includes('reposicao');
}

function parsePositiveDoses(raw: string | undefined): number {
  const n = parseFlexibleNumber(raw ?? '');
  if (n === null || !Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n);
}

function toIsoDateStrict(raw: string | undefined): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const br = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  return null;
}

function isCanceledStatus(statusRaw: string | undefined): boolean {
  const norm = normalizeTextNoAccents(statusRaw);
  return norm.includes('cancelad');
}

function isReprovadoStatus(statusRaw: string | undefined): boolean {
  const norm = normalizeTextNoAccents(statusRaw);
  return norm === 'reprovado' || norm.includes('reprovad');
}

function shortenProductDisplay(produto: string): string {
  const trimmed = produto.trim();
  if (!trimmed) return 'Sem produto';
  const exportSpec = PRODUCT_EXPORT_PA_SPECS.find((s) => s.key === trimmed);
  if (exportSpec) return exportSpec.shortName;
  const cleaned = trimmed
    .replace(/^MASTERFIX\s+L\s+/i, '')
    .replace(/\(\s*2\.?000\s*ML\s*\)/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return trimmed;
  return cleaned
    .split(' ')
    .map((w) => (w.length <= 2 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
    .join(' ');
}

export function isProductExportPaKey(name: string): boolean {
  return PRODUCT_EXPORT_PA_KEY_SET.has(name);
}

export function detectProductFamilyFromText(
  text: string | undefined | null,
): ProductFamilyCode | null {
  const norm = normalizeTextNoAccents(text);
  if (!norm) return null;
  if (norm.includes('premier')) return 'PREMIER';
  if (norm.includes('dual force') || norm.includes('dualforce')) return 'DUAL_FORCE';
  return null;
}

export function detectExportMarketFromText(
  text: string | undefined | null,
): ExportMarketCode | null {
  const norm = normalizeTextNoAccents(text);
  if (!norm) return null;
  if (
    /(?:^|[^a-z0-9])py(?:$|[^a-z0-9])/.test(norm) ||
    norm.includes('paraguai') ||
    norm.includes('paraguay')
  ) {
    return 'PY';
  }
  if (
    /(?:^|[^a-z0-9])eu(?:$|[^a-z0-9])/.test(norm) ||
    norm.includes('europa') ||
    norm.includes('europe')
  ) {
    return 'EU';
  }
  return null;
}

export function detectRowProductFamily(row: PlanRow): ProductFamilyCode | null {
  const byName = detectProductFamilyFromText(row.produto);
  if (byName) return byName;
  const skuPi = (row.skuPi ?? '').trim();
  const skuPa = (row.skuPa ?? '').trim();
  if (skuPi === '2000269' || skuPa === '1000613' || skuPa === '1000636' || skuPa === '1000660') {
    return 'PREMIER';
  }
  if (skuPi === '2000268' || skuPa === '1000617' || skuPa === '1000622') {
    return 'DUAL_FORCE';
  }
  return null;
}

export function detectRowExportMarket(
  row: PlanRow,
  products: ProductCatalogEntry[],
): ExportMarketCode | null {
  const resolved = resolveRowMarket(row, products);
  if (resolved === 'Paraguai (PY)') return 'PY';
  if (resolved === 'Europa (EU)') return 'EU';
  return detectExportMarketFromText(row.produto);
}

export function resolveExportPaKeyFromText(text: string | undefined | null): string | null {
  const family = detectProductFamilyFromText(text);
  const market = detectExportMarketFromText(text);
  if (!family || !market) return null;
  const match = PRODUCT_EXPORT_PA_SPECS.find(
    (s) => s.parentFamily === family && s.exportCode === market,
  );
  return match?.key ?? null;
}

export function resolveRowExportPaKey(
  row: PlanRow,
  products: ProductCatalogEntry[],
): string | null {
  const market = detectRowExportMarket(row, products);
  if (!market) return null;
  const family = detectRowProductFamily(row);
  if (!family) return null;
  const match = PRODUCT_EXPORT_PA_SPECS.find(
    (s) => s.parentFamily === family && s.exportCode === market,
  );
  return match?.key ?? null;
}

interface StageExtractedRow {
  row: PlanRow;
  produto: string;
  planned: number;
  realized: number;
  plannedDateIso: string | null;
  realizedDateIso: string | null;
  isReprovado: boolean;
  isReplacement: boolean;
}

function resolveCanonicalFamilyParents(
  rows: PlanRow[],
  products: ProductCatalogEntry[],
): Record<ProductFamilyCode, string> {
  const parents: Record<ProductFamilyCode, string> = {
    PREMIER: 'MASTERFIX L PREMIER (2000 ML)',
    DUAL_FORCE: 'MASTERFIX L DUAL FORCE (2000ML)',
  };

  const candidates: string[] = [];
  for (const entry of products) {
    if (entry.name?.trim()) candidates.push(entry.name.trim());
  }
  for (const row of rows) {
    if (row.produto?.trim()) candidates.push(row.produto.trim());
  }

  for (const fam of ['PREMIER', 'DUAL_FORCE'] as ProductFamilyCode[]) {
    const match = candidates.find(
      (name) =>
        detectProductFamilyFromText(name) === fam &&
        detectExportMarketFromText(name) === null &&
        !LEGACY_GENERIC_EXPORT_KEYS.has(name),
    );
    if (match) parents[fam] = match;
  }

  return parents;
}

function extractStageRows(
  rows: PlanRow[],
  products: ProductCatalogEntry[],
  stage: ProgressStage,
  filters: Pick<DashboardFilters, 'product' | 'market'>,
  canonicalParents: Record<ProductFamilyCode, string>,
): StageExtractedRow[] {
  const filterProd = (filters.product ?? '').trim();
  const filterExportKey = filterProd ? resolveExportPaKeyFromText(filterProd) : null;
  const filterFamily = filterProd && !filterExportKey ? detectProductFamilyFromText(filterProd) : null;

  const filtered = rows.filter((row) => {
    const statusRaw = stage === 'PI' ? row.statusPi : row.statusPa;
    if (isCanceledStatus(statusRaw)) return false;
    if (filterProd) {
      const rowProd = (row.produto ?? '').trim();
      if (filterExportKey) {
        const rowExpKey = resolveRowExportPaKey(row, products);
        if (rowProd !== filterProd && rowExpKey !== filterExportKey) return false;
      } else {
        const matchesExact = rowProd === filterProd;
        const matchesFamilyExport =
          filterFamily !== null &&
          detectRowProductFamily(row) === filterFamily &&
          detectRowExportMarket(row, products) !== null;
        if (!matchesExact && !matchesFamilyExport) return false;
      }
    }
    if (filters.market && resolveRowMarket(row, products) !== filters.market) return false;
    return true;
  });

  const extracted: StageExtractedRow[] = [];

  for (const row of filtered) {
    const rawProduto = (row.produto ?? '').trim() || 'Sem produto';
    const statusRaw = stage === 'PI' ? row.statusPi : row.statusPa;
    const isReprovado = isReprovadoStatus(statusRaw);
    const isReplacement = containsReposicaoText(row.detalhesPlano);

    if (stage === 'PI') {
      const envaseIso = toIsoDateStrict(row.dataEnvasePi);
      const rowFam = detectRowProductFamily(row);
      const piBucketProduto =
        rowFam && detectExportMarketFromText(rawProduto) !== null
          ? canonicalParents[rowFam]
          : rawProduto;

      extracted.push({
        row,
        produto: piBucketProduto,
        planned: parsePositiveDoses(row.planoVolumePiDoses),
        realized: parsePositiveDoses(row.volumeRealizadoPiDoses),
        plannedDateIso: envaseIso,
        realizedDateIso: envaseIso,
        isReprovado,
        isReplacement,
      });
      continue;
    }

    // Stage PA: route Premier PY, Premier EU, and Dual Force PY strictly to their export keys;
    // exclude any PY or EU record from regular PA | FERT to prevent double counting.
    const exportMarket = detectRowExportMarket(row, products);
    let paBucketProduto = rawProduto;
    if (exportMarket !== null) {
      const exportKey = resolveRowExportPaKey(row, products);
      if (!exportKey) {
        // Non-mapped PY/EU row: do not pollute regular PA
        continue;
      }
      paBucketProduto = exportKey;
    }

    extracted.push({
      row,
      produto: paBucketProduto,
      planned: parsePositiveDoses(row.planoVolumePaDoses),
      realized: parsePositiveDoses(row.volumePaDoses),
      plannedDateIso: toIsoDateStrict(row.previsaoLiberacaoPa),
      realizedDateIso: toIsoDateStrict(row.dataRealizadoPa),
      isReprovado,
      isReplacement,
    });
  }

  if (stage !== 'PI') return extracted;

  // Prevent double-counting legacy unlinked duplicate PI batch rows (identical Ordem PI + Lote PI + identical volumes)
  const groups = new Map<string, number[]>();
  for (let i = 0; i < extracted.length; i += 1) {
    const row = extracted[i].row;
    if ((row.mixedOrderGroupId ?? '').trim()) continue;
    const key = getPiBatchGroupKey(row);
    if (!key) continue;
    const list = groups.get(key);
    if (list) list.push(i);
    else groups.set(key, [i]);
  }

  for (const indices of groups.values()) {
    if (indices.length <= 1) continue;

    const nonZeroPlan = indices.filter((idx) => extracted[idx].planned > 0);
    if (nonZeroPlan.length > 1) {
      const firstVal = extracted[nonZeroPlan[0]].planned;
      if (nonZeroPlan.every((idx) => extracted[idx].planned === firstVal)) {
        for (let k = 1; k < nonZeroPlan.length; k += 1) {
          extracted[nonZeroPlan[k]].planned = 0;
        }
      }
    }

    const nonZeroReal = indices.filter((idx) => extracted[idx].realized > 0);
    if (nonZeroReal.length > 1) {
      const firstVal = extracted[nonZeroReal[0]].realized;
      if (nonZeroReal.every((idx) => extracted[idx].realized === firstVal)) {
        for (let k = 1; k < nonZeroReal.length; k += 1) {
          extracted[nonZeroReal[k]].realized = 0;
        }
      }
    }
  }

  return extracted;
}

interface RawMonthlyAccumulator {
  baseRealized: number[];
  basePlanned: number[];
  baseRemaining: number[];
  baseRemainingReposicao: number[];
}

function createRawMonthlyAccumulator(): RawMonthlyAccumulator {
  return {
    baseRealized: new Array<number>(12).fill(0),
    basePlanned: new Array<number>(12).fill(0),
    baseRemaining: new Array<number>(12).fill(0),
    baseRemainingReposicao: new Array<number>(12).fill(0),
  };
}

function aggregateByProductAndMonth(
  items: StageExtractedRow[],
  targetYear: string,
): Map<string, RawMonthlyAccumulator> {
  const map = new Map<string, RawMonthlyAccumulator>();
  const getOrCreate = (produto: string) => {
    let acc = map.get(produto);
    if (!acc) {
      acc = createRawMonthlyAccumulator();
      map.set(produto, acc);
    }
    return acc;
  };

  for (const item of items) {
    // Exclude Reprovado records completely from realized AND remaining/planned progress
    if (item.isReprovado) continue;

    const acc = getOrCreate(item.produto);

    // Realized grouped strictly by stage realized date (dataEnvasePi for PI, dataRealizadoPa for PA)
    if (item.realizedDateIso && item.realizedDateIso.slice(0, 4) === targetYear && item.realized > 0) {
      const mIdx = parseInt(item.realizedDateIso.slice(5, 7), 10) - 1;
      if (mIdx >= 0 && mIdx < 12) {
        acc.baseRealized[mIdx] += item.realized;
      }
    }

    // Planned grouped strictly by stage planned date (dataEnvasePi for PI, previsaoLiberacaoPa for PA)
    if (item.plannedDateIso && item.plannedDateIso.slice(0, 4) === targetYear && item.planned > 0) {
      const mIdx = parseInt(item.plannedDateIso.slice(5, 7), 10) - 1;
      if (mIdx >= 0 && mIdx < 12) {
        acc.basePlanned[mIdx] += item.planned;
        // Volume still to produce: ONLY rows with no volume reported in the realized column,
        // excluding reprovados and NOT deducting impactados
        if (item.realized <= 0) {
          acc.baseRemaining[mIdx] += item.planned;
          if (item.isReplacement) {
            acc.baseRemainingReposicao[mIdx] += item.planned;
          }
        }
      }
    }
  }

  return map;
}

function buildProductMonthBreakdowns(
  raw: RawMonthlyAccumulator,
  manualArr: Array<number | null> | undefined,
  targetYearNum: number,
  refYearNum: number,
  refMonthIndex: number,
): ProductMonthBreakdown[] {
  const result: ProductMonthBreakdown[] = [];

  for (let m = 0; m < 12; m += 1) {
    const baseRealized = raw.baseRealized[m];
    const basePlanned = raw.basePlanned[m];
    const baseRemaining = raw.baseRemaining[m];
    const baseRemainingReposicao = raw.baseRemainingReposicao[m];
    const currentMonthRevised = baseRealized + baseRemaining;

    const rawManual = manualArr?.[m];
    const manualValue =
      typeof rawManual === 'number' && Number.isFinite(rawManual) && rawManual >= 0
        ? Math.round(rawManual)
        : null;

    const isPastMonth =
      targetYearNum < refYearNum || (targetYearNum === refYearNum && m < refMonthIndex);
    const isCurrentMonth = targetYearNum === refYearNum && m === refMonthIndex;

    let effectiveMeta = 0;
    let effectiveSource: ProductMonthBreakdown['effectiveSource'] = 'empty';

    if (manualValue !== null) {
      // Explicit manual override/projection entered in the "Plano / Projeção Anual" modal
      effectiveMeta = manualValue;
      effectiveSource = 'manual';
    } else if (isCurrentMonth) {
      // Current system month automatically revised by crossing realized + remaining unproduced plan
      effectiveMeta = currentMonthRevised;
      effectiveSource = currentMonthRevised > 0 ? 'base_revised' : 'empty';
    } else if (isPastMonth) {
      // Past months without explicit manual budget default to planned (or realized when no plan was recorded)
      if (basePlanned > 0) {
        effectiveMeta = basePlanned;
        effectiveSource = 'base_plan';
      } else if (baseRealized > 0) {
        effectiveMeta = baseRealized;
        effectiveSource = 'base_realized';
      }
    } else {
      // Future months: pull automatically from base if detailed plan exists
      if (basePlanned > 0) {
        effectiveMeta = basePlanned;
        effectiveSource = 'base_plan';
      }
    }

    result.push({
      monthIndex: m,
      monthShort: PROGRESS_SHORT_MONTHS[m],
      monthFull: PROGRESS_FULL_MONTHS[m] ?? PROGRESS_SHORT_MONTHS[m],
      baseRealized,
      basePlanned,
      baseRemaining,
      baseRemainingReposicao,
      currentMonthRevised,
      manualValue,
      effectiveMeta,
      effectiveSource,
    });
  }

  return result;
}

function buildGaugeStatus(
  projectedPct: number,
  expectedPacePct: number,
  metaAnual: number,
): {
  deltaPp: number;
  statusLabel: string;
  statusTone: ProgressGaugeSummary['statusTone'];
} {
  if (metaAnual <= 0) {
    return {
      deltaPp: 0,
      statusLabel: 'Sem meta anual definida',
      statusTone: 'neutral',
    };
  }
  const deltaPp = Math.round((projectedPct - expectedPacePct) * 10) / 10;
  if (Math.abs(deltaPp) <= 1.0) {
    return {
      deltaPp,
      statusLabel: 'No alvo da meta',
      statusTone: 'on_track',
    };
  }
  if (deltaPp > 1.0) {
    return {
      deltaPp,
      statusLabel: `+${deltaPp.toFixed(1).replace('.', ',')} p.p. acima`,
      statusTone: 'ahead',
    };
  }
  return {
    deltaPp,
    statusLabel: `${deltaPp.toFixed(1).replace('.', ',')} p.p. abaixo`,
    statusTone: deltaPp >= -5.0 ? 'behind_warn' : 'behind_alert',
  };
}

/**
 * Formats compact dose values for chart floating badges (e.g. 247.520 -> "247.520", 1.250.000 -> "1,25M").
 */
export function formatCompactDoses(val: number): string {
  const rounded = Math.round(val);
  if (rounded >= 10_000_000) {
    return `${(rounded / 1_000_000).toFixed(2).replace('.', ',')}M`;
  }
  return formatPtBrNumber(rounded);
}

export function formatPctPtBr(val: number): string {
  if (!Number.isFinite(val)) return '0,0%';
  return `${val.toFixed(1).replace('.', ',')}%`;
}

/**
 * Pure anti-overlap vertical layout engine for floating SVG label boxes on the same X column.
 * Guarantees minimum vertical gap between every pair of boxes while keeping all boxes within [minY, maxY].
 */
export function computeNonOverlappingVerticalSlots(
  items: VerticalSlotInput[],
  minY: number,
  maxY: number,
  gap: number = 6,
): VerticalSlotResult[] {
  if (items.length === 0) return [];

  const sorted = [...items].sort((a, b) => a.targetY - b.targetY);
  const placed = sorted.map((item) => ({
    id: item.id,
    height: item.height,
    y: Math.max(minY, Math.min(maxY - item.height, item.targetY - item.height / 2)),
  }));

  // Forward pass: push overlapping boxes downward
  for (let i = 1; i < placed.length; i += 1) {
    const prevBottom = placed[i - 1].y + placed[i - 1].height + gap;
    if (placed[i].y < prevBottom) {
      placed[i].y = prevBottom;
    }
  }

  // Clamp last box to maxY and pull overlapping predecessors upward if needed
  const lastIdx = placed.length - 1;
  if (placed[lastIdx].y + placed[lastIdx].height > maxY) {
    placed[lastIdx].y = Math.max(minY, maxY - placed[lastIdx].height);
    for (let i = lastIdx - 1; i >= 0; i -= 1) {
      const maxAllowedY = placed[i + 1].y - gap - placed[i].height;
      if (placed[i].y > maxAllowedY) {
        placed[i].y = Math.max(minY, maxAllowedY);
      }
    }
  }

  return placed.map((p) => ({
    id: p.id,
    y: p.y,
    centerY: p.y + p.height / 2,
    height: p.height,
  }));
}

/**
 * Main pure engine for the "Controle de Avanço — PI (HALB) & PA (FERT)" board.
 */
export function computeProductionProgressReport(params: {
  rows: PlanRow[];
  products: ProductCatalogEntry[];
  filters: Pick<DashboardFilters, 'year' | 'product' | 'market'>;
  projectionStore: AnnualProjectionYearStore | null;
  cutoffMonthIndex?: number | null;
  referenceDateIso?: string;
}): ProductionProgressReport {
  const {
    rows,
    products,
    filters,
    projectionStore,
    cutoffMonthIndex: cutoffOverride,
    referenceDateIso = getTodayIsoLocal(),
  } = params;

  const [refYear, refMonth] = referenceDateIso.split('-');
  const refYearNum = Number(refYear);
  const refMonthIndex = Math.max(0, Math.min(11, parseInt(refMonth, 10) - 1));

  const year = filters.year || refYear;
  const targetYearNum = Number(year);
  const isCurrentSystemYear = year === refYear;

  const defaultCutoff = isCurrentSystemYear
    ? refMonthIndex
    : targetYearNum < refYearNum
      ? 11
      : 0;
  const cutoffMonthIndex =
    typeof cutoffOverride === 'number' && cutoffOverride >= 0 && cutoffOverride <= 11
      ? cutoffOverride
      : defaultCutoff;

  const isDecemberClosing = cutoffMonthIndex === 11;
  const projectedMonthIndex = isDecemberClosing ? 11 : cutoffMonthIndex + 1;

  const cutoffMonthShort = PROGRESS_SHORT_MONTHS[cutoffMonthIndex];
  const cutoffMonthFull = PROGRESS_FULL_MONTHS[cutoffMonthIndex] ?? cutoffMonthShort;
  const projectedMonthShort = PROGRESS_SHORT_MONTHS[projectedMonthIndex];
  const projectedMonthFull = PROGRESS_FULL_MONTHS[projectedMonthIndex] ?? projectedMonthShort;

  const canonicalParents = resolveCanonicalFamilyParents(rows, products);

  // Extract filtered rows per stage (PI & PA)
  const piExtracted = extractStageRows(rows, products, 'PI', filters, canonicalParents);
  const paExtracted = extractStageRows(rows, products, 'PA', filters, canonicalParents);

  const piByProduct = aggregateByProductAndMonth(piExtracted, year);
  const paByProduct = aggregateByProductAndMonth(paExtracted, year);

  // Unfiltered base aggregates for the Annual Plan / Projection modal
  const unfilteredPiByProd = aggregateByProductAndMonth(
    extractStageRows(rows, products, 'PI', { product: '', market: '' }, canonicalParents),
    year,
  );
  const unfilteredPaByProd = aggregateByProductAndMonth(
    extractStageRows(rows, products, 'PA', { product: '', market: '' }, canonicalParents),
    year,
  );

  // Helper: ignore legacy generic export keys and export-variant product names when listing domestic parent cards
  const isExcludedFromDomesticList = (name: string): boolean => {
    const trimmed = name.trim();
    if (!trimmed) return true;
    if (LEGACY_GENERIC_EXPORT_KEYS.has(trimmed)) return true;
    if (isProductExportPaKey(trimmed)) return true;
    if (detectExportMarketFromText(trimmed) !== null) return true;
    return false;
  };

  // Build canonical domestic product universe respecting active Product filter
  const domesticProductSet = new Set<string>();
  const hasMarketFilter = Boolean(filters.market);
  const filterProd = (filters.product ?? '').trim();
  const filterExportKey = filterProd ? resolveExportPaKeyFromText(filterProd) : null;
  const filterExportSpec = filterExportKey
    ? PRODUCT_EXPORT_PA_SPECS.find((s) => s.key === filterExportKey) ?? null
    : null;

  if (!hasMarketFilter) {
    for (const entry of products) {
      const name = entry.name.trim();
      if (isExcludedFromDomesticList(name)) continue;
      if (filterProd && !filterExportSpec && name !== filterProd) continue;
      if (filterExportSpec && name !== canonicalParents[filterExportSpec.parentFamily]) continue;
      domesticProductSet.add(name);
    }
    if (projectionStore) {
      for (const name of [...Object.keys(projectionStore.PI), ...Object.keys(projectionStore.PA)]) {
        if (isExcludedFromDomesticList(name)) continue;
        if (filterProd && !filterExportSpec && name !== filterProd) continue;
        if (filterExportSpec && name !== canonicalParents[filterExportSpec.parentFamily]) continue;
        domesticProductSet.add(name);
      }
    }
  }
  for (const name of piByProduct.keys()) {
    if (!isExcludedFromDomesticList(name)) domesticProductSet.add(name);
  }
  for (const name of paByProduct.keys()) {
    if (!isExcludedFromDomesticList(name)) domesticProductSet.add(name);
  }

  // Ensure parent card exists if its export PA key has data or manual projection
  for (const spec of PRODUCT_EXPORT_PA_SPECS) {
    const parentName = canonicalParents[spec.parentFamily];
    if (filterExportSpec && filterExportSpec.key !== spec.key) continue;
    if (filterProd && !filterExportSpec && parentName !== filterProd) continue;
    if (paByProduct.has(spec.key) || projectionStore?.PA?.[spec.key]) {
      domesticProductSet.add(parentName);
    }
  }

  if (filterProd && !filterExportSpec && !isExcludedFromDomesticList(filterProd)) {
    domesticProductSet.add(filterProd);
  }
  if (filterExportSpec) {
    domesticProductSet.add(canonicalParents[filterExportSpec.parentFamily]);
  }

  // Domestic product list for modal (PI shows ONLY regular products; PA adds Dual Force PY, Premier PY, Premier EU)
  const domesticModalSet = new Set<string>();
  for (const entry of products) {
    const name = entry.name.trim();
    if (!isExcludedFromDomesticList(name)) domesticModalSet.add(name);
  }
  for (const row of rows) {
    const name = row.produto?.trim() ?? '';
    if (!isExcludedFromDomesticList(name)) domesticModalSet.add(name);
  }
  if (projectionStore) {
    for (const name of [...Object.keys(projectionStore.PI), ...Object.keys(projectionStore.PA)]) {
      if (!isExcludedFromDomesticList(name)) domesticModalSet.add(name.trim());
    }
  }
  const domesticModalProductNames = Array.from(domesticModalSet).sort((a, b) =>
    a.localeCompare(b, 'pt-BR'),
  );
  const allProductNames = [
    ...domesticModalProductNames,
    ...PRODUCT_EXPORT_PA_SPECS.map((s) => s.key),
  ];

  // Build stage breakdowns for each active product
  const buildProductStageMetrics = (
    produto: string,
    stage: ProgressStage,
    byProd: Map<string, RawMonthlyAccumulator>,
    allowManual: boolean = !hasMarketFilter,
  ) => {
    const raw = byProd.get(produto) ?? createRawMonthlyAccumulator();
    const manualArr = allowManual ? projectionStore?.[stage]?.[produto] : undefined;
    const months = buildProductMonthBreakdowns(
      raw,
      manualArr,
      targetYearNum,
      refYearNum,
      refMonthIndex,
    );

    const metaAnual = months.reduce((sum, m) => sum + m.effectiveMeta, 0);

    // Already realized up to cutoffMonthIndex (100% actual realized from database)
    let alreadyRealized = 0;
    for (let m = 0; m <= cutoffMonthIndex; m += 1) {
      alreadyRealized += months[m].baseRealized;
    }

    // Current month remaining (only when cutoffMonthIndex IS the current system month)
    const isCutoffCurrentMonth = isCurrentSystemYear && cutoffMonthIndex === refMonthIndex;
    const cutoffBreakdown = months[cutoffMonthIndex];
    let remainingCurrentMonth = 0;
    let remainingCurrentMonthReposicao = 0;

    if (isCutoffCurrentMonth) {
      if (cutoffBreakdown.manualValue !== null) {
        // User manually simulated current month total: remaining = max(manual - realized, 0)
        remainingCurrentMonth = Math.max(0, cutoffBreakdown.manualValue - cutoffBreakdown.baseRealized);
      } else {
        // Exact rule: unproduced rows in current month (excluding reprovados, not deducting impactados)
        remainingCurrentMonth = cutoffBreakdown.baseRemaining;
        remainingCurrentMonthReposicao = cutoffBreakdown.baseRemainingReposicao;
      }
    }

    // Next month projection (for cutoffMonthIndex < 11)
    let nextMonthProjected = 0;
    if (!isDecemberClosing) {
      const nextB = months[projectedMonthIndex];
      // If next month is in the past (user picked historical cutoff), use its realized or meta
      const isNextPast =
        targetYearNum < refYearNum ||
        (targetYearNum === refYearNum && projectedMonthIndex < refMonthIndex);
      nextMonthProjected = isNextPast
        ? nextB.baseRealized > 0
          ? nextB.baseRealized
          : nextB.effectiveMeta
        : nextB.effectiveMeta;
    }

    const projectedIncrement = remainingCurrentMonth + nextMonthProjected;
    const projectedTotal = alreadyRealized + projectedIncrement;

    let expectedMetaUpToProj = 0;
    for (let m = 0; m <= projectedMonthIndex; m += 1) {
      expectedMetaUpToProj += months[m].effectiveMeta;
    }

    const realizedPct = metaAnual > 0 ? (alreadyRealized / metaAnual) * 100 : 0;
    const projectedPct = metaAnual > 0 ? (projectedTotal / metaAnual) * 100 : 0;
    const expectedPacePct = metaAnual > 0 ? (expectedMetaUpToProj / metaAnual) * 100 : 0;

    return {
      months,
      metaAnual,
      alreadyRealized,
      remainingCurrentMonth,
      remainingCurrentMonthReposicao,
      nextMonthProjected,
      projectedIncrement,
      projectedTotal,
      realizedPct,
      projectedPct,
      expectedPacePct,
    };
  };

  // Aggregate totals across domestic products + product-specific PA export lines (Premier PY, Premier EU, Dual Force PY)
  const totalPiMetaByMonth = new Array<number>(12).fill(0);
  const totalPaMetaByMonth = new Array<number>(12).fill(0);
  const totalPiRealByMonth = new Array<number>(12).fill(0);
  const totalPaRealByMonth = new Array<number>(12).fill(0);

  let piAlreadyRealized = 0;
  let piRemainingCurrent = 0;
  let piRemainingCurrentRep = 0;
  let piNextMonthProj = 0;
  let piMetaAnual = 0;

  let paAlreadyRealized = 0;
  let paRemainingCurrent = 0;
  let paRemainingCurrentRep = 0;
  let paNextMonthProj = 0;
  let paMetaAnual = 0;

  const productCards: ProductProgressCardItem[] = [];
  const attachedExportKeys = new Set<string>();

  for (const produto of Array.from(domesticProductSet)) {
    const allowDomesticManual = !hasMarketFilter && !filterExportSpec;
    const pi = buildProductStageMetrics(produto, 'PI', piByProduct, allowDomesticManual);
    const pa = buildProductStageMetrics(produto, 'PA', paByProduct, allowDomesticManual);

    for (let m = 0; m < 12; m += 1) {
      totalPiMetaByMonth[m] += pi.months[m].effectiveMeta;
      totalPaMetaByMonth[m] += pa.months[m].effectiveMeta;
      totalPiRealByMonth[m] += pi.months[m].baseRealized;
      totalPaRealByMonth[m] += pa.months[m].baseRealized;
    }

    piAlreadyRealized += pi.alreadyRealized;
    piRemainingCurrent += pi.remainingCurrentMonth;
    piRemainingCurrentRep += pi.remainingCurrentMonthReposicao;
    piNextMonthProj += pi.nextMonthProjected;
    piMetaAnual += pi.metaAnual;

    paAlreadyRealized += pa.alreadyRealized;
    paRemainingCurrent += pa.remainingCurrentMonth;
    paRemainingCurrentRep += pa.remainingCurrentMonthReposicao;
    paNextMonthProj += pa.nextMonthProjected;
    paMetaAnual += pa.metaAnual;

    // Attach product-specific PA export rows inside the parent card (Premier -> PY, EU; Dual Force -> PY; Soja -> none)
    const family = detectProductFamilyFromText(produto);
    const exportPaRows: ProductProgressStageRow[] = [];

    if (family && produto === canonicalParents[family]) {
      const specsForFamily = PRODUCT_EXPORT_PA_SPECS.filter((s) => s.parentFamily === family);
      for (const spec of specsForFamily) {
        if (attachedExportKeys.has(spec.key)) continue;
        if (filterExportSpec && filterExportSpec.key !== spec.key) continue;
        const marketMatchesFilter =
          !hasMarketFilter ||
          (spec.exportCode === 'PY' && filters.market === 'Paraguai (PY)') ||
          (spec.exportCode === 'EU' && filters.market === 'Europa (EU)');
        if (!marketMatchesFilter) continue;

        attachedExportKeys.add(spec.key);
        const expPa = buildProductStageMetrics(spec.key, 'PA', paByProduct, !hasMarketFilter);

        for (let m = 0; m < 12; m += 1) {
          totalPaMetaByMonth[m] += expPa.months[m].effectiveMeta;
          totalPaRealByMonth[m] += expPa.months[m].baseRealized;
        }

        paAlreadyRealized += expPa.alreadyRealized;
        paRemainingCurrent += expPa.remainingCurrentMonth;
        paRemainingCurrentRep += expPa.remainingCurrentMonthReposicao;
        paNextMonthProj += expPa.nextMonthProjected;
        paMetaAnual += expPa.metaAnual;

        exportPaRows.push({
          stage: 'PA',
          subLabel: spec.subLabel,
          exportKey: spec.key,
          exportMarket: spec.exportCode,
          alreadyRealized: expPa.alreadyRealized,
          projectedIncrement: expPa.projectedIncrement,
          projectedTotal: expPa.projectedTotal,
          metaAnual: expPa.metaAnual,
          realizedPct: expPa.realizedPct,
          projectedPct: expPa.projectedPct,
          expectedPacePct: expPa.expectedPacePct,
        });
      }
    }

    const hasAnyExportActivity = exportPaRows.some(
      (r) => r.alreadyRealized > 0 || r.projectedIncrement > 0,
    );
    const isInactive =
      pi.alreadyRealized === 0 &&
      pi.projectedIncrement === 0 &&
      pa.alreadyRealized === 0 &&
      pa.projectedIncrement === 0 &&
      !hasAnyExportActivity;

    productCards.push({
      produto,
      shortName: shortenProductDisplay(produto),
      pi: {
        stage: 'PI',
        subLabel: 'HALB',
        exportKey: null,
        exportMarket: null,
        alreadyRealized: pi.alreadyRealized,
        projectedIncrement: pi.projectedIncrement,
        projectedTotal: pi.projectedTotal,
        metaAnual: pi.metaAnual,
        realizedPct: pi.realizedPct,
        projectedPct: pi.projectedPct,
        expectedPacePct: pi.expectedPacePct,
      },
      pa: {
        stage: 'PA',
        subLabel: 'FERT',
        exportKey: null,
        exportMarket: null,
        alreadyRealized: pa.alreadyRealized,
        projectedIncrement: pa.projectedIncrement,
        projectedTotal: pa.projectedTotal,
        metaAnual: pa.metaAnual,
        realizedPct: pa.realizedPct,
        projectedPct: pa.projectedPct,
        expectedPacePct: pa.expectedPacePct,
      },
      exportPaRows,
      isInactive,
    });
  }

  // Sort active products first (highest combined meta/projected volume including PY/EU), inactive 0%->0% at bottom
  productCards.sort((a, b) => {
    if (a.isInactive !== b.isInactive) return a.isInactive ? 1 : -1;
    const exportScoreA = a.exportPaRows.reduce((s, r) => s + r.metaAnual + r.projectedTotal, 0);
    const exportScoreB = b.exportPaRows.reduce((s, r) => s + r.metaAnual + r.projectedTotal, 0);
    const scoreA = a.pi.metaAnual + a.pa.metaAnual + a.pi.projectedTotal + a.pa.projectedTotal + exportScoreA;
    const scoreB = b.pi.metaAnual + b.pa.metaAnual + b.pi.projectedTotal + b.pa.projectedTotal + exportScoreB;
    if (scoreB !== scoreA) return scoreB - scoreA;
    return a.produto.localeCompare(b.produto, 'pt-BR');
  });

  // Compute top gauges (PI & PA)
  const piProjectedIncrement = piRemainingCurrent + piNextMonthProj;
  const piProjectedTotal = piAlreadyRealized + piProjectedIncrement;
  const paProjectedIncrement = paRemainingCurrent + paNextMonthProj;
  const paProjectedTotal = paAlreadyRealized + paProjectedIncrement;

  let piExpectedMetaUpToProj = 0;
  let paExpectedMetaUpToProj = 0;
  for (let m = 0; m <= projectedMonthIndex; m += 1) {
    piExpectedMetaUpToProj += totalPiMetaByMonth[m];
    paExpectedMetaUpToProj += totalPaMetaByMonth[m];
  }

  const piRealizedPct = piMetaAnual > 0 ? (piAlreadyRealized / piMetaAnual) * 100 : 0;
  const piProjectedPct = piMetaAnual > 0 ? (piProjectedTotal / piMetaAnual) * 100 : 0;
  const piExpectedPacePct = piMetaAnual > 0 ? (piExpectedMetaUpToProj / piMetaAnual) * 100 : 0;

  const paRealizedPct = paMetaAnual > 0 ? (paAlreadyRealized / paMetaAnual) * 100 : 0;
  const paProjectedPct = paMetaAnual > 0 ? (paProjectedTotal / paMetaAnual) * 100 : 0;
  const paExpectedPacePct = paMetaAnual > 0 ? (paExpectedMetaUpToProj / paMetaAnual) * 100 : 0;

  const piStatus = buildGaugeStatus(piProjectedPct, piExpectedPacePct, piMetaAnual);
  const paStatus = buildGaugeStatus(paProjectedPct, paExpectedPacePct, paMetaAnual);

  const incrementLabel = isDecemberClosing ? '+ Fech. Dez' : `+ ${projectedMonthShort}`;
  const projectedColumnLabel = isDecemberClosing ? 'Proj. Dez' : `Proj. ${projectedMonthShort}`;

  const piGauge: ProgressGaugeSummary = {
    stage: 'PI',
    title: 'PI (HALB — Intermediário)',
    shortTag: 'PI',
    alreadyRealized: piAlreadyRealized,
    remainingCurrentMonth: piRemainingCurrent,
    remainingCurrentMonthReposicao: piRemainingCurrentRep,
    nextMonthProjected: piNextMonthProj,
    projectedIncrement: piProjectedIncrement,
    projectedTotal: piProjectedTotal,
    metaAnual: piMetaAnual,
    realizedPct: piRealizedPct,
    projectedPct: piProjectedPct,
    expectedPacePct: piExpectedPacePct,
    ...piStatus,
    incrementLabel,
  };

  const paGauge: ProgressGaugeSummary = {
    stage: 'PA',
    title: 'PA (FERT — Acabado)',
    shortTag: 'PA',
    alreadyRealized: paAlreadyRealized,
    remainingCurrentMonth: paRemainingCurrent,
    remainingCurrentMonthReposicao: paRemainingCurrentRep,
    nextMonthProjected: paNextMonthProj,
    projectedIncrement: paProjectedIncrement,
    projectedTotal: paProjectedTotal,
    metaAnual: paMetaAnual,
    realizedPct: paRealizedPct,
    projectedPct: paProjectedPct,
    expectedPacePct: paExpectedPacePct,
    ...paStatus,
    incrementLabel,
  };

  // Build 12-month Annual Trajectory (Jan..Dez) in % and cumulative Volume
  let cumPiReal = 0;
  let cumPaReal = 0;
  let cumPiMeta = 0;
  let cumPaMeta = 0;
  let maxChartPct = 100;

  const trajectory: TrajectoryMonthPoint[] = MONTH_OPTIONS.map((opt, idx) => {
    cumPiReal += totalPiRealByMonth[idx];
    cumPaReal += totalPaRealByMonth[idx];
    cumPiMeta += totalPiMetaByMonth[idx];
    cumPaMeta += totalPaMetaByMonth[idx];

    const showReal = idx <= cutoffMonthIndex;
    const piRealCum = showReal ? cumPiReal : null;
    const paRealCum = showReal ? cumPaReal : null;
    const piRealPctVal = showReal && piMetaAnual > 0 ? (cumPiReal / piMetaAnual) * 100 : showReal ? 0 : null;
    const paRealPctVal = showReal && paMetaAnual > 0 ? (cumPaReal / paMetaAnual) * 100 : showReal ? 0 : null;

    const isProjAnchor = idx === projectedMonthIndex;
    const piProjCum = isProjAnchor ? piProjectedTotal : null;
    const paProjCum = isProjAnchor ? paProjectedTotal : null;
    const piProjPctVal = isProjAnchor ? piProjectedPct : null;
    const paProjPctVal = isProjAnchor ? paProjectedPct : null;

    const piMetaPct = piMetaAnual > 0 ? (cumPiMeta / piMetaAnual) * 100 : 0;
    const paMetaPct = paMetaAnual > 0 ? (cumPaMeta / paMetaAnual) * 100 : 0;

    for (const v of [piRealPctVal, paRealPctVal, piProjPctVal, paProjPctVal, piMetaPct, paMetaPct]) {
      if (v !== null && v > maxChartPct) maxChartPct = v;
    }

    return {
      monthIndex: idx,
      monthValue: opt.value,
      monthShort: PROGRESS_SHORT_MONTHS[idx],
      monthFull: opt.label,
      piRealizedCum: piRealCum,
      piRealizedPct: piRealPctVal,
      piProjectedCum: piProjCum,
      piProjectedPct: piProjPctVal,
      piMetaCum: cumPiMeta,
      piMetaPct,
      paRealizedCum: paRealCum,
      paRealizedPct: paRealPctVal,
      paProjectedCum: paProjCum,
      paProjectedPct: paProjPctVal,
      paMetaCum: cumPaMeta,
      paMetaPct,
    };
  });

  // Round chart ceiling cleanly above maxChartPct (100% baseline, or multiples of 10%)
  const roundedCeiling = maxChartPct <= 100 ? 100 : Math.ceil(maxChartPct / 10) * 10;

  // Build unfiltered modal matrices (PI = domestic products; PA = domestic products + Exportação PY & EU)
  const buildModalMatrix = (
    stage: ProgressStage,
    byProd: Map<string, RawMonthlyAccumulator>,
  ): StageModalMatrix => {
    const monthlyTotals = new Array<number>(12).fill(0);
    const monthlyBaseTotals = new Array<number>(12).fill(0);

    const rowDescriptors: Array<{
      produto: string;
      shortName: string;
      subtitle?: string;
      exportMarket?: ExportMarketCode | null;
    }> = domesticModalProductNames.map((produto) => ({
      produto,
      shortName: shortenProductDisplay(produto),
      subtitle: produto,
      exportMarket: null,
    }));

    if (stage === 'PA') {
      for (const spec of PRODUCT_EXPORT_PA_SPECS) {
        rowDescriptors.push({
          produto: spec.key,
          shortName: spec.shortName,
          subtitle: spec.key,
          exportMarket: spec.exportCode,
        });
      }
    }

    const productRows = rowDescriptors.map((desc) => {
      const raw = byProd.get(desc.produto) ?? createRawMonthlyAccumulator();
      const manualArr = projectionStore?.[stage]?.[desc.produto];
      const months = buildProductMonthBreakdowns(
        raw,
        manualArr,
        targetYearNum,
        refYearNum,
        refMonthIndex,
      );
      let metaAnual = 0;
      for (let m = 0; m < 12; m += 1) {
        metaAnual += months[m].effectiveMeta;
        monthlyTotals[m] += months[m].effectiveMeta;
        monthlyBaseTotals[m] +=
          targetYearNum === refYearNum && m === refMonthIndex
            ? months[m].currentMonthRevised
            : months[m].basePlanned;
      }
      return {
        produto: desc.produto,
        shortName: desc.shortName,
        subtitle: desc.subtitle,
        exportMarket: desc.exportMarket ?? null,
        months,
        metaAnual,
      };
    });

    const grandTotalMeta = monthlyTotals.reduce((s, v) => s + v, 0);
    return {
      stage,
      products: productRows,
      monthlyTotals,
      monthlyBaseTotals,
      grandTotalMeta,
    };
  };

  const subtitle = isDecemberClosing
    ? `Já realizado até ${cutoffMonthFull}/${year} + Fechamento vigente de Dezembro`
    : `Já realizado até ${cutoffMonthFull}/${year} + Fechamento vigente / Projeção para ${projectedMonthFull}`;

  return {
    year,
    isCurrentSystemYear,
    refYear,
    refMonthIndex,
    cutoffMonthIndex,
    cutoffMonthShort,
    cutoffMonthFull,
    projectedMonthIndex,
    projectedMonthShort,
    projectedMonthFull,
    isDecemberClosing,
    subtitle,
    incrementColumnLabel: incrementLabel,
    projectedColumnLabel,
    piGauge,
    paGauge,
    trajectory,
    maxChartPct: roundedCeiling,
    productCards,
    modalMatrices: {
      PI: buildModalMatrix('PI', unfilteredPiByProd),
      PA: buildModalMatrix('PA', unfilteredPaByProd),
    },
    allProductNames,
  };
}
