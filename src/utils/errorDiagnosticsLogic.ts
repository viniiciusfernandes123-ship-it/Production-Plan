export type AppErrorCategory =
  | 'permission_denied'
  | 'save_error'
  | 'sync_error'
  | 'sap_import_error'
  | 'excel_import_error'
  | 'calculation_error'
  | 'mixed_order_error'
  | 'connection_error'
  | 'unexpected_error';

export interface AppErrorOccurrence {
  timestampMs: number;
  formattedTimestamp: string;
  operation: string;
  location: string;
  affectedRecordIds: string[];
  technicalCause: string;
}

export interface AppErrorDiagnosticDetails {
  componentOrFunction: string;
  operation: string;
  affectedRecordIds: string[];
  firestorePath?: string;
  firestoreOperation?: string;
  fields?: string[];
  extraInfo?: Record<string, string | number | boolean>;
}

export interface AppErrorRecord {
  id: string;
  fingerprint: string;
  category: AppErrorCategory;
  categoryLabel: string;
  title: string;
  operation: string;
  description: string;
  technicalCause: string;
  location: string;
  timestampMs: number;
  formattedTimestamp: string;
  code: string;
  unsavedChanges: boolean;
  diagnostic: AppErrorDiagnosticDetails;
  occurrenceCount: number;
  occurrences: AppErrorOccurrence[];
  canRetry: boolean;
}

export interface AppErrorReportInput {
  error: unknown;
  categoryHint?: AppErrorCategory;
  operation: string;
  description?: string;
  location: string;
  componentOrFunction: string;
  affectedRecordIds?: string[];
  fields?: string[];
  firestorePath?: string | null;
  firestoreOperation?: string;
  unsavedChanges?: boolean;
  extraInfo?: Record<string, string | number | boolean | null | undefined>;
  timestampMs?: number;
  canRetry?: boolean;
}

export const ERROR_CATEGORY_META: Record<
  AppErrorCategory,
  { label: string; defaultDescription: string }
> = {
  permission_denied: {
    label: 'Permissão negada',
    defaultDescription:
      'Falha de autorização no Firebase Firestore. Seu perfil atual ou sessão autenticada não tem permissão para concluir esta operação.',
  },
  save_error: {
    label: 'Erro de salvamento',
    defaultDescription:
      'As alterações não foram gravadas na base de dados compartilhada. Os dados digitados permanecem na tela até que sejam salvos novamente ou descartados.',
  },
  sync_error: {
    label: 'Erro de sincronização',
    defaultDescription:
      'Falha na atualização em tempo real entre usuários. Os dados exibidos podem estar desatualizados até a reconexão com o servidor.',
  },
  sap_import_error: {
    label: 'Erro de importação SAP',
    defaultDescription:
      'Não foi possível ler, validar ou aplicar os dados do relatório SAP. Nenhuma atualização parcial foi confirmada no plano.',
  },
  excel_import_error: {
    label: 'Erro de importação Excel',
    defaultDescription:
      'O arquivo Excel ou os dados colados apresentam formato inválido, colunas ausentes ou inconsistências que impediram a importação.',
  },
  calculation_error: {
    label: 'Erro de cálculo',
    defaultDescription:
      'Ocorreu uma falha ao recalcular fórmulas, conversões ou distribuição de volumes do plano de produção.',
  },
  mixed_order_error: {
    label: 'Erro de Ordem Mista',
    defaultDescription:
      'Não foi possível criar, vincular ou sincronizar as duas linhas da Ordem Mista mantendo a integridade do lote de PI.',
  },
  connection_error: {
    label: 'Erro de conexão',
    defaultDescription:
      'Falha de comunicação com o banco de dados ou perda de conexão de rede. Verifique sua internet e tente novamente.',
  },
  unexpected_error: {
    label: 'Erro inesperado',
    defaultDescription:
      'Ocorreu uma falha inesperada no aplicativo. Copie os detalhes técnicos abaixo para diagnóstico ou suporte.',
  },
};

export interface ExtractedRawError {
  code: string;
  message: string;
  path?: string;
  operationType?: string;
  rowIds: string[];
  fields: string[];
}

/**
 * Strips any potential credentials, bearer tokens, JWTs, API keys, passwords,
 * cookies, or email-password URLs before displaying or copying diagnostics.
 */
export function sanitizeDiagnosticText(raw: string): string {
  if (!raw) return '';
  let text = String(raw);

  // Redact Bearer / Basic Authorization tokens
  text = text.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [REDIGIDO]');

  // Redact JWTs (header.payload.signature)
  text = text.replace(
    /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    '[TOKEN_REDIGIDO]',
  );

  // Redact Google / Firebase API keys (AIza...)
  text = text.replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[CHAVE_REDIGIDA]');

  // Redact key=value or "key":"value" secret patterns
  text = text.replace(
    /((?:password|passwd|pwd|senha|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|auth[_-]?token|cookie|session[_-]?token)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;&}\]]+)/gi,
    '$1[REDIGIDO]',
  );

  // Redact URL credentials user:pass@host
  text = text.replace(/([a-z][a-z0-9+.-]*:\/\/)([^/\s:@]+):([^/\s@]+)@/gi, '$1[REDIGIDO]:[REDIGIDO]@');

  // Trim excessive length for clean UI rendering
  if (text.length > 600) {
    text = `${text.slice(0, 597)}...`;
  }

  return text.trim();
}

export function formatErrorTimestampPtBr(timestampMs: number): string {
  const safeMs = Number.isFinite(timestampMs) ? timestampMs : Date.now();
  const d = new Date(safeMs);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${mi}:${ss}`;
}

export function extractRawErrorDetails(error: unknown): ExtractedRawError {
  if (error === null || error === undefined) {
    return { code: '', message: '', rowIds: [], fields: [] };
  }

  if (typeof error === 'string') {
    return {
      code: inferCodeFromMessage(error),
      message: sanitizeDiagnosticText(error),
      rowIds: [],
      fields: [],
    };
  }

  if (typeof error === 'object') {
    const obj = error as Record<string, unknown>;
    const rawCode = typeof obj.code === 'string' ? obj.code.trim() : '';
    const rawMessage =
      typeof obj.message === 'string'
        ? obj.message
        : error instanceof Error
          ? error.message
          : String(error);
    const path = typeof obj.path === 'string' && obj.path.trim() ? obj.path.trim() : undefined;
    const operationType =
      typeof obj.operationType === 'string' && obj.operationType.trim()
        ? obj.operationType.trim()
        : undefined;
    const rowIds = Array.isArray(obj.rowIds)
      ? obj.rowIds.filter((x): x is string => typeof x === 'string' && x.trim() !== '')
      : [];
    const fields = Array.isArray(obj.fields)
      ? obj.fields.filter((x): x is string => typeof x === 'string' && x.trim() !== '')
      : [];

    const sanitizedMsg = sanitizeDiagnosticText(rawMessage);
    const inferredCode = rawCode || inferCodeFromMessage(sanitizedMsg);

    return {
      code: inferredCode,
      message: sanitizedMsg,
      path,
      operationType,
      rowIds,
      fields,
    };
  }

  const fallback = sanitizeDiagnosticText(String(error));
  return {
    code: inferCodeFromMessage(fallback),
    message: fallback,
    rowIds: [],
    fields: [],
  };
}

function inferCodeFromMessage(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')) {
    return 'permission-denied';
  }
  if (lower.includes('auth/unauthorized-domain')) return 'auth/unauthorized-domain';
  if (lower.includes('auth/network-request-failed')) return 'auth/network-request-failed';
  if (lower.includes('auth/too-many-requests')) return 'auth/too-many-requests';
  if (lower.includes('auth/popup-blocked')) return 'auth/popup-blocked';
  if (lower.includes('auth/invalid-credential')) return 'auth/invalid-credential';
  if (lower.includes('auth/operation-not-allowed')) return 'auth/operation-not-allowed';
  if (lower.includes('failed-precondition')) return 'failed-precondition';
  if (lower.includes('deadline-exceeded')) return 'deadline-exceeded';
  if (lower.includes('resource-exhausted')) return 'resource-exhausted';
  if (lower.includes('aborted')) return 'aborted';
  if (lower.includes('unavailable') || lower.includes('client is offline') || lower.includes('failed to fetch')) {
    return 'unavailable';
  }
  if (lower.includes('not-found')) return 'not-found';
  if (lower.includes('invalid-argument')) return 'invalid-argument';
  return '';
}

/**
 * Filters out non-operational browser/environment noise so false alerts never pop up.
 */
export function shouldIgnoreGlobalError(message: string, code = ''): boolean {
  const lower = `${code} ${message}`.toLowerCase();
  if (!lower.trim()) return true;
  if (
    lower.includes('auth/popup-closed-by-user') ||
    lower.includes('auth/cancelled-popup-request')
  ) {
    return true;
  }
  if (
    lower.includes('resizeobserver loop') ||
    lower.includes('websocket') ||
    lower.includes('vite') && lower.includes('hmr')
  ) {
    return true;
  }
  // Cross-origin opaque "Script error." without details
  if (message.trim() === 'Script error.' && !code) {
    return true;
  }
  return false;
}

export function classifyAppErrorCategory(params: {
  code: string;
  message: string;
  categoryHint?: AppErrorCategory;
  operation: string;
  location: string;
}): AppErrorCategory {
  const codeLower = params.code.toLowerCase();
  const msgLower = params.message.toLowerCase();
  const combined = `${codeLower} ${msgLower}`;

  // 1. Explicit Firestore permission denied always surfaces as Permissão negada
  if (
    codeLower === 'permission-denied' ||
    codeLower === 'firestore/permission-denied' ||
    combined.includes('missing or insufficient permissions') ||
    combined.includes('permission-denied')
  ) {
    return 'permission_denied';
  }

  // 2. Network / connectivity errors always surface as Erro de conexão
  if (
    codeLower === 'unavailable' ||
    codeLower === 'deadline-exceeded' ||
    codeLower === 'auth/network-request-failed' ||
    combined.includes('client is offline') ||
    combined.includes('networkerror') ||
    combined.includes('failed to fetch') ||
    combined.includes('err_internet_disconnected') ||
    combined.includes('err_network') ||
    combined.includes('network request failed') ||
    combined.includes('offline')
  ) {
    return 'connection_error';
  }

  // 3. Domain-specific hint provided by caller (SAP, Excel, Mixed Order, Calculation, Sync, Save, Permission)
  if (params.categoryHint) {
    return params.categoryHint;
  }

  // 4. Fallback heuristic classification when caught globally
  const contextLower = `${params.operation} ${params.location}`.toLowerCase();
  if (contextLower.includes('sap')) return 'sap_import_error';
  if (contextLower.includes('excel') || contextLower.includes('.xlsx')) return 'excel_import_error';
  if (contextLower.includes('ordem mista')) return 'mixed_order_error';
  if (contextLower.includes('cálculo') || contextLower.includes('calculo') || contextLower.includes('fórmula')) {
    return 'calculation_error';
  }
  if (contextLower.includes('sincroniza') || codeLower === 'aborted' || codeLower === 'failed-precondition') {
    return 'sync_error';
  }
  if (contextLower.includes('salvar') || contextLower.includes('gravar') || contextLower.includes('excluir')) {
    return 'save_error';
  }

  return 'unexpected_error';
}

export function buildErrorFingerprint(params: {
  category: AppErrorCategory;
  code: string;
  operation: string;
  location: string;
  technicalCause: string;
}): string {
  const normalizedCause = params.technicalCause
    .toLowerCase()
    .replace(/\b[0-9a-f]{8,}\b/g, '#id')
    .replace(/\d+/g, '#')
    .slice(0, 120);
  return [
    params.category,
    params.code.toLowerCase(),
    params.operation.toLowerCase().trim(),
    params.location.toLowerCase().trim(),
    normalizedCause,
  ].join('|');
}

export function buildAppErrorRecord(
  input: AppErrorReportInput,
  idFactory?: () => string,
): AppErrorRecord {
  const extracted = extractRawErrorDetails(input.error);
  const timestampMs = input.timestampMs ?? Date.now();
  const formattedTimestamp = formatErrorTimestampPtBr(timestampMs);

  const category = classifyAppErrorCategory({
    code: extracted.code,
    message: extracted.message,
    categoryHint: input.categoryHint,
    operation: input.operation,
    location: input.location,
  });

  const meta = ERROR_CATEGORY_META[category];
  const description = input.description?.trim()
    ? sanitizeDiagnosticText(input.description.trim())
    : meta.defaultDescription;

  const technicalCause =
    extracted.message ||
    (extracted.code ? `Código retornado: ${extracted.code}` : 'Detalhes técnicos não informados pelo sistema.');

  const affectedRecordIds = Array.from(
    new Set([...(input.affectedRecordIds ?? []), ...extracted.rowIds].filter(Boolean)),
  ).slice(0, 30);

  const fields = Array.from(
    new Set([...(input.fields ?? []), ...extracted.fields].filter(Boolean)),
  ).slice(0, 40);

  const sanitizedExtra: Record<string, string | number | boolean> = {};
  if (input.extraInfo) {
    for (const [k, v] of Object.entries(input.extraInfo)) {
      if (v === null || v === undefined || v === '') continue;
      // Never retain potentially sensitive keys
      if (/pass|senha|token|secret|key|cookie|auth/i.test(k)) continue;
      sanitizedExtra[k] = typeof v === 'string' ? sanitizeDiagnosticText(v) : v;
    }
  }

  const fingerprint = buildErrorFingerprint({
    category,
    code: extracted.code,
    operation: input.operation,
    location: input.location,
    technicalCause,
  });

  const id = idFactory
    ? idFactory()
    : `err_${timestampMs}_${Math.random().toString(36).slice(2, 8)}`;

  return {
    id,
    fingerprint,
    category,
    categoryLabel: meta.label,
    title: 'Erro identificado',
    operation: input.operation.trim() || 'Operação no Plano PCP',
    description,
    technicalCause,
    location: input.location.trim() || 'Aplicativo Plano PCP',
    timestampMs,
    formattedTimestamp,
    code: extracted.code || 'N/A',
    unsavedChanges: Boolean(input.unsavedChanges),
    diagnostic: {
      componentOrFunction: input.componentOrFunction.trim() || 'App',
      operation: input.operation.trim() || 'Operação no Plano PCP',
      affectedRecordIds,
      firestorePath: input.firestorePath ?? extracted.path,
      firestoreOperation: input.firestoreOperation ?? extracted.operationType,
      fields: fields.length > 0 ? fields : undefined,
      extraInfo: Object.keys(sanitizedExtra).length > 0 ? sanitizedExtra : undefined,
    },
    occurrenceCount: 1,
    occurrences: [
      {
        timestampMs,
        formattedTimestamp,
        operation: input.operation.trim() || 'Operação no Plano PCP',
        location: input.location.trim() || 'Aplicativo Plano PCP',
        affectedRecordIds,
        technicalCause,
      },
    ],
    canRetry: Boolean(input.canRetry),
  };
}

export const MAX_SESSION_ERROR_HISTORY = 100;
const DEDUPE_WINDOW_MS = 60_000;

/**
 * Inserts a new error into session history, grouping repeated identical errors
 * occurring within the dedupe window (or while the same error is still active).
 */
export function upsertErrorHistory(
  history: AppErrorRecord[],
  incoming: AppErrorRecord,
  activeModalErrorIds: string[] = [],
): { history: AppErrorRecord[]; targetRecordId: string; wasGrouped: boolean } {
  const existingIdx = history.findIndex((item) => {
    if (item.fingerprint !== incoming.fingerprint) return false;
    const isActiveInModal = activeModalErrorIds.includes(item.id);
    const withinWindow = Math.abs(incoming.timestampMs - item.timestampMs) <= DEDUPE_WINDOW_MS;
    return isActiveInModal || withinWindow;
  });

  if (existingIdx !== -1) {
    const existing = history[existingIdx];
    const mergedRecordIds = Array.from(
      new Set([
        ...existing.diagnostic.affectedRecordIds,
        ...incoming.diagnostic.affectedRecordIds,
      ]),
    ).slice(0, 30);

    const updated: AppErrorRecord = {
      ...existing,
      timestampMs: incoming.timestampMs,
      formattedTimestamp: incoming.formattedTimestamp,
      unsavedChanges: existing.unsavedChanges || incoming.unsavedChanges,
      canRetry: incoming.canRetry || existing.canRetry,
      occurrenceCount: existing.occurrenceCount + 1,
      diagnostic: {
        ...existing.diagnostic,
        affectedRecordIds: mergedRecordIds,
      },
      occurrences: [
        incoming.occurrences[0],
        ...existing.occurrences,
      ].slice(0, 20),
    };

    const nextHistory = [
      updated,
      ...history.slice(0, existingIdx),
      ...history.slice(existingIdx + 1),
    ].slice(0, MAX_SESSION_ERROR_HISTORY);

    return {
      history: nextHistory,
      targetRecordId: updated.id,
      wasGrouped: true,
    };
  }

  return {
    history: [incoming, ...history].slice(0, MAX_SESSION_ERROR_HISTORY),
    targetRecordId: incoming.id,
    wasGrouped: false,
  };
}

export function formatErrorReportForClipboard(record: AppErrorRecord): string {
  const lines: string[] = [
    '=== RELATÓRIO DE ERRO — GESTÃO DO PLANO DE PRODUÇÃO (PLANO PCP) ===',
    `Título: ${record.title}`,
    `Categoria: ${record.categoryLabel}`,
    `Data e hora: ${record.formattedTimestamp}`,
    `Operação: ${record.operation}`,
    `Local: ${record.location}`,
    `Código do erro: ${record.code}`,
    `Alterações não salvas: ${record.unsavedChanges ? 'Sim (alterações ainda não persistidas no banco)' : 'Não'}`,
    `Ocorrências agrupadas: ${record.occurrenceCount}`,
    '',
    'Descrição:',
    record.description,
    '',
    'Causa técnica:',
    record.technicalCause,
    '',
    '--- Detalhes técnicos ---',
    `Componente / Função: ${record.diagnostic.componentOrFunction}`,
  ];

  if (record.diagnostic.firestorePath) {
    lines.push(`Coleção / Caminho Firestore: ${record.diagnostic.firestorePath}`);
  }
  if (record.diagnostic.firestoreOperation) {
    lines.push(`Operação Firestore: ${record.diagnostic.firestoreOperation}`);
  }
  if (record.diagnostic.affectedRecordIds.length > 0) {
    lines.push(`IDs de registros afetados: ${record.diagnostic.affectedRecordIds.join(', ')}`);
  }
  if (record.diagnostic.fields && record.diagnostic.fields.length > 0) {
    lines.push(`Campos envolvidos: ${record.diagnostic.fields.join(', ')}`);
  }
  if (record.diagnostic.extraInfo && Object.keys(record.diagnostic.extraInfo).length > 0) {
    lines.push('Informações diagnósticas adicionais:');
    for (const [key, val] of Object.entries(record.diagnostic.extraInfo)) {
      lines.push(`  - ${key}: ${val}`);
    }
  }

  return lines.join('\n');
}
