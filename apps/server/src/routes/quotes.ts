import type {Prisma, PrismaClient} from '@prisma/client';
import type {FastifyInstance} from 'fastify';
import {
  AppError,
  buildWhatsAppQuoteUrl,
  calculateRentalPeriodDays,
  calculateRentalPeriodUnitPriceCents,
  ErrorCode,
  evaluateCustomOrderDelay,
  formatBRL,
  generateQuotePdfBytes,
  parseIsoDateParts,
  QUOTE_KIND_LABELS,
  QUOTE_STATUS_META,
  RENTAL_DELIVERY_MODE_LABELS,
  shiftIsoDateDays,
  SYSTEM_CONSTANTS,
  todayIsoDateSP,
  type QuoteKind,
  type QuoteStatus,
  type RentalDeliveryMode,
} from '@zinc/shared';
import {z} from 'zod';
import {writeAuditLog} from '../security/audit.js';
import {runSerializedWriteTx} from '../security/tx-lock.js';
import {allocateNextSequenceCode, requireAnyPermission} from './catalog-helpers.js';
import {
  checkAvailabilityAndResolveUnits,
  decodePngForPdf,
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

const quoteItemInputSchema = z.object({
  itemType: z.enum(['RENTAL_MODEL', 'KIT', 'PRODUCT', 'SERVICE']),
  rentalModelId: z.string().trim().optional().nullable(),
  kitId: z.string().trim().optional().nullable(),
  productId: z.string().trim().optional().nullable(),
  productVariantId: z.string().trim().optional().nullable(),
  serviceId: z.string().trim().optional().nullable(),
  quantity: z.number().int().min(1).max(500).default(1),
  unitPriceCents: z.number().int().min(0).max(100_000_000).optional(),
  discountCents: z.number().int().min(0).max(100_000_000).default(0),
  depositCents: z.number().int().min(0).max(100_000_000).optional(),
  notes: z.string().trim().max(400).optional().nullable(),
});

const quotePayloadSchema = z.object({
  kind: z.enum(['RENTAL', 'SALE', 'MIXED']).default('RENTAL'),
  customerId: z.string().trim().optional().nullable(),
  customerName: z.string().trim().min(2, 'Informe o nome do cliente.').max(140),
  customerPhone: z.string().trim().max(40).optional().nullable(),
  customerEmail: z.string().trim().max(120).optional().nullable(),
  sellerEmployeeId: z.string().trim().optional().nullable(),
  eventDate: isoDateSchema.optional().nullable().or(z.literal('').transform(() => null)),
  pickupDate: isoDateSchema,
  pickupTime: timeHHmmSchema.default('09:00'),
  returnDate: isoDateSchema,
  returnTime: timeHHmmSchema.default('18:00'),
  deliveryMode: z.enum(['PICKUP_STORE', 'DELIVERY_MOUNT', 'DELIVERY_ONLY']).default('PICKUP_STORE'),
  deliveryAddress: z.string().trim().max(300).optional().nullable(),
  eventTheme: z.string().trim().max(120).optional().nullable(),
  provisionalHoldEnabled: z.boolean().default(false),
  validUntil: isoDateSchema.optional(),
  discountCents: z.number().int().min(0).max(100_000_000).default(0),
  discountReason: z.string().trim().max(240).optional().nullable(),
  serviceFeeCents: z.number().int().min(0).max(100_000_000).default(0),
  suggestedSignalCents: z.number().int().min(0).max(100_000_000).optional(),
  paymentTerms: z.string().trim().max(240).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
  items: z
    .array(quoteItemInputSchema)
    .min(1, 'Inclua ao menos um item no orçamento.')
    .max(SYSTEM_CONSTANTS.MAX_ITEMS_ARRAY),
});

const updateQuoteStatusSchema = z.object({
  status: z.enum(['DRAFT', 'SENT', 'APPROVED', 'LOST', 'EXPIRED']),
  sentVia: z.enum(['WHATSAPP', 'EMAIL', 'PDF', 'PRESENCIAL']).optional().nullable(),
  lostReason: z.string().trim().max(300).optional().nullable(),
});

const convertQuoteSchema = z.object({
  customerId: z.string().trim().optional().nullable(),
  signalPaidCents: z.number().int().min(0).max(100_000_000).default(0),
  signalPaymentMethod: paymentMethodSchema.default('PIX'),
  accountId: z.string().trim().optional().nullable(),
  balancePaymentMethod: paymentMethodSchema.default('PIX'),
  installmentCount: z.number().int().min(1).max(24).default(1),
  firstDueDate: isoDateSchema.optional(),
  depositHeldCents: z.number().int().min(0).max(100_000_000).default(0),
  confirmWithoutSignal: z.boolean().default(false),
  allowRestrictedCustomer: z.boolean().default(false),
  notes: z.string().trim().max(1000).optional().nullable(),
});

const updateRulesSchema = z.object({
  provisionalQuoteHoldHours: z.number().int().min(1).max(720).optional(),
  requireDepositConfirmation: z.boolean().optional(),
  defaultPrepTurnoverHours: z.number().int().min(0).max(720).optional(),
});

const availabilityCheckSchema = z.object({
  pickupDate: isoDateSchema,
  pickupTime: timeHHmmSchema.optional().default('09:00'),
  returnDate: isoDateSchema,
  returnTime: timeHHmmSchema.optional().default('18:00'),
  excludeRentalOrderId: z.string().trim().optional().nullable(),
  excludeQuoteId: z.string().trim().optional().nullable(),
  items: z
    .array(
      z.object({
        itemType: z.enum(['RENTAL_MODEL', 'KIT', 'PRODUCT', 'SERVICE']),
        rentalModelId: z.string().trim().optional().nullable(),
        kitId: z.string().trim().optional().nullable(),
        productId: z.string().trim().optional().nullable(),
        serviceId: z.string().trim().optional().nullable(),
        quantity: z.number().int().min(1).max(500).default(1),
        preferredUnitIds: z.array(z.string()).optional(),
      }),
    )
    .min(1)
    .max(SYSTEM_CONSTANTS.MAX_ITEMS_ARRAY),
});

interface ResolvedQuoteItemData {
  itemType: 'RENTAL_MODEL' | 'KIT' | 'PRODUCT' | 'SERVICE';
  rentalModelId: string | null;
  kitId: string | null;
  productId: string | null;
  productVariantId: string | null;
  serviceId: string | null;
  code: string;
  name: string;
  quantity: number;
  days: number;
  unitPriceCents: number;
  discountCents: number;
  totalCents: number;
  depositCents: number;
  photoDataUrl: string | null;
  notes: string | null;
  sortOrder: number;
}

async function resolveQuoteItems(
  db: PrismaClient | Prisma.TransactionClient,
  pickupDate: string,
  returnDate: string,
  rawItems: z.infer<typeof quoteItemInputSchema>[],
): Promise<{
  resolvedItems: ResolvedQuoteItemData[];
  subtotalCents: number;
  depositCents: number;
  hasPriceReduction: boolean;
}> {
  const days = calculateRentalPeriodDays(pickupDate, returnDate);
  const resolvedItems: ResolvedQuoteItemData[] = [];
  let subtotalCents = 0;
  let depositCents = 0;
  let hasPriceReduction = false;

  for (let i = 0; i < rawItems.length; i++) {
    const raw = rawItems[i]!;
    const qty = Math.max(1, raw.quantity);

    if (raw.itemType === 'RENTAL_MODEL') {
      if (!raw.rentalModelId) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Selecione o modelo do acervo de locação para o item.',
        });
      }
      const model = await db.rentalModel.findUnique({
        where: {id: raw.rentalModelId},
        include: {photos: {orderBy: {sortOrder: 'asc'}, take: 1}},
      });
      if (!model || !model.active) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Modelo de locação não encontrado ou inativo.',
        });
      }
      const autoPricing = calculateRentalPeriodUnitPriceCents({
        dailyPriceCents: model.dailyPriceCents,
        weekendPriceCents: model.weekendPriceCents,
        weekPriceCents: model.weekPriceCents,
        pickupDate,
        returnDate,
      });
      if (raw.unitPriceCents !== undefined && raw.unitPriceCents < autoPricing.unitPriceCents) {
        hasPriceReduction = true;
      }
      const unitPriceCents = raw.unitPriceCents ?? autoPricing.unitPriceCents;
      const lineGross = unitPriceCents * qty;
      const lineDiscount = Math.min(lineGross, raw.discountCents);
      const totalCents = lineGross - lineDiscount;
      const lineDeposit = (raw.depositCents ?? model.depositCents) * qty;

      resolvedItems.push({
        itemType: 'RENTAL_MODEL',
        rentalModelId: model.id,
        kitId: null,
        productId: null,
        productVariantId: null,
        serviceId: null,
        code: model.code,
        name: model.name,
        quantity: qty,
        days,
        unitPriceCents,
        discountCents: lineDiscount,
        totalCents,
        depositCents: lineDeposit,
        photoDataUrl: model.photos[0]?.dataUrl ?? null,
        notes: raw.notes ?? null,
        sortOrder: i,
      });
      subtotalCents += totalCents;
      depositCents += lineDeposit;
    } else if (raw.itemType === 'KIT') {
      if (!raw.kitId) {
        throw new AppError({code: ErrorCode.VALIDATION_ERROR, message: 'Selecione o kit.'});
      }
      const kit = await db.kit.findUnique({
        where: {id: raw.kitId},
        include: {photos: {orderBy: {sortOrder: 'asc'}, take: 1}},
      });
      if (!kit || !kit.active) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Kit não encontrado ou inativo.'});
      }
      const basePrice = kit.promoPriceCents > 0 ? kit.promoPriceCents : kit.regularTotalCents;
      if (raw.unitPriceCents !== undefined && raw.unitPriceCents < basePrice) {
        hasPriceReduction = true;
      }
      const unitPriceCents = raw.unitPriceCents ?? basePrice;
      const lineGross = unitPriceCents * qty;
      const lineDiscount = Math.min(lineGross, raw.discountCents);
      const totalCents = lineGross - lineDiscount;
      const lineDeposit = (raw.depositCents ?? kit.depositCents) * qty;

      resolvedItems.push({
        itemType: 'KIT',
        rentalModelId: null,
        kitId: kit.id,
        productId: null,
        productVariantId: null,
        serviceId: null,
        code: kit.code,
        name: kit.name,
        quantity: qty,
        days,
        unitPriceCents,
        discountCents: lineDiscount,
        totalCents,
        depositCents: lineDeposit,
        photoDataUrl: kit.photos[0]?.dataUrl ?? null,
        notes: raw.notes ?? null,
        sortOrder: i,
      });
      subtotalCents += totalCents;
      depositCents += lineDeposit;
    } else if (raw.itemType === 'PRODUCT') {
      if (!raw.productId) {
        throw new AppError({code: ErrorCode.VALIDATION_ERROR, message: 'Selecione o produto.'});
      }
      const prod = await db.product.findUnique({
        where: {id: raw.productId},
        include: {photos: {orderBy: {sortOrder: 'asc'}, take: 1}},
      });
      if (!prod || !prod.active) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Produto não encontrado ou inativo.'});
      }
      const basePrice = prod.promoPriceCents ?? prod.salePriceCents;
      if (raw.unitPriceCents !== undefined && raw.unitPriceCents < basePrice) {
        hasPriceReduction = true;
      }
      const unitPriceCents = raw.unitPriceCents ?? basePrice;
      const lineGross = unitPriceCents * qty;
      const lineDiscount = Math.min(lineGross, raw.discountCents);
      const totalCents = lineGross - lineDiscount;

      resolvedItems.push({
        itemType: 'PRODUCT',
        rentalModelId: null,
        kitId: null,
        productId: prod.id,
        productVariantId: raw.productVariantId ?? null,
        serviceId: null,
        code: prod.sku,
        name: prod.name,
        quantity: qty,
        days: 1,
        unitPriceCents,
        discountCents: lineDiscount,
        totalCents,
        depositCents: 0,
        photoDataUrl: prod.photos[0]?.dataUrl ?? null,
        notes: raw.notes ?? null,
        sortOrder: i,
      });
      subtotalCents += totalCents;
    } else {
      if (!raw.serviceId) {
        throw new AppError({code: ErrorCode.VALIDATION_ERROR, message: 'Selecione o serviço.'});
      }
      const svc = await db.decorationService.findUnique({where: {id: raw.serviceId}});
      if (!svc || !svc.active) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Serviço não encontrado ou inativo.'});
      }
      const basePrice = svc.basePriceCents > 0 ? svc.basePriceCents : svc.unitPriceCents;
      if (raw.unitPriceCents !== undefined && raw.unitPriceCents < basePrice) {
        hasPriceReduction = true;
      }
      const unitPriceCents = raw.unitPriceCents ?? basePrice;
      const lineGross = unitPriceCents * qty;
      const lineDiscount = Math.min(lineGross, raw.discountCents);
      const totalCents = lineGross - lineDiscount;

      resolvedItems.push({
        itemType: 'SERVICE',
        rentalModelId: null,
        kitId: null,
        productId: null,
        productVariantId: null,
        serviceId: svc.id,
        code: svc.code,
        name: svc.name,
        quantity: qty,
        days: 1,
        unitPriceCents,
        discountCents: lineDiscount,
        totalCents,
        depositCents: 0,
        photoDataUrl: null,
        notes: raw.notes ?? null,
        sortOrder: i,
      });
      subtotalCents += totalCents;
    }
  }

  return {resolvedItems, subtotalCents, depositCents, hasPriceReduction};
}

function buildQuoteWhatsAppMessage(q: {
  code: string;
  customerName: string;
  pickupDate: string;
  pickupTime: string;
  returnDate: string;
  returnTime: string;
  totalCents: number;
  depositCents: number;
  validUntil: string;
  items: Array<{name: string; quantity: number; totalCents: number}>;
}): string {
  const lines = q.items
    .slice(0, 8)
    .map((it) => `• ${it.quantity}x ${it.name} (${formatBRL(it.totalCents)})`);
  if (q.items.length > 8) {
    lines.push(`• ... e mais ${q.items.length - 8} item(ns)`);
  }
  return [
    `Olá ${q.customerName}! Segue o orçamento ${q.code} da ZiNC Decorações & Festas:`,
    `Retirada/Entrega: ${q.pickupDate} às ${q.pickupTime}`,
    `Devolução: ${q.returnDate} às ${q.returnTime}`,
    ...lines,
    `Total: ${formatBRL(q.totalCents)} | Caução estimada: ${formatBRL(q.depositCents)}`,
    `Validade da proposta: ${q.validUntil}`,
  ].join('\n');
}

function formatQuoteSummary(
  q: Prisma.RentalQuoteGetPayload<{
    include: {items: true};
  }>,
  todayIso: string,
) {
  const isExpired =
    (q.status === 'DRAFT' || q.status === 'SENT') && q.validUntil < todayIso;
  const effectiveStatus: QuoteStatus = isExpired ? 'EXPIRED' : (q.status as QuoteStatus);
  const whatsappUrl = buildWhatsAppQuoteUrl(
    q.customerPhone,
    buildQuoteWhatsAppMessage({
      code: q.code,
      customerName: q.customerName,
      pickupDate: q.pickupDate,
      pickupTime: q.pickupTime,
      returnDate: q.returnDate,
      returnTime: q.returnTime,
      totalCents: q.totalCents,
      depositCents: q.depositCents,
      validUntil: q.validUntil,
      items: q.items,
    }),
  );

  return {
    ...q,
    effectiveStatus,
    holdActive: Boolean(
      q.provisionalHoldEnabled &&
        q.holdExpiresAt &&
        q.holdExpiresAt.getTime() > Date.now() &&
        ['DRAFT', 'SENT', 'APPROVED'].includes(effectiveStatus),
    ),
    holdExpiresAt: q.holdExpiresAt ? q.holdExpiresAt.toISOString() : null,
    sentAt: q.sentAt ? q.sentAt.toISOString() : null,
    approvedAt: q.approvedAt ? q.approvedAt.toISOString() : null,
    createdAt: q.createdAt.toISOString(),
    updatedAt: q.updatedAt.toISOString(),
    whatsappUrl,
  };
}

export function registerQuoteRoutes(app: FastifyInstance, prisma: PrismaClient): void {
  const canView = requireAnyPermission(prisma, ['quotes:view', 'sales:view', 'pos:operate']);
  const canCreate = requireAnyPermission(prisma, ['quotes:create', 'quotes:approve', 'pos:operate']);
  const canConvert = requireAnyPermission(prisma, [
    'quotes:create',
    'quotes:approve',
    'rentals:edit',
    'pos:operate',
  ]);
  const canCheckAvail = requireAnyPermission(prisma, [
    'quotes:view',
    'rentals:view',
    'agenda:view',
    'pos:operate',
  ]);
  const canConfigRules = requireAnyPermission(prisma, ['admin:settings', 'approvals:manage']);

  // Regras configuráveis de reserva/preparo/validade
  app.get('/api/v1/rentals/rules', {preHandler: canCheckAvail}, async (_request, reply) => {
    const rules = await getRentalAvailabilityRules(prisma);
    return reply.status(200).send({rules});
  });

  app.patch('/api/v1/rentals/rules', {preHandler: canConfigRules}, async (request, reply) => {
    const parsed = updateRulesSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Regras de locação inválidas.',
      });
    }
    const actor = request.authUser!;
    const updates: Array<[string, string]> = [];
    if (parsed.data.provisionalQuoteHoldHours !== undefined) {
      updates.push(['rental.provisionalQuoteHoldHours', String(parsed.data.provisionalQuoteHoldHours)]);
    }
    if (parsed.data.requireDepositConfirmation !== undefined) {
      updates.push(['rental.requireDepositConfirmation', String(parsed.data.requireDepositConfirmation)]);
    }
    if (parsed.data.defaultPrepTurnoverHours !== undefined) {
      updates.push(['rental.defaultPrepTurnoverHours', String(parsed.data.defaultPrepTurnoverHours)]);
    }

    for (const [key, value] of updates) {
      await prisma.setting.upsert({
        where: {key},
        update: {value},
        create: {key, value, category: 'rental', isSensitive: false},
      });
    }

    const rules = await getRentalAvailabilityRules(prisma);
    await writeAuditLog(prisma, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'RENTAL_RULES_UPDATED',
      entityType: 'Setting',
      summary: `Regras de reserva e preparo atualizadas (sinal obrigatório: ${rules.requireDepositConfirmation ? 'Sim' : 'Não'}, hold orçamento: ${rules.provisionalQuoteHoldHours}h, preparo padrão: ${rules.defaultPrepTurnoverHours}h).`,
      after: rules,
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(200).send({rules});
  });

  // Verificação em tempo real de disponibilidade por período (modelos, kits, produtos e serviços)
  app.post(
    '/api/v1/rentals/availability/check',
    {preHandler: canCheckAvail},
    async (request, reply) => {
      const parsed = availabilityCheckSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Parâmetros de consulta de disponibilidade inválidos.',
        });
      }
      if (parsed.data.returnDate < parsed.data.pickupDate) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'A data de devolução não pode ser anterior à data de retirada.',
        });
      }

      const result = await checkAvailabilityAndResolveUnits(prisma, parsed.data);
      return reply.status(200).send(result);
    },
  );

  // Busca unificada rápida de catálogo com foto e preços para montagem de orçamento/locação
  app.get('/api/v1/quotes/catalog-search', {preHandler: canCheckAvail}, async (request, reply) => {
    const query = request.query as {q?: string; limit?: string};
    const term = (query.q ?? '').trim();
    const take = Math.min(24, Math.max(4, Number(query.limit ?? 12) || 12));

    const [models, kits, products, services] = await Promise.all([
      prisma.rentalModel.findMany({
        where: {
          active: true,
          ...(term
            ? {
                OR: [
                  {name: {contains: term}},
                  {code: {contains: term}},
                  {theme: {contains: term}},
                  {color: {contains: term}},
                ],
              }
            : {}),
        },
        include: {
          photos: {orderBy: {sortOrder: 'asc'}, take: 1},
          units: {where: {active: true}, select: {id: true, status: true}},
        },
        orderBy: {name: 'asc'},
        take,
      }),
      prisma.kit.findMany({
        where: {
          active: true,
          ...(term ? {OR: [{name: {contains: term}}, {code: {contains: term}}, {theme: {contains: term}}]} : {}),
        },
        include: {photos: {orderBy: {sortOrder: 'asc'}, take: 1}},
        orderBy: {name: 'asc'},
        take,
      }),
      prisma.product.findMany({
        where: {
          active: true,
          ...(term
            ? {
                OR: [
                  {name: {contains: term}},
                  {sku: {contains: term}},
                  {barcodes: {some: {barcode: {contains: term}}}},
                ],
              }
            : {}),
        },
        include: {photos: {orderBy: {sortOrder: 'asc'}, take: 1}},
        orderBy: {name: 'asc'},
        take,
      }),
      prisma.decorationService.findMany({
        where: {
          active: true,
          ...(term ? {OR: [{name: {contains: term}}, {code: {contains: term}}]} : {}),
        },
        orderBy: {name: 'asc'},
        take,
      }),
    ]);

    return reply.status(200).send({
      items: [
        ...models.map((m) => ({
          itemType: 'RENTAL_MODEL' as const,
          id: m.id,
          code: m.code,
          name: m.name,
          subtitle: [m.theme, m.color, `${m.units.length} un. acervo`].filter(Boolean).join(' · '),
          priceCents: m.dailyPriceCents,
          weekendPriceCents: m.weekendPriceCents,
          weekPriceCents: m.weekPriceCents,
          depositCents: m.depositCents,
          photoDataUrl: m.photos[0]?.dataUrl ?? null,
        })),
        ...kits.map((k) => ({
          itemType: 'KIT' as const,
          id: k.id,
          code: k.code,
          name: k.name,
          subtitle: [k.theme, 'Kit Pegue e Monte'].filter(Boolean).join(' · '),
          priceCents: k.promoPriceCents > 0 ? k.promoPriceCents : k.regularTotalCents,
          weekendPriceCents: null,
          weekPriceCents: null,
          depositCents: k.depositCents,
          photoDataUrl: k.photos[0]?.dataUrl ?? null,
        })),
        ...products.map((p) => ({
          itemType: 'PRODUCT' as const,
          id: p.id,
          code: p.sku,
          name: p.name,
          subtitle: `Venda · Saldo ${p.currentStockQty} ${p.unit}`,
          priceCents: p.promoPriceCents ?? p.salePriceCents,
          weekendPriceCents: null,
          weekPriceCents: null,
          depositCents: 0,
          photoDataUrl: p.photos[0]?.dataUrl ?? null,
        })),
        ...services.map((s) => ({
          itemType: 'SERVICE' as const,
          id: s.id,
          code: s.code,
          name: s.name,
          subtitle: `Serviço · ${s.serviceType}`,
          priceCents: s.basePriceCents > 0 ? s.basePriceCents : s.unitPriceCents,
          weekendPriceCents: null,
          weekPriceCents: null,
          depositCents: 0,
          photoDataUrl: null,
        })),
      ],
    });
  });

  // Listagem de orçamentos
  app.get('/api/v1/quotes', {preHandler: canView}, async (request, reply) => {
    const query = request.query as {status?: string; kind?: string; search?: string};
    const todayIso = todayIsoDateSP();
    const search = (query.search ?? '').trim();

    const rows = await prisma.rentalQuote.findMany({
      where: {
        ...(query.status && query.status !== 'ALL' && query.status !== 'EXPIRED'
          ? {status: query.status}
          : {}),
        ...(query.kind && query.kind !== 'ALL' ? {kind: query.kind} : {}),
        ...(search
          ? {
              OR: [
                {code: {contains: search}},
                {customerName: {contains: search}},
                {eventTheme: {contains: search}},
              ],
            }
          : {}),
      },
      include: {items: {orderBy: {sortOrder: 'asc'}}},
      orderBy: {createdAt: 'desc'},
      take: 250,
    });

    const formatted = rows.map((q) => formatQuoteSummary(q, todayIso));
    const filtered =
      query.status === 'EXPIRED'
        ? formatted.filter((q) => q.effectiveStatus === 'EXPIRED')
        : formatted;

    return reply.status(200).send({quotes: filtered});
  });

  // Detalhe de orçamento com checagem atualizada de disponibilidade
  app.get('/api/v1/quotes/:id', {preHandler: canView}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const quote = await prisma.rentalQuote.findUnique({
      where: {id},
      include: {
        items: {orderBy: {sortOrder: 'asc'}},
        customer: {include: {phones: true, emails: true, addresses: true}},
      },
    });
    if (!quote) {
      throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Orçamento não encontrado.'});
    }

    const availability = await checkAvailabilityAndResolveUnits(prisma, {
      pickupDate: quote.pickupDate,
      pickupTime: quote.pickupTime,
      returnDate: quote.returnDate,
      returnTime: quote.returnTime,
      excludeQuoteId: quote.id,
      items: quote.items.map((it) => ({
        itemType: it.itemType as 'RENTAL_MODEL' | 'KIT' | 'PRODUCT' | 'SERVICE',
        rentalModelId: it.rentalModelId,
        kitId: it.kitId,
        productId: it.productId,
        serviceId: it.serviceId,
        quantity: it.quantity,
      })),
    });

    return reply.status(200).send({
      quote: formatQuoteSummary(quote, todayIsoDateSP()),
      customer: quote.customer,
      availability,
    });
  });

  // Criar orçamento (por padrão SEM bloquear estoque, salvo se provisionalHoldEnabled = true)
  app.post('/api/v1/quotes', {preHandler: canCreate}, async (request, reply) => {
    const parsed = quotePayloadSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados inválidos para orçamento.',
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
    if (data.customerId) {
      const c = await prisma.customer.findUnique({where: {id: data.customerId}});
      if (!c || !c.active) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Cliente selecionado não encontrado ou inativo.'});
      }
    }

    const seller = data.sellerEmployeeId
      ? await prisma.employee.findUnique({where: {id: data.sellerEmployeeId}})
      : null;

    const rules = await getRentalAvailabilityRules(prisma);
    const {resolvedItems, subtotalCents, depositCents, hasPriceReduction} = await resolveQuoteItems(
      prisma,
      data.pickupDate,
      data.returnDate,
      data.items,
    );

    const hasAnyItemDiscount = data.items.some((i) => i.discountCents > 0);
    if (
      (data.discountCents > 0 || hasAnyItemDiscount || hasPriceReduction) &&
      !actor.isOwner &&
      !actor.permissionSet.has('pos:discount') &&
      !actor.permissionSet.has('quotes:approve') &&
      !actor.permissionSet.has('approvals:manage')
    ) {
      throw new AppError({
        code: ErrorCode.FORBIDDEN,
        statusCode: 403,
        message: 'Você não possui permissão para conceder descontos ou reduzir preços no orçamento.',
      });
    }

    const effectiveDiscount = Math.min(subtotalCents, data.discountCents);
    const totalCents = Math.max(0, subtotalCents - effectiveDiscount + data.serviceFeeCents);
    const suggestedSignalCents =
      data.suggestedSignalCents !== undefined
        ? Math.min(totalCents, data.suggestedSignalCents)
        : Math.round(totalCents * 0.3);

    const validUntil = data.validUntil || shiftIsoDateDays(todayIsoDateSP(), 7);

    const created = await runSerializedWriteTx(prisma, async (tx) => {
      // Só valida e bloqueia estoque se o atendente ativou explicitamente reserva provisória
      let holdExpiresAt: Date | null = null;
      if (data.provisionalHoldEnabled) {
        const avail = await checkAvailabilityAndResolveUnits(tx, {
          pickupDate: data.pickupDate,
          pickupTime: data.pickupTime,
          returnDate: data.returnDate,
          returnTime: data.returnTime,
          items: resolvedItems.map((it) => ({
            itemType: it.itemType,
            rentalModelId: it.rentalModelId,
            kitId: it.kitId,
            productId: it.productId,
            serviceId: it.serviceId,
            quantity: it.quantity,
          })),
        });
        if (!avail.allAvailable) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message:
              'Não é possível ativar reserva provisória: há conflito de disponibilidade para um ou mais itens no período.',
            details: avail,
          });
        }
        holdExpiresAt = new Date(Date.now() + rules.provisionalQuoteHoldHours * 3_600_000);
      }

      const code = await allocateNextSequenceCode(tx, 'ORCAMENTO', 'ORC-', 6);
      return tx.rentalQuote.create({
        data: {
          code,
          kind: data.kind,
          status: 'DRAFT',
          customerId: data.customerId || null,
          customerName: data.customerName,
          customerPhone: data.customerPhone || null,
          customerEmail: data.customerEmail || null,
          sellerEmployeeId: seller?.id ?? null,
          sellerName: seller?.name ?? actor.name,
          eventDate: data.eventDate ?? null,
          pickupDate: data.pickupDate,
          pickupTime: data.pickupTime,
          returnDate: data.returnDate,
          returnTime: data.returnTime,
          deliveryMode: data.deliveryMode,
          deliveryAddress: data.deliveryAddress || null,
          eventTheme: data.eventTheme || null,
          provisionalHoldEnabled: data.provisionalHoldEnabled,
          holdExpiresAt,
          validUntil,
          subtotalCents,
          discountCents: effectiveDiscount,
          discountReason: data.discountReason || null,
          serviceFeeCents: data.serviceFeeCents,
          totalCents,
          depositCents,
          suggestedSignalCents,
          paymentTerms: data.paymentTerms || null,
          notes: data.notes || null,
          createdByUserId: actor.userId,
          createdByName: actor.name,
          items: {create: resolvedItems},
        },
        include: {items: {orderBy: {sortOrder: 'asc'}}},
      });
    });

    await writeAuditLog(prisma, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'QUOTE_CREATED',
      entityType: 'RentalQuote',
      entityId: created.id,
      summary: `Orçamento ${created.code} criado para ${created.customerName} (${formatBRL(created.totalCents)}, hold provisório: ${created.provisionalHoldEnabled ? 'Sim' : 'Não'}).`,
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(201).send({quote: formatQuoteSummary(created, todayIsoDateSP())});
  });

  // Atualizar orçamento existente (quando ainda não convertido)
  app.put('/api/v1/quotes/:id', {preHandler: canCreate}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const existing = await prisma.rentalQuote.findUnique({where: {id}});
    if (!existing) {
      throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Orçamento não encontrado.'});
    }
    if (existing.status === 'CONVERTED') {
      throw new AppError({
        code: ErrorCode.CONFLICT,
        statusCode: 409,
        message: 'Orçamento já convertido em locação não pode ser editado.',
      });
    }

    const parsed = quotePayloadSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados inválidos para orçamento.',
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
    if (data.customerId) {
      const c = await prisma.customer.findUnique({where: {id: data.customerId}});
      if (!c || !c.active) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Cliente selecionado não encontrado ou inativo.',
        });
      }
    }

    const rules = await getRentalAvailabilityRules(prisma);
    const {resolvedItems, subtotalCents, depositCents, hasPriceReduction} = await resolveQuoteItems(
      prisma,
      data.pickupDate,
      data.returnDate,
      data.items,
    );
    const hasAnyItemDiscount = data.items.some((i) => i.discountCents > 0);
    if (
      (data.discountCents > 0 || hasAnyItemDiscount || hasPriceReduction) &&
      !actor.isOwner &&
      !actor.permissionSet.has('pos:discount') &&
      !actor.permissionSet.has('quotes:approve') &&
      !actor.permissionSet.has('approvals:manage')
    ) {
      throw new AppError({
        code: ErrorCode.FORBIDDEN,
        statusCode: 403,
        message: 'Você não possui permissão para conceder descontos ou reduzir preços no orçamento.',
      });
    }

    const effectiveDiscount = Math.min(subtotalCents, data.discountCents);
    const totalCents = Math.max(0, subtotalCents - effectiveDiscount + data.serviceFeeCents);
    const suggestedSignalCents =
      data.suggestedSignalCents !== undefined
        ? Math.min(totalCents, data.suggestedSignalCents)
        : Math.round(totalCents * 0.3);

    const seller = data.sellerEmployeeId
      ? await prisma.employee.findUnique({where: {id: data.sellerEmployeeId}})
      : null;

    const updated = await runSerializedWriteTx(prisma, async (tx) => {
      let holdExpiresAt: Date | null = null;
      if (data.provisionalHoldEnabled) {
        const avail = await checkAvailabilityAndResolveUnits(tx, {
          pickupDate: data.pickupDate,
          pickupTime: data.pickupTime,
          returnDate: data.returnDate,
          returnTime: data.returnTime,
          excludeQuoteId: id,
          items: resolvedItems.map((it) => ({
            itemType: it.itemType,
            rentalModelId: it.rentalModelId,
            kitId: it.kitId,
            productId: it.productId,
            serviceId: it.serviceId,
            quantity: it.quantity,
          })),
        });
        if (!avail.allAvailable) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: 'Há conflito de disponibilidade para ativar reserva provisória neste período.',
            details: avail,
          });
        }
        holdExpiresAt = new Date(Date.now() + rules.provisionalQuoteHoldHours * 3_600_000);
      }

      const claimedEdit = await tx.rentalQuote.updateMany({
        where: {id, status: {not: 'CONVERTED'}},
        data: {
          kind: data.kind,
          customerId: data.customerId || null,
          customerName: data.customerName,
          customerPhone: data.customerPhone || null,
          customerEmail: data.customerEmail || null,
          sellerEmployeeId: seller?.id ?? existing.sellerEmployeeId,
          sellerName: seller?.name ?? existing.sellerName,
          eventDate: data.eventDate ?? null,
          pickupDate: data.pickupDate,
          pickupTime: data.pickupTime,
          returnDate: data.returnDate,
          returnTime: data.returnTime,
          deliveryMode: data.deliveryMode,
          deliveryAddress: data.deliveryAddress || null,
          eventTheme: data.eventTheme || null,
          provisionalHoldEnabled: data.provisionalHoldEnabled,
          holdExpiresAt,
          validUntil: data.validUntil || existing.validUntil,
          subtotalCents,
          discountCents: effectiveDiscount,
          discountReason: data.discountReason || null,
          serviceFeeCents: data.serviceFeeCents,
          totalCents,
          depositCents,
          suggestedSignalCents,
          paymentTerms: data.paymentTerms || null,
          notes: data.notes || null,
        },
      });
      if (claimedEdit.count !== 1) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Orçamento já convertido em locação não pode ser editado.',
        });
      }
      await tx.rentalQuoteItem.deleteMany({where: {quoteId: id}});
      await tx.rentalQuoteItem.createMany({
        data: resolvedItems.map((it) => ({quoteId: id, ...it})),
      });
      return tx.rentalQuote.findUniqueOrThrow({
        where: {id},
        include: {items: {orderBy: {sortOrder: 'asc'}}},
      });
    });

    await writeAuditLog(prisma, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'QUOTE_UPDATED',
      entityType: 'RentalQuote',
      entityId: updated.id,
      summary: `Orçamento ${updated.code} atualizado (${formatBRL(updated.totalCents)}).`,
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(200).send({quote: formatQuoteSummary(updated, todayIsoDateSP())});
  });

  // Alterar status do orçamento (Enviado, Aprovado, Perdido, Vencido)
  app.post('/api/v1/quotes/:id/status', {preHandler: canCreate}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const parsed = updateQuoteStatusSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Status inválido para orçamento.',
      });
    }

    const existing = await prisma.rentalQuote.findUnique({where: {id}});
    if (!existing) {
      throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Orçamento não encontrado.'});
    }
    if (existing.status === 'CONVERTED') {
      throw new AppError({
        code: ErrorCode.CONFLICT,
        statusCode: 409,
        message: 'Orçamento já convertido não pode mudar de status.',
      });
    }

    const actor = request.authUser!;
    if (
      parsed.data.status === 'APPROVED' &&
      !actor.isOwner &&
      !actor.permissionSet.has('quotes:approve') &&
      !actor.permissionSet.has('approvals:manage')
    ) {
      throw new AppError({
        code: ErrorCode.FORBIDDEN,
        statusCode: 403,
        message: 'Sem permissão para aprovar orçamentos.',
      });
    }
    const releaseHold = parsed.data.status === 'LOST' || parsed.data.status === 'EXPIRED';

    const updated = await prisma.$transaction(async (tx) => {
      const claimed = await tx.rentalQuote.updateMany({
        where: {id, status: {not: 'CONVERTED'}},
        data: {
          status: parsed.data.status,
          sentVia: parsed.data.sentVia ?? existing.sentVia,
          sentAt: parsed.data.status === 'SENT' ? new Date() : existing.sentAt,
          approvedAt: parsed.data.status === 'APPROVED' ? new Date() : existing.approvedAt,
          lostReason: parsed.data.lostReason ?? existing.lostReason,
          ...(releaseHold ? {provisionalHoldEnabled: false, holdExpiresAt: null} : {}),
        },
      });
      if (claimed.count !== 1) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Orçamento já convertido não pode mudar de status.',
        });
      }
      return tx.rentalQuote.findUniqueOrThrow({
        where: {id},
        include: {items: {orderBy: {sortOrder: 'asc'}}},
      });
    });

    await writeAuditLog(prisma, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'QUOTE_STATUS_CHANGED',
      entityType: 'RentalQuote',
      entityId: updated.id,
      summary: `Status do orçamento ${updated.code} alterado de ${existing.status} para ${updated.status}.`,
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(200).send({quote: formatQuoteSummary(updated, todayIsoDateSP())});
  });

  // Gerar PDF 100% offline com logotipo da ZiNC e fotos das peças
  app.get('/api/v1/quotes/:id/pdf', {preHandler: canView}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const [quote, company] = await Promise.all([
      prisma.rentalQuote.findUnique({
        where: {id},
        include: {
          items: {
            orderBy: {sortOrder: 'asc'},
            include: {
              rentalModel: {include: {photos: {orderBy: {sortOrder: 'asc'}, take: 1}}},
              kit: {include: {photos: {orderBy: {sortOrder: 'asc'}, take: 1}}},
              product: {include: {photos: {orderBy: {sortOrder: 'asc'}, take: 1}}},
            },
          },
        },
      }),
      prisma.company.findUnique({where: {id: 'zinc-loja-unica'}}),
    ]);

    if (!quote) {
      throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Orçamento não encontrado.'});
    }

    const companyAddress = [
      company?.street,
      company?.number,
      company?.neighborhood,
      company?.city && company?.state ? `${company.city}/${company.state}` : company?.city,
    ]
      .filter(Boolean)
      .join(', ');

    const effectiveStatus: QuoteStatus =
      (quote.status === 'DRAFT' || quote.status === 'SENT') && quote.validUntil < todayIsoDateSP()
        ? 'EXPIRED'
        : (quote.status as QuoteStatus);

    const typeLabels: Record<string, string> = {
      RENTAL_MODEL: 'Locacao',
      KIT: 'Kit',
      PRODUCT: 'Venda',
      SERVICE: 'Servico',
    };

    const pdfBytes = generateQuotePdfBytes({
      companyName: company?.tradeName ?? 'ZiNC Decoracoes & Festas',
      companyLegalName: company?.legalName,
      companyCnpj: company?.cnpj,
      companyPhone: company?.whatsapp || company?.phone,
      companyAddress: companyAddress || null,
      companyLogoDataUrl: company?.logoDataUrl,
      quoteCode: quote.code,
      kindLabel: QUOTE_KIND_LABELS[(quote.kind as QuoteKind) ?? 'RENTAL'] ?? 'Locacao',
      statusLabel: QUOTE_STATUS_META[effectiveStatus]?.label ?? quote.status,
      customerName: quote.customerName,
      customerPhone: quote.customerPhone,
      customerEmail: quote.customerEmail,
      eventDate: quote.eventDate,
      pickupDate: quote.pickupDate,
      pickupTime: quote.pickupTime,
      returnDate: quote.returnDate,
      returnTime: quote.returnTime,
      deliveryModeLabel:
        RENTAL_DELIVERY_MODE_LABELS[(quote.deliveryMode as RentalDeliveryMode) ?? 'PICKUP_STORE'] ??
        quote.deliveryMode,
      deliveryAddress: quote.deliveryAddress,
      eventTheme: quote.eventTheme,
      validUntil: quote.validUntil,
      provisionalHoldNote: quote.provisionalHoldEnabled
        ? 'Reserva provisoria ativa dentro do prazo de validade.'
        : 'Orcamento sem bloqueio de estoque ate confirmacao.',
      subtotalCents: quote.subtotalCents,
      discountCents: quote.discountCents,
      serviceFeeCents: quote.serviceFeeCents,
      totalCents: quote.totalCents,
      depositCents: quote.depositCents,
      suggestedSignalCents: quote.suggestedSignalCents,
      paymentTerms: quote.paymentTerms,
      notes: quote.notes,
      sellerName: quote.sellerName,
      decodePng: decodePngForPdf,
      items: quote.items.map((it) => ({
        code: it.code,
        name: it.name,
        typeLabel: typeLabels[it.itemType] ?? it.itemType,
        quantity: it.quantity,
        days: it.days,
        unitPriceCents: it.unitPriceCents,
        discountCents: it.discountCents,
        totalCents: it.totalCents,
        photoDataUrl:
          it.photoDataUrl ||
          it.rentalModel?.photos[0]?.dataUrl ||
          it.kit?.photos[0]?.dataUrl ||
          it.product?.photos[0]?.dataUrl ||
          null,
      })),
    });

    const safeFileName = `orcamento-${quote.code.replace(/[^a-zA-Z0-9_-]/g, '')}.pdf`;
    return reply
      .header('Content-Type', 'application/pdf')
      .header('Content-Disposition', `attachment; filename="${safeFileName}"`)
      .send(Buffer.from(pdfBytes));
  });

  // Converter orçamento em Reserva / Locação confirmada em 1 clique (bloqueando estoque e gerando financeiro)
  app.post(
    '/api/v1/quotes/:id/convert-to-rental',
    {preHandler: canConvert},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const parsed = convertQuoteSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados inválidos para converter orçamento.',
        });
      }

      const data = parsed.data;
      const actor = request.authUser!;

      const quote = await prisma.rentalQuote.findUnique({
        where: {id},
        include: {items: {orderBy: {sortOrder: 'asc'}}},
      });
      if (!quote) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Orçamento não encontrado.'});
      }
      if (quote.status === 'CONVERTED' && quote.convertedRentalId) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Este orçamento já foi convertido em reserva/locação.',
        });
      }
      if (quote.status === 'LOST') {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Não é possível converter um orçamento marcado como perdido.',
        });
      }

      const customerId = data.customerId || quote.customerId;
      if (!customerId) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Vincule um cliente cadastrado antes de converter o orçamento em reserva.',
        });
      }

      const customer = await prisma.customer.findUnique({
        where: {id: customerId},
        include: {phones: {where: {isPrimary: true}, take: 1}},
      });
      if (!customer || !customer.active) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Cliente não encontrado ou inativo.',
        });
      }

      if (
        (customer.status === 'BLOCKED_DEFAULT' || customer.status === 'RESTRICTED_DAMAGE') &&
        !data.allowRestrictedCustomer
      ) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: `O cliente "${customer.name}" possui restrição cadastral (${customer.status}). Solicite confirmação gerencial para continuar.`,
        });
      }
      if (data.allowRestrictedCustomer && !actor.isOwner && !actor.permissionSet.has('approvals:manage')) {
        throw new AppError({
          code: ErrorCode.FORBIDDEN,
          statusCode: 403,
          message: 'Apenas responsável com permissão de aprovação pode liberar cliente com restrição.',
        });
      }

      const rules = await getRentalAvailabilityRules(prisma);
      if (
        rules.requireDepositConfirmation &&
        quote.totalCents > 0 &&
        data.signalPaidCents <= 0 &&
        !data.confirmWithoutSignal
      ) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message:
            'A regra da loja exige registro de pagamento de sinal para confirmar a reserva (ou liberação gerencial sem sinal).',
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
          message: 'Sem permissão para confirmar reserva sem pagamento de sinal.',
        });
      }

      const rentalOrder = await runSerializedWriteTx(prisma, async (tx) => {
        const claimedQuote = await tx.rentalQuote.updateMany({
          where: {id: quote.id, status: {notIn: ['CONVERTED', 'LOST']}},
          data: {
            customerId: customer.id,
            status: 'CONVERTED',
            provisionalHoldEnabled: false,
            holdExpiresAt: null,
          },
        });
        if (claimedQuote.count !== 1) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: 'Este orçamento já foi convertido em reserva/locação ou marcado como perdido.',
          });
        }

        const availability = await checkAvailabilityAndResolveUnits(tx, {
          pickupDate: quote.pickupDate,
          pickupTime: quote.pickupTime,
          returnDate: quote.returnDate,
          returnTime: quote.returnTime,
          excludeQuoteId: quote.id,
          items: quote.items.map((it) => ({
            itemType: it.itemType as 'RENTAL_MODEL' | 'KIT' | 'PRODUCT' | 'SERVICE',
            rentalModelId: it.rentalModelId,
            kitId: it.kitId,
            productId: it.productId,
            serviceId: it.serviceId,
            quantity: it.quantity,
          })),
        });

        if (!availability.allAvailable) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message:
              'Conflito de disponibilidade no período ao converter orçamento em reserva.',
            details: availability,
          });
        }

        const code = await allocateNextSequenceCode(tx, 'LOCACAO', 'LOC-', 6);

        // Carregar valores de reposição e multa diária dos modelos e kits envolvidos
        const modelIds = quote.items
          .map((i) => i.rentalModelId)
          .filter((x): x is string => Boolean(x));
        const models =
          modelIds.length > 0
            ? await tx.rentalModel.findMany({where: {id: {in: modelIds}}})
            : [];
        const modelMap = new Map(models.map((m) => [m.id, m]));

        const created = await tx.rentalOrder.create({
          data: {
            code,
            quoteId: quote.id,
            customerId: customer.id,
            customerName: customer.name,
            customerPhone: quote.customerPhone || customer.phones[0]?.phone || null,
            sellerEmployeeId: quote.sellerEmployeeId,
            sellerName: quote.sellerName ?? actor.name,
            status: 'RESERVED',
            eventDate: quote.eventDate,
            pickupDate: quote.pickupDate,
            pickupTime: quote.pickupTime,
            returnDate: quote.returnDate,
            returnTime: quote.returnTime,
            deliveryMode: quote.deliveryMode,
            deliveryAddress: quote.deliveryAddress,
            eventTheme: quote.eventTheme,
            subtotalCents: quote.subtotalCents,
            discountCents: quote.discountCents,
            serviceFeeCents: quote.serviceFeeCents,
            totalCents: quote.totalCents,
            depositRequiredCents: quote.depositCents,
            depositHeldCents: data.depositHeldCents,
            signalRequiredCents: quote.suggestedSignalCents,
            signalPaidCents: Math.min(quote.totalCents, data.signalPaidCents),
            signalPaymentMethod: data.signalPaidCents > 0 ? data.signalPaymentMethod : null,
            balancePaymentMethod: data.balancePaymentMethod,
            installmentCount: data.installmentCount,
            notes: data.notes || quote.notes,
            createdByUserId: actor.userId,
            createdByName: actor.name,
            items: {
              create: quote.items.map((it) => {
                const mod = it.rentalModelId ? modelMap.get(it.rentalModelId) : undefined;
                return {
                  itemType: it.itemType,
                  rentalModelId: it.rentalModelId,
                  kitId: it.kitId,
                  productId: it.productId,
                  serviceId: it.serviceId,
                  code: it.code,
                  name: it.name,
                  quantity: it.quantity,
                  days: it.days,
                  unitPriceCents: it.unitPriceCents,
                  discountCents: it.discountCents,
                  totalCents: it.totalCents,
                  replacementValueCents: mod?.replacementValueCents ?? 0,
                  lateFeeDailyCents: mod?.lateFeeDailyCents ?? 0,
                  sortOrder: it.sortOrder,
                };
              }),
            },
            allocations: {
              create: availability.resolvedAllocations.map((alloc) => ({
                rentalUnitId: alloc.rentalUnitId,
                rentalModelId: alloc.rentalModelId,
                unitAssetCode: alloc.unitAssetCode,
                status: 'RESERVED',
              })),
            },
            events: {
              create: [
                {
                  fromStatus: null,
                  toStatus: 'RESERVED',
                  actionLabel: `Reserva confirmada a partir do orçamento ${quote.code}`,
                  notes:
                    data.signalPaidCents > 0
                      ? `Sinal recebido: ${formatBRL(data.signalPaidCents)} via ${data.signalPaymentMethod}.`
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

        // Baixar estoque de produtos de venda diretos ou de dentro de kits com atualização atômica
        for (const it of quote.items) {
          if (it.itemType === 'PRODUCT' && it.productId) {
            const prodUpdate = await tx.product.updateMany({
              where: {id: it.productId, currentStockQty: {gte: it.quantity}},
              data: {currentStockQty: {decrement: it.quantity}, lastMovedAt: new Date()},
            });
            if (prodUpdate.count !== 1) {
              throw new AppError({
                code: ErrorCode.CONFLICT,
                statusCode: 409,
                message: `Estoque insuficiente para "${it.name}" ao converter orçamento.`,
              });
            }
            const prod = await tx.product.findUniqueOrThrow({
              where: {id: it.productId},
              select: {currentStockQty: true, costCents: true},
            });
            await tx.stockMovement.create({
              data: {
                itemScope: 'PRODUCT',
                productId: it.productId,
                movementType: 'SALE_OUT',
                quantityDelta: -it.quantity,
                balanceAfter: prod.currentStockQty,
                unitCostCents: prod.costCents,
                reason: `Reserva ${created.code} (orçamento ${quote.code})`,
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
                  message: `Estoque insuficiente de componente do kit "${it.name}" ao converter orçamento.`,
                });
              }
              const prod = await tx.product.findUniqueOrThrow({
                where: {id: ki.productId},
                select: {currentStockQty: true, costCents: true},
              });
              await tx.stockMovement.create({
                data: {
                  itemScope: 'PRODUCT',
                  productId: ki.productId,
                  movementType: 'SALE_OUT',
                  quantityDelta: -qtyOut,
                  balanceAfter: prod.currentStockQty,
                  unitCostCents: prod.costCents,
                  reason: `Kit da reserva ${created.code}`,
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

        // Gerar Contas a Receber no Financeiro com eventual quitação do sinal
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
          await tx.rentalOrder.update({
            where: {id: created.id},
            data: {financeEntryId},
          });
        }

        await tx.rentalQuote.update({
          where: {id: quote.id},
          data: {
            convertedRentalId: created.id,
          },
        });

        await writeAuditLog(tx, {
          actorUserId: actor.userId,
          actorName: actor.name,
          actorRole: actor.roleName,
          action: 'QUOTE_CONVERTED_TO_RENTAL',
          entityType: 'RentalOrder',
          entityId: created.id,
          summary: `Orçamento ${quote.code} convertido na reserva/locação ${created.code} (${created.allocations.length} unidade(s) alocada(s)).`,
          ipAddress: request.ip,
          requestId: request.id,
        });

        return {
          ...created,
          financeEntryId,
        };
      });

      return reply.status(201).send({rentalOrder});
    },
  );

  // Central Comercial Unificada (Orçamentos + Reservas + Locações + slot de Encomendas)
  app.get('/api/v1/commercial/central', {preHandler: canView}, async (request, reply) => {
    const query = request.query as {search?: string; filter?: string};
    const search = (query.search ?? '').trim();
    const todayIso = todayIsoDateSP();

    const [quotes, rentals, customOrders] = await Promise.all([
      prisma.rentalQuote.findMany({
        where: search
          ? {
              OR: [
                {code: {contains: search}},
                {customerName: {contains: search}},
                {eventTheme: {contains: search}},
              ],
            }
          : undefined,
        include: {items: {orderBy: {sortOrder: 'asc'}}},
        orderBy: {createdAt: 'desc'},
        take: 150,
      }),
      prisma.rentalOrder.findMany({
        where: search
          ? {
              OR: [
                {code: {contains: search}},
                {customerName: {contains: search}},
                {eventTheme: {contains: search}},
              ],
            }
          : undefined,
        include: {
          items: {orderBy: {sortOrder: 'asc'}},
          allocations: true,
        },
        orderBy: {createdAt: 'desc'},
        take: 150,
      }),
      prisma.customOrder.findMany({
        where: {
          stage: {not: 'CANCELLED'},
          ...(search
            ? {
                OR: [
                  {code: {contains: search}},
                  {title: {contains: search}},
                  {customerName: {contains: search}},
                  {theme: {contains: search}},
                ],
              }
            : {}),
        },
        orderBy: [{dueDate: 'asc'}, {createdAt: 'desc'}],
        take: 150,
      }),
    ]);

    const formattedQuotes = quotes.map((q) => formatQuoteSummary(q, todayIso));
    const openQuotes = formattedQuotes.filter((q) =>
      ['DRAFT', 'SENT', 'APPROVED'].includes(q.effectiveStatus),
    );
    const activeRentals = rentals.filter((r) => !['CLOSED', 'CANCELLED'].includes(r.status));
    const overdueRentals = rentals.filter(
      (r) =>
        ['PICKED_UP', 'IN_RENTAL', 'RETURNED'].includes(r.status) && r.returnDate < todayIso,
    );

    const formattedCustomOrders = customOrders.map((co) => ({
      ...co,
      delay: evaluateCustomOrderDelay({
        stage: co.stage,
        dueDate: co.dueDate,
        dueTime: co.dueTime,
        referenceDateIso: todayIso,
      }),
      startedAt: co.startedAt?.toISOString() ?? null,
      readyAt: co.readyAt?.toISOString() ?? null,
      deliveredAt: co.deliveredAt?.toISOString() ?? null,
      closedAt: co.closedAt?.toISOString() ?? null,
      cancelledAt: co.cancelledAt?.toISOString() ?? null,
      createdAt: co.createdAt.toISOString(),
      updatedAt: co.updatedAt.toISOString(),
    }));
    const activeCustomOrders = formattedCustomOrders.filter(
      (co) => !['CLOSED', 'CANCELLED'].includes(co.stage),
    );

    return reply.status(200).send({
      kpis: {
        openQuotesCount: openQuotes.length,
        approvedQuotesCount: formattedQuotes.filter((q) => q.effectiveStatus === 'APPROVED').length,
        reservedRentalsCount: rentals.filter((r) =>
          ['RESERVED', 'SEPARATED'].includes(r.status),
        ).length,
        inRentalCount: rentals.filter((r) => ['PICKED_UP', 'IN_RENTAL'].includes(r.status)).length,
        overdueReturnsCount: overdueRentals.length,
        openQuotesTotalCents: openQuotes.reduce((acc, q) => acc + q.totalCents, 0),
        activeRentalsTotalCents: activeRentals.reduce((acc, r) => acc + r.totalCents, 0),
        activeCustomOrdersCount: activeCustomOrders.length,
        overdueCustomOrdersCount: formattedCustomOrders.filter((co) => co.delay.isOverdue).length,
        activeCustomOrdersTotalCents: activeCustomOrders.reduce((acc, co) => acc + co.totalCents, 0),
      },
      quotes: formattedQuotes,
      rentals: rentals.map((r) => ({
        ...r,
        isOverdue:
          ['PICKED_UP', 'IN_RENTAL', 'RETURNED'].includes(r.status) && r.returnDate < todayIso,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      })),
      customOrders: formattedCustomOrders,
    });
  });
}
