# ETAPA 10 — Contratos: Modelos Editáveis, PDF Offline, Assinatura (Tela/Link/Física), Aditivos e Distrato

## Objetivo
Implementar o módulo completo de **Contratos da ZiNC Decorações & Festas**, cobrindo modelos editáveis exclusivos para locação e encomenda/venda parcelada, biblioteca de cláusulas reutilizáveis, geração 100% offline de PDF profissional com checklist e selo de prova digital, três fluxos de assinatura (balcão na tela, link remoto com código de confirmação e upload físico digitalizado), versionamento completo com Aditivos Contratuais (recalculando parcelas financeiras e reservas do acervo) e cancelamento/distrato seguro.

## Modelos de Banco (`apps/server/prisma/schema.prisma`)
- **`ContractClause`**: biblioteca reutilizável de cláusulas (`CONSERVATION`, `DAMAGES_REPLACEMENT`, `LATE_FEE`, `CANCELLATION_RESCHEDULE`, `DEPOSIT_CAUCAO`, `MISUSE`, `JURISDICTION`, `GENERAL`) semeada com cláusulas iniciais da ZiNC Decorações & Festas.
- **`ContractTemplate`**: modelos editáveis por tipo (`RENTAL` e `CUSTOM_SALE`), com variáveis dinâmicas (`{{contrato.codigo}}`, `{{cliente.nome}}`, `{{itens}}`, `{{periodo}}`, `{{valor_total}}`, `{{caucao}}`, `{{empresa.*}}`, etc.) e aviso jurídico explícito (`CONTRACT_LEGAL_REVIEW_NOTICE`).
- **`Contract`**: documento contratual com código sequencial (`CTR-000001`), vínculo opcional com `RentalQuote`, `RentalOrder`, `FinanceEntry` e `Customer`, estado (`DRAFT`, `AWAITING_SIGNATURE`, `ACTIVE`, `COMPLETED`, `CANCELLED`), texto renderizado imutável por versão, hash de conteúdo (`contentHashSha256`), tokens de assinatura em hash SHA-256 (`signTokenHash`, `signCodeHash`), prova eletrônica (`signedAt`, `signedIp`, `signedUserAgent`, `signerName`, `signerDocument`, `signatureImageDataUrl`, `signedDocumentHash`), referência a anexo físico (`Attachment`) e dados de distrato.
- **`ContractVersion`**: histórico imutável de versões (`INITIAL`, `DRAFT_EDIT`, `SIGNED`, `ADDENDUM`, `CANCELLED`) guardando texto, itens, totais, caução, hash e autor.
- **`ContractAddendum`**: registro estruturado de aditivos (`ADT-000001`) ligados ao contrato, guardando variação de datas, itens, total, caução e flag `financeAdjusted`.
- **`SystemMeta`**: versão do esquema atualizada para `0009_etapa10_contracts`.

## Núcleo Compartilhado e PDF Offline (`packages/shared`)
- **`packages/shared/src/contracts.ts`**:
  - Catálogo oficial de variáveis (`CONTRACT_VARIABLE_CATALOG`), sementes de cláusulas e modelos (`INITIAL_CONTRACT_CLAUSES`, `INITIAL_CONTRACT_TEMPLATES`) e aviso jurídico obrigatório (`CONTRACT_LEGAL_REVIEW_NOTICE`).
  - Motor de interpolação (`interpolateContractTemplate`), formatador do bloco de itens (`formatContractItemsBlock`) e construtor de link WhatsApp (`buildWhatsAppContractSignUrl`).
- **`packages/shared/src/contract-pdf.ts`**:
  - Gerador **PDF 1.4 100% offline** (`generateContractPdfBytes`) com logotipo da loja (JPEG/PNG decodificado via zlib), cabeçalho com numeração exclusiva e código `CTR-XXXXXX`, aviso jurídico, quadro das partes e logística, cláusulas renderizadas, tabela de itens com miniaturas de fotos e valor de reposição, cronograma financeiro de parcelas, checklist de retirada/entrega com termo de responsabilidade e bloco/carimbo final de assinatura (imagem desenhada na tela ou via física + hash `SHA-256` + timestamp em `America/Sao_Paulo` + IP).

## Segurança e Endpoints (`apps/server/src/routes/contracts.ts`)
- **Proteção RBAC (`contracts:view`, `contracts:edit`)** nas rotas autenticadas:
  - `GET/POST/PATCH/DELETE /api/v1/contracts/clauses`
  - `GET/POST/PATCH /api/v1/contracts/templates`
  - `GET/POST/PATCH /api/v1/contracts`, `GET /api/v1/contracts/:id`
  - `POST /api/v1/contracts/:id/send-for-signature` (gera token aleatório 24 bytes base64url + código de 6 dígitos via `randomInt`, persistindo apenas hashes `SHA-256` no banco e retornando link WhatsApp pronto).
  - `POST /api/v1/contracts/:id/sign-in-person` (valida Data URL PNG/JPEG da assinatura desenhada na tela, grava prova SHA-256 e ativa o contrato).
  - `POST /api/v1/contracts/:id/upload-physical` (valida MIME + assinatura binária real *magic bytes* `%PDF-`, PNG ou JPEG até 5 MB, grava `Attachment` `entityType: 'CONTRACT'` fora do banco e ativa o contrato).
  - `POST /api/v1/contracts/:id/addenda` (cria `ADT-XXXXXX`, revalida disponibilidade anti-conflito no acervo quando há `RentalOrder`, recalcula parcelas abertas no `FinanceEntry` sem perder baixas já pagas e grava nova `ContractVersion`).
  - `POST /api/v1/contracts/:id/complete` e `POST /api/v1/contracts/:id/cancel` (distrato que libera alocações `RESERVED`, devolve estoque de produtos não retirados, cancela parcelas abertas, lança eventual multa rescisória `RECEIVABLE` e impede distrato caso peças ainda estejam `PICKED_UP`/`IN_RENTAL`).
  - `GET /api/v1/contracts/:id/pdf` (retorna `application/pdf`).
- **Rotas Públicas Seguras de Assinatura Remota** (com rate-limiter por IP + token, comparação em tempo constante `timingSafeEqual`, proteção anti-replay após assinatura e validação estrita de expiração):
  - `GET /api/v1/public/contracts/:token`
  - `POST /api/v1/public/contracts/:token/sign`
  - `GET /api/v1/public/contracts/:token/pdf`

## Ativação Integrada sem Redigitação
- Criar contrato diretamente para cliente, a partir de **Orçamento** (`quoteId`) ou a partir de **Reserva/Locação** (`rentalOrderId`) sem redigitar itens, valores ou cliente.
- Ao assinar um contrato de locação ainda sem reserva confirmada, o servidor reserva automaticamente as unidades seriadas no acervo (`RentalOrder` + `RentalUnitAllocation`, rejeitando `409` se houver conflito) e gera automaticamente o título a receber + parcelas no Financeiro (`FinanceEntry` + `FinanceInstallment`).

## Interface (`apps/web`)
- **`/contratos` (`ContratosPage.tsx`)**: indicadores de resumo, aviso jurídico visível, banner de alerta para contratos sem assinatura e vencendo em até 7 dias, abas *Lista de Contratos* e *Modelos e Cláusulas*, filtros por texto/status/tipo e suporte a abertura direta via `?open=<id>`.
- **`ContractFormModal.tsx`**: emissão sem redigitação a partir de Orçamento, Reserva/Locação ou Cliente + catálogo, seleção de modelo/cláusulas adicionais e personalização do texto.
- **`ContractDetailModal.tsx`**: revisão do documento, edição de rascunho, assinatura na tela (`SignaturePadCanvas.tsx`), envio de link com código de 6 dígitos + botão WhatsApp, upload físico assinado, criação de aditivo com recálculo automático, distrato, histórico de versões e visualização/download de PDF.
- **`PublicContractSignPage.tsx` (`/#/assinar-contrato/:token`)**: portal público autônomo para o cliente conferir cláusulas, itens, parcelas, digitar o código de 6 dígitos, assinar na tela e baixar o PDF com selo de verificação.
- **Integrações transversais**: botão **"Emitir Contrato"** no detalhe do Orçamento e **"Abrir/Emitir Contrato"** na Operação de Locação, cards e alertas em `HomePage.tsx`, histórico real em `CustomersPage.tsx` e resumo em `/api/v1/rentals/operational-summary`.
