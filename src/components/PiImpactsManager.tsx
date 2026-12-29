import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Check,
  FlaskConical,
  Info,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  TIPO_PERDA_OPTIONS,
  type PlanFieldKey,
  type PlanRow,
  type ProductCatalogEntry,
} from '../types/plan';
import {
  BIOREACTOR_OPTION_GROUPS,
  BIORREATOR_ALL_16_OPTIONS,
  SOLUCAO_SACAROSE_LABEL,
  formatInputDecimalValue,
  generatePiImpactId,
  getBioreactorDef,
  getSuggestedImpactVolumeLiters,
  hasPlanRowPiImpact,
  parseImpactDecimalLiters,
  parseImpactOptionalDoses,
  resolvePiImpactScaleTag,
  validatePiImpactDraft,
  type PiImpactRecord,
  type PiImpactStatus,
} from '../utils/piImpactLogic';
import {
  formatPtBrLiters,
  formatPtBrNumber,
  getTodayIsoLocal,
  normalizeTextNoAccents,
} from '../utils/productionDashboardLogic';

interface PiImpactsManagerProps {
  piImpacts: PiImpactRecord[];
  planRows: PlanRow[];
  products: ProductCatalogEntry[];
  readOnly: boolean;
  canCreate: boolean;
  canDelete: boolean;
  saving?: boolean;
  onCreateImpact: (record: PiImpactRecord) => Promise<void>;
  onUpdateImpact: (record: PiImpactRecord) => Promise<void>;
  onDeleteImpact: (impactId: string) => Promise<void>;
  onUpdatePlanCell: (rowId: string, key: PlanFieldKey, value: string) => void;
}

type SourceFilter = 'all' | 'standalone' | 'plan';

interface StandaloneRowEditorProps {
  record: PiImpactRecord;
  productOptions: string[];
  readOnly: boolean;
  canDelete: boolean;
  onUpdate: (next: PiImpactRecord) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

function StandaloneImpactRow({
  record,
  productOptions,
  readOnly,
  canDelete,
  onUpdate,
  onDelete,
}: StandaloneRowEditorProps) {
  const [litersDraft, setLitersDraft] = useState(() => formatInputDecimalValue(record.volumeLitros));
  const [dosesDraft, setDosesDraft] = useState(() =>
    record.volumeDoses > 0 ? String(record.volumeDoses) : '',
  );
  const [loteDraft, setLoteDraft] = useState(record.lotePi);
  const [commentsDraft, setCommentsDraft] = useState(record.comentarios);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Keep controlled drafts synced when remote snapshot updates the record
  const [prevKey, setPrevKey] = useState(
    `${record.volumeLitros}|${record.volumeDoses}|${record.lotePi}|${record.comentarios}`,
  );
  const currentKey = `${record.volumeLitros}|${record.volumeDoses}|${record.lotePi}|${record.comentarios}`;
  if (currentKey !== prevKey) {
    setPrevKey(currentKey);
    setLitersDraft(formatInputDecimalValue(record.volumeLitros));
    setDosesDraft(record.volumeDoses > 0 ? String(record.volumeDoses) : '');
    setLoteDraft(record.lotePi);
    setCommentsDraft(record.comentarios);
  }

  const scaleTag = resolvePiImpactScaleTag({
    biorreator: record.biorreator,
    produto: record.produto,
    volumeLitros: record.volumeLitros,
    volumeDoses: record.volumeDoses,
  });

  const handleBioreactorChange = (nextBio: string) => {
    const prevSuggested = getSuggestedImpactVolumeLiters(record.biorreator, record.produto);
    const nextDef = getBioreactorDef(nextBio);
    const nextProduto =
      nextDef?.isSucroseTank && !record.produto ? SOLUCAO_SACAROSE_LABEL : record.produto;
    const nextSuggested = getSuggestedImpactVolumeLiters(nextBio, nextProduto);
    const shouldAutoUpdateLiters =
      nextSuggested !== null &&
      (record.volumeLitros <= 0 ||
        (prevSuggested !== null && Math.abs(record.volumeLitros - prevSuggested) < 0.01));

    const updated: PiImpactRecord = {
      ...record,
      biorreator: nextBio,
      produto: nextProduto,
      volumeLitros: shouldAutoUpdateLiters && nextSuggested !== null ? nextSuggested : record.volumeLitros,
    };
    if (shouldAutoUpdateLiters && nextSuggested !== null) {
      setLitersDraft(formatInputDecimalValue(nextSuggested));
    }
    void onUpdate(updated);
  };

  const handleProductChange = (nextProduto: string) => {
    const prevSuggested = getSuggestedImpactVolumeLiters(record.biorreator, record.produto);
    const nextSuggested = getSuggestedImpactVolumeLiters(record.biorreator, nextProduto);
    const shouldAutoUpdateLiters =
      nextSuggested !== null &&
      (record.volumeLitros <= 0 ||
        (prevSuggested !== null && Math.abs(record.volumeLitros - prevSuggested) < 0.01));

    const updated: PiImpactRecord = {
      ...record,
      produto: nextProduto,
      associatedProduct: nextProduto === SOLUCAO_SACAROSE_LABEL ? record.associatedProduct : '',
      volumeLitros: shouldAutoUpdateLiters && nextSuggested !== null ? nextSuggested : record.volumeLitros,
    };
    if (shouldAutoUpdateLiters && nextSuggested !== null) {
      setLitersDraft(formatInputDecimalValue(nextSuggested));
    }
    void onUpdate(updated);
  };

  const commitLiters = () => {
    const parsed = parseImpactDecimalLiters(litersDraft);
    if (parsed === null || parsed <= 0) {
      setLitersDraft(formatInputDecimalValue(record.volumeLitros));
      return;
    }
    if (Math.abs(parsed - record.volumeLitros) < 0.005) return;
    void onUpdate({ ...record, volumeLitros: parsed });
  };

  const commitDoses = () => {
    const parsed = parseImpactOptionalDoses(dosesDraft);
    if (parsed === record.volumeDoses) return;
    void onUpdate({ ...record, volumeDoses: parsed });
  };

  const commitLote = () => {
    const trimmed = loteDraft.trim();
    if (trimmed === record.lotePi) return;
    void onUpdate({ ...record, lotePi: trimmed });
  };

  const commitComments = () => {
    const trimmed = commentsDraft.trim();
    if (trimmed === record.comentarios) return;
    void onUpdate({ ...record, comentarios: trimmed });
  };

  const allProductOptions = useMemo(() => {
    const set = new Set<string>([SOLUCAO_SACAROSE_LABEL, ...productOptions]);
    if (record.produto) set.add(record.produto);
    return Array.from(set);
  }, [productOptions, record.produto]);

  const lossOptions = useMemo(() => {
    const set = new Set<string>(TIPO_PERDA_OPTIONS);
    if (record.tipoPerda) set.add(record.tipoPerda);
    return Array.from(set);
  }, [record.tipoPerda]);

  return (
    <tr
      className="hover:bg-slate-50/80 transition-colors align-middle"
      data-testid={`pi-impact-row-${record.id}`}
    >
      {/* Data */}
      <td className="px-2.5 py-2 whitespace-nowrap">
        <input
          type="date"
          aria-label="Data do impacto"
          disabled={readOnly}
          value={record.dateIso}
          onChange={(e) => {
            if (e.target.value) {
              void onUpdate({ ...record, dateIso: e.target.value });
            }
          }}
          className="h-7 px-1.5 text-xs bg-white border border-slate-200 rounded text-slate-800 focus:outline-none focus:border-blue-500 disabled:bg-slate-50 disabled:text-slate-500 tabular-nums"
        />
      </td>

      {/* Biorreator / Escala impactada */}
      <td className="px-2.5 py-2 min-w-[175px]">
        <div className="flex flex-col gap-1">
          <select
            aria-label="Biorreator / Escala impactada"
            disabled={readOnly}
            value={BIORREATOR_ALL_16_OPTIONS.includes(record.biorreator) ? record.biorreator : ''}
            onChange={(e) => handleBioreactorChange(e.target.value)}
            className="h-7 px-2 text-xs font-semibold bg-white border border-slate-300 rounded text-slate-900 focus:outline-none focus:border-blue-500 disabled:bg-slate-50 disabled:text-slate-600"
          >
            {!BIORREATOR_ALL_16_OPTIONS.includes(record.biorreator) && (
              <option value="">Selecionar biorreator...</option>
            )}
            {BIOREACTOR_OPTION_GROUPS.map((grp) => (
              <optgroup key={grp.scale} label={grp.label}>
                {grp.options.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.value}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          {scaleTag && (
            <span
              className={`inline-flex items-center w-fit text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                scaleTag === 'Sacarose'
                  ? 'bg-amber-50 text-amber-800 border border-amber-200'
                  : 'bg-sky-50 text-sky-800 border border-sky-200'
              }`}
            >
              {scaleTag}
            </span>
          )}
        </div>
      </td>

      {/* Produto / Material */}
      <td className="px-2.5 py-2 min-w-[205px]">
        <div className="flex flex-col gap-1">
          <select
            aria-label="Produto ou material"
            disabled={readOnly}
            value={record.produto}
            onChange={(e) => handleProductChange(e.target.value)}
            className="h-7 px-2 text-xs bg-white border border-slate-200 rounded text-slate-900 focus:outline-none focus:border-blue-500 disabled:bg-slate-50 disabled:text-slate-600 max-w-[230px]"
          >
            {allProductOptions.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          {record.produto === SOLUCAO_SACAROSE_LABEL && (
            <select
              aria-label="Produto associado (opcional)"
              disabled={readOnly}
              value={record.associatedProduct}
              onChange={(e) => void onUpdate({ ...record, associatedProduct: e.target.value })}
              className="h-6 px-1.5 text-[11px] bg-amber-50/50 border border-amber-200/80 rounded text-slate-700 focus:outline-none focus:border-amber-400 disabled:opacity-70 max-w-[230px]"
            >
              <option value="">Produto associado (opcional)</option>
              {productOptions.map((p) => (
                <option key={p} value={p}>
                  Assoc.: {p}
                </option>
              ))}
            </select>
          )}
        </div>
      </td>

      {/* Volume (L) */}
      <td className="px-2.5 py-2 whitespace-nowrap text-right">
        <div className="inline-flex flex-col items-end">
          <input
            type="number"
            step="0.1"
            min="0"
            aria-label="Volume em Litros"
            disabled={readOnly}
            value={litersDraft}
            onChange={(e) => setLitersDraft(e.target.value)}
            onBlur={commitLiters}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.currentTarget.blur();
              }
            }}
            className="w-24 h-7 px-2 text-xs font-semibold text-right bg-white border border-slate-300 rounded text-slate-900 focus:outline-none focus:border-blue-500 disabled:bg-slate-50 tabular-nums"
          />
          <span className="text-[10px] text-slate-500 mt-0.5 tabular-nums">
            {formatPtBrLiters(record.volumeLitros)}
          </span>
        </div>
      </td>

      {/* Volume (Doses) */}
      <td className="px-2.5 py-2 whitespace-nowrap text-right">
        {readOnly ? (
          <span className="text-xs font-medium text-slate-600 tabular-nums">
            {record.volumeDoses > 0 ? formatPtBrNumber(record.volumeDoses) : '—'}
          </span>
        ) : (
          <input
            type="number"
            step="1"
            min="0"
            aria-label="Volume em Doses (opcional)"
            placeholder="—"
            value={dosesDraft}
            onChange={(e) => setDosesDraft(e.target.value)}
            onBlur={commitDoses}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.currentTarget.blur();
              }
            }}
            className="w-24 h-7 px-2 text-xs text-right bg-white border border-slate-200 rounded text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 tabular-nums"
          />
        )}
      </td>

      {/* Tipo de perda */}
      <td className="px-2.5 py-2 min-w-[165px]">
        <select
          aria-label="Tipo de perda"
          disabled={readOnly}
          value={record.tipoPerda}
          onChange={(e) => void onUpdate({ ...record, tipoPerda: e.target.value })}
          className="h-7 w-full px-2 text-xs bg-white border border-slate-200 rounded text-slate-800 focus:outline-none focus:border-blue-500 disabled:bg-slate-50"
        >
          {lossOptions.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      </td>

      {/* Status */}
      <td className="px-2.5 py-2 whitespace-nowrap">
        <select
          aria-label="Status do impacto"
          disabled={readOnly}
          value={record.status}
          onChange={(e) =>
            void onUpdate({
              ...record,
              status: e.target.value === 'Reprovado' ? 'Reprovado' : 'Impactado',
            })
          }
          className={`h-7 px-2 text-xs font-semibold rounded border focus:outline-none ${
            record.status === 'Reprovado'
              ? 'bg-rose-50 text-rose-700 border-rose-200'
              : 'bg-violet-50 text-violet-700 border-violet-200'
          }`}
        >
          <option value="Impactado">Impactado</option>
          <option value="Reprovado">Reprovado</option>
        </select>
      </td>

      {/* Lote PI */}
      <td className="px-2.5 py-2 whitespace-nowrap">
        <input
          type="text"
          aria-label="Lote PI (opcional)"
          placeholder="—"
          disabled={readOnly}
          value={loteDraft}
          onChange={(e) => setLoteDraft(e.target.value)}
          onBlur={commitLote}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
          className="w-28 h-7 px-2 text-xs bg-white border border-slate-200 rounded text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 disabled:bg-slate-50"
        />
      </td>

      {/* Comentários */}
      <td className="px-2.5 py-2 min-w-[180px]">
        <input
          type="text"
          aria-label="Comentários"
          placeholder="Observações..."
          disabled={readOnly}
          value={commentsDraft}
          onChange={(e) => setCommentsDraft(e.target.value)}
          onBlur={commitComments}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
          className="w-full h-7 px-2 text-xs bg-white border border-slate-200 rounded text-slate-700 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 disabled:bg-slate-50"
        />
      </td>

      {/* Origem */}
      <td className="px-2.5 py-2 whitespace-nowrap">
        <span className="inline-flex items-center px-2 py-0.5 text-[10.5px] font-semibold rounded bg-violet-50 text-violet-800 border border-violet-200">
          Base Impactos PI
        </span>
      </td>

      {/* Ações */}
      <td className="px-2.5 py-2 whitespace-nowrap text-right">
        {canDelete && !readOnly ? (
          confirmDelete ? (
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={() => void onDelete(record.id)}
                title="Confirmar exclusão"
                className="p-1 text-white bg-rose-600 hover:bg-rose-700 rounded cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                title="Cancelar"
                className="p-1 text-slate-600 bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              title="Excluir registro de impacto"
              className="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )
        ) : (
          <span className="text-[11px] text-slate-400">—</span>
        )}
      </td>
    </tr>
  );
}

interface PlanImpactRowProps {
  row: PlanRow;
  readOnly: boolean;
  onUpdatePlanCell: (rowId: string, key: PlanFieldKey, value: string) => void;
}

function PlanLinkedImpactRow({ row, readOnly, onUpdatePlanCell }: PlanImpactRowProps) {
  const litersVal = parseImpactDecimalLiters(row.perdaPiLitros) ?? 0;
  const dosesVal = parseImpactOptionalDoses(row.perdaPiDoses);

  const [litersDraft, setLitersDraft] = useState(row.perdaPiLitros);
  const [dosesDraft, setDosesDraft] = useState(row.perdaPiDoses);
  const [commentsDraft, setCommentsDraft] = useState(row.comentariosPi);

  const [prevKey, setPrevKey] = useState(
    `${row.perdaPiLitros}|${row.perdaPiDoses}|${row.comentariosPi}`,
  );
  const currentKey = `${row.perdaPiLitros}|${row.perdaPiDoses}|${row.comentariosPi}`;
  if (currentKey !== prevKey) {
    setPrevKey(currentKey);
    setLitersDraft(row.perdaPiLitros);
    setDosesDraft(row.perdaPiDoses);
    setCommentsDraft(row.comentariosPi);
  }

  const bioDef = getBioreactorDef(row.biorreator);
  const canonicalBio = bioDef ? bioDef.value : row.biorreator;
  const scaleTag = resolvePiImpactScaleTag({
    biorreator: canonicalBio,
    produto: row.produto,
    volumeLitros: litersVal,
    volumeDoses: dosesVal,
  });

  const isReprovado = normalizeTextNoAccents(row.statusPi) === 'reprovado';

  const lossOptions = useMemo(() => {
    const set = new Set<string>(TIPO_PERDA_OPTIONS);
    if (row.tipoPerdaPi) set.add(row.tipoPerdaPi);
    return Array.from(set);
  }, [row.tipoPerdaPi]);

  const handlePlanBioChange = (nextBio: string) => {
    onUpdatePlanCell(row.id, 'biorreator', nextBio);
    if (litersVal <= 0) {
      const suggested = getSuggestedImpactVolumeLiters(nextBio, row.produto);
      if (suggested !== null) {
        const formatted = formatInputDecimalValue(suggested);
        setLitersDraft(formatted);
        onUpdatePlanCell(row.id, 'perdaPiLitros', formatted);
      }
    }
  };

  return (
    <tr className="hover:bg-slate-50/80 transition-colors align-middle bg-slate-50/30">
      {/* Data Envase PI */}
      <td className="px-2.5 py-2 whitespace-nowrap text-xs text-slate-700 tabular-nums">
        {row.dataEnvasePi || '—'}
      </td>

      {/* Biorreator / Escala impactada */}
      <td className="px-2.5 py-2 min-w-[175px]">
        <div className="flex flex-col gap-1">
          <select
            aria-label="Biorreator / Escala impactada (Plano)"
            disabled={readOnly}
            value={BIORREATOR_ALL_16_OPTIONS.includes(canonicalBio) ? canonicalBio : ''}
            onChange={(e) => handlePlanBioChange(e.target.value)}
            className="h-7 px-2 text-xs font-semibold bg-white border border-slate-300 rounded text-slate-900 focus:outline-none focus:border-blue-500 disabled:bg-slate-50 disabled:text-slate-600"
          >
            {!BIORREATOR_ALL_16_OPTIONS.includes(canonicalBio) && (
              <option value="">{row.biorreator || 'Selecionar biorreator...'}</option>
            )}
            {BIOREACTOR_OPTION_GROUPS.map((grp) => (
              <optgroup key={grp.scale} label={grp.label}>
                {grp.options.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.value}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          {scaleTag && (
            <span
              className={`inline-flex items-center w-fit text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                scaleTag === 'Sacarose'
                  ? 'bg-amber-50 text-amber-800 border border-amber-200'
                  : 'bg-sky-50 text-sky-800 border border-sky-200'
              }`}
            >
              {scaleTag}
            </span>
          )}
        </div>
      </td>

      {/* Produto */}
      <td className="px-2.5 py-2 min-w-[205px] text-xs font-medium text-slate-800">
        <div className="truncate max-w-[230px]" title={row.produto}>
          {row.produto || '—'}
        </div>
      </td>

      {/* Perda PI (L) */}
      <td className="px-2.5 py-2 whitespace-nowrap text-right">
        <div className="inline-flex flex-col items-end">
          <input
            type="number"
            step="0.1"
            min="0"
            aria-label="Perda PI em Litros"
            disabled={readOnly}
            value={litersDraft}
            onChange={(e) => setLitersDraft(e.target.value)}
            onBlur={() => {
              if (litersDraft.trim() !== row.perdaPiLitros.trim()) {
                onUpdatePlanCell(row.id, 'perdaPiLitros', litersDraft.trim());
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
            className="w-24 h-7 px-2 text-xs font-semibold text-right bg-white border border-slate-300 rounded text-slate-900 focus:outline-none focus:border-blue-500 disabled:bg-slate-50 tabular-nums"
          />
          {litersVal > 0 && (
            <span className="text-[10px] text-slate-500 mt-0.5 tabular-nums">
              {formatPtBrLiters(litersVal)}
            </span>
          )}
        </div>
      </td>

      {/* Perda PI (Doses) */}
      <td className="px-2.5 py-2 whitespace-nowrap text-right">
        {readOnly ? (
          <span className="text-xs font-medium text-slate-600 tabular-nums">
            {dosesVal > 0 ? formatPtBrNumber(dosesVal) : '—'}
          </span>
        ) : (
          <input
            type="number"
            step="1"
            min="0"
            aria-label="Perda PI em Doses"
            placeholder="—"
            value={dosesDraft}
            onChange={(e) => setDosesDraft(e.target.value)}
            onBlur={() => {
              if (dosesDraft.trim() !== row.perdaPiDoses.trim()) {
                onUpdatePlanCell(row.id, 'perdaPiDoses', dosesDraft.trim());
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
            className="w-24 h-7 px-2 text-xs text-right bg-white border border-slate-200 rounded text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 tabular-nums"
          />
        )}
      </td>

      {/* Tipo de perda PI */}
      <td className="px-2.5 py-2 min-w-[165px]">
        <select
          aria-label="Tipo de perda PI"
          disabled={readOnly}
          value={row.tipoPerdaPi}
          onChange={(e) => onUpdatePlanCell(row.id, 'tipoPerdaPi', e.target.value)}
          className="h-7 w-full px-2 text-xs bg-white border border-slate-200 rounded text-slate-800 focus:outline-none focus:border-blue-500 disabled:bg-slate-50"
        >
          <option value="">Selecionar...</option>
          {lossOptions.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      </td>

      {/* Status */}
      <td className="px-2.5 py-2 whitespace-nowrap">
        <span
          className={`inline-block text-[11px] font-bold px-2 py-0.5 rounded-full ${
            isReprovado
              ? 'bg-rose-100 text-rose-700'
              : 'bg-violet-100 text-violet-700'
          }`}
        >
          {isReprovado ? 'Reprovado' : 'Impactado'}
        </span>
      </td>

      {/* Lote PI */}
      <td className="px-2.5 py-2 whitespace-nowrap text-xs font-mono text-slate-700">
        {row.lotePi || row.ordemPi || '—'}
      </td>

      {/* Comentários PI */}
      <td className="px-2.5 py-2 min-w-[180px]">
        <input
          type="text"
          aria-label="Comentários PI"
          placeholder="Observações..."
          disabled={readOnly}
          value={commentsDraft}
          onChange={(e) => setCommentsDraft(e.target.value)}
          onBlur={() => {
            if (commentsDraft.trim() !== row.comentariosPi.trim()) {
              onUpdatePlanCell(row.id, 'comentariosPi', commentsDraft.trim());
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
          className="w-full h-7 px-2 text-xs bg-white border border-slate-200 rounded text-slate-700 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 disabled:bg-slate-50"
        />
      </td>

      {/* Origem */}
      <td className="px-2.5 py-2 whitespace-nowrap">
        <span className="inline-flex items-center px-2 py-0.5 text-[10.5px] font-semibold rounded bg-slate-100 text-slate-700 border border-slate-200">
          Plano (36 col.)
        </span>
      </td>

      {/* Ações */}
      <td className="px-2.5 py-2 whitespace-nowrap text-right text-[11px] text-slate-400">
        Planilha
      </td>
    </tr>
  );
}

export function PiImpactsManager({
  piImpacts,
  planRows,
  products,
  readOnly,
  canCreate,
  canDelete,
  saving = false,
  onCreateImpact,
  onUpdateImpact,
  onDeleteImpact,
  onUpdatePlanCell,
}: PiImpactsManagerProps) {
  const defaultDateIso = useMemo(() => getTodayIsoLocal(), []);

  // Registration form state
  const [dateIso, setDateIso] = useState(defaultDateIso);
  const [biorreator, setBiorreator] = useState('');
  const [produto, setProduto] = useState('');
  const [associatedProduct, setAssociatedProduct] = useState('');
  const [volumeLitrosRaw, setVolumeLitrosRaw] = useState('');
  const [volumeManuallyEdited, setVolumeManuallyEdited] = useState(false);
  const [volumeDosesRaw, setVolumeDosesRaw] = useState('');
  const [tipoPerda, setTipoPerda] = useState('Contaminação / Desvio CQ');
  const [status, setStatus] = useState<PiImpactStatus>('Impactado');
  const [lotePi, setLotePi] = useState('');
  const [comentarios, setComentarios] = useState('');
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Table filters
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [search, setSearch] = useState('');

  // Product options list (catalog + any existing products in planRows)
  const productOptions = useMemo(() => {
    const set = new Set<string>();
    for (const p of products) {
      if (p.name.trim()) set.add(p.name.trim());
    }
    for (const r of planRows) {
      if (r.produto.trim()) set.add(r.produto.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [products, planRows]);

  const suggestedVolumeLiters = useMemo(
    () => getSuggestedImpactVolumeLiters(biorreator, produto),
    [biorreator, produto],
  );

  const selectedBioDef = useMemo(() => getBioreactorDef(biorreator), [biorreator]);

  const handleSelectBioreactor = (nextBio: string) => {
    setBiorreator(nextBio);
    setFormError('');
    const nextDef = getBioreactorDef(nextBio);
    let nextProduto = produto;
    if (nextDef?.isSucroseTank) {
      // 3000L (BIO-15/BIO-16): Solução de Sacarose
      nextProduto = SOLUCAO_SACAROSE_LABEL;
      setProduto(SOLUCAO_SACAROSE_LABEL);
    } else if (produto === SOLUCAO_SACAROSE_LABEL && nextDef && !nextDef.isSucroseTank) {
      nextProduto = '';
      setProduto('');
      setAssociatedProduct('');
    }
    const nextSuggested = getSuggestedImpactVolumeLiters(nextBio, nextProduto);
    if (!volumeManuallyEdited && nextSuggested !== null) {
      setVolumeLitrosRaw(formatInputDecimalValue(nextSuggested));
    }
  };

  const handleSelectProduct = (nextProd: string) => {
    setProduto(nextProd);
    setFormError('');
    if (nextProd !== SOLUCAO_SACAROSE_LABEL) {
      setAssociatedProduct('');
    }
    const nextSuggested = getSuggestedImpactVolumeLiters(biorreator, nextProd);
    if (!volumeManuallyEdited && nextSuggested !== null) {
      setVolumeLitrosRaw(formatInputDecimalValue(nextSuggested));
    }
  };

  const handleApplySuggestedVolume = () => {
    if (suggestedVolumeLiters === null) return;
    setVolumeLitrosRaw(formatInputDecimalValue(suggestedVolumeLiters));
    setVolumeManuallyEdited(false);
    setFormError('');
  };

  const handleResetForm = () => {
    setDateIso(defaultDateIso);
    setBiorreator('');
    setProduto('');
    setAssociatedProduct('');
    setVolumeLitrosRaw('');
    setVolumeManuallyEdited(false);
    setVolumeDosesRaw('');
    setTipoPerda('Contaminação / Desvio CQ');
    setStatus('Impactado');
    setLotePi('');
    setComentarios('');
    setFormError('');
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (readOnly || !canCreate) return;
    const validation = validatePiImpactDraft({
      dateIso,
      biorreator,
      produto,
      associatedProduct,
      volumeLitrosRaw,
      volumeDosesRaw,
      tipoPerda,
      status,
      lotePi,
      comentarios,
    });
    if (!validation.ok || !validation.record) {
      setFormError(validation.error ?? 'Verifique os campos obrigatórios.');
      return;
    }

    setFormError('');
    setSubmitting(true);
    try {
      const now = Date.now();
      const newRecord: PiImpactRecord = {
        id: generatePiImpactId(),
        ...validation.record,
        createdAtMs: now,
        updatedAtMs: now,
      };
      await onCreateImpact(newRecord);
      handleResetForm();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Erro ao registrar impacto em PI.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const planImpactRows = useMemo(
    () => planRows.filter((row) => hasPlanRowPiImpact(row)),
    [planRows],
  );

  const filteredStandalone = useMemo(() => {
    if (sourceFilter === 'plan') return [];
    const q = normalizeTextNoAccents(search);
    if (!q) return piImpacts;
    return piImpacts.filter((rec) => {
      const tag =
        resolvePiImpactScaleTag({
          biorreator: rec.biorreator,
          produto: rec.produto,
          volumeLitros: rec.volumeLitros,
          volumeDoses: rec.volumeDoses,
        }) ?? '';
      return (
        normalizeTextNoAccents(rec.biorreator).includes(q) ||
        normalizeTextNoAccents(rec.produto).includes(q) ||
        normalizeTextNoAccents(rec.associatedProduct).includes(q) ||
        normalizeTextNoAccents(rec.tipoPerda).includes(q) ||
        normalizeTextNoAccents(rec.lotePi).includes(q) ||
        normalizeTextNoAccents(rec.comentarios).includes(q) ||
        normalizeTextNoAccents(tag).includes(q) ||
        rec.dateIso.includes(q)
      );
    });
  }, [piImpacts, sourceFilter, search]);

  const filteredPlanImpacts = useMemo(() => {
    if (sourceFilter === 'standalone') return [];
    const q = normalizeTextNoAccents(search);
    if (!q) return planImpactRows;
    return planImpactRows.filter((row) => {
      return (
        normalizeTextNoAccents(row.biorreator).includes(q) ||
        normalizeTextNoAccents(row.produto).includes(q) ||
        normalizeTextNoAccents(row.tipoPerdaPi).includes(q) ||
        normalizeTextNoAccents(row.lotePi).includes(q) ||
        normalizeTextNoAccents(row.ordemPi).includes(q) ||
        normalizeTextNoAccents(row.comentariosPi).includes(q) ||
        row.dataEnvasePi.includes(q)
      );
    });
  }, [planImpactRows, sourceFilter, search]);

  const summaryStats = useMemo(() => {
    let totalLiters = 0;
    let totalDoses = 0;
    let litersWithoutDoses = 0;

    for (const rec of piImpacts) {
      totalLiters = Math.round((totalLiters + rec.volumeLitros) * 100) / 100;
      totalDoses += rec.volumeDoses;
      if (rec.volumeDoses <= 0 && rec.volumeLitros > 0) {
        litersWithoutDoses = Math.round((litersWithoutDoses + rec.volumeLitros) * 100) / 100;
      }
    }
    for (const row of planImpactRows) {
      const l = parseImpactDecimalLiters(row.perdaPiLitros) ?? 0;
      const d = parseImpactOptionalDoses(row.perdaPiDoses);
      totalLiters = Math.round((totalLiters + l) * 100) / 100;
      totalDoses += d;
      if (d <= 0 && l > 0) {
        litersWithoutDoses = Math.round((litersWithoutDoses + l) * 100) / 100;
      }
    }
    return {
      totalRecords: piImpacts.length + planImpactRows.length,
      standaloneCount: piImpacts.length,
      planCount: planImpactRows.length,
      totalLiters,
      totalDoses,
      litersWithoutDoses,
    };
  }, [piImpacts, planImpactRows]);

  const totalVisibleRows = filteredStandalone.length + filteredPlanImpacts.length;

  return (
    <div
      className="flex-1 overflow-y-auto bg-[#F1F5F9] px-4 sm:px-6 py-4 space-y-4"
      data-testid="pi-impacts-manager"
    >
      {/* Header & Summary KPIs */}
      <section className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <FlaskConical className="w-4 h-4 text-[#7C3AED]" />
            <h2 className="font-display text-base font-bold text-slate-900">
              Base de Impactos PI — Biorreatores e Escalas
            </h2>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Registre desvios e reprovações de PI em escalas anteriores (100L / 500L), produção (5000L) ou Solução de Sacarose (3000L). Registros sem lote na planilha não alteram Planejado, Realizado ou Volume a Produzir.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 tabular-nums">
          <div className="bg-white border border-slate-200 rounded-lg px-3 py-1.5">
            <div className="text-[10.5px] text-slate-500 font-medium">Registros</div>
            <div className="text-sm font-bold text-slate-900">
              {formatPtBrNumber(summaryStats.totalRecords)}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg px-3 py-1.5">
            <div className="text-[10.5px] text-slate-500 font-medium">Volume total (L)</div>
            <div className="text-sm font-bold text-[#6D28D9]">
              {formatPtBrLiters(summaryStats.totalLiters)}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg px-3 py-1.5">
            <div className="text-[10.5px] text-slate-500 font-medium">Total em doses</div>
            <div className="text-sm font-bold text-slate-900">
              {formatPtBrNumber(summaryStats.totalDoses)}
            </div>
          </div>
          {summaryStats.litersWithoutDoses > 0 && (
            <div className="bg-violet-50 border border-violet-200 rounded-lg px-3 py-1.5">
              <div className="text-[10.5px] text-violet-700 font-medium">Escalas / Sacarose</div>
              <div className="text-sm font-bold text-violet-900">
                {formatPtBrLiters(summaryStats.litersWithoutDoses)}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Registration Form */}
      {canCreate && !readOnly && (
        <section className="bg-white border border-slate-200 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Plus className="w-4 h-4 text-[#0070F3]" />
              <h3 className="text-xs font-bold text-slate-900">
                Novo registro de Impacto PI
              </h3>
            </div>
            <span className="text-[11px] text-slate-500 inline-flex items-center gap-1">
              <Info className="w-3.5 h-3.5 text-slate-400" />
              Volume (L) sugerido automaticamente pela matriz Produto × Escala (editável)
            </span>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {/* Data */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Data *
                </label>
                <input
                  type="date"
                  required
                  value={dateIso}
                  onChange={(e) => setDateIso(e.target.value)}
                  data-testid="pi-impact-form-date"
                  className="w-full h-8 px-2.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-500 tabular-nums"
                />
              </div>

              {/* Biorreator / Escala impactada */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Biorreator / Escala impactada *
                </label>
                <select
                  required
                  value={biorreator}
                  onChange={(e) => handleSelectBioreactor(e.target.value)}
                  data-testid="pi-impact-form-bioreactor"
                  className="w-full h-8 px-2 text-xs font-semibold bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-500"
                >
                  <option value="">Selecionar biorreator (16 opções)...</option>
                  {BIOREACTOR_OPTION_GROUPS.map((grp) => (
                    <optgroup key={grp.scale} label={grp.label}>
                      {grp.options.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.value}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>

              {/* Produto / Material */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Produto / Material *
                </label>
                <select
                  required
                  value={produto}
                  onChange={(e) => handleSelectProduct(e.target.value)}
                  data-testid="pi-impact-form-product"
                  className="w-full h-8 px-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-500"
                >
                  <option value="">Selecionar produto ou solução...</option>
                  <option value={SOLUCAO_SACAROSE_LABEL}>{SOLUCAO_SACAROSE_LABEL}</option>
                  {productOptions.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>

              {/* Volume (L) */}
              <div>
                <div className="flex items-center justify-between gap-1 mb-1">
                  <label className="text-[11px] font-semibold text-slate-600">
                    Volume (L) *
                  </label>
                  {suggestedVolumeLiters !== null && (
                    <button
                      type="button"
                      onClick={handleApplySuggestedVolume}
                      className="text-[10.5px] font-medium text-blue-600 hover:text-blue-800 cursor-pointer"
                      title="Aplicar volume sugerido pela matriz Produto × Escala"
                    >
                      Matriz: {formatPtBrLiters(suggestedVolumeLiters)}
                    </button>
                  )}
                </div>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  required
                  placeholder="Ex.: 97.7 ou 1155"
                  value={volumeLitrosRaw}
                  onChange={(e) => {
                    setVolumeLitrosRaw(e.target.value);
                    setVolumeManuallyEdited(true);
                    setFormError('');
                  }}
                  data-testid="pi-impact-form-liters"
                  className="w-full h-8 px-2.5 text-xs font-semibold bg-white border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 tabular-nums"
                />
              </div>

              {/* Produto associado (apenas quando Solução de Sacarose) */}
              {(produto === SOLUCAO_SACAROSE_LABEL || selectedBioDef?.isSucroseTank) && (
                <div>
                  <label className="block text-[11px] font-semibold text-amber-800 mb-1">
                    Produto associado (opcional)
                  </label>
                  <select
                    value={associatedProduct}
                    onChange={(e) => setAssociatedProduct(e.target.value)}
                    data-testid="pi-impact-form-associated-product"
                    className="w-full h-8 px-2 text-xs bg-amber-50/50 border border-amber-300 rounded-md text-slate-900 focus:outline-none focus:border-amber-500"
                  >
                    <option value="">Sem produto específico</option>
                    {productOptions.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Volume (Doses) — opcional */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Volume (Doses){' '}
                  <span className="font-normal text-slate-400">(opcional)</span>
                </label>
                <input
                  type="number"
                  step="1"
                  min="0"
                  placeholder="Vazio p/ escalas ou sacarose"
                  value={volumeDosesRaw}
                  onChange={(e) => setVolumeDosesRaw(e.target.value)}
                  data-testid="pi-impact-form-doses"
                  className="w-full h-8 px-2.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 tabular-nums"
                />
              </div>

              {/* Tipo de perda */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Tipo de perda
                </label>
                <select
                  value={tipoPerda}
                  onChange={(e) => setTipoPerda(e.target.value)}
                  data-testid="pi-impact-form-loss-type"
                  className="w-full h-8 px-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-500"
                >
                  {TIPO_PERDA_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>

              {/* Status */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Status
                </label>
                <select
                  value={status}
                  onChange={(e) =>
                    setStatus(e.target.value === 'Reprovado' ? 'Reprovado' : 'Impactado')
                  }
                  data-testid="pi-impact-form-status"
                  className="w-full h-8 px-2 text-xs font-semibold bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-500"
                >
                  <option value="Impactado">Impactado</option>
                  <option value="Reprovado">Reprovado</option>
                </select>
              </div>

              {/* Lote PI */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Lote PI <span className="font-normal text-slate-400">(opcional)</span>
                </label>
                <input
                  type="text"
                  placeholder="Ex.: PI-2026-041"
                  value={lotePi}
                  onChange={(e) => setLotePi(e.target.value)}
                  data-testid="pi-impact-form-lote"
                  className="w-full h-8 px-2.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
                />
              </div>

              {/* Comentários */}
              <div className="sm:col-span-2 lg:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Comentários <span className="font-normal text-slate-400">(opcional)</span>
                </label>
                <input
                  type="text"
                  placeholder="Desvio microbiológico, falha operacional, observações..."
                  value={comentarios}
                  onChange={(e) => setComentarios(e.target.value)}
                  data-testid="pi-impact-form-comments"
                  className="w-full h-8 px-2.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            {formError && (
              <div
                role="alert"
                className="flex items-center gap-2 px-3 py-2 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-700"
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="text-[11px] text-slate-500">
                {selectedBioDef?.isPriorScale && (
                  <span>
                    Escala anterior selecionada ({selectedBioDef.scale}) — será exibida em Litros (L) com tag <strong>Escala anterior</strong>.
                  </span>
                )}
                {selectedBioDef?.isSucroseTank && (
                  <span>
                    Tanque de Solução de Sacarose (3000L) — volume padrão <strong>1.155 L</strong>, exibido com tag <strong>Sacarose</strong>.
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={handleResetForm}
                  className="inline-flex items-center gap-1 h-8 px-3 text-xs font-medium text-slate-600 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  Limpar
                </button>
                <button
                  type="submit"
                  disabled={submitting || saving}
                  data-testid="pi-impact-form-submit"
                  className="inline-flex items-center gap-1.5 h-8 px-4 text-xs font-semibold text-white bg-[#0d2137] hover:bg-[#163252] disabled:opacity-60 rounded-md transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {submitting ? 'Registrando...' : 'Registrar Impacto PI'}
                </button>
              </div>
            </div>
          </form>
        </section>
      )}

      {/* Editable Table */}
      <section className="bg-white border border-slate-200 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex bg-white p-0.5 rounded-lg border border-slate-200">
            {(
              [
                { id: 'all', label: `Todos (${summaryStats.totalRecords})` },
                {
                  id: 'standalone',
                  label: `Escalas / Sacarose / Base PI (${summaryStats.standaloneCount})`,
                },
                {
                  id: 'plan',
                  label: `Plano 36 col. (${summaryStats.planCount})`,
                },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSourceFilter(opt.id)}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  sourceFilter === opt.id
                    ? 'bg-slate-900 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="relative flex-1 min-w-[210px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filtrar biorreator, produto, lote, perda..."
              className="w-full h-8 pl-8 pr-7 text-xs bg-white border border-slate-300 rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Limpar busca"
                className="p-0.5 text-slate-400 hover:text-slate-700 absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          {totalVisibleRows === 0 ? (
            <div className="py-12 px-6 text-center text-xs text-slate-500">
              Nenhum impacto ou reprovação de PI encontrado para os filtros selecionados.
            </div>
          ) : (
            <table className="w-full border-collapse text-xs">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="text-left px-2.5 py-2.5 font-semibold text-slate-600 whitespace-nowrap">
                    Data
                  </th>
                  <th className="text-left px-2.5 py-2.5 font-semibold text-slate-600 whitespace-nowrap">
                    Biorreator / Escala impactada
                  </th>
                  <th className="text-left px-2.5 py-2.5 font-semibold text-slate-600 whitespace-nowrap">
                    Produto / Material
                  </th>
                  <th className="text-right px-2.5 py-2.5 font-semibold text-slate-600 whitespace-nowrap">
                    Volume (L)
                  </th>
                  <th className="text-right px-2.5 py-2.5 font-semibold text-slate-600 whitespace-nowrap">
                    Volume (Doses)
                  </th>
                  <th className="text-left px-2.5 py-2.5 font-semibold text-slate-600 whitespace-nowrap">
                    Tipo de perda
                  </th>
                  <th className="text-left px-2.5 py-2.5 font-semibold text-slate-600 whitespace-nowrap">
                    Status
                  </th>
                  <th className="text-left px-2.5 py-2.5 font-semibold text-slate-600 whitespace-nowrap">
                    Lote PI
                  </th>
                  <th className="text-left px-2.5 py-2.5 font-semibold text-slate-600 whitespace-nowrap">
                    Comentários
                  </th>
                  <th className="text-left px-2.5 py-2.5 font-semibold text-slate-600 whitespace-nowrap">
                    Origem
                  </th>
                  <th className="text-right px-2.5 py-2.5 font-semibold text-slate-600 whitespace-nowrap">
                    Ações
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredStandalone.map((rec) => (
                  <StandaloneImpactRow
                    key={rec.id}
                    record={rec}
                    productOptions={productOptions}
                    readOnly={readOnly}
                    canDelete={canDelete}
                    onUpdate={onUpdateImpact}
                    onDelete={onDeleteImpact}
                  />
                ))}
                {filteredPlanImpacts.map((row) => (
                  <PlanLinkedImpactRow
                    key={`plan_${row.id}`}
                    row={row}
                    readOnly={readOnly}
                    onUpdatePlanCell={onUpdatePlanCell}
                  />
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}
