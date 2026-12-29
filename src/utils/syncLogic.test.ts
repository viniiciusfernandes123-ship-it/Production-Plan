import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyRow } from './planLogic';
import {
  classifyFirestoreWriteError,
  dedupeRowsById,
  deriveSyncStatus,
  detectRowEditConflict,
  formatSyncTimestamp,
  mergeLiveRowsWithPendingPatches,
  mergeUpsertedRowsById,
  SYNC_STATUS_LABELS,
  validateMigrationRows,
} from './syncLogic';

describe('syncLogic', () => {
  it('derives the exact four required sync states and never reports Sincronizado before server confirmation', () => {
    assert.equal(SYNC_STATUS_LABELS.saving, 'Salvando...');
    assert.equal(SYNC_STATUS_LABELS.synced, 'Sincronizado');
    assert.equal(SYNC_STATUS_LABELS.error, 'Erro ao salvar');
    assert.equal(SYNC_STATUS_LABELS.offline, 'Sem conexão');

    // Offline always wins
    assert.equal(
      deriveSyncStatus({
        isOnline: false,
        savingCount: 1,
        hasPendingWrites: true,
        serverConfirmed: true,
        fromCache: true,
        hasSaveError: true,
        connectionLost: false,
      }),
      'offline',
    );

    // Connection lost via Firestore listener error -> offline
    assert.equal(
      deriveSyncStatus({
        isOnline: true,
        savingCount: 0,
        hasPendingWrites: false,
        serverConfirmed: true,
        fromCache: false,
        hasSaveError: false,
        connectionLost: true,
      }),
      'offline',
    );

    // In-flight save or pending local writes -> saving (never synced)
    assert.equal(
      deriveSyncStatus({
        isOnline: true,
        savingCount: 1,
        hasPendingWrites: false,
        serverConfirmed: true,
        fromCache: false,
        hasSaveError: false,
        connectionLost: false,
      }),
      'saving',
    );

    assert.equal(
      deriveSyncStatus({
        isOnline: true,
        savingCount: 0,
        hasPendingWrites: true,
        serverConfirmed: true,
        fromCache: false,
        hasSaveError: false,
        connectionLost: false,
      }),
      'saving',
    );

    // Cache-only snapshot before server confirmation -> never synced
    assert.equal(
      deriveSyncStatus({
        isOnline: true,
        savingCount: 0,
        hasPendingWrites: false,
        serverConfirmed: false,
        fromCache: true,
        hasSaveError: false,
        connectionLost: false,
      }),
      'saving',
    );

    // Write failure -> error
    assert.equal(
      deriveSyncStatus({
        isOnline: true,
        savingCount: 0,
        hasPendingWrites: false,
        serverConfirmed: true,
        fromCache: false,
        hasSaveError: true,
        connectionLost: false,
      }),
      'error',
    );

    // Confirmed server state -> synced
    assert.equal(
      deriveSyncStatus({
        isOnline: true,
        savingCount: 0,
        hasPendingWrites: false,
        serverConfirmed: true,
        fromCache: false,
        hasSaveError: false,
        connectionLost: false,
      }),
      'synced',
    );
  });

  it('allows normal edits when the server row has not changed concurrently', () => {
    const row = createEmptyRow(
      0,
      {
        ordemPi: '1008840',
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        volumeRealizadoPiDoses: '49000',
        statusPi: 'Envase programado',
      },
      'row_1',
    );
    row.updatedAtMs = 1_700_000_000_000;
    row.updatedByEmail = 'planejador1@empresa.com';

    const conflict = detectRowEditConflict({
      rowId: 'row_1',
      editorEmail: 'planejador2@empresa.com',
      expectedUpdatedAtMs: 1_700_000_000_000,
      baseFields: { volumeRealizadoPiDoses: '49000', statusPi: 'Envase programado' },
      attemptedPatch: { volumeRealizadoPiDoses: '49720', statusPi: 'Análise CQ' },
      serverRow: row,
    });

    assert.equal(conflict, null);
  });

  it('detects simultaneous edit conflict when another user updated the same field on the server', () => {
    const serverRow = createEmptyRow(
      0,
      {
        ordemPi: '1008840',
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        volumeRealizadoPiDoses: '49500',
        statusPi: 'Análise CQ',
      },
      'row_1',
    );
    serverRow.updatedAtMs = 1_700_000_005_000;
    serverRow.updatedByEmail = 'outro.planejador@empresa.com';

    const conflict = detectRowEditConflict({
      rowId: 'row_1',
      editorEmail: 'meu.email@empresa.com',
      expectedUpdatedAtMs: 1_700_000_000_000,
      baseFields: { volumeRealizadoPiDoses: '49000', statusPi: 'Envase programado' },
      attemptedPatch: { volumeRealizadoPiDoses: '49720' },
      serverRow,
    });

    assert.ok(conflict);
    assert.equal(conflict.reason, 'concurrent_edit');
    assert.equal(conflict.serverUpdatedByEmail, 'outro.planejador@empresa.com');
    assert.equal(conflict.conflictFields.length, 1);
    assert.equal(conflict.conflictFields[0].key, 'volumeRealizadoPiDoses');
    assert.equal(conflict.conflictFields[0].baseValue, '49000');
    assert.equal(conflict.conflictFields[0].serverCurrentValue, '49500');
    assert.equal(conflict.conflictFields[0].localNewValue, '49720');
  });

  it('detects simultaneous edit conflict when another user modified a different field on the same record', () => {
    const serverRow = createEmptyRow(
      0,
      {
        ordemPa: '200100',
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        volumePaSh: '2475',
        statusPa: 'Finalizado',
      },
      'row_2',
    );
    serverRow.updatedAtMs = 1_700_000_010_000;
    serverRow.updatedByEmail = 'colega@empresa.com';

    const conflict = detectRowEditConflict({
      rowId: 'row_2',
      editorEmail: 'eu@empresa.com',
      expectedUpdatedAtMs: 1_700_000_000_000,
      baseFields: {
        ordemPa: '200100',
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        volumePaSh: '',
        statusPa: 'Envase programado',
        comentariosPa: '',
      },
      attemptedPatch: { comentariosPa: 'Aguardando conferência' },
      serverRow,
    });

    assert.ok(conflict);
    assert.equal(conflict.reason, 'concurrent_edit');
    assert.equal(conflict.serverUpdatedByEmail, 'colega@empresa.com');
    assert.ok(conflict.conflictFields.some((c) => c.key === 'statusPa' && c.serverCurrentValue === 'Finalizado'));
  });

  it('detects when a row being edited was deleted on the server by another user', () => {
    const conflict = detectRowEditConflict({
      rowId: 'row_deleted',
      editorEmail: 'eu@empresa.com',
      expectedUpdatedAtMs: 1_700_000_000_000,
      baseFields: { ordemPi: '1009999', produto: 'PRODUTO X', statusPi: 'Análise CQ' },
      attemptedPatch: { statusPi: 'Liberado p/ Embalo' },
      serverRow: null,
    });

    assert.ok(conflict);
    assert.equal(conflict.reason, 'deleted');
    assert.equal(conflict.rowId, 'row_deleted');
    assert.equal(conflict.serverRow, null);
  });

  it('validates migration rows and checks all 37 columns and duplicate IDs', () => {
    const r1 = createEmptyRow(0, { ordemPi: '101', produto: 'Produto A' }, 'same_id');
    const r2 = createEmptyRow(1, { ordemPa: '202', produto: 'Produto B' }, 'same_id');
    const summary = validateMigrationRows([r1, r2]);
    assert.equal(summary.totalRows, 2);
    assert.equal(summary.columnCount, 37);
    assert.equal(summary.rowsWithOrdemPi, 1);
    assert.equal(summary.rowsWithOrdemPa, 1);
    assert.equal(summary.distinctProducts, 2);
    assert.equal(summary.duplicateIdsResolved, 1);
  });

  it('does not trigger a false conflict when Mixed Order internal metadata keys are included in attemptedPatch', () => {
    const serverRow = createEmptyRow(
      0,
      {
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        planoVolumePiDoses: '15000',
        planoVolumePiSache: '750',
      },
      'row_mix_exp',
    );
    serverRow.mixedOrderGroupId = 'mix_abc123';
    serverRow.mixedOrderDestination = 'exportacao';
    serverRow.mixedOrderMarket = 'PY';
    serverRow.mixedOrderTotalPiDoses = '50027';
    serverRow.updatedAtMs = 1_700_000_000_000;
    serverRow.updatedByEmail = 'admin@empresa.com';

    const conflict = detectRowEditConflict({
      rowId: 'row_mix_exp',
      editorEmail: 'admin@empresa.com',
      expectedUpdatedAtMs: 1_700_000_000_000,
      baseFields: {
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        planoVolumePiDoses: '15000',
        planoVolumePiSache: '750',
      },
      attemptedPatch: {
        planoVolumePiDoses: '15000',
        planoVolumePiSache: '750',
        // @ts-expect-error simulating PlanRowUpdatePatch carrying mixedOrderTotalPiDoses
        mixedOrderTotalPiDoses: '60000',
      },
      serverRow,
    });

    assert.equal(conflict, null);
  });

  it('formats timestamps consistently in pt-BR DD/MM/AAAA HH:mm:ss', () => {
    assert.equal(formatSyncTimestamp(null), '—');
    const sample = new Date(2026, 11, 28, 9, 5, 7).getTime();
    assert.equal(formatSyncTimestamp(sample), '28/12/2026 09:05:07');
  });

  it('preserves pending unsaved patches when live Firestore snapshots arrive while keeping remote changes on other rows/fields', () => {
    const rowA = createEmptyRow(0, { ordemPi: '1000', lotePi: 'L01', statusPi: 'Análise CQ' }, 'row_a');
    const rowB = createEmptyRow(1, { ordemPi: '2000', statusPa: 'Finalizado' }, 'row_b');
    const pending = new Map([['row_a', { ordemPi: '1009999', lotePi: 'L99' }]]);

    const merged = mergeLiveRowsWithPendingPatches([rowA, rowB], pending);
    assert.equal(merged[0].ordemPi, '1009999');
    assert.equal(merged[0].lotePi, 'L99');
    // Remote change on untouched field of the same row is preserved
    assert.equal(merged[0].statusPi, 'Análise CQ');
    // Unrelated row comes straight from server
    assert.equal(merged[1].statusPa, 'Finalizado');
  });

  it('strictly separates Firestore version/concurrency conflicts from permission-denied errors', () => {
    assert.equal(
      classifyFirestoreWriteError('failed-precondition', 'currentDocument.updateTime mismatch'),
      'version_conflict',
    );
    assert.equal(
      classifyFirestoreWriteError('aborted', 'Transaction aborted due to concurrent update'),
      'version_conflict',
    );
    assert.equal(
      classifyFirestoreWriteError('permission-denied', 'Missing or insufficient permissions.'),
      'permission',
    );
    assert.equal(
      classifyFirestoreWriteError('unavailable', 'The service is currently unavailable.'),
      'network',
    );
    assert.equal(classifyFirestoreWriteError('not-found', 'No document to update'), 'not_found');
    assert.equal(classifyFirestoreWriteError('invalid-argument', 'Field exceeds limit'), 'invalid_argument');
  });

  it('dedupeRowsById preserves reference when unique and removes duplicates keeping latest version', () => {
    const r1 = createEmptyRow(0, { produto: 'Produto A', ordemPi: '100' }, 'row_68785cdc665044be');
    const r2 = createEmptyRow(1, { produto: 'Produto B', ordemPi: '200' }, 'row_def67d2990fa49f6');
    const uniqueList = [r1, r2];
    assert.equal(dedupeRowsById(uniqueList), uniqueList);

    const r1Updated = createEmptyRow(0, { produto: 'Produto A', ordemPi: '101' }, 'row_68785cdc665044be');
    const deduped = dedupeRowsById([r1, r2, r1Updated]);
    assert.equal(deduped.length, 2);
    assert.deepEqual(
      deduped.map((r) => r.id),
      ['row_68785cdc665044be', 'row_def67d2990fa49f6'],
    );
    assert.equal(deduped[0].ordemPi, '101');
  });

  it('mergeUpsertedRowsById prevents duplicate React keys when onSnapshot already delivered imported rows before setRows runs', () => {
    const existing = createEmptyRow(0, { ordemPi: '1000', produto: 'MASTERFIX L PREMIER (2000 ML)' }, 'row_existing');
    const created1 = createEmptyRow(1, { ordemPi: '1001', produto: 'MASTERFIX L PREMIER (2000 ML)' }, 'row_68785cdc665044be');
    const created2 = createEmptyRow(2, { ordemPi: '1002', produto: 'MASTERFIX DUAL FORCE (2000 ML)' }, 'row_def67d2990fa49f6');
    const created3 = createEmptyRow(3, { ordemPi: '1003', produto: 'MASTERFIX L PREMIER (2000 ML)' }, 'row_7550e726e36943bd');

    // Simulate onSnapshot firing while await batchUpsertWorkspaceRows was resolving:
    // prev already contains created1 and created2 from the live Firestore snapshot!
    const prevAfterSnapshot = [existing, { ...created1, updatedAtMs: 1_700_000_000_000 }, created2];
    const updateMap = new Map([['row_existing', { statusPi: 'Análise CQ' }]]);

    const next = mergeUpsertedRowsById(prevAfterSnapshot, [created1, created2, created3], updateMap);
    const ids = next.map((r) => r.id);
    assert.equal(new Set(ids).size, ids.length, 'All row IDs must remain strictly unique');
    assert.deepEqual(ids, [
      'row_existing',
      'row_68785cdc665044be',
      'row_def67d2990fa49f6',
      'row_7550e726e36943bd',
    ]);
    assert.equal(next[0].statusPi, 'Análise CQ');
    assert.equal(next[1].updatedAtMs, 1_700_000_000_000);
  });

  it('mergeLiveRowsWithPendingPatches deduplicates rows if an upstream array contains repeated IDs', () => {
    const rowA = createEmptyRow(0, { ordemPi: '1000' }, 'row_dup');
    const rowADup = createEmptyRow(0, { ordemPi: '1001' }, 'row_dup');
    const merged = mergeLiveRowsWithPendingPatches([rowA, rowADup], new Map());
    assert.equal(merged.length, 1);
    assert.equal(merged[0].ordemPi, '1001');
  });
});

