import type {
  ConsumableUnit,
  DepreciationCalculationResult,
  DepreciationMethod,
  FixedAssetAlertItem,
  FixedAssetCategory,
  FixedAssetConservation,
  FixedAssetStatus,
  LotExpiryStatus,
  PurchaseClassification,
  PurchaseOrderStatus,
  StockMovementType,
  StockScope,
} from '@zinc/shared';
import {fetchAuthenticatedFile} from '../../lib/api.js';

export async function downloadAuthenticatedExport(urlPath: string, fallbackName: string) {
  const {blob, filename} = await fetchAuthenticatedFile(urlPath);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename ?? fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function downloadAuthenticatedPostFile(
  urlPath: string,
  body: unknown,
  fallbackName: string,
) {
  const {blob, filename} = await fetchAuthenticatedFile(urlPath, {
    method: 'POST',
    body,
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename ?? fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function compressSingleRasterPhoto(file: File): Promise<string> {
  const allowed = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);
  if (!allowed.has(file.type.toLowerCase())) {
    throw new Error('Envie uma imagem PNG, JPEG ou WebP.');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Não foi possível ler a imagem selecionada.'));
      el.src = objectUrl;
    });
    const maxSide = 1000;
    const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Falha ao processar imagem no navegador.');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
    if (dataUrl.length > 2_400_000) {
      throw new Error('Foto muito grande mesmo após compressão.');
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export interface FixedAssetEventItem {
  id: string;
  eventType: string;
  fromLocation: string | null;
  toLocation: string | null;
  fromResponsible: string | null;
  toResponsible: string | null;
  previousStatus: string | null;
  newStatus: string | null;
  previousState: string | null;
  newState: string | null;
  costCents: number;
  justification: string | null;
  authorizedByName: string | null;
  actorName: string;
  createdAt: string;
}

export interface FixedAssetRecord {
  id: string;
  assetCode: string;
  qrCodePayload: string;
  description: string;
  category: FixedAssetCategory;
  categoryLabel: string;
  brand: string | null;
  modelName: string | null;
  serialNumber: string | null;
  photoDataUrl: string | null;
  acquiredAt: string;
  supplierId: string | null;
  supplierName: string | null;
  purchaseDocument: string | null;
  acquisitionCostCents: number;
  residualValueCents: number;
  usefulLifeMonths: number;
  depreciationMethod: DepreciationMethod;
  depreciationRateBpsAnnual: number | null;
  location: string;
  responsibleEmployeeId: string | null;
  responsibleName: string | null;
  conservationState: FixedAssetConservation;
  conservationLabel: string;
  status: FixedAssetStatus;
  statusMeta: {label: string; tone: 'success' | 'warning' | 'neutral' | 'info' | 'danger'};
  warrantyUntil: string | null;
  warrantyNotes: string | null;
  insurancePolicy: string | null;
  insuranceCompany: string | null;
  insuranceExpiresAt: string | null;
  insuredValueCents: number | null;
  nextReviewDate: string | null;
  notes: string | null;
  depreciation: DepreciationCalculationResult;
  alerts: FixedAssetAlertItem[];
  events?: FixedAssetEventItem[];
}

export interface FixedAssetsListResponse {
  assets: FixedAssetRecord[];
  summary: {
    totalCount: number;
    activeCount: number;
    maintenanceCount: number;
    retiredOrWrittenOffCount: number;
    totalAcquisitionCostCents: number;
    totalAccumulatedDepreciationCents: number;
    totalBookValueCents: number;
    alertsCount: number;
  };
  referenceDate: string;
  accountingNotice: string;
  metadata: {
    suppliers: Array<{id: string; name: string}>;
    employees: Array<{id: string; name: string; jobTitle: string}>;
    locations: string[];
  };
}

export interface FixedAssetInventoryItemRecord {
  id: string;
  fixedAssetId: string | null;
  scannedCode: string;
  expectedDescription: string | null;
  expectedLocation: string | null;
  foundLocation: string | null;
  expectedConservation: string | null;
  foundConservation: string | null;
  divergenceType:
    | 'MATCHED'
    | 'NOT_FOUND'
    | 'UNREGISTERED_FOUND'
    | 'LOCATION_DIVERGENCE'
    | 'STATE_DIVERGENCE';
  isMatched: boolean;
  resolutionNotes: string | null;
  checkedByName: string | null;
  checkedAt: string | null;
}

export interface FixedAssetInventorySessionRecord {
  id: string;
  code: string;
  title: string;
  locationFilter: string | null;
  responsibleName: string;
  referenceDate: string;
  status: string;
  approvedByName: string | null;
  approvedAt: string | null;
  notes: string | null;
  createdByName: string;
  createdAt: string;
  items: FixedAssetInventoryItemRecord[];
  counts?: {
    total: number;
    matched: number;
    notFound: number;
    locationDivergence: number;
    stateDivergence: number;
    unregistered: number;
  };
}

export interface InventoryProductItem {
  id: string;
  sku: string;
  name: string;
  unit: string;
  costCents: number;
  salePriceCents: number;
  currentStockQty: number;
  minStockQty: number;
  reorderPointQty: number;
  targetMaxQty: number;
  storeLocation: string | null;
  trackLots: boolean;
  stockValueCents: number;
  reorder: {
    needsReorder: boolean;
    triggerQty: number;
    deficitQty: number;
    suggestedOrderQty: number;
  };
}

export interface InventoryConsumableItem {
  id: string;
  sku: string;
  barcode: string | null;
  name: string;
  categoryLabel: string;
  unit: ConsumableUnit;
  usageUnit: ConsumableUnit;
  conversionFactor: number;
  costCents: number;
  effectiveUnitCostCents: number;
  currentStockQty: number;
  minStockQty: number;
  reorderPointQty: number;
  targetMaxQty: number;
  location: string | null;
  trackLots: boolean;
  preferredSupplierId: string | null;
  preferredSupplier?: {id: string; name: string} | null;
  stockValueCents: number;
  reorder: {
    needsReorder: boolean;
    triggerQty: number;
    deficitQty: number;
    suggestedOrderQty: number;
  };
}

export interface InventoryRentalModelItem {
  id: string;
  code: string;
  name: string;
  categoryName: string;
  totalUnits: number;
  availableCount: number;
  rentedCount: number;
  maintenanceOrCleaningCount: number;
  costCents: number;
  units: Array<{
    id: string;
    assetCode: string;
    qrCodePayload: string;
    status: string;
    warehouseLocation: string | null;
    usageCount: number;
    acquisitionCostCents: number;
  }>;
}

export interface InventoryLotRecord {
  id: string;
  itemScope: 'PRODUCT' | 'CONSUMABLE';
  productId: string | null;
  consumableId: string | null;
  lotCode: string;
  expiresAt: string | null;
  initialQty: number;
  remainingQty: number;
  unitCostCents: number;
  location: string | null;
  product?: {id: string; sku: string; name: string} | null;
  consumable?: {id: string; sku: string; name: string} | null;
  expiryEval: {status: LotExpiryStatus; daysRemaining: number | null};
}

export interface InventoryOverviewResponse {
  products: InventoryProductItem[];
  consumables: InventoryConsumableItem[];
  rentalModels: InventoryRentalModelItem[];
  lots: InventoryLotRecord[];
  suppliers: Array<{id: string; name: string}>;
  summary: {
    productSkusCount: number;
    productUnitsTotal: number;
    productValueCents: number;
    consumableSkusCount: number;
    consumableUnitsTotal: number;
    rentalModelsCount: number;
    rentalUnitsTotal: number;
    fixedAssetsIsolatedCount: number;
    fixedAssetsIsolatedCostCents: number;
  };
}

export interface StockMovementRecord {
  id: string;
  itemScope: 'PRODUCT' | 'CONSUMABLE' | 'RENTAL_UNIT';
  movementType: StockMovementType;
  quantityDelta: number;
  balanceAfter: number;
  unitCostCents: number;
  fromLocation: string | null;
  toLocation: string | null;
  reason: string;
  documentRef: string | null;
  originType: string;
  actorName: string;
  createdAt: string;
  product?: {id: string; sku: string; name: string; unit: string} | null;
  consumable?: {id: string; sku: string; name: string; usageUnit: string} | null;
  lot?: {id: string; lotCode: string; expiresAt: string | null} | null;
  rentalUnit?: {
    id: string;
    assetCode: string;
    status: string;
    rentalModel: {name: string};
  } | null;
}

export interface StockInventorySessionRecord {
  id: string;
  code: string;
  scope: StockScope;
  title: string;
  locationFilter: string | null;
  isBlindCount: boolean;
  isOpeningBalance: boolean;
  status: string;
  approvedByName: string | null;
  approvedAt: string | null;
  createdByName: string;
  createdAt: string;
  summary: {
    totalLines: number;
    countedCount: number;
    divergenceCount: number;
    hideExpected: boolean;
  };
  lines: Array<{
    id: string;
    itemScope: string;
    itemCode: string;
    itemName: string;
    location: string | null;
    expectedQty: number | null;
    countedQty: number | null;
    recountQty: number | null;
    divergenceQty: number | null;
    rentalUnitCurrentStatus: string | null;
    rentalBlockReason: string | null;
    countedByName: string | null;
    notes: string | null;
  }>;
}

export interface PurchaseOrderRecord {
  id: string;
  code: string;
  supplierId: string | null;
  supplierName: string;
  classification: PurchaseClassification;
  classificationMeta: {label: string; shortLabel: string; effectDescription: string};
  status: PurchaseOrderStatus;
  statusMeta: {label: string; tone: 'neutral' | 'info' | 'warning' | 'success' | 'danger'};
  orderDate: string;
  expectedDeliveryDate: string | null;
  paymentMethod: string;
  installmentCount: number;
  firstDueDate: string | null;
  nfeNumber: string | null;
  nfeAccessKey: string | null;
  totalCents: number;
  financeEntryId: string | null;
  notes: string | null;
  createdByName: string;
  items: Array<{
    id: string;
    classification: PurchaseClassification;
    productId: string | null;
    consumableId: string | null;
    rentalModelId: string | null;
    fixedAssetCategory: FixedAssetCategory | null;
    description: string;
    skuOrCode: string | null;
    unit: string;
    orderedQty: number;
    receivedQty: number;
    unitCostCents: number;
    totalCents: number;
    targetLocation: string | null;
    lotCode: string | null;
    lotExpiresAt: string | null;
  }>;
  receipts: Array<{
    id: string;
    receiptDate: string;
    invoiceNumber: string | null;
    totalReceivedCents: number;
    financeEntryId: string | null;
    actorName: string;
  }>;
}

export interface PurchaseSuggestionItem {
  id: string;
  classification: 'RESALE_PRODUCT' | 'CONSUMABLE';
  sku: string;
  name: string;
  unit: string;
  currentQty: number;
  minStockQty: number;
  reorderPointQty: number;
  triggerQty: number;
  suggestedOrderQty: number;
  unitCostCents: number;
  estimatedTotalCents: number;
  location: string | null;
  preferredSupplierId: string | null;
  preferredSupplierName: string | null;
}

export interface InventoryAlertsResponse {
  referenceDate: string;
  lowStockAlerts: Array<{
    id: string;
    scope: 'PRODUCT' | 'CONSUMABLE';
    code: string;
    name: string;
    currentQty: number;
    triggerQty: number;
    suggestedOrderQty: number;
    location: string | null;
  }>;
  lotAlerts: Array<{
    id: string;
    itemScope: 'PRODUCT' | 'CONSUMABLE';
    lotCode: string;
    expiresAt: string;
    remainingQty: number;
    status: LotExpiryStatus;
    daysRemaining: number | null;
    itemName: string;
    itemCode: string;
  }>;
  assetAlerts: Array<FixedAssetAlertItem & {assetId: string; assetCode: string; description: string}>;
  totals: {
    lowStockCount: number;
    lotAlertsCount: number;
    assetAlertsCount: number;
    totalAlerts: number;
  };
}
