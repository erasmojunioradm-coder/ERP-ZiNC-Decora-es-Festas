# Endurecimento de Segurança, Concorrência, Banco de Dados e Desktop

**Data de conclusão:** 2026-12-17  
**Referência da auditoria:** [`REVISAO-INTERNA.md`](../../REVISAO-INTERNA.md) (`ALT-01..12`, `MED-01..11`, `BAI-01..06`)

## O que foi entregue

### 1. Concorrência, Atomicidade e Integridade Financeira/Estoque (Servidor)
- **Serialização de escritas críticas no SQLite (`apps/server/src/security/tx-lock.ts`):** Criação do helper `runSerializedWriteTx(prisma, fn)` com fila assíncrona exclusiva em processo + retry curto para `SQLITE_BUSY`, garantindo exclusão mútua real nas transações com leitura prévia de disponibilidade (`RentalUnitAllocation`), abertura/fechamento de caixa PDV (`PosCashSession`), emissão fiscal sequencial e movimentações financeiras.
- **Pagamentos & Fiscal (`apps/server/src/routes/payments-fiscal.ts`):**
  - `POST /payments/pix-charges/:id/confirm` e `/cancel` passam a reivindicar a cobrança dentro da transação com `updateMany({where: {id, status: 'PENDING'}})` e atualização incremental de saldo (`balanceCents: {increment}`).
  - `POST /payments/card-transactions/reconcile` reivindica atomicamente os logs `PENDING` com `updateMany` e verifica `count === ids.length` antes de gerar despesa MDR.
  - `POST /fiscal/documents` restringe emissão avulsa (sem `posSaleId`) a `payments:manage`, valida ausência prévia de documento ativo para o mesmo `posSaleId` e incrementa o próximo número fiscal via `{increment: 1}` atômico.
- **Orçamentos, Contratos, Locações, Financeiro, Compras, Encomendas e PDV:**
  - `quotes.ts`: `/convert-to-rental` reivindica atomicamente via `updateMany({where: {id, status: {notIn: ['CONVERTED', 'LOST']}}})`, aplica decremento atômico `{gte: qty}` de estoque e revalida `customerId` ativo em `PUT /quotes/:id`.
  - `contracts.ts`: guardas condicionais `updateMany` por status em `PATCH`, `send-for-signature`, `sign-in-person`, `upload-physical`, `addenda`, `complete` e `cancel`; validação estrita de protocolo (`http:`/`https:`) e origem permitida em `baseWebUrl`; baixa atômica de produtos sem truncar negativo em `0`.
  - `rentals.ts`: checagem de disponibilidade e alocação via `runSerializedWriteTx`, guardas condicionais `updateMany` em `decide-charge`, `close` e `cancel`, e acumuladores via `{increment}`.
  - `finance.ts`, `custom-orders.ts`, `purchases.ts` e `pos.ts`: baixas e estornos financeiros condicionais (`paidCents`, `reversedAt: null`, `creditBalanceCents: {gte}`), idempotência `clientRequestId` em `POST /pos/settle-custom-order`, abertura/movimentação/fechamento atômico de `PosCashSession` (impedindo gaveta negativa em sangria), schema tipado estrito em `suspendCartSchema` (sem `z.unknown()`) e incremento atômico em `rental-finance-helper.ts`.

### 2. Autenticação, RBAC, Sessões e Auditoria
- **Supervisão PDV (`apps/server/src/routes/pos.ts`):** `supervisorAuthSchema` e `verifySupervisorSchema` exigem `email` obrigatório e validam `action` por enum Zod, eliminando varredura global de PIN e garantindo incremento atômico de tentativas falhas e bloqueio no banco (`pinFailedCount` / `pinLockedUntil`). Front-end atualizado em `PosManagerOverrideModal.tsx` e `CaixaPdvPage.tsx`.
- **RBAC estrito em rotas sensíveis:**
  - `inventory.ts`: rotas de escrita (`POST /movements`, `POST /sessions`, contagem, importação e envio) passaram a exigir permissão de escrita adequada (`inventory:adjust` / `inventory:count`) em vez de `inventory:view`.
  - `rentals.ts` & `quotes.ts`: envio explícito de `unitPriceCents` abaixo do preço oficial do catálogo passa a exigir permissão de desconto/aprovação (`pos:discount`, `quotes:approve` ou `approvals:manage`); aprovação de orçamento em `/quotes/:id/status` exige `quotes:approve` / `approvals:manage`; `GET /rentals/operational-summary` passa a verificar permissão modular e filtrar os blocos retornados conforme as permissões do ator.
- **Auditoria e sigilo (`catalog-kits-services.ts`, `audit.ts`, `diagnostics.ts`):** inclusos registros `writeAuditLog` na duplicação e inativação de serviços/kits; cabeçalhos `Content-Disposition` padronizados com `sanitizeFilenameForHeader`.

### 3. Estabilidade, Proteção contra DoS e Higiene Web/Desktop
- **Catálogo, Estoque e Patrimônio (`catalog-products.ts`, `ProductsCatalogPage.tsx`, `fixed-assets.ts`):** `PUT /catalog/products/:id` valida duplicidade de SKU nas variações antes de substituí-las e preserva `currentStockQty` cadastral (ajustes apenas via módulo auditado de Estoque); aprovações de inventário de estoque e patrimônio usam `updateMany` condicional e `runSerializedWriteTx`.
- **Limites contra payloads gigantes, Zip-Bomb e ReDoS:**
  - Constantes globais centralizadas em `SYSTEM_CONSTANTS` (`packages/shared/src/errors.ts`: `MAX_MONEY_CENTS`, `MAX_QTY`, `MAX_ITEMS_ARRAY`, `MAX_UPLOAD_BASE64_LENGTH`, `MAX_TEXT_IMPORT_BYTES`, `MAX_IMPORT_ROWS`, `MAX_NFE_XML_BYTES`, `MAX_XLSX_UNCOMPRESSED_BYTES`).
  - `decodePngForPdf` (`rental-availability.ts`) limita saída de `zlib.inflateSync` (`maxOutputLength`); `parseXlsxBytes` (`people.ts`) filtra e limita descompressão total do ZIP contra zip-bomb (10 MB / 10.000 linhas); `parseNfeXml` (`inventory.ts`) limita tamanho máximo do XML (2 MB) e quantidade de itens `<det>`; uploads base64 (`contracts.ts`, `attachments.ts`) validam o teto diretamente no Zod.
  - Consultas `findMany` em módulos de listagem/exportação receberam limites `take` explícitos.
- **Privacidade no PDV Web e Assets Desktop:**
  - `AuthContext.tsx` limpa `zinc-pos-draft-v1` do `localStorage` ao efetuar logout ou alternar usuário autenticado; `AppShell.tsx` mantém cabeçalho, busca rápida (`Ctrl+K`) e área útil travados em viewport com rolagem interna discreta.
  - Ícones definitivos provisórios `apps/desktop/build/icon.png` (512x512) e `apps/desktop/build/icon.ico` (multi-resolução 16–256px) gerados para o empacotamento `electron-builder.yml`.

### 4. Testes Automatizados Adicionados
- `apps/server/src/__tests__/revisao-interna-hardening.test.ts`: cobre concorrência simultânea (`Promise.all` em Pix, MDR, NFC-e sequencial, locação de peça única, conversão orçamento->locação, inventários estoque/patrimônio, parcela financeira, encomenda idempotente no PDV, abertura/fechamento de caixa PDV, `PUT` produto), barreiras RBAC e rejeição de URLs `javascript:`/externas, base64 gigante, zip-bomb `.xlsx`, `zlib` bomb e XML NF-e acima do limite.
