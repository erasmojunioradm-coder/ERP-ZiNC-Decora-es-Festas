import type {Prisma, PrismaClient} from '@prisma/client';
import type {FastifyInstance} from 'fastify';
import {
  AppError,
  applyPercentAdjustmentCents,
  ErrorCode,
  generateLabelsPdfBytes,
  getEffectiveProductPriceCents,
  SYSTEM_CONSTANTS,
  type DistanceRule,
  type LabelPrintItem,
} from '@zinc/shared';
import {z} from 'zod';
import {writeAuditLog} from '../security/audit.js';
import {
  allocateNextSequenceCode,
  appendPriceHistoryEntry,
  isSafeRasterPhotoDataUrl,
  requireAnyPermission,
} from './catalog-helpers.js';

const photoInputSchema = z.object({
  caption: z.string().trim().max(120).optional().nullable(),
  dataUrl: z.string().refine((v) => isSafeRasterPhotoDataUrl(v), {
    message: 'Foto inválida ou muito grande. Envie PNG, JPEG ou WebP comprimido.',
  }),
});

const distanceRuleSchema = z.object({
  label: z.string().trim().min(1).max(80),
  maxKm: z.number().min(0).max(10_000).optional(),
  priceCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS),
});

const servicePayloadSchema = z.object({
  code: z.string().trim().max(60).optional().nullable(),
  name: z.string().trim().min(2, 'Informe o nome do serviço.').max(140),
  description: z.string().trim().max(2000).optional().nullable(),
  categoryId: z.string().trim().optional().nullable(),
  serviceType: z.enum(['MONTAGEM', 'DESMONTAGEM', 'FRETE', 'CONSULTORIA', 'OUTRO']).default('MONTAGEM'),
  pricingMode: z.enum(['FIXED', 'HOURLY', 'DISTANCE']).default('FIXED'),
  basePriceCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).default(0),
  unitPriceCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).default(0),
  estimatedMinutes: z.number().int().min(15).max(1440).default(60),
  requiredStaffCount: z.number().int().min(1).max(20).default(1),
  distanceRules: z.array(distanceRuleSchema).max(40).optional().default([]),
  notes: z.string().trim().max(2000).optional().nullable(),
});

const kitItemInputSchema = z.object({
  componentType: z.enum(['RENTAL_MODEL', 'PRODUCT', 'SERVICE']),
  rentalModelId: z.string().trim().optional().nullable(),
  productId: z.string().trim().optional().nullable(),
  productVariantId: z.string().trim().optional().nullable(),
  serviceId: z.string().trim().optional().nullable(),
  quantity: z.number().int().min(1).max(999).default(1),
  unitPriceCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).optional().nullable(),
});

const kitPayloadSchema = z.object({
  code: z.string().trim().max(60).optional().nullable(),
  name: z.string().trim().min(2, 'Informe o nome do kit.').max(140),
  description: z.string().trim().max(2000).optional().nullable(),
  theme: z.string().trim().max(80).optional().nullable(),
  color: z.string().trim().max(60).optional().nullable(),
  characterOrPrint: z.string().trim().max(80).optional().nullable(),
  kitMode: z.enum(['PEGUE_E_MONTE', 'COMPLETO']).default('PEGUE_E_MONTE'),
  promoPriceCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).default(0),
  depositCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).default(0),
  notes: z.string().trim().max(2000).optional().nullable(),
  items: z.array(kitItemInputSchema).min(1, 'Adicione pelo menos 1 item ao kit.').max(80),
  photos: z.array(photoInputSchema).max(8, 'Máximo de 8 fotos por kit.').optional().default([]),
});

const bulkAdjustSchema = z.object({
  itemType: z.enum(['PRODUCT', 'RENTAL_MODEL', 'SERVICE']),
  ids: z.array(z.string().trim().min(1)).min(1, 'Selecione pelo menos um item.').max(200),
  percentDeltaBps: z
    .number()
    .int()
    .min(-9000, 'Redução máxima de 90%.')
    .max(50_000, 'Aumento máximo de 500%.')
    .refine((v) => v !== 0, 'Informe um percentual diferente de zero.'),
  reason: z.string().trim().max(200).optional().nullable(),
});

const labelPrintPayloadSchema = z.object({
  kind: z.enum(['PRODUCT_SHELF', 'RENTAL_ASSET']),
  productIds: z.array(z.string().trim().min(1)).max(120).optional().default([]),
  rentalUnitIds: z.array(z.string().trim().min(1)).max(120).optional().default([]),
  copiesPerItem: z.number().int().min(1).max(21).optional().default(1),
});

const KIT_INCLUDE = {
  photos: {orderBy: {sortOrder: 'asc' as const}},
  items: {
    orderBy: {sortOrder: 'asc' as const},
    include: {
      rentalModel: {
        select: {
          id: true,
          code: true,
          name: true,
          dailyPriceCents: true,
          theme: true,
          color: true,
          units: {where: {active: true}, select: {id: true, status: true, assetCode: true}},
        },
      },
      product: {
        select: {
          id: true,
          sku: true,
          name: true,
          salePriceCents: true,
          promoPriceCents: true,
          promoStartAt: true,
          promoEndAt: true,
          currentStockQty: true,
        },
      },
      service: {
        select: {
          id: true,
          code: true,
          name: true,
          serviceType: true,
          pricingMode: true,
          basePriceCents: true,
        },
      },
    },
  },
} satisfies Prisma.KitInclude;

type KitFull = Prisma.KitGetPayload<{include: typeof KIT_INCLUDE}>;

function parseDistanceRules(jsonStr: string): DistanceRule[] {
  try {
    const parsed = JSON.parse(jsonStr);
    return Array.isArray(parsed) ? (parsed as DistanceRule[]) : [];
  } catch {
    return [];
  }
}

function serializeService(s: Prisma.DecorationServiceGetPayload<{include: {category: true}}>) {
  return {
    id: s.id,
    code: s.code,
    name: s.name,
    description: s.description,
    categoryId: s.categoryId,
    category: s.category,
    serviceType: s.serviceType,
    pricingMode: s.pricingMode,
    basePriceCents: s.basePriceCents,
    unitPriceCents: s.unitPriceCents,
    estimatedMinutes: s.estimatedMinutes,
    requiredStaffCount: s.requiredStaffCount,
    distanceRules: parseDistanceRules(s.distanceRulesJson),
    notes: s.notes,
    active: s.active,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
  };
}

function serializeKit(k: KitFull) {
  let canAssembleNow = true;
  const items = k.items.map((item) => {
    let componentName = 'Item';
    let componentCode = '';
    let availableQty = 0;

    if (item.componentType === 'RENTAL_MODEL' && item.rentalModel) {
      componentName = item.rentalModel.name;
      componentCode = item.rentalModel.code;
      availableQty = item.rentalModel.units.filter((u) => u.status === 'AVAILABLE').length;
      if (availableQty < item.quantity) canAssembleNow = false;
    } else if (item.componentType === 'PRODUCT' && item.product) {
      componentName = item.product.name;
      componentCode = item.product.sku;
      availableQty = item.product.currentStockQty;
      if (availableQty < item.quantity) canAssembleNow = false;
    } else if (item.componentType === 'SERVICE' && item.service) {
      componentName = item.service.name;
      componentCode = item.service.code;
      availableQty = 999;
    }

    return {
      id: item.id,
      componentType: item.componentType,
      rentalModelId: item.rentalModelId,
      productId: item.productId,
      productVariantId: item.productVariantId,
      serviceId: item.serviceId,
      quantity: item.quantity,
      unitPriceCents: item.unitPriceCents,
      lineTotalCents: item.unitPriceCents * item.quantity,
      componentName,
      componentCode,
      availableQty,
    };
  });

  return {
    id: k.id,
    code: k.code,
    name: k.name,
    description: k.description,
    theme: k.theme,
    color: k.color,
    characterOrPrint: k.characterOrPrint,
    kitMode: k.kitMode,
    regularTotalCents: k.regularTotalCents,
    promoPriceCents: k.promoPriceCents,
    savingsCents: Math.max(0, k.regularTotalCents - k.promoPriceCents),
    depositCents: k.depositCents,
    notes: k.notes,
    active: k.active,
    canAssembleNow,
    createdAt: k.createdAt.toISOString(),
    updatedAt: k.updatedAt.toISOString(),
    items,
    photos: k.photos.map((ph) => ({
      id: ph.id,
      sortOrder: ph.sortOrder,
      caption: ph.caption,
      dataUrl: ph.dataUrl,
    })),
  };
}

export function registerCatalogKitsAndServicesRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
): void {
  // =========================================================================
  // SERVIÇOS DA LOJA (Montagem, Desmontagem, Frete, Consultoria)
  // =========================================================================
  app.get(
    '/api/v1/catalog/services',
    {preHandler: requireAnyPermission(prisma, ['catalog:view', 'rentals:catalog'])},
    async (request, reply) => {
      const q = request.query as {search?: string; serviceType?: string; includeInactive?: string};
      const where: Prisma.DecorationServiceWhereInput = {};
      if (q.includeInactive !== 'true') where.active = true;
      if (q.serviceType && q.serviceType !== 'ALL') where.serviceType = q.serviceType;
      if (q.search && q.search.trim()) {
        const term = q.search.trim();
        where.OR = [
          {name: {contains: term}},
          {code: {contains: term}},
          {description: {contains: term}},
        ];
      }

      const rows = await prisma.decorationService.findMany({
        where,
        include: {category: true},
        orderBy: [{serviceType: 'asc'}, {name: 'asc'}],
        take: 500,
      });

      return reply.status(200).send({
        items: rows.map(serializeService),
        total: rows.length,
      });
    },
  );

  app.post(
    '/api/v1/catalog/services',
    {preHandler: requireAnyPermission(prisma, ['catalog:edit'])},
    async (request, reply) => {
      const parsed = servicePayloadSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados de serviço inválidos.',
          statusCode: 400,
        });
      }

      const data = parsed.data;
      const actor = request.authUser;
      const created = await prisma.$transaction(async (tx) => {
        const code = data.code?.trim()
          ? data.code.trim().toUpperCase()
          : await allocateNextSequenceCode(tx, 'SERVICO', 'SRV-', 4);

        const dup = await tx.decorationService.findUnique({where: {code}});
        if (dup) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            message: `Já existe um serviço cadastrado com o código ${code}.`,
            statusCode: 409,
          });
        }

        const service = await tx.decorationService.create({
          data: {
            code,
            name: data.name,
            description: data.description || null,
            categoryId: data.categoryId || null,
            serviceType: data.serviceType,
            pricingMode: data.pricingMode,
            basePriceCents: data.basePriceCents,
            unitPriceCents: data.unitPriceCents,
            estimatedMinutes: data.estimatedMinutes,
            requiredStaffCount: data.requiredStaffCount,
            distanceRulesJson: JSON.stringify(data.distanceRules),
            notes: data.notes || null,
            active: true,
          },
          include: {category: true},
        });

        await appendPriceHistoryEntry(tx, {
          itemType: 'SERVICE',
          itemId: service.id,
          itemCode: service.code,
          itemName: service.name,
          previousPriceCents: 0,
          newPriceCents: service.basePriceCents,
          reason: 'Cadastro inicial do serviço',
          actorUserId: actor?.userId,
          actorName: actor?.name,
        });

        return service;
      });

      await writeAuditLog(prisma, {
        actorUserId: actor?.userId,
        actorName: actor?.name,
        actorRole: actor?.roleName,
        action: 'SERVICE_CREATED',
        entityType: 'SERVICE',
        entityId: created.id,
        summary: `Serviço criado: ${created.code} — ${created.name}`,
        after: {id: created.id, code: created.code, basePriceCents: created.basePriceCents},
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(201).send({service: serializeService(created)});
    },
  );

  app.put(
    '/api/v1/catalog/services/:id',
    {preHandler: requireAnyPermission(prisma, ['catalog:edit'])},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const before = await prisma.decorationService.findUnique({where: {id}});
      if (!before) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Serviço não encontrado.',
          statusCode: 404,
        });
      }

      const parsed = servicePayloadSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados inválidos.',
          statusCode: 400,
        });
      }

      const data = parsed.data;
      const code = (data.code?.trim() || before.code).toUpperCase();
      const actor = request.authUser;

      const updated = await prisma.$transaction(async (tx) => {
        if (code !== before.code) {
          const dup = await tx.decorationService.findUnique({where: {code}});
          if (dup && dup.id !== id) {
            throw new AppError({
              code: ErrorCode.CONFLICT,
              message: `O código ${code} já está em uso.`,
              statusCode: 409,
            });
          }
        }

        const saved = await tx.decorationService.update({
          where: {id},
          data: {
            code,
            name: data.name,
            description: data.description || null,
            categoryId: data.categoryId || null,
            serviceType: data.serviceType,
            pricingMode: data.pricingMode,
            basePriceCents: data.basePriceCents,
            unitPriceCents: data.unitPriceCents,
            estimatedMinutes: data.estimatedMinutes,
            requiredStaffCount: data.requiredStaffCount,
            distanceRulesJson: JSON.stringify(data.distanceRules),
            notes: data.notes || null,
          },
          include: {category: true},
        });

        await appendPriceHistoryEntry(tx, {
          itemType: 'SERVICE',
          itemId: saved.id,
          itemCode: saved.code,
          itemName: saved.name,
          previousPriceCents: before.basePriceCents,
          newPriceCents: saved.basePriceCents,
          reason: 'Edição do serviço',
          actorUserId: actor?.userId,
          actorName: actor?.name,
        });

        return saved;
      });

      await writeAuditLog(prisma, {
        actorUserId: actor?.userId,
        actorName: actor?.name,
        actorRole: actor?.roleName,
        action: 'SERVICE_UPDATED',
        entityType: 'SERVICE',
        entityId: id,
        summary: `Serviço atualizado: ${updated.code} — ${updated.name}`,
        before: {basePriceCents: before.basePriceCents},
        after: {basePriceCents: updated.basePriceCents},
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(200).send({service: serializeService(updated)});
    },
  );

  app.post(
    '/api/v1/catalog/services/:id/duplicate',
    {preHandler: requireAnyPermission(prisma, ['catalog:edit'])},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const source = await prisma.decorationService.findUnique({where: {id}});
      if (!source) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Serviço não encontrado.',
          statusCode: 404,
        });
      }

      const duplicated = await prisma.$transaction(async (tx) => {
        const newCode = await allocateNextSequenceCode(tx, 'SERVICO', 'SRV-', 4);
        return tx.decorationService.create({
          data: {
            code: newCode,
            name: `${source.name} (Cópia)`,
            description: source.description,
            categoryId: source.categoryId,
            serviceType: source.serviceType,
            pricingMode: source.pricingMode,
            basePriceCents: source.basePriceCents,
            unitPriceCents: source.unitPriceCents,
            estimatedMinutes: source.estimatedMinutes,
            requiredStaffCount: source.requiredStaffCount,
            distanceRulesJson: source.distanceRulesJson,
            notes: source.notes,
            active: true,
          },
          include: {category: true},
        });
      });

      const actor = request.authUser;
      await writeAuditLog(prisma, {
        actorUserId: actor?.userId,
        actorName: actor?.name,
        actorRole: actor?.roleName,
        action: 'SERVICE_DUPLICATED',
        entityType: 'SERVICE',
        entityId: duplicated.id,
        summary: `Serviço duplicado a partir de ${source.code}: ${duplicated.code} — ${duplicated.name}`,
        after: {sourceId: source.id, newCode: duplicated.code},
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(201).send({service: serializeService(duplicated)});
    },
  );

  app.delete(
    '/api/v1/catalog/services/:id',
    {preHandler: requireAnyPermission(prisma, ['catalog:edit'])},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const before = await prisma.decorationService.findUnique({where: {id}});
      if (!before) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Serviço não encontrado.',
          statusCode: 404,
        });
      }
      const updated = await prisma.decorationService.update({where: {id}, data: {active: false}});

      await writeAuditLog(prisma, {
        actorUserId: request.authUser?.userId,
        actorName: request.authUser?.name,
        actorRole: request.authUser?.roleName,
        action: 'SERVICE_DEACTIVATED',
        entityType: 'SERVICE',
        entityId: id,
        summary: `Serviço inativado: ${before.code} — ${before.name}`,
        before,
        after: updated,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(200).send({ok: true});
    },
  );

  // =========================================================================
  // KITS E PACOTES (Pegue e Monte / Completo)
  // =========================================================================
  async function resolveKitItemsAndRegularTotal(
    tx: Prisma.TransactionClient,
    rawItems: z.infer<typeof kitItemInputSchema>[],
  ) {
    let regularTotalCents = 0;
    const prepared: Array<{
      componentType: string;
      rentalModelId: string | null;
      productId: string | null;
      productVariantId: string | null;
      serviceId: string | null;
      quantity: number;
      unitPriceCents: number;
      sortOrder: number;
    }> = [];

    for (let idx = 0; idx < rawItems.length; idx++) {
      const row = rawItems[idx]!;
      let resolvedUnitPrice = typeof row.unitPriceCents === 'number' ? row.unitPriceCents : 0;

      if (row.componentType === 'RENTAL_MODEL') {
        if (!row.rentalModelId) {
          throw new AppError({
            code: ErrorCode.VALIDATION_ERROR,
            message: 'Selecione a peça de locação do componente do kit.',
            statusCode: 400,
          });
        }
        const model = await tx.rentalModel.findUnique({where: {id: row.rentalModelId}});
        if (!model) {
          throw new AppError({
            code: ErrorCode.NOT_FOUND,
            message: 'Peça de locação vinculada ao kit não encontrada.',
            statusCode: 404,
          });
        }
        if (typeof row.unitPriceCents !== 'number') {
          resolvedUnitPrice = model.dailyPriceCents;
        }
      } else if (row.componentType === 'PRODUCT') {
        if (!row.productId) {
          throw new AppError({
            code: ErrorCode.VALIDATION_ERROR,
            message: 'Selecione o produto de venda do componente do kit.',
            statusCode: 400,
          });
        }
        const prod = await tx.product.findUnique({where: {id: row.productId}});
        if (!prod) {
          throw new AppError({
            code: ErrorCode.NOT_FOUND,
            message: 'Produto vinculado ao kit não encontrado.',
            statusCode: 404,
          });
        }
        if (typeof row.unitPriceCents !== 'number') {
          resolvedUnitPrice = getEffectiveProductPriceCents(prod).effectivePriceCents;
        }
      } else if (row.componentType === 'SERVICE') {
        if (!row.serviceId) {
          throw new AppError({
            code: ErrorCode.VALIDATION_ERROR,
            message: 'Selecione o serviço vinculado ao kit.',
            statusCode: 400,
          });
        }
        const srv = await tx.decorationService.findUnique({where: {id: row.serviceId}});
        if (!srv) {
          throw new AppError({
            code: ErrorCode.NOT_FOUND,
            message: 'Serviço vinculado ao kit não encontrado.',
            statusCode: 404,
          });
        }
        if (typeof row.unitPriceCents !== 'number') {
          resolvedUnitPrice = srv.basePriceCents;
        }
      }

      regularTotalCents += resolvedUnitPrice * row.quantity;
      prepared.push({
        componentType: row.componentType,
        rentalModelId: row.componentType === 'RENTAL_MODEL' ? row.rentalModelId ?? null : null,
        productId: row.componentType === 'PRODUCT' ? row.productId ?? null : null,
        productVariantId: row.componentType === 'PRODUCT' ? row.productVariantId ?? null : null,
        serviceId: row.componentType === 'SERVICE' ? row.serviceId ?? null : null,
        quantity: row.quantity,
        unitPriceCents: resolvedUnitPrice,
        sortOrder: idx,
      });
    }

    return {regularTotalCents, prepared};
  }

  app.get(
    '/api/v1/catalog/kits',
    {preHandler: requireAnyPermission(prisma, ['catalog:view', 'rentals:catalog'])},
    async (request, reply) => {
      const q = request.query as {search?: string; kitMode?: string; includeInactive?: string};
      const where: Prisma.KitWhereInput = {};
      if (q.includeInactive !== 'true') where.active = true;
      if (q.kitMode && ['PEGUE_E_MONTE', 'COMPLETO'].includes(q.kitMode)) where.kitMode = q.kitMode;
      if (q.search && q.search.trim()) {
        const term = q.search.trim();
        where.OR = [
          {name: {contains: term}},
          {code: {contains: term}},
          {theme: {contains: term}},
          {color: {contains: term}},
          {characterOrPrint: {contains: term}},
        ];
      }

      const rows = await prisma.kit.findMany({
        where,
        include: KIT_INCLUDE,
        orderBy: [{updatedAt: 'desc'}, {name: 'asc'}],
        take: 300,
      });

      return reply.status(200).send({
        items: rows.map(serializeKit),
        total: rows.length,
      });
    },
  );

  app.post(
    '/api/v1/catalog/kits',
    {preHandler: requireAnyPermission(prisma, ['catalog:edit'])},
    async (request, reply) => {
      const parsed = kitPayloadSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados do kit inválidos.',
          statusCode: 400,
        });
      }

      const data = parsed.data;
      const actor = request.authUser;

      const created = await prisma.$transaction(async (tx) => {
        const code = data.code?.trim()
          ? data.code.trim().toUpperCase()
          : await allocateNextSequenceCode(tx, 'KIT', 'KIT-', 4);

        const dup = await tx.kit.findUnique({where: {code}});
        if (dup) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            message: `Já existe um kit cadastrado com o código ${code}.`,
            statusCode: 409,
          });
        }

        const {regularTotalCents, prepared} = await resolveKitItemsAndRegularTotal(tx, data.items);
        const promoPriceCents = data.promoPriceCents > 0 ? data.promoPriceCents : regularTotalCents;

        const kit = await tx.kit.create({
          data: {
            code,
            name: data.name,
            description: data.description || null,
            theme: data.theme || null,
            color: data.color || null,
            characterOrPrint: data.characterOrPrint || null,
            kitMode: data.kitMode,
            regularTotalCents,
            promoPriceCents,
            depositCents: data.depositCents,
            notes: data.notes || null,
            active: true,
            items: {create: prepared},
            photos: {
              create: data.photos.map((ph, idx) => ({
                sortOrder: idx,
                caption: ph.caption || null,
                dataUrl: ph.dataUrl,
              })),
            },
          },
          include: KIT_INCLUDE,
        });

        await appendPriceHistoryEntry(tx, {
          itemType: 'KIT',
          itemId: kit.id,
          itemCode: kit.code,
          itemName: kit.name,
          previousPriceCents: 0,
          newPriceCents: kit.promoPriceCents,
          reason: 'Cadastro inicial do kit',
          actorUserId: actor?.userId,
          actorName: actor?.name,
        });

        return kit;
      });

      await writeAuditLog(prisma, {
        actorUserId: actor?.userId,
        actorName: actor?.name,
        actorRole: actor?.roleName,
        action: 'KIT_CREATED',
        entityType: 'KIT',
        entityId: created.id,
        summary: `Kit criado: ${created.code} — ${created.name}`,
        after: {id: created.id, code: created.code, promoPriceCents: created.promoPriceCents},
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(201).send({kit: serializeKit(created)});
    },
  );

  app.put(
    '/api/v1/catalog/kits/:id',
    {preHandler: requireAnyPermission(prisma, ['catalog:edit'])},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const before = await prisma.kit.findUnique({where: {id}, include: KIT_INCLUDE});
      if (!before) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Kit não encontrado.',
          statusCode: 404,
        });
      }

      const parsed = kitPayloadSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados do kit inválidos.',
          statusCode: 400,
        });
      }

      const data = parsed.data;
      const code = (data.code?.trim() || before.code).toUpperCase();
      const actor = request.authUser;

      const updated = await prisma.$transaction(async (tx) => {
        if (code !== before.code) {
          const dup = await tx.kit.findUnique({where: {code}});
          if (dup && dup.id !== id) {
            throw new AppError({
              code: ErrorCode.CONFLICT,
              message: `O código ${code} já está em uso.`,
              statusCode: 409,
            });
          }
        }

        const {regularTotalCents, prepared} = await resolveKitItemsAndRegularTotal(tx, data.items);
        const promoPriceCents = data.promoPriceCents > 0 ? data.promoPriceCents : regularTotalCents;

        await tx.kitItem.deleteMany({where: {kitId: id}});
        await tx.catalogPhoto.deleteMany({where: {kitId: id}});

        const saved = await tx.kit.update({
          where: {id},
          data: {
            code,
            name: data.name,
            description: data.description || null,
            theme: data.theme || null,
            color: data.color || null,
            characterOrPrint: data.characterOrPrint || null,
            kitMode: data.kitMode,
            regularTotalCents,
            promoPriceCents,
            depositCents: data.depositCents,
            notes: data.notes || null,
            items: {create: prepared},
            photos: {
              create: data.photos.map((ph, idx) => ({
                sortOrder: idx,
                caption: ph.caption || null,
                dataUrl: ph.dataUrl,
              })),
            },
          },
          include: KIT_INCLUDE,
        });

        await appendPriceHistoryEntry(tx, {
          itemType: 'KIT',
          itemId: saved.id,
          itemCode: saved.code,
          itemName: saved.name,
          previousPriceCents: before.promoPriceCents,
          newPriceCents: saved.promoPriceCents,
          reason: 'Edição do kit',
          actorUserId: actor?.userId,
          actorName: actor?.name,
        });

        return saved;
      });

      await writeAuditLog(prisma, {
        actorUserId: actor?.userId,
        actorName: actor?.name,
        actorRole: actor?.roleName,
        action: 'KIT_UPDATED',
        entityType: 'KIT',
        entityId: id,
        summary: `Kit atualizado: ${updated.code} — ${updated.name}`,
        before: {promoPriceCents: before.promoPriceCents},
        after: {promoPriceCents: updated.promoPriceCents},
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(200).send({kit: serializeKit(updated)});
    },
  );

  app.post(
    '/api/v1/catalog/kits/:id/duplicate',
    {preHandler: requireAnyPermission(prisma, ['catalog:edit'])},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const source = await prisma.kit.findUnique({where: {id}, include: KIT_INCLUDE});
      if (!source) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Kit não encontrado.',
          statusCode: 404,
        });
      }

      const duplicated = await prisma.$transaction(async (tx) => {
        const newCode = await allocateNextSequenceCode(tx, 'KIT', 'KIT-', 4);
        return tx.kit.create({
          data: {
            code: newCode,
            name: `${source.name} (Cópia)`,
            description: source.description,
            theme: source.theme,
            color: source.color,
            characterOrPrint: source.characterOrPrint,
            kitMode: source.kitMode,
            regularTotalCents: source.regularTotalCents,
            promoPriceCents: source.promoPriceCents,
            depositCents: source.depositCents,
            notes: source.notes,
            active: true,
            items: {
              create: source.items.map((it, idx) => ({
                componentType: it.componentType,
                rentalModelId: it.rentalModelId,
                productId: it.productId,
                productVariantId: it.productVariantId,
                serviceId: it.serviceId,
                quantity: it.quantity,
                unitPriceCents: it.unitPriceCents,
                sortOrder: idx,
              })),
            },
            photos: {
              create: source.photos.map((ph, idx) => ({
                sortOrder: idx,
                caption: ph.caption,
                dataUrl: ph.dataUrl,
              })),
            },
          },
          include: KIT_INCLUDE,
        });
      });

      const actor = request.authUser;
      await writeAuditLog(prisma, {
        actorUserId: actor?.userId,
        actorName: actor?.name,
        actorRole: actor?.roleName,
        action: 'KIT_DUPLICATED',
        entityType: 'KIT',
        entityId: duplicated.id,
        summary: `Kit duplicado a partir de ${source.code}: ${duplicated.code} — ${duplicated.name}`,
        after: {sourceId: source.id, newCode: duplicated.code},
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(201).send({kit: serializeKit(duplicated)});
    },
  );

  app.delete(
    '/api/v1/catalog/kits/:id',
    {preHandler: requireAnyPermission(prisma, ['catalog:edit'])},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const before = await prisma.kit.findUnique({where: {id}});
      if (!before) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Kit não encontrado.',
          statusCode: 404,
        });
      }
      const updated = await prisma.kit.update({where: {id}, data: {active: false}});

      await writeAuditLog(prisma, {
        actorUserId: request.authUser?.userId,
        actorName: request.authUser?.name,
        actorRole: request.authUser?.roleName,
        action: 'KIT_DEACTIVATED',
        entityType: 'KIT',
        entityId: id,
        summary: `Kit inativado: ${before.code} — ${before.name}`,
        before,
        after: updated,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(200).send({ok: true});
    },
  );

  // Verificação de disponibilidade do kit para uma data de evento
  app.get(
    '/api/v1/catalog/kits/:id/availability',
    {preHandler: requireAnyPermission(prisma, ['catalog:view', 'rentals:catalog', 'rentals:view'])},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const q = request.query as {date?: string};
      const checkDate = q.date?.trim() || new Date().toISOString().slice(0, 10);

      const kit = await prisma.kit.findUnique({
        where: {id},
        include: KIT_INCLUDE,
      });
      if (!kit) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Kit não encontrado.',
          statusCode: 404,
        });
      }

      const checks = kit.items.map((item) => {
        if (item.componentType === 'RENTAL_MODEL' && item.rentalModel) {
          const availableUnits = item.rentalModel.units.filter((u) => u.status === 'AVAILABLE');
          const totalUnits = item.rentalModel.units.length;
          const ok = availableUnits.length >= item.quantity;
          return {
            componentType: 'RENTAL_MODEL',
            code: item.rentalModel.code,
            name: item.rentalModel.name,
            requiredQty: item.quantity,
            availableQty: availableUnits.length,
            totalQty: totalUnits,
            available: ok,
            reason: ok
              ? `${availableUnits.length} unidade(s) livre(s) no acervo (${availableUnits
                  .slice(0, 3)
                  .map((u) => u.assetCode)
                  .join(', ')}).`
              : `Precisa de ${item.quantity} unidade(s), mas há apenas ${availableUnits.length} disponível(is) (${totalUnits} no total).`,
          };
        }

        if (item.componentType === 'PRODUCT' && item.product) {
          const ok = item.product.currentStockQty >= item.quantity;
          return {
            componentType: 'PRODUCT',
            code: item.product.sku,
            name: item.product.name,
            requiredQty: item.quantity,
            availableQty: item.product.currentStockQty,
            totalQty: item.product.currentStockQty,
            available: ok,
            reason: ok
              ? `Saldo em estoque: ${item.product.currentStockQty} unidade(s).`
              : `Estoque insuficiente: precisa de ${item.quantity}, saldo atual ${item.product.currentStockQty}.`,
          };
        }

        return {
          componentType: 'SERVICE',
          code: item.service?.code ?? 'SRV',
          name: item.service?.name ?? 'Serviço',
          requiredQty: item.quantity,
          availableQty: item.quantity,
          totalQty: item.quantity,
          available: true,
          reason: 'Serviço disponível mediante escala de equipe.',
        };
      });

      const allAvailable = checks.every((c) => c.available);

      return reply.status(200).send({
        kitId: kit.id,
        kitName: kit.name,
        checkedDate: checkDate,
        allAvailable,
        blockers: checks.filter((c) => !c.available),
        components: checks,
      });
    },
  );

  // =========================================================================
  // CATÁLOGO VISUAL PARA ATENDIMENTO (Consulta rápida sem bloquear estoque)
  // =========================================================================
  app.get(
    '/api/v1/catalog/visual',
    {preHandler: requireAnyPermission(prisma, ['catalog:view', 'rentals:catalog', 'sales:view'])},
    async (request, reply) => {
      const q = request.query as {
        group?: string;
        search?: string;
        theme?: string;
        color?: string;
        character?: string;
      };
      const group = (q.group ?? 'ALL').toUpperCase();
      const term = q.search?.trim().toLowerCase() ?? '';
      const themeFilter = q.theme?.trim().toLowerCase() ?? '';
      const colorFilter = q.color?.trim().toLowerCase() ?? '';
      const characterFilter = q.character?.trim().toLowerCase() ?? '';

      const matchesFilters = (fields: {
        name: string;
        code: string;
        theme?: string | null;
        color?: string | null;
        character?: string | null;
        category?: string | null;
      }) => {
        if (term) {
          const hay = [
            fields.name,
            fields.code,
            fields.theme ?? '',
            fields.color ?? '',
            fields.character ?? '',
            fields.category ?? '',
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(term)) return false;
        }
        if (themeFilter && !(fields.theme ?? '').toLowerCase().includes(themeFilter)) return false;
        if (colorFilter && !(fields.color ?? '').toLowerCase().includes(colorFilter)) return false;
        if (characterFilter && !(fields.character ?? '').toLowerCase().includes(characterFilter)) {
          return false;
        }
        return true;
      };

      const cards: Array<{
        id: string;
        itemType: 'PRODUCT' | 'RENTAL_MODEL' | 'KIT';
        code: string;
        name: string;
        description: string | null;
        categoryName: string | null;
        theme: string | null;
        color: string | null;
        characterOrPrint: string | null;
        priceCents: number;
        priceLabel: string;
        promoPriceCents: number | null;
        availabilitySummary: string;
        isAvailableNow: boolean;
        specs: string[];
        photos: Array<{id: string; dataUrl: string; caption: string | null}>;
      }> = [];

      if (group === 'ALL' || group === 'PRODUCT') {
        const products = await prisma.product.findMany({
          where: {active: true},
          include: {
            category: true,
            photos: {orderBy: {sortOrder: 'asc'}},
          },
          orderBy: {name: 'asc'},
          take: 400,
        });
        for (const p of products) {
          if (
            !matchesFilters({
              name: p.name,
              code: p.sku,
              theme: p.theme,
              color: p.color,
              category: p.category?.name,
            })
          ) {
            continue;
          }
          const eff = getEffectiveProductPriceCents(p);
          cards.push({
            id: p.id,
            itemType: 'PRODUCT',
            code: p.sku,
            name: p.name,
            description: p.description,
            categoryName: p.category?.name ?? 'Produto de Venda',
            theme: p.theme,
            color: p.color,
            characterOrPrint: null,
            priceCents: eff.effectivePriceCents,
            priceLabel: eff.isPromoActive ? 'Promocional' : 'Venda',
            promoPriceCents: eff.isPromoActive ? eff.effectivePriceCents : null,
            availabilitySummary: `${p.currentStockQty} em estoque`,
            isAvailableNow: p.currentStockQty > 0,
            specs: [p.brand, p.storeLocation ? `Local: ${p.storeLocation}` : null].filter(Boolean) as string[],
            photos: p.photos.map((ph) => ({id: ph.id, dataUrl: ph.dataUrl, caption: ph.caption})),
          });
        }
      }

      if (group === 'ALL' || group === 'RENTAL_MODEL') {
        const rentals = await prisma.rentalModel.findMany({
          where: {active: true},
          include: {
            category: true,
            photos: {orderBy: {sortOrder: 'asc'}},
            units: {where: {active: true}, select: {status: true}},
          },
          orderBy: {name: 'asc'},
          take: 400,
        });
        for (const r of rentals) {
          if (
            !matchesFilters({
              name: r.name,
              code: r.code,
              theme: r.theme,
              color: r.color,
              character: r.characterOrPrint,
              category: r.category?.name,
            })
          ) {
            continue;
          }
          const avail = r.units.filter((u) => u.status === 'AVAILABLE').length;
          cards.push({
            id: r.id,
            itemType: 'RENTAL_MODEL',
            code: r.code,
            name: r.name,
            description: r.description,
            categoryName: r.category?.name ?? 'Acervo de Locação',
            theme: r.theme,
            color: r.color,
            characterOrPrint: r.characterOrPrint,
            priceCents: r.dailyPriceCents,
            priceLabel: 'Diária',
            promoPriceCents: null,
            availabilitySummary: `${avail} de ${r.units.length} unidade(s) livre(s)`,
            isAvailableNow: avail > 0,
            specs: [r.dimensions, r.material, r.sizeLabel].filter(Boolean) as string[],
            photos: r.photos.map((ph) => ({id: ph.id, dataUrl: ph.dataUrl, caption: ph.caption})),
          });
        }
      }

      if (group === 'ALL' || group === 'KIT') {
        const kits = await prisma.kit.findMany({
          where: {active: true},
          include: KIT_INCLUDE,
          orderBy: {name: 'asc'},
          take: 300,
        });
        for (const k of kits) {
          if (
            !matchesFilters({
              name: k.name,
              code: k.code,
              theme: k.theme,
              color: k.color,
              character: k.characterOrPrint,
              category: k.kitMode === 'PEGUE_E_MONTE' ? 'Kit Pegue e Monte' : 'Kit Completo',
            })
          ) {
            continue;
          }
          const serialized = serializeKit(k);
          cards.push({
            id: k.id,
            itemType: 'KIT',
            code: k.code,
            name: k.name,
            description: k.description,
            categoryName: k.kitMode === 'PEGUE_E_MONTE' ? 'Pegue e Monte' : 'Kit Completo',
            theme: k.theme,
            color: k.color,
            characterOrPrint: k.characterOrPrint,
            priceCents: k.promoPriceCents,
            priceLabel: 'Combo',
            promoPriceCents: k.promoPriceCents < k.regularTotalCents ? k.promoPriceCents : null,
            availabilitySummary: `${k.items.length} componentes · ${
              serialized.canAssembleNow ? 'Montável hoje' : 'Verificar pendência'
            }`,
            isAvailableNow: serialized.canAssembleNow,
            specs: k.items.slice(0, 4).map((it) => `${it.quantity}x ${it.rentalModel?.name ?? it.product?.name ?? it.service?.name ?? 'Item'}`),
            photos: k.photos.map((ph) => ({id: ph.id, dataUrl: ph.dataUrl, caption: ph.caption})),
          });
        }
      }

      return reply.status(200).send({
        items: cards,
        total: cards.length,
      });
    },
  );

  // =========================================================================
  // REAJUSTE EM MASSA, HISTÓRICO DE PREÇOS E RELATÓRIOS DE GIRO
  // =========================================================================
  app.post(
    '/api/v1/catalog/bulk-adjust',
    {preHandler: requireAnyPermission(prisma, ['catalog:edit'])},
    async (request, reply) => {
      const parsed = bulkAdjustSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados de reajuste inválidos.',
          statusCode: 400,
        });
      }

      const {itemType, ids, percentDeltaBps, reason} = parsed.data;
      const actor = request.authUser;
      const reasonText =
        reason?.trim() ||
        `Reajuste em massa (${percentDeltaBps > 0 ? '+' : ''}${(percentDeltaBps / 100).toFixed(2)}%)`;

      const updatedCount = await prisma.$transaction(async (tx) => {
        let count = 0;
        if (itemType === 'PRODUCT') {
          const rows = await tx.product.findMany({where: {id: {in: ids}, active: true}});
          for (const row of rows) {
            const newPrice = applyPercentAdjustmentCents(row.salePriceCents, percentDeltaBps);
            const newPromo =
              typeof row.promoPriceCents === 'number'
                ? applyPercentAdjustmentCents(row.promoPriceCents, percentDeltaBps)
                : null;
            await tx.product.update({
              where: {id: row.id},
              data: {salePriceCents: newPrice, promoPriceCents: newPromo},
            });
            await appendPriceHistoryEntry(tx, {
              itemType: 'PRODUCT',
              itemId: row.id,
              itemCode: row.sku,
              itemName: row.name,
              previousPriceCents: row.salePriceCents,
              newPriceCents: newPrice,
              previousPromoCents: row.promoPriceCents,
              newPromoCents: newPromo,
              reason: reasonText,
              actorUserId: actor?.userId,
              actorName: actor?.name,
            });
            count++;
          }
        } else if (itemType === 'RENTAL_MODEL') {
          const rows = await tx.rentalModel.findMany({where: {id: {in: ids}, active: true}});
          for (const row of rows) {
            const newPrice = applyPercentAdjustmentCents(row.dailyPriceCents, percentDeltaBps);
            const newWeekend =
              typeof row.weekendPriceCents === 'number'
                ? applyPercentAdjustmentCents(row.weekendPriceCents, percentDeltaBps)
                : null;
            const newWeek =
              typeof row.weekPriceCents === 'number'
                ? applyPercentAdjustmentCents(row.weekPriceCents, percentDeltaBps)
                : null;
            await tx.rentalModel.update({
              where: {id: row.id},
              data: {
                dailyPriceCents: newPrice,
                weekendPriceCents: newWeekend,
                weekPriceCents: newWeek,
              },
            });
            await appendPriceHistoryEntry(tx, {
              itemType: 'RENTAL_MODEL',
              itemId: row.id,
              itemCode: row.code,
              itemName: row.name,
              previousPriceCents: row.dailyPriceCents,
              newPriceCents: newPrice,
              reason: reasonText,
              actorUserId: actor?.userId,
              actorName: actor?.name,
            });
            count++;
          }
        } else if (itemType === 'SERVICE') {
          const rows = await tx.decorationService.findMany({where: {id: {in: ids}, active: true}});
          for (const row of rows) {
            const newBase = applyPercentAdjustmentCents(row.basePriceCents, percentDeltaBps);
            const newUnit = applyPercentAdjustmentCents(row.unitPriceCents, percentDeltaBps);
            await tx.decorationService.update({
              where: {id: row.id},
              data: {basePriceCents: newBase, unitPriceCents: newUnit},
            });
            await appendPriceHistoryEntry(tx, {
              itemType: 'SERVICE',
              itemId: row.id,
              itemCode: row.code,
              itemName: row.name,
              previousPriceCents: row.basePriceCents,
              newPriceCents: newBase,
              reason: reasonText,
              actorUserId: actor?.userId,
              actorName: actor?.name,
            });
            count++;
          }
        }
        return count;
      });

      await writeAuditLog(prisma, {
        actorUserId: actor?.userId,
        actorName: actor?.name,
        actorRole: actor?.roleName,
        action: 'CATALOG_BULK_PRICE_ADJUSTED',
        entityType: itemType,
        summary: `${reasonText} aplicado em ${updatedCount} item(ns)`,
        after: {itemType, updatedCount, percentDeltaBps},
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(200).send({updatedCount});
    },
  );

  app.get(
    '/api/v1/catalog/price-history',
    {preHandler: requireAnyPermission(prisma, ['catalog:view', 'rentals:catalog'])},
    async (request, reply) => {
      const q = request.query as {itemType?: string; itemId?: string; limit?: string};
      const where: Prisma.CatalogPriceHistoryWhereInput = {};
      if (q.itemType) where.itemType = q.itemType;
      if (q.itemId) where.itemId = q.itemId;
      const limit = Math.min(200, Math.max(10, Number(q.limit ?? 80) || 80));

      const rows = await prisma.catalogPriceHistory.findMany({
        where,
        orderBy: {createdAt: 'desc'},
        take: limit,
      });

      return reply.status(200).send({
        items: rows.map((r) => ({
          ...r,
          createdAt: r.createdAt.toISOString(),
        })),
      });
    },
  );

  app.get(
    '/api/v1/catalog/reports',
    {preHandler: requireAnyPermission(prisma, ['catalog:view', 'rentals:catalog', 'reports:view'])},
    async (request, reply) => {
      const q = request.query as {idleDays?: string};
      const idleDays = Math.min(365, Math.max(7, Number(q.idleDays ?? 30) || 30));
      const cutoff = new Date(Date.now() - idleDays * 86_400_000);

      const [products, rentals] = await Promise.all([
        prisma.product.findMany({
          where: {active: true},
          select: {
            id: true,
            sku: true,
            name: true,
            currentStockQty: true,
            minStockQty: true,
            salesCount: true,
            lastMovedAt: true,
            salePriceCents: true,
          },
          orderBy: {salesCount: 'desc'},
          take: 2000,
        }),
        prisma.rentalModel.findMany({
          where: {active: true},
          select: {
            id: true,
            code: true,
            name: true,
            dailyPriceCents: true,
            totalRentalsCount: true,
            lastRentedAt: true,
            createdAt: true,
            units: {where: {active: true}, select: {id: true, status: true}},
          },
          orderBy: {totalRentalsCount: 'desc'},
          take: 2000,
        }),
      ]);

      const idleProducts = products.filter(
        (p) => p.salesCount === 0 || !p.lastMovedAt || p.lastMovedAt < cutoff,
      );
      const lowStockProducts = products.filter((p) => p.currentStockQty <= p.minStockQty);
      const topSoldProducts = products.filter((p) => p.salesCount > 0).slice(0, 10);

      const idleRentals = rentals.filter(
        (r) =>
          r.totalRentalsCount === 0 ||
          (r.lastRentedAt ? r.lastRentedAt < cutoff : r.createdAt < cutoff),
      );
      const topRentedModels = rentals.filter((r) => r.totalRentalsCount > 0).slice(0, 10);

      return reply.status(200).send({
        idleDays,
        summary: {
          totalProducts: products.length,
          lowStockProductsCount: lowStockProducts.length,
          idleProductsCount: idleProducts.length,
          totalRentalModels: rentals.length,
          idleRentalsCount: idleRentals.length,
        },
        idleProducts: idleProducts.slice(0, 25),
        lowStockProducts: lowStockProducts.slice(0, 25),
        topSoldProducts,
        idleRentals: idleRentals.slice(0, 25).map((r) => ({
          id: r.id,
          code: r.code,
          name: r.name,
          dailyPriceCents: r.dailyPriceCents,
          totalRentalsCount: r.totalRentalsCount,
          unitsCount: r.units.length,
          lastRentedAt: r.lastRentedAt?.toISOString() ?? null,
        })),
        topRentedModels: topRentedModels.map((r) => ({
          id: r.id,
          code: r.code,
          name: r.name,
          dailyPriceCents: r.dailyPriceCents,
          totalRentalsCount: r.totalRentalsCount,
          unitsCount: r.units.length,
        })),
      });
    },
  );

  // =========================================================================
  // IMPRESSÃO DE ETIQUETAS EM PDF (Prateleira + Patrimônio com QR Code)
  // =========================================================================
  app.post(
    '/api/v1/catalog/labels/pdf',
    {preHandler: requireAnyPermission(prisma, ['catalog:view', 'rentals:catalog'])},
    async (request, reply) => {
      const parsed = labelPrintPayloadSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados de impressão inválidos.',
          statusCode: 400,
        });
      }

      const {kind, productIds, rentalUnitIds, copiesPerItem} = parsed.data;
      const company = await prisma.company.findUnique({where: {id: 'zinc-loja-unica'}});
      const companyName = company?.tradeName || 'ZiNC Decorações & Festas';
      const labelItems: LabelPrintItem[] = [];

      if (kind === 'PRODUCT_SHELF') {
        const products = await prisma.product.findMany({
          where: {id: {in: productIds}, active: true},
          include: {barcodes: {orderBy: {isPrimary: 'desc'}}, category: true},
          orderBy: {name: 'asc'},
        });
        for (const p of products) {
          const eff = getEffectiveProductPriceCents(p);
          const primaryCode = p.barcodes[0]?.barcode || p.sku;
          for (let c = 0; c < copiesPerItem; c++) {
            labelItems.push({
              kind: 'PRODUCT_SHELF',
              code: primaryCode,
              qrValue: p.sku,
              title: p.name,
              subtitle: p.category?.name || p.sku,
              location: p.storeLocation || undefined,
              priceCents: eff.effectivePriceCents,
              priceLabel: eff.isPromoActive ? 'Promo' : 'Venda',
              companyName,
            });
          }
        }
      } else {
        const units = await prisma.rentalUnit.findMany({
          where: {id: {in: rentalUnitIds}, active: true},
          include: {rentalModel: {include: {category: true}}},
          orderBy: {assetCode: 'asc'},
        });
        for (const u of units) {
          for (let c = 0; c < copiesPerItem; c++) {
            labelItems.push({
              kind: 'RENTAL_ASSET',
              code: u.assetCode,
              qrValue: u.qrCodePayload,
              title: u.rentalModel.name,
              subtitle: u.rentalModel.category?.name || u.rentalModel.code,
              location: u.warehouseLocation || undefined,
              priceCents: u.rentalModel.dailyPriceCents,
              priceLabel: 'Diária',
              companyName,
            });
          }
        }
      }

      if (labelItems.length === 0) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Nenhum item encontrado para gerar etiquetas.',
          statusCode: 400,
        });
      }

      const pdfBytes = generateLabelsPdfBytes(labelItems);
      return reply
        .header('Content-Type', 'application/pdf')
        .header(
          'Content-Disposition',
          `attachment; filename="etiquetas-${kind === 'RENTAL_ASSET' ? 'patrimonio' : 'prateleira'}-zinc.pdf"`,
        )
        .send(Buffer.from(pdfBytes));
    },
  );
}
