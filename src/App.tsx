import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Cloud,
  Copy,
  Download,
  FileSpreadsheet,
  FileUp,
  LogIn,
  LogOut,
  Package,
  Plus,
  RefreshCw,
  Rows3,
  Search,
  ShieldAlert,
  ShieldCheck,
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
  type PlanFieldKey,
  type PlanRow,
  type PlanRowFields,
  type ProductCatalogEntry,
  type SortConfig,
} from './types/plan';
import {
  BOOTSTRAP_ADMIN_EMAIL,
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
  createWorkspaceRow,
  deleteWorkspaceProduct,
  deleteWorkspaceRow,
  fetchCloudProducts,
  fetchCloudRows,
  fetchWorkspaceProducts,
  fetchWorkspaceRows,
  fetchWorkspaceSapImportHistory,
  fetchWorkspaceSapPaImportHistory,
  loadColumnWidths,
  loadLocalRows,
  saveColumnWidths,
  saveWorkspaceProduct,
  updateWorkspaceRowFields,
} from './services/planRepository';
import { exportPlanToExcel } from './utils/excelIO';
import {
  formatRoleLabel,
  getRolePermissions,
  normalizeEmail,
} from './utils/accessControlLogic';
import {
  applyEmptyDefaultsAndConversions,
  buildDemoRows,
  buildPiBatchGroups,
  computeCellUpdatePatch,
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
import { AccessManagementModal } from './components/AccessManagementModal';
import { BulkAddRowsModal } from './components/BulkAddRowsModal';
import { ImportPasteModal } from './components/ImportPasteModal';
import { MixedOrderModal } from './components/MixedOrderModal';
import { PeriodFilterBar } from './components/PeriodFilterBar';
import { PlanSpreadsheet } from './components/PlanSpreadsheet';
import { ProductCatalogModal } from './components/ProductCatalogModal';
import { SapImportModal } from './components/SapImportModal';
import { SapPaImportModal } from './components/SapPaImportModal';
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
import type { BatchRowPatch } from './utils/spreadsheetGridLogic';

interface UndoEntry {
  label: string;
  updates: { id: string; prevPatch: Partial<PlanRowFields> }[];
}

function formatFriendlyError(err: unknown, fallback: string): string {
  const msg = err instanceof Error ? err.message : fallback;
  const lower = msg.toLowerCase();
  if (lower.includes('permission') || lower.includes('insufficient')) {
    return PERMISSION_DENIED_MESSAGE;
  }
  return msg;
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [accessStatus, setAccessStatus] = useState<AccessStatus>('loading');
  const [currentAccess, setCurrentAccess] = useState<AuthorizedUserRecord | null>(null);
  const [accessRetryNonce, setAccessRetryNonce] = useState(0);
  const [showAccessModal, setShowAccessModal] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  const [rows, setRows] = useState<PlanRow[]>([]);
  const [products, setProducts] = useState<ProductCatalogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorBanner, setErrorBanner] = useState('');
  const [toastMsg, setToastMsg] = useState('');
  const [pendingMigrationRows, setPendingMigrationRows] = useState<PlanRow[] | null>(null);
  const [pendingMigrationSource, setPendingMigrationSource] = useState<'legacy_cloud' | 'local'>('legacy_cloud');
  const [savingCount, setSavingCount] = useState(0);

  const [periodFilter, setPeriodFilter] = useState<PeriodFilter>(DEFAULT_PERIOD_FILTER);
  const [globalSearch, setGlobalSearch] = useState('');
  const [filters, setFilters] = useState<ColumnFilters>({});
  const [sort, setSort] = useState<SortConfig | null>(null);
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(new Set());
  const [columnWidths, setColumnWidths] = useState<Record<PlanFieldKey, number>>(() =>
    loadColumnWidths(),
  );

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

  const toastTimerRef = useRef<number | null>(null);
  const widthsTimerRef = useRef<number | null>(null);
  const rowsRef = useRef<PlanRow[]>(rows);
  rowsRef.current = rows;
  const productsRef = useRef<ProductCatalogEntry[]>(products);
  productsRef.current = products;
  const undoStackRef = useRef<UndoEntry[]>([]);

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

  const clearSessionDataAndModals = useCallback(() => {
    setRows([]);
    rowsRef.current = [];
    setProducts([]);
    productsRef.current = [];
    setSapImportHistory([]);
    setSapPaImportHistory([]);
    setSelectedRowIds(new Set());
    setPendingMigrationRows(null);
    undoStackRef.current = [];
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
  }, []);

  const requirePermission = useCallback((allowed: boolean): boolean => {
    if (!allowed) {
      setErrorBanner(PERMISSION_DENIED_MESSAGE);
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
    if (!email || !user.emailVerified) {
      clearSessionDataAndModals();
      setCurrentAccess(null);
      setAccessStatus('unauthorized');
      setLoading(false);
      return;
    }

    setAccessStatus('loading');
    setErrorBanner('');

    async function startAccessWatch() {
      try {
        if (email === BOOTSTRAP_ADMIN_EMAIL) {
          await ensureBootstrapAdminRecord(user!.uid, email, user!.displayName ?? '');
        }
      } catch (err) {
        if (cancelled) return;
        setErrorBanner(formatFriendlyError(err, 'Erro ao validar administrador inicial.'));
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
          setErrorBanner(formatFriendlyError(err, 'Erro ao verificar autorização do usuário.'));
        },
      );
    }

    void startAccessWatch();

    return () => {
      cancelled = true;
      if (unsubAccess) unsubAccess();
    };
  }, [authReady, user, accessRetryNonce, clearSessionDataAndModals, closeWriteModals, notify]);

  // Load shared workspace data ONLY after the user is authorized
  useEffect(() => {
    if (accessStatus !== 'authorized' || !user) return;
    let cancelled = false;
    const activeUser = user;

    async function loadWorkspaceData() {
      setLoading(true);
      setErrorBanner('');
      setSelectedRowIds(new Set());
      setPendingMigrationRows(null);

      try {
        const [wsRows, wsProducts, wsSapHistory, wsSapPaHistory] = await Promise.all([
          fetchWorkspaceRows(),
          fetchWorkspaceProducts(),
          fetchWorkspaceSapImportHistory().catch(() => [] as SapImportHistoryRecord[]),
          fetchWorkspaceSapPaImportHistory().catch(() => [] as SapPaImportHistoryRecord[]),
        ]);
        if (cancelled) return;

        setRows(wsRows);
        rowsRef.current = wsRows;
        setSapImportHistory(wsSapHistory);
        setSapPaImportHistory(wsSapPaHistory);

        if (wsProducts.length > 0) {
          setProducts(wsProducts);
          productsRef.current = wsProducts;
        } else {
          const initialProducts = PRODUCT_CATALOG.map((p) => ({
            ...p,
            skuPaVariants: [...p.skuPaVariants],
            sapAliases: p.sapAliases ? [...p.sapAliases] : [],
          }));
          if (permissionsRef.current.canManageProducts) {
            try {
              await batchSeedWorkspaceProducts(
                activeUser.uid,
                activeUser.email ?? '',
                initialProducts,
              );
            } catch (seedErr) {
              console.error('Product seed error:', seedErr);
            }
          }
          if (!cancelled) {
            setProducts(initialProducts);
            productsRef.current = initialProducts;
          }
        }

        // If shared workspace is empty and user can create rows, offer safe one-click migration
        if (wsRows.length === 0 && permissionsRef.current.canCreateRows) {
          const legacyCloudRows = await fetchCloudRows(activeUser.uid).catch(() => [] as PlanRow[]);
          if (cancelled) return;
          if (legacyCloudRows.length > 0) {
            setPendingMigrationSource('legacy_cloud');
            setPendingMigrationRows(legacyCloudRows);
          } else {
            const local = loadLocalRows();
            if (local.rows.length > 0) {
              setPendingMigrationSource('local');
              setPendingMigrationRows(local.rows);
            }
          }
        }
      } catch (err) {
        if (cancelled) return;
        setErrorBanner(formatFriendlyError(err, 'Erro ao carregar dados do plano na nuvem.'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadWorkspaceData();
    return () => {
      cancelled = true;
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
    setRows((prev) => [...prev, newRow]);
    setSavingCount((c) => c + 1);
    try {
      await createWorkspaceRow(user.uid, user.email ?? '', newRow);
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
      setErrorBanner(formatFriendlyError(err, 'Erro ao salvar nova linha na nuvem.'));
    } finally {
      setSavingCount((c) => Math.max(0, c - 1));
    }
  };

  const handleBulkAddRows = async (entries: PlanRowFields[]) => {
    if (!requirePermission(permissionsRef.current.canCreateRows) || !user) return;
    if (entries.length === 0) return;
    const created = entries.map((fields, i) => createNewPlanRow(nextRowOrder + i, fields));
    const createdIds = new Set(created.map((r) => r.id));
    setRows((prev) => [...prev, ...created]);
    setSavingCount((c) => c + 1);
    try {
      await batchUpsertWorkspaceRows(user.uid, user.email ?? '', created, []);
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
      setErrorBanner(formatFriendlyError(err, 'Erro ao adicionar linhas na nuvem.'));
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
    setRows((prev) => [...prev, ...created]);
    setSavingCount((c) => c + 1);
    try {
      await batchUpsertWorkspaceRows(user.uid, user.email ?? '', created, []);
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
      setErrorBanner(formatFriendlyError(err, 'Erro ao salvar destinos da ordem mista na nuvem.'));
    } finally {
      setSavingCount((c) => Math.max(0, c - 1));
    }
  };

  const pushUndoEntry = useCallback((label: string, updates: { id: string; prevPatch: Partial<PlanRowFields> }[]) => {
    if (updates.length === 0) return;
    undoStackRef.current.push({ label, updates });
    if (undoStackRef.current.length > 30) {
      undoStackRef.current.shift();
    }
  }, []);

  const applyCellPatch = useCallback(
    async (
      rowId: string,
      key: PlanFieldKey,
      value: string,
      options?: { replaceExisting?: boolean },
    ) => {
      if (!requirePermission(permissionsRef.current.canEditCells) || !user) return;
      const targetRow = rowsRef.current.find((r) => r.id === rowId);
      const patch: Partial<PlanRowFields> = targetRow
        ? computeCellUpdatePatch(targetRow, key, value, productsRef.current, options)
        : { [key]: normalizeCellString(value, key) };
      const prevPatch: Partial<PlanRowFields> = {};
      if (targetRow) {
        for (const k of Object.keys(patch) as PlanFieldKey[]) {
          if ((targetRow[k] ?? '') !== (patch[k] ?? '')) {
            prevPatch[k] = targetRow[k] ?? '';
          }
        }
        if (Object.keys(prevPatch).length > 0) {
          pushUndoEntry('edição de célula', [{ id: rowId, prevPatch }]);
        }
      }
      const now = Date.now();
      setRows((prev) => {
        const next = prev.map((r) =>
          r.id === rowId ? { ...r, ...patch, updatedAtMs: now } : r,
        );
        rowsRef.current = next;
        return next;
      });
      setSavingCount((c) => c + 1);
      try {
        await updateWorkspaceRowFields(user.email ?? '', rowId, patch);
        const colLabel = PLAN_COLUMNS.find((c) => c.key === key)?.label ?? key;
        const rowLabel = targetRow?.ordemPi || targetRow?.ordemPa || targetRow?.produto || rowId;
        logAudit({
          action: 'cell_edit',
          targetType: 'plan_row',
          targetId: rowId,
          targetLabel: `${rowLabel} · ${colLabel}`,
          summary: `Campo "${colLabel}" alterado.`,
          previousValue: String(prevPatch[key] ?? ''),
          newValue: String(patch[key] ?? ''),
        });
      } catch (err) {
        if (Object.keys(prevPatch).length > 0) {
          setRows((prev) => prev.map((r) => (r.id === rowId ? { ...r, ...prevPatch } : r)));
        }
        setErrorBanner(formatFriendlyError(err, 'Erro ao atualizar célula na nuvem.'));
      } finally {
        setSavingCount((c) => Math.max(0, c - 1));
      }
    },
    [logAudit, pushUndoEntry, requirePermission, user],
  );

  const handleApplyBatchPatches = useCallback(
    async (patches: BatchRowPatch[], label: string) => {
      if (!requirePermission(permissionsRef.current.canBulkEdit) || !user) return;
      if (patches.length === 0) return;
      const patchMap = new Map<string, Partial<PlanRowFields>>();
      const prevMap = new Map<string, Partial<PlanRowFields>>();
      const undoUpdates: { id: string; prevPatch: Partial<PlanRowFields> }[] = [];
      const cloudUpdates: { id: string; patch: Partial<PlanRowFields> }[] = [];
      const rowMap = new Map(rowsRef.current.map((r) => [r.id, r]));

      for (const item of patches) {
        const existing = rowMap.get(item.rowId);
        if (!existing) continue;
        const prevPatch: Partial<PlanRowFields> = {};
        const cleanPatch: Partial<PlanRowFields> = {};
        for (const [k, v] of Object.entries(item.patch) as [PlanFieldKey, string | undefined][]) {
          if (v === undefined) continue;
          if ((existing[k] ?? '') !== v) {
            prevPatch[k] = existing[k] ?? '';
            cleanPatch[k] = v;
          }
        }
        if (Object.keys(cleanPatch).length > 0) {
          patchMap.set(item.rowId, cleanPatch);
          prevMap.set(item.rowId, prevPatch);
          undoUpdates.push({ id: item.rowId, prevPatch });
          cloudUpdates.push({ id: item.rowId, patch: cleanPatch });
        }
      }

      if (cloudUpdates.length === 0) return;
      pushUndoEntry(label, undoUpdates);

      const now = Date.now();
      setRows((prev) => {
        const next = prev.map((r) => {
          const p = patchMap.get(r.id);
          return p ? { ...r, ...p, updatedAtMs: now } : r;
        });
        rowsRef.current = next;
        return next;
      });

      setSavingCount((c) => c + 1);
      try {
        await batchUpsertWorkspaceRows(user.uid, user.email ?? '', [], cloudUpdates);
        logAudit({
          action: 'batch_edit',
          targetType: 'plan_row',
          targetId: cloudUpdates[0].id,
          targetLabel: `${cloudUpdates.length} linha(s)`,
          summary: `Operação em massa: ${label} (${cloudUpdates.length} linha(s)).`,
        });
      } catch (err) {
        setRows((prev) =>
          prev.map((r) => {
            const p = prevMap.get(r.id);
            return p ? { ...r, ...p } : r;
          }),
        );
        setErrorBanner(formatFriendlyError(err, 'Erro ao salvar edição em massa na nuvem.'));
      } finally {
        setSavingCount((c) => Math.max(0, c - 1));
      }
    },
    [logAudit, pushUndoEntry, requirePermission, user],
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
    const now = Date.now();

    setRows((prev) => {
      const next = prev.map((r) => {
        const p = revertMap.get(r.id);
        return p ? { ...r, ...p, updatedAtMs: now } : r;
      });
      rowsRef.current = next;
      return next;
    });

    setSavingCount((c) => c + 1);
    try {
      await batchUpsertWorkspaceRows(user.uid, user.email ?? '', [], cloudUpdates);
      logAudit({
        action: 'batch_edit',
        targetType: 'plan_row',
        targetId: cloudUpdates[0].id,
        targetLabel: `${cloudUpdates.length} linha(s)`,
        summary: `Desfeito: ${entry.label} (${entry.updates.length} linha(s)).`,
      });
      notify(`Desfeito: ${entry.label} (${entry.updates.length} linha(s) restaurada(s)).`);
    } catch (err) {
      setErrorBanner(formatFriendlyError(err, 'Erro ao desfazer alteração na nuvem.'));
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
      await saveWorkspaceProduct(user.uid, user.email ?? '', product, isNew);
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
      await deleteWorkspaceProduct(productId);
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
    setRows((prev) => [...prev, dup]);
    setSavingCount((c) => c + 1);
    try {
      await createWorkspaceRow(user.uid, user.email ?? '', dup);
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
      setErrorBanner(formatFriendlyError(err, 'Erro ao duplicar linha na nuvem.'));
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
    setRows((prev) => [...prev, ...created]);
    setSavingCount((c) => c + 1);
    try {
      await batchUpsertWorkspaceRows(user.uid, user.email ?? '', created, []);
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
      setErrorBanner(formatFriendlyError(err, 'Erro ao duplicar linhas na nuvem.'));
    } finally {
      setSavingCount((c) => Math.max(0, c - 1));
    }
  };

  const handleExecuteDelete = async (ids: string[]) => {
    if (!requirePermission(permissionsRef.current.canDeleteRows) || !user) return;
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    const removedSnapshot = rowsRef.current.filter((r) => idSet.has(r.id));
    setRows((prev) => prev.filter((r) => !idSet.has(r.id)));
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.delete(id);
      return next;
    });
    setConfirmDeleteIds(null);
    setSavingCount((c) => c + 1);
    try {
      await batchDeleteWorkspaceRows(ids);
      logAudit({
        action: 'row_delete',
        targetType: 'plan_row',
        targetId: ids[0],
        targetLabel: ids.length === 1
          ? removedSnapshot[0]?.ordemPi || removedSnapshot[0]?.produto || ids[0]
          : `${ids.length} linha(s)`,
        summary: `${ids.length} linha(s) excluída(s) permanentemente.`,
      });
      notify(`${ids.length} linha(s) excluída(s).`);
    } catch (err) {
      setRows((prev) => [...prev, ...removedSnapshot].sort((a, b) => a.rowOrder - b.rowOrder));
      setErrorBanner(formatFriendlyError(err, 'Erro ao excluir linhas na nuvem.'));
    } finally {
      setSavingCount((c) => Math.max(0, c - 1));
    }
  };

  const handleDeleteRow = async (rowId: string) => {
    if (!requirePermission(permissionsRef.current.canDeleteRows) || !user) return;
    const row = rows.find((r) => r.id === rowId);
    if (!row) return;
    const hasContent = PLAN_COLUMNS.some((c) => (row[c.key] ?? '').trim() !== '');
    if (!hasContent) {
      setRows((prev) => prev.filter((r) => r.id !== rowId));
      setSavingCount((c) => c + 1);
      try {
        await deleteWorkspaceRow(rowId);
        logAudit({
          action: 'row_delete',
          targetType: 'plan_row',
          targetId: rowId,
          targetLabel: 'Linha em branco',
          summary: 'Linha em branco excluída.',
        });
      } catch (err) {
        setRows((prev) => [...prev, row].sort((a, b) => a.rowOrder - b.rowOrder));
        setErrorBanner(formatFriendlyError(err, 'Erro ao excluir linha na nuvem.'));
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
    const updates: { id: string; patch: Partial<PlanRowFields> }[] = [];
    const creates: PlanRow[] = [];
    const updateMap = new Map<string, Partial<PlanRowFields>>();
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
          updates.push({ id: target.id, patch });
          updateMap.set(target.id, patch);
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

    if (updates.length === 0 && creates.length === 0) return;

    const prevSnapshot = rowsRef.current;
    setRows((prev) => {
      const now = Date.now();
      const next = prev.map((r) => {
        const patch = updateMap.get(r.id);
        return patch ? { ...r, ...patch, updatedAtMs: now } : r;
      });
      return [...next, ...creates];
    });

    setSavingCount((c) => c + 1);
    try {
      await batchUpsertWorkspaceRows(user.uid, user.email ?? '', creates, updates);
      logAudit({
        action: 'batch_edit',
        targetType: 'plan_row',
        targetId: updates[0]?.id ?? creates[0]?.id ?? 'grid',
        targetLabel: `${updates.length} atualizada(s), ${creates.length} criada(s)`,
        summary: `Colagem em matriz: ${updates.length} linha(s) atualizada(s), ${creates.length} criada(s).`,
      });
      notify(`Colado: ${updates.length} linha(s) atualizada(s), ${creates.length} criada(s).`);
    } catch (err) {
      setRows(prevSnapshot);
      setErrorBanner(formatFriendlyError(err, 'Erro ao salvar dados colados na nuvem.'));
    } finally {
      setSavingCount((c) => Math.max(0, c - 1));
    }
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
    try {
      await batchUpsertWorkspaceRows(user.uid, user.email ?? '', creates, updates);
    } finally {
      setSavingCount((c) => Math.max(0, c - 1));
    }

    setRows((prev) => {
      const now = Date.now();
      const next = prev.map((r) => {
        const merged = updateMap.get(r.id);
        return merged ? { ...r, ...merged, updatedAtMs: now } : r;
      });
      return [...next, ...creates];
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
    try {
      await applySapUpdatesAndAuditWorkspace(user.uid, user.email ?? '', params.ops, record);
    } finally {
      setSavingCount((c) => Math.max(0, c - 1));
    }

    const updatedRows = applySapVolumeUpdatesToRows(rowsRef.current, params.ops, now.getTime());
    const nextHistory = [record, ...sapImportHistory].slice(0, 100);
    setRows(updatedRows);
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
    try {
      await applySapPaUpdatesAndAuditWorkspace(user.uid, user.email ?? '', params.ops, record);
    } finally {
      setSavingCount((c) => Math.max(0, c - 1));
    }

    const updatedRows = applySapPaVolumeUpdatesToRows(rowsRef.current, params.ops, now.getTime());
    const nextHistory = [record, ...sapPaImportHistory].slice(0, 100);
    setRows(updatedRows);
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
    setRows((prev) => [...prev, ...demo]);
    setSavingCount((c) => c + 1);
    try {
      await batchUpsertWorkspaceRows(user.uid, user.email ?? '', demo, []);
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
      setErrorBanner(formatFriendlyError(err, 'Erro ao gravar exemplos na nuvem.'));
    } finally {
      setSavingCount((c) => Math.max(0, c - 1));
    }
  };

  const handleMigrateLegacyToWorkspace = async () => {
    if (!requirePermission(permissionsRef.current.canCreateRows)) return;
    if (!user || !pendingMigrationRows || pendingMigrationRows.length === 0) return;
    setSavingCount((c) => c + 1);
    try {
      const normalized = pendingMigrationRows.map((r, idx) =>
        createEmptyRow(idx, extractFields(r), r.id),
      );
      await batchUpsertWorkspaceRows(user.uid, user.email ?? '', normalized, []);
      if (pendingMigrationSource === 'legacy_cloud' && permissionsRef.current.canManageProducts) {
        const legacyProducts = await fetchCloudProducts(user.uid).catch(() => [] as ProductCatalogEntry[]);
        if (legacyProducts.length > 0) {
          await batchSeedWorkspaceProducts(user.uid, user.email ?? '', legacyProducts);
          setProducts(legacyProducts);
          productsRef.current = legacyProducts;
        }
      }
      setRows(normalized);
      rowsRef.current = normalized;
      setPendingMigrationRows(null);
      logAudit({
        action: 'migration',
        targetType: 'workspace',
        targetId: 'main',
        targetLabel: `${normalized.length} linha(s)`,
        summary: `Migração de ${normalized.length} linha(s) para a base compartilhada.`,
      });
      notify(`${normalized.length} linha(s) migrada(s) para a base compartilhada.`);
    } catch (err) {
      setErrorBanner(formatFriendlyError(err, 'Falha ao migrar linhas para a base compartilhada.'));
    } finally {
      setSavingCount((c) => Math.max(0, c - 1));
    }
  };

  const handleSignIn = async () => {
    setErrorBanner('');
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Não foi possível concluir o login.';
      if (!message.includes('popup-closed-by-user')) {
        setErrorBanner(message);
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    try {
      await signOutUser();
      clearSessionDataAndModals();
      setCurrentAccess(null);
      setAccessStatus('unauthenticated');
      notify('Sessão encerrada.');
    } catch (err) {
      setErrorBanner(formatFriendlyError(err, 'Erro ao sair da conta.'));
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
    exportPlanToExcel(rows);
    notify(`Exportado Excel com ${rows.length} linha(s) e 36 colunas.`);
  };

  return (
    <div className="h-screen flex flex-col bg-[#f4f6f9] text-slate-900 overflow-hidden">
      {/* Cabeçalho corporativo compacto em azul-escuro */}
      <header className="h-14 px-4 sm:px-5 flex items-center justify-between gap-4 bg-[#0d2137] text-white border-b border-[#091829] shrink-0">
        <div className="min-w-0">
          <h1 className="font-display text-sm sm:text-base font-bold tracking-tight text-white leading-tight whitespace-nowrap truncate">
            Gestão do Plano de Produção
          </h1>
          <p className="text-[11px] text-slate-300 leading-tight whitespace-nowrap truncate">
            Planejamento e Controle da Produção
          </p>
        </div>

        <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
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

      {/* Error banner */}
      {errorBanner && (
        <div
          role="alert"
          className="px-4 py-2 bg-rose-50 border-b border-rose-200 flex items-center justify-between gap-3 text-xs text-rose-800 shrink-0"
        >
          <span className="truncate">{errorBanner}</span>
          <button
            type="button"
            onClick={() => setErrorBanner('')}
            aria-label="Dispensar erro"
            className="p-0.5 hover:bg-rose-100 rounded cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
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
        /* Gate 2: Tela de autenticação obrigatória antes de exibir qualquer dado */
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg shadow-sm overflow-hidden">
            <div className="px-6 py-5 bg-[#0d2137] text-white">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="w-5 h-5 text-sky-300 shrink-0" />
                <h2 className="font-display text-base font-bold tracking-tight">
                  Acesso restrito ao painel
                </h2>
              </div>
              <p className="mt-1.5 text-xs text-slate-300 leading-relaxed">
                Faça login com sua conta Google corporativa para acessar o Gestão do Plano de Produção.
              </p>
            </div>
            <div className="p-6 space-y-5">
              <div className="space-y-2 text-xs text-slate-600 leading-relaxed">
                <p>
                  O acesso aos dados e operações do plano é controlado por e-mail autorizado com três perfis de permissão:
                </p>
                <div className="grid grid-cols-1 gap-1.5 pt-1 text-[11px] text-slate-700">
                  <div className="flex items-center justify-between px-3 py-1.5 bg-slate-50 border border-slate-200 rounded">
                    <span className="font-semibold text-[#0d2137]">Administrador</span>
                    <span className="text-slate-500">Acesso completo e gestão de usuários</span>
                  </div>
                  <div className="flex items-center justify-between px-3 py-1.5 bg-slate-50 border border-slate-200 rounded">
                    <span className="font-semibold text-[#0d2137]">Planejador</span>
                    <span className="text-slate-500">Edição, importações Excel e SAP</span>
                  </div>
                  <div className="flex items-center justify-between px-3 py-1.5 bg-slate-50 border border-slate-200 rounded">
                    <span className="font-semibold text-[#0d2137]">Visualizador</span>
                    <span className="text-slate-500">Consulta, filtros e exportação</span>
                  </div>
                </div>
              </div>

              <button
                type="button"
                disabled={signingIn}
                onClick={() => void handleSignIn()}
                data-testid="login-google-button"
                className="w-full h-10 inline-flex items-center justify-center gap-2 px-4 text-sm font-semibold text-white bg-[#0d2137] hover:bg-[#163252] disabled:opacity-60 rounded-md transition-colors cursor-pointer"
              >
                <LogIn className="w-4 h-4" />
                {signingIn ? 'Conectando...' : 'Entrar com Google'}
              </button>

              <p className="text-[11px] text-slate-400 text-center leading-relaxed">
                Apenas e-mails previamente autorizados pelo administrador podem visualizar o plano.
              </p>
            </div>
          </div>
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
          {/* Migration prompt when shared workspace is empty and admin/planner has legacy rows */}
          {pendingMigrationRows && permissions.canCreateRows && (
            <div className="px-4 py-2 bg-blue-50 border-b border-blue-200 flex flex-wrap items-center justify-between gap-2 text-xs text-blue-900 shrink-0">
              <span>
                A base compartilhada ainda não possui linhas. Deseja migrar as{' '}
                <strong className="tabular-nums">{pendingMigrationRows.length}</strong> linha(s){' '}
                {pendingMigrationSource === 'legacy_cloud'
                  ? 'salvas anteriormente na sua conta?'
                  : 'salvas neste navegador?'}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPendingMigrationRows(null)}
                  className="px-2.5 py-1 text-xs font-medium text-blue-800 hover:bg-blue-100 rounded transition-colors cursor-pointer"
                >
                  Agora não
                </button>
                <button
                  type="button"
                  onClick={() => void handleMigrateLegacyToWorkspace()}
                  className="px-3 py-1 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded transition-colors cursor-pointer"
                >
                  Migrar para base compartilhada
                </button>
              </div>
            </div>
          )}

          {/* Tela única principal: Toolbar → Filtros → Tabela completa */}
          <main className="flex-1 flex flex-col min-h-0">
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

                    {/* Ações operacionais da planilha (preservadas integralmente) */}
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleAddEmptyRow()}
                        className="inline-flex items-center gap-1.5 h-8 px-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Plus className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                        Nova linha
                      </button>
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
              totalActiveFilterCount={activeFilterCount}
              storageLabel={savingCount > 0 ? 'Salvando na nuvem...' : 'Salvo na nuvem'}
              isCloud={true}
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
                if (requirePermission(permissions.canCreateRows)) {
                  setMixedOrderSourceId(id);
                }
              }}
              onDeleteRow={(id) => void handleDeleteRow(id)}
              onNotify={notify}
              onValidationError={(msg) => {
                setErrorBanner(msg);
              }}
              onAddEmptyRow={() => void handleAddEmptyRow()}
              onOpenImport={() => {
                if (requirePermission(permissions.canImportExcel)) {
                  setImportModalMode('excel');
                }
              }}
              onLoadDemoRows={() => void handleLoadDemoRows()}
            />
          </main>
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

      {confirmDeleteIds && (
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
      )}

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
    </div>
  );
}
