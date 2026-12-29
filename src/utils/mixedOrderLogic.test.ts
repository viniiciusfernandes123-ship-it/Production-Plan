import assert from 'node:assert/strict';
import test from 'node:test';
import { PLAN_COLUMNS, PRODUCT_CATALOG, type PlanRow } from '../types/plan';
import { createNewPlanRow } from './planLogic';
import {
  buildUnlinkMixedOrderPatch,
  computeDeduplicatedPiMetrics,
  computeMixedOrderLinkedCellUpdate,
  computeMixedOrderTotalUpdate,
  createLinkedMixedOrderRows,
  distributeSapPiRealizedForMixedOrder,
  expandBatchPatchesWithMixedOrderSync,
  findMixedOrderSibling,
  isMixedOrderRow,
  validateMixedOrderDraft,
} from './mixedOrderLogic';
import {
  applySapVolumeUpdatesToRows,
  buildSapImportPreview,
  buildSapUpdateOperations,
} from './sapImportLogic';
import {
  applySapPaVolumeUpdatesToRows,
  buildSapPaImportPreview,
  buildSapPaUpdateOperations,
} from './sapPaImportLogic';

// Scenario 1: Criação PY + BR
test('1. Creates linked Mixed Order PY + BR with exact Exportação first, Nacional second, SKUs, and shared link metadata', () => {
  const { exportRow, nationalRow } = createLinkedMixedOrderRows({
    produto: 'MASTERFIX L PREMIER (2000 ML)',
    biorreator: 'BIO-11 (5000L)',
    dataEnvasePi: '2026-06-10',
    exportMarket: 'PY',
    totalPiDoses: '50027',
    exportPiDoses: '15000',
    startRowOrder: 10,
    products: PRODUCT_CATALOG,
  });

  // Always keeps exact 37 visible columns unchanged
  assert.equal(PLAN_COLUMNS.length, 37);

  // Consecutive ordering: Exportação first, Nacional second
  assert.equal(exportRow.rowOrder, 10);
  assert.equal(nationalRow.rowOrder, 11);

  // Internal link metadata
  assert.equal(isMixedOrderRow(exportRow), true);
  assert.equal(isMixedOrderRow(nationalRow), true);
  assert.equal(exportRow.mixedOrderGroupId, nationalRow.mixedOrderGroupId);
  assert.equal(exportRow.mixedOrderDestination, 'exportacao');
  assert.equal(exportRow.mixedOrderMarket, 'PY');
  assert.equal(nationalRow.mixedOrderDestination, 'nacional');
  assert.equal(nationalRow.mixedOrderMarket, 'BR');
  assert.equal(exportRow.mixedOrderTotalPiDoses, '50027');
  assert.equal(nationalRow.mixedOrderTotalPiDoses, '50027');

  // SKUs & PI attributes
  assert.equal(exportRow.skuPi, '2000269');
  assert.equal(nationalRow.skuPi, '2000269');
  assert.equal(exportRow.skuPa, '1000636'); // Paraguai
  assert.equal(nationalRow.skuPa, '1000613'); // Nacional
  assert.equal(exportRow.biorreator, 'BIO-11 (5000L)');
  assert.equal(nationalRow.biorreator, 'BIO-11 (5000L)');
  assert.equal(exportRow.dataEnvasePi, '2026-06-10');
  assert.equal(nationalRow.dataEnvasePi, '2026-06-10');
  assert.equal(exportRow.statusPi, 'Envase programado');
  assert.equal(nationalRow.statusPi, 'Envase programado');
  assert.equal(exportRow.statusPa, 'Envase programado');
  assert.equal(nationalRow.statusPa, 'Envase programado');
  assert.equal(exportRow.maquinaEnvase, 'Quality');
  assert.equal(nationalRow.maquinaEnvase, 'Quality');
});

// Scenario 2: Criação EU + BR
test('2. Creates linked Mixed Order EU + BR with EU Exportação first and BR Nacional second', () => {
  const { exportRow, nationalRow } = createLinkedMixedOrderRows({
    produto: 'MASTERFIX L PREMIER (2000 ML)',
    biorreator: 'BIO-12 (5000L)',
    dataEnvasePi: '2026-06-15',
    exportMarket: 'EU',
    totalPiDoses: '50027',
    exportPiDoses: '12000',
    startRowOrder: 0,
    products: PRODUCT_CATALOG,
  });

  assert.equal(exportRow.rowOrder, 0);
  assert.equal(nationalRow.rowOrder, 1);
  assert.equal(exportRow.mixedOrderMarket, 'EU');
  assert.equal(exportRow.skuPa, '1000660'); // Europa
  assert.equal(nationalRow.mixedOrderMarket, 'BR');
  assert.equal(nationalRow.skuPa, '1000613'); // Nacional
  assert.equal(exportRow.planoVolumePiDoses, '12000');
  assert.equal(nationalRow.planoVolumePiDoses, '38027');

  // Rejects invalid export >= total or <= 0
  assert.equal(
    validateMixedOrderDraft({
      produto: 'MASTERFIX L PREMIER (2000 ML)',
      biorreator: 'BIO-12 (5000L)',
      dataEnvasePi: '2026-06-15',
      exportMarket: 'EU',
      totalPiDoses: '50027',
      exportPiDoses: '50027',
      products: PRODUCT_CATALOG,
    }).ok,
    false,
  );
  assert.equal(
    validateMixedOrderDraft({
      produto: 'MASTERFIX L PREMIER (2000 ML)',
      biorreator: 'BIO-12 (5000L)',
      dataEnvasePi: '2026-06-15',
      exportMarket: 'EU',
      totalPiDoses: '50027',
      exportPiDoses: '0',
      products: PRODUCT_CATALOG,
    }).ok,
    false,
  );
});

// Scenario 3: Sincronização bidirecional de PI sem sincronizar dados de PA
test('3. Synchronizes shared PI fields bidirectionally while keeping PA fields strictly independent', () => {
  const { exportRow, nationalRow } = createLinkedMixedOrderRows({
    produto: 'MASTERFIX L PREMIER (2000 ML)',
    biorreator: 'BIO-11 (5000L)',
    dataEnvasePi: '2026-06-10',
    exportMarket: 'PY',
    totalPiDoses: '50027',
    exportPiDoses: '15000',
    startRowOrder: 0,
    products: PRODUCT_CATALOG,
  });
  let rows: PlanRow[] = [exportRow, nationalRow];

  // Edit Ordem PI on Exportação -> syncs to Nacional
  const resOrdemPi = computeMixedOrderLinkedCellUpdate({
    row: rows[0],
    allRows: rows,
    key: 'ordemPi',
    rawValue: '00055100',
    products: PRODUCT_CATALOG,
  });
  assert.equal(resOrdemPi.ok, true);
  assert.equal(resOrdemPi.primaryPatch.ordemPi, '00055100');
  assert.equal(resOrdemPi.siblingId, nationalRow.id);
  assert.equal(resOrdemPi.siblingPatch?.ordemPi, '00055100');

  rows = rows.map((r) =>
    r.id === exportRow.id
      ? { ...r, ...resOrdemPi.primaryPatch }
      : r.id === nationalRow.id
        ? { ...r, ...resOrdemPi.siblingPatch }
        : r,
  );

  // Edit Lote PI on Nacional -> syncs back to Exportação (bidirectional)
  const resLotePi = computeMixedOrderLinkedCellUpdate({
    row: rows[1],
    allRows: rows,
    key: 'lotePi',
    rawValue: 'LPI-260610',
    products: PRODUCT_CATALOG,
  });
  assert.equal(resLotePi.ok, true);
  assert.equal(resLotePi.siblingId, exportRow.id);
  assert.equal(resLotePi.siblingPatch?.lotePi, 'LPI-260610');

  // Edit Status PI on Nacional -> syncs to Exportação
  const resStatusPi = computeMixedOrderLinkedCellUpdate({
    row: rows[1],
    allRows: rows,
    key: 'statusPi',
    rawValue: 'Liberado p/ Embalo',
    products: PRODUCT_CATALOG,
  });
  assert.equal(resStatusPi.siblingPatch?.statusPi, 'Liberado p/ Embalo');

  // Edit Data envase PI on Exportação -> syncs Data envase PI & Semana PI, does NOT overwrite sibling PA dates
  const resDataPi = computeMixedOrderLinkedCellUpdate({
    row: rows[0],
    allRows: rows,
    key: 'dataEnvasePi',
    rawValue: '2026-06-20',
    products: PRODUCT_CATALOG,
  });
  assert.equal(resDataPi.siblingPatch?.dataEnvasePi, '2026-06-20');
  assert.equal(resDataPi.siblingPatch?.semanaPi, resDataPi.primaryPatch.semanaPi);
  assert.equal(resDataPi.siblingPatch?.previsaoLiberacaoPa, undefined);
  assert.equal(resDataPi.siblingPatch?.semanaPa, undefined);

  // Edit PA fields on Exportação -> MUST NOT sync to Nacional
  const resOrdemPa = computeMixedOrderLinkedCellUpdate({
    row: rows[0],
    allRows: rows,
    key: 'ordemPa',
    rawValue: '10099001',
    products: PRODUCT_CATALOG,
  });
  assert.equal(resOrdemPa.siblingId, undefined);
  assert.equal(resOrdemPa.siblingPatch, undefined);

  const resStatusPa = computeMixedOrderLinkedCellUpdate({
    row: rows[0],
    allRows: rows,
    key: 'statusPa',
    rawValue: 'Finalizado',
    products: PRODUCT_CATALOG,
  });
  assert.equal(resStatusPa.siblingId, undefined);

  // Batch sync (paste/bulk edit) propagates shared PI fields to sibling without touching PA fields
  const expanded = expandBatchPatchesWithMixedOrderSync(
    [{ rowId: exportRow.id, patch: { biorreator: 'BIO-14 (5000L)', ordemPa: '10099002' } }],
    rows,
  );
  const siblingBatch = expanded.find((p) => p.rowId === nationalRow.id);
  assert.equal(siblingBatch?.patch.biorreator, 'BIO-14 (5000L)');
  assert.equal(siblingBatch?.patch.ordemPa, undefined);
});

// Scenario 4 & 5: Distribuição de volumes planejados + Edição manual (Exportação, Nacional, Total)
test('4 & 5. Distributes planned volumes cleanly (Total 50.027 = 15.000 + 35.027) and recalculates on manual edits', () => {
  const { exportRow, nationalRow } = createLinkedMixedOrderRows({
    produto: 'MASTERFIX L PREMIER (2000 ML)',
    biorreator: 'BIO-11 (5000L)',
    dataEnvasePi: '2026-06-10',
    exportMarket: 'PY',
    totalPiDoses: '50027',
    exportPiDoses: '15000',
    startRowOrder: 0,
    products: PRODUCT_CATALOG,
  });

  // Initial exact distribution across all 6 planned columns
  assert.equal(exportRow.planoDemandaPiDoses, '15000');
  assert.equal(exportRow.planoDemandaPiSh, '750');
  assert.equal(exportRow.planoVolumePiDoses, '15000');
  assert.equal(exportRow.planoVolumePiSache, '750');
  assert.equal(exportRow.planoDemandaPaDoses, '15000');
  assert.equal(exportRow.planoVolumePaDoses, '15000');

  assert.equal(nationalRow.planoDemandaPiDoses, '35027');
  assert.equal(nationalRow.planoDemandaPiSh, '1751,35');
  assert.equal(nationalRow.planoVolumePiDoses, '35027');
  assert.equal(nationalRow.planoVolumePiSache, '1751,35');
  assert.equal(nationalRow.planoDemandaPaDoses, '35027');
  assert.equal(nationalRow.planoVolumePaDoses, '35027');

  // Verify zero rounding drift in SH/Sachê sum: 750 + 1751.35 === 2501.35 === 50027 / 20
  const shSum =
    Number(exportRow.planoVolumePiSache.replace(',', '.')) +
    Number(nationalRow.planoVolumePiSache.replace(',', '.'));
  assert.equal(shSum, 50027 / 20);

  // Edit Exportação planned volume to 20.000 -> Nacional recalculates automatically to 30.027
  let rows: PlanRow[] = [exportRow, nationalRow];
  const editExp = computeMixedOrderLinkedCellUpdate({
    row: rows[0],
    allRows: rows,
    key: 'planoVolumePiDoses',
    rawValue: '20.000',
    products: PRODUCT_CATALOG,
  });
  assert.equal(editExp.ok, true);
  assert.equal(editExp.primaryPatch.planoVolumePiDoses, '20000');
  assert.equal(editExp.primaryPatch.planoVolumePiSache, '1000');
  assert.equal(editExp.primaryPatch.planoVolumePaDoses, '20000');
  assert.equal(editExp.siblingPatch?.planoVolumePiDoses, '30027');
  assert.equal(editExp.siblingPatch?.planoVolumePiSache, '1501,35');
  assert.equal(editExp.siblingPatch?.planoVolumePaDoses, '30027');

  rows = rows.map((r) =>
    r.id === exportRow.id
      ? { ...r, ...editExp.primaryPatch }
      : { ...r, ...editExp.siblingPatch },
  );

  // Edit Nacional planned volume to 25.027 -> Exportação recalculates automatically to 25.000
  const editNac = computeMixedOrderLinkedCellUpdate({
    row: rows[1],
    allRows: rows,
    key: 'planoDemandaPiDoses',
    rawValue: '25027',
    products: PRODUCT_CATALOG,
  });
  assert.equal(editNac.ok, true);
  assert.equal(editNac.primaryPatch.planoDemandaPiDoses, '25027');
  assert.equal(editNac.siblingPatch?.planoDemandaPiDoses, '25000');
  assert.equal(editNac.siblingPatch?.planoVolumePiSache, '1250');

  rows = rows.map((r) =>
    r.id === nationalRow.id
      ? { ...r, ...editNac.primaryPatch }
      : { ...r, ...editNac.siblingPatch },
  );

  // Reject out-of-bounds manual edit (>= total or <= 0)
  const invalidEdit = computeMixedOrderLinkedCellUpdate({
    row: rows[0],
    allRows: rows,
    key: 'planoVolumePiDoses',
    rawValue: '50027',
    products: PRODUCT_CATALOG,
  });
  assert.equal(invalidEdit.ok, false);

  // Edit Total planned volume to 60.000 -> keeps Exportação (25.000), recalculates Nacional (35.000)
  const totalUpdate = computeMixedOrderTotalUpdate(rows[0], rows[1], '60000');
  assert.equal(totalUpdate.ok, true);
  assert.equal(totalUpdate.exportDoses, 25000);
  assert.equal(totalUpdate.nationalDoses, 35000);
  assert.equal(totalUpdate.exportPatch?.mixedOrderTotalPiDoses, '60000');
  assert.equal(totalUpdate.nationalPatch?.planoVolumePiDoses, '35000');
  assert.equal(totalUpdate.nationalPatch?.planoVolumePiSache, '1750');
});

// Scenario 6: Importação SAP PI com prioridade Exportação -> Nacional (all 4 official examples + Status PI)
test('6. SAP PI import distributes realized doses with priority Exportação -> Nacional and sets Status PI to Análise CQ on both rows', () => {
  const { exportRow, nationalRow } = createLinkedMixedOrderRows({
    produto: 'MASTERFIX L PREMIER (2000 ML)',
    biorreator: 'BIO-11 (5000L)',
    dataEnvasePi: '2026-06-10',
    exportMarket: 'PY',
    totalPiDoses: '50027',
    exportPiDoses: '15000',
    startRowOrder: 0,
    products: PRODUCT_CATALOG,
  });
  exportRow.ordemPi = '00077001';
  nationalRow.ordemPi = '00077001';

  // Direct math verification for all 4 spec examples
  const ex1 = distributeSapPiRealizedForMixedOrder(50027, exportRow, nationalRow);
  assert.equal(ex1.exportRealizedDoses, 15000);
  assert.equal(ex1.nationalRealizedDoses, 35027);
  assert.equal(ex1.exceededPlannedTotal, false);

  const ex2 = distributeSapPiRealizedForMixedOrder(48000, exportRow, nationalRow);
  assert.equal(ex2.exportRealizedDoses, 15000);
  assert.equal(ex2.nationalRealizedDoses, 33000);
  assert.equal(ex2.exceededPlannedTotal, false);

  const ex3 = distributeSapPiRealizedForMixedOrder(12000, exportRow, nationalRow);
  assert.equal(ex3.exportRealizedDoses, 12000);
  assert.equal(ex3.nationalRealizedDoses, 0);
  assert.equal(ex3.exceededPlannedTotal, false);

  const ex4 = distributeSapPiRealizedForMixedOrder(52000, exportRow, nationalRow);
  assert.equal(ex4.exportRealizedDoses, 15000);
  assert.equal(ex4.nationalRealizedDoses, 37000);
  assert.equal(ex4.exceededPlannedTotal, true);

  // Full end-to-end SAP PI preview + ops + apply with 48.000 doses
  const baseRows = [exportRow, nationalRow];
  const preview = buildSapImportPreview(
    [
      {
        sourceRowNumber: 2,
        ordem: '00077001',
        material: '2000269',
        textoBreve: 'MASTERFIX L PREMIER (2000 ML)',
        qtdFornecida: '48.000',
        unidadeMedida: 'DO',
      },
    ],
    baseRows,
    PRODUCT_CATALOG,
  );

  assert.equal(preview.summary.readyToUpdate, 1);
  assert.equal(preview.summary.inconsistencyCount, 0);
  assert.equal(preview.items[0].validationResult, 'APROVADO');
  assert.equal(preview.items[0].mixedOrderDistribution?.newExportVolume, '15000');
  assert.equal(preview.items[0].mixedOrderDistribution?.newNationalVolume, '33000');
  assert.equal(preview.items[0].mixedOrderDistribution?.exceededPlannedTotal, false);

  const ops = buildSapUpdateOperations(preview, baseRows);
  assert.equal(ops.length, 2);
  const updated = applySapVolumeUpdatesToRows(baseRows, ops, 999);
  const updatedExp = updated.find((r) => r.id === exportRow.id)!;
  const updatedNac = updated.find((r) => r.id === nationalRow.id)!;

  assert.equal(updatedExp.volumeRealizadoPiDoses, '15000');
  assert.equal(updatedNac.volumeRealizadoPiDoses, '33000');
  assert.equal(updatedExp.statusPi, 'Análise CQ');
  assert.equal(updatedNac.statusPi, 'Análise CQ');
  // Planned volumes and PA fields preserved
  assert.equal(updatedExp.planoVolumePiDoses, '15000');
  assert.equal(updatedNac.planoVolumePiDoses, '35027');
  assert.equal(updatedExp.statusPa, 'Envase programado');
  assert.equal(updatedNac.statusPa, 'Envase programado');

  // Re-importing same SAP report is strictly idempotent
  const previewRepeat = buildSapImportPreview(
    [
      {
        sourceRowNumber: 2,
        ordem: '00077001',
        material: '2000269',
        textoBreve: 'MASTERFIX L PREMIER (2000 ML)',
        qtdFornecida: '48.000',
        unidadeMedida: 'DO',
      },
    ],
    updated,
    PRODUCT_CATALOG,
  );
  assert.equal(previewRepeat.summary.readyToUpdate, 0);
  assert.equal(previewRepeat.summary.unchangedCount, 1);

  // SAP excess (52.000 > 50.027) flags exceededPlannedTotal warning clearly
  const previewExcess = buildSapImportPreview(
    [
      {
        sourceRowNumber: 2,
        ordem: '00077001',
        material: '2000269',
        textoBreve: 'MASTERFIX L PREMIER (2000 ML)',
        qtdFornecida: '52.000',
        unidadeMedida: 'DO',
      },
    ],
    baseRows,
    PRODUCT_CATALOG,
  );
  assert.equal(previewExcess.items[0].mixedOrderDistribution?.exceededPlannedTotal, true);
  assert.equal(previewExcess.items[0].mixedOrderDistribution?.newExportVolume, '15000');
  assert.equal(previewExcess.items[0].mixedOrderDistribution?.newNationalVolume, '37000');
});

// Scenario 7: Importação SAP PA independente
test('7. SAP PA import updates ONLY the matched row (Exportação PA) without touching the linked Nacional row', () => {
  const { exportRow, nationalRow } = createLinkedMixedOrderRows({
    produto: 'MASTERFIX L PREMIER (2000 ML)',
    biorreator: 'BIO-11 (5000L)',
    dataEnvasePi: '2026-06-10',
    exportMarket: 'PY',
    totalPiDoses: '50027',
    exportPiDoses: '15000',
    startRowOrder: 0,
    products: PRODUCT_CATALOG,
  });
  exportRow.ordemPa = '10088101';
  exportRow.lotePa = 'LPA-PY-01';
  nationalRow.ordemPa = '10088102';
  nationalRow.lotePa = 'LPA-BR-01';

  const baseRows = [exportRow, nationalRow];
  const paPreview = buildSapPaImportPreview(
    [
      {
        sourceRowNumber: 2,
        ordem: '10088101',
        lote: 'LPA-PY-01',
        material: '1000636',
        textoBreve: 'MASTERFIX L PREMIER (2000 ML)',
        quantidadeOrdem: '750',
        qtdFornecida: '740',
        unidadeMedida: 'SH',
        dataRealFim: '2026-06-22',
      },
    ],
    baseRows,
    PRODUCT_CATALOG,
  );

  assert.equal(paPreview.summary.validatedCount, 1);
  const paOps = buildSapPaUpdateOperations(paPreview, baseRows);
  assert.equal(paOps.length, 1);
  assert.equal(paOps[0].rowId, exportRow.id);

  const afterPa = applySapPaVolumeUpdatesToRows(baseRows, paOps, 1000);
  const expAfter = afterPa.find((r) => r.id === exportRow.id)!;
  const nacAfter = afterPa.find((r) => r.id === nationalRow.id)!;

  assert.equal(expAfter.volumePaSh, '740');
  assert.equal(expAfter.statusPa, 'Finalizado');
  assert.equal(expAfter.dataRealizadoPa, '2026-06-22');
  // Nacional row is 100% untouched!
  assert.deepEqual(nacAfter, nationalRow);
});

// Scenario 8: Exclusão de 1 linha desvincula a remanescente sem alterar realizados ou PA
test('8. Deleting one row of a Mixed Order unlinks the surviving row cleanly without touching realized or PA data', () => {
  const { exportRow, nationalRow } = createLinkedMixedOrderRows({
    produto: 'MASTERFIX L PREMIER (2000 ML)',
    biorreator: 'BIO-11 (5000L)',
    dataEnvasePi: '2026-06-10',
    exportMarket: 'PY',
    totalPiDoses: '50027',
    exportPiDoses: '15000',
    startRowOrder: 0,
    products: PRODUCT_CATALOG,
  });
  nationalRow.volumeRealizadoPiDoses = '33000';
  nationalRow.ordemPa = '10088102';
  nationalRow.statusPa = 'Em linha';

  assert.equal(findMixedOrderSibling(exportRow, [exportRow, nationalRow])?.id, nationalRow.id);

  const unlinkPatch = buildUnlinkMixedOrderPatch();
  const surviving: PlanRow = { ...nationalRow, ...unlinkPatch };

  assert.equal(isMixedOrderRow(surviving), false);
  assert.equal(surviving.mixedOrderGroupId, '');
  assert.equal(surviving.volumeRealizadoPiDoses, '33000');
  assert.equal(surviving.ordemPa, '10088102');
  assert.equal(surviving.statusPa, 'Em linha');
  assert.equal(surviving.planoVolumePiDoses, '35027');
});

// Scenario 9 & 10: Controle de duplicidade de indicadores PI + linha padrão inalterada
test('9 & 10. Deduplicates PI batch counts and volumes while preserving standard row behavior', () => {
  const { exportRow, nationalRow } = createLinkedMixedOrderRows({
    produto: 'MASTERFIX L PREMIER (2000 ML)',
    biorreator: 'BIO-11 (5000L)',
    dataEnvasePi: '2026-06-10',
    exportMarket: 'PY',
    totalPiDoses: '50027',
    exportPiDoses: '15000',
    startRowOrder: 0,
    products: PRODUCT_CATALOG,
  });
  exportRow.volumeRealizadoPiDoses = '15000';
  nationalRow.volumeRealizadoPiDoses = '33000';

  const standardRow = createNewPlanRow(2, {
    skuPi: '2000268',
    produto: 'MASTERFIX L DUAL FORCE (2000ML)',
    planoVolumePiDoses: '49954',
    volumeRealizadoPiDoses: '49500',
  });
  assert.equal(isMixedOrderRow(standardRow), false);

  const metrics = computeDeduplicatedPiMetrics([exportRow, nationalRow, standardRow]);
  assert.equal(metrics.totalPaProcesses, 3); // 2 Mixed Order PA rows + 1 standard PA row
  assert.equal(metrics.uniquePiBatches, 2); // 1 Mixed Order PI batch + 1 standard PI batch
  assert.equal(metrics.mixedOrderBatchesCount, 1);
  assert.equal(metrics.totalPlannedPiDoses, 50027 + 49954);
  assert.equal(metrics.totalRealizedPiDoses, 48000 + 49500);
  assert.equal(metrics.exportPlannedPiDoses, 15000);
  assert.equal(metrics.nationalPlannedPiDoses, 35027);
  assert.equal(metrics.exportRealizedPiDoses, 15000);
  assert.equal(metrics.nationalRealizedPiDoses, 33000);
});

// Scenario 11: Conformidade de chaves de atualização com firestore.rules (mutableWorkspacePlanRowKeys)
test('11. All Mixed Order create, PI sync, PA edit, total adjustment, and unlink patches only emit keys allowed by firestore.rules', () => {
  const allowedMutableKeys = new Set<string>([
    'updatedByEmail', 'rowOrder',
    'skuPi', 'biorreator', 'produto', 'planoDemandaPiDoses', 'planoDemandaPiSh',
    'planoVolumePiDoses', 'planoVolumePiSache', 'volumeRealizadoPiDoses', 'semanaPi',
    'dataEnvasePi', 'ordemPi', 'lotePi', 'maquinaEnvase', 'statusPi', 'skuPa',
    'shsRealizadosPi', 'planoDemandaPaDoses', 'planoVolumePaDoses', 'semanaPa',
    'previsaoLiberacaoPa', 'dataRealizadoPa', 'ordemPa', 'lotePa', 'volumePaDoses',
    'volumePaSh', 'volumePaL', 'statusPa', 'detalhesPlano', 'perdaPiLitros',
    'perdaPiDoses', 'tipoPerdaPi', 'comentariosPi', 'perdaPaLitros', 'perdaPaDoses',
    'tipoPerdaPa', 'comentariosPa',
    'mixedOrderGroupId', 'mixedOrderDestination', 'mixedOrderMarket', 'mixedOrderTotalPiDoses',
    'updatedAt',
  ]);

  const { exportRow, nationalRow } = createLinkedMixedOrderRows({
    produto: 'MASTERFIX L PREMIER (2000 ML)',
    biorreator: 'BIO-11 (5000L)',
    dataEnvasePi: '2026-06-10',
    exportMarket: 'PY',
    totalPiDoses: '50027',
    exportPiDoses: '15000',
    startRowOrder: 0,
    products: PRODUCT_CATALOG,
  });
  assert.match(exportRow.mixedOrderGroupId ?? '', /^[a-zA-Z0-9_-]{1,128}$/);
  assert.equal(exportRow.mixedOrderGroupId, nationalRow.mixedOrderGroupId);

  const piEdit = computeMixedOrderLinkedCellUpdate({
    row: exportRow,
    allRows: [exportRow, nationalRow],
    key: 'ordemPi',
    rawValue: '00098765',
    products: PRODUCT_CATALOG,
  });
  assert.equal(piEdit.ok, true);
  assert.equal(piEdit.siblingPatch?.ordemPi, '00098765');

  const paEdit = computeMixedOrderLinkedCellUpdate({
    row: nationalRow,
    allRows: [exportRow, nationalRow],
    key: 'ordemPa',
    rawValue: '1070433',
    products: PRODUCT_CATALOG,
  });
  assert.equal(paEdit.ok, true);
  assert.equal(paEdit.siblingPatch, undefined);

  const totalEdit = computeMixedOrderTotalUpdate(exportRow, nationalRow, '60000');
  assert.equal(totalEdit.ok, true);

  const unlinkEdit = buildUnlinkMixedOrderPatch();

  for (const patch of [
    piEdit.primaryPatch,
    piEdit.siblingPatch ?? {},
    paEdit.primaryPatch,
    totalEdit.exportPatch ?? {},
    totalEdit.nationalPatch ?? {},
    unlinkEdit,
  ]) {
    for (const k of Object.keys(patch)) {
      assert.equal(allowedMutableKeys.has(k), true, `Key "${k}" is not in mutableWorkspacePlanRowKeys`);
    }
  }
});
