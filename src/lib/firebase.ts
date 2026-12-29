import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  getAuth,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreDiagnosticContext {
  rowIds?: string[];
  fields?: string[];
}

export interface FirestoreDiagnosticInfo {
  code: string;
  operation: OperationType;
  path: string | null;
  rowIds: string[];
  fields: string[];
  hasAuthenticatedSession: boolean;
  emailVerified: boolean;
}

export class FirestoreOperationError extends Error {
  readonly code: string;
  readonly operationType: OperationType;
  readonly path: string | null;
  readonly rowIds: string[];
  readonly fields: string[];

  constructor(
    message: string,
    info: {
      code: string;
      operationType: OperationType;
      path: string | null;
      rowIds: string[];
      fields: string[];
    },
  ) {
    super(message);
    this.name = 'FirestoreOperationError';
    this.code = info.code;
    this.operationType = info.operationType;
    this.path = info.path;
    this.rowIds = info.rowIds;
    this.fields = info.fields;
  }
}

function extractFirestoreErrorCode(error: unknown): string {
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof (error as { code?: unknown }).code === 'string' &&
    (error as { code: string }).code.trim() !== ''
  ) {
    return (error as { code: string }).code.trim();
  }
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  if (msg.includes('permission-denied') || msg.includes('missing or insufficient permissions')) {
    return 'permission-denied';
  }
  if (msg.includes('failed-precondition')) return 'failed-precondition';
  if (msg.includes('aborted')) return 'aborted';
  if (msg.includes('unavailable') || msg.includes('offline')) return 'unavailable';
  if (msg.includes('deadline-exceeded')) return 'deadline-exceeded';
  if (msg.includes('not-found')) return 'not-found';
  if (msg.includes('invalid-argument')) return 'invalid-argument';
  return 'unknown';
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
  diagnostic?: FirestoreDiagnosticContext,
): never {
  const code = extractFirestoreErrorCode(error);
  const rawMessage = error instanceof Error ? error.message : String(error);
  const rowIds = Array.from(new Set((diagnostic?.rowIds ?? []).filter(Boolean))).slice(0, 20);
  const fields = Array.from(new Set((diagnostic?.fields ?? []).filter(Boolean))).slice(0, 40);

  // Structured console diagnostics intentionally omit sensitive user data (email, uid, tokens).
  const diagnosticInfo: FirestoreDiagnosticInfo = {
    code,
    operation: operationType,
    path,
    rowIds,
    fields,
    hasAuthenticatedSession: Boolean(auth.currentUser),
    emailVerified: Boolean(auth.currentUser?.emailVerified),
  };
  console.error('[Plano PCP][Firestore]', diagnosticInfo);

  throw new FirestoreOperationError(rawMessage, {
    code,
    operationType,
    path,
    rowIds,
    fields,
  });
}

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

export async function signInWithGoogle() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  return signInWithPopup(auth, provider);
}

export async function signInWithCorporateEmail(email: string, password: string) {
  return signInWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
}

export async function registerWithCorporateEmail(email: string, password: string) {
  const credential = await createUserWithEmailAndPassword(
    auth,
    email.trim().toLowerCase(),
    password,
  );
  if (credential.user && !credential.user.emailVerified) {
    await sendEmailVerification(credential.user);
  }
  return credential;
}

export async function resendVerificationEmail(): Promise<void> {
  if (!auth.currentUser) {
    throw new Error('Nenhuma sessão ativa encontrada.');
  }
  await sendEmailVerification(auth.currentUser);
}

export async function sendCorporatePasswordReset(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email.trim().toLowerCase());
}

export async function reloadCurrentUserVerification(): Promise<boolean> {
  const current = auth.currentUser;
  if (!current) return false;
  await current.reload();
  if (current.emailVerified) {
    // Force refresh ID token so Firestore rules see email_verified == true immediately
    await current.getIdToken(true);
    return true;
  }
  return false;
}

export async function signOutUser() {
  return signOut(auth);
}
