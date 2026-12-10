# ETAPA 4 — Diagnóstico de Erros com "Copiar para a IA"

## Resumo Técnico
- **Catálogo de Códigos e Sanitização (`packages/shared`):**
  - `ERROR_CATALOG` (`packages/shared/src/errors.ts`) centralizando códigos HTTP, títulos e orientações amigáveis para erros de autenticação, permissão, validação, conflito, banco e conexão.
  - `sanitizeDiagnosticText`, `sanitizeDiagnosticData`, `sanitizeRequestBodyForDiagnostic` e `formatDiagnosticReportMarkdown` (`packages/shared/src/diagnostics.ts`) mascarando automaticamente CPF, CNPJ, e-mails, telefones, senhas/PINs, tokens `Bearer`/JWT, códigos `ZINC-XXXX-XXXX`, cookies, cabeçalhos de autorização, cartões e imagens base64, além de filtrar e truncar corpos de requisição.
  - Cabeçalho padrão do relatório Markdown: `"Corrija este erro no ERP ZINC Decoracoes. Altere só o necessário e me diga quais arquivos mudou."`.
- **Servidor, Banco e Logs (`apps/server`):**
  - Migração `0003_etapa4_diagnostics` adicionando a tabela `DiagnosticError` (com índices por `requestId`, `createdAt`, `resolved` e `source`) e a permissão `diagnostics:view` (`isAdminOnly: true`, atribuída ao Dono e Administrador).
  - Rastreamento automático de `X-Request-Id` em toda requisição e resposta HTTP, com tratador global retornando `{ error: { code, message, requestId } }`.
  - Logger NDJSON com rotação em `<dataDir>/logs/zinc-server.log` (limite de 2 MB por arquivo e rotação `.1` a `.5`) guardando pilha técnica e contexto ligados ao `requestId`.
  - Endpoints `/api/v1/diagnostics/*`:
    - `POST /api/v1/diagnostics/client-errors`: registra erros sanitizados do navegador ou Electron.
    - `GET /api/v1/diagnostics/errors/:id`: retorna pilha técnica do servidor e últimas linhas de log associadas ao `requestId` apenas para quem possui `diagnostics:view` (usuários sem permissão recebem `stackIncluded: false` e aviso explícito).
    - `GET /api/v1/diagnostics/errors`: lista os últimos 100 erros com filtros por origem, status de resolução, código e busca.
    - `PATCH /api/v1/diagnostics/errors/:id/resolve`: marca/desmarca erro como resolvido e grava auditoria.
    - `GET /api/v1/diagnostics/overview` e `GET /api/v1/diagnostics/logs/export`: relatório geral de saúde e exportação sanitizada `.jsonl`.
- **Frontend e Desktop (`apps/web` & `apps/desktop`):**
  - `ErrorBoundary` no nível da aplicação e por rota substituindo telas em branco pela tela amigável **"Algo deu errado"** com botões **Copiar erro para a IA**, **Ver detalhes**, **Tentar de novo** e **Voltar ao início**.
  - `CommunicationErrorBanner` separando visualmente **Servidor inacessível** (problema de conexão/rede local) de falhas inesperadas da API, ambos com **Copiar erro para a IA**.
  - Registro circular em memória dos últimos 50 eventos (`diagnostics-store.ts`), captura global (`window.error` e `unhandledrejection`) e integração com Electron (`zinc-desktop.log` rotativo, `uncaughtException`, `unhandledRejection`, `render-process-gone`, `did-fail-load` e ponte IPC).
  - Tela **Administração -> Diagnóstico** (`SystemConfigPage.tsx`) com lista dos últimos 100 erros, filtros, detalhamento, marcar como resolvido, **Copiar relatório geral**, **Exportar logs**, **Simular erro de tela (teste)** e linha do tempo da sessão atual.
