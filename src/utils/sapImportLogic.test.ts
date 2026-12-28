import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';
import { PLAN_COLUMN_KEYS, type PlanRow } from '../types/plan';
import { buildDemoRows, createNewPlanRow } from './planLogic';
import { parseSapExcelBuffer } from './sapExcelParser';
import {
  applySapVolumeUpdatesToRows,
  buildSapImportHistoryRecord,
  buildSapImportPreview,
  buildSapUpdateOperations,
  parseSapQuantity,
  validateSapUnit,
} from './sapImportLogic';

function buildXlsxBuffer(aoa: unknown[][], sheetName = 'SAP_Export'): Uint8Array {
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as Uint8Array;
}

function makeBaseRows(): PlanRow[] {
  const demo = buildDemoRows();
  // demo[0] and demo[1] share ordemPi 00048102 (mixed order!)
  // demo[2]: ordemPi 00048390, skuPi 2000269, produto MASTERFIX L PREMIER (2000 ML), volumeRealizadoPiDoses ''
  // demo[3]: ordemPi 00048215, skuPi 2000268, produto MASTERFIX L DUAL FORCE (2000ML), volumeRealizadoPiDoses '49600', shsRealizadosPi '2480'
  // demo[4]: ordemPi 00048420, skuPi 2000268, produto MASTERFIX L DUAL FORCE (2000ML), volumeRealizadoPiDoses ''
  return demo;
}

// Scenario 1: Valid SAP report import via Excel buffer
test('1. Valid SAP report import parses rows accurately and preserves leading zeros', () => {
  const buffer = buildXlsxBuffer([
    ['Ordem', 'Material', 'Texto breve material', 'Qtd.fornecida', 'Unidade de medida'],
    ['00048390', '2000269', 'MASTERFIX L PREMIER (2000 ML)', '50.027', 'DO'],
    ['00048420', '2000268', 'MASTERFIX L DUAL FORCE (2000ML)', '49954', 'DO'],
  ]);

  const parsed = parseSapExcelBuffer(buffer, 'relatorio_sap_valido.xlsx');
  assert.equal(parsed.missingRequiredHeaders.length, 0);
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0].ordem, '00048390');
  assert.equal(parsed.rows[0].material, '2000269');

  const preview = buildSapImportPreview(parsed.rows, makeBaseRows());
  assert.equal(preview.summary.totalSapRows, 2);
  assert.equal(preview.summary.matchedInBase, 2);
  assert.equal(preview.summary.readyToUpdate, 2);
  assert.equal(preview.summary.notFoundCount, 0);
  assert.equal(preview.summary.inconsistencyCount, 0);
  assert.equal(preview.items[0].newVolume, '50027');
  assert.equal(preview.items[1].newVolume, '49954');
});

// Scenario 2: Exact match update replaces (never sums) exclusively volumeRealizadoPiDoses
test('2. Exact match update replaces volumeRealizadoPiDoses without summing or changing shsRealizadosPi', () => {
  const base = makeBaseRows();
  const targetBefore = { ...base[3] }; // ordem 00048215, current volume 49600, shsRealizadosPi 2480

  const preview = buildSapImportPreview(
    [
      {
        sourceRowNumber: 2,
        ordem: '  00048215 ',
        material: ' 2000268 ',
        textoBreve: '  masterfix  l dual force (2000ml) ',
        qtdFornecida: '51.200',
        unidadeMedida: 'DO',
      },
    ],
    base,
  );

  assert.equal(preview.summary.readyToUpdate, 1);
  assert.equal(preview.items[0].currentVolume, '49600');
  assert.equal(preview.items[0].newVolume, '51200');

  const ops = buildSapUpdateOperations(preview, base);
  assert.equal(ops.length, 1);
  const updated = applySapVolumeUpdatesToRows(base, ops, 123456);
  const targetAfter = updated.find((r) => r.id === targetBefore.id)!;

  assert.equal(targetAfter.volumeRealizadoPiDoses, '51200'); // replaced, NOT 49600 + 51200
  // Verify ALL other 35 columns (including shsRealizadosPi!) are 100% unchanged
  for (const key of PLAN_COLUMN_KEYS) {
    if (key === 'volumeRealizadoPiDoses') continue;
    assert.equal(targetAfter[key], targetBefore[key], `Field ${key} must not change`);
  }
  assert.equal(targetAfter.id, targetBefore.id);
});

// Scenario 3: Divergent SKU is blocked as inconsistency
test('3. Divergent SKU is blocked and reported in inconsistencies', () => {
  const preview = buildSapImportPreview(
    [
      {
        sourceRowNumber: 2,
        ordem: '00048390',
        material: '9999999', // divergent SKU
        textoBreve: 'MASTERFIX L PREMIER (2000 ML)',
        qtdFornecida: '50000',
        unidadeMedida: 'DO',
      },
    ],
    makeBaseRows(),
  );

  assert.equal(preview.summary.readyToUpdate, 0);
  assert.equal(preview.summary.inconsistencyCount, 1);
  assert.equal(preview.inconsistencies[0].inconsistencyCode, 'sku_mismatch');
  assert.equal(preview.inconsistencies[0].validationResult, 'DIVERGÊNCIA DE SKU');
  assert.match(preview.inconsistencies[0].statusMessage, /SKU diferente/);
});

// Scenario 4: Divergent product name is blocked as inconsistency
test('4. Divergent product name is blocked and never matched by SKU/order alone', () => {
  const preview = buildSapImportPreview(
    [
      {
        sourceRowNumber: 2,
        ordem: '00048390',
        material: '2000269',
        textoBreve: 'MASTERFIX L DUAL FORCE (2000ML)', // wrong product name
        qtdFornecida: '50000',
        unidadeMedida: 'DO',
      },
    ],
    makeBaseRows(),
  );

  assert.equal(preview.summary.readyToUpdate, 0);
  assert.equal(preview.summary.inconsistencyCount, 1);
  assert.equal(preview.inconsistencies[0].inconsistencyCode, 'product_mismatch');
  assert.equal(preview.inconsistencies[0].validationResult, 'DIVERGÊNCIA DE PRODUTO');
  assert.match(preview.inconsistencies[0].statusMessage, /Descrição não reconhecida/);
});

// Scenario 5: Non-existent order in base is reported as not_found and never creates a row
test('5. Non-existent order is flagged not_found and never creates new rows', () => {
  const base = makeBaseRows();
  const preview = buildSapImportPreview(
    [
      {
        sourceRowNumber: 2,
        ordem: '00999999',
        material: '2000269',
        textoBreve: 'MASTERFIX L PREMIER (2000 ML)',
        qtdFornecida: '50000',
        unidadeMedida: 'DO',
      },
    ],
    base,
  );

  assert.equal(preview.summary.notFoundCount, 1);
  assert.equal(preview.summary.readyToUpdate, 0);
  const ops = buildSapUpdateOperations(preview, base);
  assert.equal(ops.length, 0);
  const after = applySapVolumeUpdatesToRows(base, ops);
  assert.equal(after.length, base.length);
});

// Scenario 6: Importing the same file twice is strictly idempotent
test('6. Re-importing the same SAP report twice is idempotent and creates no duplicates', () => {
  const base = makeBaseRows();
  const sapRows = [
    {
      sourceRowNumber: 2,
      ordem: '00048390',
      material: '2000269',
      textoBreve: 'MASTERFIX L PREMIER (2000 ML)',
      qtdFornecida: '50.027',
      unidadeMedida: 'DO',
    },
  ];

  // First import
  const preview1 = buildSapImportPreview(sapRows, base);
  assert.equal(preview1.summary.readyToUpdate, 1);
  const ops1 = buildSapUpdateOperations(preview1, base);
  const after1 = applySapVolumeUpdatesToRows(base, ops1);
  assert.equal(after1.length, base.length);

  // Second import with identical report
  const preview2 = buildSapImportPreview(sapRows, after1);
  assert.equal(preview2.summary.readyToUpdate, 0);
  assert.equal(preview2.summary.unchangedCount, 1);
  assert.equal(preview2.items[0].status, 'unchanged');
  const ops2 = buildSapUpdateOperations(preview2, after1);
  assert.equal(ops2.length, 0);
  assert.equal(after1.find((r) => r.ordemPi === '00048390')!.volumeRealizadoPiDoses, '50027');
});

// Scenario 7: Columns in completely different positions + banner rows above header
test('7. Resolves SAP headers dynamically regardless of column order or title rows above', () => {
  const buffer = buildXlsxBuffer([
    ['Relatório de Produção SAP - Exportado em 23/12/2026'],
    [],
    ['Coluna Extra', 'Unidade de medida', 'Qtd.fornecida', 'Texto breve material', 'Ordem', 'Obs', 'Material'],
    ['XYZ', 'DO', '48.900', 'MASTERFIX L PREMIER (2000 ML)', '00048390', 'ok', '2000269'],
  ]);

  const parsed = parseSapExcelBuffer(buffer, 'colunas_invertidas.xlsx');
  assert.equal(parsed.headerRowNumber, 3);
  assert.equal(parsed.missingRequiredHeaders.length, 0);
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].ordem, '00048390');
  assert.equal(parsed.rows[0].material, '2000269');
  assert.equal(parsed.rows[0].qtdFornecida, '48.900');

  const preview = buildSapImportPreview(parsed.rows, makeBaseRows());
  assert.equal(preview.summary.readyToUpdate, 1);
  assert.equal(preview.items[0].newVolume, '48900');
});

// Scenario 8: Empty or invalid quantities are blocked as inconsistencies
test('8. Empty, non-numeric, and negative quantities are blocked', () => {
  const preview = buildSapImportPreview(
    [
      {
        sourceRowNumber: 2,
        ordem: '00048390',
        material: '2000269',
        textoBreve: 'MASTERFIX L PREMIER (2000 ML)',
        qtdFornecida: '   ',
        unidadeMedida: 'DO',
      },
      {
        sourceRowNumber: 3,
        ordem: '00048420',
        material: '2000268',
        textoBreve: 'MASTERFIX L DUAL FORCE (2000ML)',
        qtdFornecida: 'ABC',
        unidadeMedida: 'DO',
      },
      {
        sourceRowNumber: 4,
        ordem: '00048215',
        material: '2000268',
        textoBreve: 'MASTERFIX L DUAL FORCE (2000ML)',
        qtdFornecida: '-500',
        unidadeMedida: 'DO',
      },
    ],
    makeBaseRows(),
  );

  assert.equal(preview.summary.readyToUpdate, 0);
  assert.equal(preview.summary.inconsistencyCount, 3);
  assert.equal(preview.inconsistencies[0].inconsistencyCode, 'empty_quantity');
  assert.equal(preview.inconsistencies[1].inconsistencyCode, 'invalid_quantity');
  assert.equal(preview.inconsistencies[2].inconsistencyCode, 'invalid_quantity');

  // Verify numeric parsing edge cases
  assert.equal(parseSapQuantity('50.027').storageValue, '50027');
  assert.equal(parseSapQuantity('1.250.000,50').storageValue, '1250000,5');
  assert.equal(parseSapQuantity('0').storageValue, '0');
  assert.equal(parseSapQuantity('50,027.50').storageValue, '50027,5');
});

// Scenario 9: Duplicate orders (conflicting vs identical)
test('9. Duplicate orders with conflicts block all occurrences; identical duplicates ignore extras', () => {
  const previewConflict = buildSapImportPreview(
    [
      {
        sourceRowNumber: 2,
        ordem: '00048390',
        material: '2000269',
        textoBreve: 'MASTERFIX L PREMIER (2000 ML)',
        qtdFornecida: '50000',
        unidadeMedida: 'DO',
      },
      {
        sourceRowNumber: 3,
        ordem: '00048390',
        material: '2000269',
        textoBreve: 'MASTERFIX L PREMIER (2000 ML)',
        qtdFornecida: '49500', // conflicts with 50000!
        unidadeMedida: 'DO',
      },
    ],
    makeBaseRows(),
  );

  assert.equal(previewConflict.summary.readyToUpdate, 0);
  assert.equal(previewConflict.summary.inconsistencyCount, 2);
  assert.equal(previewConflict.inconsistencies[0].inconsistencyCode, 'duplicate_conflict');
  assert.equal(previewConflict.inconsistencies[1].inconsistencyCode, 'duplicate_conflict');

  const previewIdentical = buildSapImportPreview(
    [
      {
        sourceRowNumber: 2,
        ordem: '00048390',
        material: '2000269',
        textoBreve: 'MASTERFIX L PREMIER (2000 ML)',
        qtdFornecida: '50.027',
        unidadeMedida: 'DO',
      },
      {
        sourceRowNumber: 3,
        ordem: '00048390',
        material: '2000269',
        textoBreve: 'MASTERFIX L PREMIER (2000 ML)',
        qtdFornecida: '50027', // identical canonical value
        unidadeMedida: 'DO',
      },
    ],
    makeBaseRows(),
  );

  assert.equal(previewIdentical.summary.readyToUpdate, 1);
  assert.equal(previewIdentical.summary.duplicateIgnoredCount, 1);
  assert.equal(previewIdentical.summary.inconsistencyCount, 0);
});

// Scenario 10: Ambiguous base match (mixed orders), incompatible unit L, and full audit history preservation
test('10. Mixed-order ambiguity and incompatible unit L are blocked; audit record captures before/after cleanly', () => {
  const base = makeBaseRows();

  // Mixed order 00048102 appears twice in base with same skuPi + produto
  const previewAmbiguous = buildSapImportPreview(
    [
      {
        sourceRowNumber: 2,
        ordem: '00048102',
        material: '2000269',
        textoBreve: 'MASTERFIX L PREMIER (2000 ML)',
        qtdFornecida: '50000',
        unidadeMedida: 'DO',
      },
    ],
    base,
  );
  assert.equal(previewAmbiguous.summary.readyToUpdate, 0);
  assert.equal(previewAmbiguous.inconsistencies[0].inconsistencyCode, 'ambiguous_base_match');

  // Unit L (no conversion rule configured in app) is blocked safely
  const previewUnitL = buildSapImportPreview(
    [
      {
        sourceRowNumber: 2,
        ordem: '00048390',
        material: '2000269',
        textoBreve: 'MASTERFIX L PREMIER (2000 ML)',
        qtdFornecida: '2500',
        unidadeMedida: 'L',
      },
    ],
    base,
  );
  assert.equal(previewUnitL.summary.readyToUpdate, 0);
  assert.equal(previewUnitL.inconsistencies[0].inconsistencyCode, 'incompatible_unit');
  assert.equal(validateSapUnit('DO').ok, true);
  assert.equal(validateSapUnit('L').ok, false);

  // Audit history captures exact before/after and preserves unrelated rows
  const extra = createNewPlanRow(99, {
    ordemPi: '00099111',
    skuPi: '2000269',
    produto: 'MASTERFIX L PREMIER (2000 ML)',
    volumeRealizadoPiDoses: '10000',
    shsRealizadosPi: '500',
    comentariosPi: 'Preservar este comentário',
  });
  const extended = [...base, extra];
  const validPreview = buildSapImportPreview(
    [
      {
        sourceRowNumber: 2,
        ordem: '00099111',
        material: '2000269',
        textoBreve: 'MASTERFIX L PREMIER (2000 ML)',
        qtdFornecida: '49.999',
        unidadeMedida: 'DO',
      },
    ],
    extended,
  );
  const ops = buildSapUpdateOperations(validPreview, extended);
  const record = buildSapImportHistoryRecord({
    fileName: 'sap_dez_2026.xlsx',
    userEmail: 'operador@empresa.com',
    userName: 'Operador PCP',
    preview: validPreview,
    ops,
  });

  assert.equal(record.fileName, 'sap_dez_2026.xlsx');
  assert.equal(record.updatedCount, 1);
  assert.equal(record.changes.length, 1);
  assert.equal(record.changes[0].previousValue, '10000');
  assert.equal(record.changes[0].newValue, '49999');

  const after = applySapVolumeUpdatesToRows(extended, ops);
  const untouched = after.find((r) => r.id === base[0].id)!;
  assert.deepEqual(untouched, base[0]);
  const modified = after.find((r) => r.id === extra.id)!;
  assert.equal(modified.volumeRealizadoPiDoses, '49999');
  assert.equal(modified.shsRealizadosPi, '500');
  assert.equal(modified.comentariosPi, 'Preservar este comentário');
});

// Scenario 11: Mandatory 3-step cross-validation with explicit catalog alias vs unregistered approximation
test('11. Recognizes registered SAP alias (MASTERFIX L PREMIER 2000 ML) and blocks unregistered approximations', () => {
  const base = makeBaseRows();

  // SAP Col A = Ordem, Col B = ignored, Col C = Material, Col D = Texto breve material
  const buffer = buildXlsxBuffer([
    ['Ordem', 'Tipo', 'Material', 'Texto breve material', 'Qtd.fornecida', 'Unidade de medida'],
    ['00048390', 'ZPPI', '2000269', 'MASTERFIX L PREMIER 2000 ML', '50.027', 'DO'],
  ]);
  const parsed = parseSapExcelBuffer(buffer, 'col_acd_alias.xlsx');
  const approvedPreview = buildSapImportPreview(parsed.rows, base);

  assert.equal(approvedPreview.items[0].validationResult, 'APROVADO');
  assert.equal(approvedPreview.items[0].tone, 'green');
  assert.equal(approvedPreview.items[0].matchedViaAlias, true);
  assert.deepEqual(approvedPreview.items[0].checks, {
    ordem: 'approved',
    sku: 'approved',
    produto: 'approved',
  });
  assert.equal(approvedPreview.items[0].appOrdemPi, '00048390');
  assert.equal(approvedPreview.items[0].appSkuPi, '2000269');
  assert.equal(approvedPreview.items[0].appProduto, 'MASTERFIX L PREMIER (2000 ML)');

  // Approximate description NOT registered in catalog must be rejected as DIVERGÊNCIA DE PRODUTO
  const approxPreview = buildSapImportPreview(
    [
      {
        sourceRowNumber: 2,
        ordem: '00048390',
        material: '2000269',
        textoBreve: 'MASTERFIX L PREMIER', // unregistered partial name
        qtdFornecida: '50027',
        unidadeMedida: 'DO',
      },
      {
        sourceRowNumber: 3,
        ordem: '00048420',
        material: '2000268',
        textoBreve: 'MASTERFIX L DUAL FORCE 1000 ML', // wrong volume, unregistered
        qtdFornecida: '49954',
        unidadeMedida: 'DO',
      },
    ],
    base,
  );
  assert.equal(approxPreview.summary.readyToUpdate, 0);
  assert.equal(approxPreview.items[0].validationResult, 'DIVERGÊNCIA DE PRODUTO');
  assert.equal(approxPreview.items[0].tone, 'red');
  assert.deepEqual(approxPreview.items[0].checks, {
    ordem: 'approved',
    sku: 'approved',
    produto: 'mismatch',
  });
  assert.equal(approxPreview.items[1].validationResult, 'DIVERGÊNCIA DE PRODUTO');
  assert.equal(approxPreview.items[1].tone, 'red');

  // Custom alias registered dynamically in product catalog IS accepted
  const customCatalog = [
    {
      id: 'prod_masterfix_premier',
      name: 'MASTERFIX L PREMIER (2000 ML)',
      skuPi: '2000269',
      skuPaNacional: '1000613',
      skuPaVariants: [{ market: 'Nacional', skuPa: '1000613' }],
      volumePadraoPi: '50027',
      sapAliases: ['MFIX PREM 2L SAP'],
    },
  ];
  const customPreview = buildSapImportPreview(
    [
      {
        sourceRowNumber: 2,
        ordem: '00048390',
        material: '2000269',
        textoBreve: 'MFIX PREM 2L SAP',
        qtdFornecida: '50027',
        unidadeMedida: 'DO',
      },
    ],
    base,
    customCatalog,
  );
  assert.equal(customPreview.items[0].validationResult, 'APROVADO');
  assert.equal(customPreview.items[0].matchedViaAlias, true);
});

// Scenario 12: Exact classification labels and green/yellow/red tones for all 5 outcomes
test('12. Classifies APROVADO (green), ORDEM MISTA (yellow), DIVERGÊNCIA DE ORDEM/SKU/PRODUTO (red)', () => {
  const base = makeBaseRows();
  const preview = buildSapImportPreview(
    [
      {
        sourceRowNumber: 2,
        ordem: '00048390',
        material: '2000269',
        textoBreve: 'MASTERFIX L PREMIER 2000 ML',
        qtdFornecida: '50027',
        unidadeMedida: 'DO',
      },
      {
        sourceRowNumber: 3,
        ordem: '00048102',
        material: '2000269',
        textoBreve: 'MASTERFIX L PREMIER 2000 ML',
        qtdFornecida: '50000',
        unidadeMedida: 'DO',
      },
      {
        sourceRowNumber: 4,
        ordem: '00999999',
        material: '2000269',
        textoBreve: 'MASTERFIX L PREMIER 2000 ML',
        qtdFornecida: '10000',
        unidadeMedida: 'DO',
      },
      {
        sourceRowNumber: 5,
        ordem: '00048215',
        material: '9999999',
        textoBreve: 'MASTERFIX L DUAL FORCE 2000ML',
        qtdFornecida: '49600',
        unidadeMedida: 'DO',
      },
      {
        sourceRowNumber: 6,
        ordem: '00048420',
        material: '2000268',
        textoBreve: 'DESCRICAO DESCONHECIDA',
        qtdFornecida: '49954',
        unidadeMedida: 'DO',
      },
    ],
    base,
  );

  assert.equal(preview.items[0].validationResult, 'APROVADO');
  assert.equal(preview.items[0].tone, 'green');
  assert.equal(preview.items[1].validationResult, 'ORDEM MISTA');
  assert.equal(preview.items[1].tone, 'yellow');
  assert.equal(preview.items[2].validationResult, 'DIVERGÊNCIA DE ORDEM');
  assert.equal(preview.items[2].tone, 'red');
  assert.equal(preview.items[3].validationResult, 'DIVERGÊNCIA DE SKU');
  assert.equal(preview.items[3].tone, 'red');
  assert.equal(preview.items[4].validationResult, 'DIVERGÊNCIA DE PRODUTO');
  assert.equal(preview.items[4].tone, 'red');

  assert.equal(preview.summary.readyToUpdate, 1);
  assert.equal(preview.summary.mixedOrderCount, 1);
  assert.equal(preview.summary.divergenceCount, 3);
});
