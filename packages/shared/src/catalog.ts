export type CatalogCategoryKind = 'PRODUCT' | 'RENTAL' | 'SERVICE';

export type ProductUnit = 'UNIDADE' | 'PAR' | 'CONJUNTO' | 'PACOTE' | 'METRO';

export type RentalUnitStatus =
  | 'AVAILABLE'
  | 'RENTED'
  | 'MAINTENANCE'
  | 'CLEANING'
  | 'LOST'
  | 'RETIRED';

export type ServiceType = 'MONTAGEM' | 'DESMONTAGEM' | 'FRETE' | 'CONSULTORIA' | 'OUTRO';

export type ServicePricingMode = 'FIXED' | 'HOURLY' | 'DISTANCE';

export type KitMode = 'PEGUE_E_MONTE' | 'COMPLETO';

export type KitComponentType = 'RENTAL_MODEL' | 'PRODUCT' | 'SERVICE';

export type CatalogPriceItemType = 'PRODUCT' | 'RENTAL_MODEL' | 'SERVICE' | 'KIT';

export const PRODUCT_UNIT_META: Record<ProductUnit, {label: string; short: string}> = {
  UNIDADE: {label: 'Unidade', short: 'un'},
  PAR: {label: 'Par', short: 'par'},
  CONJUNTO: {label: 'Conjunto', short: 'cj'},
  PACOTE: {label: 'Pacote', short: 'pct'},
  METRO: {label: 'Metro', short: 'm'},
};

export const RENTAL_UNIT_STATUS_META: Record<
  RentalUnitStatus,
  {
    label: string;
    tone: 'success' | 'info' | 'warning' | 'danger' | 'neutral';
    isAvailable: boolean;
  }
> = {
  AVAILABLE: {label: 'Disponível', tone: 'success', isAvailable: true},
  RENTED: {label: 'Alugada', tone: 'info', isAvailable: false},
  MAINTENANCE: {label: 'Em manutenção', tone: 'warning', isAvailable: false},
  CLEANING: {label: 'Em limpeza', tone: 'warning', isAvailable: false},
  LOST: {label: 'Perdida', tone: 'danger', isAvailable: false},
  RETIRED: {label: 'Baixada', tone: 'neutral', isAvailable: false},
};

export const SERVICE_TYPE_META: Record<ServiceType, {label: string}> = {
  MONTAGEM: {label: 'Montagem no local'},
  DESMONTAGEM: {label: 'Desmontagem'},
  FRETE: {label: 'Frete entrega/retirada'},
  CONSULTORIA: {label: 'Consultoria de decorador'},
  OUTRO: {label: 'Outro serviço de loja'},
};

export const SERVICE_PRICING_MODE_META: Record<ServicePricingMode, {label: string}> = {
  FIXED: {label: 'Preço fixo'},
  HOURLY: {label: 'Por hora'},
  DISTANCE: {label: 'Por distância / bairro'},
};

export const KIT_MODE_META: Record<KitMode, {label: string; description: string}> = {
  PEGUE_E_MONTE: {
    label: 'Pegue e Monte',
    description: 'Cliente retira na loja e devolve após a festa.',
  },
  COMPLETO: {
    label: 'Kit Completo com Equipe',
    description: 'Inclui peças, itens complementares e serviços de montagem/frete.',
  },
};

export const FISCAL_ORIGIN_OPTIONS = [
  {value: '0', label: '0 - Nacional'},
  {value: '1', label: '1 - Estrangeira (importação direta)'},
  {value: '2', label: '2 - Estrangeira (adquirida no mercado interno)'},
  {value: '3', label: '3 - Nacional (conteúdo de importação > 40%)'},
  {value: '5', label: '5 - Nacional (conteúdo de importação <= 40%)'},
  {value: '8', label: '8 - Nacional (conteúdo de importação > 70%)'},
] as const;

/**
 * Calcula o preço de venda sugerido em centavos a partir do custo e da margem (%) em pontos-base (10000 = 100%).
 */
export function calculateSuggestedSalePriceCents(costCents: number, marginBps: number): number {
  const safeCost = Math.max(0, Math.round(costCents));
  const safeMargin = Math.max(-9900, Math.round(marginBps));
  return Math.max(0, Math.round((safeCost * (10_000 + safeMargin)) / 10_000));
}

/**
 * Calcula a margem sobre o custo em pontos-base (ex.: 5000 = 50,00%) a partir de custo e preço de venda.
 */
export function calculateMarginBpsFromPrices(costCents: number, salePriceCents: number): number {
  if (costCents <= 0) return 0;
  return Math.round(((salePriceCents - costCents) / costCents) * 10_000);
}

/**
 * Calcula o valor sugerido da diária de locação em centavos a partir do custo da peça e do percentual de locação (bps).
 */
export function calculateSuggestedRentalPriceCents(
  costCents: number,
  rentalPercentBps: number,
): number {
  const safeCost = Math.max(0, Math.round(costCents));
  const safePct = Math.max(0, Math.round(rentalPercentBps));
  return Math.max(0, Math.round((safeCost * safePct) / 10_000));
}

/**
 * Aplica reajuste em percentual (bps: +1000 = +10%, -500 = -5%) mantendo centavos inteiros não negativos.
 */
export function applyPercentAdjustmentCents(amountCents: number, adjustPercentBps: number): number {
  const safeAmount = Math.max(0, Math.round(amountCents));
  const adjusted = Math.round((safeAmount * (10_000 + adjustPercentBps)) / 10_000);
  return Math.max(0, adjusted);
}

/**
 * Verifica se um preço promocional está vigente em uma data de referência.
 */
export function isPromoActiveAt(
  promoPriceCents: number | null | undefined,
  promoStartAt: Date | string | null | undefined,
  promoEndAt: Date | string | null | undefined,
  referenceDate: Date = new Date(),
): boolean {
  if (typeof promoPriceCents !== 'number' || promoPriceCents < 0) return false;
  const refMs = referenceDate.getTime();
  if (promoStartAt) {
    const startMs = new Date(promoStartAt).getTime();
    if (Number.isFinite(startMs) && refMs < startMs) return false;
  }
  if (promoEndAt) {
    const endMs = new Date(promoEndAt).getTime();
    if (Number.isFinite(endMs) && refMs > endMs) return false;
  }
  return Boolean(promoStartAt || promoEndAt || promoPriceCents > 0);
}

export function getEffectiveProductPriceCents(
  product: {
    salePriceCents: number;
    promoPriceCents?: number | null;
    promoStartAt?: Date | string | null;
    promoEndAt?: Date | string | null;
  },
  referenceDate: Date = new Date(),
): {effectivePriceCents: number; isPromoActive: boolean} {
  const active = isPromoActiveAt(
    product.promoPriceCents,
    product.promoStartAt,
    product.promoEndAt,
    referenceDate,
  );
  if (active && typeof product.promoPriceCents === 'number') {
    return {effectivePriceCents: product.promoPriceCents, isPromoActive: true};
  }
  return {effectivePriceCents: product.salePriceCents, isPromoActive: false};
}

/**
 * Gera prefixo limpo de 3 a 4 letras para código de patrimônio de locação (ex.: Arcos -> ARC).
 */
export function normalizeCategoryPrefix(raw: string | null | undefined, fallback = 'ACE'): string {
  const cleaned = (raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (!cleaned) return fallback;
  return cleaned.slice(0, 4);
}

export function formatRentalAssetCode(prefix: string, seqNumber: number): string {
  const cleanPrefix = normalizeCategoryPrefix(prefix);
  const num = Math.max(1, Math.floor(seqNumber));
  return `${cleanPrefix}-${String(num).padStart(4, '0')}`;
}

export function buildRentalQrPayload(assetCode: string): string {
  return `ZINC-PAT:${assetCode.trim().toUpperCase()}`;
}

export interface DistanceRule {
  label: string;
  maxKm?: number;
  priceCents: number;
}

export function calculateServiceEstimateCents(
  service: {
    pricingMode: ServicePricingMode;
    basePriceCents: number;
    unitPriceCents: number;
    distanceRules?: DistanceRule[];
  },
  params: {hours?: number; distanceKm?: number; neighborhood?: string} = {},
): number {
  if (service.pricingMode === 'FIXED') {
    return Math.max(0, Math.round(service.basePriceCents));
  }
  if (service.pricingMode === 'HOURLY') {
    const hours = Math.max(1, params.hours ?? 1);
    return Math.max(0, Math.round(service.basePriceCents + service.unitPriceCents * hours));
  }
  const rules = service.distanceRules ?? [];
  if (params.neighborhood && rules.length > 0) {
    const normNeighborhood = params.neighborhood.trim().toLowerCase();
    const matched = rules.find((r) => r.label.trim().toLowerCase() === normNeighborhood);
    if (matched) return Math.max(0, Math.round(matched.priceCents));
  }
  const km = Math.max(0, params.distanceKm ?? 0);
  if (km > 0 && rules.length > 0) {
    const sorted = [...rules]
      .filter((r) => typeof r.maxKm === 'number')
      .sort((a, b) => (a.maxKm ?? 0) - (b.maxKm ?? 0));
    const rangeMatch = sorted.find((r) => km <= (r.maxKm ?? 0));
    if (rangeMatch) return Math.max(0, Math.round(rangeMatch.priceCents));
  }
  return Math.max(0, Math.round(service.basePriceCents + service.unitPriceCents * km));
}
