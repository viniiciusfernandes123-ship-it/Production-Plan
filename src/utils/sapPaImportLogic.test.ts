import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';
import { PLAN_COLUMN_KEYS, type PlanRow } from '../types/plan';
import { createNewPlanRow, formatIntegerWithThousandDots } from './planLogic';
import { parseSapPaExcelBuffer } from './sapPaExcelParser';
import {
  applySapPaVolumeUpdatesToRows,
  buildSapPaImportHistoryRecord,
  buildSapPaImportPreview,
  buildSapPaUpdateOperations,
  computePaVolumesFromSh,
  parseSapPaFinishDate,
  resolveSapPaFieldFromHeader,
  validateSapPaUnit,
} from './sapPaImportLogic';

function makePaBaseRows(): PlanRow[] {
  return [
    createNewPlanRow(0, {
      skuPi: '2000269',
      produto: 'MASTERFIX L PREMIER (2000 ML)',
      skuPa: '1000613',
      ordemPa: '00055101',
      lotePa: 'LPA-101',
      volumeRealizadoPiDoses: '50000',
      planoVolumePaDoses: '50027',
      statusPa: 'Em linha',
      volumePaSh: '',
      volumePaDoses: '',
      volumePaL: '',
    }),
    createNewPlanRow(1, {
      skuPi: '2000268',
      produto: 'MASTERFIX L DUAL FORCE (2000ML)',
      skuPa: '1000617',
      ordemPa: '00055102',
      lotePa: 'LPA-102',
      volumeRealizadoPiDoses: '49954',
      statusPa: 'Análise CQ',
      volumePaSh: '2000',
      volumePaDoses: '40000',
      volumePaL: '4000',
    }),
    createNewPlanRow(2, {
      skuPi: '2000269',
      produto: 'MASTERFIX L PREMIER (2000 ML)',
      skuPa: '1000636',
      ordemPa: '00055103',
      lotePa: 'LPA-103',
      statusPa: 'Em linha',
      volumePaSh: '1500',
      volumePaDoses: '30000',
      volumePaL: '3000',
    }),
    // Two rows sharing the same ordemPa 00055999 (ambiguous manual review!)
    createNewPlanRow(3, {
      skuPi: '2000269',
      produto: 'MASTERFIX L PREMIER (2000 ML)',
      skuPa: '1000613',
      ordemPa: '00055999',
      lotePa: 'LPA-99A',
    }),
    createNewPlanRow(4, {
      skuPi: '2000269',
      produto: 'MASTERFIX L PREMIER (2000 ML)',
      skuPa: '1000613',
      ordemPa: '00055999',
      lotePa: 'LPA-99B',
    }),
  ];
}

test('PA 1. Parses dynamic headers, ignores banner & total rows, and preserves leading zeros and numeric magnitude', () => {
  const ws = XLSX.utils.aoa_to_sheet([
    ['Relatório SAP - Ordens PA'],
    [],
    ['Unidade de medida', 'Qtd.fornecida', 'Quantidade da ordem', 'Texto breve material', 'Material', 'Lote', 'Ordem'],
    ['SH', 2475, 3000, 'MASTERFIX L PREMIER 2000 ML', '1000613', '000123', '00055101'],
    ['SH', '1.250', '2.000', 'masterfix l dual force 2000ml', '1000617', '000124', '00055102'],
    ['SH', 3725, 5000, 'TOTAL GERAL', '', '', ''],
    ['SH', 3725, 5000, '', '', '', '*'],
    ['', '', '', '', '', '', ''],
    ['SH', 3725, 5000, '', '', '', ''],
  ]);
  ws['B4'].z = '#,##0'; // SheetJS formats cell.w as "2,475"
  ws['B5'].t = 's'; // text "1.250"

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'PA_SAP');
  const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as Uint8Array;

  const parsed = parseSapPaExcelBuffer(buf, 'sap_pa.xlsx');
  assert.equal(parsed.missingRequiredHeaders.length, 0);
  assert.equal(parsed.headerRowNumber, 3);
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.skippedTotalRowsCount, 3);
  assert.equal(parsed.rows[0].ordem, '00055101');
  assert.equal(parsed.rows[0].lote, '000123');
  assert.equal(parsed.rows[0].material, '1000613');
  assert.equal(parsed.rows[0].quantidadeOrdem, '3000');
  assert.equal(parsed.rows[0].qtdFornecida, '2475');
  assert.equal(parsed.rows[0].qtdFornecidaCellType, 'n');
  assert.equal(parsed.rows[1].qtdFornecida, '1.250');
  assert.equal(parsed.rows[1].qtdFornecidaCellType, 's');
});

test('PA 2. Computes exact SH, Doses (x20), and L (x2) and never uses Quantidade da ordem', () => {
  const volumes = computePaVolumesFromSh('2475');
  assert.deepEqual(volumes, {
    volumePaSh: '2475',
    volumePaDoses: '49500',
    volumePaL: '4950',
  });
  assert.equal(formatIntegerWithThousandDots(volumes.volumePaSh), '2.475');
  assert.equal(formatIntegerWithThousandDots(volumes.volumePaDoses), '49.500');
  assert.equal(formatIntegerWithThousandDots(volumes.volumePaL), '4.950');

  const base = makePaBaseRows();
  const preview = buildSapPaImportPreview(
    [
      {
        sourceRowNumber: 2,
        ordem: '00055101',
        lote: 'LPA-101',
        material: '1000613',
        textoBreve: 'MASTERFIX L PREMIER 2000 ML',
        quantidadeOrdem: '9999', // must be ignored!
        qtdFornecida: '2.475',
        unidadeMedida: 'SH',
      },
    ],
    base,
  );

  assert.equal(preview.summary.totalOrdersAnalyzed, 1);
  assert.equal(preview.summary.validatedCount, 1);
  assert.equal(preview.items[0].status, 'validado');
  assert.equal(preview.items[0].statusLabel, 'Validado');
  assert.equal(preview.items[0].newSh, '2475');
  assert.equal(preview.items[0].newDoses, '49500');
  assert.equal(preview.items[0].newL, '4950');
});

test('PA 3. Simultaneous update modifies ONLY the 3 PA volume columns, replaces instead of summing, and preserves row order & other 33 columns', () => {
  const base = makePaBaseRows();
  const targetBefore = { ...base[1] }; // ordemPa 00055102 already had 2000 / 40000 / 4000

  const preview = buildSapPaImportPreview(
    [
      {
        sourceRowNumber: 2,
        ordem: '00055102',
        lote: 'LPA-102',
        material: '1000617',
        textoBreve: '  masterfix  l dual force (2000 ml) ',
        quantidadeOrdem: '3000',
        qtdFornecida: '2475',
        unidadeMedida: 'SH',
      },
    ],
    base,
  );

  const ops = buildSapPaUpdateOperations(preview, base);
  assert.equal(ops.length, 1);
  const updated = applySapPaVolumeUpdatesToRows(base, ops, 999999);

  assert.equal(updated.length, base.length);
  const after = updated[1];
  assert.equal(after.id, targetBefore.id);
  assert.equal(after.rowOrder, targetBefore.rowOrder);
  assert.equal(after.volumePaSh, '2475'); // replaced, NOT 4475
  assert.equal(after.volumePaDoses, '49500'); // replaced, NOT 89500
  assert.equal(after.volumePaL, '4950'); // replaced, NOT 8950
  assert.equal(after.statusPa, 'Finalizado'); // auto-updated when all 3 volumes > 0

  for (const key of PLAN_COLUMN_KEYS) {
    if (key === 'volumePaSh' || key === 'volumePaDoses' || key === 'volumePaL' || key === 'statusPa') continue;
    assert.equal(after[key], targetBefore[key], `Field ${key} must remain unchanged`);
  }

  // Audit history record
  const hist = buildSapPaImportHistoryRecord({
    fileName: 'relatorio_pa.xlsx',
    userEmail: 'pcp@empresa.com',
    userName: 'Operador PCP',
    preview,
    ops,
  });
  assert.equal(hist.updatedCount, 1);
  assert.equal(hist.changes[0].previousSh, '2000');
  assert.equal(hist.changes[0].newSh, '2475');
  assert.equal(hist.changes[0].previousDoses, '40000');
  assert.equal(hist.changes[0].newDoses, '49500');
  assert.equal(hist.changes[0].previousL, '4000');
  assert.equal(hist.changes[0].newL, '4950');
});

test('PA 4. Explicit zero is valid; empty, invalid, ambiguous, and non-SH units are blocked', () => {
  const base = makePaBaseRows();
  assert.equal(validateSapPaUnit('SH').ok, true);
  assert.equal(validateSapPaUnit('DO').ok, false);
  assert.equal(validateSapPaUnit('L').ok, false);
  assert.equal(validateSapPaUnit('').ok, false);

  const preview = buildSapPaImportPreview(
    [
      {
        sourceRowNumber: 2,
        ordem: '00055101',
        lote: '',
        material: '1000613',
        textoBreve: 'MASTERFIX L PREMIER 2000 ML',
        quantidadeOrdem: '',
        qtdFornecida: '0',
        unidadeMedida: 'SH',
      },
      {
        sourceRowNumber: 3,
        ordem: '00055102',
        lote: '',
        material: '1000617',
        textoBreve: 'MASTERFIX L DUAL FORCE 2000ML',
        quantidadeOrdem: '',
        qtdFornecida: '   ', // empty must NOT overwrite existing 2000/40000/4000
        unidadeMedida: 'SH',
      },
      {
        sourceRowNumber: 4,
        ordem: '00055103',
        lote: '',
        material: '1000636',
        textoBreve: 'MASTERFIX L PREMIER 2000 ML',
        quantidadeOrdem: '',
        qtdFornecida: '1500',
        unidadeMedida: 'DO', // wrong unit (expected SH)
      },
    ],
    base,
  );

  assert.equal(preview.items[0].status, 'validado');
  assert.equal(preview.items[0].newSh, '0');
  assert.equal(preview.items[0].newDoses, '0');
  assert.equal(preview.items[0].newL, '0');

  assert.equal(preview.items[1].status, 'divergencia');
  assert.equal(preview.items[1].inconsistencyCode, 'empty_quantity');

  assert.equal(preview.items[2].status, 'divergencia');
  assert.equal(preview.items[2].inconsistencyCode, 'incompatible_unit');

  const ops = buildSapPaUpdateOperations(preview, base);
  assert.equal(ops.length, 1);
  const after = applySapPaVolumeUpdatesToRows(base, ops);
  assert.equal(after[0].volumePaSh, '0');
  assert.equal(after[1].volumePaSh, '2000'); // untouched!
  assert.equal(after[2].volumePaSh, '1500'); // untouched!
});

test('PA 5. Classifies Não localizado, SKU/product Divergência, ambiguous base matches, and conflicting/identical SAP duplicates', () => {
  const base = makePaBaseRows();
  const preview = buildSapPaImportPreview(
    [
      // Not found
      {
        sourceRowNumber: 2,
        ordem: '00999888',
        lote: '',
        material: '1000613',
        textoBreve: 'MASTERFIX L PREMIER 2000 ML',
        quantidadeOrdem: '',
        qtdFornecida: '1000',
        unidadeMedida: 'SH',
      },
      // Wrong SKU PA
      {
        sourceRowNumber: 3,
        ordem: '00055101',
        lote: '',
        material: '9999999',
        textoBreve: 'MASTERFIX L PREMIER 2000 ML',
        quantidadeOrdem: '',
        qtdFornecida: '1000',
        unidadeMedida: 'SH',
      },
      // Different product (wrong volume 1000 ML vs 2000 ML)
      {
        sourceRowNumber: 4,
        ordem: '00055102',
        lote: '',
        material: '1000617',
        textoBreve: 'MASTERFIX L DUAL FORCE 1000ML',
        quantidadeOrdem: '',
        qtdFornecida: '1000',
        unidadeMedida: 'SH',
      },
      // Ambiguous order linked to 2 rows in plan
      {
        sourceRowNumber: 5,
        ordem: '00055999',
        lote: '',
        material: '1000613',
        textoBreve: 'MASTERFIX L PREMIER 2000 ML',
        quantidadeOrdem: '',
        qtdFornecida: '1000',
        unidadeMedida: 'SH',
      },
      // Conflicting duplicate inside SAP file (must block both, never sum!)
      {
        sourceRowNumber: 6,
        ordem: '00055103',
        lote: '',
        material: '1000636',
        textoBreve: 'MASTERFIX L PREMIER 2000 ML',
        quantidadeOrdem: '',
        qtdFornecida: '1200',
        unidadeMedida: 'SH',
      },
      {
        sourceRowNumber: 7,
        ordem: '00055103',
        lote: '',
        material: '1000636',
        textoBreve: 'MASTERFIX L PREMIER 2000 ML',
        quantidadeOrdem: '',
        qtdFornecida: '1500',
        unidadeMedida: 'SH',
      },
    ],
    base,
  );

  assert.equal(preview.summary.validatedCount, 0);
  assert.equal(preview.summary.notFoundCount, 1);
  assert.equal(preview.summary.divergenceCount, 5);
  assert.equal(preview.items[0].statusLabel, 'Não localizado');
  assert.equal(preview.items[1].inconsistencyCode, 'sku_mismatch');
  assert.equal(preview.items[2].inconsistencyCode, 'product_mismatch');
  assert.equal(preview.items[3].inconsistencyCode, 'ambiguous_base_match');
  assert.equal(preview.items[4].inconsistencyCode, 'duplicate_conflict');
  assert.equal(preview.items[5].inconsistencyCode, 'duplicate_conflict');
});

test('PA 6. Re-importing same report is idempotent (Sem alteração) and detects manual overrides on any of the 3 columns', () => {
  const base = makePaBaseRows();
  const sapRows = [
    {
      sourceRowNumber: 2,
      ordem: '00055101',
      lote: 'LPA-101',
      material: '1000613',
      textoBreve: 'MASTERFIX L PREMIER 2000 ML',
      quantidadeOrdem: '2500',
      qtdFornecida: '2475',
      unidadeMedida: 'SH',
    },
  ];

  // 1st import
  const p1 = buildSapPaImportPreview(sapRows, base);
  assert.equal(p1.summary.validatedCount, 1);
  const after1 = applySapPaVolumeUpdatesToRows(base, buildSapPaUpdateOperations(p1, base));

  // 2nd identical import -> Sem alteração
  const p2 = buildSapPaImportPreview(sapRows, after1);
  assert.equal(p2.summary.validatedCount, 0);
  assert.equal(p2.summary.unchangedCount, 1);
  assert.equal(p2.items[0].statusLabel, 'Sem alteração');

  // Simulate manual override on volumePaDoses only -> flagged Validado again so user can confirm replacing
  const manuallyAdjusted = after1.map((r) =>
    r.ordemPa === '00055101' ? { ...r, volumePaDoses: '49000' } : r,
  );
  const p3 = buildSapPaImportPreview(sapRows, manuallyAdjusted);
  assert.equal(p3.summary.validatedCount, 1);
  assert.equal(p3.items[0].newSh, '2475');
  assert.equal(p3.items[0].newDoses, '49500');
  assert.equal(p3.items[0].newL, '4950');
});

test('PA 7. Parses "Data real do fim" (serial, DD/MM/AAAA, DD.MM.AAAA, ISO, AAAAMMDD) and ignores "Data início real"', () => {
  assert.equal(resolveSapPaFieldFromHeader('Data real do fim'), 'dataRealFim');
  assert.equal(resolveSapPaFieldFromHeader('Data início real'), null);
  assert.equal(resolveSapPaFieldFromHeader('Data inicio real'), null);

  // Excel serial date 46464 = 18/03/2027
  const expectedIso = '2027-03-18';
  const expectedDisplay = '18/03/2027';

  const ws = XLSX.utils.aoa_to_sheet([
    ['Ordem', 'Material', 'Texto breve material', 'Qtd.fornecida', 'Unidade de medida', 'Data início real', 'Data real do fim'],
    ['00055101', '1000613', 'MASTERFIX L PREMIER 2000 ML', 2475, 'SH', '01/01/2027', 46464],
    ['00055102', '1000617', 'MASTERFIX L DUAL FORCE 2000ML', 1000, 'SH', '02/01/2027', '22/12/2026'],
    ['00055103', '1000636', 'MASTERFIX L PREMIER 2000 ML', 1500, 'SH', '03/01/2027', '20261228'],
  ]);
  ws['G2'].z = 'dd/mm/yyyy';
  ws['G3'].t = 's';
  ws['G4'].t = 's';
  ws['A2'].t = 's'; ws['A3'].t = 's'; ws['A4'].t = 's';

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'PA_DATAS');
  const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as Uint8Array;

  const parsed = parseSapPaExcelBuffer(buf, 'sap_pa_datas.xlsx');
  assert.equal(parsed.missingRequiredHeaders.length, 0);
  assert.ok(parsed.resolvedColumns.dataRealFim);
  assert.equal(parsed.resolvedColumns.dataRealFim?.columnIndex, 6); // column G, NOT column F ("Data início real")

  const d1 = parseSapPaFinishDate(parsed.rows[0].dataRealFim, parsed.rows[0].dataRealFimNumeric, parsed.rows[0].dataRealFimCellType);
  assert.equal(d1.status, 'valid');
  assert.equal(d1.isoDate, expectedIso);
  assert.equal(d1.displayDate, expectedDisplay);

  const d2 = parseSapPaFinishDate(parsed.rows[1].dataRealFim, parsed.rows[1].dataRealFimNumeric, parsed.rows[1].dataRealFimCellType);
  assert.equal(d2.status, 'valid');
  assert.equal(d2.isoDate, '2026-12-22');
  assert.equal(d2.displayDate, '22/12/2026');

  const d3 = parseSapPaFinishDate(parsed.rows[2].dataRealFim, parsed.rows[2].dataRealFimNumeric, parsed.rows[2].dataRealFimCellType);
  assert.equal(d3.status, 'valid');
  assert.equal(d3.isoDate, '2026-12-28');
  assert.equal(d3.displayDate, '28/12/2026');

  assert.equal(parseSapPaFinishDate('15.04.2027').isoDate, '2027-04-15');
  assert.equal(parseSapPaFinishDate('2027-04-15').displayDate, '15/04/2027');
  assert.equal(parseSapPaFinishDate('00000000').status, 'empty');
  assert.equal(parseSapPaFinishDate('').status, 'empty');
  assert.equal(parseSapPaFinishDate('31/02/2027').status, 'invalid');
  assert.equal(parseSapPaFinishDate('data-invalida').status, 'invalid');
});

test('PA 8. Updates all 4 columns simultaneously, preserves existing date when SAP date is empty/invalid, and detects date-only diffs', () => {
  const base = makePaBaseRows().map((r) =>
    r.ordemPa === '00055102'
      ? { ...r, dataRealizadoPa: '2026-12-10' }
      : r.ordemPa === '00055103'
        ? { ...r, dataRealizadoPa: '2026-12-15' }
        : r,
  );

  const sapRows = [
    // Valid volume + valid date -> updates all 4 columns
    {
      sourceRowNumber: 2,
      ordem: '00055101',
      lote: 'LPA-101',
      material: '1000613',
      textoBreve: 'MASTERFIX L PREMIER 2000 ML',
      quantidadeOrdem: '',
      qtdFornecida: '2475',
      unidadeMedida: 'SH',
      dataRealFim: '22/12/2026',
    },
    // Valid volume + EMPTY date -> updates 3 volumes, PRESERVES existing '2026-12-10'
    {
      sourceRowNumber: 3,
      ordem: '00055102',
      lote: 'LPA-102',
      material: '1000617',
      textoBreve: 'MASTERFIX L DUAL FORCE 2000ML',
      quantidadeOrdem: '',
      qtdFornecida: '2500',
      unidadeMedida: 'SH',
      dataRealFim: '',
    },
    // Same 3 volumes (1500/30000/3000) + DIFFERENT valid date -> Validado (updates date!)
    {
      sourceRowNumber: 4,
      ordem: '00055103',
      lote: 'LPA-103',
      material: '1000636',
      textoBreve: 'MASTERFIX L PREMIER 2000 ML',
      quantidadeOrdem: '',
      qtdFornecida: '1500',
      unidadeMedida: 'SH',
      dataRealFim: '20/12/2026',
    },
  ];

  const p1 = buildSapPaImportPreview(sapRows, base);
  assert.equal(p1.summary.validatedCount, 3);
  assert.equal(p1.items[0].shouldUpdateDate, true);
  assert.equal(p1.items[0].newDataRealizadoPa, '2026-12-22');
  assert.equal(p1.items[1].shouldUpdateDate, false);
  assert.equal(p1.items[1].newDataRealizadoPa, '2026-12-10');
  assert.equal(p1.items[2].shouldUpdateDate, true);
  assert.equal(p1.items[2].newDataRealizadoPa, '2026-12-20');

  const ops = buildSapPaUpdateOperations(p1, base);
  const after = applySapPaVolumeUpdatesToRows(base, ops, 123456);
  assert.equal(after[0].volumePaSh, '2475');
  assert.equal(after[0].volumePaDoses, '49500');
  assert.equal(after[0].volumePaL, '4950');
  assert.equal(after[0].dataRealizadoPa, '2026-12-22');
  assert.equal(after[0].volumeRealizadoPiDoses, '50000'); // untouched!
  assert.equal(after[0].statusPa, 'Finalizado'); // auto-updated when all 3 PA volumes > 0!

  assert.equal(after[1].volumePaSh, '2500');
  assert.equal(after[1].dataRealizadoPa, '2026-12-10'); // preserved!

  assert.equal(after[2].volumePaSh, '1500');
  assert.equal(after[2].dataRealizadoPa, '2026-12-20'); // updated date!

  // Invalid date does NOT overwrite existing date
  const pInvalid = buildSapPaImportPreview(
    [
      {
        sourceRowNumber: 2,
        ordem: '00055101',
        lote: 'LPA-101',
        material: '1000613',
        textoBreve: 'MASTERFIX L PREMIER 2000 ML',
        quantidadeOrdem: '',
        qtdFornecida: '2475',
        unidadeMedida: 'SH',
        dataRealFim: '31/02/2027',
      },
    ],
    after,
  );
  assert.equal(pInvalid.items[0].status, 'sem_alteracao');
  assert.equal(pInvalid.items[0].shouldUpdateDate, false);
  assert.equal(pInvalid.items[0].newDataRealizadoPa, '2026-12-22');
  assert.equal(pInvalid.items[0].checks.data, 'review');

  // Re-importing identical report with valid date -> idempotent Sem alteração
  const pIdem = buildSapPaImportPreview(sapRows, after);
  assert.equal(pIdem.summary.validatedCount, 0);
  assert.equal(pIdem.summary.unchangedCount, 3);
});

test('PA 9. Duplicate SAP rows differing only in "Data real do fim" are flagged as conflicting duplicates', () => {
  const base = makePaBaseRows();
  const preview = buildSapPaImportPreview(
    [
      {
        sourceRowNumber: 2,
        ordem: '00055101',
        lote: 'LPA-101',
        material: '1000613',
        textoBreve: 'MASTERFIX L PREMIER 2000 ML',
        quantidadeOrdem: '',
        qtdFornecida: '2475',
        unidadeMedida: 'SH',
        dataRealFim: '22/12/2026',
      },
      {
        sourceRowNumber: 3,
        ordem: '00055101',
        lote: 'LPA-101',
        material: '1000613',
        textoBreve: 'MASTERFIX L PREMIER 2000 ML',
        quantidadeOrdem: '',
        qtdFornecida: '2475',
        unidadeMedida: 'SH',
        dataRealFim: '23/12/2026',
      },
    ],
    base,
  );
  assert.equal(preview.summary.validatedCount, 0);
  assert.equal(preview.summary.divergenceCount, 2);
  assert.equal(preview.items[0].inconsistencyCode, 'duplicate_conflict');
  assert.equal(preview.items[1].inconsistencyCode, 'duplicate_conflict');
});

test('PA 10. Auto-updates Status PA to "Finalizado" when all 3 volumes > 0, preserves status on 0, and supports status-only re-import', () => {
  const rows = [
    createNewPlanRow(0, {
      ordemPa: '00066101',
      skuPa: '1000613',
      produto: 'MASTERFIX L PREMIER (2000 ML)',
      statusPa: 'Envase programado',
      volumePaSh: '2000',
      volumePaDoses: '40000',
      volumePaL: '4000',
      dataRealizadoPa: '2026-12-22',
    }),
    createNewPlanRow(1, {
      ordemPa: '00066102',
      skuPa: '1000613',
      produto: 'MASTERFIX L PREMIER (2000 ML)',
      statusPa: 'Em linha',
      volumePaSh: '',
      volumePaDoses: '',
      volumePaL: '',
    }),
  ];

  const sapRows = [
    {
      sourceRowNumber: 2,
      ordem: '00066101',
      lote: '',
      material: '1000613',
      textoBreve: 'MASTERFIX L PREMIER 2000 ML',
      quantidadeOrdem: '',
      qtdFornecida: '2000',
      unidadeMedida: 'SH',
      dataRealFim: '22/12/2026',
    },
    {
      sourceRowNumber: 3,
      ordem: '00066102',
      lote: '',
      material: '1000613',
      textoBreve: 'MASTERFIX L PREMIER 2000 ML',
      quantidadeOrdem: '',
      qtdFornecida: '0',
      unidadeMedida: 'SH',
      dataRealFim: '',
    },
  ];

  const preview = buildSapPaImportPreview(sapRows, rows);
  assert.equal(preview.summary.validatedCount, 2);
  // Row 0: volumes & date identical, ONLY Status PA needs update -> Finalizado
  assert.equal(preview.items[0].shouldUpdateStatusPa, true);
  assert.equal(preview.items[0].newStatusPa, 'Finalizado');
  assert.match(preview.items[0].statusMessage, /Finalizado/);
  // Row 1: quantity is 0 -> keep existing Status PA ("Em linha")
  assert.equal(preview.items[1].shouldUpdateStatusPa, false);

  const ops = buildSapPaUpdateOperations(preview, rows);
  const updated = applySapPaVolumeUpdatesToRows(rows, ops, 777);
  assert.equal(updated[0].statusPa, 'Finalizado');
  assert.equal(updated[1].volumePaSh, '0');
  assert.equal(updated[1].statusPa, 'Em linha');

  const hist = buildSapPaImportHistoryRecord({
    fileName: 'status_pa.xlsx',
    userEmail: 'pcp@test.com',
    userName: 'PCP',
    preview,
    ops,
  });
  assert.equal(hist.changes[0].previousStatusPa, 'Envase programado');
  assert.equal(hist.changes[0].newStatusPa, 'Finalizado');
  assert.equal(hist.changes[1].newStatusPa, 'Em linha');

  // Re-import is idempotent
  const preview2 = buildSapPaImportPreview(sapRows, updated);
  assert.equal(preview2.summary.validatedCount, 0);
  assert.equal(preview2.summary.unchangedCount, 2);
});
