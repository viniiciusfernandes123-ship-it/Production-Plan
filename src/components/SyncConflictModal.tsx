import { AlertTriangle, RefreshCw, ShieldAlert } from 'lucide-react';
import { formatSyncTimestamp, type RowEditConflict } from '../utils/syncLogic';

interface SyncConflictModalProps {
  conflict: RowEditConflict;
  resolving: boolean;
  onKeepServer: () => void;
  onOverwriteWithLocal: () => void;
}

export function SyncConflictModal({
  conflict,
  resolving,
  onKeepServer,
  onOverwriteWithLocal,
}: SyncConflictModalProps) {
  const isDeleted = conflict.reason === 'deleted';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sync-conflict-title"
      data-testid="sync-conflict-modal"
    >
      <div className="w-full max-w-2xl bg-white border border-slate-300 rounded-lg shadow-xl overflow-hidden">
        <div className="px-5 py-3.5 bg-amber-50 border-b border-amber-200 flex items-start gap-3">
          {isDeleted ? (
            <ShieldAlert className="w-5 h-5 text-rose-700 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          )}
          <div className="min-w-0">
            <h2
              id="sync-conflict-title"
              className="text-sm font-bold text-slate-900 font-display"
            >
              {isDeleted
                ? 'Registro excluído por outro usuário'
                : 'Conflito de alteração simultânea detectado'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-600 leading-relaxed">
              {isDeleted
                ? `O registro "${conflict.rowLabel}" foi removido da base compartilhada enquanto você o editava. Sua alteração não foi aplicada.`
                : `O registro "${conflict.rowLabel}" foi atualizado na base compartilhada antes do envio da sua alteração. Nenhum dado foi sobrescrito automaticamente.`}
            </p>
          </div>
        </div>

        <div className="p-5 space-y-4">
          {!isDeleted && (
            <div className="px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-md flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <span className="text-slate-500">Última alteração na base: </span>
                <strong className="text-slate-900 font-medium">
                  {conflict.serverUpdatedByEmail || 'Outro usuário autorizado'}
                </strong>
              </div>
              <div className="text-slate-500 tabular-nums">
                {formatSyncTimestamp(conflict.serverUpdatedAtMs)}
              </div>
            </div>
          )}

          {conflict.conflictFields.length > 0 && (
            <div className="border border-slate-200 rounded-md overflow-hidden">
              <div className="max-h-60 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-100 border-b border-slate-200 sticky top-0">
                    <tr>
                      <th className="px-3 py-2 font-semibold text-slate-700">Campo</th>
                      <th className="px-3 py-2 font-semibold text-slate-700">
                        {isDeleted ? 'Valor anterior' : 'Atual na base compartilhada'}
                      </th>
                      <th className="px-3 py-2 font-semibold text-slate-700">Sua alteração</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {conflict.conflictFields.map((field) => (
                      <tr key={field.key} className="align-top">
                        <td className="px-3 py-2 font-medium text-slate-800 whitespace-nowrap">
                          {field.label}
                        </td>
                        <td className="px-3 py-2 font-mono text-emerald-900 bg-emerald-50/40 break-words">
                          {isDeleted
                            ? field.baseValue || '—'
                            : field.serverCurrentValue || '—'}
                        </td>
                        <td className="px-3 py-2 font-mono text-amber-900 bg-amber-50/40 break-words">
                          {field.localNewValue || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <p className="text-[11px] text-slate-500 leading-relaxed">
            {isDeleted
              ? 'Ao fechar este aviso, o painel permanecerá sincronizado com a base centralizada.'
              : 'Escolha "Manter versão da base" para preservar a alteração mais recente do outro usuário, ou "Sobrescrever com minha alteração" para aplicar o seu valor na base compartilhada.'}
          </p>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              disabled={resolving}
              onClick={onKeepServer}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0d2137] hover:bg-[#163252] disabled:opacity-60 rounded-md transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {isDeleted ? 'Manter base atualizada' : 'Manter versão da base'}
            </button>
            {!isDeleted && (
              <button
                type="button"
                disabled={resolving}
                onClick={onOverwriteWithLocal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-300 hover:bg-amber-100 disabled:opacity-60 rounded-md transition-colors cursor-pointer"
              >
                {resolving ? 'Salvando...' : 'Sobrescrever com minha alteração'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
