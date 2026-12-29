import { useSyncExternalStore } from 'react';
import {
  buildAppErrorRecord,
  extractRawErrorDetails,
  shouldIgnoreGlobalError,
  upsertErrorHistory,
  type AppErrorRecord,
  type AppErrorReportInput,
} from '../utils/errorDiagnosticsLogic';

export interface ReportAppErrorOptions extends AppErrorReportInput {
  /**
   * Optional safe retry callback. The "Tentar novamente" button is rendered
   * ONLY when a retry callback is provided.
   */
  retry?: () => Promise<void> | void;
  /**
   * Defaults to true. Set to false only if an error should be logged to session
   * history without automatically popping up the modal.
   */
  openModal?: boolean;
}

export interface ErrorMonitorState {
  history: AppErrorRecord[];
  /**
   * Ordered IDs of errors grouped in the currently open alert modal.
   * Empty array means the automatic alert modal is closed.
   */
  activeModalErrorIds: string[];
  selectedModalErrorId: string | null;
  historyModalOpen: boolean;
}

type Listener = () => void;

let state: ErrorMonitorState = {
  history: [],
  activeModalErrorIds: [],
  selectedModalErrorId: null,
  historyModalOpen: false,
};

const listeners = new Set<Listener>();
const retryHandlers = new Map<string, () => Promise<void> | void>();

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

export function getErrorMonitorSnapshot(): ErrorMonitorState {
  return state;
}

export function subscribeErrorMonitor(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useErrorMonitor(): ErrorMonitorState {
  return useSyncExternalStore(subscribeErrorMonitor, getErrorMonitorSnapshot);
}

export function hasRetryHandler(errorId: string): boolean {
  return retryHandlers.has(errorId);
}

export async function runErrorRetry(errorId: string): Promise<boolean> {
  const fn = retryHandlers.get(errorId);
  if (!fn) return false;
  await fn();
  return true;
}

/**
 * Central entry point for reporting any operational or unexpected error.
 * Automatically classifies, sanitizes, deduplicates/groups repeated occurrences,
 * records in session history, and opens the global "Erro identificado" modal.
 */
export function reportAppError(options: ReportAppErrorOptions): AppErrorRecord | null {
  const extracted = extractRawErrorDetails(options.error);
  if (shouldIgnoreGlobalError(extracted.message, extracted.code) && !options.description) {
    return null;
  }

  const record = buildAppErrorRecord({
    ...options,
    canRetry: Boolean(options.retry),
  });

  const { history, targetRecordId } = upsertErrorHistory(
    state.history,
    record,
    state.activeModalErrorIds,
  );

  if (options.retry) {
    retryHandlers.set(targetRecordId, options.retry);
  }

  const shouldOpenModal = options.openModal !== false;
  let nextActiveIds = state.activeModalErrorIds;
  let nextSelectedId = state.selectedModalErrorId;

  if (shouldOpenModal) {
    if (!nextActiveIds.includes(targetRecordId)) {
      nextActiveIds = [targetRecordId, ...nextActiveIds].slice(0, 15);
    } else {
      // Bring updated/repeated error to the front of the active group
      nextActiveIds = [
        targetRecordId,
        ...nextActiveIds.filter((id) => id !== targetRecordId),
      ];
    }
    nextSelectedId = targetRecordId;
  }

  state = {
    ...state,
    history,
    activeModalErrorIds: nextActiveIds,
    selectedModalErrorId: nextSelectedId,
  };
  emit();

  return history.find((item) => item.id === targetRecordId) ?? record;
}

export function dismissActiveErrorModal(): void {
  if (state.activeModalErrorIds.length === 0 && state.selectedModalErrorId === null) return;
  state = {
    ...state,
    activeModalErrorIds: [],
    selectedModalErrorId: null,
  };
  emit();
}

export function selectActiveModalError(errorId: string): void {
  if (!state.activeModalErrorIds.includes(errorId)) return;
  state = {
    ...state,
    selectedModalErrorId: errorId,
  };
  emit();
}

export function openErrorInModal(errorId: string): void {
  const exists = state.history.some((item) => item.id === errorId);
  if (!exists) return;
  const nextActive = state.activeModalErrorIds.includes(errorId)
    ? state.activeModalErrorIds
    : [errorId, ...state.activeModalErrorIds];
  state = {
    ...state,
    historyModalOpen: false,
    activeModalErrorIds: nextActive,
    selectedModalErrorId: errorId,
  };
  emit();
}

export function openErrorHistoryModal(): void {
  state = {
    ...state,
    historyModalOpen: true,
  };
  emit();
}

export function closeErrorHistoryModal(): void {
  if (!state.historyModalOpen) return;
  state = {
    ...state,
    historyModalOpen: false,
  };
  emit();
}

export function clearSessionErrors(): void {
  retryHandlers.clear();
  state = {
    history: [],
    activeModalErrorIds: [],
    selectedModalErrorId: null,
    historyModalOpen: false,
  };
  emit();
}

let globalListenersInstalled = false;

/**
 * Installs window-level listeners for uncaught runtime errors and unhandled
 * promise rejections. Safe to call multiple times (idempotent).
 */
export function installGlobalErrorListeners(): () => void {
  if (typeof window === 'undefined') return () => {};
  if (globalListenersInstalled) return () => {};
  globalListenersInstalled = true;

  const handleWindowError = (event: ErrorEvent) => {
    const err = event.error ?? event.message;
    const message =
      err instanceof Error ? err.message : typeof err === 'string' ? err : String(err ?? '');
    if (shouldIgnoreGlobalError(message)) return;

    const sourceHint = event.filename
      ? `${event.filename.split('/').pop() ?? 'script'}:${event.lineno || 0}`
      : 'Execução da página';

    reportAppError({
      error: err || new Error(message || 'Erro de execução não tratado'),
      categoryHint: 'unexpected_error',
      operation: 'Execução de operação na interface',
      location: sourceHint,
      componentOrFunction: 'window.onerror',
    });
  };

  const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
    const reason = event.reason;
    const extracted = extractRawErrorDetails(reason);
    if (shouldIgnoreGlobalError(extracted.message, extracted.code)) return;

    reportAppError({
      error: reason ?? new Error('Promessa rejeitada sem tratamento.'),
      operation: 'Operação assíncrona não tratada',
      location: 'Aplicativo Plano PCP',
      componentOrFunction: 'window.onunhandledrejection',
    });
  };

  window.addEventListener('error', handleWindowError);
  window.addEventListener('unhandledrejection', handleUnhandledRejection);

  return () => {
    window.removeEventListener('error', handleWindowError);
    window.removeEventListener('unhandledrejection', handleUnhandledRejection);
    globalListenersInstalled = false;
  };
}
