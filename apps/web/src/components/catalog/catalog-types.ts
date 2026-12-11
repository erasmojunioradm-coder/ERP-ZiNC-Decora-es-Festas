import type {
  CatalogCategoryKind,
  DistanceRule,
  KitComponentType,
  KitMode,
  ProductUnit,
  RentalUnitStatus,
  ServicePricingMode,
  ServiceType,
} from '@zinc/shared';

export interface CatalogPhotoItem {
  id?: string;
  sortOrder?: number;
  caption?: string | null;
  dataUrl: string;
}

export interface CatalogCategoryItem {
  id: string;
  kind: CatalogCategoryKind;
  parentId: string | null;
  name: string;
  codePrefix: string;
  iconName: string;
  colorHex: string;
  active: boolean;
  parent?: CatalogCategoryItem | null;
  children?: CatalogCategoryItem[];
}

export interface ProductBarcodeItem {
  id?: string;
  barcode: string;
  isPrimary: boolean;
}

export interface ProductVariantItem {
  id?: string;
  sku: string;
  barcode: string | null;
  color: string | null;
  size: string | null;
  modelName: string | null;
  theme: string | null;
  costCents: number | null;
  salePriceCents: number | null;
  stockQty: number;
  minStockQty: number;
}

export interface ProductItem {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  categoryId: string | null;
  subcategoryId: string | null;
  category: CatalogCategoryItem | null;
  subcategory: CatalogCategoryItem | null;
  brand: string | null;
  unit: ProductUnit;
  costCents: number;
  marginBps: number;
  salePriceCents: number;
  promoPriceCents: number | null;
  promoStartAt: string | null;
  promoEndAt: string | null;
  effectivePriceCents: number;
  isPromoActive: boolean;
  minStockQty: number;
  currentStockQty: number;
  storeLocation: string | null;
  ncm: string | null;
  cest: string | null;
  fiscalOrigin: string | null;
  cfop: string | null;
  theme: string | null;
  color: string | null;
  notes: string | null;
  salesCount: number;
  lastMovedAt: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  barcodes: ProductBarcodeItem[];
  variants: ProductVariantItem[];
  photos: CatalogPhotoItem[];
}

export interface RentalUnitItem {
  id: string;
  rentalModelId: string;
  assetCode: string;
  qrCodePayload: string;
  status: RentalUnitStatus;
  acquiredAt: string | null;
  acquisitionCostCents: number;
  warehouseLocation: string | null;
  usageCount: number;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RentalCustomerPriceItem {
  id: string;
  rentalModelId: string;
  customerId: string;
  customerName: string;
  customerDocument: string | null;
  dailyPriceCents: number;
  weekendPriceCents: number | null;
  weekPriceCents: number | null;
  notes: string | null;
}

export interface RentalModelItem {
  id: string;
  code: string;
  name: string;
  description: string | null;
  categoryId: string | null;
  subcategoryId: string | null;
  category: CatalogCategoryItem | null;
  subcategory: CatalogCategoryItem | null;
  dimensions: string | null;
  weightGrams: number | null;
  color: string | null;
  sizeLabel: string | null;
  modelSpec: string | null;
  theme: string | null;
  characterOrPrint: string | null;
  material: string | null;
  costCents: number;
  rentalPercentBps: number;
  suggestedDailyPriceCents: number;
  dailyPriceCents: number;
  weekendPriceCents: number | null;
  weekPriceCents: number | null;
  packagePriceCents: number | null;
  replacementValueCents: number;
  depositCents: number;
  lateFeeDailyCents: number;
  prepTurnoverHours: number;
  totalRentalsCount: number;
  lastRentedAt: string | null;
  notes: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  totalUnits: number;
  availableUnits: number;
  statusCounts: Record<RentalUnitStatus, number>;
  photos: CatalogPhotoItem[];
  units: RentalUnitItem[];
  customerPrices: RentalCustomerPriceItem[];
}

export interface DecorationServiceItem {
  id: string;
  code: string;
  name: string;
  description: string | null;
  categoryId: string | null;
  category: CatalogCategoryItem | null;
  serviceType: ServiceType;
  pricingMode: ServicePricingMode;
  basePriceCents: number;
  unitPriceCents: number;
  estimatedMinutes: number;
  requiredStaffCount: number;
  distanceRules: DistanceRule[];
  notes: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface KitComponentRow {
  id?: string;
  componentType: KitComponentType;
  rentalModelId: string | null;
  productId: string | null;
  productVariantId: string | null;
  serviceId: string | null;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents?: number;
  componentName?: string;
  componentCode?: string;
  availableQty?: number;
}

export interface KitItem {
  id: string;
  code: string;
  name: string;
  description: string | null;
  theme: string | null;
  color: string | null;
  characterOrPrint: string | null;
  kitMode: KitMode;
  regularTotalCents: number;
  promoPriceCents: number;
  savingsCents: number;
  depositCents: number;
  notes: string | null;
  active: boolean;
  canAssembleNow: boolean;
  createdAt: string;
  updatedAt: string;
  items: KitComponentRow[];
  photos: CatalogPhotoItem[];
}

export interface VisualCatalogCard {
  id: string;
  itemType: 'PRODUCT' | 'RENTAL_MODEL' | 'KIT';
  code: string;
  name: string;
  description: string | null;
  categoryName: string | null;
  theme: string | null;
  color: string | null;
  characterOrPrint: string | null;
  priceCents: number;
  priceLabel: string;
  promoPriceCents: number | null;
  availabilitySummary: string;
  isAvailableNow: boolean;
  specs: string[];
  photos: Array<{id: string; dataUrl: string; caption: string | null}>;
}
