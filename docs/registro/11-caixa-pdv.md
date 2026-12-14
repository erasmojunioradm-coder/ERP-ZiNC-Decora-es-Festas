# ETAPA 11 — Loja: Caixa (PDV) estilo supermercado para orçamentos, vendas e aluguéis

## O que foi construído
- **Motor compartilhado de PDV e comprovantes offline (`@zinc/shared`):**
  - `packages/shared/src/pos.ts`: interpretação do scanner omnibox (`parsePosScanInput` com suporte a multiplicador `3*codigo` e leitura de QR patrimonial `ZINC-PAT:...`), cálculos exatos em centavos para carrinho (`calculatePosCartTotals`), conferência de múltiplas formas de pagamento com troco (`calculatePosPaymentSummary`), apuração cega de fechamento (`calculateCashClosingDiffs`) e interface desacoplada `PaymentProvider` com `ManualPaymentProvider` ativo (preparado para adaptadores Mercado Pago/SumUp na Etapa 13 sem nunca armazenar PAN/CVV de cartão).
  - `packages/shared/src/pos-receipt.ts`: gerador offline de comandos **ESC/POS 58mm/80mm** com abertura de gaveta (`ESC p`) via `buildEscPosReceiptCommands` e `buildEscPosCashDrawerKickBytes`, gerador de **PDF 1.4 offline** em **A4** e **térmica 80mm** (`generatePosReceiptPdfBytes`), gerador de **Relatório X e Z em PDF 1.4** (`generatePosReportPdfBytes`) e resumo formatado para envio via WhatsApp (`buildWhatsAppPosReceiptUrl`).
- **Esquema e persistência SQLite (`schema.prisma` + `db.ts` -> `0010_etapa11_pos`):**
  - Saldo de crédito em loja / Vale-Troca em `Customer.creditBalanceCents`.
  - Modelos dedicados: `PosCashSession`, `PosCashMovement`, `PosSale`, `PosSaleItem`, `PosSalePayment`, `PosSuspendedCart` e `PosSaleReturn`, integrados ao Financeiro (`FinanceAccount`, `FinanceEntry`, `FinanceSettlement`, `FinanceCashMovement`), Estoque (`StockMovement`), Locações (`RentalQuote`, `RentalOrder`, `RentalUnitAllocation`) e Contratos (`Contract`).
- **API do Caixa PDV (`apps/server/src/routes/pos.ts`):**
  - Controle de sessão de caixa (`/sessions/open`, `/sessions/current`, `/sessions/:id/movements` para sangria e suprimento com sincronização na gaveta financeira, `/sessions/:id/x-report`, `/sessions/:id/close` com fechamento cego e `/sessions/:id/z-report.pdf`).
  - Busca rápida (`/bootstrap`, `/search`) por código de barras, SKU, variação, QR patrimonial, kits e serviços; verificação de supervisor (`/verify-supervisor` com PIN ou senha de quem possui `pos:discount`, `pos:cancel` ou `approvals:manage`).
  - Carrinho suspenso (`F5`) / retomada e importação de orçamentos (`F6`) via `/suspended`.
  - Finalização transacional (`/sales`) com divisão entre múltiplas formas (`Dinheiro` com troco, `Pix`, `Débito`, `Crédito` com parcelas, `Vale-Troca` e `Crediário` validando limite e bloqueio de inadimplência/avaria), baixa automática de estoque (`SALE_OUT`), modo locação no balcão (`F7`) com verificação de disponibilidade e emissão automática de contrato (`emitContract`), emissão de recibos (`/receipt.pdf`, `/escpos`), cancelamento auditado (`/cancel`) e devolução/troca (`/return`) gerando `VALE_TROCA` ou estorno em dinheiro (`CASH_REFUND`).
  - Devolução rápida de locação no balcão por QR Code (`/rentals/lookup-qr` e `/rentals/return-by-qr`) calculando dias de atraso, multa/avaria e acerto da caução.
- **Interface PDV estilo supermercado (`/pdv` — `CaixaPdvPage.tsx` e modais em `apps/web/src/components/pos/`):**
  - Layout claro e escuro de alta velocidade, sem gráficos 2D, alvos táteis `>= 44px`, foco constante no leitor (`F2`), atalhos `F1`–`F11` e `Esc`, bips sonoros opcionais via Web Audio, busca rápida de cliente (`F3`), troca rápida de operador por PIN, grade de acesso rápido + favoritos persistidos em `localStorage`, rascunho local automático contra quedas e integração direta na ficha do cliente (`CustomersPage.tsx`), `GlobalSearchModal.tsx` e `HomePage.tsx`.

## Segurança aplicada
- Autorização gerencial obrigatória (`supervisorAuth`) para descontos fora do perfil `CAIXA`, cancelamentos de venda e fechamentos, com registro de auditoria (`POS_DISCOUNT_OVERRIDDEN`, `POS_SALE_CANCELLED`, etc.).
- Bloqueio de `Crediário` para clientes bloqueados/restritos ou acima do limite disponível (`creditLimitCents`), além de validação transacional de saldo de `Vale-Troca` (`creditBalanceCents`).
- Zero armazenamento ou tráfego de números completos de cartão ou CVV nos payloads e banco.
