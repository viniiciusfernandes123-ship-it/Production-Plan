import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  PLAN_COLUMNS,
  PLAN_COLUMN_KEYS,
  PRODUCT_CATALOG,
  type MixedOrderDestination,
  type MixedOrderMarket,
  type PlanFieldKey,
  type PlanRow,
  type PlanRowFields,
  type PlanRowUpdatePatch,
  type ProductCatalogEntry,
  type ProductSkuPaVariant,
} from '../types/plan';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { extractFields, normalizeCellString } from '../utils/planLogic';
import {
  detectRowEditConflict,
  type RowEditConflict,
} from '../utils/syncLogic';
import type { SapImportAuditChange, SapImportHistoryRecord, SapVolumeUpdateOp } from '../types/sapImport';
import type {
  SapPaImportAuditChange,
  SapPaImportHistoryRecord,
  SapPaVolumeUpdateOp,
} from '../types/sapPaImport';

const LOCAL_ROWS_KEY = 'plano_pcp_rows_v1';
const LOCAL_WIDTHS_KEY = 'plano_pcp_col_widths_v1';
const LOCAL_SEEDED_KEY = 'plano_pcp_local_initialized_v1';
const LOCAL_PRODUCTS_KEY = 'plano_pcp_products_v1';
const LOCAL_SAP_HISTORY_KEY = 'plano_pcp_sap_imports_v1';
const LOCAL_SAP_PA_HISTORY_KEY = 'plano_pcp_sap_pa_imports_v1';

const BATCH_LIMIT = 400;

export function getUserPlanCollectionPath(uid: string): string {
  return `users/${uid}/planRows`;
}

export function getUserProductsCollectionPath(uid: string): string {
  return `users/${uid}/products`;
}

export function getUserSapImportsCollectionPath(uid: string): string {
  return `users/${uid}/sapImports`;
}

export function getUserSapPaImportsCollectionPath(uid: string): string {
  return `users/${uid}/sapPaImports`;
}

export function loadLocalRows(): { rows: PlanRow[]; initialized: boolean } {
  try {
    const initialized = localStorage.getItem(LOCAL_SEEDED_KEY) === '1';
    const raw = localStorage.getItem(LOCAL_ROWS_KEY);
    if (!raw) return { rows: [], initialized };
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return { rows: [], initialized };
    const rows: PlanRow[] = parsed
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item, idx) => {
        const fields = {} as PlanRowFields;
        for (const key of PLAN_COLUMN_KEYS) {
          fields[key] = normalizeCellString(item[key], key);
        }
        return {
          id: typeof item.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(item.id) ? item.id : `row_${idx + 1}`,
          rowOrder: typeof item.rowOrder === 'number' && Number.isFinite(item.rowOrder) ? Math.max(0, item.rowOrder) : idx,
          ...fields,
          createdAtMs: typeof item.createdAtMs === 'number' ? item.createdAtMs : Date.now(),
          updatedAtMs: typeof item.updatedAtMs === 'number' ? item.updatedAtMs : Date.now(),
        };
      });
    return { rows, initialized: true };
  } catch {
    return { rows: [], initialized: false };
  }
}

export function saveLocalRows(rows: PlanRow[]): void {
  try {
    localStorage.setItem(LOCAL_SEEDED_KEY, '1');
    localStorage.setItem(LOCAL_ROWS_KEY, JSON.stringify(rows));
  } catch (err) {
    console.error('Erro ao salvar no armazenamento local:', err);
  }
}

export function loadColumnWidths(): Record<PlanFieldKey, number> {
  const defaults = {} as Record<PlanFieldKey, number>;
  for (const col of PLAN_COLUMNS) {
    defaults[col.key] = col.defaultWidth;
  }
  try {
    const raw = localStorage.getItem(LOCAL_WIDTHS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return defaults;
    for (const col of PLAN_COLUMNS) {
      const w = (parsed as Record<string, unknown>)[col.key];
      if (typeof w === 'number' && w >= 72 && w <= 720) {
        defaults[col.key] = Math.round(w);
      }
    }
  } catch {
    // ignore storage read errors
  }
  return defaults;
}

export function saveColumnWidths(widths: Record<PlanFieldKey, number>): void {
  try {
    localStorage.setItem(LOCAL_WIDTHS_KEY, JSON.stringify(widths));
  } catch {
    // ignore storage write errors
  }
}

function buildCreatePayload(uid: string, row: PlanRow) {
  const fields = extractFields(row);
  return {
    ownerId: uid,
    rowOrder: Math.max(0, Math.min(10000000, Math.round(row.rowOrder))),
    ...fields,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function buildUpdatePayload(patch: Partial<PlanRowFields>, rowOrder?: number) {
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  for (const key of PLAN_COLUMN_KEYS) {
    if (patch[key] !== undefined) {
      payload[key] = normalizeCellString(patch[key], key);
    }
  }
  if (rowOrder !== undefined) {
    payload.rowOrder = Math.max(0, Math.min(10000000, Math.round(rowOrder)));
  }
  return payload;
}

export async function fetchCloudRows(uid: string): Promise<PlanRow[]> {
  const colPath = getUserPlanCollectionPath(uid);
  try {
    const q = query(
      collection(db, colPath),
      where('ownerId', '==', uid),
      orderBy('rowOrder', 'asc'),
      limit(2000),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      const fields = {} as PlanRowFields;
      for (const key of PLAN_COLUMN_KEYS) {
        fields[key] = normalizeCellString(data[key], key);
      }
      const createdAtTs = data.createdAt as Timestamp | undefined;
      const updatedAtTs = data.updatedAt as Timestamp | undefined;
      return {
        id: d.id,
        rowOrder: typeof data.rowOrder === 'number' ? data.rowOrder : 0,
        ...fields,
        createdAtMs: createdAtTs?.toMillis?.() ?? Date.now(),
        updatedAtMs: updatedAtTs?.toMillis?.() ?? Date.now(),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, colPath);
  }
}

export async function createCloudRow(uid: string, row: PlanRow): Promise<void> {
  const docPath = `${getUserPlanCollectionPath(uid)}/${row.id}`;
  try {
    await setDoc(doc(db, getUserPlanCollectionPath(uid), row.id), buildCreatePayload(uid, row));
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }
}

export async function updateCloudRowFields(
  uid: string,
  rowId: string,
  patch: Partial<PlanRowFields>,
  rowOrder?: number,
): Promise<void> {
  const docPath = `${getUserPlanCollectionPath(uid)}/${rowId}`;
  try {
    await updateDoc(doc(db, getUserPlanCollectionPath(uid), rowId), buildUpdatePayload(patch, rowOrder));
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
  }
}

export async function deleteCloudRow(uid: string, rowId: string): Promise<void> {
  const docPath = `${getUserPlanCollectionPath(uid)}/${rowId}`;
  try {
    await deleteDoc(doc(db, getUserPlanCollectionPath(uid), rowId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export async function batchUpsertCloudRows(
  uid: string,
  creates: PlanRow[],
  updates: { id: string; patch: Partial<PlanRowFields>; rowOrder?: number }[],
): Promise<void> {
  const colPath = getUserPlanCollectionPath(uid);
  const ops: Array<
    | { kind: 'create'; row: PlanRow }
    | { kind: 'update'; id: string; patch: Partial<PlanRowFields>; rowOrder?: number }
  > = [
    ...creates.map((row) => ({ kind: 'create' as const, row })),
    ...updates.map((u) => ({ kind: 'update' as const, ...u })),
  ];

  for (let i = 0; i < ops.length; i += BATCH_LIMIT) {
    const chunk = ops.slice(i, i + BATCH_LIMIT);
    const batch = writeBatch(db);
    for (const op of chunk) {
      if (op.kind === 'create') {
        batch.set(doc(db, colPath, op.row.id), buildCreatePayload(uid, op.row));
      } else {
        batch.update(doc(db, colPath, op.id), buildUpdatePayload(op.patch, op.rowOrder));
      }
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, colPath);
    }
  }
}

export async function batchDeleteCloudRows(uid: string, rowIds: string[]): Promise<void> {
  const colPath = getUserPlanCollectionPath(uid);
  for (let i = 0; i < rowIds.length; i += BATCH_LIMIT) {
    const chunk = rowIds.slice(i, i + BATCH_LIMIT);
    const batch = writeBatch(db);
    for (const id of chunk) {
      batch.delete(doc(db, colPath, id));
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, colPath);
    }
  }
}

function normalizeProductEntry(raw: Record<string, unknown>, fallbackId: string): ProductCatalogEntry | null {
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 240) : '';
  if (!name) return null;
  const id =
    typeof raw.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(raw.id)
      ? raw.id
      : fallbackId;
  const skuPi = typeof raw.skuPi === 'string' ? raw.skuPi.trim().slice(0, 120) : '';
  const skuPaNacional =
    typeof raw.skuPaNacional === 'string' ? raw.skuPaNacional.trim().slice(0, 120) : '';
  const volumePadraoPi =
    typeof raw.volumePadraoPi === 'string' ? raw.volumePadraoPi.trim().slice(0, 64) : '';
  const rawVariants = Array.isArray(raw.skuPaVariants) ? raw.skuPaVariants : [];
  const skuPaVariants: ProductSkuPaVariant[] = rawVariants
    .filter((v): v is Record<string, unknown> => Boolean(v && typeof v === 'object'))
    .map((v) => ({
      market: typeof v.market === 'string' ? v.market.trim().slice(0, 60) : '',
      skuPa: typeof v.skuPa === 'string' ? v.skuPa.trim().slice(0, 120) : '',
    }))
    .filter((v) => v.market !== '' && v.skuPa !== '')
    .slice(0, 20);

  if (skuPaNacional && !skuPaVariants.some((v) => v.skuPa === skuPaNacional)) {
    skuPaVariants.unshift({ market: 'Nacional', skuPa: skuPaNacional });
  }

  const rawAliases = Array.isArray(raw.sapAliases) ? raw.sapAliases : null;
  let sapAliases: string[];
  if (rawAliases !== null) {
    sapAliases = Array.from(
      new Set(
        rawAliases
          .filter((a): a is string => typeof a === 'string')
          .map((a) => a.trim().slice(0, 240))
          .filter(Boolean),
      ),
    ).slice(0, 30);
  } else {
    const defaultMatch = PRODUCT_CATALOG.find(
      (p) => p.id === id || p.name.trim().toLowerCase() === name.toLowerCase(),
    );
    sapAliases = defaultMatch?.sapAliases ? [...defaultMatch.sapAliases] : [];
  }

  return {
    id,
    name,
    skuPi,
    skuPaNacional,
    skuPaVariants,
    volumePadraoPi,
    sapAliases,
    isSystemDefault: Boolean(raw.isSystemDefault),
  };
}

export function loadLocalProducts(): ProductCatalogEntry[] {
  const cloneDefaults = () =>
    PRODUCT_CATALOG.map((p) => ({
      ...p,
      skuPaVariants: [...p.skuPaVariants],
      sapAliases: p.sapAliases ? [...p.sapAliases] : [],
    }));
  try {
    const raw = localStorage.getItem(LOCAL_PRODUCTS_KEY);
    if (!raw) return cloneDefaults();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return cloneDefaults();
    }
    const items = parsed
      .map((item, idx) =>
        item && typeof item === 'object'
          ? normalizeProductEntry(item as Record<string, unknown>, `prod_${idx + 1}`)
          : null,
      )
      .filter((item): item is ProductCatalogEntry => Boolean(item));
    return items.length > 0 ? items : cloneDefaults();
  } catch {
    return cloneDefaults();
  }
}

export function saveLocalProducts(products: ProductCatalogEntry[]): void {
  try {
    localStorage.setItem(LOCAL_PRODUCTS_KEY, JSON.stringify(products));
  } catch (err) {
    console.error('Erro ao salvar produtos no armazenamento local:', err);
  }
}

export async function fetchCloudProducts(uid: string): Promise<ProductCatalogEntry[]> {
  const colPath = getUserProductsCollectionPath(uid);
  try {
    const q = query(
      collection(db, colPath),
      where('ownerId', '==', uid),
      limit(200),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => normalizeProductEntry({ ...d.data(), id: d.id }, d.id))
      .filter((item): item is ProductCatalogEntry => Boolean(item));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, colPath);
  }
}

export async function saveCloudProduct(
  uid: string,
  product: ProductCatalogEntry,
  isNew: boolean,
): Promise<void> {
  const colPath = getUserProductsCollectionPath(uid);
  const docPath = `${colPath}/${product.id}`;
  const cleanVariants = product.skuPaVariants
    .map((v) => ({
      market: v.market.trim().slice(0, 60),
      skuPa: v.skuPa.trim().slice(0, 120),
    }))
    .filter((v) => v.market !== '' && v.skuPa !== '')
    .slice(0, 20);
  const cleanAliases = Array.from(
    new Set((product.sapAliases ?? []).map((a) => a.trim().slice(0, 240)).filter(Boolean)),
  ).slice(0, 30);
  try {
    if (isNew) {
      await setDoc(doc(db, colPath, product.id), {
        ownerId: uid,
        name: product.name.trim().slice(0, 240),
        skuPi: product.skuPi.trim().slice(0, 120),
        skuPaNacional: product.skuPaNacional.trim().slice(0, 120),
        skuPaVariants: cleanVariants,
        volumePadraoPi: product.volumePadraoPi.trim().slice(0, 64),
        sapAliases: cleanAliases,
        isSystemDefault: Boolean(product.isSystemDefault),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, colPath, product.id), {
        name: product.name.trim().slice(0, 240),
        skuPi: product.skuPi.trim().slice(0, 120),
        skuPaNacional: product.skuPaNacional.trim().slice(0, 120),
        skuPaVariants: cleanVariants,
        volumePadraoPi: product.volumePadraoPi.trim().slice(0, 64),
        sapAliases: cleanAliases,
        isSystemDefault: Boolean(product.isSystemDefault),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, docPath);
  }
}

export async function batchSeedCloudProducts(
  uid: string,
  products: ProductCatalogEntry[],
): Promise<void> {
  const colPath = getUserProductsCollectionPath(uid);
  const batch = writeBatch(db);
  for (const product of products.slice(0, 200)) {
    const cleanVariants = product.skuPaVariants
      .map((v) => ({
        market: v.market.trim().slice(0, 60),
        skuPa: v.skuPa.trim().slice(0, 120),
      }))
      .filter((v) => v.market !== '' && v.skuPa !== '')
      .slice(0, 20);
    const cleanAliases = Array.from(
      new Set((product.sapAliases ?? []).map((a) => a.trim().slice(0, 240)).filter(Boolean)),
    ).slice(0, 30);
    batch.set(doc(db, colPath, product.id), {
      ownerId: uid,
      name: product.name.trim().slice(0, 240),
      skuPi: product.skuPi.trim().slice(0, 120),
      skuPaNacional: product.skuPaNacional.trim().slice(0, 120),
      skuPaVariants: cleanVariants,
      volumePadraoPi: product.volumePadraoPi.trim().slice(0, 64),
      sapAliases: cleanAliases,
      isSystemDefault: Boolean(product.isSystemDefault),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, colPath);
  }
}

export async function deleteCloudProduct(uid: string, productId: string): Promise<void> {
  const colPath = getUserProductsCollectionPath(uid);
  const docPath = `${colPath}/${productId}`;
  try {
    await deleteDoc(doc(db, colPath, productId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

function normalizeSapHistoryEntry(raw: Record<string, unknown>, fallbackId: string): SapImportHistoryRecord | null {
  const fileName = typeof raw.fileName === 'string' ? raw.fileName.trim().slice(0, 240) : '';
  if (!fileName) return null;
  const id =
    typeof raw.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(raw.id) ? raw.id : fallbackId;
  const rawChanges = Array.isArray(raw.changes) ? raw.changes : [];
  const changes: SapImportAuditChange[] = rawChanges
    .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
    .slice(0, 490)
    .map((c) => ({
      rowId: typeof c.rowId === 'string' ? c.rowId.slice(0, 128) : '',
      ordemPi: typeof c.ordemPi === 'string' ? c.ordemPi.slice(0, 120) : '',
      skuPi: typeof c.skuPi === 'string' ? c.skuPi.slice(0, 120) : '',
      produto: typeof c.produto === 'string' ? c.produto.slice(0, 240) : '',
      previousValue: typeof c.previousValue === 'string' ? c.previousValue.slice(0, 64) : '',
      newValue: typeof c.newValue === 'string' ? c.newValue.slice(0, 64) : '',
      previousStatusPi: typeof c.previousStatusPi === 'string' ? c.previousStatusPi.slice(0, 64) : '',
      newStatusPi: typeof c.newStatusPi === 'string' ? c.newStatusPi.slice(0, 64) : '',
    }));

  const importedAtMs =
    typeof raw.importedAtMs === 'number' && Number.isFinite(raw.importedAtMs)
      ? raw.importedAtMs
      : Date.now();
  const importedAtIso =
    typeof raw.importedAtIso === 'string' && raw.importedAtIso
      ? raw.importedAtIso
      : new Date(importedAtMs).toISOString();

  return {
    id,
    fileName,
    importedAtIso,
    importedAtMs,
    userEmail: typeof raw.userEmail === 'string' ? raw.userEmail.slice(0, 160) : '',
    userName: typeof raw.userName === 'string' ? raw.userName.slice(0, 160) : '',
    totalSapRows: typeof raw.totalSapRows === 'number' ? raw.totalSapRows : 0,
    matchedInBase: typeof raw.matchedInBase === 'number' ? raw.matchedInBase : 0,
    updatedCount: typeof raw.updatedCount === 'number' ? raw.updatedCount : 0,
    unchangedCount: typeof raw.unchangedCount === 'number' ? raw.unchangedCount : 0,
    notFoundCount: typeof raw.notFoundCount === 'number' ? raw.notFoundCount : 0,
    inconsistencyCount: typeof raw.inconsistencyCount === 'number' ? raw.inconsistencyCount : 0,
    changes,
  };
}

export function loadLocalSapImportHistory(): SapImportHistoryRecord[] {
  try {
    const raw = localStorage.getItem(LOCAL_SAP_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item, idx) =>
        item && typeof item === 'object'
          ? normalizeSapHistoryEntry(item as Record<string, unknown>, `sapimp_local_${idx + 1}`)
          : null,
      )
      .filter((item): item is SapImportHistoryRecord => Boolean(item))
      .sort((a, b) => b.importedAtMs - a.importedAtMs)
      .slice(0, 100);
  } catch {
    return [];
  }
}

export function saveLocalSapImportHistory(history: SapImportHistoryRecord[]): void {
  try {
    localStorage.setItem(LOCAL_SAP_HISTORY_KEY, JSON.stringify(history.slice(0, 100)));
  } catch (err) {
    console.error('Erro ao salvar histórico SAP no armazenamento local:', err);
  }
}

export async function fetchCloudSapImportHistory(uid: string): Promise<SapImportHistoryRecord[]> {
  const colPath = getUserSapImportsCollectionPath(uid);
  try {
    const q = query(
      collection(db, colPath),
      where('ownerId', '==', uid),
      limit(100),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        const ts = data.importedAt as Timestamp | undefined;
        const ms = ts?.toMillis?.() ?? Date.now();
        return normalizeSapHistoryEntry(
          {
            ...data,
            id: d.id,
            importedAtMs: ms,
            importedAtIso: new Date(ms).toISOString(),
          },
          d.id,
        );
      })
      .filter((item): item is SapImportHistoryRecord => Boolean(item))
      .sort((a, b) => b.importedAtMs - a.importedAtMs);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, colPath);
  }
}

/**
 * Executa atomicamente (em um único writeBatch do Firestore):
 * 1. Atualiza EXCLUSIVAMENTE `volumeRealizadoPiDoses` e `updatedAt` das linhas aptas.
 * 2. Grava o registro imutável de auditoria em `users/{uid}/sapImports/{record.id}`.
 */
export async function applySapUpdatesAndAuditCloud(
  uid: string,
  ops: SapVolumeUpdateOp[],
  record: SapImportHistoryRecord,
): Promise<void> {
  if (ops.length > 490) {
    throw new Error(
      'Limite de 490 atualizações por importação atômica excedido. Divida o relatório SAP em arquivos menores.',
    );
  }

  const planPath = getUserPlanCollectionPath(uid);
  const auditPath = getUserSapImportsCollectionPath(uid);
  const batch = writeBatch(db);

  for (const op of ops) {
    batch.update(doc(db, planPath, op.rowId), {
      volumeRealizadoPiDoses: normalizeCellString(op.newVolumeRealizadoPiDoses, 'volumeRealizadoPiDoses'),
      ...(op.shouldUpdateStatusPi
        ? { statusPi: normalizeCellString(op.newStatusPi, 'statusPi') }
        : {}),
      updatedAt: serverTimestamp(),
    });
  }

  batch.set(doc(db, auditPath, record.id), {
    ownerId: uid,
    fileName: record.fileName.slice(0, 240),
    userEmail: record.userEmail.slice(0, 160),
    userName: record.userName.slice(0, 160),
    totalSapRows: Math.max(0, Math.min(100000, Math.round(record.totalSapRows))),
    matchedInBase: Math.max(0, Math.min(100000, Math.round(record.matchedInBase))),
    updatedCount: Math.max(0, Math.min(100000, Math.round(record.updatedCount))),
    unchangedCount: Math.max(0, Math.min(100000, Math.round(record.unchangedCount))),
    notFoundCount: Math.max(0, Math.min(100000, Math.round(record.notFoundCount))),
    inconsistencyCount: Math.max(0, Math.min(100000, Math.round(record.inconsistencyCount))),
    changes: record.changes.slice(0, 490).map((c) => ({
      rowId: c.rowId.slice(0, 128),
      ordemPi: c.ordemPi.slice(0, 120),
      skuPi: c.skuPi.slice(0, 120),
      produto: c.produto.slice(0, 240),
      previousValue: c.previousValue.slice(0, 64),
      newValue: c.newValue.slice(0, 64),
      previousStatusPi: (c.previousStatusPi ?? '').slice(0, 64),
      newStatusPi: (c.newStatusPi ?? '').slice(0, 64),
    })),
    importedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, auditPath);
  }
}

function normalizeSapPaHistoryEntry(
  raw: Record<string, unknown>,
  fallbackId: string,
): SapPaImportHistoryRecord | null {
  const fileName = typeof raw.fileName === 'string' ? raw.fileName.trim().slice(0, 240) : '';
  if (!fileName) return null;
  const id =
    typeof raw.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(raw.id) ? raw.id : fallbackId;
  const rawChanges = Array.isArray(raw.changes) ? raw.changes : [];
  const changes: SapPaImportAuditChange[] = rawChanges
    .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
    .slice(0, 490)
    .map((c) => ({
      rowId: typeof c.rowId === 'string' ? c.rowId.slice(0, 128) : '',
      ordemPa: typeof c.ordemPa === 'string' ? c.ordemPa.slice(0, 120) : '',
      skuPa: typeof c.skuPa === 'string' ? c.skuPa.slice(0, 120) : '',
      produto: typeof c.produto === 'string' ? c.produto.slice(0, 240) : '',
      previousSh: typeof c.previousSh === 'string' ? c.previousSh.slice(0, 64) : '',
      newSh: typeof c.newSh === 'string' ? c.newSh.slice(0, 64) : '',
      previousDoses: typeof c.previousDoses === 'string' ? c.previousDoses.slice(0, 64) : '',
      newDoses: typeof c.newDoses === 'string' ? c.newDoses.slice(0, 64) : '',
      previousL: typeof c.previousL === 'string' ? c.previousL.slice(0, 64) : '',
      newL: typeof c.newL === 'string' ? c.newL.slice(0, 64) : '',
      previousDataRealizadoPa:
        typeof c.previousDataRealizadoPa === 'string' ? c.previousDataRealizadoPa.slice(0, 32) : '',
      newDataRealizadoPa:
        typeof c.newDataRealizadoPa === 'string' ? c.newDataRealizadoPa.slice(0, 32) : '',
      previousStatusPa:
        typeof c.previousStatusPa === 'string' ? c.previousStatusPa.slice(0, 64) : '',
      newStatusPa: typeof c.newStatusPa === 'string' ? c.newStatusPa.slice(0, 64) : '',
    }));

  const importedAtMs =
    typeof raw.importedAtMs === 'number' && Number.isFinite(raw.importedAtMs)
      ? raw.importedAtMs
      : Date.now();
  const importedAtIso =
    typeof raw.importedAtIso === 'string' && raw.importedAtIso
      ? raw.importedAtIso
      : new Date(importedAtMs).toISOString();

  return {
    id,
    fileName,
    importedAtIso,
    importedAtMs,
    userEmail: typeof raw.userEmail === 'string' ? raw.userEmail.slice(0, 160) : '',
    userName: typeof raw.userName === 'string' ? raw.userName.slice(0, 160) : '',
    totalSapRows: typeof raw.totalSapRows === 'number' ? raw.totalSapRows : 0,
    validatedCount: typeof raw.validatedCount === 'number' ? raw.validatedCount : 0,
    updatedCount: typeof raw.updatedCount === 'number' ? raw.updatedCount : 0,
    unchangedCount: typeof raw.unchangedCount === 'number' ? raw.unchangedCount : 0,
    notFoundCount: typeof raw.notFoundCount === 'number' ? raw.notFoundCount : 0,
    divergenceCount: typeof raw.divergenceCount === 'number' ? raw.divergenceCount : 0,
    changes,
  };
}

export function loadLocalSapPaImportHistory(): SapPaImportHistoryRecord[] {
  try {
    const raw = localStorage.getItem(LOCAL_SAP_PA_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item, idx) =>
        item && typeof item === 'object'
          ? normalizeSapPaHistoryEntry(item as Record<string, unknown>, `sappa_local_${idx + 1}`)
          : null,
      )
      .filter((item): item is SapPaImportHistoryRecord => Boolean(item))
      .sort((a, b) => b.importedAtMs - a.importedAtMs)
      .slice(0, 100);
  } catch {
    return [];
  }
}

export function saveLocalSapPaImportHistory(history: SapPaImportHistoryRecord[]): void {
  try {
    localStorage.setItem(LOCAL_SAP_PA_HISTORY_KEY, JSON.stringify(history.slice(0, 100)));
  } catch (err) {
    console.error('Erro ao salvar histórico SAP PA no armazenamento local:', err);
  }
}

export async function fetchCloudSapPaImportHistory(
  uid: string,
): Promise<SapPaImportHistoryRecord[]> {
  const colPath = getUserSapPaImportsCollectionPath(uid);
  try {
    const q = query(collection(db, colPath), where('ownerId', '==', uid), limit(100));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        const ts = data.importedAt as Timestamp | undefined;
        const ms = ts?.toMillis?.() ?? Date.now();
        return normalizeSapPaHistoryEntry(
          {
            ...data,
            id: d.id,
            importedAtMs: ms,
            importedAtIso: new Date(ms).toISOString(),
          },
          d.id,
        );
      })
      .filter((item): item is SapPaImportHistoryRecord => Boolean(item))
      .sort((a, b) => b.importedAtMs - a.importedAtMs);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, colPath);
  }
}

/**
 * Executa atomicamente (em um único writeBatch do Firestore):
 * 1. Atualiza EXCLUSIVAMENTE `volumePaSh`, `volumePaDoses`, `volumePaL`, (quando válida e distinta) `dataRealizadoPa`, e `updatedAt`.
 * 2. Grava o registro imutável de auditoria em `users/{uid}/sapPaImports/{record.id}`.
 */
export async function applySapPaUpdatesAndAuditCloud(
  uid: string,
  ops: SapPaVolumeUpdateOp[],
  record: SapPaImportHistoryRecord,
): Promise<void> {
  if (ops.length > 490) {
    throw new Error(
      'Limite de 490 atualizações por operação atômica excedido. Divida o relatório SAP em arquivos menores.',
    );
  }

  const planPath = getUserPlanCollectionPath(uid);
  const auditPath = getUserSapPaImportsCollectionPath(uid);
  const batch = writeBatch(db);

  for (const op of ops) {
    batch.update(doc(db, planPath, op.rowId), {
      volumePaSh: normalizeCellString(op.newVolumePaSh, 'volumePaSh'),
      volumePaDoses: normalizeCellString(op.newVolumePaDoses, 'volumePaDoses'),
      volumePaL: normalizeCellString(op.newVolumePaL, 'volumePaL'),
      ...(op.shouldUpdateDate
        ? { dataRealizadoPa: normalizeCellString(op.newDataRealizadoPa, 'dataRealizadoPa') }
        : {}),
      ...(op.shouldUpdateStatusPa
        ? { statusPa: normalizeCellString(op.newStatusPa, 'statusPa') }
        : {}),
      updatedAt: serverTimestamp(),
    });
  }

  batch.set(doc(db, auditPath, record.id), {
    ownerId: uid,
    fileName: record.fileName.slice(0, 240),
    userEmail: record.userEmail.slice(0, 160),
    userName: record.userName.slice(0, 160),
    totalSapRows: Math.max(0, Math.min(100000, Math.round(record.totalSapRows))),
    validatedCount: Math.max(0, Math.min(100000, Math.round(record.validatedCount))),
    updatedCount: Math.max(0, Math.min(100000, Math.round(record.updatedCount))),
    unchangedCount: Math.max(0, Math.min(100000, Math.round(record.unchangedCount))),
    notFoundCount: Math.max(0, Math.min(100000, Math.round(record.notFoundCount))),
    divergenceCount: Math.max(0, Math.min(100000, Math.round(record.divergenceCount))),
    changes: record.changes.slice(0, 490).map((c) => ({
      rowId: c.rowId.slice(0, 128),
      ordemPa: c.ordemPa.slice(0, 120),
      skuPa: c.skuPa.slice(0, 120),
      produto: c.produto.slice(0, 240),
      previousSh: c.previousSh.slice(0, 64),
      newSh: c.newSh.slice(0, 64),
      previousDoses: c.previousDoses.slice(0, 64),
      newDoses: c.newDoses.slice(0, 64),
      previousL: c.previousL.slice(0, 64),
      newL: c.newL.slice(0, 64),
      previousDataRealizadoPa: c.previousDataRealizadoPa.slice(0, 32),
      newDataRealizadoPa: c.newDataRealizadoPa.slice(0, 32),
      previousStatusPa: (c.previousStatusPa ?? '').slice(0, 64),
      newStatusPa: (c.newStatusPa ?? '').slice(0, 64),
    })),
    importedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, auditPath);
  }
}

// -----------------------------------------------------------------------------
// Shared Workspace Collections (RBAC-Protected via Firestore Security Rules)
// -----------------------------------------------------------------------------
const WORKSPACE_ID = 'main';
const WORKSPACE_PLAN_COL = 'workspacePlanRows';
const WORKSPACE_PRODUCTS_COL = 'workspaceProducts';
const WORKSPACE_SAP_PI_COL = 'workspaceSapImports';
const WORKSPACE_SAP_PA_COL = 'workspaceSapPaImports';

function resolveCanonicalUserEmail(userEmail: string): string {
  const liveEmail = auth.currentUser?.email ?? '';
  return (liveEmail || userEmail || '').trim().toLowerCase().slice(0, 100);
}

/**
 * Fila FIFO para gravações em `workspacePlanRows`:
 * garante que criação de Ordens Mistas, edições consecutivas de células PI/PA
 * e atualizações em lote nunca disputem a mesma transação simultaneamente.
 */
let workspaceWriteQueueTail: Promise<void> = Promise.resolve();

function enqueueWorkspaceWrite<T>(task: () => Promise<T>): Promise<T> {
  const run = workspaceWriteQueueTail.then(task, task);
  workspaceWriteQueueTail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function collectPatchFieldNames(patch: PlanRowUpdatePatch, rowOrder?: number): string[] {
  const keys = Object.keys(patch).filter(
    (k) => (patch as Record<string, unknown>)[k] !== undefined,
  );
  if (rowOrder !== undefined) keys.push('rowOrder');
  return keys;
}

function sanitizeMixedOrderGroupId(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().slice(0, 128);
  return /^[a-zA-Z0-9_-]*$/.test(trimmed) ? trimmed : '';
}

function sanitizeMixedOrderDestination(raw: unknown): MixedOrderDestination | '' {
  return raw === 'exportacao' || raw === 'nacional' ? raw : '';
}

function sanitizeMixedOrderMarket(raw: unknown): MixedOrderMarket | '' {
  return raw === 'PY' || raw === 'EU' || raw === 'BR' ? raw : '';
}

function sanitizeMixedOrderTotalPiDoses(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0, 64);
}

function buildWorkspaceCreatePayload(uid: string, userEmail: string, row: PlanRow) {
  const fields = extractFields(row);
  const groupId = sanitizeMixedOrderGroupId(row.mixedOrderGroupId);
  const destination = sanitizeMixedOrderDestination(row.mixedOrderDestination);
  const market = sanitizeMixedOrderMarket(row.mixedOrderMarket);
  const totalPiDoses = sanitizeMixedOrderTotalPiDoses(row.mixedOrderTotalPiDoses);

  const payload: Record<string, unknown> = {
    workspaceId: WORKSPACE_ID,
    ownerId: uid,
    updatedByEmail: resolveCanonicalUserEmail(userEmail),
    rowOrder: Math.max(0, Math.min(10000000, Math.round(row.rowOrder))),
    ...fields,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (groupId) {
    payload.mixedOrderGroupId = groupId;
    payload.mixedOrderDestination = destination;
    payload.mixedOrderMarket = market;
    payload.mixedOrderTotalPiDoses = totalPiDoses;
  }

  return payload;
}

function buildWorkspaceUpdatePayload(
  userEmail: string,
  patch: PlanRowUpdatePatch,
  rowOrder?: number,
) {
  const payload: Record<string, unknown> = {
    updatedByEmail: resolveCanonicalUserEmail(userEmail),
    updatedAt: serverTimestamp(),
  };
  for (const key of PLAN_COLUMN_KEYS) {
    if (patch[key] !== undefined) {
      payload[key] = normalizeCellString(patch[key], key);
    }
  }
  if (patch.mixedOrderGroupId !== undefined) {
    payload.mixedOrderGroupId = sanitizeMixedOrderGroupId(patch.mixedOrderGroupId);
  }
  if (patch.mixedOrderDestination !== undefined) {
    payload.mixedOrderDestination = sanitizeMixedOrderDestination(patch.mixedOrderDestination);
  }
  if (patch.mixedOrderMarket !== undefined) {
    payload.mixedOrderMarket = sanitizeMixedOrderMarket(patch.mixedOrderMarket);
  }
  if (patch.mixedOrderTotalPiDoses !== undefined) {
    payload.mixedOrderTotalPiDoses = sanitizeMixedOrderTotalPiDoses(patch.mixedOrderTotalPiDoses);
  }
  if (rowOrder !== undefined) {
    payload.rowOrder = Math.max(0, Math.min(10000000, Math.round(rowOrder)));
  }
  return payload;
}

export class RowConflictError extends Error {
  readonly conflict: RowEditConflict;

  constructor(conflict: RowEditConflict) {
    super('Conflito de edição simultânea detectado neste registro.');
    this.name = 'RowConflictError';
    this.conflict = conflict;
  }
}

function mapWorkspaceRowDoc(id: string, data: Record<string, unknown>): PlanRow {
  const fields = {} as PlanRowFields;
  for (const key of PLAN_COLUMN_KEYS) {
    fields[key] = normalizeCellString(data[key], key);
  }
  const createdAtTs = data.createdAt as Timestamp | undefined;
  const updatedAtTs = data.updatedAt as Timestamp | undefined;
  const mixedOrderGroupId = sanitizeMixedOrderGroupId(data.mixedOrderGroupId);
  const mixedOrderDestination = sanitizeMixedOrderDestination(data.mixedOrderDestination);
  const mixedOrderMarket = sanitizeMixedOrderMarket(data.mixedOrderMarket);
  const mixedOrderTotalPiDoses = sanitizeMixedOrderTotalPiDoses(data.mixedOrderTotalPiDoses);

  return {
    id,
    rowOrder: typeof data.rowOrder === 'number' ? data.rowOrder : 0,
    ...fields,
    ...(mixedOrderGroupId
      ? {
          mixedOrderGroupId,
          mixedOrderDestination,
          mixedOrderMarket,
          mixedOrderTotalPiDoses,
        }
      : {}),
    createdAtMs: createdAtTs?.toMillis?.() ?? 0,
    updatedAtMs: updatedAtTs?.toMillis?.() ?? 0,
    updatedByEmail: typeof data.updatedByEmail === 'string' ? data.updatedByEmail : '',
  };
}

export interface WorkspaceRowsSnapshot {
  rows: PlanRow[];
  fromCache: boolean;
  hasPendingWrites: boolean;
}

export function subscribeWorkspaceRows(
  onData: (snapshot: WorkspaceRowsSnapshot) => void,
  onError: (error: unknown) => void,
): Unsubscribe {
  const q = query(
    collection(db, WORKSPACE_PLAN_COL),
    where('workspaceId', '==', WORKSPACE_ID),
    limit(2000),
  );
  return onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snap) => {
      const rows = snap.docs
        .map((d) => mapWorkspaceRowDoc(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => a.rowOrder - b.rowOrder || a.id.localeCompare(b.id));
      onData({
        rows,
        fromCache: snap.metadata.fromCache,
        hasPendingWrites: snap.metadata.hasPendingWrites,
      });
    },
    (error) => {
      console.error('Workspace rows listener error:', error);
      onError(error);
    },
  );
}

export async function fetchWorkspaceRows(): Promise<PlanRow[]> {
  try {
    const q = query(
      collection(db, WORKSPACE_PLAN_COL),
      where('workspaceId', '==', WORKSPACE_ID),
      orderBy('rowOrder', 'asc'),
      limit(2000),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => mapWorkspaceRowDoc(d.id, d.data() as Record<string, unknown>));
  } catch (error) {
    // Fallback without composite index in case index is still building
    try {
      const qFallback = query(
        collection(db, WORKSPACE_PLAN_COL),
        where('workspaceId', '==', WORKSPACE_ID),
        limit(2000),
      );
      const snap = await getDocs(qFallback);
      return snap.docs
        .map((d) => mapWorkspaceRowDoc(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => a.rowOrder - b.rowOrder || a.id.localeCompare(b.id));
    } catch (innerError) {
      handleFirestoreError(innerError, OperationType.LIST, WORKSPACE_PLAN_COL);
    }
    throw error;
  }
}

export async function countWorkspaceRowsOnServer(): Promise<number> {
  try {
    const q = query(
      collection(db, WORKSPACE_PLAN_COL),
      where('workspaceId', '==', WORKSPACE_ID),
      limit(2000),
    );
    const snap = await getDocs(q);
    return snap.size;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, WORKSPACE_PLAN_COL);
  }
}

export async function createWorkspaceRow(
  uid: string,
  userEmail: string,
  row: PlanRow,
): Promise<void> {
  return enqueueWorkspaceWrite(async () => {
    const docPath = `${WORKSPACE_PLAN_COL}/${row.id}`;
    try {
      await setDoc(doc(db, WORKSPACE_PLAN_COL, row.id), buildWorkspaceCreatePayload(uid, userEmail, row));
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, docPath, {
        rowIds: [row.id],
        fields: row.mixedOrderGroupId ? ['mixedOrderGroupId'] : [],
      });
    }
  });
}

export async function updateWorkspaceRowFields(
  userEmail: string,
  rowId: string,
  patch: PlanRowUpdatePatch,
  rowOrder?: number,
): Promise<void> {
  return enqueueWorkspaceWrite(async () => {
    const docPath = `${WORKSPACE_PLAN_COL}/${rowId}`;
    try {
      await updateDoc(
        doc(db, WORKSPACE_PLAN_COL, rowId),
        buildWorkspaceUpdatePayload(userEmail, patch, rowOrder),
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, docPath, {
        rowIds: [rowId],
        fields: collectPatchFieldNames(patch, rowOrder),
      });
    }
  });
}

function isTransientVersionConflictError(error: unknown): boolean {
  const code =
    typeof error === 'object' && error !== null && 'code' in error && typeof (error as { code?: unknown }).code === 'string'
      ? (error as { code: string }).code.toLowerCase()
      : '';
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  const combined = `${code} ${msg}`;
  return (
    combined.includes('aborted') ||
    combined.includes('failed-precondition') ||
    combined.includes('currentdocument')
  );
}

async function runWithVersionConflictRetry<T>(task: () => Promise<T>, maxRetries = 1): Promise<T> {
  let attempt = 0;
  for (;;) {
    try {
      return await task();
    } catch (error) {
      if (error instanceof RowConflictError) {
        throw error;
      }
      if (attempt < maxRetries && isTransientVersionConflictError(error)) {
        attempt += 1;
        await new Promise((resolve) => setTimeout(resolve, 140 * attempt));
        continue;
      }
      throw error;
    }
  }
}

/**
 * Atualização transacional com controle de concorrência otimista (OCC).
 * Lê a versão autoritativa do documento no servidor antes de gravar:
 * se outro usuário alterou ou excluiu o registro desde a leitura base,
 * aborta sem sobrescrever e lança `RowConflictError` com o diff exato.
 */
export async function updateWorkspaceRowWithConflictCheck(params: {
  userEmail: string;
  rowId: string;
  patch: PlanRowUpdatePatch;
  baseFields: Partial<PlanRowFields>;
  expectedUpdatedAtMs?: number;
  forceOverwrite?: boolean;
  rowOrder?: number;
}): Promise<void> {
  return enqueueWorkspaceWrite(async () => {
    const docPath = `${WORKSPACE_PLAN_COL}/${params.rowId}`;
    const ref = doc(db, WORKSPACE_PLAN_COL, params.rowId);
    const canonicalEmail = resolveCanonicalUserEmail(params.userEmail);
    try {
      await runWithVersionConflictRetry(() =>
        runTransaction(db, async (tx) => {
          const snap = await tx.get(ref);
          const serverRow = snap.exists()
            ? mapWorkspaceRowDoc(snap.id, snap.data() as Record<string, unknown>)
            : null;

          if (!params.forceOverwrite) {
            const conflict = detectRowEditConflict({
              rowId: params.rowId,
              editorEmail: canonicalEmail,
              expectedUpdatedAtMs: params.expectedUpdatedAtMs,
              baseFields: params.baseFields,
              attemptedPatch: params.patch,
              serverRow,
            });
            if (conflict) {
              throw new RowConflictError(conflict);
            }
          } else if (!serverRow) {
            throw new RowConflictError({
              reason: 'deleted',
              rowId: params.rowId,
              rowLabel: params.rowId,
              serverUpdatedByEmail: '',
              serverUpdatedAtMs: Date.now(),
              conflictFields: [],
              attemptedPatch: params.patch,
              serverRow: null,
            });
          }

          tx.update(ref, buildWorkspaceUpdatePayload(canonicalEmail, params.patch, params.rowOrder));
        }),
      );
    } catch (error) {
      if (error instanceof RowConflictError) {
        throw error;
      }
      handleFirestoreError(error, OperationType.UPDATE, docPath, {
        rowIds: [params.rowId],
        fields: collectPatchFieldNames(params.patch, params.rowOrder),
      });
    }
  });
}

/**
 * Atualização transacional atômica para 2 linhas vinculadas de uma Ordem Mista
 * com controle de concorrência otimista (OCC) em ambos os registros.
 */
export async function updateLinkedWorkspaceRowsWithConflictCheck(params: {
  userEmail: string;
  updates: Array<{
    rowId: string;
    patch: PlanRowUpdatePatch;
    baseFields: Partial<PlanRowFields>;
    expectedUpdatedAtMs?: number;
  }>;
  forceOverwrite?: boolean;
}): Promise<void> {
  if (params.updates.length === 0) return;

  // Deduplicate defensively by rowId so a single transaction never updates the same doc twice
  const mergedUpdatesMap = new Map<
    string,
    {
      rowId: string;
      patch: PlanRowUpdatePatch;
      baseFields: Partial<PlanRowFields>;
      expectedUpdatedAtMs?: number;
    }
  >();
  for (const item of params.updates) {
    const existing = mergedUpdatesMap.get(item.rowId);
    if (existing) {
      mergedUpdatesMap.set(item.rowId, {
        ...existing,
        patch: { ...existing.patch, ...item.patch },
      });
    } else {
      mergedUpdatesMap.set(item.rowId, item);
    }
  }
  const dedupedUpdates = Array.from(mergedUpdatesMap.values());

  if (dedupedUpdates.length === 1) {
    const only = dedupedUpdates[0];
    return updateWorkspaceRowWithConflictCheck({
      userEmail: params.userEmail,
      rowId: only.rowId,
      patch: only.patch,
      baseFields: only.baseFields,
      expectedUpdatedAtMs: only.expectedUpdatedAtMs,
      forceOverwrite: params.forceOverwrite,
    });
  }

  return enqueueWorkspaceWrite(async () => {
    const rowIds = dedupedUpdates.map((u) => u.rowId);
    const fields = dedupedUpdates.flatMap((u) => collectPatchFieldNames(u.patch));
    const docPath = `${WORKSPACE_PLAN_COL}/${dedupedUpdates[0].rowId}`;
    const canonicalEmail = resolveCanonicalUserEmail(params.userEmail);
    try {
      await runWithVersionConflictRetry(() =>
        runTransaction(db, async (tx) => {
          const refs = dedupedUpdates.map((u) => doc(db, WORKSPACE_PLAN_COL, u.rowId));
          const snaps = await Promise.all(refs.map((r) => tx.get(r)));

          for (let i = 0; i < dedupedUpdates.length; i += 1) {
            const u = dedupedUpdates[i];
            const snap = snaps[i];
            const serverRow = snap.exists()
              ? mapWorkspaceRowDoc(snap.id, snap.data() as Record<string, unknown>)
              : null;

            if (!params.forceOverwrite) {
              const conflict = detectRowEditConflict({
                rowId: u.rowId,
                editorEmail: canonicalEmail,
                expectedUpdatedAtMs: u.expectedUpdatedAtMs,
                baseFields: u.baseFields,
                attemptedPatch: u.patch,
                serverRow,
              });
              if (conflict) {
                throw new RowConflictError(conflict);
              }
            } else if (!serverRow) {
              throw new RowConflictError({
                reason: 'deleted',
                rowId: u.rowId,
                rowLabel: u.rowId,
                serverUpdatedByEmail: '',
                serverUpdatedAtMs: Date.now(),
                conflictFields: [],
                attemptedPatch: u.patch,
                serverRow: null,
              });
            }
          }

          for (let i = 0; i < dedupedUpdates.length; i += 1) {
            const u = dedupedUpdates[i];
            tx.update(refs[i], buildWorkspaceUpdatePayload(canonicalEmail, u.patch));
          }
        }),
      );
    } catch (error) {
      if (error instanceof RowConflictError) {
        throw error;
      }
      handleFirestoreError(error, OperationType.UPDATE, docPath, {
        rowIds,
        fields,
      });
    }
  });
}

/**
 * Verifica no servidor se algum registro de uma edição em massa foi alterado
 * simultaneamente por outro usuário antes de efetuar o commit em lote.
 */
export async function detectBatchWorkspaceConflict(params: {
  userEmail: string;
  updates: Array<{
    id: string;
    patch: PlanRowUpdatePatch;
    baseFields: Partial<PlanRowFields>;
    expectedUpdatedAtMs?: number;
  }>;
}): Promise<RowEditConflict | null> {
  const canonicalEmail = resolveCanonicalUserEmail(params.userEmail);
  const targets = params.updates.slice(0, 25);
  try {
    const snaps = await Promise.all(
      targets.map((u) => getDoc(doc(db, WORKSPACE_PLAN_COL, u.id))),
    );
    for (let i = 0; i < targets.length; i += 1) {
      const target = targets[i];
      const snap = snaps[i];
      const serverRow = snap.exists()
        ? mapWorkspaceRowDoc(snap.id, snap.data() as Record<string, unknown>)
        : null;
      const conflict = detectRowEditConflict({
        rowId: target.id,
        editorEmail: canonicalEmail,
        expectedUpdatedAtMs: target.expectedUpdatedAtMs,
        baseFields: target.baseFields,
        attemptedPatch: target.patch,
        serverRow,
      });
      if (conflict) return conflict;
    }
    return null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, WORKSPACE_PLAN_COL, {
      rowIds: targets.map((t) => t.id),
      fields: targets.flatMap((t) => collectPatchFieldNames(t.patch)),
    });
  }
}

export async function deleteWorkspaceRow(rowId: string): Promise<void> {
  return enqueueWorkspaceWrite(async () => {
    const docPath = `${WORKSPACE_PLAN_COL}/${rowId}`;
    try {
      await deleteDoc(doc(db, WORKSPACE_PLAN_COL, rowId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, docPath, {
        rowIds: [rowId],
      });
    }
  });
}

export async function batchUpsertWorkspaceRows(
  uid: string,
  userEmail: string,
  creates: PlanRow[],
  updates: { id: string; patch: PlanRowUpdatePatch; rowOrder?: number }[],
): Promise<void> {
  return enqueueWorkspaceWrite(async () => {
    const ops: Array<
      | { kind: 'create'; row: PlanRow }
      | { kind: 'update'; id: string; patch: PlanRowUpdatePatch; rowOrder?: number }
    > = [
      ...creates.map((row) => ({ kind: 'create' as const, row })),
      ...updates.map((u) => ({ kind: 'update' as const, ...u })),
    ];

    for (let i = 0; i < ops.length; i += BATCH_LIMIT) {
      const chunk = ops.slice(i, i + BATCH_LIMIT);
      const batch = writeBatch(db);
      const chunkRowIds: string[] = [];
      const chunkFields: string[] = [];
      for (const op of chunk) {
        if (op.kind === 'create') {
          chunkRowIds.push(op.row.id);
          batch.set(
            doc(db, WORKSPACE_PLAN_COL, op.row.id),
            buildWorkspaceCreatePayload(uid, userEmail, op.row),
          );
        } else {
          chunkRowIds.push(op.id);
          chunkFields.push(...collectPatchFieldNames(op.patch, op.rowOrder));
          batch.update(
            doc(db, WORKSPACE_PLAN_COL, op.id),
            buildWorkspaceUpdatePayload(userEmail, op.patch, op.rowOrder),
          );
        }
      }
      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, WORKSPACE_PLAN_COL, {
          rowIds: chunkRowIds,
          fields: chunkFields,
        });
      }
    }
  });
}

export async function batchDeleteWorkspaceRows(rowIds: string[]): Promise<void> {
  return enqueueWorkspaceWrite(async () => {
    for (let i = 0; i < rowIds.length; i += BATCH_LIMIT) {
      const chunk = rowIds.slice(i, i + BATCH_LIMIT);
      const batch = writeBatch(db);
      for (const id of chunk) {
        batch.delete(doc(db, WORKSPACE_PLAN_COL, id));
      }
      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, WORKSPACE_PLAN_COL, {
          rowIds: chunk,
        });
      }
    }
  });
}

/**
 * Exclui linhas selecionadas e desvincula atomicamente eventuais linhas remanescentes
 * de Ordens Mistas cujas parceiras foram excluídas, preservando todos os dados das sobreviventes.
 */
export async function deleteAndUnlinkWorkspaceRows(
  userEmail: string,
  deleteIds: string[],
  unlinkUpdates: Array<{ id: string; patch: PlanRowUpdatePatch }>,
): Promise<void> {
  return enqueueWorkspaceWrite(async () => {
    const ops: Array<
      | { kind: 'delete'; id: string }
      | { kind: 'unlink'; id: string; patch: PlanRowUpdatePatch }
    > = [
      ...deleteIds.map((id) => ({ kind: 'delete' as const, id })),
      ...unlinkUpdates.map((u) => ({ kind: 'unlink' as const, id: u.id, patch: u.patch })),
    ];

    for (let i = 0; i < ops.length; i += BATCH_LIMIT) {
      const chunk = ops.slice(i, i + BATCH_LIMIT);
      const batch = writeBatch(db);
      const chunkRowIds: string[] = [];
      const chunkFields: string[] = [];
      for (const op of chunk) {
        chunkRowIds.push(op.id);
        if (op.kind === 'delete') {
          batch.delete(doc(db, WORKSPACE_PLAN_COL, op.id));
        } else {
          chunkFields.push(...collectPatchFieldNames(op.patch));
          batch.update(
            doc(db, WORKSPACE_PLAN_COL, op.id),
            buildWorkspaceUpdatePayload(userEmail, op.patch),
          );
        }
      }
      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, WORKSPACE_PLAN_COL, {
          rowIds: chunkRowIds,
          fields: chunkFields,
        });
      }
    }
  });
}

export function subscribeWorkspaceProducts(
  onData: (snapshot: {
    products: ProductCatalogEntry[];
    fromCache: boolean;
    hasPendingWrites: boolean;
  }) => void,
  onError: (error: unknown) => void,
): Unsubscribe {
  const q = query(
    collection(db, WORKSPACE_PRODUCTS_COL),
    where('workspaceId', '==', WORKSPACE_ID),
    limit(200),
  );
  return onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snap) => {
      const products = snap.docs
        .map((d) => normalizeProductEntry({ ...d.data(), id: d.id }, d.id))
        .filter((item): item is ProductCatalogEntry => Boolean(item))
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
      onData({
        products,
        fromCache: snap.metadata.fromCache,
        hasPendingWrites: snap.metadata.hasPendingWrites,
      });
    },
    (error) => {
      console.error('Workspace products listener error:', error);
      onError(error);
    },
  );
}

export async function fetchWorkspaceProducts(): Promise<ProductCatalogEntry[]> {
  try {
    const q = query(
      collection(db, WORKSPACE_PRODUCTS_COL),
      where('workspaceId', '==', WORKSPACE_ID),
      limit(200),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => normalizeProductEntry({ ...d.data(), id: d.id }, d.id))
      .filter((item): item is ProductCatalogEntry => Boolean(item));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, WORKSPACE_PRODUCTS_COL);
  }
}

export async function saveWorkspaceProduct(
  uid: string,
  userEmail: string,
  product: ProductCatalogEntry,
  isNew: boolean,
): Promise<void> {
  const docPath = `${WORKSPACE_PRODUCTS_COL}/${product.id}`;
  const cleanEmail = resolveCanonicalUserEmail(userEmail);
  const cleanVariants = product.skuPaVariants
    .map((v) => ({
      market: v.market.trim().slice(0, 60),
      skuPa: v.skuPa.trim().slice(0, 120),
    }))
    .filter((v) => v.market !== '' && v.skuPa !== '')
    .slice(0, 20);
  const cleanAliases = Array.from(
    new Set((product.sapAliases ?? []).map((a) => a.trim().slice(0, 240)).filter(Boolean)),
  ).slice(0, 30);
  try {
    if (isNew) {
      await setDoc(doc(db, WORKSPACE_PRODUCTS_COL, product.id), {
        workspaceId: WORKSPACE_ID,
        ownerId: uid,
        updatedByEmail: cleanEmail,
        name: product.name.trim().slice(0, 240),
        skuPi: product.skuPi.trim().slice(0, 120),
        skuPaNacional: product.skuPaNacional.trim().slice(0, 120),
        skuPaVariants: cleanVariants,
        volumePadraoPi: product.volumePadraoPi.trim().slice(0, 64),
        sapAliases: cleanAliases,
        isSystemDefault: Boolean(product.isSystemDefault),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, WORKSPACE_PRODUCTS_COL, product.id), {
        updatedByEmail: cleanEmail,
        name: product.name.trim().slice(0, 240),
        skuPi: product.skuPi.trim().slice(0, 120),
        skuPaNacional: product.skuPaNacional.trim().slice(0, 120),
        skuPaVariants: cleanVariants,
        volumePadraoPi: product.volumePadraoPi.trim().slice(0, 64),
        sapAliases: cleanAliases,
        isSystemDefault: Boolean(product.isSystemDefault),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, docPath);
  }
}

export async function batchSeedWorkspaceProducts(
  uid: string,
  userEmail: string,
  products: ProductCatalogEntry[],
): Promise<void> {
  const cleanEmail = resolveCanonicalUserEmail(userEmail);
  const batch = writeBatch(db);
  for (const product of products.slice(0, 200)) {
    const cleanVariants = product.skuPaVariants
      .map((v) => ({
        market: v.market.trim().slice(0, 60),
        skuPa: v.skuPa.trim().slice(0, 120),
      }))
      .filter((v) => v.market !== '' && v.skuPa !== '')
      .slice(0, 20);
    const cleanAliases = Array.from(
      new Set((product.sapAliases ?? []).map((a) => a.trim().slice(0, 240)).filter(Boolean)),
    ).slice(0, 30);
    batch.set(doc(db, WORKSPACE_PRODUCTS_COL, product.id), {
      workspaceId: WORKSPACE_ID,
      ownerId: uid,
      updatedByEmail: cleanEmail,
      name: product.name.trim().slice(0, 240),
      skuPi: product.skuPi.trim().slice(0, 120),
      skuPaNacional: product.skuPaNacional.trim().slice(0, 120),
      skuPaVariants: cleanVariants,
      volumePadraoPi: product.volumePadraoPi.trim().slice(0, 64),
      sapAliases: cleanAliases,
      isSystemDefault: Boolean(product.isSystemDefault),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, WORKSPACE_PRODUCTS_COL);
  }
}

export async function deleteWorkspaceProduct(productId: string): Promise<void> {
  const docPath = `${WORKSPACE_PRODUCTS_COL}/${productId}`;
  try {
    await deleteDoc(doc(db, WORKSPACE_PRODUCTS_COL, productId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export function subscribeWorkspaceSapImportHistory(
  onData: (records: SapImportHistoryRecord[]) => void,
  onError?: (error: unknown) => void,
): Unsubscribe {
  const q = query(
    collection(db, WORKSPACE_SAP_PI_COL),
    where('workspaceId', '==', WORKSPACE_ID),
    limit(100),
  );
  return onSnapshot(
    q,
    (snap) => {
      const records = snap.docs
        .map((d) => {
          const data = d.data();
          const ts = data.importedAt as Timestamp | undefined;
          const ms = ts?.toMillis?.() ?? Date.now();
          return normalizeSapHistoryEntry(
            {
              ...data,
              id: d.id,
              importedAtMs: ms,
              importedAtIso: new Date(ms).toISOString(),
            },
            d.id,
          );
        })
        .filter((item): item is SapImportHistoryRecord => Boolean(item))
        .sort((a, b) => b.importedAtMs - a.importedAtMs);
      onData(records);
    },
    (error) => {
      console.error('Workspace SAP PI history listener error:', error);
      onError?.(error);
    },
  );
}

export async function fetchWorkspaceSapImportHistory(): Promise<SapImportHistoryRecord[]> {
  try {
    const q = query(
      collection(db, WORKSPACE_SAP_PI_COL),
      where('workspaceId', '==', WORKSPACE_ID),
      limit(100),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        const ts = data.importedAt as Timestamp | undefined;
        const ms = ts?.toMillis?.() ?? Date.now();
        return normalizeSapHistoryEntry(
          {
            ...data,
            id: d.id,
            importedAtMs: ms,
            importedAtIso: new Date(ms).toISOString(),
          },
          d.id,
        );
      })
      .filter((item): item is SapImportHistoryRecord => Boolean(item))
      .sort((a, b) => b.importedAtMs - a.importedAtMs);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, WORKSPACE_SAP_PI_COL);
  }
}

export async function applySapUpdatesAndAuditWorkspace(
  uid: string,
  userEmail: string,
  ops: SapVolumeUpdateOp[],
  record: SapImportHistoryRecord,
): Promise<void> {
  if (ops.length > 490) {
    throw new Error(
      'Limite de 490 atualizações por importação atômica excedido. Divida o relatório SAP em arquivos menores.',
    );
  }
  return enqueueWorkspaceWrite(async () => {
    const cleanEmail = resolveCanonicalUserEmail(userEmail);
    const batch = writeBatch(db);
    for (const op of ops) {
      batch.update(doc(db, WORKSPACE_PLAN_COL, op.rowId), {
        updatedByEmail: cleanEmail,
        volumeRealizadoPiDoses: normalizeCellString(op.newVolumeRealizadoPiDoses, 'volumeRealizadoPiDoses'),
        ...(op.shouldUpdateStatusPi
          ? { statusPi: normalizeCellString(op.newStatusPi, 'statusPi') }
          : {}),
        updatedAt: serverTimestamp(),
      });
    }
    batch.set(doc(db, WORKSPACE_SAP_PI_COL, record.id), {
      workspaceId: WORKSPACE_ID,
      ownerId: uid,
      fileName: record.fileName.slice(0, 240),
      userEmail: cleanEmail,
      userName: record.userName.slice(0, 160),
      totalSapRows: Math.max(0, Math.min(100000, Math.round(record.totalSapRows))),
      matchedInBase: Math.max(0, Math.min(100000, Math.round(record.matchedInBase))),
      updatedCount: Math.max(0, Math.min(100000, Math.round(record.updatedCount))),
      unchangedCount: Math.max(0, Math.min(100000, Math.round(record.unchangedCount))),
      notFoundCount: Math.max(0, Math.min(100000, Math.round(record.notFoundCount))),
      inconsistencyCount: Math.max(0, Math.min(100000, Math.round(record.inconsistencyCount))),
      changes: record.changes.slice(0, 490).map((c) => ({
        rowId: c.rowId.slice(0, 128),
        ordemPi: c.ordemPi.slice(0, 120),
        skuPi: c.skuPi.slice(0, 120),
        produto: c.produto.slice(0, 240),
        previousValue: c.previousValue.slice(0, 64),
        newValue: c.newValue.slice(0, 64),
        previousStatusPi: (c.previousStatusPi ?? '').slice(0, 64),
        newStatusPi: (c.newStatusPi ?? '').slice(0, 64),
      })),
      importedAt: serverTimestamp(),
    });
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, WORKSPACE_SAP_PI_COL, {
        rowIds: ops.map((o) => o.rowId),
        fields: ['volumeRealizadoPiDoses', 'statusPi'],
      });
    }
  });
}

export function subscribeWorkspaceSapPaImportHistory(
  onData: (records: SapPaImportHistoryRecord[]) => void,
  onError?: (error: unknown) => void,
): Unsubscribe {
  const q = query(
    collection(db, WORKSPACE_SAP_PA_COL),
    where('workspaceId', '==', WORKSPACE_ID),
    limit(100),
  );
  return onSnapshot(
    q,
    (snap) => {
      const records = snap.docs
        .map((d) => {
          const data = d.data();
          const ts = data.importedAt as Timestamp | undefined;
          const ms = ts?.toMillis?.() ?? Date.now();
          return normalizeSapPaHistoryEntry(
            {
              ...data,
              id: d.id,
              importedAtMs: ms,
              importedAtIso: new Date(ms).toISOString(),
            },
            d.id,
          );
        })
        .filter((item): item is SapPaImportHistoryRecord => Boolean(item))
        .sort((a, b) => b.importedAtMs - a.importedAtMs);
      onData(records);
    },
    (error) => {
      console.error('Workspace SAP PA history listener error:', error);
      onError?.(error);
    },
  );
}

export async function fetchWorkspaceSapPaImportHistory(): Promise<SapPaImportHistoryRecord[]> {
  try {
    const q = query(
      collection(db, WORKSPACE_SAP_PA_COL),
      where('workspaceId', '==', WORKSPACE_ID),
      limit(100),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        const ts = data.importedAt as Timestamp | undefined;
        const ms = ts?.toMillis?.() ?? Date.now();
        return normalizeSapPaHistoryEntry(
          {
            ...data,
            id: d.id,
            importedAtMs: ms,
            importedAtIso: new Date(ms).toISOString(),
          },
          d.id,
        );
      })
      .filter((item): item is SapPaImportHistoryRecord => Boolean(item))
      .sort((a, b) => b.importedAtMs - a.importedAtMs);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, WORKSPACE_SAP_PA_COL);
  }
}

export async function applySapPaUpdatesAndAuditWorkspace(
  uid: string,
  userEmail: string,
  ops: SapPaVolumeUpdateOp[],
  record: SapPaImportHistoryRecord,
): Promise<void> {
  if (ops.length > 490) {
    throw new Error(
      'Limite de 490 atualizações por operação atômica excedido. Divida o relatório SAP em arquivos menores.',
    );
  }
  return enqueueWorkspaceWrite(async () => {
    const cleanEmail = resolveCanonicalUserEmail(userEmail);
    const batch = writeBatch(db);
    for (const op of ops) {
      batch.update(doc(db, WORKSPACE_PLAN_COL, op.rowId), {
        updatedByEmail: cleanEmail,
        volumePaSh: normalizeCellString(op.newVolumePaSh, 'volumePaSh'),
        volumePaDoses: normalizeCellString(op.newVolumePaDoses, 'volumePaDoses'),
        volumePaL: normalizeCellString(op.newVolumePaL, 'volumePaL'),
        ...(op.shouldUpdateDate
          ? { dataRealizadoPa: normalizeCellString(op.newDataRealizadoPa, 'dataRealizadoPa') }
          : {}),
        ...(op.shouldUpdateStatusPa
          ? { statusPa: normalizeCellString(op.newStatusPa, 'statusPa') }
          : {}),
        updatedAt: serverTimestamp(),
      });
    }
    batch.set(doc(db, WORKSPACE_SAP_PA_COL, record.id), {
      workspaceId: WORKSPACE_ID,
      ownerId: uid,
      fileName: record.fileName.slice(0, 240),
      userEmail: cleanEmail,
      userName: record.userName.slice(0, 160),
      totalSapRows: Math.max(0, Math.min(100000, Math.round(record.totalSapRows))),
      validatedCount: Math.max(0, Math.min(100000, Math.round(record.validatedCount))),
      updatedCount: Math.max(0, Math.min(100000, Math.round(record.updatedCount))),
      unchangedCount: Math.max(0, Math.min(100000, Math.round(record.unchangedCount))),
      notFoundCount: Math.max(0, Math.min(100000, Math.round(record.notFoundCount))),
      divergenceCount: Math.max(0, Math.min(100000, Math.round(record.divergenceCount))),
      changes: record.changes.slice(0, 490).map((c) => ({
        rowId: c.rowId.slice(0, 128),
        ordemPa: c.ordemPa.slice(0, 120),
        skuPa: c.skuPa.slice(0, 120),
        produto: c.produto.slice(0, 240),
        previousSh: c.previousSh.slice(0, 64),
        newSh: c.newSh.slice(0, 64),
        previousDoses: c.previousDoses.slice(0, 64),
        newDoses: c.newDoses.slice(0, 64),
        previousL: c.previousL.slice(0, 64),
        newL: c.newL.slice(0, 64),
        previousDataRealizadoPa: c.previousDataRealizadoPa.slice(0, 32),
        newDataRealizadoPa: c.newDataRealizadoPa.slice(0, 32),
        previousStatusPa: (c.previousStatusPa ?? '').slice(0, 64),
        newStatusPa: (c.newStatusPa ?? '').slice(0, 64),
      })),
      importedAt: serverTimestamp(),
    });
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, WORKSPACE_SAP_PA_COL, {
        rowIds: ops.map((o) => o.rowId),
        fields: ['volumePaSh', 'volumePaDoses', 'volumePaL', 'dataRealizadoPa', 'statusPa'],
      });
    }
  });
}

