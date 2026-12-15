# Registro de Isolamento — ZiNC Decorações & Festas

- **Regra fundamental:** Esta instalação atende exclusivamente à empresa **ZiNC Decorações & Festas**.
- **Banco de dados:** Um único banco SQLite isolado na pasta de dados do computador (`ZINC-Decoracoes`).
- **Modelos principais (`schema.prisma`):**
  - `SystemMeta`: metadados técnicos e versão do esquema (`schemaVersion`).
  - `Company`: registro único da empresa (`id = "zinc-loja-unica"`), sem suporte a múltiplas empresas.
  - `FinanceCostCenter`, `FinanceCategory`, `FinanceAccount`, `FinanceEntry`, `FinanceInstallment`, `FinanceSettlement`, `FinanceCashMovement`: todo o fluxo financeiro, contas bancárias, gavetas do PDV, transferências internas e parcelas pertencem exclusivamente à empresa única ZiNC Decorações & Festas (sem qualquer coluna ou filtro de empresa externa).
  - `FixedAsset`, `FixedAssetEvent`, `FixedAssetInventorySession`, `ConsumableItem`, `InventoryLot`, `StockMovement`, `StockInventorySession`, `PurchaseOrder`, `PurchaseReceipt`: patrimônio próprio da loja, mercadorias de venda, acervo físico de locação, consumíveis, lotes e pedidos de compra operam estritamente isolados para a única empresa ZiNC Decorações & Festas com regra explícita anti-duplicação entre classes.
  - `RentalQuote`, `RentalQuoteItem`, `RentalOrder`, `RentalOrderItem`, `RentalUnitAllocation`, `RentalOrderEvent`, `RentalCharge`, `RentalMaintenanceOrder`: orçamentos, reservas, alocações por unidade seriada, vistorias, cobranças de avaria/atraso e manutenção do acervo pertencem exclusivamente à loja ZiNC Decorações & Festas.
  - `ContractClause`, `ContractTemplate`, `Contract`, `ContractVersion`, `ContractAddendum`: modelos de contrato, biblioteca de cláusulas, contratos emitidos, histórico de versões e aditivos pertencem exclusivamente à empresa única ZiNC Decorações & Festas (sem colunas de empresa externa ou multi-inquilino).
  - `PosCashSession`, `PosCashMovement`, `PosSale`, `PosSaleItem`, `PosSalePayment`, `PosSuspendedCart`, `PosSaleReturn`: todas as sessões de caixa, sangrias/suprimentos, vendas de balcão, pagamentos, carrinhos suspensos e devoluções/vales-troca pertencem exclusivamente à empresa única ZiNC Decorações & Festas.
  - `CustomOrder`, `CustomOrderMaterial`, `CustomOrderEvent`: pedidos sob medida, baixas/estornos de consumíveis de produção e histórico de etapas do Kanban pertencem exclusivamente à empresa única ZiNC Decorações & Festas (sem colunas multi-empresa nem itens de buffet/gastronomia).
  - `PaymentTerminal`, `PixCharge`, `CardTransactionFeeLog`, `FiscalConfig` (`id = "zinc-fiscal-unica"`), `FiscalDocument`: maquininhas, cobranças Pix BR Code, taxas MDR e documentos fiscais pertencem exclusivamente à empresa única ZiNC Decorações & Festas (sem colunas multi-empresa nem armazenamento de PAN/CVV de cartões).
- **Verificação automática:** O script `scripts/check-isolation.mjs` e o workflow `ci.yml` impedem a entrada de termos multiempresa (`companySwitcher`, `tenantSelector`, `tenant_id`) e de termos de buffet gastronômico.

