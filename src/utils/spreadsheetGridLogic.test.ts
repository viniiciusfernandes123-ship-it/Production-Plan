import assert from 'node:assert/strict';
import test from 'node:test';
import { PLAN_COLUMNS, PRODUCT_CATALOG, type PlanRow } from '../types/plan';
import { createNewPlanRow } from './planLogic';
import {
  buildBulkPastePlan,
  buildClearSelectionPatches,
  getSelectionEdges,
  getUniqueSelectedCoords,
  parseClipboardTsv,
  serializeSelectionToTsv,
  validateCellPasteValue,
} from './spreadsheetGridLogic';

function makeRows(count: number): PlanRow[] {
  return Array.from({ length: count }, (_, idx) =>
    createNewPlanRow(idx, {
      skuPi: '2000269',
      biorreator: 'BIO-11 (5000L)',
      produto: 'MASTERFIX L PREMIER (2000 ML)',
      ordemPi: `00048${String(idx + 1).padStart(3, '0')}`,
      lotePi: `0012${String(idx + 1).padStart(2, '0')}`,
      statusPi: 'Envase programado',
      skuPa: '1000613',
      ordemPa: `00079${String(idx + 1).padStart(3, '0')}`,
      lotePa: `0054${String(idx + 1).padStart(2, '0')}`,
      statusPa: 'Envase programado',
      dataEnvasePi: '2026-12-16',
      volumeRealizadoPiDoses: '',
      volumePaDoses: '',
      volumePaSh: '',
      volumePaL: '',
    }),
  );
}

function colIdx(key: string): number {
  const idx = PLAN_COLUMNS.findIndex((c) => c.key === key);
  assert.ok(idx >= 0, `Column key not found: ${key}`);
  return idx;
}

test('getSelectionEdges computes crisp outer borders for contiguous rectangle', () => {
  const range = [{ start: { rowIndex: 1, colIndex: 2 }, end: { rowIndex: 3, colIndex: 4 } }];
  assert.equal(getUniqueSelectedCoords(range, 10, 36).length, 9);

  // Top-left corner
  assert.deepEqual(getSelectionEdges({ rowIndex: 1, colIndex: 2 }, range), {
    selected: true,
    top: true,
    right: false,
    bottom: false,
    left: true,
  });

  // Interior cell
  assert.deepEqual(getSelectionEdges({ rowIndex: 2, colIndex: 3 }, range), {
    selected: true,
    top: false,
    right: false,
    bottom: false,
    left: false,
  });

  // Bottom-right corner
  assert.deepEqual(getSelectionEdges({ rowIndex: 3, colIndex: 4 }, range), {
    selected: true,
    top: false,
    right: true,
    bottom: true,
    left: false,
  });

  // Outside
  assert.equal(getSelectionEdges({ rowIndex: 0, colIndex: 2 }, range).selected, false);
});

test('serializeSelectionToTsv and parseClipboardTsv preserve dates, thousand dots, leading zeros, and non-contiguous offsets', () => {
  const rows = makeRows(3);
  rows[0].volumeRealizadoPiDoses = '49000';
  rows[2].volumeRealizadoPiDoses = '1250000';
  const volCol = colIdx('volumeRealizadoPiDoses');
  const dateCol = colIdx('dataEnvasePi');
  const orderCol = colIdx('ordemPi');

  // Copy non-contiguous cells (row 0 vol + row 2 vol)
  const nonContig = [
    { start: { rowIndex: 0, colIndex: volCol }, end: { rowIndex: 0, colIndex: volCol } },
    { start: { rowIndex: 2, colIndex: volCol }, end: { rowIndex: 2, colIndex: volCol } },
  ];
  const res = serializeSelectionToTsv(rows, nonContig, PLAN_COLUMNS);
  assert.equal(res.cellCount, 2);
  assert.equal(res.tsv, '49.000\n\n1.250.000');

  // Leading zeros + BR date format
  const multi = [
    { start: { rowIndex: 0, colIndex: dateCol }, end: { rowIndex: 0, colIndex: orderCol } },
  ];
  const res2 = serializeSelectionToTsv(rows, multi, PLAN_COLUMNS);
  assert.equal(res2.tsv, '16/12/2026\t00048001');
  assert.deepEqual(parseClipboardTsv(`${res2.tsv}\r\n`), [['16/12/2026', '00048001']]);
});

test('validateCellPasteValue validates dates, integers, statuses, selects, and preserves leading zeros', () => {
  const dateCol = PLAN_COLUMNS[colIdx('dataRealizadoPa')];
  assert.deepEqual(validateCellPasteValue(dateCol, '18/03/2027', PRODUCT_CATALOG), {
    ok: true,
    normalizedValue: '2027-03-18',
  });
  assert.equal(validateCellPasteValue(dateCol, '31/02/2027', PRODUCT_CATALOG).ok, false);
  assert.equal(validateCellPasteValue(dateCol, 'data ruim', PRODUCT_CATALOG).ok, false);

  const numCol = PLAN_COLUMNS[colIdx('volumeRealizadoPiDoses')];
  assert.deepEqual(validateCellPasteValue(numCol, '49.000', PRODUCT_CATALOG), {
    ok: true,
    normalizedValue: '49000',
  });
  assert.equal(validateCellPasteValue(numCol, '-50', PRODUCT_CATALOG).ok, false);
  assert.equal(validateCellPasteValue(numCol, 'abc', PRODUCT_CATALOG).ok, false);

  const statusPiCol = PLAN_COLUMNS[colIdx('statusPi')];
  assert.deepEqual(validateCellPasteValue(statusPiCol, 'analise cq', PRODUCT_CATALOG), {
    ok: true,
    normalizedValue: 'Análise CQ',
  });
  assert.equal(validateCellPasteValue(statusPiCol, 'Status Inexistente', PRODUCT_CATALOG).ok, false);

  const orderCol = PLAN_COLUMNS[colIdx('ordemPi')];
  assert.deepEqual(validateCellPasteValue(orderCol, '00048102', PRODUCT_CATALOG), {
    ok: true,
    normalizedValue: '00048102',
  });
});

test('buildBulkPastePlan applies 10x5 matrix paste atomically (50 cells)', () => {
  const rows = makeRows(12);
  const startCol = colIdx('semanaPi'); // cols: semanaPi, dataEnvasePi, ordemPi, lotePi, maquinaEnvase
  const matrix = Array.from({ length: 10 }, (_, i) => [
    String(40 + i),
    `${String(10 + i).padStart(2, '0')}/11/2026`,
    `000900${String(i).padStart(2, '0')}`,
    `0020${String(i).padStart(2, '0')}`,
    'Quality',
  ]);

  const plan = buildBulkPastePlan({
    visibleRows: rows,
    activeCell: { rowIndex: 1, colIndex: startCol },
    ranges: [{ start: { rowIndex: 1, colIndex: startCol }, end: { rowIndex: 1, colIndex: startCol } }],
    matrix,
    products: PRODUCT_CATALOG,
    columns: PLAN_COLUMNS,
  });

  assert.equal(plan.ok, true);
  assert.equal(plan.mode, 'matrix');
  assert.equal(plan.affectedCells, 50);
  assert.equal(plan.patches.length, 10);
  assert.equal(plan.patches[0].rowId, rows[1].id);
  assert.equal(plan.patches[0].patch.ordemPi, '00090000');
  assert.equal(plan.patches[9].patch.dataEnvasePi, '2026-11-19');
});

test('buildBulkPastePlan supports single-value fill across multi-cell selection', () => {
  const rows = makeRows(4);
  const statusCol = colIdx('statusPi');
  const ranges = [
    { start: { rowIndex: 0, colIndex: statusCol }, end: { rowIndex: 2, colIndex: statusCol } },
  ];

  const plan = buildBulkPastePlan({
    visibleRows: rows,
    activeCell: { rowIndex: 0, colIndex: statusCol },
    ranges,
    matrix: [['Liberado p/ Embalo']],
    products: PRODUCT_CATALOG,
    columns: PLAN_COLUMNS,
  });

  assert.equal(plan.ok, true);
  assert.equal(plan.mode, 'single-fill');
  assert.equal(plan.affectedCells, 3);
  assert.equal(plan.patches.length, 3);
  assert.equal(plan.patches[2].patch.statusPi, 'Liberado p/ Embalo');
});

test('buildBulkPastePlan blocks ALL writes when ANY cell is invalid', () => {
  const rows = makeRows(3);
  const volCol = colIdx('volumeRealizadoPiDoses');
  const plan = buildBulkPastePlan({
    visibleRows: rows,
    activeCell: { rowIndex: 0, colIndex: volCol },
    ranges: [{ start: { rowIndex: 0, colIndex: volCol }, end: { rowIndex: 0, colIndex: volCol } }],
    matrix: [['1000'], ['INVALIDO'], ['2000']],
    products: PRODUCT_CATALOG,
    columns: PLAN_COLUMNS,
  });

  assert.equal(plan.ok, false);
  assert.equal(plan.patches.length, 0);
  assert.equal(plan.invalidCells.length, 1);
  assert.equal(plan.invalidCells[0].rowIndex, 1);
  assert.equal(plan.invalidCells[0].colKey, 'volumeRealizadoPiDoses');
});

test('buildBulkPastePlan applies auto-status PI and PA rules without overriding explicit status columns', () => {
  const rows = makeRows(3);
  // Row 0: PI > 0 -> Status PI auto-updates to Análise CQ
  const piPlan = buildBulkPastePlan({
    visibleRows: rows,
    activeCell: { rowIndex: 0, colIndex: colIdx('volumeRealizadoPiDoses') },
    ranges: [],
    matrix: [['49.000'], ['0']],
    products: PRODUCT_CATALOG,
    columns: PLAN_COLUMNS,
  });
  assert.equal(piPlan.ok, true);
  assert.equal(piPlan.statusPiAutoUpdatedCount, 1);
  const r0Patch = piPlan.patches.find((p) => p.rowId === rows[0].id);
  const r1Patch = piPlan.patches.find((p) => p.rowId === rows[1].id);
  assert.equal(r0Patch?.patch.statusPi, 'Análise CQ');
  assert.equal(r1Patch?.patch.statusPi, undefined);

  // Row 0: all 3 PA volumes > 0 -> Status PA auto-updates to Finalizado
  // Row 1: volumePaDoses, SH, L pasted WITH explicit Status PA = Em linha -> preserves Em linha
  const paStart = colIdx('volumePaDoses');
  const paPlan = buildBulkPastePlan({
    visibleRows: rows,
    activeCell: { rowIndex: 0, colIndex: paStart },
    ranges: [],
    matrix: [
      ['20.000', '1.000', '2.000'],
      ['10.000', '500', '1.000', 'Em linha'],
    ],
    products: PRODUCT_CATALOG,
    columns: PLAN_COLUMNS,
  });
  assert.equal(paPlan.ok, true);
  assert.equal(paPlan.statusPaAutoUpdatedCount, 1);
  assert.equal(paPlan.patches.find((p) => p.rowId === rows[0].id)?.patch.statusPa, 'Finalizado');
  assert.equal(paPlan.patches.find((p) => p.rowId === rows[1].id)?.patch.statusPa, 'Em linha');
});

test('buildClearSelectionPatches clears only non-empty selected cells', () => {
  const rows = makeRows(2);
  const ranges = [
    {
      start: { rowIndex: 0, colIndex: colIdx('ordemPi') },
      end: { rowIndex: 1, colIndex: colIdx('lotePi') },
    },
  ];
  const { patches, clearedCells } = buildClearSelectionPatches(rows, ranges, PLAN_COLUMNS);
  assert.equal(clearedCells, 4);
  assert.equal(patches.length, 2);
  assert.equal(patches[0].patch.ordemPi, '');
  assert.equal(patches[0].patch.lotePi, '');
});
