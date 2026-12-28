export type UserRole = 'admin' | 'planner' | 'viewer';

export type AccessStatus =
  | 'loading'
  | 'unauthenticated'
  | 'unverified'
  | 'unauthorized'
  | 'inactive'
  | 'authorized';

export interface AuthorizedUserRecord {
  id: string;
  email: string;
  role: UserRole;
  active: boolean;
  displayName: string;
  createdByEmail: string;
  updatedByEmail: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export type AuditActionType =
  | 'cell_edit'
  | 'batch_edit'
  | 'row_create'
  | 'row_duplicate'
  | 'row_delete'
  | 'mixed_order_create'
  | 'excel_import'
  | 'sap_pi_import'
  | 'sap_pa_import'
  | 'product_create'
  | 'product_update'
  | 'product_delete'
  | 'user_create'
  | 'user_update'
  | 'user_revoke'
  | 'migration';

export type AuditTargetType =
  | 'plan_row'
  | 'product'
  | 'sap_pi'
  | 'sap_pa'
  | 'excel'
  | 'user'
  | 'workspace';

export interface AuditLogEntry {
  id: string;
  actorUid: string;
  actorEmail: string;
  action: AuditActionType;
  targetType: AuditTargetType;
  targetId: string;
  targetLabel: string;
  summary: string;
  previousValue: string;
  newValue: string;
  createdAtMs: number;
}

export interface RolePermissions {
  canViewPlan: boolean;
  canFilterAndSearch: boolean;
  canExportExcel: boolean;
  canCopy: boolean;
  canEditCells: boolean;
  canPasteOrModify: boolean;
  canBulkEdit: boolean;
  canCreateRows: boolean;
  canDeleteRows: boolean;
  canImportExcel: boolean;
  canUpdateSapPi: boolean;
  canUpdateSapPa: boolean;
  canManageProducts: boolean;
  canManageUsers: boolean;
}

export const BOOTSTRAP_ADMIN_EMAIL = 'viniicius.fernandes123@gmail.com';
export const BOOTSTRAP_ADMIN_EMAILS = [
  'viniicius.fernandes123@gmail.com',
  'victorfernando.carvalhosilva@corteva.com',
] as const;
export const WORKSPACE_ID = 'main';

export const PERMISSION_DENIED_MESSAGE =
  'Você não possui permissão para realizar esta operação.';

export const UNAUTHORIZED_ACCESS_MESSAGE =
  'Seu e-mail não possui autorização para acessar este aplicativo. Entre em contato com o administrador.';

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Administrador',
  planner: 'Planejador',
  viewer: 'Visualizador',
};

export const AUDIT_ACTION_LABELS: Record<AuditActionType, string> = {
  cell_edit: 'Edição de célula',
  batch_edit: 'Edição em massa',
  row_create: 'Inclusão de linha',
  row_duplicate: 'Duplicação de linha',
  row_delete: 'Exclusão de linha',
  mixed_order_create: 'Ordem mista',
  excel_import: 'Importação Excel',
  sap_pi_import: 'Atualização SAP PI',
  sap_pa_import: 'Atualização SAP PA',
  product_create: 'Cadastro de produto',
  product_update: 'Edição de produto',
  product_delete: 'Exclusão de produto',
  user_create: 'Inclusão de usuário',
  user_update: 'Alteração de permissão',
  user_revoke: 'Revogação de acesso',
  migration: 'Migração de dados',
};
