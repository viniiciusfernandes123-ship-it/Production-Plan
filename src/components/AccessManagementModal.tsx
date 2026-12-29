import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  History,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  AUDIT_ACTION_LABELS,
  ROLE_LABELS,
  type AuditActionType,
  type AuditLogEntry,
  type AuthorizedUserRecord,
  type UserRole,
} from '../types/access';
import {
  addAuthorizedUser,
  fetchAuditLogs,
  fetchAuthorizedUsers,
  revokeAuthorizedUser,
  updateAuthorizedUser,
} from '../services/accessService';
import {
  canModifyOrRevokeUser,
  filterAuthorizedUsers,
  formatRoleLabel,
  isValidEmailAddress,
  normalizeEmail,
} from '../utils/accessControlLogic';
import { reportAppError } from '../services/errorMonitor';

interface AccessManagementModalProps {
  actorUid: string;
  actorEmail: string;
  onNotify: (msg: string) => void;
  onClose: () => void;
}

type ModalTab = 'users' | 'audit';

function formatDateTimePtBr(ms: number): string {
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date(ms));
  } catch {
    return '';
  }
}

export function AccessManagementModal({
  actorUid,
  actorEmail,
  onNotify,
  onClose,
}: AccessManagementModalProps) {
  const [activeTab, setActiveTab] = useState<ModalTab>('users');
  const [users, setUsers] = useState<AuthorizedUserRecord[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [userSearch, setUserSearch] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  // Add user form
  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('viewer');
  const [adding, setAdding] = useState(false);

  // Confirm revoke modal
  const [pendingRevoke, setPendingRevoke] = useState<AuthorizedUserRecord | null>(null);

  // Audit history
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [auditSearch, setAuditSearch] = useState('');
  const [auditActionFilter, setAuditActionFilter] = useState<AuditActionType | ''>('');

  const loadUsers = useCallback(async () => {
    setLoadingUsers(true);
    setErrorMsg('');
    try {
      const list = await fetchAuthorizedUsers();
      setUsers(list);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao carregar usuários autorizados.';
      setErrorMsg(msg);
      reportAppError({
        error: err,
        categoryHint: 'sync_error',
        operation: 'Carregar lista de usuários autorizados',
        description: msg,
        location: 'Gerenciamento de Acessos',
        componentOrFunction: 'AccessManagementModal.loadUsers',
        firestorePath: 'authorizedUsers',
        retry: loadUsers,
      });
    } finally {
      setLoadingUsers(false);
    }
  }, []);

  const loadAudit = useCallback(async () => {
    setLoadingAudit(true);
    setErrorMsg('');
    try {
      const logs = await fetchAuditLogs(150);
      setAuditLogs(logs);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao carregar histórico de alterações.';
      setErrorMsg(msg);
      reportAppError({
        error: err,
        categoryHint: 'sync_error',
        operation: 'Carregar histórico de auditoria',
        description: msg,
        location: 'Gerenciamento de Acessos — Auditoria',
        componentOrFunction: 'AccessManagementModal.loadAudit',
        firestorePath: 'auditLogs',
        retry: loadAudit,
      });
    } finally {
      setLoadingAudit(false);
    }
  }, []);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  useEffect(() => {
    if (activeTab === 'audit' && auditLogs.length === 0) {
      void loadAudit();
    }
  }, [activeTab, auditLogs.length, loadAudit]);

  const filteredUsers = useMemo(
    () => filterAuthorizedUsers(users, userSearch),
    [users, userSearch],
  );

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditLogs.filter((entry) => {
      if (auditActionFilter && entry.action !== auditActionFilter) return false;
      if (!q) return true;
      return (
        entry.actorEmail.toLowerCase().includes(q) ||
        entry.targetLabel.toLowerCase().includes(q) ||
        entry.summary.toLowerCase().includes(q) ||
        AUDIT_ACTION_LABELS[entry.action]?.toLowerCase().includes(q)
      );
    });
  }, [auditLogs, auditSearch, auditActionFilter]);

  const activeAdminCount = useMemo(
    () => users.filter((u) => u.active && u.role === 'admin').length,
    [users],
  );

  const handleAddUser = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    const normalized = normalizeEmail(newEmail);
    if (!isValidEmailAddress(normalized)) {
      setErrorMsg('Informe um e-mail corporativo válido.');
      return;
    }
    setAdding(true);
    try {
      const created = await addAuthorizedUser({
        actorUid,
        actorEmail,
        email: normalized,
        role: newRole,
        displayName: newName,
        active: true,
      });
      setUsers((prev) =>
        [...prev, created].sort((a, b) => a.email.localeCompare(b.email, 'pt-BR')),
      );
      setNewEmail('');
      setNewName('');
      setNewRole('viewer');
      onNotify(`Acesso concedido para ${created.email} (${formatRoleLabel(created.role)}).`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Não foi possível adicionar o usuário.';
      setErrorMsg(msg);
      reportAppError({
        error: err,
        categoryHint: 'save_error',
        operation: 'Adicionar usuário autorizado',
        description: msg,
        location: 'Gerenciamento de Acessos',
        componentOrFunction: 'AccessManagementModal.handleAddUser',
        firestorePath: 'authorizedUsers',
        unsavedChanges: true,
      });
    } finally {
      setAdding(false);
    }
  };

  const handleChangeRole = async (target: AuthorizedUserRecord, nextRole: UserRole) => {
    if (nextRole === target.role) return;
    setErrorMsg('');
    const check = canModifyOrRevokeUser({
      actorEmail,
      target,
      allUsers: users,
      intent: 'change_role',
      nextRole,
    });
    if (!check.allowed) {
      setErrorMsg(check.reason ?? 'Operação não permitida.');
      return;
    }

    setSavingId(target.id);
    try {
      await updateAuthorizedUser({
        actorUid,
        actorEmail,
        target,
        nextRole,
        nextActive: target.active,
      });
      setUsers((prev) =>
        prev.map((u) =>
          u.id === target.id
            ? { ...u, role: nextRole, updatedByEmail: normalizeEmail(actorEmail), updatedAtMs: Date.now() }
            : u,
        ),
      );
      onNotify(`Perfil de ${target.email} alterado para ${formatRoleLabel(nextRole)}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao alterar perfil.';
      setErrorMsg(msg);
      reportAppError({
        error: err,
        categoryHint: 'save_error',
        operation: 'Alterar perfil de acesso do usuário',
        description: msg,
        location: 'Gerenciamento de Acessos',
        componentOrFunction: 'AccessManagementModal.handleChangeRole',
        affectedRecordIds: [target.id],
        firestorePath: 'authorizedUsers',
        unsavedChanges: true,
      });
    } finally {
      setSavingId(null);
    }
  };

  const handleToggleActive = async (target: AuthorizedUserRecord) => {
    setErrorMsg('');
    const nextActive = !target.active;
    if (!nextActive) {
      const check = canModifyOrRevokeUser({
        actorEmail,
        target,
        allUsers: users,
        intent: 'deactivate',
      });
      if (!check.allowed) {
        setErrorMsg(check.reason ?? 'Operação não permitida.');
        return;
      }
    }

    setSavingId(target.id);
    try {
      await updateAuthorizedUser({
        actorUid,
        actorEmail,
        target,
        nextRole: target.role,
        nextActive,
      });
      setUsers((prev) =>
        prev.map((u) =>
          u.id === target.id
            ? { ...u, active: nextActive, updatedByEmail: normalizeEmail(actorEmail), updatedAtMs: Date.now() }
            : u,
        ),
      );
      onNotify(`Usuário ${target.email} marcado como ${nextActive ? 'Ativo' : 'Inativo'}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao atualizar situação do usuário.';
      setErrorMsg(msg);
      reportAppError({
        error: err,
        categoryHint: 'save_error',
        operation: 'Alterar status ativo/inativo do usuário',
        description: msg,
        location: 'Gerenciamento de Acessos',
        componentOrFunction: 'AccessManagementModal.handleToggleActive',
        affectedRecordIds: [target.id],
        firestorePath: 'authorizedUsers',
        unsavedChanges: true,
      });
    } finally {
      setSavingId(null);
    }
  };

  const handleConfirmRevoke = async () => {
    if (!pendingRevoke) return;
    setErrorMsg('');
    const target = pendingRevoke;
    const check = canModifyOrRevokeUser({
      actorEmail,
      target,
      allUsers: users,
      intent: 'revoke',
    });
    if (!check.allowed) {
      setErrorMsg(check.reason ?? 'Operação não permitida.');
      setPendingRevoke(null);
      return;
    }

    setSavingId(target.id);
    try {
      await revokeAuthorizedUser({ actorUid, actorEmail, target });
      setUsers((prev) => prev.filter((u) => u.id !== target.id));
      onNotify(`Acesso de ${target.email} revogado com sucesso.`);
      setPendingRevoke(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao revogar acesso.';
      setErrorMsg(msg);
      reportAppError({
        error: err,
        categoryHint: 'save_error',
        operation: 'Revogar acesso do usuário',
        description: msg,
        location: 'Gerenciamento de Acessos',
        componentOrFunction: 'AccessManagementModal.handleConfirmRevoke',
        affectedRecordIds: [target.id],
        firestorePath: 'authorizedUsers',
        unsavedChanges: true,
      });
    } finally {
      setSavingId(null);
    }
  };

  const normalizedActor = normalizeEmail(actorEmail);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Gerenciar Acessos"
    >
      <div className="w-full max-w-5xl max-h-[88vh] bg-white border border-slate-200 rounded-lg shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#0d2137] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <ShieldCheck className="w-5 h-5 text-sky-300 shrink-0" />
            <div className="min-w-0">
              <h2 className="font-display text-sm sm:text-base font-bold leading-tight">
                Gerenciar Acessos
              </h2>
              <p className="text-[11px] text-slate-300 leading-tight truncate">
                Controle de permissões por e-mail corporativo ou Google e histórico de alterações
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar Gerenciar Acessos"
            className="p-1.5 text-slate-300 hover:text-white hover:bg-white/10 rounded transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setActiveTab('users')}
              className={`inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                activeTab === 'users'
                  ? 'border-[#0d2137] text-[#0d2137]'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              Usuários autorizados ({users.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('audit')}
              className={`inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                activeTab === 'audit'
                  ? 'border-[#0d2137] text-[#0d2137]'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              Histórico de alterações
            </button>
          </div>
          <button
            type="button"
            onClick={() => (activeTab === 'users' ? void loadUsers() : void loadAudit())}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 rounded transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            Atualizar
          </button>
        </div>

        {/* Error banner */}
        {errorMsg && (
          <div
            role="alert"
            className="mx-5 mt-3 px-3 py-2 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800 flex items-center justify-between gap-2 shrink-0"
          >
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg('')}
              aria-label="Dispensar mensagem"
              className="p-0.5 hover:bg-rose-100 rounded cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Body */}
        {activeTab === 'users' ? (
          <div className="flex-1 flex flex-col min-h-0 p-5 gap-4 overflow-hidden">
            {/* Add user form */}
            <form
              onSubmit={(e) => void handleAddUser(e)}
              className="p-3.5 bg-slate-50 border border-slate-200 rounded-md grid grid-cols-1 md:grid-cols-[1.5fr_1fr_170px_auto] gap-2.5 items-end shrink-0"
            >
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  E-mail autorizado *
                </label>
                <input
                  type="email"
                  required
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="colaborador@empresa.com"
                  className="w-full h-8 px-2.5 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:border-[#0d2137]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Nome (opcional)
                </label>
                <input
                  type="text"
                  maxLength={160}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Nome do colaborador"
                  className="w-full h-8 px-2.5 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:border-[#0d2137]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Perfil de acesso
                </label>
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as UserRole)}
                  className="w-full h-8 px-2 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:border-[#0d2137] cursor-pointer"
                >
                  <option value="viewer">Visualizador</option>
                  <option value="planner">Planejador</option>
                  <option value="admin">Administrador</option>
                </select>
              </div>
              <button
                type="submit"
                disabled={adding}
                className="inline-flex items-center justify-center gap-1.5 h-8 px-3.5 text-xs font-medium text-white bg-[#0d2137] hover:bg-[#163252] disabled:opacity-60 rounded transition-colors cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                {adding ? 'Salvando...' : 'Adicionar usuário'}
              </button>
            </form>

            {/* Search + info */}
            <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="relative w-full sm:w-72">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Pesquisar por e-mail ou perfil..."
                  className="w-full h-8 pl-8 pr-3 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:border-[#0d2137]"
                />
              </div>
              <span className="text-[11px] text-slate-500">
                {activeAdminCount} administrador(es) ativo(s) · Você não pode alterar ou remover seu próprio acesso
              </span>
            </div>

            {/* Users Table */}
            <div className="flex-1 overflow-auto border border-slate-200 rounded-md">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 z-10">
                  <tr>
                    <th className="px-3 py-2 font-semibold text-slate-700">E-mail</th>
                    <th className="px-3 py-2 font-semibold text-slate-700">Nome</th>
                    <th className="px-3 py-2 font-semibold text-slate-700 w-44">Perfil</th>
                    <th className="px-3 py-2 font-semibold text-slate-700 w-32 text-center">Situação</th>
                    <th className="px-3 py-2 font-semibold text-slate-700 w-32 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {loadingUsers ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                        Carregando lista de usuários...
                      </td>
                    </tr>
                  ) : filteredUsers.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                        Nenhum usuário encontrado.
                      </td>
                    </tr>
                  ) : (
                    filteredUsers.map((u) => {
                      const isSelf = normalizeEmail(u.email) === normalizedActor;
                      const isBusy = savingId === u.id;
                      const revokeCheck = canModifyOrRevokeUser({
                        actorEmail,
                        target: u,
                        allUsers: users,
                        intent: 'revoke',
                      });
                      const deactivateCheck = canModifyOrRevokeUser({
                        actorEmail,
                        target: u,
                        allUsers: users,
                        intent: 'deactivate',
                      });
                      const disableEdit = isSelf || isBusy;

                      return (
                        <tr key={u.id} className="hover:bg-slate-50/80">
                          <td className="px-3 py-2.5 font-medium text-slate-900">
                            <div className="flex items-center gap-2">
                              <span className="truncate">{u.email}</span>
                              {isSelf && (
                                <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-blue-50 text-blue-800 border border-blue-200 rounded shrink-0">
                                  Você
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-slate-600">
                            {u.displayName || '—'}
                          </td>
                          <td className="px-3 py-2.5">
                            <select
                              value={u.role}
                              disabled={disableEdit}
                              title={isSelf ? 'Você não pode alterar seu próprio perfil' : 'Alterar perfil'}
                              onChange={(e) => void handleChangeRole(u, e.target.value as UserRole)}
                              className="w-full h-7 px-2 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:border-[#0d2137] disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed cursor-pointer"
                            >
                              {(['admin', 'planner', 'viewer'] as UserRole[]).map((role) => (
                                <option key={role} value={role}>
                                  {ROLE_LABELS[role]}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-3 py-2.5 text-center">
                            <button
                              type="button"
                              disabled={isBusy || (u.active && !deactivateCheck.allowed)}
                              title={
                                isSelf
                                  ? 'Você não pode desativar seu próprio acesso'
                                  : u.active && !deactivateCheck.allowed
                                    ? deactivateCheck.reason
                                    : u.active
                                      ? 'Clique para desativar'
                                      : 'Clique para reativar'
                              }
                              onClick={() => void handleToggleActive(u)}
                              className={`inline-flex items-center justify-center px-2.5 py-1 text-[11px] font-semibold rounded border transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                                u.active
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                                  : 'bg-slate-100 text-slate-600 border-slate-300 hover:bg-slate-200'
                              }`}
                            >
                              {u.active ? 'Ativo' : 'Inativo'}
                            </button>
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <button
                              type="button"
                              disabled={isBusy || !revokeCheck.allowed}
                              title={revokeCheck.allowed ? 'Revogar acesso' : revokeCheck.reason}
                              onClick={() => setPendingRevoke(u)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50 rounded transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Revogar
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="flex-1 flex flex-col min-h-0 p-5 gap-3 overflow-hidden">
            {/* Audit Filters */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  placeholder="Buscar por usuário, registro ou resumo..."
                  className="w-full h-8 pl-8 pr-3 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:border-[#0d2137]"
                />
              </div>
              <select
                value={auditActionFilter}
                onChange={(e) => setAuditActionFilter(e.target.value as AuditActionType | '')}
                className="h-8 px-2.5 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:border-[#0d2137] cursor-pointer"
              >
                <option value="">Todas as operações</option>
                {(Object.keys(AUDIT_ACTION_LABELS) as AuditActionType[]).map((key) => (
                  <option key={key} value={key}>
                    {AUDIT_ACTION_LABELS[key]}
                  </option>
                ))}
              </select>
              <span className="text-[11px] text-slate-500 tabular-nums">
                {filteredAuditLogs.length} registro(s)
              </span>
            </div>

            {/* Audit Table */}
            <div className="flex-1 overflow-auto border border-slate-200 rounded-md">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 z-10">
                  <tr>
                    <th className="px-3 py-2 font-semibold text-slate-700 whitespace-nowrap">Data / Hora</th>
                    <th className="px-3 py-2 font-semibold text-slate-700">Usuário</th>
                    <th className="px-3 py-2 font-semibold text-slate-700 whitespace-nowrap">Operação</th>
                    <th className="px-3 py-2 font-semibold text-slate-700">Registro</th>
                    <th className="px-3 py-2 font-semibold text-slate-700">Anterior</th>
                    <th className="px-3 py-2 font-semibold text-slate-700">Novo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {loadingAudit ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                        Carregando histórico de alterações...
                      </td>
                    </tr>
                  ) : filteredAuditLogs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                        Nenhuma alteração registrada ainda.
                      </td>
                    </tr>
                  ) : (
                    filteredAuditLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50/80 align-top">
                        <td className="px-3 py-2 font-mono text-[11px] text-slate-600 whitespace-nowrap tabular-nums">
                          {formatDateTimePtBr(log.createdAtMs)}
                        </td>
                        <td className="px-3 py-2 text-slate-800 whitespace-nowrap">
                          {log.actorEmail}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap font-medium text-[#0d2137]">
                          {AUDIT_ACTION_LABELS[log.action] ?? log.action}
                        </td>
                        <td className="px-3 py-2 text-slate-700 max-w-[240px]">
                          <div className="font-medium truncate">{log.targetLabel || '—'}</div>
                          {log.summary && (
                            <div className="text-[11px] text-slate-500 truncate">{log.summary}</div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-slate-500 font-mono text-[11px] max-w-[180px] truncate" title={log.previousValue}>
                          {log.previousValue || '—'}
                        </td>
                        <td className="px-3 py-2 text-slate-900 font-mono text-[11px] max-w-[180px] truncate" title={log.newValue}>
                          {log.newValue || '—'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Revoke confirmation dialog */}
      {pendingRevoke && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirmar revogação de acesso"
        >
          <div className="w-full max-w-sm bg-white border border-slate-300 rounded-md shadow-xl p-5">
            <h3 className="text-sm font-semibold text-slate-900 font-display">
              Revogar acesso?
            </h3>
            <p className="mt-2 text-xs text-slate-600 leading-relaxed">
              Deseja revogar permanentemente o acesso de{' '}
              <strong className="text-slate-900">{pendingRevoke.email}</strong>? Caso o usuário esteja com o painel aberto, o acesso será encerrado imediatamente.
            </p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingRevoke(null)}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={savingId === pendingRevoke.id}
                onClick={() => void handleConfirmRevoke()}
                className="px-3.5 py-1.5 text-xs font-medium text-white bg-rose-700 hover:bg-rose-800 disabled:opacity-60 rounded transition-colors cursor-pointer"
              >
                Confirmar revogação
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
