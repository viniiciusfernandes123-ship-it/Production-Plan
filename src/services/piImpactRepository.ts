import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  BIORREATOR_ALL_16_OPTIONS,
  getBioreactorDef,
  type PiImpactRecord,
  type PiImpactStatus,
} from '../utils/piImpactLogic';

const LOCAL_PI_IMPACTS_KEY = 'plano_pcp_pi_impacts_v1';
const COLLECTION_NAME = 'workspacePiImpacts';

function sanitizeImpactRecord(id: string, raw: Record<string, unknown>): PiImpactRecord | null {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) return null;
  const dateIso = typeof raw.dateIso === 'string' ? raw.dateIso.trim() : '';
  const bioRaw = typeof raw.biorreator === 'string' ? raw.biorreator.trim() : '';
  const bioDef = getBioreactorDef(bioRaw);
  const biorreator = bioDef ? bioDef.value : bioRaw;
  const produto = typeof raw.produto === 'string' ? raw.produto.trim().slice(0, 240) : '';
  if (!dateIso || !biorreator || !produto) return null;

  const volL =
    typeof raw.volumeLitros === 'number' && Number.isFinite(raw.volumeLitros) && raw.volumeLitros >= 0
      ? Math.round(raw.volumeLitros * 100) / 100
      : 0;
  const volD =
    typeof raw.volumeDoses === 'number' && Number.isFinite(raw.volumeDoses) && raw.volumeDoses >= 0
      ? Math.round(raw.volumeDoses)
      : 0;
  const status: PiImpactStatus = raw.status === 'Reprovado' ? 'Reprovado' : 'Impactado';

  const createdAtTs = raw.createdAt as Timestamp | undefined;
  const updatedAtTs = raw.updatedAt as Timestamp | undefined;

  return {
    id,
    dateIso: dateIso.slice(0, 10),
    biorreator: biorreator.slice(0, 120),
    produto,
    associatedProduct:
      typeof raw.associatedProduct === 'string' ? raw.associatedProduct.trim().slice(0, 240) : '',
    volumeLitros: volL,
    volumeDoses: volD,
    tipoPerda: typeof raw.tipoPerda === 'string' ? raw.tipoPerda.trim().slice(0, 160) : '',
    status,
    lotePi: typeof raw.lotePi === 'string' ? raw.lotePi.trim().slice(0, 120) : '',
    ordemPi: typeof raw.ordemPi === 'string' ? raw.ordemPi.trim().slice(0, 120) : '',
    comentarios: typeof raw.comentarios === 'string' ? raw.comentarios.trim().slice(0, 2000) : '',
    createdAtMs:
      typeof raw.createdAtMs === 'number'
        ? raw.createdAtMs
        : createdAtTs?.toMillis?.() ?? Date.now(),
    updatedAtMs:
      typeof raw.updatedAtMs === 'number'
        ? raw.updatedAtMs
        : updatedAtTs?.toMillis?.() ?? Date.now(),
    updatedByEmail:
      typeof raw.updatedByEmail === 'string' ? raw.updatedByEmail.trim().slice(0, 100) : undefined,
  };
}

function sortPiImpactsDesc(records: PiImpactRecord[]): PiImpactRecord[] {
  return [...records].sort((a, b) => {
    if (b.dateIso !== a.dateIso) return b.dateIso.localeCompare(a.dateIso);
    return (b.updatedAtMs ?? 0) - (a.updatedAtMs ?? 0);
  });
}

export function loadLocalPiImpacts(): PiImpactRecord[] {
  try {
    const raw = localStorage.getItem(LOCAL_PI_IMPACTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const items: PiImpactRecord[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') continue;
      const obj = entry as Record<string, unknown>;
      const id = typeof obj.id === 'string' ? obj.id : '';
      const rec = sanitizeImpactRecord(id, obj);
      if (rec) items.push(rec);
    }
    return sortPiImpactsDesc(items);
  } catch {
    return [];
  }
}

export function saveLocalPiImpacts(records: PiImpactRecord[]): void {
  try {
    localStorage.setItem(LOCAL_PI_IMPACTS_KEY, JSON.stringify(records));
  } catch {
    // Ignore storage quota issues cleanly
  }
}

export function subscribeWorkspacePiImpacts(
  onData: (records: PiImpactRecord[]) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  const q = query(
    collection(db, COLLECTION_NAME),
    where('workspaceId', '==', 'main'),
    limit(1500),
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const items: PiImpactRecord[] = [];
      snapshot.forEach((docSnap) => {
        const rec = sanitizeImpactRecord(docSnap.id, docSnap.data() as Record<string, unknown>);
        if (rec) items.push(rec);
      });
      onData(sortPiImpactsDesc(items));
    },
    (err) => {
      if (onError) onError(err);
    },
  );
}

function buildPayloadFields(record: PiImpactRecord) {
  const safeBio = BIORREATOR_ALL_16_OPTIONS.includes(record.biorreator)
    ? record.biorreator
    : (getBioreactorDef(record.biorreator)?.value ?? BIORREATOR_ALL_16_OPTIONS[0]);
  return {
    dateIso: record.dateIso.trim().slice(0, 10),
    biorreator: safeBio.slice(0, 120),
    produto: record.produto.trim().slice(0, 240),
    associatedProduct: (record.associatedProduct ?? '').trim().slice(0, 240),
    volumeLitros: Math.max(0, Math.min(1000000, Math.round(record.volumeLitros * 100) / 100)),
    volumeDoses: Math.max(0, Math.min(100000000, Math.round(record.volumeDoses))),
    tipoPerda: (record.tipoPerda ?? '').trim().slice(0, 160),
    status: record.status === 'Reprovado' ? 'Reprovado' : 'Impactado',
    lotePi: (record.lotePi ?? '').trim().slice(0, 120),
    ordemPi: (record.ordemPi ?? '').trim().slice(0, 120),
    comentarios: (record.comentarios ?? '').trim().slice(0, 2000),
  };
}

export async function createWorkspacePiImpact(
  uid: string,
  userEmail: string,
  record: PiImpactRecord,
): Promise<void> {
  const docPath = `${COLLECTION_NAME}/${record.id}`;
  try {
    const normalizedEmail = userEmail.trim().toLowerCase();
    await setDoc(doc(db, COLLECTION_NAME, record.id), {
      workspaceId: 'main',
      ownerId: uid,
      updatedByEmail: normalizedEmail,
      ...buildPayloadFields(record),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }
}

export async function updateWorkspacePiImpact(
  userEmail: string,
  record: PiImpactRecord,
): Promise<void> {
  const docPath = `${COLLECTION_NAME}/${record.id}`;
  try {
    const normalizedEmail = userEmail.trim().toLowerCase();
    await updateDoc(doc(db, COLLECTION_NAME, record.id), {
      updatedByEmail: normalizedEmail,
      ...buildPayloadFields(record),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
  }
}

export async function deleteWorkspacePiImpact(impactId: string): Promise<void> {
  const docPath = `${COLLECTION_NAME}/${impactId}`;
  try {
    await deleteDoc(doc(db, COLLECTION_NAME, impactId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}
