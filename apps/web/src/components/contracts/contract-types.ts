import type {
  ContractClauseCategory,
  ContractSignatureMethod,
  ContractStatus,
  ContractType,
} from '@zinc/shared';
import {fetchAuthenticatedFile} from '../../lib/api.js';

export interface ContractClauseRecord {
  id: string;
  code: string;
  title: string;
  category: ContractClauseCategory;
  body: string;
  sortOrder: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ContractTemplateRecord {
  id: string;
  code: string;
  name: string;
  contractType: ContractType;
  description: string | null;
  body: string;
  isDefault: boolean;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ContractItemRecord {
  itemType: 'RENTAL_MODEL' | 'KIT' | 'PRODUCT' | 'SERVICE' | 'CUSTOM';
  rentalModelId: string | null;
  kitId: string | null;
  productId: string | null;
  serviceId: string | null;
  code: string;
  name: string;
  quantity: number;
  days: number;
  unitPriceCents: number;
  discountCents: number;
  totalCents: number;
  depositCents: number;
  replacementValueCents: number;
  lateFeeDailyCents: number;
  photoDataUrl?: string | null;
}

export interface ContractSummaryRecord {
  id: string;
  code: string;
  contractType: ContractType;
  originType: string;
  status: ContractStatus;
  versionNumber: number;
  templateId: string | null;
  customerId: string;
  quoteId: string | null;
  rentalOrderId: string | null;
  financeEntryId: string | null;
  customerName: string;
  customerDocument: string | null;
  customerPhone: string | null;
  customerEmail: string | null;
  pickupDate: string | null;
  pickupTime: string | null;
  returnDate: string | null;
  returnTime: string | null;
  deliveryMode: string;
  totalCents: number;
  depositCents: number;
  signalCents: number;
  paymentMethod: string;
  installmentCount: number;
  paymentSummary: string | null;
  sentAt: string | null;
  sentChannel: string | null;
  signTokenExpiresAt: string | null;
  signatureMethod: ContractSignatureMethod | null;
  signedAt: string | null;
  signerName: string | null;
  physicalAttachmentName: string | null;
  signedDocumentHash: string | null;
  activatedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  cancellationFeeCents: number;
  addendaCount: number;
  versionsCount: number;
  isUnsignedAlert: boolean;
  isExpiringSoon: boolean;
  isOverdueReturn: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ContractVersionRecord {
  id: string;
  versionNumber: number;
  changeType: string;
  reason: string | null;
  renderedBody: string;
  totalCents: number;
  depositCents: number;
  contentHashSha256: string;
  actorName: string | null;
  createdAt: string;
}

export interface ContractAddendumRecord {
  id: string;
  code: string;
  addendumNumber: number;
  title: string;
  reason: string;
  previousTotalCents: number;
  newTotalCents: number;
  previousDepositCents: number;
  newDepositCents: number;
  previousPickupDate: string | null;
  newPickupDate: string | null;
  previousReturnDate: string | null;
  newReturnDate: string | null;
  financeAdjusted: boolean;
  actorName: string | null;
  createdAt: string;
}

export interface ContractDetailRecord extends ContractSummaryRecord {
  customerAddress: string | null;
  sellerName: string | null;
  eventDate: string | null;
  deliveryAddress: string | null;
  eventTheme: string | null;
  subtotalCents: number;
  discountCents: number;
  serviceFeeCents: number;
  firstDueDate: string | null;
  lateFeeRuleText: string | null;
  renderedBody: string;
  contentHashSha256: string | null;
  signerDocument: string | null;
  signedIp: string | null;
  signatureImageDataUrl: string | null;
  physicalAttachmentId: string | null;
  distratoNotes: string | null;
  items: ContractItemRecord[];
  checklist: string[];
  template: {id: string; code: string; name: string; contractType: string} | null;
  quote: {id: string; code: string; status: string} | null;
  rentalOrder: {
    id: string;
    code: string;
    status: string;
    allocations: Array<{id: string; unitAssetCode: string; status: string}>;
  } | null;
  financeEntry: {
    id: string;
    code: string;
    totalCents: number;
    installments: Array<{
      id: string;
      installmentNumber: number;
      totalInstallments: number;
      dueDate: string;
      amountCents: number;
      paidCents: number;
      status: string;
    }>;
  } | null;
  versions: ContractVersionRecord[];
  addenda: ContractAddendumRecord[];
}

export async function downloadContractPdf(contractId: string, contractCode: string): Promise<void> {
  const {blob, filename} = await fetchAuthenticatedFile(`/api/v1/contracts/${contractId}/pdf`);
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename || `contrato-${contractCode}.pdf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function printContractPdf(contractId: string): Promise<void> {
  const {blob} = await fetchAuthenticatedFile(`/api/v1/contracts/${contractId}/pdf`);
  const url = URL.createObjectURL(blob);
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.src = url;
  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } catch {
      // fallback: usuário pode usar download se navegador bloquear impressão em iframe
    }
    setTimeout(() => {
      iframe.remove();
      URL.revokeObjectURL(url);
    }, 60_000);
  };
  document.body.appendChild(iframe);
}
