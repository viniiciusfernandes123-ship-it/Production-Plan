import {
  PLAN_COLUMNS,
  PLAN_COLUMN_KEYS,
  type PlanFieldKey,
  type PlanRow,
  type PlanRowFields,
  type PlanRowUpdatePatch,
} from '../types/plan';
import { extractFields } from './planLogic';
import { normalizeEmail } from './accessControlLogic';

export type SyncStatus = 'saving' | 'synced' | 'error' | 'offline';

export const SYNC_STATUS_LABELS: Record<SyncStatus, string> = {
  saving: 'Salvando...',
  synced: 'Sincronizado',
  error: 'Erro ao salvar',
  offline: 'Sem conexão',
};

export interface SyncStatusInput {
  isOnline: boolean;
  savingCount: number;
  hasPendingWrites: boolean;
  serverConfirmed: boolean;
  fromCache: boolean;
  hasSaveError: boolean;
  connectionLost: boolean;
}

/**
 * Máquina de estados determinística do indicador de sincronização.
 * Invariante obrigatória: NUNCA retorna 'synced' antes da confirmação efetiva
 * do servidor (sem gravações pendentes e com snapshot confirmado fora do cache offline).
 */
export function deriveSyncStatus(input: SyncStatusInput): SyncStatus {
  if (!input.isOnline || input.connectionLost) {
    return 'offline';
  }
  if (input.savingCount > 0 || input.hasPendingWrites) {
    return 'saving';
  }
  if (input.hasSaveError) {
    return 'error';
  }
  if (!input.serverConfirmed || input.fromCache) {
    return 'saving';
  }
  return 'synced';
}

export interface RowFieldConflict {
  key: PlanFieldKey;
  label: string;
  baseValue: string;
  localNewValue: string;
  serverCurrentValue: string;
}

export interface RowEditConflict {
  reason: 'concurrent_edit' | 'deleted';
  rowId: string;
  rowLabel: string;
  serverUpdatedByEmail: string;
  serverUpdatedAtMs: number;
  conflictFields: RowFieldConflict[];
  attemptedPatch: Partial<PlanRowFields>;
  serverRow: PlanRow | null;
}

const COLUMN_LABEL_MAP: Record<PlanFieldKey, string> = PLAN_COLUMNS.reduce(
  (acc, col) => {
    acc[col.key] = col.label;
    return acc;
  },
  {} as Record<PlanFieldKey, string>,
);

export function buildRowDisplayLabel(row: Partial<PlanRowFields> | null | undefined, fallbackId: string): string {
  if (!row) return fallbackId;
  const parts: string[] = [];
  if (row.ordemPi?.trim()) parts.push(`Ordem PI ${row.ordemPi.trim()}`);
  else if (row.ordemPa?.trim()) parts.push(`Ordem PA ${row.ordemPa.trim()}`);
  if (row.lotePi?.trim()) parts.push(`Lote ${row.lotePi.trim()}`);
  else if (row.lotePa?.trim()) parts.push(`Lote PA ${row.lotePa.trim()}`);
  if (row.produto?.trim()) parts.push(row.produto.trim());
  return parts.length > 0 ? parts.join(' · ') : fallbackId;
}

/**
 * Detecta conflitos de edição simultânea comparando o estado autoritativo do servidor
 * com a versão base que o usuário estava visualizando ao iniciar a alteração.
 *
 * Regras de proteção:
 * 1. Se o registro foi excluído por outro usuário no servidor -> conflito 'deleted'.
 * 2. Se o servidor foi atualizado após `expectedUpdatedAtMs`:
 *    - Se qualquer campo que o usuário está alterando mudou no servidor em relação ao `baseFields`,
 *      sinaliza conflito com o diff exato de todos os campos divergentes.
 *    - Mesmo em campos distintos, se outro usuário (`serverUpdatedByEmail !== editorEmail`)
 *      modificou o mesmo registro entre a leitura e a gravação e algum valor difere,
 *      sinaliza conflito para nunca sobrescrever silenciosamente dados recentes.
 */
export function detectRowEditConflict(params: {
  rowId: string;
  editorEmail: string;
  expectedUpdatedAtMs?: number;
  baseFields: Partial<PlanRowFields>;
  attemptedPatch: Partial<PlanRowFields>;
  serverRow: PlanRow | null;
}): RowEditConflict | null {
  const { rowId, editorEmail, expectedUpdatedAtMs, baseFields, attemptedPatch, serverRow } = params;
  const patchKeys = (Object.keys(attemptedPatch) as PlanFieldKey[]).filter(
    (key) => key in COLUMN_LABEL_MAP,
  );
  if (patchKeys.length === 0) return null;

  if (!serverRow) {
    return {
      reason: 'deleted',
      rowId,
      rowLabel: buildRowDisplayLabel(baseFields, rowId),
      serverUpdatedByEmail: '',
      serverUpdatedAtMs: Date.now(),
      conflictFields: patchKeys.map((key) => ({
        key,
        label: COLUMN_LABEL_MAP[key] ?? key,
        baseValue: baseFields[key] ?? '',
        localNewValue: attemptedPatch[key] ?? '',
        serverCurrentValue: '',
      })),
      attemptedPatch,
      serverRow: null,
    };
  }

  const serverUpdatedAtMs = serverRow.updatedAtMs ?? 0;
  const serverUpdatedByEmail = normalizeEmail(serverRow.updatedByEmail ?? '');
  const currentEditor = normalizeEmail(editorEmail);
  const editedByAnotherUser =
    Boolean(serverUpdatedByEmail) && serverUpdatedByEmail !== currentEditor;
  const serverIsNewer =
    typeof expectedUpdatedAtMs === 'number' &&
    expectedUpdatedAtMs > 0 &&
    serverUpdatedAtMs > expectedUpdatedAtMs;

  const overlappingConflicts: RowFieldConflict[] = [];
  for (const key of patchKeys) {
    const baseVal = baseFields[key] ?? '';
    const serverVal = serverRow[key] ?? '';
    const localNewVal = attemptedPatch[key] ?? '';
    // Field changed on server since editor read it AND server value differs from what editor wants to write
    if (serverVal !== baseVal && serverVal !== localNewVal) {
      overlappingConflicts.push({
        key,
        label: COLUMN_LABEL_MAP[key] ?? key,
        baseValue: baseVal,
        localNewValue: localNewVal,
        serverCurrentValue: serverVal,
      });
    }
  }

  if (overlappingConflicts.length > 0) {
    return {
      reason: 'concurrent_edit',
      rowId,
      rowLabel: buildRowDisplayLabel(serverRow, rowId),
      serverUpdatedByEmail: serverRow.updatedByEmail ?? '',
      serverUpdatedAtMs,
      conflictFields: overlappingConflicts,
      attemptedPatch,
      serverRow,
    };
  }

  // If another user updated this exact same row after our baseline, alert if any patched field
  // is about to change a record another collaborator just touched
  if (serverIsNewer && editedByAnotherUser) {
    const serverChangedOtherFields: RowFieldConflict[] = [];
    for (const key of PLAN_COLUMN_KEYS) {
      if (baseFields[key] !== undefined && (serverRow[key] ?? '') !== (baseFields[key] ?? '')) {
        serverChangedOtherFields.push({
          key,
          label: COLUMN_LABEL_MAP[key] ?? key,
          baseValue: baseFields[key] ?? '',
          localNewValue: attemptedPatch[key] ?? (baseFields[key] ?? ''),
          serverCurrentValue: serverRow[key] ?? '',
        });
      }
    }
    const touchedFields: RowFieldConflict[] =
      serverChangedOtherFields.length > 0
        ? serverChangedOtherFields
        : patchKeys.map((key) => ({
            key,
            label: COLUMN_LABEL_MAP[key] ?? key,
            baseValue: baseFields[key] ?? '',
            localNewValue: attemptedPatch[key] ?? '',
            serverCurrentValue: serverRow[key] ?? '',
          }));

    return {
      reason: 'concurrent_edit',
      rowId,
      rowLabel: buildRowDisplayLabel(serverRow, rowId),
      serverUpdatedByEmail: serverRow.updatedByEmail ?? '',
      serverUpdatedAtMs,
      conflictFields: touchedFields,
      attemptedPatch,
      serverRow,
    };
  }

  return null;
}

export interface MigrationValidationSummary {
  totalRows: number;
  columnCount: number;
  rowsWithOrdemPi: number;
  rowsWithOrdemPa: number;
  distinctProducts: number;
  duplicateIdsResolved: number;
}

/**
 * Valida a integridade estrutural (36 colunas, IDs únicos, contagens) antes de migrar
 * dados legados/locais para a base centralizada.
 */
export function validateMigrationRows(rows: PlanRow[]): MigrationValidationSummary {
  const seenIds = new Set<string>();
  const productSet = new Set<string>();
  let rowsWithOrdemPi = 0;
  let rowsWithOrdemPa = 0;
  let duplicateIdsResolved = 0;

  for (const row of rows) {
    if (seenIds.has(row.id)) {
      duplicateIdsResolved += 1;
    } else {
      seenIds.add(row.id);
    }
    const fields = extractFields(row);
    if (fields.ordemPi.trim()) rowsWithOrdemPi += 1;
    if (fields.ordemPa.trim()) rowsWithOrdemPa += 1;
    if (fields.produto.trim()) productSet.add(fields.produto.trim().toUpperCase());
  }

  return {
    totalRows: rows.length,
    columnCount: PLAN_COLUMN_KEYS.length,
    rowsWithOrdemPi,
    rowsWithOrdemPa,
    distinctProducts: productSet.size,
    duplicateIdsResolved,
  };
}

export function formatSyncTimestamp(ms?: number | null): string {
  if (!ms || !Number.isFinite(ms)) return '—';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/**
 * Garante unicidade estrita de `row.id` preservando a ordem original da primeira ocorrência
 * e mantendo a versão mais recente quando o mesmo ID aparece duplicado.
 * Fast-path sem alocação quando todos os IDs já são únicos.
 */
export function dedupeRowsById(rows: PlanRow[]): PlanRow[] {
  if (rows.length <= 1) return rows;
  const indexById = new Map<string, number>();
  let hasDuplicates = false;
  for (let i = 0; i < rows.length; i++) {
    const id = rows[i].id;
    if (indexById.has(id)) {
      hasDuplicates = true;
      break;
    }
    indexById.set(id, i);
  }
  if (!hasDuplicates) return rows;

  const result: PlanRow[] = [];
  const resultIndexById = new Map<string, number>();
  for (const row of rows) {
    const existingIdx = resultIndexById.get(row.id);
    if (existingIdx !== undefined) {
      result[existingIdx] = row;
    } else {
      resultIndexById.set(row.id, result.length);
      result.push(row);
    }
  }
  return result;
}

/**
 * Aplica atualizações e inserções otimistas/pós-gravação no estado local de linhas
 * sem jamais duplicar um `row.id` — mesmo quando o listener `onSnapshot` do Firestore
 * já entregou os novos documentos antes do `setRows` local ser executado.
 */
export function mergeUpsertedRowsById(
  prev: PlanRow[],
  creates: PlanRow[],
  updateMap?: ReadonlyMap<string, PlanRowUpdatePatch | PlanRowFields>,
): PlanRow[] {
  const base = dedupeRowsById(prev);
  const next: PlanRow[] = [];
  const indexById = new Map<string, number>();

  for (const row of base) {
    const patch = updateMap?.get(row.id);
    const mergedRow = patch ? { ...row, ...patch } : row;
    indexById.set(mergedRow.id, next.length);
    next.push(mergedRow);
  }

  for (const created of creates) {
    const existingIdx = indexById.get(created.id);
    if (existingIdx !== undefined) {
      next[existingIdx] = { ...created, ...next[existingIdx] };
    } else {
      indexById.set(created.id, next.length);
      next.push(created);
    }
  }

  return next;
}

/**
 * Mescla snapshots em tempo real vindos do Firestore com alterações locais ainda em envio
 * ou aguardando nova tentativa após falha, evitando que uma atualização remota de outro
 * registro ou campo apague silenciosamente o valor digitado pelo usuário.
 */
export function mergeLiveRowsWithPendingPatches(
  liveRows: PlanRow[],
  pendingPatches: ReadonlyMap<string, PlanRowUpdatePatch>,
): PlanRow[] {
  const uniqueLiveRows = dedupeRowsById(liveRows);
  if (pendingPatches.size === 0) return uniqueLiveRows;
  let touched = false;
  const merged = uniqueLiveRows.map((row) => {
    const patch = pendingPatches.get(row.id);
    if (!patch || Object.keys(patch).length === 0) return row;
    touched = true;
    return { ...row, ...patch };
  });
  return touched ? merged : uniqueLiveRows;
}

export type FirestoreWriteErrorKind =
  | 'permission'
  | 'version_conflict'
  | 'network'
  | 'not_found'
  | 'invalid_argument'
  | 'unknown';

/**
 * Classifica códigos/mensagens de erro de escrita do Firestore diferenciando estritamente
 * conflitos de versão/concorrência (`aborted`, `failed-precondition`, `currentDocument.updateTime`)
 * de recusas reais de permissão (`permission-denied`).
 */
export function classifyFirestoreWriteError(
  code: string,
  message: string,
): FirestoreWriteErrorKind {
  const lower = `${code} ${message}`.toLowerCase();
  if (
    lower.includes('aborted') ||
    lower.includes('failed-precondition') ||
    lower.includes('currentdocument') ||
    lower.includes('updatetime')
  ) {
    return 'version_conflict';
  }
  if (
    lower.includes('permission-denied') ||
    lower.includes('missing or insufficient permissions') ||
    lower.includes('permission')
  ) {
    return 'permission';
  }
  if (
    lower.includes('unavailable') ||
    lower.includes('offline') ||
    lower.includes('deadline-exceeded') ||
    lower.includes('network')
  ) {
    return 'network';
  }
  if (lower.includes('not-found')) {
    return 'not_found';
  }
  if (lower.includes('invalid-argument')) {
    return 'invalid_argument';
  }
  return 'unknown';
}

