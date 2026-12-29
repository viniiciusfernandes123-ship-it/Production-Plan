import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BIORREATOR_OPTIONS,
  PLAN_COLUMNS,
  STATUS_PA_OPTIONS,
  STATUS_PI_OPTIONS,
} from '../types/plan';
import {
  EMPTY_FILTER_SENTINEL,
  adjustWeekendToMondayIso,
  buildDemoRows,
  buildImportPreview,
  buildPiBatchGroups,
  computeCellUpdatePatch,
  computePrevisaoLiberacaoPa,
  computeWeekNumExcel2,
  createEmptyRow,
  createMixedOrderRow,
  createNewPlanRow,
  detectProductConflicts,
  divideBy20Exact,
  duplicateRow,
  filterAndSortRows,
  formatCellValueForDisplay,
  formatConversionNumber,
  formatDateForDisplay,
  formatIntegerWithThousandDots,
  formatRowsToTsv,
  getPiBatchGroupKey,
  getSkuPaVariantsForProduct,
  getUniqueColumnValues,
  isNonStandardStatus,
  mapMatrixToIncomingRows,
  normalizeCellString,
  parseDelimitedMatrix,
  parseFlexibleNumber,
  resolveColumnKeyFromHeader,
  stripThousandSeparatorsForStorage,
} from './planLogic';

const EXPECTED_HEADERS = [
  'SKU PI',
  'Biorreator',
  'Produto',
  'Plano Demanda PI (Doses)',
  'Plano Demanda PI (SH)',
  'Plano Volume PI (Doses)',
  'Plano Volume PI (Sachê)',
  'Volume realizado PI (Doses)',
  'Semana (PI)',
  'Data de envase (PI)',
  'Ordem (PI)',
  'Lote (PI)',
  'Máquina de Envase',
  'Status PI',
  'SKU PA',
  "SH's Realizados (PI)",
  'Plano Demanda PA (Doses)',
  'Plano Volume PA (Doses)',
  'Semana (PA)',
  'Previsão de liberação (PA)',
  'Data Realizado (PA)',
  'Ordem (PA)',
  'Lote (PA)',
  'Volume PA (Doses)',
  'Volume PA (SH)',
  'Volume PA (L)',
  'Status PA',
  'Detalhes de plano',
  'Volumes (Litros) (PI)',
  'Volume (Doses) (PI)',
  'Biorreator / Escala impactada',
  'Tipo de perda (PI)',
  'Comentários (PI)',
  'Volumes (Litros) (PA)',
  'Volume (Doses) (PA)',
  'Tipo de perda (PA)',
  'Comentários (PA)',
];

test('contains all 37 mandatory columns in the exact official sequence', () => {
  assert.equal(PLAN_COLUMNS.length, 37);
  assert.deepEqual(
    PLAN_COLUMNS.map((c) => c.label),
    EXPECTED_HEADERS,
  );
  assert.deepEqual(
    PLAN_COLUMNS.map((c) => c.index),
    Array.from({ length: 37 }, (_, i) => i + 1),
  );
  assert.equal(PLAN_COLUMNS[29].key, 'perdaPiDoses');
  assert.equal(PLAN_COLUMNS[30].key, 'biorreatorImpactadoPi');
  assert.equal(PLAN_COLUMNS[30].index, 31);
  assert.equal(PLAN_COLUMNS[30].tone, 'loss_pi');
  assert.equal(PLAN_COLUMNS[31].key, 'tipoPerdaPi');
  assert.equal(PLAN_COLUMNS[31].index, 32);
  assert.equal(PLAN_COLUMNS[33].key, 'perdaPaLitros');
  assert.equal(PLAN_COLUMNS[33].index, 34);
  assert.equal(PLAN_COLUMNS[36].key, 'comentariosPa');
  assert.equal(PLAN_COLUMNS[36].index, 37);
});

test('preserves leading zeros in orders, batches, and SKUs', () => {
  const row = createEmptyRow(0, {
    skuPi: '001045',
    ordemPi: '00048102',
    lotePi: '000907',
    skuPa: '008910',
    ordemPa: '00079011',
    lotePa: '000812',
  });
  assert.equal(row.skuPi, '001045');
  assert.equal(row.ordemPi, '00048102');
  assert.equal(row.lotePi, '000907');
  assert.equal(row.skuPa, '008910');
  assert.equal(row.ordemPa, '00079011');
  assert.equal(row.lotePa, '000812');

  const dup = duplicateRow(row, 1);
  assert.notEqual(dup.id, row.id);
  assert.equal(dup.ordemPi, '00048102');
  assert.equal(dup.lotePi, '000907');
});

test('normalizeCellString enforces max length bounds from blueprint', () => {
  const longComment = 'x'.repeat(2500);
  assert.equal(normalizeCellString(longComment, 'comentariosPi').length, 2000);
  const longOrder = '0'.repeat(200);
  assert.equal(normalizeCellString(longOrder, 'ordemPi').length, 120);
});

test('parseFlexibleNumber handles pt-BR and plain numeric formats', () => {
  assert.equal(parseFlexibleNumber('248500'), 248500);
  assert.equal(parseFlexibleNumber('15.000'), 15000);
  assert.equal(parseFlexibleNumber('15.000,50'), 15000.5);
  assert.equal(parseFlexibleNumber('37,3'), 37.3);
  assert.equal(parseFlexibleNumber('1,250.75'), 1250.75);
  assert.equal(parseFlexibleNumber(''), null);
  assert.equal(parseFlexibleNumber('abc'), null);
});

test('filterAndSortRows sorts numerically and keeps empty cells last', () => {
  const rows = [
    createEmptyRow(0, { produto: 'B', planoVolumePiDoses: '100000' }, 'r1'),
    createEmptyRow(1, { produto: 'A', planoVolumePiDoses: '' }, 'r2'),
    createEmptyRow(2, { produto: 'C', planoVolumePiDoses: '25000' }, 'r3'),
    createEmptyRow(3, { produto: 'D', planoVolumePiDoses: '250000' }, 'r4'),
  ];

  const asc = filterAndSortRows(rows, {}, { key: 'planoVolumePiDoses', direction: 'asc' });
  assert.deepEqual(
    asc.map((r) => r.id),
    ['r3', 'r1', 'r4', 'r2'],
  );

  const desc = filterAndSortRows(rows, {}, { key: 'planoVolumePiDoses', direction: 'desc' });
  assert.deepEqual(
    desc.map((r) => r.id),
    ['r4', 'r1', 'r3', 'r2'],
  );

  const onlyEmpty = filterAndSortRows(rows, {
    planoVolumePiDoses: { selectedValues: [EMPTY_FILTER_SENTINEL] },
  }, null);
  assert.deepEqual(onlyEmpty.map((r) => r.id), ['r2']);
});

test('getUniqueColumnValues counts unique values including empty sentinel', () => {
  const rows = buildDemoRows();
  const statuses = getUniqueColumnValues(rows, 'statusPi');
  assert.equal(statuses.find((s) => s.label === 'Liberado p/ Embalo')?.count, 2);
  assert.equal(statuses.find((s) => s.label === 'Envase programado')?.count, 2);
});

test('parseDelimitedMatrix and mapMatrixToIncomingRows support headers and multiline quotes', () => {
  const tsv = [
    'Ordem (PI)\tLote (PI)\tComentários (PI)',
    '00048102\t001240\t"Linha 1\nLinha 2"',
    '00099900\t000012\tOK',
  ].join('\n');

  const matrix = parseDelimitedMatrix(tsv, '\t');
  assert.equal(matrix.length, 3);
  assert.equal(matrix[1][2], 'Linha 1\nLinha 2');

  const mapped = mapMatrixToIncomingRows(matrix, 0);
  assert.equal(mapped.detectedHeader, true);
  assert.equal(mapped.rows.length, 2);
  assert.equal(mapped.rows[0].ordemPi, '00048102');
  assert.equal(mapped.rows[1].lotePi, '000012');
});

test('buildImportPreview supports mixed orders, updates without duplicates, and preserves filled values', () => {
  const existing = buildDemoRows(); // first two share ordemPi 00048102 with skuPa 1000613 (Nacional) vs 1000636 (Paraguai)

  const summary = buildImportPreview(
    [
      // Matches fraction 1/2 by ordemPi + skuPi + skuPa; leaves produto blank -> MUST NOT overwrite produto
      {
        ordemPi: '00048102',
        skuPi: '2000269',
        skuPa: '1000613',
        produto: '',
        statusPa: 'Concluído',
        perdaPaDoses: '250',
      },
      // Matches fraction 2/2 and fills PA realized volume later -> auto-calculates volumePaSh (19900 / 20 = 995)
      {
        ordemPi: '00048102',
        skuPi: '2000269',
        skuPa: '1000636',
        volumePaDoses: '19900',
        statusPa: 'Liberado',
      },
      // Brand new Masterfix row with only produto -> fills empty defaults & sachê, never fills realized volume
      {
        ordemPi: '00055501',
        produto: 'MASTERFIX L DUAL FORCE (2000ML)',
      },
    ],
    existing,
    {
      matchStrategy: 'ordemPi_skuPi_skuPa',
      overwriteWithBlanks: false,
    },
  );

  assert.equal(summary.toCreate, 1);
  assert.equal(summary.toUpdate, 2);
  assert.equal(summary.toSkip, 0);

  const firstUpdate = summary.items[0];
  assert.equal(firstUpdate.existingRowId, 'demo_row_1');
  assert.equal(firstUpdate.merged.produto, 'MASTERFIX L PREMIER (2000 ML)');
  assert.equal(firstUpdate.merged.statusPa, 'Concluído');
  // Recording loss never alters realized volume automatically
  assert.equal(firstUpdate.merged.volumePaDoses, '29800');
  assert.equal(firstUpdate.merged.perdaPaDoses, '250');

  const secondUpdate = summary.items[1];
  assert.equal(secondUpdate.existingRowId, 'demo_row_2');
  assert.equal(secondUpdate.merged.volumePaDoses, '19900');
  assert.equal(secondUpdate.merged.volumePaSh, '995');

  const created = summary.items[2];
  assert.equal(created.merged.skuPi, '2000268');
  assert.equal(created.merged.skuPa, '1000617');
  assert.equal(created.merged.planoVolumePiDoses, '49954');
  assert.equal(created.merged.planoVolumePiSache, '2497,7');
  assert.equal(created.merged.planoDemandaPiDoses, '49954');
  assert.equal(created.merged.planoDemandaPiSh, '2497,7');
  assert.equal(created.merged.planoDemandaPaDoses, '49954');
  assert.equal(created.merged.planoVolumePaDoses, '49954');
  assert.equal(created.merged.volumeRealizadoPiDoses, '');
  assert.equal(created.merged.shsRealizadosPi, '');
  assert.equal(created.merged.volumePaDoses, '');
});

test('buildDemoRows contains only real Masterfix products and no fictional products', () => {
  const demo = buildDemoRows();
  assert.ok(demo.length > 0);
  const allowed = new Set(['MASTERFIX L PREMIER (2000 ML)', 'MASTERFIX L DUAL FORCE (2000ML)']);
  for (const row of demo) {
    assert.ok(allowed.has(row.produto), `Unexpected product in demo rows: ${row.produto}`);
  }
});

test('formatRowsToTsv round-trips column headers and leading zeros', () => {
  const demo = buildDemoRows().slice(0, 2);
  const tsv = formatRowsToTsv(demo, true);
  const matrix = parseDelimitedMatrix(tsv, '\t');
  assert.equal(matrix[0].length, 37);
  const mapped = mapMatrixToIncomingRows(matrix, 0);
  assert.equal(mapped.detectedHeader, true);
  assert.equal(mapped.rows[0].ordemPi, '00048102');
  assert.equal(mapped.rows[1].ordemPi, '00048102');
  assert.equal(resolveColumnKeyFromHeader("SH's Realizados (PI)"), 'shsRealizadosPi');
  assert.equal(resolveColumnKeyFromHeader('Biorreator / Escala impactada'), 'biorreatorImpactadoPi');
  assert.equal(formatDateForDisplay('2026-12-23'), '23/12/2026');
});

test('selecting Masterfix Premier auto-fills empty SKU PI, Nacional SKU PA, default volume PI, planned demands/volumes and sachês', () => {
  const empty = createEmptyRow(0);
  const patch = computeCellUpdatePatch(empty, 'produto', 'MASTERFIX L PREMIER (2000 ML)');
  assert.equal(patch.produto, 'MASTERFIX L PREMIER (2000 ML)');
  assert.equal(patch.skuPi, '2000269');
  assert.equal(patch.skuPa, '1000613');
  assert.equal(patch.planoVolumePiDoses, '50027');
  assert.equal(patch.planoVolumePiSache, '2501,35');
  assert.equal(patch.planoDemandaPiDoses, '50027');
  assert.equal(patch.planoDemandaPiSh, '2501,35');
  assert.equal(patch.planoDemandaPaDoses, '50027');
  assert.equal(patch.planoVolumePaDoses, '50027');
  assert.equal(patch.volumeRealizadoPiDoses, undefined);
  assert.equal(patch.volumePaDoses, undefined);

  const variants = getSkuPaVariantsForProduct('MASTERFIX L PREMIER (2000 ML)');
  assert.deepEqual(variants, [
    { market: 'Nacional', skuPa: '1000613' },
    { market: 'Paraguai', skuPa: '1000636' },
    { market: 'Europa', skuPa: '1000660' },
  ]);
});

test('selecting Masterfix Dual Force auto-fills empty SKU PI, Nacional SKU PA, default volume PI, planned demands/volumes and sachês', () => {
  const empty = createEmptyRow(0);
  const patch = computeCellUpdatePatch(empty, 'produto', 'MASTERFIX L DUAL FORCE (2000ML)');
  assert.equal(patch.produto, 'MASTERFIX L DUAL FORCE (2000ML)');
  assert.equal(patch.skuPi, '2000268');
  assert.equal(patch.skuPa, '1000617');
  assert.equal(patch.planoVolumePiDoses, '49954');
  assert.equal(patch.planoVolumePiSache, '2497,7');
  assert.equal(patch.planoDemandaPiDoses, '49954');
  assert.equal(patch.planoDemandaPiSh, '2497,7');
  assert.equal(patch.planoDemandaPaDoses, '49954');
  assert.equal(patch.planoVolumePaDoses, '49954');
  assert.equal(patch.volumeRealizadoPiDoses, undefined);
  assert.equal(patch.volumePaDoses, undefined);

  const variants = getSkuPaVariantsForProduct('MASTERFIX L DUAL FORCE (2000ML)');
  assert.deepEqual(variants, [
    { market: 'Nacional', skuPa: '1000617' },
    { market: 'Paraguai', skuPa: '1000622' },
  ]);
});

test('never overwrites existing values when selecting a product or keeping Paraguai/Europa SKU PA', () => {
  const filled = createEmptyRow(0, {
    produto: 'MASTERFIX L PREMIER (2000 ML)',
    skuPi: '2000269',
    skuPa: '1000660', // Europa chosen manually
    planoVolumePiDoses: '48000',
    planoVolumePiSache: '2399',
    planoDemandaPiDoses: '45000',
    planoDemandaPiSh: '2250',
    planoDemandaPaDoses: '44000',
    planoVolumePaDoses: '43000',
  });

  // Changing SKU PA to Paraguai stays Paraguai and never touches volumes
  const pyPatch = computeCellUpdatePatch(filled, 'skuPa', '1000636');
  assert.deepEqual(pyPatch, { skuPa: '1000636' });

  // Re-selecting Premier MUST NOT revert SKU PA to Nacional or overwrite any filled volume
  const withPy = { ...filled, skuPa: '1000636' };
  assert.equal(detectProductConflicts(withPy, 'MASTERFIX L PREMIER (2000 ML)'), null);
  const reselectPatch = computeCellUpdatePatch(withPy, 'produto', 'MASTERFIX L PREMIER (2000 ML)');
  assert.deepEqual(reselectPatch, { produto: 'MASTERFIX L PREMIER (2000 ML)' });
});

test('detects conflicts when switching to a different product and respects replaceExisting flag', () => {
  const premier = createEmptyRow(0, {
    produto: 'MASTERFIX L PREMIER (2000 ML)',
    skuPi: '2000269',
    skuPa: '1000660',
    planoVolumePiDoses: '50027',
    planoVolumePiSache: '2501,35',
    planoDemandaPiDoses: '50027',
    planoDemandaPiSh: '2501,35',
    planoDemandaPaDoses: '50027',
    planoVolumePaDoses: '50027',
    volumeRealizadoPiDoses: '49000',
    shsRealizadosPi: '2450',
  });

  const info = detectProductConflicts(premier, 'MASTERFIX L DUAL FORCE (2000ML)');
  assert.ok(info);
  assert.deepEqual(
    info.conflicts.map((c) => c.key),
    ['skuPi', 'skuPa', 'planoVolumePiDoses'],
  );

  // Keeping existing values leaves SKU PI/PA/volumes untouched
  const keepPatch = computeCellUpdatePatch(premier, 'produto', 'MASTERFIX L DUAL FORCE (2000ML)', undefined, {
    replaceExisting: false,
  });
  assert.deepEqual(keepPatch, { produto: 'MASTERFIX L DUAL FORCE (2000ML)' });

  // Replacing updates planned defaults & auto sachê, preserving already-filled demand/PA volumes and never touching realized volumes
  const replacePatch = computeCellUpdatePatch(premier, 'produto', 'MASTERFIX L DUAL FORCE (2000ML)', undefined, {
    replaceExisting: true,
  });
  assert.deepEqual(replacePatch, {
    produto: 'MASTERFIX L DUAL FORCE (2000ML)',
    skuPi: '2000268',
    skuPa: '1000617',
    planoVolumePiDoses: '49954',
    planoVolumePiSache: '2497,7',
  });
});

test('exact divideBy20Exact avoids arbitrary rounding and never fills zero for empty/invalid', () => {
  assert.equal(divideBy20Exact('2000'), '100');
  assert.equal(divideBy20Exact('50027'), '2501,35');
  assert.equal(divideBy20Exact('49954'), '2497,7');
  assert.equal(divideBy20Exact('1,5'), '0,075');
  assert.equal(divideBy20Exact('0,01'), '0,0005');
  assert.equal(divideBy20Exact(''), '');
  assert.equal(divideBy20Exact('abc'), '');
  assert.equal(formatConversionNumber(2000 / 20), '100');
});

test('updates conversion when source changes, clears auto target on empty source, and preserves manual overrides', () => {
  const row = createEmptyRow(0);
  // Empty -> fills exact /20 and suggests empty planned demand/PA fields (never realized)
  assert.deepEqual(computeCellUpdatePatch(row, 'planoDemandaPiDoses', '20000'), {
    planoDemandaPiDoses: '20000',
    planoDemandaPiSh: '1000',
    planoDemandaPaDoses: '20000',
  });
  assert.deepEqual(computeCellUpdatePatch(row, 'planoVolumePiDoses', '50027'), {
    planoVolumePiDoses: '50027',
    planoVolumePiSache: '2501,35',
    planoDemandaPiDoses: '50027',
    planoDemandaPiSh: '2501,35',
    planoDemandaPaDoses: '50027',
    planoVolumePaDoses: '50027',
  });
  assert.deepEqual(computeCellUpdatePatch(row, 'volumeRealizadoPiDoses', '40000'), {
    volumeRealizadoPiDoses: '40000',
    shsRealizadosPi: '2000',
    statusPi: 'Análise CQ',
  });
  assert.deepEqual(computeCellUpdatePatch(row, 'volumePaDoses', '15.000'), {
    volumePaDoses: '15000',
    volumePaSh: '750',
  });
  const rowWithPaSh = createEmptyRow(0, { volumePaDoses: '15000', volumePaSh: '750' });
  assert.deepEqual(computeCellUpdatePatch(rowWithPaSh, 'volumePaL', '1500'), {
    volumePaL: '1500',
    statusPa: 'Finalizado',
  });

  // Auto-calculated target updates when source changes (preserving filled planoDemandaPaDoses)
  const autoRow = createEmptyRow(0, {
    planoDemandaPiDoses: '20000',
    planoDemandaPiSh: '1000',
    planoDemandaPaDoses: '20000',
    volumePaDoses: '15000',
    volumePaSh: '750',
  });
  assert.deepEqual(computeCellUpdatePatch(autoRow, 'planoDemandaPiDoses', '40000'), {
    planoDemandaPiDoses: '40000',
    planoDemandaPiSh: '2000',
  });
  // Clearing source clears auto-calculated target (never fills 0)
  assert.deepEqual(computeCellUpdatePatch(autoRow, 'volumePaDoses', ''), {
    volumePaDoses: '',
    volumePaSh: '',
  });

  // Manually overridden target is preserved when source changes or clears
  const withManual = createEmptyRow(0, {
    planoDemandaPiDoses: '20000',
    planoDemandaPiSh: '999',
    planoDemandaPaDoses: '18500',
    planoVolumePiDoses: '50027',
    planoVolumePiSache: '2500',
    planoVolumePaDoses: '48000',
    volumeRealizadoPiDoses: '40000',
    shsRealizadosPi: '1980',
    volumePaDoses: '15000',
    volumePaSh: '740',
  });
  assert.deepEqual(computeCellUpdatePatch(withManual, 'planoDemandaPiDoses', '30000'), {
    planoDemandaPiDoses: '30000',
  });
  assert.deepEqual(computeCellUpdatePatch(withManual, 'planoVolumePiDoses', '49954'), {
    planoVolumePiDoses: '49954',
  });
  assert.deepEqual(computeCellUpdatePatch(withManual, 'volumeRealizadoPiDoses', '42000'), {
    volumeRealizadoPiDoses: '42000',
    statusPi: 'Análise CQ',
  });
  assert.deepEqual(computeCellUpdatePatch(withManual, 'volumePaDoses', ''), {
    volumePaDoses: '',
  });

  // Direct manual edit on calculated fields always succeeds without touching dose fields
  assert.deepEqual(computeCellUpdatePatch(withManual, 'planoVolumePiSache', '2510'), {
    planoVolumePiSache: '2510',
  });
});

test('supports custom product added dynamically to catalog', () => {
  const customCatalog = [
    {
      id: 'prod_custom',
      name: 'NOVO TESTE (1000 ML)',
      skuPi: '2009999',
      skuPaNacional: '1009991',
      skuPaVariants: [
        { market: 'Nacional', skuPa: '1009991' },
        { market: 'Paraguai', skuPa: '1009992' },
      ],
      volumePadraoPi: '1000',
    },
  ];
  const empty = createEmptyRow(0);
  const patch = computeCellUpdatePatch(empty, 'produto', 'NOVO TESTE (1000 ML)', customCatalog);
  assert.deepEqual(patch, {
    produto: 'NOVO TESTE (1000 ML)',
    skuPi: '2009999',
    skuPa: '1009991',
    planoVolumePiDoses: '1000',
    planoVolumePiSache: '50',
    planoDemandaPiDoses: '1000',
    planoDemandaPiSh: '50',
    planoDemandaPaDoses: '1000',
    planoVolumePaDoses: '1000',
  });
});

test('defines exact exclusive lists for Status PI, Status PA, and the 16 bioreactors', () => {
  assert.deepEqual(STATUS_PI_OPTIONS, [
    'Envase programado',
    'Análise CQ',
    'Liberado p/ Embalo',
    'Reprovado',
    'Envase Cancelado',
  ]);
  assert.deepEqual(STATUS_PA_OPTIONS, [
    'Envase programado',
    'Análise CQ',
    'Reprovado',
    'Em linha',
    'Finalizado',
    'Envase Cancelado',
  ]);
  assert.deepEqual(BIORREATOR_OPTIONS, [
    'BIO-01 (100L)',
    'BIO-02 (100L)',
    'BIO-03 (100L)',
    'BIO-04 (100L)',
    'BIO-05 (100L)',
    'BIO-06 (500L)',
    'BIO-07 (500L)',
    'BIO-08 (500L)',
    'BIO-09 (500L)',
    'BIO-10 (500L)',
    'BIO-11 (5000L)',
    'BIO-12 (5000L)',
    'BIO-13 (5000L)',
    'BIO-14 (5000L)',
    'BIO-15 (3000L)',
    'BIO-16 (3000L)',
  ]);
});

test('createNewPlanRow sets exact defaults (Envase programado, Quality, empty Biorreator) without affecting imports', () => {
  const row = createNewPlanRow(0);
  assert.equal(row.statusPi, 'Envase programado');
  assert.equal(row.statusPa, 'Envase programado');
  assert.equal(row.maquinaEnvase, 'Quality');
  assert.equal(row.biorreator, '');
  assert.equal(row.produto, '');

  // Status PI and Status PA remain independent when changed or cleared
  assert.deepEqual(computeCellUpdatePatch(row, 'statusPi', 'Liberado p/ Embalo'), {
    statusPi: 'Liberado p/ Embalo',
  });
  assert.deepEqual(computeCellUpdatePatch(row, 'statusPa', 'Em linha'), {
    statusPa: 'Em linha',
  });
  assert.deepEqual(computeCellUpdatePatch(row, 'statusPi', ''), {
    statusPi: '',
  });
  assert.deepEqual(computeCellUpdatePatch(row, 'maquinaEnvase', 'Outra Máquina'), {
    maquinaEnvase: 'Outra Máquina',
  });
  assert.deepEqual(computeCellUpdatePatch(row, 'biorreator', 'BIO-15 (3000L)'), {
    biorreator: 'BIO-15 (3000L)',
  });

  // Product selection after row creation preserves defaults and fills SKU/volume
  const afterProduct = computeCellUpdatePatch(row, 'produto', 'MASTERFIX L PREMIER (2000 ML)');
  assert.deepEqual(afterProduct, {
    produto: 'MASTERFIX L PREMIER (2000 ML)',
    skuPi: '2000269',
    skuPa: '1000613',
    planoVolumePiDoses: '50027',
    planoVolumePiSache: '2501,35',
    planoDemandaPiDoses: '50027',
    planoDemandaPiSh: '2501,35',
    planoDemandaPaDoses: '50027',
    planoVolumePaDoses: '50027',
  });
});

test('flags non-standard statuses for review without modifying imported or existing values', () => {
  assert.equal(isNonStandardStatus('statusPi', ''), false);
  assert.equal(isNonStandardStatus('statusPi', 'Envase programado'), false);
  assert.equal(isNonStandardStatus('statusPi', 'Liberado p/ Embalo'), false);
  assert.equal(isNonStandardStatus('statusPi', 'Em linha'), true); // PA-only status
  assert.equal(isNonStandardStatus('statusPi', 'Status Antigo'), true);

  assert.equal(isNonStandardStatus('statusPa', ''), false);
  assert.equal(isNonStandardStatus('statusPa', 'Finalizado'), false);
  assert.equal(isNonStandardStatus('statusPa', 'Liberado p/ Embalo'), true); // PI-only status
  assert.equal(isNonStandardStatus('statusPa', 'Concluído'), true);

  // Import preserves custom statuses, machines, and bioreactors verbatim
  const summary = buildImportPreview(
    [
      {
        ordemPi: '00090001',
        statusPi: 'Legado PI',
        statusPa: 'Legado PA',
        maquinaEnvase: 'Linha X',
        biorreator: 'BIO-ANTIGO',
      },
      {
        ordemPi: '00090002',
      },
    ],
    [],
    { matchStrategy: 'always_new', overwriteWithBlanks: false },
  );

  assert.equal(summary.items[0].merged.statusPi, 'Legado PI');
  assert.equal(summary.items[0].merged.statusPa, 'Legado PA');
  assert.equal(summary.items[0].merged.maquinaEnvase, 'Linha X');
  assert.equal(summary.items[0].merged.biorreator, 'BIO-ANTIGO');
  // Blank imported fields are never overwritten with defaults automatically
  assert.equal(summary.items[1].merged.statusPi, '');
  assert.equal(summary.items[1].merged.statusPa, '');
  assert.equal(summary.items[1].merged.maquinaEnvase, '');
  assert.equal(summary.items[1].merged.biorreator, '');
});

test('computeWeekNumExcel2 matches Excel =WEEKNUM(date, 2) exactly', () => {
  // Prompt examples
  assert.equal(computeWeekNumExcel2('2027-03-08'), '11');
  assert.equal(computeWeekNumExcel2('08/03/2027'), '11');
  assert.equal(computeWeekNumExcel2('2027-03-17'), '12');
  assert.equal(computeWeekNumExcel2('17/03/2027'), '12');

  // Week 1 boundary (2027-01-01 is Friday -> wk 1; 2027-01-03 is Sun -> wk 1; 2027-01-04 is Mon -> wk 2)
  assert.equal(computeWeekNumExcel2('2027-01-01'), '1');
  assert.equal(computeWeekNumExcel2('2027-01-03'), '1');
  assert.equal(computeWeekNumExcel2('2027-01-04'), '2');

  // Year boundary 2026 (2026-01-01 is Thursday)
  assert.equal(computeWeekNumExcel2('2026-12-16'), '51');
  assert.equal(computeWeekNumExcel2('2026-12-25'), '52');
  assert.equal(computeWeekNumExcel2('2026-12-29'), '53');

  // Empty & invalid dates
  assert.equal(computeWeekNumExcel2(''), '');
  assert.equal(computeWeekNumExcel2('abc'), '');
  assert.equal(computeWeekNumExcel2('2027-02-30'), '');
  assert.equal(computeWeekNumExcel2('32/13/2027'), '');
});

test('computePrevisaoLiberacaoPa handles weekdays, Saturday/Sunday analysis start, and weekend release adjustment', () => {
  // Envase on Monday 08/03/2027 -> +2 = Wed 10/03 -> +7 = Wed 17/03 (Semana PA = 12)
  assert.equal(computePrevisaoLiberacaoPa('2027-03-08'), '2027-03-17');
  assert.equal(computeWeekNumExcel2(computePrevisaoLiberacaoPa('2027-03-08')), '12');

  // Analysis start on Saturday: Thursday 11/03/2027 -> +2 = Sat 13/03 -> Mon 15/03 -> +7 = Mon 22/03
  assert.equal(computePrevisaoLiberacaoPa('2027-03-11'), '2027-03-22');

  // Analysis start on Sunday (prompt example): Friday 12/03/2027 -> +2 = Sun 14/03 -> Mon 15/03 -> +7 = Mon 22/03
  assert.equal(computePrevisaoLiberacaoPa('2027-03-12'), '2027-03-22');
  assert.equal(computePrevisaoLiberacaoPa('12/03/2027'), '2027-03-22');

  // Direct weekend adjustment for release dates landing on Saturday or Sunday
  assert.equal(adjustWeekendToMondayIso('2027-03-13'), '2027-03-15'); // Sat -> Mon
  assert.equal(adjustWeekendToMondayIso('2027-03-14'), '2027-03-15'); // Sun -> Mon
  assert.equal(adjustWeekendToMondayIso('2027-03-15'), '2027-03-15'); // Mon unchanged

  // Empty & invalid
  assert.equal(computePrevisaoLiberacaoPa(''), '');
  assert.equal(computePrevisaoLiberacaoPa('2027-02-29'), '');
});

test('automates Semana PI, Previsão PA, and Semana PA sequence on edit and preserves manual overrides', () => {
  const newRow = createNewPlanRow(0);
  assert.equal(newRow.dataEnvasePi, '');
  assert.equal(newRow.semanaPi, '');
  assert.equal(newRow.previsaoLiberacaoPa, '');
  assert.equal(newRow.semanaPa, '');

  // Entering Data de envase (PI) fills all three in sequence
  const firstPatch = computeCellUpdatePatch(newRow, 'dataEnvasePi', '2027-03-12');
  assert.deepEqual(firstPatch, {
    dataEnvasePi: '2027-03-12',
    semanaPi: '11',
    previsaoLiberacaoPa: '2027-03-22',
    semanaPa: '13',
  });

  // Changing Data de envase (PI) recalculates all auto-calculated fields
  const rowAfterFirst = { ...newRow, ...firstPatch };
  const secondPatch = computeCellUpdatePatch(rowAfterFirst, 'dataEnvasePi', '2027-03-08');
  assert.deepEqual(secondPatch, {
    dataEnvasePi: '2027-03-08',
    semanaPi: '11',
    previsaoLiberacaoPa: '2027-03-17',
    semanaPa: '12',
  });

  // Clearing Data de envase (PI) clears auto-calculated targets
  const rowAfterSecond = { ...rowAfterFirst, ...secondPatch };
  assert.deepEqual(computeCellUpdatePatch(rowAfterSecond, 'dataEnvasePi', ''), {
    dataEnvasePi: '',
    semanaPi: '',
    previsaoLiberacaoPa: '',
    semanaPa: '',
  });

  // Direct manual edit of Previsão de liberação (PA) updates auto Semana (PA)
  const manualPrevPatch = computeCellUpdatePatch(rowAfterSecond, 'previsaoLiberacaoPa', '2027-03-25');
  assert.deepEqual(manualPrevPatch, {
    previsaoLiberacaoPa: '2027-03-25',
    semanaPa: '13',
  });

  // Changing Data de envase (PI) preserves manually adjusted Previsão PA and its Semana PA
  const withManualPrev = { ...rowAfterSecond, ...manualPrevPatch };
  assert.deepEqual(computeCellUpdatePatch(withManualPrev, 'dataEnvasePi', '2027-03-19'), {
    dataEnvasePi: '2027-03-19',
    semanaPi: '12',
  });

  // Manually overridden Semana PI and Semana PA are preserved even when dates change
  const withManualWeeks = {
    ...rowAfterSecond,
    semanaPi: '99',
    semanaPa: '88',
  };
  assert.deepEqual(computeCellUpdatePatch(withManualWeeks, 'dataEnvasePi', '2027-03-19'), {
    dataEnvasePi: '2027-03-19',
    previsaoLiberacaoPa: '2027-03-29',
  });
  assert.deepEqual(computeCellUpdatePatch(withManualWeeks, 'previsaoLiberacaoPa', '2027-04-01'), {
    previsaoLiberacaoPa: '2027-04-01',
  });

  // Editing Data Realizado (PA) NEVER modifies Semana (PA)
  const rowWithoutForecast = {
    ...newRow,
    dataEnvasePi: '',
    previsaoLiberacaoPa: '',
    semanaPa: '',
  };
  assert.deepEqual(computeCellUpdatePatch(rowWithoutForecast, 'dataRealizadoPa', '2027-03-20'), {
    dataRealizadoPa: '2027-03-20',
  });
  assert.deepEqual(computeCellUpdatePatch(rowAfterSecond, 'dataRealizadoPa', '2027-04-10'), {
    dataRealizadoPa: '2027-04-10',
  });
});

test('import preserves imported dates/weeks/forecasts verbatim and fills only empty targets', () => {
  const existing = [
    createEmptyRow(0, {
      ordemPi: '00077001',
      dataEnvasePi: '2027-03-08',
      semanaPi: '11',
      previsaoLiberacaoPa: '2027-03-25', // manual/imported forecast
      semanaPa: '13',
    }, 'ex_1'),
    createEmptyRow(1, {
      ordemPi: '00077002',
    }, 'ex_2'),
  ];

  const summary = buildImportPreview(
    [
      // Create with only Data de envase (PI) -> fills empty semanaPi, previsaoLiberacaoPa, semanaPa
      {
        ordemPi: '00088001',
        dataEnvasePi: '2027-03-12',
      },
      // Create with explicit imported values -> preserves every single imported value
      {
        ordemPi: '00088002',
        dataEnvasePi: '2027-03-12',
        semanaPi: '15',
        previsaoLiberacaoPa: '2027-04-02',
        semanaPa: '14',
      },
      // Update existing row with manual forecast -> preserves manual forecast and week
      {
        ordemPi: '00077001',
        comentariosPi: 'Atualizado via importação',
      },
      // Update existing blank row with Data de envase (PI) -> fills empty targets
      {
        ordemPi: '00077002',
        dataEnvasePi: '2027-03-08',
      },
    ],
    existing,
    { matchStrategy: 'ordemPi_only', overwriteWithBlanks: false },
  );

  const createdAuto = summary.items[0];
  assert.equal(createdAuto.action, 'create');
  assert.equal(createdAuto.merged.semanaPi, '11');
  assert.equal(createdAuto.merged.previsaoLiberacaoPa, '2027-03-22');
  assert.equal(createdAuto.merged.semanaPa, '13');

  const createdManual = summary.items[1];
  assert.equal(createdManual.action, 'create');
  assert.equal(createdManual.merged.semanaPi, '15');
  assert.equal(createdManual.merged.previsaoLiberacaoPa, '2027-04-02');
  assert.equal(createdManual.merged.semanaPa, '14');

  const updatedPreserved = summary.items[2];
  assert.equal(updatedPreserved.action, 'update');
  assert.equal(updatedPreserved.merged.previsaoLiberacaoPa, '2027-03-25');
  assert.equal(updatedPreserved.merged.semanaPa, '13');

  const updatedAuto = summary.items[3];
  assert.equal(updatedAuto.action, 'update');
  assert.equal(updatedAuto.merged.semanaPi, '11');
  assert.equal(updatedAuto.merged.previsaoLiberacaoPa, '2027-03-17');
  assert.equal(updatedAuto.merged.semanaPa, '12');
});

test('buildDemoRows dates and weeks stay consistent with WEEKNUM(..., 2) and 2+7 business adjustment', () => {
  const demo = buildDemoRows();
  for (const row of demo) {
    assert.equal(row.semanaPi, computeWeekNumExcel2(row.dataEnvasePi));
    assert.equal(row.previsaoLiberacaoPa, computePrevisaoLiberacaoPa(row.dataEnvasePi));
    assert.equal(row.semanaPa, computeWeekNumExcel2(row.previsaoLiberacaoPa));
  }
});

test('supports bulk creation of 50 independent rows with unique IDs and defaults', () => {
  const rows = Array.from({ length: 50 }, (_, idx) =>
    createNewPlanRow(idx, idx === 0
      ? { produto: 'MASTERFIX L PREMIER (2000 ML)', dataEnvasePi: '2027-03-08', ordemPi: '00050001' }
      : idx === 1
        ? { produto: 'MASTERFIX L DUAL FORCE (2000ML)', dataEnvasePi: '2027-03-19', ordemPi: '00050002' }
        : undefined),
  );
  assert.equal(rows.length, 50);
  const uniqueIds = new Set(rows.map((r) => r.id));
  assert.equal(uniqueIds.size, 50);
  // Defaults applied to every row
  for (const r of rows) {
    assert.equal(r.statusPi, 'Envase programado');
    assert.equal(r.statusPa, 'Envase programado');
    assert.equal(r.maquinaEnvase, 'Quality');
  }
  // Date from row 0 is never copied to other rows
  assert.equal(rows[0].dataEnvasePi, '2027-03-08');
  assert.equal(rows[1].dataEnvasePi, '2027-03-19');
  assert.equal(rows[2].dataEnvasePi, '');
  assert.equal(rows[49].dataEnvasePi, '');
});

test('creates mixed orders sharing PI batch without duplicating PI physical volume or flagging as duplicate', () => {
  const baseRow = createNewPlanRow(0, {
    skuPi: '2000269',
    biorreator: 'BIO-11 (5000L)',
    produto: 'MASTERFIX L PREMIER (2000 ML)',
    planoDemandaPiDoses: '50027',
    planoDemandaPiSh: '2501,35',
    planoVolumePiDoses: '50027',
    planoVolumePiSache: '2501,35',
    volumeRealizadoPiDoses: '49800',
    shsRealizadosPi: '2490',
    semanaPi: '11',
    dataEnvasePi: '2027-03-12',
    ordemPi: '00048102',
    lotePi: '001240',
    maquinaEnvase: 'Quality',
    statusPi: 'Análise CQ',
    skuPa: '1000613', // Nacional
    planoVolumePaDoses: '20000',
    ordemPa: '00079011',
    lotePa: '005412',
    semanaPa: '13',
    previsaoLiberacaoPa: '2027-03-22',
  });

  const pyRow = createMixedOrderRow(baseRow, 1, {
    skuPa: '1000636', // Paraguai
    planoVolumePaDoses: '15000',
    ordemPa: '00079012',
    lotePa: '005413',
    detalhesPlano: 'Ordem mista — Paraguai',
  });

  const euRow = createMixedOrderRow(baseRow, 2, {
    skuPa: '1000660', // Europa
    planoVolumePaDoses: '14800',
    ordemPa: '00079013',
    lotePa: '005414',
    detalhesPlano: 'Ordem mista — Europa',
  });

  // Unique internal IDs
  assert.equal(new Set([baseRow.id, pyRow.id, euRow.id]).size, 3);

  // Shared PI batch identification & dates
  for (const dest of [pyRow, euRow]) {
    assert.equal(dest.ordemPi, '00048102');
    assert.equal(dest.lotePi, '001240');
    assert.equal(dest.dataEnvasePi, '2027-03-12');
    assert.equal(dest.skuPi, '2000269');
    assert.equal(dest.semanaPi, '11');
    assert.equal(dest.previsaoLiberacaoPa, '2027-03-22');
    assert.equal(dest.semanaPa, '13');
    // Physical PI volume MUST remain empty on destination rows (never double-counted)
    assert.equal(dest.planoDemandaPiDoses, '');
    assert.equal(dest.planoVolumePiDoses, '');
    assert.equal(dest.planoVolumePiSache, '');
    assert.equal(dest.volumeRealizadoPiDoses, '');
    assert.equal(dest.shsRealizadosPi, '');
  }

  // Distinct PA destinations and volumes
  assert.equal(pyRow.skuPa, '1000636');
  assert.equal(pyRow.planoVolumePaDoses, '15000');
  assert.equal(euRow.skuPa, '1000660');
  assert.equal(euRow.planoVolumePaDoses, '14800');

  // Batch traceability groups all 3 lines under same PI batch
  const groups = buildPiBatchGroups([baseRow, pyRow, euRow]);
  const key = getPiBatchGroupKey(baseRow)!;
  assert.equal(groups.get(key)?.length, 3);
});

test('import distinguishes mixed orders from duplicates, preserves PY/EU SKUs and smart-quote headers, and supports actionOverrides', () => {
  assert.equal(resolveColumnKeyFromHeader('SH’s Realizados (PI)'), 'shsRealizadosPi');
  assert.equal(resolveColumnKeyFromHeader('SH´s Realizados (PI)'), 'shsRealizadosPi');

  const summary = buildImportPreview(
    [
      // Same Ordem PI, three different destinations -> mixed order, ZERO duplicates!
      {
        ordemPi: '00060001',
        lotePi: '002001',
        skuPi: '2000269',
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        skuPa: '1000613',
        dataEnvasePi: '2027-03-12',
        statusPi: 'Análise CQ',
      },
      {
        ordemPi: '00060001',
        lotePi: '002001',
        skuPi: '2000269',
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        skuPa: '1000636',
        planoVolumePaDoses: '15000',
      },
      {
        ordemPi: '00060001',
        lotePi: '002001',
        skuPi: '2000269',
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        skuPa: '1000660',
        planoVolumePaDoses: '10000',
      },
      // True duplicate in file (exact same Ordem PI + SKU PI + SKU PA)
      {
        ordemPi: '00060001',
        lotePi: '002001',
        skuPi: '2000269',
        skuPa: '1000636',
      },
      // Row with invalid date -> validation warning (non-blocking)
      {
        ordemPi: '00060002',
        dataEnvasePi: '32/13/2027',
      },
    ],
    [],
    { matchStrategy: 'ordemPi_skuPi_skuPa', overwriteWithBlanks: false },
    undefined,
    { 3: 'skip' }, // user skips the duplicate row manually
  );

  assert.equal(summary.toCreate, 4);
  assert.equal(summary.toSkip, 1);
  assert.equal(summary.duplicateCount, 1);
  assert.ok(summary.mixedOrderCount >= 3);
  assert.equal(summary.warningCount, 2); // duplicate + invalid date

  // PY & EU SKUs preserved verbatim
  assert.equal(summary.items[1].merged.skuPa, '1000636');
  assert.equal(summary.items[2].merged.skuPa, '1000660');
  assert.equal(summary.items[0].merged.statusPi, 'Análise CQ');
  assert.equal(summary.items[0].isDuplicateInFile, false);
  assert.equal(summary.items[1].isDuplicateInFile, false);
  assert.equal(summary.items[2].isDuplicateInFile, false);
  assert.equal(summary.items[3].isDuplicateInFile, true);
  assert.equal(summary.items[3].action, 'skip');
});

test('planned volume automation fills only empty targets on Premier/Dual Force, preserves manual/imported values and mixed-order splits, and never fills realized volumes', () => {
  // Partial existing values before product selection: only empty fields should be filled
  const partialRow = createNewPlanRow(0, {
    planoDemandaPiDoses: '42000',
    planoDemandaPiSh: '2050', // manual override
    planoVolumePaDoses: '30000', // already set for mixed order
  });
  const patch = computeCellUpdatePatch(partialRow, 'produto', 'MASTERFIX L PREMIER (2000 ML)');
  assert.deepEqual(patch, {
    produto: 'MASTERFIX L PREMIER (2000 ML)',
    skuPi: '2000269',
    skuPa: '1000613',
    planoVolumePiDoses: '50027',
    planoVolumePiSache: '2501,35',
    // planoDemandaPaDoses was empty -> inherits existing planoDemandaPiDoses (42000)
    planoDemandaPaDoses: '42000',
    // planoDemandaPiDoses, planoDemandaPiSh, planoVolumePaDoses preserved untouched!
  });

  // Import preserves custom/mixed-order planned volumes while filling empty ones
  const summary = buildImportPreview(
    [
      {
        ordemPi: '00091001',
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        skuPa: '1000613',
        planoVolumePaDoses: '20000',
      },
      {
        ordemPi: '00091001',
        produto: 'MASTERFIX L DUAL FORCE (2000ML)',
        skuPa: '1000617',
      },
    ],
    [],
    { matchStrategy: 'ordemPi_skuPi_skuPa', overwriteWithBlanks: false },
  );

  // Premier mixed row kept custom planoVolumePaDoses = 20000 while filling empty PI demand/SH/PA demand
  assert.equal(summary.items[0].merged.planoVolumePiDoses, '50027');
  assert.equal(summary.items[0].merged.planoDemandaPiDoses, '50027');
  assert.equal(summary.items[0].merged.planoDemandaPiSh, '2501,35');
  assert.equal(summary.items[0].merged.planoDemandaPaDoses, '50027');
  assert.equal(summary.items[0].merged.planoVolumePaDoses, '20000');
  assert.equal(summary.items[0].merged.volumeRealizadoPiDoses, '');
  assert.equal(summary.items[0].merged.volumePaDoses, '');

  // Dual Force row filled all empty planned fields from 49954, never filling realized
  assert.equal(summary.items[1].merged.planoVolumePiDoses, '49954');
  assert.equal(summary.items[1].merged.planoVolumePiSache, '2497,7');
  assert.equal(summary.items[1].merged.planoDemandaPiDoses, '49954');
  assert.equal(summary.items[1].merged.planoDemandaPiSh, '2497,7');
  assert.equal(summary.items[1].merged.planoDemandaPaDoses, '49954');
  assert.equal(summary.items[1].merged.planoVolumePaDoses, '49954');
  assert.equal(summary.items[1].merged.volumeRealizadoPiDoses, '');
  assert.equal(summary.items[1].merged.volumePaDoses, '');
});

test('formats numeric columns as rounded integers with thousand dots while storing raw values and keeping codes untouched', () => {
  // Exact rounding + thousand dots examples
  assert.equal(formatIntegerWithThousandDots('50027'), '50.027');
  assert.equal(formatIntegerWithThousandDots('49954'), '49.954');
  assert.equal(formatIntegerWithThousandDots('100000'), '100.000');
  assert.equal(formatIntegerWithThousandDots('2500000'), '2.500.000');
  assert.equal(formatIntegerWithThousandDots('2501,35'), '2.501');
  assert.equal(formatIntegerWithThousandDots('2497,7'), '2.498');
  assert.equal(formatIntegerWithThousandDots('12,5'), '13');
  assert.equal(formatIntegerWithThousandDots('999,5'), '1.000');
  assert.equal(formatIntegerWithThousandDots('0,4'), '0');
  assert.equal(formatIntegerWithThousandDots('-0,2'), '0');
  assert.equal(formatIntegerWithThousandDots('-1234,6'), '-1.235');
  assert.equal(formatIntegerWithThousandDots(''), '');
  assert.equal(formatIntegerWithThousandDots('N/A'), 'N/A');

  // Storage strips pt-BR thousand dots only, preserves decimals and non-numeric strings
  assert.equal(stripThousandSeparatorsForStorage('50.027'), '50027');
  assert.equal(stripThousandSeparatorsForStorage('49.954'), '49954');
  assert.equal(stripThousandSeparatorsForStorage('2.500.000'), '2500000');
  assert.equal(stripThousandSeparatorsForStorage('2.501,35'), '2501,35');
  assert.equal(stripThousandSeparatorsForStorage('2501,35'), '2501,35');
  assert.equal(stripThousandSeparatorsForStorage('0.500'), '0.500');
  assert.equal(stripThousandSeparatorsForStorage('2501.35'), '2501.35');
  assert.equal(stripThousandSeparatorsForStorage('abc'), 'abc');

  // normalizeCellString cleans number columns but NEVER alters codes
  assert.equal(normalizeCellString('50.027', 'planoVolumePiDoses'), '50027');
  assert.equal(normalizeCellString('100.000', 'volumePaL'), '100000');
  assert.equal(normalizeCellString('2.501,35', 'planoDemandaPiSh'), '2501,35');
  assert.equal(normalizeCellString('00048102', 'ordemPi'), '00048102');
  assert.equal(normalizeCellString('001240', 'lotePi'), '001240');
  assert.equal(normalizeCellString('2000269', 'skuPi'), '2000269');
  assert.equal(normalizeCellString('1000613', 'skuPa'), '1000613');
  assert.equal(normalizeCellString('11', 'semanaPi'), '11');

  // All 15 volume/dose/sache/liter columns format with dots; all 8 excluded code columns do NOT
  const numericKeys = PLAN_COLUMNS.filter((c) => c.kind === 'number');
  assert.equal(numericKeys.length, 15);
  for (const col of numericKeys) {
    assert.equal(formatCellValueForDisplay('50027', col), '50.027');
  }
  const excludedCodeKeys = [
    'skuPi',
    'skuPa',
    'ordemPi',
    'ordemPa',
    'lotePi',
    'lotePa',
    'semanaPi',
    'semanaPa',
  ] as const;
  for (const key of excludedCodeKeys) {
    const col = PLAN_COLUMNS.find((c) => c.key === key)!;
    assert.equal(formatCellValueForDisplay('00048102', col), '00048102');
    assert.equal(formatCellValueForDisplay('2000269', col), '2000269');
  }

  // Editing formatted value stores raw digits and keeps exact ÷ 20 calculation
  const blank = createNewPlanRow(0);
  const editedPatch = computeCellUpdatePatch(blank, 'planoVolumePiDoses', '50.027');
  assert.equal(editedPatch.planoVolumePiDoses, '50027');
  assert.equal(editedPatch.planoVolumePiSache, '2501,35');
  assert.equal(editedPatch.planoDemandaPiDoses, '50027');
  assert.equal(editedPatch.planoDemandaPiSh, '2501,35');
  assert.equal(editedPatch.planoDemandaPaDoses, '50027');
  assert.equal(editedPatch.planoVolumePaDoses, '50027');

  // Import with formatted Excel numbers stores raw digits without dots
  const importSummary = buildImportPreview(
    [{ ordemPi: '00077001', skuPi: '2000269', planoVolumePiDoses: '100.000', perdaPiLitros: '1.250,6' }],
    [],
    { matchStrategy: 'always_new', overwriteWithBlanks: false },
  );
  assert.equal(importSummary.items[0].merged.planoVolumePiDoses, '100000');
  assert.equal(importSummary.items[0].merged.planoVolumePiSache, '5000');
  assert.equal(importSummary.items[0].merged.perdaPiLitros, '1250,6');
  assert.equal(
    formatCellValueForDisplay(
      importSummary.items[0].merged.perdaPiLitros,
      PLAN_COLUMNS.find((c) => c.key === 'perdaPiLitros')!,
    ),
    '1.250,6',
  );

  // Filter options display formatted labels while matching searches on formatted AND raw strings
  const rowA = createNewPlanRow(0, { planoVolumePiDoses: '50027', planoVolumePiSache: '2501,35' });
  const rowB = createNewPlanRow(1, { planoVolumePiDoses: '49954', planoVolumePiSache: '2497,7' });
  const uniqueDoses = getUniqueColumnValues([rowA, rowB], 'planoVolumePiDoses');
  assert.deepEqual(
    uniqueDoses.map((u) => ({ value: u.value, label: u.label })),
    [
      { value: '49954', label: '49.954' },
      { value: '50027', label: '50.027' },
    ],
  );
  assert.equal(filterAndSortRows([rowA, rowB], {}, null, '50.027').length, 1);
  assert.equal(filterAndSortRows([rowA, rowB], {}, null, '50027').length, 1);
  assert.equal(filterAndSortRows([rowA, rowB], {}, null, '2.498').length, 1);
});

test('biorreatorImpactadoPi auto-suggests Volumes (Litros) (PI) from Product x Scale matrix and preserves manual overrides', () => {
  const perdaPiLitrosCol = PLAN_COLUMNS.find((c) => c.key === 'perdaPiLitros')!;

  // 1. Premier: 100L -> 97,7 | 5000L -> 3847,7 | 3000L (Sacarose) -> 1155 | 500L fallback -> 500
  const premierRow = createNewPlanRow(0, { produto: 'MASTERFIX L PREMIER (2000 ML)' });
  const p100 = computeCellUpdatePatch(premierRow, 'biorreatorImpactadoPi', 'BIO-01 (100L)');
  assert.equal(p100.biorreatorImpactadoPi, 'BIO-01 (100L)');
  assert.equal(p100.perdaPiLitros, '97,7');
  assert.equal(formatCellValueForDisplay(p100.perdaPiLitros!, perdaPiLitrosCol), '97,7');

  const premierAfter100 = { ...premierRow, ...p100 };
  const p5000 = computeCellUpdatePatch(premierAfter100, 'biorreatorImpactadoPi', 'BIO-11 (5000L)');
  assert.equal(p5000.perdaPiLitros, '3847,7');
  assert.equal(formatCellValueForDisplay(p5000.perdaPiLitros!, perdaPiLitrosCol), '3.847,7');

  const premierAfter5000 = { ...premierAfter100, ...p5000 };
  const p3000 = computeCellUpdatePatch(premierAfter5000, 'biorreatorImpactadoPi', 'BIO-15 (3000L)');
  assert.equal(p3000.perdaPiLitros, '1155');
  assert.equal(formatCellValueForDisplay(p3000.perdaPiLitros!, perdaPiLitrosCol), '1.155');

  const premierAfter3000 = { ...premierAfter5000, ...p3000 };
  const p500 = computeCellUpdatePatch(premierAfter3000, 'biorreatorImpactadoPi', 'BIO-06 (500L)');
  assert.equal(p500.perdaPiLitros, '500');

  // Clearing bioreactor clears auto-suggested volume
  const premierAfter500 = { ...premierAfter3000, ...p500 };
  const cleared = computeCellUpdatePatch(premierAfter500, 'biorreatorImpactadoPi', '');
  assert.equal(cleared.biorreatorImpactadoPi, '');
  assert.equal(cleared.perdaPiLitros, '');

  // 2. Dual Force: 100L -> 97,7 | 500L -> 497,7 | 5000L -> 4497,7 | 3000L -> 1155
  const dualRow = createNewPlanRow(1, { produto: 'MASTERFIX L DUAL FORCE (2000ML)' });
  assert.equal(
    computeCellUpdatePatch(dualRow, 'biorreatorImpactadoPi', 'BIO-02 (100L)').perdaPiLitros,
    '97,7',
  );
  assert.equal(
    computeCellUpdatePatch(dualRow, 'biorreatorImpactadoPi', 'BIO-07 (500L)').perdaPiLitros,
    '497,7',
  );
  const d5000 = computeCellUpdatePatch(dualRow, 'biorreatorImpactadoPi', 'BIO-12 (5000L)');
  assert.equal(d5000.perdaPiLitros, '4497,7');
  assert.equal(formatCellValueForDisplay(d5000.perdaPiLitros!, perdaPiLitrosCol), '4.497,7');
  assert.equal(
    computeCellUpdatePatch(dualRow, 'biorreatorImpactadoPi', 'BIO-16 (3000L)').perdaPiLitros,
    '1155',
  );

  // 3. Manual edit to perdaPiLitros is preserved when changing or clearing biorreatorImpactadoPi
  const manualRow = createNewPlanRow(2, {
    produto: 'MASTERFIX L PREMIER (2000 ML)',
    biorreatorImpactadoPi: 'BIO-01 (100L)',
    perdaPiLitros: '250,5',
  });
  const afterChange = computeCellUpdatePatch(manualRow, 'biorreatorImpactadoPi', 'BIO-11 (5000L)');
  assert.equal(afterChange.biorreatorImpactadoPi, 'BIO-11 (5000L)');
  assert.equal(afterChange.perdaPiLitros, undefined);

  const afterClear = computeCellUpdatePatch(manualRow, 'biorreatorImpactadoPi', '');
  assert.equal(afterClear.biorreatorImpactadoPi, '');
  assert.equal(afterClear.perdaPiLitros, undefined);
});

test('legacy 36-column header and headerless matrices import cleanly leaving biorreatorImpactadoPi blank', () => {
  // Header-based 36-column matrix (without Biorreator / Escala impactada)
  const legacy36Cols = PLAN_COLUMNS.filter((c) => c.key !== 'biorreatorImpactadoPi');
  assert.equal(legacy36Cols.length, 36);
  const headerRow = legacy36Cols.map((c) => c.label);
  const dataRow = legacy36Cols.map((c) => {
    if (c.key === 'ordemPi') return '00099111';
    if (c.key === 'perdaPiLitros') return '97,7';
    if (c.key === 'tipoPerdaPi') return 'Contaminação / Desvio CQ';
    if (c.key === 'comentariosPa') return 'Sem desvio PA';
    return '';
  });

  const mappedWithHeader = mapMatrixToIncomingRows([headerRow, dataRow], 0);
  assert.equal(mappedWithHeader.detectedHeader, true);
  assert.equal(mappedWithHeader.rows[0].ordemPi, '00099111');
  assert.equal(mappedWithHeader.rows[0].perdaPiLitros, '97,7');
  assert.equal(mappedWithHeader.rows[0].biorreatorImpactadoPi, undefined);
  assert.equal(mappedWithHeader.rows[0].tipoPerdaPi, 'Contaminação / Desvio CQ');
  assert.equal(mappedWithHeader.rows[0].comentariosPa, 'Sem desvio PA');

  // Headerless 36-column positional matrix (must NOT shift tipoPerdaPi..comentariosPa)
  const mappedPositional = mapMatrixToIncomingRows([dataRow], 0);
  assert.equal(mappedPositional.detectedHeader, false);
  assert.equal(mappedPositional.rows[0].ordemPi, '00099111');
  assert.equal(mappedPositional.rows[0].perdaPiLitros, '97,7');
  assert.equal(mappedPositional.rows[0].biorreatorImpactadoPi, undefined);
  assert.equal(mappedPositional.rows[0].tipoPerdaPi, 'Contaminação / Desvio CQ');
  assert.equal(mappedPositional.rows[0].comentariosPa, 'Sem desvio PA');
});
