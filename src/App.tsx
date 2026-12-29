import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  AlertOctagon,
  BarChart3,
  ChevronDown,
  Cloud,
  Copy,
  Download,
  FileSpreadsheet,
  FileUp,
  FlaskConical,
  GitFork,
  LogIn,
  LogOut,
  Package,
  Plus,
  RefreshCw,
  Rows3,
  Search,
  ShieldAlert,
  ShieldCheck,
  Table2,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  PLAN_COLUMNS,
  PRODUCT_CATALOG,
  type ColumnFilter,
  type ColumnFilters,
  type ImportPreviewSummary,
  type MixedOrderExportMarket,
  type PlanFieldKey,
  type PlanRow,
  type PlanRowFields,
  type PlanRowUpdatePatch,
  type ProductCatalogEntry,
  type SortConfig,
} from './types/plan';
import {
  PERMISSION_DENIED_MESSAGE,
  UNAUTHORIZED_ACCESS_MESSAGE,
  type AccessStatus,
  type AuditActionType,
  type AuditTargetType,
  type AuthorizedUserRecord,
} from './types/access';
import type {
  SapImportHistoryRecord,
  SapImportPreview,
  SapVolumeUpdateOp,
} from './types/sapImport';
import type {
  SapPaImportHistoryRecord,
  SapPaImportPreview,
  SapPaVolumeUpdateOp,
} from './types/sapPaImport';
import {
  auth,
  FirestoreOperationError,
  registerWithCorporateEmail,
  reloadCurrentUserVerification,
  resendVerificationEmail,
  sendCorporatePasswordReset,
  signInWithCorporateEmail,
  signInWithGoogle,
  signOutUser,
  testConnection,
} from './lib/firebase';
import {
  ensureBootstrapAdminRecord,
  recordAuditLog,
  subscribeCurrentUserAccess,
} from './services/accessService';
import {
  applySapPaUpdatesAndAuditWorkspace,
  applySapUpdatesAndAuditWorkspace,
  batchDeleteWorkspaceRows,
  batchSeedWorkspaceProducts,
  batchUpsertWorkspaceRows,
  countWorkspaceRowsOnServer,
  createWorkspaceRow,
  deleteAndUnlinkWorkspaceRows,
  deleteWorkspaceProduct,
  deleteWorkspaceRow,
  detectBatchWorkspaceConflict,
  fetchCloudProducts,
  fetchCloudRows,
  loadColumnWidths,
  loadLocalRows,
  RowConflictError,
  saveColumnWidths,
  saveWorkspaceProduct,
  subscribeWorkspaceProducts,
  subscribeWorkspaceRows,
  subscribeWorkspaceSapImportHistory,
  subscribeWorkspaceSapPaImportHistory,
  updateLinkedWorkspaceRowsWithConflictCheck,
} from './services/planRepository';
import { exportPlanToExcel } from './utils/excelIO';
import {
  formatRoleLabel,
  getRolePermissions,
  isBootstrapAdminEmail,
  normalizeEmail,
} from './utils/accessControlLogic';
import {
  applyEmptyDefaultsAndConversions,
  buildDemoRows,
  buildPiBatchGroups,
  countActiveColumnFilters,
  createEmptyFields,
  createEmptyRow,
  createMixedOrderRow,
  createNewPlanRow,
  detectProductConflicts,
  duplicateRow,
  extractFields,
  filterAndSortRows,
  formatIntegerWithThousandDots,
  formatRowsToTsv,
  getPiBatchGroupKey,
  normalizeCellString,
  type ProductConflictItem,
} from './utils/planLogic';
import {
  buildUnlinkMixedOrderPatch,
  computeDeduplicatedPiMetrics,
  computeMixedOrderLinkedCellUpdate,
  computeMixedOrderTotalUpdate,
  createLinkedMixedOrderRows,
  expandBatchPatchesWithMixedOrderSync,
  findMixedOrderSibling,
  isMixedOrderRow,
} from './utils/mixedOrderLogic';
import { AccessManagementModal } from './components/AccessManagementModal';
import { BulkAddRowsModal } from './components/BulkAddRowsModal';
import {
  CorporateLoginCard,
  EmailVerificationCard,
} from './components/CorporateLoginCard';
import {
  AdjustMixedOrderTotalModal,
  CreateMixedOrderModal,
} from './components/CreateMixedOrderModal';
import { ImportPasteModal } from './components/ImportPasteModal';
import { MixedOrderModal } from './components/MixedOrderModal';
import { PeriodFilterBar } from './components/PeriodFilterBar';
import { PiImpactsManager } from './components/PiImpactsManager';
import { PlanSpreadsheet } from './components/PlanSpreadsheet';
import { ProductCatalogModal } from './components/ProductCatalogModal';
import { ProductionDashboard } from './components/ProductionDashboard';
import { SapImportModal } from './components/SapImportModal';
import { SapPaImportModal } from './components/SapPaImportModal';
import { SyncConflictModal } from './components/SyncConflictModal';
import { ErrorAlertModal } from './components/ErrorAlertModal';
import { ErrorHistoryModal } from './components/ErrorHistoryModal';
import {
  createWorkspacePiImpact,
  deleteWorkspacePiImpact,
  loadLocalPiImpacts,
  saveLocalPiImpacts,
  subscribeWorkspacePiImpacts,
  updateWorkspacePiImpact,
} from './services/piImpactRepository';
import { hasPlanRowPiImpact, type PiImpactRecord } from './utils/piImpactLogic';
import {
  installGlobalErrorListeners,
  openErrorHistoryModal,
  reportAppError,
  useErrorMonitor,
} from './services/errorMonitor';
import {
  applyPeriodFilter,
  countActivePeriodFilters,
  DEFAULT_PERIOD_FILTER,
  getAvailableBioreactors,
  getAvailableProducts,
  getAvailableStatuses,
  getAvailableYearsForField,
  type PeriodFilter,
} from './utils/periodFilterLogic';
import {
  applySapVolumeUpdatesToRows,
  buildSapImportHistoryRecord,
} from './utils/sapImportLogic';
import {
  applySapPaVolumeUpdatesToRows,
  buildSapPaImportHistoryRecord,
} from './utils/sapPaImportLogic';
import {
  classifyFirestoreWriteError,
  dedupeRowsById,
  deriveSyncStatus,
  mergeLiveRowsWithPendingPatches,
  mergeUpsertedRowsById,
  validateMigrationRows,
  type RowEditConflict,
} from './utils/syncLogic';
import type { BatchRowPatch } from './utils/spreadsheetGridLogic';

interface UndoEntry {
  label: string;
  updates: { id: string; prevPatch: PlanRowUpdatePatch }[];
}

interface FailedSaveAction {
  message: string;
  contextLabel: string;
  retrying?: boolean;
  retry: () => Promise<void>;
  discard: () => void;
}

function getFirebaseErrorCode(err: unknown): string {
  if (err instanceof FirestoreOperationError) {
    return err.code;
  }
  if (typeof err === 'object' && err !== null && 'code' in err && typeof (err as { code?: unknown }).code === 'string') {
    return (err as { code: string }).code;
  }
  return '';
}

function formatFriendlyError(err: unknown, fallback: string): string {
  const code = getFirebaseErrorCode(err);
  const msg = err instanceof Error ? err.message : fallback;
  const lower = `${code} ${msg}`.toLowerCase();

  if (lower.includes('auth/unauthorized-domain')) {
    const currentHost =
      typeof window !== 'undefined' && window.location?.hostname
        ? window.location.hostname
        : 'este domínio';
    const projectId = auth.app.options.projectId ?? 'seu projeto Firebase';
    return `O domínio "${currentHost}" ainda não está autorizado no Firebase Authentication. No Firebase Console (projeto ${projectId}), acesse Authentication → Settings → Domínios autorizados e adicione "${currentHost}".`;
  }
  if (lower.includes('auth/operation-not-allowed')) {
    const projectId = auth.app.options.projectId ?? 'seu projeto Firebase';
    return `O login por e-mail e senha ainda não foi ativado no Firebase. No Firebase Console (projeto ${projectId}), acesse Authentication → Sign-in method → Adicionar provedor → E-mail/senha e ative esta opção.`;
  }
  if (
    lower.includes('auth/invalid-credential') ||
    lower.includes('auth/wrong-password') ||
    lower.includes('auth/user-not-found')
  ) {
    return 'E-mail ou senha inválidos. Se for seu primeiro acesso com e-mail corporativo, clique na aba "Primeiro acesso" para criar sua senha.';
  }
  if (lower.includes('auth/email-already-in-use')) {
    return 'Este e-mail já possui senha cadastrada. Use a aba "Já tenho senha" ou clique em "Esqueci minha senha".';
  }
  if (lower.includes('auth/weak-password')) {
    return 'Senha muito fraca. Escolha uma senha com pelo menos 6 caracteres.';
  }
  if (lower.includes('auth/invalid-email')) {
    return 'Endereço de e-mail inválido. Verifique e tente novamente.';
  }
  if (lower.includes('auth/too-many-requests')) {
    return 'Muitas tentativas seguidas. Aguarde alguns minutos e tente novamente.';
  }
  if (lower.includes('auth/popup-blocked')) {
    return 'O navegador bloqueou a janela de login do Google. Permita pop-ups para este site e tente novamente.';
  }
  if (lower.includes('auth/network-request-failed')) {
    return 'Não foi possível conectar ao serviço de autenticação. Verifique sua conexão com a internet e tente novamente.';
  }
  const writeErrorKind = classifyFirestoreWriteError(code, msg);
  if (writeErrorKind === 'version_conflict') {
    return 'Conflito de versão detectado durante atualização simultânea no servidor. Sua alteração não foi descartada — clique em "Tentar novamente" para enviar sobre a versão mais recente.';
  }
  if (writeErrorKind === 'permission') {
    if (err instanceof FirestoreOperationError && err.path?.startsWith('workspacePlanRows')) {
      return 'Permissão negada ao gravar no banco de dados. Sua alteração não foi gravada — verifique sua sessão/perfil e clique em "Tentar novamente" ou descarte.';
    }
    return PERMISSION_DENIED_MESSAGE;
  }
  if (writeErrorKind === 'network') {
    return 'Falha de conexão com o banco de dados. Sua alteração não foi salva — verifique sua conexão e clique em "Tentar novamente".';
  }
  if (writeErrorKind === 'not_found') {
    return 'O registro não foi encontrado na base compartilhada (pode ter sido removido por outro usuário).';
  }
  if (writeErrorKind === 'invalid_argument') {
    return 'Um ou mais valores excedem o formato ou tamanho permitido para este campo.';
  }
  return err instanceof FirestoreOperationError ? fallback : msg;
}

export default function App() {
  const { history: sessionErrorHistory } = useErrorMonitor();
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [accessStatus, setAccessStatus] = useState<AccessStatus>('loading');
  const [currentAccess, setCurrentAccess] = useState<AuthorizedUserRecord | null>(null);
  const [accessRetryNonce, setAccessRetryNonce] = useState(0);
  const [showAccessModal, setShowAccessModal] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [checkingVerification, setCheckingVerification] = useState(false);
  const [resendingVerification, setResendingVerification] = useState(false);
  const [verificationStatusMsg, setVerificationStatusMsg] = useState('');

  const [rows, setRows] = useState<PlanRow[]>([]);
  const [products, setProducts] = useState<ProductCatalogEntry[]>([]);
  const [piImpacts, setPiImpacts] = useState<PiImpactRecord[]>(() => loadLocalPiImpacts());
  const [loading, setLoading] = useState(true);
  const [errorBanner, setErrorBanner] = useState('');
  const [toastMsg, setToastMsg] = useState('');
  const [pendingMigrationRows, setPendingMigrationRows] = useState<PlanRow[] | null>(null);
  const [pendingMigrationSource, setPendingMigrationSource] = useState<'legacy_cloud' | 'local'>('legacy_cloud');
  const [migratingWorkspace, setMigratingWorkspace] = useState(false);
  const [savingCount, setSavingCount] = useState(0);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [rowsServerConfirmed, setRowsServerConfirmed] = useState(false);
  const [rowsHasPendingWrites, setRowsHasPendingWrites] = useState(false);
  const [rowsFromCache, setRowsFromCache] = useState(false);
  const [connectionLost, setConnectionLost] = useState(false);
  const [saveErrorDetail, setSaveErrorDetail] = useState('');
  const [failedSaveAction, setFailedSaveAction] = useState<FailedSaveAction | null>(null);
  const [lastSyncedAtMs, setLastSyncedAtMs] = useState<number | null>(null);
  const [pendingConflict, setPendingConflict] = useState<{
    conflict: RowEditConflict;
    retryOverwrite: () => Promise<void>;
  } | null>(null);
  const [resolvingConflict, setResolvingConflict] = useState(false);

  const [activeTab, setActiveTab] = useState<'plan' | 'dashboard'>('plan');
  const [dataManagementView, setDataManagementView] = useState<'plan' | 'impacts_pi'>('plan');
  const [periodFilter, setPeriodFilter] = useState<PeriodFilter>(DEFAULT_PERIOD_FILTER);
  const [globalSearch, setGlobalSearch] = useState('');
  const [filters, setFilters] = useState<ColumnFilters>({});
  const [sort, setSort] = useState<SortConfig | null>(null);
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(new Set());
  const [columnWidths, setColumnWidths] = useState<Record<PlanFieldKey, number>>(() =>
    loadColumnWidths(),
  );

  const [showNewRowMenu, setShowNewRowMenu] = useState(false);
  const [showCreateMixedOrderModal, setShowCreateMixedOrderModal] = useState(false);
  const [adjustMixedTotalRowId, setAdjustMixedTotalRowId] = useState<string | null>(null);
  const [showBulkAddModal, setShowBulkAddModal] = useState(false);
  const [showProductsModal, setShowProductsModal] = useState(false);
  const [showSapImportModal, setShowSapImportModal] = useState(false);
  const [sapImportHistory, setSapImportHistory] = useState<SapImportHistoryRecord[]>([]);
  const [showSapPaImportModal, setShowSapPaImportModal] = useState(false);
  const [sapPaImportHistory, setSapPaImportHistory] = useState<SapPaImportHistoryRecord[]>([]);
  const [mixedOrderSourceId, setMixedOrderSourceId] = useState<string | null>(null);
  const [importModalMode, setImportModalMode] = useState<'excel' | 'paste' | null>(null);
  const [confirmDeleteIds, setConfirmDeleteIds] = useState<string[] | null>(null);
  const [pendingProductSwitch, setPendingProductSwitch] = useState<{
    rowId: string;
    newProductName: string;
    conflicts: ProductConflictItem[];
  } | null>(null);

  const newRowMenuRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const widthsTimerRef = useRef<number | null>(null);
  const rowsRef = useRef<PlanRow[]>(rows);
  rowsRef.current = rows;
  const productsRef = useRef<ProductCatalogEntry[]>(products);
  productsRef.current = products;
  const undoStackRef = useRef<UndoEntry[]>([]);
  // Protects in-flight or failed unsaved edits from being silently overwritten by incoming onSnapshot events
  const pendingUnsavedPatchesRef = useRef<Map<string, PlanRowUpdatePatch>>(new Map());

  const trackPendingPatches = useCallback(
    (entries: Array<{ id: string; patch: PlanRowUpdatePatch }>) => {
      for (const { id, patch } of entries) {
        const current = pendingUnsavedPatchesRef.current.get(id) ?? {};
        pendingUnsavedPatchesRef.current.set(id, { ...current, ...patch });
      }
    },
    [],
  );

  const releasePendingPatches = useCallback(
    (entries: Array<{ id: string; patch: PlanRowUpdatePatch }>) => {
      for (const { id, patch } of entries) {
        const current = pendingUnsavedPatchesRef.current.get(id);
        if (!current) continue;
        const next: PlanRowUpdatePatch = { ...current };
        for (const k of Object.keys(patch) as (keyof PlanRowUpdatePatch)[]) {
          if (next[k] === patch[k]) {
            delete next[k];
          }
        }
        if (Object.keys(next).length === 0) {
          pendingUnsavedPatchesRef.current.delete(id);
        } else {
          pendingUnsavedPatchesRef.current.set(id, next);
        }
      }
    },
    [],
  );

  useEffect(() => {
    if (!showNewRowMenu) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (newRowMenuRef.current && !newRowMenuRef.current.contains(event.target as Node)) {
        setShowNewRowMenu(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowNewRowMenu(false);
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [showNewRowMenu]);

  const permissions = useMemo(
    () => getRolePermissions(currentAccess?.role ?? null, Boolean(currentAccess?.active)),
    [currentAccess],
  );
  const permissionsRef = useRef(permissions);
  permissionsRef.current = permissions;

  const notify = useCallback((message: string) => {
    setToastMsg(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(''), 3200);
  }, []);

  const syncStatus = useMemo(
    () =>
      deriveSyncStatus({
        isOnline,
        savingCount,
        hasPendingWrites: rowsHasPendingWrites,
        serverConfirmed: rowsServerConfirmed,
        fromCache: rowsFromCache,
        hasSaveError: Boolean(saveErrorDetail),
        connectionLost,
      }),
    [
      isOnline,
      savingCount,
      rowsHasPendingWrites,
      rowsServerConfirmed,
      rowsFromCache,
      saveErrorDetail,
      connectionLost,
    ],
  );

  const migrationSummary = useMemo(
    () => (pendingMigrationRows ? validateMigrationRows(pendingMigrationRows) : null),
    [pendingMigrationRows],
  );

  const clearSessionDataAndModals = useCallback(() => {
    setRows([]);
    rowsRef.current = [];
    setProducts([]);
    productsRef.current = [];
    setPiImpacts([]);
    setDataManagementView('plan');
    setSapImportHistory([]);
    setSapPaImportHistory([]);
    setSelectedRowIds(new Set());
    setPendingMigrationRows(null);
    setPendingConflict(null);
    setRowsServerConfirmed(false);
    setRowsHasPendingWrites(false);
    setRowsFromCache(false);
    setConnectionLost(false);
    setSaveErrorDetail('');
    setFailedSaveAction(null);
    setLastSyncedAtMs(null);
    undoStackRef.current = [];
    pendingUnsavedPatchesRef.current.clear();
    setShowBulkAddModal(false);
    setShowProductsModal(false);
    setShowSapImportModal(false);
    setShowSapPaImportModal(false);
    setImportModalMode(null);
    setMixedOrderSourceId(null);
    setConfirmDeleteIds(null);
    setPendingProductSwitch(null);
    setShowAccessModal(false);
  }, []);

  const closeWriteModals = useCallback(() => {
    setShowBulkAddModal(false);
    setShowProductsModal(false);
    setShowSapImportModal(false);
    setShowSapPaImportModal(false);
    setImportModalMode(null);
    setMixedOrderSourceId(null);
    setConfirmDeleteIds(null);
    setPendingProductSwitch(null);
    setPendingConflict(null);
  }, []);

  const requirePermission = useCallback((allowed: boolean, operationLabel?: string): boolean => {
    if (!allowed) {
      setErrorBanner(PERMISSION_DENIED_MESSAGE);
      reportAppError({
        error: { code: 'permission-denied', message: PERMISSION_DENIED_MESSAGE },
        categoryHint: 'permission_denied',
        operation: operationLabel ?? 'Executar operação protegida',
        description: PERMISSION_DENIED_MESSAGE,
        location: 'Controle de acesso (RBAC)',
        componentOrFunction: 'requirePermission',
      });
      return false;
    }
    return true;
  }, []);

  const logAudit = useCallback(
    (params: {
      action: AuditActionType;
      targetType: AuditTargetType;
      targetId: string;
      targetLabel: string;
      summary: string;
      previousValue?: string;
      newValue?: string;
    }) => {
      if (!user?.uid || !user.email) return;
      void recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        ...params,
      });
    },
    [user],
  );

  // Track browser network connectivity for the sync status indicator
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      setConnectionLost(false);
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Install global uncaught error & unhandled rejection monitoring
  useEffect(() => {
    return installGlobalErrorListeners();
  }, []);

  // Test Firestore connection once on mount
  useEffect(() => {
    void testConnection();
  }, []);

  // Subscribe to Firebase Auth state
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  // Live RBAC access verification (single-doc onSnapshot for instant revocation & role changes)
  useEffect(() => {
    if (!authReady) return;
    let cancelled = false;
    let unsubAccess: (() => void) | null = null;

    if (!user) {
      clearSessionDataAndModals();
      setCurrentAccess(null);
      setAccessStatus('unauthenticated');
      setLoading(false);
      setErrorBanner('');
      return;
    }

    const email = user.email ? normalizeEmail(user.email) : '';
    if (!email) {
      clearSessionDataAndModals();
      setCurrentAccess(null);
      setAccessStatus('unauthorized');
      setLoading(false);
      return;
    }
    if (!user.emailVerified) {
      clearSessionDataAndModals();
      setCurrentAccess(null);
      setAccessStatus('unverified');
      setLoading(false);
      return;
    }

    setAccessStatus('loading');
    setErrorBanner('');

    async function startAccessWatch() {
      try {
        if (isBootstrapAdminEmail(email)) {
          await ensureBootstrapAdminRecord(user!.uid, email, user!.displayName ?? '');
        }
      } catch (err) {
        if (cancelled) return;
        const msg = formatFriendlyError(err, 'Erro ao validar administrador inicial.');
        setErrorBanner(msg);
        reportAppError({
          error: err,
          categoryHint: 'permission_denied',
          operation: 'Validar administrador inicial',
          description: msg,
          location: 'Autenticação e controle de acesso',
          componentOrFunction: 'startAccessWatch',
          firestorePath: 'authorizedUsers',
        });
      }
      if (cancelled) return;

      unsubAccess = subscribeCurrentUserAccess(
        email,
        (record) => {
          if (cancelled) return;
          if (!record) {
            clearSessionDataAndModals();
            setCurrentAccess(null);
            setAccessStatus('unauthorized');
            setLoading(false);
            return;
          }
          if (!record.active) {
            clearSessionDataAndModals();
            setCurrentAccess(record);
            setAccessStatus('inactive');
            setLoading(false);
            return;
          }

          setCurrentAccess((prev) => {
            if (prev && prev.role !== record.role) {
              if (record.role === 'viewer') {
                closeWriteModals();
                setShowAccessModal(false);
                notify('Seu perfil foi alterado para Visualizador (somente leitura).');
              } else if (record.role !== 'admin') {
                setShowAccessModal(false);
                notify(`Seu perfil foi atualizado para ${formatRoleLabel(record.role)}.`);
              } else {
                notify(`Seu perfil foi atualizado para ${formatRoleLabel(record.role)}.`);
              }
            }
            return record;
          });

          if (record.role === 'viewer') {
            closeWriteModals();
            setShowAccessModal(false);
          } else if (record.role !== 'admin') {
            setShowAccessModal(false);
          }

          setAccessStatus('authorized');
        },
        (err) => {
          if (cancelled) return;
          clearSessionDataAndModals();
          setCurrentAccess(null);
          setAccessStatus('unauthorized');
          setLoading(false);
          const msg = formatFriendlyError(err, 'Erro ao verificar autorização do usuário.');
          setErrorBanner(msg);
          reportAppError({
            error: err,
            categoryHint: 'permission_denied',
            operation: 'Verificar permissões de acesso do usuário',
            description: msg,
            location: 'Controle de acesso (authorizedUsers)',
            componentOrFunction: 'subscribeCurrentUserAccess',
            firestorePath: 'authorizedUsers',
            retry: () => setAccessRetryNonce((n) => n + 1),
          });
        },
      );
    }

    void startAccessWatch();

    return () => {
      cancelled = true;
      if (unsubAccess) unsubAccess();
    };
  }, [authReady, user, accessRetryNonce, clearSessionDataAndModals, closeWriteModals, notify]);

  // Real-time synchronization with centralized Firestore workspace (ONLY after authorization)
  useEffect(() => {
    if (accessStatus !== 'authorized' || !user) return;
    let cancelled = false;
    let checkedMigrationOnce = false;
    let seededProductsOnce = false;
    const activeUser = user;

    setLoading(true);
    setErrorBanner('');
    setSaveErrorDetail('');
    setConnectionLost(false);
    setRowsServerConfirmed(false);
    setSelectedRowIds(new Set());
    setPendingMigrationRows(null);

    const unsubRows = subscribeWorkspaceRows(
      ({ rows: liveRows, fromCache, hasPendingWrites }) => {
        if (cancelled) return;
        const mergedRows = mergeLiveRowsWithPendingPatches(
          liveRows,
          pendingUnsavedPatchesRef.current,
        );
        setRows(mergedRows);
        rowsRef.current = mergedRows;
        setRowsFromCache(fromCache);
        setRowsHasPendingWrites(hasPendingWrites);
        setConnectionLost(false);

        // Preserve filters and selection; prune only IDs that were deleted remotely
        setSelectedRowIds((prev) => {
          if (prev.size === 0) return prev;
          const liveIdSet = new Set(liveRows.map((r) => r.id));
          let changed = false;
          const next = new Set<string>();
          for (const id of prev) {
            if (liveIdSet.has(id)) next.add(id);
            else changed = true;
          }
          return changed ? next : prev;
        });

        if (!fromCache && !hasPendingWrites) {
          setRowsServerConfirmed(true);
          setLastSyncedAtMs(Date.now());
        }

        setLoading(false);

        if (liveRows.length > 0) {
          setPendingMigrationRows(null);
          checkedMigrationOnce = true;
          return;
        }

        // Only offer safe explicit migration after confirming from server that shared workspace is empty
        if (!fromCache && !hasPendingWrites && !checkedMigrationOnce && permissionsRef.current.canCreateRows) {
          checkedMigrationOnce = true;
          void (async () => {
            const legacyCloudRows = await fetchCloudRows(activeUser.uid).catch(() => [] as PlanRow[]);
            if (cancelled || rowsRef.current.length > 0) return;
            if (legacyCloudRows.length > 0) {
              setPendingMigrationSource('legacy_cloud');
              setPendingMigrationRows(legacyCloudRows);
              return;
            }
            const local = loadLocalRows();
            if (local.rows.length > 0 && rowsRef.current.length === 0) {
              setPendingMigrationSource('local');
              setPendingMigrationRows(local.rows);
            }
          })();
        }
      },
      (err) => {
        if (cancelled) return;
        setLoading(false);
        const msg = err instanceof Error ? err.message.toLowerCase() : '';
        const friendly = formatFriendlyError(err, 'Erro ao sincronizar o plano na nuvem.');
        if (msg.includes('unavailable') || msg.includes('offline') || msg.includes('network')) {
          setConnectionLost(true);
        } else {
          setErrorBanner(friendly);
        }
        reportAppError({
          error: err,
          categoryHint:
            msg.includes('unavailable') || msg.includes('offline') || msg.includes('network')
              ? 'connection_error'
              : 'sync_error',
          operation: 'Sincronizar plano de produção em tempo real',
          description: friendly,
          location: 'Sincronização em tempo real (workspacePlanRows)',
          componentOrFunction: 'subscribeWorkspaceRows',
          firestorePath: 'workspacePlanRows',
        });
      },
    );

    const unsubProducts = subscribeWorkspaceProducts(
      ({ products: liveProducts, fromCache }) => {
        if (cancelled) return;
        if (liveProducts.length > 0) {
          setProducts(liveProducts);
          productsRef.current = liveProducts;
          seededProductsOnce = true;
          return;
        }
        const initialProducts = PRODUCT_CATALOG.map((p) => ({
          ...p,
          skuPaVariants: [...p.skuPaVariants],
          sapAliases: p.sapAliases ? [...p.sapAliases] : [],
        }));
        setProducts(initialProducts);
        productsRef.current = initialProducts;

        if (!fromCache && !seededProductsOnce && permissionsRef.current.canManageProducts) {
          seededProductsOnce = true;
          void batchSeedWorkspaceProducts(
            activeUser.uid,
            activeUser.email ?? '',
            initialProducts,
          ).catch((seedErr) => {
            console.error('Product seed error:', seedErr);
            reportAppError({
              error: seedErr,
              categoryHint: 'save_error',
              operation: 'Inicializar catálogo padrão de produtos',
              location: 'Catálogo de produtos (workspaceProducts)',
              componentOrFunction: 'batchSeedWorkspaceProducts',
              firestorePath: 'workspaceProducts',
            });
          });
        }
      },
      (err) => {
        if (cancelled) return;
        console.error('Workspace products sync error:', err);
        reportAppError({
          error: err,
          categoryHint: 'sync_error',
          operation: 'Sincronizar catálogo de produtos',
          location: 'Catálogo de produtos (workspaceProducts)',
          componentOrFunction: 'subscribeWorkspaceProducts',
          firestorePath: 'workspaceProducts',
        });
      },
    );

    const unsubSapPi = subscribeWorkspaceSapImportHistory((records) => {
      if (!cancelled) setSapImportHistory(records);
    });

    const unsubSapPa = subscribeWorkspaceSapPaImportHistory((records) => {
      if (!cancelled) setSapPaImportHistory(records);
    });

    const unsubPiImpacts = subscribeWorkspacePiImpacts(
      (records) => {
        if (!cancelled) {
          setPiImpacts(records);
          saveLocalPiImpacts(records);
        }
      },
      () => {
        // Keep local mirror gracefully on transient Firestore error
      },
    );

    return () => {
      cancelled = true;
      unsubRows();
      unsubProducts();
      unsubSapPi();
      unsubSapPa();
      unsubPiImpacts();
    };
  }, [accessStatus, user?.uid]);

  // Column widths persistence (debounced)
  const handleResizeColumn = useCallback((key: PlanFieldKey, width: number) => {
    setColumnWidths((prev) => {
      const next = { ...prev, [key]: width };
      if (widthsTimerRef.current) window.clearTimeout(widthsTimerRef.current);
      widthsTimerRef.current = window.setTimeout(() => saveColumnWidths(next), 200);
      return next;
    });
  }, []);

  const handleResetColumnWidth = useCallback((key: PlanFieldKey) => {
    const def = PLAN_COLUMNS.find((c) => c.key === key);
    if (!def) return;
    handleResizeColumn(key, def.defaultWidth);
  }, [handleResizeColumn]);

  // Dynamic options for the combined filter bar
  const availablePeriodYears = useMemo(
    () => getAvailableYearsForField(rows, periodFilter.dateField),
    [rows, periodFilter.dateField],
  );
  const availableProducts = useMemo(() => getAvailableProducts(rows), [rows]);
  const availableBioreactors = useMemo(() => getAvailableBioreactors(rows), [rows]);
  const availableStatusesPi = useMemo(
    () => getAvailableStatuses(rows, 'statusPi'),
    [rows],
  );
  const availableStatusesPa = useMemo(
    () => getAvailableStatuses(rows, 'statusPa'),
    [rows],
  );

  // Visible rows (period + attribute filters + column filters + global search + sort)
  const periodFilteredRows = useMemo(
    () => applyPeriodFilter(rows, periodFilter),
    [rows, periodFilter],
  );

  const visibleRows = useMemo(
    () => filterAndSortRows(periodFilteredRows, filters, sort, globalSearch),
    [periodFilteredRows, filters, sort, globalSearch],
  );

  const visiblePiMetrics = useMemo(
    () => computeDeduplicatedPiMetrics(visibleRows),
    [visibleRows],
  );

  const activeFilterCount = useMemo(
    () =>
      countActivePeriodFilters(periodFilter) +
      countActiveColumnFilters(filters) +
      (globalSearch.trim() ? 1 : 0),
    [periodFilter, filters, globalSearch],
  );

  const nextRowOrder = useMemo(() => {
    if (rows.length === 0) return 0;
    return Math.max(...rows.map((r) => r.rowOrder)) + 1;
  }, [rows]);

  // Handlers
  const handleSetFilter = useCallback((key: PlanFieldKey, filter: ColumnFilter | undefined) => {
    setFilters((prev) => {
      const next = { ...prev };
      if (!filter) {
        delete next[key];
      } else {
        next[key] = filter;
      }
      return next;
    });
  }, []);

  const piImpactsBadgeCount = useMemo(
    () => piImpacts.length + rows.filter((r) => hasPlanRowPiImpact(r)).length,
    [piImpacts, rows],
  );

  const handleCreatePiImpact = async (record: PiImpactRecord) => {
    if (!requirePermission(permissionsRef.current.canCreateRows, 'Registrar Impacto PI') || !user) {
      return;
    }
    const prevSnapshot = piImpacts;
    setPiImpacts((prev) => {
      const next = [record, ...prev.filter((item) => item.id !== record.id)];
      saveLocalPiImpacts(next);
      return next;
    });
    setSavingCount((c) => c + 1);
    setSaveErrorDetail('');
    try {
      await createWorkspacePiImpact(user.uid, user.email ?? '', record);
      setLastSyncedAtMs(Date.now());
      notify(`Impacto PI registrado: ${record.biorreator} (${record.produto}).`);
    } catch (err) {
      setPiImpacts(prevSnapshot);
      saveLocalPiImpacts(prevSnapshot);
      const msg = formatFriendlyError(err, 'Erro ao salvar impacto PI na nuvem.');
      setSaveErrorDetail(msg);
      setErrorBanner(msg);
      reportAppError({
        error: err,
        categoryHint: 'save_error',
        operation: 'Registrar impacto PI',
        description: msg,
        location: 'Gestão de Dados — Impactos PI',
        componentOrFunction: 'handleCreatePiImpact',
        affectedRecordIds: [record.id],
        firestorePath: 'workspacePiImpacts',
        unsavedChanges: true,
      });
      throw err;
    } finally {
      setSavingCount((c) => Math.max(0, c - 1));
    }
  };

  const handleUpdatePiImpact = async (record: PiImpactRecord) => {
    if (!requirePermission(permissionsRef.current.canEditCells, 'Atualizar Impacto PI') || !user) {
      return;
    }
    const prevSnapshot = piImpacts;
    const updatedRecord: PiImpactRecord = {
      ...record,
      updatedAtMs: Date.now(),
      updatedByEmail: user.email ?? undefined,
    };
    setPiImpacts((prev) => {
      const next = prev.map((item) => (item.id === record.id ? updatedRecord : item));
      saveLocalPiImpacts(next);
      return next;
    });
    setSavingCount((c) => c + 1);
    setSaveErrorDetail('');
    try {
      await updateWorkspacePiImpact(user.email ?? '', updatedRecord);
      setLastSyncedAtMs(Date.now());
    } catch (err) {
      setPiImpacts(prevSnapshot);
      saveLocalPiImpacts(prevSnapshot);
      const msg = formatFriendlyError(err, 'Erro ao atualizar impacto PI na nuvem.');
      setSaveErrorDetail(msg);
      setErrorBanner(msg);
      reportAppError({
        error: err,
        categoryHint: 'save_error',
        operation: 'Atualizar impacto PI',
        description: msg,
        location: 'Gestão de Dados — Impactos PI',
        componentOrFunction: 'handleUpdatePiImpact',
        affectedRecordIds: [record.id],
        firestorePath: 'workspacePiImpacts',
        unsavedChanges: true,
      });
    } finally {
      setSavingCount((c) => Math.max(0, c - 1));
    }
  };

  const handleDeletePiImpact = async (impactId: string) => {
    if (!requirePermission(permissionsRef.current.canDeleteRows, 'Excluir Impacto PI') || !user) {
      return;
    }
    const prevSnapshot = piImpacts;
    setPiImpacts((prev) => {
      const next = prev.filter((item) => item.id !== impactId);
      saveLocalPiImpacts(next);
      return next;
    });
    setSavingCount((c) => c + 1);
    setSaveErrorDetail('');
    try {
      await deleteWorkspacePiImpact(impactId);
      setLastSyncedAtMs(Date.now());
      notify('Registro de Impacto PI excluído.');
    } catch (err) {
      setPiImpacts(prevSnapshot);
      saveLocalPiImpacts(prevSnapshot);
      const msg = formatFriendlyError(err, 'Erro ao excluir impacto PI na nuvem.');
      setSaveErrorDetail(msg);
      setErrorBanner(msg);
      reportAppError({
        error: err,
        categoryHint: 'save_error',
        operation: 'Excluir impacto PI',
        description: msg,
        location: 'Gestão de Dados — Impactos PI',
        componentOrFunction: 'handleDeletePiImpact',
        affectedRecordIds: [impactId],
        firestorePath: 'workspacePiImpacts',
        unsavedChanges: true,
      });
    } finally {
      setSavingCount((c) => Math.max(0, c - 1));
    }
  };

  const handleClearAllFilters = () => {
    setPeriodFilter((prev) => ({
      ...DEFAULT_PERIOD_FILTER,
      dateField: prev.dateField,
    }));
    setFilters({});
    setGlobalSearch('');
    setSort(null);
  };

  const handleAddEmptyRow = async () => {
    if (!requirePermission(permissionsRef.current.canCreateRows) || !user) return;
    const newRow = createNewPlanRow(nextRowOrder);
    setRows((prev) => mergeUpsertedRowsById(prev, [newRow]));
    setSavingCount((c) => c + 1);
    setSaveErrorDetail('');
    try {
      await createWorkspaceRow(user.uid, user.email ?? '', newRow);
      setLastSyncedAtMs(Date.now());
      logAudit({
        action: 'row_create',
        targetType: 'plan_row',
        targetId: newRow.id,
        targetLabel: `Linha ${nextRowOrder + 1}`,
        summary: 'Nova linha adicionada ao plano de produção.',
      });
      notify('Nova linha adicionada (Status PI/PA: Envase programado · Máquina: Quality).');
    } catch (err) {
      setRows((prev) => prev.filter((r) => r.id !== newRow.id));
      const msg = formatFriendlyError(err, 'Erro ao salvar nova linha na nuvem.');
      setSaveErrorDetail(msg);
      setErrorBanner(msg);
      reportAppError({
        error: err,
        categoryHint: 'save_error',
        operation: 'Adicionar nova linha ao plano',
        description: msg,
        location: 'Barra de ferramentas — Nova linha',
        componentOrFunction: 'handleAddEmptyRow',
        affectedRecordIds: [newRow.id],
        firestorePath: 'workspacePlanRows',
        unsavedChanges: true,
        retry: handleAddEmptyRow,
      });
    } finally {
      setSavingCount((c) => Math.max(0, c - 1));
    }
  };

  const handleBulkAddRows = async (entries: PlanRowFields[]) => {
    if (!requirePermission(permissionsRef.current.canCreateRows) || !user) return;
    if (entries.length === 0) return;
    const created = entries.map((fields, i) => createNewPlanRow(nextRowOrder + i, fields));
    const createdIds = new Set(created.map((r) => r.id));
    setRows((prev) => mergeUpsertedRowsById(prev, created));
    setSavingCount((c) => c + 1);
    setSaveErrorDetail('');
    try {
      await batchUpsertWorkspaceRows(user.uid, user.email ?? '', created, []);
      setLastSyncedAtMs(Date.now());
      logAudit({
        action: 'row_create',
        targetType: 'plan_row',
        targetId: created[0].id,
        targetLabel: `${created.length} nova(s) linha(s)`,
        summary: `Inclusão em massa de ${created.length} linha(s) no plano.`,
      });
      notify(`${created.length} linha(s) adicionada(s) em uma única operação.`);
    } catch (err) {
      setRows((prev) => prev.filter((r) => !createdIds.has(r.id)));
      const msg = formatFriendlyError(err, 'Erro ao adicionar linhas na nuvem.');
      setSaveErrorDetail(msg);
      setErrorBanner(msg);
      reportAppError({
        error: err,
        categoryHint: 'save_error',
        operation: `Adicionar ${created.length} linha(s) em massa`,
        description: msg,
        location: 'Inclusão em massa (BulkAddRowsModal)',
        componentOrFunction: 'handleBulkAddRows',
        affectedRecordIds: created.map((r) => r.id),
        firestorePath: 'workspacePlanRows',
        unsavedChanges: true,
        retry: () => handleBulkAddRows(entries),
      });
    } finally {
      setSavingCount((c) => Math.max(0, c - 1));
    }
  };

  const handleCreateMixedOrderDestinations = async (
    sourceRow: PlanRow,
    destinations: Partial<PlanRowFields>[],
  ) => {
    if (!requirePermission(permissionsRef.current.canCreateRows) || !user) return;
    if (destinations.length === 0) return;
    const created = destinations.map((dest, i) =>
      createMixedOrderRow(sourceRow, nextRowOrder + i, dest),
    );
    const createdIds = new Set(created.map((r) => r.id));
    setRows((prev) => mergeUpsertedRowsById(prev, created));
    setSavingCount((c) => c + 1);
    setSaveErrorDetail('');
    try {
      await batchUpsertWorkspaceRows(user.uid, user.email ?? '', created, []);
      setLastSyncedAtMs(Date.now());
      logAudit({
        action: 'mixed_order_create',
        targetType: 'plan_row',
        targetId: sourceRow.id,
        targetLabel: sourceRow.lotePi || sourceRow.ordemPi || sourceRow.id,
        summary: `${created.length} destino(s) de ordem mista criado(s).`,
      });
      notify(
        `${created.length} destino(s) de ordem mista criado(s) para o lote PI ${sourceRow.lotePi || sourceRow.ordemPi || 'selecionado'}.`,
      );
    } catch (err) {
      setRows((prev) => prev.filter((r) => !createdIds.has(r.id)));
      const msg = formatFriendlyError(err, 'Erro ao salvar destinos da ordem mista na nuvem.');
      setSaveErrorDetail(msg);
      setErrorBanner(msg);
      reportAppError({
        error: err,
        categoryHint: 'mixed_order_error',
        operation: 'Salvar destinos adicionais da Ordem Mista',
        description: msg,
        location: 'Ordem Mista (MixedOrderModal)',
        componentOrFunction: 'handleCreateMixedOrderDestinations',
        affectedRecordIds: [sourceRow.id, ...created.map((r) => r.id)],
        firestorePath: 'workspacePlanRows',
        unsavedChanges: true,
        retry: () => handleCreateMixedOrderDestinations(sourceRow, destinations),
      });
    } finally {
      setSavingCount((c) => Math.max(0, c - 1));
    }
  };

  const handleCreateLinkedMixedOrder = async (draft: {
    produto: string;
    biorreator: string;
    dataEnvasePi: string;
    exportMarket: MixedOrderExportMarket;
    totalPiDoses: string;
    exportPiDoses: string;
    skuPaExportOverride?: string;
    skuPaNationalOverride?: string;
  }) => {
    if (!requirePermission(permissionsRef.current.canCreateRows, 'Criar Ordem Mista') || !user) return;
    let exportRow: PlanRow;
    let nationalRow: PlanRow;
    try {
      const built = createLinkedMixedOrderRows({
        ...draft,
        startRowOrder: nextRowOrder,
        products: productsRef.current,
      });
      exportRow = built.exportRow;
      nationalRow = built.nationalRow;
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Erro ao calcular as linhas vinculadas da Ordem Mista.';
      setErrorBanner(msg);
      reportAppError({
        error: err,
        categoryHint: 'mixed_order_error',
        operation: `Criar Ordem Mista (${draft.exportMarket} + BR)`,
        description: msg,
        location: 'Modal Nova Ordem Mista',
        componentOrFunction: 'createLinkedMixedOrderRows',
        unsavedChanges: true,
      });
      throw err;
    }
    const created = [exportRow, nationalRow];
    const createdIds = new Set(created.map((r) => r.id));
    setRows((prev) => mergeUpsertedRowsById(prev, created));
    setSavingCount((c) => c + 1);
    setSaveErrorDetail('');
    try {
      await batchUpsertWorkspaceRows(user.uid, user.email ?? '', created, []);
      setLastSyncedAtMs(Date.now());
      logAudit({
        action: 'mixed_order_create',
        targetType: 'plan_row',
        targetId: exportRow.id,
        targetLabel: `${draft.produto} (${draft.exportMarket} + BR)`,
        summary: `Ordem Mista criada (${draft.exportMarket}: ${formatIntegerWithThousandDots(exportRow.planoVolumePiDoses)} doses · BR: ${formatIntegerWithThousandDots(nationalRow.planoVolumePiDoses)} doses).`,
      });
      notify(
        `Ordem Mista criada: Exportação (${draft.exportMarket}) ${formatIntegerWithThousandDots(exportRow.planoVolumePiDoses)} doses · Nacional (BR) ${formatIntegerWithThousandDots(nationalRow.planoVolumePiDoses)} doses.`,
      );
    } catch (err) {
      setRows((prev) => prev.filter((r) => !createdIds.has(r.id)));
      const msg = formatFriendlyError(err, 'Erro ao salvar Ordem Mista na nuvem.');
      setSaveErrorDetail(msg);
      setErrorBanner(msg);
      reportAppError({
        error: err,
        categoryHint: 'mixed_order_error',
        operation: `Criar Ordem Mista (${draft.produto} — ${draft.exportMarket} + BR)`,
        description: msg,
        location: 'Modal Nova Ordem Mista',
        componentOrFunction: 'handleCreateLinkedMixedOrder',
        affectedRecordIds: [exportRow.id, nationalRow.id],
        firestorePath: 'workspacePlanRows',
        unsavedChanges: true,
        retry: () => handleCreateLinkedMixedOrder(draft),
      });
    } finally {
      setSavingCount((c) => Math.max(0, c - 1));
    }
  };

  const handleAdjustMixedOrderTotal = async (
    exportRow: PlanRow,
    nationalRow: PlanRow,
    newTotalDoses: string,
  ) => {
    if (!requirePermission(permissionsRef.current.canEditCells) || !user) return;
    const result = computeMixedOrderTotalUpdate(exportRow, nationalRow, newTotalDoses);
    if (!result.ok || !result.exportPatch || !result.nationalPatch) {
      const msg = result.error ?? 'Não foi possível ajustar o volume total da Ordem Mista.';
      setErrorBanner(msg);
      reportAppError({
        error: new Error(msg),
        categoryHint: 'calculation_error',
        operation: 'Calcular ajuste de volume total da Ordem Mista',
        description: msg,
        location: 'Ordem Mista — Ajuste de volume total',
        componentOrFunction: 'handleAdjustMixedOrderTotal',
        affectedRecordIds: [exportRow.id, nationalRow.id],
      });
      return;
    }

    const buildPrev = (row: PlanRow, patch: PlanRowUpdatePatch): PlanRowUpdatePatch => {
      const prev: PlanRowUpdatePatch = {};
      for (const k of Object.keys(patch) as (keyof PlanRowUpdatePatch)[]) {
        const prevVal = row[k] ?? '';
        const nextVal = patch[k] ?? '';
        if (prevVal !== nextVal) {
          (prev as Record<string, string>)[k] = prevVal;
        }
      }
      return prev;
    };

    const exportPrev = buildPrev(exportRow, result.exportPatch);
    const nationalPrev = buildPrev(nationalRow, result.nationalPatch);
    const undoEntries = [
      { id: exportRow.id, prevPatch: exportPrev },
      { id: nationalRow.id, prevPatch: nationalPrev },
    ];

    const userEmail = user.email ?? '';
    const linkedUpdates = [
      {
        rowId: exportRow.id,
        patch: result.exportPatch,
        baseFields: extractFields(exportRow),
        expectedUpdatedAtMs: exportRow.updatedAtMs,
      },
      {
        rowId: nationalRow.id,
        patch: result.nationalPatch,
        baseFields: extractFields(nationalRow),
        expectedUpdatedAtMs: nationalRow.updatedAtMs,
      },
    ];

    const applyOptimisticTotal = () => {
      setRows((prev) => {
        const next = prev.map((r) => {
          if (r.id === exportRow.id) return { ...r, ...result.exportPatch };
          if (r.id === nationalRow.id) return { ...r, ...result.nationalPatch };
          return r;
        });
        rowsRef.current = next;
        return next;
      });
    };

    const revertTotal = () => {
      setRows((prev) => {
        const next = prev.map((r) => {
          if (r.id === exportRow.id) return { ...r, ...exportPrev };
          if (r.id === nationalRow.id) return { ...r, ...nationalPrev };
          return r;
        });
        rowsRef.current = next;
        return next;
      });
    };

    const executeTotalSave = async () => {
      applyOptimisticTotal();
      setSavingCount((c) => c + 1);
      setSaveErrorDetail('');
      setFailedSaveAction(null);
      try {
        await updateLinkedWorkspaceRowsWithConflictCheck({
          userEmail,
          updates: linkedUpdates,
        });
        pushUndoEntry('ajuste de volume total da Ordem Mista', undoEntries);
        setLastSyncedAtMs(Date.now());
        setErrorBanner('');
        logAudit({
          action: 'cell_edit',
          targetType: 'plan_row',
          targetId: exportRow.id,
          targetLabel: `${exportRow.produto || exportRow.id} · Ordem Mista`,
          summary: `Volume total da Ordem Mista ajustado para ${formatIntegerWithThousandDots(String(result.totalDoses))} doses (Nacional recalculado para ${formatIntegerWithThousandDots(String(result.nationalDoses))} doses).`,
        });
        notify(
          `Volume total ajustado: ${formatIntegerWithThousandDots(String(result.totalDoses))} doses (Nacional: ${formatIntegerWithThousandDots(String(result.nationalDoses))} doses).`,
        );
      } catch (err) {
        const msg = formatFriendlyError(err, 'Erro ao ajustar volume total da Ordem Mista.');
        setSaveErrorDetail(msg);
        setErrorBanner(msg);
        setFailedSaveAction({
          message: msg,
          contextLabel: 'Ajuste de volume total da Ordem Mista',
          retry: executeTotalSave,
          discard: () => {
            revertTotal();
            setFailedSaveAction(null);
            setSaveErrorDetail('');
            setErrorBanner('');
          },
        });
        reportAppError({
          error: err,
          categoryHint: 'mixed_order_error',
          operation: 'Ajustar volume total da Ordem Mista',
          description: msg,
          location: 'Ordem Mista — Volume total PI',
          componentOrFunction: 'handleAdjustMixedOrderTotal',
          affectedRecordIds: [exportRow.id, nationalRow.id],
          firestorePath: 'workspacePlanRows',
          unsavedChanges: true,
          retry: executeTotalSave,
        });
      } finally {
        setSavingCount((c) => Math.max(0, c - 1));
      }
    };

    await executeTotalSave();
  };

  const pushUndoEntry = useCallback(
    (label: string, updates: { id: string; prevPatch: PlanRowUpdatePatch }[]) => {
      if (updates.length === 0) return;
      undoStackRef.current.push({ label, updates });
      if (undoStackRef.current.length > 30) {
        undoStackRef.current.shift();
      }
    },
    [],
  );

  const applyCellPatch = useCallback(
    async (
      rowId: string,
      key: PlanFieldKey,
      value: string,
      options?: { replaceExisting?: boolean },
    ) => {
      if (!requirePermission(permissionsRef.current.canEditCells) || !user) return;
      const targetRow = rowsRef.current.find((r) => r.id === rowId);
      if (!targetRow) return;

      const linkedResult = computeMixedOrderLinkedCellUpdate({
        row: targetRow,
        allRows: rowsRef.current,
        key,
        rawValue: value,
        products: productsRef.current,
        options,
      });

      if (!linkedResult.ok) {
        const colLabelErr = PLAN_COLUMNS.find((c) => c.key === key)?.label ?? key;
        const msg = linkedResult.error ?? 'Alteração inválida para esta Ordem Mista.';
        setErrorBanner(msg);
        reportAppError({
          error: new Error(msg),
          categoryHint: 'mixed_order_error',
          operation: `Editar campo "${colLabelErr}" em Ordem Mista`,
          description: msg,
          location: `Planilha — ${colLabelErr}`,
          componentOrFunction: 'computeMixedOrderLinkedCellUpdate',
          affectedRecordIds: [rowId],
          fields: [key],
        });
        return;
      }

      const collectPrevPatch = (row: PlanRow, patch: PlanRowUpdatePatch): PlanRowUpdatePatch => {
        const prev: PlanRowUpdatePatch = {};
        for (const k of Object.keys(patch) as (keyof PlanRowUpdatePatch)[]) {
          const prevVal = row[k] ?? '';
          const nextVal = patch[k] ?? '';
          if (prevVal !== nextVal) {
            (prev as Record<string, string>)[k] = prevVal;
          }
        }
        return prev;
      };

      const patch = linkedResult.primaryPatch;
      const prevPatch = collectPrevPatch(targetRow, patch);
      const siblingRow = linkedResult.siblingId
        ? rowsRef.current.find((r) => r.id === linkedResult.siblingId)
        : undefined;
      const siblingPatch = linkedResult.siblingPatch;
      const siblingPrevPatch =
        siblingRow && siblingPatch ? collectPrevPatch(siblingRow, siblingPatch) : {};

      const hasPrimaryChanges = Object.keys(prevPatch).length > 0;
      const hasSiblingChanges = Boolean(siblingRow && Object.keys(siblingPrevPatch).length > 0);
      if (!hasPrimaryChanges && !hasSiblingChanges) return;

      const undoUpdates: { id: string; prevPatch: PlanRowUpdatePatch }[] = [];
      if (hasPrimaryChanges) undoUpdates.push({ id: rowId, prevPatch });
      if (hasSiblingChanges && siblingRow) {
        undoUpdates.push({ id: siblingRow.id, prevPatch: siblingPrevPatch });
      }

      const userEmail = user.email ?? '';
      const colLabel = PLAN_COLUMNS.find((c) => c.key === key)?.label ?? key;
      const rowLabel = targetRow.ordemPi || targetRow.ordemPa || targetRow.produto || rowId;

      const cloudUpdates: Array<{
        rowId: string;
        patch: PlanRowUpdatePatch;
        baseFields: Partial<PlanRowFields>;
        expectedUpdatedAtMs?: number;
      }> = [];

      if (hasPrimaryChanges) {
        cloudUpdates.push({
          rowId,
          patch,
          baseFields: extractFields(targetRow),
          expectedUpdatedAtMs: targetRow.updatedAtMs,
        });
      }
      if (hasSiblingChanges && siblingRow && siblingPatch) {
        cloudUpdates.push({
          rowId: siblingRow.id,
          patch: siblingPatch,
          baseFields: extractFields(siblingRow),
          expectedUpdatedAtMs: siblingRow.updatedAtMs,
        });
      }

      const applyOptimisticCell = () => {
        setRows((prev) => {
          const next = prev.map((r) => {
            if (r.id === rowId && hasPrimaryChanges) return { ...r, ...patch };
            if (siblingRow && r.id === siblingRow.id && hasSiblingChanges && siblingPatch) {
              return { ...r, ...siblingPatch };
            }
            return r;
          });
          rowsRef.current = next;
          return next;
        });
      };

      const revertCell = () => {
        setRows((prev) => {
          const next = prev.map((r) => {
            if (r.id === rowId && hasPrimaryChanges) return { ...r, ...prevPatch };
            if (siblingRow && r.id === siblingRow.id && hasSiblingChanges) {
              return { ...r, ...siblingPrevPatch };
            }
            return r;
          });
          rowsRef.current = next;
          return next;
        });
      };

      const pendingEntries: Array<{ id: string; patch: PlanRowUpdatePatch }> = [];
      if (hasPrimaryChanges) pendingEntries.push({ id: rowId, patch });
      if (hasSiblingChanges && siblingRow && siblingPatch) {
        pendingEntries.push({ id: siblingRow.id, patch: siblingPatch });
      }

      const executeCellSave = async () => {
        trackPendingPatches(pendingEntries);
        applyOptimisticCell();
        setSavingCount((c) => c + 1);
        setSaveErrorDetail('');
        setFailedSaveAction(null);
        try {
          await updateLinkedWorkspaceRowsWithConflictCheck({
            userEmail,
            updates: cloudUpdates,
          });
          releasePendingPatches(pendingEntries);
          pushUndoEntry(
            hasSiblingChanges ? 'edição sincronizada de Ordem Mista' : 'edição de célula',
            undoUpdates,
          );
          setLastSyncedAtMs(Date.now());
          setErrorBanner('');
          logAudit({
            action: 'cell_edit',
            targetType: 'plan_row',
            targetId: rowId,
            targetLabel: `${rowLabel} · ${colLabel}`,
            summary: hasSiblingChanges
              ? `Campo "${colLabel}" alterado e sincronizado com a linha vinculada da Ordem Mista.`
              : `Campo "${colLabel}" alterado.`,
            previousValue: String(prevPatch[key] ?? ''),
            newValue: String(patch[key] ?? ''),
          });
        } catch (err) {
          if (err instanceof RowConflictError) {
            releasePendingPatches(pendingEntries);
            const { conflict } = err;
            setRows((prev) => {
              const next = prev
                .map((r) => {
                  if (conflict.serverRow && r.id === conflict.rowId) return conflict.serverRow;
                  if (r.id === rowId && hasPrimaryChanges) return { ...r, ...prevPatch };
                  if (siblingRow && r.id === siblingRow.id && hasSiblingChanges) {
                    return { ...r, ...siblingPrevPatch };
                  }
                  return r;
                })
                .filter((r) => conflict.serverRow !== null || r.id !== conflict.rowId);
              rowsRef.current = next;
              return next;
            });
            setPendingConflict({
              conflict,
              retryOverwrite: async () => {
                trackPendingPatches(pendingEntries);
                applyOptimisticCell();
                setSavingCount((c) => c + 1);
                setSaveErrorDetail('');
                setFailedSaveAction(null);
                try {
                  await updateLinkedWorkspaceRowsWithConflictCheck({
                    userEmail,
                    updates: cloudUpdates,
                    forceOverwrite: true,
                  });
                  releasePendingPatches(pendingEntries);
                  pushUndoEntry(
                    hasSiblingChanges ? 'edição sincronizada de Ordem Mista' : 'edição de célula',
                    undoUpdates,
                  );
                  setLastSyncedAtMs(Date.now());
                  setErrorBanner('');
                  logAudit({
                    action: 'cell_edit',
                    targetType: 'plan_row',
                    targetId: rowId,
                    targetLabel: `${rowLabel} · ${colLabel}`,
                    summary: `Campo "${colLabel}" alterado (sobrescrita confirmada após conflito simultâneo).`,
                    previousValue: String(conflict.serverRow?.[key] ?? prevPatch[key] ?? ''),
                    newValue: String(patch[key] ?? ''),
                  });
                  notify('Sua alteração foi aplicada à base compartilhada.');
                } catch (overwriteErr) {
                  const msg = formatFriendlyError(overwriteErr, 'Erro ao aplicar alteração na base.');
                  setSaveErrorDetail(msg);
                  setErrorBanner(msg);
                  const retryOverwriteAction = async () => {
                    trackPendingPatches(pendingEntries);
                    applyOptimisticCell();
                    setSavingCount((c) => c + 1);
                    setSaveErrorDetail('');
                    setFailedSaveAction(null);
                    try {
                      await updateLinkedWorkspaceRowsWithConflictCheck({
                        userEmail,
                        updates: cloudUpdates,
                        forceOverwrite: true,
                      });
                      releasePendingPatches(pendingEntries);
                      pushUndoEntry(
                        hasSiblingChanges ? 'edição sincronizada de Ordem Mista' : 'edição de célula',
                        undoUpdates,
                      );
                      setLastSyncedAtMs(Date.now());
                      setErrorBanner('');
                    } catch (retryErr) {
                      const retryMsg = formatFriendlyError(retryErr, 'Erro ao aplicar alteração na base.');
                      setSaveErrorDetail(retryMsg);
                      setErrorBanner(retryMsg);
                      reportAppError({
                        error: retryErr,
                        categoryHint: hasSiblingChanges ? 'mixed_order_error' : 'save_error',
                        operation: `Reenviar alteração do campo "${colLabel}"`,
                        description: retryMsg,
                        location: `Planilha — ${colLabel} (${rowLabel})`,
                        componentOrFunction: 'applyCellPatch.retryOverwrite',
                        affectedRecordIds: cloudUpdates.map((u) => u.rowId),
                        fields: Object.keys(patch),
                        firestorePath: 'workspacePlanRows',
                        unsavedChanges: true,
                        retry: retryOverwriteAction,
                      });
                    } finally {
                      setSavingCount((c) => Math.max(0, c - 1));
                    }
                  };
                  setFailedSaveAction({
                    message: msg,
                    contextLabel: `${colLabel} (${rowLabel})`,
                    retry: retryOverwriteAction,
                    discard: () => {
                      releasePendingPatches(pendingEntries);
                      revertCell();
                      setFailedSaveAction(null);
                      setSaveErrorDetail('');
                      setErrorBanner('');
                    },
                  });
                  reportAppError({
                    error: overwriteErr,
                    categoryHint: hasSiblingChanges ? 'mixed_order_error' : 'save_error',
                    operation: `Salvar campo "${colLabel}" após conflito`,
                    description: msg,
                    location: `Planilha — ${colLabel} (${rowLabel})`,
                    componentOrFunction: 'applyCellPatch.overwrite',
                    affectedRecordIds: cloudUpdates.map((u) => u.rowId),
                    fields: Object.keys(patch),
                    firestorePath: 'workspacePlanRows',
                    unsavedChanges: true,
                    retry: retryOverwriteAction,
                  });
                } finally {
                  setSavingCount((c) => Math.max(0, c - 1));
                }
              },
            });
            return;
          }
          // Non-destructive failure: preserve attempted value visually while marking status as error (never synced)
          const msg = formatFriendlyError(err, 'Erro ao atualizar célula na nuvem.');
          setSaveErrorDetail(msg);
          setErrorBanner(msg);
          setFailedSaveAction({
            message: msg,
            contextLabel: `${colLabel} (${rowLabel})`,
            retry: executeCellSave,
            discard: () => {
              releasePendingPatches(pendingEntries);
              revertCell();
              setFailedSaveAction(null);
              setSaveErrorDetail('');
              setErrorBanner('');
            },
          });
          reportAppError({
            error: err,
            categoryHint: hasSiblingChanges ? 'mixed_order_error' : 'save_error',
            operation: `Salvar alteração no campo "${colLabel}"`,
            description: msg,
            location: `Planilha — ${colLabel} (${rowLabel})`,
            componentOrFunction: 'applyCellPatch',
            affectedRecordIds: cloudUpdates.map((u) => u.rowId),
            fields: Object.keys(patch),
            firestorePath: 'workspacePlanRows',
            unsavedChanges: true,
            retry: executeCellSave,
          });
        } finally {
          setSavingCount((c) => Math.max(0, c - 1));
        }
      };

      await executeCellSave();
    },
    [logAudit, notify, pushUndoEntry, releasePendingPatches, requirePermission, trackPendingPatches, user],
  );

  const handleApplyBatchPatches = useCallback(
    async (patches: BatchRowPatch[], label: string) => {
      if (!requirePermission(permissionsRef.current.canBulkEdit) || !user) return;
      if (patches.length === 0) return;
      const expandedPatches = expandBatchPatchesWithMixedOrderSync(patches, rowsRef.current);
      const patchMap = new Map<string, PlanRowUpdatePatch>();
      const prevMap = new Map<string, PlanRowUpdatePatch>();
      const undoUpdates: { id: string; prevPatch: PlanRowUpdatePatch }[] = [];
      const cloudUpdates: { id: string; patch: PlanRowUpdatePatch }[] = [];
      const conflictCandidates: Array<{
        id: string;
        patch: PlanRowUpdatePatch;
        baseFields: Partial<PlanRowFields>;
        expectedUpdatedAtMs?: number;
      }> = [];
      const rowMap = new Map(rowsRef.current.map((r) => [r.id, r]));

      for (const item of expandedPatches) {
        const existing = rowMap.get(item.rowId);
        if (!existing) continue;
        const prevPatch: PlanRowUpdatePatch = {};
        const cleanPatch: PlanRowUpdatePatch = {};
        for (const [k, v] of Object.entries(item.patch) as [keyof PlanRowUpdatePatch, string | undefined][]) {
          if (v === undefined) continue;
          if ((existing[k] ?? '') !== v) {
            (prevPatch as Record<string, string>)[k] = existing[k] ?? '';
            (cleanPatch as Record<string, string>)[k] = v;
          }
        }
        if (Object.keys(cleanPatch).length > 0) {
          patchMap.set(item.rowId, cleanPatch);
          prevMap.set(item.rowId, prevPatch);
          undoUpdates.push({ id: item.rowId, prevPatch });
          cloudUpdates.push({ id: item.rowId, patch: cleanPatch });
          conflictCandidates.push({
            id: item.rowId,
            patch: cleanPatch,
            baseFields: extractFields(existing),
            expectedUpdatedAtMs: existing.updatedAtMs,
          });
        }
      }

      if (cloudUpdates.length === 0) return;

      const userEmail = user.email ?? '';
      const applyOptimisticBatch = () => {
        setRows((prev) => {
          const next = prev.map((r) => {
            const p = patchMap.get(r.id);
            return p ? { ...r, ...p } : r;
          });
          rowsRef.current = next;
          return next;
        });
      };

      const revertBatch = () => {
        setRows((prev) => {
          const next = prev.map((r) => {
            const p = prevMap.get(r.id);
            return p ? { ...r, ...p } : r;
          });
          rowsRef.current = next;
          return next;
        });
      };

      const commitBatch = async (isConflictOverride = false) => {
        trackPendingPatches(cloudUpdates);
        applyOptimisticBatch();
        setSavingCount((c) => c + 1);
        setSaveErrorDetail('');
        setFailedSaveAction(null);
        try {
          await batchUpsertWorkspaceRows(user.uid, userEmail, [], cloudUpdates);
          releasePendingPatches(cloudUpdates);
          pushUndoEntry(label, undoUpdates);
          setLastSyncedAtMs(Date.now());
          setErrorBanner('');
          logAudit({
            action: 'batch_edit',
            targetType: 'plan_row',
            targetId: cloudUpdates[0].id,
            targetLabel: `${cloudUpdates.length} linha(s)`,
            summary: isConflictOverride
              ? `Operação em massa: ${label} (${cloudUpdates.length} linha(s), sobrescrita confirmada após conflito).`
              : `Operação em massa: ${label} (${cloudUpdates.length} linha(s)).`,
          });
          if (isConflictOverride) {
            notify('Alteração em massa aplicada à base compartilhada.');
          }
        } catch (err) {
          const msg = formatFriendlyError(err, 'Erro ao salvar edição em massa na nuvem.');
          setSaveErrorDetail(msg);
          setErrorBanner(msg);
          setFailedSaveAction({
            message: msg,
            contextLabel: `${label} (${cloudUpdates.length} linha(s))`,
            retry: () => commitBatch(isConflictOverride),
            discard: () => {
              releasePendingPatches(cloudUpdates);
              revertBatch();
              setFailedSaveAction(null);
              setSaveErrorDetail('');
              setErrorBanner('');
            },
          });
          reportAppError({
            error: err,
            categoryHint: 'save_error',
            operation: `Salvar edição em massa (${label})`,
            description: msg,
            location: `Planilha — Edição em massa (${cloudUpdates.length} linha(s))`,
            componentOrFunction: 'handleApplyBatchPatches.commitBatch',
            affectedRecordIds: cloudUpdates.map((u) => u.id),
            firestorePath: 'workspacePlanRows',
            unsavedChanges: true,
            retry: () => commitBatch(isConflictOverride),
          });
        } finally {
          setSavingCount((c) => Math.max(0, c - 1));
        }
      };

      const executeBatchWithConflictCheck = async () => {
        trackPendingPatches(cloudUpdates);
        applyOptimisticBatch();
        setSavingCount((c) => c + 1);
        setSaveErrorDetail('');
        setFailedSaveAction(null);
        try {
          const conflict = await detectBatchWorkspaceConflict({
            userEmail,
            updates: conflictCandidates,
          });
          if (conflict) {
            releasePendingPatches(cloudUpdates);
            setRows((prev) => {
              const next = prev.map((r) => {
                if (conflict.serverRow && r.id === conflict.rowId) return conflict.serverRow;
                const p = prevMap.get(r.id);
                return p ? { ...r, ...p } : r;
              });
              rowsRef.current = next;
              return next;
            });
            setPendingConflict({
              conflict,
              retryOverwrite: () => commitBatch(true),
            });
            return;
          }
          await batchUpsertWorkspaceRows(user.uid, userEmail, [], cloudUpdates);
          releasePendingPatches(cloudUpdates);
          pushUndoEntry(label, undoUpdates);
          setLastSyncedAtMs(Date.now());
          setErrorBanner('');
          logAudit({
            action: 'batch_edit',
            targetType: 'plan_row',
            targetId: cloudUpdates[0].id,
            targetLabel: `${cloudUpdates.length} linha(s)`,
            summary: `Operação em massa: ${label} (${cloudUpdates.length} linha(s)).`,
          });
        } catch (err) {
          const msg = formatFriendlyError(err, 'Erro ao salvar edição em massa na nuvem.');
          setSaveErrorDetail(msg);
          setErrorBanner(msg);
          setFailedSaveAction({
            message: msg,
            contextLabel: `${label} (${cloudUpdates.length} linha(s))`,
            retry: executeBatchWithConflictCheck,
            discard: () => {
              releasePendingPatches(cloudUpdates);
              revertBatch();
              setFailedSaveAction(null);
              setSaveErrorDetail('');
              setErrorBanner('');
            },
          });
          reportAppError({
            error: err,
            categoryHint: 'save_error',
            operation: `Salvar edição em massa (${label})`,
            description: msg,
            location: `Planilha — Edição em massa (${cloudUpdates.length} linha(s))`,
            componentOrFunction: 'handleApplyBatchPatches',
            affectedRecordIds: cloudUpdates.map((u) => u.id),
            firestorePath: 'workspacePlanRows',
            unsavedChanges: true,
            retry: executeBatchWithConflictCheck,
          });
        } finally {
          setSavingCount((c) => Math.max(0, c - 1));
        }
      };

      await executeBatchWithConflictCheck();
    },
    [logAudit, notify, pushUndoEntry, releasePendingPatches, requirePermission, trackPendingPatches, user],
  );

  const handleUndo = useCallback(async () => {
    if (!requirePermission(permissionsRef.current.canEditCells) || !user) return;
    const entry = undoStackRef.current.pop();
    if (!entry) {
      notify('Nada para desfazer.');
      return;
    }

    const revertMap = new Map(entry.updates.map((u) => [u.id, u.prevPatch]));
    const cloudUpdates = entry.updates.map((u) => ({ id: u.id, patch: u.prevPatch }));

    setRows((prev) => {
      const next = prev.map((r) => {
        const p = revertMap.get(r.id);
        return p ? { ...r, ...p } : r;
      });
      rowsRef.current = next;
      return next;
    });

    setSavingCount((c) => c + 1);
    setSaveErrorDetail('');
    try {
      await batchUpsertWorkspaceRows(user.uid, user.email ?? '', [], cloudUpdates);
      setLastSyncedAtMs(Date.now());
      logAudit({
        action: 'batch_edit',
        targetType: 'plan_row',
        targetId: cloudUpdates[0].id,
        targetLabel: `${cloudUpdates.length} linha(s)`,
        summary: `Desfeito: ${entry.label} (${entry.updates.length} linha(s)).`,
      });
      notify(`Desfeito: ${entry.label} (${entry.updates.length} linha(s) restaurada(s)).`);
    } catch (err) {
      const msg = formatFriendlyError(err, 'Erro ao desfazer alteração na nuvem.');
      setSaveErrorDetail(msg);
      setErrorBanner(msg);
      reportAppError({
        error: err,
        categoryHint: 'save_error',
        operation: `Desfazer alteração (${entry.label})`,
        description: msg,
        location: 'Planilha — Desfazer (Ctrl+Z)',
        componentOrFunction: 'handleUndo',
        affectedRecordIds: cloudUpdates.map((u) => u.id),
        firestorePath: 'workspacePlanRows',
        unsavedChanges: true,
      });
    } finally {
      setSavingCount((c) => Math.max(0, c - 1));
    }
  }, [logAudit, notify, requirePermission, user]);

  const handleUpdateCell = useCallback(
    async (rowId: string, key: PlanFieldKey, value: string) => {
      if (!requirePermission(permissionsRef.current.canEditCells)) return;
      if (key === 'produto') {
        const targetRow = rowsRef.current.find((r) => r.id === rowId);
        if (targetRow) {
          const conflictInfo = detectProductConflicts(targetRow, value, productsRef.current);
          if (conflictInfo) {
            setPendingProductSwitch({
              rowId,
              newProductName: value,
              conflicts: conflictInfo.conflicts,
            });
            return;
          }
        }
      }
      await applyCellPatch(rowId, key, value);
    },
    [applyCellPatch, requirePermission],
  );

  const handleSaveProduct = useCallback(
    async (product: ProductCatalogEntry, isNew: boolean) => {
      if (!requirePermission(permissionsRef.current.canManageProducts) || !user) return;
      const previous = productsRef.current.find((p) => p.id === product.id);
      setSavingCount((c) => c + 1);
      setSaveErrorDetail('');
      try {
        await saveWorkspaceProduct(user.uid, user.email ?? '', product, isNew);
        setLastSyncedAtMs(Date.now());
      } catch (err) {
        const msg = formatFriendlyError(err, 'Erro ao salvar produto na base.');
        setSaveErrorDetail(msg);
        reportAppError({
          error: err,
          categoryHint: 'save_error',
          operation: isNew ? `Cadastrar produto "${product.name}"` : `Atualizar produto "${product.name}"`,
          description: msg,
          location: 'Cadastro de Produtos',
          componentOrFunction: 'handleSaveProduct',
          affectedRecordIds: [product.id],
          firestorePath: 'workspaceProducts',
          unsavedChanges: true,
        });
        throw err;
      } finally {
        setSavingCount((c) => Math.max(0, c - 1));
      }
      setProducts((prev) => {
        const next = isNew
          ? [...prev, product]
          : prev.map((p) => (p.id === product.id ? product : p));
        productsRef.current = next;
        return next;
      });
      logAudit({
        action: isNew ? 'product_create' : 'product_update',
        targetType: 'product',
        targetId: product.id,
        targetLabel: product.name,
        summary: isNew ? `Produto "${product.name}" cadastrado.` : `Produto "${product.name}" atualizado.`,
        previousValue: previous ? `${previous.name} (${previous.skuPi})` : '',
        newValue: `${product.name} (${product.skuPi})`,
      });
      notify(isNew ? `Produto "${product.name}" cadastrado.` : `Produto "${product.name}" atualizado.`);
    },
    [logAudit, notify, requirePermission, user],
  );

  const handleDeleteProduct = useCallback(
    async (productId: string) => {
      if (!requirePermission(permissionsRef.current.canManageProducts) || !user) return;
      const target = productsRef.current.find((p) => p.id === productId);
      setSavingCount((c) => c + 1);
      setSaveErrorDetail('');
      try {
        await deleteWorkspaceProduct(productId);
        setLastSyncedAtMs(Date.now());
      } catch (err) {
        const msg = formatFriendlyError(err, 'Erro ao excluir produto da base.');
        setSaveErrorDetail(msg);
        reportAppError({
          error: err,
          categoryHint: 'save_error',
          operation: `Excluir produto "${target?.name ?? productId}"`,
          description: msg,
          location: 'Cadastro de Produtos',
          componentOrFunction: 'handleDeleteProduct',
          affectedRecordIds: [productId],
          firestorePath: 'workspaceProducts',
          unsavedChanges: true,
        });
        throw err;
      } finally {
        setSavingCount((c) => Math.max(0, c - 1));
      }
      setProducts((prev) => {
        const next = prev.filter((p) => p.id !== productId);
        productsRef.current = next;
        return next;
      });
      logAudit({
        action: 'product_delete',
        targetType: 'product',
        targetId: productId,
        targetLabel: target?.name ?? productId,
        summary: `Produto "${target?.name ?? productId}" removido do cadastro.`,
        previousValue: target ? `${target.name} (${target.skuPi})` : '',
        newValue: 'Removido',
      });
      notify('Produto removido do cadastro.');
    },
    [logAudit, notify, requirePermission, user],
  );

  const handleDuplicateRow = async (rowId: string) => {
    if (!requirePermission(permissionsRef.current.canCreateRows) || !user) return;
    const source = rows.find((r) => r.id === rowId);
    if (!source) return;
    const dup = duplicateRow(source, nextRowOrder);
    setRows((prev) => mergeUpsertedRowsById(prev, [dup]));
    setSavingCount((c) => c + 1);
    setSaveErrorDetail('');
    try {
      await createWorkspaceRow(user.uid, user.email ?? '', dup);
      setLastSyncedAtMs(Date.now());
      logAudit({
        action: 'row_duplicate',
        targetType: 'plan_row',
        targetId: dup.id,
        targetLabel: source.ordemPi || source.ordemPa || source.produto || rowId,
        summary: 'Linha duplicada com dados preservados.',
      });
      notify('Linha duplicada (mesmos dados e zeros à esquerda preservados).');
    } catch (err) {
      setRows((prev) => prev.filter((r) => r.id !== dup.id));
      const msg = formatFriendlyError(err, 'Erro ao duplicar linha na nuvem.');
      setSaveErrorDetail(msg);
      setErrorBanner(msg);
      reportAppError({
        error: err,
        categoryHint: 'save_error',
        operation: 'Duplicar linha do plano',
        description: msg,
        location: 'Planilha — Duplicar linha',
        componentOrFunction: 'handleDuplicateRow',
        affectedRecordIds: [rowId, dup.id],
        firestorePath: 'workspacePlanRows',
        unsavedChanges: true,
        retry: () => handleDuplicateRow(rowId),
      });
    } finally {
      setSavingCount((c) => Math.max(0, c - 1));
    }
  };

  const handleDuplicateSelected = async () => {
    if (!requirePermission(permissionsRef.current.canCreateRows) || !user) return;
    const chosen = visibleRows.filter((r) => selectedRowIds.has(r.id));
    if (chosen.length === 0) return;
    const created = chosen.map((r, i) => duplicateRow(r, nextRowOrder + i));
    const createdIds = new Set(created.map((r) => r.id));
    setRows((prev) => mergeUpsertedRowsById(prev, created));
    setSavingCount((c) => c + 1);
    setSaveErrorDetail('');
    try {
      await batchUpsertWorkspaceRows(user.uid, user.email ?? '', created, []);
      setLastSyncedAtMs(Date.now());
      setSelectedRowIds(new Set());
      logAudit({
        action: 'row_duplicate',
        targetType: 'plan_row',
        targetId: created[0].id,
        targetLabel: `${created.length} linha(s)`,
        summary: `${created.length} linha(s) duplicada(s).`,
      });
      notify(`${created.length} linha(s) duplicada(s).`);
    } catch (err) {
      setRows((prev) => prev.filter((r) => !createdIds.has(r.id)));
      const msg = formatFriendlyError(err, 'Erro ao duplicar linhas na nuvem.');
      setSaveErrorDetail(msg);
      setErrorBanner(msg);
      reportAppError({
        error: err,
        categoryHint: 'save_error',
        operation: `Duplicar ${created.length} linha(s) selecionada(s)`,
        description: msg,
        location: 'Barra de ferramentas — Duplicar selecionadas',
        componentOrFunction: 'handleDuplicateSelected',
        affectedRecordIds: created.map((r) => r.id),
        firestorePath: 'workspacePlanRows',
        unsavedChanges: true,
        retry: handleDuplicateSelected,
      });
    } finally {
      setSavingCount((c) => Math.max(0, c - 1));
    }
  };

  const handleExecuteDelete = async (ids: string[]) => {
    if (!requirePermission(permissionsRef.current.canDeleteRows) || !user) return;
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    const prevSnapshot = rowsRef.current;
    const removedSnapshot = prevSnapshot.filter((r) => idSet.has(r.id));

    // Any surviving row whose linked Mixed Order sibling is being deleted must be cleanly unlinked
    // (preserves all 36 visible fields, realized volumes, and PA data while returning it to standard row)
    const unlinkPatch = buildUnlinkMixedOrderPatch();
    const unlinkIds = new Set<string>();
    for (const removed of removedSnapshot) {
      if (!isMixedOrderRow(removed)) continue;
      const sibling = findMixedOrderSibling(removed, prevSnapshot);
      if (sibling && !idSet.has(sibling.id)) {
        unlinkIds.add(sibling.id);
      }
    }
    const unlinkUpdates = Array.from(unlinkIds).map((id) => ({ id, patch: unlinkPatch }));

    setRows((prev) =>
      prev
        .filter((r) => !idSet.has(r.id))
        .map((r) => (unlinkIds.has(r.id) ? { ...r, ...unlinkPatch } : r)),
    );
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.delete(id);
      return next;
    });
    setConfirmDeleteIds(null);
    setSavingCount((c) => c + 1);
    setSaveErrorDetail('');
    try {
      if (unlinkUpdates.length > 0) {
        await deleteAndUnlinkWorkspaceRows(user.email ?? '', ids, unlinkUpdates);
      } else {
        await batchDeleteWorkspaceRows(ids);
      }
      setLastSyncedAtMs(Date.now());
      logAudit({
        action: 'row_delete',
        targetType: 'plan_row',
        targetId: ids[0],
        targetLabel: ids.length === 1
          ? removedSnapshot[0]?.ordemPi || removedSnapshot[0]?.produto || ids[0]
          : `${ids.length} linha(s)`,
        summary:
          unlinkUpdates.length > 0
            ? `${ids.length} linha(s) excluída(s) e ${unlinkUpdates.length} linha(s) remanescente(s) desvinculada(s) da Ordem Mista.`
            : `${ids.length} linha(s) excluída(s) permanentemente.`,
      });
      notify(
        unlinkUpdates.length > 0
          ? `${ids.length} linha(s) excluída(s). A linha remanescente foi preservada como registro independente.`
          : `${ids.length} linha(s) excluída(s).`,
      );
    } catch (err) {
      setRows(prevSnapshot);
      const msg = formatFriendlyError(err, 'Erro ao excluir linhas na nuvem.');
      setSaveErrorDetail(msg);
      setErrorBanner(msg);
      reportAppError({
        error: err,
        categoryHint: unlinkUpdates.length > 0 ? 'mixed_order_error' : 'save_error',
        operation: `Excluir ${ids.length} linha(s) do plano`,
        description: msg,
        location: 'Planilha — Excluir linhas',
        componentOrFunction: 'handleExecuteDelete',
        affectedRecordIds: ids,
        firestorePath: 'workspacePlanRows',
        unsavedChanges: true,
        retry: () => handleExecuteDelete(ids),
      });
    } finally {
      setSavingCount((c) => Math.max(0, c - 1));
    }
  };

  const handleDeleteRow = async (rowId: string) => {
    if (!requirePermission(permissionsRef.current.canDeleteRows) || !user) return;
    const row = rows.find((r) => r.id === rowId);
    if (!row) return;
    if (isMixedOrderRow(row)) {
      setConfirmDeleteIds([rowId]);
      return;
    }
    const hasContent = PLAN_COLUMNS.some((c) => (row[c.key] ?? '').trim() !== '');
    if (!hasContent) {
      setRows((prev) => prev.filter((r) => r.id !== rowId));
      setSavingCount((c) => c + 1);
      setSaveErrorDetail('');
      try {
        await deleteWorkspaceRow(rowId);
        setLastSyncedAtMs(Date.now());
        logAudit({
          action: 'row_delete',
          targetType: 'plan_row',
          targetId: rowId,
          targetLabel: 'Linha em branco',
          summary: 'Linha em branco excluída.',
        });
      } catch (err) {
        setRows((prev) => mergeUpsertedRowsById(prev, [row]).sort((a, b) => a.rowOrder - b.rowOrder));
        const msg = formatFriendlyError(err, 'Erro ao excluir linha na nuvem.');
        setSaveErrorDetail(msg);
        setErrorBanner(msg);
        reportAppError({
          error: err,
          categoryHint: 'save_error',
          operation: 'Excluir linha em branco',
          description: msg,
          location: 'Planilha — Excluir linha',
          componentOrFunction: 'handleDeleteRow',
          affectedRecordIds: [rowId],
          firestorePath: 'workspacePlanRows',
          unsavedChanges: true,
          retry: () => handleDeleteRow(rowId),
        });
      } finally {
        setSavingCount((c) => Math.max(0, c - 1));
      }
      return;
    }
    setConfirmDeleteIds([rowId]);
  };

  const handleCopySelected = () => {
    const chosen = visibleRows.filter((r) => selectedRowIds.has(r.id));
    if (chosen.length === 0) return;
    const tsv = formatRowsToTsv(chosen, true);
    void navigator.clipboard?.writeText(tsv);
    notify(`${chosen.length} linha(s) copiada(s) com cabeçalho (formato Excel).`);
  };

  // Direct paste onto grid starting at active cell (never overwrites with empty cells unless non-empty incoming)
  const handlePasteMatrixAtCell = async (
    startRowIndex: number,
    _startColIndex: number,
    incomingList: Partial<PlanRowFields>[],
  ) => {
    if (!requirePermission(permissionsRef.current.canPasteOrModify) || !user) return;
    const rawUpdates: Array<{ rowId: string; patch: PlanRowUpdatePatch }> = [];
    const creates: PlanRow[] = [];
    let orderCursor = nextRowOrder;

    incomingList.forEach((incoming, idx) => {
      const target = visibleRows[startRowIndex + idx];
      if (target) {
        const before = extractFields(target);
        const merged = { ...before };
        for (const [k, v] of Object.entries(incoming) as [PlanFieldKey, string | undefined][]) {
          if (v === undefined || v === '') continue;
          merged[k] = normalizeCellString(v, k);
        }
        applyEmptyDefaultsAndConversions(merged, productsRef.current);
        const patch: Partial<PlanRowFields> = {};
        for (const key of PLAN_COLUMNS.map((c) => c.key)) {
          if (merged[key] !== before[key]) {
            patch[key] = merged[key];
          }
        }
        if (Object.keys(patch).length > 0) {
          rawUpdates.push({ rowId: target.id, patch });
        }
      } else {
        const fields = createEmptyFields();
        for (const [k, v] of Object.entries(incoming) as [PlanFieldKey, string | undefined][]) {
          if (v !== undefined) {
            fields[k] = normalizeCellString(v, k);
          }
        }
        applyEmptyDefaultsAndConversions(fields, productsRef.current);
        creates.push(createEmptyRow(orderCursor++, fields));
      }
    });

    const expandedUpdates = expandBatchPatchesWithMixedOrderSync(rawUpdates, rowsRef.current);
    const rowMap = new Map(rowsRef.current.map((r) => [r.id, r]));
    const updates: { id: string; patch: PlanRowUpdatePatch }[] = [];
    const conflictCandidates: Array<{
      id: string;
      patch: PlanRowUpdatePatch;
      baseFields: Partial<PlanRowFields>;
      expectedUpdatedAtMs?: number;
    }> = [];
    const updateMap = new Map<string, PlanRowUpdatePatch>();

    for (const item of expandedUpdates) {
      const target = rowMap.get(item.rowId);
      if (!target) continue;
      const cleanPatch: PlanRowUpdatePatch = {};
      for (const [k, v] of Object.entries(item.patch) as [keyof PlanRowUpdatePatch, string | undefined][]) {
        if (v !== undefined && (target[k] ?? '') !== v) {
          (cleanPatch as Record<string, string>)[k] = v;
        }
      }
      if (Object.keys(cleanPatch).length > 0) {
        updates.push({ id: target.id, patch: cleanPatch });
        updateMap.set(target.id, cleanPatch);
        conflictCandidates.push({
          id: target.id,
          patch: cleanPatch,
          baseFields: extractFields(target),
          expectedUpdatedAtMs: target.updatedAtMs,
        });
      }
    }

    if (updates.length === 0 && creates.length === 0) return;

    const prevSnapshot = rowsRef.current;
    const userEmail = user.email ?? '';

    const applyOptimisticPaste = () => {
      setRows((prev) => {
        const combined = mergeUpsertedRowsById(prev, creates, updateMap);
        rowsRef.current = combined;
        return combined;
      });
    };

    const commitPaste = async (isConflictOverride = false) => {
      trackPendingPatches(updates);
      applyOptimisticPaste();
      setSavingCount((c) => c + 1);
      setSaveErrorDetail('');
      setFailedSaveAction(null);
      try {
        await batchUpsertWorkspaceRows(user.uid, userEmail, creates, updates);
        releasePendingPatches(updates);
        setLastSyncedAtMs(Date.now());
        setErrorBanner('');
        logAudit({
          action: 'batch_edit',
          targetType: 'plan_row',
          targetId: updates[0]?.id ?? creates[0]?.id ?? 'grid',
          targetLabel: `${updates.length} atualizada(s), ${creates.length} criada(s)`,
          summary: isConflictOverride
            ? `Colagem em matriz (sobrescrita confirmada após conflito): ${updates.length} atualizada(s), ${creates.length} criada(s).`
            : `Colagem em matriz: ${updates.length} linha(s) atualizada(s), ${creates.length} criada(s).`,
        });
        notify(`Colado: ${updates.length} linha(s) atualizada(s), ${creates.length} criada(s).`);
      } catch (err) {
        const msg = formatFriendlyError(err, 'Erro ao salvar dados colados na nuvem.');
        setSaveErrorDetail(msg);
        setErrorBanner(msg);
        setFailedSaveAction({
          message: msg,
          contextLabel: `Colagem (${updates.length} atualizada(s), ${creates.length} criada(s))`,
          retry: () => commitPaste(isConflictOverride),
          discard: () => {
            releasePendingPatches(updates);
            setRows(prevSnapshot);
            rowsRef.current = prevSnapshot;
            setFailedSaveAction(null);
            setSaveErrorDetail('');
            setErrorBanner('');
          },
        });
        reportAppError({
          error: err,
          categoryHint: 'save_error',
          operation: 'Salvar colagem em matriz na planilha',
          description: msg,
          location: 'Planilha — Colar células (Ctrl+V)',
          componentOrFunction: 'handlePasteMatrixAtCell.commitPaste',
          affectedRecordIds: [...updates.map((u) => u.id), ...creates.map((c) => c.id)],
          firestorePath: 'workspacePlanRows',
          unsavedChanges: true,
          retry: () => commitPaste(isConflictOverride),
        });
      } finally {
        setSavingCount((c) => Math.max(0, c - 1));
      }
    };

    const executePasteWithConflictCheck = async () => {
      trackPendingPatches(updates);
      applyOptimisticPaste();
      setSavingCount((c) => c + 1);
      setSaveErrorDetail('');
      setFailedSaveAction(null);
      try {
        if (conflictCandidates.length > 0) {
          const conflict = await detectBatchWorkspaceConflict({
            userEmail,
            updates: conflictCandidates,
          });
          if (conflict) {
            releasePendingPatches(updates);
            setRows(prevSnapshot);
            rowsRef.current = prevSnapshot;
            setPendingConflict({
              conflict,
              retryOverwrite: () => commitPaste(true),
            });
            return;
          }
        }
        await batchUpsertWorkspaceRows(user.uid, userEmail, creates, updates);
        releasePendingPatches(updates);
        setLastSyncedAtMs(Date.now());
        setErrorBanner('');
        logAudit({
          action: 'batch_edit',
          targetType: 'plan_row',
          targetId: updates[0]?.id ?? creates[0]?.id ?? 'grid',
          targetLabel: `${updates.length} atualizada(s), ${creates.length} criada(s)`,
          summary: `Colagem em matriz: ${updates.length} linha(s) atualizada(s), ${creates.length} criada(s).`,
        });
        notify(`Colado: ${updates.length} linha(s) atualizada(s), ${creates.length} criada(s).`);
      } catch (err) {
        const msg = formatFriendlyError(err, 'Erro ao salvar dados colados na nuvem.');
        setSaveErrorDetail(msg);
        setErrorBanner(msg);
        setFailedSaveAction({
          message: msg,
          contextLabel: `Colagem (${updates.length} atualizada(s), ${creates.length} criada(s))`,
          retry: executePasteWithConflictCheck,
          discard: () => {
            releasePendingPatches(updates);
            setRows(prevSnapshot);
            rowsRef.current = prevSnapshot;
            setFailedSaveAction(null);
            setSaveErrorDetail('');
            setErrorBanner('');
          },
        });
        reportAppError({
          error: err,
          categoryHint: 'save_error',
          operation: 'Salvar colagem em matriz na planilha',
          description: msg,
          location: 'Planilha — Colar células (Ctrl+V)',
          componentOrFunction: 'handlePasteMatrixAtCell',
          affectedRecordIds: [...updates.map((u) => u.id), ...creates.map((c) => c.id)],
          firestorePath: 'workspacePlanRows',
          unsavedChanges: true,
          retry: executePasteWithConflictCheck,
        });
      } finally {
        setSavingCount((c) => Math.max(0, c - 1));
      }
    };

    await executePasteWithConflictCheck();
  };

  // Apply Excel / Bulk Paste import preview (smart upsert without duplicates)
  const handleApplyImport = async (summary: ImportPreviewSummary) => {
    if (!requirePermission(permissionsRef.current.canImportExcel) || !user) return;
    const creates: PlanRow[] = [];
    const updates: { id: string; patch: Partial<PlanRowFields> }[] = [];
    const updateMap = new Map<string, PlanRowFields>();
    let orderCursor = nextRowOrder;

    for (const item of summary.items) {
      if (item.action === 'create') {
        creates.push(createEmptyRow(orderCursor++, item.merged));
      } else if (item.action === 'update' && item.existingRowId) {
        const patch: Partial<PlanRowFields> = {};
        for (const key of item.changedFields) {
          patch[key] = item.merged[key];
        }
        updates.push({ id: item.existingRowId, patch });
        updateMap.set(item.existingRowId, item.merged);
      }
    }

    setSavingCount((c) => c + 1);
    setSaveErrorDetail('');
    try {
      await batchUpsertWorkspaceRows(user.uid, user.email ?? '', creates, updates);
      setLastSyncedAtMs(Date.now());
    } catch (err) {
      const msg = formatFriendlyError(err, 'Erro ao salvar importação na base.');
      setSaveErrorDetail(msg);
      reportAppError({
        error: err,
        categoryHint: 'excel_import_error',
        operation: `Aplicar importação Excel (${creates.length} nova(s), ${updates.length} atualizada(s))`,
        description: msg,
        location: 'Importação Excel (ImportPasteModal)',
        componentOrFunction: 'handleApplyImport',
        affectedRecordIds: [...updates.map((u) => u.id), ...creates.map((c) => c.id)],
        firestorePath: 'workspacePlanRows',
        unsavedChanges: true,
      });
      throw err;
    } finally {
      setSavingCount((c) => Math.max(0, c - 1));
    }

    setRows((prev) => {
      const combined = mergeUpsertedRowsById(prev, creates, updateMap);
      rowsRef.current = combined;
      return combined;
    });

    logAudit({
      action: 'excel_import',
      targetType: 'excel',
      targetId: `imp_${Date.now()}`,
      targetLabel: 'Importação Excel',
      summary: `Importação concluída: ${creates.length} nova(s) e ${updates.length} atualizada(s).`,
    });
    notify(`Importação concluída: ${creates.length} nova(s) e ${updates.length} atualizada(s).`);
  };

  // Atomic SAP update: modifies EXCLUSIVELY volumeRealizadoPiDoses (+ auto statusPi) and records immutable audit log
  const handleConfirmSapImport = async (params: {
    fileName: string;
    preview: SapImportPreview;
    ops: SapVolumeUpdateOp[];
  }): Promise<SapImportHistoryRecord> => {
    if (!requirePermission(permissionsRef.current.canUpdateSapPi) || !user) {
      throw new Error(PERMISSION_DENIED_MESSAGE);
    }
    const now = new Date();
    const record = buildSapImportHistoryRecord({
      fileName: params.fileName,
      userEmail: user.email ?? '',
      userName: user.displayName ?? user.email ?? 'Usuário autenticado',
      preview: params.preview,
      ops: params.ops,
      now,
    });

    setSavingCount((c) => c + 1);
    setSaveErrorDetail('');
    try {
      await applySapUpdatesAndAuditWorkspace(user.uid, user.email ?? '', params.ops, record);
      setLastSyncedAtMs(Date.now());
    } catch (err) {
      const msg = formatFriendlyError(err, 'Erro ao gravar atualização SAP PI na base.');
      setSaveErrorDetail(msg);
      reportAppError({
        error: err,
        categoryHint: 'sap_import_error',
        operation: `Confirmar atualização SAP PI (${params.fileName})`,
        description: msg,
        location: 'Atualizar Realizado PI — SAP',
        componentOrFunction: 'handleConfirmSapImport',
        affectedRecordIds: params.ops.map((op) => op.rowId),
        firestorePath: 'workspacePlanRows',
        unsavedChanges: true,
        extraInfo: { arquivo: params.fileName, operacoes: params.ops.length },
      });
      throw err;
    } finally {
      setSavingCount((c) => Math.max(0, c - 1));
    }

    const nextHistory = [record, ...sapImportHistory].slice(0, 100);
    setRows((prev) => {
      const updatedRows = applySapVolumeUpdatesToRows(dedupeRowsById(prev), params.ops, now.getTime());
      rowsRef.current = updatedRows;
      return updatedRows;
    });
    setSapImportHistory(nextHistory);

    const statusPiUpdatedCount = params.ops.filter((op) => op.shouldUpdateStatusPi).length;
    logAudit({
      action: 'sap_pi_import',
      targetType: 'sap_pi',
      targetId: record.id,
      targetLabel: params.fileName,
      summary: `SAP PI: ${params.ops.length} linha(s) atualizada(s) (${statusPiUpdatedCount} → Análise CQ).`,
    });
    setShowSapImportModal(false);
    notify(
      statusPiUpdatedCount > 0
        ? `SAP PI: ${params.ops.length} linha(s) atualizada(s) (${statusPiUpdatedCount} com Status PI → Análise CQ).`
        : `SAP PI: ${params.ops.length} linha(s) atualizada(s) em Volume realizado PI (Doses).`,
    );
    return record;
  };

  // Atomic SAP PA update: modifies volumePaSh, volumePaDoses, volumePaL, dataRealizadoPa (+ auto statusPa) + immutable audit log
  const handleConfirmSapPaImport = async (params: {
    fileName: string;
    preview: SapPaImportPreview;
    ops: SapPaVolumeUpdateOp[];
  }): Promise<SapPaImportHistoryRecord> => {
    if (!requirePermission(permissionsRef.current.canUpdateSapPa) || !user) {
      throw new Error(PERMISSION_DENIED_MESSAGE);
    }
    const now = new Date();
    const record = buildSapPaImportHistoryRecord({
      fileName: params.fileName,
      userEmail: user.email ?? '',
      userName: user.displayName ?? user.email ?? 'Usuário autenticado',
      preview: params.preview,
      ops: params.ops,
      now,
    });

    setSavingCount((c) => c + 1);
    setSaveErrorDetail('');
    try {
      await applySapPaUpdatesAndAuditWorkspace(user.uid, user.email ?? '', params.ops, record);
      setLastSyncedAtMs(Date.now());
    } catch (err) {
      const msg = formatFriendlyError(err, 'Erro ao gravar atualização SAP PA na base.');
      setSaveErrorDetail(msg);
      reportAppError({
        error: err,
        categoryHint: 'sap_import_error',
        operation: `Confirmar atualização SAP PA (${params.fileName})`,
        description: msg,
        location: 'Atualizar Realizado PA — SAP',
        componentOrFunction: 'handleConfirmSapPaImport',
        affectedRecordIds: params.ops.map((op) => op.rowId),
        firestorePath: 'workspacePlanRows',
        unsavedChanges: true,
        extraInfo: { arquivo: params.fileName, operacoes: params.ops.length },
      });
      throw err;
    } finally {
      setSavingCount((c) => Math.max(0, c - 1));
    }

    const nextHistory = [record, ...sapPaImportHistory].slice(0, 100);
    setRows((prev) => {
      const updatedRows = applySapPaVolumeUpdatesToRows(dedupeRowsById(prev), params.ops, now.getTime());
      rowsRef.current = updatedRows;
      return updatedRows;
    });
    setSapPaImportHistory(nextHistory);

    const statusPaUpdatedCount = params.ops.filter((op) => op.shouldUpdateStatusPa).length;
    logAudit({
      action: 'sap_pa_import',
      targetType: 'sap_pa',
      targetId: record.id,
      targetLabel: params.fileName,
      summary: `SAP PA: ${params.ops.length} linha(s) atualizada(s) (${statusPaUpdatedCount} → Finalizado).`,
    });
    setShowSapPaImportModal(false);
    notify(
      statusPaUpdatedCount > 0
        ? `SAP PA: ${params.ops.length} ${params.ops.length === 1 ? 'linha atualizada' : 'linhas atualizadas'} (${statusPaUpdatedCount} com Status PA → Finalizado).`
        : `SAP PA: ${params.ops.length} ${params.ops.length === 1 ? 'linha atualizada' : 'linhas atualizadas'} (SH, Doses, L e Data realizado PA).`,
    );
    return record;
  };

  const handleLoadDemoRows = async () => {
    if (!requirePermission(permissionsRef.current.canCreateRows) || !user) return;
    const demo = buildDemoRows().map((r, i) => ({
      ...r,
      rowOrder: nextRowOrder + i,
    }));
    const demoIds = new Set(demo.map((r) => r.id));
    setRows((prev) => mergeUpsertedRowsById(prev, demo));
    setSavingCount((c) => c + 1);
    setSaveErrorDetail('');
    try {
      await batchUpsertWorkspaceRows(user.uid, user.email ?? '', demo, []);
      setLastSyncedAtMs(Date.now());
      logAudit({
        action: 'row_create',
        targetType: 'plan_row',
        targetId: demo[0]?.id ?? 'demo',
        targetLabel: `${demo.length} linha(s) de exemplo`,
        summary: `Carregamento de ${demo.length} linhas de exemplo.`,
      });
      notify(`${demo.length} linhas de exemplo carregadas.`);
    } catch (err) {
      setRows((prev) => prev.filter((r) => !demoIds.has(r.id)));
      const msg = formatFriendlyError(err, 'Erro ao gravar exemplos na nuvem.');
      setSaveErrorDetail(msg);
      setErrorBanner(msg);
      reportAppError({
        error: err,
        categoryHint: 'save_error',
        operation: 'Carregar linhas de exemplo no plano',
        description: msg,
        location: 'Planilha — Carregar exemplos',
        componentOrFunction: 'handleLoadDemoRows',
        affectedRecordIds: demo.map((r) => r.id),
        firestorePath: 'workspacePlanRows',
        unsavedChanges: true,
        retry: handleLoadDemoRows,
      });
    } finally {
      setSavingCount((c) => Math.max(0, c - 1));
    }
  };

  const handleMigrateLegacyToWorkspace = async () => {
    if (!requirePermission(permissionsRef.current.canCreateRows)) return;
    if (!user || !pendingMigrationRows || pendingMigrationRows.length === 0 || migratingWorkspace) return;
    setMigratingWorkspace(true);
    setSavingCount((c) => c + 1);
    setSaveErrorDetail('');
    try {
      // Safeguard: re-verify on the server that the centralized workspace is still empty
      const existingServerCount = await countWorkspaceRowsOnServer();
      if (existingServerCount > 0) {
        setPendingMigrationRows(null);
        notify(
          `A base compartilhada já contém ${existingServerCount} registro(s). Migração cancelada para evitar sobrescrita.`,
        );
        return;
      }

      const seenIds = new Set<string>();
      const normalized = pendingMigrationRows.map((r, idx) => {
        const preferredId = seenIds.has(r.id) ? undefined : r.id;
        const created = createEmptyRow(idx, extractFields(r), preferredId);
        seenIds.add(created.id);
        return created;
      });

      await batchUpsertWorkspaceRows(user.uid, user.email ?? '', normalized, []);

      if (pendingMigrationSource === 'legacy_cloud' && permissionsRef.current.canManageProducts) {
        const legacyProducts = await fetchCloudProducts(user.uid).catch(() => [] as ProductCatalogEntry[]);
        if (legacyProducts.length > 0) {
          await batchSeedWorkspaceProducts(user.uid, user.email ?? '', legacyProducts);
        }
      }

      // Confirm persisted count on server before finalizing migration (never deletes local backup)
      const confirmedCount = await countWorkspaceRowsOnServer();
      if (confirmedCount < normalized.length) {
        throw new Error(
          `Migração incompleta: ${confirmedCount} de ${normalized.length} linha(s) confirmadas no servidor. Os dados locais foram preservados.`,
        );
      }

      setLastSyncedAtMs(Date.now());
      setPendingMigrationRows(null);
      logAudit({
        action: 'migration',
        targetType: 'workspace',
        targetId: 'main',
        targetLabel: `${confirmedCount} linha(s)`,
        summary: `Migração validada para a base compartilhada (${confirmedCount} linha(s), 37 colunas preservadas).`,
      });
      notify(
        `Migração concluída e validada: ${confirmedCount} linha(s) e 37 colunas gravadas na base compartilhada.`,
      );
    } catch (err) {
      const msg = formatFriendlyError(err, 'Falha ao migrar linhas para a base compartilhada.');
      setSaveErrorDetail(msg);
      setErrorBanner(msg);
      reportAppError({
        error: err,
        categoryHint: 'save_error',
        operation: 'Migrar linhas para a base compartilhada',
        description: msg,
        location: 'Migração para base compartilhada',
        componentOrFunction: 'handleMigrateLegacyToWorkspace',
        firestorePath: 'workspacePlanRows',
        unsavedChanges: true,
        retry: handleMigrateLegacyToWorkspace,
      });
    } finally {
      setMigratingWorkspace(false);
      setSavingCount((c) => Math.max(0, c - 1));
    }
  };

  const handleSignIn = async () => {
    setErrorBanner('');
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      const code = getFirebaseErrorCode(err);
      const rawMsg = err instanceof Error ? err.message : '';
      const isCancelled =
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/cancelled-popup-request' ||
        rawMsg.includes('popup-closed-by-user') ||
        rawMsg.includes('cancelled-popup-request');
      if (!isCancelled) {
        const msg = formatFriendlyError(err, 'Não foi possível concluir o login.');
        setErrorBanner(msg);
        reportAppError({
          error: err,
          operation: 'Autenticar com conta Google',
          description: msg,
          location: 'Tela de login — Google',
          componentOrFunction: 'handleSignIn',
          retry: handleSignIn,
        });
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleCorporateSignIn = async (email: string, password: string) => {
    setErrorBanner('');
    setVerificationStatusMsg('');
    setSigningIn(true);
    try {
      await signInWithCorporateEmail(email, password);
    } catch (err) {
      const msg = formatFriendlyError(err, 'Não foi possível entrar com e-mail corporativo.');
      setErrorBanner(msg);
      reportAppError({
        error: err,
        operation: 'Entrar com e-mail corporativo',
        description: msg,
        location: 'Tela de login — E-mail corporativo',
        componentOrFunction: 'handleCorporateSignIn',
      });
    } finally {
      setSigningIn(false);
    }
  };

  const handleCorporateSignUp = async (email: string, password: string) => {
    setErrorBanner('');
    setVerificationStatusMsg('');
    setSigningIn(true);
    try {
      await registerWithCorporateEmail(email, password);
      setVerificationStatusMsg(
        `Link de confirmação enviado para ${email}. Abra seu e-mail e clique no link para liberar o acesso.`,
      );
    } catch (err) {
      const msg = formatFriendlyError(err, 'Não foi possível criar acesso com este e-mail.');
      setErrorBanner(msg);
      reportAppError({
        error: err,
        operation: 'Cadastrar primeiro acesso corporativo',
        description: msg,
        location: 'Tela de login — Primeiro acesso',
        componentOrFunction: 'handleCorporateSignUp',
      });
    } finally {
      setSigningIn(false);
    }
  };

  const handleCorporatePasswordReset = async (email: string) => {
    setErrorBanner('');
    try {
      await sendCorporatePasswordReset(email);
    } catch (err) {
      const msg = formatFriendlyError(err, 'Não foi possível enviar o link de redefinição de senha.');
      setErrorBanner(msg);
      reportAppError({
        error: err,
        operation: 'Enviar redefinição de senha corporativa',
        description: msg,
        location: 'Tela de login — Redefinição de senha',
        componentOrFunction: 'handleCorporatePasswordReset',
      });
      throw err;
    }
  };

  const handleCheckEmailVerified = async () => {
    setErrorBanner('');
    setCheckingVerification(true);
    try {
      const verified = await reloadCurrentUserVerification();
      if (verified) {
        setVerificationStatusMsg('');
        setUser(auth.currentUser);
        setAccessRetryNonce((n) => n + 1);
      } else {
        setVerificationStatusMsg(
          'Ainda não identificamos a confirmação. Clique no link enviado ao seu e-mail corporativo e tente novamente.',
        );
      }
    } catch (err) {
      const msg = formatFriendlyError(err, 'Erro ao verificar confirmação do e-mail.');
      setErrorBanner(msg);
      reportAppError({
        error: err,
        operation: 'Verificar confirmação de e-mail corporativo',
        description: msg,
        location: 'Verificação de e-mail',
        componentOrFunction: 'handleCheckEmailVerified',
        retry: handleCheckEmailVerified,
      });
    } finally {
      setCheckingVerification(false);
    }
  };

  const handleResendVerificationEmail = async () => {
    setErrorBanner('');
    setResendingVerification(true);
    try {
      await resendVerificationEmail();
      setVerificationStatusMsg(
        'Novo link de confirmação enviado. Verifique sua caixa de entrada e a pasta de spam.',
      );
    } catch (err) {
      const msg = formatFriendlyError(err, 'Não foi possível reenviar o e-mail de confirmação.');
      setErrorBanner(msg);
      reportAppError({
        error: err,
        operation: 'Reenviar e-mail de confirmação',
        description: msg,
        location: 'Verificação de e-mail',
        componentOrFunction: 'handleResendVerificationEmail',
        retry: handleResendVerificationEmail,
      });
    } finally {
      setResendingVerification(false);
    }
  };

  const handleSignOut = async () => {
    try {
      await signOutUser();
      clearSessionDataAndModals();
      setCurrentAccess(null);
      setVerificationStatusMsg('');
      setAccessStatus('unauthenticated');
      notify('Sessão encerrada.');
    } catch (err) {
      const msg = formatFriendlyError(err, 'Erro ao sair da conta.');
      setErrorBanner(msg);
      reportAppError({
        error: err,
        operation: 'Encerrar sessão do usuário',
        description: msg,
        location: 'Cabeçalho — Sair da conta',
        componentOrFunction: 'handleSignOut',
        retry: handleSignOut,
      });
    }
  };

  const handleToggleRowSelection = useCallback((rowId: string) => {
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      if (next.has(rowId)) {
        next.delete(rowId);
      } else {
        next.add(rowId);
      }
      return next;
    });
  }, []);

  const handleToggleSelectAllVisible = useCallback(() => {
    setSelectedRowIds((prev) => {
      const allSelected = visibleRows.length > 0 && visibleRows.every((r) => prev.has(r.id));
      if (allSelected) return new Set();
      return new Set(visibleRows.map((r) => r.id));
    });
  }, [visibleRows]);

  const handleExportExcel = () => {
    try {
      exportPlanToExcel(rows);
      notify(`Exportado Excel com ${rows.length} linha(s) e 37 colunas.`);
    } catch (err) {
      const msg = formatFriendlyError(err, 'Não foi possível gerar o arquivo Excel para exportação.');
      setErrorBanner(msg);
      reportAppError({
        error: err,
        categoryHint: 'excel_import_error',
        operation: 'Exportar plano de produção para Excel',
        description: msg,
        location: 'Barra de ferramentas — Exportar Excel',
        componentOrFunction: 'handleExportExcel',
        extraInfo: { totalLinhas: rows.length },
      });
    }
  };

  return (
    <div className="h-screen flex flex-col bg-[#f4f6f9] text-slate-900 overflow-hidden">
      {/* Cabeçalho corporativo compacto em azul-escuro */}
      <header className="h-14 px-4 sm:px-5 flex items-center justify-between gap-4 bg-[#0d2137] text-white border-b border-[#091829] shrink-0">
        <div className="flex items-center gap-4 sm:gap-6 min-w-0">
          <div className="min-w-0">
            <h1 className="font-display text-sm sm:text-base font-bold tracking-tight text-white leading-tight whitespace-nowrap truncate">
              Gestão do Plano de Produção
            </h1>
            <p className="text-[11px] text-slate-300 leading-tight whitespace-nowrap truncate">
              Planejamento e Controle da Produção
            </p>
          </div>

          {user && accessStatus === 'authorized' && currentAccess && (
            <nav
              className="flex items-center gap-1.5 shrink-0"
              aria-label="Navegação principal"
            >
              <button
                type="button"
                data-testid="nav-tab-plan"
                aria-current={activeTab === 'plan' ? 'page' : undefined}
                onClick={() => setActiveTab('plan')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs sm:text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === 'plan'
                    ? 'bg-[#0070F3] text-white shadow-xs'
                    : 'text-slate-300 hover:text-white hover:bg-white/10'
                }`}
              >
                <Table2 className="w-3.5 h-3.5 shrink-0" />
                <span>Gestão de Dados</span>
              </button>
              <button
                type="button"
                data-testid="nav-tab-dashboard"
                aria-current={activeTab === 'dashboard' ? 'page' : undefined}
                onClick={() => setActiveTab('dashboard')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs sm:text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === 'dashboard'
                    ? 'bg-[#0070F3] text-white shadow-xs'
                    : 'text-slate-300 hover:text-white hover:bg-white/10'
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5 shrink-0" />
                <span>Dashboard</span>
              </button>
            </nav>
          )}
        </div>

        <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
          {/* Botão discreto de histórico de erros da sessão */}
          <button
            type="button"
            onClick={() => openErrorHistoryModal()}
            aria-label={
              sessionErrorHistory.length > 0
                ? `Histórico de erros (${sessionErrorHistory.length})`
                : 'Histórico de erros'
            }
            title="Consultar histórico de erros da sessão"
            data-testid="error-history-button"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              sessionErrorHistory.length > 0
                ? 'text-rose-100 bg-rose-500/20 border-rose-400/50 hover:bg-rose-500/30'
                : 'text-slate-300 bg-white/5 border-white/15 hover:bg-white/15 hover:text-white'
            }`}
          >
            <AlertOctagon className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden lg:inline">Histórico de erros</span>
            {sessionErrorHistory.length > 0 && (
              <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 text-[10px] font-mono font-bold bg-rose-600 text-white rounded-full tabular-nums">
                {sessionErrorHistory.length}
              </span>
            )}
          </button>

          {user && accessStatus === 'authorized' && currentAccess ? (
            <>
              <span
                className="hidden sm:inline-flex items-center gap-1.5 text-xs text-slate-200 whitespace-nowrap shrink-0 max-w-[200px] truncate"
                title={user.email ?? undefined}
              >
                <Cloud className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                <span className="truncate">{user.displayName || user.email}</span>
              </span>
              <span
                data-testid="user-role-label"
                className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-sky-100 bg-white/10 border border-white/20 rounded whitespace-nowrap shrink-0"
              >
                <ShieldCheck className="w-3 h-3 text-sky-300 shrink-0" />
                {formatRoleLabel(currentAccess.role)}
              </span>
              {permissions.canManageUsers && (
                <button
                  type="button"
                  onClick={() => setShowAccessModal(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 border border-blue-500/80 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Users className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">Gerenciar Acessos</span>
                  <span className="sm:hidden">Acessos</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-white bg-white/10 border border-white/20 hover:bg-white/20 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sair
              </button>
            </>
          ) : user ? (
            <>
              <span
                className="hidden sm:inline-flex items-center gap-1.5 text-xs text-slate-300 whitespace-nowrap shrink-0 max-w-[220px] truncate"
                title={user.email ?? undefined}
              >
                <span className="truncate">{user.email}</span>
              </span>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-white bg-white/10 border border-white/20 hover:bg-white/20 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sair
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={signingIn}
              onClick={() => void handleSignIn()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-white/10 border border-white/25 hover:bg-white/20 disabled:opacity-60 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Entrar com Google</span>
              <span className="sm:hidden">Entrar</span>
            </button>
          )}
        </div>
      </header>

      {/* Error banner (com ações não destrutivas de retry/descarte quando uma gravação falha) */}
      {(errorBanner || failedSaveAction) && (
        <div
          role="alert"
          className="px-4 py-2 bg-rose-50 border-b border-rose-200 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-800 shrink-0"
        >
          <div className="min-w-0 flex-1 leading-relaxed">
            {failedSaveAction && (
              <span className="font-semibold text-rose-900 mr-1.5">
                Não salvo ({failedSaveAction.contextLabel}):
              </span>
            )}
            <span className="break-words">{failedSaveAction?.message ?? errorBanner}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {failedSaveAction && (
              <>
                <button
                  type="button"
                  disabled={savingCount > 0}
                  onClick={() => void failedSaveAction.retry()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-rose-700 hover:bg-rose-800 disabled:opacity-60 rounded transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  Tentar novamente
                </button>
                <button
                  type="button"
                  disabled={savingCount > 0}
                  onClick={() => failedSaveAction.discard()}
                  className="px-2.5 py-1 text-xs font-medium text-rose-800 bg-white border border-rose-300 hover:bg-rose-100 disabled:opacity-60 rounded transition-colors cursor-pointer"
                >
                  Descartar alteração
                </button>
              </>
            )}
            {!failedSaveAction && (
              <button
                type="button"
                onClick={() => setErrorBanner('')}
                aria-label="Dispensar erro"
                className="p-0.5 hover:bg-rose-100 rounded cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Gate 1: Verificação de sessão e permissões */}
      {accessStatus === 'loading' ? (
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="flex flex-col items-center gap-3 text-center">
            <div className="w-8 h-8 border-2 border-slate-300 border-t-[#0d2137] rounded-full animate-spin" />
            <p className="text-xs font-medium text-slate-600">
              Verificando autenticação e permissões de acesso...
            </p>
          </div>
        </main>
      ) : accessStatus === 'unauthenticated' ? (
        /* Gate 2: Tela de autenticação obrigatória (E-mail corporativo ou Google) antes de exibir qualquer dado */
        <main className="flex-1 flex items-center justify-center p-4 sm:p-6 overflow-y-auto">
          <CorporateLoginCard
            signingIn={signingIn}
            onGoogleSignIn={handleSignIn}
            onCorporateSignIn={handleCorporateSignIn}
            onCorporateSignUp={handleCorporateSignUp}
            onResetPassword={handleCorporatePasswordReset}
          />
        </main>
      ) : accessStatus === 'unverified' ? (
        /* Gate 2.5: Confirmação obrigatória de propriedade do e-mail corporativo */
        <main className="flex-1 flex items-center justify-center p-4 sm:p-6 overflow-y-auto">
          <EmailVerificationCard
            email={user?.email ?? ''}
            checking={checkingVerification}
            resending={resendingVerification}
            statusMessage={verificationStatusMsg}
            onCheckVerified={handleCheckEmailVerified}
            onResendEmail={handleResendVerificationEmail}
            onSignOut={handleSignOut}
          />
        </main>
      ) : accessStatus === 'unauthorized' || accessStatus === 'inactive' ? (
        /* Gate 3: Usuário autenticado porém sem autorização ou inativo */
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg shadow-sm overflow-hidden">
            <div className="px-6 py-4 bg-rose-50 border-b border-rose-200 flex items-center gap-2.5">
              <ShieldAlert className="w-5 h-5 text-rose-700 shrink-0" />
              <h2 className="font-display text-sm font-bold text-rose-900">
                {accessStatus === 'inactive' ? 'Acesso desativado' : 'Acesso não autorizado'}
              </h2>
            </div>
            <div className="p-6 space-y-4">
              <p className="text-sm text-slate-800 leading-relaxed" data-testid="unauthorized-message">
                {UNAUTHORIZED_ACCESS_MESSAGE}
              </p>
              {user?.email && (
                <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded text-xs">
                  <span className="text-slate-500 block text-[11px]">Conta autenticada</span>
                  <span className="font-mono text-slate-800">{user.email}</span>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAccessRetryNonce((n) => n + 1)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Tentar novamente
                </button>
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0d2137] hover:bg-[#163252] rounded-md transition-colors cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sair da conta
                </button>
              </div>
            </div>
          </div>
        </main>
      ) : (
        /* Painel principal autorizado */
        <>
          {/* Safe validated migration prompt when shared workspace is confirmed empty on server */}
          {pendingMigrationRows && migrationSummary && permissions.canCreateRows && (
            <div className="px-4 py-2 bg-blue-50 border-b border-blue-200 flex flex-wrap items-center justify-between gap-2 text-xs text-blue-900 shrink-0">
              <span>
                A base compartilhada está vazia. Foram identificados{' '}
                <strong className="tabular-nums">{migrationSummary.totalRows}</strong> registro(s) (
                {migrationSummary.columnCount} colunas
                {migrationSummary.distinctProducts > 0
                  ? ` · ${migrationSummary.distinctProducts} produto(s)`
                  : ''}
                ){' '}
                {pendingMigrationSource === 'legacy_cloud'
                  ? 'salvos anteriormente na sua conta.'
                  : 'salvos localmente neste navegador.'}{' '}
                Os dados originais são preservados durante a migração.
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={migratingWorkspace}
                  onClick={() => setPendingMigrationRows(null)}
                  className="px-2.5 py-1 text-xs font-medium text-blue-800 hover:bg-blue-100 disabled:opacity-60 rounded transition-colors cursor-pointer"
                >
                  Agora não
                </button>
                <button
                  type="button"
                  disabled={migratingWorkspace}
                  onClick={() => void handleMigrateLegacyToWorkspace()}
                  className="px-3 py-1 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded transition-colors cursor-pointer"
                >
                  {migratingWorkspace ? 'Migrando e validando...' : 'Migrar para base compartilhada'}
                </button>
              </div>
            </div>
          )}

          {/* Alternância entre a aba Dashboard e a tela principal de Gestão de Dados */}
          {activeTab === 'dashboard' ? (
            <ProductionDashboard
              rows={rows}
              products={products}
              piImpacts={piImpacts}
              lastSyncedAtMs={lastSyncedAtMs}
              loading={loading}
              userUid={user?.uid ?? null}
              userEmail={user?.email ?? null}
              canEditProjections={permissions.canEditCells}
            />
          ) : (
            <main className="flex-1 flex flex-col min-h-0">
            {/* Sub-navegação de Gestão de Dados: Plano de Produção (36 col.) | Impactos PI */}
            <div className="px-3 sm:px-4 py-1.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
              <div
                className="inline-flex bg-slate-200/80 p-0.5 rounded-lg gap-0.5"
                role="tablist"
                aria-label="Bases de Gestão de Dados"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={dataManagementView === 'plan'}
                  data-testid="data-subtab-plan"
                  onClick={() => setDataManagementView('plan')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    dataManagementView === 'plan'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Table2 className="w-3.5 h-3.5 text-slate-500" />
                  Plano de Produção
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={dataManagementView === 'impacts_pi'}
                  data-testid="data-subtab-impacts-pi"
                  onClick={() => setDataManagementView('impacts_pi')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    dataManagementView === 'impacts_pi'
                      ? 'bg-white text-[#6D28D9] shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <FlaskConical className="w-3.5 h-3.5 text-[#7C3AED]" />
                  Impactos PI
                  {piImpactsBadgeCount > 0 && (
                    <span className="ml-0.5 px-1.5 py-0.2 rounded-full text-[10.5px] font-bold bg-violet-100 text-violet-800 tabular-nums">
                      {piImpactsBadgeCount}
                    </span>
                  )}
                </button>
              </div>
              {dataManagementView === 'impacts_pi' && !permissions.canEditCells && (
                <span className="text-[11px] text-slate-500">
                  Modo consulta · somente leitura
                </span>
              )}
            </div>

            {dataManagementView === 'impacts_pi' ? (
              <PiImpactsManager
                piImpacts={piImpacts}
                planRows={rows}
                products={products}
                readOnly={!permissions.canEditCells}
                canCreate={permissions.canCreateRows}
                canDelete={permissions.canDeleteRows}
                saving={savingCount > 0}
                onCreateImpact={handleCreatePiImpact}
                onUpdateImpact={handleUpdatePiImpact}
                onDeleteImpact={handleDeletePiImpact}
                onUpdatePlanCell={(rowId, key, val) => void handleUpdateCell(rowId, key, val)}
              />
            ) : (
            <>
            {/* Barra de ferramentas horizontal organizada em dois grupos visuais */}
            <div className={`px-3 sm:px-4 py-2 bg-white border-b border-slate-200 flex items-center justify-between gap-2 shrink-0 ${selectedRowIds.size > 0 ? 'flex-wrap' : 'flex-wrap xl:flex-nowrap'}`}>
              <div className={`flex items-center gap-2 min-w-0 ${selectedRowIds.size > 0 ? 'flex-wrap' : 'flex-wrap xl:flex-nowrap'}`}>
                {/* Grupo 1: Gestão de dados */}
                <div className="flex items-center gap-1.5 shrink-0" role="group" aria-label="Gestão de dados">
                  <span className="hidden xl:inline text-[11px] font-semibold text-slate-400 mr-0.5 whitespace-nowrap">
                    Gestão de dados
                  </span>
                  {permissions.canImportExcel && (
                    <button
                      type="button"
                      onClick={() => {
                        if (requirePermission(permissions.canImportExcel)) {
                          setImportModalMode('excel');
                        }
                      }}
                      className="inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-medium text-white bg-[#0d2137] hover:bg-[#163252] rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
                      Importar Excel
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleExportExcel}
                    className="inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    Exportar Excel
                  </button>
                </div>

                {!permissions.canEditCells && (
                  <span className="text-[11px] text-slate-500 pl-2 border-l border-slate-200 whitespace-nowrap shrink-0">
                    Modo consulta · somente leitura
                  </span>
                )}

                {permissions.canUpdateSapPi && (
                  <>
                    <span aria-hidden="true" className="hidden sm:block h-5 w-px bg-slate-200 shrink-0" />

                    {/* Grupo 2: Atualizações SAP */}
                    <div className="flex items-center gap-1.5 shrink-0" role="group" aria-label="Atualizações SAP">
                      <span className="hidden xl:inline text-[11px] font-semibold text-slate-400 mr-0.5 whitespace-nowrap">
                        Atualizações SAP
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          if (requirePermission(permissions.canUpdateSapPi)) {
                            setShowSapImportModal(true);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-medium text-[#0d2137] bg-slate-50 border border-slate-300 hover:bg-slate-100 hover:border-slate-400 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <FileUp className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                        Atualizar Realizado PI
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (requirePermission(permissions.canUpdateSapPa)) {
                            setShowSapPaImportModal(true);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-medium text-[#0d2137] bg-slate-50 border border-slate-300 hover:bg-slate-100 hover:border-slate-400 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <FileUp className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                        Atualizar Realizado PA
                      </button>
                    </div>
                  </>
                )}

                {permissions.canCreateRows && (
                  <>
                    <span aria-hidden="true" className="hidden md:block h-5 w-px bg-slate-200 shrink-0" />

                    {/* Ações operacionais da planilha (preservadas integralmente + Ordem Mista) */}
                    <div className="flex items-center gap-1.5 shrink-0">
                      <div ref={newRowMenuRef} className="relative">
                        <button
                          type="button"
                          aria-haspopup="menu"
                          aria-expanded={showNewRowMenu}
                          onClick={() => setShowNewRowMenu((prev) => !prev)}
                          className="inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <Plus className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          Nova linha
                          <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
                        </button>
                        {showNewRowMenu && (
                          <div
                            role="menu"
                            aria-label="Opções para adicionar linha"
                            className="absolute left-0 top-full mt-1 w-56 bg-white border border-slate-200 rounded-md shadow-lg py-1 z-40"
                          >
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setShowNewRowMenu(false);
                                void handleAddEmptyRow();
                              }}
                              className="w-full px-3 py-2 text-left hover:bg-slate-50 transition-colors cursor-pointer flex items-start gap-2.5"
                            >
                              <Plus className="w-3.5 h-3.5 text-slate-600 mt-0.5 shrink-0" />
                              <div className="min-w-0">
                                <div className="text-xs font-medium text-slate-900">
                                  Linha padrão
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  Adicionar uma linha individual no plano
                                </div>
                              </div>
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setShowNewRowMenu(false);
                                if (requirePermission(permissions.canCreateRows)) {
                                  setShowCreateMixedOrderModal(true);
                                }
                              }}
                              className="w-full px-3 py-2 text-left hover:bg-violet-50/70 transition-colors cursor-pointer flex items-start gap-2.5 border-t border-slate-100"
                            >
                              <GitFork className="w-3.5 h-3.5 text-[#7C3AED] mt-0.5 shrink-0" />
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-[#7C3AED]">
                                  Ordem Mista
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  1 lote PI vinculado a Exportação (PY/EU) + Nacional (BR)
                                </div>
                              </div>
                            </button>
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (requirePermission(permissions.canCreateRows)) {
                            setShowBulkAddModal(true);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 h-8 px-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Rows3 className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                        Em massa
                      </button>
                      {permissions.canManageProducts && (
                        <button
                          type="button"
                          onClick={() => {
                            if (requirePermission(permissions.canManageProducts)) {
                              setShowProductsModal(true);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 h-8 px-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <Package className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          Produtos
                        </button>
                      )}
                    </div>
                  </>
                )}

                {selectedRowIds.size > 0 && (
                  <div className="flex items-center gap-1.5 pl-2 border-l border-slate-300 shrink-0">
                    <span className="text-xs font-medium text-slate-700 tabular-nums whitespace-nowrap">
                      {selectedRowIds.size} selecionada(s)
                    </span>
                    <button
                      type="button"
                      onClick={handleCopySelected}
                      className="inline-flex items-center gap-1 h-7 px-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Copy className="w-3 h-3" />
                      Copiar
                    </button>
                    {permissions.canCreateRows && (
                      <button
                        type="button"
                        onClick={() => void handleDuplicateSelected()}
                        className="inline-flex items-center gap-1 h-7 px-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded transition-colors cursor-pointer whitespace-nowrap"
                      >
                        Duplicar
                      </button>
                    )}
                    {permissions.canDeleteRows && (
                      <button
                        type="button"
                        onClick={() => {
                          if (requirePermission(permissions.canDeleteRows)) {
                            setConfirmDeleteIds(Array.from(selectedRowIds));
                          }
                        }}
                        className="inline-flex items-center gap-1 h-7 px-2 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 rounded transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Trash2 className="w-3 h-3" />
                        Excluir
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Busca rápida */}
              <div className="relative ml-auto shrink-0">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={globalSearch}
                  onChange={(e) => setGlobalSearch(e.target.value)}
                  placeholder="Buscar ordem, lote, SKU..."
                  aria-label="Buscar na tabela"
                  className="w-44 xl:w-48 2xl:w-56 h-8 pl-8 pr-6 text-xs bg-slate-50/70 border border-slate-300 rounded-md focus:outline-none focus:bg-white focus:border-[#0d2137] focus:ring-1 focus:ring-[#0d2137]/20"
                />
                {globalSearch && (
                  <button
                    type="button"
                    onClick={() => setGlobalSearch('')}
                    aria-label="Limpar busca"
                    className="p-0.5 text-slate-400 hover:text-slate-700 absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>

            {/* Seção compacta de filtros (sempre visível acima da tabela) */}
            <PeriodFilterBar
              filter={periodFilter}
              availableYears={availablePeriodYears}
              availableProducts={availableProducts}
              availableBioreactors={availableBioreactors}
              availableStatusesPi={availableStatusesPi}
              availableStatusesPa={availableStatusesPa}
              totalRows={rows.length}
              visibleRows={visibleRows.length}
              uniquePiBatches={visiblePiMetrics.uniquePiBatches}
              mixedOrderBatchesCount={visiblePiMetrics.mixedOrderBatchesCount}
              totalActiveFilterCount={activeFilterCount}
              syncStatus={syncStatus}
              syncErrorDetail={saveErrorDetail || errorBanner}
              lastSyncedAtMs={lastSyncedAtMs}
              onChangeFilter={setPeriodFilter}
              onClearAllFilters={handleClearAllFilters}
            />

            {/* Tabela completa do plano de produção (36 colunas na ordem original) */}
            <PlanSpreadsheet
              allRows={rows}
              visibleRows={visibleRows}
              products={products}
              loading={loading}
              readOnly={!permissions.canEditCells}
              columnWidths={columnWidths}
              filters={filters}
              sort={sort}
              selectedRowIds={selectedRowIds}
              onResizeColumn={handleResizeColumn}
              onResetColumnWidth={handleResetColumnWidth}
              onSetFilter={handleSetFilter}
              onSetSort={setSort}
              onToggleRowSelection={handleToggleRowSelection}
              onToggleSelectAllVisible={handleToggleSelectAllVisible}
              onUpdateCell={(rowId, key, val) => void handleUpdateCell(rowId, key, val)}
              onApplyBatchPatches={(patches, label) => void handleApplyBatchPatches(patches, label)}
              onUndo={() => void handleUndo()}
              onPasteMatrixAtCell={(startRow, startCol, parsedRows) =>
                void handlePasteMatrixAtCell(startRow, startCol, parsedRows)
              }
              onDuplicateRow={(id) => void handleDuplicateRow(id)}
              onCreateMixedOrder={(id) => {
                const target = rowsRef.current.find((r) => r.id === id);
                if (target && isMixedOrderRow(target)) {
                  if (requirePermission(permissions.canEditCells)) {
                    setAdjustMixedTotalRowId(id);
                  }
                  return;
                }
                if (requirePermission(permissions.canCreateRows)) {
                  setMixedOrderSourceId(id);
                }
              }}
              onDeleteRow={(id) => void handleDeleteRow(id)}
              onNotify={notify}
              onValidationError={(msg) => {
                setErrorBanner(msg);
                reportAppError({
                  error: new Error(msg),
                  categoryHint: 'calculation_error',
                  operation: 'Validar valor informado na planilha',
                  description: msg,
                  location: 'Planilha — Validação de campo/cálculo',
                  componentOrFunction: 'PlanSpreadsheet.onValidationError',
                });
              }}
              onAddEmptyRow={() => void handleAddEmptyRow()}
              onOpenImport={() => {
                if (requirePermission(permissions.canImportExcel)) {
                  setImportModalMode('excel');
                }
              }}
              onLoadDemoRows={() => void handleLoadDemoRows()}
            />
            </>
            )}
            </main>
          )}
        </>
      )}

      {/* Modals (gated by authorization and role permissions) */}
      {accessStatus === 'authorized' && showAccessModal && permissions.canManageUsers && user && (
        <AccessManagementModal
          actorUid={user.uid}
          actorEmail={user.email ?? ''}
          onNotify={notify}
          onClose={() => setShowAccessModal(false)}
        />
      )}

      {accessStatus === 'authorized' && showCreateMixedOrderModal && permissions.canCreateRows && (
        <CreateMixedOrderModal
          products={products}
          onConfirm={(draft) => handleCreateLinkedMixedOrder(draft)}
          onClose={() => setShowCreateMixedOrderModal(false)}
        />
      )}

      {accessStatus === 'authorized' && adjustMixedTotalRowId && permissions.canEditCells && (() => {
        const clickedRow = rows.find((r) => r.id === adjustMixedTotalRowId);
        if (!clickedRow) return null;
        const siblingRow = findMixedOrderSibling(clickedRow, rows);
        if (!siblingRow) return null;
        const exportRow =
          clickedRow.mixedOrderDestination === 'exportacao' ? clickedRow : siblingRow;
        const nationalRow =
          clickedRow.mixedOrderDestination === 'nacional' ? clickedRow : siblingRow;
        return (
          <AdjustMixedOrderTotalModal
            exportRow={exportRow}
            nationalRow={nationalRow}
            onConfirm={(newTotal) => handleAdjustMixedOrderTotal(exportRow, nationalRow, newTotal)}
            onClose={() => setAdjustMixedTotalRowId(null)}
          />
        );
      })()}

      {accessStatus === 'authorized' && showBulkAddModal && permissions.canCreateRows && (
        <BulkAddRowsModal
          products={products}
          onConfirmRows={(entries) => void handleBulkAddRows(entries)}
          onOpenImport={(m) => {
            if (requirePermission(permissions.canImportExcel)) {
              setImportModalMode(m);
            }
          }}
          onClose={() => setShowBulkAddModal(false)}
        />
      )}

      {accessStatus === 'authorized' && mixedOrderSourceId && permissions.canCreateRows && (() => {
        const sourceRow = rows.find((r) => r.id === mixedOrderSourceId);
        if (!sourceRow) return null;
        const batchKey = getPiBatchGroupKey(sourceRow);
        const batchGroups = buildPiBatchGroups(rows);
        const existingBatchRows = batchKey
          ? batchGroups.get(batchKey) ?? [sourceRow]
          : [sourceRow];
        return (
          <MixedOrderModal
            sourceRow={sourceRow}
            existingBatchRows={existingBatchRows}
            products={products}
            onConfirm={(destinations) =>
              handleCreateMixedOrderDestinations(sourceRow, destinations)
            }
            onClose={() => setMixedOrderSourceId(null)}
          />
        );
      })()}

      {accessStatus === 'authorized' && importModalMode && permissions.canImportExcel && (
        <ImportPasteModal
          existingRows={rows}
          products={products}
          initialMode={importModalMode}
          onApplyImport={handleApplyImport}
          onClose={() => setImportModalMode(null)}
        />
      )}

      {accessStatus === 'authorized' && showProductsModal && permissions.canManageProducts && (
        <ProductCatalogModal
          products={products}
          onSaveProduct={handleSaveProduct}
          onDeleteProduct={handleDeleteProduct}
          onClose={() => setShowProductsModal(false)}
        />
      )}

      {accessStatus === 'authorized' && showSapImportModal && permissions.canUpdateSapPi && (
        <SapImportModal
          existingRows={rows}
          products={products}
          history={sapImportHistory}
          onConfirmImport={handleConfirmSapImport}
          onClose={() => setShowSapImportModal(false)}
        />
      )}

      {accessStatus === 'authorized' && showSapPaImportModal && permissions.canUpdateSapPa && (
        <SapPaImportModal
          existingRows={rows}
          products={products}
          history={sapPaImportHistory}
          onConfirmImport={handleConfirmSapPaImport}
          onClose={() => setShowSapPaImportModal(false)}
        />
      )}

      {pendingProductSwitch && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirmar alteração de produto"
        >
          <div className="w-full max-w-md bg-white border border-slate-300 rounded-md shadow-xl p-5">
            <h2 className="text-sm font-semibold text-slate-900 font-display">
              Atualizar padrões do produto?
            </h2>
            <p className="mt-2 text-xs text-slate-600 leading-relaxed">
              Você selecionou <strong className="text-slate-900">{pendingProductSwitch.newProductName}</strong>, mas esta linha já possui valores diferentes nos campos abaixo:
            </p>
            <div className="mt-3 border border-slate-200 rounded overflow-hidden">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-100 border-b border-slate-200">
                  <tr>
                    <th className="px-2.5 py-1.5 font-medium text-slate-600">Campo</th>
                    <th className="px-2.5 py-1.5 font-medium text-slate-600">Atual</th>
                    <th className="px-2.5 py-1.5 font-medium text-slate-600">Novo padrão</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pendingProductSwitch.conflicts.map((c) => (
                    <tr key={c.key}>
                      <td className="px-2.5 py-1.5 text-slate-700">{c.label}</td>
                      <td className="px-2.5 py-1.5 font-mono text-slate-600">
                        {c.key === 'planoVolumePiDoses'
                          ? formatIntegerWithThousandDots(c.currentValue)
                          : c.currentValue}
                      </td>
                      <td className="px-2.5 py-1.5 font-mono text-blue-700 font-medium">
                        {c.key === 'planoVolumePiDoses'
                          ? formatIntegerWithThousandDots(c.suggestedValue)
                          : c.suggestedValue}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2.5 text-[11px] text-slate-500">
              Volumes realizados, ordens, lotes, datas e perdas nunca são alterados automaticamente.
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingProductSwitch(null)}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  const req = pendingProductSwitch;
                  setPendingProductSwitch(null);
                  void applyCellPatch(req.rowId, 'produto', req.newProductName, {
                    replaceExisting: false,
                  });
                }}
                className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded transition-colors cursor-pointer"
              >
                Manter dados existentes
              </button>
              <button
                type="button"
                onClick={() => {
                  const req = pendingProductSwitch;
                  setPendingProductSwitch(null);
                  void applyCellPatch(req.rowId, 'produto', req.newProductName, {
                    replaceExisting: true,
                  });
                }}
                className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded transition-colors cursor-pointer"
              >
                Substituir pelos padrões
              </button>
            </div>
          </div>
        </div>
      )}

      {accessStatus === 'authorized' && pendingConflict && (
        <SyncConflictModal
          conflict={pendingConflict.conflict}
          resolving={resolvingConflict}
          onKeepServer={() => {
            setPendingConflict(null);
            notify('Versão mais recente da base compartilhada mantida.');
          }}
          onOverwriteWithLocal={() => {
            const action = pendingConflict.retryOverwrite;
            setResolvingConflict(true);
            void action().finally(() => {
              setResolvingConflict(false);
              setPendingConflict(null);
            });
          }}
        />
      )}

      {confirmDeleteIds && (() => {
        const singleRow =
          confirmDeleteIds.length === 1
            ? rows.find((r) => r.id === confirmDeleteIds[0])
            : undefined;
        const linkedSibling =
          singleRow && isMixedOrderRow(singleRow)
            ? findMixedOrderSibling(singleRow, rows)
            : null;

        if (singleRow && linkedSibling) {
          return (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
              role="dialog"
              aria-modal="true"
              aria-label="Confirmar exclusão de Ordem Mista"
            >
              <div className="w-full max-w-md bg-white border border-slate-300 rounded-md shadow-xl p-5">
                <div className="flex items-center gap-2">
                  <GitFork className="w-4 h-4 text-[#7C3AED] shrink-0" />
                  <h2 className="text-sm font-semibold text-slate-900 font-display">
                    Excluir linha de Ordem Mista
                  </h2>
                </div>
                <p className="mt-2.5 text-xs text-slate-700 leading-relaxed">
                  Esta linha pertence a uma Ordem Mista. Deseja excluir somente esta linha ou ambas as linhas vinculadas?
                </p>
                <div className="mt-3 px-3 py-2 rounded border border-amber-200 bg-amber-50 text-[11px] text-amber-900 leading-relaxed">
                  Atenção: excluir somente a linha selecionada pode afetar a distribuição de volumes planejados do lote PI. A linha remanescente será preservada como registro independente, mantendo seus volumes realizados e dados de PA intactos.
                </div>
                <div className="mt-5 flex flex-col sm:flex-row sm:items-center sm:justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteIds(null)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded transition-colors cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExecuteDelete([singleRow.id])}
                    className="px-3 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded transition-colors cursor-pointer"
                  >
                    Excluir somente a linha selecionada
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExecuteDelete([singleRow.id, linkedSibling.id])}
                    className="px-3.5 py-1.5 text-xs font-medium text-white bg-rose-700 hover:bg-rose-800 rounded transition-colors cursor-pointer"
                  >
                    Excluir ambas as linhas
                  </button>
                </div>
              </div>
            </div>
          );
        }

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Confirmar exclusão de linhas"
          >
            <div className="w-full max-w-sm bg-white border border-slate-300 rounded-md shadow-xl p-5">
              <h2 className="text-sm font-semibold text-slate-900 font-display">
                Confirmar exclusão
              </h2>
              <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                Deseja excluir permanentemente{' '}
                <strong className="tabular-nums">{confirmDeleteIds.length}</strong>{' '}
                {confirmDeleteIds.length === 1 ? 'linha selecionada' : 'linhas selecionadas'}? Essa ação não pode ser desfeita.
              </p>
              <div className="mt-5 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDeleteIds(null)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => void handleExecuteDelete(confirmDeleteIds)}
                  className="px-3.5 py-1.5 text-xs font-medium text-white bg-rose-700 hover:bg-rose-800 rounded transition-colors cursor-pointer"
                >
                  Excluir
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Subtle transient confirmation toast */}
      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 right-4 z-50 px-3.5 py-2 bg-slate-900 text-white text-xs rounded-md shadow-lg"
        >
          {toastMsg}
        </div>
      )}

      {/* Sistema global de alertas e histórico de diagnóstico de erros */}
      <ErrorAlertModal />
      <ErrorHistoryModal />
    </div>
  );
}
