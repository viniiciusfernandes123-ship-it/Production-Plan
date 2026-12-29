import { useEffect, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  dismissActiveErrorModal,
  hasRetryHandler,
  runErrorRetry,
  selectActiveModalError,
  useErrorMonitor,
} from '../services/errorMonitor';
import {
  formatErrorReportForClipboard,
  type AppErrorCategory,
  type AppErrorRecord,
} from '../utils/errorDiagnosticsLogic';

function getCategoryBadgeClasses(category: AppErrorCategory): string {
  switch (category) {
    case 'permission_denied':
      return 'bg-rose-100 text-rose-900 border-rose-300';
    case 'connection_error':
      return 'bg-amber-100 text-amber-900 border-amber-300';
    case 'mixed_order_error':
      return 'bg-violet-100 text-violet-900 border-violet-300';
    case 'sap_import_error':
    case 'excel_import_error':
      return 'bg-orange-100 text-orange-900 border-orange-300';
    case 'sync_error':
      return 'bg-sky-100 text-sky-900 border-sky-300';
    default:
      return 'bg-rose-100 text-rose-900 border-rose-300';
  }
}

async function copyTextSafely(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function ErrorAlertModal() {
  const { history, activeModalErrorIds, selectedModalErrorId } = useErrorMonitor();
  const [detailsExpanded, setDetailsExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [retrying, setRetrying] = useState(false);

  const activeRecords: AppErrorRecord[] = activeModalErrorIds
    .map((id) => history.find((item) => item.id === id))
    .filter((item): item is AppErrorRecord => Boolean(item));

  const currentRecord =
    activeRecords.find((item) => item.id === selectedModalErrorId) ?? activeRecords[0] ?? null;

  useEffect(() => {
    setCopied(false);
    setDetailsExpanded(false);
  }, [currentRecord?.id]);

  useEffect(() => {
    if (!currentRecord) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !retrying) {
        dismissActiveErrorModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [currentRecord, retrying]);

  if (!currentRecord) return null;

  const canRetry = currentRecord.canRetry && hasRetryHandler(currentRecord.id);

  const handleCopy = async () => {
    const text = formatErrorReportForClipboard(currentRecord);
    const ok = await copyTextSafely(text);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2600);
    }
  };

  const handleRetry = async () => {
    if (!canRetry || retrying) return;
    setRetrying(true);
    const targetId = currentRecord.id;
    dismissActiveErrorModal();
    try {
      await runErrorRetry(targetId);
    } finally {
      setRetrying(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/55 p-3 sm:p-4"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="error-alert-modal-title"
      aria-describedby="error-alert-modal-desc"
      data-testid="error-alert-modal"
    >
      <div className="w-full max-w-2xl max-h-[90vh] bg-white border border-slate-300 rounded-md shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#0d2137] text-white flex items-center justify-between gap-3 shrink-0 border-b border-rose-500/40">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-md bg-rose-500/20 border border-rose-400/40 flex items-center justify-center shrink-0">
              <AlertOctagon className="w-4 h-4 text-rose-300" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  id="error-alert-modal-title"
                  className="text-sm font-bold font-display leading-tight text-white"
                >
                  {currentRecord.title}
                </h2>
                <span
                  className={`inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded border ${getCategoryBadgeClasses(currentRecord.category)}`}
                >
                  {currentRecord.categoryLabel}
                </span>
                {currentRecord.occurrenceCount > 1 && (
                  <span className="inline-flex items-center px-1.5 py-0.5 text-[11px] font-mono font-semibold bg-white/15 text-white rounded">
                    {currentRecord.occurrenceCount}× ocorrências
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-300 mt-0.5 font-mono tabular-nums">
                {currentRecord.formattedTimestamp} · Código: {currentRecord.code}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => dismissActiveErrorModal()}
            aria-label="Fechar alerta de erro"
            className="p-1.5 text-slate-300 hover:text-white hover:bg-white/10 rounded transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Simultaneous grouped errors switcher (prevents stacked modals) */}
        {activeRecords.length > 1 && (
          <div className="px-5 py-2 bg-slate-100 border-b border-slate-200 flex items-center gap-2 overflow-x-auto shrink-0">
            <span className="text-[11px] font-semibold text-slate-600 whitespace-nowrap shrink-0">
              Erros agrupados ({activeRecords.length}):
            </span>
            {activeRecords.map((item, idx) => {
              const selected = item.id === currentRecord.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectActiveModalError(item.id)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    selected
                      ? 'bg-[#0d2137] text-white border-[#0d2137]'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  #{idx + 1} · {item.categoryLabel}
                  {item.occurrenceCount > 1 ? ` (${item.occurrenceCount}×)` : ''}
                </button>
              );
            })}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Unsaved changes explicit alert */}
          {currentRecord.unsavedChanges && (
            <div
              className="px-3.5 py-2.5 rounded-md border border-amber-300 bg-amber-50 text-amber-950 flex items-start gap-2.5 text-xs"
              data-testid="unsaved-changes-notice"
            >
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">Alterações não salvas</div>
                <p className="text-[11px] text-amber-900 mt-0.5 leading-relaxed">
                  Esta operação não foi gravada no banco de dados. Os valores digitados continuam preservados na tela até que você tente salvar novamente ou descarte a edição.
                </p>
              </div>
            </div>
          )}

          {/* Description */}
          <div className="space-y-1">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Descrição
            </div>
            <p
              id="error-alert-modal-desc"
              className="text-sm text-slate-800 leading-relaxed"
            >
              {currentRecord.description}
            </p>
          </div>

          {/* Structured key fields */}
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-md p-3.5 text-xs">
            <div>
              <dt className="text-[11px] font-medium text-slate-500">Operação</dt>
              <dd className="font-semibold text-slate-900 mt-0.5 break-words">
                {currentRecord.operation}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] font-medium text-slate-500">Local</dt>
              <dd className="font-semibold text-slate-900 mt-0.5 break-words">
                {currentRecord.location}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] font-medium text-slate-500">Data e hora</dt>
              <dd className="font-mono tabular-nums text-slate-800 mt-0.5">
                {currentRecord.formattedTimestamp}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] font-medium text-slate-500">Código do erro</dt>
              <dd className="font-mono text-rose-800 font-semibold mt-0.5 break-all">
                {currentRecord.code}
              </dd>
            </div>
          </dl>

          {/* Technical cause */}
          <div className="space-y-1">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Causa técnica
            </div>
            <div className="px-3 py-2 bg-rose-50/60 border border-rose-200 rounded-md text-xs font-mono text-rose-950 break-words leading-relaxed">
              {currentRecord.technicalCause}
            </div>
          </div>

          {/* Expandable technical details */}
          <div className="border border-slate-200 rounded-md overflow-hidden">
            <button
              type="button"
              aria-expanded={detailsExpanded}
              onClick={() => setDetailsExpanded((prev) => !prev)}
              className="w-full px-3.5 py-2.5 bg-slate-50 hover:bg-slate-100 flex items-center justify-between gap-2 text-xs font-semibold text-slate-800 transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5">
                {detailsExpanded ? (
                  <ChevronDown className="w-4 h-4 text-slate-500" />
                ) : (
                  <ChevronRight className="w-4 h-4 text-slate-500" />
                )}
                Detalhes técnicos
              </span>
              <span className="text-[11px] font-normal text-slate-500">
                {detailsExpanded ? 'Ocultar diagnóstico' : 'Expandir diagnóstico completo'}
              </span>
            </button>

            {detailsExpanded && (
              <div
                className="p-3.5 bg-white border-t border-slate-200 space-y-2.5 text-xs"
                data-testid="error-technical-details"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <span className="block text-[11px] text-slate-500">Componente / Função responsável</span>
                    <span className="font-mono text-slate-900 break-all">
                      {currentRecord.diagnostic.componentOrFunction}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[11px] text-slate-500">Código do sistema</span>
                    <span className="font-mono text-slate-900 break-all">
                      {currentRecord.code}
                    </span>
                  </div>
                  {currentRecord.diagnostic.firestorePath && (
                    <div>
                      <span className="block text-[11px] text-slate-500">Coleção / Caminho</span>
                      <span className="font-mono text-slate-900 break-all">
                        {currentRecord.diagnostic.firestorePath}
                      </span>
                    </div>
                  )}
                  {currentRecord.diagnostic.firestoreOperation && (
                    <div>
                      <span className="block text-[11px] text-slate-500">Operação no banco</span>
                      <span className="font-mono text-slate-900">
                        {currentRecord.diagnostic.firestoreOperation}
                      </span>
                    </div>
                  )}
                </div>

                {currentRecord.diagnostic.affectedRecordIds.length > 0 && (
                  <div>
                    <span className="block text-[11px] text-slate-500">
                      ID(s) de registro(s) afetado(s)
                    </span>
                    <span className="font-mono text-[11px] text-slate-800 break-all">
                      {currentRecord.diagnostic.affectedRecordIds.join(', ')}
                    </span>
                  </div>
                )}

                {currentRecord.diagnostic.fields && currentRecord.diagnostic.fields.length > 0 && (
                  <div>
                    <span className="block text-[11px] text-slate-500">Campos envolvidos</span>
                    <span className="font-mono text-[11px] text-slate-800 break-all">
                      {currentRecord.diagnostic.fields.join(', ')}
                    </span>
                  </div>
                )}

                {currentRecord.diagnostic.extraInfo && (
                  <div>
                    <span className="block text-[11px] text-slate-500 mb-1">
                      Informações diagnósticas adicionais
                    </span>
                    <div className="bg-slate-50 border border-slate-200 rounded p-2 font-mono text-[11px] text-slate-700 space-y-0.5">
                      {Object.entries(currentRecord.diagnostic.extraInfo).map(([k, v]) => (
                        <div key={k} className="break-all">
                          <span className="text-slate-500">{k}:</span> {String(v)}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div>
                  <span className="block text-[11px] text-slate-500 mb-1">
                    Mensagem original (sanitizada)
                  </span>
                  <pre className="bg-slate-900 text-slate-100 rounded p-2.5 text-[11px] font-mono whitespace-pre-wrap break-words max-h-32 overflow-y-auto">
                    {currentRecord.technicalCause}
                  </pre>
                </div>

                {currentRecord.occurrenceCount > 1 && (
                  <div>
                    <span className="block text-[11px] text-slate-500 mb-1">
                      Últimas ocorrências agrupadas ({currentRecord.occurrenceCount})
                    </span>
                    <ul className="space-y-1 text-[11px] font-mono text-slate-600 max-h-24 overflow-y-auto">
                      {currentRecord.occurrences.slice(0, 6).map((occ, idx) => (
                        <li key={`${occ.timestampMs}_${idx}`}>
                          {occ.formattedTimestamp} — {occ.operation}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-700" />
                <span className="text-emerald-800 font-semibold">Detalhes copiados</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 text-slate-500" />
                Copiar detalhes
              </>
            )}
          </button>

          <div className="flex items-center gap-2">
            {canRetry && (
              <button
                type="button"
                disabled={retrying}
                onClick={() => void handleRetry()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-rose-700 hover:bg-rose-800 disabled:opacity-60 rounded-md transition-colors cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${retrying ? 'animate-spin' : ''}`} />
                {retrying ? 'Tentando novamente...' : 'Tentar novamente'}
              </button>
            )}
            <button
              type="button"
              onClick={() => dismissActiveErrorModal()}
              className="px-4 py-1.5 text-xs font-semibold text-white bg-[#0d2137] hover:bg-[#163252] rounded-md transition-colors cursor-pointer"
            >
              Fechar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
