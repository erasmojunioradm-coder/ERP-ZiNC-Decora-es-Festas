# Registro — Etapa 12: Loja — Encomendas e produção sob medida

- **Data:** 2026-12-14
- **Escopo:** Implantação completa de pedidos sob medida da ZiNC Decorações & Festas (arcos de balões, painéis sublimados/personalizados, topos de bolo/papelaria e kits temáticos).

## Entregas realizadas

### 1. Domínio compartilhado e PDFs offline (`packages/shared`)
- **`packages/shared/src/custom-orders.ts`:** Tipos, rótulos de tipos/modos de entrega, etapas do Kanban (`RECEIVED`, `IN_PRODUCTION`, `READY`, `DELIVERED`, `CLOSED`, `CANCELLED`), cálculo de custo unitário de consumo (`calculateConsumableUsageCostCents`), lucratividade real (`calculateCustomOrderFinancials`), avaliação de atraso (`evaluateCustomOrderDelay`) e link de mensagem WhatsApp (`buildWhatsAppCustomOrderUrl`).
- **`packages/shared/src/custom-order-pdf.ts`:** Gerador de PDF offline para Recibo do Pedido de Encomenda (`RECEIPT`) e Comprovante de Entrega / Retirada (`DELIVERY_PROOF`).
- **`packages/shared/src/__tests__/shared.test.ts`:** Testes unitários de custo unitário fracionado, margem real líquida, detecção de atraso e geração de PDFs.

### 2. Banco de Dados & Migrations (`apps/server`)
- **`prisma/schema.prisma` e `src/db.ts`:** Versão de schema `0011_etapa12_custom_orders` com tabelas `CustomOrder`, `CustomOrderMaterial`, `CustomOrderEvent` e vínculos em `Contract.customOrderId` e `PosSale.customOrderId`.

### 3. API Backend (`apps/server/src/routes/custom-orders.ts` e integrações)
- **CRUD & Fluxo:** `/api/v1/custom-orders/bootstrap`, listagem filtrável + summary KPIs, detalhe completo com eventos/anexos/WhatsApp, criação com lançamento financeiro automático (`origin: 'ENCOMENDA'`, categoria `1.03`, centro `ENCOMENDAS`) e quitação do sinal, edição, mudança de etapa Kanban (`move-stage`), cancelamento com opção de cancelar parcelas em aberto.
- **Insumos & Margem Real:** Baixa de `ConsumableItem` (com suporte opcional a `InventoryLot`) via `StockMovement` (`EXIT`) e estorno (`RETURN` via `DELETE .../materials/:materialId`) recalculando `materialCostCents`, `totalCostCents`, `profitCents` e `marginBps`.
- **Financeiro, Contratos e PDV:** Recebimento direto (`POST .../payments`), recebimento dentro de caixa aberto no PDV (`POST /api/v1/pos/settle-custom-order`), emissão de contrato vinculado (`POST .../generate-contract` usando template `TPL-ENCOMENDA`) e PDFs (`GET .../receipt.pdf`).
- **Visões integradas:** `GET /api/v1/rentals/operational-summary` (Hoje na Loja), `GET /api/v1/rentals/agenda` (eventos `CUSTOM_ORDER`), `GET /api/v1/commercial/central` (Central Comercial), `GET /api/v1/customers/:id/history` (Histórico do Cliente) e `GET /api/v1/pos/bootstrap` (`pendingCustomOrders`).

### 4. Interface Frontend (`apps/web`)
- **`EncomendasPage.tsx`, `CustomOrderFormModal.tsx`, `CustomOrderDetailModal.tsx`:** Quadro Kanban de 5 colunas com drag-and-drop e avanço rápido, modo Lista Geral, alertas de atraso/vencimento hoje, baixa/estorno de insumos, aba Financeiro & Contrato, aba Fotos de Referência (`AttachmentsPanel` com `entityType="ORDER"`), download de Recibo e Comprovante PDF e botão WhatsApp.
- **Integrações transversais:** `HomePage.tsx`, `AgendaPage.tsx`, `CentralComercialPage.tsx`, `CustomersPage.tsx`, `CaixaPdvPage.tsx` (botão e modal de recebimento de encomenda na gaveta), `SectionHubPage.tsx` e `GlobalSearchModal.tsx`.

### 5. Testes Automatizados
- **`apps/server/src/__tests__/etapa12-custom-orders.test.ts`:** Valida criação com sinal financeiro, workflow Kanban, detecção de atrasos, consumo/estorno de consumíveis por lote com recálculo de margem, recebimento no Caixa PDV, emissão de contrato e PDFs offline, integração em Hoje na Loja / Agenda / Central Comercial / Cliente e guarda RBAC `403`.
