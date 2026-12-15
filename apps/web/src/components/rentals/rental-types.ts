import type {
  QuoteKind,
  QuoteStatus,
  RentalAvailabilityRules,
  RentalChargeStatus,
  RentalChargeType,
  RentalDeliveryMode,
  RentalMaintenanceKind,
  RentalMaintenanceStatus,
  RentalReturnCondition,
  RentalStatus,
} from '@zinc/shared';
import {fetchAuthenticatedFile} from '../../lib/api.js';

export interface CatalogSearchResultItem {
  itemType: 'RENTAL_MODEL' | 'KIT' | 'PRODUCT' | 'SERVICE';
  id: string;
  code: string;
  name: string;
  subtitle: string;
  priceCents: number;
  weekendPriceCents: number | null;
  weekPriceCents: number | null;
  depositCents: number;
  photoDataUrl: string | null;
}

export interface CustomerQuickRef {
  id: string;
  name: string;
  document: string | null;
  status: string;
  phones: Array<{id: string; phone: string; isPrimary: boolean; isWhatsapp: boolean}>;
  emails: Array<{id: string; email: string; isPrimary: boolean}>;
  addresses: Array<{
    id: string;
    street: string;
    number: string;
    neighborhood: string;
    city: string;
    state: string;
    isPrimary: boolean;
  }>;
}

export interface AvailabilityConflictItem {
  sourceType: 'RENTAL_ORDER' | 'PROVISIONAL_QUOTE' | 'MAINTENANCE' | 'UNAVAILABLE_STATUS' | 'LOW_STOCK';
  referenceCode: string;
  description: string;
  unitAssetCode?: string;
}

export interface AvailabilityCheckResponse {
  allAvailable: boolean;
  items: Array<{
    itemType: string;
    code: string;
    name: string;
    requestedQty: number;
    availableQty: number;
    isAvailable: boolean;
    assignedUnitIds: string[];
    assignedUnitCodes: string[];
    conflicts: AvailabilityConflictItem[];
  }>;
  resolvedAllocations: Array<{
    rentalModelId: string;
    rentalUnitId: string;
    unitAssetCode: string;
  }>;
}

export interface RentalQuoteLineItem {
  id: string;
  itemType: 'RENTAL_MODEL' | 'KIT' | 'PRODUCT' | 'SERVICE';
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
  photoDataUrl: string | null;
  notes: string | null;
}

export interface RentalQuoteRecord {
  id: string;
  code: string;
  kind: QuoteKind;
  status: QuoteStatus;
  effectiveStatus: QuoteStatus;
  customerId: string | null;
  customerName: string;
  customerPhone: string | null;
  customerEmail: string | null;
  sellerName: string | null;
  eventDate: string | null;
  pickupDate: string;
  pickupTime: string;
  returnDate: string;
  returnTime: string;
  deliveryMode: RentalDeliveryMode;
  deliveryAddress: string | null;
  eventTheme: string | null;
  provisionalHoldEnabled: boolean;
  holdActive: boolean;
  holdExpiresAt: string | null;
  validUntil: string;
  subtotalCents: number;
  discountCents: number;
  discountReason: string | null;
  serviceFeeCents: number;
  totalCents: number;
  depositCents: number;
  suggestedSignalCents: number;
  paymentTerms: string | null;
  notes: string | null;
  lostReason: string | null;
  convertedRentalId: string | null;
  whatsappUrl: string;
  createdAt: string;
  items: RentalQuoteLineItem[];
}

export interface RentalOrderAllocationItem {
  id: string;
  rentalUnitId: string;
  rentalModelId: string;
  unitAssetCode: string;
  status: string;
  checkoutCheckedAt: string | null;
  checkoutByName: string | null;
  checkoutCondition: string | null;
  checkoutNotes: string | null;
  checkoutPhotoDataUrl: string | null;
  returnCheckedAt: string | null;
  returnByName: string | null;
  returnCondition: RentalReturnCondition | null;
  returnNotes: string | null;
  returnPhotoDataUrl: string | null;
  rentalModel?: {
    id: string;
    code: string;
    name: string;
    replacementValueCents?: number;
    photos?: Array<{dataUrl: string}>;
  };
}

export interface RentalChargeRecord {
  id: string;
  rentalOrderId: string;
  rentalUnitId: string | null;
  chargeType: RentalChargeType;
  description: string;
  amountCents: number;
  deductedFromDepositCents: number;
  receivableBalanceCents: number;
  status: RentalChargeStatus;
  approvedByName: string | null;
  approvedAt: string | null;
  notes: string | null;
  createdByName: string | null;
  createdAt: string;
}

export interface RentalOrderEventRecord {
  id: string;
  fromStatus: string | null;
  toStatus: string;
  actionLabel: string;
  notes: string | null;
  actorName: string | null;
  createdAt: string;
}

export interface RentalOrderRecord {
  id: string;
  code: string;
  quoteId: string | null;
  contractId?: string | null;
  quote?: {id: string; code: string} | null;
  customerId: string;
  customerName: string;
  customerPhone: string | null;
  sellerName: string | null;
  status: RentalStatus;
  isOverdue: boolean;
  eventDate: string | null;
  pickupDate: string;
  pickupTime: string;
  returnDate: string;
  returnTime: string;
  actualPickupAt: string | null;
  actualReturnAt: string | null;
  inspectedAt: string | null;
  closedAt: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  deliveryMode: RentalDeliveryMode;
  deliveryAddress: string | null;
  eventTheme: string | null;
  subtotalCents: number;
  discountCents: number;
  serviceFeeCents: number;
  extraChargesCents: number;
  totalCents: number;
  depositRequiredCents: number;
  depositHeldCents: number;
  depositDeductedCents: number;
  depositReturnedCents: number;
  signalRequiredCents: number;
  signalPaidCents: number;
  signalPaymentMethod: string | null;
  balancePaymentMethod: string | null;
  installmentCount: number;
  returnCondition: RentalReturnCondition | null;
  returnNotes: string | null;
  notes: string | null;
  pendingApprovalChargesCount?: number;
  lateFeePreview?: {
    lateDays: number;
    suggestedFeeCents: number;
    breakdown: Array<{name: string; quantity: number; dailyLateRateCents: number; subtotalCents: number}>;
  };
  items: Array<{
    id: string;
    itemType: string;
    code: string;
    name: string;
    quantity: number;
    days: number;
    unitPriceCents: number;
    totalCents: number;
  }>;
  allocations: RentalOrderAllocationItem[];
  events?: RentalOrderEventRecord[];
  charges?: RentalChargeRecord[];
  maintenanceOrders?: RentalMaintenanceRecord[];
}

export interface RentalMaintenanceRecord {
  id: string;
  code: string;
  rentalUnitId: string;
  serviceKind: RentalMaintenanceKind;
  status: RentalMaintenanceStatus;
  priority: string;
  description: string;
  startDate: string;
  expectedEndDate: string | null;
  completedAt: string | null;
  costCents: number;
  providerName: string | null;
  notes: string | null;
  rentalUnit?: {
    id: string;
    assetCode: string;
    status: string;
    rentalModel: {id: string; code: string; name: string};
  };
  rentalOrder?: {id: string; code: string; customerName: string} | null;
}

export interface AgendaGanttUnit {
  unitId: string;
  assetCode: string;
  physicalStatus: string;
  condition: string;
  rentalModelId: string;
  modelCode: string;
  modelName: string;
  modelTheme: string | null;
  prepTurnoverHours: number;
  photoDataUrl: string | null;
  rentalBlocks: Array<{
    blockType: 'RENTAL';
    allocationId: string;
    rentalOrderId: string;
    code: string;
    title: string;
    customerName: string;
    status: RentalStatus;
    pickupDate: string;
    pickupTime: string;
    returnDate: string;
    returnTime: string;
    deliveryMode: RentalDeliveryMode;
    isOverdue: boolean;
    canReschedule: boolean;
  }>;
  maintenanceBlocks: Array<{
    blockType: 'MAINTENANCE';
    maintenanceId: string;
    code: string;
    title: string;
    serviceKind: RentalMaintenanceKind;
    status: RentalMaintenanceStatus;
    startDate: string;
    expectedEndDate: string;
  }>;
}

export interface AgendaScheduleEvent {
  id: string;
  eventType: 'PICKUP' | 'DELIVERY_MOUNT' | 'RETURN' | 'MAINTENANCE' | 'CUSTOM_ORDER';
  date: string;
  time: string;
  code: string;
  title: string;
  subtitle: string;
  status: string;
  rentalOrderId?: string;
  maintenanceId?: string;
  customOrderId?: string;
  isOverdue?: boolean;
}

export interface AgendaResponse {
  fromDate: string;
  toDate: string;
  todayIso: string;
  units: AgendaGanttUnit[];
  scheduleEvents: AgendaScheduleEvent[];
  provisionalQuotes: Array<{
    id: string;
    code: string;
    customerName: string;
    pickupDate: string;
    returnDate: string;
  }>;
}

export interface OperationalSummaryResponse {
  todayIso: string;
  counts: {
    todayPickupsReturns: number;
    overdueReturns: number;
    pendingApprovals: number;
    maintenanceActive: number;
    unsignedContracts?: number;
    expiringContracts?: number;
    customOrdersInProduction?: number;
    customOrdersOverdue?: number;
    customOrdersReady?: number;
  };
  unsignedContracts?: Array<{
    id: string;
    code: string;
    customerName: string;
    status: string;
    pickupDate: string | null;
    totalCents: number;
  }>;
  todayPickups: Array<{
    id: string;
    code: string;
    customerName: string;
    pickupDate: string;
    pickupTime: string;
    deliveryMode: string;
    status: string;
    unitsCount: number;
  }>;
  todayReturns: Array<{
    id: string;
    code: string;
    customerName: string;
    returnDate: string;
    returnTime: string;
    deliveryMode: string;
    status: string;
    unitsCount: number;
  }>;
  overdueList: Array<{
    id: string;
    code: string;
    customerName: string;
    customerPhone: string | null;
    returnDate: string;
    returnTime: string;
    status: string;
    lateDays: number;
    unitsCount: number;
  }>;
  customOrdersList?: Array<{
    id: string;
    code: string;
    title: string;
    orderType: string;
    stage: string;
    customerName: string;
    assignedName: string | null;
    dueDate: string;
    dueTime: string;
    deliveryMode: string;
    remainingCents: number;
    delay: {
      isOverdue: boolean;
      isDueToday: boolean;
      daysDiff: number;
      label: string;
    };
  }>;
  maintenanceList: Array<{
    id: string;
    code: string;
    serviceKind: string;
    status: string;
    priority: string;
    description: string;
    startDate: string;
    expectedEndDate: string | null;
    assetCode: string;
    modelName: string;
  }>;
}

export interface RentalRulesResponse {
  rules: RentalAvailabilityRules;
}

export async function compressChecklistPhoto(file: File): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/jpg', 'image/webp'].includes(file.type.toLowerCase())) {
    throw new Error('Envie apenas fotos PNG, JPEG ou WebP.');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Falha ao ler a foto selecionada.'));
      el.src = objectUrl;
    });
    const maxSide = 960;
    const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Falha ao comprimir imagem.');
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', 0.78);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function downloadQuotePdf(quoteId: string, quoteCode: string): Promise<void> {
  const {blob, filename} = await fetchAuthenticatedFile(`/api/v1/quotes/${quoteId}/pdf`);
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename || `orcamento-${quoteCode}.pdf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}
