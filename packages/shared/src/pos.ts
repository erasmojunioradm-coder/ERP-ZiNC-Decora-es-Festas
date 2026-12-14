import {formatBRL} from './money.js';

export type PosSaleStatus = 'COMPLETED' | 'PARTIALLY_RETURNED' | 'RETURNED' | 'CANCELLED';
export type PosSaleKind = 'SALE' | 'RENTAL' | 'MIXED';
export type PosCartItemType = 'PRODUCT' | 'RENTAL_MODEL' | 'KIT' | 'SERVICE' | 'CUSTOM_VALUE';
export type PosCashSessionStatus = 'OPEN' | 'CLOSED';
export type PosCashMovementType =
  | 'OPENING'
  | 'SANGRIA'
  | 'SUPRIMENTO'
  | 'SALE_IN'
  | 'REFUND_OUT';
export type PosReturnRefundMode = 'STORE_CREDIT' | 'CASH_REFUND';

export type PosPaymentMethodCode =
  | 'DINHEIRO'
  | 'PIX'
  | 'CARTAO_DEBITO'
  | 'CARTAO_CREDITO'
  | 'VALE_TROCA'
  | 'CREDIARIO'
  | 'TRANSFERENCIA';

export const POS_SALE_STATUS_META: Record<
  PosSaleStatus,
  {label: string; tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral'}
> = {
  COMPLETED: {label: 'Concluída', tone: 'success'},
  PARTIALLY_RETURNED: {label: 'Devolução Parcial', tone: 'warning'},
  RETURNED: {label: 'Devolvida', tone: 'info'},
  CANCELLED: {label: 'Cancelada', tone: 'danger'},
};

export const POS_SALE_KIND_LABELS: Record<PosSaleKind, string> = {
  SALE: 'Venda Balcão',
  RENTAL: 'Locação no Caixa',
  MIXED: 'Venda + Locação',
};

export const POS_CART_ITEM_TYPE_META: Record<
  PosCartItemType,
  {label: string; shortLabel: string; tone: 'success' | 'info' | 'warning' | 'neutral'}
> = {
  PRODUCT: {label: 'Produto (Venda)', shortLabel: 'Venda', tone: 'success'},
  RENTAL_MODEL: {label: 'Acervo (Locação)', shortLabel: 'Locação', tone: 'info'},
  KIT: {label: 'Kit Pegue e Monte', shortLabel: 'Kit', tone: 'info'},
  SERVICE: {label: 'Serviço / Decoração', shortLabel: 'Serviço', tone: 'warning'},
  CUSTOM_VALUE: {label: 'Item Valor Livre', shortLabel: 'Avulso', tone: 'neutral'},
};

export const POS_CASH_MOVEMENT_LABELS: Record<PosCashMovementType, string> = {
  OPENING: 'Abertura / Troco Inicial',
  SANGRIA: 'Sangria (Retirada)',
  SUPRIMENTO: 'Suprimento (Reforço)',
  SALE_IN: 'Recebimento de Caixa',
  REFUND_OUT: 'Estorno / Devolução',
};

export const POS_PAYMENT_METHOD_OPTIONS: ReadonlyArray<{
  code: PosPaymentMethodCode;
  label: string;
  shortLabel: string;
  supportsInstallments: boolean;
  countsAsPhysicalCash: boolean;
}> = [
  {
    code: 'DINHEIRO',
    label: 'Dinheiro',
    shortLabel: 'Dinheiro',
    supportsInstallments: false,
    countsAsPhysicalCash: true,
  },
  {
    code: 'PIX',
    label: 'Pix',
    shortLabel: 'Pix',
    supportsInstallments: false,
    countsAsPhysicalCash: false,
  },
  {
    code: 'CARTAO_DEBITO',
    label: 'Cartão de Débito',
    shortLabel: 'Débito',
    supportsInstallments: false,
    countsAsPhysicalCash: false,
  },
  {
    code: 'CARTAO_CREDITO',
    label: 'Cartão de Crédito',
    shortLabel: 'Crédito',
    supportsInstallments: true,
    countsAsPhysicalCash: false,
  },
  {
    code: 'VALE_TROCA',
    label: 'Vale-Troca / Crédito Loja',
    shortLabel: 'Vale-Troca',
    supportsInstallments: false,
    countsAsPhysicalCash: false,
  },
  {
    code: 'CREDIARIO',
    label: 'Crediário da Loja',
    shortLabel: 'Crediário',
    supportsInstallments: true,
    countsAsPhysicalCash: false,
  },
  {
    code: 'TRANSFERENCIA',
    label: 'Transferência Bancária',
    shortLabel: 'Transf.',
    supportsInstallments: false,
    countsAsPhysicalCash: false,
  },
];

// ============================================================================
// Arquitetura de provedor de pagamento (desacoplada para Etapa 13)
// NUNCA trafega ou persiste numero completo de cartao nem CVV.
// ============================================================================

export type PaymentProviderCode = 'MANUAL' | 'MERCADO_PAGO' | 'SUMUP';

export interface CreatePixChargeInput {
  amountCents: number;
  description: string;
  externalRef: string;
  expiresInMinutes?: number;
}

export interface PixChargeResult {
  providerCode: PaymentProviderCode;
  chargeId: string;
  status: 'PENDING' | 'PAID' | 'CANCELLED' | 'EXPIRED';
  qrPayload?: string | null;
  copyPaste?: string | null;
  expiresAt?: string | null;
}

export interface CreateCardPaymentInput {
  amountCents: number;
  cardKind: 'DEBIT' | 'CREDIT';
  installments: number;
  description: string;
  externalRef: string;
}

export interface CardPaymentResult {
  providerCode: PaymentProviderCode;
  paymentId: string;
  status: 'PENDING' | 'APPROVED' | 'DECLINED' | 'CANCELLED';
  authorizationCode?: string | null;
}

export interface RefundPaymentInput {
  chargeId: string;
  amountCents: number;
  reason?: string;
}

export interface RefundPaymentResult {
  providerCode: PaymentProviderCode;
  refundId: string;
  status: 'REFUNDED' | 'PENDING';
  refundedCents: number;
}

export interface PaymentProvider {
  readonly providerCode: PaymentProviderCode;
  createPixCharge(input: CreatePixChargeInput): Promise<PixChargeResult>;
  getChargeStatus(chargeId: string): Promise<PixChargeResult>;
  cancelCharge(chargeId: string): Promise<{cancelled: boolean}>;
  refund(input: RefundPaymentInput): Promise<RefundPaymentResult>;
  createCardPayment(input: CreateCardPaymentInput): Promise<CardPaymentResult>;
  getPaymentStatus(paymentId: string): Promise<CardPaymentResult>;
}

/**
 * Implementacao padrao local/manual da Etapa 11 (Pix e maquininha conferidos pelo operador).
 * Na Etapa 13 os provedores reais Mercado Pago e SumUp implementarao esta mesma interface.
 */
export class ManualPaymentProvider implements PaymentProvider {
  readonly providerCode: PaymentProviderCode = 'MANUAL';

  async createPixCharge(input: CreatePixChargeInput): Promise<PixChargeResult> {
    const id = `MAN-PIX-${input.externalRef}-${Date.now()}`;
    return {
      providerCode: this.providerCode,
      chargeId: id,
      status: 'PAID',
      qrPayload: null,
      copyPaste: null,
      expiresAt: null,
    };
  }

  async getChargeStatus(chargeId: string): Promise<PixChargeResult> {
    return {
      providerCode: this.providerCode,
      chargeId,
      status: 'PAID',
    };
  }

  async cancelCharge(_chargeId: string): Promise<{cancelled: boolean}> {
    return {cancelled: true};
  }

  async refund(input: RefundPaymentInput): Promise<RefundPaymentResult> {
    return {
      providerCode: this.providerCode,
      refundId: `MAN-REF-${Date.now()}`,
      status: 'REFUNDED',
      refundedCents: Math.max(0, input.amountCents),
    };
  }

  async createCardPayment(input: CreateCardPaymentInput): Promise<CardPaymentResult> {
    return {
      providerCode: this.providerCode,
      paymentId: `MAN-CARD-${input.externalRef}-${Date.now()}`,
      status: 'APPROVED',
      authorizationCode: 'MANUAL',
    };
  }

  async getPaymentStatus(paymentId: string): Promise<CardPaymentResult> {
    return {
      providerCode: this.providerCode,
      paymentId,
      status: 'APPROVED',
    };
  }
}

// ============================================================================
// Parser do leitor de codigo de barras, multiplicador (3*codigo) e QR Code
// ============================================================================

export interface ParsedPosScanInput {
  raw: string;
  query: string;
  quantity: number;
  isQuantityMultiplier: boolean;
  isQrPatrimony: boolean;
  qrPayload: string | null;
}

export function parsePosScanInput(rawInput: string): ParsedPosScanInput {
  const raw = rawInput.trim();
  if (!raw) {
    return {
      raw: '',
      query: '',
      quantity: 1,
      isQuantityMultiplier: false,
      isQrPatrimony: false,
      qrPayload: null,
    };
  }

  // QR Code patrimonial gerado pela loja: ex. ZINC-PAT:ARC-0001
  const upper = raw.toUpperCase();
  if (upper.startsWith('ZINC-PAT:')) {
    const assetCode = raw.slice('ZINC-PAT:'.length).trim();
    return {
      raw,
      query: assetCode,
      quantity: 1,
      isQuantityMultiplier: false,
      isQrPatrimony: true,
      qrPayload: raw,
    };
  }

  // Atalho de supermercado: "3*789123456" ou "3*SKU" ou "12 x 789..."
  const match = raw.match(/^(\d{1,3})\s*[*xX]\s*(.+)$/);
  if (match) {
    const qtyRaw = Number.parseInt(match[1] ?? '1', 10);
    const qty = Number.isFinite(qtyRaw) ? Math.max(1, Math.min(500, qtyRaw)) : 1;
    const inner = (match[2] ?? '').trim();
    const innerUpper = inner.toUpperCase();
    const isQr = innerUpper.startsWith('ZINC-PAT:');
    return {
      raw,
      query: isQr ? inner.slice('ZINC-PAT:'.length).trim() : inner,
      quantity: qty,
      isQuantityMultiplier: true,
      isQrPatrimony: isQr,
      qrPayload: isQr ? inner : null,
    };
  }

  return {
    raw,
    query: raw,
    quantity: 1,
    isQuantityMultiplier: false,
    isQrPatrimony: false,
    qrPayload: null,
  };
}

// ============================================================================
// Calculos de carrinho e multi-pagamento do PDV
// ============================================================================

export interface PosCartCalcItemInput {
  itemType: PosCartItemType;
  quantity: number;
  days?: number;
  unitPriceCents: number;
  discountCents?: number;
  depositUnitCents?: number;
}

export interface PosCartTotalsResult {
  subtotalCents: number;
  itemsDiscountCents: number;
  globalDiscountCents: number;
  totalDiscountCents: number;
  totalCents: number;
  depositSuggestedCents: number;
  hasRentalItems: boolean;
  hasSaleItems: boolean;
  derivedKind: PosSaleKind;
  lineTotals: Array<{
    lineSubtotalCents: number;
    lineDiscountCents: number;
    lineTotalCents: number;
  }>;
}

export function calculatePosCartTotals(params: {
  items: PosCartCalcItemInput[];
  globalDiscountCents?: number;
}): PosCartTotalsResult {
  let subtotalCents = 0;
  let itemsDiscountCents = 0;
  let depositSuggestedCents = 0;
  let hasRentalItems = false;
  let hasSaleItems = false;

  const lineTotals = params.items.map((item) => {
    const qty = Math.max(1, Math.round(item.quantity));
    const unit = Math.max(0, Math.round(item.unitPriceCents));
    const lineSub = unit * qty;
    const lineDisc = Math.min(lineSub, Math.max(0, Math.round(item.discountCents ?? 0)));
    const lineTot = Math.max(0, lineSub - lineDisc);

    subtotalCents += lineSub;
    itemsDiscountCents += lineDisc;

    if (item.itemType === 'RENTAL_MODEL' || item.itemType === 'KIT') {
      hasRentalItems = true;
      depositSuggestedCents += Math.max(0, Math.round(item.depositUnitCents ?? 0)) * qty;
    } else {
      hasSaleItems = true;
    }

    return {
      lineSubtotalCents: lineSub,
      lineDiscountCents: lineDisc,
      lineTotalCents: lineTot,
    };
  });

  const netBeforeGlobal = Math.max(0, subtotalCents - itemsDiscountCents);
  const globalDiscountCents = Math.min(
    netBeforeGlobal,
    Math.max(0, Math.round(params.globalDiscountCents ?? 0)),
  );
  const totalDiscountCents = itemsDiscountCents + globalDiscountCents;
  const totalCents = Math.max(0, netBeforeGlobal - globalDiscountCents);

  const derivedKind: PosSaleKind =
    hasRentalItems && hasSaleItems ? 'MIXED' : hasRentalItems ? 'RENTAL' : 'SALE';

  return {
    subtotalCents,
    itemsDiscountCents,
    globalDiscountCents,
    totalDiscountCents,
    totalCents,
    depositSuggestedCents,
    hasRentalItems,
    hasSaleItems,
    derivedKind,
    lineTotals,
  };
}

export interface PosTenderInput {
  paymentMethod: PosPaymentMethodCode;
  amountCents: number;
  installments?: number;
}

export interface PosPaymentSummaryResult {
  totalCents: number;
  tenderedTotalCents: number;
  cashTenderedCents: number;
  nonCashImmediateCents: number;
  crediarioCents: number;
  creditUsedCents: number;
  immediatePaidCents: number;
  changeCents: number;
  remainingCents: number;
  isFullyCovered: boolean;
}

export function calculatePosPaymentSummary(params: {
  totalCents: number;
  tenders: PosTenderInput[];
}): PosPaymentSummaryResult {
  const totalCents = Math.max(0, Math.round(params.totalCents));
  let cashTenderedCents = 0;
  let nonCashImmediateCents = 0;
  let crediarioCents = 0;
  let creditUsedCents = 0;

  for (const t of params.tenders) {
    const amt = Math.max(0, Math.round(t.amountCents));
    if (amt <= 0) continue;
    if (t.paymentMethod === 'DINHEIRO') {
      cashTenderedCents += amt;
    } else if (t.paymentMethod === 'CREDIARIO') {
      crediarioCents += amt;
    } else if (t.paymentMethod === 'VALE_TROCA') {
      creditUsedCents += amt;
    } else {
      nonCashImmediateCents += amt;
    }
  }

  const nonCashTotal = nonCashImmediateCents + crediarioCents + creditUsedCents;
  const tenderedTotalCents = cashTenderedCents + nonCashTotal;
  const neededFromCash = Math.max(0, totalCents - nonCashTotal);
  const cashAppliedCents = Math.min(cashTenderedCents, neededFromCash);
  const changeCents = Math.max(0, cashTenderedCents - neededFromCash);
  const immediatePaidCents = nonCashImmediateCents + cashAppliedCents;
  const coveredCents = immediatePaidCents + crediarioCents + creditUsedCents;
  const remainingCents = Math.max(0, totalCents - coveredCents);

  return {
    totalCents,
    tenderedTotalCents,
    cashTenderedCents,
    nonCashImmediateCents,
    crediarioCents,
    creditUsedCents,
    immediatePaidCents,
    changeCents,
    remainingCents,
    isFullyCovered: remainingCents === 0 && nonCashTotal <= totalCents,
  };
}

// ============================================================================
// Fechamento cego de caixa e Relatorio X / Z
// ============================================================================

export type PosMethodAmountsMap = Partial<Record<PosPaymentMethodCode, number>>;

export interface PosClosingDiffResult {
  openingFloatCents: number;
  cashSalesNetCents: number;
  suprimentoCents: number;
  sangriaCents: number;
  cashRefundsCents: number;
  expectedCashCents: number;
  countedCashCents: number;
  cashDifferenceCents: number;
  expectedTotalCents: number;
  countedTotalCents: number;
  totalDifferenceCents: number;
  methodBreakdown: Array<{
    method: PosPaymentMethodCode;
    label: string;
    expectedCents: number;
    countedCents: number;
    differenceCents: number;
  }>;
}

export function calculateCashClosingDiffs(params: {
  openingFloatCents: number;
  suprimentoCents: number;
  sangriaCents: number;
  cashRefundsCents: number;
  expectedSalesByMethod: PosMethodAmountsMap;
  countedByMethod: PosMethodAmountsMap;
}): PosClosingDiffResult {
  const openingFloatCents = Math.max(0, Math.round(params.openingFloatCents));
  const suprimentoCents = Math.max(0, Math.round(params.suprimentoCents));
  const sangriaCents = Math.max(0, Math.round(params.sangriaCents));
  const cashRefundsCents = Math.max(0, Math.round(params.cashRefundsCents));
  const cashSalesNetCents = Math.max(0, Math.round(params.expectedSalesByMethod.DINHEIRO ?? 0));

  const expectedCashCents =
    openingFloatCents + cashSalesNetCents + suprimentoCents - sangriaCents - cashRefundsCents;

  const methodBreakdown = POS_PAYMENT_METHOD_OPTIONS.map((opt) => {
    const expectedCents =
      opt.code === 'DINHEIRO'
        ? expectedCashCents
        : Math.max(0, Math.round(params.expectedSalesByMethod[opt.code] ?? 0));
    const countedCents = Math.max(0, Math.round(params.countedByMethod[opt.code] ?? 0));
    return {
      method: opt.code,
      label: opt.label,
      expectedCents,
      countedCents,
      differenceCents: countedCents - expectedCents,
    };
  });

  const countedCashCents =
    methodBreakdown.find((m) => m.method === 'DINHEIRO')?.countedCents ?? 0;
  const expectedTotalCents = methodBreakdown.reduce((acc, m) => acc + m.expectedCents, 0);
  const countedTotalCents = methodBreakdown.reduce((acc, m) => acc + m.countedCents, 0);

  return {
    openingFloatCents,
    cashSalesNetCents,
    suprimentoCents,
    sangriaCents,
    cashRefundsCents,
    expectedCashCents,
    countedCashCents,
    cashDifferenceCents: countedCashCents - expectedCashCents,
    expectedTotalCents,
    countedTotalCents,
    totalDifferenceCents: countedTotalCents - expectedTotalCents,
    methodBreakdown,
  };
}

export function formatPosDiscountLabel(subtotalCents: number, discountCents: number): string {
  if (discountCents <= 0 || subtotalCents <= 0) return 'Sem desconto';
  const pct = ((discountCents / subtotalCents) * 100).toFixed(1).replace('.', ',');
  return `-${formatBRL(discountCents)} (${pct}%)`;
}
