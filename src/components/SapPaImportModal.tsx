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
  SapPaCheckState,
  SapPaImportHistoryRecord,
  SapPaImportPreview,
  SapPaParsedWorkbook,
  SapPaTone,
  SapPaVolumeUpdateOp,
} from '../types/sapPaImport';
import { formatDateForDisplay, formatIntegerWithThousandDots } from '../utils/planLogic';
import { parseSapPaExcelFile } from '../utils/sapPaExcelParser';
import { buildSapPaImportPreview, buildSapPaUpdateOperations } from '../utils/sapPaImportLogic';
import { reportAppError } from '../services/errorMonitor';

interface SapPaImportModalProps {
  existingRows: PlanRow[];
  products: ProductCatalogEntry[];
  history: SapPaImportHistoryRecord[];
  onConfirmImport: (params: {
    fileName: string;
    preview: SapPaImportPreview;
    ops: SapPaVolumeUpdateOp[];
  }) => Promise<SapPaImportHistoryRecord>;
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

function formatIntCell(val: string): string {
  if (val === '') return '—';
  return formatIntegerWithThousandDots(val);
}

function formatDateCell(val: string): string {
  if (!val || val.trim() === '') return '—';
  return formatDateForDisplay(val);
}

function getToneBadgeClass(tone: SapPaTone): string {
  switch (tone) {
    case 'green':
      return 'text-emerald-800 bg-emerald-50 border border-emerald-300';
    case 'red':
      return 'text-rose-800 bg-rose-50 border border-rose-300';
    case 'amber':
      return 'text-amber-900 bg-amber-50 border border-amber-300';
    case 'slate':
    default:
      return 'text-slate-700 bg-slate-100 border border-slate-300';
  }
}

function getRowBgClass(tone: SapPaTone): string {
  switch (tone) {
    case 'green':
      return 'bg-emerald-50/20';
    case 'red':
      return 'bg-rose-50/20';
    case 'amber':
      return 'bg-amber-50/25';
    case 'slate':
    default:
      return 'bg-slate-50/30';
  }
}

function CheckTag({ label, state }: { label: string; state: SapPaCheckState }) {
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
        title={`${label}: conferência manual`}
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

export function SapPaImportModal({
  existingRows,
  products,
  history,
  onConfirmImport,
  onClose,
  embedded = false,
}: SapPaImportModalProps) {
  const [activeTab, setActiveTab] = useState<'import' | 'history'>('import');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [parsedWorkbook, setParsedWorkbook] = useState<SapPaParsedWorkbook | null>(null);
  const [preview, setPreview] = useState<SapPaImportPreview | null>(null);
  const [completedRecord, setCompletedRecord] = useState<SapPaImportHistoryRecord | null>(null);
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const readyOps = useMemo(() => {
    if (!preview) return [];
    return buildSapPaUpdateOperations(preview, existingRows);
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
        operation: 'Selecionar arquivo de relatório SAP PA',
        description: msg,
        location: 'Atualizar Realizado PA — SAP',
        componentOrFunction: 'SapPaImportModal.handleAttachFile',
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
      const parsed = await parseSapPaExcelFile(selectedFile);
      setParsedWorkbook(parsed);

      if (parsed.missingRequiredHeaders.length > 0) {
        const msg = `Colunas obrigatórias ausentes no relatório SAP de PA: ${parsed.missingRequiredHeaders.join(', ')}. Verifique os cabeçalhos do arquivo.`;
        setErrorMsg(msg);
        reportAppError({
          error: new Error(msg),
          categoryHint: 'sap_import_error',
          operation: 'Validar cabeçalhos do relatório SAP PA',
          description: msg,
          location: 'Atualizar Realizado PA — SAP',
          componentOrFunction: 'SapPaImportModal.handleProcessReport',
          extraInfo: { arquivo: selectedFile.name, aba: parsed.sheetName },
        });
        return;
      }

      if (parsed.rows.length === 0) {
        const msg = 'Nenhuma ordem de PA encontrada abaixo do cabeçalho neste arquivo.';
        setErrorMsg(msg);
        reportAppError({
          error: new Error(msg),
          categoryHint: 'sap_import_error',
          operation: 'Ler linhas do relatório SAP PA',
          description: msg,
          location: 'Atualizar Realizado PA — SAP',
          componentOrFunction: 'SapPaImportModal.handleProcessReport',
          extraInfo: { arquivo: selectedFile.name, aba: parsed.sheetName },
        });
        return;
      }

      const generated = buildSapPaImportPreview(parsed.rows, existingRows, products);
      setPreview(generated);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Erro ao processar o relatório Excel do SAP de PA.';
      setErrorMsg(msg);
      reportAppError({
        error: err,
        categoryHint: 'sap_import_error',
        operation: 'Processar relatório Excel SAP PA',
        description: msg,
        location: 'Atualizar Realizado PA — SAP',
        componentOrFunction: 'SapPaImportModal.handleProcessReport',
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
        'Limite de 490 atualizações por operação atômica excedido. Divida o relatório SAP em arquivos menores.';
      setErrorMsg(msg);
      reportAppError({
        error: new Error(msg),
        categoryHint: 'sap_import_error',
        operation: 'Confirmar atualização em lote SAP PA',
        description: msg,
        location: 'Atualizar Realizado PA — SAP',
        componentOrFunction: 'SapPaImportModal.handleConfirm',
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
        err instanceof Error ? err.message : 'Falha ao atualizar volumes de PA. Nenhuma linha foi alterada.',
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
      aria-label="Atualizar Realizado PA via SAP"
    >
      <div
        className={
          embedded
            ? 'w-full bg-white border border-slate-200 rounded-lg shadow-sm flex flex-col overflow-hidden'
            : 'w-full max-w-[1380px] max-h-[92vh] bg-white border border-slate-300 rounded-md shadow-2xl flex flex-col overflow-hidden'
        }
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-slate-50/80 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 font-display flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-blue-700 shrink-0" />
              {embedded ? 'Painel 2 — Atualizar Realizado PA' : 'Atualizar Realizado PA via SAP'}
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Atualiza simultaneamente <strong className="text-slate-700">Volume PA (SH)</strong>,{' '}
              <strong className="text-slate-700">Volume PA (Doses)</strong> (× 20),{' '}
              <strong className="text-slate-700">Volume PA (L)</strong> (× 2) e{' '}
              <strong className="text-slate-700">Data realizado (PA)</strong> a partir de{' '}
              <strong className="text-slate-700">Qtd.fornecida</strong> (SH) e{' '}
              <strong className="text-slate-700">Data real do fim</strong>.
            </p>
          </div>
          {!embedded && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar janela SAP PA"
              className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded transition-colors cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Tabs */}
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
            Importar relatório PA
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
            Histórico de importações PA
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
              {completedRecord ? (
                <div className="border border-emerald-200 bg-emerald-50/70 rounded-md p-5 space-y-4">
                  <div className="flex items-start gap-3">
                    <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                    <div>
                      <h3 className="text-sm font-semibold text-emerald-950 font-display">
                        Atualização PA concluída com sucesso
                      </h3>
                      <p className="text-xs text-emerald-900 mt-1">
                        Arquivo <strong>{completedRecord.fileName}</strong> processado em{' '}
                        {formatDateTimePtBr(completedRecord.importedAtIso, completedRecord.importedAtMs)}.{' '}
                        <strong>{completedRecord.updatedCount}</strong>{' '}
                        {completedRecord.updatedCount === 1
                          ? 'linha teve os dados de realização de PA atualizados simultaneamente.'
                          : 'linhas tiveram os dados de realização de PA atualizados simultaneamente.'}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-1">
                    <div className="bg-white border border-slate-200 rounded p-3">
                      <div className="text-[11px] text-slate-500">Ordens analisadas</div>
                      <div className="text-lg font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                        {completedRecord.totalSapRows}
                      </div>
                    </div>
                    <div className="bg-white border border-emerald-200 rounded p-3">
                      <div className="text-[11px] text-emerald-700">Atualizadas</div>
                      <div className="text-lg font-semibold font-mono tabular-nums text-emerald-800 mt-0.5">
                        {completedRecord.updatedCount}
                      </div>
                    </div>
                    <div className="bg-white border border-rose-200 rounded p-3">
                      <div className="text-[11px] text-rose-800">Divergências</div>
                      <div className="text-lg font-semibold font-mono tabular-nums text-rose-800 mt-0.5">
                        {completedRecord.divergenceCount}
                      </div>
                    </div>
                    <div className="bg-white border border-amber-200 rounded p-3">
                      <div className="text-[11px] text-amber-800">Não localizadas</div>
                      <div className="text-lg font-semibold font-mono tabular-nums text-amber-800 mt-0.5">
                        {completedRecord.notFoundCount}
                      </div>
                    </div>
                    <div className="bg-white border border-slate-200 rounded p-3">
                      <div className="text-[11px] text-slate-600">Sem alteração</div>
                      <div className="text-lg font-semibold font-mono tabular-nums text-slate-700 mt-0.5">
                        {completedRecord.unchangedCount}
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
                      className="px-3 py-1.5 text-xs font-medium text-emerald-800 bg-white border border-emerald-300 hover:bg-emerald-50 rounded transition-colors cursor-pointer"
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
                  {/* Dropzone */}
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
                        ? 'border-emerald-600 bg-emerald-50/70'
                        : 'border-slate-300 bg-slate-50/60 hover:border-slate-400'
                    }`}
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".xlsx,.xls"
                      aria-label="Selecionar relatório Excel do SAP de PA"
                      onChange={(e) => handleAttachFile(e.target.files?.[0])}
                      className="hidden"
                    />

                    {!selectedFile ? (
                      <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
                        <div className="flex items-start gap-3">
                          <FileUp className="w-6 h-6 text-slate-400 shrink-0 mt-0.5" />
                          <div>
                            <p className="text-xs font-medium text-slate-800">
                              Arraste o relatório SAP de Produto Acabado (.xlsx ou .xls) para esta área
                            </p>
                            <p className="text-[11px] text-slate-500 mt-1">
                              Cabeçalhos identificados automaticamente:{' '}
                              <span className="font-mono text-slate-700">Ordem</span>,{' '}
                              <span className="font-mono text-slate-700">Lote</span> (auxiliar),{' '}
                              <span className="font-mono text-slate-700">Material</span>,{' '}
                              <span className="font-mono text-slate-700">Texto breve material</span>,{' '}
                              <span className="font-mono text-slate-700">Qtd.fornecida</span>,{' '}
                              <span className="font-mono text-slate-700">Unidade de medida</span> (SH) e{' '}
                              <span className="font-mono text-slate-700">Data real do fim</span>.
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
                                ? ` · Aba "${parsedWorkbook.sheetName}" · Cabeçalho na linha ${parsedWorkbook.headerRowNumber} · ${parsedWorkbook.rows.length} ordem(ns) lida(s)${
                                    parsedWorkbook.skippedTotalRowsCount > 0
                                      ? ` · ${parsedWorkbook.skippedTotalRowsCount} totalizador(es) ignorado(s)`
                                      : ''
                                  }`
                                : ' · Pronto para conferência'}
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
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded transition-colors cursor-pointer whitespace-nowrap"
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

                  {/* Safety note & legend */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded px-3 py-2">
                    <div className="flex items-start gap-2">
                      <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                      <span>
                        As colunas <strong>Quantidade da ordem</strong> e <strong>Data início real</strong> e linhas de totalização são ignoradas.
                        Quando os 3 volumes forem maiores que zero, <strong>Status PA</strong> é atualizado para <strong>Finalizado</strong>.
                        Se <strong>Data real do fim</strong> estiver vazia ou inválida, a data atual é preservada.
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 shrink-0">
                      <span className="inline-flex items-center gap-1 text-emerald-800">
                        <span className="w-2 h-2 rounded-full bg-emerald-600" />
                        Validado
                      </span>
                      <span className="inline-flex items-center gap-1 text-rose-800">
                        <span className="w-2 h-2 rounded-full bg-rose-600" />
                        Divergência
                      </span>
                      <span className="inline-flex items-center gap-1 text-amber-800">
                        <span className="w-2 h-2 rounded-full bg-amber-500" />
                        Não localizado
                      </span>
                      <span className="inline-flex items-center gap-1 text-slate-600">
                        <span className="w-2 h-2 rounded-full bg-slate-400" />
                        Sem alteração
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

                  {/* Preview */}
                  {preview && (
                    <div className="space-y-4">
                      {/* Summary Strip */}
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                        <div className="border border-slate-200 bg-white rounded p-2.5">
                          <div className="text-[11px] text-slate-500">Total de ordens analisadas</div>
                          <div className="text-base font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                            {preview.summary.totalOrdersAnalyzed}
                          </div>
                        </div>
                        <div className="border border-emerald-200 bg-emerald-50/50 rounded p-2.5">
                          <div className="text-[11px] text-emerald-800">Ordens validadas</div>
                          <div className="text-base font-semibold font-mono tabular-nums text-emerald-800 mt-0.5">
                            {preview.summary.validatedCount}
                          </div>
                        </div>
                        <div className="border border-rose-200 bg-rose-50/50 rounded p-2.5">
                          <div className="text-[11px] text-rose-800">Ordens com divergência</div>
                          <div className="text-base font-semibold font-mono tabular-nums text-rose-800 mt-0.5">
                            {preview.summary.divergenceCount}
                          </div>
                        </div>
                        <div className="border border-amber-200 bg-amber-50/50 rounded p-2.5">
                          <div className="text-[11px] text-amber-800">Ordens não localizadas</div>
                          <div className="text-base font-semibold font-mono tabular-nums text-amber-800 mt-0.5">
                            {preview.summary.notFoundCount}
                          </div>
                        </div>
                        <div className="border border-slate-200 bg-slate-50 rounded p-2.5">
                          <div className="text-[11px] text-slate-600">Ordens sem necessidade de atualização</div>
                          <div className="text-base font-semibold font-mono tabular-nums text-slate-700 mt-0.5">
                            {preview.summary.unchangedCount}
                          </div>
                        </div>
                      </div>

                      {/* Preview Table (volumes + datas + validação) */}
                      <div className="border border-slate-200 rounded-md overflow-hidden">
                        <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                          <h3 className="text-xs font-semibold text-slate-800">
                            Conferência antes da atualização — Volumes e Data PA (SAP × Plano)
                          </h3>
                          <span className="text-[11px] text-slate-500 tabular-nums">
                            {preview.items.length} registro(s)
                          </span>
                        </div>
                        <div className="overflow-x-auto max-h-96 overflow-y-auto">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead className="bg-slate-100 border-b border-slate-200 sticky top-0 z-10">
                              <tr>
                                <th className="px-2 py-2 font-medium text-slate-600 whitespace-nowrap">
                                  Ordem PA
                                </th>
                                <th className="px-2 py-2 font-medium text-slate-600 whitespace-nowrap">
                                  Produto
                                </th>
                                <th className="px-2 py-2 font-medium text-slate-600 whitespace-nowrap">
                                  SKU PA
                                </th>
                                <th className="px-1.5 py-2 font-medium text-slate-600 text-right leading-tight max-w-[78px]">
                                  Vol. PA (SH) atual
                                </th>
                                <th className="px-1.5 py-2 font-medium text-slate-600 text-right leading-tight max-w-[78px]">
                                  Vol. PA (SH) SAP
                                </th>
                                <th className="px-1.5 py-2 font-medium text-slate-600 text-right leading-tight max-w-[84px]">
                                  Novo Vol. PA (Doses)
                                </th>
                                <th className="px-1.5 py-2 font-medium text-slate-600 text-right leading-tight max-w-[74px]">
                                  Novo Vol. PA (L)
                                </th>
                                <th className="px-1.5 py-2 font-medium text-slate-600 text-center leading-tight max-w-[92px]">
                                  Data realizado (PA) atual
                                </th>
                                <th className="px-1.5 py-2 font-medium text-slate-600 text-center leading-tight max-w-[92px]">
                                  Data real do fim (SAP)
                                </th>
                                <th className="px-1.5 py-2 font-medium text-slate-600 text-center leading-tight max-w-[92px]">
                                  Nova Data realizado (PA)
                                </th>
                                <th className="px-2 py-2 font-medium text-slate-600 whitespace-nowrap">
                                  Resultado da validação
                                </th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200 bg-white">
                              {preview.items.map((item) => (
                                <tr
                                  key={`pa_row_${item.sourceRowNumber}`}
                                  className={getRowBgClass(item.tone)}
                                >
                                  {/* Ordem PA (+ Lote auxiliar) */}
                                  <td className="px-2 py-2 align-top font-mono whitespace-nowrap">
                                    <div className="text-slate-900">
                                      <span className="font-sans text-[10px] text-slate-400 mr-1">SAP</span>
                                      {item.ordem || '—'}
                                    </div>
                                    <div className="text-[11px] text-slate-500">
                                      <span className="font-sans text-[10px] text-slate-400 mr-1">APP</span>
                                      {item.appOrdemPa || 'Não localizada'}
                                    </div>
                                    {(item.lote || item.appLotePa) && (
                                      <div className="text-[10px] text-slate-400 mt-0.5">
                                        Lote: {item.lote || item.appLotePa}
                                      </div>
                                    )}
                                  </td>

                                  {/* Produto */}
                                  <td className="px-2 py-2 align-top max-w-[165px]">
                                    <div className="text-slate-900 truncate" title={item.textoBreve}>
                                      <span className="text-[10px] text-slate-400 mr-1">SAP</span>
                                      {item.textoBreve || '—'}
                                    </div>
                                    <div className="text-[11px] text-slate-500 truncate" title={item.appProduto}>
                                      <span className="text-[10px] text-slate-400 mr-1">APP</span>
                                      {item.appProduto || '—'}
                                    </div>
                                  </td>

                                  {/* SKU PA */}
                                  <td className="px-2 py-2 align-top font-mono whitespace-nowrap">
                                    <div className="text-slate-900">
                                      <span className="font-sans text-[10px] text-slate-400 mr-1">SAP</span>
                                      {item.material || '—'}
                                    </div>
                                    <div className="text-[11px] text-slate-500">
                                      <span className="font-sans text-[10px] text-slate-400 mr-1">APP</span>
                                      {item.appSkuPa || '—'}
                                    </div>
                                  </td>

                                  {/* Volume PA (SH) atual */}
                                  <td className="px-1.5 py-2 align-top font-mono tabular-nums text-slate-600 text-right whitespace-nowrap">
                                    {item.matchedRowId ? formatIntCell(item.currentSh) : '—'}
                                  </td>

                                  {/* Volume PA (SH) SAP */}
                                  <td className="px-1.5 py-2 align-top font-mono tabular-nums font-medium text-slate-900 text-right whitespace-nowrap">
                                    {item.newSh
                                      ? formatIntCell(item.newSh)
                                      : item.qtdFornecidaRaw
                                        ? item.qtdFornecidaRaw
                                        : '—'}
                                  </td>

                                  {/* Novo Volume PA (Doses) */}
                                  <td
                                    className={`px-1.5 py-2 align-top font-mono tabular-nums text-right whitespace-nowrap ${
                                      item.status === 'validado'
                                        ? 'font-semibold text-emerald-800'
                                        : 'text-slate-500'
                                    }`}
                                  >
                                    {item.status === 'validado' || item.status === 'sem_alteracao'
                                      ? formatIntCell(item.newDoses)
                                      : '—'}
                                  </td>

                                  {/* Novo Volume PA (L) */}
                                  <td
                                    className={`px-1.5 py-2 align-top font-mono tabular-nums text-right whitespace-nowrap ${
                                      item.status === 'validado'
                                        ? 'font-semibold text-emerald-800'
                                        : 'text-slate-500'
                                    }`}
                                  >
                                    {item.status === 'validado' || item.status === 'sem_alteracao'
                                      ? formatIntCell(item.newL)
                                      : '—'}
                                  </td>

                                  {/* Data realizado (PA) atual */}
                                  <td className="px-1.5 py-2 align-top font-mono tabular-nums text-slate-600 text-center whitespace-nowrap">
                                    {item.matchedRowId ? formatDateCell(item.currentDataRealizadoPa) : '—'}
                                  </td>

                                  {/* Data real do fim (SAP) */}
                                  <td
                                    className={`px-1.5 py-2 align-top font-mono tabular-nums text-center whitespace-nowrap ${
                                      item.dataRealFimStatus === 'invalid'
                                        ? 'text-amber-800 font-medium'
                                        : item.dataRealFimStatus === 'valid'
                                          ? 'text-slate-900 font-medium'
                                          : 'text-slate-400'
                                    }`}
                                  >
                                    {item.dataRealFimStatus === 'valid'
                                      ? item.dataRealFimDisplay
                                      : item.dataRealFimStatus === 'invalid'
                                        ? item.dataRealFimRaw
                                        : '—'}
                                  </td>

                                  {/* Nova Data realizado (PA) */}
                                  <td
                                    className={`px-1.5 py-2 align-top font-mono tabular-nums text-center whitespace-nowrap ${
                                      item.shouldUpdateDate
                                        ? 'font-semibold text-emerald-800'
                                        : 'text-slate-500'
                                    }`}
                                  >
                                    {item.status === 'validado' || item.status === 'sem_alteracao'
                                      ? formatDateCell(item.newDataRealizadoPa)
                                      : '—'}
                                  </td>

                                  {/* Resultado da validação */}
                                  <td className="px-2 py-2 align-top min-w-[205px]">
                                    <div className="flex flex-wrap items-center gap-1 mb-1">
                                      <span
                                        className={`inline-block px-1.5 py-0.5 text-[10px] font-semibold rounded tracking-wide ${getToneBadgeClass(item.tone)}`}
                                      >
                                        {item.statusLabel}
                                      </span>
                                      <CheckTag label="Ordem" state={item.checks.ordem} />
                                      <CheckTag label="SKU" state={item.checks.sku} />
                                      <CheckTag label="Prod." state={item.checks.produto} />
                                      <CheckTag label="SH" state={item.checks.unidade} />
                                      <CheckTag label="Data" state={item.checks.data} />
                                    </div>
                                    <div className="text-[11px] text-slate-600 leading-snug">
                                      {item.statusMessage}
                                    </div>
                                    {item.shouldUpdateStatusPa && (
                                      <div className="mt-1 inline-flex items-center gap-1 text-[10px] font-medium text-emerald-900 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5">
                                        Status PA: {item.currentStatusPa || '—'} → {item.newStatusPa}
                                      </div>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>

                      {/* Blocked items summary */}
                      {preview.pendingItems.length > 0 && (
                        <section
                          aria-label="Ordens não atualizadas automaticamente"
                          className="border border-slate-200 rounded-md overflow-hidden"
                        >
                          <div className="px-3.5 py-2 bg-slate-100 border-b border-slate-200 flex items-center justify-between">
                            <h3 className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                              Ordens bloqueadas / pendentes para conferência manual
                            </h3>
                            <span className="text-[11px] font-mono tabular-nums text-slate-700">
                              {preview.pendingItems.length}
                            </span>
                          </div>
                          <div className="max-h-36 overflow-y-auto divide-y divide-slate-100">
                            {preview.pendingItems.map((p) => (
                              <div
                                key={`pend_pa_${p.sourceRowNumber}`}
                                className="px-3.5 py-2 text-xs flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3 bg-white"
                              >
                                <span className="font-mono text-[11px] text-slate-500 shrink-0 tabular-nums">
                                  Linha {p.sourceRowNumber}
                                </span>
                                <span
                                  className={`inline-block px-1.5 py-0.5 text-[10px] font-semibold rounded shrink-0 self-start sm:self-center ${getToneBadgeClass(p.tone)}`}
                                >
                                  {p.statusLabel}
                                </span>
                                <span className="font-mono text-slate-800 shrink-0">
                                  Ordem PA: {p.ordem || '—'} · SKU PA: {p.material || '—'}
                                </span>
                                <span className="flex-1 text-[11px] text-slate-600">
                                  {p.statusMessage}
                                </span>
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
                    Nenhuma importação SAP de PA registrada ainda.
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Cada atualização confirmada grava arquivo, data/horário, usuário e os valores antes/depois de SH, Doses, Litros e Data realizado (PA).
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
                            Analisadas: <strong>{entry.totalSapRows}</strong>
                          </span>
                          <span className="text-emerald-700">
                            Atualizadas: <strong>{entry.updatedCount}</strong>
                          </span>
                          {entry.notFoundCount > 0 && (
                            <span className="text-amber-700">
                              Não loc.: <strong>{entry.notFoundCount}</strong>
                            </span>
                          )}
                          {entry.divergenceCount > 0 && (
                            <span className="text-rose-700">
                              Div.: <strong>{entry.divergenceCount}</strong>
                            </span>
                          )}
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
                                    <th className="px-2.5 py-1.5 font-medium text-slate-600">Ordem (PA)</th>
                                    <th className="px-2.5 py-1.5 font-medium text-slate-600">SKU PA</th>
                                    <th className="px-2.5 py-1.5 font-medium text-slate-600">Produto</th>
                                    <th className="px-2.5 py-1.5 font-medium text-slate-600 text-right">SH (ant. → novo)</th>
                                    <th className="px-2.5 py-1.5 font-medium text-slate-600 text-right">Doses (ant. → novo)</th>
                                    <th className="px-2.5 py-1.5 font-medium text-slate-600 text-right">L (ant. → novo)</th>
                                    <th className="px-2.5 py-1.5 font-medium text-slate-600 text-center">Data realizado (PA)</th>
                                    <th className="px-2.5 py-1.5 font-medium text-slate-600">Status PA</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                  {entry.changes.map((c, idx) => (
                                    <tr key={`${entry.id}_pachg_${idx}`}>
                                      <td className="px-2.5 py-1.5 font-mono text-slate-800 whitespace-nowrap">{c.ordemPa}</td>
                                      <td className="px-2.5 py-1.5 font-mono text-slate-700 whitespace-nowrap">{c.skuPa}</td>
                                      <td className="px-2.5 py-1.5 text-slate-700">{c.produto}</td>
                                      <td className="px-2.5 py-1.5 font-mono tabular-nums text-right whitespace-nowrap">
                                        <span className="text-slate-400">{formatIntCell(c.previousSh)}</span>
                                        <span className="text-slate-400 mx-1">→</span>
                                        <span className="text-emerald-800 font-medium">{formatIntCell(c.newSh)}</span>
                                      </td>
                                      <td className="px-2.5 py-1.5 font-mono tabular-nums text-right whitespace-nowrap">
                                        <span className="text-slate-400">{formatIntCell(c.previousDoses)}</span>
                                        <span className="text-slate-400 mx-1">→</span>
                                        <span className="text-emerald-800 font-medium">{formatIntCell(c.newDoses)}</span>
                                      </td>
                                      <td className="px-2.5 py-1.5 font-mono tabular-nums text-right whitespace-nowrap">
                                        <span className="text-slate-400">{formatIntCell(c.previousL)}</span>
                                        <span className="text-slate-400 mx-1">→</span>
                                        <span className="text-emerald-800 font-medium">{formatIntCell(c.newL)}</span>
                                      </td>
                                      <td className="px-2.5 py-1.5 font-mono tabular-nums text-center whitespace-nowrap">
                                        <span className="text-slate-400">{formatDateCell(c.previousDataRealizadoPa)}</span>
                                        <span className="text-slate-400 mx-1">→</span>
                                        <span className={c.newDataRealizadoPa !== c.previousDataRealizadoPa ? 'text-emerald-800 font-medium' : 'text-slate-600'}>
                                          {formatDateCell(c.newDataRealizadoPa)}
                                        </span>
                                      </td>
                                      <td className="px-2.5 py-1.5 text-[11px] whitespace-nowrap">
                                        {c.newStatusPa && c.newStatusPa !== (c.previousStatusPa ?? '') ? (
                                          <span className="text-emerald-800 font-medium">
                                            {c.previousStatusPa || '—'} → {c.newStatusPa}
                                          </span>
                                        ) : (
                                          <span className="text-slate-500">
                                            {c.newStatusPa || c.previousStatusPa || '—'}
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
                {preview.summary.validatedCount > 0
                  ? `${preview.summary.validatedCount} ordem(ns) validada(s) pronta(s) para atualizar volumes PA, Data realizado (PA) e Status PA ("Finalizado" quando > 0).`
                  : 'Nenhuma ordem validada com diferença para atualização.'}
              </span>
            ) : (
              <span>Somente registros validados são atualizados; divergências e ordens não localizadas permanecem intactas.</span>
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
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 disabled:cursor-not-allowed rounded transition-colors cursor-pointer whitespace-nowrap"
              >
                {committing ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Atualizando...
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {readyOps.length > 0
                      ? `Confirmar atualização PA (${readyOps.length})`
                      : 'Confirmar atualização PA'}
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
