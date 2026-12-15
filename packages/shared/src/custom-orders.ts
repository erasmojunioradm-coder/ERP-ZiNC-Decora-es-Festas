import {parseIsoDateParts, todayIsoDateSP} from './finance.js';
import {formatBRL} from './money.js';

export type CustomOrderType =
  | 'BALLOON_ARCH'
  | 'CUSTOM_PANEL'
  | 'CAKE_TOPPER'
  | 'THEMATIC_KIT'
  | 'OTHER';

export type CustomOrderStage =
  | 'RECEIVED'
  | 'IN_PRODUCTION'
  | 'READY'
  | 'DELIVERED'
  | 'CLOSED'
  | 'CANCELLED';

export type CustomOrderKanbanStage = Exclude<CustomOrderStage, 'CANCELLED'>;

export type CustomOrderDeliveryMode = 'PICKUP_STORE' | 'DELIVERY_MOUNT' | 'DELIVERY_ONLY';

export const CUSTOM_ORDER_TYPE_LABELS: Record<CustomOrderType, string> = {
  BALLOON_ARCH: 'Arco de Balões',
  CUSTOM_PANEL: 'Painel Sublimado / Personalizado',
  CAKE_TOPPER: 'Topo de Bolo / Papelaria',
  THEMATIC_KIT: 'Kit Temático Sob Medida',
  OTHER: 'Outra Encomenda Sob Medida',
};

export const CUSTOM_ORDER_DELIVERY_MODE_LABELS: Record<CustomOrderDeliveryMode, string> = {
  PICKUP_STORE: 'Retirada na loja',
  DELIVERY_ONLY: 'Entrega no endereço',
  DELIVERY_MOUNT: 'Entrega e montagem no local',
};

export const CUSTOM_ORDER_KANBAN_STAGES: readonly CustomOrderKanbanStage[] = [
  'RECEIVED',
  'IN_PRODUCTION',
  'READY',
  'DELIVERED',
  'CLOSED',
];

export const CUSTOM_ORDER_STAGE_META: Record<
  CustomOrderStage,
  {
    label: string;
    shortLabel: string;
    tone: 'info' | 'warning' | 'success' | 'neutral' | 'danger';
    description: string;
  }
> = {
  RECEIVED: {
    label: 'Pedido Recebido',
    shortLabel: 'Recebido',
    tone: 'info',
    description: 'Especificações confirmadas, aguardando início da produção.',
  },
  IN_PRODUCTION: {
    label: 'Em Produção',
    shortLabel: 'Em Produção',
    tone: 'warning',
    description: 'Equipe montando arcos, painéis e acabamentos.',
  },
  READY: {
    label: 'Pronto / Conferido',
    shortLabel: 'Pronto',
    tone: 'success',
    description: 'Produção concluída e conferida para entrega ou retirada.',
  },
  DELIVERED: {
    label: 'Entregue / Retirado',
    shortLabel: 'Entregue',
    tone: 'info',
    description: 'Item entregue ou retirado pelo cliente; aguardando fechamento.',
  },
  CLOSED: {
    label: 'Encerrado',
    shortLabel: 'Encerrado',
    tone: 'neutral',
    description: 'Encomenda finalizada, conferida e encerrada.',
  },
  CANCELLED: {
    label: 'Cancelado',
    shortLabel: 'Cancelado',
    tone: 'danger',
    description: 'Encomenda cancelada.',
  },
};

export interface ConsumableUsageCostInput {
  purchaseCostCents: number;
  conversionFactor: number;
  quantityUsed: number;
}

export interface ConsumableUsageCostResult {
  unitCostCents: number;
  totalCostCents: number;
}

/**
 * Calcula custo unitário por unidade de uso (ex.: 1 balão de um pacote de 50)
 * e custo total da quantidade baixada em centavos inteiros.
 */
export function calculateConsumableUsageCostCents(
  input: ConsumableUsageCostInput,
): ConsumableUsageCostResult {
  const safePurchaseCost = Math.max(0, Math.round(input.purchaseCostCents || 0));
  const safeFactor = Math.max(1, Math.round(input.conversionFactor || 1));
  const safeQty = Math.max(0, Math.round(input.quantityUsed || 0));

  const unitCostCents = Math.round(safePurchaseCost / safeFactor);
  const totalCostCents = Math.round((safePurchaseCost * safeQty) / safeFactor);

  return {
    unitCostCents,
    totalCostCents,
  };
}

export interface CustomOrderFinancialsInput {
  subtotalCents: number;
  discountCents?: number;
  extraFeeCents?: number;
  signalPaidCents?: number;
  materialsCostCents?: number;
  extraCostCents?: number;
}

export interface CustomOrderFinancialsResult {
  subtotalCents: number;
  discountCents: number;
  extraFeeCents: number;
  totalCents: number;
  paidCents: number;
  remainingCents: number;
  materialsCostCents: number;
  extraCostCents: number;
  totalCostCents: number;
  profitCents: number;
  marginBps: number;
}

/**
 * Calcula preço final, saldo restante, custo real (insumos + extras),
 * lucro líquido e margem em basis points (ex.: 4500 = 45,00%).
 */
export function calculateCustomOrderFinancials(
  input: CustomOrderFinancialsInput,
): CustomOrderFinancialsResult {
  const subtotalCents = Math.max(0, Math.round(input.subtotalCents || 0));
  const discountCents = Math.min(subtotalCents, Math.max(0, Math.round(input.discountCents ?? 0)));
  const extraFeeCents = Math.max(0, Math.round(input.extraFeeCents ?? 0));
  const totalCents = Math.max(0, subtotalCents - discountCents + extraFeeCents);

  const paidCents = Math.min(totalCents, Math.max(0, Math.round(input.signalPaidCents ?? 0)));
  const remainingCents = Math.max(0, totalCents - paidCents);

  const materialsCostCents = Math.max(0, Math.round(input.materialsCostCents ?? 0));
  const extraCostCents = Math.max(0, Math.round(input.extraCostCents ?? 0));
  const totalCostCents = materialsCostCents + extraCostCents;

  const profitCents = totalCents - totalCostCents;
  const marginBps = totalCents > 0 ? Math.round((profitCents / totalCents) * 10_000) : 0;

  return {
    subtotalCents,
    discountCents,
    extraFeeCents,
    totalCents,
    paidCents,
    remainingCents,
    materialsCostCents,
    extraCostCents,
    totalCostCents,
    profitCents,
    marginBps,
  };
}

export interface CustomOrderDelayResult {
  isOverdue: boolean;
  isDueToday: boolean;
  overdueDays: number;
  alertLabel: string | null;
}

/**
 * Avalia atraso de produção/entrega para pedidos ainda não entregues/encerrados/cancelados.
 */
export function evaluateCustomOrderDelay(params: {
  stage: CustomOrderStage | string;
  dueDate: string;
  dueTime?: string | null;
  referenceDateIso?: string;
}): CustomOrderDelayResult {
  if (params.stage === 'DELIVERED' || params.stage === 'CLOSED' || params.stage === 'CANCELLED') {
    return {
      isOverdue: false,
      isDueToday: false,
      overdueDays: 0,
      alertLabel: null,
    };
  }

  const refIso = params.referenceDateIso ?? todayIsoDateSP();
  const dueClean = (params.dueDate || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueClean)) {
    return {
      isOverdue: false,
      isDueToday: false,
      overdueDays: 0,
      alertLabel: null,
    };
  }

  const dueParts = parseIsoDateParts(dueClean);
  const refParts = parseIsoDateParts(refIso);
  const dueMs = Date.UTC(dueParts.year, dueParts.month - 1, dueParts.day);
  const refMs = Date.UTC(refParts.year, refParts.month - 1, refParts.day);
  const diffDays = Math.round((refMs - dueMs) / 86_400_000);

  if (diffDays > 0) {
    return {
      isOverdue: true,
      isDueToday: false,
      overdueDays: diffDays,
      alertLabel: diffDays === 1 ? 'Atrasado 1 dia' : `Atrasado ${diffDays} dias`,
    };
  }

  if (diffDays === 0) {
    return {
      isOverdue: false,
      isDueToday: true,
      overdueDays: 0,
      alertLabel: params.dueTime ? `Entrega hoje (${params.dueTime})` : 'Entrega hoje',
    };
  }

  return {
    isOverdue: false,
    isDueToday: false,
    overdueDays: 0,
    alertLabel: null,
  };
}

export function buildWhatsAppCustomOrderUrl(params: {
  phone?: string | null;
  customerName: string;
  companyName: string;
  orderCode: string;
  title: string;
  stageLabel: string;
  dueDate: string;
  dueTime?: string | null;
  totalCents: number;
  paidCents: number;
  remainingCents: number;
}): string {
  const dueParts = params.dueDate.slice(0, 10).split('-');
  const dueBr = dueParts.length === 3 ? `${dueParts[2]}/${dueParts[1]}/${dueParts[0]}` : params.dueDate;
  const lines = [
    `Olá, ${params.customerName}!`,
    `Atualização da sua encomenda *${params.orderCode}* na *${params.companyName}*:`,
    `• Pedido: ${params.title}`,
    `• Situação atual: *${params.stageLabel}*`,
    `• Previsão de entrega/retirada: ${dueBr}${params.dueTime ? ` às ${params.dueTime}` : ''}`,
    `• Valor total: ${formatBRL(params.totalCents)} | Pago: ${formatBRL(params.paidCents)} | Saldo: *${formatBRL(params.remainingCents)}*`,
  ];

  const encoded = encodeURIComponent(lines.join('\n'));
  const digits = (params.phone ?? '').replace(/\D/g, '');
  const withCountry = digits.length >= 10 && digits.length <= 11 ? `55${digits}` : digits;
  return withCountry ? `https://wa.me/${withCountry}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}
