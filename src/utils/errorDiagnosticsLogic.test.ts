import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAppErrorRecord,
  classifyAppErrorCategory,
  formatErrorReportForClipboard,
  formatErrorTimestampPtBr,
  sanitizeDiagnosticText,
  shouldIgnoreGlobalError,
  upsertErrorHistory,
} from './errorDiagnosticsLogic';

test('Scenario 1: classifies Firestore permission-denied accurately', () => {
  const rec = buildAppErrorRecord({
    error: {
      code: 'permission-denied',
      message: 'Missing or insufficient permissions.',
      path: 'workspacePlanRows',
      operationType: 'write',
      rowIds: ['row_abc123'],
      fields: ['ordemPi', 'lotePi'],
    },
    operation: 'Salvar edição de célula',
    location: 'Planilha — Ordem (PI)',
    componentOrFunction: 'applyCellPatch',
    unsavedChanges: true,
    canRetry: true,
    timestampMs: Date.UTC(2026, 3, 15, 14, 30, 5),
  });

  assert.equal(rec.category, 'permission_denied');
  assert.equal(rec.categoryLabel, 'Permissão negada');
  assert.equal(rec.title, 'Erro identificado');
  assert.equal(rec.code, 'permission-denied');
  assert.equal(rec.unsavedChanges, true);
  assert.equal(rec.canRetry, true);
  assert.deepEqual(rec.diagnostic.affectedRecordIds, ['row_abc123']);
  assert.deepEqual(rec.diagnostic.fields, ['ordemPi', 'lotePi']);
  assert.equal(rec.diagnostic.firestorePath, 'workspacePlanRows');
});

test('Scenario 2: classifies connection failure / offline / unavailable', () => {
  const rec = buildAppErrorRecord({
    error: {
      code: 'unavailable',
      message: 'Failed to get document because the client is offline.',
    },
    categoryHint: 'save_error',
    operation: 'Sincronizar alterações com o servidor',
    location: 'Sincronização em tempo real',
    componentOrFunction: 'subscribeWorkspaceRows',
    unsavedChanges: true,
  });

  assert.equal(rec.category, 'connection_error');
  assert.equal(rec.categoryLabel, 'Erro de conexão');
  assert.equal(rec.code, 'unavailable');
});

test('Scenario 3: classifies cell save error with unsavedChanges flag', () => {
  const rec = buildAppErrorRecord({
    error: new Error('invalid-argument: field length exceeded'),
    categoryHint: 'save_error',
    operation: 'Salvar célula "Produto"',
    location: 'Planilha — Produto',
    componentOrFunction: 'applyCellPatch',
    affectedRecordIds: ['row_001'],
    fields: ['produto'],
    unsavedChanges: true,
    canRetry: true,
  });

  assert.equal(rec.category, 'save_error');
  assert.equal(rec.categoryLabel, 'Erro de salvamento');
  assert.equal(rec.code, 'invalid-argument');
  assert.equal(rec.unsavedChanges, true);
  assert.equal(rec.canRetry, true);
});

test('Scenario 4: classifies Mixed Order creation/linking error', () => {
  const rec = buildAppErrorRecord({
    error: new Error('Volume de exportação deve ser menor que o volume total de PI.'),
    categoryHint: 'mixed_order_error',
    operation: 'Criar Ordem Mista (PY + BR)',
    location: 'Modal Nova Ordem Mista',
    componentOrFunction: 'handleCreateLinkedMixedOrder',
    affectedRecordIds: ['row_exp', 'row_br'],
    unsavedChanges: true,
  });

  assert.equal(rec.category, 'mixed_order_error');
  assert.equal(rec.categoryLabel, 'Erro de Ordem Mista');
  assert.deepEqual(rec.diagnostic.affectedRecordIds, ['row_exp', 'row_br']);
});

test('Scenario 5: classifies SAP import error', () => {
  const rec = buildAppErrorRecord({
    error: new Error('Colunas obrigatórias ausentes no relatório SAP: Ordem, Qtd.fornecida.'),
    categoryHint: 'sap_import_error',
    operation: 'Processar relatório SAP PI',
    location: 'Importação SAP PI (SapImportModal)',
    componentOrFunction: 'handleProcessReport',
    extraInfo: { arquivo: 'sap_pi_abril.xlsx' },
  });

  assert.equal(rec.category, 'sap_import_error');
  assert.equal(rec.categoryLabel, 'Erro de importação SAP');
  assert.equal(rec.diagnostic.extraInfo?.arquivo, 'sap_pi_abril.xlsx');
});

test('Scenario 6: classifies Excel import error', () => {
  const rec = buildAppErrorRecord({
    error: new Error('Arquivo Excel corrompido ou sem planilhas válidas.'),
    categoryHint: 'excel_import_error',
    operation: 'Ler arquivo Excel para importação',
    location: 'Importação Excel (ImportPasteModal)',
    componentOrFunction: 'handleFileSelected',
    extraInfo: { arquivo: 'plano_corrompido.xlsx' },
  });

  assert.equal(rec.category, 'excel_import_error');
  assert.equal(rec.categoryLabel, 'Erro de importação Excel');
});

test('Scenario 7: classifies unexpected application error', () => {
  const rec = buildAppErrorRecord({
    error: new TypeError("Cannot read properties of undefined (reading 'rowOrder')"),
    operation: 'Execução da interface',
    location: 'Aplicativo Plano PCP',
    componentOrFunction: 'window.onerror',
  });

  assert.equal(rec.category, 'unexpected_error');
  assert.equal(rec.categoryLabel, 'Erro inesperado');
  assert.match(rec.technicalCause, /Cannot read properties of undefined/);
});

test('classifies sync_error and calculation_error properly', () => {
  assert.equal(
    classifyAppErrorCategory({
      code: 'aborted',
      message: 'Transaction aborted due to conflict',
      operation: 'Sincronizar linhas',
      location: 'Listener Firestore',
    }),
    'sync_error',
  );

  assert.equal(
    classifyAppErrorCategory({
      code: '',
      message: 'Divisão inválida na conversão SH',
      categoryHint: 'calculation_error',
      operation: 'Recalcular volumes',
      location: 'Cálculo automático',
    }),
    'calculation_error',
  );
});

test('sanitizes secrets, JWTs, API keys, Bearer tokens, and sensitive extraInfo keys', () => {
  const dirty =
    'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1aWQiOiIxMjM0NTY3ODkwIn0.signatureValue123456 ' +
    'key=AIzaSyD-1234567890abcdefghijklmno password=superSecret123 https://user:secretpass@db.example.com/path';

  const clean = sanitizeDiagnosticText(dirty);
  assert.equal(clean.includes('eyJhbGci'), false);
  assert.equal(clean.includes('AIzaSyD'), false);
  assert.equal(clean.includes('superSecret123'), false);
  assert.equal(clean.includes('secretpass'), false);

  const rec = buildAppErrorRecord({
    error: new Error(dirty),
    operation: 'Teste de segurança',
    location: 'Diagnóstico',
    componentOrFunction: 'test',
    extraInfo: {
      arquivo: 'ok.xlsx',
      apiKey: 'AIzaSyD-should-be-dropped',
      password: 'hidden',
      token: 'hidden-token',
    },
  });

  assert.equal(rec.diagnostic.extraInfo?.arquivo, 'ok.xlsx');
  assert.equal('apiKey' in (rec.diagnostic.extraInfo ?? {}), false);
  assert.equal('password' in (rec.diagnostic.extraInfo ?? {}), false);
  assert.equal('token' in (rec.diagnostic.extraInfo ?? {}), false);
});

test('ignores benign non-operational browser/auth noise', () => {
  assert.equal(shouldIgnoreGlobalError('Firebase: Error (auth/popup-closed-by-user).', 'auth/popup-closed-by-user'), true);
  assert.equal(shouldIgnoreGlobalError('ResizeObserver loop completed with undelivered notifications.'), true);
  assert.equal(shouldIgnoreGlobalError('WebSocket connection to ws://localhost:3000 failed'), true);
  assert.equal(shouldIgnoreGlobalError('Script error.', ''), true);
  assert.equal(shouldIgnoreGlobalError('Missing or insufficient permissions.', 'permission-denied'), false);
});

test('groups simultaneous and repeated identical errors without duplicating entries', () => {
  const first = buildAppErrorRecord(
    {
      error: { code: 'permission-denied', message: 'Missing or insufficient permissions.' },
      operation: 'Salvar célula',
      location: 'Planilha — Ordem (PI)',
      componentOrFunction: 'applyCellPatch',
      affectedRecordIds: ['row_1'],
      timestampMs: 1_700_000_000_000,
    },
    () => 'err_1',
  );

  const second = buildAppErrorRecord(
    {
      error: { code: 'permission-denied', message: 'Missing or insufficient permissions.' },
      operation: 'Salvar célula',
      location: 'Planilha — Ordem (PI)',
      componentOrFunction: 'applyCellPatch',
      affectedRecordIds: ['row_2'],
      timestampMs: 1_700_000_005_000,
    },
    () => 'err_2',
  );

  const step1 = upsertErrorHistory([], first, []);
  assert.equal(step1.history.length, 1);
  assert.equal(step1.wasGrouped, false);

  const step2 = upsertErrorHistory(step1.history, second, [step1.targetRecordId]);
  assert.equal(step2.history.length, 1);
  assert.equal(step2.wasGrouped, true);
  assert.equal(step2.history[0].occurrenceCount, 2);
  assert.deepEqual(step2.history[0].diagnostic.affectedRecordIds, ['row_1', 'row_2']);
});

test('formats timestamp and clipboard report cleanly', () => {
  const formatted = formatErrorTimestampPtBr(new Date(2026, 3, 15, 9, 5, 7).getTime());
  assert.equal(formatted, '15/04/2026 09:05:07');

  const rec = buildAppErrorRecord({
    error: { code: 'permission-denied', message: 'Missing or insufficient permissions.', path: 'workspacePlanRows' },
    operation: 'Salvar célula',
    location: 'Planilha — Lote (PI)',
    componentOrFunction: 'applyCellPatch',
    affectedRecordIds: ['row_xyz'],
    fields: ['lotePi'],
    unsavedChanges: true,
    timestampMs: new Date(2026, 3, 15, 9, 5, 7).getTime(),
  });

  const text = formatErrorReportForClipboard(rec);
  assert.match(text, /Erro identificado/);
  assert.match(text, /Permissão negada/);
  assert.match(text, /15\/04\/2026 09:05:07/);
  assert.match(text, /permission-denied/);
  assert.match(text, /row_xyz/);
  assert.match(text, /Alterações não salvas: Sim/);
});
