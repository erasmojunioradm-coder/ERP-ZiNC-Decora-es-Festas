import {parseIsoDateParts, todayIsoDateSP} from './finance.js';

export type QuoteStatus =
  | 'DRAFT'
  | 'SENT'
  | 'APPROVED'
  | 'CONVERTED'
  | 'LOST'
  | 'EXPIRED';

export type QuoteKind = 'RENTAL' | 'SALE' | 'MIXED';

export type RentalStatus =
  | 'RESERVED'
  | 'SEPARATED'
  | 'PICKED_UP'
  | 'IN_RENTAL'
  | 'RETURNED'
  | 'INSPECTED'
  | 'CLOSED'
  | 'CANCELLED';

export type RentalDeliveryMode = 'PICKUP_STORE' | 'DELIVERY_MOUNT' | 'DELIVERY_ONLY';

export type RentalReturnCondition = 'NO_DAMAGE' | 'DAMAGED' | 'MISSING_ITEM';

export type RentalChargeType =
  | 'LATE_FEE'
  | 'DAMAGE_REPAIR'
  | 'MISSING_REPLACEMENT'
  | 'CLEANING_FEE';

export type RentalChargeStatus = 'PENDING_APPROVAL' | 'APPROVED' | 'WAIVED' | 'CHARGED';

export type RentalMaintenanceKind = 'MAINTENANCE' | 'CLEANING' | 'REPAIR';
export type RentalMaintenanceStatus = 'OPEN' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';

export const QUOTE_STATUS_META: Record<
  QuoteStatus,
  {label: string; tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger'}
> = {
  DRAFT: {label: 'Rascunho', tone: 'neutral'},
  SENT: {label: 'Enviado', tone: 'info'},
  APPROVED: {label: 'Aprovado', tone: 'success'},
  CONVERTED: {label: 'Convertido', tone: 'success'},
  LOST: {label: 'Perdido', tone: 'danger'},
  EXPIRED: {label: 'Vencido', tone: 'warning'},
};

export const QUOTE_KIND_LABELS: Record<QuoteKind, string> = {
  RENTAL: 'Locação',
  SALE: 'Venda',
  MIXED: 'Locação + Venda',
};

export const RENTAL_STATUS_META: Record<
  RentalStatus,
  {label: string; stepIndex: number; tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger'}
> = {
  RESERVED: {label: 'Reservado', stepIndex: 0, tone: 'info'},
  SEPARATED: {label: 'Separado', stepIndex: 1, tone: 'info'},
  PICKED_UP: {label: 'Retirado / Entregue', stepIndex: 2, tone: 'warning'},
  IN_RENTAL: {label: 'Em locação', stepIndex: 3, tone: 'warning'},
  RETURNED: {label: 'Devolvido', stepIndex: 4, tone: 'info'},
  INSPECTED: {label: 'Conferido', stepIndex: 5, tone: 'success'},
  CLOSED: {label: 'Encerrado', stepIndex: 6, tone: 'success'},
  CANCELLED: {label: 'Cancelado', stepIndex: -1, tone: 'danger'},
};

export const RENTAL_OPERATION_FLOW: RentalStatus[] = [
  'RESERVED',
  'SEPARATED',
  'PICKED_UP',
  'IN_RENTAL',
  'RETURNED',
  'INSPECTED',
  'CLOSED',
];

export const RENTAL_DELIVERY_MODE_LABELS: Record<RentalDeliveryMode, string> = {
  PICKUP_STORE: 'Retirada e devolução na loja (Pegue e Monte)',
  DELIVERY_ONLY: 'Entrega e coleta pela loja (sem montagem)',
  DELIVERY_MOUNT: 'Entrega, montagem e desmontagem no local',
};

export const RENTAL_RETURN_CONDITION_LABELS: Record<RentalReturnCondition, string> = {
  NO_DAMAGE: 'Sem avarias',
  DAMAGED: 'Com avaria',
  MISSING_ITEM: 'Item faltante / perda',
};

export const RENTAL_CHARGE_TYPE_LABELS: Record<RentalChargeType, string> = {
  LATE_FEE: 'Multa / diárias extras por atraso',
  DAMAGE_REPAIR: 'Reparo / restauração por avaria',
  MISSING_REPLACEMENT: 'Reposição por perda / item faltante',
  CLEANING_FEE: 'Taxa adicional de limpeza',
};

export const RENTAL_MAINTENANCE_KIND_LABELS: Record<RentalMaintenanceKind, string> = {
  MAINTENANCE: 'Manutenção preventiva / estrutural',
  CLEANING: 'Limpeza e higienização',
  REPAIR: 'Reparo pós-avaria',
};

export const RENTAL_MAINTENANCE_STATUS_META: Record<
  RentalMaintenanceStatus,
  {label: string; tone: 'warning' | 'info' | 'success' | 'neutral'}
> = {
  OPEN: {label: 'Aberta', tone: 'warning'},
  IN_PROGRESS: {label: 'Em execução', tone: 'info'},
  COMPLETED: {label: 'Concluída', tone: 'success'},
  CANCELLED: {label: 'Cancelada', tone: 'neutral'},
};

export interface RentalAvailabilityRules {
  provisionalQuoteHoldHours: number;
  requireDepositConfirmation: boolean;
  defaultPrepTurnoverHours: number;
}

export const DEFAULT_RENTAL_RULES: RentalAvailabilityRules = {
  provisionalQuoteHoldHours: 48,
  requireDepositConfirmation: true,
  defaultPrepTurnoverHours: 12,
};

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/**
 * Converte data AAAA-MM-DD + horário HH:mm no fuso America/Sao_Paulo (-03:00 fixo)
 * para timestamp UTC em milissegundos, garantindo ordenação e comparação determinística.
 */
export function parseSpDateTimeMs(isoDate: string, timeHHmm = '09:00'): number {
  const parts = parseIsoDateParts(isoDate);
  if (!parts) {
    throw new Error(`Data inválida: ${isoDate}`);
  }
  const timeMatch = /^(\d{2}):(\d{2})$/.exec(timeHHmm.trim());
  const hh = timeMatch ? Math.min(23, Math.max(0, Number(timeMatch[1]))) : 9;
  const mm = timeMatch ? Math.min(59, Math.max(0, Number(timeMatch[2]))) : 0;
  // America/Sao_Paulo = UTC-3 (sem horário de verão desde 2019)
  return Date.UTC(parts.year, parts.month - 1, parts.day, hh + 3, mm, 0, 0);
}

/**
 * Calcula a janela real de ocupação de uma unidade de locação incluindo o tempo de preparo/limpeza.
 */
export function computeRentalWindowMs(params: {
  pickupDate: string;
  pickupTime?: string | null;
  returnDate: string;
  returnTime?: string | null;
  prepTurnoverHours?: number;
  isOverdueUninspected?: boolean;
  referenceTodayIso?: string;
}): {startMs: number; endMs: number} {
  const startMs = parseSpDateTimeMs(params.pickupDate, params.pickupTime || '09:00');
  let rawEndMs = parseSpDateTimeMs(params.returnDate, params.returnTime || '18:00');
  if (rawEndMs <= startMs) {
    rawEndMs = startMs + 9 * HOUR_MS;
  }

  // A data prevista de devolução NÃO libera o item se ele já passou do prazo sem conferência física
  if (params.isOverdueUninspected) {
    const todayIso = params.referenceTodayIso || todayIsoDateSP();
    const todayEndMs = parseSpDateTimeMs(todayIso, '23:59');
    if (todayEndMs > rawEndMs) {
      rawEndMs = todayEndMs;
    }
  }

  const prepHours = Math.max(0, Math.min(720, Math.round(params.prepTurnoverHours ?? 12)));
  return {
    startMs,
    endMs: rawEndMs + prepHours * HOUR_MS,
  };
}

export function doRentalWindowsOverlap(
  a: {startMs: number; endMs: number},
  b: {startMs: number; endMs: number},
): boolean {
  return a.startMs < b.endMs && b.startMs < a.endMs;
}

/**
 * Calcula número de dias corridos de locação (mínimo 1 dia).
 */
export function calculateRentalPeriodDays(pickupDate: string, returnDate: string): number {
  const start = parseIsoDateParts(pickupDate);
  const end = parseIsoDateParts(returnDate);
  if (!start || !end) return 1;
  const startUtc = Date.UTC(start.year, start.month - 1, start.day);
  const endUtc = Date.UTC(end.year, end.month - 1, end.day);
  const diffDays = Math.round((endUtc - startUtc) / DAY_MS);
  return Math.max(1, diffDays === 0 ? 1 : diffDays);
}

/**
 * Calcula preço unitário do período considerando pacote fim de semana ou semana quando vantajoso.
 */
export function calculateRentalPeriodUnitPriceCents(params: {
  dailyPriceCents: number;
  weekendPriceCents?: number | null;
  weekPriceCents?: number | null;
  pickupDate: string;
  returnDate: string;
}): {days: number; unitPriceCents: number; appliedTier: 'DAILY' | 'WEEKEND' | 'WEEK'} {
  const days = calculateRentalPeriodDays(params.pickupDate, params.returnDate);
  if (
    days >= 5 &&
    days <= 7 &&
    typeof params.weekPriceCents === 'number' &&
    params.weekPriceCents > 0
  ) {
    return {days, unitPriceCents: params.weekPriceCents, appliedTier: 'WEEK'};
  }

  const startParts = parseIsoDateParts(params.pickupDate);
  if (
    startParts &&
    days >= 2 &&
    days <= 3 &&
    typeof params.weekendPriceCents === 'number' &&
    params.weekendPriceCents > 0
  ) {
    const startWeekday = new Date(
      Date.UTC(startParts.year, startParts.month - 1, startParts.day),
    ).getUTCDay();
    // Sexta (5) ou Sábado (6) com 2-3 dias -> pacote fim de semana
    if (startWeekday === 5 || startWeekday === 6) {
      return {days, unitPriceCents: params.weekendPriceCents, appliedTier: 'WEEKEND'};
    }
  }

  return {
    days,
    unitPriceCents: Math.max(0, Math.round(params.dailyPriceCents * days)),
    appliedTier: 'DAILY',
  };
}

export interface LateFeeItemInput {
  name: string;
  quantity: number;
  dailyPriceCents: number;
  lateFeeDailyCents: number;
}

export interface LateFeeCalculationResult {
  lateDays: number;
  suggestedFeeCents: number;
  breakdown: Array<{
    name: string;
    quantity: number;
    dailyLateRateCents: number;
    subtotalCents: number;
  }>;
}

/**
 * Calcula diárias extras e multa sugerida por atraso na devolução.
 */
export function calculateLateReturnFeeCents(params: {
  expectedReturnDate: string;
  actualReturnDate: string;
  items: LateFeeItemInput[];
}): LateFeeCalculationResult {
  const exp = parseIsoDateParts(params.expectedReturnDate);
  const act = parseIsoDateParts(params.actualReturnDate);
  if (!exp || !act) {
    return {lateDays: 0, suggestedFeeCents: 0, breakdown: []};
  }
  const expUtc = Date.UTC(exp.year, exp.month - 1, exp.day);
  const actUtc = Date.UTC(act.year, act.month - 1, act.day);
  const lateDays = Math.max(0, Math.round((actUtc - expUtc) / DAY_MS));
  if (lateDays === 0) {
    return {lateDays: 0, suggestedFeeCents: 0, breakdown: []};
  }

  const breakdown = params.items.map((item) => {
    const dailyLateRateCents =
      item.lateFeeDailyCents > 0 ? item.lateFeeDailyCents : item.dailyPriceCents;
    const subtotalCents = Math.max(0, dailyLateRateCents) * Math.max(1, item.quantity) * lateDays;
    return {
      name: item.name,
      quantity: item.quantity,
      dailyLateRateCents,
      subtotalCents,
    };
  });

  return {
    lateDays,
    suggestedFeeCents: breakdown.reduce((acc, row) => acc + row.subtotalCents, 0),
    breakdown,
  };
}

/**
 * Adiciona dias corridos a uma data AAAA-MM-DD (útil para arrastar/remanejar na Agenda Gantt).
 */
export function shiftIsoDateDays(isoDate: string, deltaDays: number): string {
  const parts = parseIsoDateParts(isoDate);
  if (!parts) return isoDate;
  const dt = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + deltaDays));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Gera link seguro https://wa.me/ para envio rápido de orçamento/comprovante pelo atendimento.
 */
export function buildWhatsAppQuoteUrl(phone: string | null | undefined, message: string): string {
  const digits = (phone ?? '').replace(/\D/g, '');
  const cleanPhone = digits.length >= 10 && digits.length <= 11 ? `55${digits}` : digits;
  const encodedText = encodeURIComponent(message.slice(0, 1800));
  if (!cleanPhone) {
    return `https://wa.me/?text=${encodedText}`;
  }
  return `https://wa.me/${cleanPhone}?text=${encodedText}`;
}
