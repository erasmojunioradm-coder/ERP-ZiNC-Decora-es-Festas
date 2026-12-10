# ETAPA 1 — Fundação do projeto e instaladores

## O que foi entregue
1. **Monorepo pnpm & npm workspaces:** `packages/shared`, `apps/server`, `apps/web` e `apps/desktop`, com `tsconfig.base.json`, ESLint (`eslint.config.mjs`), Prettier (`.prettierrc`) e Vitest (`vitest.config.ts`).
2. **Núcleo `@zinc/shared` (consumido direto do código-fonte):**
   - `money.ts`: centavos inteiros, `formatBRL`, `parseBRLToCents`, `sumCents`, `allocateCents` (rateio exato pelo método do maior resto) e `splitInstallmentsCents`.
   - `document.ts`: validação e formatação oficial de CPF e CNPJ brasileiros.
   - `date.ts`: conversão UTC e formatação em `America/Sao_Paulo`.
   - `errors.ts`: `AppError`, `ErrorCode`, `ApiErrorResponse`, `SYSTEM_CONSTANTS` e `HealthResponse`.
3. **Servidor Fastify + Prisma SQLite (`apps/server`):**
   - Rotas `GET /health` e `GET /api/v1/system/status`.
   - Pasta de dados isolada configurável via `ZINC_DATA_DIR` (padrão `AppData\ZINC-Decoracoes` no Windows e `~/.local/share/ZINC-Decoracoes` no Linux) com subpastas `db/`, `attachments/`, `logs/`, `backups/`.
   - Porta configurável via `ZINC_PORT` (padrão `4320`).
   - SQLite com `PRAGMA journal_mode = WAL`, `schema.prisma` com `binaryTargets` (`native`, `windows`, `debian-openssl-3.0.x`) e migração inicial `0001_init`.
4. **Interface Web (`apps/web`):**
   - Tela inicial exibindo "Sistema funcionando — ZiNC Decorações & Festas", versão, status ao vivo do servidor, esquema do banco, seletor de modo e testador interativo do núcleo `@zinc/shared`.
   - Fontes empacotadas offline (`@fontsource/plus-jakarta-sans` e `@fontsource/jetbrains-mono`), sem CDN.
5. **Aplicativo Desktop (`apps/desktop`):**
   - Tela de primeira execução (`mode-chooser.html`) perguntando se o computador é **SERVIDOR** ou **CLIENTE**, com teste de conexão por `IP:porta`, persistência em `desktop-config.json` e opção de trocar o modo depois.
   - Configuração `electron-builder.yml` para `.exe` (NSIS, `installer.nsh` com consentimento de firewall) e `.deb`, com motor do Prisma fora do `app.asar`.
6. **GitHub Actions:**
   - `.github/workflows/ci.yml`: instalação, `prisma generate`, `typecheck`, `test`, `check:isolation`, resumo para IA (`GITHUB_STEP_SUMMARY`) e artefatos de log.
   - `.github/workflows/build-installers.yml`: matriz `windows-latest` e `ubuntu-latest` gerando `.exe` e `.deb`.
