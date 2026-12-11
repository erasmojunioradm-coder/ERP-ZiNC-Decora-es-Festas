import type {
  FinanceAccountType,
  FinanceCategoryType,
  FinanceCashMovementType,
  FinanceEntryKind,
  FinanceEntryOrigin,
  FinanceInstallmentStatus,
  FinancePaymentMethod,
  LateChargesCalculation,
} from '@zinc/shared';

export interface FinanceCostCenterItem {
  id: string;
  code: string;
  name: string;
  description: string | null;
  active: boolean;
}

export interface FinanceCategoryItem {
  id: string;
  code: string;
  name: string;
  type: FinanceCategoryType;
  description: string | null;
  active: boolean;
}

export interface FinanceAccountItem {
  id: string;
  name: string;
  accountType: FinanceAccountType;
  bankName: string | null;
  agency: string | null;
  accountNumber: string | null;
  pixKey: string | null;
  initialBalanceCents: number;
  balanceCents: number;
  openingBalanceDate: string | null;
  notes: string | null;
  isDefault: boolean;
  active: boolean;
}

export interface FinancePersonRef {
  id: string;
  name: string;
  document?: string | null;
  status?: string;
}

export interface FinanceSettlementItem {
  id: string;
  installmentId: string;
  accountId: string;
  paymentMethod: FinancePaymentMethod;
  settledDate: string;
  principalCents: number;
  interestCents: number;
  lateFeeCents: number;
  discountCents: number;
  totalCents: number;
  notes: string | null;
  reversedAt: string | null;
  reversalReason: string | null;
  reversedByName: string | null;
  actorName: string | null;
  createdAt: string;
  account?: {
    id: string;
    name: string;
    accountType: FinanceAccountType;
  };
}

export interface FinanceInstallmentItem {
  id: string;
  entryId: string;
  code: string;
  kind: FinanceEntryKind;
  origin: FinanceEntryOrigin;
  description: string;
  installmentNumber: number;
  totalInstallments: number;
  dueDate: string;
  issueDate: string;
  amountCents: number;
  paidCents: number;
  remainingCents: number;
  status: FinanceInstallmentStatus;
  storedStatus: string;
  settledAt: string | null;
  paymentMethod: FinancePaymentMethod;
  lateFeeBps: number;
  interestRateBpsMonthly: number;
  lateCharges: LateChargesCalculation;
  category: FinanceCategoryItem | null;
  costCenter: FinanceCostCenterItem | null;
  customer: FinancePersonRef | null;
  supplier: FinancePersonRef | null;
  notes: string | null;
  attachmentCount: number;
  settlements: FinanceSettlementItem[];
}

export interface FinanceMetadataResponse {
  costCenters: FinanceCostCenterItem[];
  categories: FinanceCategoryItem[];
  accounts: FinanceAccountItem[];
  openingBalanceDate: string | null;
  customers: FinancePersonRef[];
  suppliers: FinancePersonRef[];
}

export interface FinanceCashFlowMovementItem {
  id: string;
  accountId: string;
  movementType: FinanceCashMovementType;
  direction: 'IN' | 'OUT';
  amountCents: number;
  movementDate: string;
  description: string;
  paymentMethod: FinancePaymentMethod | null;
  isReversed: boolean;
  actorName: string | null;
  counterpartAccountName: string | null;
  account: {
    id: string;
    name: string;
    accountType: FinanceAccountType;
  };
  category: {
    id: string;
    code: string;
    name: string;
  } | null;
  costCenter: {
    id: string;
    code: string;
    name: string;
  } | null;
  createdAt: string;
}

export interface FinanceCashFlowResponse {
  period: 'weekly' | 'monthly' | 'annual';
  referenceDate: string;
  rangeStart: string;
  rangeEnd: string;
  openingBalanceDate: string | null;
  kpis: {
    receivedInflowsCents: number;
    paidOutflowsCents: number;
    netCashResultCents: number;
    consolidatedBalanceCents: number;
    openReceivableCents: number;
    openPayableCents: number;
    overdueReceivableCents: number;
    overduePayableCents: number;
  };
  series: Array<{
    key: string;
    label: string;
    start: string;
    end: string;
    inflowsCents: number;
    outflowsCents: number;
    netCents: number;
  }>;
  expensesByCategory: Array<{label: string; valueCents: number}>;
  cashByCostCenter: Array<{label: string; inflowsCents: number; outflowsCents: number}>;
  accounts: FinanceAccountItem[];
  costCenters: FinanceCostCenterItem[];
  categories: FinanceCategoryItem[];
  movements: FinanceCashFlowMovementItem[];
}
