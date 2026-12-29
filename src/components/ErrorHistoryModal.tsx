import { useEffect, useState } from 'react';
import {
  AlertOctagon,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  Trash2,
  X,
} from 'lucide-react';
import {
  clearSessionErrors,
  closeErrorHistoryModal,
  openErrorInModal,
  useErrorMonitor,
} from '../services/errorMonitor';
import {
  formatErrorReportForClipboard,
  type AppErrorRecord,
} from '../utils/errorDiagnosticsLogic';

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

export function ErrorHistoryModal() {
  const { history, historyModalOpen } = useErrorMonitor();
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (!historyModalOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeErrorHistoryModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [historyModalOpen]);

  if (!historyModalOpen) return null;

  const totalOccurrences = history.reduce((acc, item) => acc + item.occurrenceCount, 0);

  const handleCopyRecord = async (record: AppErrorRecord) => {
    const ok = await copyTextSafely(formatErrorReportForClipboard(record));
    if (ok) {
      setCopiedId(record.id);
      window.setTimeout(() => {
        setCopiedId((current) => (current === record.id ? null : current));
      }, 2400);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[65] flex items-center justify-center bg-slate-900/45 p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="error-history-modal-title"
      data-testid="error-history-modal"
    >
      <div className="w-full max-w-3xl max-h-[88vh] bg-white border border-slate-300 rounded-md shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#0d2137] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <AlertOctagon className="w-4 h-4 text-rose-300 shrink-0" />
            <div className="min-w-0">
              <h2
                id="error-history-modal-title"
                className="text-sm font-semibold font-display leading-tight"
              >
                Histórico de erros da sessão
              </h2>
              <p className="text-[11px] text-slate-300 mt-0.5 tabular-nums">
                {history.length === 0
                  ? 'Nenhum erro operacional registrado nesta sessão.'
                  : `${history.length} registro(s) distinto(s) · ${totalOccurrences} ocorrência(s) · Somente leitura (não altera dados do plano)`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => closeErrorHistoryModal()}
            aria-label="Fechar histórico de erros"
            className="p-1.5 text-slate-300 hover:text-white hover:bg-white/10 rounded transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-3 bg-slate-50/40">
          {history.length === 0 ? (
            <div className="py-12 px-6 text-center bg-white border border-dashed border-slate-300 rounded-md">
              <Clock className="w-6 h-6 text-slate-400 mx-auto mb-2" />
              <p className="text-xs font-semibold text-slate-700">
                Nenhum erro registrado nesta sessão
              </p>
              <p className="text-[11px] text-slate-500 mt-1 max-w-md mx-auto leading-relaxed">
                Quando ocorrer alguma falha de permissão, salvamento, conexão, importação SAP/Excel, Ordem Mista ou erro inesperado, o registro ficará disponível aqui para consulta e cópia dos detalhes técnicos.
              </p>
            </div>
          ) : (
            history.map((item) => {
              const isOpen = expandedId === item.id;
              const isCopied = copiedId === item.id;
              return (
                <div
                  key={item.id}
                  className="bg-white border border-slate-200 rounded-md overflow-hidden"
                >
                  <div className="px-4 py-3 flex flex-wrap items-start justify-between gap-3">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setExpandedId(isOpen ? null : item.id)}
                      className="flex items-start gap-2 text-left min-w-0 flex-1 cursor-pointer"
                    >
                      {isOpen ? (
                        <ChevronDown className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold bg-rose-50 text-rose-800 border border-rose-200 rounded">
                            {item.categoryLabel}
                          </span>
                          <span className="text-xs font-semibold text-slate-900 break-words">
                            {item.operation}
                          </span>
                          {item.occurrenceCount > 1 && (
                            <span className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono font-semibold bg-slate-100 text-slate-700 border border-slate-200 rounded">
                              {item.occurrenceCount}×
                            </span>
                          )}
                          {item.unsavedChanges && (
                            <span className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-900 border border-amber-300 rounded">
                              Não salvo
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="font-mono tabular-nums">{item.formattedTimestamp}</span>
                          <span aria-hidden="true">·</span>
                          <span>{item.location}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-rose-700">{item.code}</span>
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleCopyRecord(item)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded transition-colors cursor-pointer"
                      >
                        {isCopied ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-700" />
                            <span className="text-emerald-800">Copiado</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3 text-slate-500" />
                            Copiar detalhes
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => openErrorInModal(item.id)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#0d2137] bg-slate-100 hover:bg-slate-200 rounded transition-colors cursor-pointer"
                        title="Abrir alerta completo"
                      >
                        <ExternalLink className="w-3 h-3" />
                        Detalhes
                      </button>
                    </div>
                  </div>

                  {isOpen && (
                    <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 space-y-2 text-xs">
                      <p className="text-slate-700 leading-relaxed">{item.description}</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                        <div>
                          <span className="text-slate-500">Componente / Função: </span>
                          <span className="font-mono text-slate-800">
                            {item.diagnostic.componentOrFunction}
                          </span>
                        </div>
                        {item.diagnostic.firestorePath && (
                          <div>
                            <span className="text-slate-500">Coleção: </span>
                            <span className="font-mono text-slate-800">
                              {item.diagnostic.firestorePath}
                            </span>
                          </div>
                        )}
                        {item.diagnostic.affectedRecordIds.length > 0 && (
                          <div className="sm:col-span-2">
                            <span className="text-slate-500">IDs afetados: </span>
                            <span className="font-mono text-slate-800 break-all">
                              {item.diagnostic.affectedRecordIds.join(', ')}
                            </span>
                          </div>
                        )}
                      </div>
                      <pre className="bg-slate-900 text-slate-100 rounded p-2.5 text-[11px] font-mono whitespace-pre-wrap break-words max-h-28 overflow-y-auto">
                        {item.technicalCause}
                      </pre>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-white border-t border-slate-200 flex items-center justify-between gap-2 shrink-0">
          {history.length > 0 ? (
            <button
              type="button"
              onClick={() => clearSessionErrors()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-rose-700 hover:bg-rose-50 rounded transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Limpar histórico da sessão
            </button>
          ) : (
            <span />
          )}

          <button
            type="button"
            onClick={() => closeErrorHistoryModal()}
            className="px-4 py-1.5 text-xs font-semibold text-white bg-[#0d2137] hover:bg-[#163252] rounded-md transition-colors cursor-pointer"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
}
