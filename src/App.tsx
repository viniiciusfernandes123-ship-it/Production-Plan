import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Cloud,
  Copy,
  Download,
  FileSpreadsheet,
  FileUp,
  FilterX,
  HardDrive,
  LogIn,
  LogOut,
  Package,
  Plus,
  Rows3,
  Search,
  Trash2,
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
import type {
  SapImportHistoryRecord,
  SapImportPreview,
  SapVolumeUpdateOp,
} from './types/sapImport';
import {
  auth,
  signInWithGoogle,
  signOutUser,
  testConnection,
} from './lib/firebase';
import {
  applySapUpdatesAndAuditCloud,
  batchDeleteCloudRows,
  batchSeedCloudProducts,
  batchUpsertCloudRows,
  createCloudRow,
  deleteCloudProduct,
  deleteCloudRow,
  fetchCloudProducts,
  fetchCloudRows,
  fetchCloudSapImportHistory,
  loadColumnWidths,
  loadLocalProducts,
  loadLocalRows,
  loadLocalSapImportHistory,
  saveCloudProduct,
  saveColumnWidths,
  saveLocalProducts,
  saveLocalRows,
  saveLocalSapImportHistory,
  updateCloudRowFields,
} from './services/planRepository';
import { exportPlanToExcel } from './utils/excelIO';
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
import { BulkAddRowsModal } from './components/BulkAddRowsModal';
import { ImportPasteModal } from './components/ImportPasteModal';
import { MixedOrderModal } from './components/MixedOrderModal';
import { PlanSpreadsheet } from './components/PlanSpreadsheet';
import { ProductCatalogModal } from './components/ProductCatalogModal';
import { SapImportModal } from './components/SapImportModal';
import {
  applySapVolumeUpdatesToRows,
  buildSapImportHistoryRecord,
} from './utils/sapImportLogic';

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [rows, setRows] = useState<PlanRow[]>([]);
  const [products, setProducts] = useState<ProductCatalogEntry[]>(() => loadLocalProducts());
  const [loading, setLoading] = useState(true);
  const [errorBanner, setErrorBanner] = useState('');
  const [toastMsg, setToastMsg] = useState('');
  const [pendingMigrationRows, setPendingMigrationRows] = useState<PlanRow[] | null>(null);
  const [savingCount, setSavingCount] = useState(0);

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
  const [sapImportHistory, setSapImportHistory] = useState<SapImportHistoryRecord[]>(() =>
    loadLocalSapImportHistory(),
  );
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

  const notify = useCallback((message: string) => {
    setToastMsg(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(''), 3200);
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

  // Load rows based on auth mode (Cloud Firestore when signed in, localStorage otherwise)
  useEffect(() => {
    if (!authReady) return;
    let cancelled = false;

    async function loadData() {
      setLoading(true);
      setErrorBanner('');
      setSelectedRowIds(new Set());
      setPendingMigrationRows(null);

      if (user) {
        try {
          const [cloudRows, cloudProducts, cloudSapHistory] = await Promise.all([
            fetchCloudRows(user.uid),
            fetchCloudProducts(user.uid),
            fetchCloudSapImportHistory(user.uid).catch(() => [] as SapImportHistoryRecord[]),
          ]);
          if (cancelled) return;
          setRows(cloudRows);
          setSapImportHistory(cloudSapHistory);

          if (cloudProducts.length > 0) {
            setProducts(cloudProducts);
          } else {
            const initialProducts = PRODUCT_CATALOG.map((p) => ({
              ...p,
              skuPaVariants: [...p.skuPaVariants],
            }));
            await batchSeedCloudProducts(user.uid, initialProducts);
            if (!cancelled) setProducts(initialProducts);
          }

          // If cloud is empty and localStorage has user rows, offer explicit migration
          if (cloudRows.length === 0) {
            const local = loadLocalRows();
            if (local.rows.length > 0) {
              setPendingMigrationRows(local.rows);
            }
          }
        } catch (err) {
          if (cancelled) return;
          const msg = err instanceof Error ? err.message : 'Erro ao carregar dados da nuvem.';
          setErrorBanner(msg.includes('permission') ? 'Sem permissão para acessar os dados. Verifique se seu e-mail está verificado.' : msg);
        } finally {
          if (!cancelled) setLoading(false);
        }
      } else {
        const local = loadLocalRows();
        const localProducts = loadLocalProducts();
        const localHistory = loadLocalSapImportHistory();
        if (!cancelled) {
          setProducts(localProducts);
          setSapImportHistory(localHistory);
        }
        if (!local.initialized && local.rows.length === 0) {
          const demo = buildDemoRows();
          saveLocalRows(demo);
          if (!cancelled) setRows(demo);
        } else {
          if (!cancelled) setRows(local.rows);
        }
        if (!cancelled) setLoading(false);
      }
    }

    void loadData();
    return () => {
      cancelled = true;
    };
  }, [authReady, user]);

  // Helper to commit changes to localStorage immediately in local mode
  const persistLocal = useCallback(
    (nextRows: PlanRow[]) => {
      if (!user) {
        saveLocalRows(nextRows);
      }
    },
    [user],
  );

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

  // Visible rows (filtered + sorted across all 36 columns)
  const visibleRows = useMemo(
    () => filterAndSortRows(rows, filters, sort, globalSearch),
    [rows, filters, sort, globalSearch],
  );

  const activeFilterCount = useMemo(
    () => countActiveColumnFilters(filters) + (globalSearch.trim() ? 1 : 0),
    [filters, globalSearch],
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
    setFilters({});
    setGlobalSearch('');
    setSort(null);
  };

  const handleAddEmptyRow = async () => {
    const newRow = createNewPlanRow(nextRowOrder);
    setRows((prev) => {
      const next = [...prev, newRow];
      persistLocal(next);
      return next;
    });
    if (user) {
      setSavingCount((c) => c + 1);
      try {
        await createCloudRow(user.uid, newRow);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Erro ao salvar nova linha na nuvem.');
      } finally {
        setSavingCount((c) => Math.max(0, c - 1));
      }
    }
    notify('Nova linha adicionada (Status PI/PA: Envase programado · Máquina: Quality).');
  };

  const handleBulkAddRows = async (entries: PlanRowFields[]) => {
    if (entries.length === 0) return;
    const created = entries.map((fields, i) => createNewPlanRow(nextRowOrder + i, fields));
    setRows((prev) => {
      const next = [...prev, ...created];
      persistLocal(next);
      return next;
    });
    if (user) {
      setSavingCount((c) => c + 1);
      try {
        await batchUpsertCloudRows(user.uid, created, []);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Erro ao adicionar linhas na nuvem.');
      } finally {
        setSavingCount((c) => Math.max(0, c - 1));
      }
    }
    notify(`${created.length} linha(s) adicionada(s) em uma única operação.`);
  };

  const handleCreateMixedOrderDestinations = async (
    sourceRow: PlanRow,
    destinations: Partial<PlanRowFields>[],
  ) => {
    if (destinations.length === 0) return;
    const created = destinations.map((dest, i) =>
      createMixedOrderRow(sourceRow, nextRowOrder + i, dest),
    );
    setRows((prev) => {
      const next = [...prev, ...created];
      persistLocal(next);
      return next;
    });
    if (user) {
      setSavingCount((c) => c + 1);
      try {
        await batchUpsertCloudRows(user.uid, created, []);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Erro ao salvar destinos da ordem mista na nuvem.');
      } finally {
        setSavingCount((c) => Math.max(0, c - 1));
      }
    }
    notify(
      `${created.length} destino(s) de ordem mista criado(s) para o lote PI ${sourceRow.lotePi || sourceRow.ordemPi || 'selecionado'}.`,
    );
  };

  const applyCellPatch = useCallback(
    async (
      rowId: string,
      key: PlanFieldKey,
      value: string,
      options?: { replaceExisting?: boolean },
    ) => {
      const targetRow = rowsRef.current.find((r) => r.id === rowId);
      const patch: Partial<PlanRowFields> = targetRow
        ? computeCellUpdatePatch(targetRow, key, value, productsRef.current, options)
        : { [key]: normalizeCellString(value, key) };
      const now = Date.now();
      setRows((prev) => {
        const next = prev.map((r) =>
          r.id === rowId ? { ...r, ...patch, updatedAtMs: now } : r,
        );
        rowsRef.current = next;
        persistLocal(next);
        return next;
      });
      if (user) {
        setSavingCount((c) => c + 1);
        try {
          await updateCloudRowFields(user.uid, rowId, patch);
        } catch (err) {
          setErrorBanner(err instanceof Error ? err.message : 'Erro ao atualizar célula na nuvem.');
        } finally {
          setSavingCount((c) => Math.max(0, c - 1));
        }
      }
    },
    [persistLocal, user],
  );

  const handleUpdateCell = useCallback(
    async (rowId: string, key: PlanFieldKey, value: string) => {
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
    [applyCellPatch],
  );

  const handleSaveProduct = useCallback(
    async (product: ProductCatalogEntry, isNew: boolean) => {
      if (user) {
        await saveCloudProduct(user.uid, product, isNew);
      }
      setProducts((prev) => {
        const next = isNew
          ? [...prev, product]
          : prev.map((p) => (p.id === product.id ? product : p));
        productsRef.current = next;
        if (!user) {
          saveLocalProducts(next);
        }
        return next;
      });
      notify(isNew ? `Produto "${product.name}" cadastrado.` : `Produto "${product.name}" atualizado.`);
    },
    [notify, user],
  );

  const handleDeleteProduct = useCallback(
    async (productId: string) => {
      if (user) {
        await deleteCloudProduct(user.uid, productId);
      }
      setProducts((prev) => {
        const next = prev.filter((p) => p.id !== productId);
        productsRef.current = next;
        if (!user) {
          saveLocalProducts(next);
        }
        return next;
      });
      notify('Produto removido do cadastro.');
    },
    [notify, user],
  );

  const handleDuplicateRow = async (rowId: string) => {
    const source = rows.find((r) => r.id === rowId);
    if (!source) return;
    const dup = duplicateRow(source, nextRowOrder);
    setRows((prev) => {
      const next = [...prev, dup];
      persistLocal(next);
      return next;
    });
    if (user) {
      setSavingCount((c) => c + 1);
      try {
        await createCloudRow(user.uid, dup);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Erro ao duplicar linha na nuvem.');
      } finally {
        setSavingCount((c) => Math.max(0, c - 1));
      }
    }
    notify('Linha duplicada (mesmos dados e zeros à esquerda preservados).');
  };

  const handleDuplicateSelected = async () => {
    const chosen = visibleRows.filter((r) => selectedRowIds.has(r.id));
    if (chosen.length === 0) return;
    const created = chosen.map((r, i) => duplicateRow(r, nextRowOrder + i));
    setRows((prev) => {
      const next = [...prev, ...created];
      persistLocal(next);
      return next;
    });
    if (user) {
      setSavingCount((c) => c + 1);
      try {
        await batchUpsertCloudRows(user.uid, created, []);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Erro ao duplicar linhas na nuvem.');
      } finally {
        setSavingCount((c) => Math.max(0, c - 1));
      }
    }
    setSelectedRowIds(new Set());
    notify(`${created.length} linha(s) duplicada(s).`);
  };

  const handleExecuteDelete = async (ids: string[]) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    setRows((prev) => {
      const next = prev.filter((r) => !idSet.has(r.id));
      persistLocal(next);
      return next;
    });
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.delete(id);
      return next;
    });
    setConfirmDeleteIds(null);
    if (user) {
      setSavingCount((c) => c + 1);
      try {
        await batchDeleteCloudRows(user.uid, ids);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Erro ao excluir linhas na nuvem.');
      } finally {
        setSavingCount((c) => Math.max(0, c - 1));
      }
    }
    notify(`${ids.length} linha(s) excluída(s).`);
  };

  const handleDeleteRow = async (rowId: string) => {
    const row = rows.find((r) => r.id === rowId);
    if (!row) return;
    const hasContent = PLAN_COLUMNS.some((c) => (row[c.key] ?? '').trim() !== '');
    if (!hasContent) {
      // Blank row deletes instantly without extra friction
      setRows((prev) => {
        const next = prev.filter((r) => r.id !== rowId);
        persistLocal(next);
        return next;
      });
      if (user) {
        setSavingCount((c) => c + 1);
        try {
          await deleteCloudRow(user.uid, rowId);
        } catch (err) {
          setErrorBanner(err instanceof Error ? err.message : 'Erro ao excluir linha na nuvem.');
        } finally {
          setSavingCount((c) => Math.max(0, c - 1));
        }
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
          if (v === undefined || v === '') continue; // preserva valor já preenchido
          merged[k] = normalizeCellString(v, k);
        }
        // Preenche apenas campos vazios com padrões do produto e conversões ÷ 20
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

    setRows((prev) => {
      const now = Date.now();
      const next = prev.map((r) => {
        const patch = updateMap.get(r.id);
        return patch ? { ...r, ...patch, updatedAtMs: now } : r;
      });
      const combined = [...next, ...creates];
      persistLocal(combined);
      return combined;
    });

    if (user) {
      setSavingCount((c) => c + 1);
      try {
        await batchUpsertCloudRows(user.uid, creates, updates);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Erro ao salvar dados colados na nuvem.');
      } finally {
        setSavingCount((c) => Math.max(0, c - 1));
      }
    }

    notify(`Colado: ${updates.length} linha(s) atualizada(s), ${creates.length} criada(s).`);
  };

  // Apply Excel / Bulk Paste import preview (smart upsert without duplicates)
  const handleApplyImport = async (summary: ImportPreviewSummary) => {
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

    if (user) {
      setSavingCount((c) => c + 1);
      try {
        await batchUpsertCloudRows(user.uid, creates, updates);
      } finally {
        setSavingCount((c) => Math.max(0, c - 1));
      }
    }

    setRows((prev) => {
      const now = Date.now();
      const next = prev.map((r) => {
        const merged = updateMap.get(r.id);
        return merged ? { ...r, ...merged, updatedAtMs: now } : r;
      });
      const combined = [...next, ...creates];
      persistLocal(combined);
      return combined;
    });

    notify(`Importação concluída: ${creates.length} nova(s) e ${updates.length} atualizada(s).`);
  };

  // Atomic SAP update: modifies EXCLUSIVELY volumeRealizadoPiDoses and records immutable audit log
  const handleConfirmSapImport = async (params: {
    fileName: string;
    preview: SapImportPreview;
    ops: SapVolumeUpdateOp[];
  }): Promise<SapImportHistoryRecord> => {
    const now = new Date();
    const record = buildSapImportHistoryRecord({
      fileName: params.fileName,
      userEmail: user?.email ?? '',
      userName: user?.displayName ?? (user ? user.email ?? 'Usuário autenticado' : 'Usuário local'),
      preview: params.preview,
      ops: params.ops,
      now,
    });

    if (user) {
      setSavingCount((c) => c + 1);
      try {
        await applySapUpdatesAndAuditCloud(user.uid, params.ops, record);
      } finally {
        setSavingCount((c) => Math.max(0, c - 1));
      }
    }

    const updatedRows = applySapVolumeUpdatesToRows(rowsRef.current, params.ops, now.getTime());
    const nextHistory = [record, ...sapImportHistory].slice(0, 100);

    if (!user) {
      saveLocalRows(updatedRows);
      saveLocalSapImportHistory(nextHistory);
    }

    setRows(updatedRows);
    setSapImportHistory(nextHistory);

    notify(`SAP: ${params.ops.length} linha(s) atualizada(s) em Volume realizado PI (Doses).`);
    return record;
  };

  const handleLoadDemoRows = async () => {
    const demo = buildDemoRows().map((r, i) => ({
      ...r,
      rowOrder: nextRowOrder + i,
    }));
    setRows((prev) => {
      const next = [...prev, ...demo];
      persistLocal(next);
      return next;
    });
    if (user) {
      setSavingCount((c) => c + 1);
      try {
        await batchUpsertCloudRows(user.uid, demo, []);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Erro ao gravar exemplos na nuvem.');
      } finally {
        setSavingCount((c) => Math.max(0, c - 1));
      }
    }
    notify(`${demo.length} linhas de exemplo carregadas.`);
  };

  const handleMigrateLocalToCloud = async () => {
    if (!user || !pendingMigrationRows || pendingMigrationRows.length === 0) return;
    setSavingCount((c) => c + 1);
    try {
      const normalized = pendingMigrationRows.map((r, idx) =>
        createEmptyRow(idx, extractFields(r), r.id),
      );
      await batchUpsertCloudRows(user.uid, normalized, []);
      setRows(normalized);
      setPendingMigrationRows(null);
      notify(`${normalized.length} linha(s) local(is) enviada(s) para a nuvem.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Falha ao enviar linhas locais para a nuvem.');
    } finally {
      setSavingCount((c) => Math.max(0, c - 1));
    }
  };

  const handleSignIn = async () => {
    setErrorBanner('');
    try {
      await signInWithGoogle();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Não foi possível concluir o login.';
      if (!message.includes('popup-closed-by-user')) {
        setErrorBanner(message);
      }
    }
  };

  const handleSignOut = async () => {
    try {
      await signOutUser();
      notify('Sessão encerrada. Modo local ativo.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Erro ao sair da conta.');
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
    <div className="h-screen flex flex-col bg-slate-50 text-slate-900 overflow-hidden">
      {/* Top Bar (3-zone contract: Brand — single operational tab — Auth/Storage action) */}
      <header className="h-12 px-3 sm:px-4 flex items-center justify-between gap-3 sm:gap-8 bg-white border-b border-slate-200 shrink-0">
        <span className="font-display text-sm sm:text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          Plano PCP
        </span>

        <nav aria-label="Abas do aplicativo" className="flex items-center h-full">
          <span
            aria-current="page"
            className="h-full inline-flex items-center px-2 sm:px-3 text-xs sm:text-sm font-medium text-blue-700 border-b-2 border-blue-700 whitespace-nowrap shrink-0"
          >
            Gestão do Plano
          </span>
        </nav>

        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          {user ? (
            <>
              <span
                className="hidden sm:inline-flex items-center gap-1.5 text-xs text-slate-600 whitespace-nowrap shrink-0 max-w-[180px] truncate"
                title={user.email ?? undefined}
              >
                <Cloud className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                <span className="truncate">{user.displayName || user.email}</span>
              </span>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sair
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => void handleSignIn()}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Entrar com Google</span>
              <span className="sm:hidden">Entrar</span>
            </button>
          )}
        </div>
      </header>

      {/* Migration prompt when signing into empty cloud with existing local rows */}
      {pendingMigrationRows && (
        <div className="px-4 py-2 bg-blue-50 border-b border-blue-200 flex flex-wrap items-center justify-between gap-2 text-xs text-blue-900 shrink-0">
          <span>
            Sua conta na nuvem ainda não possui linhas. Deseja enviar as{' '}
            <strong className="tabular-nums">{pendingMigrationRows.length}</strong> linha(s) salvas neste navegador?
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
              onClick={() => void handleMigrateLocalToCloud()}
              className="px-3 py-1 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded transition-colors cursor-pointer"
            >
              Enviar para a nuvem
            </button>
          </div>
        </div>
      )}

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

      {/* Operational Spreadsheet Toolbar */}
      <div className="px-3 py-2 bg-white flex flex-wrap items-center justify-between gap-2 shrink-0">
        {/* Left: Primary row actions + selection actions */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleAddEmptyRow()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Nova linha
          </button>

          <button
            type="button"
            onClick={() => setShowBulkAddModal(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Rows3 className="w-3.5 h-3.5" />
            Em massa
          </button>

          <button
            type="button"
            onClick={() => setImportModalMode('excel')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Importar / Colar
          </button>

          <button
            type="button"
            onClick={() => setShowSapImportModal(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <FileUp className="w-3.5 h-3.5 text-blue-700" />
            Atualizar Realizado PI - SAP
          </button>

          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Exportar Excel
          </button>

          <button
            type="button"
            onClick={() => setShowProductsModal(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Package className="w-3.5 h-3.5" />
            Produtos
          </button>

          {selectedRowIds.size > 0 && (
            <div className="flex items-center gap-1.5 pl-2 ml-1 border-l border-slate-300">
              <span className="text-xs font-medium text-slate-700 tabular-nums whitespace-nowrap">
                {selectedRowIds.size} selecionada(s)
              </span>
              <button
                type="button"
                onClick={handleCopySelected}
                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded transition-colors cursor-pointer whitespace-nowrap"
              >
                <Copy className="w-3 h-3" />
                Copiar
              </button>
              <button
                type="button"
                onClick={() => void handleDuplicateSelected()}
                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded transition-colors cursor-pointer whitespace-nowrap"
              >
                Duplicar
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteIds(Array.from(selectedRowIds))}
                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 rounded transition-colors cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-3 h-3" />
                Excluir
              </button>
            </div>
          )}
        </div>

        {/* Right: Search, Clear filters, unboxed metadata count & storage mode */}
        <div className="flex flex-wrap items-center gap-2.5 ml-auto">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={globalSearch}
              onChange={(e) => setGlobalSearch(e.target.value)}
              placeholder="Buscar ordem, lote, SKU..."
              aria-label="Buscar na tabela"
              className="w-56 sm:w-64 pl-8 pr-6 py-1.5 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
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

          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={handleClearAllFilters}
              className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded transition-colors cursor-pointer whitespace-nowrap"
            >
              <FilterX className="w-3.5 h-3.5" />
              Limpar filtros ({activeFilterCount})
            </button>
          )}

          <div className="hidden xl:flex items-center gap-1.5 text-xs text-slate-500 whitespace-nowrap tabular-nums">
            <span>
              {visibleRows.length === rows.length
                ? `${rows.length} ${rows.length === 1 ? 'linha' : 'linhas'}`
                : `${visibleRows.length} de ${rows.length} linhas`}
            </span>
            <span aria-hidden="true">·</span>
            <span>{PLAN_COLUMNS.length} colunas</span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1">
              {user ? (
                <>
                  <Cloud className="w-3 h-3 text-blue-700" />
                  {savingCount > 0 ? 'Salvando...' : 'Salvo na nuvem'}
                </>
              ) : (
                <>
                  <HardDrive className="w-3 h-3 text-slate-400" />
                  Salvo neste navegador
                </>
              )}
            </span>
          </div>
        </div>
      </div>

      {/* Main Continuous 36-Column Spreadsheet */}
      <PlanSpreadsheet
        allRows={rows}
        visibleRows={visibleRows}
        products={products}
        loading={loading}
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
        onPasteMatrixAtCell={(startRow, startCol, parsedRows) =>
          void handlePasteMatrixAtCell(startRow, startCol, parsedRows)
        }
        onDuplicateRow={(id) => void handleDuplicateRow(id)}
        onCreateMixedOrder={(id) => setMixedOrderSourceId(id)}
        onDeleteRow={(id) => void handleDeleteRow(id)}
        onNotify={notify}
        onAddEmptyRow={() => void handleAddEmptyRow()}
        onOpenImport={() => setImportModalMode('excel')}
        onLoadDemoRows={() => void handleLoadDemoRows()}
      />

      {/* Modals */}
      {showBulkAddModal && (
        <BulkAddRowsModal
          products={products}
          onConfirmRows={(entries) => void handleBulkAddRows(entries)}
          onOpenImport={(m) => setImportModalMode(m)}
          onClose={() => setShowBulkAddModal(false)}
        />
      )}

      {mixedOrderSourceId && (() => {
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

      {importModalMode && (
        <ImportPasteModal
          existingRows={rows}
          products={products}
          initialMode={importModalMode}
          onApplyImport={handleApplyImport}
          onClose={() => setImportModalMode(null)}
        />
      )}

      {showProductsModal && (
        <ProductCatalogModal
          products={products}
          onSaveProduct={handleSaveProduct}
          onDeleteProduct={handleDeleteProduct}
          onClose={() => setShowProductsModal(false)}
        />
      )}

      {showSapImportModal && (
        <SapImportModal
          existingRows={rows}
          products={products}
          history={sapImportHistory}
          onConfirmImport={handleConfirmSapImport}
          onClose={() => setShowSapImportModal(false)}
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
