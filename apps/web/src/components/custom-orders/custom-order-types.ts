import type {
  AttachmentCategory,
  CustomOrderDelayResult,
  CustomOrderDeliveryMode,
  CustomOrderPdfKind,
  CustomOrderStage,
  CustomOrderType,
  FinancePaymentMethod,
} from '@zinc/shared';
import {fetchAuthenticatedFile} from '../../lib/api.js';

export interface CustomOrderBootstrapEmployee {
  id: string;
  name: string;
  jobTitle: string | null;
  isSeller: boolean;
}

export interface CustomOrderBootstrapAccount {
  id: string;
  name: string;
  accountType: string;
  currentBalanceCents: number;
  isDefault: boolean;
}

export interface CustomOrderBootstrapConsumable {
  id: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  usageUnit: string;
  conversionFactor: number;
  currentStockQty: number;
  minStockQty: number;
  costCents: number;
  usageUnitCostCents: number;
  location: string | null;
  lots: Array<{
    id: string;
    lotCode: string;
    expiresAt: string | null;
    remainingQty: number;
    location: string | null;
  }>;
}

export interface CustomOrderBootstrapResponse {
  companyName: string;
  employees: CustomOrderBootstrapEmployee[];
  accounts: CustomOrderBootstrapAccount[];
  consumables: CustomOrderBootstrapConsumable[];
}

export interface CustomOrderSummary {
  id: string;
  code: string;
  orderType: CustomOrderType;
  stage: CustomOrderStage;
  customerId: string;
  customerName: string;
  customerPhone: string | null;
  assignedEmployeeId: string | null;
  assignedName: string | null;
  sellerEmployeeId: string | null;
  sellerName: string | null;
  title: string;
  description: string;
  colorsPalette: string | null;
  theme: string | null;
  dimensionsText: string | null;
  deliveryMode: CustomOrderDeliveryMode;
  deliveryAddress: string | null;
  dueDate: string;
  dueTime: string;
  startedAt: string | null;
  readyAt: string | null;
  deliveredAt: string | null;
  closedAt: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  deliveredToName: string | null;
  deliveryNotes: string | null;
  subtotalCents: number;
  discountCents: number;
  extraFeeCents: number;
  totalCents: number;
  signalPaidCents: number;
  remainingCents: number;
  paymentMethod: string;
  accountId: string | null;
  installmentCount: number;
  materialCostCents: number;
  extraCostCents: number;
  totalCostCents: number;
  profitCents: number;
  marginBps: number;
  financeEntryId: string | null;
  contractId: string | null;
  posSaleId: string | null;
  notes: string | null;
  createdByUserId: string | null;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
  delay: CustomOrderDelayResult;
  materialsCount: number;
  contractsCount: number;
  attachmentsCount: number;
}

export interface CustomOrderListResponse {
  todayIso: string;
  summary: {
    totalCount: number;
    receivedCount: number;
    inProductionCount: number;
    readyCount: number;
    deliveredCount: number;
    closedCount: number;
    cancelledCount: number;
    overdueCount: number;
    dueTodayCount: number;
    pendingReceivableCents: number;
    totalRevenueCents: number;
    totalCostCents: number;
    totalProfitCents: number;
    avgMarginBps: number;
  };
  customOrders: CustomOrderSummary[];
}

export interface CustomOrderMaterialRow {
  id: string;
  customOrderId: string;
  consumableId: string;
  lotId: string | null;
  sku: string;
  name: string;
  usageUnit: string;
  quantityUsed: number;
  unitCostCents: number;
  totalCostCents: number;
  notes: string | null;
  actorUserId: string | null;
  actorName: string | null;
  reversedAt: string | null;
  createdAt: string;
  consumable: {
    id: string;
    sku: string;
    name: string;
    usageUnit: string;
    currentStockQty: number;
  };
  lot: {
    id: string;
    lotCode: string;
    expiresAt: string | null;
  } | null;
}

export interface CustomOrderEventRow {
  id: string;
  customOrderId: string;
  fromStage: string | null;
  toStage: string;
  actionLabel: string;
  notes: string | null;
  actorUserId: string | null;
  actorName: string | null;
  createdAt: string;
}

export interface CustomOrderDetail extends CustomOrderSummary {
  customer: {
    id: string;
    name: string;
    document: string | null;
    phones: Array<{id: string; phone: string; isWhatsapp: boolean; isPrimary: boolean}>;
    emails: Array<{id: string; email: string; isPrimary: boolean}>;
    addresses: Array<{
      id: string;
      addressType: string;
      street: string;
      number: string;
      neighborhood: string;
      city: string;
      state: string;
    }>;
  };
  materials: CustomOrderMaterialRow[];
  events: CustomOrderEventRow[];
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
      settledAt: string | null;
      settlements: Array<{
        id: string;
        paymentMethod: string;
        settledDate: string;
        totalCents: number;
        notes: string | null;
        actorName: string | null;
        account: {id: string; name: string} | null;
      }>;
    }>;
  } | null;
  contracts: Array<{
    id: string;
    code: string;
    status: string;
    totalCents: number;
    signedAt: string | null;
    createdAt: string;
  }>;
  posSales: Array<{
    id: string;
    code: string;
    status: string;
    totalCents: number;
    paidCents: number;
    createdAt: string;
  }>;
  attachments: Array<{
    id: string;
    title: string;
    originalName: string;
    category: AttachmentCategory;
    mimeType: string;
    sizeBytes: number;
    createdAt: string;
  }>;
  whatsappUrl: string | null;
}

export const CUSTOM_ORDER_PAYMENT_METHODS: Array<{value: FinancePaymentMethod; label: string}> = [
  {value: 'PIX', label: 'Pix'},
  {value: 'DINHEIRO', label: 'Dinheiro'},
  {value: 'CARTAO_DEBITO', label: 'Cartão de Débito'},
  {value: 'CARTAO_CREDITO', label: 'Cartão de Crédito'},
  {value: 'TRANSFERENCIA', label: 'Transferência Bancária'},
  {value: 'BOLETO', label: 'Boleto'},
  {value: 'CREDIARIO', label: 'Crediário Loja'},
  {value: 'OUTRA', label: 'Outra Forma'},
];

export async function downloadCustomOrderPdf(
  orderId: string,
  orderCode: string,
  kind: CustomOrderPdfKind,
): Promise<void> {
  const {blob, filename} = await fetchAuthenticatedFile(
    `/api/v1/custom-orders/${orderId}/receipt.pdf?kind=${kind}`,
  );
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    const prefix = kind === 'DELIVERY_PROOF' ? 'comprovante-entrega' : 'recibo-encomenda';
    link.download = filename || `${prefix}-${orderCode}.pdf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}
