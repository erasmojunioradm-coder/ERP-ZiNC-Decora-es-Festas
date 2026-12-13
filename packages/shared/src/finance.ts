import {splitInstallmentsCents, type Cents} from './money.js';

export type FinanceEntryKind = 'RECEIVABLE' | 'PAYABLE';

export type FinanceEntryOrigin =
  | 'MANUAL'
  | 'DESPESA_AVULSA'
  | 'SALDO_INICIAL'
  | 'VENDA_PDV'
  | 'LOCACAO'
  | 'ENCOMENDA'
  | 'COMPRA';

export type FinanceInstallmentStatus = 'OPEN' | 'PARTIAL' | 'PAID' | 'OVERDUE' | 'CANCELLED';

export type FinanceAccountType = 'BANK' | 'POS_DRAWER' | 'WALLET' | 'SAFE';

export type FinancePaymentMethod =
  | 'PIX'
  | 'DINHEIRO'
  | 'TRANSFERENCIA'
  | 'CARTAO_DEBITO'
  | 'CARTAO_CREDITO'
  | 'BOLETO'
  | 'CREDIARIO'
  | 'VALE_TROCA'
  | 'OUTRA';

export type FinanceRecurrenceType = 'MONTHLY' | 'BIWEEKLY' | 'WEEKLY';

export type FinanceCategoryType = 'REVENUE' | 'EXPENSE';

export type FinanceCashMovementType =
  | 'INFLOW'
  | 'OUTFLOW'
  | 'TRANSFER_IN'
  | 'TRANSFER_OUT'
  | 'OPENING_BALANCE'
  | 'REVERSAL_IN'
  | 'REVERSAL_OUT';

export const FINANCE_ENTRY_KIND_LABELS: Record<FinanceEntryKind, string> = {
  RECEIVABLE: 'Conta a Receber',
  PAYABLE: 'Conta a Pagar',
};

export const FINANCE_ORIGIN_LABELS: Record<FinanceEntryOrigin, string> = {
  MANUAL: 'Lançamento Manual',
  DESPESA_AVULSA: 'Despesa Avulsa',
  SALDO_INICIAL: 'Saldo Inicial (Implantação)',
  VENDA_PDV: 'Venda PDV',
  LOCACAO: 'Locação',
  ENCOMENDA: 'Encomenda',
  COMPRA: 'Compra / Entrada',
};

export const FINANCE_ACCOUNT_TYPE_LABELS: Record<FinanceAccountType, string> = {
  BANK: 'Conta Bancária',
  POS_DRAWER: 'Caixa do Balcão (PDV)',
  WALLET: 'Carteira Digital / Conta Pix',
  SAFE: 'Cofre / Reserva Interna',
};

export const FINANCE_PAYMENT_METHOD_LABELS: Record<FinancePaymentMethod, string> = {
  PIX: 'Pix',
  DINHEIRO: 'Dinheiro',
  TRANSFERENCIA: 'Transferência Bancária (TED/DOC)',
  CARTAO_DEBITO: 'Cartão de Débito',
  CARTAO_CREDITO: 'Cartão de Crédito',
  BOLETO: 'Boleto Bancário',
  CREDIARIO: 'Crediário da Loja',
  VALE_TROCA: 'Vale-Troca',
  OUTRA: 'Outra Forma',
};

export const FINANCE_RECURRENCE_LABELS: Record<FinanceRecurrenceType, string> = {
  MONTHLY: 'Mensal',
  BIWEEKLY: 'Quinzenal (15 dias)',
  WEEKLY: 'Semanal (7 dias)',
};

export const FINANCE_CATEGORY_TYPE_LABELS: Record<FinanceCategoryType, string> = {
  REVENUE: 'Receita (Entrada)',
  EXPENSE: 'Despesa (Saída)',
};

export const FINANCE_INSTALLMENT_STATUS_META: Record<
  FinanceInstallmentStatus,
  {label: string; tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral'}
> = {
  OPEN: {label: 'Em aberto', tone: 'info'},
  PARTIAL: {label: 'Parcial', tone: 'warning'},
  PAID: {label: 'Quitada', tone: 'success'},
  OVERDUE: {label: 'Vencida', tone: 'danger'},
  CANCELLED: {label: 'Cancelada', tone: 'neutral'},
};

export const FINANCE_MOVEMENT_TYPE_LABELS: Record<FinanceCashMovementType, string> = {
  INFLOW: 'Recebimento',
  OUTFLOW: 'Pagamento',
  TRANSFER_IN: 'Transferência Recebida',
  TRANSFER_OUT: 'Transferência Enviada',
  OPENING_BALANCE: 'Saldo Inicial',
  REVERSAL_IN: 'Estorno (Entrada)',
  REVERSAL_OUT: 'Estorno (Saída)',
};

export const INITIAL_COST_CENTERS = [
  {
    code: 'VENDAS_LOJA',
    name: 'Vendas Loja',
    description: 'Vendas de balcão, PDV, balões, descartáveis e artigos de festa.',
  },
  {
    code: 'LOCACOES',
    name: 'Locações',
    description: 'Aluguel de peças, painéis, mesas, móveis, kits pegue-e-monte e reposições.',
  },
  {
    code: 'ENCOMENDAS',
    name: 'Encomendas',
    description: 'Arcos orgânicos, decorações personalizadas e montagens sob encomenda.',
  },
  {
    code: 'DESPESAS_ADMIN',
    name: 'Despesas Administrativas',
    description: 'Aluguel, energia, internet, embalagens, equipe e estrutura geral da loja.',
  },
] as const;

export const INITIAL_FINANCE_CATEGORIES: ReadonlyArray<{
  code: string;
  name: string;
  type: FinanceCategoryType;
  description: string;
}> = [
  {
    code: '1.01',
    name: 'Vendas de Produtos e Artigos',
    type: 'REVENUE',
    description: 'Receitas de vendas diretas na loja e balcão.',
  },
  {
    code: '1.02',
    name: 'Locações de Peças e Kits',
    type: 'REVENUE',
    description: 'Receitas de locação do acervo e pacotes pegue-e-monte.',
  },
  {
    code: '1.03',
    name: 'Encomendas e Decorações',
    type: 'REVENUE',
    description: 'Receitas de arcos de balões e projetos sob encomenda.',
  },
  {
    code: '1.04',
    name: 'Montagem, Frete e Serviços',
    type: 'REVENUE',
    description: 'Taxas de entrega, montagem, desmontagem e serviços adicionais.',
  },
  {
    code: '1.09',
    name: 'Outras Receitas',
    type: 'REVENUE',
    description: 'Recebimentos diversos e reembolsos.',
  },
  {
    code: '2.01',
    name: 'Compra de Mercadorias e Insumos',
    type: 'EXPENSE',
    description: 'Reposição de estoque de venda, balões, gás hélio e materiais.',
  },
  {
    code: '2.02',
    name: 'Aluguel e Condomínio',
    type: 'EXPENSE',
    description: 'Locação do ponto comercial, depósito e encargos do imóvel.',
  },
  {
    code: '2.03',
    name: 'Energia, Água e Internet',
    type: 'EXPENSE',
    description: 'Contas de consumo, telefonia e internet da loja.',
  },
  {
    code: '2.04',
    name: 'Embalagens e Suprimentos',
    type: 'EXPENSE',
    description: 'Caixas, sacolas, fitas, papelaria e materiais de expediente.',
  },
  {
    code: '2.05',
    name: 'Equipe, Diárias e Comissões',
    type: 'EXPENSE',
    description: 'Salários, diárias de montagem/entrega e comissionamento.',
  },
  {
    code: '2.06',
    name: 'Manutenção e Reparos do Acervo',
    type: 'EXPENSE',
    description: 'Pintura, lavagem, conserto de móveis e reposição de peças.',
  },
  {
    code: '2.07',
    name: 'Combustível, Frete e Entregas',
    type: 'EXPENSE',
    description: 'Deslocamento de entregas, retiradas e fretes de fornecedores.',
  },
  {
    code: '2.08',
    name: 'Taxas Bancárias, Maquininha e Impostos',
    type: 'EXPENSE',
    description: 'Tarifas de boleto/Pix, taxas de cartão e tributos.',
  },
  {
    code: '2.09',
    name: 'Despesas Administrativas Diversas',
    type: 'EXPENSE',
    description: 'Despesas avulsas gerais da operação.',
  },
];

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function parseIsoDateParts(isoDate: string): {year: number; month: number; day: number} {
  const trimmed = isoDate.trim().slice(0, 10);
  if (!ISO_DATE_RE.test(trimmed)) {
    throw new RangeError(`Data inválida (use AAAA-MM-DD): "${isoDate}"`);
  }
  const [yStr, mStr, dStr] = trimmed.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    throw new RangeError(`Data calendário inexistente: "${isoDate}"`);
  }
  return {year, month, day};
}

export function formatIsoDateParts(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function todayIsoDateSP(referenceDate: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(referenceDate);
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

export function addDaysToIsoDate(isoDate: string, days: number): string {
  const {year, month, day} = parseIsoDateParts(isoDate);
  const utc = new Date(Date.UTC(year, month - 1, day + days));
  return formatIsoDateParts(utc.getUTCFullYear(), utc.getUTCMonth() + 1, utc.getUTCDate());
}

export function addMonthsToIsoDateClamped(isoDate: string, months: number): string {
  const {year, month, day} = parseIsoDateParts(isoDate);
  const totalMonths = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex = ((totalMonths % 12) + 12) % 12; // 0..11
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, lastDayOfTargetMonth);
  return formatIsoDateParts(targetYear, targetMonthIndex + 1, clampedDay);
}

/**
 * Gera exatamente N datas de vencimento respeitando a recorrência sem deslocamento de fuso.
 */
export function generateInstallmentDueDates(
  firstDueDate: string,
  count: number,
  recurrence: FinanceRecurrenceType,
): string[] {
  if (!Number.isInteger(count) || count <= 0) {
    throw new RangeError('A quantidade de parcelas deve ser um inteiro positivo.');
  }
  parseIsoDateParts(firstDueDate);

  const dates: string[] = [];
  for (let i = 0; i < count; i++) {
    if (i === 0) {
      dates.push(firstDueDate.trim().slice(0, 10));
    } else if (recurrence === 'MONTHLY') {
      dates.push(addMonthsToIsoDateClamped(firstDueDate, i));
    } else if (recurrence === 'BIWEEKLY') {
      dates.push(addDaysToIsoDate(firstDueDate, i * 15));
    } else {
      dates.push(addDaysToIsoDate(firstDueDate, i * 7));
    }
  }
  return dates;
}

export interface GeneratedInstallmentItem {
  installmentNumber: number;
  totalInstallments: number;
  dueDate: string;
  amountCents: Cents;
}

/**
 * Gera o cronograma completo de parcelas com rateio exato em centavos (sem perda nem sobra).
 */
export function generateInstallmentSchedule(params: {
  totalCents: Cents;
  count: number;
  firstDueDate: string;
  recurrence: FinanceRecurrenceType;
}): GeneratedInstallmentItem[] {
  const amounts = splitInstallmentsCents(params.totalCents, params.count);
  const dates = generateInstallmentDueDates(params.firstDueDate, params.count, params.recurrence);

  return amounts.map((amountCents, index) => ({
    installmentNumber: index + 1,
    totalInstallments: params.count,
    dueDate: dates[index]!,
    amountCents,
  }));
}

/**
 * Calcula quantos dias corridos uma parcela está em atraso na data de referência.
 */
export function calculateOverdueDays(dueDate: string, referenceDate: string): number {
  const due = parseIsoDateParts(dueDate);
  const ref = parseIsoDateParts(referenceDate);
  const dueMs = Date.UTC(due.year, due.month - 1, due.day);
  const refMs = Date.UTC(ref.year, ref.month - 1, ref.day);
  const diffDays = Math.floor((refMs - dueMs) / (24 * 60 * 60 * 1000));
  return diffDays > 0 ? diffDays : 0;
}

export interface LateChargesCalculation {
  overdueDays: number;
  principalRemainingCents: Cents;
  lateFeeCents: Cents;
  interestCents: Cents;
  totalDueCents: Cents;
}

/**
 * Calcula multa fixa e juros proporcionais por dia de atraso em centavos inteiros.
 */
export function calculateLateChargesCents(params: {
  principalRemainingCents: Cents;
  dueDate: string;
  referenceDate: string;
  lateFeeBps: number;
  interestRateBpsMonthly: number;
}): LateChargesCalculation {
  const principal = Math.max(0, Math.round(params.principalRemainingCents));
  const overdueDays = calculateOverdueDays(params.dueDate, params.referenceDate);

  if (principal <= 0 || overdueDays <= 0) {
    return {
      overdueDays: 0,
      principalRemainingCents: principal,
      lateFeeCents: 0,
      interestCents: 0,
      totalDueCents: principal,
    };
  }

  const safeLateFeeBps = Math.max(0, Math.round(params.lateFeeBps));
  const safeInterestMonthlyBps = Math.max(0, Math.round(params.interestRateBpsMonthly));

  const lateFeeCents = Math.round((principal * safeLateFeeBps) / 10_000);
  const interestCents = Math.round((principal * safeInterestMonthlyBps * overdueDays) / (10_000 * 30));

  return {
    overdueDays,
    principalRemainingCents: principal,
    lateFeeCents,
    interestCents,
    totalDueCents: principal + lateFeeCents + interestCents,
  };
}

export function resolveEffectiveInstallmentStatus(
  storedStatus: string,
  dueDate: string,
  referenceDate: string,
): FinanceInstallmentStatus {
  if (storedStatus === 'PAID') return 'PAID';
  if (storedStatus === 'CANCELLED') return 'CANCELLED';
  const overdueDays = calculateOverdueDays(dueDate, referenceDate);
  if (overdueDays > 0 && (storedStatus === 'OPEN' || storedStatus === 'PARTIAL')) {
    return 'OVERDUE';
  }
  if (storedStatus === 'PARTIAL') return 'PARTIAL';
  return 'OPEN';
}

export function formatIsoDateBR(isoDate: string): string {
  const clean = isoDate.trim().slice(0, 10);
  if (!ISO_DATE_RE.test(clean)) return isoDate;
  const [y, m, d] = clean.split('-');
  return `${d}/${m}/${y}`;
}
