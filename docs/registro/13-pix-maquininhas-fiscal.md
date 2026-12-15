# ETAPA 13 — Pix, Maquininhas (SumUp e outras) e Emissão Fiscal (NFC-e / NF-e / NFS-e)

**Data de conclusão:** 2026-12-15  
**Esquema do banco:** `0012_etapa13_payments_fiscal` (`PaymentTerminal`, `PixCharge`, `CardTransactionFeeLog`, `FiscalConfig`, `FiscalDocument` e vínculos em `PosSalePayment`).

## O que foi entregue

1. **Domínio compartilhado 100% offline (`@zinc/shared`):**
   - **QR Code matricial expandido (`packages/shared/src/barcodes.ts`):** Estendido de Versão 1–6 para Versão 1–10 ECC-M (até 213 bytes com codificação 18-bit BCH de versão), comportando payloads EMV Pix BR Code completos.
   - **Pix BR Code & Taxas MDR (`packages/shared/src/payments.ts`):** Gerador EMV BR Code BACEN com CRC-16/CCITT-FALSE, normalização/máscara de chaves Pix, presets de operadoras (SumUp, Mercado Pago Point, Stone, Cielo, PagBank, Getnet, Rede, Manual), cálculo de taxa MDR/antecipação/D+dias/repasse de 1x a 12x, chave fiscal determinística de 44 dígitos com DV Módulo 11 e gerador de preview XML NF-e/NFC-e/NFS-e.
   - **PDFs 1.4 offline (`packages/shared/src/payment-pdf.ts`):** Recibo de Cobrança Pix com QR Code vetorial embutido e DANFE Auxiliar NFC-e / Documento Fiscal com chave de 44 dígitos, tributos estimados e QR de consulta.

2. **Segurança & Banco de Dados (`apps/server`):**
   - Criptografia **AES-256-GCM** local (`apps/server/src/security/crypto.ts`) usando segredo derivado em `<dataDir>` ou `ZINC_CREDENTIALS_SECRET` para tokens API de maquininhas (`apiKeyEncrypted`) e token CSC da NFC-e (`cscTokenEncrypted`), retornando apenas flags `hasApiKey`/`hasCscToken` e últimos 4 dígitos.
   - Nunca armazena número completo de cartão (PAN) nem CVV (PCI-safe).

3. **APIs REST (`apps/server/src/routes/payments-fiscal.ts` + `pos.ts`):**
   - `/api/v1/payments/bootstrap`, CRUD `/api/v1/payments/terminals`, `/api/v1/payments/simulate-fee`
   - `/api/v1/payments/pix-charges` (`POST`, `/:id/confirm` com lançamento automático no Financeiro, `/:id/cancel`, `/:id/receipt.pdf`)
   - `/api/v1/payments/card-transactions/reconcile` (conciliação em lote com lançamento opcional da soma das taxas na Categoria `2.08 — Taxas Bancárias, Maquininha e Impostos`)
   - `PUT /api/v1/fiscal/config`, `POST /api/v1/fiscal/documents`, `POST /api/v1/fiscal/documents/:id/cancel`, `GET /api/v1/fiscal/documents/:id/danfe.pdf`
   - Checkout do PDV (`/api/v1/pos/sales`) atualizado para selecionar a maquininha por pagamento, calcular MDR/D+dias, persistir `CardTransactionFeeLog` + `PixCharge`, e permitir emissão de NFC-e + download de DANFE direto no modal do comprovante.

4. **Interface Web (`apps/web/src/pages/finance/PixMaquininhasPage.tsx`):**
   - Central única acessível em `/financeiro/pagamentos` (`Pix/Maquininhas`, permissão `payments:manage`) com 4 abas: **Pix & BR Code**, **Maquininhas & Simulador**, **Conciliação de Cartões** e **Notas Fiscais & Parâmetros**.
