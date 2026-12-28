import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  canModifyOrRevokeUser,
  emailToDocId,
  filterAuthorizedUsers,
  getRolePermissions,
  isBootstrapAdminEmail,
  isValidEmailAddress,
  normalizeEmail,
} from './accessControlLogic';
import type { AuthorizedUserRecord } from '../types/access';

describe('accessControlLogic', () => {
  it('normalizes and validates email addresses including corporate emails', () => {
    assert.equal(normalizeEmail('  User.Name@Company.COM  '), 'user.name@company.com');
    assert.equal(isValidEmailAddress('viniicius.fernandes123@gmail.com'), true);
    assert.equal(isValidEmailAddress('victorfernando.carvalhosilva@corteva.com'), true);
    assert.equal(isBootstrapAdminEmail('viniicius.fernandes123@gmail.com'), true);
    assert.equal(isBootstrapAdminEmail('VictorFernando.CarvalhoSilva@Corteva.com '), true);
    assert.equal(isBootstrapAdminEmail('outro@corteva.com'), false);
    assert.equal(
      emailToDocId('victorfernando.carvalhosilva@corteva.com'),
      'victorfernando_dcarvalhosilva_acorteva_dcom',
    );
    assert.equal(isValidEmailAddress('invalido'), false);
    assert.equal(isValidEmailAddress('a@b'), false);
    assert.equal(isValidEmailAddress(`${'a'.repeat(100)}@empresa.com`), false);
  });

  it('encodes emails deterministically without collisions and matching Firestore ID regex', () => {
    const a = emailToDocId('a.b@example.com');
    const b = emailToDocId('a_b@example.com');
    const c = emailToDocId('a_db@example.com');
    const d = emailToDocId('user+tag@my-company.com.br');

    assert.notEqual(a, b);
    assert.notEqual(a, c);
    assert.notEqual(b, c);
    for (const id of [a, b, c, d]) {
      assert.match(id, /^[a-zA-Z0-9_-]+$/);
      assert.ok(id.length >= 1 && id.length <= 128);
    }
    assert.equal(emailToDocId('USER@EXAMPLE.COM'), emailToDocId('user@example.com'));
  });

  it('enforces exact RBAC matrix for admin, planner, viewer, and inactive users', () => {
    const admin = getRolePermissions('admin', true);
    assert.equal(admin.canViewPlan, true);
    assert.equal(admin.canFilterAndSearch, true);
    assert.equal(admin.canExportExcel, true);
    assert.equal(admin.canCopy, true);
    assert.equal(admin.canEditCells, true);
    assert.equal(admin.canPasteOrModify, true);
    assert.equal(admin.canBulkEdit, true);
    assert.equal(admin.canCreateRows, true);
    assert.equal(admin.canDeleteRows, true);
    assert.equal(admin.canImportExcel, true);
    assert.equal(admin.canUpdateSapPi, true);
    assert.equal(admin.canUpdateSapPa, true);
    assert.equal(admin.canManageProducts, true);
    assert.equal(admin.canManageUsers, true);

    const planner = getRolePermissions('planner', true);
    assert.equal(planner.canViewPlan, true);
    assert.equal(planner.canEditCells, true);
    assert.equal(planner.canImportExcel, true);
    assert.equal(planner.canUpdateSapPi, true);
    assert.equal(planner.canUpdateSapPa, true);
    assert.equal(planner.canManageProducts, true);
    assert.equal(planner.canManageUsers, false);

    const viewer = getRolePermissions('viewer', true);
    assert.equal(viewer.canViewPlan, true);
    assert.equal(viewer.canFilterAndSearch, true);
    assert.equal(viewer.canExportExcel, true);
    assert.equal(viewer.canCopy, true);
    assert.equal(viewer.canEditCells, false);
    assert.equal(viewer.canPasteOrModify, false);
    assert.equal(viewer.canBulkEdit, false);
    assert.equal(viewer.canCreateRows, false);
    assert.equal(viewer.canDeleteRows, false);
    assert.equal(viewer.canImportExcel, false);
    assert.equal(viewer.canUpdateSapPi, false);
    assert.equal(viewer.canUpdateSapPa, false);
    assert.equal(viewer.canManageProducts, false);
    assert.equal(viewer.canManageUsers, false);

    const inactiveAdmin = getRolePermissions('admin', false);
    assert.equal(inactiveAdmin.canViewPlan, false);
    assert.equal(inactiveAdmin.canEditCells, false);
    assert.equal(inactiveAdmin.canManageUsers, false);
  });

  it('prevents self-modification and removing/deactivating the last active admin', () => {
    const soloAdmin = [{ email: 'admin@empresa.com', role: 'admin' as const, active: true }];
    assert.equal(
      canModifyOrRevokeUser({
        actorEmail: 'admin@empresa.com',
        target: soloAdmin[0],
        allUsers: soloAdmin,
        intent: 'revoke',
      }).allowed,
      false,
    );

    const twoUsers = [
      { email: 'admin1@empresa.com', role: 'admin' as const, active: true },
      { email: 'admin2@empresa.com', role: 'admin' as const, active: true },
    ];
    assert.equal(
      canModifyOrRevokeUser({
        actorEmail: 'admin1@empresa.com',
        target: twoUsers[1],
        allUsers: twoUsers,
        intent: 'change_role',
        nextRole: 'planner',
      }).allowed,
      true,
    );
    assert.equal(
      canModifyOrRevokeUser({
        actorEmail: 'admin1@empresa.com',
        target: twoUsers[0],
        allUsers: twoUsers,
        intent: 'deactivate',
      }).allowed,
      false,
    );
  });

  it('filters authorized users by email, name, or role label', () => {
    const list: AuthorizedUserRecord[] = [
      {
        id: '1',
        email: 'ana@empresa.com',
        role: 'admin',
        active: true,
        displayName: 'Ana Souza',
        createdByEmail: 'a@a.com',
        updatedByEmail: 'a@a.com',
        createdAtMs: 0,
        updatedAtMs: 0,
      },
      {
        id: '2',
        email: 'bruno@empresa.com',
        role: 'viewer',
        active: true,
        displayName: 'Bruno Lima',
        createdByEmail: 'a@a.com',
        updatedByEmail: 'a@a.com',
        createdAtMs: 0,
        updatedAtMs: 0,
      },
    ];
    assert.equal(filterAuthorizedUsers(list, 'bruno').length, 1);
    assert.equal(filterAuthorizedUsers(list, 'administrador').length, 1);
    assert.equal(filterAuthorizedUsers(list, '').length, 2);
  });
});
