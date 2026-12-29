import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  Download,
  FileSpreadsheet,
  GitFork,
  Upload,
  X,
} from 'lucide-react';
import {
  PLAN_COLUMNS,
  PLAN_COLUMN_MAP,
  type ImportOptions,
  type ImportPreviewSummary,
  type MatchKeyStrategy,
  type PlanFieldKey,
  type PlanRow,
  type PlanRowFields,
  type ProductCatalogEntry,
} from '../types/plan';
import { exportTemplateExcel, parseExcelFile } from '../utils/excelIO';
import {
  buildImportPreview,
  mapMatrixToIncomingRows,
  normalizeDateToIso,
  parseDelimitedMatrix,
  resolveColumnKeyFromHeader,
} from '../utils/planLogic';
import { reportAppError } from '../services/errorMonitor';

interface ImportPasteModalProps {
  existingRows: PlanRow[];
  products: ProductCatalogEntry[];
  initialMode?: 'excel' | 'paste';
  onApplyImport: (summary: ImportPreviewSummary) => Promise<void>;
  onClose: () => void;
}

const MATCH_STRATEGIES: { value: MatchKeyStrategy; label: string; hint: string }[] = [
  {
    value: 'ordemPi_skuPi_skuPa',
    label: 'Ordem (PI) + SKU PI + SKU PA',
    hint: 'Recomendado para suportar ordens mistas sem criar duplicidades.',
  },
  {
    value: 'ordemPi_lotePi',
    label: 'Ordem (PI) + Lote (PI)',
    hint: 'Atualiza registros quando Ordem e Lote PI coincidirem.',
  },
  {
    value: 'ordemPa_lotePa',
    label: 'Ordem (PA) + Lote (PA)',
    hint: 'Ideal para atualizar dados de conclusão e liberação de PA.',
  },
  {
    value: 'ordemPi_only',
    label: 'Ordem (PI)',
    hint: 'Use apenas quando cada Ordem PI tiver uma única linha.',
  },
  {
    value: 'always_new',
    label: 'Sempre criar novas linhas',
    hint: 'Ignora correspondência e adiciona tudo ao final da planilha.',
  },
];

export function ImportPasteModal({
  existingRows,
  products,
  initialMode = 'excel',
  onApplyImport,
  onClose,
}: ImportPasteModalProps) {
  const [mode, setMode] = useState<'excel' | 'paste'>(initialMode);
  const [incomingRows, setIncomingRows] = useState<Partial<PlanRowFields>[]>([]);
  const [actionOverrides, setActionOverrides] = useState<Record<number, 'create' | 'update' | 'skip'>>({});
  const [matchedLabels, setMatchedLabels] = useState<string[]>([]);
  const [unmatchedLabels, setUnmatchedLabels] = useState<string[]>([]);
  const [sourceInfo, setSourceInfo] = useState<string>('');
  const [pasteText, setPasteText] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [completedSummary, setCompletedSummary] = useState<ImportPreviewSummary | null>(null);
  const [options, setOptions] = useState<ImportOptions>({
    matchStrategy: 'ordemPi_skuPi_skuPa',
    overwriteWithBlanks: false,
  });
  const fileInputRef = useRef<HTMLInputElement>(null);

  const preview = useMemo<ImportPreviewSummary | null>(() => {
    if (incomingRows.length === 0) return null;
    return buildImportPreview(incomingRows, existingRows, options, products, actionOverrides);
  }, [incomingRows, existingRows, options, products, actionOverrides]);

  async function handleFileSelected(file: File | undefined) {
    if (!file) return;
    setErrorMsg('');
    setActionOverrides({});
    try {
      const parsed = await parseExcelFile(file);
      setIncomingRows(parsed.rows);
      setMatchedLabels(parsed.matchedHeaderLabels);
      setUnmatchedLabels(parsed.unmatchedHeaders);
      const unmatchedNote =
        parsed.unmatchedHeaders.length > 0
          ? ` · ${parsed.unmatchedHeaders.length} coluna(s) ignorada(s)`
          : '';
      setSourceInfo(
        `${file.name} (aba "${parsed.sheetName}") · ${parsed.rows.length} linha(s) lida(s) · ${parsed.matchedColumns} de ${PLAN_COLUMNS.length} coluna(s) reconhecida(s)${unmatchedNote}`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao ler o arquivo Excel.';
      setErrorMsg(msg);
      setIncomingRows([]);
      setMatchedLabels([]);
      setUnmatchedLabels([]);
      setSourceInfo('');
      reportAppError({
        error: err,
        categoryHint: 'excel_import_error',
        operation: 'Ler arquivo Excel para importação',
        description: msg,
        location: 'Importação Excel (ImportPasteModal)',
        componentOrFunction: 'handleFileSelected',
        extraInfo: { arquivo: file.name },
      });
    }
  }

  function handleParsePaste(raw: string) {
    setPasteText(raw);
    setErrorMsg('');
    setActionOverrides({});
    if (!raw.trim()) {
      setIncomingRows([]);
      setMatchedLabels([]);
      setUnmatchedLabels([]);
      setSourceInfo('');
      return;
    }
    try {
      const delimiter = raw.includes('\t') ? '\t' : raw.includes(';') ? ';' : '\t';
      const matrix = parseDelimitedMatrix(raw, delimiter);
      const mapped = mapMatrixToIncomingRows(matrix, 0);
      setIncomingRows(mapped.rows);
      if (mapped.detectedHeader && matrix[0]) {
        const recognized: string[] = [];
        const ignored: string[] = [];
        for (const h of matrix[0]) {
          const key = resolveColumnKeyFromHeader(h);
          if (key) {
            recognized.push(PLAN_COLUMN_MAP[key].label);
          } else if (h.trim()) {
            ignored.push(h.trim());
          }
        }
        setMatchedLabels(recognized);
        setUnmatchedLabels(ignored);
      } else {
        const maxCols = Math.min(PLAN_COLUMNS.length, matrix[0]?.length ?? 0);
        setMatchedLabels(PLAN_COLUMNS.slice(0, maxCols).map((c) => c.label));
        setUnmatchedLabels([]);
      }
      setSourceInfo(
        `${mapped.rows.length} linha(s) detectada(s) · ${
          mapped.detectedHeader ? 'cabeçalho identificado automaticamente' : 'mapeado pela sequência das 37 colunas'
        }`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao interpretar os dados colados do Excel.';
      setErrorMsg(msg);
      setIncomingRows([]);
      setMatchedLabels([]);
      setUnmatchedLabels([]);
      setSourceInfo('');
      reportAppError({
        error: err,
        categoryHint: 'excel_import_error',
        operation: 'Interpretar dados colados do Excel (TSV)',
        description: msg,
        location: 'Importação Excel — Colar TSV (ImportPasteModal)',
        componentOrFunction: 'handleParsePaste',
      });
    }
  }

  function handleEditPreviewCell(sourceRowIndex: number, key: PlanFieldKey, value: string) {
    setIncomingRows((prev) =>
      prev.map((row, idx) => (idx === sourceRowIndex ? { ...row, [key]: value } : row)),
    );
  }

  async function handleConfirm() {
    if (!preview || (preview.toCreate === 0 && preview.toUpdate === 0)) return;
    setSubmitting(true);
    setErrorMsg('');
    try {
      await onApplyImport(preview);
      setCompletedSummary(preview);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Falha ao aplicar importação.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Importar Excel ou colar múltiplas linhas"
    >
      <div className="w-full max-w-5xl max-h-[90vh] flex flex-col bg-white border border-slate-300 rounded-md shadow-xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 bg-slate-50 shrink-0">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 font-display">
              {completedSummary ? 'Resumo da importação' : 'Importar Excel ou colar múltiplas linhas'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {completedSummary
                ? 'Operação concluída preservando zeros à esquerda, ordens mistas e valores existentes.'
                : 'Preserva zeros à esquerda, suporta importação parcial e diferencia ordens mistas de duplicidades.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar importação"
            className="p-1 text-slate-500 hover:text-slate-900 rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {completedSummary ? (
          <>
            <div className="p-6 space-y-4">
              <div className="flex items-start gap-3 p-4 bg-emerald-50 border border-emerald-200 rounded-md">
                <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                <div className="text-sm text-emerald-950">
                  <p className="font-semibold">Importação aplicada com sucesso</p>
                  <p className="text-xs text-emerald-800 mt-1">
                    Todos os registros foram gravados mantendo as 37 colunas oficiais e o identificador único interno de cada linha.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="p-3 border border-slate-200 rounded bg-white">
                  <span className="block text-slate-500">Novas linhas</span>
                  <span className="text-lg font-semibold font-mono tabular-nums text-emerald-700">
                    {completedSummary.toCreate}
                  </span>
                </div>
                <div className="p-3 border border-slate-200 rounded bg-white">
                  <span className="block text-slate-500">Atualizadas</span>
                  <span className="text-lg font-semibold font-mono tabular-nums text-blue-700">
                    {completedSummary.toUpdate}
                  </span>
                </div>
                <div className="p-3 border border-slate-200 rounded bg-white">
                  <span className="block text-slate-500">Ignoradas</span>
                  <span className="text-lg font-semibold font-mono tabular-nums text-slate-600">
                    {completedSummary.toSkip}
                  </span>
                </div>
                <div className="p-3 border border-slate-200 rounded bg-white">
                  <span className="block text-slate-500">Ordens mistas</span>
                  <span className="text-lg font-semibold font-mono tabular-nums text-slate-900">
                    {completedSummary.mixedOrderCount}
                  </span>
                </div>
              </div>

              {(completedSummary.duplicateCount > 0 || completedSummary.warningCount > 0) && (
                <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded px-3 py-2">
                  {completedSummary.duplicateCount > 0 && (
                    <span>{completedSummary.duplicateCount} possível(is) duplicidade(s) no arquivo sinalizada(s). </span>
                  )}
                  {completedSummary.warningCount > 0 && (
                    <span>{completedSummary.warningCount} linha(s) com alerta de validação para revisão manual na tabela.</span>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-slate-200 bg-slate-50 shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded transition-colors cursor-pointer"
              >
                Fechar e voltar ao plano
              </button>
            </div>
          </>
        ) : (
          <>
            {/* Mode Tabs */}
            <div className="flex items-center justify-between gap-4 px-5 py-2.5 border-b border-slate-200 bg-white shrink-0">
              <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                <button
                  type="button"
                  onClick={() => {
                    setMode('excel');
                    setErrorMsg('');
                  }}
                  className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                    mode === 'excel' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Arquivo Excel (.xlsx / .csv)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('paste');
                    setErrorMsg('');
                  }}
                  className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                    mode === 'paste' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  Colar do Excel (TSV)
                </button>
              </div>

              <button
                type="button"
                onClick={() => exportTemplateExcel()}
                className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded transition-colors cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Baixar modelo 37 colunas
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {mode === 'excel' ? (
                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    void handleFileSelected(e.dataTransfer.files?.[0]);
                  }}
                  className="border border-dashed border-slate-300 bg-slate-50/70 rounded-md p-6 text-center"
                >
                  <Upload className="w-6 h-6 text-slate-400 mx-auto mb-2" />
                  <p className="text-sm font-medium text-slate-800">
                    Arraste seu arquivo Excel aqui ou selecione do computador
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    Suporta .xlsx, .xls e .csv com as 37 colunas (ou planilhas anteriores de 36 colunas com cabeçalho).
                  </p>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={(e) => void handleFileSelected(e.target.files?.[0])}
                    className="sr-only"
                    aria-label="Selecionar arquivo Excel"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="mt-3 px-4 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded transition-colors cursor-pointer"
                  >
                    Selecionar arquivo
                  </button>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <label htmlFor="bulk-paste-textarea" className="block text-xs font-medium text-slate-700">
                    Cole aqui as células copiadas diretamente do Excel (com ou sem linha de cabeçalho)
                  </label>
                  <textarea
                    id="bulk-paste-textarea"
                    rows={5}
                    value={pasteText}
                    onChange={(e) => handleParsePaste(e.target.value)}
                    placeholder={'SKU PI\tBiorreator\tProduto\t...\n2000269\tBIO-11 (5000L)\tMASTERFIX L PREMIER (2000 ML)\t...'}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
                  />
                  <p className="text-[11px] text-slate-500">
                    Se a primeira linha tiver os nomes das colunas, ela será mapeada automaticamente. Caso contrário, as colunas seguirão a ordem 1 a 36.
                  </p>
                </div>
              )}

              {sourceInfo && (
                <div className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded px-3 py-2 space-y-1">
                  <div className="font-medium text-slate-800">{sourceInfo}</div>
                  {matchedLabels.length > 0 && (
                    <div className="text-[11px] text-slate-600">
                      <span className="font-medium text-slate-700">Colunas reconhecidas:</span>{' '}
                      {matchedLabels.join(', ')}
                    </div>
                  )}
                  {unmatchedLabels.length > 0 && (
                    <div className="text-[11px] text-amber-800">
                      <span className="font-medium">Colunas ignoradas:</span> {unmatchedLabels.join(', ')}
                    </div>
                  )}
                </div>
              )}

              {errorMsg && (
                <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2">
                  {errorMsg}
                </div>
              )}

              {/* Regra de atualização sem duplicidades */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-200">
                <div>
                  <label htmlFor="match-strategy" className="block text-xs font-medium text-slate-700 mb-1">
                    Chave para atualizar registros existentes (evitar duplicidade)
                  </label>
                  <select
                    id="match-strategy"
                    value={options.matchStrategy}
                    onChange={(e) => {
                      setActionOverrides({});
                      setOptions((prev) => ({
                        ...prev,
                        matchStrategy: e.target.value as MatchKeyStrategy,
                      }));
                    }}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
                  >
                    {MATCH_STRATEGIES.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-[11px] text-slate-500">
                    {MATCH_STRATEGIES.find((s) => s.value === options.matchStrategy)?.hint}
                  </p>
                </div>

                <div className="flex items-start pt-5">
                  <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={options.overwriteWithBlanks}
                      onChange={(e) =>
                        setOptions((prev) => ({
                          ...prev,
                          overwriteWithBlanks: e.target.checked,
                        }))
                      }
                      className="mt-0.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                    />
                    <span>
                      Permitir sobrescrever campos já preenchidos com células vazias do arquivo importado
                      <span className="block text-[11px] text-slate-500 mt-0.5">
                        Desmarcado por padrão para proteger dados existentes e valores manuais.
                      </span>
                    </span>
                  </label>
                </div>
              </div>

              {/* Pré-visualização editável */}
              {preview && (
                <div className="border border-slate-200 rounded overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-50 border-b border-slate-200 text-xs">
                    <span className="font-semibold text-slate-800">
                      Pré-visualização (editável antes de confirmar)
                    </span>
                    <div className="flex flex-wrap items-center gap-2.5 tabular-nums text-slate-600">
                      <span className="text-emerald-700 font-medium">{preview.toCreate} criar</span>
                      <span aria-hidden="true">·</span>
                      <span className="text-blue-700 font-medium">{preview.toUpdate} atualizar</span>
                      <span aria-hidden="true">·</span>
                      <span className="text-slate-500">{preview.toSkip} ignorar</span>
                      {preview.mixedOrderCount > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 text-blue-800 font-medium">
                            <GitFork className="w-3 h-3" />
                            {preview.mixedOrderCount} ordem mista
                          </span>
                        </>
                      )}
                      {preview.duplicateCount > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 text-amber-800 font-medium">
                            <AlertTriangle className="w-3 h-3" />
                            {preview.duplicateCount} duplicidade(s)
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="max-h-64 overflow-auto">
                    <table className="w-full text-left border-collapse text-xs min-w-[820px]">
                      <thead className="bg-slate-100 sticky top-0 border-b border-slate-200 z-10">
                        <tr>
                          <th className="px-2 py-1.5 font-medium text-slate-600 w-32">Ação</th>
                          <th className="px-2 py-1.5 font-medium text-slate-600 w-24">Ordem (PI)</th>
                          <th className="px-2 py-1.5 font-medium text-slate-600 w-20">Lote (PI)</th>
                          <th className="px-2 py-1.5 font-medium text-slate-600 w-44">Produto</th>
                          <th className="px-2 py-1.5 font-medium text-slate-600 w-24">SKU PA</th>
                          <th className="px-2 py-1.5 font-medium text-slate-600 w-28">Envase (PI)</th>
                          <th className="px-2 py-1.5 font-medium text-slate-600">Diagnóstico</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {preview.items.slice(0, 100).map((item) => {
                          const hasWarning = (item.validationWarnings?.length ?? 0) > 0;
                          const dateValue =
                            normalizeDateToIso(item.merged.dataEnvasePi) || item.merged.dataEnvasePi;
                          return (
                            <tr
                              key={item.sourceRowIndex}
                              className={hasWarning ? 'bg-amber-50/40' : 'hover:bg-slate-50'}
                            >
                              <td className="p-1">
                                <select
                                  aria-label={`Ação da linha ${item.sourceRowIndex + 1}`}
                                  value={item.action}
                                  onChange={(e) => {
                                    const nextAction = e.target.value as 'create' | 'update' | 'skip';
                                    setActionOverrides((prev) => ({
                                      ...prev,
                                      [item.sourceRowIndex]: nextAction,
                                    }));
                                  }}
                                  className={`w-full px-1.5 py-1 text-[11px] font-medium border border-slate-200 rounded focus:outline-none focus:border-blue-600 ${
                                    item.action === 'create'
                                      ? 'text-emerald-800 bg-emerald-50/70'
                                      : item.action === 'update'
                                        ? 'text-blue-800 bg-blue-50/70'
                                        : 'text-slate-600 bg-white'
                                  }`}
                                >
                                  <option value="create">Criar nova</option>
                                  {item.existingRowId && (
                                    <option value="update">Atualizar</option>
                                  )}
                                  <option value="skip">Ignorar</option>
                                </select>
                              </td>
                              <td className="p-1">
                                <input
                                  type="text"
                                  aria-label={`Ordem PI prévia ${item.sourceRowIndex + 1}`}
                                  value={item.incoming.ordemPi ?? item.merged.ordemPi}
                                  onChange={(e) =>
                                    handleEditPreviewCell(item.sourceRowIndex, 'ordemPi', e.target.value)
                                  }
                                  className="w-full px-1.5 py-1 text-xs font-mono border border-transparent hover:border-slate-300 focus:border-blue-600 bg-transparent focus:bg-white rounded focus:outline-none"
                                />
                              </td>
                              <td className="p-1">
                                <input
                                  type="text"
                                  aria-label={`Lote PI prévia ${item.sourceRowIndex + 1}`}
                                  value={item.incoming.lotePi ?? item.merged.lotePi}
                                  onChange={(e) =>
                                    handleEditPreviewCell(item.sourceRowIndex, 'lotePi', e.target.value)
                                  }
                                  className="w-full px-1.5 py-1 text-xs font-mono border border-transparent hover:border-slate-300 focus:border-blue-600 bg-transparent focus:bg-white rounded focus:outline-none"
                                />
                              </td>
                              <td className="p-1">
                                <input
                                  type="text"
                                  aria-label={`Produto prévia ${item.sourceRowIndex + 1}`}
                                  value={item.incoming.produto ?? item.merged.produto}
                                  onChange={(e) =>
                                    handleEditPreviewCell(item.sourceRowIndex, 'produto', e.target.value)
                                  }
                                  className="w-full px-1.5 py-1 text-xs border border-transparent hover:border-slate-300 focus:border-blue-600 bg-transparent focus:bg-white rounded focus:outline-none"
                                />
                              </td>
                              <td className="p-1">
                                <input
                                  type="text"
                                  aria-label={`SKU PA prévia ${item.sourceRowIndex + 1}`}
                                  value={item.incoming.skuPa ?? item.merged.skuPa}
                                  onChange={(e) =>
                                    handleEditPreviewCell(item.sourceRowIndex, 'skuPa', e.target.value)
                                  }
                                  className="w-full px-1.5 py-1 text-xs font-mono border border-transparent hover:border-slate-300 focus:border-blue-600 bg-transparent focus:bg-white rounded focus:outline-none"
                                />
                              </td>
                              <td className="p-1">
                                <input
                                  type="text"
                                  aria-label={`Data envase prévia ${item.sourceRowIndex + 1}`}
                                  value={item.incoming.dataEnvasePi ?? dateValue}
                                  onChange={(e) =>
                                    handleEditPreviewCell(item.sourceRowIndex, 'dataEnvasePi', e.target.value)
                                  }
                                  className="w-full px-1.5 py-1 text-xs font-mono border border-transparent hover:border-slate-300 focus:border-blue-600 bg-transparent focus:bg-white rounded focus:outline-none"
                                />
                              </td>
                              <td className="px-2 py-1.5 text-[11px] text-slate-600 space-y-0.5">
                                {item.isMixedOrder && (
                                  <div className="inline-flex items-center gap-1 text-blue-700 font-medium mr-2">
                                    <GitFork className="w-3 h-3" />
                                    Ordem mista
                                  </div>
                                )}
                                {hasWarning ? (
                                  <div className="text-amber-800 inline-flex items-center gap-1">
                                    <AlertTriangle className="w-3 h-3 shrink-0" />
                                    {item.validationWarnings!.join(' · ')}
                                  </div>
                                ) : item.action === 'create' ? (
                                  <span>{item.changedFields.length} de {PLAN_COLUMNS.length} coluna(s)</span>
                                ) : item.action === 'update' ? (
                                  <span>
                                    {item.changedFields
                                      .slice(0, 4)
                                      .map((k) => PLAN_COLUMN_MAP[k].label)
                                      .join(', ') +
                                      (item.changedFields.length > 4 ? ` (+${item.changedFields.length - 4})` : '')}
                                  </span>
                                ) : (
                                  <span className="text-slate-400">Sem alteração</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {preview.items.length > 100 && (
                      <div className="px-3 py-2 text-[11px] text-slate-500 bg-slate-50 border-t border-slate-200">
                        Mostrando 100 de {preview.items.length} linhas na pré-visualização. Todas serão processadas ao confirmar.
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-slate-200 bg-slate-50 shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-200 rounded transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={!preview || (preview.toCreate === 0 && preview.toUpdate === 0) || submitting}
                onClick={() => void handleConfirm()}
                className="px-4 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded transition-colors cursor-pointer"
              >
                {submitting
                  ? 'Aplicando...'
                  : preview
                    ? `Aplicar (${preview.toCreate} nova(s) · ${preview.toUpdate} atualizada(s))`
                    : 'Aplicar importação'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
