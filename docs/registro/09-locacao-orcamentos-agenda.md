# ETAPA 9 — Loja: Locação (Agenda, Disponibilidade, Orçamento, Operação e Devolução)

## Objetivo
Implementar o ciclo comercial e operacional completo de orçamentos, reservas e locações da **ZiNC Decorações & Festas**, com proteção real contra choques de estoque, geração de PDF offline, conferência física com foto e fluxo financeiro integrado.

## Principais Entregas Implementadas

### 1. Regras Compartilhadas e Gerador de PDF Offline (`packages/shared`)
- `packages/shared/src/rentals.ts`:
  - Cálculo de diárias/pacotes (`calculateRentalPeriodDays`, `calculateRentalPeriodUnitPriceCents`), horários em `America/Sao_Paulo` (`parseSpDateTimeMs`), janelas reais considerando tempo de preparo/limpeza e trava de itens atrasados não conferidos (`computeRentalWindowMs`, `doRentalWindowsOverlap`), cálculo automático de diárias extras/multa por atraso (`calculateLateReturnFeeCents`), deslocamento seguro de datas (`shiftIsoDateDays`) e geração de link WhatsApp (`buildWhatsAppQuoteUrl`).
- `packages/shared/src/quote-pdf.ts`:
  - `generateQuotePdfBytes`: gerador PDF 1.4 100% offline com cabeçalho da loja, logo (JPEG `DCTDecode` ou PNG decodificado no servidor via `decodePngForPdf`), fotos miniatura dos itens, condições comerciais, sinal sugerido e caução.

### 2. Banco de Dados (`apps/server/prisma/schema.prisma` e `db.ts`)
- Versão de esquema atualizada para `0008_etapa9_rentals_quotes_agenda`.
- Novas tabelas: `RentalQuote`, `RentalQuoteItem`, `RentalOrder`, `RentalOrderItem`, `RentalUnitAllocation`, `RentalOrderEvent`, `RentalCharge` e `RentalMaintenanceOrder`.
- Sequência `MANUTENCAO_ACERVO` (`MNT-000001`) e configurações padrão `rental.provisionalQuoteHoldHours`, `rental.requireDepositConfirmation` e `rental.defaultPrepTurnoverHours`.

### 3. APIs Restritas, Anti-Conflito e Auditadas (`apps/server/src/routes/`)
- `rental-availability.ts`:
  - `checkAvailabilityAndResolveUnits`: expande kits para componentes físicos/produtos, valida reservas ativas, locações em curso (sem liberar itens vencidos antes da conferência física), bloqueios provisórios de orçamentos ativos, ordens de manutenção/limpeza e margem de preparo (`prepTurnoverHours`).
- `quotes.ts`:
  - Orçamentos com numeração `ORC-` e status `DRAFT/SENT/APPROVED/CONVERTED/LOST/EXPIRED`, hold provisório opcional sem bloquear o estoque por padrão, download de PDF offline (`/api/v1/quotes/:id/pdf`), trava RBAC de desconto (`pos:discount`/`quotes:approve`/`approvals:manage`), conversão em 1 clique para locação (`/convert-to-rental`) gerando recebível/sinal no Financeiro e baixa de produtos de venda, além da rota `/api/v1/commercial/central`.
- `rentals.ts`:
  - Reserva direta (`/api/v1/rentals`), resumo operacional (`/operational-summary`), agenda + linha do tempo Gantt (`/agenda`), reagendamento e remanejamento na Gantt com validação anti-conflito (`/reschedule`), fluxo operacional completo (`RESERVED -> SEPARATED -> PICKED_UP -> IN_RENTAL -> RETURNED -> INSPECTED -> CLOSED`), checklist de saída por unidade (`/checkout-check`), conferência física na devolução com foto, avaria/perda e cálculo de multa (`/return-inspect`), fluxo de aprovação gerencial de cobranças (`approvals:manage`) com desconto prioritário na caução e abertura de saldo no Financeiro (`/charges/:chargeId/decide`), encerramento e cancelamento seguro.
- `customers.ts`:
  - `/api/v1/customers/:id/history` agora lista orçamentos, locações e histórico financeiro real do cliente.

### 4. Interface Web (`apps/web/src/`)
- `OrcamentosPage.tsx` (`/orcamentos`), `LocacoesPage.tsx` (`/locacoes`), `AgendaPage.tsx` (`/agenda` — Mensal, Semanal, Agenda Geral e Gantt com arraste e solta + modal acessível), `CentralComercialPage.tsx` (`/pdv/orcamentos`), modais operacionais completos, badges vivos no `Sidebar` via `AppShell.tsx` e painel operacional real em `HomePage.tsx`.
