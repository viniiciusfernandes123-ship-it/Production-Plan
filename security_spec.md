# Security Specification — Plano PCP (`planRows`)

## 1. Data Invariants

1. **Owner Isolation**: Every document lives at `/users/{userId}/planRows/{rowId}` where `userId == request.auth.uid` and `request.auth.token.email_verified == true`. No user can read, list, create, update, or delete another user's plan rows.
2. **Identity Integrity**: `incoming().ownerId == request.auth.uid` on `create`, and `incoming().ownerId == existing().ownerId` (immutable) on `update`.
3. **Path Variable Hardening**: Single-document operations (`get`, `create`, `update`, `delete`) validate `isValidId(userId)` and `isValidId(rowId)` matching `^[a-zA-Z0-9_\-]+$` with max length 128.
4. **Strict Keys & No Shadow Fields**: On `create`, `data.keys().hasAll(...)` and `data.keys().hasOnly(...)` restrict documents to the exact 40 keys (4 metadata + 36 plan columns). On `update`, `affectedKeys().hasOnly(...)` allowlists only mutable plan fields, `rowOrder`, and `updatedAt`.
5. **Bounded String Sizes**: Every one of the 36 column fields is strictly typed as `string` and bounded by its blueprint `maxLength` (`32`, `64`, `80`, `120`, `160`, `240`, or `2000` characters).
6. **Temporal Integrity**: `createdAt == request.time` on `create` and immutable on `update`; `updatedAt == request.time` on `create` and `update`.
7. **Default Deny**: Top-level catch-all rule denies all reads and writes everywhere else (`match /{document=**} { allow read, write: if false; }`).
8. **Secure List Queries**: `allow list` validates `isVerifiedOwner(userId)` and `resource.data.ownerId == request.auth.uid`.

## 2. The "Dirty Dozen" Payloads

All 12 payloads below MUST be rejected (`PERMISSION_DENIED`):

1. **Unauthenticated read/write**: `{ auth: null }` reading `/users/alice/planRows`.
2. **Unverified email write**: `{ auth: { uid: 'alice', token: { email_verified: false } } }` creating a row.
3. **Cross-tenant read**: `bob` reading `/users/alice/planRows/row-1`.
4. **Cross-tenant list**: `bob` listing `/users/alice/planRows`.
5. **Owner spoofing on create**: `alice` creating `/users/alice/planRows/row-1` with `{ ownerId: 'bob', ... }`.
6. **Owner mutation on update**: `alice` updating `ownerId` from `'alice'` to `'bob'`.
7. **Shadow field injection on create**: `alice` adding `{ isAdmin: true }` or `{ extraField: 'x' }`.
8. **ID poisoning**: `alice` creating `/users/alice/planRows/bad$id/with..chars` or an ID longer than 128 chars.
9. **Oversized string (value poisoning)**: `alice` setting `comentariosPi` to 2001 characters or `ordemPi` to 121 characters.
10. **Invalid type coercion**: `alice` setting `ordemPi: 45123` (number instead of string) or `rowOrder: -1`.
11. **Client-forged timestamp**: `alice` creating or updating with `createdAt: '2020-01-01T00:00:00Z'` instead of `request.time`.
12. **Immortal field mutation**: `alice` altering `createdAt` during an `update`.
