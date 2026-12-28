import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyRow } from './planLogic';
import {
  applyPeriodFilter,
  countActivePeriodFilters,
  DEFAULT_PERIOD_FILTER,
  getAvailableBioreactors,
  getAvailableProducts,
  getAvailableStatuses,
  getAvailableYearsForField,
  getDayOptions,
  getDaysInMonth,
  hasActivePeriodFilter,
  isLeapYear,
  sanitizePeriodFilter,
} from './periodFilterLogic';

test('isLeapYear and getDaysInMonth handle regular, leap and century years', () => {
  assert.equal(isLeapYear(2024), true);
  assert.equal(isLeapYear(2026), false);
  assert.equal(isLeapYear(2000), true);
  assert.equal(isLeapYear(1900), false);
  assert.equal(isLeapYear(2028), true);

  assert.equal(getDaysInMonth('2024', '02'), 29);
  assert.equal(getDaysInMonth('2026', '02'), 28);
  assert.equal(getDaysInMonth('2028', '02'), 29);
  assert.equal(getDaysInMonth('', '02'), 29);
  assert.equal(getDaysInMonth('2026', '04'), 30);
  assert.equal(getDaysInMonth('2026', '06'), 30);
  assert.equal(getDaysInMonth('2026', '09'), 30);
  assert.equal(getDaysInMonth('2026', '11'), 30);
  assert.equal(getDaysInMonth('2026', '03'), 31);
  assert.equal(getDaysInMonth('2026', ''), 31);
  assert.equal(getDayOptions('2026', '02').length, 28);
  assert.equal(getDayOptions('2024', '02').length, 29);
});

test('sanitizePeriodFilter resets day when out of range for selected month/year', () => {
  assert.deepEqual(
    sanitizePeriodFilter({
      ...DEFAULT_PERIOD_FILTER,
      dateField: 'dataEnvasePi',
      year: '2026',
      month: '02',
      day: '29',
    }),
    {
      ...DEFAULT_PERIOD_FILTER,
      dateField: 'dataEnvasePi',
      year: '2026',
      month: '02',
      day: '',
    },
  );
  assert.deepEqual(
    sanitizePeriodFilter({
      ...DEFAULT_PERIOD_FILTER,
      dateField: 'dataEnvasePi',
      year: '2028',
      month: '02',
      day: '29',
    }),
    {
      ...DEFAULT_PERIOD_FILTER,
      dateField: 'dataEnvasePi',
      year: '2028',
      month: '02',
      day: '29',
    },
  );
  assert.deepEqual(
    sanitizePeriodFilter({
      ...DEFAULT_PERIOD_FILTER,
      dateField: 'dataEnvasePi',
      year: '2027',
      month: '04',
      day: '31',
    }),
    {
      ...DEFAULT_PERIOD_FILTER,
      dateField: 'dataEnvasePi',
      year: '2027',
      month: '04',
      day: '',
    },
  );
});

test('getAvailableYearsForField extracts sorted unique valid years for chosen column', () => {
  const rows = [
    createEmptyRow(0, { dataEnvasePi: '2027-03-15', previsaoLiberacaoPa: '2027-03-26' }, 'r1'),
    createEmptyRow(1, { dataEnvasePi: '2026-12-16', previsaoLiberacaoPa: '2026-12-25' }, 'r2'),
    createEmptyRow(2, { dataEnvasePi: '2027-01-10', dataRealizadoPa: '28/02/2028' }, 'r3'),
    createEmptyRow(3, { dataEnvasePi: '', previsaoLiberacaoPa: 'invalida' }, 'r4'),
  ];

  assert.deepEqual(getAvailableYearsForField(rows, 'dataEnvasePi'), ['2026', '2027']);
  assert.deepEqual(getAvailableYearsForField(rows, 'dataRealizadoPa'), ['2028']);
});

test('applyPeriodFilter combines dateField, year, month and day without mutating source rows', () => {
  const rows = [
    createEmptyRow(0, { dataEnvasePi: '2027-03-15', previsaoLiberacaoPa: '2027-03-26', dataRealizadoPa: '' }, 'r1'),
    createEmptyRow(1, { dataEnvasePi: '2027-03-20', previsaoLiberacaoPa: '2027-03-30', dataRealizadoPa: '15/03/2027' }, 'r2'),
    createEmptyRow(2, { dataEnvasePi: '2026-03-15', previsaoLiberacaoPa: '2026-03-25', dataRealizadoPa: '2026-03-22' }, 'r3'),
    createEmptyRow(3, { dataEnvasePi: '2027-04-15', previsaoLiberacaoPa: '2027-04-26', dataRealizadoPa: '' }, 'r4'),
    createEmptyRow(4, { dataEnvasePi: '', previsaoLiberacaoPa: '', dataRealizadoPa: '' }, 'r5'),
  ];

  assert.equal(hasActivePeriodFilter(DEFAULT_PERIOD_FILTER), false);
  assert.equal(countActivePeriodFilters(DEFAULT_PERIOD_FILTER), 0);
  assert.equal(applyPeriodFilter(rows, DEFAULT_PERIOD_FILTER).length, 5);

  const march2027 = applyPeriodFilter(rows, {
    ...DEFAULT_PERIOD_FILTER,
    dateField: 'dataEnvasePi',
    year: '2027',
    month: '03',
    day: '',
  });
  assert.deepEqual(march2027.map((r) => r.id), ['r1', 'r2']);

  const march15_2027 = applyPeriodFilter(rows, {
    ...DEFAULT_PERIOD_FILTER,
    dateField: 'dataEnvasePi',
    year: '2027',
    month: '03',
    day: '15',
  });
  assert.deepEqual(march15_2027.map((r) => r.id), ['r1']);
  assert.equal(
    countActivePeriodFilters({
      ...DEFAULT_PERIOD_FILTER,
      dateField: 'dataEnvasePi',
      year: '2027',
      month: '03',
      day: '15',
    }),
    3,
  );

  const realizadoMarch2027 = applyPeriodFilter(rows, {
    ...DEFAULT_PERIOD_FILTER,
    dateField: 'dataRealizadoPa',
    year: '2027',
    month: '03',
    day: '15',
  });
  assert.deepEqual(realizadoMarch2027.map((r) => r.id), ['r2']);

  const prevApril = applyPeriodFilter(rows, {
    ...DEFAULT_PERIOD_FILTER,
    dateField: 'previsaoLiberacaoPa',
    year: '',
    month: '04',
    day: '',
  });
  assert.deepEqual(prevApril.map((r) => r.id), ['r4']);
  assert.equal(rows.length, 5);
});

test('applyPeriodFilter combines Produto, Biorreator, Status PI and Status PA with period filters', () => {
  const rows = [
    createEmptyRow(
      0,
      {
        dataEnvasePi: '2026-12-16',
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        biorreator: 'BIO-11 (5000L)',
        statusPi: 'Liberado p/ Embalo',
        statusPa: 'Finalizado',
      },
      'r1',
    ),
    createEmptyRow(
      1,
      {
        dataEnvasePi: '2026-12-16',
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        biorreator: 'BIO-12 (5000L)',
        statusPi: 'Análise CQ',
        statusPa: 'Envase programado',
      },
      'r2',
    ),
    createEmptyRow(
      2,
      {
        dataEnvasePi: '2026-12-20',
        produto: 'MASTERFIX L DUAL FORCE (2000ML)',
        biorreator: 'BIO-99 (CUSTOM)',
        statusPi: 'Custom Status',
        statusPa: 'Reprovado',
      },
      'r3',
    ),
  ];

  // Dynamic option extractors include existing row values + registered options
  assert.deepEqual(getAvailableProducts(rows), [
    'MASTERFIX L DUAL FORCE (2000ML)',
    'MASTERFIX L PREMIER (2000 ML)',
  ]);
  assert.equal(getAvailableBioreactors(rows).includes('BIO-11 (5000L)'), true);
  assert.equal(getAvailableBioreactors(rows).includes('BIO-99 (CUSTOM)'), true);
  assert.equal(getAvailableStatuses(rows, 'statusPi').includes('Custom Status'), true);
  assert.equal(getAvailableStatuses(rows, 'statusPa').includes('Finalizado'), true);

  // Filter by Produto + Biorreator + Status PI + Status PA without date constraint
  const combined = applyPeriodFilter(rows, {
    ...DEFAULT_PERIOD_FILTER,
    produto: 'MASTERFIX L PREMIER (2000 ML)',
    biorreator: 'BIO-11 (5000L)',
    statusPi: 'Liberado p/ Embalo',
    statusPa: 'Finalizado',
  });
  assert.deepEqual(combined.map((r) => r.id), ['r1']);
  assert.equal(
    countActivePeriodFilters({
      ...DEFAULT_PERIOD_FILTER,
      produto: 'MASTERFIX L PREMIER (2000 ML)',
      biorreator: 'BIO-11 (5000L)',
      statusPi: 'Liberado p/ Embalo',
      statusPa: 'Finalizado',
    }),
    4,
  );

  // Combined date + status mismatch yields empty result
  const none = applyPeriodFilter(rows, {
    ...DEFAULT_PERIOD_FILTER,
    year: '2026',
    month: '12',
    day: '16',
    statusPa: 'Reprovado',
  });
  assert.equal(none.length, 0);
});
