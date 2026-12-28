# Especificação de Segurança — Controle de Acesso e RBAC (`Plano PCP`)

## 1. Invariantes de Dados
1. **Identidade verificada**: Nenhuma leitura ou escrita ocorre sem autenticação Google com `request.auth.token.email_verified == true`.
2. **Acesso baseado em e-mail autorizado**: Somente usuários presentes em `/authorizedUsers/{emailDocId}` com `active == true` acessam o painel compartilhado (`admin`, `planner` ou `viewer`), além do administrador inicial protegido (`viniicius.fernandes123@gmail.com`) exclusivamente enquanto seu documento inicial não existir.
3. **Sem autopromoção ou autoalteração**: Nenhum usuário (nem mesmo um administrador) pode alterar, desativar ou excluir o próprio documento em `/authorizedUsers/{emailDocId}`. Isso impede também a remoção acidental do último administrador ativo.
4. **Isolamento de dados pessoais (PII)**: E-mails de outros colaboradores em `/authorizedUsers` nunca podem ser listados ou lidos por `planner`, `viewer` ou usuários não cadastrados. Apenas `admin` pode listar a coleção; usuários comuns só leem o próprio documento.
5. **Visualizador estritamente somente leitura**: Perfis `viewer` podem ler `workspacePlanRows`, `workspaceProducts`, `workspaceSapImports` e `workspaceSapPaImports`, mas toda criação, edição ou exclusão é rejeitada no Firestore.
6. **Auditoria imutável (append-only)**: `/auditLogs`, `/workspaceSapImports` e `/workspaceSapPaImports` proíbem `update` e `delete`. Na criação, `actorUid` e `actorEmail` devem corresponder estritamente ao token verificado.

## 2. Payloads Adversariais ("Dirty Dozen")
1. **Unauthenticated read** em `/workspacePlanRows` → `PERMISSION_DENIED`.
2. **Email spoofing** (`email` = admin, `email_verified: false`) → `PERMISSION_DENIED`.
3. **Unregistered user** tentando ler `/workspacePlanRows` ou `/authorizedUsers` → `PERMISSION_DENIED`.
4. **Inactive user** (`active: false`) tentando ler ou gravar `/workspacePlanRows` → `PERMISSION_DENIED`.
5. **Viewer write** tentando atualizar uma célula em `/workspacePlanRows/{id}` → `PERMISSION_DENIED`.
6. **Viewer delete** tentando excluir `/workspaceProducts/{id}` → `PERMISSION_DENIED`.
7. **Planner privilege escalation** tentando criar ou atualizar `/authorizedUsers/{id}` → `PERMISSION_DENIED`.
8. **Admin self-demotion/self-delete** tentando alterar `role` ou apagar o próprio documento em `/authorizedUsers/{self}` → `PERMISSION_DENIED`.
9. **Shadow field injection** enviando campo extra `isSuperAdmin: true` em `/authorizedUsers` ou `/workspacePlanRows` → `PERMISSION_DENIED`.
10. **ID poisoning** usando ID inválido (`../bad id` ou >128 chars) → `PERMISSION_DENIED`.
11. **Audit log spoofing** gravando `actorEmail` diferente de `request.auth.token.email` ou tentando editar/deletar `/auditLogs/{id}` → `PERMISSION_DENIED`.
12. **Timestamp tampering** enviando `createdAt`/`updatedAt` diferente de `request.time` → `PERMISSION_DENIED`.
