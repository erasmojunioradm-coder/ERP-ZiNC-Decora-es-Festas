# Revisão Interna de Segurança, Concorrência e Integridade de Dados — ERP ZiNC Decorações & Festas

> **Status atual (2026-12-17 — Fechamento):** Todos os achados de severidade **Alta (`ALT-01..12`)**, **Média (`MED-01..11`)** e **Baixa (`BAI-01..05`)** listados nesta auditoria foram **RESOLVIDOS** e cobertos pela suíte de testes (`apps/server/src/__tests__/revisao-interna-hardening.test.ts`), mantendo as referências originais abaixo como histórico rastreável. O item informativo **`BAI-06`** (tráfego HTTP sem TLS na LAN local) permanece **MONITORADO** conforme política documentada em `SUPOSICOES.md` e `PENDENCIAS.md` (uso recomendado de VPN ou proxy reverso HTTPS).

---

## Resumo Executivo

| Severidade | Quantidade | Situação Atual | Foco Principal |
| --- | :---: | --- | --- |
| **Alta** | 12 | **12/12 Resolvidos** | Condições de corrida (TOCTOU) com duplicação financeira/estoque/contratos, falhas de RBAC em rotas de estoque/locações/fiscal, força bruta de PIN sem email na autorização de supervisor e falta de reserva atômica (`runSerializedWriteTx` + `updateMany` condicional) |
| **Média** | 11 | **11/11 Resolvidos** | Sobrescrita cega de saldos em edição/inventário, falta de travas de atomicidade em movimentações/fechamento de caixa, ausência de idempotência em recebimento de encomenda no PDV, descompressão `zlib`/`.xlsx`/XML/CSV com tetos e consultas `findMany` limitadas por `take` |
| **Baixa** | 6 | **5/6 Resolvidos · 1 Monitorado (`BAI-06`)** | Padronização de `.max()` via `SYSTEM_CONSTANTS`, validação de protocolo/origem em `baseWebUrl`, sanitização de `Content-Disposition`, limpeza de rascunho de PDV no logout/troca de operador, auditoria em serviços/kits e ícones em `apps/desktop/build/` |

### Pontos Positivos Já Confirmados na Auditoria
- **Sessão em memória no front-end (`apps/web/src/lib/api.ts:4-12`):** o `sessionToken` não é gravado em `localStorage` nem `sessionStorage`; o tráfego usa cookie `HttpOnly` + Bearer em memória.
- **Ausência de `dangerouslySetInnerHTML`, `innerHTML`, `eval` e `console.*` em `apps/web/src`:** a busca global no front-end não encontrou sumidouros diretos de XSS por HTML bruto ou logs de console expondo segredos.
- **Sanitização de diagnóstico (`apps/web/src/diagnostics/diagnostics-store.ts`, `apps/server/src/routes/diagnostics.ts`):** pilhas do servidor exigem `diagnostics:view`, payloads passam por `sanitizeDiagnosticData`/`sanitizeDiagnosticText` e o relatório público de erro omite stack traces para perfis comuns.
- **Assinatura pública remota (`apps/server/src/routes/contracts.ts:3431`):** já utiliza `updateMany` condicional com contagem para evitar reuso concorrente, servindo de padrão de referência para os demais fluxos.
- **Fórmula CSV (`packages/shared/src/people.ts:241-252`):** `escapeCsvCellValue` já neutraliza *Formula Injection* (`=`, `+`, `-`, `@`, `\t`, `\r`).

---

## Achados de Severidade ALTA

### [ALT-01] Confirmação e cancelamento de cobrança Pix vulneráveis a dupla execução (TOCTOU)
- **Arquivo:** `apps/server/src/routes/payments-fiscal.ts:964-1102` e `1114-1140`
- **Trecho verificado:**
  - Linhas `980-985`: valida `if (existing.status !== 'PENDING')` **fora** de `prisma.$transaction(...)`.
  - Linhas `996-1089`: cria `FinanceEntry`, `FinanceSettlement`, `FinanceCashMovement`, incrementa `FinanceAccount.balanceCents` e executa `tx.pixCharge.update({where: {id}, data: {status: 'PAID', ...}})` sem verificar condição no `where`.
- **Impacto:** Duas requisições simultâneas em `/api/v1/payments/pix-charges/:id/confirm` passam pela checagem inicial com `status === 'PENDING'`, gerando **dois lançamentos financeiros, duas movimentações de caixa e crédito duplicado** no saldo da conta.
- **Correção sugerida:** Iniciar a transição dentro da `$transaction` com `await tx.pixCharge.updateMany({where: {id, status: 'PENDING'}, data: {status: 'PAID', ...}})` (exigindo `count === 1` antes de criar os registros financeiros), aplicando o mesmo padrão condicional em `/cancel`.

### [ALT-02] Conciliação de cartões sem reivindicação atômica permite duplicação de despesa MDR
- **Arquivo:** `apps/server/src/routes/payments-fiscal.ts:1192-1315`
- **Trecho verificado:**
  - Linhas `1204-1206`: `prisma.cardTransactionFeeLog.findMany({where: {id: {in: data.ids}, reconciliationStatus: 'PENDING'}})` roda fora da transação.
  - Linhas `1223-1315`: lança despesa `PAYABLE` (`FINANCEIRO`), liquida e decrementa `FinanceAccount.balanceCents`, e por último atualiza `tx.cardTransactionFeeLog.updateMany({where: {id: {in: logs.map((l) => l.id)}}})` sem exigir `reconciliationStatus: 'PENDING'` nem checar `result.count === logs.length`.
- **Impacto:** Cliques duplos ou duas estações conciliando o mesmo lote geram **despesas MDR duplicadas e débito duplo** na conta bancária.
- **Correção sugerida:** Mover a leitura para dentro da `$transaction` e reivindicar atomicamente os logs com `updateMany({where: {id: {in: ids}, reconciliationStatus: 'PENDING'}, ...})`, abortando com `409 Conflict` caso `updated.count !== ids.length`.

### [ALT-03] Numeração fiscal e emissão por venda PDV sujeitas a corrida e duplicidade
- **Arquivo:** `apps/server/src/routes/payments-fiscal.ts:1412-1549`
- **Trecho verificado:**
  - Linha `1412`: rota `POST /api/v1/fiscal/documents` protegida apenas por `canIssueFiscalFromPos` (`pos:operate`), permitindo também emissão **avulsa** (`data.items` com preços/quantidades arbitrários sem `posSaleId`, linhas `1499-1512`).
  - Linhas `1526-1548`: lê `latestCfg.nfceNextNumber` (ou `nfeNextNumber`/`nfseNextNumber`) e grava `documentNumber + 1` via read-modify-write sem guarda nem incremento atômico, e não verifica se já existe documento fiscal ativo para o mesmo `posSaleId`.
- **Impacto:** (1) Concorrência entre dois caixas gera o mesmo `documentNumber` e falha de unicidade em `accessKey` ou quebra de sequência fiscal; (2) operador de balcão com apenas `pos:operate` consegue emitir notas avulsas arbitrárias sem passar por venda nem por `payments:manage`.
- **Correção sugerida:** Restringir emissão avulsa (sem `posSaleId`) a `payments:manage`; dentro da transação, usar `tx.fiscalConfig.update({data: {nfceNextNumber: {increment: 1}}})` (lendo o novo valor ou utilizando `DocumentSequence`) e validar ausência de documento não cancelado prévio para `posSaleId` quando aplicável.

### [ALT-04] Fluxos críticos de Contratos sem guarda condicional de status e baixa cega de estoque
- **Arquivo:** `apps/server/src/routes/contracts.ts:849-873`, `1937-2096`, `2186-2294`, `2297-2458`, `2461-2824`, `2827-2866`, `2869-3077`
- **Trecho verificado:**
  - `PATCH /:id` (`1947-2059`), `sign-in-person` (`2206-2245`), `upload-physical` (`2340-2402`), `addenda` (`2461+`), `complete` (`2829-2848`) e `cancel` (`2882-3040`) validam `existing.status` fora da `$transaction` (ou sem `updateMany` condicional) e depois executam `prisma.contract.update({where: {id}})` incondicional (ao contrário de `/public/contracts/:token/sign` na linha `3431`, que usa `updateMany` com `status: {in: [...]}`).
  - Na ativação do contrato (`activateContractTx`, linhas `851-861`), a baixa de produto usa `Math.max(0, prod.currentStockQty - it.quantity)` em vez de `updateMany({where: {id, currentStockQty: {gte: it.quantity}}})`.
- **Impacto:** Chamadas concorrentes em `sign-in-person` / `upload-physical` / `cancel` podem **ativar duas reservas, duplicar lançamentos financeiros ou estornar estoque duas vezes**; além disso, produtos podem ser consumidos além do estoque real ficando truncados silenciosamente em `0`.
- **Correção sugerida:** Adotar `tx.contract.updateMany({where: {id, status: ...}, ...})` checando `count === 1` em todos os endpoints mutáveis de contrato; em `activateContractTx`, substituir a baixa por decremento atômico com `currentStockQty: {gte: it.quantity}`.

### [ALT-05] Conversão de Orçamento em Locação sem trava de concorrência (dupla reserva e estoque zerado silenciosamente)
- **Arquivo:** `apps/server/src/routes/quotes.ts:1180-1199` e `1390-1485`
- **Trecho verificado:**
  - Linhas `1180-1199`: lê `quote` e checa `quote.status === 'CONVERTED'` **fora** da `$transaction`.
  - Linhas `1476-1485`: atualiza `tx.rentalQuote.update({where: {id: quote.id}, data: {status: 'CONVERTED', ...}})` incondicionalmente no fim da transação.
  - Linhas `1394-1398` e `1425-1429`: `const nextStock = Math.max(0, prod.currentStockQty - it.quantity)`.
- **Impacto:** Duas requisições simultâneas em `/api/v1/quotes/:id/convert-to-rental` convertem o mesmo orçamento em **duas `RentalOrder`s distintas**, duplicando títulos a receber, alocações de acervo e baixas de estoque (podendo mascarar estoque insuficiente em `0`).
- **Correção sugerida:** Reivindicar o orçamento no início da `$transaction` com `tx.rentalQuote.updateMany({where: {id, status: {notIn: ['CONVERTED', 'LOST']}}, data: {status: 'CONVERTED'}})` verificando `count === 1`; trocar a baixa de produto por `updateMany` atômico com `{gte: qtyOut}`.

### [ALT-06] Reserva concorrente de peças (`RentalUnitAllocation`) sem exclusão mútua no SQLite
- **Arquivo:** `apps/server/src/routes/rental-availability.ts`, `apps/server/src/routes/rentals.ts`, `apps/server/src/routes/quotes.ts`, `apps/server/src/routes/contracts.ts`, `apps/server/src/routes/pos.ts`, `apps/server/prisma/schema.prisma`
- **Trecho verificado:**
  - A disponibilidade em `checkAvailabilityAndResolveUnits` lê `RentalUnitAllocation` e resolve unidades livres em memória dentro de `prisma.$transaction(...)` (que por padrão no SQLite inicia em modo `DEFERRED`), sem restrição única no banco por unidade/janela nem lock de escrita imediato.
- **Impacto:** Duas reservas simultâneas para o mesmo período e modelo podem ler a mesma unidade como livre ao mesmo tempo e **alocar a mesma peça física em dois eventos diferentes** (*double booking*).
- **Correção sugerida:** Executar as transações de reserva/alocação com estratégia serializada (`BEGIN IMMEDIATE` via helper de lock transacional no SQLite ou fila por escrita crítica no servidor) antes de executar `checkAvailabilityAndResolveUnits`.

### [ALT-07] Usuários somente-leitura (`inventory:view`) conseguem alterar estoque e sessões de inventário
- **Arquivo:** `apps/server/src/routes/inventory.ts:696`, `1196`, `1323`, `1405`, `1476`
- **Trecho verificado:**
  - Linha `696`: `app.post('/api/v1/inventory/movements', {preHandler: canView}, ...)` — `canView` aceita `inventory:view`! Embora bloqueie `CRITICAL_MOVEMENT_TYPES` sem `inventory:adjust` (linhas `707-715`), permite que usuário apenas com `inventory:view` execute movimentações de entrada/saída/transferência não classificadas como críticas.
  - Linhas `1196`, `1323`, `1405`, `1476`: criação de sessão de inventário (`POST /sessions`), registro de contagem (`count`), importação (`import-counts`) e envio para aprovação (`submit`) usam `{preHandler: canView}`.
- **Impacto:** Quebra do princípio de menor privilégio: perfil com acesso apenas visual (`inventory:view`) altera saldos/localizações de estoque e cria/manipula sessões de inventário.
- **Correção sugerida:** Exigir permissão de escrita adequada (ex.: `inventory:adjust` ou `inventory:count`/`inventory:manage` conforme a matriz de permissões) em todas as rotas `POST` de movimentação e inventário.

### [ALT-08] Força bruta de PIN do supervisor quando `email` é omitido (bypass de bloqueio por usuário)
- **Arquivo:** `apps/server/src/routes/pos.ts:300-468` e `1213-1225`
- **Trecho verificado:**
  - Em `verifySupervisorCredential` (`pos.ts:420-466`), quando `authInput.email` é omitido (`normalizedEmail === null`), o código itera por **todos os usuários ativos** testando `verifySecret` sem incrementar `pinFailedCount` nem `failedLoginCount` e sem aplicar `pinLockedUntil`/`lockedUntil` em caso de falha!
  - Na rota `/api/v1/pos/verify-supervisor` (`pos.ts:1213`), `body.action` é lido por cast inseguro sem schema Zod (`request.body as {action?: ...}`), e apenas o limitador em memória por IP/sessão protege o loop.
- **Impacto:** (1) Um atacante com sessão de caixa válida (ou reiniciando o servidor/alternando sessões/IPs) pode testar múltiplos PINs contra todos os supervisores sem jamais acionar o bloqueio persistente no banco; (2) cada tentativa inválida executa múltiplas verificações `argon2id` de 64 MB em sequência (risco de CPU/memória DoS).
- **Correção sugerida:** Exigir `email` (ou `userId`) obrigatório no schema `supervisorAuthSchema` para evitar varredura global e garantir incremento atômico de `pinFailedCount`/`failedLoginCount` + bloqueio progressivo, além de incluir `action` no schema Zod.

### [ALT-09] Transições de Parcelas Financeiras e Encomendas no PDV sem idempotência nem travas condicionais
- **Arquivo:** `apps/server/src/routes/finance.ts:1341-1455`, `1481-1573`, `1596-1616`; `apps/server/src/routes/pos.ts:4122-4465`; `apps/server/src/routes/custom-orders.ts:1716-1848`
- **Trecho verificado:**
  - `POST /api/v1/finance/installments/:id/settle` (`finance.ts:1349-1427`): verifica `inst.status` em JS e grava `paidCents: inst.paidCents + principalCents` sem filtro `where: {id, paidCents: inst.paidCents, status: {notIn: ['PAID', 'CANCELLED']}}`.
  - `POST /api/v1/finance/settlements/:id/reverse` (`finance.ts:1507-1537`): valida `settlement.reversedAt` em JS e atualiza `FinanceSettlement` e `FinanceInstallment` sem `updateMany` condicional (`reversedAt: null`).
  - `POST /api/v1/finance/installments/:id/cancel` (`finance.ts:1598-1615`): executado fora de `$transaction` e sem `where: {paidCents: 0, status: {not: 'PAID'}}`.
  - `POST /api/v1/pos/settle-custom-order` (`pos.ts:4122-4465`): não aceita nem grava `clientRequestId` (apesar de `PosSale` ter `@unique` para `clientRequestId`), lê e subtrai `order.customer.creditBalanceCents - valeTrocaUsed` (`4195`) sem `{gte: valeTrocaUsed}`, e soma `paidCents` / `signalPaidCents` em JS sem guarda condicional (`custom-orders.ts:1728-1847` sofre do mesmo read-modify-write).
- **Impacto:** Duplo clique ou retentativa de rede gera **baixa duplicada, estorno duplicado, saldo negativo de vale-troca** ou pagamento excedendo o total da encomenda/parcela.
- **Correção sugerida:** Usar `updateMany` com guarda de estado/saldo anterior (`paidCents`, `reversedAt: null`, `creditBalanceCents: {gte: valeTrocaUsed}`), adicionar `clientRequestId` idempotente em `settle-custom-order` e envolver o cancelamento financeiro em `$transaction` condicional.

### [ALT-10] Bypass de controle de preço/desconto em Orçamentos e Locações via `unitPriceCents: 0` + permissão incorreta para aprovação
- **Arquivo:** `apps/server/src/routes/rentals.ts:1102-1182`, `apps/server/src/routes/quotes.ts:213-325` e `1003`
- **Trecho verificado:**
  - `rentals.ts:1102, 1129, 1155, 1182` (e equivalente em `quotes.ts` / `contracts.ts`): permite que qualquer usuário com `rentals:edit` ou `quotes:create` envie `unitPriceCents` explícito (inclusive `0`) sobrescrevendo o preço de tabela do catálogo sem disparar a exigência de permissão de desconto (`pos:discount` / `approvals:manage`), pois eventuais checagens olham apenas `discountCents > 0`.
  - `quotes.ts:1003`: `app.post('/api/v1/quotes/:id/status', {preHandler: canCreate}, ...)` permite que quem tem apenas `quotes:create` marque o orçamento como `APPROVED` sem exigir `quotes:approve` ou `approvals:manage`.
- **Impacto:** Operador comum de atendimento pode reduzir preços de itens para R$ 0,00 sem autorização gerencial e auto-aprovar orçamentos no fluxo comercial.
- **Correção sugerida:** Comparar `unitPriceCents` enviado com o preço oficial calculado do item e exigir `pos:discount`/`approvals:manage` (ou `quotes:approve`) sempre que houver redução de valor; na rota `/quotes/:id/status`, exigir `quotes:approve` quando `status === 'APPROVED'`.

### [ALT-11] Rota de resumo operacional de locações sem checagem de permissão de módulo
- **Arquivo:** `apps/server/src/routes/rentals.ts:217-250`
- **Trecho verificado:**
  - Linha `219`: `{preHandler: requireAuth(prisma)}` sem `requireAnyPermission(...)`.
  - Retorna pedidos de locação ativos (`customerName`, `customerPhone`, valores, devoluções), contratos em aberto e encomendas ativas para **qualquer usuário autenticado**, independentemente de ter acesso a locações, contratos ou vendas.
- **Impacto:** Exposição indevida de dados comerciais e PII de clientes (nomes, telefones, datas de eventos) a perfis restritos (ex.: funcionário de estoque/patrimônio).
- **Correção sugerida:** Proteger com `requireAnyPermission` adequado (ou filtrar estritamente os campos/cards retornados de acordo com as permissões efetivas do ator).

### [ALT-12] Abertura, movimentação (sangria) e fechamento de Caixa PDV sem travas atômicas
- **Arquivo:** `apps/server/src/routes/pos.ts:1314-1379`, `1402-1467`, `1550-1589` e `apps/server/prisma/schema.prisma:1711-1741`
- **Trecho verificado:**
  - `sessions/open` (`1314-1324`): checa `findFirst({where: {status: 'OPEN'}})` e depois cria `PosCashSession` sem índice único parcial no SQLite garantindo 1 caixa aberto (ou lock `BEGIN IMMEDIATE`).
  - `sessions/:id/movements` (`1402-1466`): lê `metrics.closingDiff.expectedCashCents` fora de lock exclusivo e grava `expectedCashCents: metrics.closingDiff.expectedCashCents + delta` sem guarda; sangrias concorrentes podem deixar a gaveta negativa.
  - `sessions/:id/close` (`1550-1589`): valida `metrics.session.status !== 'OPEN'` e faz `tx.posCashSession.update({where: {id}})` sem `where: {id, status: 'OPEN'}` condicional.
- **Impacto:** Duas sessões `OPEN` simultâneas no mesmo servidor, fechamento Z duplicado ou sangria excedendo o saldo real em espécie.
- **Correção sugerida:** Usar `updateMany` condicional com `status: 'OPEN'` no fechamento e movimentações, recalcular atomicamente o esperado e serializar a abertura com lock de escrita/`BEGIN IMMEDIATE` (ou constraint no SQLite).

---

## Achados de Severidade MÉDIA

### [MED-01] Sobrescrita destrutiva de variações e de `currentStockQty` na edição de Produto
- **Arquivo:** `apps/server/src/routes/catalog-products.ts:751-784`
- **Trecho verificado:**
  - Linhas `751-765`: deleta `productVariant.deleteMany({where: {productId: id}})` **antes** de validar conflitos de SKU nos novos `data.variants` (e sem filtrar `productId: {not: id}`, embora dentro de tx haja rollback em erro).
  - Linha `784`: sobrescreve diretamente `currentStockQty: data.currentStockQty` com o valor antigo do formulário sem trilha `StockMovement` e sem comparar com o saldo atual.
- **Impacto:** Se um caixa vender unidades do produto enquanto outro usuário edita nome/preço no catálogo, o `PUT` sobrescreve silenciosamente a baixa do PDV (*lost update*) e altera o saldo físico sem registro no kardex (`StockMovement`).
- **Correção sugerida:** Remover a edição direta de `currentStockQty` no `PUT` cadastral (exigindo rota auditada de ajuste no estoque) ou usar bloqueio otimista (`updatedAt`) registrando eventual diferença como `StockMovement`; validar conflitos de variação antes das deleções.

### [MED-02] Aprovação de inventário de estoque e de patrimônio sem trava de concorrência e sobrescrevendo saldo
- **Arquivo:** `apps/server/src/routes/inventory.ts:1507-1654` e `apps/server/src/routes/fixed-assets.ts:798-902`
- **Trecho verificado:**
  - `inventory.ts:1519-1639` e `fixed-assets.ts:810-887`: ambos verificam `session.status` em JS e executam `update` incondicional ao final após aplicar os ajustes em todos os itens.
  - `inventory.ts:1537-1542` e `1564-1569`: grava `currentStockQty: finalCount` absoluto mesmo se vendas tiverem ocorrido entre a contagem e a aprovação.
- **Impacto:** Duas requisições simultâneas de aprovação geram **movimentos duplicados no kardex / eventos duplicados em bens patrimoniais**; vendas realizadas durante o inventário podem ser perdidas na aprovação.
- **Correção sugerida:** Reivindicar a sessão no início da transação com `updateMany({where: {id, status: {notIn: ['APPROVED', 'CANCELLED']}}, data: {status: 'APPROVED', ...}})` exigindo `count === 1`.

### [MED-03] Devolução via QR no Caixa e decisão de cobranças/status de locação sem atomicidade
- **Arquivo:** `apps/server/src/routes/pos.ts:3839-4061` e `apps/server/src/routes/rentals.ts:850-942`, `1695-1807`, `1855-2134`, `2183-2334`, `2337-2414`, `2417-2552`
- **Trecho verificado:**
  - `pos.ts:4045-4061`: `extraChargesCents: order.extraChargesCents + extraTotalCents`, `depositDeductedCents: nextDeducted` via soma em JS e atualização sem reivindicar previamente `rentalUnitAllocation` com `updateMany({where: {id: alloc.id, status: {in: [...]}}})`.
  - `rentals.ts:2296-2303`: `depositDeductedCents: order.depositDeductedCents + deductedFromDeposit`, `extraChargesCents: order.extraChargesCents + effectiveAmount` sem `{increment}` nem `updateMany` na `RentalCharge` (`where: {id: charge.id, status: 'PENDING_APPROVAL'}`).
  - `rentals.ts:2369-2375` (`close`) e `2510-2522` (`cancel`) também não usam `updateMany` com guarda de status prévio.
- **Impacto:** Cliques concorrentes podem devolver a mesma alocação duas vezes, aprovar uma mesma cobrança em duplicidade ou encerrar/cancelar locação com estorno duplicado de produtos.
- **Correção sugerida:** Reivindicar `RentalUnitAllocation`, `RentalCharge` e `RentalOrder` via `updateMany` condicional no início da transação e usar `{increment}` para acumuladores monetários (`extraChargesCents`, `depositDeductedCents`).

### [MED-04] Recebimento/cancelamento de Compras e movimentações de Encomendas com read-modify-write
- **Arquivo:** `apps/server/src/routes/purchases.ts:419-821`, `975-996`; `apps/server/src/routes/custom-orders.ts:1382-1468`, `1598-1662`; `apps/server/src/routes/rental-finance-helper.ts:204-206`
- **Trecho verificado:**
  - `purchases.ts:441+` acumula `item.receivedQty + lineInput.qtyToReceive` em JS sem guarda `updateMany` por item/pedido; `purchases.ts:978-996` (`cancel`) executa fora de `$transaction` e sem checar `status` no `where`.
  - `custom-orders.ts:1613-1661` verifica `material.reversedAt` sem `updateMany({where: {id: material.id, reversedAt: null}})`, permitindo estorno duplo de insumo em concorrência; `move-stage` (`1465`) faz `update` sem guarda de estágio esperado.
  - `rental-finance-helper.ts:204-206`: atualiza conta com `balanceCents: account.balanceCents + delta` em vez de `{increment: delta}`.
- **Impacto:** Recebimento acima da quantidade pedida em corrida, cancelamento de pedido recebido concorrentemente, estorno duplo de insumo de encomenda e perda de atualização no saldo de conta financeira.
- **Correção sugerida:** Usar `{increment}` em `FinanceAccount.balanceCents` e `receivedQty`, e `updateMany` com guarda de estado/saldo em `PurchaseOrder`, `PurchaseOrderItem`, `CustomOrder` e `CustomOrderMaterial`.

### [MED-05] Descompressão PNG/XLSX e parsing CSV/XML sem tetos de tamanho/linhas (risco de OOM / DoS)
- **Arquivo:** `apps/server/src/routes/rental-availability.ts:656-657`; `packages/shared/src/people.ts:160-239`, `370-463`; `packages/shared/src/inventory.ts:551-622`; `apps/server/src/routes/finance.ts:211-213`, `1646-1657`; `apps/server/src/routes/inventory.ts:113-116`, `1428-1431`; `apps/server/src/routes/purchases.ts:154-156`, `288-355`
- **Trecho verificado:**
  - `rental-availability.ts:657`: `zlib.inflateSync(compressed)` sem `maxOutputLength` ao decodificar PNG para PDF.
  - `people.ts:371`: `unzipSync(bytes)` sem limite de bytes descomprimidos/entradas (risco de *Zip Bomb* em upload `.xlsx` malicioso).
  - `finance.ts:211-213`, `inventory.ts:113-116`, `purchases.ts:154-156`: schemas Zod de importação de títulos (`rawText`/`fileBase64`), contagens (`fileBase64`) e XML NF-e (`xmlContent`) não impõem `.max(...)` na entrada antes do parsing (`parseCsvText`, `parseXlsxBytes`, `parseNfeXml`).
- **Impacto:** Usuário autenticado (ou arquivo importado adulterado) pode enviar payload comprimido/texto gigante e esgotar memória ou travar o event loop do servidor Node.js.
- **Correção sugerida:** Definir `maxOutputLength` explícito em `zlib.inflateSync` (ex.: `width * height * 4 + height + 1024`), adicionar filtro/teto de tamanho descompactado em `unzipSync` (ex.: 10 MB no total e 10.000 linhas) e aplicar `.max(...)` estrito nos schemas Zod antes de decodificar Base64/XML/CSV.

### [MED-06] Upload de contrato físico decodifica Base64 antes de validar tamanho máximo
- **Arquivo:** `apps/server/src/routes/contracts.ts:215` e `2325-2332`
- **Trecho verificado:**
  - O schema `uploadPhysicalSchema` aceita `dataBase64` sem `.max(...)`; a checagem de 5 MB (`buf.length > 5 * 1024 * 1024`) acontece apenas **após** `Buffer.from(cleanBase64, 'base64')` na linha `2326` (mesmo padrão a vigiar quando o limite do Fastify `bodyLimit` estiver próximo de payloads grandes).
- **Impacto:** Alocação desnecessária de strings e buffers antes da rejeição por tamanho (além de `attachments.ts:57` que também valida `Buffer.from` antes de limitar a string base64 no Zod).
- **Correção sugerida:** Impor `.max(7_500_000)` diretamente no campo `dataBase64` dos schemas Zod de `contracts.ts` e `attachments.ts`.

### [MED-07] Consultas `findMany` sem paginação ou `take` máximo em múltiplos módulos
- **Arquivo:** `apps/server/src/routes/inventory.ts:292-324`, `1132`, `1664-1677`; `purchases.ts:371`; `fixed-assets.ts:266`, `369`, `526`; `rentals.ts:457-513`; `finance.ts:1902`, `1914`; `catalog-products.ts:410`, `435`; `catalog-rentals.ts:258`, `281`; `catalog-kits-services.ts:259`, `618`, `1055`, `1098`, `1143`, `1352`, `1366`; `customers.ts:370`; `suppliers.ts:188`
- **Trecho verificado:**
  - Múltiplos endpoints de listagem, seleção auxiliar (`options`) e relatórios carregam toda a tabela em memória (`findMany` sem `take`), incluindo coleções que crescem indefinidamente ao longo dos anos (movimentações de estoque, títulos financeiros, compras, clientes, vendas/locações).
- **Impacto:** Degradação progressiva de latência e alto consumo de RAM do servidor quando a base da loja crescer.
- **Correção sugerida:** Aplicar `take` teto (ex.: `200`–`500` para listagens e paginação por cursor/página) e projeções `select` mínimas em endpoints de autocomplete/relatórios.

### [MED-08] Carrinhos suspensos do PDV aceitam JSON arbitrário (`z.unknown()`)
- **Arquivo:** `apps/server/src/routes/pos.ts:184-196`
- **Trecho verificado:**
  - `suspendCartSchema` define `items: z.array(z.unknown()).min(1)` sem validar estrutura nem tipos/limites dos objetos gravados em `PosSuspendedCart.cartJson`.
- **Impacto:** Permite persistir objetos aninhados arbitrários e tamanhos excessivos no banco via PDV.
- **Correção sugerida:** Substituir `z.unknown()` por schema tipado estrito dos itens de carrinho (`itemType`, `id`, `code`, `name`, `quantity`, `unitPriceCents`, `discountCents`) com `.max(200)` itens.

### [MED-09] Alteração de orçamento (`PUT /api/v1/quotes/:id`) não revalida existência/status ativo do `customerId`
- **Arquivo:** `apps/server/src/routes/quotes.ts:857-985`
- **Trecho verificado:**
  - Quando `data.customerId` é alterado no `PUT`, o endpoint atualiza o vínculo sem validar no banco se o cliente existe e está `active: true` (ao contrário de `POST /api/v1/quotes`).
- **Impacto:** Possibilidade de vincular orçamento a ID inexistente (falha de FK 500) ou a cliente inativo.
- **Correção sugerida:** Replicar a validação de cliente existente e ativo presente no `POST`.

### [MED-10] `baseWebUrl` controlado pelo cliente na geração de link de assinatura de contrato
- **Arquivo:** `apps/server/src/routes/contracts.ts:2145-2158` e `apps/web/src/components/contracts/ContractDetailModal.tsx:152`
- **Trecho verificado:**
  - `sendForSignatureSchema` aceita `baseWebUrl: z.string().trim().max(300)` sem validar esquema `http:` / `https:`; `contracts.ts:2146-2150` concatena `baseOrigin + signPath` diretamente e inclui `signUrl` dentro de `whatsappUrl`.
- **Impacto:** Requisição forjada pode injetar URL externa arbitrária ou esquema inválido (`javascript:` / domínio phishing) no link copiado/enviado ao cliente.
- **Correção sugerida:** Validar via `new URL(...)` que `baseWebUrl` usa protocolo `http:` ou `https:` e pertence a um host local/LAN ou `APP_URL` autorizado (`isAllowedCorsOrigin`).

### [MED-11] Parser `parseNfeXml` aplica regex com backtracking sobre XML arbitrário sem limite de tamanho
- **Arquivo:** `packages/shared/src/inventory.ts:526-530`, `551-622` e `apps/server/src/routes/purchases.ts:154-156`
- **Trecho verificado:**
  - `extractFirstTag` e `matchAll(/<(?:[\w-]+:)?det\b([^>]*)>([\s\S]*?)<\/(?:[\w-]+:)?det>/gi)` executam sobre `xmlText` sem teto de tamanho em `purchases.ts:154-156` nem limite máximo de nós `<det>`.
- **Impacto:** XML malformado ou muito grande pode causar alto consumo de CPU/memória no servidor durante pré-visualização/importação.
- **Correção sugerida:** Limitar `xmlContent` (ex.: `2 MB`) no Zod de `purchases.ts` e impor teto de caracteres/itens `<det>` diretamente em `parseNfeXml`.

---

## Achados de Severidade BAIXA

### [BAI-01] Campos numéricos e textuais sem teto `.max(...)` em schemas Zod de cadastro/movimentação
- **Arquivos:**
  - Inteiros monetários/quantidades sem `.max(...)`: `finance.ts:127, 141, 164, 197`; `rentals.ts:164, 170`; `purchases.ts:51, 138-139`; `inventory.ts:39-42, 61-62, 86-89, 108`; `fixed-assets.ts:66-67, 80, 99, 107-108`; `payments-fiscal.ts:88, 101`; `catalog-products.ts:51-54, 65, 67-68, 71-72`; `catalog-rentals.ts:46, 48-54, 65, 73, 79-81`; `catalog-kits-services.ts:31, 41-42, 56, 67-68`; `customers.ts:56`.
  - Arrays sem `.max(...)`: `pos.ts:137, 139, 194, 215, 249`; `contracts.ts:169, 171, 190, 242`; `payments-fiscal.ts:126, 176`; `quotes.ts:100`; `rentals.ts:109`; `purchases.ts:114`; `custom-orders.ts:113`; `finance.ts:179, 192`.
  - Strings sem `.max(...)`: `customers.ts:19-65, 67-88`; `suppliers.ts:18-42, 44-60`; `company.ts:22-56`.
- **Impacto:** Risco de integer overflow em somatórios (`Int` 32 bits do SQLite/JS safe integer) ou gravação de strings/arrays excessivamente grandes dentro do limite HTTP.
- **Correção sugerida:** Padronizar constantes compartilhadas no `@zinc/shared` (ex.: `MAX_MONEY_CENTS = 1_000_000_000`, `MAX_QTY = 1_000_000`, `MAX_ITEMS_ARRAY = 300`, limites de string) e aplicá-las nos schemas Zod.

### [BAI-02] Cabeçalhos `Content-Disposition` de PDFs sem sanitização explícita de caracteres de controle no nome
- **Arquivos:** `apps/server/src/routes/custom-orders.ts:2215`, `apps/server/src/routes/payments-fiscal.ts:1187, 1736`, `apps/server/src/routes/pos.ts:1524, 1658, 3203`
- **Impacto:** Embora os códigos atuais (`ENC-`, `PIX-`, `PDV-`, `CX-`) sejam sequências controladas, falta a sanitização explícita `.replace(/[^a-zA-Z0-9_-]/g, '')` já adotada em `quotes.ts:1156` e `contracts.ts:3233`.
- **Correção sugerida:** Aplicar helper único de sanitização para todos os nomes de arquivos em `Content-Disposition`.

### [BAI-03] Rascunho do PDV persiste dados do cliente selecionado em `localStorage`
- **Arquivo:** `apps/web/src/pages/pos/CaixaPdvPage.tsx:111-140` e `224-247`
- **Trecho verificado:** `zinc-pos-draft-v1` salva `items`, `customer` (incluindo nome, documento, telefone) em texto claro no `localStorage` para recuperação em queda de rede e não é limpo no logout de outro operador.
- **Impacto:** Em terminais compartilhados, dados básicos do último cliente atendido em rascunho permanecem acessíveis no navegador após troca de usuário.
- **Correção sugerida:** Limpar `zinc-pos-draft-v1` ao efetuar logout ou restringir o snapshot salvo a `customerId` + itens sem telefone/documento completo.

### [BAI-04] Lacuna de `writeAuditLog` na duplicação e inativação de Serviços e Kits
- **Arquivo:** `apps/server/src/routes/catalog-kits-services.ts:443-499` e `826-900`
- **Impacto:** Ações de `duplicate` e `delete` (inativação lógica) em serviços e kits não registram evento na tabela `AuditLog`.
- **Correção sugerida:** Incluir chamadas a `writeAuditLog` consistentes com `catalog-products.ts` e `catalog-rentals.ts`.

### [BAI-05] Referências a ícones no `electron-builder.yml` sem arquivos presentes em `apps/desktop/build/`
- **Arquivo:** `apps/desktop/electron-builder.yml:29, 44` e diretório `apps/desktop/build/`
- **Trecho verificado:** `electron-builder.yml` aponta `win.icon: build/icon.ico` e `linux.icon: build/icon.png`, porém `apps/desktop/build/` contém atualmente apenas `installer.nsh`.
- **Impacto:** Ao executar `pnpm --filter @zinc/desktop build:win` ou `build:linux`, o empacotador falhará por ausência dos arquivos de ícone até que os ícones finais da marca sejam adicionados.
- **Correção sugerida:** Gerar/adicionar `apps/desktop/build/icon.ico` e `apps/desktop/build/icon.png` (512x512) definitivos antes da geração dos instaladores finais.

### [BAI-06] Limite de tentativas de desbloqueio ou revogação de PDFs públicos não interfere na sessão
- **Arquivo:** `apps/web/src/pages/contracts/PublicContractSignPage.tsx:194, 231-239, 268-276`
- **Trecho verificado:** Baixar o PDF público usa `GET /api/v1/public/contracts/:token/pdf` com `target="_blank" rel="noopener noreferrer"` — padrão seguro (sem `Referer` leak externo e sem `window.opener`). Vale apenas observar que, em ambiente HTTP na LAN sem TLS, o token na URL/link do WhatsApp trafega em claro na rede local até adoção do HTTPS local (decisão aberta da Tarefa 12).
- **Correção sugerida:** Aguardar definição da arquitetura de HTTPS local (Tarefa 12) para criptografar em trânsito na rede da loja.

---

## Plano Recomendado para Execução (Tarefa 18 — Após Sua Aprovação)

1. **Prioridade 1 (Alta — Segurança & Concorrência Financeira/Estoque):**
   - Criar helper de transação serializada para SQLite (`BEGIN IMMEDIATE`) para fluxos com checagem de disponibilidade (`RentalUnitAllocation`) e abertura de caixa (`PosCashSession`).
   - Blindar `payments-fiscal.ts` (Pix, Conciliação MDR, Numeração/Emissão Fiscal), `contracts.ts`, `quotes.ts`, `finance.ts`, `pos.ts` (`settle-custom-order`, `return-by-qr`, `sessions`, `verifySupervisorCredential` exigindo e-mail/usuário), `custom-orders.ts`, `rentals.ts` e `inventory.ts` (permissões de escrita vs `canView` e `updateMany` condicionais + `currentStockQty: {gte}`).
2. **Prioridade 2 (Média — Estabilidade, Uploads, DoS e Integridade):**
   - Adicionar tetos de tamanho/linhas e proteção contra zip-bomb/ReDoS em `zlib.inflateSync`, `unzipSync`, `parseNfeXml`, `parseCsvText` e schemas Zod de importação/upload (`contracts.ts`, `attachments.ts`, `finance.ts`, `inventory.ts`, `purchases.ts`).
   - Proteger `PUT /catalog/products/:id`, validar `baseWebUrl`, substituir `z.unknown()` em `suspendCartSchema` e adicionar paginação/`take` nas listagens sem teto.
3. **Prioridade 3 (Baixa — Higiene, Auditoria e Empacotamento):**
   - Padronizar limites `.max()` em inteiros/strings/arrays, `Content-Disposition` sanitizado, auditoria faltante em `catalog-kits-services.ts`, limpeza de rascunho de PDV no logout e conferência dos ícones em `apps/desktop/build/`.
