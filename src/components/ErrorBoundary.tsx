import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertOctagon, Check, ChevronDown, ChevronRight, Copy, RefreshCw } from 'lucide-react';
import { reportAppError } from '../services/errorMonitor';
import {
  buildAppErrorRecord,
  formatErrorReportForClipboard,
  type AppErrorRecord,
} from '../utils/errorDiagnosticsLogic';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  record: AppErrorRecord | null;
  detailsExpanded: boolean;
  copied: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = {
    hasError: false,
    record: null,
    detailsExpanded: false,
    copied: false,
  };

  static getDerivedStateFromError(error: Error): State {
    const record = buildAppErrorRecord({
      error,
      categoryHint: 'unexpected_error',
      operation: 'Renderização do painel do Plano PCP',
      description:
        'Ocorreu uma falha inesperada ao exibir a interface. Copie os detalhes técnicos para suporte e recarregue a página para retomar o trabalho.',
      location: 'Interface principal (React ErrorBoundary)',
      componentOrFunction: 'ErrorBoundary',
    });

    return {
      hasError: true,
      record,
      detailsExpanded: false,
      copied: false,
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[Plano PCP][ErrorBoundary]', error, info.componentStack);
    reportAppError({
      error,
      categoryHint: 'unexpected_error',
      operation: 'Renderização do painel do Plano PCP',
      location: 'Interface principal (React ErrorBoundary)',
      componentOrFunction: 'ErrorBoundary',
      openModal: false,
      extraInfo: info.componentStack
        ? { componentStack: info.componentStack.trim().slice(0, 260) }
        : undefined,
    });
  }

  handleCopyDetails = async () => {
    if (!this.state.record) return;
    const text = formatErrorReportForClipboard(this.state.record);
    try {
      await navigator.clipboard?.writeText(text);
      this.setState({ copied: true });
      window.setTimeout(() => this.setState({ copied: false }), 2500);
    } catch {
      // Ignore clipboard failure silently
    }
  };

  render() {
    if (this.state.hasError && this.state.record) {
      const rec = this.state.record;
      return (
        <div
          className="min-h-screen flex items-center justify-center bg-[#f4f6f9] p-6"
          role="alertdialog"
          aria-modal="true"
          aria-label="Erro identificado"
        >
          <div className="max-w-xl w-full bg-white border border-slate-300 rounded-md shadow-xl overflow-hidden">
            <div className="px-5 py-3.5 bg-[#0d2137] text-white flex items-center gap-2.5 border-b border-rose-500/40">
              <span className="w-8 h-8 rounded-md bg-rose-500/20 border border-rose-400/40 flex items-center justify-center shrink-0">
                <AlertOctagon className="w-4 h-4 text-rose-300" />
              </span>
              <div>
                <h1 className="text-sm font-bold font-display leading-tight">
                  {rec.title} — {rec.categoryLabel}
                </h1>
                <p className="text-[11px] text-slate-300 font-mono mt-0.5">
                  {rec.formattedTimestamp} · Código: {rec.code}
                </p>
              </div>
            </div>

            <div className="p-5 space-y-4">
              <p className="text-sm text-slate-700 leading-relaxed">{rec.description}</p>

              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-md p-3 text-xs">
                <div>
                  <dt className="text-[11px] text-slate-500">Operação</dt>
                  <dd className="font-semibold text-slate-900 mt-0.5">{rec.operation}</dd>
                </div>
                <div>
                  <dt className="text-[11px] text-slate-500">Local</dt>
                  <dd className="font-semibold text-slate-900 mt-0.5">{rec.location}</dd>
                </div>
              </dl>

              <div className="border border-slate-200 rounded-md overflow-hidden">
                <button
                  type="button"
                  aria-expanded={this.state.detailsExpanded}
                  onClick={() =>
                    this.setState((prev) => ({ detailsExpanded: !prev.detailsExpanded }))
                  }
                  className="w-full px-3.5 py-2 bg-slate-50 hover:bg-slate-100 flex items-center justify-between text-xs font-semibold text-slate-800 cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5">
                    {this.state.detailsExpanded ? (
                      <ChevronDown className="w-4 h-4 text-slate-500" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-slate-500" />
                    )}
                    Detalhes técnicos
                  </span>
                </button>
                {this.state.detailsExpanded && (
                  <div className="p-3 bg-white border-t border-slate-200">
                    <pre className="bg-slate-900 text-slate-100 rounded p-2.5 text-[11px] font-mono whitespace-pre-wrap break-words max-h-36 overflow-y-auto">
                      {rec.technicalCause}
                    </pre>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => void this.handleCopyDetails()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors cursor-pointer"
                >
                  {this.state.copied ? (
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
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-[#0d2137] hover:bg-[#163252] rounded-md transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Recarregar página
                </button>
              </div>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
