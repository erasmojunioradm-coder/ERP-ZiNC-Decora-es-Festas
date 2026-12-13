# ETAPA 8 — Estoque, Compras e Inventário (Patrimônio Próprio e Estoques Separados)

## Objetivo
Implementar com separação rigorosa e regra anti-duplicação os três domínios distintos exigidos pela operação da **ZiNC Decorações & Festas**:
1. **Inventário Patrimonial (`FixedAsset`)**: bens duráveis de uso próprio da loja (computadores, impressoras térmicas PDV, balcões, prateleiras, ferramentas e veículos — nunca vendidos ou alugados).
2. **Inventário de Estoque em 3 classes separadas**:
   - Mercadorias para venda (`Product`)
   - Acervo físico de locação (`RentalUnit`, com bloqueio automático impedindo que contagem física libere peças `RENTED`, `CLEANING` ou `MAINTENANCE`)
   - Materiais consumíveis (`ConsumableItem`, com fator de conversão de embalagem para unidade de uso) + **Lotes e Validade (`InventoryLot`)**
3. **Compras e Importação Offline de NF-e XML**: pedidos (`CMP-000001`), recebimento parcial/total classificado (`RESALE_PRODUCT`, `RENTAL_ASSET_ACQUISITION`, `FIXED_ASSET`, `CONSUMABLE`, `OPERATIONAL_EXPENSE`) e geração automática de Contas a Pagar no Financeiro.

## Principais Entregas Implementadas

### 1. Domínio Compartilhado (`packages/shared`)
- `packages/shared/src/inventory.ts`:
  - `calculateAssetDepreciation`: cálculo mensal em centavos inteiros (`LINEAR`, `ACCELERATED`, `NONE`) com `memorySteps` passo a passo e `ASSET_ACCOUNTING_NOTICE`.
  - `evaluateFixedAssetAlerts`, `evaluateLotExpiration`, `calculateReorderSuggestion`, `computeAbcClassification` e `parseNfeXml` (100% offline).
- `packages/shared/src/reports-pdf.ts`: gerador PDF 1.4 A4 paisagem tabular offline.
- `packages/shared/src/labels-pdf.ts`: suporte a etiquetas `FIXED_ASSET` (`ZINC-BEM:<CODIGO>`).
- `packages/shared/src/permissions.ts`: novas permissões granulares `assets:edit` e `assets:adjust`.

### 2. Banco de Dados (`apps/server/prisma/schema.prisma` e `db.ts`)
- Versão de esquema atualizada para `0007_etapa8_inventory_assets_purchases`.
- Novas tabelas: `FixedAsset`, `FixedAssetEvent`, `FixedAssetInventorySession`, `FixedAssetInventoryItem`, `ConsumableItem`, `InventoryLot`, `StockMovement`, `StockInventorySession`, `StockInventoryCountLine`, `PurchaseOrder`, `PurchaseOrderItem` e `PurchaseReceipt`.
- Colunas `reorderPointQty`, `targetMaxQty` e `trackLots` adicionadas em `Product`.

### 3. APIs Restritas e Auditadas (`apps/server/src/routes/`)
- `fixed-assets.ts`: CRUD, `ensureCodeDoesNotConflictAcrossClasses`, movimentação/manutenção (`/move`), ajuste/baixa autorizada (`/adjust` exigindo `assets:adjust` / `approvals:manage` + justificativa), PDF de etiquetas QR, exportação CSV/XLSX/PDF para contador/seguradora e sessões de inventário físico com leitura QR.
- `inventory.ts`: alertas consolidados (`/alerts`), visão separada (`/overview`), consumíveis, lotes, ledger de movimentações (`/movements`), inventário cego/aberto/saldo inicial com importação CSV/XLSX e relatórios separados + Curva ABC + Baixo Giro + Perdas.
- `purchases.ts`: sugestões de reposição, `parse-nfe-xml`, criação e recebimento parcial/total com efeitos específicos por classificação e lançamento automático no Financeiro.

### 4. Interface Web (`apps/web/src/`)
- `PatrimonioPage.tsx` (`/patrimonio`): gestão patrimonial completa, memória de cálculo da depreciação, upload de foto comprimida, conferência física QR e exportações.
- `EstoqueComprasPage.tsx` (`/estoque`): abas dedicadas para Posição Separada, Movimentações, Lotes/Validade, Inventário/Contagem, Compras/NF-e e Relatórios ABC.
- `HomePage.tsx`: painel vivo de alertas operacionais de reposição, validade de lotes e garantias/seguros patrimoniais.
