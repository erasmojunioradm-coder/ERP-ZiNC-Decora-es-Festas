# ETAPA 6 — Catálogo de Produtos de Venda, Acervo de Locação, Patrimônio QR, Kits e Serviços

## Resumo do que foi implementado

A **Etapa 6** entregou o cadastro completo do portfólio operacional da **ZiNC Decorações & Festas**, organizado dentro do grupo principal **Acervo e Estoque** (`menu-registry.ts`, mantendo exatamente 8 itens no menu lateral):

### 1. Motor Compartilhado (`packages/shared`)
- **`src/catalog.ts`**: regras puras de precificação (margem sobre custo na venda, percentual sugerido sobre custo na locação, vigência de promoção, cálculo de serviço por valor fixo/hora/distância), validação e schemas Zod para categorias, produtos, variações, peças de locação, unidades patrimoniais, serviços e kits.
- **`src/barcodes.ts`**: gerador Code 128-B e gerador matricial QR Code (`25x25`) 100% offline.
- **`src/labels-pdf.ts`**: gerador nativo de PDF 1.4 (folha A4 3x6) para etiquetas de prateleira (produto + SKU + código de barras Code 128 + preço) e etiquetas patrimoniais (peça + código sequencial + QR Code `ZINC-PAT:<CODIGO>` + valor de reposição).

### 2. Banco de Dados (`0005_etapa6_catalog_rentals_kits_services`) e Backend (`apps/server`)
- **`prisma/schema.prisma` + `db.ts`**: modelagem completa de `CatalogCategory` (hierárquica com prefixo patrimonial), `Product`, `ProductVariant`, `ProductBarcode`, `ProductPhoto`, `RentalModel`, `RentalUnit` (controle individual por código sequencial `ARC-0001`, `PAI-0001` etc.), `RentalUnitEvent` (histórico de manutenção/status), `RentalCustomerPrice`, `RentalModelPhoto`, `DecorationService`, `Kit`, `KitItem`, `KitPhoto` e `CatalogPriceHistory`.
- **Rotas REST (`/api/v1/catalog/*`)**:
  - `catalog-products.ts`: categorias, CRUD completo de produtos de venda com múltiplos códigos de barras, variações, fotos raster seguras (PNG/JPEG/WebP), duplicação, inativação lógica, exportação CSV e importação em lote CSV/Excel com relatório de erros.
  - `catalog-rentals.ts`: CRUD de peças do acervo, geração sequencial de unidades patrimoniais com QR Code, movimentação de status/manutenção com custo acumulado por unidade (excluindo custo inicial de aquisição), tabela específica por cliente, duplicação, exportação CSV e importação em lote.
  - `catalog-kits-services.ts`: CRUD e duplicação de serviços (montagem, desmontagem, frete por faixa/km, consultoria), CRUD e duplicação de Kits Pegue e Monte / Completos, verificação de disponibilidade do kit por data, reajuste em massa de preços (com rollback transacional em `CatalogPriceHistory`), relatório de giro/parados/danos e PDF de etiquetas + Catálogo Visual de atendimento.

### 3. Interface Web (`apps/web`)
- 5 sub-abas integradas sob **Acervo e Estoque**:
  1. `produtos-venda` (`ProductsCatalogPage.tsx`)
  2. `acervo-locacao` (`RentalCatalogPage.tsx`)
  3. `kits-pegue-monte` (`KitsCatalogPage.tsx`)
  4. `servicos-decoracao` (`ServicesCatalogPage.tsx`)
  5. `catalogo-visual` (`VisualCatalogPage.tsx`)
- Modais e utilitários dedicados em `src/components/catalog/`: gerenciador de fotos (com compressão Canvas até 1600px), categorias hierárquicas, importação CSV/Excel em 3 passos, reajuste em massa, prévia Code 128/QR e modal de histórico de preços + giro de peças.

### 4. Segurança e Verificação Automatizada
- Controle RBAC em todas as rotas (`catalog:view`, `catalog:edit`, `rentals:catalog`, `rentals:view`, `rentals:edit`), bloqueando alterações por perfis somente leitura (como `VENDEDOR`).
- Validação estrita de upload de imagens raster (rejeição de `data:image/svg+xml` e validação de magic bytes no servidor).
- Suíte executada após a conclusão: `npm run typecheck`, `npm run test` (**40 testes em 9 arquivos passando**), `npm run check:isolation` e `npm run build` com êxito.
