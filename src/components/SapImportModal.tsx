import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  FileSpreadsheet,
  FileUp,
  History,
  Loader2,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { PlanRow, ProductCatalogEntry } from '../types/plan';
import type {
  SapCheckState,
  SapImportHistoryRecord,
  SapImportPreview,
  SapParsedWorkbook,
  SapPreviewItem,
  SapTone,
  SapVolumeUpdateOp,
} from '../types/sapImport';
import { formatIntegerWithThousandDots } from '../utils/planLogic';
import { parseSapExcelFile } from '../utils/sapExcelParser';
import { buildSapImportPreview, buildSapUpdateOperations } from '../utils/sapImportLogic';
import { reportAppError } from '../services/errorMonitor';

interface SapImportModalProps {
  existingRows: PlanRow[];
  products: ProductCatalogEntry[];
  history: SapImportHistoryRecord[];
  onConfirmImport: (params: {
    fileName: string;
    preview: SapImportPreview;
    ops: SapVolumeUpdateOp[];
  }) => Promise<SapImportHistoryRecord>;
  onClose?: () => void;
  embedded?: boolean;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace('.', ',')} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

function formatDateTimePtBr(iso: string, ms: number): string {
  try {
    const d = new Date(Number.isFinite(ms) ? ms : iso);
    return d.toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

function formatVolumeCell(val: string): string {
  if (!val) return '—';
  return formatIntegerWithThousandDots(val);
}

function getToneBadgeClass(tone: SapTone): string {
  switch (tone) {
    case 'green':
      return 'text-emerald-800 bg-emerald-50 border border-emerald-300';
    case 'yellow':
      return 'text-amber-900 bg-amber-50 border border-amber-300';
    case 'red':
    default:
      return 'text-rose-800 bg-rose-50 border border-rose-300';
  }
}

function getRowBgClass(tone: SapTone): string {
  switch (tone) {
    case 'green':
      return 'bg-emerald-50/20';
    case 'yellow':
      return 'bg-amber-50/25';
    case 'red':
      return 'bg-rose-50/20';
    default:
      return '';
  }
}

function CheckPill({ label, state }: { label: string; state: SapCheckState }) {
  if (state === 'approved') {
    return (
      <span
        title={`${label}: aprovado`}
        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded whitespace-nowrap"
      >
        <Check className="w-2.5 h-2.5" />
        {label}
      </span>
    );
  }
  if (state === 'review') {
    return (
      <span
        title={`${label}: revisão necessária`}
        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded whitespace-nowrap"
      >
        <AlertTriangle className="w-2.5 h-2.5" />
        {label}
      </span>
    );
  }
  if (state === 'mismatch') {
    return (
      <span
        title={`${label}: divergência`}
        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded whitespace-nowrap"
      >
        <X className="w-2.5 h-2.5" />
        {label}
      </span>
    );
  }
  return (
    <span
      title={`${label}: não verificado`}
      className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-medium text-slate-400 bg-slate-50 border border-slate-200 rounded whitespace-nowrap"
    >
      {label}
    </span>
  );
}

function getReviewSectionRowClass(item: SapPreviewItem): string {
  return item.tone === 'yellow'
    ? 'bg-amber-50/40 text-amber-950'
    : 'bg-white text-rose-900';
}

export function SapImportModal({
  existingRows,
  products,
  history,
  onConfirmImport,
  onClose,
  embedded = false,
}: SapImportModalProps) {
  const [activeTab, setActiveTab] = useState<'import' | 'history'>('import');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [parsedWorkbook, setParsedWorkbook] = useState<SapParsedWorkbook | null>(null);
  const [preview, setPreview] = useState<SapImportPreview | null>(null);
  const [completedRecord, setCompletedRecord] = useState<SapImportHistoryRecord | null>(null);
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const readyOps = useMemo(() => {
    if (!preview) return [];
    return buildSapUpdateOperations(preview, existingRows);
  }, [preview, existingRows]);

  function resetSelection() {
    setSelectedFile(null);
    setParsedWorkbook(null);
    setPreview(null);
    setErrorMsg('');
    setCompletedRecord(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function handleAttachFile(file: File | undefined) {
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.xlsx') && !lower.endsWith('.xls')) {
      const msg = 'Formato não suportado. Selecione um arquivo Excel (.xlsx ou .xls).';
      setErrorMsg(msg);
      reportAppError({
        error: new Error(msg),
        categoryHint: 'sap_import_error',
        operation: 'Selecionar arquivo de relatório SAP PI',
        description: msg,
        location: 'Atualizar Realizado PI — SAP',
        componentOrFunction: 'SapImportModal.handleAttachFile',
        extraInfo: { arquivo: file.name },
      });
      return;
    }
    setSelectedFile(file);
    setParsedWorkbook(null);
    setPreview(null);
    setCompletedRecord(null);
    setErrorMsg('');
  }

  async function handleProcessReport() {
    if (!selectedFile) return;
    setProcessing(true);
    setErrorMsg('');
    setPreview(null);
    setParsedWorkbook(null);
    setCompletedRecord(null);

    try {
      const parsed = await parseSapExcelFile(selectedFile);
      setParsedWorkbook(parsed);

      if (parsed.missingRequiredHeaders.length > 0) {
        const msg = `Colunas obrigatórias ausentes no relatório SAP: ${parsed.missingRequiredHeaders.join(', ')}. Verifique os nomes dos cabeçalhos.`;
        setErrorMsg(msg);
        reportAppError({
          error: new Error(msg),
          categoryHint: 'sap_import_error',
          operation: 'Validar cabeçalhos do relatório SAP PI',
          description: msg,
          location: 'Atualizar Realizado PI — SAP',
          componentOrFunction: 'SapImportModal.handleProcessReport',
          extraInfo: { arquivo: selectedFile.name, aba: parsed.sheetName },
        });
        return;
      }

      if (parsed.rows.length === 0) {
        const msg = 'Nenhuma linha de produção encontrada abaixo do cabeçalho neste arquivo.';
        setErrorMsg(msg);
        reportAppError({
          error: new Error(msg),
          categoryHint: 'sap_import_error',
          operation: 'Ler linhas do relatório SAP PI',
          description: msg,
          location: 'Atualizar Realizado PI — SAP',
          componentOrFunction: 'SapImportModal.handleProcessReport',
          extraInfo: { arquivo: selectedFile.name, aba: parsed.sheetName },
        });
        return;
      }

      const generated = buildSapImportPreview(parsed.rows, existingRows, products);
      setPreview(generated);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao processar o relatório Excel do SAP.';
      setErrorMsg(msg);
      reportAppError({
        error: err,
        categoryHint: 'sap_import_error',
        operation: 'Processar relatório Excel SAP PI',
        description: msg,
        location: 'Atualizar Realizado PI — SAP',
        componentOrFunction: 'SapImportModal.handleProcessReport',
        extraInfo: { arquivo: selectedFile.name },
      });
    } finally {
      setProcessing(false);
    }
  }

  async function handleConfirm() {
    if (!preview || !selectedFile || readyOps.length === 0) return;
    if (readyOps.length > 490) {
      const msg =
        'Limite de 490 atualizações por importação atômica excedido. Divida o relatório SAP em arquivos menores.';
      setErrorMsg(msg);
      reportAppError({
        error: new Error(msg),
        categoryHint: 'sap_import_error',
        operation: 'Confirmar atualização em lote SAP PI',
        description: msg,
        location: 'Atualizar Realizado PI — SAP',
        componentOrFunction: 'SapImportModal.handleConfirm',
        extraInfo: { arquivo: selectedFile.name, operacoes: readyOps.length },
      });
      return;
    }

    setCommitting(true);
    setErrorMsg('');
    try {
      const record = await onConfirmImport({
        fileName: selectedFile.name,
        preview,
        ops: readyOps,
      });
      setCompletedRecord(record);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Falha ao salvar atualizações. Nenhuma linha foi alterada.',
      );
    } finally {
      setCommitting(false);
    }
  }

  return (
    <div
      className={
        embedded
          ? 'w-full'
          : 'fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-3 sm:p-4'
      }
      role={embedded ? 'region' : 'dialog'}
      aria-modal={embedded ? undefined : 'true'}
      aria-label="Atualizar Realizado PI - SAP"
    >
      <div
        className={
          embedded
            ? 'w-full bg-white border border-slate-200 rounded-lg shadow-sm flex flex-col overflow-hidden'
            : 'w-full max-w-[1220px] max-h-[92vh] bg-white border border-slate-300 rounded-md shadow-2xl flex flex-col overflow-hidden'
        }
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-slate-50/80 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 font-display flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-blue-700 shrink-0" />
              {embedded ? 'Painel 1 — Atualizar Realizado PI' : 'Atualizar Realizado PI - SAP'}
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Validação cruzada obrigatória de <strong className="text-slate-700">Ordem</strong>, <strong className="text-slate-700">SKU (Material)</strong> e <strong className="text-slate-700">Produto (Texto breve material)</strong> antes de atualizar <strong className="text-slate-700">Volume realizado PI (Doses)</strong>.
            </p>
          </div>
          {!embedded && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar janela SAP"
              className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded transition-colors cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Mode Tabs */}
        <div className="px-5 bg-white border-b border-slate-200 flex items-center gap-5 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('import')}
            className={`py-2.5 text-xs font-medium border-b-2 transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
              activeTab === 'import'
                ? 'border-blue-700 text-blue-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <FileUp className="w-3.5 h-3.5" />
            Importar relatório
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`py-2.5 text-xs font-medium border-b-2 transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
              activeTab === 'history'
                ? 'border-blue-700 text-blue-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            Histórico de importações
            {history.length > 0 && (
              <span className="ml-0.5 text-[11px] font-mono tabular-nums text-slate-500">
                ({history.length})
              </span>
            )}
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {activeTab === 'import' && (
            <>
              {/* Post-Update Summary */}
              {completedRecord ? (
                <div className="border border-emerald-200 bg-emerald-50/70 rounded-md p-5 space-y-4">
                  <div className="flex items-start gap-3">
                    <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                    <div>
                      <h3 className="text-sm font-semibold text-emerald-950 font-display">
                        Atualização concluída com sucesso
                      </h3>
                      <p className="text-xs text-emerald-900 mt-1">
                        Arquivo <strong>{completedRecord.fileName}</strong> processado em{' '}
                        {formatDateTimePtBr(completedRecord.importedAtIso, completedRecord.importedAtMs)}.
                        Apenas os registros <strong>APROVADOS</strong> tiveram a coluna <strong>Volume realizado PI (Doses)</strong> substituída.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                    <div className="bg-white border border-emerald-200 rounded p-3">
                      <div className="text-[11px] text-slate-500">Processados (SAP)</div>
                      <div className="text-lg font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                        {completedRecord.totalSapRows}
                      </div>
                    </div>
                    <div className="bg-white border border-emerald-200 rounded p-3">
                      <div className="text-[11px] text-emerald-700">Atualizados</div>
                      <div className="text-lg font-semibold font-mono tabular-nums text-emerald-800 mt-0.5">
                        {completedRecord.updatedCount}
                      </div>
                    </div>
                    <div className="bg-white border border-amber-200 rounded p-3">
                      <div className="text-[11px] text-amber-800">Ordens não localizadas</div>
                      <div className="text-lg font-semibold font-mono tabular-nums text-amber-800 mt-0.5">
                        {completedRecord.notFoundCount}
                      </div>
                    </div>
                    <div className="bg-white border border-rose-200 rounded p-3">
                      <div className="text-[11px] text-rose-800">Pendentes / bloqueados</div>
                      <div className="text-lg font-semibold font-mono tabular-nums text-rose-800 mt-0.5">
                        {completedRecord.inconsistencyCount}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('history');
                        setExpandedHistoryId(completedRecord.id);
                      }}
                      className="px-3 py-1.5 text-xs font-medium text-blue-700 bg-white border border-blue-200 hover:bg-blue-50 rounded transition-colors cursor-pointer"
                    >
                      Ver no histórico de auditoria
                    </button>
                    <button
                      type="button"
                      onClick={resetSelection}
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded transition-colors cursor-pointer"
                    >
                      Importar outro relatório
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {/* Dropzone + file controls */}
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDragging(true);
                    }}
                    onDragLeave={() => setIsDragging(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setIsDragging(false);
                      handleAttachFile(e.dataTransfer.files?.[0]);
                    }}
                    className={`border-2 border-dashed rounded-md p-4 transition-colors ${
                      isDragging
                        ? 'border-blue-600 bg-blue-50/70'
                        : 'border-slate-300 bg-slate-50/60 hover:border-slate-400'
                    }`}
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".xlsx,.xls"
                      aria-label="Selecionar relatório Excel do SAP"
                      onChange={(e) => handleAttachFile(e.target.files?.[0])}
                      className="hidden"
                    />

                    {!selectedFile ? (
                      <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
                        <div className="flex items-start gap-3">
                          <FileUp className="w-6 h-6 text-slate-400 shrink-0 mt-0.5" />
                          <div>
                            <p className="text-xs font-medium text-slate-800">
                              Arraste o relatório de produção do SAP (.xlsx ou .xls) para esta área
                            </p>
                            <p className="text-[11px] text-slate-500 mt-1">
                              Colunas lidas por cabeçalho:{' '}
                              <span className="font-mono text-slate-700">Ordem</span> (A),{' '}
                              <span className="font-mono text-slate-700">Material</span> (C),{' '}
                              <span className="font-mono text-slate-700">Texto breve material</span> (D),{' '}
                              <span className="font-mono text-slate-700">Qtd.fornecida</span> e{' '}
                              <span className="font-mono text-slate-700">Unidade de medida</span>.
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          Selecionar arquivo
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <FileSpreadsheet className="w-6 h-6 text-emerald-700 shrink-0" />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-slate-900 truncate">
                              {selectedFile.name}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {formatFileSize(selectedFile.size)}
                              {parsedWorkbook
                                ? ` · Aba "${parsedWorkbook.sheetName}" · Cabeçalho na linha ${parsedWorkbook.headerRowNumber} · ${parsedWorkbook.rows.length} linha(s) lida(s)`
                                : ' · Pronto para processamento'}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            disabled={processing || committing}
                            className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded transition-colors cursor-pointer"
                          >
                            Trocar
                          </button>
                          <button
                            type="button"
                            onClick={resetSelection}
                            disabled={processing || committing}
                            className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-200/70 disabled:opacity-50 rounded transition-colors cursor-pointer"
                          >
                            Remover
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleProcessReport()}
                            disabled={processing || committing}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded transition-colors cursor-pointer whitespace-nowrap"
                          >
                            {processing ? (
                              <>
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                Processando...
                              </>
                            ) : (
                              'Processar relatório'
                            )}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Safety note + color legend */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded px-3 py-2">
                    <div className="flex items-start gap-2">
                      <ShieldCheck className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
                      <span>
                        Atualização semiautomática de <strong>Volume realizado PI (Doses)</strong> (unidade <strong>DO</strong>). Quando o volume for maior que zero, <strong>Status PI</strong> é atualizado automaticamente para <strong>Análise CQ</strong>.
                      </span>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="inline-flex items-center gap-1 text-emerald-800">
                        <span className="w-2 h-2 rounded-full bg-emerald-600" />
                        Aprovado
                      </span>
                      <span className="inline-flex items-center gap-1 text-amber-800">
                        <span className="w-2 h-2 rounded-full bg-amber-500" />
                        Revisão necessária
                      </span>
                      <span className="inline-flex items-center gap-1 text-rose-800">
                        <span className="w-2 h-2 rounded-full bg-rose-600" />
                        Divergência
                      </span>
                    </div>
                  </div>

                  {/* Error banner */}
                  {errorMsg && (
                    <div
                      role="alert"
                      className="flex items-start gap-2 text-xs text-rose-900 bg-rose-50 border border-rose-200 rounded px-3.5 py-2.5"
                    >
                      <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
                      <span>{errorMsg}</span>
                    </div>
                  )}

                  {/* Preview Summary + Table */}
                  {preview && (
                    <div className="space-y-4">
                      {/* KPI Summary Strip */}
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                        <div className="border border-slate-200 bg-white rounded p-2.5">
                          <div className="text-[11px] text-slate-500">Total no SAP</div>
                          <div className="text-base font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                            {preview.summary.totalSapRows}
                          </div>
                        </div>
                        <div className="border border-emerald-200 bg-emerald-50/50 rounded p-2.5">
                          <div className="text-[11px] text-emerald-800">Aprovados (aptos)</div>
                          <div className="text-base font-semibold font-mono tabular-nums text-emerald-800 mt-0.5">
                            {preview.summary.readyToUpdate}
                          </div>
                        </div>
                        <div className="border border-amber-200 bg-amber-50/50 rounded p-2.5">
                          <div className="text-[11px] text-amber-800">Ordens mistas</div>
                          <div className="text-base font-semibold font-mono tabular-nums text-amber-800 mt-0.5">
                            {preview.summary.mixedOrderCount}
                          </div>
                        </div>
                        <div className="border border-amber-200 bg-amber-50/30 rounded p-2.5">
                          <div className="text-[11px] text-amber-900">Revisão / sem alt.</div>
                          <div className="text-base font-semibold font-mono tabular-nums text-amber-900 mt-0.5">
                            {preview.summary.reviewCount}
                          </div>
                        </div>
                        <div className="border border-rose-200 bg-rose-50/50 rounded p-2.5">
                          <div className="text-[11px] text-rose-800">Divergências</div>
                          <div className="text-base font-semibold font-mono tabular-nums text-rose-800 mt-0.5">
                            {preview.summary.divergenceCount}
                          </div>
                        </div>
                      </div>

                      {/* Preview Table — Side-by-side SAP vs APP + 3 checks */}
                      <div className="border border-slate-200 rounded-md overflow-hidden">
                        <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                          <h3 className="text-xs font-semibold text-slate-800">
                            Conferência visual — Validação cruzada (SAP × Plano)
                          </h3>
                          <span className="text-[11px] text-slate-500 tabular-nums">
                            {preview.items.length} registro(s)
                          </span>
                        </div>
                        <div className="overflow-x-auto max-h-96 overflow-y-auto">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead className="bg-slate-100 border-b border-slate-200 sticky top-0 z-10">
                              <tr>
                                <th className="px-2.5 py-2 font-medium text-slate-600 whitespace-nowrap">
                                  Ordem SAP / Ordem PI
                                </th>
                                <th className="px-2.5 py-2 font-medium text-slate-600 whitespace-nowrap">
                                  Material SAP / SKU PI
                                </th>
                                <th className="px-2.5 py-2 font-medium text-slate-600 whitespace-nowrap">
                                  Produto SAP / Produto APP
                                </th>
                                <th className="px-2.5 py-2 font-medium text-slate-600 whitespace-nowrap text-right">
                                  Qtd. SAP
                                </th>
                                <th className="px-2.5 py-2 font-medium text-slate-600 whitespace-nowrap text-right">
                                  Vol. atual
                                </th>
                                <th className="px-2.5 py-2 font-medium text-slate-600 whitespace-nowrap text-right">
                                  Novo vol.
                                </th>
                                <th className="px-2.5 py-2 font-medium text-slate-600 whitespace-nowrap">
                                  Verificações (1·2·3)
                                </th>
                                <th className="px-2.5 py-2 font-medium text-slate-600 whitespace-nowrap">
                                  Resultado
                                </th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200 bg-white">
                              {preview.items.map((item) => (
                                <tr
                                  key={`row_${item.sourceRowNumber}`}
                                  className={getRowBgClass(item.tone)}
                                >
                                  {/* Ordem SAP / Ordem PI */}
                                  <td className="px-2.5 py-2 align-top font-mono whitespace-nowrap">
                                    <div className="text-slate-900">
                                      <span className="font-sans text-[10px] text-slate-400 mr-1">SAP</span>
                                      {item.ordem || '—'}
                                    </div>
                                    <div className="text-[11px] text-slate-500">
                                      <span className="font-sans text-[10px] text-slate-400 mr-1">APP</span>
                                      {item.appOrdemPi || 'Não localizada'}
                                    </div>
                                  </td>

                                  {/* Material SAP / SKU PI */}
                                  <td className="px-2.5 py-2 align-top font-mono whitespace-nowrap">
                                    <div className="text-slate-900">
                                      <span className="font-sans text-[10px] text-slate-400 mr-1">SAP</span>
                                      {item.material || '—'}
                                    </div>
                                    <div className="text-[11px] text-slate-500">
                                      <span className="font-sans text-[10px] text-slate-400 mr-1">APP</span>
                                      {item.appSkuPi || '—'}
                                    </div>
                                  </td>

                                  {/* Produto SAP / Produto APP */}
                                  <td className="px-2.5 py-2 align-top max-w-[260px]">
                                    <div className="text-slate-900 truncate" title={item.textoBreve}>
                                      <span className="text-[10px] text-slate-400 mr-1">SAP</span>
                                      {item.textoBreve || '—'}
                                    </div>
                                    <div className="text-[11px] text-slate-500 truncate" title={item.appProduto}>
                                      <span className="text-[10px] text-slate-400 mr-1">APP</span>
                                      {item.appProduto || '—'}
                                    </div>
                                  </td>

                                  {/* Qtd. fornecida SAP */}
                                  <td className="px-2.5 py-2 align-top font-mono tabular-nums text-slate-800 text-right whitespace-nowrap">
                                    {item.qtdFornecidaRaw
                                      ? `${item.normalizedQuantity ? formatIntegerWithThousandDots(item.normalizedQuantity) : item.qtdFornecidaRaw}${item.unidadeMedida ? ` ${item.unidadeMedida}` : ''}`
                                      : '—'}
                                  </td>

                                  {/* Volume realizado PI atual */}
                                  <td className="px-2.5 py-2 align-top font-mono tabular-nums text-slate-600 text-right whitespace-nowrap">
                                    {item.mixedOrderDistribution ? (
                                      <div className="space-y-0.5 text-[11px]">
                                        <div className="text-[#7C3AED]">
                                          <span className="font-sans text-[10px] mr-1">
                                            Plan {item.mixedOrderDistribution.exportMarket}
                                          </span>
                                          {formatVolumeCell(item.mixedOrderDistribution.plannedExportDoses)}
                                        </div>
                                        <div className="text-[#7C3AED]">
                                          <span className="font-sans text-[10px] mr-1">Plan BR</span>
                                          {formatVolumeCell(item.mixedOrderDistribution.plannedNationalDoses)}
                                        </div>
                                      </div>
                                    ) : item.matchedRowId || item.appOrdemPi ? (
                                      formatVolumeCell(item.currentVolume)
                                    ) : (
                                      '—'
                                    )}
                                  </td>

                                  {/* Novo volume realizado PI */}
                                  <td className="px-2.5 py-2 align-top font-mono tabular-nums font-semibold text-right whitespace-nowrap text-emerald-800">
                                    {item.mixedOrderDistribution ? (
                                      <div className="space-y-0.5 text-[11px]">
                                        <div className="text-[#7C3AED]">
                                          <span className="font-sans text-[10px] font-medium mr-1">
                                            {item.mixedOrderDistribution.exportMarket}
                                          </span>
                                          {formatVolumeCell(item.mixedOrderDistribution.newExportVolume)}
                                        </div>
                                        <div className="text-[#7C3AED]">
                                          <span className="font-sans text-[10px] font-medium mr-1">BR</span>
                                          {formatVolumeCell(item.mixedOrderDistribution.newNationalVolume)}
                                        </div>
                                      </div>
                                    ) : item.status === 'ready_to_update' ? (
                                      formatVolumeCell(item.newVolume)
                                    ) : item.status === 'unchanged' ? (
                                      formatVolumeCell(item.currentVolume)
                                    ) : (
                                      '—'
                                    )}
                                  </td>

                                  {/* 3 Checks individually */}
                                  <td className="px-2.5 py-2 align-top">
                                    <div className="flex flex-wrap gap-1">
                                      <CheckPill label="Ordem" state={item.checks.ordem} />
                                      <CheckPill label="SKU" state={item.checks.sku} />
                                      <CheckPill label="Produto" state={item.checks.produto} />
                                    </div>
                                    {item.mixedOrderDistribution && (
                                      <div className="text-[10px] font-semibold text-[#7C3AED] mt-1">
                                        Ordem Mista ({item.mixedOrderDistribution.exportMarket} + BR)
                                      </div>
                                    )}
                                    {item.matchedViaAlias && item.checks.produto === 'approved' && (
                                      <div className="text-[10px] text-emerald-700 mt-0.5">
                                        Vínculo cadastrado
                                      </div>
                                    )}
                                  </td>

                                  {/* Overall Result */}
                                  <td className="px-2.5 py-2 align-top min-w-[200px]">
                                    <div className="flex flex-wrap items-center gap-1">
                                      <span
                                        className={`inline-block px-1.5 py-0.5 text-[10px] font-semibold rounded tracking-wide ${getToneBadgeClass(item.tone)}`}
                                      >
                                        {item.validationResult}
                                      </span>
                                      {item.mixedOrderDistribution && (
                                        <span className="inline-block px-1.5 py-0.5 text-[10px] font-semibold rounded bg-violet-100 text-[#7C3AED]">
                                          ORDEM MISTA
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[11px] text-slate-600 mt-1 leading-snug">
                                      {item.statusMessage}
                                    </div>
                                    {item.mixedOrderDistribution?.exceededPlannedTotal && (
                                      <div className="mt-1 inline-flex items-center gap-1 text-[10px] font-medium text-amber-900 bg-amber-50 border border-amber-300 rounded px-1.5 py-0.5">
                                        <AlertTriangle className="w-3 h-3 text-amber-600 shrink-0" />
                                        Excede volume total planejado
                                      </div>
                                    )}
                                    {item.shouldUpdateStatusPi && (
                                      <div className="mt-1 inline-flex items-center gap-1 text-[10px] font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5">
                                        Status PI: {item.currentStatusPi || '—'} → {item.newStatusPi}
                                      </div>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>

                      {/* Pending / Blocked section */}
                      {preview.inconsistencies.length > 0 && (
                        <section
                          aria-label="Registros pendentes para revisão ou divergentes"
                          className="border border-slate-200 rounded-md overflow-hidden"
                        >
                          <div className="px-3.5 py-2 bg-slate-100 border-b border-slate-200 flex items-center justify-between">
                            <h3 className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                              Pendentes para revisão / atualização bloqueada
                            </h3>
                            <span className="text-[11px] font-mono tabular-nums text-slate-700">
                              {preview.inconsistencies.length}
                            </span>
                          </div>
                          <div className="max-h-40 overflow-y-auto divide-y divide-slate-100">
                            {preview.inconsistencies.map((inc) => (
                              <div
                                key={`inc_${inc.sourceRowNumber}`}
                                className={`px-3.5 py-2 text-xs flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3 ${getReviewSectionRowClass(inc)}`}
                              >
                                <span className="font-mono text-[11px] text-slate-500 shrink-0 tabular-nums">
                                  Linha {inc.sourceRowNumber}
                                </span>
                                <span
                                  className={`inline-block px-1.5 py-0.5 text-[10px] font-semibold rounded shrink-0 self-start sm:self-center ${getToneBadgeClass(inc.tone)}`}
                                >
                                  {inc.validationResult}
                                </span>
                                <span className="font-mono text-slate-800 shrink-0">
                                  Ordem: {inc.ordem || '—'} · SKU: {inc.material || '—'}
                                </span>
                                <span className="flex-1 text-[11px]">{inc.statusMessage}</span>
                              </div>
                            ))}
                          </div>
                        </section>
                      )}
                    </div>
                  )}
                </>
              )}
            </>
          )}

          {activeTab === 'history' && (
            <div className="space-y-3">
              {history.length === 0 ? (
                <div className="py-12 text-center border border-dashed border-slate-300 rounded-md bg-slate-50/50">
                  <Clock className="w-6 h-6 text-slate-400 mx-auto mb-2" />
                  <p className="text-xs font-medium text-slate-700">
                    Nenhuma importação SAP registrada ainda.
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Cada atualização confirmada registra arquivo, data/horário, usuário, contagens e os valores antes/depois.
                  </p>
                </div>
              ) : (
                history.map((entry) => {
                  const isOpen = expandedHistoryId === entry.id;
                  return (
                    <div
                      key={entry.id}
                      className="border border-slate-200 rounded-md overflow-hidden bg-white"
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedHistoryId(isOpen ? null : entry.id)}
                        className="w-full px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-left hover:bg-slate-50 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {isOpen ? (
                            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                          ) : (
                            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-slate-900 truncate">
                              {entry.fileName}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {formatDateTimePtBr(entry.importedAtIso, entry.importedAtMs)} ·{' '}
                              {entry.userName || entry.userEmail || 'Usuário local'}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono tabular-nums shrink-0">
                          <span className="text-slate-600">
                            SAP: <strong>{entry.totalSapRows}</strong>
                          </span>
                          <span className="text-emerald-700">
                            Atualizados: <strong>{entry.updatedCount}</strong>
                          </span>
                          {entry.notFoundCount > 0 && (
                            <span className="text-amber-700">
                              Não enc.: <strong>{entry.notFoundCount}</strong>
                            </span>
                          )}
                          <span className={entry.inconsistencyCount > 0 ? 'text-rose-700' : 'text-slate-500'}>
                            Pendentes: <strong>{entry.inconsistencyCount}</strong>
                          </span>
                        </div>
                      </button>

                      {isOpen && (
                        <div className="border-t border-slate-200 bg-slate-50/50 p-3.5">
                          {entry.changes.length === 0 ? (
                            <p className="text-xs text-slate-500">
                              Nenhuma linha foi alterada nesta importação.
                            </p>
                          ) : (
                            <div className="overflow-x-auto border border-slate-200 rounded bg-white">
                              <table className="w-full text-left border-collapse text-xs">
                                <thead className="bg-slate-100 border-b border-slate-200">
                                  <tr>
                                    <th className="px-2.5 py-1.5 font-medium text-slate-600">Ordem (PI)</th>
                                    <th className="px-2.5 py-1.5 font-medium text-slate-600">SKU PI</th>
                                    <th className="px-2.5 py-1.5 font-medium text-slate-600">Produto</th>
                                    <th className="px-2.5 py-1.5 font-medium text-slate-600 text-right">
                                      Valor anterior
                                    </th>
                                    <th className="px-2.5 py-1.5 font-medium text-slate-600 text-right">
                                      Novo valor
                                    </th>
                                    <th className="px-2.5 py-1.5 font-medium text-slate-600">
                                      Status PI
                                    </th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                  {entry.changes.map((c, idx) => (
                                    <tr key={`${entry.id}_chg_${idx}`}>
                                      <td className="px-2.5 py-1.5 font-mono text-slate-800">{c.ordemPi}</td>
                                      <td className="px-2.5 py-1.5 font-mono text-slate-700">{c.skuPi}</td>
                                      <td className="px-2.5 py-1.5 text-slate-700">{c.produto}</td>
                                      <td className="px-2.5 py-1.5 font-mono tabular-nums text-slate-500 text-right">
                                        {formatVolumeCell(c.previousValue)}
                                      </td>
                                      <td className="px-2.5 py-1.5 font-mono tabular-nums font-medium text-emerald-800 text-right">
                                        {formatVolumeCell(c.newValue)}
                                      </td>
                                      <td className="px-2.5 py-1.5 text-[11px] whitespace-nowrap">
                                        {c.newStatusPi && c.newStatusPi !== (c.previousStatusPi ?? '') ? (
                                          <span className="text-amber-900 font-medium">
                                            {c.previousStatusPi || '—'} → {c.newStatusPi}
                                          </span>
                                        ) : (
                                          <span className="text-slate-500">
                                            {c.newStatusPi || c.previousStatusPi || '—'}
                                          </span>
                                        )}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="text-[11px] text-slate-500">
            {activeTab === 'import' && preview && !completedRecord ? (
              <span>
                {preview.summary.readyToUpdate > 0
                  ? `${preview.summary.readyToUpdate} registro(s) APROVADO(S) pronto(s) para atualizar "Volume realizado PI (Doses)" (e "Status PI" para "Análise CQ" quando volume > 0).`
                  : 'Nenhum registro aprovado para atualização.'}
              </span>
            ) : (
              <span>Ordens Mistas vinculadas distribuem prioridade Exportação → Nacional; divergências permanecem bloqueadas.</span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!embedded && onClose && (
              <button
                type="button"
                onClick={onClose}
                disabled={committing}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-200/70 disabled:opacity-50 rounded transition-colors cursor-pointer"
              >
                {completedRecord ? 'Fechar' : 'Cancelar'}
              </button>
            )}
            {embedded && activeTab === 'import' && selectedFile && !completedRecord && (
              <button
                type="button"
                onClick={resetSelection}
                disabled={committing}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-200/70 disabled:opacity-50 rounded transition-colors cursor-pointer"
              >
                Limpar seleção
              </button>
            )}

            {activeTab === 'import' && preview && !completedRecord && (
              <button
                type="button"
                onClick={() => void handleConfirm()}
                disabled={committing || readyOps.length === 0}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 disabled:cursor-not-allowed rounded transition-colors cursor-pointer"
              >
                {committing ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Atualizando...
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Confirmar atualização ({readyOps.length})
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
