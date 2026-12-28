import {
  BOOTSTRAP_ADMIN_EMAILS,
  ROLE_LABELS,
  type AuthorizedUserRecord,
  type RolePermissions,
  type UserRole,
} from '../types/access';

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isBootstrapAdminEmail(email: string): boolean {
  const normalized = normalizeEmail(email);
  return (BOOTSTRAP_ADMIN_EMAILS as readonly string[]).includes(normalized);
}

/**
 * Codificação bijetora (sem colisões) e compatível com `^[a-zA-Z0-9_\-]+$`
 * usada como ID de documento em `/authorizedUsers/{emailDocId}`.
 * Deve permanecer 100% sincronizada com `emailDocId()` em `firestore.rules`.
 */
export function emailToDocId(email: string): string {
  return normalizeEmail(email)
    .replaceAll('_', '_u')
    .replaceAll('%', '_x')
    .replaceAll('.', '_d')
    .replaceAll('@', '_a')
    .replaceAll('+', '_p')
    .replaceAll('-', '_m');
}

export function isValidEmailAddress(email: string): boolean {
  const normalized = normalizeEmail(email);
  if (normalized.length < 5 || normalized.length > 100) return false;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) return false;
  const encoded = emailToDocId(normalized);
  return encoded.length >= 1 && encoded.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(encoded);
}

export function formatRoleLabel(role: UserRole): string {
  return ROLE_LABELS[role] ?? ROLE_LABELS.viewer;
}

export function getRolePermissions(
  role: UserRole | null,
  active: boolean,
): RolePermissions {
  if (!role || !active) {
    return {
      canViewPlan: false,
      canFilterAndSearch: false,
      canExportExcel: false,
      canCopy: false,
      canEditCells: false,
      canPasteOrModify: false,
      canBulkEdit: false,
      canCreateRows: false,
      canDeleteRows: false,
      canImportExcel: false,
      canUpdateSapPi: false,
      canUpdateSapPa: false,
      canManageProducts: false,
      canManageUsers: false,
    };
  }

  if (role === 'admin') {
    return {
      canViewPlan: true,
      canFilterAndSearch: true,
      canExportExcel: true,
      canCopy: true,
      canEditCells: true,
      canPasteOrModify: true,
      canBulkEdit: true,
      canCreateRows: true,
      canDeleteRows: true,
      canImportExcel: true,
      canUpdateSapPi: true,
      canUpdateSapPa: true,
      canManageProducts: true,
      canManageUsers: true,
    };
  }

  if (role === 'planner') {
    return {
      canViewPlan: true,
      canFilterAndSearch: true,
      canExportExcel: true,
      canCopy: true,
      canEditCells: true,
      canPasteOrModify: true,
      canBulkEdit: true,
      canCreateRows: true,
      canDeleteRows: true,
      canImportExcel: true,
      canUpdateSapPi: true,
      canUpdateSapPa: true,
      canManageProducts: true,
      canManageUsers: false,
    };
  }

  // viewer
  return {
    canViewPlan: true,
    canFilterAndSearch: true,
    canExportExcel: true,
    canCopy: true,
    canEditCells: false,
    canPasteOrModify: false,
    canBulkEdit: false,
    canCreateRows: false,
    canDeleteRows: false,
    canImportExcel: false,
    canUpdateSapPi: false,
    canUpdateSapPa: false,
    canManageProducts: false,
    canManageUsers: false,
  };
}

export function isRoleValid(value: unknown): value is UserRole {
  return value === 'admin' || value === 'planner' || value === 'viewer';
}

export interface UserMutationCheckResult {
  allowed: boolean;
  reason?: string;
}

/**
 * Garante as duas invariantes de proteção administrativa:
 * 1. Um usuário nunca pode alterar, desativar ou revogar o próprio acesso.
 * 2. O último administrador ativo nunca pode ser removido, rebaixado ou desativado.
 */
export function canModifyOrRevokeUser(params: {
  actorEmail: string;
  target: Pick<AuthorizedUserRecord, 'email' | 'role' | 'active'>;
  allUsers: Pick<AuthorizedUserRecord, 'email' | 'role' | 'active'>[];
  intent: 'change_role' | 'deactivate' | 'revoke';
  nextRole?: UserRole;
}): UserMutationCheckResult {
  const actor = normalizeEmail(params.actorEmail);
  const targetEmail = normalizeEmail(params.target.email);

  if (actor === targetEmail) {
    return {
      allowed: false,
      reason: 'Você não pode alterar, desativar ou revogar o seu próprio acesso.',
    };
  }

  const activeAdmins = params.allUsers.filter((u) => u.active && u.role === 'admin');
  const isTargetActiveAdmin = params.target.active && params.target.role === 'admin';
  const removesAdminPrivilege =
    params.intent === 'revoke' ||
    params.intent === 'deactivate' ||
    (params.intent === 'change_role' && params.nextRole !== 'admin');

  if (isTargetActiveAdmin && removesAdminPrivilege && activeAdmins.length <= 1) {
    return {
      allowed: false,
      reason: 'Não é possível remover ou desativar o último administrador ativo do aplicativo.',
    };
  }

  return { allowed: true };
}

export function filterAuthorizedUsers(
  users: AuthorizedUserRecord[],
  query: string,
): AuthorizedUserRecord[] {
  const q = query.trim().toLowerCase();
  if (!q) return users;
  return users.filter(
    (u) =>
      u.email.toLowerCase().includes(q) ||
      u.displayName.toLowerCase().includes(q) ||
      formatRoleLabel(u.role).toLowerCase().includes(q),
  );
}
