import {formatBRL} from './money.js';
import {shiftIsoDateDays} from './rentals.js';

// ============================================================================
// MAQUININHAS / PAYMENT TERMINALS & FEE CALCULATION
// ============================================================================

export type PaymentTerminalProvider =
  | 'MANUAL'
  | 'SUMUP'
  | 'MERCADO_PAGO'
  | 'STONE'
  | 'CIELO'
  | 'PAGSEGURO'
  | 'GETNET'
  | 'REDE'
  | 'OTHER';

export type CardBrandCode = 'VISA' | 'MASTERCARD' | 'ELO' | 'AMEX' | 'HIPERCARD' | 'OUTRA';

export const TERMINAL_PROVIDER_LABELS: Record<PaymentTerminalProvider, string> = {
  MANUAL: 'Maquininha Manual / Avulsa',
  SUMUP: 'SumUp',
  MERCADO_PAGO: 'Mercado Pago Point',
  STONE: 'Stone',
  CIELO: 'Cielo',
  PAGSEGURO: 'PagBank / PagSeguro',
  GETNET: 'Getnet',
  REDE: 'Rede',
  OTHER: 'Outra Adquirente',
};

export interface TerminalProviderPreset {
  provider: PaymentTerminalProvider;
  label: string;
  defaultName: string;
  debitFeeBps: number;
  credit1xFeeBps: number;
  creditInstallmentFeesBps: Record<string, number>;
  anticipationFeeBps: number;
  settlementDaysDebit: number;
  settlementDaysCredit: number;
  notes: string;
}

function buildInstallmentTable(start2xBps: number, stepBps: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (let n = 2; n <= 12; n++) {
    out[String(n)] = Math.min(2500, Math.round(start2xBps + (n - 2) * stepBps));
  }
  return out;
}

export const TERMINAL_PROVIDER_PRESETS: Record<PaymentTerminalProvider, TerminalProviderPreset> = {
  SUMUP: {
    provider: 'SUMUP',
    label: 'SumUp (Top / Solo / Total)',
    defaultName: 'SumUp Balcão',
    debitFeeBps: 190, // 1,90%
    credit1xFeeBps: 460, // 4,60%
    creditInstallmentFeesBps: buildInstallmentTable(610, 125),
    anticipationFeeBps: 0,
    settlementDaysDebit: 1,
    settlementDaysCredit: 1,
    notes: 'Plano D+1 referência SumUp. Ajuste conforme contrato da loja.',
  },
  MERCADO_PAGO: {
    provider: 'MERCADO_PAGO',
    label: 'Mercado Pago Point',
    defaultName: 'Point Balcão',
    debitFeeBps: 199,
    credit1xFeeBps: 474,
    creditInstallmentFeesBps: buildInstallmentTable(640, 130),
    anticipationFeeBps: 0,
    settlementDaysDebit: 0,
    settlementDaysCredit: 1,
    notes: 'Recebimento na hora / D+1 referência Point.',
  },
  STONE: {
    provider: 'STONE',
    label: 'Stone',
    defaultName: 'Stone Loja',
    debitFeeBps: 175,
    credit1xFeeBps: 389,
    creditInstallmentFeesBps: buildInstallmentTable(540, 110),
    anticipationFeeBps: 180,
    settlementDaysDebit: 1,
    settlementDaysCredit: 30,
    notes: 'Taxas base D+1 débito / D+30 crédito com antecipação configurável.',
  },
  CIELO: {
    provider: 'CIELO',
    label: 'Cielo',
    defaultName: 'Cielo Balcão',
    debitFeeBps: 189,
    credit1xFeeBps: 429,
    creditInstallmentFeesBps: buildInstallmentTable(590, 120),
    anticipationFeeBps: 190,
    settlementDaysDebit: 1,
    settlementDaysCredit: 30,
    notes: 'Referência padrão Cielo. Ajuste conforme negociação vigente.',
  },
  PAGSEGURO: {
    provider: 'PAGSEGURO',
    label: 'PagBank / PagSeguro',
    defaultName: 'Moderninha Balcão',
    debitFeeBps: 199,
    credit1xFeeBps: 499,
    creditInstallmentFeesBps: buildInstallmentTable(650, 130),
    anticipationFeeBps: 0,
    settlementDaysDebit: 0,
    settlementDaysCredit: 1,
    notes: 'Plano na hora / D+1 referência PagBank.',
  },
  GETNET: {
    provider: 'GETNET',
    label: 'Getnet',
    defaultName: 'Getnet Balcão',
    debitFeeBps: 185,
    credit1xFeeBps: 410,
    creditInstallmentFeesBps: buildInstallmentTable(570, 115),
    anticipationFeeBps: 175,
    settlementDaysDebit: 1,
    settlementDaysCredit: 30,
    notes: 'Referência padrão Getnet.',
  },
  REDE: {
    provider: 'REDE',
    label: 'Rede',
    defaultName: 'Rede Balcão',
    debitFeeBps: 185,
    credit1xFeeBps: 415,
    creditInstallmentFeesBps: buildInstallmentTable(575, 115),
    anticipationFeeBps: 180,
    settlementDaysDebit: 1,
    settlementDaysCredit: 30,
    notes: 'Referência padrão Rede.',
  },
  MANUAL: {
    provider: 'MANUAL',
    label: 'Maquininha Manual / Sem Integração',
    defaultName: 'Maquininha Principal',
    debitFeeBps: 190,
    credit1xFeeBps: 450,
    creditInstallmentFeesBps: buildInstallmentTable(600, 120),
    anticipationFeeBps: 0,
    settlementDaysDebit: 1,
    settlementDaysCredit: 1,
    notes: 'Lançamento assistido no PDV com cálculo automático de taxa líquida.',
  },
  OTHER: {
    provider: 'OTHER',
    label: 'Outra Adquirente',
    defaultName: 'Maquininha Secundária',
    debitFeeBps: 200,
    credit1xFeeBps: 460,
    creditInstallmentFeesBps: buildInstallmentTable(620, 120),
    anticipationFeeBps: 0,
    settlementDaysDebit: 1,
    settlementDaysCredit: 30,
    notes: 'Configure as taxas manuais conforme sua adquirente.',
  },
};

export function normalizeCreditInstallmentFeesBps(
  raw: unknown,
  credit1xFeeBps = 450,
): Record<string, number> {
  const result: Record<string, number> = {};
  let parsed: Record<string, unknown> = {};
  if (typeof raw === 'string') {
    try {
      const obj = JSON.parse(raw) as unknown;
      if (obj && typeof obj === 'object') parsed = obj as Record<string, unknown>;
    } catch {
      parsed = {};
    }
  } else if (raw && typeof raw === 'object') {
    parsed = raw as Record<string, unknown>;
  }

  for (let n = 2; n <= 12; n++) {
    const key = String(n);
    const val = Number(parsed[key]);
    if (Number.isFinite(val) && val >= 0 && val <= 5000) {
      result[key] = Math.round(val);
    } else {
      result[key] = Math.min(5000, Math.round(credit1xFeeBps + (n - 1) * 120));
    }
  }
  return result;
}

export interface PaymentTerminalFeeCalcInput {
  grossAmountCents: number;
  cardKind: 'DEBIT' | 'CREDIT';
  installments: number;
  debitFeeBps: number;
  credit1xFeeBps: number;
  creditInstallmentFeesBps: Record<string, number> | string;
  anticipationFeeBps?: number;
  passFeeToCustomer?: boolean;
  settlementDaysDebit?: number;
  settlementDaysCredit?: number;
  transactionDateIso?: string;
}

export interface PaymentTerminalFeeCalcResult {
  grossAmountCents: number;
  customerChargeCents: number;
  appliedFeeBps: number;
  anticipationFeeBps: number;
  totalFeeBps: number;
  mdrFeeCents: number;
  anticipationFeeCents: number;
  totalFeeCents: number;
  netAmountCents: number;
  installmentValueCents: number;
  settlementDays: number;
  expectedSettlementDate: string;
}

export function calculateCardTerminalFee(
  input: PaymentTerminalFeeCalcInput,
): PaymentTerminalFeeCalcResult {
  const baseAmount = Math.max(0, Math.round(input.grossAmountCents));
  const installments =
    input.cardKind === 'DEBIT'
      ? 1
      : Math.max(1, Math.min(12, Math.round(input.installments || 1)));

  const table = normalizeCreditInstallmentFeesBps(
    input.creditInstallmentFeesBps,
    input.credit1xFeeBps,
  );

  const appliedFeeBps =
    input.cardKind === 'DEBIT'
      ? Math.max(0, Math.round(input.debitFeeBps))
      : installments === 1
        ? Math.max(0, Math.round(input.credit1xFeeBps))
        : (table[String(installments)] ?? Math.max(0, Math.round(input.credit1xFeeBps)));

  const anticipationFeeBps =
    input.cardKind === 'CREDIT' ? Math.max(0, Math.round(input.anticipationFeeBps ?? 0)) : 0;

  const totalFeeBps = Math.min(4500, appliedFeeBps + anticipationFeeBps);

  const customerChargeCents =
    input.passFeeToCustomer && totalFeeBps > 0 && totalFeeBps < 4500 && baseAmount > 0
      ? Math.round((baseAmount * 10000) / (10000 - totalFeeBps))
      : baseAmount;

  const mdrFeeCents = Math.round((customerChargeCents * appliedFeeBps) / 10000);
  const anticipationFeeCents = Math.round((customerChargeCents * anticipationFeeBps) / 10000);
  const totalFeeCents = Math.min(customerChargeCents, mdrFeeCents + anticipationFeeCents);
  const netAmountCents = Math.max(0, customerChargeCents - totalFeeCents);

  const settlementDays =
    input.cardKind === 'DEBIT'
      ? Math.max(0, Math.round(input.settlementDaysDebit ?? 1))
      : Math.max(0, Math.round(input.settlementDaysCredit ?? 1));

  const txDate = input.transactionDateIso ?? new Date().toISOString().slice(0, 10);
  const expectedSettlementDate = shiftIsoDateDays(txDate, settlementDays);
  const installmentValueCents =
    installments > 0 ? Math.round(customerChargeCents / installments) : customerChargeCents;

  return {
    grossAmountCents: baseAmount,
    customerChargeCents,
    appliedFeeBps,
    anticipationFeeBps,
    totalFeeBps,
    mdrFeeCents,
    anticipationFeeCents,
    totalFeeCents,
    netAmountCents,
    installmentValueCents,
    settlementDays,
    expectedSettlementDate,
  };
}

// ============================================================================
// PIX BR CODE (EMV QRCPS / BACEN + CRC-16/CCITT-FALSE)
// ============================================================================

export type PixKeyType = 'CNPJ' | 'CPF' | 'EMAIL' | 'PHONE' | 'EVP';
export type PixChargeStatus = 'PENDING' | 'PAID' | 'CANCELLED' | 'EXPIRED';

export const PIX_KEY_TYPE_LABELS: Record<PixKeyType, string> = {
  CNPJ: 'CNPJ',
  CPF: 'CPF',
  EMAIL: 'E-mail',
  PHONE: 'Telefone (+55)',
  EVP: 'Chave Aleatória (EVP)',
};

export const PIX_CHARGE_STATUS_META: Record<
  PixChargeStatus,
  {label: string; tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral'}
> = {
  PENDING: {label: 'Aguardando Pagamento', tone: 'warning'},
  PAID: {label: 'Pago / Confirmado', tone: 'success'},
  CANCELLED: {label: 'Cancelada', tone: 'neutral'},
  EXPIRED: {label: 'Expirada', tone: 'danger'},
};

function sanitizeEmvAscii(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9 .\-/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizePixKey(pixKey: string, pixKeyType?: string | null): string {
  const trimmed = pixKey.trim();
  const type = (pixKeyType ?? '').toUpperCase();
  if (type === 'CPF' || type === 'CNPJ') {
    const digits = trimmed.replace(/\D/g, '');
    return digits || trimmed;
  }
  if (type === 'PHONE') {
    const digits = trimmed.replace(/\D/g, '');
    if (trimmed.startsWith('+')) return `+${digits}`;
    if (digits.length === 10 || digits.length === 11) return `+55${digits}`;
    if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13)) {
      return `+${digits}`;
    }
    return trimmed;
  }
  if (type === 'EMAIL') {
    return trimmed.toLowerCase();
  }
  return trimmed;
}

export function maskPixKey(pixKey: string): string {
  const clean = pixKey.trim();
  if (clean.length <= 6) return clean;
  if (clean.includes('@')) {
    const [user, domain] = clean.split('@');
    const prefix = (user ?? '').slice(0, 2);
    return `${prefix}***@${domain ?? ''}`;
  }
  return `${clean.slice(0, 4)}***${clean.slice(-4)}`;
}

function tlv(id: string, value: string): string {
  const len = String(value.length).padStart(2, '0');
  return `${id}${len}${value}`;
}

export function crc16CcittFalse(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function verifyPixBrCodeCrc(brCode: string): boolean {
  const idx = brCode.lastIndexOf('6304');
  if (idx < 0 || brCode.length < idx + 8) return false;
  const bodyPlusHeader = brCode.slice(0, idx + 4);
  const givenCrc = brCode.slice(idx + 4, idx + 8).toUpperCase();
  return crc16CcittFalse(bodyPlusHeader) === givenCrc;
}

export interface BuildPixBrCodeInput {
  pixKey: string;
  pixKeyType?: PixKeyType | string | null;
  merchantName: string;
  merchantCity: string;
  amountCents?: number | null;
  txId?: string | null;
  description?: string | null;
}

export function buildPixBrCodePayload(input: BuildPixBrCodeInput): string {
  const key = normalizePixKey(input.pixKey, input.pixKeyType).slice(0, 77);
  if (!key) {
    throw new Error('Chave Pix obrigatória para gerar o BR Code.');
  }

  const cleanName =
    sanitizeEmvAscii(input.merchantName).toUpperCase().slice(0, 25) || 'ZINC DECORACOES';
  const cleanCity =
    sanitizeEmvAscii(input.merchantCity).toUpperCase().slice(0, 15) || 'SAO PAULO';

  const cleanTxId =
    (input.txId ?? '***')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9]/g, '')
      .slice(0, 25) || '***';

  const cleanDesc = input.description
    ? sanitizeEmvAscii(input.description).slice(0, 36)
    : '';

  let guiAndKey = tlv('00', 'br.gov.bcb.pix') + tlv('01', key);
  if (cleanDesc && guiAndKey.length + 4 + cleanDesc.length <= 95) {
    guiAndKey += tlv('02', cleanDesc);
  }

  let body = '';
  body += tlv('00', '01'); // Payload Format Indicator
  body += tlv('01', '11'); // Static / Direct Point of Initiation
  body += tlv('26', guiAndKey);
  body += tlv('52', '0000'); // Merchant Category Code
  body += tlv('53', '986'); // Currency BRL
  if (typeof input.amountCents === 'number' && input.amountCents > 0) {
    body += tlv('54', (Math.round(input.amountCents) / 100).toFixed(2));
  }
  body += tlv('58', 'BR');
  body += tlv('59', cleanName);
  body += tlv('60', cleanCity);
  body += tlv('62', tlv('05', cleanTxId));
  body += '6304';

  const crc = crc16CcittFalse(body);
  return `${body}${crc}`;
}

// ============================================================================
// DOCUMENTOS FISCAIS (NFC-e / NF-e / NFS-e — ARQUITETURA OFFLINE-FIRST)
// ============================================================================

export type FiscalDocumentModel = 'NFCE' | 'NFE' | 'NFSE';
export type FiscalEnvironment = 'HOMOLOGATION' | 'PRODUCTION';
export type FiscalDocumentStatus = 'DRAFT' | 'ISSUED_OFFLINE' | 'AUTHORIZED' | 'CANCELLED' | 'REJECTED';

export const FISCAL_MODEL_LABELS: Record<FiscalDocumentModel, string> = {
  NFCE: 'NFC-e (Mod. 65 — Cupom Balcão)',
  NFE: 'NF-e (Mod. 55 — Nota de Produto)',
  NFSE: 'NFS-e (Serviços / Decoração)',
};

export const FISCAL_MODEL_CODES: Record<FiscalDocumentModel, string> = {
  NFCE: '65',
  NFE: '55',
  NFSE: '99',
};

export const FISCAL_ENVIRONMENT_LABELS: Record<FiscalEnvironment, string> = {
  HOMOLOGATION: 'Homologação (Testes / Sem validade jurídica)',
  PRODUCTION: 'Produção (Emissão oficial)',
};

export const FISCAL_STATUS_META: Record<
  FiscalDocumentStatus,
  {label: string; tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral'}
> = {
  DRAFT: {label: 'Rascunho', tone: 'neutral'},
  ISSUED_OFFLINE: {label: 'Emitida Offline (Contingência)', tone: 'warning'},
  AUTHORIZED: {label: 'Autorizada', tone: 'success'},
  CANCELLED: {label: 'Cancelada', tone: 'danger'},
  REJECTED: {label: 'Rejeitada', tone: 'danger'},
};

export const UF_IBGE_CODES: Record<string, string> = {
  RO: '11',
  AC: '12',
  AM: '13',
  RR: '14',
  PA: '15',
  AP: '16',
  TO: '17',
  MA: '21',
  PI: '22',
  CE: '23',
  RN: '24',
  PB: '25',
  PE: '26',
  AL: '27',
  SE: '28',
  BA: '29',
  MG: '31',
  ES: '32',
  RJ: '33',
  SP: '35',
  PR: '41',
  SC: '42',
  RS: '43',
  MS: '50',
  MT: '51',
  GO: '52',
  DF: '53',
};

export function calculateMod11Digit(digits43: string): string {
  const clean = digits43.replace(/\D/g, '').padStart(43, '0').slice(0, 43);
  let weight = 2;
  let sum = 0;
  for (let i = clean.length - 1; i >= 0; i--) {
    sum += Number(clean[i]!) * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  const mod = sum % 11;
  const dv = mod < 2 ? 0 : 11 - mod;
  return String(dv);
}

export interface BuildAccessKeyInput {
  uf?: string | null;
  yearMonthYYMM?: string | null;
  cnpj?: string | null;
  model: FiscalDocumentModel;
  series: number;
  documentNumber: number;
  emissionType?: number;
  numericCode?: number;
}

export function buildDeterministicFiscalAccessKey(input: BuildAccessKeyInput): string {
  const ufCode = UF_IBGE_CODES[(input.uf ?? 'SP').toUpperCase()] ?? '35';
  const now = new Date();
  const defaultYm = `${String(now.getUTCFullYear()).slice(-2)}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const ym = /^\d{4}$/.test(input.yearMonthYYMM ?? '') ? input.yearMonthYYMM! : defaultYm;
  const cnpj = (input.cnpj ?? '').replace(/\D/g, '').padStart(14, '0').slice(0, 14);
  const modCode = FISCAL_MODEL_CODES[input.model] ?? '65';
  const seriesStr = String(Math.max(0, Math.min(999, Math.round(input.series)))).padStart(3, '0');
  const numStr = String(Math.max(1, Math.min(999999999, Math.round(input.documentNumber)))).padStart(
    9,
    '0',
  );
  const tpEmis = String(Math.max(1, Math.min(9, Math.round(input.emissionType ?? 9)))); // 9 = offline/contingência NFC-e
  const rawCnf =
    input.numericCode ??
    ((Math.round(input.documentNumber) * 2654435761 + Math.round(input.series) * 1013904223) >>>
      0) %
      100000000;
  const cnf = String(Math.abs(rawCnf)).padStart(8, '0').slice(0, 8);

  const key43 = `${ufCode}${ym}${cnpj}${modCode}${seriesStr}${numStr}${tpEmis}${cnf}`;
  const dv = calculateMod11Digit(key43);
  return `${key43}${dv}`;
}

export function formatFiscalAccessKey(accessKey: string): string {
  const clean = accessKey.replace(/\D/g, '');
  return clean.replace(/(.{4})/g, '$1 ').trim();
}

export interface FiscalDocumentLineItem {
  code: string;
  name: string;
  ncm: string;
  cfop: string;
  csosn: string;
  unit: string;
  quantity: number;
  unitPriceCents: number;
  discountCents: number;
  totalCents: number;
}

export interface FiscalDocumentTotalsResult {
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  estimatedFederalTaxCents: number;
  estimatedStateTaxCents: number;
  estimatedMunicipalTaxCents: number;
  estimatedTotalTaxCents: number;
}

export function calculateFiscalDocumentTotals(
  items: FiscalDocumentLineItem[],
  model: FiscalDocumentModel,
  globalDiscountCents = 0,
): FiscalDocumentTotalsResult {
  const subtotalCents = items.reduce(
    (sum, item) => sum + Math.max(0, Math.round(item.totalCents + (item.discountCents || 0))),
    0,
  );
  const itemDiscounts = items.reduce(
    (sum, item) => sum + Math.max(0, Math.round(item.discountCents || 0)),
    0,
  );
  const discountCents = Math.min(subtotalCents, itemDiscounts + Math.max(0, Math.round(globalDiscountCents)));
  const totalCents = Math.max(0, subtotalCents - discountCents);

  // Alíquotas aproximadas referência IBPT / Simples Nacional (Lei 12.741/2012)
  const federalRate = model === 'NFSE' ? 0.065 : 0.042;
  const stateRate = model === 'NFSE' ? 0 : 0.12;
  const municipalRate = model === 'NFSE' ? 0.03 : 0;

  const estimatedFederalTaxCents = Math.round(totalCents * federalRate);
  const estimatedStateTaxCents = Math.round(totalCents * stateRate);
  const estimatedMunicipalTaxCents = Math.round(totalCents * municipalRate);
  const estimatedTotalTaxCents =
    estimatedFederalTaxCents + estimatedStateTaxCents + estimatedMunicipalTaxCents;

  return {
    subtotalCents,
    discountCents,
    totalCents,
    estimatedFederalTaxCents,
    estimatedStateTaxCents,
    estimatedMunicipalTaxCents,
    estimatedTotalTaxCents,
  };
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export interface BuildFiscalXmlInput {
  model: FiscalDocumentModel;
  environment: FiscalEnvironment;
  accessKey: string;
  series: number;
  documentNumber: number;
  issuedAtIso: string;
  issuerName: string;
  issuerLegalName?: string | null;
  issuerCnpj?: string | null;
  issuerStateRegistration?: string | null;
  issuerUf?: string | null;
  customerName?: string | null;
  customerDocument?: string | null;
  items: FiscalDocumentLineItem[];
  totalCents: number;
  discountCents: number;
  paymentSummaryLabel: string;
  natureOfOperation: string;
}

export function buildFiscalXmlPreview(input: BuildFiscalXmlInput): string {
  const modCode = FISCAL_MODEL_CODES[input.model];
  const tpAmb = input.environment === 'PRODUCTION' ? '1' : '2';
  const cnpj = (input.issuerCnpj ?? '').replace(/\D/g, '').padStart(14, '0');
  const destDoc = (input.customerDocument ?? '').replace(/\D/g, '');
  const destTag =
    destDoc.length === 14
      ? `<CNPJ>${destDoc}</CNPJ>`
      : destDoc.length === 11
        ? `<CPF>${destDoc}</CPF>`
        : '';

  const detXml = input.items
    .map(
      (item, idx) => `    <det nItem="${idx + 1}">
      <prod>
        <cProd>${escapeXml(item.code)}</cProd>
        <xProd>${escapeXml(item.name)}</xProd>
        <NCM>${escapeXml(item.ncm)}</NCM>
        <CFOP>${escapeXml(item.cfop)}</CFOP>
        <uCom>${escapeXml(item.unit)}</uCom>
        <qCom>${item.quantity.toFixed(2)}</qCom>
        <vUnCom>${(item.unitPriceCents / 100).toFixed(2)}</vUnCom>
        <vProd>${((item.totalCents + item.discountCents) / 100).toFixed(2)}</vProd>
        <vDesc>${(item.discountCents / 100).toFixed(2)}</vDesc>
      </prod>
      <imposto>
        <ICMS><ICMSSN><CSOSN>${escapeXml(item.csosn)}</CSOSN></ICMSSN></ICMS>
      </imposto>
    </det>`,
    )
    .join('\n');

  const rootTag = input.model === 'NFSE' ? 'CompNfse' : 'NFe';
  return `<?xml version="1.0" encoding="UTF-8"?>
<${rootTag} xmlns="http://www.portalfiscal.inf.br/nfe">
  <infNFe Id="NFe${input.accessKey}" versao="4.00">
    <ide>
      <cUF>${UF_IBGE_CODES[(input.issuerUf ?? 'SP').toUpperCase()] ?? '35'}</cUF>
      <natOp>${escapeXml(input.natureOfOperation)}</natOp>
      <mod>${modCode}</mod>
      <serie>${input.series}</serie>
      <nNF>${input.documentNumber}</nNF>
      <dhEmi>${escapeXml(input.issuedAtIso)}</dhEmi>
      <tpAmb>${tpAmb}</tpAmb>
    </ide>
    <emit>
      <CNPJ>${cnpj}</CNPJ>
      <xNome>${escapeXml(input.issuerLegalName || input.issuerName)}</xNome>
      <xFant>${escapeXml(input.issuerName)}</xFant>
      <IE>${escapeXml(input.issuerStateRegistration || 'ISENTO')}</IE>
    </emit>
    <dest>
      ${destTag}
      <xNome>${escapeXml(input.customerName || 'CONSUMIDOR FINAL')}</xNome>
    </dest>
${detXml}
    <total>
      <ICMSTot>
        <vDesc>${(input.discountCents / 100).toFixed(2)}</vDesc>
        <vNF>${(input.totalCents / 100).toFixed(2)}</vNF>
      </ICMSTot>
    </total>
    <pag>
      <xPag>${escapeXml(input.paymentSummaryLabel)} (${formatBRL(input.totalCents)})</xPag>
    </pag>
  </infNFe>
</${rootTag}>`;
}
