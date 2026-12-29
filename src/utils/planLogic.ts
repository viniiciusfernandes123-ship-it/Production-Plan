import {
  DEFAULT_MAQUINA_ENVASE,
  DEFAULT_STATUS_PA,
  DEFAULT_STATUS_PI,
  DOSE_TO_SH_CONVERSIONS,
  PLAN_COLUMNS,
  PLAN_COLUMN_KEYS,
  PLAN_COLUMN_MAP,
  PRODUCT_CATALOG,
  STATUS_PA_OPTIONS,
  STATUS_PI_OPTIONS,
  type ColumnFilters,
  type ImportOptions,
  type ImportPreviewItem,
  type ImportPreviewSummary,
  type MatchKeyStrategy,
  type PlanColumnDef,
  type PlanFieldKey,
  type PlanRow,
  type PlanRowFields,
  type ProductCatalogEntry,
  type ProductSkuPaVariant,
  type SortConfig,
} from '../types/plan';
import { getSuggestedImpactVolumeLiters } from './piImpactLogic';

export const EMPTY_FILTER_SENTINEL = '__EMPTY__';

export function generateRowId(prefix = 'row'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
}

export function createEmptyFields(): PlanRowFields {
  const fields = {} as PlanRowFields;
  for (const key of PLAN_COLUMN_KEYS) {
    fields[key] = '';
  }
  return fields;
}

export function stripThousandSeparatorsForStorage(raw: string): string {
  if (!raw) return raw;
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const compact = trimmed.replace(/\s+/g, '');

  // pt-BR with thousand dots and decimal comma, e.g. 2.501,35 or 1.250.000,5 (never 0.500)
  if (/^[-+]?[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(compact)) {
    return compact.replace(/\./g, '');
  }
  // Multi-dot thousand separators with >3 leading digits, e.g. 1234.567.890
  if (/^[-+]?[1-9]\d*(\.\d{3}){2,}$/.test(compact)) {
    return compact.replace(/\./g, '');
  }
  return raw;
}

export function normalizeCellString(value: unknown, key: PlanFieldKey): string {
  if (value === null || value === undefined) return '';
  const col = PLAN_COLUMN_MAP[key];
  let str = String(value);
  // Remove carriage returns from pasted Excel cells
  str = str.replace(/\r/g, '');
  // Guard against raw tab/newline separators leaking into a single cell
  if (col.kind === 'longtext') {
    str = str.replace(/\t+/g, ' ');
  } else {
    str = str.replace(/[\t\n]+/g, ' ');
    if (col.kind === 'code' || col.kind === 'date' || col.kind === 'status' || col.kind === 'number') {
      str = str.trim();
    }
  }
  // Never store pt-BR thousand separator dots in numeric columns (codes keep raw format verbatim)
  if (col.kind === 'number') {
    str = stripThousandSeparatorsForStorage(str);
  }
  if (str.length > col.maxLength) {
    str = str.slice(0, col.maxLength);
  }
  return str;
}

export function createEmptyRow(rowOrder: number, overrides?: Partial<PlanRowFields>, id?: string): PlanRow {
  const fields = createEmptyFields();
  if (overrides) {
    for (const key of PLAN_COLUMN_KEYS) {
      if (overrides[key] !== undefined) {
        fields[key] = normalizeCellString(overrides[key], key);
      }
    }
  }
  const now = Date.now();
  return {
    id: id && /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? id : generateRowId(),
    rowOrder: Math.max(0, Math.min(10000000, Math.round(rowOrder))),
    ...fields,
    createdAtMs: now,
    updatedAtMs: now,
  };
}

/**
 * Cria uma nova linha operacional seguindo a ordem de preenchimento definida:
 * 1. Todos os 37 campos
 * 2. Status PI = Envase programado
 * 3. Status PA = Envase programado
 * 4. Máquina de Envase = Quality
 * 5. Biorreator vazio
 * 6. Aguarda seleção do produto para automatizações de SKU e volume
 */
export function createNewPlanRow(
  rowOrder: number,
  overrides?: Partial<PlanRowFields>,
  id?: string,
): PlanRow {
  return createEmptyRow(
    rowOrder,
    {
      statusPi: DEFAULT_STATUS_PI,
      statusPa: DEFAULT_STATUS_PA,
      maquinaEnvase: DEFAULT_MAQUINA_ENVASE,
      biorreator: '',
      ...overrides,
    },
    id,
  );
}

/**
 * Verifica se um valor preenchido de Status PI ou Status PA está fora da lista oficial
 * (para sinalização visual de revisão sem alterar o dado automaticamente).
 */
export function isNonStandardStatus(key: 'statusPi' | 'statusPa', rawValue: string): boolean {
  const trimmed = rawValue.trim();
  if (!trimmed) return false;
  const list = key === 'statusPi' ? STATUS_PI_OPTIONS : STATUS_PA_OPTIONS;
  return !list.includes(trimmed);
}

export function duplicateRow(source: PlanRow, nextRowOrder: number): PlanRow {
  const fields = createEmptyFields();
  for (const key of PLAN_COLUMN_KEYS) {
    fields[key] = normalizeCellString(source[key], key);
  }
  return createEmptyRow(nextRowOrder, fields);
}

/**
 * Cria uma nova linha de destino para ordem mista a partir de uma linha de origem (mesmo lote PI).
 * Compartilha identificação PI e datas, mantém volumes físicos PI vazios (nunca duplica ou distribui)
 * e permite informar SKU PA, ordem PA, lote PA e volumes PA independentes.
 */
export function createMixedOrderRow(
  source: PlanRow,
  nextRowOrder: number,
  destinationOverrides?: Partial<PlanRowFields>,
): PlanRow {
  const shared: Partial<PlanRowFields> = {
    skuPi: source.skuPi,
    biorreator: source.biorreator,
    produto: source.produto,
    semanaPi: source.semanaPi,
    dataEnvasePi: source.dataEnvasePi,
    ordemPi: source.ordemPi,
    lotePi: source.lotePi,
    maquinaEnvase: source.maquinaEnvase || DEFAULT_MAQUINA_ENVASE,
    statusPi: source.statusPi || DEFAULT_STATUS_PI,
    semanaPa: source.semanaPa,
    previsaoLiberacaoPa: source.previsaoLiberacaoPa,
    statusPa: DEFAULT_STATUS_PA,
    // Nunca duplicar volumes físicos PI ou distribuir volumes PA automaticamente
    planoDemandaPiDoses: '',
    planoDemandaPiSh: '',
    planoVolumePiDoses: '',
    planoVolumePiSache: '',
    volumeRealizadoPiDoses: '',
    shsRealizadosPi: '',
    skuPa: '',
    planoDemandaPaDoses: '',
    planoVolumePaDoses: '',
    dataRealizadoPa: '',
    ordemPa: '',
    lotePa: '',
    volumePaDoses: '',
    volumePaSh: '',
    volumePaL: '',
    detalhesPlano: '',
    perdaPiLitros: '',
    perdaPiDoses: '',
    biorreatorImpactadoPi: '',
    tipoPerdaPi: '',
    comentariosPi: '',
    perdaPaLitros: '',
    perdaPaDoses: '',
    tipoPerdaPa: '',
    comentariosPa: '',
  };

  return createNewPlanRow(nextRowOrder, {
    ...shared,
    ...destinationOverrides,
  });
}

/**
 * Gera chave de vínculo do lote PI para rastreabilidade entre registros de ordem mista.
 * Não substitui o ID interno único da linha.
 */
export function getPiBatchGroupKey(row: Partial<PlanRowFields>): string | null {
  const ordem = (row.ordemPi ?? '').trim();
  const lote = (row.lotePi ?? '').trim();
  if (!ordem && !lote) return null;
  if (ordem && lote) return `${ordem}||${lote}`;
  if (ordem) return `${ordem}||`;
  return `||${lote}`;
}

/**
 * Agrupa linhas relacionadas ao mesmo lote/ordem PI (2 ou mais registros vinculados).
 */
export function buildPiBatchGroups(rows: PlanRow[]): Map<string, PlanRow[]> {
  const buckets = new Map<string, PlanRow[]>();
  for (const row of rows) {
    const key = getPiBatchGroupKey(row);
    if (!key) continue;
    const list = buckets.get(key);
    if (list) {
      list.push(row);
    } else {
      buckets.set(key, [row]);
    }
  }
  const linked = new Map<string, PlanRow[]>();
  for (const [key, group] of buckets.entries()) {
    if (group.length >= 2) {
      linked.set(key, group);
    }
  }
  return linked;
}

export function validateIncomingRowFields(fields: PlanRowFields): string[] {
  const warnings: string[] = [];
  for (const col of PLAN_COLUMNS) {
    const val = (fields[col.key] ?? '').trim();
    if (!val) continue;
    if (col.kind === 'date' && parseValidUtcDateMs(val) === null) {
      warnings.push(`Data inválida em "${col.label}"`);
    } else if (col.kind === 'number' && parseFlexibleNumber(val) === null) {
      warnings.push(`Número inválido em "${col.label}"`);
    } else if (
      (col.key === 'statusPi' || col.key === 'statusPa') &&
      isNonStandardStatus(col.key, val)
    ) {
      warnings.push(`${col.label} fora da lista oficial ("${val}")`);
    }
  }
  return warnings;
}

export function extractFields(row: PlanRow): PlanRowFields {
  const fields = createEmptyFields();
  for (const key of PLAN_COLUMN_KEYS) {
    fields[key] = normalizeCellString(row[key], key);
  }
  return fields;
}

/**
 * Converte string numérica (pt-BR ou internacional) para number sem alterar o texto salvo.
 * Preparado para ordenação numérica e futuras análises da Etapa 2.
 */
export function parseFlexibleNumber(raw: string): number | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/\s+/g, '');
  if (!trimmed) return null;

  // Check for both '.' and ','
  const hasDot = trimmed.includes('.');
  const hasComma = trimmed.includes(',');

  let normalized = trimmed;
  if (hasDot && hasComma) {
    // Whichever appears last is the decimal separator
    if (trimmed.lastIndexOf(',') > trimmed.lastIndexOf('.')) {
      normalized = trimmed.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = trimmed.replace(/,/g, '');
    }
  } else if (hasComma) {
    // e.g. 12,5 or 1.000 already handled; check if multiple commas -> thousands
    const parts = trimmed.split(',');
    if (parts.length > 2) {
      normalized = trimmed.replace(/,/g, '');
    } else if (parts[1].length === 3 && parts[0].length <= 3 && !trimmed.startsWith('0,')) {
      // Could be ambiguous; in pt-BR comma is almost always decimal
      normalized = trimmed.replace(',', '.');
    } else {
      normalized = trimmed.replace(',', '.');
    }
  } else if (hasDot) {
    const parts = trimmed.split('.');
    // In pt-BR, 15.000 or 1.250.000 is thousands separator when every trailing group has length 3
    if (parts.length > 2) {
      normalized = trimmed.replace(/\./g, '');
    } else if (parts[1].length === 3 && parts[0].length >= 1 && !trimmed.startsWith('0.')) {
      normalized = trimmed.replace(/\./g, '');
    }
  }

  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}

interface ParsedDecimal {
  negative: boolean;
  digits: string;
  scale: number;
}

function parseFlexibleDecimal(raw: string): ParsedDecimal | null {
  if (!raw) return null;
  let trimmed = raw.trim().replace(/\s+/g, '');
  if (!trimmed) return null;

  let negative = false;
  if (trimmed.startsWith('-')) {
    negative = true;
    trimmed = trimmed.slice(1);
  } else if (trimmed.startsWith('+')) {
    trimmed = trimmed.slice(1);
  }
  if (!trimmed) return null;

  const hasDot = trimmed.includes('.');
  const hasComma = trimmed.includes(',');

  let normalized = trimmed;
  if (hasDot && hasComma) {
    if (trimmed.lastIndexOf(',') > trimmed.lastIndexOf('.')) {
      normalized = trimmed.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = trimmed.replace(/,/g, '');
    }
  } else if (hasComma) {
    const parts = trimmed.split(',');
    if (parts.length > 2) {
      normalized = trimmed.replace(/,/g, '');
    } else {
      normalized = trimmed.replace(',', '.');
    }
  } else if (hasDot) {
    const parts = trimmed.split('.');
    if (parts.length > 2) {
      normalized = trimmed.replace(/\./g, '');
    } else if (parts[1].length === 3 && parts[0].length >= 1 && !trimmed.startsWith('0.')) {
      normalized = trimmed.replace(/\./g, '');
    }
  }

  if (!/^\d+(\.\d+)?$/.test(normalized)) return null;
  const [intPart, fracPart = ''] = normalized.split('.');
  return {
    negative,
    digits: intPart + fracPart,
    scale: fracPart.length,
  };
}

function canonicalDecimalKey(raw: string): string | null {
  const parsed = parseFlexibleDecimal(raw);
  if (!parsed) return null;
  const rawBig = BigInt(parsed.digits);
  if (rawBig === 0n) return '0';
  let str = rawBig.toString();
  if (parsed.scale > 0) {
    str = str.padStart(parsed.scale + 1, '0');
    const intPart = str.slice(0, str.length - parsed.scale).replace(/^0+/, '') || '0';
    const fracPart = str.slice(str.length - parsed.scale).replace(/0+$/, '');
    return `${parsed.negative ? '-' : ''}${intPart}${fracPart ? `.${fracPart}` : ''}`;
  }
  return `${parsed.negative ? '-' : ''}${str.replace(/^0+/, '') || '0'}`;
}

export function decimalsEqual(a: string, b: string): boolean {
  const ka = canonicalDecimalKey(a);
  const kb = canonicalDecimalKey(b);
  if (ka === null || kb === null) return false;
  return ka === kb;
}

/**
 * Divide exatamente por 20 (1 sachê = 20 doses) sem arredondamento arbitrário.
 * Como 20 = 2² × 5, todo decimal finito dividido por 20 termina exatamente.
 * Retorna '' para vazio ou texto não numérico (nunca preenche zero).
 */
export function divideBy20Exact(raw: string): string {
  const parsed = parseFlexibleDecimal(raw);
  if (!parsed) return '';
  const times5 = BigInt(parsed.digits) * 5n;
  if (times5 === 0n) return '0';
  const newScale = parsed.scale + 2;
  const padded = times5.toString().padStart(newScale + 1, '0');
  const intPart = padded.slice(0, padded.length - newScale).replace(/^0+/, '') || '0';
  const fracPart = padded.slice(padded.length - newScale).replace(/0+$/, '');
  return `${parsed.negative ? '-' : ''}${intPart}${fracPart ? `,${fracPart}` : ''}`;
}

/**
 * Formata valores numéricos apenas para exibição: arredonda para o inteiro mais próximo
 * (half-away-from-zero com BigInt exato) e usa ponto como separador de milhar (ex.: 50.027).
 * Nunca altera o valor armazenado internamente nem retorna zero para vazio/texto inválido.
 */
export function formatIntegerWithThousandDots(raw: string): string {
  const parsed = parseFlexibleDecimal(raw);
  if (!parsed) return raw;

  let intBig: bigint;
  if (parsed.scale === 0) {
    intBig = BigInt(parsed.digits);
  } else {
    const divisor = 10n ** BigInt(parsed.scale);
    const valBig = BigInt(parsed.digits);
    const quotient = valBig / divisor;
    const remainder = valBig % divisor;
    intBig = remainder * 2n >= divisor ? quotient + 1n : quotient;
  }

  if (intBig === 0n) return '0';
  const grouped = intBig.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${parsed.negative ? '-' : ''}${grouped}`;
}

/**
 * Formata valores numéricos em litros (ex.: Perdas PI/PA) preservando até 2 casas decimais
 * com separador de milhar por ponto e decimal por vírgula (ex.: 97,7 -> "97,7", 3847,7 -> "3.847,7", 1155 -> "1.155").
 */
export function formatDecimalWithThousandDots(raw: string): string {
  const parsed = parseFlexibleDecimal(raw);
  if (!parsed) return raw;

  const rawBig = BigInt(parsed.digits);
  if (rawBig === 0n) return '0';

  if (parsed.scale === 0) {
    const grouped = rawBig.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return `${parsed.negative ? '-' : ''}${grouped}`;
  }

  // Round to at most 2 decimal places using exact BigInt arithmetic
  let scaledBig = rawBig;
  let targetScale = parsed.scale;
  if (parsed.scale > 2) {
    const shift = 10n ** BigInt(parsed.scale - 2);
    const q = rawBig / shift;
    const rem = rawBig % shift;
    scaledBig = rem * 2n >= shift ? q + 1n : q;
    targetScale = 2;
  }

  if (scaledBig === 0n) return '0';
  const padded = scaledBig.toString().padStart(targetScale + 1, '0');
  const intStr = padded.slice(0, padded.length - targetScale).replace(/^0+/, '') || '0';
  const fracStr = padded.slice(padded.length - targetScale).replace(/0+$/, '');
  const groupedInt = intStr.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${parsed.negative ? '-' : ''}${groupedInt}${fracStr ? `,${fracStr}` : ''}`;
}

export const DECIMAL_PRESERVING_NUMBER_KEYS: ReadonlySet<PlanFieldKey> = new Set([
  'perdaPiLitros',
  'perdaPaLitros',
]);

/**
 * Formata um valor de célula apenas para exibição conforme o tipo da coluna.
 * Códigos (SKU, Ordem, Lote, Semana) permanecem intactos, sem separadores e com zeros à esquerda.
 */
export function formatCellValueForDisplay(
  value: string,
  col: Pick<PlanColumnDef, 'kind'> & { key?: PlanFieldKey },
): string {
  if (!value) return '';
  if (col.kind === 'date') return formatDateForDisplay(value);
  if (col.kind === 'number') {
    if (col.key && DECIMAL_PRESERVING_NUMBER_KEYS.has(col.key)) {
      return formatDecimalWithThousandDots(value);
    }
    return formatIntegerWithThousandDots(value);
  }
  return value;
}

export function normalizeHeaderName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['"`’´]/g, '')
    .replace(/\s+/g, ' ');
}

const NORMALIZED_LABEL_TO_KEY: Map<string, PlanFieldKey> = new Map([
  ...PLAN_COLUMNS.flatMap((col) => {
    const entries: [string, PlanFieldKey][] = [
      [normalizeHeaderName(col.label), col.key],
      [normalizeHeaderName(col.key), col.key],
    ];
    return entries;
  }),
  ['biorreator / escala impactada', 'biorreatorImpactadoPi'],
  ['biorreator/escala impactada', 'biorreatorImpactadoPi'],
  ['biorreator escala impactada', 'biorreatorImpactadoPi'],
  ['escala impactada', 'biorreatorImpactadoPi'],
  ['biorreator impactado (pi)', 'biorreatorImpactadoPi'],
  ['biorreator impactado pi', 'biorreatorImpactadoPi'],
]);

export function resolveColumnKeyFromHeader(header: string): PlanFieldKey | null {
  const normalized = normalizeHeaderName(header);
  return NORMALIZED_LABEL_TO_KEY.get(normalized) ?? null;
}

export function getDisplayValueForFilter(value: string): string {
  const trimmed = value.trim();
  return trimmed === '' ? EMPTY_FILTER_SENTINEL : value;
}

export function getUniqueColumnValues(rows: PlanRow[], key: PlanFieldKey): { value: string; label: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const val = getDisplayValueForFilter(row[key] ?? '');
    counts.set(val, (counts.get(val) ?? 0) + 1);
  }
  const col = PLAN_COLUMN_MAP[key];
  const items = Array.from(counts.entries()).map(([value, count]) => ({
    value,
    label:
      value === EMPTY_FILTER_SENTINEL
        ? '(Vazio)'
        : formatCellValueForDisplay(value, col),
    count,
  }));
  items.sort((a, b) => {
    if (a.value === EMPTY_FILTER_SENTINEL) return 1;
    if (b.value === EMPTY_FILTER_SENTINEL) return -1;
    return compareCellStrings(a.value, b.value, col);
  });
  return items;
}

export function compareCellStrings(aRaw: string, bRaw: string, col: PlanColumnDef): number {
  const aEmpty = !aRaw || aRaw.trim() === '';
  const bEmpty = !bRaw || bRaw.trim() === '';
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1;
  if (bEmpty) return -1;

  if (col.kind === 'number') {
    const aNum = parseFlexibleNumber(aRaw);
    const bNum = parseFlexibleNumber(bRaw);
    if (aNum !== null && bNum !== null) {
      return aNum - bNum;
    }
  }

  if (col.kind === 'date') {
    // Compare ISO YYYY-MM-DD directly; otherwise fallback to locale
    const aIso = normalizeDateToIso(aRaw);
    const bIso = normalizeDateToIso(bRaw);
    if (aIso && bIso) return aIso.localeCompare(bIso);
  }

  return aRaw.localeCompare(bRaw, 'pt-BR', { numeric: false, sensitivity: 'base' });
}

export function normalizeDateToIso(raw: string): string {
  const s = raw.trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  return '';
}

const MS_PER_DAY = 86_400_000;

function parseValidUtcDateMs(raw: string): number | null {
  const iso = normalizeDateToIso(raw);
  if (!iso) return null;
  const parts = iso.split('-').map(Number);
  if (parts.length !== 3) return null;
  const [year, month, day] = parts;
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const utcMs = Date.UTC(year, month - 1, day);
  const check = new Date(utcMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return utcMs;
}

function formatUtcMsToIso(utcMs: number): string {
  const d = new Date(utcMs);
  const year = String(d.getUTCFullYear()).padStart(4, '0');
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Ajusta datas em sábado ou domingo para a próxima segunda-feira (dias úteis seg–sex).
 */
export function adjustWeekendToMondayUtc(utcMs: number): number {
  const dow = new Date(utcMs).getUTCDay();
  if (dow === 6) return utcMs + 2 * MS_PER_DAY;
  if (dow === 0) return utcMs + 1 * MS_PER_DAY;
  return utcMs;
}

export function adjustWeekendToMondayIso(rawDate: string): string {
  const utcMs = parseValidUtcDateMs(rawDate);
  if (utcMs === null) return '';
  return formatUtcMsToIso(adjustWeekendToMondayUtc(utcMs));
}

/**
 * Equivalente exato à fórmula do Excel =WEEKNUM(data, 2).
 * A semana 1 contém 1º de janeiro e todas as semanas começam na segunda-feira.
 * Retorna '' para vazio ou data inválida.
 */
export function computeWeekNumExcel2(rawDate: string): string {
  const utcMs = parseValidUtcDateMs(rawDate);
  if (utcMs === null) return '';
  const d = new Date(utcMs);
  const jan1 = Date.UTC(d.getUTCFullYear(), 0, 1);
  const jan1Dow = (new Date(jan1).getUTCDay() + 6) % 7; // seg = 0 .. dom = 6
  const dayOfYear = Math.floor((utcMs - jan1) / MS_PER_DAY);
  const weekNum = Math.floor((dayOfYear + jan1Dow) / 7) + 1;
  return String(weekNum);
}

/**
 * Calcula a Previsão de liberação (PA) em duas etapas a partir da Data de envase (PI):
 * 1. Início da análise (interno): +2 dias corridos; se sáb/dom, próxima segunda-feira.
 * 2. Previsão de liberação: +7 dias corridos sobre o início da análise; se sáb/dom, próxima segunda-feira.
 * Retorna ISO YYYY-MM-DD ou '' quando não há data válida.
 */
export function computePrevisaoLiberacaoPa(rawEnvaseDate: string): string {
  const envaseMs = parseValidUtcDateMs(rawEnvaseDate);
  if (envaseMs === null) return '';
  const inicioAnaliseMs = adjustWeekendToMondayUtc(envaseMs + 2 * MS_PER_DAY);
  const previsaoMs = adjustWeekendToMondayUtc(inicioAnaliseMs + 7 * MS_PER_DAY);
  return formatUtcMsToIso(previsaoMs);
}

export function formatDateForDisplay(raw: string): string {
  const iso = normalizeDateToIso(raw);
  if (!iso) return raw;
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export function filterAndSortRows(
  rows: PlanRow[],
  filters: ColumnFilters,
  sort: SortConfig | null,
  globalSearch = '',
): PlanRow[] {
  const searchLower = globalSearch.trim().toLowerCase();
  const activeFilterEntries = Object.entries(filters).filter(([, f]) => {
    if (!f) return false;
    const hasSearch = Boolean(f.search && f.search.trim().length > 0);
    const hasSelected = f.selectedValues !== undefined;
    return hasSearch || hasSelected;
  }) as [PlanFieldKey, NonNullable<ColumnFilters[PlanFieldKey]>][];

  let result = rows.filter((row) => {
    if (searchLower) {
      let matched = false;
      for (const key of PLAN_COLUMN_KEYS) {
        const raw = row[key] ?? '';
        if (!raw) continue;
        const formatted = formatCellValueForDisplay(raw, PLAN_COLUMN_MAP[key]);
        if (raw.toLowerCase().includes(searchLower) || formatted.toLowerCase().includes(searchLower)) {
          matched = true;
          break;
        }
      }
      if (!matched) return false;
    }

    for (const [key, filter] of activeFilterEntries) {
      const cellVal = row[key] ?? '';
      if (filter.search && filter.search.trim()) {
        const q = filter.search.trim().toLowerCase();
        const formatted = formatCellValueForDisplay(cellVal, PLAN_COLUMN_MAP[key]);
        if (!cellVal.toLowerCase().includes(q) && !formatted.toLowerCase().includes(q)) {
          return false;
        }
      }
      if (filter.selectedValues !== undefined) {
        const sentinelVal = getDisplayValueForFilter(cellVal);
        if (!filter.selectedValues.includes(sentinelVal)) {
          return false;
        }
      }
    }

    return true;
  });

  if (sort) {
    const col = PLAN_COLUMN_MAP[sort.key];
    const dir = sort.direction === 'asc' ? 1 : -1;
    result = [...result].sort((a, b) => {
      const aEmpty = !(a[sort.key] ?? '').trim();
      const bEmpty = !(b[sort.key] ?? '').trim();
      // Keep empty cells at the bottom regardless of sort direction
      if (aEmpty && bEmpty) return a.rowOrder - b.rowOrder;
      if (aEmpty) return 1;
      if (bEmpty) return -1;
      const cmp = compareCellStrings(a[sort.key] ?? '', b[sort.key] ?? '', col);
      if (cmp !== 0) return cmp * dir;
      return a.rowOrder - b.rowOrder;
    });
  } else {
    result = [...result].sort((a, b) => a.rowOrder - b.rowOrder);
  }

  return result;
}

export function buildMatchKey(fields: Partial<PlanRowFields>, strategy: MatchKeyStrategy): string | null {
  const norm = (v?: string) => (v ?? '').trim();
  switch (strategy) {
    case 'ordemPi_skuPi_skuPa': {
      const o = norm(fields.ordemPi);
      const sp = norm(fields.skuPi);
      const sa = norm(fields.skuPa);
      if (!o || (!sp && !sa)) return null;
      return `${o}||${sp}||${sa}`;
    }
    case 'ordemPi_lotePi': {
      const o = norm(fields.ordemPi);
      const l = norm(fields.lotePi);
      if (!o || !l) return null;
      return `${o}||${l}`;
    }
    case 'ordemPa_lotePa': {
      const o = norm(fields.ordemPa);
      const l = norm(fields.lotePa);
      if (!o || !l) return null;
      return `${o}||${l}`;
    }
    case 'ordemPi_only': {
      const o = norm(fields.ordemPi);
      return o ? o : null;
    }
    case 'always_new':
    default:
      return null;
  }
}

export function buildImportPreview(
  incomingRows: Partial<PlanRowFields>[],
  existingRows: PlanRow[],
  options: ImportOptions,
  catalog: ProductCatalogEntry[] = PRODUCT_CATALOG,
  actionOverrides?: Record<number, 'create' | 'update' | 'skip'>,
): ImportPreviewSummary {
  const index = new Map<string, PlanRow>();
  if (options.matchStrategy !== 'always_new') {
    for (const row of existingRows) {
      const key = buildMatchKey(row, options.matchStrategy);
      if (key && !index.has(key)) {
        index.set(key, row);
      }
    }
  }

  const seenIncomingKeys = new Set<string>();
  const items: ImportPreviewItem[] = [];
  let toCreate = 0;
  let toUpdate = 0;
  let toSkip = 0;
  let duplicateCount = 0;
  let warningCount = 0;

  incomingRows.forEach((rawIncoming, sourceRowIndex) => {
    const incoming: Partial<PlanRowFields> = {};
    let hasAnyValue = false;

    for (const key of PLAN_COLUMN_KEYS) {
      if (rawIncoming[key] !== undefined) {
        const cleaned = normalizeCellString(rawIncoming[key], key);
        incoming[key] = cleaned;
        if (cleaned.trim() !== '') hasAnyValue = true;
      }
    }

    if (!hasAnyValue) {
      toSkip++;
      items.push({
        action: 'skip',
        defaultAction: 'skip',
        incoming,
        merged: createEmptyFields(),
        changedFields: [],
        sourceRowIndex,
      });
      return;
    }

    const matchKey = buildMatchKey(incoming, options.matchStrategy);
    const isDuplicateInFile = Boolean(matchKey && seenIncomingKeys.has(matchKey));
    if (matchKey) {
      seenIncomingKeys.add(matchKey);
    }

    const existingRow = matchKey ? index.get(matchKey) : undefined;
    const override = actionOverrides?.[sourceRowIndex];

    if (existingRow) {
      const merged = extractFields(existingRow);
      const changedSet = new Set<PlanFieldKey>();

      for (const key of PLAN_COLUMN_KEYS) {
        if (incoming[key] === undefined) continue;
        const incomingVal = incoming[key] ?? '';
        const existingVal = existingRow[key] ?? '';

        // Nunca substituir automaticamente valores preenchidos por vazios
        if (incomingVal === '' && !options.overwriteWithBlanks) {
          continue;
        }
        if (incomingVal !== existingVal) {
          merged[key] = incomingVal;
          changedSet.add(key);
        }
      }

      // Aplicar padrões de produto apenas se os campos estiverem vazios
      if (changedSet.has('produto') && merged.produto) {
        const product = findProductByName(merged.produto, catalog);
        if (product) {
          if (isBlank(merged.skuPi) && !isBlank(product.skuPi)) {
            merged.skuPi = normalizeCellString(product.skuPi, 'skuPi');
            changedSet.add('skuPi');
          }
          if (isBlank(merged.skuPa) && !isBlank(product.skuPaNacional)) {
            merged.skuPa = normalizeCellString(product.skuPaNacional, 'skuPa');
            changedSet.add('skuPa');
          }
          if (isBlank(merged.planoVolumePiDoses) && !isBlank(product.volumePadraoPi)) {
            merged.planoVolumePiDoses = normalizeCellString(product.volumePadraoPi, 'planoVolumePiDoses');
            changedSet.add('planoVolumePiDoses');
          }
        }
      }

      // Aplicar sugestões de volumes planejados apenas em campos vazios (nunca sobrescreve importados/existentes)
      const demPiExplicitBlank =
        options.overwriteWithBlanks && incoming.planoDemandaPiDoses !== undefined && incoming.planoDemandaPiDoses.trim() === '';
      if (!demPiExplicitBlank && isBlank(merged.planoDemandaPiDoses) && !isBlank(merged.planoVolumePiDoses)) {
        merged.planoDemandaPiDoses = normalizeCellString(merged.planoVolumePiDoses, 'planoDemandaPiDoses');
        changedSet.add('planoDemandaPiDoses');
      }
      const demPaExplicitBlank =
        options.overwriteWithBlanks && incoming.planoDemandaPaDoses !== undefined && incoming.planoDemandaPaDoses.trim() === '';
      if (!demPaExplicitBlank && isBlank(merged.planoDemandaPaDoses) && !isBlank(merged.planoDemandaPiDoses)) {
        merged.planoDemandaPaDoses = normalizeCellString(merged.planoDemandaPiDoses, 'planoDemandaPaDoses');
        changedSet.add('planoDemandaPaDoses');
      }
      const volPaExplicitBlank =
        options.overwriteWithBlanks && incoming.planoVolumePaDoses !== undefined && incoming.planoVolumePaDoses.trim() === '';
      if (!volPaExplicitBlank && isBlank(merged.planoVolumePaDoses) && !isBlank(merged.planoVolumePiDoses)) {
        merged.planoVolumePaDoses = normalizeCellString(merged.planoVolumePiDoses, 'planoVolumePaDoses');
        changedSet.add('planoVolumePaDoses');
      }

      // Aplicar conversões ÷ 20 apenas quando o campo destino estiver vazio (preserva valores importados/existentes)
      for (const [srcKey, dstKey] of Object.entries(DOSE_TO_SH_CONVERSIONS) as [PlanFieldKey, PlanFieldKey][]) {
        const dstExplicit = incoming[dstKey] !== undefined && incoming[dstKey]!.trim() !== '';
        if (!dstExplicit && isBlank(merged[dstKey]) && !isBlank(merged[srcKey])) {
          const converted = divideBy20Exact(merged[srcKey]);
          if (converted !== '') {
            merged[dstKey] = normalizeCellString(converted, dstKey);
            changedSet.add(dstKey);
          }
        }
      }

      // Aplicar automações de datas e semanas apenas quando o campo destino estiver vazio (preserva importados/existentes)
      const semPiExplicitBlank = options.overwriteWithBlanks && incoming.semanaPi !== undefined && incoming.semanaPi.trim() === '';
      if (!semPiExplicitBlank && isBlank(merged.semanaPi) && !isBlank(merged.dataEnvasePi)) {
        const semPi = computeWeekNumExcel2(merged.dataEnvasePi);
        if (semPi !== '') {
          merged.semanaPi = normalizeCellString(semPi, 'semanaPi');
          changedSet.add('semanaPi');
        }
      }
      const prevPaExplicitBlank =
        options.overwriteWithBlanks && incoming.previsaoLiberacaoPa !== undefined && incoming.previsaoLiberacaoPa.trim() === '';
      if (!prevPaExplicitBlank && isBlank(merged.previsaoLiberacaoPa) && !isBlank(merged.dataEnvasePi)) {
        const prevPa = computePrevisaoLiberacaoPa(merged.dataEnvasePi);
        if (prevPa !== '') {
          merged.previsaoLiberacaoPa = normalizeCellString(prevPa, 'previsaoLiberacaoPa');
          changedSet.add('previsaoLiberacaoPa');
        }
      }
      const semPaExplicitBlank = options.overwriteWithBlanks && incoming.semanaPa !== undefined && incoming.semanaPa.trim() === '';
      if (!semPaExplicitBlank && isBlank(merged.semanaPa) && !isBlank(merged.previsaoLiberacaoPa)) {
        const semPa = computeWeekNumExcel2(merged.previsaoLiberacaoPa);
        if (semPa !== '') {
          merged.semanaPa = normalizeCellString(semPa, 'semanaPa');
          changedSet.add('semanaPa');
        }
      }

      const changedFields = PLAN_COLUMN_KEYS.filter((k) => changedSet.has(k));
      const validationWarnings = validateIncomingRowFields(merged);
      if (isDuplicateInFile) {
        validationWarnings.push('Possível duplicidade dentro do arquivo importado');
        duplicateCount++;
      }

      const defaultAction: 'create' | 'update' | 'skip' = changedFields.length === 0 ? 'skip' : 'update';
      const finalAction: 'create' | 'update' | 'skip' =
        override === 'create'
          ? 'create'
          : override === 'skip'
            ? 'skip'
            : override === 'update'
              ? changedFields.length === 0
                ? 'skip'
                : 'update'
              : defaultAction;

      if (finalAction === 'create') {
        const newMerged = createEmptyFields();
        for (const key of PLAN_COLUMN_KEYS) {
          newMerged[key] = incoming[key] ?? '';
        }
        applyEmptyDefaultsAndConversions(newMerged, catalog);
        const newChanged = PLAN_COLUMN_KEYS.filter((k) => newMerged[k] !== '');
        const newWarnings = validateIncomingRowFields(newMerged);
        if (isDuplicateInFile) {
          newWarnings.push('Possível duplicidade dentro do arquivo importado');
        }
        if (newWarnings.length > 0) warningCount++;
        toCreate++;
        items.push({
          action: 'create',
          defaultAction,
          existingRowId: existingRow.id,
          matchedKey: matchKey ?? undefined,
          incoming,
          merged: newMerged,
          changedFields: newChanged,
          sourceRowIndex,
          isDuplicateInFile,
          validationWarnings: newWarnings,
        });
      } else if (finalAction === 'update') {
        if (validationWarnings.length > 0) warningCount++;
        toUpdate++;
        items.push({
          action: 'update',
          defaultAction,
          existingRowId: existingRow.id,
          matchedKey: matchKey ?? undefined,
          incoming,
          merged,
          changedFields,
          sourceRowIndex,
          isDuplicateInFile,
          validationWarnings,
        });
      } else {
        if (validationWarnings.length > 0) warningCount++;
        toSkip++;
        items.push({
          action: 'skip',
          defaultAction,
          existingRowId: existingRow.id,
          matchedKey: matchKey ?? undefined,
          incoming,
          merged,
          changedFields: [],
          sourceRowIndex,
          isDuplicateInFile,
          validationWarnings,
        });
      }
    } else {
      const merged = createEmptyFields();
      for (const key of PLAN_COLUMN_KEYS) {
        merged[key] = incoming[key] ?? '';
      }
      applyEmptyDefaultsAndConversions(merged, catalog);
      const changedFields = PLAN_COLUMN_KEYS.filter((k) => merged[k] !== '');
      const validationWarnings = validateIncomingRowFields(merged);
      if (isDuplicateInFile) {
        validationWarnings.push('Possível duplicidade dentro do arquivo importado');
        duplicateCount++;
      }
      if (validationWarnings.length > 0) warningCount++;

      const defaultAction: 'create' | 'update' | 'skip' = 'create';
      const finalAction: 'create' | 'update' | 'skip' = override === 'skip' ? 'skip' : 'create';
      if (finalAction === 'create') {
        toCreate++;
      } else {
        toSkip++;
      }

      items.push({
        action: finalAction,
        defaultAction,
        matchedKey: matchKey ?? undefined,
        incoming,
        merged,
        changedFields,
        sourceRowIndex,
        isDuplicateInFile,
        validationWarnings,
      });
    }
  });

  // Identificar ordens mistas (mesma Ordem PI com diferentes destinos SKU PA / Ordem PA / Lote PA)
  const destinationsByOrdemPi = new Map<string, Set<string>>();
  const recordDestination = (fields: Partial<PlanRowFields>) => {
    const ordem = (fields.ordemPi ?? '').trim();
    if (!ordem) return;
    const dest = `${(fields.skuPa ?? '').trim()}|${(fields.ordemPa ?? '').trim()}|${(fields.lotePa ?? '').trim()}`;
    let set = destinationsByOrdemPi.get(ordem);
    if (!set) {
      set = new Set<string>();
      destinationsByOrdemPi.set(ordem, set);
    }
    set.add(dest);
  };
  for (const row of existingRows) {
    recordDestination(row);
  }
  for (const item of items) {
    if (item.action !== 'skip') {
      recordDestination(item.merged);
    }
  }
  let mixedOrderCount = 0;
  for (const item of items) {
    const ordem = (item.merged.ordemPi ?? '').trim();
    if (ordem && (destinationsByOrdemPi.get(ordem)?.size ?? 0) >= 2) {
      item.isMixedOrder = true;
      mixedOrderCount++;
    }
  }

  return {
    items,
    toCreate,
    toUpdate,
    toSkip,
    duplicateCount,
    mixedOrderCount,
    warningCount,
  };
}

/**
 * Parser TSV/CSV tolerante a aspas multi-linha (padrão Excel ao copiar e colar).
 */
export function parseDelimitedMatrix(text: string, delimiter = '\t'): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;
  const input = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const next = input[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
    } else {
      if (ch === '"' && currentField === '') {
        inQuotes = true;
      } else if (ch === delimiter) {
        currentRow.push(currentField);
        currentField = '';
      } else if (ch === '\n') {
        currentRow.push(currentField);
        rows.push(currentRow);
        currentRow = [];
        currentField = '';
      } else {
        currentField += ch;
      }
    }
  }

  if (currentField !== '' || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  // Drop trailing single empty row caused by final newline
  while (rows.length > 0 && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === '') {
    rows.pop();
  }

  return rows;
}

/**
 * Mapeia uma matriz de strings colada do Excel para objetos parciais de PlanRowFields.
 * Detecta automaticamente se a primeira linha é cabeçalho.
 */
export function mapMatrixToIncomingRows(
  matrix: string[][],
  startColIndex = 0,
): { rows: Partial<PlanRowFields>[]; detectedHeader: boolean } {
  if (matrix.length === 0) return { rows: [], detectedHeader: false };

  const firstRow = matrix[0];
  let matchedHeaders = 0;
  const headerKeys: (PlanFieldKey | null)[] = firstRow.map((cell) => {
    const key = resolveColumnKeyFromHeader(cell);
    if (key) matchedHeaders++;
    return key;
  });

  const detectedHeader = matchedHeaders >= 3 || (firstRow.length <= 4 && matchedHeaders === firstRow.length && matchedHeaders > 0);
  const dataRows = detectedHeader ? matrix.slice(1) : matrix;

  const rows: Partial<PlanRowFields>[] = dataRows.map((rawCells) => {
    const obj: Partial<PlanRowFields> = {};
    if (detectedHeader) {
      rawCells.forEach((cellVal, idx) => {
        const key = headerKeys[idx];
        if (key) {
          obj[key] = normalizeCellString(cellVal, key);
        }
      });
    } else {
      const positionalCols =
        startColIndex === 0 && rawCells.length === PLAN_COLUMNS.length - 1
          ? PLAN_COLUMNS.filter((c) => c.key !== 'biorreatorImpactadoPi')
          : PLAN_COLUMNS;
      rawCells.forEach((cellVal, idx) => {
        const col = positionalCols[startColIndex + idx];
        if (col) {
          obj[col.key] = normalizeCellString(cellVal, col.key);
        }
      });
    }
    return obj;
  });

  return { rows, detectedHeader };
}

export function formatRowsToTsv(rows: PlanRow[], includeHeader = true): string {
  const escapeTsv = (val: string) => {
    if (val.includes('\t') || val.includes('\n') || val.includes('"')) {
      return `"${val.replace(/"/g, '""')}"`;
    }
    return val;
  };
  const lines: string[] = [];
  if (includeHeader) {
    lines.push(PLAN_COLUMNS.map((c) => escapeTsv(c.label)).join('\t'));
  }
  for (const row of rows) {
    lines.push(PLAN_COLUMNS.map((c) => escapeTsv(row[c.key] ?? '')).join('\t'));
  }
  return lines.join('\n');
}

export function countActiveColumnFilters(filters: ColumnFilters): number {
  let count = 0;
  for (const f of Object.values(filters)) {
    if (!f) continue;
    if ((f.search && f.search.trim().length > 0) || f.selectedValues !== undefined) {
      count++;
    }
  }
  return count;
}

export function findProductByName(
  name: string,
  catalog: ProductCatalogEntry[] = PRODUCT_CATALOG,
): ProductCatalogEntry | undefined {
  const normalized = name.trim().toLowerCase();
  if (!normalized) return undefined;
  return catalog.find((p) => p.name.trim().toLowerCase() === normalized);
}

export function getSkuPaVariantsForProduct(
  productName: string,
  catalog: ProductCatalogEntry[] = PRODUCT_CATALOG,
): ProductSkuPaVariant[] {
  const product = findProductByName(productName, catalog);
  return product ? product.skuPaVariants : [];
}

/**
 * Formata resultado de conversão ÷ 20 sem arredondamento arbitrário (mantido para compatibilidade).
 */
export function formatConversionNumber(value: number): string {
  if (!Number.isFinite(value)) return '';
  if (Number.isInteger(value)) return String(value);
  return String(value).replace('.', ',');
}

function isBlank(val: string | undefined): boolean {
  return !val || val.trim() === '';
}

/**
 * Preenche apenas campos vazios (padrões do produto e conversões ÷ 20) em um objeto de campos.
 * Nunca preenche zero nem volumes realizados automaticamente.
 */
export function applyEmptyDefaultsAndConversions(
  fields: PlanRowFields,
  catalog: ProductCatalogEntry[] = PRODUCT_CATALOG,
): void {
  if (!isBlank(fields.produto)) {
    const product = findProductByName(fields.produto, catalog);
    if (product) {
      if (isBlank(fields.skuPi) && !isBlank(product.skuPi)) {
        fields.skuPi = normalizeCellString(product.skuPi, 'skuPi');
      }
      if (isBlank(fields.skuPa) && !isBlank(product.skuPaNacional)) {
        fields.skuPa = normalizeCellString(product.skuPaNacional, 'skuPa');
      }
      if (isBlank(fields.planoVolumePiDoses) && !isBlank(product.volumePadraoPi)) {
        fields.planoVolumePiDoses = normalizeCellString(product.volumePadraoPi, 'planoVolumePiDoses');
      }
    }
  }
  if (!isBlank(fields.planoVolumePiDoses)) {
    if (isBlank(fields.planoDemandaPiDoses)) {
      fields.planoDemandaPiDoses = normalizeCellString(fields.planoVolumePiDoses, 'planoDemandaPiDoses');
    }
    if (isBlank(fields.planoVolumePaDoses)) {
      fields.planoVolumePaDoses = normalizeCellString(fields.planoVolumePiDoses, 'planoVolumePaDoses');
    }
  }
  if (!isBlank(fields.planoDemandaPiDoses) && isBlank(fields.planoDemandaPaDoses)) {
    fields.planoDemandaPaDoses = normalizeCellString(fields.planoDemandaPiDoses, 'planoDemandaPaDoses');
  }
  for (const [srcKey, dstKey] of Object.entries(DOSE_TO_SH_CONVERSIONS) as [PlanFieldKey, PlanFieldKey][]) {
    if (isBlank(fields[dstKey]) && !isBlank(fields[srcKey])) {
      const converted = divideBy20Exact(fields[srcKey]);
      if (converted !== '') {
        fields[dstKey] = normalizeCellString(converted, dstKey);
      }
    }
  }
  if (!isBlank(fields.dataEnvasePi)) {
    if (isBlank(fields.semanaPi)) {
      const semPi = computeWeekNumExcel2(fields.dataEnvasePi);
      if (semPi !== '') {
        fields.semanaPi = normalizeCellString(semPi, 'semanaPi');
      }
    }
    if (isBlank(fields.previsaoLiberacaoPa)) {
      const prevPa = computePrevisaoLiberacaoPa(fields.dataEnvasePi);
      if (prevPa !== '') {
        fields.previsaoLiberacaoPa = normalizeCellString(prevPa, 'previsaoLiberacaoPa');
      }
    }
  }
  if (!isBlank(fields.previsaoLiberacaoPa) && isBlank(fields.semanaPa)) {
    const semPa = computeWeekNumExcel2(fields.previsaoLiberacaoPa);
    if (semPa !== '') {
      fields.semanaPa = normalizeCellString(semPa, 'semanaPa');
    }
  }
}

export interface ProductConflictItem {
  key: 'skuPi' | 'skuPa' | 'planoVolumePiDoses';
  label: string;
  currentValue: string;
  suggestedValue: string;
}

/**
 * Detecta se a troca para um PRODUTO DIFERENTE conflita com SKU PI, SKU PA ou Volume PI já preenchidos.
 * Nunca acusa conflito ao re-selecionar o mesmo produto (preservando escolha manual de Paraguai/Europa).
 */
export function detectProductConflicts(
  row: PlanRow,
  newProductName: string,
  catalog: ProductCatalogEntry[] = PRODUCT_CATALOG,
): { product: ProductCatalogEntry; conflicts: ProductConflictItem[] } | null {
  const product = findProductByName(newProductName, catalog);
  if (!product) return null;
  const sameProduct = row.produto.trim().toLowerCase() === product.name.trim().toLowerCase();
  if (sameProduct) return null;

  const conflicts: ProductConflictItem[] = [];
  if (!isBlank(row.skuPi) && !isBlank(product.skuPi) && row.skuPi.trim() !== product.skuPi.trim()) {
    conflicts.push({
      key: 'skuPi',
      label: 'SKU PI',
      currentValue: row.skuPi,
      suggestedValue: product.skuPi,
    });
  }
  const currentSkuPa = row.skuPa.trim();
  const isSkuPaCompatible =
    currentSkuPa === product.skuPaNacional.trim() ||
    product.skuPaVariants.some((v) => v.skuPa.trim() === currentSkuPa);
  if (!isBlank(row.skuPa) && !isBlank(product.skuPaNacional) && !isSkuPaCompatible) {
    conflicts.push({
      key: 'skuPa',
      label: 'SKU PA',
      currentValue: row.skuPa,
      suggestedValue: `${product.skuPaNacional} (Nacional)`,
    });
  }
  if (
    !isBlank(row.planoVolumePiDoses) &&
    !isBlank(product.volumePadraoPi) &&
    !decimalsEqual(row.planoVolumePiDoses, product.volumePadraoPi)
  ) {
    conflicts.push({
      key: 'planoVolumePiDoses',
      label: 'Plano Volume PI (Doses)',
      currentValue: row.planoVolumePiDoses,
      suggestedValue: product.volumePadraoPi,
    });
  }

  return conflicts.length > 0 ? { product, conflicts } : null;
}

/**
 * Calcula o patch completo ao editar uma célula:
 * - Ao selecionar um produto configurado:
 *   - Com replaceExisting = false (padrão): preenche apenas campos vazios (SKU PI, SKU PA Nacional,
 *     Plano Volume PI (Doses) e Plano Volume PI (Sachê) ÷ 20). Nunca sobrescreve dados existentes.
 *   - Com replaceExisting = true (após confirmação do usuário): substitui SKU PI, SKU PA Nacional e
 *     Plano Volume PI (Doses), atualizando Sachê apenas se vazio ou igual ao cálculo anterior.
 * - Ao alterar um campo de doses com conversão configurada (÷ 20):
 *   - Atualiza o campo SH/Sachê correspondente se estiver vazio OU ainda corresponder ao valor
 *     anterior calculado automaticamente (preservando sempre edições manuais!).
 *   - Limpar o campo de origem limpa o destino apenas se ele era automático (nunca preenche zero).
 * - Nunca preenche volumes realizados automaticamente e nunca altera volumes ao mudar SKU PA.
 */
export function computeCellUpdatePatch(
  row: PlanRow,
  key: PlanFieldKey,
  rawValue: string,
  catalog: ProductCatalogEntry[] = PRODUCT_CATALOG,
  options?: { replaceExisting?: boolean },
): Partial<PlanRowFields> {
  const cleaned = normalizeCellString(rawValue, key);
  const patch: Partial<PlanRowFields> = { [key]: cleaned };
  const replaceExisting = Boolean(options?.replaceExisting);

  if (key === 'produto') {
    const product = findProductByName(cleaned, catalog);
    if (product) {
      if ((replaceExisting || isBlank(row.skuPi)) && !isBlank(product.skuPi)) {
        patch.skuPi = normalizeCellString(product.skuPi, 'skuPi');
      }
      if ((replaceExisting || isBlank(row.skuPa)) && !isBlank(product.skuPaNacional)) {
        patch.skuPa = normalizeCellString(product.skuPaNacional, 'skuPa');
      }
      if ((replaceExisting || isBlank(row.planoVolumePiDoses)) && !isBlank(product.volumePadraoPi)) {
        const nextVol = normalizeCellString(product.volumePadraoPi, 'planoVolumePiDoses');
        patch.planoVolumePiDoses = nextVol;
        const prevAutoSache = divideBy20Exact(row.planoVolumePiDoses);
        const curSache = row.planoVolumePiSache;
        if (isBlank(curSache) || (prevAutoSache !== '' && decimalsEqual(curSache, prevAutoSache))) {
          const nextSache = divideBy20Exact(nextVol);
          if (nextSache !== '') {
            patch.planoVolumePiSache = normalizeCellString(nextSache, 'planoVolumePiSache');
          }
        }
      }

      // Sugerir volumes planejados somente em campos vazios (preserva sempre valores existentes/manuais)
      const effectivePlanoVolPi = patch.planoVolumePiDoses ?? row.planoVolumePiDoses;
      if (!isBlank(effectivePlanoVolPi)) {
        if (isBlank(row.planoDemandaPiDoses)) {
          patch.planoDemandaPiDoses = normalizeCellString(effectivePlanoVolPi, 'planoDemandaPiDoses');
        }
        const effectiveDemandaPi = patch.planoDemandaPiDoses ?? row.planoDemandaPiDoses;
        if (isBlank(row.planoDemandaPiSh) && !isBlank(effectiveDemandaPi)) {
          const demSh = divideBy20Exact(effectiveDemandaPi);
          if (demSh !== '') {
            patch.planoDemandaPiSh = normalizeCellString(demSh, 'planoDemandaPiSh');
          }
        }
        if (isBlank(row.planoDemandaPaDoses) && !isBlank(effectiveDemandaPi)) {
          patch.planoDemandaPaDoses = normalizeCellString(effectiveDemandaPi, 'planoDemandaPaDoses');
        }
        if (isBlank(row.planoVolumePaDoses)) {
          patch.planoVolumePaDoses = normalizeCellString(effectivePlanoVolPi, 'planoVolumePaDoses');
        }
      }
    }

    // Se já houver "Biorreator / Escala impactada" preenchido, recalcular sugestão automática de Volumes (Litros) (PI)
    // apenas se o campo estiver vazio ou igual à sugestão anterior (preservando edições manuais)
    if (!isBlank(row.biorreatorImpactadoPi)) {
      const prevSuggestedVal = getSuggestedImpactVolumeLiters(row.biorreatorImpactadoPi, row.produto);
      const nextSuggestedVal = getSuggestedImpactVolumeLiters(row.biorreatorImpactadoPi, cleaned);
      const prevSuggestedStr = prevSuggestedVal !== null ? formatConversionNumber(prevSuggestedVal) : '';
      const nextSuggestedStr = nextSuggestedVal !== null ? formatConversionNumber(nextSuggestedVal) : '';
      const curLitros = row.perdaPiLitros ?? '';
      const litrosIsAuto = prevSuggestedStr !== '' && decimalsEqual(curLitros, prevSuggestedStr);
      if ((isBlank(curLitros) || litrosIsAuto) && nextSuggestedStr !== '' && !decimalsEqual(curLitros, nextSuggestedStr)) {
        patch.perdaPiLitros = normalizeCellString(nextSuggestedStr, 'perdaPiLitros');
      }
    }

    return patch;
  }

  if (key === 'biorreatorImpactadoPi') {
    const prevSuggestedVal = getSuggestedImpactVolumeLiters(row.biorreatorImpactadoPi, row.produto);
    const nextSuggestedVal = getSuggestedImpactVolumeLiters(cleaned, row.produto);
    const prevSuggestedStr = prevSuggestedVal !== null ? formatConversionNumber(prevSuggestedVal) : '';
    const nextSuggestedStr = nextSuggestedVal !== null ? formatConversionNumber(nextSuggestedVal) : '';
    const currentLitros = row.perdaPiLitros ?? '';
    const litrosIsAuto = prevSuggestedStr !== '' && decimalsEqual(currentLitros, prevSuggestedStr);

    if (isBlank(cleaned)) {
      if (litrosIsAuto) {
        patch.perdaPiLitros = '';
      }
    } else if ((isBlank(currentLitros) || litrosIsAuto) && nextSuggestedStr !== '') {
      patch.perdaPiLitros = normalizeCellString(nextSuggestedStr, 'perdaPiLitros');
    }

    return patch;
  }

  if (key === 'dataEnvasePi') {
    const prevDate = row.dataEnvasePi ?? '';
    const prevAutoSemanaPi = computeWeekNumExcel2(prevDate);
    const currentSemanaPi = row.semanaPi ?? '';
    const semanaPiIsAuto = prevAutoSemanaPi !== '' && currentSemanaPi.trim() === prevAutoSemanaPi;

    if (isBlank(cleaned)) {
      if (semanaPiIsAuto) {
        patch.semanaPi = '';
      }
    } else if (isBlank(currentSemanaPi) || semanaPiIsAuto) {
      const nextSemanaPi = computeWeekNumExcel2(cleaned);
      if (nextSemanaPi !== '') {
        patch.semanaPi = normalizeCellString(nextSemanaPi, 'semanaPi');
      }
    }

    const prevAutoPrevPa = computePrevisaoLiberacaoPa(prevDate);
    const currentPrevPa = row.previsaoLiberacaoPa ?? '';
    const currentPrevPaIso = normalizeDateToIso(currentPrevPa);
    const prevPaIsAuto =
      prevAutoPrevPa !== '' && currentPrevPaIso !== '' && currentPrevPaIso === prevAutoPrevPa;

    let nextEffectivePrevPa = currentPrevPa;
    let prevPaChangedByAuto = false;

    if (isBlank(cleaned)) {
      if (prevPaIsAuto) {
        patch.previsaoLiberacaoPa = '';
        nextEffectivePrevPa = '';
        prevPaChangedByAuto = true;
      }
    } else if (isBlank(currentPrevPa) || prevPaIsAuto) {
      const nextAutoPrevPa = computePrevisaoLiberacaoPa(cleaned);
      if (nextAutoPrevPa !== '') {
        patch.previsaoLiberacaoPa = normalizeCellString(nextAutoPrevPa, 'previsaoLiberacaoPa');
        nextEffectivePrevPa = nextAutoPrevPa;
        prevPaChangedByAuto = true;
      }
    }

    if (prevPaChangedByAuto) {
      const prevAutoSemanaPa = computeWeekNumExcel2(currentPrevPa);
      const currentSemanaPa = row.semanaPa ?? '';
      const semanaPaIsAuto = prevAutoSemanaPa !== '' && currentSemanaPa.trim() === prevAutoSemanaPa;

      if (isBlank(nextEffectivePrevPa)) {
        if (semanaPaIsAuto) {
          patch.semanaPa = '';
        }
      } else if (isBlank(currentSemanaPa) || semanaPaIsAuto) {
        const nextSemanaPa = computeWeekNumExcel2(nextEffectivePrevPa);
        if (nextSemanaPa !== '') {
          patch.semanaPa = normalizeCellString(nextSemanaPa, 'semanaPa');
        }
      }
    }

    return patch;
  }

  if (key === 'previsaoLiberacaoPa') {
    const prevAutoSemanaPa = computeWeekNumExcel2(row.previsaoLiberacaoPa ?? '');
    const currentSemanaPa = row.semanaPa ?? '';
    const semanaPaIsAuto = prevAutoSemanaPa !== '' && currentSemanaPa.trim() === prevAutoSemanaPa;

    if (isBlank(cleaned)) {
      if (semanaPaIsAuto) {
        patch.semanaPa = '';
      }
    } else if (isBlank(currentSemanaPa) || semanaPaIsAuto) {
      const nextSemanaPa = computeWeekNumExcel2(cleaned);
      if (nextSemanaPa !== '') {
        patch.semanaPa = normalizeCellString(nextSemanaPa, 'semanaPa');
      }
    }

    return patch;
  }

  const targetKey = DOSE_TO_SH_CONVERSIONS[key];
  if (targetKey) {
    const prevSource = row[key] ?? '';
    const prevAuto = divideBy20Exact(prevSource);
    const currentTarget = row[targetKey] ?? '';
    const targetIsAuto = prevAuto !== '' && decimalsEqual(currentTarget, prevAuto);

    if (isBlank(cleaned)) {
      if (targetIsAuto) {
        patch[targetKey] = '';
      }
    } else if (isBlank(currentTarget) || targetIsAuto) {
      const nextAuto = divideBy20Exact(cleaned);
      if (nextAuto !== '') {
        patch[targetKey] = normalizeCellString(nextAuto, targetKey);
      }
    }
  }

  if (key === 'planoVolumePiDoses' && !isBlank(cleaned)) {
    if (isBlank(row.planoDemandaPiDoses)) {
      patch.planoDemandaPiDoses = normalizeCellString(cleaned, 'planoDemandaPiDoses');
    }
    const effectiveDemandaPi = patch.planoDemandaPiDoses ?? row.planoDemandaPiDoses;
    if (isBlank(row.planoDemandaPiSh) && !isBlank(effectiveDemandaPi)) {
      const demSh = divideBy20Exact(effectiveDemandaPi);
      if (demSh !== '') {
        patch.planoDemandaPiSh = normalizeCellString(demSh, 'planoDemandaPiSh');
      }
    }
    if (isBlank(row.planoDemandaPaDoses) && !isBlank(effectiveDemandaPi)) {
      patch.planoDemandaPaDoses = normalizeCellString(effectiveDemandaPi, 'planoDemandaPaDoses');
    }
    if (isBlank(row.planoVolumePaDoses)) {
      patch.planoVolumePaDoses = normalizeCellString(cleaned, 'planoVolumePaDoses');
    }
  } else if (key === 'planoDemandaPiDoses' && !isBlank(cleaned)) {
    if (isBlank(row.planoDemandaPaDoses)) {
      patch.planoDemandaPaDoses = normalizeCellString(cleaned, 'planoDemandaPaDoses');
    }
  }

  // Regras automáticas de status ao editar diretamente os volumes realizados
  const parsePositiveNumber = (raw: string | undefined): boolean => {
    if (!raw) return false;
    const s = raw.trim();
    if (!s) return false;
    // Remove separador de milhar pt-BR (ex.: "49.000" -> "49000")
    const normalized = /^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)
      ? s.replace(/\./g, '').replace(',', '.')
      : s.replace(',', '.');
    const n = Number(normalized);
    return Number.isFinite(n) && n > 0;
  };

  if (key === 'volumeRealizadoPiDoses') {
    const nextVolPi = patch.volumeRealizadoPiDoses ?? cleaned;
    if (parsePositiveNumber(nextVolPi) && (row.statusPi ?? '').trim() !== 'Análise CQ') {
      patch.statusPi = 'Análise CQ';
    }
  }

  if (key === 'volumePaDoses' || key === 'volumePaSh' || key === 'volumePaL') {
    const effDoses = key === 'volumePaDoses' ? cleaned : patch.volumePaDoses ?? row.volumePaDoses;
    const effSh = key === 'volumePaSh' ? cleaned : patch.volumePaSh ?? row.volumePaSh;
    const effL = key === 'volumePaL' ? cleaned : patch.volumePaL ?? row.volumePaL;
    if (
      parsePositiveNumber(effDoses) &&
      parsePositiveNumber(effSh) &&
      parsePositiveNumber(effL) &&
      (row.statusPa ?? '').trim() !== 'Finalizado'
    ) {
      patch.statusPa = 'Finalizado';
    }
  }

  return patch;
}

/**
 * Registros iniciais usando exclusivamente produtos reais cadastrados
 * (MASTERFIX L PREMIER e MASTERFIX L DUAL FORCE) com conversões exatas ÷ 20.
 */
export function buildDemoRows(): PlanRow[] {
  const raw: Partial<PlanRowFields>[] = [
    {
      skuPi: '2000269',
      biorreator: 'BIO-11 (5000L)',
      produto: 'MASTERFIX L PREMIER (2000 ML)',
      planoDemandaPiDoses: '50027',
      planoDemandaPiSh: '2501,35',
      planoVolumePiDoses: '50027',
      planoVolumePiSache: '2501,35',
      volumeRealizadoPiDoses: '49800',
      semanaPi: '51',
      dataEnvasePi: '2026-12-16',
      ordemPi: '00048102',
      lotePi: '001240',
      maquinaEnvase: 'Quality',
      statusPi: 'Liberado p/ Embalo',
      skuPa: '1000613',
      shsRealizadosPi: '2490',
      planoDemandaPaDoses: '30000',
      planoVolumePaDoses: '30000',
      semanaPa: '52',
      previsaoLiberacaoPa: '2026-12-25',
      dataRealizadoPa: '2026-12-22',
      ordemPa: '00079011',
      lotePa: '005412',
      volumePaDoses: '29800',
      volumePaSh: '1490',
      volumePaL: '2980',
      statusPa: 'Finalizado',
      detalhesPlano: 'Ordem mista (fração 1/2) — Nacional',
      perdaPiLitros: '2,2',
      perdaPiDoses: '227',
      tipoPerdaPi: 'Perda de processo',
      comentariosPi: 'Volume residual em linha de transferência registrado sem impacto no realizado.',
      perdaPaLitros: '0,4',
      perdaPaDoses: '200',
      tipoPerdaPa: 'Amostra de controle',
      comentariosPa: 'Retirada para retenção de CQ conforme protocolo.',
    },
    {
      skuPi: '2000269',
      biorreator: 'BIO-11 (5000L)',
      produto: 'MASTERFIX L PREMIER (2000 ML)',
      planoDemandaPiDoses: '20000',
      planoDemandaPiSh: '1000',
      planoVolumePiDoses: '20000',
      planoVolumePiSache: '1000',
      volumeRealizadoPiDoses: '19900',
      semanaPi: '51',
      dataEnvasePi: '2026-12-16',
      ordemPi: '00048102',
      lotePi: '001240',
      maquinaEnvase: 'Quality',
      statusPi: 'Liberado p/ Embalo',
      skuPa: '1000636',
      shsRealizadosPi: '995',
      planoDemandaPaDoses: '19900',
      planoVolumePaDoses: '19900',
      semanaPa: '52',
      previsaoLiberacaoPa: '2026-12-25',
      dataRealizadoPa: '',
      ordemPa: '00079012',
      lotePa: '005413',
      volumePaDoses: '',
      volumePaSh: '',
      volumePaL: '',
      statusPa: 'Análise CQ',
      detalhesPlano: 'Ordem mista (fração 2/2) — Paraguai',
      perdaPiLitros: '',
      perdaPiDoses: '',
      tipoPerdaPi: '',
      comentariosPi: '',
      perdaPaLitros: '',
      perdaPaDoses: '',
      tipoPerdaPa: '',
      comentariosPa: '',
    },
    {
      skuPi: '2000269',
      biorreator: 'BIO-12 (5000L)',
      produto: 'MASTERFIX L PREMIER (2000 ML)',
      planoDemandaPiDoses: '50027',
      planoDemandaPiSh: '2501,35',
      planoVolumePiDoses: '50027',
      planoVolumePiSache: '2501,35',
      volumeRealizadoPiDoses: '',
      semanaPi: '53',
      dataEnvasePi: '2026-12-29',
      ordemPi: '00048390',
      lotePi: '001315',
      maquinaEnvase: 'Quality',
      statusPi: 'Envase programado',
      skuPa: '1000660',
      shsRealizadosPi: '',
      planoDemandaPaDoses: '50000',
      planoVolumePaDoses: '50027',
      semanaPa: '2',
      previsaoLiberacaoPa: '2027-01-07',
      dataRealizadoPa: '',
      ordemPa: '00079300',
      lotePa: '005501',
      volumePaDoses: '',
      volumePaSh: '',
      volumePaL: '',
      statusPa: 'Envase programado',
      detalhesPlano: 'Exportação Europa — confirmar embalagem secundária.',
      perdaPiLitros: '',
      perdaPiDoses: '',
      tipoPerdaPi: '',
      comentariosPi: '',
      perdaPaLitros: '',
      perdaPaDoses: '',
      tipoPerdaPa: '',
      comentariosPa: '',
    },
    {
      skuPi: '2000268',
      biorreator: 'BIO-13 (5000L)',
      produto: 'MASTERFIX L DUAL FORCE (2000ML)',
      planoDemandaPiDoses: '49954',
      planoDemandaPiSh: '2497,7',
      planoVolumePiDoses: '49954',
      planoVolumePiSache: '2497,7',
      volumeRealizadoPiDoses: '49600',
      semanaPi: '52',
      dataEnvasePi: '2026-12-22',
      ordemPi: '00048215',
      lotePi: '001288',
      maquinaEnvase: 'Quality',
      statusPi: 'Análise CQ',
      skuPa: '1000617',
      shsRealizadosPi: '2480',
      planoDemandaPaDoses: '49954',
      planoVolumePaDoses: '49600',
      semanaPa: '53',
      previsaoLiberacaoPa: '2026-12-31',
      dataRealizadoPa: '',
      ordemPa: '00079210',
      lotePa: '005480',
      volumePaDoses: '',
      volumePaSh: '',
      volumePaL: '',
      statusPa: 'Em linha',
      detalhesPlano: 'Mercado Nacional — aguarda laudo microbiológico.',
      perdaPiLitros: '1,5',
      perdaPiDoses: '354',
      tipoPerdaPi: 'Falha de envase',
      comentariosPi: 'Troca de bico injetor no turno B.',
      perdaPaLitros: '',
      perdaPaDoses: '',
      tipoPerdaPa: '',
      comentariosPa: '',
    },
    {
      skuPi: '2000268',
      biorreator: 'BIO-15 (3000L)',
      produto: 'MASTERFIX L DUAL FORCE (2000ML)',
      planoDemandaPiDoses: '49954',
      planoDemandaPiSh: '2497,7',
      planoVolumePiDoses: '49954',
      planoVolumePiSache: '2497,7',
      volumeRealizadoPiDoses: '',
      semanaPi: '2',
      dataEnvasePi: '2027-01-05',
      ordemPi: '00048420',
      lotePi: '001340',
      maquinaEnvase: 'Quality',
      statusPi: 'Envase programado',
      skuPa: '1000622',
      shsRealizadosPi: '',
      planoDemandaPaDoses: '49000',
      planoVolumePaDoses: '49954',
      semanaPa: '3',
      previsaoLiberacaoPa: '2027-01-14',
      dataRealizadoPa: '',
      ordemPa: '',
      lotePa: '',
      volumePaDoses: '',
      volumePaSh: '',
      volumePaL: '',
      statusPa: 'Envase programado',
      detalhesPlano: 'Paraguai — programação inicial.',
      perdaPiLitros: '',
      perdaPiDoses: '',
      tipoPerdaPi: '',
      comentariosPi: '',
      perdaPaLitros: '',
      perdaPaDoses: '',
      tipoPerdaPa: '',
      comentariosPa: '',
    },
  ];

  return raw.map((fields, idx) => createEmptyRow(idx, fields, `demo_row_${idx + 1}`));
}
