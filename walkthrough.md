# Security Summary

Auditoria completa de código, lógica funcional, isolamento de acessos e dependências realizada nas Etapas 0 a 5 do sistema **ZiNC Decorações & Festas**. Todas as falhas funcionais e vulnerabilidades identificadas nos módulos compartilhados, servidor HTTP, interface web e aplicativo desktop foram corrigidas e cobertas por testes automatizados de regressão.

## Vulnerabilidades e Falhas Corrigidas

| Área | Problema Identificado | Correção Aplicada |
| :--- | :--- | :--- |
| **Autenticação e Troca Rápida (PDV)** | `POST /api/v1/auth/pin-switch` não incrementava tentativas inválidas nem aplicava bloqueio temporário por excesso de erros de PIN. | Integração com os parâmetros `auth.maxFailedAttempts`, `auth.lockoutMinutes` e `auth.sessionHours`, retornando HTTP 423 (`ACCOUNT_LOCKED`), registrando auditoria (`AUTH_PIN_SWITCH_LOCKED`) e zerando contadores no sucesso. |
| **Controle de Acesso em Anexos** | Leitura, download, gravação e exclusão de anexos não validavam permissões para todas as entidades permitidas (ex.: `company`, `budget`, `contract`, `cash_movement`, `asset`, `order`, `delivery`). | Validação centralizada via `ensureAttachmentPermission(actor, entityType, 'read' \| 'write')` cobrindo os 12 tipos de entidade suportados em listagem, conteúdo, upload e remoção. |
| **Anexos, Miniaturas e Headers** | Aceitação de miniaturas SVG (`data:image/svg+xml`), decodificação base64 permissiva, `Content-Disposition` sem sanitização e ausência de política de isolamento no endpoint `/content`. | Bloqueio de SVG em upload de logotipo/avatar/miniatura (`PNG/JPEG/WebP` apenas), validação estrita de caracteres base64, sanitização de nomes de arquivo e envio de `Content-Security-Policy: sandbox` no download. |
| **Escalonamento de Privilégios (RBAC)** | Usuários com permissão de gerenciamento sem perfil Proprietário podiam editar a própria função/desativação, conceder `admin:company_sensitive` ou atribuir permissões que não possuem; configurações aceitavam limites inválidos. | Bloqueio para não-Proprietários de alterar o próprio perfil/status/permissões ou conceder permissões superiores às próprias em `users/:id`, `users/:id/permissions` e `roles`; validação de limites em `PUT /api/v1/settings` (`maxFailedAttempts` 3–20, `lockoutMinutes` 1–240, `sessionHours` 1–72, `mail.configured` booleano). |
| **CORS e Cabeçalhos HTTP** | Política CORS aceitava origem `"null"` e qualquer subdomínio `.run.app`, além de faltar cabeçalhos de proteção no `onSend`. | Delegação CORS dinâmica comparando estritamente `APP_URL`, rede local ou o `Host` / `X-Forwarded-Host` da requisição, e adição de `X-Content-Type-Options: nosniff` e `Referrer-Policy: strict-origin-when-cross-origin`. |
| **Injeção de Fórmulas em CSV** | Exportação CSV de tabelas (`DataTable`) e utilitário compartilhado não neutralizavam células iniciadas por `=`, `+`, `-`, `@`, `\t` ou `\r`. | Exportação padronizada via `escapeCsvCellValue` / `generateCsvText`, prefixando `'` em fórmulas enquanto preserva números negativos legítimos. |
| **Proteção de Diagnóstico e Desktop** | Endpoint público de erro de cliente não possuía limite de taxa (`rate limit`), e a janela desktop não bloqueava abertura de novas janelas nem navegação para origens externas. | Rate limit por janela deslizante em `POST /api/v1/diagnostics/client-errors` (HTTP 429), validação de `requestId` e limite de `contextJson`; `setWindowOpenHandler(() => ({action: 'deny'}))` e filtro de origem em `will-navigate` no Electron. |
| **Bugs Funcionais de UI/API** | Enviar `null` para remover logotipo/foto mantinha o valor anterior (`??`); `UsersAndRolesPage` não atualizava cache de funcionários; seleção de contato principal em `CustomersPage` podia marcar dois índices; cliques acidentais de inativação sem confirmação; botão de preenchimento dev visível por sufixo amplo; e perda de esquema `https://` ao testar servidor remoto. | Correção explícita com `!== undefined` em `company` e `auth/profile`, invalidação de `staff-employees` e `admin-employees`, correção de índice único em `isPrimary`, busca por `/api/v1/customers/:id` em duplicidades fora do filtro, confirmação inline em 2 cliques para inativação, restrição do preenchimento dev apenas a ambiente local/dev-preview e preservação do esquema `https://`. |

## Avisos Transitivos de Dependência Documentados

Na auditoria de pacotes (`bun audit`), restam apenas **2 avisos transitivos de dependência de ferramenta de build/CLI** (`deepmerge-ts@7.1.5` e `effect@3.21.0`), puxados exclusivamente pelo carregador de configuração CLI do Prisma (`@prisma/config@6.19.3`, além de peer opcional não empacotado em `@hookform/resolvers`). Nenhuma dessas dependências é executada nas rotas HTTP em tempo de execução nem empacotada no frontend de produção.

---

## PoC Verification

Todos os controles de segurança e correções funcionais foram validados de forma automatizada e determinística após a última alteração:

1. **Verificação de Tipos (`npm run typecheck`):** Concluída com código de saída `0` em todos os workspaces (`@zinc/shared`, `@zinc/server`, `@zinc/web`, `@zinc/desktop`).
2. **Suíte de Testes Automatizados (`npm run test`):** **8 arquivos de teste aprovados (35 testes passando / 0 falhas):**
   - `packages/shared/src/__tests__/shared.test.ts` (12 testes): valida utilitários compartilhados, sanitização contra injeção de fórmulas em CSV e preservação de negativos.
   - `apps/server/src/__tests__/security-hardening.test.ts` (5 testes): comprova bloqueio de `data:image/svg+xml` e remoção `null` de logotipo/avatar, bloqueio por excesso de falhas de PIN no PDV (`423 ACCOUNT_LOCKED`), bloqueio cruzado de anexos entre módulos + sanitização de miniatura SVG + header `Content-Security-Policy: sandbox`, bloqueio de escalonamento de privilégios e limites de `settings` + rate limit `429` em diagnóstico.
   - Demais suítes das Etapas 1–5 (`health.test.ts`, `etapa3-auth-company.test.ts`, `etapa4-diagnostics.test.ts`, `etapa5-people-attachments.test.ts`, `design-system.test.ts`, `diagnostics-ui.test.tsx`): todas aprovadas integralmente.
3. **Verificação de Escopo Exclusivo (`npm run check:isolation`):** Aprovada sem qualquer referência a multiempresa ou buffet.
4. **Compilação de Produção (`npm run build`):** Bundles cliente (`dist/`) e servidor (`apps/server/dist/index.js`) gerados com sucesso.
