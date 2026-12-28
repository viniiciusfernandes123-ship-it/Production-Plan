import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  WORKSPACE_ID,
  type AuditActionType,
  type AuditLogEntry,
  type AuditTargetType,
  type AuthorizedUserRecord,
  type UserRole,
} from '../types/access';
import {
  emailToDocId,
  formatRoleLabel,
  isRoleValid,
  isValidEmailAddress,
  normalizeEmail,
} from '../utils/accessControlLogic';

const AUTHORIZED_USERS_COL = 'authorizedUsers';
const AUDIT_LOGS_COL = 'auditLogs';

function generateAuditId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `aud_${Date.now()}_${rand}`;
}

function mapAuthorizedUserDoc(id: string, data: Record<string, unknown>): AuthorizedUserRecord | null {
  const email = typeof data.email === 'string' ? normalizeEmail(data.email) : '';
  const role = isRoleValid(data.role) ? data.role : null;
  if (!email || !role) return null;
  const createdTs = data.createdAt as Timestamp | undefined;
  const updatedTs = data.updatedAt as Timestamp | undefined;
  return {
    id,
    email,
    role,
    active: Boolean(data.active),
    displayName: typeof data.displayName === 'string' ? data.displayName.slice(0, 160) : '',
    createdByEmail: typeof data.createdByEmail === 'string' ? data.createdByEmail.slice(0, 100) : '',
    updatedByEmail: typeof data.updatedByEmail === 'string' ? data.updatedByEmail.slice(0, 100) : '',
    createdAtMs: createdTs?.toMillis?.() ?? Date.now(),
    updatedAtMs: updatedTs?.toMillis?.() ?? Date.now(),
  };
}

function mapAuditLogDoc(id: string, data: Record<string, unknown>): AuditLogEntry {
  const ts = data.createdAt as Timestamp | undefined;
  return {
    id,
    actorUid: typeof data.actorUid === 'string' ? data.actorUid : '',
    actorEmail: typeof data.actorEmail === 'string' ? data.actorEmail : '',
    action: (typeof data.action === 'string' ? data.action : 'cell_edit') as AuditActionType,
    targetType: (typeof data.targetType === 'string' ? data.targetType : 'workspace') as AuditTargetType,
    targetId: typeof data.targetId === 'string' ? data.targetId : '',
    targetLabel: typeof data.targetLabel === 'string' ? data.targetLabel : '',
    summary: typeof data.summary === 'string' ? data.summary : '',
    previousValue: typeof data.previousValue === 'string' ? data.previousValue : '',
    newValue: typeof data.newValue === 'string' ? data.newValue : '',
    createdAtMs: ts?.toMillis?.() ?? Date.now(),
  };
}

export function buildAuditPayload(params: {
  actorUid: string;
  actorEmail: string;
  action: AuditActionType;
  targetType: AuditTargetType;
  targetId: string;
  targetLabel: string;
  summary: string;
  previousValue?: string;
  newValue?: string;
}) {
  return {
    workspaceId: WORKSPACE_ID,
    actorUid: params.actorUid.slice(0, 128),
    actorEmail: normalizeEmail(params.actorEmail).slice(0, 100),
    action: params.action,
    targetType: params.targetType,
    targetId: params.targetId.slice(0, 128),
    targetLabel: params.targetLabel.slice(0, 240),
    summary: params.summary.slice(0, 500),
    previousValue: (params.previousValue ?? '').slice(0, 1000),
    newValue: (params.newValue ?? '').slice(0, 1000),
    createdAt: serverTimestamp(),
  };
}

/**
 * Grava uma entrada imutável de auditoria em `/auditLogs`.
 * Falhas de auditoria nunca derrubam a operação já persistida, mas são registradas em console.
 */
export async function recordAuditLog(params: {
  actorUid: string;
  actorEmail: string;
  action: AuditActionType;
  targetType: AuditTargetType;
  targetId: string;
  targetLabel: string;
  summary: string;
  previousValue?: string;
  newValue?: string;
}): Promise<void> {
  if (!params.actorUid || !isValidEmailAddress(params.actorEmail)) return;
  const logId = generateAuditId();
  const docPath = `${AUDIT_LOGS_COL}/${logId}`;
  try {
    await setDoc(doc(db, AUDIT_LOGS_COL, logId), buildAuditPayload(params));
  } catch (error) {
    console.error('Audit log write failed:', docPath, error);
  }
}

/**
 * Garante que o administrador inicial configurado (`BOOTSTRAP_ADMIN_EMAIL`)
 * tenha seu documento persistido em `/authorizedUsers` na primeira autenticação.
 */
export async function ensureBootstrapAdminRecord(
  userUid: string,
  userEmail: string,
  displayName: string,
): Promise<void> {
  const email = normalizeEmail(userEmail);
  if (email !== BOOTSTRAP_ADMIN_EMAIL) return;
  const docId = emailToDocId(email);
  const ref = doc(db, AUTHORIZED_USERS_COL, docId);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) return;
    await setDoc(ref, {
      workspaceId: WORKSPACE_ID,
      email,
      role: 'admin' satisfies UserRole,
      active: true,
      displayName: displayName.trim().slice(0, 160),
      createdByEmail: email,
      updatedByEmail: email,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await recordAuditLog({
      actorUid: userUid,
      actorEmail: email,
      action: 'user_create',
      targetType: 'user',
      targetId: docId,
      targetLabel: email,
      summary: 'Administrador inicial configurado automaticamente.',
      previousValue: '',
      newValue: `${formatRoleLabel('admin')} (Ativo)`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${AUTHORIZED_USERS_COL}/${docId}`);
  }
}

/**
 * Assinatura em tempo real de um ÚNICO documento (`/authorizedUsers/{emailDocId}`).
 * Aplica alterações de perfil ou revogações instantaneamente em sessões já abertas.
 */
export function subscribeCurrentUserAccess(
  userEmail: string,
  onUpdate: (record: AuthorizedUserRecord | null) => void,
  onError: (err: unknown) => void,
): Unsubscribe {
  const email = normalizeEmail(userEmail);
  const docId = emailToDocId(email);
  const docPath = `${AUTHORIZED_USERS_COL}/${docId}`;
  return onSnapshot(
    doc(db, AUTHORIZED_USERS_COL, docId),
    (snap) => {
      if (!snap.exists()) {
        onUpdate(null);
        return;
      }
      onUpdate(mapAuthorizedUserDoc(snap.id, snap.data() as Record<string, unknown>));
    },
    (error) => {
      console.error('Access listener error:', docPath, error);
      onError(error);
    },
  );
}

export async function fetchAuthorizedUsers(): Promise<AuthorizedUserRecord[]> {
  try {
    const q = query(
      collection(db, AUTHORIZED_USERS_COL),
      where('workspaceId', '==', WORKSPACE_ID),
      limit(300),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapAuthorizedUserDoc(d.id, d.data() as Record<string, unknown>))
      .filter((u): u is AuthorizedUserRecord => Boolean(u))
      .sort((a, b) => a.email.localeCompare(b.email, 'pt-BR'));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, AUTHORIZED_USERS_COL);
  }
}

export async function addAuthorizedUser(params: {
  actorUid: string;
  actorEmail: string;
  email: string;
  role: UserRole;
  displayName: string;
  active: boolean;
}): Promise<AuthorizedUserRecord> {
  const email = normalizeEmail(params.email);
  if (!isValidEmailAddress(email)) {
    throw new Error('Informe um endereço de e-mail válido.');
  }
  const docId = emailToDocId(email);
  const docPath = `${AUTHORIZED_USERS_COL}/${docId}`;
  const actorEmail = normalizeEmail(params.actorEmail);
  const displayName = params.displayName.trim().slice(0, 160);

  const existingSnap = await getDoc(doc(db, AUTHORIZED_USERS_COL, docId));
  if (existingSnap.exists()) {
    throw new Error('Este e-mail já está cadastrado na lista de acessos.');
  }

  const batch = writeBatch(db);
  batch.set(doc(db, AUTHORIZED_USERS_COL, docId), {
    workspaceId: WORKSPACE_ID,
    email,
    role: params.role,
    active: params.active,
    displayName,
    createdByEmail: actorEmail,
    updatedByEmail: actorEmail,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  const logId = generateAuditId();
  batch.set(
    doc(db, AUDIT_LOGS_COL, logId),
    buildAuditPayload({
      actorUid: params.actorUid,
      actorEmail,
      action: 'user_create',
      targetType: 'user',
      targetId: docId,
      targetLabel: email,
      summary: `Usuário autorizado com perfil ${formatRoleLabel(params.role)}.`,
      previousValue: '',
      newValue: `${formatRoleLabel(params.role)} (${params.active ? 'Ativo' : 'Inativo'})`,
    }),
  );

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }

  const now = Date.now();
  return {
    id: docId,
    email,
    role: params.role,
    active: params.active,
    displayName,
    createdByEmail: actorEmail,
    updatedByEmail: actorEmail,
    createdAtMs: now,
    updatedAtMs: now,
  };
}

export async function updateAuthorizedUser(params: {
  actorUid: string;
  actorEmail: string;
  target: AuthorizedUserRecord;
  nextRole: UserRole;
  nextActive: boolean;
  nextDisplayName?: string;
}): Promise<void> {
  const actorEmail = normalizeEmail(params.actorEmail);
  const docPath = `${AUTHORIZED_USERS_COL}/${params.target.id}`;
  const displayName = (params.nextDisplayName ?? params.target.displayName).trim().slice(0, 160);

  const batch = writeBatch(db);
  batch.update(doc(db, AUTHORIZED_USERS_COL, params.target.id), {
    role: params.nextRole,
    active: params.nextActive,
    displayName,
    updatedByEmail: actorEmail,
    updatedAt: serverTimestamp(),
  });
  const logId = generateAuditId();
  batch.set(
    doc(db, AUDIT_LOGS_COL, logId),
    buildAuditPayload({
      actorUid: params.actorUid,
      actorEmail,
      action: 'user_update',
      targetType: 'user',
      targetId: params.target.id,
      targetLabel: params.target.email,
      summary: `Permissão atualizada para ${formatRoleLabel(params.nextRole)} (${params.nextActive ? 'Ativo' : 'Inativo'}).`,
      previousValue: `${formatRoleLabel(params.target.role)} (${params.target.active ? 'Ativo' : 'Inativo'})`,
      newValue: `${formatRoleLabel(params.nextRole)} (${params.nextActive ? 'Ativo' : 'Inativo'})`,
    }),
  );

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
  }
}

export async function revokeAuthorizedUser(params: {
  actorUid: string;
  actorEmail: string;
  target: AuthorizedUserRecord;
}): Promise<void> {
  const actorEmail = normalizeEmail(params.actorEmail);
  const docPath = `${AUTHORIZED_USERS_COL}/${params.target.id}`;

  const batch = writeBatch(db);
  batch.delete(doc(db, AUTHORIZED_USERS_COL, params.target.id));
  const logId = generateAuditId();
  batch.set(
    doc(db, AUDIT_LOGS_COL, logId),
    buildAuditPayload({
      actorUid: params.actorUid,
      actorEmail,
      action: 'user_revoke',
      targetType: 'user',
      targetId: params.target.id,
      targetLabel: params.target.email,
      summary: 'Acesso revogado pelo administrador.',
      previousValue: `${formatRoleLabel(params.target.role)} (${params.target.active ? 'Ativo' : 'Inativo'})`,
      newValue: 'Revogado',
    }),
  );

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export async function fetchAuditLogs(maxEntries = 150): Promise<AuditLogEntry[]> {
  try {
    const q = query(
      collection(db, AUDIT_LOGS_COL),
      where('workspaceId', '==', WORKSPACE_ID),
      orderBy('createdAt', 'desc'),
      limit(Math.min(300, maxEntries)),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => mapAuditLogDoc(d.id, d.data() as Record<string, unknown>));
  } catch (error) {
    // Fallback without orderBy in case composite index is still building
    try {
      const qFallback = query(
        collection(db, AUDIT_LOGS_COL),
        where('workspaceId', '==', WORKSPACE_ID),
        limit(Math.min(300, maxEntries)),
      );
      const snap = await getDocs(qFallback);
      return snap.docs
        .map((d) => mapAuditLogDoc(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
    } catch (innerError) {
      handleFirestoreError(innerError, OperationType.LIST, AUDIT_LOGS_COL);
    }
    throw error;
  }
}
