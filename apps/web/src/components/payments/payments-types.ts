import type {
  FiscalDocumentLineItem,
  FiscalDocumentModel,
  FiscalDocumentStatus,
  FiscalEnvironment,
  PaymentTerminalProvider,
  PixChargeStatus,
  PixKeyType,
} from '@zinc/shared';
import {fetchAuthenticatedFile} from '../../lib/api.js';

export interface PaymentTerminalItem {
  id: string;
  name: string;
  provider: PaymentTerminalProvider;
  providerLabel: string;
  serialNumber: string | null;
  identifierCode: string | null;
  destinationAccountId: string | null;
  destinationAccountName: string | null;
  debitFeeBps: number;
  credit1xFeeBps: number;
  creditInstallmentFeesBps: Record<string, number>;
  anticipationFeeBps: number;
  settlementDaysDebit: number;
  settlementDaysCredit: number;
  passFeeToCustomer: boolean;
  hasApiKey: boolean;
  apiKeyLast4: string | null;
  notes: string | null;
  isDefault: boolean;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PixChargeItem {
  id: string;
  code: string;
  txId: string;
  status: PixChargeStatus;
  amountCents: number;
  description: string;
  pixKeyType: string;
  pixKey: string;
  merchantName: string;
  merchantCity: string;
  brCodePayload: string;
  terminalId: string | null;
  terminalName: string | null;
  accountId: string | null;
  accountName: string | null;
  customerId: string | null;
  customerName: string | null;
  customerDocument: string | null;
  posSaleId: string | null;
  posSaleCode: string | null;
  financeEntryId: string | null;
  financeEntryCode: string | null;
  expiresAt: string | null;
  paidAt: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  confirmedByName: string | null;
  createdByName: string | null;
  createdAt: string;
}

export interface CardTransactionFeeLogItem {
  id: string;
  terminalId: string | null;
  terminalName: string;
  provider: PaymentTerminalProvider;
  posSaleId: string | null;
  posSaleCode: string | null;
  customerName: string | null;
  cardKind: 'DEBIT' | 'CREDIT';
  cardBrand: string | null;
  installments: number;
  authorizationCode: string | null;
  grossAmountCents: number;
  appliedFeeBps: number;
  feeCents: number;
  netAmountCents: number;
  transactionDate: string;
  expectedSettlementDate: string;
  reconciliationStatus: 'PENDING' | 'RECONCILED';
  reconciledAt: string | null;
  reconciledByName: string | null;
  expenseFinanceEntryId: string | null;
  expenseFinanceEntryCode: string | null;
  createdAt: string;
}

export type FiscalCertificateStatus = 'NOT_CONFIGURED' | 'VALID' | 'EXPIRING_SOON' | 'EXPIRED';

export interface FiscalConfigItem {
  id: string;
  environment: FiscalEnvironment;
  defaultModel: FiscalDocumentModel;
  nfceSeries: number;
  nfceNextNumber: number;
  nfeSeries: number;
  nfeNextNumber: number;
  nfseSeries: number;
  nfseNextNumber: number;
  cscId: string | null;
  hasCscToken: boolean;
  cscTokenLast4: string | null;
  certificateSubject: string | null;
  certificateExpiresAt: string | null;
  certificateStatus: FiscalCertificateStatus;
  defaultCfopSale: string;
  defaultNcm: string;
  defaultCsosn: string;
  defaultServiceCode: string;
  natureOfOperation: string;
  autoOfferOnPos: boolean;
  updatedByName: string | null;
  updatedAt: string;
}

export interface FiscalDocumentItem {
  id: string;
  code: string;
  model: FiscalDocumentModel;
  environment: FiscalEnvironment;
  status: FiscalDocumentStatus;
  series: number;
  documentNumber: number;
  accessKey: string;
  protocolNumber: string | null;
  natureOfOperation: string;
  posSaleId: string | null;
  posSaleCode: string | null;
  customerId: string | null;
  customerName: string | null;
  customerDocument: string | null;
  items: FiscalDocumentLineItem[];
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  estimatedFederalTaxCents: number;
  estimatedStateTaxCents: number;
  estimatedMunicipalTaxCents: number;
  estimatedTotalTaxCents: number;
  paymentSummaryLabel: string;
  xmlContent: string;
  qrConsultUrl: string | null;
  issuedAt: string;
  cancelledAt: string | null;
  cancellationReason: string | null;
  cancelledByName: string | null;
  createdByName: string | null;
}

export interface PaymentsBootstrapResponse {
  company: {
    tradeName: string;
    legalName: string | null;
    cnpj: string | null;
    stateRegistration: string | null;
    city: string | null;
    state: string | null;
    phone: string | null;
    address: string | null;
    pixKeyType: PixKeyType | string | null;
    pixKey: string | null;
    pixReceiverName: string | null;
    pixCity: string | null;
  };
  accounts: Array<{
    id: string;
    name: string;
    accountType: string;
    balanceCents: number;
    pixKey: string | null;
    isDefault: boolean;
  }>;
  customers: Array<{
    id: string;
    name: string;
    document: string | null;
    phone: string | null;
  }>;
  terminals: PaymentTerminalItem[];
  pixCharges: PixChargeItem[];
  cardFeeLogs: CardTransactionFeeLogItem[];
  fiscalConfig: FiscalConfigItem;
  fiscalDocuments: FiscalDocumentItem[];
  recentPosSales: Array<{
    id: string;
    code: string;
    customerName: string | null;
    customerDocument: string | null;
    totalCents: number;
    createdAt: string;
    activeFiscalDocCode: string | null;
  }>;
  summary: {
    activeTerminalsCount: number;
    pendingPixCount: number;
    pendingPixCents: number;
    paidPixCents: number;
    pendingCardCount: number;
    pendingCardGrossCents: number;
    pendingCardFeeCents: number;
    pendingCardNetCents: number;
    fiscalIssuedCount: number;
    fiscalCancelledCount: number;
  };
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function downloadPixReceiptPdf(chargeId: string, chargeCode: string): Promise<void> {
  const {blob, filename} = await fetchAuthenticatedFile(
    `/api/v1/payments/pix-charges/${chargeId}/receipt.pdf`,
  );
  triggerBlobDownload(blob, filename || `${chargeCode}-pix.pdf`);
}

export async function downloadFiscalDanfePdf(docId: string, docCode: string): Promise<void> {
  const {blob, filename} = await fetchAuthenticatedFile(
    `/api/v1/fiscal/documents/${docId}/danfe.pdf`,
  );
  triggerBlobDownload(blob, filename || `${docCode}-danfe.pdf`);
}
