# ETAPA 7 — Financeiro Base (ZiNC Decorações & Festas)

## Escopo Entregue
- **Domínio compartilhado (`packages/shared/src/finance.ts`):**
  - Tipos, rótulos e catálogos estruturais para `FinanceEntryKind`, `FinanceEntryOrigin`, `FinanceAccountType` (`BANK`, `POS_DRAWER`, `WALLET`, `SAFE`), `FinancePaymentMethod` (`PIX`, `DINHEIRO`, `TRANSFERENCIA`, `CARTAO_DEBITO`, `CARTAO_CREDITO`, `BOLETO`, `CREDIARIO`, `VALE_TROCA`, `OUTRA`), `FinanceRecurrenceType` (`MONTHLY`, `BIWEEKLY`, `WEEKLY`) e status de parcela.
  - Centros de custo estruturais iniciais (`Vendas Loja`, `Locações`, `Encomendas`, `Despesas Administrativas`) e Plano de Contas simples (`INITIAL_FINANCE_CATEGORIES` com receitas `1.xx` e despesas `2.xx`), sem saldos ou lançamentos fictícios em produção.
  - Motor financeiro exato em centavos: `generateInstallmentSchedule` (com `splitInstallmentsCents`), `generateInstallmentDueDates` (clamping de fim de mês em `MONTHLY`, `+15d` em `BIWEEKLY`, `+7d` em `WEEKLY`), `calculateOverdueDays`, `calculateLateChargesCents` e `resolveEffectiveInstallmentStatus`.
- **Banco e API (`apps/server/prisma/schema.prisma`, `db.ts`, `routes/finance.ts`, `routes/attachments.ts`):**
  - Modelos `FinanceCostCenter`, `FinanceCategory`, `FinanceAccount`, `FinanceEntry`, `FinanceInstallment`, `FinanceSettlement` e `FinanceCashMovement` com versão de esquema `0006_etapa7_finance_base`.
  - Suporte a anexos em `FINANCE_ENTRY` e `FINANCE_INSTALLMENT` (comprovantes e boletos) com validação por magic bytes e controle RBAC (`finance:view` / `finance:settle`).
  - Rotas para gestão de plano de contas, centros de custo, contas/gavetas, **saldos iniciais / implantação** (data de corte, saldos iniciais por conta, títulos em aberto e importação CSV/XLSX), **transferências entre contas da loja**, lançamentos e **despesas avulsas**, **baixas parciais ou totais**, **estorno auditável**, exportação CSV e resumo de fluxo de caixa por período (`weekly`, `monthly`, `annual`).
- **Interface Web (`apps/web/src/pages/finance/*`, `apps/web/src/components/finance/*`):**
  - **Contas e Fluxo (`/financeiro/fluxo`):** KPIs financeiros, seletor `Semanal / Mensal / Anual`, gráficos 2D (`StackedColumnChart2D` e `DonutChart2D`), grade de contas/gavetas/carteiras e extrato completo de movimentações com exportação CSV.
  - **Contas a Receber e Pagar (`/financeiro/contas`):** visão unificada com abas (`Todas`, `A Receber`, `A Pagar`, `Vencidas`, `Despesas Avulsas`, `Quitadas`), filtros por centro de custo e forma de pagamento, prévia de rateio exato ao lançar, baixa parcial/total com cálculo automático de multa/juros, estorno com motivo obrigatório e painel de comprovantes anexados.
- **Testes automatizados (`packages/shared/src/__tests__/shared.test.ts` e `apps/server/src/__tests__/etapa7-finance.test.ts`):**
  - Cobertura de rateio exato em centavos, recorrências com fim de mês, multa e juros, implantação e importação CSV, baixa parcial em datas diferentes, estorno, anexos, transferência entre contas, fluxo por período e bloqueio RBAC.
