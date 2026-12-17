import type {Prisma, PrismaClient} from '@prisma/client';
import type {FastifyInstance} from 'fastify';
import {createHash} from 'node:crypto';
import {
  AppError,
  buildWhatsAppCustomOrderUrl,
  calculateConsumableUsageCostCents,
  calculateCustomOrderFinancials,
  CONTRACT_TYPE_LABELS,
  CUSTOM_ORDER_DELIVERY_MODE_LABELS,
  CUSTOM_ORDER_STAGE_META,
  CUSTOM_ORDER_TYPE_LABELS,
  ErrorCode,
  evaluateCustomOrderDelay,
  formatBRL,
  formatContractItemsBlock,
  formatDateTimeBR,
  generateCustomOrderPdfBytes,
  generateInstallmentSchedule,
  interpolateContractTemplate,
  parseIsoDateParts,
  sanitizeFilenameForHeader,
  SYSTEM_CONSTANTS,
  todayIsoDateSP,
  type CustomOrderDeliveryMode,
  type CustomOrderPdfKind,
  type CustomOrderStage,
  type CustomOrderType,
  type FinancePaymentMethod,
} from '@zinc/shared';
import {z} from 'zod';
import {writeAuditLog} from '../security/audit.js';
import {runSerializedWriteTx} from '../security/tx-lock.js';
import {allocateNextSequenceCode, requireAnyPermission} from './catalog-helpers.js';

const isoDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Informe data válida no formato AAAA-MM-DD.')
  .refine((val) => {
    try {
      parseIsoDateParts(val);
      return true;
    } catch {
      return false;
    }
  }, 'Data calendário inválida.');

const timeHHmmSchema = z
  .string()
  .trim()
  .regex(/^\d{2}:\d{2}$/, 'Informe horário válido no formato HH:mm.');

const orderTypeSchema = z.enum([
  'BALLOON_ARCH',
  'CUSTOM_PANEL',
  'CAKE_TOPPER',
  'THEMATIC_KIT',
  'OTHER',
]);

const orderStageSchema = z.enum([
  'RECEIVED',
  'IN_PRODUCTION',
  'READY',
  'DELIVERED',
  'CLOSED',
  'CANCELLED',
]);

const deliveryModeSchema = z.enum(['PICKUP_STORE', 'DELIVERY_ONLY', 'DELIVERY_MOUNT']);

const paymentMethodSchema = z.enum([
  'PIX',
  'DINHEIRO',
  'TRANSFERENCIA',
  'CARTAO_DEBITO',
  'CARTAO_CREDITO',
  'BOLETO',
  'CREDIARIO',
  'VALE_TROCA',
  'OUTRA',
]);

const initialMaterialSchema = z.object({
  consumableId: z.string().trim().min(1),
  lotId: z.string().trim().optional().nullable(),
  quantityUsed: z.number().int().min(1).max(100_000),
  notes: z.string().trim().max(300).optional().nullable(),
});

const createCustomOrderSchema = z.object({
  orderType: orderTypeSchema.default('BALLOON_ARCH'),
  customerId: z.string().trim().min(1, 'Selecione o cliente da encomenda.'),
  assignedEmployeeId: z.string().trim().optional().nullable(),
  sellerEmployeeId: z.string().trim().optional().nullable(),
  title: z.string().trim().min(2, 'Informe o título resumido da encomenda.').max(140),
  description: z.string().trim().min(3, 'Descreva os detalhes da encomenda sob medida.').max(4000),
  colorsPalette: z.string().trim().max(200).optional().nullable(),
  theme: z.string().trim().max(120).optional().nullable(),
  dimensionsText: z.string().trim().max(120).optional().nullable(),
  deliveryMode: deliveryModeSchema.default('PICKUP_STORE'),
  deliveryAddress: z.string().trim().max(300).optional().nullable(),
  dueDate: isoDateSchema,
  dueTime: timeHHmmSchema.default('14:00'),
  subtotalCents: z.number().int().min(0).max(500_000_000),
  discountCents: z.number().int().min(0).max(500_000_000).default(0),
  extraFeeCents: z.number().int().min(0).max(500_000_000).default(0),
  signalPaidCents: z.number().int().min(0).max(500_000_000).default(0),
  paymentMethod: paymentMethodSchema.default('PIX'),
  accountId: z.string().trim().optional().nullable(),
  installmentCount: z.number().int().min(1).max(24).default(1),
  firstDueDate: isoDateSchema.optional().nullable(),
  extraCostCents: z.number().int().min(0).max(500_000_000).default(0),
  notes: z.string().trim().max(2000).optional().nullable(),
  materials: z.array(initialMaterialSchema).max(SYSTEM_CONSTANTS.MAX_ITEMS_ARRAY).default([]),
});

const updateCustomOrderSchema = z.object({
  orderType: orderTypeSchema.optional(),
  assignedEmployeeId: z.string().trim().optional().nullable(),
  sellerEmployeeId: z.string().trim().optional().nullable(),
  title: z.string().trim().min(2).max(140).optional(),
  description: z.string().trim().min(3).max(4000).optional(),
  colorsPalette: z.string().trim().max(200).optional().nullable(),
  theme: z.string().trim().max(120).optional().nullable(),
  dimensionsText: z.string().trim().max(120).optional().nullable(),
  deliveryMode: deliveryModeSchema.optional(),
  deliveryAddress: z.string().trim().max(300).optional().nullable(),
  dueDate: isoDateSchema.optional(),
  dueTime: timeHHmmSchema.optional(),
  subtotalCents: z.number().int().min(0).max(500_000_000).optional(),
  discountCents: z.number().int().min(0).max(500_000_000).optional(),
  extraFeeCents: z.number().int().min(0).max(500_000_000).optional(),
  extraCostCents: z.number().int().min(0).max(500_000_000).optional(),
  paymentMethod: paymentMethodSchema.optional(),
  installmentCount: z.number().int().min(1).max(24).optional(),
  notes: z.string().trim().max(2000).optional().nullable(),
});

const moveStageSchema = z.object({
  toStage: orderStageSchema,
  assignedEmployeeId: z.string().trim().optional().nullable(),
  deliveredToName: z.string().trim().max(140).optional().nullable(),
  deliveryNotes: z.string().trim().max(600).optional().nullable(),
  cancellationReason: z.string().trim().max(500).optional().nullable(),
  cancelOpenFinance: z.boolean().default(true),
  notes: z.string().trim().max(600).optional().nullable(),
});

const addMaterialSchema = z.object({
  consumableId: z.string().trim().min(1, 'Selecione o material consumível.'),
  lotId: z.string().trim().optional().nullable(),
  quantityUsed: z.number().int().min(1, 'Quantidade consumida deve ser maior que zero.').max(100_000),
  notes: z.string().trim().max(300).optional().nullable(),
});

const registerPaymentSchema = z.object({
  amountCents: z.number().int().min(1, 'Informe um valor de pagamento maior que zero.').max(500_000_000),
  paymentMethod: paymentMethodSchema.default('PIX'),
  accountId: z.string().trim().optional().nullable(),
  notes: z.string().trim().max(400).optional().nullable(),
});

const generateContractSchema = z.object({
  templateId: z.string().trim().optional().nullable(),
  signalCents: z.number().int().min(0).max(500_000_000).optional(),
  notes: z.string().trim().max(500).optional().nullable(),
});

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  PIX: 'Pix',
  DINHEIRO: 'Dinheiro',
  TRANSFERENCIA: 'Transferência Bancária',
  CARTAO_DEBITO: 'Cartão de Débito',
  CARTAO_CREDITO: 'Cartão de Crédito',
  BOLETO: 'Boleto',
  CREDIARIO: 'Crediário Loja',
  VALE_TROCA: 'Vale-Troca',
  OUTRA: 'Outra Forma',
};

export async function resolveCustomOrderFinanceDefaults(
  tx: Prisma.TransactionClient,
): Promise<{categoryId: string | null; costCenterId: string | null}> {
  const [cat, fallbackCat, cc, fallbackCc] = await Promise.all([
    tx.financeCategory.findFirst({where: {code: '1.03', active: true}}),
    tx.financeCategory.findFirst({where: {type: 'REVENUE', active: true}, orderBy: {code: 'asc'}}),
    tx.financeCostCenter.findFirst({where: {code: 'ENCOMENDAS', active: true}}),
    tx.financeCostCenter.findFirst({where: {active: true}, orderBy: {code: 'asc'}}),
  ]);

  return {
    categoryId: cat?.id ?? fallbackCat?.id ?? null,
    costCenterId: cc?.id ?? fallbackCc?.id ?? null,
  };
}

export async function createCustomOrderFinanceEntryTx(
  tx: Prisma.TransactionClient,
  params: {
    customOrderId: string;
    orderCode: string;
    description: string;
    customerId: string;
    totalCents: number;
    paidNowCents: number;
    paymentMethod: FinancePaymentMethod;
    accountId?: string | null;
    installmentCount: number;
    firstDueDate: string;
    notes?: string | null;
    actorUserId: string;
    actorName: string;
  },
): Promise<{financeEntryId: string; code: string; settledNowCents: number; resolvedAccountId: string | null}> {
  const todayIso = todayIsoDateSP();
  const firstDueDate = params.firstDueDate || todayIso;
  const paidNowCents = Math.max(0, Math.min(params.totalCents, params.paidNowCents));
  const remainingCents = Math.max(0, params.totalCents - paidNowCents);
  const instCount = Math.max(1, Math.min(24, params.installmentCount || 1));

  const defaults = await resolveCustomOrderFinanceDefaults(tx);
  const finCode = await allocateNextSequenceCode(tx, 'FINANCEIRO', 'FIN-', 6);

  interface PlannedInst {
    installmentNumber: number;
    totalInstallments: number;
    dueDate: string;
    amountCents: number;
    isSignal: boolean;
  }

  const planned: PlannedInst[] = [];
  if (paidNowCents > 0 && remainingCents > 0) {
    const rest = generateInstallmentSchedule({
      totalCents: remainingCents,
      count: instCount,
      firstDueDate,
      recurrence: 'MONTHLY',
    });
    const totalCount = 1 + rest.length;
    planned.push({
      installmentNumber: 1,
      totalInstallments: totalCount,
      dueDate: todayIso,
      amountCents: paidNowCents,
      isSignal: true,
    });
    for (let i = 0; i < rest.length; i++) {
      planned.push({
        installmentNumber: i + 2,
        totalInstallments: totalCount,
        dueDate: rest[i]!.dueDate,
        amountCents: rest[i]!.amountCents,
        isSignal: false,
      });
    }
  } else if (paidNowCents > 0 && remainingCents === 0) {
    planned.push({
      installmentNumber: 1,
      totalInstallments: 1,
      dueDate: todayIso,
      amountCents: params.totalCents,
      isSignal: true,
    });
  } else {
    const rest = generateInstallmentSchedule({
      totalCents: params.totalCents,
      count: instCount,
      firstDueDate,
      recurrence: 'MONTHLY',
    });
    for (const item of rest) {
      planned.push({
        installmentNumber: item.installmentNumber,
        totalInstallments: item.totalInstallments,
        dueDate: item.dueDate,
        amountCents: item.amountCents,
        isSignal: false,
      });
    }
  }

  const entry = await tx.financeEntry.create({
    data: {
      code: finCode,
      kind: 'RECEIVABLE',
      origin: 'ENCOMENDA',
      originRefId: params.customOrderId,
      description: params.description,
      categoryId: defaults.categoryId,
      costCenterId: defaults.costCenterId,
      customerId: params.customerId,
      paymentMethod: params.paymentMethod,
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
  let resolvedAccountId: string | null = params.accountId ?? null;

  if (paidNowCents > 0 && entry.installments[0]) {
    const account = resolvedAccountId
      ? await tx.financeAccount.findUnique({where: {id: resolvedAccountId}})
      : await tx.financeAccount.findFirst({
          where: {active: true},
          orderBy: [{isDefault: 'desc'}, {accountType: 'asc'}, {name: 'asc'}],
        });

    if (!account || !account.active) {
      throw new AppError({
        code: ErrorCode.NOT_FOUND,
        message: 'Nenhuma conta financeira ativa encontrada para lançar o sinal da encomenda.',
      });
    }
    resolvedAccountId = account.id;
    const signalInst = entry.installments[0];

    const settlement = await tx.financeSettlement.create({
      data: {
        installmentId: signalInst.id,
        accountId: account.id,
        paymentMethod: params.paymentMethod,
        settledDate: todayIso,
        principalCents: signalInst.amountCents,
        totalCents: signalInst.amountCents,
        notes: `Sinal recebido na encomenda ${params.orderCode}`,
        actorUserId: params.actorUserId,
        actorName: params.actorName,
      },
    });

    await tx.financeInstallment.update({
      where: {id: signalInst.id},
      data: {
        paidCents: signalInst.amountCents,
        status: 'PAID',
        settledAt: new Date(),
      },
    });

    await tx.financeAccount.update({
      where: {id: account.id},
      data: {balanceCents: {increment: signalInst.amountCents}},
    });

    await tx.financeCashMovement.create({
      data: {
        accountId: account.id,
        movementType: 'INFLOW',
        direction: 'IN',
        amountCents: signalInst.amountCents,
        movementDate: todayIso,
        description: `${entry.code} · ${params.description}`,
        paymentMethod: params.paymentMethod,
        categoryId: defaults.categoryId,
        costCenterId: defaults.costCenterId,
        settlementId: settlement.id,
        actorUserId: params.actorUserId,
        actorName: params.actorName,
      },
    });

    settledNowCents = signalInst.amountCents;
  }

  return {
    financeEntryId: entry.id,
    code: entry.code,
    settledNowCents,
    resolvedAccountId,
  };
}

async function consumeMaterialTx(
  tx: Prisma.TransactionClient,
  params: {
    customOrderId: string;
    orderCode: string;
    consumableId: string;
    lotId?: string | null;
    quantityUsed: number;
    notes?: string | null;
    actorUserId: string;
    actorName: string;
  },
) {
  const cons = await tx.consumableItem.findUnique({where: {id: params.consumableId}});
  if (!cons || !cons.active) {
    throw new AppError({
      code: ErrorCode.NOT_FOUND,
      message: 'Material consumível não encontrado ou inativo.',
    });
  }
  if (cons.currentStockQty < params.quantityUsed) {
    throw new AppError({
      code: ErrorCode.CONFLICT,
      statusCode: 409,
      message: `Saldo insuficiente de "${cons.name}" (${cons.currentStockQty} ${cons.usageUnit} disponível para baixa de ${params.quantityUsed} ${cons.usageUnit}).`,
    });
  }

  let lot: {id: string; lotCode: string; remainingQty: number; location: string | null} | null =
    null;
  if (params.lotId) {
    const foundLot = await tx.inventoryLot.findUnique({where: {id: params.lotId}});
    if (!foundLot || !foundLot.active || foundLot.consumableId !== cons.id) {
      throw new AppError({
        code: ErrorCode.NOT_FOUND,
        message: 'Lote de material consumível não encontrado para este item.',
      });
    }
    if (foundLot.remainingQty < params.quantityUsed) {
      throw new AppError({
        code: ErrorCode.CONFLICT,
        statusCode: 409,
        message: `Saldo insuficiente no lote ${foundLot.lotCode} (${foundLot.remainingQty} ${cons.usageUnit} disponível).`,
      });
    }
    lot = foundLot;
  }

  const consUpdate = await tx.consumableItem.updateMany({
    where: {id: cons.id, currentStockQty: {gte: params.quantityUsed}},
    data: {
      currentStockQty: {decrement: params.quantityUsed},
      lastMovedAt: new Date(),
    },
  });
  if (consUpdate.count !== 1) {
    throw new AppError({
      code: ErrorCode.CONFLICT,
      statusCode: 409,
      message: `Saldo insuficiente de "${cons.name}" ao registrar consumo.`,
    });
  }
  const refreshedCons = await tx.consumableItem.findUniqueOrThrow({
    where: {id: cons.id},
    select: {currentStockQty: true},
  });
  const nextBalance = refreshedCons.currentStockQty;

  if (lot) {
    const lotUpdate = await tx.inventoryLot.updateMany({
      where: {id: lot.id, remainingQty: {gte: params.quantityUsed}},
      data: {remainingQty: {decrement: params.quantityUsed}},
    });
    if (lotUpdate.count !== 1) {
      throw new AppError({
        code: ErrorCode.CONFLICT,
        statusCode: 409,
        message: `Saldo insuficiente no lote ${lot.lotCode}.`,
      });
    }
  }

  const cost = calculateConsumableUsageCostCents({
    purchaseCostCents: cons.costCents,
    conversionFactor: cons.conversionFactor,
    quantityUsed: params.quantityUsed,
  });

  await tx.stockMovement.create({
    data: {
      itemScope: 'CONSUMABLE',
      consumableId: cons.id,
      lotId: lot?.id ?? null,
      movementType: 'EXIT',
      quantityDelta: -params.quantityUsed,
      balanceAfter: nextBalance,
      unitCostCents: cost.unitCostCents,
      fromLocation: lot?.location ?? cons.location,
      reason: `Consumo na encomenda ${params.orderCode}${params.notes ? ` · ${params.notes}` : ''}`,
      documentRef: params.orderCode,
      originType: 'CUSTOM_ORDER',
      originId: params.customOrderId,
      actorUserId: params.actorUserId,
      actorName: params.actorName,
    },
  });

  const created = await tx.customOrderMaterial.create({
    data: {
      customOrderId: params.customOrderId,
      consumableId: cons.id,
      lotId: lot?.id ?? null,
      sku: cons.sku,
      name: cons.name,
      usageUnit: cons.usageUnit,
      quantityUsed: params.quantityUsed,
      unitCostCents: cost.unitCostCents,
      totalCostCents: cost.totalCostCents,
      notes: params.notes ?? null,
      actorUserId: params.actorUserId,
      actorName: params.actorName,
    },
  });

  return created;
}

async function recalculateCustomOrderFinancialsTx(
  tx: Prisma.TransactionClient,
  customOrderId: string,
) {
  const order = await tx.customOrder.findUniqueOrThrow({where: {id: customOrderId}});
  const activeMaterials = await tx.customOrderMaterial.findMany({
    where: {customOrderId, reversedAt: null},
    select: {totalCostCents: true},
  });
  const materialCostCents = activeMaterials.reduce((acc, m) => acc + m.totalCostCents, 0);

  const fin = calculateCustomOrderFinancials({
    subtotalCents: order.subtotalCents,
    discountCents: order.discountCents,
    extraFeeCents: order.extraFeeCents,
    signalPaidCents: order.signalPaidCents,
    materialsCostCents: materialCostCents,
    extraCostCents: order.extraCostCents,
  });

  return tx.customOrder.update({
    where: {id: customOrderId},
    data: {
      totalCents: fin.totalCents,
      signalPaidCents: fin.paidCents,
      remainingCents: fin.remainingCents,
      materialCostCents: fin.materialsCostCents,
      totalCostCents: fin.totalCostCents,
      profitCents: fin.profitCents,
      marginBps: fin.marginBps,
    },
  });
}

function formatCustomOrderSummary(
  row: {
    id: string;
    code: string;
    orderType: string;
    stage: string;
    customerId: string;
    customerName: string;
    customerPhone: string | null;
    assignedEmployeeId: string | null;
    assignedName: string | null;
    sellerEmployeeId: string | null;
    sellerName: string | null;
    title: string;
    description: string;
    colorsPalette: string | null;
    theme: string | null;
    dimensionsText: string | null;
    deliveryMode: string;
    deliveryAddress: string | null;
    dueDate: string;
    dueTime: string;
    startedAt: Date | null;
    readyAt: Date | null;
    deliveredAt: Date | null;
    closedAt: Date | null;
    cancelledAt: Date | null;
    cancellationReason: string | null;
    deliveredToName: string | null;
    deliveryNotes: string | null;
    subtotalCents: number;
    discountCents: number;
    extraFeeCents: number;
    totalCents: number;
    signalPaidCents: number;
    remainingCents: number;
    paymentMethod: string;
    accountId: string | null;
    installmentCount: number;
    materialCostCents: number;
    extraCostCents: number;
    totalCostCents: number;
    profitCents: number;
    marginBps: number;
    financeEntryId: string | null;
    contractId: string | null;
    posSaleId: string | null;
    notes: string | null;
    createdByUserId: string | null;
    createdByName: string | null;
    createdAt: Date;
    updatedAt: Date;
    _count?: {materials: number; contracts: number; events: number};
  },
  todayIso: string,
  extra?: {attachmentsCount?: number},
) {
  const delay = evaluateCustomOrderDelay({
    stage: row.stage,
    dueDate: row.dueDate,
    dueTime: row.dueTime,
    referenceDateIso: todayIso,
  });

  return {
    id: row.id,
    code: row.code,
    orderType: row.orderType as CustomOrderType,
    stage: row.stage as CustomOrderStage,
    customerId: row.customerId,
    customerName: row.customerName,
    customerPhone: row.customerPhone,
    assignedEmployeeId: row.assignedEmployeeId,
    assignedName: row.assignedName,
    sellerEmployeeId: row.sellerEmployeeId,
    sellerName: row.sellerName,
    title: row.title,
    description: row.description,
    colorsPalette: row.colorsPalette,
    theme: row.theme,
    dimensionsText: row.dimensionsText,
    deliveryMode: row.deliveryMode as CustomOrderDeliveryMode,
    deliveryAddress: row.deliveryAddress,
    dueDate: row.dueDate,
    dueTime: row.dueTime,
    startedAt: row.startedAt?.toISOString() ?? null,
    readyAt: row.readyAt?.toISOString() ?? null,
    deliveredAt: row.deliveredAt?.toISOString() ?? null,
    closedAt: row.closedAt?.toISOString() ?? null,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    cancellationReason: row.cancellationReason,
    deliveredToName: row.deliveredToName,
    deliveryNotes: row.deliveryNotes,
    subtotalCents: row.subtotalCents,
    discountCents: row.discountCents,
    extraFeeCents: row.extraFeeCents,
    totalCents: row.totalCents,
    signalPaidCents: row.signalPaidCents,
    remainingCents: row.remainingCents,
    paymentMethod: row.paymentMethod,
    accountId: row.accountId,
    installmentCount: row.installmentCount,
    materialCostCents: row.materialCostCents,
    extraCostCents: row.extraCostCents,
    totalCostCents: row.totalCostCents,
    profitCents: row.profitCents,
    marginBps: row.marginBps,
    financeEntryId: row.financeEntryId,
    contractId: row.contractId,
    posSaleId: row.posSaleId,
    notes: row.notes,
    createdByUserId: row.createdByUserId,
    createdByName: row.createdByName,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    delay,
    materialsCount: row._count?.materials ?? 0,
    contractsCount: row._count?.contracts ?? 0,
    attachmentsCount: extra?.attachmentsCount ?? 0,
  };
}

export function registerCustomOrderRoutes(app: FastifyInstance, prisma: PrismaClient): void {
  const canView = requireAnyPermission(prisma, [
    'orders:view',
    'orders:edit',
    'sales:view',
    'agenda:view',
    'pos:operate',
  ]);
  const canEdit = requireAnyPermission(prisma, ['orders:edit']);
  const canReceivePayment = requireAnyPermission(prisma, [
    'orders:edit',
    'finance:settle',
    'pos:operate',
  ]);
  const canEmitContract = requireAnyPermission(prisma, ['orders:edit', 'contracts:edit']);

  // Bootstrap com funcionários, consumíveis (com lotes e custo por unidade de uso) e contas financeiras
  app.get('/api/v1/custom-orders/bootstrap', {preHandler: canView}, async (_request, reply) => {
    const [employees, consumables, accounts, company] = await Promise.all([
      prisma.employee.findMany({
        where: {active: true},
        select: {id: true, name: true, jobTitle: true, isSeller: true},
        orderBy: {name: 'asc'},
      }),
      prisma.consumableItem.findMany({
        where: {active: true},
        include: {
          lots: {
            where: {active: true, remainingQty: {gt: 0}},
            orderBy: [{expiresAt: 'asc'}, {createdAt: 'asc'}],
          },
        },
        orderBy: {name: 'asc'},
      }),
      prisma.financeAccount.findMany({
        where: {active: true},
        orderBy: [{isDefault: 'desc'}, {accountType: 'asc'}, {name: 'asc'}],
      }),
      prisma.company.findUnique({
        where: {id: 'zinc-loja-unica'},
        select: {tradeName: true},
      }),
    ]);

    return reply.status(200).send({
      companyName: company?.tradeName ?? 'ZiNC Decorações & Festas',
      employees,
      accounts,
      consumables: consumables.map((c) => {
        const unitCost = calculateConsumableUsageCostCents({
          purchaseCostCents: c.costCents,
          conversionFactor: c.conversionFactor,
          quantityUsed: 1,
        }).unitCostCents;
        return {
          id: c.id,
          sku: c.sku,
          name: c.name,
          category: c.categoryLabel,
          unit: c.unit,
          usageUnit: c.usageUnit,
          conversionFactor: c.conversionFactor,
          currentStockQty: c.currentStockQty,
          minStockQty: c.minStockQty,
          costCents: c.costCents,
          usageUnitCostCents: unitCost,
          location: c.location,
          lots: c.lots.map((l) => ({
            id: l.id,
            lotCode: l.lotCode,
            expiresAt: l.expiresAt,
            remainingQty: l.remainingQty,
            location: l.location,
          })),
        };
      }),
    });
  });

  // Listagem + Kanban summary KPIs
  app.get('/api/v1/custom-orders', {preHandler: canView}, async (request, reply) => {
    const query = request.query as {
      stage?: string;
      orderType?: string;
      onlyOverdue?: string;
      assignedEmployeeId?: string;
      search?: string;
      includeCancelled?: string;
    };
    const todayIso = todayIsoDateSP();
    const search = (query.search ?? '').trim();

    const rows = await prisma.customOrder.findMany({
      where: {
        ...(query.stage && query.stage !== 'ALL'
          ? {stage: query.stage}
          : query.includeCancelled === 'true'
            ? {}
            : {stage: {not: 'CANCELLED'}}),
        ...(query.orderType && query.orderType !== 'ALL' ? {orderType: query.orderType} : {}),
        ...(query.assignedEmployeeId ? {assignedEmployeeId: query.assignedEmployeeId} : {}),
        ...(search
          ? {
              OR: [
                {code: {contains: search}},
                {title: {contains: search}},
                {customerName: {contains: search}},
                {theme: {contains: search}},
                {colorsPalette: {contains: search}},
                {assignedName: {contains: search}},
              ],
            }
          : {}),
      },
      include: {
        _count: {
          select: {
            materials: {where: {reversedAt: null}},
            contracts: true,
            events: true,
          },
        },
      },
      orderBy: [{dueDate: 'asc'}, {dueTime: 'asc'}, {createdAt: 'desc'}],
      take: 300,
    });

    const orderIds = rows.map((r) => r.id);
    const attachmentCounts =
      orderIds.length > 0
        ? await prisma.attachment.groupBy({
            by: ['entityId'],
            where: {entityType: 'ORDER', entityId: {in: orderIds}},
            _count: {_all: true},
          })
        : [];
    const attMap = new Map(attachmentCounts.map((a) => [a.entityId, a._count._all]));

    let formatted = rows.map((r) =>
      formatCustomOrderSummary(r, todayIso, {attachmentsCount: attMap.get(r.id) ?? 0}),
    );

    if (query.onlyOverdue === 'true') {
      formatted = formatted.filter((o) => o.delay.isOverdue);
    }

    const activeNonCancelled = formatted.filter((o) => o.stage !== 'CANCELLED');
    const totalRevenueCents = activeNonCancelled.reduce((acc, o) => acc + o.totalCents, 0);
    const totalCostCents = activeNonCancelled.reduce((acc, o) => acc + o.totalCostCents, 0);
    const totalProfitCents = activeNonCancelled.reduce((acc, o) => acc + o.profitCents, 0);

    return reply.status(200).send({
      todayIso,
      summary: {
        totalCount: formatted.length,
        receivedCount: formatted.filter((o) => o.stage === 'RECEIVED').length,
        inProductionCount: formatted.filter((o) => o.stage === 'IN_PRODUCTION').length,
        readyCount: formatted.filter((o) => o.stage === 'READY').length,
        deliveredCount: formatted.filter((o) => o.stage === 'DELIVERED').length,
        closedCount: formatted.filter((o) => o.stage === 'CLOSED').length,
        cancelledCount: formatted.filter((o) => o.stage === 'CANCELLED').length,
        overdueCount: formatted.filter((o) => o.delay.isOverdue).length,
        dueTodayCount: formatted.filter((o) => o.delay.isDueToday).length,
        pendingReceivableCents: activeNonCancelled.reduce((acc, o) => acc + o.remainingCents, 0),
        totalRevenueCents,
        totalCostCents,
        totalProfitCents,
        avgMarginBps:
          totalRevenueCents > 0 ? Math.round((totalProfitCents / totalRevenueCents) * 10_000) : 0,
      },
      customOrders: formatted,
    });
  });

  // Detalhe completo da encomenda
  app.get('/api/v1/custom-orders/:id', {preHandler: canView}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const todayIso = todayIsoDateSP();

    const order = await prisma.customOrder.findUnique({
      where: {id},
      include: {
        customer: {include: {phones: true, emails: true, addresses: true}},
        materials: {
          include: {
            consumable: {
              select: {id: true, sku: true, name: true, usageUnit: true, currentStockQty: true},
            },
            lot: {select: {id: true, lotCode: true, expiresAt: true}},
          },
          orderBy: {createdAt: 'desc'},
        },
        events: {orderBy: {createdAt: 'desc'}},
        financeEntry: {
          include: {
            installments: {
              orderBy: {installmentNumber: 'asc'},
              include: {
                settlements: {
                  orderBy: {createdAt: 'desc'},
                  include: {account: {select: {id: true, name: true}}},
                },
              },
            },
          },
        },
        contracts: {
          orderBy: {createdAt: 'desc'},
          select: {
            id: true,
            code: true,
            status: true,
            totalCents: true,
            signedAt: true,
            createdAt: true,
          },
        },
        posSales: {
          orderBy: {createdAt: 'desc'},
          select: {
            id: true,
            code: true,
            status: true,
            totalCents: true,
            paidCents: true,
            createdAt: true,
          },
        },
        _count: {
          select: {
            materials: {where: {reversedAt: null}},
            contracts: true,
            events: true,
          },
        },
      },
    });

    if (!order) {
      throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Encomenda não encontrada.'});
    }

    const [attachments, company] = await Promise.all([
      prisma.attachment.findMany({
        where: {entityType: 'ORDER', entityId: order.id},
        orderBy: {createdAt: 'desc'},
        select: {
          id: true,
          fileName: true,
          notes: true,
          category: true,
          mimeType: true,
          sizeBytes: true,
          createdAt: true,
        },
      }),
      prisma.company.findUnique({
        where: {id: 'zinc-loja-unica'},
        select: {tradeName: true},
      }),
    ]);

    const summary = formatCustomOrderSummary(order, todayIso, {
      attachmentsCount: attachments.length,
    });
    const stageMeta = CUSTOM_ORDER_STAGE_META[summary.stage] ?? CUSTOM_ORDER_STAGE_META.RECEIVED;
    const whatsappUrl = buildWhatsAppCustomOrderUrl({
      phone: order.customerPhone,
      customerName: order.customerName,
      companyName: company?.tradeName ?? 'ZiNC Decorações & Festas',
      orderCode: order.code,
      title: order.title,
      stageLabel: stageMeta.label,
      dueDate: order.dueDate,
      dueTime: order.dueTime,
      totalCents: order.totalCents,
      paidCents: order.signalPaidCents,
      remainingCents: order.remainingCents,
    });

    return reply.status(200).send({
      customOrder: {
        ...summary,
        customer: {
          id: order.customer.id,
          name: order.customer.name,
          document: order.customer.document,
          phones: order.customer.phones,
          emails: order.customer.emails,
          addresses: order.customer.addresses,
        },
        materials: order.materials.map((m) => ({
          ...m,
          reversedAt: m.reversedAt?.toISOString() ?? null,
          createdAt: m.createdAt.toISOString(),
        })),
        events: order.events.map((e) => ({
          ...e,
          createdAt: e.createdAt.toISOString(),
        })),
        financeEntry: order.financeEntry
          ? {
              ...order.financeEntry,
              createdAt: order.financeEntry.createdAt.toISOString(),
              updatedAt: order.financeEntry.updatedAt.toISOString(),
              installments: order.financeEntry.installments.map((inst) => ({
                ...inst,
                settledAt: inst.settledAt?.toISOString() ?? null,
                createdAt: inst.createdAt.toISOString(),
                settlements: inst.settlements.map((st) => ({
                  ...st,
                  createdAt: st.createdAt.toISOString(),
                })),
              })),
            }
          : null,
        contracts: order.contracts.map((c) => ({
          ...c,
          signedAt: c.signedAt?.toISOString() ?? null,
          createdAt: c.createdAt.toISOString(),
        })),
        posSales: order.posSales.map((s) => ({
          ...s,
          createdAt: s.createdAt.toISOString(),
        })),
        attachments: attachments.map((a) => ({
          id: a.id,
          title: a.notes || a.fileName,
          originalName: a.fileName,
          category: a.category,
          mimeType: a.mimeType,
          sizeBytes: a.sizeBytes,
          createdAt: a.createdAt.toISOString(),
        })),
        whatsappUrl,
      },
    });
  });

  // Criar nova encomenda sob medida (com financeiro + consumo inicial opcional de insumos)
  app.post('/api/v1/custom-orders', {preHandler: canEdit}, async (request, reply) => {
    const parsed = createCustomOrderSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados inválidos para criação da encomenda.',
      });
    }

    const data = parsed.data;
    const actor = request.authUser!;
    const todayIso = todayIsoDateSP();

    const customer = await prisma.customer.findUnique({
      where: {id: data.customerId},
      include: {phones: true, addresses: true},
    });
    if (!customer || !customer.active) {
      throw new AppError({
        code: ErrorCode.NOT_FOUND,
        message: 'Cliente não encontrado ou inativo.',
      });
    }

    const [assignedEmp, sellerEmp] = await Promise.all([
      data.assignedEmployeeId
        ? prisma.employee.findUnique({where: {id: data.assignedEmployeeId}})
        : Promise.resolve(null),
      data.sellerEmployeeId
        ? prisma.employee.findUnique({where: {id: data.sellerEmployeeId}})
        : Promise.resolve(null),
    ]);

    const primaryPhone =
      customer.phones.find((p) => p.isPrimary)?.phone ?? customer.phones[0]?.phone ?? null;
    const primaryAddr =
      customer.addresses.find((a) => a.isPrimary) ?? customer.addresses[0] ?? null;
    const fallbackAddress = primaryAddr
      ? `${primaryAddr.street}, ${primaryAddr.number} - ${primaryAddr.neighborhood}, ${primaryAddr.city}/${primaryAddr.state}`
      : null;
    const deliveryAddress =
      data.deliveryMode === 'PICKUP_STORE'
        ? data.deliveryAddress || null
        : data.deliveryAddress || fallbackAddress;

    const initialFin = calculateCustomOrderFinancials({
      subtotalCents: data.subtotalCents,
      discountCents: data.discountCents,
      extraFeeCents: data.extraFeeCents,
      signalPaidCents: data.signalPaidCents,
      materialsCostCents: 0,
      extraCostCents: data.extraCostCents,
    });

    const created = await runSerializedWriteTx(prisma, async (tx) => {
      const code = await allocateNextSequenceCode(tx, 'ENCOMENDA', 'ENC-', 6);

      const order = await tx.customOrder.create({
        data: {
          code,
          orderType: data.orderType,
          stage: 'RECEIVED',
          customerId: customer.id,
          customerName: customer.name,
          customerPhone: primaryPhone,
          assignedEmployeeId: assignedEmp?.id ?? null,
          assignedName: assignedEmp?.name ?? null,
          sellerEmployeeId: sellerEmp?.id ?? null,
          sellerName: sellerEmp?.name ?? actor.name,
          title: data.title,
          description: data.description,
          colorsPalette: data.colorsPalette || null,
          theme: data.theme || null,
          dimensionsText: data.dimensionsText || null,
          deliveryMode: data.deliveryMode,
          deliveryAddress,
          dueDate: data.dueDate,
          dueTime: data.dueTime,
          subtotalCents: initialFin.subtotalCents,
          discountCents: initialFin.discountCents,
          extraFeeCents: initialFin.extraFeeCents,
          totalCents: initialFin.totalCents,
          signalPaidCents: initialFin.paidCents,
          remainingCents: initialFin.remainingCents,
          paymentMethod: data.paymentMethod,
          accountId: data.accountId || null,
          installmentCount: data.installmentCount,
          materialCostCents: 0,
          extraCostCents: initialFin.extraCostCents,
          totalCostCents: initialFin.totalCostCents,
          profitCents: initialFin.profitCents,
          marginBps: initialFin.marginBps,
          notes: data.notes || null,
          createdByUserId: actor.userId,
          createdByName: actor.name,
          events: {
            create: [
              {
                fromStage: null,
                toStage: 'RECEIVED',
                actionLabel: 'Pedido de encomenda recebido',
                notes:
                  `${CUSTOM_ORDER_TYPE_LABELS[data.orderType]} · Entrega prevista para ${data.dueDate} às ${data.dueTime}.` +
                  (initialFin.paidCents > 0
                    ? ` Sinal de ${formatBRL(initialFin.paidCents)} registrado.`
                    : ''),
                actorUserId: actor.userId,
                actorName: actor.name,
              },
            ],
          },
        },
      });

      // Baixa inicial de materiais consumíveis, se enviados
      for (const mat of data.materials) {
        await consumeMaterialTx(tx, {
          customOrderId: order.id,
          orderCode: order.code,
          consumableId: mat.consumableId,
          lotId: mat.lotId,
          quantityUsed: mat.quantityUsed,
          notes: mat.notes,
          actorUserId: actor.userId,
          actorName: actor.name,
        });
      }

      // Gerar lançamento financeiro a receber (sinal quitado + saldo restante)
      let financeEntryId: string | null = null;
      let resolvedAccountId: string | null = data.accountId || null;
      if (initialFin.totalCents > 0) {
        const finRes = await createCustomOrderFinanceEntryTx(tx, {
          customOrderId: order.id,
          orderCode: order.code,
          description: `Encomenda ${order.code} · ${order.customerName} (${order.title})`,
          customerId: customer.id,
          totalCents: initialFin.totalCents,
          paidNowCents: initialFin.paidCents,
          paymentMethod: data.paymentMethod as FinancePaymentMethod,
          accountId: data.accountId,
          installmentCount: data.installmentCount,
          firstDueDate: data.firstDueDate || data.dueDate || todayIso,
          notes: `Encomenda ${order.code} (${CUSTOM_ORDER_TYPE_LABELS[data.orderType]}).`,
          actorUserId: actor.userId,
          actorName: actor.name,
        });
        financeEntryId = finRes.financeEntryId;
        resolvedAccountId = finRes.resolvedAccountId;
      }

      await tx.customOrder.update({
        where: {id: order.id},
        data: {
          financeEntryId,
          accountId: resolvedAccountId,
        },
      });

      const refreshed = await recalculateCustomOrderFinancialsTx(tx, order.id);

      await writeAuditLog(tx, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'CUSTOM_ORDER_CREATED',
        entityType: 'CustomOrder',
        entityId: refreshed.id,
        summary: `Encomenda ${refreshed.code} (${refreshed.title}) criada para ${refreshed.customerName} — Total ${formatBRL(refreshed.totalCents)}, sinal ${formatBRL(refreshed.signalPaidCents)}.`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return refreshed;
    });

    return reply.status(201).send({
      customOrder: formatCustomOrderSummary(created, todayIso),
    });
  });

  // Atualizar especificações, prazo, responsável ou valores da encomenda
  app.patch('/api/v1/custom-orders/:id', {preHandler: canEdit}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const parsed = updateCustomOrderSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados inválidos para atualizar a encomenda.',
      });
    }

    const data = parsed.data;
    const actor = request.authUser!;
    const todayIso = todayIsoDateSP();

    const updated = await runSerializedWriteTx(prisma, async (tx) => {
      const existing = await tx.customOrder.findUnique({where: {id}});
      if (!existing) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Encomenda não encontrada.'});
      }
      if (existing.stage === 'CANCELLED') {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Encomenda cancelada não pode ser editada.',
        });
      }

      let assignedName = existing.assignedName;
      if (data.assignedEmployeeId !== undefined) {
        if (data.assignedEmployeeId) {
          const emp = await tx.employee.findUnique({where: {id: data.assignedEmployeeId}});
          assignedName = emp?.name ?? null;
        } else {
          assignedName = null;
        }
      }

      let sellerName = existing.sellerName;
      if (data.sellerEmployeeId !== undefined) {
        if (data.sellerEmployeeId) {
          const emp = await tx.employee.findUnique({where: {id: data.sellerEmployeeId}});
          sellerName = emp?.name ?? null;
        } else {
          sellerName = null;
        }
      }

      await tx.customOrder.update({
        where: {id},
        data: {
          ...(data.orderType !== undefined ? {orderType: data.orderType} : {}),
          ...(data.assignedEmployeeId !== undefined
            ? {assignedEmployeeId: data.assignedEmployeeId || null, assignedName}
            : {}),
          ...(data.sellerEmployeeId !== undefined
            ? {sellerEmployeeId: data.sellerEmployeeId || null, sellerName}
            : {}),
          ...(data.title !== undefined ? {title: data.title} : {}),
          ...(data.description !== undefined ? {description: data.description} : {}),
          ...(data.colorsPalette !== undefined
            ? {colorsPalette: data.colorsPalette || null}
            : {}),
          ...(data.theme !== undefined ? {theme: data.theme || null} : {}),
          ...(data.dimensionsText !== undefined
            ? {dimensionsText: data.dimensionsText || null}
            : {}),
          ...(data.deliveryMode !== undefined ? {deliveryMode: data.deliveryMode} : {}),
          ...(data.deliveryAddress !== undefined
            ? {deliveryAddress: data.deliveryAddress || null}
            : {}),
          ...(data.dueDate !== undefined ? {dueDate: data.dueDate} : {}),
          ...(data.dueTime !== undefined ? {dueTime: data.dueTime} : {}),
          ...(data.subtotalCents !== undefined ? {subtotalCents: data.subtotalCents} : {}),
          ...(data.discountCents !== undefined ? {discountCents: data.discountCents} : {}),
          ...(data.extraFeeCents !== undefined ? {extraFeeCents: data.extraFeeCents} : {}),
          ...(data.extraCostCents !== undefined ? {extraCostCents: data.extraCostCents} : {}),
          ...(data.paymentMethod !== undefined ? {paymentMethod: data.paymentMethod} : {}),
          ...(data.installmentCount !== undefined
            ? {installmentCount: data.installmentCount}
            : {}),
          ...(data.notes !== undefined ? {notes: data.notes || null} : {}),
        },
      });

      const refreshed = await recalculateCustomOrderFinancialsTx(tx, id);

      // Se o valor total mudou e há lançamento financeiro com saldo aberto, ajustar última parcela aberta
      if (refreshed.totalCents !== existing.totalCents && refreshed.financeEntryId) {
        const entry = await tx.financeEntry.findUnique({
          where: {id: refreshed.financeEntryId},
          include: {installments: {orderBy: {installmentNumber: 'asc'}}},
        });
        if (entry && !entry.cancelledAt) {
          const totalPaidOnEntry = entry.installments.reduce((acc, it) => acc + it.paidCents, 0);
          const targetOpenTotal = Math.max(0, refreshed.totalCents - totalPaidOnEntry);
          const openInsts = entry.installments.filter(
            (it) => it.status === 'OPEN' || it.status === 'PARTIAL',
          );
          if (openInsts.length > 0) {
            const firstOpenSumExceptLast = openInsts
              .slice(0, -1)
              .reduce((acc, it) => acc + it.amountCents, 0);
            const lastOpen = openInsts[openInsts.length - 1]!;
            const nextLastAmount = Math.max(lastOpen.paidCents, targetOpenTotal - firstOpenSumExceptLast);
            await tx.financeInstallment.update({
              where: {id: lastOpen.id},
              data: {amountCents: nextLastAmount},
            });
            await tx.financeEntry.update({
              where: {id: entry.id},
              data: {totalCents: refreshed.totalCents},
            });
          } else if (refreshed.totalCents > totalPaidOnEntry) {
            const diffCents = refreshed.totalCents - totalPaidOnEntry;
            await tx.financeInstallment.create({
              data: {
                entryId: entry.id,
                installmentNumber: entry.installments.length + 1,
                totalInstallments: entry.installments.length + 1,
                dueDate: refreshed.dueDate,
                amountCents: diffCents,
                paidCents: 0,
                status: 'OPEN',
                notes: 'Diferença de ajuste de encomenda',
              },
            });
            await tx.financeEntry.update({
              where: {id: entry.id},
              data: {
                totalCents: refreshed.totalCents,
                installmentCount: entry.installments.length + 1,
              },
            });
          }
        }
      }

      await tx.customOrderEvent.create({
        data: {
          customOrderId: refreshed.id,
          fromStage: existing.stage,
          toStage: refreshed.stage,
          actionLabel: 'Especificações da encomenda atualizadas',
          notes: `Prazo: ${refreshed.dueDate} (${refreshed.dueTime}) · Total: ${formatBRL(refreshed.totalCents)}.`,
          actorUserId: actor.userId,
          actorName: actor.name,
        },
      });

      await writeAuditLog(tx, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'CUSTOM_ORDER_UPDATED',
        entityType: 'CustomOrder',
        entityId: refreshed.id,
        summary: `Encomenda ${refreshed.code} atualizada por ${actor.name}.`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return refreshed;
    });

    return reply.status(200).send({
      customOrder: formatCustomOrderSummary(updated, todayIso),
    });
  });

  // Mover etapa no Kanban de produção (Recebido -> Em Produção -> Pronto -> Entregue -> Encerrado | Cancelado)
  app.post('/api/v1/custom-orders/:id/move-stage', {preHandler: canEdit}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const parsed = moveStageSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados inválidos para mudança de etapa.',
      });
    }

    const data = parsed.data;
    const actor = request.authUser!;
    const todayIso = todayIsoDateSP();

    const updated = await runSerializedWriteTx(prisma, async (tx) => {
      const order = await tx.customOrder.findUnique({where: {id}});
      if (!order) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Encomenda não encontrada.'});
      }

      if (order.stage === 'CANCELLED' && data.toStage !== 'RECEIVED') {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Encomenda cancelada só pode ser reaberta para "Pedido Recebido".',
        });
      }

      if (data.toStage === 'CANCELLED' && !data.cancellationReason?.trim()) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Informe o motivo do cancelamento da encomenda.',
        });
      }

      let assignedName = order.assignedName;
      let assignedEmployeeId = order.assignedEmployeeId;
      if (data.assignedEmployeeId !== undefined) {
        if (data.assignedEmployeeId) {
          const emp = await tx.employee.findUnique({where: {id: data.assignedEmployeeId}});
          assignedEmployeeId = emp?.id ?? null;
          assignedName = emp?.name ?? null;
        } else {
          assignedEmployeeId = null;
          assignedName = null;
        }
      }

      const now = new Date();
      const stageData: Prisma.CustomOrderUncheckedUpdateInput = {
        stage: data.toStage,
        assignedEmployeeId,
        assignedName,
      };

      if (data.toStage === 'RECEIVED') {
        stageData.cancelledAt = null;
        stageData.cancellationReason = null;
      } else if (data.toStage === 'IN_PRODUCTION') {
        stageData.startedAt = order.startedAt ?? now;
      } else if (data.toStage === 'READY') {
        stageData.startedAt = order.startedAt ?? now;
        stageData.readyAt = order.readyAt ?? now;
      } else if (data.toStage === 'DELIVERED') {
        stageData.startedAt = order.startedAt ?? now;
        stageData.readyAt = order.readyAt ?? now;
        stageData.deliveredAt = order.deliveredAt ?? now;
        if (data.deliveredToName !== undefined) {
          stageData.deliveredToName = data.deliveredToName || order.customerName;
        } else if (!order.deliveredToName) {
          stageData.deliveredToName = order.customerName;
        }
        if (data.deliveryNotes !== undefined) {
          stageData.deliveryNotes = data.deliveryNotes || null;
        }
      } else if (data.toStage === 'CLOSED') {
        stageData.startedAt = order.startedAt ?? now;
        stageData.readyAt = order.readyAt ?? now;
        stageData.deliveredAt = order.deliveredAt ?? now;
        stageData.closedAt = now;
        if (data.deliveredToName) stageData.deliveredToName = data.deliveredToName;
        if (data.deliveryNotes) stageData.deliveryNotes = data.deliveryNotes;
      } else if (data.toStage === 'CANCELLED') {
        stageData.cancelledAt = now;
        stageData.cancellationReason = data.cancellationReason?.trim() ?? 'Cancelado pelo operador';
      }

      const claimed = await tx.customOrder.updateMany({
        where: {id, stage: order.stage},
        data: stageData,
      });
      if (claimed.count !== 1) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'A etapa da encomenda foi alterada simultaneamente por outra operação.',
        });
      }

      if (data.toStage === 'CANCELLED' && data.cancelOpenFinance && order.financeEntryId) {
        await tx.financeInstallment.updateMany({
          where: {
            entryId: order.financeEntryId,
            status: {in: ['OPEN', 'OVERDUE']},
            paidCents: 0,
          },
          data: {status: 'CANCELLED'},
        });
      }

      const saved = await tx.customOrder.findUniqueOrThrow({where: {id}});

      const fromLabel =
        CUSTOM_ORDER_STAGE_META[order.stage as CustomOrderStage]?.label ?? order.stage;
      const toLabel =
        CUSTOM_ORDER_STAGE_META[data.toStage as CustomOrderStage]?.label ?? data.toStage;

      await tx.customOrderEvent.create({
        data: {
          customOrderId: saved.id,
          fromStage: order.stage,
          toStage: data.toStage,
          actionLabel: `Etapa alterada: ${fromLabel} → ${toLabel}`,
          notes:
            data.toStage === 'CANCELLED'
              ? data.cancellationReason?.trim() ?? null
              : data.notes ||
                (data.deliveredToName ? `Recebido por ${data.deliveredToName}.` : null),
          actorUserId: actor.userId,
          actorName: actor.name,
        },
      });

      await writeAuditLog(tx, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'CUSTOM_ORDER_STAGE_MOVED',
        entityType: 'CustomOrder',
        entityId: saved.id,
        summary: `Encomenda ${saved.code} movida de "${fromLabel}" para "${toLabel}".`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return saved;
    });

    return reply.status(200).send({
      customOrder: formatCustomOrderSummary(updated, todayIso),
    });
  });

  // Baixar material consumível da loja para produção e atualizar custo real + margem
  app.post('/api/v1/custom-orders/:id/materials', {preHandler: canEdit}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const parsed = addMaterialSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados inválidos para consumo de material.',
      });
    }

    const data = parsed.data;
    const actor = request.authUser!;
    const todayIso = todayIsoDateSP();

    const result = await runSerializedWriteTx(prisma, async (tx) => {
      const order = await tx.customOrder.findUnique({where: {id}});
      if (!order) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Encomenda não encontrada.'});
      }
      if (order.stage === 'CANCELLED') {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Não é possível baixar material em encomenda cancelada.',
        });
      }

      const material = await consumeMaterialTx(tx, {
        customOrderId: order.id,
        orderCode: order.code,
        consumableId: data.consumableId,
        lotId: data.lotId,
        quantityUsed: data.quantityUsed,
        notes: data.notes,
        actorUserId: actor.userId,
        actorName: actor.name,
      });

      const refreshed = await recalculateCustomOrderFinancialsTx(tx, order.id);

      await tx.customOrderEvent.create({
        data: {
          customOrderId: order.id,
          fromStage: order.stage,
          toStage: order.stage,
          actionLabel: `Material baixado: ${material.quantityUsed} ${material.usageUnit} de ${material.name}`,
          notes: `Custo de insumos: ${formatBRL(material.totalCostCents)} · Margem atual: ${(refreshed.marginBps / 100).toFixed(1)}%.`,
          actorUserId: actor.userId,
          actorName: actor.name,
        },
      });

      await writeAuditLog(tx, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'CUSTOM_ORDER_MATERIAL_CONSUMED',
        entityType: 'CustomOrder',
        entityId: order.id,
        summary: `Baixa de ${material.quantityUsed} ${material.usageUnit} de ${material.name} (${formatBRL(material.totalCostCents)}) na encomenda ${order.code}.`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return {material, order: refreshed};
    });

    return reply.status(201).send({
      material: {
        ...result.material,
        reversedAt: result.material.reversedAt?.toISOString() ?? null,
        createdAt: result.material.createdAt.toISOString(),
      },
      customOrder: formatCustomOrderSummary(result.order, todayIso),
    });
  });

  // Estornar / devolver sobra de material consumível ao estoque da loja
  app.delete(
    '/api/v1/custom-orders/:id/materials/:materialId',
    {preHandler: canEdit},
    async (request, reply) => {
      const {id, materialId} = request.params as {id: string; materialId: string};
      const actor = request.authUser!;
      const todayIso = todayIsoDateSP();

      const result = await runSerializedWriteTx(prisma, async (tx) => {
        const order = await tx.customOrder.findUnique({where: {id}});
        if (!order) {
          throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Encomenda não encontrada.'});
        }

        const material = await tx.customOrderMaterial.findFirst({
          where: {id: materialId, customOrderId: order.id},
        });
        if (!material) {
          throw new AppError({
            code: ErrorCode.NOT_FOUND,
            message: 'Lançamento de material não encontrado nesta encomenda.',
          });
        }
        if (material.reversedAt) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: 'Este consumo de material já foi estornado ao estoque.',
          });
        }

        const claimReversal = await tx.customOrderMaterial.updateMany({
          where: {id: material.id, customOrderId: order.id, reversedAt: null},
          data: {
            reversedAt: new Date(),
            reversedByName: actor.name,
          },
        });
        if (claimReversal.count !== 1) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: 'Este consumo de material já foi estornado ao estoque.',
          });
        }

        const updatedCons = await tx.consumableItem.update({
          where: {id: material.consumableId},
          data: {currentStockQty: {increment: material.quantityUsed}, lastMovedAt: new Date()},
          select: {id: true, location: true, currentStockQty: true},
        });
        const cons = updatedCons;
        const nextBalance = updatedCons.currentStockQty;

        if (material.lotId) {
          await tx.inventoryLot.updateMany({
            where: {id: material.lotId},
            data: {remainingQty: {increment: material.quantityUsed}},
          });
        }

        await tx.stockMovement.create({
          data: {
            itemScope: 'CONSUMABLE',
            consumableId: cons.id,
            lotId: material.lotId,
            movementType: 'RETURN',
            quantityDelta: material.quantityUsed,
            balanceAfter: nextBalance,
            unitCostCents: material.unitCostCents,
            toLocation: cons.location,
            reason: `Estorno/sobra da encomenda ${order.code}`,
            documentRef: order.code,
            originType: 'CUSTOM_ORDER',
            originId: order.id,
            actorUserId: actor.userId,
            actorName: actor.name,
          },
        });

        const refreshed = await recalculateCustomOrderFinancialsTx(tx, order.id);

        await tx.customOrderEvent.create({
          data: {
            customOrderId: order.id,
            fromStage: order.stage,
            toStage: order.stage,
            actionLabel: `Material estornado: ${material.quantityUsed} ${material.usageUnit} de ${material.name}`,
            notes: `Devolvido ao estoque consumível (${formatBRL(material.totalCostCents)} abatido do custo).`,
            actorUserId: actor.userId,
            actorName: actor.name,
          },
        });

        await writeAuditLog(tx, {
          actorUserId: actor.userId,
          actorName: actor.name,
          actorRole: actor.roleName,
          action: 'CUSTOM_ORDER_MATERIAL_REVERSED',
          entityType: 'CustomOrder',
          entityId: order.id,
          summary: `Estorno de ${material.quantityUsed} ${material.usageUnit} de ${material.name} da encomenda ${order.code}.`,
          ipAddress: request.ip,
          requestId: request.id,
        });

        return refreshed;
      });

      return reply.status(200).send({
        customOrder: formatCustomOrderSummary(result, todayIso),
      });
    },
  );

  // Registrar recebimento direto do saldo/parcela na encomenda
  app.post(
    '/api/v1/custom-orders/:id/payments',
    {preHandler: canReceivePayment},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const parsed = registerPaymentSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados inválidos de pagamento.',
        });
      }

      const data = parsed.data;
      const actor = request.authUser!;
      const todayIso = todayIsoDateSP();

      const updated = await runSerializedWriteTx(prisma, async (tx) => {
        const order = await tx.customOrder.findUnique({where: {id}});
        if (!order) {
          throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Encomenda não encontrada.'});
        }
        if (order.stage === 'CANCELLED') {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: 'Encomenda cancelada não aceita recebimento.',
          });
        }
        if (order.remainingCents <= 0) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: 'Esta encomenda já está totalmente quitada.',
          });
        }

        const amountToApply = Math.min(data.amountCents, order.remainingCents);
        const account = data.accountId
          ? await tx.financeAccount.findUnique({where: {id: data.accountId}})
          : await tx.financeAccount.findFirst({
              where: {active: true},
              orderBy: [{isDefault: 'desc'}, {accountType: 'asc'}, {name: 'asc'}],
            });
        if (!account || !account.active) {
          throw new AppError({
            code: ErrorCode.NOT_FOUND,
            message: 'Conta financeira ativa não encontrada para recebimento.',
          });
        }

        let financeEntryId = order.financeEntryId;
        if (!financeEntryId) {
          const finRes = await createCustomOrderFinanceEntryTx(tx, {
            customOrderId: order.id,
            orderCode: order.code,
            description: `Encomenda ${order.code} · ${order.customerName} (${order.title})`,
            customerId: order.customerId,
            totalCents: order.totalCents,
            paidNowCents: amountToApply,
            paymentMethod: data.paymentMethod as FinancePaymentMethod,
            accountId: account.id,
            installmentCount: order.installmentCount,
            firstDueDate: order.dueDate,
            notes: data.notes ?? `Recebimento em ${order.code}`,
            actorUserId: actor.userId,
            actorName: actor.name,
          });
          financeEntryId = finRes.financeEntryId;
        } else {
          const entry = await tx.financeEntry.findUniqueOrThrow({
            where: {id: financeEntryId},
            include: {installments: {orderBy: {installmentNumber: 'asc'}}},
          });
          const defaults = await resolveCustomOrderFinanceDefaults(tx);

          let remainingToSettle = amountToApply;
          for (const inst of entry.installments) {
            if (remainingToSettle <= 0) break;
            if (inst.status === 'PAID' || inst.status === 'CANCELLED') continue;
            const instOpen = Math.max(0, inst.amountCents - inst.paidCents);
            if (instOpen <= 0) continue;

            const payPart = Math.min(remainingToSettle, instOpen);
            const nextPaid = inst.paidCents + payPart;
            const isFullyPaid = nextPaid >= inst.amountCents;

            const settlement = await tx.financeSettlement.create({
              data: {
                installmentId: inst.id,
                accountId: account.id,
                paymentMethod: data.paymentMethod,
                settledDate: todayIso,
                principalCents: payPart,
                totalCents: payPart,
                notes: data.notes || `Recebimento na encomenda ${order.code}`,
                actorUserId: actor.userId,
                actorName: actor.name,
              },
            });

            const instClaim = await tx.financeInstallment.updateMany({
              where: {
                id: inst.id,
                paidCents: inst.paidCents,
                status: {notIn: ['PAID', 'CANCELLED']},
              },
              data: {
                paidCents: nextPaid,
                status: isFullyPaid ? 'PAID' : 'PARTIAL',
                settledAt: isFullyPaid ? new Date() : inst.settledAt,
              },
            });
            if (instClaim.count !== 1) {
              throw new AppError({
                code: ErrorCode.CONFLICT,
                statusCode: 409,
                message: 'Parcela alterada simultaneamente por outra operação.',
              });
            }

            await tx.financeCashMovement.create({
              data: {
                accountId: account.id,
                movementType: 'INFLOW',
                direction: 'IN',
                amountCents: payPart,
                movementDate: todayIso,
                description: `${entry.code} · Recebimento encomenda ${order.code}`,
                paymentMethod: data.paymentMethod,
                categoryId: entry.categoryId ?? defaults.categoryId,
                costCenterId: entry.costCenterId ?? defaults.costCenterId,
                settlementId: settlement.id,
                actorUserId: actor.userId,
                actorName: actor.name,
              },
            });

            remainingToSettle -= payPart;
          }

          await tx.financeAccount.update({
            where: {id: account.id},
            data: {balanceCents: {increment: amountToApply}},
          });
        }

        const nextPaidTotal = Math.min(order.totalCents, order.signalPaidCents + amountToApply);
        const nextRemaining = Math.max(0, order.totalCents - nextPaidTotal);

        const orderClaim = await tx.customOrder.updateMany({
          where: {
            id: order.id,
            remainingCents: order.remainingCents,
            signalPaidCents: order.signalPaidCents,
          },
          data: {
            financeEntryId,
            signalPaidCents: nextPaidTotal,
            remainingCents: nextRemaining,
            paymentMethod: data.paymentMethod,
            accountId: account.id,
          },
        });
        if (orderClaim.count !== 1) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: 'Saldo da encomenda atualizado simultaneamente por outra operação.',
          });
        }
        const saved = await tx.customOrder.findUniqueOrThrow({where: {id: order.id}});

        await tx.customOrderEvent.create({
          data: {
            customOrderId: order.id,
            fromStage: order.stage,
            toStage: order.stage,
            actionLabel: `Pagamento recebido: ${formatBRL(amountToApply)} (${PAYMENT_METHOD_LABELS[data.paymentMethod] ?? data.paymentMethod})`,
            notes: `Conta: ${account.name} · Saldo restante: ${formatBRL(nextRemaining)}.`,
            actorUserId: actor.userId,
            actorName: actor.name,
          },
        });

        await writeAuditLog(tx, {
          actorUserId: actor.userId,
          actorName: actor.name,
          actorRole: actor.roleName,
          action: 'CUSTOM_ORDER_PAYMENT_RECEIVED',
          entityType: 'CustomOrder',
          entityId: order.id,
          summary: `Recebimento de ${formatBRL(amountToApply)} na encomenda ${order.code}. Saldo restante: ${formatBRL(nextRemaining)}.`,
          ipAddress: request.ip,
          requestId: request.id,
        });

        return saved;
      });

      return reply.status(200).send({
        customOrder: formatCustomOrderSummary(updated, todayIso),
      });
    },
  );

  // Emitir contrato de venda/encomenda personalizada vinculado à encomenda
  app.post(
    '/api/v1/custom-orders/:id/generate-contract',
    {preHandler: canEmitContract},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const parsed = generateContractSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados inválidos para gerar contrato.',
        });
      }

      const data = parsed.data;
      const actor = request.authUser!;
      const todayIso = todayIsoDateSP();

      const result = await runSerializedWriteTx(prisma, async (tx) => {
        const order = await tx.customOrder.findUnique({
          where: {id},
          include: {
            customer: {include: {phones: true, emails: true, addresses: true}},
          },
        });
        if (!order) {
          throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Encomenda não encontrada.'});
        }
        if (order.stage === 'CANCELLED') {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: 'Encomenda cancelada não pode gerar contrato.',
          });
        }

        const template = data.templateId
          ? await tx.contractTemplate.findUnique({where: {id: data.templateId}})
          : await tx.contractTemplate.findFirst({
              where: {contractType: 'CUSTOM_SALE', active: true},
              orderBy: [{isDefault: 'desc'}, {createdAt: 'asc'}],
            });
        if (!template) {
          throw new AppError({
            code: ErrorCode.NOT_FOUND,
            message: 'Nenhum modelo ativo de contrato de encomenda encontrado.',
          });
        }

        const company = await tx.company.findUnique({where: {id: 'zinc-loja-unica'}});
        const contractCode = await allocateNextSequenceCode(tx, 'CONTRATO', 'CTR-', 6);

        const primaryPhone =
          order.customer.phones.find((p) => p.isPrimary)?.phone ??
          order.customer.phones[0]?.phone ??
          order.customerPhone;
        const primaryEmail =
          order.customer.emails.find((e) => e.isPrimary)?.email ??
          order.customer.emails[0]?.email ??
          null;
        const primaryAddr =
          order.customer.addresses.find((a) => a.isPrimary) ?? order.customer.addresses[0] ?? null;
        const customerAddress =
          order.deliveryAddress ||
          (primaryAddr
            ? `${primaryAddr.street}, ${primaryAddr.number} - ${primaryAddr.neighborhood}, ${primaryAddr.city}/${primaryAddr.state}`
            : '');

        const items = [
          {
            itemType: 'CUSTOM' as const,
            rentalModelId: null,
            kitId: null,
            productId: null,
            serviceId: null,
            code: order.code,
            name: `${CUSTOM_ORDER_TYPE_LABELS[order.orderType as CustomOrderType] ?? order.orderType}: ${order.title}`,
            quantity: 1,
            days: 1,
            unitPriceCents: order.subtotalCents,
            discountCents: order.discountCents,
            totalCents: order.totalCents,
            depositCents: 0,
            replacementValueCents: 0,
            lateFeeDailyCents: 0,
            photoDataUrl: null,
          },
        ];

        const signalCents =
          data.signalCents !== undefined
            ? Math.min(order.totalCents, data.signalCents)
            : order.signalPaidCents;
        const payLabel = PAYMENT_METHOD_LABELS[order.paymentMethod] ?? order.paymentMethod;
        const paymentSummary = `${payLabel} · Total ${formatBRL(order.totalCents)} (Sinal ${formatBRL(signalCents)} | Saldo ${formatBRL(Math.max(0, order.totalCents - signalCents))})`;
        const lateFeeRuleText =
          'Encomenda sob medida sujeita a confirmacao de arte e prazo combinado; alteracoes apos inicio da producao poderao ajustar prazo e custos.';

        const deliveryModeLabel =
          CUSTOM_ORDER_DELIVERY_MODE_LABELS[order.deliveryMode as CustomOrderDeliveryMode] ??
          order.deliveryMode;

        const renderedBody = interpolateContractTemplate(template.body, {
          CODIGO_CONTRATO: contractCode,
          DATA_EMISSAO: todayIso,
          EMPRESA_NOME: company?.tradeName ?? 'ZiNC Decorações & Festas',
          EMPRESA_RAZAO_SOCIAL:
            company?.legalName ?? company?.tradeName ?? 'ZiNC Decorações & Festas',
          EMPRESA_CNPJ: company?.cnpj ?? 'Não informado',
          EMPRESA_ENDERECO: company?.street
            ? `${company.street}, ${company.number ?? ''}`
            : 'Loja ZiNC Decorações & Festas',
          EMPRESA_TELEFONE: company?.phone ?? 'Não informado',
          EMPRESA_PIX: company?.pixKey ?? 'Chave Pix da loja',
          CLIENTE_NOME: order.customerName,
          CLIENTE_DOCUMENTO: order.customer.document ?? 'Não informado',
          CLIENTE_TELEFONE: primaryPhone ?? 'Não informado',
          CLIENTE_EMAIL: primaryEmail ?? 'Não informado',
          CLIENTE_ENDERECO: customerAddress || 'Retirada na loja',
          DATA_EVENTO: order.dueDate,
          TEMA_EVENTO: order.theme || order.title,
          DATA_RETIRADA: order.dueDate,
          HORA_RETIRADA: order.dueTime,
          DATA_DEVOLUCAO: order.dueDate,
          HORA_DEVOLUCAO: order.dueTime,
          MODALIDADE_ENTREGA: deliveryModeLabel,
          ENDERECO_ENTREGA: order.deliveryAddress || 'Retirada na loja ZiNC',
          ITENS_LISTA:
            formatContractItemsBlock(items) +
            `\nEspecificacao: ${order.description}` +
            (order.colorsPalette ? `\nPaleta de cores: ${order.colorsPalette}` : '') +
            (order.dimensionsText ? `\nDimensoes: ${order.dimensionsText}` : ''),
          SUBTOTAL: formatBRL(order.subtotalCents),
          DESCONTO: formatBRL(order.discountCents),
          TAXA_FRETE: formatBRL(order.extraFeeCents),
          VALOR_TOTAL: formatBRL(order.totalCents),
          VALOR_CAUCAO: formatBRL(0),
          VALOR_SINAL: formatBRL(signalCents),
          FORMA_PAGAMENTO: payLabel,
          RESUMO_PARCELAS: paymentSummary,
          MULTA_ATRASO: lateFeeRuleText,
          FORO_CIDADE: `${company?.city ?? 'Comarca da Loja'}/${company?.state ?? 'BR'}`,
        });

        const contentHashSha256 = createHash('sha256').update(renderedBody).digest('hex');

        const checklist = [
          `Conferir especificacoes (${CUSTOM_ORDER_TYPE_LABELS[order.orderType as CustomOrderType] ?? order.orderType}): ${order.title}`,
          order.colorsPalette ? `Validar paleta de cores: ${order.colorsPalette}` : null,
          order.dimensionsText ? `Validar dimensoes: ${order.dimensionsText}` : null,
          `Entrega/Retirada prevista em ${order.dueDate} às ${order.dueTime} (${deliveryModeLabel}).`,
        ].filter((x): x is string => Boolean(x));

        const contract = await tx.contract.create({
          data: {
            code: contractCode,
            contractType: 'CUSTOM_SALE',
            originType: 'CUSTOM_ORDER',
            status: 'DRAFT',
            versionNumber: 1,
            templateId: template.id,
            customerId: order.customerId,
            customOrderId: order.id,
            financeEntryId: order.financeEntryId,
            customerName: order.customerName,
            customerDocument: order.customer.document,
            customerPhone: primaryPhone,
            customerEmail: primaryEmail,
            customerAddress: customerAddress || null,
            sellerEmployeeId: order.sellerEmployeeId,
            sellerName: order.sellerName ?? actor.name,
            eventDate: order.dueDate,
            pickupDate: order.dueDate,
            pickupTime: order.dueTime,
            returnDate: order.dueDate,
            returnTime: order.dueTime,
            deliveryMode: order.deliveryMode,
            deliveryAddress: order.deliveryAddress,
            eventTheme: order.theme || order.title,
            itemsJson: JSON.stringify(items),
            checklistJson: JSON.stringify(checklist),
            subtotalCents: order.subtotalCents,
            discountCents: order.discountCents,
            serviceFeeCents: order.extraFeeCents,
            totalCents: order.totalCents,
            depositCents: 0,
            signalCents,
            paymentMethod: order.paymentMethod,
            installmentCount: order.installmentCount,
            firstDueDate: order.dueDate,
            paymentSummary,
            lateFeeRuleText,
            renderedBody,
            contentHashSha256,
            createdByUserId: actor.userId,
            createdByName: actor.name,
            versions: {
              create: [
                {
                  versionNumber: 1,
                  changeType: 'INITIAL',
                  reason: `Contrato gerado a partir da encomenda ${order.code}${data.notes ? `: ${data.notes}` : ''}`,
                  renderedBody,
                  itemsJson: JSON.stringify(items),
                  totalCents: order.totalCents,
                  depositCents: 0,
                  contentHashSha256,
                  actorUserId: actor.userId,
                  actorName: actor.name,
                },
              ],
            },
          },
        });

        await tx.customOrder.update({
          where: {id: order.id},
          data: {contractId: contract.id},
        });

        await tx.customOrderEvent.create({
          data: {
            customOrderId: order.id,
            fromStage: order.stage,
            toStage: order.stage,
            actionLabel: `Contrato ${contract.code} emitido`,
            notes: `${CONTRACT_TYPE_LABELS.CUSTOM_SALE} gerado em rascunho pronto para assinatura.`,
            actorUserId: actor.userId,
            actorName: actor.name,
          },
        });

        await writeAuditLog(tx, {
          actorUserId: actor.userId,
          actorName: actor.name,
          actorRole: actor.roleName,
          action: 'CUSTOM_ORDER_CONTRACT_GENERATED',
          entityType: 'Contract',
          entityId: contract.id,
          summary: `Contrato ${contract.code} gerado a partir da encomenda ${order.code}.`,
          ipAddress: request.ip,
          requestId: request.id,
        });

        return contract;
      });

      return reply.status(201).send({
        contract: {
          id: result.id,
          code: result.code,
          status: result.status,
          contractType: result.contractType,
          customOrderId: result.customOrderId,
          totalCents: result.totalCents,
          createdAt: result.createdAt.toISOString(),
        },
      });
    },
  );

  // Recibo de Encomenda ou Comprovante de Entrega/Retirada em PDF A4 offline
  app.get('/api/v1/custom-orders/:id/receipt.pdf', {preHandler: canView}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const q = request.query as {kind?: string};
    const pdfKind: CustomOrderPdfKind =
      q.kind === 'DELIVERY_PROOF' ? 'DELIVERY_PROOF' : 'RECEIPT';

    const [order, company] = await Promise.all([
      prisma.customOrder.findUnique({
        where: {id},
        include: {customer: {select: {document: true}}},
      }),
      prisma.company.findUnique({
        where: {id: 'zinc-loja-unica'},
      }),
    ]);

    if (!order) {
      throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Encomenda não encontrada.'});
    }

    const companyAddr = [
      company?.street ? `${company.street}${company.number ? `, ${company.number}` : ''}` : null,
      company?.neighborhood,
      company?.city && company?.state ? `${company.city}/${company.state}` : company?.city,
    ]
      .filter(Boolean)
      .join(' - ');

    const pdfBytes = generateCustomOrderPdfBytes({
      kind: pdfKind,
      companyName: company?.tradeName ?? 'ZiNC Decorações & Festas',
      companyLegalName: company?.legalName ?? null,
      companyCnpj: company?.cnpj ?? null,
      companyPhone: company?.phone ?? null,
      companyAddress: companyAddr || null,
      orderCode: order.code,
      orderTypeLabel:
        CUSTOM_ORDER_TYPE_LABELS[order.orderType as CustomOrderType] ?? order.orderType,
      stageLabel:
        CUSTOM_ORDER_STAGE_META[order.stage as CustomOrderStage]?.label ?? order.stage,
      customerName: order.customerName,
      customerDocument: order.customer.document,
      customerPhone: order.customerPhone,
      title: order.title,
      description: order.description,
      colorsPalette: order.colorsPalette,
      theme: order.theme,
      dimensionsText: order.dimensionsText,
      dueDate: order.dueDate,
      dueTime: order.dueTime,
      deliveryModeLabel:
        CUSTOM_ORDER_DELIVERY_MODE_LABELS[order.deliveryMode as CustomOrderDeliveryMode] ??
        order.deliveryMode,
      deliveryAddress: order.deliveryAddress,
      assignedName: order.assignedName,
      deliveredAtLabel: order.deliveredAt ? formatDateTimeBR(order.deliveredAt) : null,
      deliveredToName: order.deliveredToName,
      subtotalCents: order.subtotalCents,
      discountCents: order.discountCents,
      extraFeeCents: order.extraFeeCents,
      totalCents: order.totalCents,
      paidCents: order.signalPaidCents,
      remainingCents: order.remainingCents,
      paymentMethodLabel: PAYMENT_METHOD_LABELS[order.paymentMethod] ?? order.paymentMethod,
      notes: order.notes,
      issuedAtLabel: formatDateTimeBR(new Date()),
    });

    const filenamePrefix = pdfKind === 'DELIVERY_PROOF' ? 'comprovante-entrega' : 'recibo-encomenda';
    const safePdfName = sanitizeFilenameForHeader(`${filenamePrefix}-${order.code}.pdf`);
    return reply
      .header('Content-Type', 'application/pdf')
      .header('Content-Disposition', `inline; filename="${safePdfName}"`)
      .send(Buffer.from(pdfBytes));
  });
}
