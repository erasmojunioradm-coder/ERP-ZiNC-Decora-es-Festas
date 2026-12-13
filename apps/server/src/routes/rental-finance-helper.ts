import type {Prisma} from '@prisma/client';
import {
  AppError,
  ErrorCode,
  generateInstallmentSchedule,
  todayIsoDateSP,
  type FinancePaymentMethod,
} from '@zinc/shared';
import {allocateNextSequenceCode} from './catalog-helpers.js';

export async function resolveRentalFinanceDefaults(
  tx: Prisma.TransactionClient,
  kind: 'RECEIVABLE' | 'PAYABLE',
): Promise<{categoryId: string | null; costCenterId: string | null}> {
  const preferredCode = kind === 'RECEIVABLE' ? '1.02' : '2.07';
  const catType = kind === 'RECEIVABLE' ? 'REVENUE' : 'EXPENSE';

  const [preferredCat, fallbackCat, preferredCc, fallbackCc] = await Promise.all([
    tx.financeCategory.findFirst({where: {code: preferredCode, active: true}}),
    tx.financeCategory.findFirst({where: {type: catType, active: true}, orderBy: {code: 'asc'}}),
    tx.financeCostCenter.findFirst({where: {code: 'LOCACOES', active: true}}),
    tx.financeCostCenter.findFirst({where: {active: true}, orderBy: {code: 'asc'}}),
  ]);

  return {
    categoryId: preferredCat?.id ?? fallbackCat?.id ?? null,
    costCenterId: preferredCc?.id ?? fallbackCc?.id ?? null,
  };
}

export async function createRentalFinanceEntryTx(
  tx: Prisma.TransactionClient,
  params: {
    kind: 'RECEIVABLE' | 'PAYABLE';
    origin: 'LOCACAO' | 'DESPESA_AVULSA' | 'MANUAL';
    originRefId: string;
    description: string;
    customerId?: string | null;
    totalCents: number;
    paidNowCents?: number;
    paidPaymentMethod?: FinancePaymentMethod;
    balancePaymentMethod?: FinancePaymentMethod;
    accountId?: string | null;
    installmentCount?: number;
    firstDueDate?: string;
    notes?: string | null;
    actorUserId: string;
    actorName: string;
  },
): Promise<{financeEntryId: string; code: string; settledNowCents: number}> {
  if (params.totalCents <= 0) {
    throw new AppError({
      code: ErrorCode.VALIDATION_ERROR,
      message: 'O valor do lançamento financeiro de locação deve ser maior que zero.',
    });
  }

  const todayIso = todayIsoDateSP();
  const firstDueDate = params.firstDueDate || todayIso;
  const paidNowCents = Math.max(0, Math.min(params.totalCents, params.paidNowCents ?? 0));
  const remainingCents = params.totalCents - paidNowCents;
  const instCount = Math.max(1, Math.min(24, params.installmentCount ?? 1));
  const paidMethod = params.paidPaymentMethod ?? 'PIX';
  const balMethod = params.balancePaymentMethod ?? paidMethod;

  const defaults = await resolveRentalFinanceDefaults(tx, params.kind);
  const code = await allocateNextSequenceCode(tx, 'FINANCEIRO', 'FIN-', 6);

  // Montar parcelas: se houver sinal pago agora e saldo restante, Parcela 1 = sinal e restantes = saldo
  interface PlannedInstallment {
    installmentNumber: number;
    totalInstallments: number;
    dueDate: string;
    amountCents: number;
    settleImmediate: boolean;
  }

  const planned: PlannedInstallment[] = [];
  if (paidNowCents > 0 && remainingCents > 0) {
    const restSchedule = generateInstallmentSchedule({
      totalCents: remainingCents,
      count: instCount,
      firstDueDate,
      recurrence: 'MONTHLY',
    });
    const totalCount = 1 + restSchedule.length;
    planned.push({
      installmentNumber: 1,
      totalInstallments: totalCount,
      dueDate: todayIso,
      amountCents: paidNowCents,
      settleImmediate: Boolean(params.accountId),
    });
    for (let i = 0; i < restSchedule.length; i++) {
      const item = restSchedule[i]!;
      planned.push({
        installmentNumber: i + 2,
        totalInstallments: totalCount,
        dueDate: item.dueDate,
        amountCents: item.amountCents,
        settleImmediate: false,
      });
    }
  } else if (paidNowCents > 0 && remainingCents === 0) {
    planned.push({
      installmentNumber: 1,
      totalInstallments: 1,
      dueDate: todayIso,
      amountCents: params.totalCents,
      settleImmediate: Boolean(params.accountId),
    });
  } else {
    const schedule = generateInstallmentSchedule({
      totalCents: params.totalCents,
      count: instCount,
      firstDueDate,
      recurrence: 'MONTHLY',
    });
    for (const item of schedule) {
      planned.push({
        installmentNumber: item.installmentNumber,
        totalInstallments: item.totalInstallments,
        dueDate: item.dueDate,
        amountCents: item.amountCents,
        settleImmediate: false,
      });
    }
  }

  const entry = await tx.financeEntry.create({
    data: {
      code,
      kind: params.kind,
      origin: params.origin,
      originRefId: params.originRefId,
      description: params.description,
      categoryId: defaults.categoryId,
      costCenterId: defaults.costCenterId,
      customerId: params.customerId ?? null,
      paymentMethod: paidNowCents > 0 ? paidMethod : balMethod,
      totalCents: params.totalCents,
      installmentCount: planned.length,
      recurrence: 'MONTHLY',
      issueDate: todayIso,
      firstDueDate,
      notes: params.notes ?? null,
      createdByUserId: params.actorUserId,
      createdByName: params.actorName,
      installments: {
        create: planned.map((p) => ({
          installmentNumber: p.installmentNumber,
          totalInstallments: p.totalInstallments,
          dueDate: p.dueDate,
          amountCents: p.amountCents,
          paidCents: 0,
          status: 'OPEN',
        })),
      },
    },
    include: {
      installments: {orderBy: {installmentNumber: 'asc'}},
    },
  });

  let settledNowCents = 0;
  if (paidNowCents > 0 && params.accountId && entry.installments[0]) {
    const account = await tx.financeAccount.findUnique({where: {id: params.accountId}});
    if (!account || !account.active) {
      throw new AppError({
        code: ErrorCode.NOT_FOUND,
        message: 'Conta ou caixa informado para recebimento não encontrado ou inativo.',
      });
    }

    const firstInst = entry.installments[0];
    const delta = params.kind === 'RECEIVABLE' ? firstInst.amountCents : -firstInst.amountCents;

    const settlement = await tx.financeSettlement.create({
      data: {
        installmentId: firstInst.id,
        accountId: account.id,
        paymentMethod: paidMethod,
        settledDate: todayIso,
        principalCents: firstInst.amountCents,
        interestCents: 0,
        lateFeeCents: 0,
        discountCents: 0,
        totalCents: firstInst.amountCents,
        notes: 'Recebimento automático na operação de locação',
        actorUserId: params.actorUserId,
        actorName: params.actorName,
      },
    });

    await tx.financeInstallment.update({
      where: {id: firstInst.id},
      data: {
        paidCents: firstInst.amountCents,
        status: 'PAID',
        settledAt: new Date(),
      },
    });

    await tx.financeAccount.update({
      where: {id: account.id},
      data: {balanceCents: account.balanceCents + delta},
    });

    await tx.financeCashMovement.create({
      data: {
        accountId: account.id,
        movementType: params.kind === 'RECEIVABLE' ? 'INFLOW' : 'OUTFLOW',
        direction: params.kind === 'RECEIVABLE' ? 'IN' : 'OUT',
        amountCents: firstInst.amountCents,
        movementDate: todayIso,
        description: `${entry.code} · ${params.description}`,
        paymentMethod: paidMethod,
        categoryId: entry.categoryId,
        costCenterId: entry.costCenterId,
        settlementId: settlement.id,
        actorUserId: params.actorUserId,
        actorName: params.actorName,
      },
    });

    settledNowCents = firstInst.amountCents;
  }

  return {
    financeEntryId: entry.id,
    code: entry.code,
    settledNowCents,
  };
}
