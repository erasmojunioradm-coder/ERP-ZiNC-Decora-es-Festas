import type {PrismaClient} from '@prisma/client';
import type {FastifyInstance} from 'fastify';
import {
  AppError,
  calculateLateReturnFeeCents,
  calculateRentalPeriodDays,
  calculateRentalPeriodUnitPriceCents,
  computeRentalWindowMs,
  CUSTOM_ORDER_DELIVERY_MODE_LABELS,
  CUSTOM_ORDER_TYPE_LABELS,
  doRentalWindowsOverlap,
  ErrorCode,
  evaluateCustomOrderDelay,
  formatBRL,
  parseIsoDateParts,
  RENTAL_DELIVERY_MODE_LABELS,
  RENTAL_STATUS_META,
  shiftIsoDateDays,
  SYSTEM_CONSTANTS,
  todayIsoDateSP,
  type CustomOrderDeliveryMode,
  type CustomOrderType,
  type FinancePaymentMethod,
  type RentalDeliveryMode,
  type RentalReturnCondition,
  type RentalStatus,
} from '@zinc/shared';
import {z} from 'zod';
import {writeAuditLog} from '../security/audit.js';
import {requireAuth} from '../security/auth-middleware.js';
import {runSerializedWriteTx} from '../security/tx-lock.js';
import {
  allocateNextSequenceCode,
  isSafeRasterPhotoDataUrl,
  requireAnyPermission,
} from './catalog-helpers.js';
import {
  checkAvailabilityAndResolveUnits,
  getRentalAvailabilityRules,
} from './rental-availability.js';
import {createRentalFinanceEntryTx} from './rental-finance-helper.js';

const isoDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Informe uma data válida no formato AAAA-MM-DD.')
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

const createRentalSchema = z.object({
  customerId: z.string().trim().min(1, 'Selecione o cliente para a locação.'),
  sellerEmployeeId: z.string().trim().optional().nullable(),
  eventDate: isoDateSchema.optional().nullable().or(z.literal('').transform(() => null)),
  pickupDate: isoDateSchema,
  pickupTime: timeHHmmSchema.default('09:00'),
  returnDate: isoDateSchema,
  returnTime: timeHHmmSchema.default('18:00'),
  deliveryMode: z.enum(['PICKUP_STORE', 'DELIVERY_MOUNT', 'DELIVERY_ONLY']).default('PICKUP_STORE'),
  deliveryAddress: z.string().trim().max(300).optional().nullable(),
  eventTheme: z.string().trim().max(120).optional().nullable(),
  discountCents: z.number().int().min(0).max(100_000_000).default(0),
  serviceFeeCents: z.number().int().min(0).max(100_000_000).default(0),
  depositHeldCents: z.number().int().min(0).max(100_000_000).default(0),
  signalRequiredCents: z.number().int().min(0).max(100_000_000).optional(),
  signalPaidCents: z.number().int().min(0).max(100_000_000).default(0),
  signalPaymentMethod: paymentMethodSchema.default('PIX'),
  accountId: z.string().trim().optional().nullable(),
  balancePaymentMethod: paymentMethodSchema.default('PIX'),
  installmentCount: z.number().int().min(1).max(24).default(1),
  firstDueDate: isoDateSchema.optional(),
  confirmWithoutSignal: z.boolean().default(false),
  allowRestrictedCustomer: z.boolean().default(false),
  notes: z.string().trim().max(1000).optional().nullable(),
  items: z
    .array(
      z.object({
        itemType: z.enum(['RENTAL_MODEL', 'KIT', 'PRODUCT', 'SERVICE']),
        rentalModelId: z.string().trim().optional().nullable(),
        kitId: z.string().trim().optional().nullable(),
        productId: z.string().trim().optional().nullable(),
        serviceId: z.string().trim().optional().nullable(),
        quantity: z.number().int().min(1).max(500).default(1),
        unitPriceCents: z.number().int().min(0).max(100_000_000).optional(),
        discountCents: z.number().int().min(0).max(100_000_000).default(0),
        preferredUnitIds: z.array(z.string()).optional(),
      }),
    )
    .min(1, 'Inclua ao menos um item na locação.')
    .max(SYSTEM_CONSTANTS.MAX_ITEMS_ARRAY),
});

const rescheduleSchema = z.object({
  pickupDate: isoDateSchema.optional(),
  pickupTime: timeHHmmSchema.optional(),
  returnDate: isoDateSchema.optional(),
  returnTime: timeHHmmSchema.optional(),
  reassignAllocation: z
    .object({
      allocationId: z.string().trim().min(1),
      targetRentalUnitId: z.string().trim().min(1),
    })
    .optional()
    .nullable(),
  notes: z.string().trim().max(400).optional().nullable(),
});

const advanceStatusSchema = z.object({
  targetStatus: z.enum(['SEPARATED', 'PICKED_UP', 'IN_RENTAL', 'RETURNED']),
  notes: z.string().trim().max(500).optional().nullable(),
});

const checkoutCheckSchema = z.object({
  condition: z.string().trim().min(2).max(40).default('OK'),
  notes: z.string().trim().max(500).optional().nullable(),
  photoDataUrl: z.string().max(2_800_000).optional().nullable(),
});

const returnInspectSchema = z.object({
  actualReturnDate: isoDateSchema.optional(),
  inspectionNotes: z.string().trim().max(1000).optional().nullable(),
  autoGenerateLateFee: z.boolean().default(true),
  allocations: z
    .array(
      z.object({
        allocationId: z.string().trim().min(1),
        returnCondition: z.enum(['NO_DAMAGE', 'DAMAGED', 'MISSING_ITEM']),
        returnNotes: z.string().trim().max(500).optional().nullable(),
        returnPhotoDataUrl: z.string().max(2_800_000).optional().nullable(),
        repairCostCents: z.number().int().min(0).max(100_000_000).default(0),
        cleaningFeeCents: z.number().int().min(0).max(100_000_000).default(0),
        replacementCostCents: z.number().int().min(0).max(100_000_000).optional(),
        openMaintenance: z.boolean().default(true),
        maintenanceKind: z.enum(['MAINTENANCE', 'CLEANING', 'REPAIR']).default('REPAIR'),
        maintenanceDescription: z.string().trim().max(400).optional().nullable(),
      }),
    )
    .min(1, 'Conferência de ao menos uma peça é obrigatória.')
    .max(SYSTEM_CONSTANTS.MAX_ITEMS_ARRAY),
});

const createChargeSchema = z.object({
  rentalUnitId: z.string().trim().optional().nullable(),
  chargeType: z.enum(['LATE_FEE', 'DAMAGE_REPAIR', 'MISSING_REPLACEMENT', 'CLEANING_FEE']),
  description: z.string().trim().min(3, 'Informe a descrição da cobrança.').max(240),
  amountCents: z
    .number()
    .int()
    .positive('O valor da cobrança deve ser maior que zero.')
    .max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS),
  notes: z.string().trim().max(500).optional().nullable(),
});

const decideChargeSchema = z.object({
  decision: z.enum(['APPROVE', 'WAIVE']),
  amountCents: z.number().int().positive().max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).optional(),
  paymentMethod: paymentMethodSchema.default('PIX'),
  accountId: z.string().trim().optional().nullable(),
  dueDate: isoDateSchema.optional(),
  notes: z.string().trim().max(400).optional().nullable(),
});

const closeRentalSchema = z.object({
  notes: z.string().trim().max(500).optional().nullable(),
});

const cancelRentalSchema = z.object({
  reason: z.string().trim().min(3, 'Informe o motivo do cancelamento.').max(400),
});

const createMaintenanceSchema = z.object({
  rentalUnitId: z.string().trim().min(1, 'Selecione a unidade física do acervo.'),
  serviceKind: z.enum(['MAINTENANCE', 'CLEANING', 'REPAIR']).default('MAINTENANCE'),
  priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']).default('NORMAL'),
  description: z.string().trim().min(3, 'Descreva o serviço necessário.').max(400),
  startDate: isoDateSchema.optional(),
  expectedEndDate: isoDateSchema.optional().nullable().or(z.literal('').transform(() => null)),
  costCents: z.number().int().min(0).max(100_000_000).default(0),
  providerName: z.string().trim().max(120).optional().nullable(),
  createFinancePayable: z.boolean().default(false),
  notes: z.string().trim().max(600).optional().nullable(),
});

const updateMaintenanceStatusSchema = z.object({
  status: z.enum(['OPEN', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']),
  costCents: z.number().int().min(0).max(100_000_000).optional(),
  notes: z.string().trim().max(500).optional().nullable(),
});

const BLOCKED_UNIT_STATUSES = new Set(['MAINTENANCE', 'CLEANING', 'LOST', 'RETIRED']);

export function registerRentalRoutes(app: FastifyInstance, prisma: PrismaClient): void {
  const canView = requireAnyPermission(prisma, [
    'rentals:view',
    'agenda:view',
    'sales:view',
    'pos:operate',
  ]);
  const canOperate = requireAnyPermission(prisma, ['rentals:edit', 'pos:operate']);
  const canApproveCharges = requireAnyPermission(prisma, ['approvals:manage']);

  // Resumo operacional para Home e Badges do Sidebar
  const OPERATIONAL_SUMMARY_PERMS = [
    'dashboard:view',
    'rentals:view',
    'agenda:view',
    'sales:view',
    'pos:operate',
    'contracts:view',
    'orders:view',
    'rentals:catalog',
    'inventory:view',
    'approvals:manage',
  ];

  app.get(
    '/api/v1/rentals/operational-summary',
    {preHandler: requireAuth(prisma)},
    async (request, reply) => {
      const actor = request.authUser!;
      const hasAnySummaryPerm =
        actor.isOwner || OPERATIONAL_SUMMARY_PERMS.some((p) => actor.permissionSet.has(p));
      if (!hasAnySummaryPerm) {
        throw new AppError({
          code: ErrorCode.FORBIDDEN,
          statusCode: 403,
          message: 'Você não possui permissão para visualizar o resumo operacional.',
        });
      }

      const canSeeRentals =
        actor.isOwner ||
        actor.permissionSet.has('rentals:view') ||
        actor.permissionSet.has('agenda:view') ||
        actor.permissionSet.has('sales:view') ||
        actor.permissionSet.has('pos:operate');
      const canSeeContracts = actor.isOwner || actor.permissionSet.has('contracts:view');
      const canSeeCustomOrders = actor.isOwner || actor.permissionSet.has('orders:view');
      const canSeeApprovals = actor.isOwner || actor.permissionSet.has('approvals:manage');
      const canSeeMaint =
        actor.isOwner ||
        actor.permissionSet.has('inventory:view') ||
        actor.permissionSet.has('rentals:view') ||
        actor.permissionSet.has('rentals:catalog');

      const todayIso = todayIsoDateSP();

      const [
        activeOrders,
        pendingChargesCount,
        openMaintenance,
        unsignedContracts,
        expiringContractsCount,
        activeCustomOrders,
      ] = await Promise.all([
        canSeeRentals
          ? prisma.rentalOrder.findMany({
              where: {status: {notIn: ['CLOSED', 'CANCELLED']}},
              include: {allocations: {select: {id: true, unitAssetCode: true, status: true}}},
              orderBy: [{pickupDate: 'asc'}, {pickupTime: 'asc'}],
              take: 300,
            })
          : Promise.resolve([]),
        canSeeApprovals
          ? prisma.rentalCharge.count({where: {status: 'PENDING_APPROVAL'}})
          : Promise.resolve(0),
        canSeeMaint
          ? prisma.rentalMaintenanceOrder.findMany({
              where: {status: {in: ['OPEN', 'IN_PROGRESS']}},
              include: {
                rentalUnit: {
                  include: {rentalModel: {select: {id: true, name: true, code: true}}},
                },
              },
              orderBy: {createdAt: 'desc'},
              take: 25,
            })
          : Promise.resolve([]),
        canSeeContracts
          ? prisma.contract.findMany({
              where: {status: {in: ['DRAFT', 'AWAITING_SIGNATURE']}},
              select: {
                id: true,
                code: true,
                customerName: true,
                status: true,
                pickupDate: true,
                totalCents: true,
              },
              orderBy: [{pickupDate: 'asc'}, {createdAt: 'desc'}],
              take: 15,
            })
          : Promise.resolve([]),
        canSeeContracts
          ? prisma.contract.count({
              where: {
                status: 'ACTIVE',
                returnDate: {gte: todayIso, lte: shiftIsoDateDays(todayIso, 7)},
              },
            })
          : Promise.resolve(0),
        canSeeCustomOrders
          ? prisma.customOrder.findMany({
              where: {stage: {in: ['RECEIVED', 'IN_PRODUCTION', 'READY']}},
              orderBy: [{dueDate: 'asc'}, {dueTime: 'asc'}],
              take: 30,
            })
          : Promise.resolve([]),
      ]);

      const todayPickups = activeOrders.filter(
        (o) =>
          o.pickupDate === todayIso &&
          (o.status === 'RESERVED' || o.status === 'SEPARATED'),
      );
      const todayReturns = activeOrders.filter(
        (o) =>
          o.returnDate === todayIso &&
          ['PICKED_UP', 'IN_RENTAL', 'RETURNED'].includes(o.status),
      );
      const overdueList = activeOrders
        .filter(
          (o) =>
            o.returnDate < todayIso &&
            ['PICKED_UP', 'IN_RENTAL', 'RETURNED'].includes(o.status),
        )
        .map((o) => {
          const expParts = parseIsoDateParts(o.returnDate);
          const todayParts = parseIsoDateParts(todayIso);
          const lateDays = Math.max(
            1,
            Math.round(
              (Date.UTC(todayParts.year, todayParts.month - 1, todayParts.day) -
                Date.UTC(expParts.year, expParts.month - 1, expParts.day)) /
                86_400_000,
            ),
          );
          return {
            id: o.id,
            code: o.code,
            customerName: o.customerName,
            customerPhone: o.customerPhone,
            returnDate: o.returnDate,
            returnTime: o.returnTime,
            status: o.status,
            lateDays,
            unitsCount: o.allocations.length,
          };
        });

      const customOrdersWithDelay = activeCustomOrders.map((co) => ({
        id: co.id,
        code: co.code,
        title: co.title,
        orderType: co.orderType,
        stage: co.stage,
        customerName: co.customerName,
        assignedName: co.assignedName,
        dueDate: co.dueDate,
        dueTime: co.dueTime,
        deliveryMode: co.deliveryMode,
        remainingCents: co.remainingCents,
        delay: evaluateCustomOrderDelay({
          stage: co.stage,
          dueDate: co.dueDate,
          dueTime: co.dueTime,
          referenceDateIso: todayIso,
        }),
      }));

      return reply.status(200).send({
        todayIso,
        counts: {
          todayPickupsReturns: todayPickups.length + todayReturns.length,
          overdueReturns: overdueList.length,
          pendingApprovals: pendingChargesCount,
          maintenanceActive: openMaintenance.length,
          unsignedContracts: unsignedContracts.length,
          expiringContracts: expiringContractsCount,
          customOrdersInProduction: activeCustomOrders.length,
          customOrdersOverdue: customOrdersWithDelay.filter((c) => c.delay.isOverdue).length,
          customOrdersReady: activeCustomOrders.filter((c) => c.stage === 'READY').length,
        },
        unsignedContracts,
        todayPickups: todayPickups.map((o) => ({
          id: o.id,
          code: o.code,
          customerName: o.customerName,
          pickupDate: o.pickupDate,
          pickupTime: o.pickupTime,
          deliveryMode: o.deliveryMode,
          status: o.status,
          unitsCount: o.allocations.length,
        })),
        todayReturns: todayReturns.map((o) => ({
          id: o.id,
          code: o.code,
          customerName: o.customerName,
          returnDate: o.returnDate,
          returnTime: o.returnTime,
          deliveryMode: o.deliveryMode,
          status: o.status,
          unitsCount: o.allocations.length,
        })),
        overdueList,
        customOrdersList: customOrdersWithDelay.slice(0, 10),
        maintenanceList: openMaintenance.map((m) => ({
          id: m.id,
          code: m.code,
          serviceKind: m.serviceKind,
          status: m.status,
          priority: m.priority,
          description: m.description,
          startDate: m.startDate,
          expectedEndDate: m.expectedEndDate,
          assetCode: m.rentalUnit.assetCode,
          modelName: m.rentalUnit.rentalModel.name,
        })),
      });
    },
  );

  // Listagem de reservas e locações
  app.get('/api/v1/rentals', {preHandler: canView}, async (request, reply) => {
    const query = request.query as {status?: string; overdueOnly?: string; search?: string};
    const todayIso = todayIsoDateSP();
    const search = (query.search ?? '').trim();

    const rows = await prisma.rentalOrder.findMany({
      where: {
        ...(query.status && query.status !== 'ALL' ? {status: query.status} : {}),
        ...(search
          ? {
              OR: [
                {code: {contains: search}},
                {customerName: {contains: search}},
                {eventTheme: {contains: search}},
                {allocations: {some: {unitAssetCode: {contains: search}}}},
              ],
            }
          : {}),
      },
      include: {
        items: {orderBy: {sortOrder: 'asc'}},
        allocations: {orderBy: {unitAssetCode: 'asc'}},
        charges: {where: {status: 'PENDING_APPROVAL'}, select: {id: true, amountCents: true}},
      },
      orderBy: [{pickupDate: 'asc'}, {createdAt: 'desc'}],
      take: 250,
    });

    const formatted = rows.map((r) => {
      const isOverdue =
        ['PICKED_UP', 'IN_RENTAL', 'RETURNED'].includes(r.status) && r.returnDate < todayIso;
      return {
        ...r,
        isOverdue,
        pendingApprovalChargesCount: r.charges.length,
        actualPickupAt: r.actualPickupAt?.toISOString() ?? null,
        actualReturnAt: r.actualReturnAt?.toISOString() ?? null,
        inspectedAt: r.inspectedAt?.toISOString() ?? null,
        closedAt: r.closedAt?.toISOString() ?? null,
        cancelledAt: r.cancelledAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      };
    });

    const filtered =
      query.overdueOnly === 'true' ? formatted.filter((r) => r.isOverdue) : formatted;

    return reply.status(200).send({rentals: filtered});
  });

  // Agenda geral + Linha do Tempo Gantt por unidade física
  app.get('/api/v1/rentals/agenda', {preHandler: canView}, async (request, reply) => {
    const query = request.query as {
      fromDate?: string;
      toDate?: string;
      modelId?: string;
      search?: string;
    };
    const todayIso = todayIsoDateSP();
    const fromDate =
      query.fromDate && /^\d{4}-\d{2}-\d{2}$/.test(query.fromDate)
        ? query.fromDate
        : shiftIsoDateDays(todayIso, -2);
    const toDate =
      query.toDate && /^\d{4}-\d{2}-\d{2}$/.test(query.toDate)
        ? query.toDate
        : shiftIsoDateDays(fromDate, 13);
    const search = (query.search ?? '').trim().toLowerCase();

    const [units, allocations, maintenanceOrders, provisionalQuotes] = await Promise.all([
      prisma.rentalUnit.findMany({
        where: {
          active: true,
          ...(query.modelId ? {rentalModelId: query.modelId} : {}),
        },
        include: {
          rentalModel: {
            include: {photos: {orderBy: {sortOrder: 'asc'}, take: 1}},
          },
        },
        orderBy: [{rentalModel: {name: 'asc'}}, {assetCode: 'asc'}],
        take: 500,
      }),
      prisma.rentalUnitAllocation.findMany({
        where: {
          status: {notIn: ['RELEASED', 'INSPECTED_OK', 'INSPECTED_DAMAGED']},
          rentalOrder: {
            status: {notIn: ['CLOSED', 'CANCELLED', 'INSPECTED']},
          },
        },
        include: {
          rentalOrder: {
            select: {
              id: true,
              code: true,
              customerName: true,
              status: true,
              pickupDate: true,
              pickupTime: true,
              returnDate: true,
              returnTime: true,
              deliveryMode: true,
              eventTheme: true,
            },
          },
        },
        take: 500,
      }),
      prisma.rentalMaintenanceOrder.findMany({
        where: {status: {in: ['OPEN', 'IN_PROGRESS']}},
        include: {rentalUnit: {select: {id: true, assetCode: true}}},
        take: 250,
      }),
      prisma.rentalQuote.findMany({
        where: {
          provisionalHoldEnabled: true,
          holdExpiresAt: {gt: new Date()},
          status: {in: ['DRAFT', 'SENT', 'APPROVED']},
        },
        select: {
          id: true,
          code: true,
          customerName: true,
          pickupDate: true,
          pickupTime: true,
          returnDate: true,
          returnTime: true,
          holdExpiresAt: true,
        },
        take: 250,
      }),
    ]);

    const filteredUnits = search
      ? units.filter(
          (u) =>
            u.assetCode.toLowerCase().includes(search) ||
            u.rentalModel.name.toLowerCase().includes(search) ||
            (u.rentalModel.theme ?? '').toLowerCase().includes(search),
        )
      : units;

    const allocsByUnit = new Map<string, typeof allocations>();
    for (const alloc of allocations) {
      const list = allocsByUnit.get(alloc.rentalUnitId) ?? [];
      list.push(alloc);
      allocsByUnit.set(alloc.rentalUnitId, list);
    }

    const maintByUnit = new Map<string, typeof maintenanceOrders>();
    for (const m of maintenanceOrders) {
      const list = maintByUnit.get(m.rentalUnitId) ?? [];
      list.push(m);
      maintByUnit.set(m.rentalUnitId, list);
    }

    const ganttUnits = filteredUnits.map((unit) => {
      const unitAllocs = (allocsByUnit.get(unit.id) ?? []).map((a) => {
        const o = a.rentalOrder;
        const isOverdue =
          ['PICKED_UP', 'IN_RENTAL', 'RETURNED'].includes(o.status) && o.returnDate < todayIso;
        return {
          blockType: 'RENTAL' as const,
          allocationId: a.id,
          rentalOrderId: o.id,
          code: o.code,
          title: `${o.code} · ${o.customerName}`,
          customerName: o.customerName,
          status: o.status,
          pickupDate: o.pickupDate,
          pickupTime: o.pickupTime,
          returnDate: o.returnDate,
          returnTime: o.returnTime,
          deliveryMode: o.deliveryMode,
          isOverdue,
          canReschedule: ['RESERVED', 'SEPARATED', 'PICKED_UP', 'IN_RENTAL'].includes(o.status),
        };
      });

      const unitMaint = (maintByUnit.get(unit.id) ?? []).map((m) => ({
        blockType: 'MAINTENANCE' as const,
        maintenanceId: m.id,
        code: m.code,
        title: `${m.code} · ${m.description}`,
        serviceKind: m.serviceKind,
        status: m.status,
        startDate: m.startDate,
        expectedEndDate: m.expectedEndDate || toDate,
      }));

      return {
        unitId: unit.id,
        assetCode: unit.assetCode,
        physicalStatus: unit.status,
        condition: unit.status,
        rentalModelId: unit.rentalModelId,
        modelCode: unit.rentalModel.code,
        modelName: unit.rentalModel.name,
        modelTheme: unit.rentalModel.theme,
        prepTurnoverHours: unit.rentalModel.prepTurnoverHours,
        photoDataUrl: unit.rentalModel.photos[0]?.dataUrl ?? null,
        rentalBlocks: unitAllocs,
        maintenanceBlocks: unitMaint,
      };
    });

    // Lista cronológica de eventos para visões Mensal, Semanal e Agenda Geral
    const scheduleOrders = await prisma.rentalOrder.findMany({
      where: {
        status: {notIn: ['CANCELLED']},
        OR: [
          {pickupDate: {gte: fromDate, lte: toDate}},
          {returnDate: {gte: fromDate, lte: toDate}},
          {eventDate: {gte: fromDate, lte: toDate}},
        ],
      },
      include: {allocations: {select: {unitAssetCode: true}}},
      orderBy: [{pickupDate: 'asc'}, {pickupTime: 'asc'}],
    });

    const scheduleCustomOrders = await prisma.customOrder.findMany({
      where: {
        stage: {not: 'CANCELLED'},
        dueDate: {gte: fromDate, lte: toDate},
      },
      orderBy: [{dueDate: 'asc'}, {dueTime: 'asc'}],
    });

    const scheduleEvents: Array<{
      id: string;
      eventType: 'PICKUP' | 'DELIVERY_MOUNT' | 'RETURN' | 'MAINTENANCE' | 'CUSTOM_ORDER';
      date: string;
      time: string;
      code: string;
      title: string;
      subtitle: string;
      status: string;
      rentalOrderId?: string;
      maintenanceId?: string;
      customOrderId?: string;
      isOverdue?: boolean;
    }> = [];

    for (const o of scheduleOrders) {
      const isDelivery = o.deliveryMode === 'DELIVERY_MOUNT' || o.deliveryMode === 'DELIVERY_ONLY';
      if (o.pickupDate >= fromDate && o.pickupDate <= toDate) {
        scheduleEvents.push({
          id: `${o.id}-out`,
          eventType: isDelivery ? 'DELIVERY_MOUNT' : 'PICKUP',
          date: o.pickupDate,
          time: o.pickupTime,
          code: o.code,
          title: `${isDelivery ? 'Entrega/Montagem' : 'Retirada'} · ${o.customerName}`,
          subtitle: `${RENTAL_DELIVERY_MODE_LABELS[o.deliveryMode as RentalDeliveryMode] ?? o.deliveryMode} · ${o.allocations.length} peça(s)`,
          status: o.status,
          rentalOrderId: o.id,
        });
      }
      if (o.returnDate >= fromDate && o.returnDate <= toDate) {
        scheduleEvents.push({
          id: `${o.id}-in`,
          eventType: 'RETURN',
          date: o.returnDate,
          time: o.returnTime,
          code: o.code,
          title: `Devolução · ${o.customerName}`,
          subtitle: `${o.allocations.map((a) => a.unitAssetCode).slice(0, 4).join(', ')}`,
          status: o.status,
          rentalOrderId: o.id,
          isOverdue:
            ['PICKED_UP', 'IN_RENTAL', 'RETURNED'].includes(o.status) && o.returnDate < todayIso,
        });
      }
    }

    for (const m of maintenanceOrders) {
      if (m.startDate >= fromDate && m.startDate <= toDate) {
        scheduleEvents.push({
          id: `${m.id}-mnt`,
          eventType: 'MAINTENANCE',
          date: m.startDate,
          time: '08:00',
          code: m.code,
          title: `Manutenção/Limpeza · ${m.rentalUnit.assetCode}`,
          subtitle: m.description,
          status: m.status,
          maintenanceId: m.id,
        });
      }
    }

    for (const co of scheduleCustomOrders) {
      const delay = evaluateCustomOrderDelay({
        stage: co.stage,
        dueDate: co.dueDate,
        dueTime: co.dueTime,
        referenceDateIso: todayIso,
      });
      const typeLabel =
        CUSTOM_ORDER_TYPE_LABELS[co.orderType as CustomOrderType] ?? co.orderType;
      const modeLabel =
        CUSTOM_ORDER_DELIVERY_MODE_LABELS[co.deliveryMode as CustomOrderDeliveryMode] ??
        co.deliveryMode;
      scheduleEvents.push({
        id: `${co.id}-enc`,
        eventType: 'CUSTOM_ORDER',
        date: co.dueDate,
        time: co.dueTime,
        code: co.code,
        title: `Encomenda: ${co.title} · ${co.customerName}`,
        subtitle: `${typeLabel} · ${modeLabel}${co.assignedName ? ` · Resp.: ${co.assignedName}` : ''}`,
        status: co.stage,
        customOrderId: co.id,
        isOverdue: delay.isOverdue,
      });
    }

    scheduleEvents.sort((a, b) =>
      `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`),
    );

    return reply.status(200).send({
      fromDate,
      toDate,
      todayIso,
      units: ganttUnits,
      scheduleEvents,
      provisionalQuotes: provisionalQuotes.map((q) => ({
        ...q,
        holdExpiresAt: q.holdExpiresAt?.toISOString() ?? null,
      })),
    });
  });

  // Listar ordens de manutenção e limpeza do acervo
  app.get('/api/v1/rentals/maintenance', {preHandler: canView}, async (request, reply) => {
    const query = request.query as {status?: string; rentalUnitId?: string};
    const orders = await prisma.rentalMaintenanceOrder.findMany({
      where: {
        ...(query.status && query.status !== 'ALL' ? {status: query.status} : {}),
        ...(query.rentalUnitId ? {rentalUnitId: query.rentalUnitId} : {}),
      },
      include: {
        rentalUnit: {
          include: {
            rentalModel: {select: {id: true, code: true, name: true}},
          },
        },
        rentalOrder: {select: {id: true, code: true, customerName: true}},
      },
      orderBy: {createdAt: 'desc'},
      take: 200,
    });

    return reply.status(200).send({
      maintenanceOrders: orders.map((m) => ({
        ...m,
        completedAt: m.completedAt?.toISOString() ?? null,
        createdAt: m.createdAt.toISOString(),
        updatedAt: m.updatedAt.toISOString(),
      })),
    });
  });

  // Criar ordem de manutenção/limpeza (bloqueia disponibilidade automaticamente)
  app.post('/api/v1/rentals/maintenance', {preHandler: canOperate}, async (request, reply) => {
    const parsed = createMaintenanceSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados inválidos para ordem de manutenção.',
      });
    }

    const data = parsed.data;
    const actor = request.authUser!;
    const startDate = data.startDate || todayIsoDateSP();

    const created = await prisma.$transaction(async (tx) => {
      const unit = await tx.rentalUnit.findUnique({
        where: {id: data.rentalUnitId},
        include: {rentalModel: true},
      });
      if (!unit || !unit.active) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Unidade física do acervo não encontrada.'});
      }

      const code = await allocateNextSequenceCode(tx, 'MANUTENCAO_ACERVO', 'MNT-', 6);

      let financeEntryId: string | null = null;
      if (data.costCents > 0 && data.createFinancePayable) {
        const fin = await createRentalFinanceEntryTx(tx, {
          kind: 'PAYABLE',
          origin: 'DESPESA_AVULSA',
          originRefId: code,
          description: `Manutenção ${code} · ${unit.assetCode} (${unit.rentalModel.name})`,
          totalCents: data.costCents,
          paidPaymentMethod: 'PIX',
          balancePaymentMethod: 'BOLETO',
          firstDueDate: startDate,
          actorUserId: actor.userId,
          actorName: actor.name,
        });
        financeEntryId = fin.financeEntryId;
      }

      const maint = await tx.rentalMaintenanceOrder.create({
        data: {
          code,
          rentalUnitId: unit.id,
          serviceKind: data.serviceKind,
          status: 'OPEN',
          priority: data.priority,
          description: data.description,
          startDate,
          expectedEndDate: data.expectedEndDate || null,
          costCents: data.costCents,
          providerName: data.providerName || null,
          notes: data.notes || null,
          financeEntryId,
          createdByUserId: actor.userId,
          createdByName: actor.name,
        },
        include: {
          rentalUnit: {include: {rentalModel: {select: {id: true, code: true, name: true}}}},
        },
      });

      const targetUnitStatus = data.serviceKind === 'CLEANING' ? 'CLEANING' : 'MAINTENANCE';
      await tx.rentalUnit.update({
        where: {id: unit.id},
        data: {status: targetUnitStatus},
      });

      await tx.rentalUnitEvent.create({
        data: {
          rentalUnitId: unit.id,
          eventType: data.serviceKind === 'CLEANING' ? 'CLEANING_OPENED' : 'MAINTENANCE_OPENED',
          previousStatus: unit.status,
          newStatus: targetUnitStatus,
          costCents: data.costCents,
          notes: `${code}: ${data.description}`,
          actorUserId: actor.userId,
          actorName: actor.name,
        },
      });

      await writeAuditLog(tx, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'RENTAL_MAINTENANCE_CREATED',
        entityType: 'RentalMaintenanceOrder',
        entityId: maint.id,
        summary: `Ordem ${maint.code} (${maint.serviceKind}) aberta para ${unit.assetCode} — disponibilidade bloqueada.`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return maint;
    });

    return reply.status(201).send({maintenanceOrder: created});
  });

  // Atualizar status de manutenção/limpeza e liberar unidade ao concluir
  app.post(
    '/api/v1/rentals/maintenance/:maintId/status',
    {preHandler: canOperate},
    async (request, reply) => {
      const {maintId} = request.params as {maintId: string};
      const parsed = updateMaintenanceStatusSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Status inválido para ordem de manutenção.',
        });
      }

      const actor = request.authUser!;
      const updated = await runSerializedWriteTx(prisma, async (tx) => {
        const existing = await tx.rentalMaintenanceOrder.findUnique({
          where: {id: maintId},
          include: {rentalUnit: true},
        });
        if (!existing) {
          throw new AppError({
            code: ErrorCode.NOT_FOUND,
            message: 'Ordem de manutenção não encontrada.',
          });
        }
        if (existing.status === 'COMPLETED' || existing.status === 'CANCELLED') {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: 'Esta ordem de manutenção já foi encerrada.',
          });
        }

        const isClosing =
          parsed.data.status === 'COMPLETED' || parsed.data.status === 'CANCELLED';

        const claimed = await tx.rentalMaintenanceOrder.updateMany({
          where: {id: maintId, status: {in: ['OPEN', 'IN_PROGRESS']}},
          data: {
            status: parsed.data.status,
            costCents: parsed.data.costCents ?? existing.costCents,
            notes: parsed.data.notes ?? existing.notes,
            completedAt: isClosing ? new Date() : null,
          },
        });
        if (claimed.count !== 1) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: 'Ordem de manutenção alterada simultaneamente por outro usuário.',
          });
        }
        const maint = await tx.rentalMaintenanceOrder.findUniqueOrThrow({
          where: {id: maintId},
          include: {
            rentalUnit: {include: {rentalModel: {select: {id: true, code: true, name: true}}}},
          },
        });

        if (isClosing) {
          const otherOpen = await tx.rentalMaintenanceOrder.count({
            where: {
              rentalUnitId: existing.rentalUnitId,
              id: {not: existing.id},
              status: {in: ['OPEN', 'IN_PROGRESS']},
            },
          });
          if (
            otherOpen === 0 &&
            existing.rentalUnit.status !== 'LOST' &&
            existing.rentalUnit.status !== 'RETIRED'
          ) {
            await tx.rentalUnit.update({
              where: {id: existing.rentalUnitId},
              data: {
                status: 'AVAILABLE',
              },
            });
            await tx.rentalUnitEvent.create({
              data: {
                rentalUnitId: existing.rentalUnitId,
                eventType: 'MAINTENANCE_COMPLETED',
                previousStatus: existing.rentalUnit.status,
                newStatus: 'AVAILABLE',
                costCents: maint.costCents,
                notes: `${maint.code}: ${parsed.data.status === 'COMPLETED' ? 'Concluída' : 'Cancelada'} — peça liberada no acervo.`,
                actorUserId: actor.userId,
                actorName: actor.name,
              },
            });
          }
        }

        await writeAuditLog(tx, {
          actorUserId: actor.userId,
          actorName: actor.name,
          actorRole: actor.roleName,
          action: 'RENTAL_MAINTENANCE_UPDATED',
          entityType: 'RentalMaintenanceOrder',
          entityId: maint.id,
          summary: `Ordem ${maint.code} alterada para ${maint.status} (${existing.rentalUnit.assetCode}).`,
          ipAddress: request.ip,
          requestId: request.id,
        });

        return maint;
      });

      return reply.status(200).send({maintenanceOrder: updated});
    },
  );

  // Detalhe completo da locação com cálculo dinâmico de multa de atraso
  app.get('/api/v1/rentals/:id', {preHandler: canView}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const order = await prisma.rentalOrder.findUnique({
      where: {id},
      include: {
        customer: {include: {phones: true, emails: true, addresses: true}},
        quote: {select: {id: true, code: true}},
        items: {orderBy: {sortOrder: 'asc'}},
        allocations: {
          orderBy: {unitAssetCode: 'asc'},
          include: {
            rentalUnit: true,
            rentalModel: {
              include: {photos: {orderBy: {sortOrder: 'asc'}, take: 1}},
            },
          },
        },
        events: {orderBy: {createdAt: 'asc'}},
        charges: {orderBy: {createdAt: 'asc'}},
        maintenanceOrders: {orderBy: {createdAt: 'desc'}},
        financeEntry: {include: {installments: {orderBy: {installmentNumber: 'asc'}}}},
      },
    });

    if (!order) {
      throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Locação não encontrada.'});
    }

    const todayIso = todayIsoDateSP();
    const isOutOrPending = ['PICKED_UP', 'IN_RENTAL', 'RETURNED'].includes(order.status);
    const refReturnDate = order.actualReturnAt ? todayIsoDateSP(order.actualReturnAt) : todayIso;
    const lateFeePreview = isOutOrPending
      ? calculateLateReturnFeeCents({
          expectedReturnDate: order.returnDate,
          actualReturnDate: refReturnDate,
          items: order.items
            .filter((i) => i.itemType === 'RENTAL_MODEL' || i.itemType === 'KIT')
            .map((i) => ({
              name: i.name,
              quantity: i.quantity,
              dailyPriceCents: Math.round(i.unitPriceCents / Math.max(1, i.days)),
              lateFeeDailyCents: i.lateFeeDailyCents,
            })),
        })
      : {lateDays: 0, suggestedFeeCents: 0, breakdown: []};

    return reply.status(200).send({
      rentalOrder: {
        ...order,
        isOverdue: isOutOrPending && order.returnDate < todayIso,
        lateFeePreview,
        actualPickupAt: order.actualPickupAt?.toISOString() ?? null,
        actualReturnAt: order.actualReturnAt?.toISOString() ?? null,
        inspectedAt: order.inspectedAt?.toISOString() ?? null,
        closedAt: order.closedAt?.toISOString() ?? null,
        cancelledAt: order.cancelledAt?.toISOString() ?? null,
        createdAt: order.createdAt.toISOString(),
        updatedAt: order.updatedAt.toISOString(),
      },
    });
  });

  // Criar reserva/locação direta no balcão (com checagem anti-duplicidade e sinal/financeiro)
  app.post('/api/v1/rentals', {preHandler: canOperate}, async (request, reply) => {
    const parsed = createRentalSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados inválidos para locação.',
      });
    }

    const data = parsed.data;
    if (data.returnDate < data.pickupDate) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'A data de devolução não pode ser anterior à data de retirada.',
      });
    }

    const actor = request.authUser!;
    const hasAnyDiscount = data.discountCents > 0 || data.items.some((i) => i.discountCents > 0);
    if (
      hasAnyDiscount &&
      !actor.isOwner &&
      !actor.permissionSet.has('pos:discount') &&
      !actor.permissionSet.has('quotes:approve') &&
      !actor.permissionSet.has('approvals:manage')
    ) {
      throw new AppError({
        code: ErrorCode.FORBIDDEN,
        statusCode: 403,
        message: 'Você não possui permissão para conceder descontos.',
      });
    }

    const customer = await prisma.customer.findUnique({
      where: {id: data.customerId},
      include: {phones: {where: {isPrimary: true}, take: 1}},
    });
    if (!customer || !customer.active) {
      throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Cliente não encontrado ou inativo.'});
    }

    if (
      (customer.status === 'BLOCKED_DEFAULT' || customer.status === 'RESTRICTED_DAMAGE') &&
      !data.allowRestrictedCustomer
    ) {
      throw new AppError({
        code: ErrorCode.CONFLICT,
        statusCode: 409,
        message: `Cliente "${customer.name}" possui restrição cadastral (${customer.status}).`,
      });
    }
    if (data.allowRestrictedCustomer && !actor.isOwner && !actor.permissionSet.has('approvals:manage')) {
      throw new AppError({
        code: ErrorCode.FORBIDDEN,
        statusCode: 403,
        message: 'Apenas gerente/responsável pode liberar cliente com restrição.',
      });
    }

    const days = calculateRentalPeriodDays(data.pickupDate, data.returnDate);
    const resolvedItems: Array<{
      itemType: 'RENTAL_MODEL' | 'KIT' | 'PRODUCT' | 'SERVICE';
      rentalModelId: string | null;
      kitId: string | null;
      productId: string | null;
      serviceId: string | null;
      code: string;
      name: string;
      quantity: number;
      days: number;
      unitPriceCents: number;
      discountCents: number;
      totalCents: number;
      replacementValueCents: number;
      lateFeeDailyCents: number;
      depositPerUnitCents: number;
      sortOrder: number;
    }> = [];

    let hasPriceReduction = false;
    for (let i = 0; i < data.items.length; i++) {
      const it = data.items[i]!;
      const qty = Math.max(1, it.quantity);
      if (it.itemType === 'RENTAL_MODEL' && it.rentalModelId) {
        const model = await prisma.rentalModel.findUnique({where: {id: it.rentalModelId}});
        if (!model || !model.active) {
          throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Modelo de locação não encontrado.'});
        }
        const autoPricing = calculateRentalPeriodUnitPriceCents({
          dailyPriceCents: model.dailyPriceCents,
          weekendPriceCents: model.weekendPriceCents,
          weekPriceCents: model.weekPriceCents,
          pickupDate: data.pickupDate,
          returnDate: data.returnDate,
        });
        const unitPrice = it.unitPriceCents ?? autoPricing.unitPriceCents;
        if (it.unitPriceCents !== undefined && it.unitPriceCents < autoPricing.unitPriceCents) {
          hasPriceReduction = true;
        }
        const gross = unitPrice * qty;
        const disc = Math.min(gross, it.discountCents);
        resolvedItems.push({
          itemType: 'RENTAL_MODEL',
          rentalModelId: model.id,
          kitId: null,
          productId: null,
          serviceId: null,
          code: model.code,
          name: model.name,
          quantity: qty,
          days,
          unitPriceCents: unitPrice,
          discountCents: disc,
          totalCents: gross - disc,
          replacementValueCents: model.replacementValueCents,
          lateFeeDailyCents: model.lateFeeDailyCents,
          depositPerUnitCents: model.depositCents,
          sortOrder: i,
        });
      } else if (it.itemType === 'KIT' && it.kitId) {
        const kit = await prisma.kit.findUnique({where: {id: it.kitId}});
        if (!kit || !kit.active) {
          throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Kit não encontrado.'});
        }
        const catalogPrice = kit.promoPriceCents > 0 ? kit.promoPriceCents : kit.regularTotalCents;
        const unitPrice = it.unitPriceCents ?? catalogPrice;
        if (it.unitPriceCents !== undefined && it.unitPriceCents < catalogPrice) {
          hasPriceReduction = true;
        }
        const gross = unitPrice * qty;
        const disc = Math.min(gross, it.discountCents);
        resolvedItems.push({
          itemType: 'KIT',
          rentalModelId: null,
          kitId: kit.id,
          productId: null,
          serviceId: null,
          code: kit.code,
          name: kit.name,
          quantity: qty,
          days,
          unitPriceCents: unitPrice,
          discountCents: disc,
          totalCents: gross - disc,
          replacementValueCents: 0,
          lateFeeDailyCents: 0,
          depositPerUnitCents: kit.depositCents,
          sortOrder: i,
        });
      } else if (it.itemType === 'PRODUCT' && it.productId) {
        const prod = await prisma.product.findUnique({where: {id: it.productId}});
        if (!prod || !prod.active) {
          throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Produto não encontrado.'});
        }
        const catalogPrice = prod.promoPriceCents ?? prod.salePriceCents;
        const unitPrice = it.unitPriceCents ?? catalogPrice;
        if (it.unitPriceCents !== undefined && it.unitPriceCents < catalogPrice) {
          hasPriceReduction = true;
        }
        const gross = unitPrice * qty;
        const disc = Math.min(gross, it.discountCents);
        resolvedItems.push({
          itemType: 'PRODUCT',
          rentalModelId: null,
          kitId: null,
          productId: prod.id,
          serviceId: null,
          code: prod.sku,
          name: prod.name,
          quantity: qty,
          days: 1,
          unitPriceCents: unitPrice,
          discountCents: disc,
          totalCents: gross - disc,
          replacementValueCents: 0,
          lateFeeDailyCents: 0,
          depositPerUnitCents: 0,
          sortOrder: i,
        });
      } else if (it.itemType === 'SERVICE' && it.serviceId) {
        const svc = await prisma.decorationService.findUnique({where: {id: it.serviceId}});
        if (!svc || !svc.active) {
          throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Serviço não encontrado.'});
        }
        const catalogPrice = svc.basePriceCents > 0 ? svc.basePriceCents : svc.unitPriceCents;
        const unitPrice = it.unitPriceCents ?? catalogPrice;
        if (it.unitPriceCents !== undefined && it.unitPriceCents < catalogPrice) {
          hasPriceReduction = true;
        }
        const gross = unitPrice * qty;
        const disc = Math.min(gross, it.discountCents);
        resolvedItems.push({
          itemType: 'SERVICE',
          rentalModelId: null,
          kitId: null,
          productId: null,
          serviceId: svc.id,
          code: svc.code,
          name: svc.name,
          quantity: qty,
          days: 1,
          unitPriceCents: unitPrice,
          discountCents: disc,
          totalCents: gross - disc,
          replacementValueCents: 0,
          lateFeeDailyCents: 0,
          depositPerUnitCents: 0,
          sortOrder: i,
        });
      } else {
        throw new AppError({code: ErrorCode.VALIDATION_ERROR, message: 'Item inválido na locação.'});
      }
    }

    if (
      hasPriceReduction &&
      !actor.isOwner &&
      !actor.permissionSet.has('pos:discount') &&
      !actor.permissionSet.has('quotes:approve') &&
      !actor.permissionSet.has('approvals:manage')
    ) {
      throw new AppError({
        code: ErrorCode.FORBIDDEN,
        statusCode: 403,
        message: 'Você não possui permissão para conceder descontos ou reduzir preços.',
      });
    }

    const subtotalCents = resolvedItems.reduce((acc, r) => acc + r.totalCents, 0);
    const depositRequiredCents = resolvedItems.reduce(
      (acc, r) => acc + r.depositPerUnitCents * r.quantity,
      0,
    );
    const effectiveDiscount = Math.min(subtotalCents, data.discountCents);
    const totalCents = Math.max(0, subtotalCents - effectiveDiscount + data.serviceFeeCents);

    const rules = await getRentalAvailabilityRules(prisma);
    if (
      rules.requireDepositConfirmation &&
      totalCents > 0 &&
      data.signalPaidCents <= 0 &&
      !data.confirmWithoutSignal
    ) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message:
          'A política da loja exige pagamento de sinal para confirmar a reserva (ou liberação sem sinal por responsável).',
      });
    }
    if (
      data.confirmWithoutSignal &&
      data.signalPaidCents <= 0 &&
      !actor.isOwner &&
      !actor.permissionSet.has('approvals:manage') &&
      !actor.permissionSet.has('quotes:approve')
    ) {
      throw new AppError({
        code: ErrorCode.FORBIDDEN,
        statusCode: 403,
        message: 'Sem permissão para confirmar reserva sem sinal.',
      });
    }

    const seller = data.sellerEmployeeId
      ? await prisma.employee.findUnique({where: {id: data.sellerEmployeeId}})
      : null;

    const rentalOrder = await runSerializedWriteTx(prisma, async (tx) => {
      const avail = await checkAvailabilityAndResolveUnits(tx, {
        pickupDate: data.pickupDate,
        pickupTime: data.pickupTime,
        returnDate: data.returnDate,
        returnTime: data.returnTime,
        items: data.items.map((i) => ({
          itemType: i.itemType,
          rentalModelId: i.rentalModelId,
          kitId: i.kitId,
          productId: i.productId,
          serviceId: i.serviceId,
          quantity: i.quantity,
          preferredUnitIds: i.preferredUnitIds,
        })),
      });

      if (!avail.allAvailable) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Conflito de disponibilidade: uma ou mais peças já estão ocupadas no período.',
          details: avail,
        });
      }

      const code = await allocateNextSequenceCode(tx, 'LOCACAO', 'LOC-', 6);
      const created = await tx.rentalOrder.create({
        data: {
          code,
          customerId: customer.id,
          customerName: customer.name,
          customerPhone: customer.phones[0]?.phone ?? null,
          sellerEmployeeId: seller?.id ?? null,
          sellerName: seller?.name ?? actor.name,
          status: 'RESERVED',
          eventDate: data.eventDate ?? null,
          pickupDate: data.pickupDate,
          pickupTime: data.pickupTime,
          returnDate: data.returnDate,
          returnTime: data.returnTime,
          deliveryMode: data.deliveryMode,
          deliveryAddress: data.deliveryAddress || null,
          eventTheme: data.eventTheme || null,
          subtotalCents,
          discountCents: effectiveDiscount,
          serviceFeeCents: data.serviceFeeCents,
          totalCents,
          depositRequiredCents,
          depositHeldCents: data.depositHeldCents,
          signalRequiredCents: data.signalRequiredCents ?? Math.round(totalCents * 0.3),
          signalPaidCents: Math.min(totalCents, data.signalPaidCents),
          signalPaymentMethod: data.signalPaidCents > 0 ? data.signalPaymentMethod : null,
          balancePaymentMethod: data.balancePaymentMethod,
          installmentCount: data.installmentCount,
          notes: data.notes || null,
          createdByUserId: actor.userId,
          createdByName: actor.name,
          items: {
            create: resolvedItems.map(({depositPerUnitCents: _dep, ...itemData}) => itemData),
          },
          allocations: {
            create: avail.resolvedAllocations.map((a) => ({
              rentalUnitId: a.rentalUnitId,
              rentalModelId: a.rentalModelId,
              unitAssetCode: a.unitAssetCode,
              status: 'RESERVED',
            })),
          },
          events: {
            create: [
              {
                fromStatus: null,
                toStatus: 'RESERVED',
                actionLabel: 'Reserva criada no atendimento',
                notes:
                  data.signalPaidCents > 0
                    ? `Sinal: ${formatBRL(data.signalPaidCents)} (${data.signalPaymentMethod}).`
                    : 'Reserva confirmada sem sinal imediato.',
                actorUserId: actor.userId,
                actorName: actor.name,
              },
            ],
          },
        },
        include: {
          items: {orderBy: {sortOrder: 'asc'}},
          allocations: true,
          events: {orderBy: {createdAt: 'asc'}},
        },
      });

      // Baixar estoque de produtos de venda e produtos de kits com atualização condicional atômica
      for (const it of resolvedItems) {
        if (it.itemType === 'PRODUCT' && it.productId) {
          const prodUpdate = await tx.product.updateMany({
            where: {id: it.productId, currentStockQty: {gte: it.quantity}},
            data: {currentStockQty: {decrement: it.quantity}, lastMovedAt: new Date()},
          });
          if (prodUpdate.count !== 1) {
            throw new AppError({
              code: ErrorCode.CONFLICT,
              statusCode: 409,
              message: `Estoque insuficiente para "${it.name}" ao reservar locação.`,
            });
          }
          const refreshedProd = await tx.product.findUniqueOrThrow({
            where: {id: it.productId},
            select: {currentStockQty: true, costCents: true},
          });
          await tx.stockMovement.create({
            data: {
              itemScope: 'PRODUCT',
              productId: it.productId,
              movementType: 'SALE_OUT',
              quantityDelta: -it.quantity,
              balanceAfter: refreshedProd.currentStockQty,
              unitCostCents: refreshedProd.costCents,
              reason: `Locação/Venda ${created.code}`,
              documentRef: created.code,
              originType: 'RENTAL_ORDER',
              originId: created.id,
              actorUserId: actor.userId,
              actorName: actor.name,
            },
          });
        } else if (it.itemType === 'KIT' && it.kitId) {
          const kitItems = await tx.kitItem.findMany({
            where: {kitId: it.kitId, componentType: 'PRODUCT'},
          });
          for (const ki of kitItems) {
            if (!ki.productId) continue;
            const qtyOut = ki.quantity * it.quantity;
            const prodUpdate = await tx.product.updateMany({
              where: {id: ki.productId, currentStockQty: {gte: qtyOut}},
              data: {currentStockQty: {decrement: qtyOut}, lastMovedAt: new Date()},
            });
            if (prodUpdate.count !== 1) {
              throw new AppError({
                code: ErrorCode.CONFLICT,
                statusCode: 409,
                message: `Estoque insuficiente de componente do kit "${it.name}" ao reservar locação.`,
              });
            }
            const refreshedProd = await tx.product.findUniqueOrThrow({
              where: {id: ki.productId},
              select: {currentStockQty: true, costCents: true},
            });
            await tx.stockMovement.create({
              data: {
                itemScope: 'PRODUCT',
                productId: ki.productId,
                movementType: 'SALE_OUT',
                quantityDelta: -qtyOut,
                balanceAfter: refreshedProd.currentStockQty,
                unitCostCents: refreshedProd.costCents,
                reason: `Kit da locação ${created.code}`,
                documentRef: created.code,
                originType: 'RENTAL_ORDER',
                originId: created.id,
                actorUserId: actor.userId,
                actorName: actor.name,
              },
            });
          }
        }
      }

      let financeEntryId: string | null = null;
      if (created.totalCents > 0) {
        const fin = await createRentalFinanceEntryTx(tx, {
          kind: 'RECEIVABLE',
          origin: 'LOCACAO',
          originRefId: created.id,
          description: `Locação ${created.code} · ${customer.name}`,
          customerId: customer.id,
          totalCents: created.totalCents,
          paidNowCents: created.signalPaidCents,
          paidPaymentMethod: data.signalPaymentMethod,
          balancePaymentMethod: data.balancePaymentMethod,
          accountId: data.accountId,
          installmentCount: data.installmentCount,
          firstDueDate: data.firstDueDate || created.pickupDate,
          actorUserId: actor.userId,
          actorName: actor.name,
        });
        financeEntryId = fin.financeEntryId;
        await tx.rentalOrder.update({where: {id: created.id}, data: {financeEntryId}});
      }

      await writeAuditLog(tx, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'RENTAL_CREATED',
        entityType: 'RentalOrder',
        entityId: created.id,
        summary: `Reserva/Locação ${created.code} criada para ${customer.name} (${created.allocations.length} unidade(s), total ${formatBRL(created.totalCents)}).`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return {...created, financeEntryId};
    });

    return reply.status(201).send({rentalOrder});
  });

  // Reagendamento de datas ou remanejamento de unidade na Agenda Gantt (com trava anti-conflito)
  app.post('/api/v1/rentals/:id/reschedule', {preHandler: canOperate}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const parsed = rescheduleSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados inválidos para remanejamento.',
      });
    }

    const data = parsed.data;
    const actor = request.authUser!;

    const updated = await runSerializedWriteTx(prisma, async (tx) => {
      const order = await tx.rentalOrder.findUnique({
        where: {id},
        include: {
          allocations: {include: {rentalModel: true}},
        },
      });
      if (!order) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Locação não encontrada.'});
      }
      if (['INSPECTED', 'CLOSED', 'CANCELLED'].includes(order.status)) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Locações conferidas, encerradas ou canceladas não podem ser reagendadas.',
        });
      }

      const nextPickupDate = data.pickupDate ?? order.pickupDate;
      const nextPickupTime = data.pickupTime ?? order.pickupTime;
      const nextReturnDate = data.returnDate ?? order.returnDate;
      const nextReturnTime = data.returnTime ?? order.returnTime;

      if (nextReturnDate < nextPickupDate) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'A data de devolução não pode ser anterior à data de retirada.',
        });
      }

      const alreadyPickedUp = ['PICKED_UP', 'IN_RENTAL', 'RETURNED'].includes(order.status);
      if (
        alreadyPickedUp &&
        (nextPickupDate !== order.pickupDate || Boolean(data.reassignAllocation))
      ) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message:
            'Após a retirada física das peças, só é permitido alterar o prazo previsto de devolução.',
        });
      }

      // Se houver troca de unidade específica na Gantt, validar compatibilidade
      const unitIdsToValidate = new Set<string>();
      const modelByUnitId = new Map<string, {prepTurnoverHours: number}>();

      for (const alloc of order.allocations) {
        if (data.reassignAllocation && alloc.id === data.reassignAllocation.allocationId) {
          const targetUnit = await tx.rentalUnit.findUnique({
            where: {id: data.reassignAllocation.targetRentalUnitId},
            include: {rentalModel: true},
          });
          if (!targetUnit || !targetUnit.active) {
            throw new AppError({
              code: ErrorCode.NOT_FOUND,
              message: 'Unidade de destino não encontrada ou inativa.',
            });
          }
          if (targetUnit.rentalModelId !== alloc.rentalModelId) {
            throw new AppError({
              code: ErrorCode.VALIDATION_ERROR,
              message: 'O remanejamento na linha do tempo só pode ocorrer entre unidades do mesmo modelo.',
            });
          }
          if (BLOCKED_UNIT_STATUSES.has(targetUnit.status)) {
            throw new AppError({
              code: ErrorCode.CONFLICT,
              statusCode: 409,
              message: `A unidade ${targetUnit.assetCode} está indisponível (${targetUnit.status}).`,
            });
          }
          unitIdsToValidate.add(targetUnit.id);
          modelByUnitId.set(targetUnit.id, {
            prepTurnoverHours: targetUnit.rentalModel.prepTurnoverHours,
          });
        } else {
          unitIdsToValidate.add(alloc.rentalUnitId);
          modelByUnitId.set(alloc.rentalUnitId, {
            prepTurnoverHours: alloc.rentalModel.prepTurnoverHours,
          });
        }
      }

      const unitIdArr = Array.from(unitIdsToValidate);
      const todayIso = todayIsoDateSP();
      const [otherAllocs, openMaints] = await Promise.all([
        tx.rentalUnitAllocation.findMany({
          where: {
            rentalUnitId: {in: unitIdArr},
            rentalOrderId: {not: order.id},
            status: {notIn: ['RELEASED', 'INSPECTED_OK', 'INSPECTED_DAMAGED']},
            rentalOrder: {status: {notIn: ['INSPECTED', 'CLOSED', 'CANCELLED']}},
          },
          include: {
            rentalOrder: {
              select: {
                code: true,
                customerName: true,
                status: true,
                pickupDate: true,
                pickupTime: true,
                returnDate: true,
                returnTime: true,
              },
            },
          },
        }),
        tx.rentalMaintenanceOrder.findMany({
          where: {
            rentalUnitId: {in: unitIdArr},
            status: {in: ['OPEN', 'IN_PROGRESS']},
          },
          include: {rentalUnit: {select: {assetCode: true}}},
        }),
      ]);

      if (openMaints.length > 0) {
        const m = openMaints[0]!;
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: `Unidade ${m.rentalUnit.assetCode} bloqueada por manutenção/limpeza (${m.code}).`,
        });
      }

      for (const other of otherAllocs) {
        const prepHours = modelByUnitId.get(other.rentalUnitId)?.prepTurnoverHours ?? 12;
        const reqWin = computeRentalWindowMs({
          pickupDate: nextPickupDate,
          pickupTime: nextPickupTime,
          returnDate: nextReturnDate,
          returnTime: nextReturnTime,
          prepTurnoverHours: prepHours,
          referenceTodayIso: todayIso,
        });
        const isOutNow = ['PICKED_UP', 'IN_RENTAL', 'RETURNED'].includes(other.rentalOrder.status);
        const isOverdueUninspected = isOutNow && other.rentalOrder.returnDate < todayIso;
        const isHeldPendingInspection =
          other.rentalOrder.status === 'RETURNED' || isOverdueUninspected;
        const otherWin = computeRentalWindowMs({
          pickupDate: other.rentalOrder.pickupDate,
          pickupTime: other.rentalOrder.pickupTime,
          returnDate: other.rentalOrder.returnDate,
          returnTime: other.rentalOrder.returnTime,
          prepTurnoverHours: prepHours,
          isOverdueUninspected,
          referenceTodayIso: todayIso,
        });
        if (
          (isHeldPendingInspection && reqWin.endMs >= otherWin.startMs) ||
          doRentalWindowsOverlap(reqWin, otherWin)
        ) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: `Conflito na agenda: unidade ${other.unitAssetCode} já reservada em ${other.rentalOrder.code} (${other.rentalOrder.pickupDate} a ${other.rentalOrder.returnDate}).`,
          });
        }
      }

      let reassignedSummary = '';
      if (data.reassignAllocation) {
        const targetUnit = await tx.rentalUnit.findUniqueOrThrow({
          where: {id: data.reassignAllocation.targetRentalUnitId},
        });
        const prevAlloc = order.allocations.find(
          (a) => a.id === data.reassignAllocation!.allocationId,
        );
        await tx.rentalUnitAllocation.update({
          where: {id: data.reassignAllocation.allocationId},
          data: {
            rentalUnitId: targetUnit.id,
            unitAssetCode: targetUnit.assetCode,
          },
        });
        reassignedSummary = ` Unidade alterada de ${prevAlloc?.unitAssetCode ?? ''} para ${targetUnit.assetCode}.`;
      }

      const claimedOrder = await tx.rentalOrder.updateMany({
        where: {id: order.id, status: order.status},
        data: {
          pickupDate: nextPickupDate,
          pickupTime: nextPickupTime,
          returnDate: nextReturnDate,
          returnTime: nextReturnTime,
        },
      });
      if (claimedOrder.count !== 1) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'A locação teve seu status alterado simultaneamente.',
        });
      }
      const saved = await tx.rentalOrder.findUniqueOrThrow({
        where: {id: order.id},
        include: {
          items: {orderBy: {sortOrder: 'asc'}},
          allocations: {orderBy: {unitAssetCode: 'asc'}},
        },
      });

      await tx.rentalOrderEvent.create({
        data: {
          rentalOrderId: order.id,
          fromStatus: order.status,
          toStatus: order.status,
          actionLabel: 'Reagendamento na Agenda / Gantt',
          notes:
            `Período ajustado para ${nextPickupDate} (${nextPickupTime}) a ${nextReturnDate} (${nextReturnTime}).${reassignedSummary}` +
            (data.notes ? ` Obs.: ${data.notes}` : ''),
          actorUserId: actor.userId,
          actorName: actor.name,
        },
      });

      await writeAuditLog(tx, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'RENTAL_RESCHEDULED',
        entityType: 'RentalOrder',
        entityId: order.id,
        summary: `Locação ${order.code} reagendada para ${nextPickupDate}–${nextReturnDate}.${reassignedSummary}`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return saved;
    });

    return reply.status(200).send({rentalOrder: updated});
  });

  // Avançar etapa operacional (Separado -> Retirado/Entregue -> Em locação -> Devolvido)
  app.post(
    '/api/v1/rentals/:id/advance-status',
    {preHandler: canOperate},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const parsed = advanceStatusSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Status operacional inválido.',
        });
      }

      const target = parsed.data.targetStatus;
      const actor = request.authUser!;

      const updated = await runSerializedWriteTx(prisma, async (tx) => {
        const order = await tx.rentalOrder.findUnique({
          where: {id},
          include: {allocations: true},
        });
        if (!order) {
          throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Locação não encontrada.'});
        }

        const allowedTransitions: Record<string, RentalStatus[]> = {
          RESERVED: ['SEPARATED', 'PICKED_UP'],
          SEPARATED: ['PICKED_UP'],
          PICKED_UP: ['IN_RENTAL', 'RETURNED'],
          IN_RENTAL: ['RETURNED'],
        };

        const allowed = allowedTransitions[order.status] ?? [];
        if (!allowed.includes(target)) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: `Não é possível avançar diretamente de "${RENTAL_STATUS_META[order.status as RentalStatus]?.label ?? order.status}" para "${RENTAL_STATUS_META[target]?.label ?? target}".`,
          });
        }

        const unitIds = order.allocations.map((a) => a.rentalUnitId);
        const now = new Date();

        const claimed = await tx.rentalOrder.updateMany({
          where: {id: order.id, status: order.status},
          data: {
            status: target,
            actualPickupAt:
              target === 'PICKED_UP' ? order.actualPickupAt ?? now : order.actualPickupAt,
            actualReturnAt:
              target === 'RETURNED' ? order.actualReturnAt ?? now : order.actualReturnAt,
          },
        });
        if (claimed.count !== 1) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: 'A locação já teve seu status avançado por outra operação.',
          });
        }

        if (target === 'SEPARATED') {
          await tx.rentalUnitAllocation.updateMany({
            where: {rentalOrderId: order.id},
            data: {status: 'SEPARATED'},
          });
        } else if (target === 'PICKED_UP') {
          await tx.rentalUnitAllocation.updateMany({
            where: {rentalOrderId: order.id},
            data: {status: 'OUT'},
          });
          if (unitIds.length > 0) {
            await tx.rentalUnit.updateMany({
              where: {id: {in: unitIds}},
              data: {status: 'RENTED'},
            });
          }
        } else if (target === 'RETURNED') {
          // A devolução física muda para RETURNED aguardando INSPECTED — NÃO libera estoque!
          await tx.rentalUnitAllocation.updateMany({
            where: {rentalOrderId: order.id},
            data: {status: 'RETURNED_PENDING_INSPECT'},
          });
        }

        const saved = await tx.rentalOrder.findUniqueOrThrow({
          where: {id: order.id},
          include: {
            items: {orderBy: {sortOrder: 'asc'}},
            allocations: {orderBy: {unitAssetCode: 'asc'}},
            events: {orderBy: {createdAt: 'asc'}},
          },
        });

        await tx.rentalOrderEvent.create({
          data: {
            rentalOrderId: order.id,
            fromStatus: order.status,
            toStatus: target,
            actionLabel: `Etapa: ${RENTAL_STATUS_META[target].label}`,
            notes: parsed.data.notes || null,
            actorUserId: actor.userId,
            actorName: actor.name,
          },
        });

        await writeAuditLog(tx, {
          actorUserId: actor.userId,
          actorName: actor.name,
          actorRole: actor.roleName,
          action: 'RENTAL_STATUS_ADVANCED',
          entityType: 'RentalOrder',
          entityId: order.id,
          summary: `Locação ${order.code} avançou de ${order.status} para ${target}.`,
          ipAddress: request.ip,
          requestId: request.id,
        });

        return saved;
      });

      return reply.status(200).send({rentalOrder: updated});
    },
  );

  // Checklist individual de saída com foto e estado da peça antes da entrega/retirada
  app.post(
    '/api/v1/rentals/:id/allocations/:allocId/checkout-check',
    {preHandler: canOperate},
    async (request, reply) => {
      const {id, allocId} = request.params as {id: string; allocId: string};
      const parsed = checkoutCheckSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados de checklist inválidos.',
        });
      }

      if (parsed.data.photoDataUrl && !isSafeRasterPhotoDataUrl(parsed.data.photoDataUrl)) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Foto de checklist inválida. Envie apenas imagem JPG, PNG ou WebP compactada.',
        });
      }

      const actor = request.authUser!;
      const alloc = await prisma.rentalUnitAllocation.findFirst({
        where: {id: allocId, rentalOrderId: id},
      });
      if (!alloc) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Peça alocada não encontrada.'});
      }

      const updated = await prisma.rentalUnitAllocation.update({
        where: {id: alloc.id},
        data: {
          checkoutCheckedAt: new Date(),
          checkoutByName: actor.name,
          checkoutCondition: parsed.data.condition,
          checkoutNotes: parsed.data.notes || null,
          checkoutPhotoDataUrl: parsed.data.photoDataUrl ?? alloc.checkoutPhotoDataUrl,
        },
      });

      return reply.status(200).send({allocation: updated});
    },
  );

  // Conferência física obrigatória de devolução (única etapa que libera unidades intactas ao acervo)
  app.post(
    '/api/v1/rentals/:id/return-inspect',
    {preHandler: canOperate},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const parsed = returnInspectSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados inválidos para conferência de devolução.',
        });
      }

      const data = parsed.data;
      for (const a of data.allocations) {
        if (a.returnPhotoDataUrl && !isSafeRasterPhotoDataUrl(a.returnPhotoDataUrl)) {
          throw new AppError({
            code: ErrorCode.VALIDATION_ERROR,
            message: 'Foto de devolução inválida. Use JPG, PNG ou WebP compactada.',
          });
        }
      }

      const actor = request.authUser!;
      const actualReturnDate = data.actualReturnDate || todayIsoDateSP();

      const result = await runSerializedWriteTx(prisma, async (tx) => {
        const order = await tx.rentalOrder.findUnique({
          where: {id},
          include: {
            items: true,
            allocations: {include: {rentalUnit: true, rentalModel: true}},
          },
        });
        if (!order) {
          throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Locação não encontrada.'});
        }
        if (!['PICKED_UP', 'IN_RENTAL', 'RETURNED'].includes(order.status)) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message:
              'A conferência física só pode ser feita quando a locação está retirada, em locação ou devolvida.',
          });
        }

        const claimedOrder = await tx.rentalOrder.updateMany({
          where: {id: order.id, status: order.status},
          data: {
            status: 'INSPECTED',
            actualReturnAt: order.actualReturnAt ?? new Date(),
            inspectedAt: new Date(),
          },
        });
        if (claimedOrder.count !== 1) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: 'Esta devolução já foi conferida simultaneamente.',
          });
        }

        const inputByAllocId = new Map(data.allocations.map((a) => [a.allocationId, a]));
        let hasDamaged = false;
        let hasMissing = false;
        const createdChargesIds: string[] = [];
        const createdMaintIds: string[] = [];

        for (const alloc of order.allocations) {
          const inp = inputByAllocId.get(alloc.id) ?? {
            allocationId: alloc.id,
            returnCondition: 'NO_DAMAGE' as const,
            returnNotes: null,
            returnPhotoDataUrl: null,
            repairCostCents: 0,
            cleaningFeeCents: 0,
            openMaintenance: true,
            maintenanceKind: 'REPAIR' as const,
            maintenanceDescription: null,
          };

          const isClean = inp.returnCondition === 'NO_DAMAGE';
          if (inp.returnCondition === 'DAMAGED') hasDamaged = true;
          if (inp.returnCondition === 'MISSING_ITEM') hasMissing = true;

          const claimedAlloc = await tx.rentalUnitAllocation.updateMany({
            where: {id: alloc.id, status: alloc.status},
            data: {
              status: isClean ? 'INSPECTED_OK' : 'INSPECTED_DAMAGED',
              returnCheckedAt: new Date(),
              returnByName: actor.name,
              returnCondition: inp.returnCondition,
              returnNotes: inp.returnNotes || null,
              returnPhotoDataUrl: inp.returnPhotoDataUrl ?? alloc.returnPhotoDataUrl,
            },
          });
          if (claimedAlloc.count !== 1) {
            throw new AppError({
              code: ErrorCode.CONFLICT,
              statusCode: 409,
              message: `Peça ${alloc.unitAssetCode} já foi conferida em outra requisição.`,
            });
          }

          if (isClean) {
            await tx.rentalUnit.update({
              where: {id: alloc.rentalUnitId},
              data: {status: 'AVAILABLE'},
            });
            await tx.rentalUnitEvent.create({
              data: {
                rentalUnitId: alloc.rentalUnitId,
                eventType: 'RETURN_INSPECTED_OK',
                previousStatus: alloc.rentalUnit.status,
                newStatus: 'AVAILABLE',
                notes: `Devolução conferida sem avarias (${order.code}).`,
                actorUserId: actor.userId,
                actorName: actor.name,
              },
            });
          } else if (inp.returnCondition === 'DAMAGED') {
            const unitStatus = inp.openMaintenance ? 'MAINTENANCE' : 'DAMAGED';
            await tx.rentalUnit.update({
              where: {id: alloc.rentalUnitId},
              data: {status: unitStatus},
            });

            if (inp.openMaintenance) {
              const maintCode = await allocateNextSequenceCode(tx, 'MANUTENCAO_ACERVO', 'MNT-', 6);
              const maint = await tx.rentalMaintenanceOrder.create({
                data: {
                  code: maintCode,
                  rentalUnitId: alloc.rentalUnitId,
                  serviceKind: inp.maintenanceKind,
                  status: 'OPEN',
                  priority: 'HIGH',
                  description:
                    inp.maintenanceDescription ||
                    inp.returnNotes ||
                    `Avaria identificada na devolução de ${order.code}`,
                  startDate: actualReturnDate,
                  costCents: inp.repairCostCents ?? 0,
                  rentalOrderId: order.id,
                  createdByUserId: actor.userId,
                  createdByName: actor.name,
                },
              });
              createdMaintIds.push(maint.id);
            }

            const dmgAmount = (inp.repairCostCents ?? 0) + (inp.cleaningFeeCents ?? 0);
            if (dmgAmount > 0) {
              const ch = await tx.rentalCharge.create({
                data: {
                  rentalOrderId: order.id,
                  rentalUnitId: alloc.rentalUnitId,
                  chargeType: inp.repairCostCents > 0 ? 'DAMAGE_REPAIR' : 'CLEANING_FEE',
                  description: `Avaria/Limpeza em ${alloc.unitAssetCode} (${alloc.rentalModel.name})`,
                  amountCents: dmgAmount,
                  status: 'PENDING_APPROVAL',
                  notes: inp.returnNotes || null,
                  createdByUserId: actor.userId,
                  createdByName: actor.name,
                },
              });
              createdChargesIds.push(ch.id);
            }

            await tx.rentalUnitEvent.create({
              data: {
                rentalUnitId: alloc.rentalUnitId,
                eventType: 'RETURN_DAMAGED',
                previousStatus: alloc.rentalUnit.status,
                newStatus: unitStatus,
                costCents: dmgAmount,
                notes: inp.returnNotes || `Avaria apontada na conferência de ${order.code}.`,
                actorUserId: actor.userId,
                actorName: actor.name,
              },
            });
          } else {
            // MISSING_ITEM
            await tx.rentalUnit.update({
              where: {id: alloc.rentalUnitId},
              data: {status: 'LOST'},
            });
            const repCost =
              inp.replacementCostCents ?? alloc.rentalModel.replacementValueCents ?? 0;
            if (repCost > 0) {
              const ch = await tx.rentalCharge.create({
                data: {
                  rentalOrderId: order.id,
                  rentalUnitId: alloc.rentalUnitId,
                  chargeType: 'MISSING_REPLACEMENT',
                  description: `Perda / item faltante: ${alloc.unitAssetCode} (${alloc.rentalModel.name})`,
                  amountCents: repCost,
                  status: 'PENDING_APPROVAL',
                  notes: inp.returnNotes || null,
                  createdByUserId: actor.userId,
                  createdByName: actor.name,
                },
              });
              createdChargesIds.push(ch.id);
            }
            await tx.rentalUnitEvent.create({
              data: {
                rentalUnitId: alloc.rentalUnitId,
                eventType: 'RETURN_MISSING',
                previousStatus: alloc.rentalUnit.status,
                newStatus: 'LOST',
                costCents: repCost,
                notes: inp.returnNotes || `Item não devolvido em ${order.code}.`,
                actorUserId: actor.userId,
                actorName: actor.name,
              },
            });
          }
        }

        // Verificar atraso na devolução e lançar multa pendente de aprovação se aplicável
        if (data.autoGenerateLateFee && actualReturnDate > order.returnDate) {
          const lateCalc = calculateLateReturnFeeCents({
            expectedReturnDate: order.returnDate,
            actualReturnDate,
            items: order.items
              .filter((i) => i.itemType === 'RENTAL_MODEL' || i.itemType === 'KIT')
              .map((i) => ({
                name: i.name,
                quantity: i.quantity,
                dailyPriceCents: Math.round(i.unitPriceCents / Math.max(1, i.days)),
                lateFeeDailyCents: i.lateFeeDailyCents,
              })),
          });
          if (lateCalc.lateDays > 0 && lateCalc.suggestedFeeCents > 0) {
            const ch = await tx.rentalCharge.create({
              data: {
                rentalOrderId: order.id,
                chargeType: 'LATE_FEE',
                description: `Atraso de ${lateCalc.lateDays} dia(s) na devolução (prevista ${order.returnDate}, devolvida ${actualReturnDate})`,
                amountCents: lateCalc.suggestedFeeCents,
                status: 'PENDING_APPROVAL',
                createdByUserId: actor.userId,
                createdByName: actor.name,
              },
            });
            createdChargesIds.push(ch.id);
          }
        }

        const overallCondition: RentalReturnCondition = hasMissing
          ? 'MISSING_ITEM'
          : hasDamaged
            ? 'DAMAGED'
            : 'NO_DAMAGE';

        const saved = await tx.rentalOrder.update({
          where: {id: order.id},
          data: {
            status: 'INSPECTED',
            actualReturnAt: order.actualReturnAt ?? new Date(),
            inspectedAt: new Date(),
            returnCondition: overallCondition,
            returnNotes: data.inspectionNotes || order.returnNotes,
          },
          include: {
            items: {orderBy: {sortOrder: 'asc'}},
            allocations: {orderBy: {unitAssetCode: 'asc'}},
            charges: {orderBy: {createdAt: 'asc'}},
            maintenanceOrders: {orderBy: {createdAt: 'desc'}},
            events: {orderBy: {createdAt: 'asc'}},
          },
        });

        await tx.rentalOrderEvent.create({
          data: {
            rentalOrderId: order.id,
            fromStatus: order.status,
            toStatus: 'INSPECTED',
            actionLabel: 'Conferência física de devolução concluída',
            notes: `Resultado: ${overallCondition}. Cobranças geradas: ${createdChargesIds.length}. Manutenções: ${createdMaintIds.length}.`,
            actorUserId: actor.userId,
            actorName: actor.name,
          },
        });

        await writeAuditLog(tx, {
          actorUserId: actor.userId,
          actorName: actor.name,
          actorRole: actor.roleName,
          action: 'RENTAL_RETURN_INSPECTED',
          entityType: 'RentalOrder',
          entityId: order.id,
          summary: `Devolução de ${order.code} conferida (${overallCondition}); ${createdChargesIds.length} cobrança(s) pendente(s) de aprovação.`,
          ipAddress: request.ip,
          requestId: request.id,
        });

        return saved;
      });

      return reply.status(200).send({rentalOrder: result});
    },
  );

  // Lançar cobrança manual de avaria, perda, limpeza ou atraso (aguarda aprovação do responsável)
  app.post('/api/v1/rentals/:id/charges', {preHandler: canOperate}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const parsed = createChargeSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados inválidos para cobrança.',
      });
    }

    const order = await prisma.rentalOrder.findUnique({where: {id}});
    if (!order) {
      throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Locação não encontrada.'});
    }

    const actor = request.authUser!;
    const charge = await prisma.rentalCharge.create({
      data: {
        rentalOrderId: order.id,
        rentalUnitId: parsed.data.rentalUnitId || null,
        chargeType: parsed.data.chargeType,
        description: parsed.data.description,
        amountCents: parsed.data.amountCents,
        status: 'PENDING_APPROVAL',
        notes: parsed.data.notes || null,
        createdByUserId: actor.userId,
        createdByName: actor.name,
      },
    });

    await writeAuditLog(prisma, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'RENTAL_CHARGE_REGISTERED',
      entityType: 'RentalCharge',
      entityId: charge.id,
      summary: `Cobrança "${charge.description}" (${formatBRL(charge.amountCents)}) lançada em ${order.code} aguardando aprovação.`,
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(201).send({charge});
  });

  // Aprovar ou isentar cobrança (abate da caução e gera Contas a Receber do saldo restante)
  app.post(
    '/api/v1/rentals/:id/charges/:chargeId/decide',
    {preHandler: canApproveCharges},
    async (request, reply) => {
      const {id, chargeId} = request.params as {id: string; chargeId: string};
      const parsed = decideChargeSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados inválidos para aprovação de cobrança.',
        });
      }

      const data = parsed.data;
      const actor = request.authUser!;

      const decided = await runSerializedWriteTx(prisma, async (tx) => {
        const charge = await tx.rentalCharge.findFirst({
          where: {id: chargeId, rentalOrderId: id},
          include: {rentalOrder: true},
        });
        if (!charge) {
          throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Cobrança não encontrada.'});
        }
        if (charge.status !== 'PENDING_APPROVAL') {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: 'Esta cobrança já foi decidida anteriormente.',
          });
        }

        const order = charge.rentalOrder;

        if (data.decision === 'WAIVE') {
          const claimedWaive = await tx.rentalCharge.updateMany({
            where: {id: charge.id, rentalOrderId: id, status: 'PENDING_APPROVAL'},
            data: {
              status: 'WAIVED',
              approvedByUserId: actor.userId,
              approvedByName: actor.name,
              approvedAt: new Date(),
              notes: data.notes ?? charge.notes,
            },
          });
          if (claimedWaive.count !== 1) {
            throw new AppError({
              code: ErrorCode.CONFLICT,
              statusCode: 409,
              message: 'Esta cobrança já foi decidida anteriormente.',
            });
          }
          const updatedCharge = await tx.rentalCharge.findUniqueOrThrow({where: {id: charge.id}});

          await tx.rentalOrderEvent.create({
            data: {
              rentalOrderId: order.id,
              fromStatus: order.status,
              toStatus: order.status,
              actionLabel: 'Cobrança isentada pelo responsável',
              notes: `${charge.description} (${formatBRL(charge.amountCents)}) isentada. ${data.notes ?? ''}`,
              actorUserId: actor.userId,
              actorName: actor.name,
            },
          });

          await writeAuditLog(tx, {
            actorUserId: actor.userId,
            actorName: actor.name,
            actorRole: actor.roleName,
            action: 'RENTAL_CHARGE_WAIVED',
            entityType: 'RentalCharge',
            entityId: charge.id,
            summary: `Cobrança "${charge.description}" (${formatBRL(charge.amountCents)}) isentada em ${order.code}.`,
            ipAddress: request.ip,
            requestId: request.id,
          });

          return updatedCharge;
        }

        const effectiveAmount = data.amountCents ?? charge.amountCents;
        const availableDeposit = Math.max(0, order.depositHeldCents - order.depositDeductedCents);
        const deductedFromDeposit = Math.min(effectiveAmount, availableDeposit);
        const receivableBalance = effectiveAmount - deductedFromDeposit;

        const claimedApprove = await tx.rentalCharge.updateMany({
          where: {id: charge.id, rentalOrderId: id, status: 'PENDING_APPROVAL'},
          data: {
            amountCents: effectiveAmount,
            deductedFromDepositCents: deductedFromDeposit,
            receivableBalanceCents: receivableBalance,
            status: receivableBalance > 0 ? 'CHARGED' : 'APPROVED',
            approvedByUserId: actor.userId,
            approvedByName: actor.name,
            approvedAt: new Date(),
            notes: data.notes ?? charge.notes,
          },
        });
        if (claimedApprove.count !== 1) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: 'Esta cobrança já foi decidida anteriormente.',
          });
        }

        let financeEntryId: string | null = null;
        if (receivableBalance > 0) {
          const fin = await createRentalFinanceEntryTx(tx, {
            kind: 'RECEIVABLE',
            origin: 'LOCACAO',
            originRefId: order.id,
            description: `${order.code} · ${charge.description}`,
            customerId: order.customerId,
            totalCents: receivableBalance,
            paidNowCents: data.accountId ? receivableBalance : 0,
            paidPaymentMethod: data.paymentMethod as FinancePaymentMethod,
            balancePaymentMethod: data.paymentMethod as FinancePaymentMethod,
            accountId: data.accountId,
            firstDueDate: data.dueDate || todayIsoDateSP(),
            actorUserId: actor.userId,
            actorName: actor.name,
          });
          financeEntryId = fin.financeEntryId;
        }

        const updatedCharge = financeEntryId
          ? await tx.rentalCharge.update({
              where: {id: charge.id},
              data: {financeEntryId},
            })
          : await tx.rentalCharge.findUniqueOrThrow({where: {id: charge.id}});

        await tx.rentalOrder.update({
          where: {id: order.id},
          data: {
            depositDeductedCents: {increment: deductedFromDeposit},
            extraChargesCents: {increment: effectiveAmount},
            extraFinanceEntryId: financeEntryId ?? order.extraFinanceEntryId,
          },
        });

        await tx.rentalOrderEvent.create({
          data: {
            rentalOrderId: order.id,
            fromStatus: order.status,
            toStatus: order.status,
            actionLabel: 'Cobrança aprovada',
            notes: `${charge.description}: ${formatBRL(effectiveAmount)} (abatido caução: ${formatBRL(deductedFromDeposit)} | a cobrar: ${formatBRL(receivableBalance)}).`,
            actorUserId: actor.userId,
            actorName: actor.name,
          },
        });

        await writeAuditLog(tx, {
          actorUserId: actor.userId,
          actorName: actor.name,
          actorRole: actor.roleName,
          action: 'RENTAL_CHARGE_APPROVED',
          entityType: 'RentalCharge',
          entityId: charge.id,
          summary: `Cobrança aprovada em ${order.code}: ${formatBRL(effectiveAmount)} (caução abatida: ${formatBRL(deductedFromDeposit)}, financeiro: ${formatBRL(receivableBalance)}).`,
          ipAddress: request.ip,
          requestId: request.id,
        });

        return updatedCharge;
      });

      return reply.status(200).send({charge: decided});
    },
  );

  // Encerrar locação após conferência e decisão de cobranças, liberando saldo restante da caução
  app.post('/api/v1/rentals/:id/close', {preHandler: canOperate}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const parsed = closeRentalSchema.safeParse(request.body ?? {});
    const notes = parsed.success ? parsed.data.notes : null;
    const actor = request.authUser!;

    const closed = await runSerializedWriteTx(prisma, async (tx) => {
      const order = await tx.rentalOrder.findUnique({
        where: {id},
        include: {charges: true},
      });
      if (!order) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Locação não encontrada.'});
      }
      if (order.status !== 'INSPECTED') {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'A locação só pode ser encerrada após a conferência física de devolução.',
        });
      }

      const pendingApprovals = order.charges.filter((c) => c.status === 'PENDING_APPROVAL');
      if (pendingApprovals.length > 0) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: `Existem ${pendingApprovals.length} cobrança(s) pendente(s) de aprovação/isenção antes do encerramento.`,
        });
      }

      const depositReturned = Math.max(0, order.depositHeldCents - order.depositDeductedCents);
      const claimedClose = await tx.rentalOrder.updateMany({
        where: {id: order.id, status: 'INSPECTED'},
        data: {
          status: 'CLOSED',
          closedAt: new Date(),
          depositReturnedCents: depositReturned,
        },
      });
      if (claimedClose.count !== 1) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Esta locação já foi encerrada.',
        });
      }
      const saved = await tx.rentalOrder.findUniqueOrThrow({
        where: {id: order.id},
        include: {
          items: {orderBy: {sortOrder: 'asc'}},
          allocations: {orderBy: {unitAssetCode: 'asc'}},
          charges: {orderBy: {createdAt: 'asc'}},
          events: {orderBy: {createdAt: 'asc'}},
        },
      });

      await tx.rentalOrderEvent.create({
        data: {
          rentalOrderId: order.id,
          fromStatus: order.status,
          toStatus: 'CLOSED',
          actionLabel: 'Locação encerrada',
          notes:
            `Caução devolvida ao cliente: ${formatBRL(depositReturned)}.` +
            (notes ? ` ${notes}` : ''),
          actorUserId: actor.userId,
          actorName: actor.name,
        },
      });

      await writeAuditLog(tx, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'RENTAL_CLOSED',
        entityType: 'RentalOrder',
        entityId: order.id,
        summary: `Locação ${order.code} encerrada. Caução devolvida: ${formatBRL(depositReturned)}.`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return saved;
    });

    return reply.status(200).send({rentalOrder: closed});
  });

  // Cancelar reserva ainda não retirada (libera unidades e estorna produtos reservados)
  app.post('/api/v1/rentals/:id/cancel', {preHandler: canOperate}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const parsed = cancelRentalSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Informe o motivo do cancelamento.',
      });
    }

    const actor = request.authUser!;
    const cancelled = await runSerializedWriteTx(prisma, async (tx) => {
      const order = await tx.rentalOrder.findUnique({
        where: {id},
        include: {items: true, allocations: true},
      });
      if (!order) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Locação não encontrada.'});
      }
      if (!['RESERVED', 'SEPARATED'].includes(order.status)) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Apenas reservas ainda não retiradas podem ser canceladas.',
        });
      }

      const claimedCancel = await tx.rentalOrder.updateMany({
        where: {id: order.id, status: {in: ['RESERVED', 'SEPARATED']}},
        data: {
          status: 'CANCELLED',
          cancelledAt: new Date(),
          cancellationReason: parsed.data.reason,
        },
      });
      if (claimedCancel.count !== 1) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Esta reserva já foi cancelada ou retirada simultaneamente.',
        });
      }

      await tx.rentalUnitAllocation.updateMany({
        where: {rentalOrderId: order.id},
        data: {status: 'RELEASED'},
      });

      // Estornar produtos de venda reservados atomicamente
      for (const it of order.items) {
        if (it.itemType === 'PRODUCT' && it.productId) {
          const prod = await tx.product.findUnique({where: {id: it.productId}, select: {id: true, costCents: true}});
          if (prod) {
            const updatedProd = await tx.product.update({
              where: {id: prod.id},
              data: {currentStockQty: {increment: it.quantity}, lastMovedAt: new Date()},
              select: {currentStockQty: true},
            });
            await tx.stockMovement.create({
              data: {
                itemScope: 'PRODUCT',
                productId: prod.id,
                movementType: 'RETURN_IN',
                quantityDelta: it.quantity,
                balanceAfter: updatedProd.currentStockQty,
                unitCostCents: prod.costCents,
                reason: `Cancelamento da reserva ${order.code}`,
                documentRef: order.code,
                originType: 'RENTAL_ORDER',
                originId: order.id,
                actorUserId: actor.userId,
                actorName: actor.name,
              },
            });
          }
        } else if (it.itemType === 'KIT' && it.kitId) {
          const kitItems = await tx.kitItem.findMany({
            where: {kitId: it.kitId, componentType: 'PRODUCT'},
          });
          for (const ki of kitItems) {
            if (!ki.productId) continue;
            const qtyIn = ki.quantity * it.quantity;
            const prod = await tx.product.findUnique({where: {id: ki.productId}, select: {id: true, costCents: true}});
            if (!prod) continue;
            const updatedProd = await tx.product.update({
              where: {id: prod.id},
              data: {currentStockQty: {increment: qtyIn}, lastMovedAt: new Date()},
              select: {currentStockQty: true},
            });
            await tx.stockMovement.create({
              data: {
                itemScope: 'PRODUCT',
                productId: prod.id,
                movementType: 'RETURN_IN',
                quantityDelta: qtyIn,
                balanceAfter: updatedProd.currentStockQty,
                unitCostCents: prod.costCents,
                reason: `Cancelamento da reserva (kit) ${order.code}`,
                documentRef: order.code,
                originType: 'RENTAL_ORDER',
                originId: order.id,
                actorUserId: actor.userId,
                actorName: actor.name,
              },
            });
          }
        }
      }

      const saved = await tx.rentalOrder.findUniqueOrThrow({
        where: {id: order.id},
        include: {
          items: {orderBy: {sortOrder: 'asc'}},
          allocations: {orderBy: {unitAssetCode: 'asc'}},
          events: {orderBy: {createdAt: 'asc'}},
        },
      });

      await tx.rentalOrderEvent.create({
        data: {
          rentalOrderId: order.id,
          fromStatus: order.status,
          toStatus: 'CANCELLED',
          actionLabel: 'Reserva cancelada',
          notes: parsed.data.reason,
          actorUserId: actor.userId,
          actorName: actor.name,
        },
      });

      await writeAuditLog(tx, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'RENTAL_CANCELLED',
        entityType: 'RentalOrder',
        entityId: order.id,
        summary: `Reserva ${order.code} cancelada: ${parsed.data.reason}`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return saved;
    });

    return reply.status(200).send({rentalOrder: cancelled});
  });
}
