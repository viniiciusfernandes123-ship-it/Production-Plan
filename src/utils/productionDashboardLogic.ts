import type { PlanRow, ProductCatalogEntry } from '../types/plan';
import { extractDateParts, MONTH_OPTIONS } from './periodFilterLogic';
import {
  computePrevisaoLiberacaoPa,
  computeWeekNumExcel2,
  getPiBatchGroupKey,
  parseFlexibleNumber,
} from './planLogic';
import {
  resolvePiImpactScaleTag,
  shouldDisplayImpactPrimaryInLiters,
  type PiImpactRecord,
  type PiImpactScaleTag,
} from './piImpactLogic';

export type DashboardMode = 'PI' | 'PA';
export type EvolutionGranularity = 'acumulado' | 'diario';
export type ImpactMetricMode = 'liters' | 'occurrences';
export type ReleaseBucketId = 'today' | 'tomorrow' | 'next5';

export interface DashboardFilters {
  year: string; // '' = Todos
  month: string; // '' = Todos | '01'..'12'
  week: string; // '' = Todas
  product: string; // '' = Todos
  market: string; // '' = Todos
}

export const DEFAULT_DASHBOARD_FILTERS: DashboardFilters = {
  year: '',
  month: '',
  week: '',
  product: '',
  market: '',
};

export interface DashboardFilterOptions {
  years: string[];
  months: Array<{ value: string; label: string }>;
  weeks: string[];
  products: string[];
  markets: string[];
}

export interface DashboardKpis {
  planejado: number;
  demanda: number;
  realizado: number;
  volumeAProduzir: number;
  saldoPlanoTotal: number;
  volumeReposicaoTotal: number;
  aderenciaPct: number;
  reprovadosImpactadosDoses: number;
  reprovadosImpactadosLitros: number;
  reprovadosImpactadosSemDosesLitros: number;
  reprovadosDoses: number;
  impactadosDoses: number;
  ocorrenciasCount: number;
  cutoffDateIso: string | null;
  cutoffLabel: string;
  rowCount: number;
}

export interface DailyEvolutionPoint {
  dateIso: string;
  dayNumber: number;
  dayLabel: string;
  shortLabel: string; // 'DD/MM'
  dateDisplay: string; // 'DD/MM/AAAA'
  plannedDaily: number;
  realizedDaily: number;
  planned: number; // Cumulative planned across the current month
  realized: number | null; // Cumulative realized up to lastRealizedIndex; null after
  isFuture: boolean;
}

export interface DailyEvolutionSeries {
  year: string;
  month: string;
  monthLabel: string;
  isCurrentSystemMonth: boolean;
  points: DailyEvolutionPoint[];
  lastRealizedIndex: number;
  lastRealizedDateDisplay: string | null;
  maxValue: number;
  hasAnyData: boolean;
}

export interface AnnualEvolutionPoint {
  monthIndex: number; // 0..11
  monthValue: string; // '01'..'12'
  monthShort: string; // 'Jan'..'Dez'
  monthFull: string;
  plannedMonthly: number;
  realizedMonthly: number;
  plannedCum: number;
  realizedCum: number | null;
}

export interface AnnualEvolutionSeries {
  year: string;
  points: AnnualEvolutionPoint[];
  cutoffMonthIndex: number;
  lastRealizedDateDisplay: string | null;
  maxValue: number;
  hasAnyData: boolean;
}

export interface CumulativeEvolutionPoint {
  dateIso: string;
  shortLabel: string;
  dateDisplay: string;
  plannedDaily: number;
  realizedDaily: number;
  plannedCum: number;
  realizedCum: number | null;
  isFuture: boolean;
}

export interface CumulativeEvolutionSeries {
  periodLabel: string;
  startDateIso: string;
  endDateIso: string;
  points: CumulativeEvolutionPoint[];
  lastRealizedIndex: number;
  maxValue: number;
  hasAnyData: boolean;
}

export interface CalloutBoxSpec {
  x: number;
  y: number;
  centerY: number;
  width: number;
  height: number;
  side: 'right' | 'left';
}

export interface ProductComparisonItem {
  produto: string;
  shortName: string;
  planejado: number;
  realizado: number;
  aderenciaPct: number;
  isOverTarget: boolean;
}

export interface VolumeToProduceItem {
  produto: string;
  shortName: string;
  saldoPlano: number;
  volumeReposicao: number;
  totalAProduzir: number;
}

export interface VolumeToProduceSummary {
  items: VolumeToProduceItem[];
  totalSaldoPlano: number;
  totalReposicao: number;
  totalGeral: number;
}

export interface QualityImpactItem {
  occurrenceKey: string;
  rowIds: string[];
  lotLabel: string;
  produto: string;
  associatedProduct?: string;
  lossCategory: string;
  description: string;
  volumeDoses: number;
  volumeLitros: number;
  bioreactor: string;
  tankCode: string;
  scaleTag: PiImpactScaleTag;
  displayPrimaryInLiters: boolean;
  source: 'plan' | 'pi_impact';
  isContamination: boolean;
  kind: 'reprovado' | 'impactado';
  badgeLabel: 'Reprovado' | 'Impactado';
  dateDisplay: string;
  statusRaw: string;
  isReplacement: boolean;
}

export interface ImpactRankingItem {
  key: string;
  label: string;
  bioreactorFull?: string;
  scaleTag?: PiImpactScaleTag;
  liters: number;
  occurrences: number;
}

export interface PrincipalImpactsSummary {
  lossTypes: ImpactRankingItem[];
  contaminatedTanks: ImpactRankingItem[];
  totalLiters: number;
  totalOccurrences: number;
  allItems: QualityImpactItem[];
}

export interface UpcomingReleaseRow {
  key: string;
  dateIso: string;
  dateDisplay: string;
  produto: string;
  shortName: string;
  volumeDoses: number;
  volumeSh: number;
  bucket: ReleaseBucketId;
}

export interface UpcomingReleaseBucket {
  id: ReleaseBucketId;
  label: string;
  rows: UpcomingReleaseRow[];
}

export interface UpcomingReleasesSummary {
  mode: DashboardMode;
  buckets: UpcomingReleaseBucket[];
  totalDoses: number;
  totalSh: number;
}

export interface DashboardMetrics {
  mode: DashboardMode;
  kpis: DashboardKpis;
  dailyEvolution: DailyEvolutionSeries;
  annualEvolution: AnnualEvolutionSeries;
  cumulativeEvolution: CumulativeEvolutionSeries;
  productComparison: ProductComparisonItem[];
  volumeToProduce: VolumeToProduceSummary;
  principalImpacts: PrincipalImpactsSummary;
  upcomingReleases: UpcomingReleasesSummary;
}

const SHORT_MONTH_LABELS: Record<string, string> = {
  '01': 'Jan',
  '02': 'Fev',
  '03': 'Mar',
  '04': 'Abr',
  '05': 'Mai',
  '06': 'Jun',
  '07': 'Jul',
  '08': 'Ago',
  '09': 'Set',
  '10': 'Out',
  '11': 'Nov',
  '12': 'Dez',
};

const LOWER_MONTH_LABELS: Record<string, string> = {
  '01': 'jan',
  '02': 'fev',
  '03': 'mar',
  '04': 'abr',
  '05': 'mai',
  '06': 'jun',
  '07': 'jul',
  '08': 'ago',
  '09': 'set',
  '10': 'out',
  '11': 'nov',
  '12': 'dez',
};

/**
 * Normalizes text removing accents and converting to lowercase for safe comparisons.
 */
export function normalizeTextNoAccents(value: string | undefined | null): string {
  if (!value) return '';
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Detects whether a PlanRow represents a Reposição strictly from the existing
 * "Detalhes de plano" column (`row.detalhesPlano`).
 * Rules:
 * - Must START with the word "Reposição" / "Reposicao" (ignoring leading spaces,
 *   letter case, and accents).
 * - Does NOT classify as Reposição when the word appears only in the middle of the text.
 */
export function isReplacementRow(row: Pick<PlanRow, 'detalhesPlano'>): boolean {
  const normalized = normalizeTextNoAccents(row.detalhesPlano);
  return /^reposicao(?=$|[^a-z0-9])/i.test(normalized);
}

function parsePositiveDoses(value: string | undefined | null): number {
  const parsed = parseFlexibleNumber(value ?? '');
  if (parsed === null || !Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.round(parsed);
}

function parsePositiveLiters(value: string | undefined | null): number {
  const parsed = parseFlexibleNumber(value ?? '');
  if (parsed === null || !Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.round(parsed * 100) / 100;
}

/**
 * Parses a date string from the spreadsheet (DD/MM/YYYY, YYYY-MM-DD, etc.)
 * into a canonical ISO YYYY-MM-DD string.
 */
export function toIsoDate(value: string | undefined | null): string | null {
  const parts = extractDateParts(value ?? '');
  if (!parts) return null;
  const year = parts.year;
  const month = parts.month;
  const day = parts.day;
  const yNum = Number(year);
  const mNum = Number(month);
  const dNum = Number(day);
  if (
    !Number.isInteger(yNum) ||
    !Number.isInteger(mNum) ||
    !Number.isInteger(dNum) ||
    mNum < 1 ||
    mNum > 12 ||
    dNum < 1 ||
    dNum > 31
  ) {
    return null;
  }
  return `${year}-${month}-${day}`;
}

export function formatIsoToShortDayMonth(iso: string): string {
  const [y, m, d] = iso.split('-');
  if (!y || !m || !d) return iso;
  return `${d} ${LOWER_MONTH_LABELS[m] ?? m}`;
}

export function formatIsoToDdMm(iso: string): string {
  const [y, m, d] = iso.split('-');
  if (!y || !m || !d) return iso;
  return `${d}/${m}`;
}

export function formatIsoToDdMmYyyy(iso: string): string {
  const [y, m, d] = iso.split('-');
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

export function getTodayIsoLocal(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysToIso(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  const ny = dt.getUTCFullYear();
  const nm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const nd = String(dt.getUTCDate()).padStart(2, '0');
  return `${ny}-${nm}-${nd}`;
}

export function getDaysInMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

function getMondayOfIsoWeek(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay(); // 0=Sun, 1=Mon, ..., 6=Sat
  const diffToMon = dow === 0 ? -6 : 1 - dow;
  dt.setUTCDate(dt.getUTCDate() + diffToMon);
  const ny = dt.getUTCFullYear();
  const nm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const nd = String(dt.getUTCDate()).padStart(2, '0');
  return `${ny}-${nm}-${nd}`;
}

function diffDaysIso(startIso: string, endIso: string): number {
  const [sy, sm, sd] = startIso.split('-').map(Number);
  const [ey, em, ed] = endIso.split('-').map(Number);
  const s = Date.UTC(sy, sm - 1, sd);
  const e = Date.UTC(ey, em - 1, ed);
  return Math.round((e - s) / 86_400_000);
}

/**
 * Pure collision-free positioning for Planned & Realized value callout boxes
 * along a vertical guide line in the Evolution chart. Guarantees the two boxes
 * NEVER overlap and always stay within the SVG plot bounds.
 */
export function computeNonOverlappingCalloutBoxes(params: {
  anchorX: number;
  plannedY: number;
  realizedY: number | null;
  plannedValue: number;
  realizedValue: number | null;
  plannedText: string;
  realizedText: string | null;
  plotLeft: number;
  plotRight: number;
  plotTop: number;
  plotBottom: number;
}): {
  planned: CalloutBoxSpec;
  realized: CalloutBoxSpec | null;
} {
  const {
    anchorX,
    plannedY,
    realizedY,
    plannedValue,
    realizedValue,
    plannedText,
    realizedText,
    plotLeft,
    plotRight,
    plotTop,
    plotBottom,
  } = params;

  const height = 22;
  const minGap = 6;
  const minDist = height + minGap;
  const offsetX = 10;

  const planW = Math.max(56, Math.ceil(plannedText.length * 7.2) + 18);
  const realW =
    realizedText !== null ? Math.max(56, Math.ceil(realizedText.length * 7.2) + 18) : 0;
  const maxW = Math.max(planW, realW);

  const side: 'right' | 'left' =
    anchorX + offsetX + maxW <= plotRight - 2 ? 'right' : 'left';

  const planX =
    side === 'right'
      ? anchorX + offsetX
      : Math.max(plotLeft + 2, anchorX - offsetX - planW);
  const realX =
    side === 'right'
      ? anchorX + offsetX
      : Math.max(plotLeft + 2, anchorX - offsetX - realW);

  const minCenterY = plotTop + height / 2 + 16;
  const maxCenterY = Math.max(minCenterY + minDist, plotBottom - height / 2 - 4);
  const clampY = (val: number) => Math.max(minCenterY, Math.min(maxCenterY, val));

  let planCY = clampY(plannedY);

  if (realizedY === null || realizedValue === null || realizedText === null) {
    return {
      planned: {
        x: planX,
        y: planCY - height / 2,
        centerY: planCY,
        width: planW,
        height,
        side,
      },
      realized: null,
    };
  }

  let realCY = clampY(realizedY);

  if (Math.abs(planCY - realCY) < minDist) {
    const planOnTop = plannedValue >= realizedValue;
    const mid = (planCY + realCY) / 2;
    let topCY = mid - minDist / 2;
    let botCY = mid + minDist / 2;

    if (topCY < minCenterY) {
      topCY = minCenterY;
      botCY = Math.min(maxCenterY, topCY + minDist);
    } else if (botCY > maxCenterY) {
      botCY = maxCenterY;
      topCY = Math.max(minCenterY, botCY - minDist);
    }

    if (planOnTop) {
      planCY = topCY;
      realCY = botCY;
    } else {
      realCY = topCY;
      planCY = botCY;
    }
  }

  return {
    planned: {
      x: planX,
      y: planCY - height / 2,
      centerY: planCY,
      width: planW,
      height,
      side,
    },
    realized: {
      x: realX,
      y: realCY - height / 2,
      centerY: realCY,
      width: realW,
      height,
      side,
    },
  };
}

export function formatPtBrNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Math.round(value).toLocaleString('pt-BR');
}

export function formatPtBrLiters(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0 L';
  const rounded = Math.round(value * 100) / 100;
  const hasDecimals = Math.abs(rounded - Math.round(rounded)) > 0.001;
  const formatted = hasDecimals
    ? rounded.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 2 })
    : Math.round(rounded).toLocaleString('pt-BR');
  return `${formatted} L`;
}

export function formatPtBrPercent(value: number, decimals = 2): string {
  if (!Number.isFinite(value)) return `0,${'0'.repeat(decimals)}%`;
  return `${value.toFixed(decimals).replace('.', ',')}%`;
}

export function shortenProductName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return 'Sem produto';
  const stripped = trimmed
    .replace(/^masterfix\s+l\s+/i, '')
    .replace(/\s*\(\s*\d+\s*ml\s*\)\s*$/i, '')
    .replace(/\s+\d+\s*ml\s*$/i, '')
    .trim();
  const base = stripped || trimmed;
  if (base === base.toUpperCase() && /[A-ZÀ-Ý]/.test(base)) {
    return base
      .split(/\s+/)
      .map((word) => {
        if (/^(PY|EU|BR|PI|PA|CQ)$/i.test(word)) return word.toUpperCase();
        return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
      })
      .join(' ');
  }
  return base;
}

/**
 * Extracts a concise tank identifier (e.g. "BIO-12 (5000L)" -> "BIO-12").
 */
export function extractTankCode(bioreactor: string | undefined | null): string {
  const raw = (bioreactor ?? '').trim();
  if (!raw) return '';
  const bioMatch = /\b(BIO[\s-]?\d+)\b/i.exec(raw);
  if (bioMatch) {
    return bioMatch[1].toUpperCase().replace(/\s+/, '-');
  }
  return raw.replace(/\s*\([^)]*\)\s*$/, '').trim() || raw;
}

function normalizeMarketLabel(raw: string): string {
  const norm = normalizeTextNoAccents(raw);
  if (!norm) return 'Nacional (BR)';
  if (norm === 'br' || norm.includes('nacional') || norm.includes('brasil')) {
    return 'Nacional (BR)';
  }
  if (norm === 'py' || norm.includes('paraguai') || norm.includes('paraguay')) {
    return 'Paraguai (PY)';
  }
  if (norm === 'eu' || norm.includes('europa') || norm.includes('europe')) {
    return 'Europa (EU)';
  }
  return raw.trim();
}

/**
 * Resolves the market label for a PlanRow using existing fields & product catalog
 * (no new columns required).
 */
export function resolveRowMarket(row: PlanRow, products: ProductCatalogEntry[]): string {
  if (row.mixedOrderMarket) {
    return normalizeMarketLabel(row.mixedOrderMarket);
  }

  const rowSkuPa = (row.skuPa ?? '').trim();
  const rowSkuPi = (row.skuPi ?? '').trim();
  const rowProdNorm = normalizeTextNoAccents(row.produto);

  if (rowSkuPa) {
    for (const entry of products) {
      if (!entry.skuPaVariants?.length) continue;
      for (const variant of entry.skuPaVariants) {
        if (variant.skuPa.trim() === rowSkuPa && variant.market) {
          return normalizeMarketLabel(variant.market);
        }
      }
    }
  }

  if (rowSkuPi || rowProdNorm) {
    const matchedProduct = products.find(
      (p) =>
        (rowSkuPi && p.skuPi.trim() === rowSkuPi) ||
        (rowProdNorm && normalizeTextNoAccents(p.name) === rowProdNorm),
    );
    if (matchedProduct?.skuPaVariants?.length === 1 && matchedProduct.skuPaVariants[0].market) {
      return normalizeMarketLabel(matchedProduct.skuPaVariants[0].market);
    }
  }

  if (/\bpy\b/i.test(row.produto ?? '')) return 'Paraguai (PY)';
  if (/\beu\b/i.test(row.produto ?? '')) return 'Europa (EU)';

  return 'Nacional (BR)';
}

/**
 * Planned reference date (strict — NEVER substitutes empty dates with another column):
 * - PI: Data de envase (PI) (`dataEnvasePi`)
 * - PA: Previsão de liberação (PA) (`previsaoLiberacaoPa`)
 */
function getPlannedDateRaw(row: PlanRow, mode: DashboardMode): string {
  if (mode === 'PI') {
    return (row.dataEnvasePi ?? '').trim();
  }
  return (row.previsaoLiberacaoPa ?? '').trim();
}

/**
 * Realized reference date (strict — NEVER substitutes empty dates with another column):
 * - PI: Data de envase (PI) (`dataEnvasePi`)
 * - PA: Data Realizado (PA) (`dataRealizadoPa`)
 */
function getRealizedDateRaw(row: PlanRow, mode: DashboardMode): string {
  if (mode === 'PI') {
    return (row.dataEnvasePi ?? '').trim();
  }
  return (row.dataRealizadoPa ?? '').trim();
}

/**
 * Planned reference week (strict — NEVER substitutes empty week with another column):
 * - PI: Semana (PI) (`semanaPi`)
 * - PA: Semana (PA) (`semanaPa`)
 */
function getPlannedWeekRaw(row: PlanRow, mode: DashboardMode): string {
  if (mode === 'PI') {
    return (row.semanaPi ?? '').trim();
  }
  return (row.semanaPa ?? '').trim();
}

/**
 * Realized reference week (strict — NEVER substitutes empty dates):
 * - PI: Semana (PI) (`semanaPi`)
 * - PA: Excel week computed from Data Realizado (PA) (`dataRealizadoPa`), or '' when empty
 */
function getRealizedWeekRaw(row: PlanRow, mode: DashboardMode): string {
  if (mode === 'PI') {
    return (row.semanaPi ?? '').trim();
  }
  const realizedIso = toIsoDate(row.dataRealizadoPa);
  return realizedIso ? computeWeekNumExcel2(realizedIso) : '';
}

function matchesPeriodDate(dateIso: string | null, year: string, month: string): boolean {
  if (!year && !month) return true;
  if (!dateIso) return false;
  if (year && dateIso.slice(0, 4) !== year) return false;
  if (month && dateIso.slice(5, 7) !== month) return false;
  return true;
}

function matchesWeekFilter(
  rowWeek: string,
  filterWeek: string,
  allowNumericMatch: boolean,
): boolean {
  if (!filterWeek) return true;
  if (!rowWeek) return false;
  if (rowWeek === filterWeek) return true;
  if (allowNumericMatch) {
    const a = parseInt(rowWeek.replace(/\D/g, ''), 10);
    const b = parseInt(filterWeek.replace(/\D/g, ''), 10);
    if (!Number.isNaN(a) && !Number.isNaN(b) && a === b) return true;
  }
  return false;
}

function isCanceledForMode(row: PlanRow, mode: DashboardMode): boolean {
  const status = mode === 'PI' ? row.statusPi : row.statusPa;
  return normalizeTextNoAccents(status) === 'envase cancelado';
}

function compareWeekStrings(a: string, b: string): number {
  const numA = parseInt(a.replace(/\D/g, ''), 10);
  const numB = parseInt(b.replace(/\D/g, ''), 10);
  if (!Number.isNaN(numA) && !Number.isNaN(numB) && numA !== numB) {
    return numA - numB;
  }
  return a.localeCompare(b, 'pt-BR', { numeric: true });
}

/**
 * Extracts available dropdown options for Ano, Mês, Semana, Produto, and Mercado
 * strictly from the live PlanRow dataset and ProductCatalog using the mode's exact date columns.
 */
export function getDashboardFilterOptions(
  rows: PlanRow[],
  products: ProductCatalogEntry[],
  mode: DashboardMode,
  piImpacts: PiImpactRecord[] = [],
): DashboardFilterOptions {
  const yearSet = new Set<string>();
  const monthSet = new Set<string>();
  const weekSet = new Set<string>();
  const productSet = new Set<string>();
  const marketSet = new Set<string>();

  for (const row of rows) {
    const plannedParts = extractDateParts(getPlannedDateRaw(row, mode));
    if (plannedParts) {
      yearSet.add(plannedParts.year);
      monthSet.add(plannedParts.month);
    }

    if (mode === 'PA') {
      const realizedParts = extractDateParts(getRealizedDateRaw(row, mode));
      if (realizedParts) {
        yearSet.add(realizedParts.year);
        monthSet.add(realizedParts.month);
      }
    }

    const plannedWeek = getPlannedWeekRaw(row, mode);
    if (plannedWeek) weekSet.add(plannedWeek);

    if (mode === 'PA') {
      const realizedWeek = getRealizedWeekRaw(row, mode);
      if (realizedWeek) weekSet.add(realizedWeek);
    }

    const produto = (row.produto ?? '').trim();
    if (produto) productSet.add(produto);

    marketSet.add(resolveRowMarket(row, products));
  }

  if (mode === 'PI' && piImpacts.length > 0) {
    for (const impact of piImpacts) {
      const dateIso = toIsoDate(impact.dateIso);
      if (dateIso) {
        yearSet.add(dateIso.slice(0, 4));
        monthSet.add(dateIso.slice(5, 7));
        const wk = computeWeekNumExcel2(dateIso);
        if (wk) weekSet.add(wk);
      }
      const prod = (impact.produto ?? '').trim();
      if (prod) productSet.add(prod);
      const assoc = (impact.associatedProduct ?? '').trim();
      if (assoc) productSet.add(assoc);
    }
  }

  const years = Array.from(yearSet).sort((a, b) => b.localeCompare(a));
  const months =
    monthSet.size > 0
      ? MONTH_OPTIONS.filter((m) => monthSet.has(m.value))
      : MONTH_OPTIONS;
  const weeks = Array.from(weekSet).sort(compareWeekStrings);
  const productList = Array.from(productSet).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const markets = Array.from(marketSet).sort((a, b) => a.localeCompare(b, 'pt-BR'));

  return {
    years,
    months,
    weeks,
    products: productList,
    markets,
  };
}

/**
 * Filters rows by Ano, Mês, Semana, Produto, and Mercado for the active mode (PI / PA).
 * In PA mode, a row is kept if its Planned stage (`previsaoLiberacaoPa`) OR Realized stage
 * (`dataRealizadoPa`) matches the active period filter — without ever substituting empty dates.
 */
export function filterDashboardRows(
  rows: PlanRow[],
  products: ProductCatalogEntry[],
  mode: DashboardMode,
  filters: DashboardFilters,
): PlanRow[] {
  return rows.filter((row) => {
    if (filters.product && (row.produto ?? '').trim() !== filters.product) {
      return false;
    }

    if (filters.market && resolveRowMarket(row, products) !== filters.market) {
      return false;
    }

    const plannedDateIso = toIsoDate(getPlannedDateRaw(row, mode));
    const realizedDateIso = toIsoDate(getRealizedDateRaw(row, mode));
    const plannedWeek = getPlannedWeekRaw(row, mode);
    const realizedWeek = getRealizedWeekRaw(row, mode);

    const plannedMatches =
      matchesPeriodDate(plannedDateIso, filters.year, filters.month) &&
      matchesWeekFilter(plannedWeek, filters.week, false);

    if (mode === 'PI') {
      return plannedMatches;
    }

    const realizedMatches =
      matchesPeriodDate(realizedDateIso, filters.year, filters.month) &&
      matchesWeekFilter(realizedWeek, filters.week, true);

    return plannedMatches || realizedMatches;
  });
}

interface ExtractedRowMetrics {
  row: PlanRow;
  produto: string;
  planned: number;
  demand: number;
  realized: number;
  lossDosesRaw: number;
  lossLitersRaw: number;
  isReprovado: boolean;
  isImpactado: boolean;
  isContamination: boolean;
  isReplacement: boolean;
  plannedDateIso: string | null;
  realizedDateIso: string | null;
  plannedWeek: string;
  realizedWeek: string;
  statusRaw: string;
  lossType: string;
  comments: string;
  lotCode: string;
  occurrenceKey: string;
}

function buildOccurrenceKey(row: PlanRow, mode: DashboardMode): string {
  if (mode === 'PI') {
    const groupId = (row.mixedOrderGroupId ?? '').trim();
    if (groupId) return `mixed:${groupId}`;
    const batchKey = getPiBatchGroupKey(row);
    if (batchKey) return `pi:${batchKey}`;
    return `row:${row.id}`;
  }
  const ordemPa = (row.ordemPa ?? '').trim();
  const lotePa = (row.lotePa ?? '').trim();
  if (ordemPa || lotePa) return `pa:${ordemPa}||${lotePa}`;
  return `row:${row.id}`;
}

function extractRowMetrics(row: PlanRow, mode: DashboardMode): ExtractedRowMetrics {
  const produto = (row.produto ?? '').trim() || 'Sem produto';
  const isReplacement = isReplacementRow(row);

  const planned =
    mode === 'PI'
      ? parsePositiveDoses(row.planoVolumePiDoses)
      : parsePositiveDoses(row.planoVolumePaDoses);

  const demand =
    mode === 'PI'
      ? parsePositiveDoses(row.planoDemandaPiDoses)
      : parsePositiveDoses(row.planoDemandaPaDoses);

  const realized =
    mode === 'PI'
      ? parsePositiveDoses(row.volumeRealizadoPiDoses)
      : parsePositiveDoses(row.volumePaDoses);

  const lossDosesRaw =
    mode === 'PI' ? parsePositiveDoses(row.perdaPiDoses) : parsePositiveDoses(row.perdaPaDoses);

  const lossLitersRaw =
    mode === 'PI' ? parsePositiveLiters(row.perdaPiLitros) : parsePositiveLiters(row.perdaPaLitros);

  const statusRaw = (mode === 'PI' ? row.statusPi : row.statusPa ?? '').trim();
  const statusNorm = normalizeTextNoAccents(statusRaw);
  const lossType = (mode === 'PI' ? row.tipoPerdaPi : row.tipoPerdaPa ?? '').trim();
  const comments = (mode === 'PI' ? row.comentariosPi : row.comentariosPa ?? '').trim();
  const detalhesNorm = normalizeTextNoAccents(row.detalhesPlano);
  const commentsNorm = normalizeTextNoAccents(comments);
  const lossTypeNorm = normalizeTextNoAccents(lossType);

  const isReprovado = statusNorm === 'reprovado';
  const isImpactado =
    !isReprovado &&
    (lossDosesRaw > 0 ||
      lossLitersRaw > 0 ||
      lossType.length > 0 ||
      commentsNorm.includes('impact') ||
      detalhesNorm.includes('impact'));

  const isContamination =
    lossTypeNorm.includes('contamin') ||
    commentsNorm.includes('contamin') ||
    detalhesNorm.includes('contamin');

  const plannedDateIso = toIsoDate(getPlannedDateRaw(row, mode));
  const realizedDateIso = toIsoDate(getRealizedDateRaw(row, mode));
  const plannedWeek = getPlannedWeekRaw(row, mode);
  const realizedWeek = getRealizedWeekRaw(row, mode);

  const lotCode =
    mode === 'PI'
      ? (row.lotePi ?? '').trim() || (row.ordemPi ?? '').trim()
      : (row.lotePa ?? '').trim() || (row.ordemPa ?? '').trim() || (row.lotePi ?? '').trim();

  return {
    row,
    produto,
    planned,
    demand,
    realized,
    lossDosesRaw,
    lossLitersRaw,
    isReprovado,
    isImpactado,
    isContamination,
    isReplacement,
    plannedDateIso,
    realizedDateIso,
    plannedWeek,
    realizedWeek,
    statusRaw,
    lossType,
    comments,
    lotCode,
    occurrenceKey: buildOccurrenceKey(row, mode),
  };
}

/**
 * Prevents double-counting PI volumes when non-linked rows (e.g. legacy Excel imports)
 * repeat the exact same physical PI batch (non-empty Ordem PI + Lote PI) with identical
 * full PI planned/realized values. Linked Mixed Orders (`mixedOrderGroupId`) already
 * store distributed shares across their two rows, so their split values are summed intact.
 */
function deduplicateUnlinkedPiBatchVolumes(items: ExtractedRowMetrics[]): ExtractedRowMetrics[] {
  const groups = new Map<string, number[]>();
  for (let i = 0; i < items.length; i += 1) {
    const row = items[i].row;
    if ((row.mixedOrderGroupId ?? '').trim()) continue;
    const ordemPi = (row.ordemPi ?? '').trim();
    const lotePi = (row.lotePi ?? '').trim();
    if (!ordemPi || !lotePi) continue;
    const key = `${ordemPi}||${lotePi}`;
    const list = groups.get(key);
    if (list) list.push(i);
    else groups.set(key, [i]);
  }

  let cloned: ExtractedRowMetrics[] | null = null;
  const ensureCloned = () => {
    if (!cloned) cloned = items.map((it) => ({ ...it }));
    return cloned;
  };

  for (const indices of groups.values()) {
    if (indices.length <= 1) continue;

    const nonZeroPlanned = indices.filter((idx) => items[idx].planned > 0);
    if (nonZeroPlanned.length > 1) {
      const firstVal = items[nonZeroPlanned[0]].planned;
      const allEqual = nonZeroPlanned.every((idx) => items[idx].planned === firstVal);
      if (allEqual) {
        const arr = ensureCloned();
        for (let k = 1; k < nonZeroPlanned.length; k += 1) {
          arr[nonZeroPlanned[k]].planned = 0;
          arr[nonZeroPlanned[k]].demand = 0;
        }
      }
    }

    const nonZeroRealized = indices.filter((idx) => items[idx].realized > 0);
    if (nonZeroRealized.length > 1) {
      const firstVal = items[nonZeroRealized[0]].realized;
      const allEqual = nonZeroRealized.every((idx) => items[idx].realized === firstVal);
      if (allEqual) {
        const arr = ensureCloned();
        for (let k = 1; k < nonZeroRealized.length; k += 1) {
          arr[nonZeroRealized[k]].realized = 0;
        }
      }
    }
  }

  return cloned ?? items;
}

/**
 * Deduplicates numeric loss values recorded across linked rows of the same batch/occurrence:
 * - If all non-zero values are identical across linked rows (copied onto both rows), count ONCE.
 * - Otherwise sum the distinct split portions.
 */
function aggregateDeduplicatedValues(values: number[]): number {
  const nonZero = values.filter((v) => v > 0);
  if (nonZero.length === 0) return 0;
  if (nonZero.length === 1) return nonZero[0];
  const first = nonZero[0];
  const allIdentical = nonZero.every((v) => Math.abs(v - first) < 0.001);
  if (allIdentical) return first;
  return nonZero.reduce((sum, v) => sum + v, 0);
}

function resolveLossCategoryLabel(
  lossTypes: string[],
  isReprovado: boolean,
  isContamination: boolean,
): string {
  const primary = lossTypes.find((t) => t.trim().length > 0)?.trim();
  if (primary) return primary;
  if (isContamination) return 'Contaminação';
  if (isReprovado) return 'Reprovação de qualidade';
  return 'Outros motivos';
}

function getMonthFullName(monthValue: string): string {
  return MONTH_OPTIONS.find((m) => m.value === monthValue)?.label ?? monthValue;
}

/**
 * Computes all KPIs, Daily & Annual Evolution line series, Product Comparison bars,
 * Volume a Produzir (segmented Saldo do Plano + Reposição), Principais Impactos
 * (Tipos de perda & Tanques contaminados by Liters or Occurrences), and
 * Próximas Liberações (Hoje / Amanhã / Demais 5 dias) from live PlanRow state.
 */
export function computeDashboardMetrics(
  rows: PlanRow[],
  products: ProductCatalogEntry[],
  mode: DashboardMode,
  filters: DashboardFilters,
  referenceDateIso: string = getTodayIsoLocal(),
  piImpacts: PiImpactRecord[] = [],
): DashboardMetrics {
  // Base rows filtered by Product, Market, and non-canceled status (mode-aware)
  const productMarketRows = rows.filter((row) => {
    if (isCanceledForMode(row, mode)) return false;
    if (filters.product && (row.produto ?? '').trim() !== filters.product) return false;
    if (filters.market && resolveRowMarket(row, products) !== filters.market) return false;
    return true;
  });

  const rawPmExtracted = productMarketRows.map((row) => extractRowMetrics(row, mode));
  const pmExtracted =
    mode === 'PI' ? deduplicateUnlinkedPiBatchVolumes(rawPmExtracted) : rawPmExtracted;

  const evalStageMatch = (item: ExtractedRowMetrics) => {
    const plannedMatches =
      matchesPeriodDate(item.plannedDateIso, filters.year, filters.month) &&
      matchesWeekFilter(item.plannedWeek, filters.week, false);
    const realizedMatches =
      mode === 'PI'
        ? plannedMatches
        : matchesPeriodDate(item.realizedDateIso, filters.year, filters.month) &&
          matchesWeekFilter(item.realizedWeek, filters.week, true);
    return { plannedMatches, realizedMatches };
  };

  // 1. Deduplicate Reprovados + Impactados occurrences by occurrenceKey
  // Respects active filters using the stage's reference date (dataEnvasePi for PI, previsaoLiberacaoPa for PA)
  const occurrenceGroups = new Map<string, ExtractedRowMetrics[]>();
  for (const item of pmExtracted) {
    if (!item.isReprovado && !item.isImpactado) continue;
    const { plannedMatches } = evalStageMatch(item);
    if (!plannedMatches) continue;
    const list = occurrenceGroups.get(item.occurrenceKey);
    if (list) list.push(item);
    else occurrenceGroups.set(item.occurrenceKey, [item]);
  }

  let totalReprovadosDoses = 0;
  let totalImpactadosDoses = 0;
  let totalImpactsLitros = 0;
  let totalImpactsSemDosesLitros = 0;

  const qualityItems: QualityImpactItem[] = [];
  const lossTypeMap = new Map<string, { label: string; liters: number; occurrences: number }>();
  const tankMap = new Map<
    string,
    {
      label: string;
      bioreactorFull: string;
      scaleTag: PiImpactScaleTag;
      liters: number;
      occurrences: number;
    }
  >();

  const registerLossAndTank = (params: {
    lossCategory: string;
    volumeLitros: number;
    isContamination: boolean;
    tankCode: string;
    bioreactorFull: string;
    scaleTag: PiImpactScaleTag;
  }) => {
    const catKey = normalizeTextNoAccents(params.lossCategory);
    const existingCat = lossTypeMap.get(catKey);
    if (existingCat) {
      existingCat.liters = Math.round((existingCat.liters + params.volumeLitros) * 100) / 100;
      existingCat.occurrences += 1;
    } else {
      lossTypeMap.set(catKey, {
        label: params.lossCategory,
        liters: params.volumeLitros,
        occurrences: 1,
      });
    }

    if (params.isContamination && params.tankCode) {
      const existingTank = tankMap.get(params.tankCode);
      if (existingTank) {
        existingTank.liters = Math.round((existingTank.liters + params.volumeLitros) * 100) / 100;
        existingTank.occurrences += 1;
        if (!existingTank.bioreactorFull && params.bioreactorFull) {
          existingTank.bioreactorFull = params.bioreactorFull;
        }
        if (!existingTank.scaleTag && params.scaleTag) {
          existingTank.scaleTag = params.scaleTag;
        }
      } else {
        tankMap.set(params.tankCode, {
          label: params.tankCode,
          bioreactorFull: params.bioreactorFull || params.tankCode,
          scaleTag: params.scaleTag,
          liters: params.volumeLitros,
          occurrences: 1,
        });
      }
    }
  };

  for (const [occurrenceKey, group] of occurrenceGroups.entries()) {
    const first = group[0];
    const hasReprovado = group.some((g) => g.isReprovado);
    const isContamination = group.some((g) => g.isContamination);

    const explicitLossDoses = aggregateDeduplicatedValues(group.map((g) => g.lossDosesRaw));
    const fallbackDoses = group.reduce(
      (sum, g) => sum + (g.realized > 0 ? g.realized : g.planned),
      0,
    );
    const volumeDoses = explicitLossDoses > 0 ? Math.round(explicitLossDoses) : fallbackDoses;
    const volumeLitros =
      Math.round(aggregateDeduplicatedValues(group.map((g) => g.lossLitersRaw)) * 100) / 100;

    const kind: 'reprovado' | 'impactado' = hasReprovado ? 'reprovado' : 'impactado';
    if (kind === 'reprovado') totalReprovadosDoses += volumeDoses;
    else totalImpactadosDoses += volumeDoses;
    totalImpactsLitros = Math.round((totalImpactsLitros + volumeLitros) * 100) / 100;
    if (mode === 'PI' && volumeDoses <= 0 && volumeLitros > 0) {
      totalImpactsSemDosesLitros = Math.round((totalImpactsSemDosesLitros + volumeLitros) * 100) / 100;
    }

    const allReplacement = group.every((g) => g.isReplacement);

    const lossCategory = resolveLossCategoryLabel(
      group.map((g) => g.lossType),
      hasReprovado,
      isContamination,
    );

    const descParts = Array.from(
      new Set(
        group
          .flatMap((g) => [g.lossType, g.comments, g.row.detalhesPlano])
          .map((s) => (s ?? '').trim())
          .filter(Boolean),
      ),
    );

    const bioreactor = group.map((g) => (g.row.biorreator ?? '').trim()).find(Boolean) ?? '';
    const tankCode = extractTankCode(bioreactor);
    const lotCode = group.map((g) => g.lotCode).find(Boolean) ?? '';
    const plannedDateIso = group.map((g) => g.plannedDateIso).find(Boolean) ?? null;

    const scaleTag: PiImpactScaleTag =
      mode === 'PI'
        ? resolvePiImpactScaleTag({
            biorreator: bioreactor,
            produto: first.produto,
            volumeLitros,
            volumeDoses,
          })
        : null;
    const displayPrimaryInLiters =
      mode === 'PI'
        ? shouldDisplayImpactPrimaryInLiters({
            biorreator: bioreactor,
            produto: first.produto,
            volumeLitros,
            volumeDoses,
          })
        : false;

    qualityItems.push({
      occurrenceKey,
      rowIds: group.map((g) => g.row.id),
      lotLabel: lotCode ? `${lotCode} • ${first.produto}` : first.produto,
      produto: first.produto,
      lossCategory,
      description:
        descParts.join(' • ') ||
        (kind === 'reprovado'
          ? 'Lote reprovado no controle de qualidade'
          : 'Impacto operacional / perda registrada'),
      volumeDoses,
      volumeLitros,
      bioreactor,
      tankCode,
      scaleTag,
      displayPrimaryInLiters,
      source: 'plan',
      isContamination,
      kind,
      badgeLabel: kind === 'reprovado' ? 'Reprovado' : 'Impactado',
      dateDisplay: plannedDateIso ? formatIsoToDdMmYyyy(plannedDateIso) : '—',
      statusRaw: first.statusRaw || (kind === 'reprovado' ? 'Reprovado' : 'Impactado'),
      isReplacement: allReplacement,
    });

    registerLossAndTank({
      lossCategory,
      volumeLitros,
      isContamination,
      tankCode,
      bioreactorFull: bioreactor,
      scaleTag,
    });
  }

  // 1b. Merge standalone PI Impact records (escalas anteriores, Solução de Sacarose, etc.)
  // STRICTLY in PI mode ONLY — never touches Planejado, Realizado, Volume a Produzir, Evolution, or Releases.
  if (mode === 'PI' && piImpacts.length > 0) {
    for (const impact of piImpacts) {
      const dateIso = toIsoDate(impact.dateIso);
      if (!matchesPeriodDate(dateIso, filters.year, filters.month)) continue;
      const impactWeek = dateIso ? computeWeekNumExcel2(dateIso) : '';
      if (!matchesWeekFilter(impactWeek, filters.week, true)) continue;

      const prod = (impact.produto ?? '').trim() || 'Sem produto';
      const assocProd = (impact.associatedProduct ?? '').trim();
      if (filters.product) {
        if (prod !== filters.product && assocProd !== filters.product) continue;
      }

      const volumeLitros =
        typeof impact.volumeLitros === 'number' && Number.isFinite(impact.volumeLitros) && impact.volumeLitros > 0
          ? Math.round(impact.volumeLitros * 100) / 100
          : 0;
      const volumeDoses =
        typeof impact.volumeDoses === 'number' && Number.isFinite(impact.volumeDoses) && impact.volumeDoses > 0
          ? Math.round(impact.volumeDoses)
          : 0;

      if (volumeLitros <= 0 && volumeDoses <= 0) continue;

      const kind: 'reprovado' | 'impactado' = impact.status === 'Reprovado' ? 'reprovado' : 'impactado';
      if (kind === 'reprovado') totalReprovadosDoses += volumeDoses;
      else totalImpactadosDoses += volumeDoses;
      totalImpactsLitros = Math.round((totalImpactsLitros + volumeLitros) * 100) / 100;
      if (volumeDoses <= 0 && volumeLitros > 0) {
        totalImpactsSemDosesLitros = Math.round((totalImpactsSemDosesLitros + volumeLitros) * 100) / 100;
      }

      const lossTypeTrim = (impact.tipoPerda ?? '').trim();
      const commentsTrim = (impact.comentarios ?? '').trim();
      const lossNorm = normalizeTextNoAccents(lossTypeTrim);
      const comNorm = normalizeTextNoAccents(commentsTrim);
      const isContamination = lossNorm.includes('contamin') || comNorm.includes('contamin');

      const lossCategory = resolveLossCategoryLabel(
        lossTypeTrim ? [lossTypeTrim] : [],
        kind === 'reprovado',
        isContamination,
      );

      const bioreactor = (impact.biorreator ?? '').trim();
      const tankCode = extractTankCode(bioreactor);
      const lotCode = (impact.lotePi ?? '').trim() || (impact.ordemPi ?? '').trim();
      const scaleTag = resolvePiImpactScaleTag({
        biorreator: bioreactor,
        produto: prod,
        volumeLitros,
        volumeDoses,
      });
      const displayPrimaryInLiters = shouldDisplayImpactPrimaryInLiters({
        biorreator: bioreactor,
        produto: prod,
        volumeLitros,
        volumeDoses,
      });

      const productDisplay = assocProd ? `${prod} (${assocProd})` : prod;
      const lotLabel = lotCode ? `${lotCode} • ${productDisplay}` : productDisplay;
      const descParts = [lossTypeTrim, commentsTrim].filter(Boolean);

      qualityItems.push({
        occurrenceKey: `pi_impact:${impact.id}`,
        rowIds: [impact.id],
        lotLabel,
        produto: prod,
        associatedProduct: assocProd || undefined,
        lossCategory,
        description:
          descParts.join(' • ') ||
          (kind === 'reprovado'
            ? 'Reprovação registrada em Impactos PI'
            : 'Impacto operacional registrado em Impactos PI'),
        volumeDoses,
        volumeLitros,
        bioreactor,
        tankCode,
        scaleTag,
        displayPrimaryInLiters,
        source: 'pi_impact',
        isContamination,
        kind,
        badgeLabel: kind === 'reprovado' ? 'Reprovado' : 'Impactado',
        dateDisplay: dateIso ? formatIsoToDdMmYyyy(dateIso) : '—',
        statusRaw: impact.status,
        isReplacement: false,
      });

      registerLossAndTank({
        lossCategory,
        volumeLitros,
        isContamination,
        tankCode,
        bioreactorFull: bioreactor,
        scaleTag,
      });
    }
  }

  qualityItems.sort((a, b) => {
    if (b.volumeLitros !== a.volumeLitros) return b.volumeLitros - a.volumeLitros;
    if (b.volumeDoses !== a.volumeDoses) return b.volumeDoses - a.volumeDoses;
    return a.lotLabel.localeCompare(b.lotLabel, 'pt-BR');
  });

  const lossTypes: ImpactRankingItem[] = Array.from(lossTypeMap.entries()).map(([key, v]) => ({
    key,
    label: v.label,
    liters: v.liters,
    occurrences: v.occurrences,
  }));

  const contaminatedTanks: ImpactRankingItem[] = Array.from(tankMap.entries()).map(([key, v]) => ({
    key,
    label: v.label,
    bioreactorFull: v.bioreactorFull,
    scaleTag: v.scaleTag,
    liters: v.liters,
    occurrences: v.occurrences,
  }));

  // 2. Aggregate totals & per-product metrics
  // In PI mode: Planned & Realized both follow Data de envase (PI).
  // In PA mode: Planned follows Previsão de liberação (PA); Realized follows Data Realizado (PA).
  let totalPlanejado = 0;
  let totalDemanda = 0;
  let totalRealizado = 0;
  let latestRealizedIso: string | null = null;
  let matchedRowCount = 0;

  interface ProductBucket {
    produto: string;
    totalPlanned: number;
    totalRealized: number;
    regPlanned: number;
    regRealized: number;
    repPlanned: number;
    repRealized: number;
  }

  const productMap = new Map<string, ProductBucket>();

  for (const item of pmExtracted) {
    const { plannedMatches, realizedMatches } = evalStageMatch(item);
    if (!plannedMatches && !realizedMatches) continue;
    matchedRowCount += 1;

    const effPlanned = plannedMatches ? item.planned : 0;
    const effDemand = plannedMatches ? item.demand : 0;
    const effRealized = realizedMatches ? item.realized : 0;

    totalPlanejado += effPlanned;
    totalDemanda += effDemand;
    totalRealizado += effRealized;

    if (effRealized > 0 && item.realizedDateIso) {
      if (!latestRealizedIso || item.realizedDateIso > latestRealizedIso) {
        latestRealizedIso = item.realizedDateIso;
      }
    }

    if (effPlanned === 0 && effRealized === 0) continue;

    let bucket = productMap.get(item.produto);
    if (!bucket) {
      bucket = {
        produto: item.produto,
        totalPlanned: 0,
        totalRealized: 0,
        regPlanned: 0,
        regRealized: 0,
        repPlanned: 0,
        repRealized: 0,
      };
      productMap.set(item.produto, bucket);
    }

    bucket.totalPlanned += effPlanned;
    bucket.totalRealized += effRealized;

    if (item.isReplacement) {
      bucket.repPlanned += effPlanned;
      bucket.repRealized += effRealized;
    } else {
      bucket.regPlanned += effPlanned;
      bucket.regRealized += effRealized;
    }
  }

  const productComparison: ProductComparisonItem[] = Array.from(productMap.values())
    .filter((b) => b.totalPlanned > 0 || b.totalRealized > 0)
    .map((b) => {
      const aderenciaPct = b.totalPlanned > 0 ? (b.totalRealized / b.totalPlanned) * 100 : 0;
      return {
        produto: b.produto,
        shortName: shortenProductName(b.produto),
        planejado: b.totalPlanned,
        realizado: b.totalRealized,
        aderenciaPct,
        isOverTarget: b.totalPlanned > 0 && b.totalRealized >= b.totalPlanned,
      };
    })
    .sort((a, b) => b.planejado - a.planejado || b.realizado - a.realizado);

  // 3. Volume a Produzir (Regular + Reposição)
  // Exact formulas without subtracting reprovações/impactos again or adding losses to reposição:
  // - Saldo do plano regular = MAX(Planejado regular - Realizado regular, 0)
  // - Saldo de reposição = MAX(Planejado de reposição - Realizado de reposição, 0)
  // - Total a produzir = Saldo do plano regular + Saldo de reposição
  const volumeItems: VolumeToProduceItem[] = [];
  let totalSaldoPlano = 0;
  let totalReposicao = 0;

  for (const b of productMap.values()) {
    const saldoPlano = Math.max(0, b.regPlanned - b.regRealized);
    const volumeReposicao = Math.max(0, b.repPlanned - b.repRealized);
    const totalAProduzir = saldoPlano + volumeReposicao;
    if (totalAProduzir > 0) {
      volumeItems.push({
        produto: b.produto,
        shortName: shortenProductName(b.produto),
        saldoPlano,
        volumeReposicao,
        totalAProduzir,
      });
      totalSaldoPlano += saldoPlano;
      totalReposicao += volumeReposicao;
    }
  }

  volumeItems.sort(
    (a, b) =>
      b.totalAProduzir - a.totalAProduzir ||
      b.volumeReposicao - a.volumeReposicao ||
      a.produto.localeCompare(b.produto, 'pt-BR'),
  );

  const totalVolumeAProduzir = totalSaldoPlano + totalReposicao;

  // 4. Evolution Charts (Daily cumulative for Current System Month + Annual Jan-Dec cumulative)
  const [refYear, refMonth] = referenceDateIso.split('-');

  // Target year for Annual view: selected year filter or current system year
  const annualYear = filters.year || refYear;

  // Annual Jan-Dez cumulative aggregation (strictly using plannedDateIso and realizedDateIso without fallbacks)
  const monthlyPlanned = new Array<number>(12).fill(0);
  const monthlyRealized = new Array<number>(12).fill(0);
  let lastRealizedMonthIdx = -1;
  let lastAnnualRealizedIso: string | null = null;

  for (const item of pmExtracted) {
    if (item.plannedDateIso && item.plannedDateIso.slice(0, 4) === annualYear && item.planned > 0) {
      const mIdx = parseInt(item.plannedDateIso.slice(5, 7), 10) - 1;
      if (mIdx >= 0 && mIdx < 12) monthlyPlanned[mIdx] += item.planned;
    }
    if (item.realizedDateIso && item.realizedDateIso.slice(0, 4) === annualYear && item.realized > 0) {
      const mIdx = parseInt(item.realizedDateIso.slice(5, 7), 10) - 1;
      if (mIdx >= 0 && mIdx < 12) {
        monthlyRealized[mIdx] += item.realized;
        if (mIdx > lastRealizedMonthIdx) lastRealizedMonthIdx = mIdx;
        if (!lastAnnualRealizedIso || item.realizedDateIso > lastAnnualRealizedIso) {
          lastAnnualRealizedIso = item.realizedDateIso;
        }
      }
    }
  }

  // Realized line stops strictly at the last month with actual realized production
  const cutoffMonthIndex = lastRealizedMonthIdx;
  const annualLastRealizedDateDisplay = lastAnnualRealizedIso
    ? `${lastAnnualRealizedIso.slice(8, 10)}/${lastAnnualRealizedIso.slice(5, 7)}/${lastAnnualRealizedIso.slice(0, 4)}`
    : null;

  let cumPlan = 0;
  let cumReal = 0;
  const annualPoints: AnnualEvolutionPoint[] = MONTH_OPTIONS.map((opt, idx) => {
    cumPlan += monthlyPlanned[idx];
    cumReal += monthlyRealized[idx];
    const showRealized = cutoffMonthIndex >= 0 && idx <= cutoffMonthIndex;
    return {
      monthIndex: idx,
      monthValue: opt.value,
      monthShort: SHORT_MONTH_LABELS[opt.value] ?? opt.label.slice(0, 3),
      monthFull: opt.label,
      plannedMonthly: monthlyPlanned[idx],
      realizedMonthly: monthlyRealized[idx],
      plannedCum: cumPlan,
      realizedCum: showRealized ? cumReal : null,
    };
  });

  const annualMax = Math.max(
    ...annualPoints.map((p) => Math.max(p.plannedCum, p.realizedCum ?? 0)),
    0,
  );
  const annualHasData = annualMax > 0;

  // Daily cumulative view: defaults to CURRENT SYSTEM MONTH (from new Date() via referenceDateIso)
  // when Mês = "Todos", and follows explicit Mês / Ano filters when selected by the user.
  const dailyYear = filters.year || refYear;
  const dailyMonth = filters.month || refMonth;
  const isCurrentSystemMonth = dailyYear === refYear && dailyMonth === refMonth;
  const daysCount = getDaysInMonth(Number(dailyYear), Number(dailyMonth));
  const dailyPlanArr = new Array<number>(daysCount).fill(0);
  const dailyRealArr = new Array<number>(daysCount).fill(0);
  const targetYmPrefix = `${dailyYear}-${dailyMonth}-`;

  // Strictly use plannedDateIso for planned and realizedDateIso for realized (never substitute empty dates)
  for (const item of pmExtracted) {
    if (
      item.plannedDateIso &&
      item.plannedDateIso.startsWith(targetYmPrefix) &&
      matchesWeekFilter(item.plannedWeek, filters.week, false) &&
      item.planned > 0
    ) {
      const dayIdx = parseInt(item.plannedDateIso.slice(8, 10), 10) - 1;
      if (dayIdx >= 0 && dayIdx < daysCount) dailyPlanArr[dayIdx] += item.planned;
    }
    if (
      item.realizedDateIso &&
      item.realizedDateIso.startsWith(targetYmPrefix) &&
      matchesWeekFilter(item.realizedWeek, filters.week, mode === 'PA') &&
      item.realized > 0
    ) {
      const dayIdx = parseInt(item.realizedDateIso.slice(8, 10), 10) - 1;
      if (dayIdx >= 0 && dayIdx < daysCount) dailyRealArr[dayIdx] += item.realized;
    }
  }

  let lastDailyRealizedIndex = -1;
  for (let i = 0; i < daysCount; i += 1) {
    if (dailyRealArr[i] > 0) {
      lastDailyRealizedIndex = i;
    }
  }

  let runningDailyPlan = 0;
  let runningDailyReal = 0;
  const dailyPoints: DailyEvolutionPoint[] = [];
  for (let i = 0; i < daysCount; i += 1) {
    const dayNum = i + 1;
    const dayLabel = String(dayNum).padStart(2, '0');
    const dateIso = `${dailyYear}-${dailyMonth}-${dayLabel}`;
    const isFuture = dateIso > referenceDateIso;

    runningDailyPlan += dailyPlanArr[i];
    runningDailyReal += dailyRealArr[i];
    const showRealized = lastDailyRealizedIndex >= 0 && i <= lastDailyRealizedIndex;

    dailyPoints.push({
      dateIso,
      dayNumber: dayNum,
      dayLabel,
      shortLabel: `${dayLabel}/${dailyMonth}`,
      dateDisplay: `${dayLabel}/${dailyMonth}/${dailyYear}`,
      plannedDaily: dailyPlanArr[i],
      realizedDaily: dailyRealArr[i],
      planned: runningDailyPlan,
      realized: showRealized ? runningDailyReal : null,
      isFuture,
    });
  }

  const dailyLastRealizedDateDisplay =
    lastDailyRealizedIndex >= 0 ? dailyPoints[lastDailyRealizedIndex].dateDisplay : null;

  const dailyMax = Math.max(
    ...dailyPoints.map((p) => Math.max(p.planned, p.realized ?? 0)),
    0,
  );
  const dailyHasData = dailyMax > 0;

  // 4b. Day-by-day Cumulative Evolution respecting ALL active filters (Year, Month, Week, Product, Market)
  // Monotonically non-decreasing across the selected period; realized stops strictly at the last day with production.
  const cumPlanByDate = new Map<string, number>();
  const cumRealByDate = new Map<string, number>();

  for (const item of pmExtracted) {
    const { plannedMatches, realizedMatches } = evalStageMatch(item);
    if (plannedMatches && item.plannedDateIso && item.planned > 0) {
      cumPlanByDate.set(
        item.plannedDateIso,
        (cumPlanByDate.get(item.plannedDateIso) ?? 0) + item.planned,
      );
    }
    if (realizedMatches && item.realizedDateIso && item.realized > 0) {
      cumRealByDate.set(
        item.realizedDateIso,
        (cumRealByDate.get(item.realizedDateIso) ?? 0) + item.realized,
      );
    }
  }

  const allCumDates = Array.from(
    new Set<string>([...cumPlanByDate.keys(), ...cumRealByDate.keys()]),
  ).sort();

  let cumStartIso = '';
  let cumEndIso = '';
  let cumPeriodLabel = '';
  const cumPoints: CumulativeEvolutionPoint[] = [];
  let cumLastRealizedIndex = -1;
  let cumMaxValue = 0;

  if (allCumDates.length > 0) {
    const minDataDate = allCumDates[0];
    const maxDataDate = allCumDates[allCumDates.length - 1];

    if (filters.month && !filters.week) {
      const y = filters.year || minDataDate.slice(0, 4);
      const m = filters.month;
      const lastDay = String(getDaysInMonth(Number(y), Number(m))).padStart(2, '0');
      cumStartIso = `${y}-${m}-01`;
      cumEndIso = `${y}-${m}-${lastDay}`;
      cumPeriodLabel = `${getMonthFullName(m)}/${y}`;
    } else if (filters.week) {
      let startCandidate = getMondayOfIsoWeek(minDataDate);
      let endCandidate = addDaysToIso(getMondayOfIsoWeek(maxDataDate), 6);
      if (filters.month) {
        const y = filters.year || minDataDate.slice(0, 4);
        const m = filters.month;
        const mStart = `${y}-${m}-01`;
        const mEnd = `${y}-${m}-${String(getDaysInMonth(Number(y), Number(m))).padStart(2, '0')}`;
        if (startCandidate < mStart) startCandidate = mStart;
        if (endCandidate > mEnd) endCandidate = mEnd;
      }
      if (minDataDate < startCandidate) startCandidate = minDataDate;
      if (maxDataDate > endCandidate) endCandidate = maxDataDate;
      cumStartIso = startCandidate;
      cumEndIso = endCandidate;
      const yrLabel = filters.year || minDataDate.slice(0, 4);
      cumPeriodLabel = filters.month
        ? `Semana ${filters.week} · ${getMonthFullName(filters.month)}/${yrLabel}`
        : `Semana ${filters.week} · ${yrLabel}`;
    } else {
      const startYm = minDataDate.slice(0, 7);
      const endY = Number(maxDataDate.slice(0, 4));
      const endM = Number(maxDataDate.slice(5, 7));
      const endLastDay = String(getDaysInMonth(endY, endM)).padStart(2, '0');

      cumStartIso = `${startYm}-01`;
      cumEndIso = `${maxDataDate.slice(0, 7)}-${endLastDay}`;

      // Guard against extreme multi-year outliers (cap span safely at 1100 days)
      if (diffDaysIso(cumStartIso, cumEndIso) > 1100) {
        cumStartIso = minDataDate;
        cumEndIso = maxDataDate;
      }

      if (filters.year) {
        cumPeriodLabel =
          startYm === maxDataDate.slice(0, 7)
            ? `${getMonthFullName(startYm.slice(5, 7))}/${filters.year}`
            : `Ano ${filters.year}`;
      } else if (startYm === maxDataDate.slice(0, 7)) {
        cumPeriodLabel = `${getMonthFullName(startYm.slice(5, 7))}/${startYm.slice(0, 4)}`;
      } else {
        cumPeriodLabel = `${formatIsoToDdMmYyyy(cumStartIso)} – ${formatIsoToDdMmYyyy(cumEndIso)}`;
      }
    }

    const totalDays = Math.max(0, Math.min(1200, diffDaysIso(cumStartIso, cumEndIso)));
    const rawDaySeries: Array<{
      dateIso: string;
      plannedDaily: number;
      realizedDaily: number;
    }> = [];

    for (let offset = 0; offset <= totalDays; offset += 1) {
      const dateIso = offset === 0 ? cumStartIso : addDaysToIso(cumStartIso, offset);
      const plannedDaily = cumPlanByDate.get(dateIso) ?? 0;
      const realizedDaily = cumRealByDate.get(dateIso) ?? 0;
      if (realizedDaily > 0) {
        cumLastRealizedIndex = offset;
      }
      rawDaySeries.push({ dateIso, plannedDaily, realizedDaily });
    }

    let runningPlan = 0;
    let runningReal = 0;
    for (let i = 0; i < rawDaySeries.length; i += 1) {
      const { dateIso, plannedDaily, realizedDaily } = rawDaySeries[i];
      runningPlan += plannedDaily;
      runningReal += realizedDaily;
      const realizedCum =
        cumLastRealizedIndex >= 0 && i <= cumLastRealizedIndex ? runningReal : null;

      if (runningPlan > cumMaxValue) cumMaxValue = runningPlan;
      if (realizedCum !== null && realizedCum > cumMaxValue) cumMaxValue = realizedCum;

      cumPoints.push({
        dateIso,
        shortLabel: formatIsoToDdMm(dateIso),
        dateDisplay: formatIsoToDdMmYyyy(dateIso),
        plannedDaily,
        realizedDaily,
        plannedCum: runningPlan,
        realizedCum,
        isFuture: dateIso > referenceDateIso,
      });
    }
  } else {
    const fallbackY = filters.year || annualYear || refYear;
    const fallbackM = filters.month || refMonth;
    cumPeriodLabel = filters.month
      ? `${getMonthFullName(fallbackM)}/${fallbackY}`
      : filters.year
        ? `Ano ${filters.year}`
        : `${getMonthFullName(refMonth)}/${refYear}`;
  }

  const cumulativeEvolution: CumulativeEvolutionSeries = {
    periodLabel: cumPeriodLabel,
    startDateIso: cumStartIso,
    endDateIso: cumEndIso,
    points: cumPoints,
    lastRealizedIndex: cumLastRealizedIndex,
    maxValue: Math.max(cumMaxValue, 1),
    hasAnyData: cumMaxValue > 0 && cumPoints.length > 0,
  };

  // 5. Próximas Liberações (rolling 7 consecutive days: today [0], tomorrow [1], next 5 days [2..6])
  const tomorrowIso = addDaysToIso(referenceDateIso, 1);
  const windowEndIso = addDaysToIso(referenceDateIso, 6);

  // Deduplicate PI batches / PA lots before consolidating by (releaseDateIso, produto)
  const releaseBatchMap = new Map<
    string,
    {
      dateIso: string;
      produto: string;
      rows: ExtractedRowMetrics[];
    }
  >();

  for (const item of pmExtracted) {
    const statusNorm = normalizeTextNoAccents(item.statusRaw);
    if (statusNorm === 'reprovado' || statusNorm === 'envase cancelado') continue;
    if (mode === 'PA' && statusNorm === 'finalizado') continue;

    // PI uses existing computePrevisaoLiberacaoPa(row.dataEnvasePi); PA uses previsaoLiberacaoPa directly
    let releaseDateIso: string | null = null;
    if (mode === 'PI') {
      const envaseRaw = (item.row.dataEnvasePi ?? '').trim();
      if (envaseRaw) {
        const computed = computePrevisaoLiberacaoPa(envaseRaw);
        releaseDateIso = computed || null;
      }
    } else {
      releaseDateIso = toIsoDate(item.row.previsaoLiberacaoPa);
    }

    if (!releaseDateIso) continue;
    if (releaseDateIso < referenceDateIso || releaseDateIso > windowEndIso) continue;

    const batchKey = `${releaseDateIso}|${item.occurrenceKey}`;
    const existing = releaseBatchMap.get(batchKey);
    if (existing) {
      existing.rows.push(item);
    } else {
      releaseBatchMap.set(batchKey, {
        dateIso: releaseDateIso,
        produto: item.produto,
        rows: [item],
      });
    }
  }

  // Consolidate by (dateIso, produto)
  const consolidatedReleases = new Map<
    string,
    { dateIso: string; produto: string; volumeDoses: number }
  >();

  for (const batch of releaseBatchMap.values()) {
    let batchVolumeDoses = 0;

    if (mode === 'PI') {
      // Check if rows belong to a linked Mixed Order (where planned/realized are distributed across destinations)
      const isLinkedMixed = batch.rows.some((r) => Boolean((r.row.mixedOrderGroupId ?? '').trim()));
      const rowVolumes = batch.rows.map((r) =>
        r.realized > 0 ? r.realized : r.planned,
      );
      if (isLinkedMixed) {
        // Distributed across export + national: sum gives the exact physical batch volume (or selected market share)
        batchVolumeDoses = rowVolumes.reduce((s, v) => s + v, 0);
      } else {
        // Guard against duplicate non-linked rows of the same PI batch carrying identical volume
        batchVolumeDoses = Math.round(aggregateDeduplicatedValues(rowVolumes));
      }
    } else {
      // PA mode: remaining volume to release (or planned when not yet realized)
      const rowVolumes = batch.rows.map((r) =>
        r.realized > 0 ? Math.max(0, r.planned - r.realized) : r.planned,
      );
      batchVolumeDoses = Math.round(aggregateDeduplicatedValues(rowVolumes));
    }

    if (batchVolumeDoses <= 0) continue;

    const prodKey = `${batch.dateIso}||${batch.produto}`;
    const existing = consolidatedReleases.get(prodKey);
    if (existing) {
      existing.volumeDoses += batchVolumeDoses;
    } else {
      consolidatedReleases.set(prodKey, {
        dateIso: batch.dateIso,
        produto: batch.produto,
        volumeDoses: batchVolumeDoses,
      });
    }
  }

  const todayRows: UpcomingReleaseRow[] = [];
  const tomorrowRows: UpcomingReleaseRow[] = [];
  const next5Rows: UpcomingReleaseRow[] = [];

  const sortedConsolidated = Array.from(consolidatedReleases.values()).sort(
    (a, b) =>
      a.dateIso.localeCompare(b.dateIso) ||
      a.produto.localeCompare(b.produto, 'pt-BR') ||
      b.volumeDoses - a.volumeDoses,
  );

  let releasesTotalDoses = 0;
  for (const entry of sortedConsolidated) {
    const bucket: ReleaseBucketId =
      entry.dateIso === referenceDateIso
        ? 'today'
        : entry.dateIso === tomorrowIso
          ? 'tomorrow'
          : 'next5';

    const row: UpcomingReleaseRow = {
      key: `${entry.dateIso}|${entry.produto}`,
      dateIso: entry.dateIso,
      dateDisplay: formatIsoToDdMm(entry.dateIso),
      produto: entry.produto,
      shortName: shortenProductName(entry.produto),
      volumeDoses: entry.volumeDoses,
      volumeSh: Math.round(entry.volumeDoses / 20),
      bucket,
    };

    releasesTotalDoses += entry.volumeDoses;
    if (bucket === 'today') todayRows.push(row);
    else if (bucket === 'tomorrow') tomorrowRows.push(row);
    else next5Rows.push(row);
  }

  const releasesTotalSh = Math.round(releasesTotalDoses / 20);

  const aderenciaPct = totalPlanejado > 0 ? (totalRealizado / totalPlanejado) * 100 : 0;
  const reprovadosImpactadosDoses = totalReprovadosDoses + totalImpactadosDoses;
  const cutoffDateIso = latestRealizedIso ?? (matchedRowCount > 0 ? referenceDateIso : null);

  return {
    mode,
    kpis: {
      planejado: totalPlanejado,
      demanda: totalDemanda,
      realizado: totalRealizado,
      volumeAProduzir: totalVolumeAProduzir,
      saldoPlanoTotal: totalSaldoPlano,
      volumeReposicaoTotal: totalReposicao,
      aderenciaPct,
      reprovadosImpactadosDoses,
      reprovadosImpactadosLitros: totalImpactsLitros,
      reprovadosImpactadosSemDosesLitros: totalImpactsSemDosesLitros,
      reprovadosDoses: totalReprovadosDoses,
      impactadosDoses: totalImpactadosDoses,
      ocorrenciasCount: qualityItems.length,
      cutoffDateIso,
      cutoffLabel: cutoffDateIso ? formatIsoToShortDayMonth(cutoffDateIso) : '—',
      rowCount: matchedRowCount,
    },
    dailyEvolution: {
      year: dailyYear,
      month: dailyMonth,
      monthLabel: `${getMonthFullName(dailyMonth)}/${dailyYear}`,
      isCurrentSystemMonth,
      points: dailyPoints,
      lastRealizedIndex: lastDailyRealizedIndex,
      lastRealizedDateDisplay: dailyLastRealizedDateDisplay,
      maxValue: Math.max(dailyMax, 1),
      hasAnyData: dailyHasData,
    },
    annualEvolution: {
      year: annualYear,
      points: annualPoints,
      cutoffMonthIndex,
      lastRealizedDateDisplay: annualLastRealizedDateDisplay,
      maxValue: Math.max(annualMax, 1),
      hasAnyData: annualHasData,
    },
    cumulativeEvolution,
    productComparison,
    volumeToProduce: {
      items: volumeItems,
      totalSaldoPlano,
      totalReposicao,
      totalGeral: totalVolumeAProduzir,
    },
    principalImpacts: {
      lossTypes,
      contaminatedTanks,
      totalLiters: totalImpactsLitros,
      totalOccurrences: qualityItems.length,
      allItems: qualityItems,
    },
    upcomingReleases: {
      mode,
      buckets: [
        { id: 'today', label: 'Hoje', rows: todayRows },
        { id: 'tomorrow', label: 'Amanhã', rows: tomorrowRows },
        { id: 'next5', label: 'Demais 5 dias', rows: next5Rows },
      ],
      totalDoses: releasesTotalDoses,
      totalSh: releasesTotalSh,
    },
  };
}
