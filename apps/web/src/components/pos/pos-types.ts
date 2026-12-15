import type {
  PosCartItemType,
  PosClosingDiffResult,
  PosPaymentMethodCode,
  PosSaleKind,
  PosSaleStatus,
} from '@zinc/shared';

export interface PosFinanceAccount {
  id: string;
  name: string;
  accountType: string;
  balanceCents: number;
  isDefault: boolean;
}

export interface PosCatalogProduct {
  id: string;
  sku: string;
  name: string;
  categoryId: string | null;
  categoryName: string;
  salePriceCents: number;
  regularPriceCents: number;
  promoActive: boolean;
  currentStockQty: number;
  unit: string;
  salesCount: number;
  photoDataUrl: string | null;
  barcodes: string[];
  variants: Array<{
    id: string;
    sku: string;
    barcode: string | null;
    color: string | null;
    size: string | null;
    salePriceOverrideCents: number | null;
    currentStockQty: number;
  }>;
}

export interface PosCatalogRentalModel {
  id: string;
  code: string;
  name: string;
  categoryId: string | null;
  categoryName: string;
  dailyPriceCents: number;
  weekendPriceCents: number | null;
  weeklyPriceCents: number | null;
  depositCents: number;
  totalUnits: number;
  availableUnitsNow: number;
  photoDataUrl: string | null;
}

export interface PosCatalogKit {
  id: string;
  code: string;
  name: string;
  kitType: string;
  rentalPriceCents: number;
  salePriceCents: number;
  depositCents: number;
  photoDataUrl: string | null;
  itemsCount: number;
}

export interface PosCatalogService {
  id: string;
  code: string;
  name: string;
  priceCents: number;
  serviceType: string;
}

export interface PosBootstrapPayload {
  openSession: {
    id: string;
    code: string;
    registerName: string;
    accountId: string;
    operatorUserId: string;
    operatorName: string;
    status: 'OPEN' | 'CLOSED';
    openingFloatCents: number;
    expectedCashCents: number;
    openedAt: string;
    account?: {id: string; name: string; accountType: string};
    liveSummary?: {
      salesCount: number;
      cancelledCount: number;
      returnsCount: number;
      grossSalesCents: number;
      netSalesCents: number;
      expectedCashCents: number;
      expectedTotalCents: number;
    };
  } | null;
  suspendedCount: number;
  accounts: PosFinanceAccount[];
  categories: Array<{id: string; kind: string; name: string; colorHex: string}>;
  sellers: Array<{id: string; name: string; jobTitle: string | null}>;
  company: {
    tradeName: string;
    legalName: string | null;
    cnpj: string | null;
    phone: string | null;
    city?: string | null;
    pixKeyType?: string | null;
    pixKey?: string | null;
    pixReceiverName?: string | null;
    pixCity?: string | null;
    receiptFooterText: string | null;
  } | null;
  terminals?: Array<{
    id: string;
    name: string;
    provider: string;
    debitFeeBps: number;
    credit1xFeeBps: number;
    creditInstallmentFeesBps: Record<string, number>;
    anticipationFeeBps: number;
    settlementDaysDebit: number;
    settlementDaysCredit: number;
    passFeeToCustomer: boolean;
    isDefault: boolean;
  }>;
  fiscalConfig?: {
    environment: string;
    defaultModel: string;
    autoOfferOnPos: boolean;
  };
  pendingQuotes: Array<{
    id: string;
    code: string;
    kind: string;
    status: string;
    customerId: string | null;
    customerName: string;
    customerPhone: string | null;
    pickupDate: string;
    pickupTime: string;
    returnDate: string;
    returnTime: string;
    discountCents: number;
    totalCents: number;
    depositCents: number;
    customer: {
      id: string;
      name: string;
      document: string | null;
      creditLimitCents: number;
      creditBalanceCents: number;
      status: string;
    } | null;
    items: Array<{
      id: string;
      itemType: 'RENTAL_MODEL' | 'KIT' | 'PRODUCT' | 'SERVICE';
      rentalModelId: string | null;
      kitId: string | null;
      productId: string | null;
      productVariantId: string | null;
      serviceId: string | null;
      code: string;
      name: string;
      quantity: number;
      days: number;
      unitPriceCents: number;
      discountCents: number;
      depositCents: number;
      photoDataUrl: string | null;
    }>;
  }>;
  pendingCustomOrders?: Array<{
    id: string;
    code: string;
    orderType: string;
    stage: string;
    customerId: string;
    customerName: string;
    customerPhone: string | null;
    title: string;
    dueDate: string;
    dueTime: string;
    totalCents: number;
    signalPaidCents: number;
    remainingCents: number;
  }>;
  catalog: {
    products: PosCatalogProduct[];
    rentalModels: PosCatalogRentalModel[];
    kits: PosCatalogKit[];
    services: PosCatalogService[];
  };
}

export interface PosCartItem {
  localId: string;
  itemType: PosCartItemType;
  productId?: string | null;
  productVariantId?: string | null;
  rentalModelId?: string | null;
  kitId?: string | null;
  serviceId?: string | null;
  code: string;
  name: string;
  variantLabel?: string | null;
  quantity: number;
  unitPriceCents: number;
  discountCents: number;
  depositUnitCents?: number;
  photoDataUrl?: string | null;
  isRental?: boolean;
}

export interface PosSaleRecord {
  id: string;
  code: string;
  status: PosSaleStatus;
  kind: PosSaleKind;
  sessionId: string | null;
  customerId: string | null;
  customerName: string;
  customerDocument: string | null;
  customerPhone: string | null;
  sellerName: string | null;
  quoteId: string | null;
  rentalOrderId: string | null;
  customOrderId?: string | null;
  contractId: string | null;
  financeEntryId: string | null;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  paidCents: number;
  changeCents: number;
  creditUsedCents: number;
  crediarioCents: number;
  depositCents: number;
  discountApprovedBy: string | null;
  cancelledBy: string | null;
  cancelReason: string | null;
  cancelledAt: string | null;
  notes: string | null;
  operatorName: string | null;
  createdAt: string;
  items: Array<{
    id: string;
    itemType: PosCartItemType;
    code: string;
    name: string;
    variantLabel: string | null;
    quantity: number;
    days: number;
    unitPriceCents: number;
    discountCents: number;
    totalCents: number;
    returnedQty: number;
    isRental: boolean;
  }>;
  payments: Array<{
    id: string;
    paymentMethod: PosPaymentMethodCode;
    providerCode: string;
    terminalId?: string | null;
    terminalName?: string | null;
    cardBrand?: string | null;
    authorizationCode?: string | null;
    amountCents: number;
    netAmountCents: number;
    feeCents?: number;
    installments: number;
    changeCents: number;
    status: string;
  }>;
  fiscalDocuments?: Array<{
    id: string;
    code: string;
    model: string;
    environment: string;
    status: string;
    series: number;
    documentNumber: number;
    accessKey: string;
    issuedAt: string;
  }>;
  rentalOrder?: {id: string; code: string; status: string; pickupDate: string; returnDate: string} | null;
  contract?: {id: string; code: string; status: string} | null;
  returns?: Array<{
    id: string;
    code: string;
    reason: string;
    refundMode: string;
    totalRefundCents: number;
    createdAt: string;
  }>;
}

export interface PosSessionRecord {
  id: string;
  code: string;
  registerName: string;
  accountId: string;
  operatorName: string;
  status: 'OPEN' | 'CLOSED';
  openingFloatCents: number;
  expectedCashCents: number;
  countedCashCents: number;
  differenceCents: number;
  openedAt: string;
  closedAt: string | null;
  closedByName: string | null;
  account: {id: string; name: string; accountType: string};
  _count?: {sales: number; movements: number; returns: number};
}

export interface PosClosingReport {
  reportKind: 'X' | 'Z';
  salesCount: number;
  cancelledCount: number;
  returnsCount: number;
  grossSalesCents: number;
  discountsCents: number;
  netSalesCents: number;
  closingSummary: PosClosingDiffResult;
}

export interface SupervisorAuthPayload {
  email?: string | null;
  credential: string;
}

export function playPosBeep(kind: 'ok' | 'warn' | 'error' = 'ok'): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = kind === 'error' ? 'sawtooth' : 'sine';
    osc.frequency.value = kind === 'ok' ? 1040 : kind === 'warn' ? 720 : 320;
    gain.gain.setValueAtTime(0.045, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + (kind === 'error' ? 0.22 : 0.09));
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + (kind === 'error' ? 0.24 : 0.1));
    osc.onended = () => {
      void ctx.close();
    };
  } catch {
    // Sem audio disponivel no ambiente; ignorar silenciosamente
  }
}
