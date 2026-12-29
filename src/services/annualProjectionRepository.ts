import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import type {
  AnnualProjectionStageMap,
  AnnualProjectionStoreByYear,
  AnnualProjectionYearStore,
} from '../utils/productionProgressLogic';

const LOCAL_PROJECTIONS_KEY = 'plano_pcp_annual_projections_v1';
const COLLECTION_NAME = 'workspaceAnnualProjections';

function sanitizeStageMap(raw: unknown): AnnualProjectionStageMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: AnnualProjectionStageMap = {};
  for (const [product, months] of Object.entries(raw as Record<string, unknown>)) {
    const cleanName = product.trim();
    if (!cleanName || !Array.isArray(months)) continue;
    const arr: Array<number | null> = Array.from({ length: 12 }, (_, idx) => {
      const v = months[idx];
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
        return Math.round(v);
      }
      return null;
    });
    if (arr.some((v) => v !== null)) {
      result[cleanName] = arr;
    }
  }
  return result;
}

export function serializeYearProjectionEntries(store: AnnualProjectionYearStore): string {
  return JSON.stringify({
    PI: sanitizeStageMap(store.PI),
    PA: sanitizeStageMap(store.PA),
  });
}

export function parseYearProjectionEntries(
  year: string,
  entriesJson: string,
  updatedAtMs?: number,
  updatedByEmail?: string,
): AnnualProjectionYearStore {
  try {
    const parsed = JSON.parse(entriesJson) as { PI?: unknown; PA?: unknown };
    return {
      year,
      PI: sanitizeStageMap(parsed?.PI),
      PA: sanitizeStageMap(parsed?.PA),
      updatedAtMs,
      updatedByEmail,
    };
  } catch {
    return { year, PI: {}, PA: {}, updatedAtMs, updatedByEmail };
  }
}

export function loadLocalAnnualProjections(): AnnualProjectionStoreByYear {
  try {
    const raw = localStorage.getItem(LOCAL_PROJECTIONS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return {};
    const result: AnnualProjectionStoreByYear = {};
    for (const [year, entry] of Object.entries(parsed)) {
      if (!/^\d{4}$/.test(year) || !entry || typeof entry !== 'object') continue;
      const e = entry as Record<string, unknown>;
      result[year] = {
        year,
        PI: sanitizeStageMap(e.PI),
        PA: sanitizeStageMap(e.PA),
        updatedAtMs: typeof e.updatedAtMs === 'number' ? e.updatedAtMs : undefined,
        updatedByEmail: typeof e.updatedByEmail === 'string' ? e.updatedByEmail : undefined,
      };
    }
    return result;
  } catch {
    return {};
  }
}

export function saveLocalAnnualProjections(store: AnnualProjectionStoreByYear): void {
  try {
    localStorage.setItem(LOCAL_PROJECTIONS_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota issues cleanly
  }
}

export function subscribeWorkspaceAnnualProjections(
  onData: (store: AnnualProjectionStoreByYear) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  const q = query(collection(db, COLLECTION_NAME), where('workspaceId', '==', 'main'));
  return onSnapshot(
    q,
    (snapshot) => {
      const result: AnnualProjectionStoreByYear = {};
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        const year = typeof data.year === 'string' ? data.year : '';
        const entriesJson = typeof data.entriesJson === 'string' ? data.entriesJson : '{}';
        if (!/^\d{4}$/.test(year)) return;
        const ts = data.updatedAt as Timestamp | undefined;
        const updatedAtMs = ts && typeof ts.toMillis === 'function' ? ts.toMillis() : undefined;
        const updatedByEmail =
          typeof data.updatedByEmail === 'string' ? data.updatedByEmail : undefined;
        result[year] = parseYearProjectionEntries(year, entriesJson, updatedAtMs, updatedByEmail);
      });
      onData(result);
    },
    (err) => {
      if (onError) onError(err);
    },
  );
}

export async function saveWorkspaceAnnualProjection(
  uid: string,
  userEmail: string,
  yearStore: AnnualProjectionYearStore,
): Promise<void> {
  const year = yearStore.year;
  if (!/^\d{4}$/.test(year)) {
    throw new Error('Ano inválido para salvar a projeção anual.');
  }
  const docId = `year_${year}`;
  const docRef = doc(db, COLLECTION_NAME, docId);
  const entriesJson = serializeYearProjectionEntries(yearStore);
  if (entriesJson.length > 120000) {
    throw new Error('Tamanho máximo da projeção anual excedido.');
  }

  const normalizedEmail = userEmail.trim().toLowerCase();
  const existing = await getDoc(docRef);

  if (existing.exists()) {
    await setDoc(
      docRef,
      {
        workspaceId: 'main',
        ownerId: existing.data().ownerId ?? uid,
        updatedByEmail: normalizedEmail,
        year,
        entriesJson,
        createdAt: existing.data().createdAt ?? serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: false },
    );
  } else {
    await setDoc(docRef, {
      workspaceId: 'main',
      ownerId: uid,
      updatedByEmail: normalizedEmail,
      year,
      entriesJson,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
}
