import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyRow } from './planLogic';
import {
  deriveSyncStatus,
  detectRowEditConflict,
  formatSyncTimestamp,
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

  it('validates migration rows and checks all 36 columns and duplicate IDs', () => {
    const r1 = createEmptyRow(0, { ordemPi: '101', produto: 'Produto A' }, 'same_id');
    const r2 = createEmptyRow(1, { ordemPa: '202', produto: 'Produto B' }, 'same_id');
    const summary = validateMigrationRows([r1, r2]);
    assert.equal(summary.totalRows, 2);
    assert.equal(summary.columnCount, 36);
    assert.equal(summary.rowsWithOrdemPi, 1);
    assert.equal(summary.rowsWithOrdemPa, 1);
    assert.equal(summary.distinctProducts, 2);
    assert.equal(summary.duplicateIdsResolved, 1);
  });

  it('formats timestamps consistently in pt-BR DD/MM/AAAA HH:mm:ss', () => {
    assert.equal(formatSyncTimestamp(null), '—');
    const sample = new Date(2026, 11, 28, 9, 5, 7).getTime();
    assert.equal(formatSyncTimestamp(sample), '28/12/2026 09:05:07');
  });
});
