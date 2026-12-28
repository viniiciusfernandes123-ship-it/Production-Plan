import {
  BIORREATOR_OPTIONS,
  STATUS_PA_OPTIONS,
  STATUS_PI_OPTIONS,
  type PlanRow,
} from '../types/plan';
import { normalizeDateToIso } from './planLogic';

export type PeriodDateField =
  | 'dataEnvasePi'
  | 'previsaoLiberacaoPa'
  | 'dataRealizadoPa';

export interface PeriodDateFieldOption {
  key: PeriodDateField;
  label: string;
}

/**
 * Colunas reais de data existentes na estrutura oficial de 36 colunas.
 */
export const PERIOD_DATE_FIELD_OPTIONS: PeriodDateFieldOption[] = [
  { key: 'dataEnvasePi', label: 'Data de envase (PI)' },
  { key: 'previsaoLiberacaoPa', label: 'Previsão de liberação (PA)' },
  { key: 'dataRealizadoPa', label: 'Data Realizado (PA)' },
];

export interface MonthOption {
  value: string; // '01'..'12'
  label: string;
}

export const MONTH_OPTIONS: MonthOption[] = [
  { value: '01', label: 'Janeiro' },
  { value: '02', label: 'Fevereiro' },
  { value: '03', label: 'Março' },
  { value: '04', label: 'Abril' },
  { value: '05', label: 'Maio' },
  { value: '06', label: 'Junho' },
  { value: '07', label: 'Julho' },
  { value: '08', label: 'Agosto' },
  { value: '09', label: 'Setembro' },
  { value: '10', label: 'Outubro' },
  { value: '11', label: 'Novembro' },
  { value: '12', label: 'Dezembro' },
];

export interface PeriodFilter {
  dateField: PeriodDateField;
  year: string; // '' = Todos, or 'YYYY'
  month: string; // '' = Todos, or '01'..'12'
  day: string; // '' = Todos, or '01'..'31'
  produto: string; // '' = Todos
  biorreator: string; // '' = Todos
  statusPi: string; // '' = Todos
  statusPa: string; // '' = Todos
}

export const DEFAULT_PERIOD_FILTER: PeriodFilter = {
  dateField: 'dataEnvasePi',
  year: '',
  month: '',
  day: '',
  produto: '',
  biorreator: '',
  statusPi: '',
  statusPa: '',
};

export interface ParsedDateParts {
  year: string;
  month: string;
  day: string;
}

export function extractDateParts(raw: string): ParsedDateParts | null {
  if (!raw || !raw.trim()) return null;
  const iso = normalizeDateToIso(raw);
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [year, month, day] = iso.split('-');
  return { year, month, day };
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * Retorna a quantidade correta de dias para o mês/ano informados,
 * considerando anos bissextos quando o mês é fevereiro.
 */
export function getDaysInMonth(yearStr: string, monthStr: string): number {
  if (!monthStr) return 31;
  const month = Number(monthStr);
  if (!Number.isInteger(month) || month < 1 || month > 12) return 31;
  if (month === 2) {
    if (!yearStr) return 29; // Permite 29/02 ao filtrar "Todos os anos"
    const year = Number(yearStr);
    if (!Number.isInteger(year)) return 29;
    return isLeapYear(year) ? 29 : 28;
  }
  if (month === 4 || month === 6 || month === 9 || month === 11) {
    return 30;
  }
  return 31;
}

export function getDayOptions(yearStr: string, monthStr: string): string[] {
  const maxDays = getDaysInMonth(yearStr, monthStr);
  return Array.from({ length: maxDays }, (_, idx) => String(idx + 1).padStart(2, '0'));
}

/**
 * Lista todos os anos válidos existentes nos registros para a coluna de data selecionada.
 */
export function getAvailableYearsForField(
  rows: PlanRow[],
  dateField: PeriodDateField,
): string[] {
  const years = new Set<string>();
  for (const row of rows) {
    const parts = extractDateParts(row[dateField] ?? '');
    if (parts) {
      years.add(parts.year);
    }
  }
  return Array.from(years).sort((a, b) => a.localeCompare(b));
}

/**
 * Lista os produtos únicos existentes nas linhas do plano.
 */
export function getAvailableProducts(rows: PlanRow[]): string[] {
  const values = new Set<string>();
  for (const row of rows) {
    const trimmed = (row.produto ?? '').trim();
    if (trimmed) values.add(trimmed);
  }
  return Array.from(values).sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

/**
 * Lista os biorreatores cadastrados combinados com quaisquer valores já presentes no plano.
 */
export function getAvailableBioreactors(
  rows: PlanRow[],
  registered: string[] = BIORREATOR_OPTIONS,
): string[] {
  const values = new Set<string>(registered);
  for (const row of rows) {
    const trimmed = (row.biorreator ?? '').trim();
    if (trimmed) values.add(trimmed);
  }
  return Array.from(values).sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

/**
 * Lista os status oficiais combinados com quaisquer valores já presentes no plano.
 */
export function getAvailableStatuses(
  rows: PlanRow[],
  key: 'statusPi' | 'statusPa',
): string[] {
  const official = key === 'statusPi' ? STATUS_PI_OPTIONS : STATUS_PA_OPTIONS;
  const values = new Set<string>(official);
  for (const row of rows) {
    const trimmed = (row[key] ?? '').trim();
    if (trimmed) values.add(trimmed);
  }
  return Array.from(values);
}

/**
 * Ajusta o dia selecionado caso o novo ano/mês não possua aquele dia (ex: 29/02 em ano não bissexto).
 */
export function sanitizePeriodFilter(filter: PeriodFilter): PeriodFilter {
  if (!filter.day) return filter;
  const maxDays = getDaysInMonth(filter.year, filter.month);
  const numericDay = Number(filter.day);
  if (!Number.isInteger(numericDay) || numericDay < 1 || numericDay > maxDays) {
    return { ...filter, day: '' };
  }
  return filter;
}

export function hasActivePeriodFilter(filter: PeriodFilter): boolean {
  return Boolean(
    filter.year ||
      filter.month ||
      filter.day ||
      filter.produto ||
      filter.biorreator ||
      filter.statusPi ||
      filter.statusPa,
  );
}

export function countActivePeriodFilters(filter: PeriodFilter): number {
  let count = 0;
  if (filter.year) count += 1;
  if (filter.month) count += 1;
  if (filter.day) count += 1;
  if (filter.produto) count += 1;
  if (filter.biorreator) count += 1;
  if (filter.statusPi) count += 1;
  if (filter.statusPa) count += 1;
  return count;
}

export function applyPeriodFilter(rows: PlanRow[], filter: PeriodFilter): PlanRow[] {
  if (!hasActivePeriodFilter(filter)) return rows;
  const hasDateConstraint = Boolean(filter.year || filter.month || filter.day);
  return rows.filter((row) => {
    if (hasDateConstraint) {
      const parts = extractDateParts(row[filter.dateField] ?? '');
      if (!parts) return false;
      if (filter.year && parts.year !== filter.year) return false;
      if (filter.month && parts.month !== filter.month) return false;
      if (filter.day && parts.day !== filter.day) return false;
    }
    if (filter.produto && (row.produto ?? '').trim() !== filter.produto) {
      return false;
    }
    if (filter.biorreator && (row.biorreator ?? '').trim() !== filter.biorreator) {
      return false;
    }
    if (filter.statusPi && (row.statusPi ?? '').trim() !== filter.statusPi) {
      return false;
    }
    if (filter.statusPa && (row.statusPa ?? '').trim() !== filter.statusPa) {
      return false;
    }
    return true;
  });
}

export function getPeriodDateFieldLabel(field: PeriodDateField): string {
  return (
    PERIOD_DATE_FIELD_OPTIONS.find((opt) => opt.key === field)?.label ??
    'Data de envase (PI)'
  );
}
