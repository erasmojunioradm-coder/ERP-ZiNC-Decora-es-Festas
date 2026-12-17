import type {Prisma, PrismaClient} from '@prisma/client';
import type {FastifyInstance} from 'fastify';
import {
  AppError,
  calculateReorderSuggestion,
  computeAbcClassification,
  ErrorCode,
  evaluateFixedAssetAlerts,
  evaluateLotExpiration,
  formatBRL,
  generateCsvText,
  generateTabularReportPdfBytes,
  generateXlsxBytes,
  parseCsvText,
  parseXlsxBytes,
  STOCK_MOVEMENT_TYPE_LABELS,
  STOCK_SCOPE_LABELS,
  SYSTEM_CONSTANTS,
  todayIsoDateSP,
  type StockMovementType,
  type StockScope,
} from '@zinc/shared';
import {z} from 'zod';
import {writeAuditLog} from '../security/audit.js';
import {runSerializedWriteTx} from '../security/tx-lock.js';
import {allocateNextSequenceCode, requireAnyPermission} from './catalog-helpers.js';
import {ensureCodeDoesNotConflictAcrossClasses} from './fixed-assets.js';

const consumablePayloadSchema = z.object({
  sku: z.string().trim().max(40).optional().nullable(),
  barcode: z.string().trim().max(60).optional().nullable(),
  name: z.string().trim().min(2, 'Informe o nome do material consumível.').max(140),
  categoryLabel: z.string().trim().max(80).default('Balões e Produção'),
  unit: z
    .enum(['UNIDADE', 'PACOTE', 'CAIXA', 'ROLO', 'METRO', 'KG', 'LITRO', 'FRASCO'])
    .default('PACOTE'),
  usageUnit: z
    .enum(['UNIDADE', 'PACOTE', 'CAIXA', 'ROLO', 'METRO', 'KG', 'LITRO', 'FRASCO'])
    .default('UNIDADE'),
  conversionFactor: z.number().int().min(1).max(100_000).default(1),
  costCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).default(0),
  minStockQty: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_QTY).default(0),
  reorderPointQty: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_QTY).default(0),
  targetMaxQty: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_QTY).default(0),
  location: z.string().trim().max(120).optional().nullable(),
  trackLots: z.boolean().default(false),
  preferredSupplierId: z.string().trim().optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
});

const createLotSchema = z.object({
  itemScope: z.enum(['PRODUCT', 'CONSUMABLE']),
  productId: z.string().trim().optional().nullable(),
  consumableId: z.string().trim().optional().nullable(),
  lotCode: z.string().trim().min(1, 'Informe o código do lote.').max(60),
  expiresAt: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Informe a validade no formato AAAA-MM-DD.')
    .optional()
    .nullable()
    .or(z.literal('').transform(() => null)),
  initialQty: z
    .number()
    .int()
    .min(1, 'Quantidade inicial do lote deve ser maior que zero.')
    .max(SYSTEM_CONSTANTS.MAX_QTY),
  unitCostCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).default(0),
  location: z.string().trim().max(120).optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
  addToStock: z.boolean().default(true),
});

const movementPayloadSchema = z.object({
  itemScope: z.enum(['PRODUCT', 'CONSUMABLE', 'RENTAL_UNIT']),
  productId: z.string().trim().optional().nullable(),
  consumableId: z.string().trim().optional().nullable(),
  rentalUnitId: z.string().trim().optional().nullable(),
  lotId: z.string().trim().optional().nullable(),
  movementType: z.enum([
    'ENTRY',
    'EXIT',
    'ADJUSTMENT',
    'TRANSFER',
    'LOSS',
    'DAMAGE',
    'RETURN',
    'MAINTENANCE_OUT',
    'MAINTENANCE_RETURN',
    'OPENING_BALANCE',
  ]),
  quantity: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_QTY).default(1),
  consumableInputMode: z.enum(['USAGE_UNIT', 'PURCHASE_UNIT']).default('USAGE_UNIT'),
  targetBalanceQty: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_QTY).optional(),
  unitCostCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).default(0),
  fromLocation: z.string().trim().max(120).optional().nullable(),
  toLocation: z.string().trim().max(120).optional().nullable(),
  reason: z.string().trim().min(3, 'Informe o motivo da movimentação.').max(500),
  documentRef: z.string().trim().max(120).optional().nullable(),
});

const createStockInventorySessionSchema = z.object({
  scope: z.enum(['PRODUCT', 'RENTAL_ACERVO', 'CONSUMABLE']),
  title: z.string().trim().min(3, 'Informe o título da contagem de estoque.').max(140),
  locationFilter: z.string().trim().max(120).optional().nullable(),
  isBlindCount: z.boolean().default(false),
  isOpeningBalance: z.boolean().default(false),
  notes: z.string().trim().max(1000).optional().nullable(),
});

const countLineSchema = z.object({
  lineId: z.string().trim().optional().nullable(),
  itemCode: z.string().trim().optional().nullable(),
  countedQty: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_QTY),
  isRecount: z.boolean().default(false),
  notes: z.string().trim().max(500).optional().nullable(),
});

const importCountsSchema = z.object({
  fileName: z.string().trim().min(1).max(180),
  fileBase64: z.string().min(4).max(SYSTEM_CONSTANTS.MAX_UPLOAD_BASE64_LENGTH),
});

const approveInventorySchema = z.object({
  justification: z
    .string()
    .trim()
    .min(4, 'Justificativa obrigatória para aprovar e ajustar estoque.')
    .max(1000),
});

const CRITICAL_MOVEMENT_TYPES = new Set(['ADJUSTMENT', 'LOSS', 'DAMAGE', 'OPENING_BALANCE']);

export function registerInventoryRoutes(app: FastifyInstance, prisma: PrismaClient): void {
  const canView = requireAnyPermission(prisma, ['inventory:view', 'inventory:adjust']);
  const canAdjust = requireAnyPermission(prisma, ['inventory:adjust']);
  const canViewAlerts = requireAnyPermission(prisma, [
    'dashboard:view',
    'inventory:view',
    'inventory:adjust',
    'assets:view',
  ]);

  // Alertas operacionais consolidados (Tela inicial, Estoque e Patrimônio)
  app.get('/api/v1/inventory/alerts', {preHandler: canViewAlerts}, async (_request, reply) => {
    const today = todayIsoDateSP();
    const [products, consumables, lots, fixedAssets] = await Promise.all([
      prisma.product.findMany({
        where: {active: true},
        select: {
          id: true,
          sku: true,
          name: true,
          unit: true,
          currentStockQty: true,
          minStockQty: true,
          reorderPointQty: true,
          targetMaxQty: true,
          storeLocation: true,
        },
        take: 500,
      }),
      prisma.consumableItem.findMany({
        where: {active: true},
        select: {
          id: true,
          sku: true,
          name: true,
          usageUnit: true,
          currentStockQty: true,
          minStockQty: true,
          reorderPointQty: true,
          targetMaxQty: true,
          location: true,
        },
        take: 500,
      }),
      prisma.inventoryLot.findMany({
        where: {active: true, remainingQty: {gt: 0}, expiresAt: {not: null}},
        include: {
          product: {select: {id: true, sku: true, name: true}},
          consumable: {select: {id: true, sku: true, name: true}},
        },
        orderBy: {expiresAt: 'asc'},
        take: 500,
      }),
      prisma.fixedAsset.findMany({
        where: {status: {in: ['IN_USE', 'MAINTENANCE']}},
        select: {
          id: true,
          assetCode: true,
          description: true,
          status: true,
          warrantyUntil: true,
          insuranceExpiresAt: true,
          nextReviewDate: true,
        },
        take: 500,
      }),
    ]);

    const lowStockAlerts: Array<{
      id: string;
      scope: 'PRODUCT' | 'CONSUMABLE';
      code: string;
      name: string;
      currentQty: number;
      triggerQty: number;
      suggestedOrderQty: number;
      location: string | null;
    }> = [];

    for (const p of products) {
      const reorder = calculateReorderSuggestion({
        currentQty: p.currentStockQty,
        minQty: p.minStockQty,
        reorderPointQty: p.reorderPointQty,
        targetMaxQty: p.targetMaxQty,
      });
      if (reorder.needsReorder) {
        lowStockAlerts.push({
          id: p.id,
          scope: 'PRODUCT',
          code: p.sku,
          name: p.name,
          currentQty: p.currentStockQty,
          triggerQty: reorder.triggerQty,
          suggestedOrderQty: reorder.suggestedOrderQty,
          location: p.storeLocation,
        });
      }
    }

    for (const c of consumables) {
      const reorder = calculateReorderSuggestion({
        currentQty: c.currentStockQty,
        minQty: c.minStockQty,
        reorderPointQty: c.reorderPointQty,
        targetMaxQty: c.targetMaxQty,
      });
      if (reorder.needsReorder) {
        lowStockAlerts.push({
          id: c.id,
          scope: 'CONSUMABLE',
          code: c.sku,
          name: c.name,
          currentQty: c.currentStockQty,
          triggerQty: reorder.triggerQty,
          suggestedOrderQty: reorder.suggestedOrderQty,
          location: c.location,
        });
      }
    }

    const lotAlerts = lots
      .map((lot) => {
        const evalRes = evaluateLotExpiration(lot.expiresAt, today, 30);
        if (evalRes.status !== 'EXPIRED' && evalRes.status !== 'EXPIRING_SOON') return null;
        return {
          id: lot.id,
          itemScope: lot.itemScope,
          lotCode: lot.lotCode,
          expiresAt: lot.expiresAt,
          remainingQty: lot.remainingQty,
          status: evalRes.status,
          daysRemaining: evalRes.daysRemaining,
          itemName: lot.product?.name ?? lot.consumable?.name ?? 'Item',
          itemCode: lot.product?.sku ?? lot.consumable?.sku ?? '',
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const assetAlerts = fixedAssets.flatMap((asset) =>
      evaluateFixedAssetAlerts(asset, today).map((alert) => ({
        assetId: asset.id,
        assetCode: asset.assetCode,
        description: asset.description,
        ...alert,
      })),
    );

    return reply.status(200).send({
      referenceDate: today,
      lowStockAlerts,
      lotAlerts,
      assetAlerts,
      totals: {
        lowStockCount: lowStockAlerts.length,
        lotAlertsCount: lotAlerts.length,
        assetAlertsCount: assetAlerts.length,
        totalAlerts: lowStockAlerts.length + lotAlerts.length + assetAlerts.length,
      },
    });
  });

  // Visão separada obrigatória (Regra C: não duplicar patrimônio, acervo, mercadorias e consumíveis)
  app.get('/api/v1/inventory/overview', {preHandler: canView}, async (request, reply) => {
    const q = (request.query as {q?: string}).q?.trim().toLowerCase() ?? '';
    const today = todayIsoDateSP();

    const [products, rentalModels, consumables, lots, fixedAssets, suppliers] = await Promise.all([
      prisma.product.findMany({
        where: {active: true},
        include: {
          category: {select: {id: true, name: true}},
          barcodes: {select: {barcode: true, isPrimary: true}},
          lots: {where: {active: true, remainingQty: {gt: 0}}, orderBy: {expiresAt: 'asc'}},
        },
        orderBy: {name: 'asc'},
        take: 500,
      }),
      prisma.rentalModel.findMany({
        where: {active: true},
        include: {
          category: {select: {id: true, name: true}},
          units: {where: {active: true}, orderBy: {assetCode: 'asc'}},
        },
        orderBy: {name: 'asc'},
        take: 500,
      }),
      prisma.consumableItem.findMany({
        where: {active: true},
        include: {
          preferredSupplier: {select: {id: true, name: true}},
          lots: {where: {active: true, remainingQty: {gt: 0}}, orderBy: {expiresAt: 'asc'}},
        },
        orderBy: {name: 'asc'},
        take: 500,
      }),
      prisma.inventoryLot.findMany({
        where: {active: true, remainingQty: {gt: 0}},
        include: {
          product: {select: {id: true, sku: true, name: true}},
          consumable: {select: {id: true, sku: true, name: true}},
        },
        orderBy: [{expiresAt: 'asc'}, {createdAt: 'desc'}],
        take: 500,
      }),
      prisma.fixedAsset.findMany({
        where: {status: {in: ['IN_USE', 'MAINTENANCE']}},
        select: {id: true, acquisitionCostCents: true},
        take: 500,
      }),
      prisma.supplier.findMany({
        where: {active: true},
        select: {id: true, name: true},
        orderBy: {name: 'asc'},
        take: 300,
      }),
    ]);

    const filteredProducts = products
      .filter(
        (p) =>
          !q ||
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          (p.storeLocation ?? '').toLowerCase().includes(q),
      )
      .map((p) => ({
        ...p,
        reorder: calculateReorderSuggestion({
          currentQty: p.currentStockQty,
          minQty: p.minStockQty,
          reorderPointQty: p.reorderPointQty,
          targetMaxQty: p.targetMaxQty,
        }),
        stockValueCents: p.currentStockQty * p.costCents,
      }));

    const filteredConsumables = consumables
      .filter(
        (c) =>
          !q ||
          c.name.toLowerCase().includes(q) ||
          c.sku.toLowerCase().includes(q) ||
          c.categoryLabel.toLowerCase().includes(q) ||
          (c.location ?? '').toLowerCase().includes(q),
      )
      .map((c) => {
        const effectiveUnitCostCents =
          c.conversionFactor > 1 ? Math.round(c.costCents / c.conversionFactor) : c.costCents;
        return {
          ...c,
          effectiveUnitCostCents,
          stockValueCents: c.currentStockQty * effectiveUnitCostCents,
          reorder: calculateReorderSuggestion({
            currentQty: c.currentStockQty,
            minQty: c.minStockQty,
            reorderPointQty: c.reorderPointQty,
            targetMaxQty: c.targetMaxQty,
          }),
        };
      });

    const filteredRentalModels = rentalModels
      .filter(
        (rm) =>
          !q ||
          rm.name.toLowerCase().includes(q) ||
          rm.code.toLowerCase().includes(q) ||
          rm.units.some(
            (u) =>
              u.assetCode.toLowerCase().includes(q) ||
              (u.warehouseLocation ?? '').toLowerCase().includes(q),
          ),
      )
      .map((rm) => {
        const availableCount = rm.units.filter((u) => u.status === 'AVAILABLE').length;
        const rentedCount = rm.units.filter((u) => u.status === 'RENTED').length;
        const maintenanceOrCleaningCount = rm.units.filter(
          (u) => u.status === 'MAINTENANCE' || u.status === 'CLEANING',
        ).length;
        return {
          id: rm.id,
          code: rm.code,
          name: rm.name,
          categoryName: rm.category?.name ?? 'Acervo de locação',
          totalUnits: rm.units.length,
          availableCount,
          rentedCount,
          maintenanceOrCleaningCount,
          costCents: rm.costCents,
          units: rm.units,
        };
      });

    const enrichedLots = lots.map((lot) => ({
      ...lot,
      expiryEval: evaluateLotExpiration(lot.expiresAt, today, 30),
    }));

    return reply.status(200).send({
      products: filteredProducts,
      consumables: filteredConsumables,
      rentalModels: filteredRentalModels,
      lots: enrichedLots,
      suppliers,
      summary: {
        productSkusCount: products.length,
        productUnitsTotal: products.reduce((a, p) => a + p.currentStockQty, 0),
        productValueCents: products.reduce((a, p) => a + p.currentStockQty * p.costCents, 0),
        consumableSkusCount: consumables.length,
        consumableUnitsTotal: consumables.reduce((a, c) => a + c.currentStockQty, 0),
        rentalModelsCount: rentalModels.length,
        rentalUnitsTotal: rentalModels.reduce((a, r) => a + r.units.length, 0),
        fixedAssetsIsolatedCount: fixedAssets.length,
        fixedAssetsIsolatedCostCents: fixedAssets.reduce((a, f) => a + f.acquisitionCostCents, 0),
      },
    });
  });

  // Materiais consumíveis CRUD
  app.post('/api/v1/inventory/consumables', {preHandler: canAdjust}, async (request, reply) => {
    const parsed = consumablePayloadSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados inválidos do material consumível.',
      });
    }
    const data = parsed.data;
    const actor = request.authUser!;

    const created = await prisma.$transaction(async (tx) => {
      const sku = data.sku?.trim()
        ? data.sku.trim().toUpperCase()
        : await allocateNextSequenceCode(tx, 'CONSUMIVEL', 'CSM-', 4);

      await ensureCodeDoesNotConflictAcrossClasses(tx, sku, 'CONSUMABLE');
      if (data.barcode) {
        await ensureCodeDoesNotConflictAcrossClasses(tx, data.barcode, 'CONSUMABLE');
      }

      const item = await tx.consumableItem.create({
        data: {
          sku,
          barcode: data.barcode || null,
          name: data.name,
          categoryLabel: data.categoryLabel,
          unit: data.unit,
          usageUnit: data.usageUnit,
          conversionFactor: data.conversionFactor,
          costCents: data.costCents,
          minStockQty: data.minStockQty,
          reorderPointQty: data.reorderPointQty,
          targetMaxQty: data.targetMaxQty,
          location: data.location || null,
          trackLots: data.trackLots,
          preferredSupplierId: data.preferredSupplierId || null,
          notes: data.notes || null,
        },
      });

      await writeAuditLog(tx, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'CONSUMABLE_CREATED',
        entityType: 'ConsumableItem',
        entityId: item.id,
        summary: `Cadastrado consumível ${item.sku} — ${item.name} (1 ${item.unit} = ${item.conversionFactor} ${item.usageUnit}).`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return item;
    });

    return reply.status(201).send({consumable: created});
  });

  app.patch('/api/v1/inventory/consumables/:id', {preHandler: canAdjust}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const parsed = consumablePayloadSchema.partial().safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados inválidos para atualizar consumível.',
      });
    }
    const data = parsed.data;
    const existing = await prisma.consumableItem.findUnique({where: {id}});
    if (!existing) {
      throw new AppError({
        code: ErrorCode.NOT_FOUND,
        message: 'Material consumível não encontrado.',
        statusCode: 404,
      });
    }

    if (data.barcode && data.barcode !== existing.barcode) {
      await ensureCodeDoesNotConflictAcrossClasses(prisma, data.barcode, 'CONSUMABLE');
    }

    const updated = await prisma.consumableItem.update({
      where: {id},
      data: {
        name: data.name ?? existing.name,
        barcode: data.barcode !== undefined ? data.barcode || null : existing.barcode,
        categoryLabel: data.categoryLabel ?? existing.categoryLabel,
        unit: data.unit ?? existing.unit,
        usageUnit: data.usageUnit ?? existing.usageUnit,
        conversionFactor: data.conversionFactor ?? existing.conversionFactor,
        costCents: data.costCents ?? existing.costCents,
        minStockQty: data.minStockQty ?? existing.minStockQty,
        reorderPointQty: data.reorderPointQty ?? existing.reorderPointQty,
        targetMaxQty: data.targetMaxQty ?? existing.targetMaxQty,
        location: data.location !== undefined ? data.location || null : existing.location,
        trackLots: data.trackLots ?? existing.trackLots,
        preferredSupplierId:
          data.preferredSupplierId !== undefined
            ? data.preferredSupplierId || null
            : existing.preferredSupplierId,
        notes: data.notes !== undefined ? data.notes || null : existing.notes,
      },
    });

    return reply.status(200).send({consumable: updated});
  });

  // Lotes e validade
  app.post('/api/v1/inventory/lots', {preHandler: canAdjust}, async (request, reply) => {
    const parsed = createLotSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados inválidos do lote.',
      });
    }
    const data = parsed.data;
    const actor = request.authUser!;

    if (data.itemScope === 'PRODUCT' && !data.productId) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Selecione o produto de venda vinculado ao lote.',
      });
    }
    if (data.itemScope === 'CONSUMABLE' && !data.consumableId) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Selecione o material consumível vinculado ao lote.',
      });
    }

    const created = await prisma.$transaction(async (tx) => {
      const lot = await tx.inventoryLot.create({
        data: {
          itemScope: data.itemScope,
          productId: data.itemScope === 'PRODUCT' ? data.productId! : null,
          consumableId: data.itemScope === 'CONSUMABLE' ? data.consumableId! : null,
          lotCode: data.lotCode.toUpperCase(),
          expiresAt: data.expiresAt ?? null,
          initialQty: data.initialQty,
          remainingQty: data.initialQty,
          unitCostCents: data.unitCostCents,
          location: data.location || null,
          notes: data.notes || null,
        },
      });

      if (data.addToStock) {
        if (data.itemScope === 'PRODUCT' && data.productId) {
          const prod = await tx.product.findUnique({where: {id: data.productId}});
          if (!prod) {
            throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Produto não encontrado.'});
          }
          const updatedProd = await tx.product.update({
            where: {id: prod.id},
            data: {currentStockQty: {increment: data.initialQty}, trackLots: true, lastMovedAt: new Date()},
            select: {currentStockQty: true},
          });
          await tx.stockMovement.create({
            data: {
              itemScope: 'PRODUCT',
              productId: prod.id,
              lotId: lot.id,
              movementType: 'ENTRY',
              quantityDelta: data.initialQty,
              balanceAfter: updatedProd.currentStockQty,
              unitCostCents: data.unitCostCents || prod.costCents,
              toLocation: data.location || prod.storeLocation,
              reason: `Entrada de lote ${lot.lotCode}${lot.expiresAt ? ` (validade ${lot.expiresAt})` : ''}`,
              originType: 'MANUAL',
              actorUserId: actor.userId,
              actorName: actor.name,
            },
          });
        } else if (data.itemScope === 'CONSUMABLE' && data.consumableId) {
          const cons = await tx.consumableItem.findUnique({where: {id: data.consumableId}});
          if (!cons) {
            throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Consumível não encontrado.'});
          }
          const updatedCons = await tx.consumableItem.update({
            where: {id: cons.id},
            data: {currentStockQty: {increment: data.initialQty}, trackLots: true, lastMovedAt: new Date()},
            select: {currentStockQty: true},
          });
          await tx.stockMovement.create({
            data: {
              itemScope: 'CONSUMABLE',
              consumableId: cons.id,
              lotId: lot.id,
              movementType: 'ENTRY',
              quantityDelta: data.initialQty,
              balanceAfter: updatedCons.currentStockQty,
              unitCostCents: data.unitCostCents || cons.costCents,
              toLocation: data.location || cons.location,
              reason: `Entrada de lote ${lot.lotCode}${lot.expiresAt ? ` (validade ${lot.expiresAt})` : ''}`,
              originType: 'MANUAL',
              actorUserId: actor.userId,
              actorName: actor.name,
            },
          });
        }
      }

      return lot;
    });

    return reply.status(201).send({lot: created});
  });

  // Movimentações de estoque (o saldo vem das movimentações!)
  app.get('/api/v1/inventory/movements', {preHandler: canView}, async (request, reply) => {
    const q = request.query as {
      itemScope?: string;
      movementType?: string;
      q?: string;
      limit?: string;
    };
    const take = Math.min(250, Math.max(20, Number(q.limit || 100) || 100));
    const where: Prisma.StockMovementWhereInput = {};
    if (q.itemScope && q.itemScope !== 'ALL') where.itemScope = q.itemScope;
    if (q.movementType && q.movementType !== 'ALL') where.movementType = q.movementType;
    if (q.q && q.q.trim()) {
      const term = q.q.trim();
      where.OR = [
        {reason: {contains: term}},
        {documentRef: {contains: term}},
        {product: {name: {contains: term}}},
        {product: {sku: {contains: term}}},
        {consumable: {name: {contains: term}}},
        {consumable: {sku: {contains: term}}},
        {rentalUnit: {assetCode: {contains: term}}},
      ];
    }

    const rows = await prisma.stockMovement.findMany({
      where,
      include: {
        product: {select: {id: true, sku: true, name: true, unit: true}},
        consumable: {select: {id: true, sku: true, name: true, usageUnit: true}},
        lot: {select: {id: true, lotCode: true, expiresAt: true}},
        rentalUnit: {
          select: {
            id: true,
            assetCode: true,
            status: true,
            rentalModel: {select: {name: true}},
          },
        },
      },
      orderBy: {createdAt: 'desc'},
      take,
    });

    return reply.status(200).send({movements: rows});
  });

  app.post('/api/v1/inventory/movements', {preHandler: canAdjust}, async (request, reply) => {
    const parsed = movementPayloadSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados de movimentação inválidos.',
      });
    }
    const data = parsed.data;
    const actor = request.authUser!;

    if (
      CRITICAL_MOVEMENT_TYPES.has(data.movementType) &&
      !actor.isOwner &&
      !actor.permissionSet.has('inventory:adjust')
    ) {
      throw new AppError({
        code: ErrorCode.FORBIDDEN,
        message: 'Ajustes, perdas, avarias e saldos iniciais exigem permissão inventory:adjust.',
        statusCode: 403,
      });
    }

    const result = await runSerializedWriteTx(prisma, async (tx) => {
      if (data.itemScope === 'PRODUCT') {
        if (!data.productId) {
          throw new AppError({code: ErrorCode.VALIDATION_ERROR, message: 'Selecione o produto.'});
        }
        const prod = await tx.product.findUnique({where: {id: data.productId}});
        if (!prod) {
          throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Produto não encontrado.'});
        }

        let delta: number;
        let nextBalance = prod.currentStockQty;

        if (data.movementType === 'TRANSFER') {
          delta = 0;
          if (!data.toLocation) {
            throw new AppError({
              code: ErrorCode.VALIDATION_ERROR,
              message: 'Informe o novo local dentro da loja para transferência.',
            });
          }
        } else if (data.movementType === 'ADJUSTMENT' || data.movementType === 'OPENING_BALANCE') {
          const target =
            typeof data.targetBalanceQty === 'number'
              ? data.targetBalanceQty
              : prod.currentStockQty + data.quantity;
          delta = target - prod.currentStockQty;
          nextBalance = target;
        } else if (data.movementType === 'ENTRY' || data.movementType === 'RETURN') {
          if (data.quantity <= 0) {
            throw new AppError({
              code: ErrorCode.VALIDATION_ERROR,
              message: 'A quantidade de entrada/devolução deve ser maior que zero.',
            });
          }
          delta = data.quantity;
          nextBalance = prod.currentStockQty + delta;
        } else {
          if (data.quantity <= 0) {
            throw new AppError({
              code: ErrorCode.VALIDATION_ERROR,
              message: 'A quantidade de saída/perda/avaria deve ser maior que zero.',
            });
          }
          if (prod.currentStockQty < data.quantity) {
            throw new AppError({
              code: ErrorCode.VALIDATION_ERROR,
              message: `Saldo insuficiente em "${prod.name}". Disponível: ${prod.currentStockQty}.`,
            });
          }
          delta = -data.quantity;
          nextBalance = prod.currentStockQty + delta;
        }

        if (data.lotId && delta !== 0) {
          const lot = await tx.inventoryLot.findUnique({where: {id: data.lotId}});
          if (!lot || lot.productId !== prod.id) {
            throw new AppError({
              code: ErrorCode.VALIDATION_ERROR,
              message: 'Lote inválido para este produto.',
            });
          }
          if (delta < 0) {
            const lotDec = await tx.inventoryLot.updateMany({
              where: {id: lot.id, remainingQty: {gte: -delta}},
              data: {remainingQty: {decrement: -delta}},
            });
            if (lotDec.count !== 1) {
              throw new AppError({
                code: ErrorCode.VALIDATION_ERROR,
                message: `Saldo insuficiente no lote ${lot.lotCode} (disponível: ${lot.remainingQty}).`,
              });
            }
          } else {
            await tx.inventoryLot.update({
              where: {id: lot.id},
              data: {remainingQty: {increment: delta}},
            });
          }
        }

        let finalBalance = nextBalance;
        if (data.movementType === 'ADJUSTMENT' || data.movementType === 'OPENING_BALANCE') {
          await tx.product.update({
            where: {id: prod.id},
            data: {
              currentStockQty: nextBalance,
              lastMovedAt: new Date(),
            },
          });
        } else if (delta > 0) {
          const updatedProd = await tx.product.update({
            where: {id: prod.id},
            data: {
              currentStockQty: {increment: delta},
              lastMovedAt: new Date(),
            },
            select: {currentStockQty: true},
          });
          finalBalance = updatedProd.currentStockQty;
        } else if (delta < 0) {
          const prodDec = await tx.product.updateMany({
            where: {id: prod.id, currentStockQty: {gte: -delta}},
            data: {
              currentStockQty: {decrement: -delta},
              lastMovedAt: new Date(),
            },
          });
          if (prodDec.count !== 1) {
            throw new AppError({
              code: ErrorCode.CONFLICT,
              statusCode: 409,
              message: `Saldo insuficiente em "${prod.name}".`,
            });
          }
          const refreshedProd = await tx.product.findUniqueOrThrow({
            where: {id: prod.id},
            select: {currentStockQty: true},
          });
          finalBalance = refreshedProd.currentStockQty;
        } else {
          await tx.product.update({
            where: {id: prod.id},
            data: {
              storeLocation:
                data.movementType === 'TRANSFER' && data.toLocation
                  ? data.toLocation
                  : prod.storeLocation,
              lastMovedAt: new Date(),
            },
          });
        }
        nextBalance = finalBalance;

        const mov = await tx.stockMovement.create({
          data: {
            itemScope: 'PRODUCT',
            productId: prod.id,
            lotId: data.lotId || null,
            movementType: data.movementType,
            quantityDelta: delta,
            balanceAfter: nextBalance,
            unitCostCents: data.unitCostCents || prod.costCents,
            fromLocation: data.fromLocation || prod.storeLocation,
            toLocation: data.toLocation || prod.storeLocation,
            reason: data.reason,
            documentRef: data.documentRef || null,
            originType: 'MANUAL',
            actorUserId: actor.userId,
            actorName: actor.name,
          },
        });

        await writeAuditLog(tx, {
          actorUserId: actor.userId,
          actorName: actor.name,
          actorRole: actor.roleName,
          action: 'STOCK_MOVEMENT_RECORDED',
          entityType: 'StockMovement',
          entityId: mov.id,
          summary: `${STOCK_MOVEMENT_TYPE_LABELS[data.movementType]} em ${prod.sku} (${prod.name}): delta ${delta >= 0 ? `+${delta}` : delta}, saldo ${nextBalance}. Motivo: ${data.reason}`,
          ipAddress: request.ip,
          requestId: request.id,
        });

        return mov;
      }

      if (data.itemScope === 'CONSUMABLE') {
        if (!data.consumableId) {
          throw new AppError({
            code: ErrorCode.VALIDATION_ERROR,
            message: 'Selecione o material consumível.',
          });
        }
        const cons = await tx.consumableItem.findUnique({where: {id: data.consumableId}});
        if (!cons) {
          throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Material consumível não encontrado.'});
        }

        const multiplier =
          data.consumableInputMode === 'PURCHASE_UNIT' ? Math.max(1, cons.conversionFactor) : 1;
        const effectiveQty = data.quantity * multiplier;

        let delta: number;
        let nextBalance = cons.currentStockQty;

        if (data.movementType === 'TRANSFER') {
          delta = 0;
          if (!data.toLocation) {
            throw new AppError({
              code: ErrorCode.VALIDATION_ERROR,
              message: 'Informe o novo local na loja para transferência.',
            });
          }
        } else if (data.movementType === 'ADJUSTMENT' || data.movementType === 'OPENING_BALANCE') {
          const target =
            typeof data.targetBalanceQty === 'number'
              ? data.targetBalanceQty
              : cons.currentStockQty + effectiveQty;
          delta = target - cons.currentStockQty;
          nextBalance = target;
        } else if (data.movementType === 'ENTRY' || data.movementType === 'RETURN') {
          if (effectiveQty <= 0) {
            throw new AppError({
              code: ErrorCode.VALIDATION_ERROR,
              message: 'Quantidade de entrada deve ser maior que zero.',
            });
          }
          delta = effectiveQty;
          nextBalance = cons.currentStockQty + delta;
        } else {
          if (effectiveQty <= 0) {
            throw new AppError({
              code: ErrorCode.VALIDATION_ERROR,
              message: 'Quantidade de saída deve ser maior que zero.',
            });
          }
          if (cons.currentStockQty < effectiveQty) {
            throw new AppError({
              code: ErrorCode.VALIDATION_ERROR,
              message: `Saldo insuficiente de "${cons.name}". Disponível: ${cons.currentStockQty} ${cons.usageUnit}.`,
            });
          }
          delta = -effectiveQty;
          nextBalance = cons.currentStockQty + delta;
        }

        if (data.lotId && delta !== 0) {
          const lot = await tx.inventoryLot.findUnique({where: {id: data.lotId}});
          if (!lot || lot.consumableId !== cons.id) {
            throw new AppError({
              code: ErrorCode.VALIDATION_ERROR,
              message: 'Lote inválido para este material consumível.',
            });
          }
          if (delta < 0) {
            const lotDec = await tx.inventoryLot.updateMany({
              where: {id: lot.id, remainingQty: {gte: -delta}},
              data: {remainingQty: {decrement: -delta}},
            });
            if (lotDec.count !== 1) {
              throw new AppError({
                code: ErrorCode.VALIDATION_ERROR,
                message: `Saldo insuficiente no lote ${lot.lotCode}.`,
              });
            }
          } else {
            await tx.inventoryLot.update({
              where: {id: lot.id},
              data: {remainingQty: {increment: delta}},
            });
          }
        }

        let finalBalance = nextBalance;
        if (data.movementType === 'ADJUSTMENT' || data.movementType === 'OPENING_BALANCE') {
          await tx.consumableItem.update({
            where: {id: cons.id},
            data: {
              currentStockQty: nextBalance,
              lastMovedAt: new Date(),
            },
          });
        } else if (delta > 0) {
          const updatedCons = await tx.consumableItem.update({
            where: {id: cons.id},
            data: {
              currentStockQty: {increment: delta},
              lastMovedAt: new Date(),
            },
            select: {currentStockQty: true},
          });
          finalBalance = updatedCons.currentStockQty;
        } else if (delta < 0) {
          const consDec = await tx.consumableItem.updateMany({
            where: {id: cons.id, currentStockQty: {gte: -delta}},
            data: {
              currentStockQty: {decrement: -delta},
              lastMovedAt: new Date(),
            },
          });
          if (consDec.count !== 1) {
            throw new AppError({
              code: ErrorCode.CONFLICT,
              statusCode: 409,
              message: `Saldo insuficiente de "${cons.name}".`,
            });
          }
          const refreshedCons = await tx.consumableItem.findUniqueOrThrow({
            where: {id: cons.id},
            select: {currentStockQty: true},
          });
          finalBalance = refreshedCons.currentStockQty;
        } else {
          await tx.consumableItem.update({
            where: {id: cons.id},
            data: {
              location:
                data.movementType === 'TRANSFER' && data.toLocation ? data.toLocation : cons.location,
              lastMovedAt: new Date(),
            },
          });
        }
        nextBalance = finalBalance;

        const mov = await tx.stockMovement.create({
          data: {
            itemScope: 'CONSUMABLE',
            consumableId: cons.id,
            lotId: data.lotId || null,
            movementType: data.movementType,
            quantityDelta: delta,
            balanceAfter: nextBalance,
            unitCostCents: data.unitCostCents || cons.costCents,
            fromLocation: data.fromLocation || cons.location,
            toLocation: data.toLocation || cons.location,
            reason: data.reason,
            documentRef: data.documentRef || null,
            originType: 'MANUAL',
            actorUserId: actor.userId,
            actorName: actor.name,
          },
        });

        return mov;
      }

      // RENTAL_UNIT
      if (!data.rentalUnitId) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Selecione a peça física do acervo de locação.',
        });
      }
      const unit = await tx.rentalUnit.findUnique({
        where: {id: data.rentalUnitId},
        include: {rentalModel: {select: {name: true}}},
      });
      if (!unit) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Unidade física de locação não encontrada.',
        });
      }

      let nextStatus = unit.status;
      if (data.movementType === 'MAINTENANCE_OUT') {
        if (unit.status === 'RENTED') {
          throw new AppError({
            code: ErrorCode.VALIDATION_ERROR,
            message: `A peça ${unit.assetCode} está alugada e não pode ser enviada para manutenção sem devolução prévia.`,
          });
        }
        nextStatus = 'MAINTENANCE';
      } else if (data.movementType === 'MAINTENANCE_RETURN') {
        nextStatus = 'AVAILABLE';
      } else if (data.movementType === 'LOSS') {
        nextStatus = 'LOST';
      } else if (data.movementType === 'DAMAGE') {
        nextStatus = 'MAINTENANCE';
      }

      await tx.rentalUnit.update({
        where: {id: unit.id},
        data: {
          status: nextStatus,
          warehouseLocation: data.toLocation || unit.warehouseLocation,
        },
      });

      await tx.rentalUnitEvent.create({
        data: {
          rentalUnitId: unit.id,
          eventType: data.movementType,
          previousStatus: unit.status,
          newStatus: nextStatus,
          costCents: data.unitCostCents,
          notes: data.reason,
          actorUserId: actor.userId,
          actorName: actor.name,
        },
      });

      const mov = await tx.stockMovement.create({
        data: {
          itemScope: 'RENTAL_UNIT',
          rentalUnitId: unit.id,
          movementType: data.movementType,
          quantityDelta: nextStatus === 'LOST' ? -1 : 0,
          balanceAfter: nextStatus === 'AVAILABLE' ? 1 : 0,
          unitCostCents: data.unitCostCents,
          fromLocation: data.fromLocation || unit.warehouseLocation,
          toLocation: data.toLocation || unit.warehouseLocation,
          reason: data.reason,
          documentRef: data.documentRef || null,
          originType: 'MANUAL',
          actorUserId: actor.userId,
          actorName: actor.name,
        },
      });

      return mov;
    });

    return reply.status(201).send({movement: result});
  });

  // Sessões de Inventário de Estoque (Mercadorias, Acervo de Locação, Consumíveis)
  app.get('/api/v1/inventory/sessions', {preHandler: canView}, async (request, reply) => {
    const actor = request.authUser!;
    const canSeeExpectedInBlind = actor.isOwner || actor.permissionSet.has('inventory:adjust');

    const sessions = await prisma.stockInventorySession.findMany({
      include: {lines: {orderBy: {itemCode: 'asc'}}},
      orderBy: {createdAt: 'desc'},
      take: 50,
    });

    return reply.status(200).send({
      sessions: sessions.map((s) => {
        const hideExpected = s.isBlindCount && s.status === 'IN_PROGRESS' && !canSeeExpectedInBlind;
        const countedCount = s.lines.filter((l) => l.countedQty !== null).length;
        const divergenceCount = hideExpected
          ? 0
          : s.lines.filter((l) => l.countedQty !== null && l.divergenceQty !== 0).length;

        return {
          ...s,
          lines: s.lines.map((l) => ({
            ...l,
            expectedQty: hideExpected ? null : l.expectedQty,
            divergenceQty: hideExpected ? null : l.divergenceQty,
          })),
          summary: {
            totalLines: s.lines.length,
            countedCount,
            divergenceCount,
            hideExpected,
          },
        };
      }),
    });
  });

  app.get('/api/v1/inventory/sessions/:id', {preHandler: canView}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const actor = request.authUser!;
    const canSeeExpectedInBlind = actor.isOwner || actor.permissionSet.has('inventory:adjust');

    const session = await prisma.stockInventorySession.findUnique({
      where: {id},
      include: {lines: {orderBy: {itemCode: 'asc'}}},
    });
    if (!session) {
      throw new AppError({
        code: ErrorCode.NOT_FOUND,
        message: 'Sessão de inventário de estoque não encontrada.',
        statusCode: 404,
      });
    }

    const hideExpected =
      session.isBlindCount && session.status === 'IN_PROGRESS' && !canSeeExpectedInBlind;

    return reply.status(200).send({
      session: {
        ...session,
        hideExpected,
        lines: session.lines.map((l) => ({
          ...l,
          expectedQty: hideExpected ? null : l.expectedQty,
          divergenceQty: hideExpected ? null : l.divergenceQty,
        })),
      },
    });
  });

  app.post('/api/v1/inventory/sessions', {preHandler: canAdjust}, async (request, reply) => {
    const parsed = createStockInventorySessionSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados inválidos para iniciar inventário.',
      });
    }
    const data = parsed.data;
    const actor = request.authUser!;

    if (
      data.isOpeningBalance &&
      !actor.isOwner &&
      !actor.permissionSet.has('inventory:adjust')
    ) {
      throw new AppError({
        code: ErrorCode.FORBIDDEN,
        message: 'Inventário de saldo inicial exige permissão inventory:adjust.',
        statusCode: 403,
      });
    }

    const session = await runSerializedWriteTx(prisma, async (tx) => {
      const code = await allocateNextSequenceCode(tx, 'INVENTARIO_EST', 'INVE-', 5);
      const locFilter = data.locationFilter?.trim() || null;

      let linesInput: Array<{
        itemScope: string;
        productId?: string | null;
        consumableId?: string | null;
        rentalUnitId?: string | null;
        itemCode: string;
        itemName: string;
        location?: string | null;
        expectedQty: number;
        rentalUnitCurrentStatus?: string | null;
      }>;

      if (data.scope === 'PRODUCT') {
        const products = await tx.product.findMany({
          where: {
            active: true,
            ...(locFilter ? {storeLocation: {contains: locFilter}} : {}),
          },
          orderBy: {sku: 'asc'},
        });
        linesInput = products.map((p) => ({
          itemScope: 'PRODUCT',
          productId: p.id,
          itemCode: p.sku,
          itemName: p.name,
          location: p.storeLocation,
          expectedQty: p.currentStockQty,
        }));
      } else if (data.scope === 'CONSUMABLE') {
        const consumables = await tx.consumableItem.findMany({
          where: {
            active: true,
            ...(locFilter ? {location: {contains: locFilter}} : {}),
          },
          orderBy: {sku: 'asc'},
        });
        linesInput = consumables.map((c) => ({
          itemScope: 'CONSUMABLE',
          consumableId: c.id,
          itemCode: c.sku,
          itemName: `${c.name} (${c.usageUnit})`,
          location: c.location,
          expectedQty: c.currentStockQty,
        }));
      } else {
        const units = await tx.rentalUnit.findMany({
          where: {
            active: true,
            ...(locFilter ? {warehouseLocation: {contains: locFilter}} : {}),
          },
          include: {rentalModel: {select: {name: true}}},
          orderBy: {assetCode: 'asc'},
        });
        linesInput = units.map((u) => ({
          itemScope: 'RENTAL_UNIT',
          rentalUnitId: u.id,
          itemCode: u.assetCode,
          itemName: `${u.rentalModel.name} (${u.assetCode})`,
          location: u.warehouseLocation,
          // Se está na loja (AVAILABLE, CLEANING, MAINTENANCE), espera-se 1 peça física; se RENTED, está fora com cliente (esperado na prateleira = 0)
          expectedQty: u.status === 'RENTED' || u.status === 'LOST' || u.status === 'RETIRED' ? 0 : 1,
          rentalUnitCurrentStatus: u.status,
        }));
      }

      const created = await tx.stockInventorySession.create({
        data: {
          code,
          scope: data.scope,
          title: data.title,
          locationFilter: locFilter,
          isBlindCount: data.isBlindCount,
          isOpeningBalance: data.isOpeningBalance,
          status: 'IN_PROGRESS',
          notes: data.notes || null,
          createdByUserId: actor.userId,
          createdByName: actor.name,
          lines: {create: linesInput},
        },
        include: {lines: true},
      });

      await writeAuditLog(tx, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'STOCK_INVENTORY_CREATED',
        entityType: 'StockInventorySession',
        entityId: created.id,
        summary: `Criado inventário ${created.code} (${STOCK_SCOPE_LABELS[data.scope as StockScope]}) com ${linesInput.length} item(ns).`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return created;
    });

    return reply.status(201).send({session});
  });

  app.post('/api/v1/inventory/sessions/:id/count', {preHandler: canAdjust}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const parsed = countLineSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados de contagem inválidos.',
      });
    }
    const data = parsed.data;
    const actor = request.authUser!;

    const session = await prisma.stockInventorySession.findUnique({
      where: {id},
      include: {lines: true},
    });
    if (!session) {
      throw new AppError({
        code: ErrorCode.NOT_FOUND,
        message: 'Sessão de inventário não encontrada.',
        statusCode: 404,
      });
    }
    if (session.status === 'APPROVED' || session.status === 'CANCELLED') {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Sessão de inventário já encerrada.',
      });
    }

    let targetLine = data.lineId
      ? session.lines.find((l) => l.id === data.lineId)
      : undefined;

    if (!targetLine && data.itemCode) {
      const cleanCode = data.itemCode
        .trim()
        .toUpperCase()
        .replace(/^ZINC-PAT:/, '');
      targetLine = session.lines.find((l) => l.itemCode.toUpperCase() === cleanCode);
      if (!targetLine && session.scope === 'PRODUCT') {
        const bc = await prisma.productBarcode.findUnique({where: {barcode: cleanCode}});
        if (bc) {
          targetLine = session.lines.find((l) => l.productId === bc.productId);
        }
      }
      if (!targetLine && session.scope === 'CONSUMABLE') {
        const cons = await prisma.consumableItem.findUnique({where: {barcode: cleanCode}});
        if (cons) {
          targetLine = session.lines.find((l) => l.consumableId === cons.id);
        }
      }
    }

    if (!targetLine) {
      throw new AppError({
        code: ErrorCode.NOT_FOUND,
        message: `Item "${data.itemCode ?? data.lineId}" não encontrado nesta sessão de contagem.`,
        statusCode: 404,
      });
    }

    const effectiveCount = data.countedQty;
    const divergenceQty = effectiveCount - targetLine.expectedQty;

    const updatedLine = await prisma.stockInventoryCountLine.update({
      where: {id: targetLine.id},
      data: {
        countedQty: data.isRecount ? targetLine.countedQty ?? effectiveCount : effectiveCount,
        recountQty: data.isRecount ? effectiveCount : targetLine.recountQty,
        divergenceQty,
        notes: data.notes ?? targetLine.notes,
        countedByUserId: actor.userId,
        countedByName: actor.name,
        countedAt: new Date(),
      },
    });

    return reply.status(200).send({line: updatedLine});
  });

  app.post(
    '/api/v1/inventory/sessions/:id/import-counts',
    {preHandler: canAdjust},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const parsed = importCountsSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Arquivo de contagem inválido.',
        });
      }

      const session = await prisma.stockInventorySession.findUnique({
        where: {id},
        include: {lines: true},
      });
      if (!session || session.status === 'APPROVED' || session.status === 'CANCELLED') {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Sessão não encontrada ou já encerrada.',
        });
      }

      const rawBase64 = parsed.data.fileBase64.replace(/^data:[^;]+;base64,/, '');
      const buf = Buffer.from(rawBase64, 'base64');
      const isXlsx = parsed.data.fileName.toLowerCase().endsWith('.xlsx');
      const table = isXlsx ? parseXlsxBytes(new Uint8Array(buf)) : parseCsvText(buf.toString('utf-8'));
      const actor = request.authUser!;

      let matched = 0;
      const errors: string[] = [];

      for (let i = 0; i < table.rows.length; i++) {
        const row = table.rows[i]!;
        const codeCell = (row['codigo'] ?? row['código'] ?? row['sku'] ?? row['code'] ?? '').trim();
        const qtyCell = (row['quantidade'] ?? row['contagem'] ?? row['qtd'] ?? row['qty'] ?? '').trim();
        if (!codeCell) {
          errors.push(`Linha ${i + 2}: código ausente.`);
          continue;
        }
        const qty = Number(qtyCell.replace(',', '.'));
        if (!Number.isFinite(qty) || qty < 0) {
          errors.push(`Linha ${i + 2} (${codeCell}): quantidade inválida.`);
          continue;
        }
        const intQty = Math.round(qty);
        const line = session.lines.find(
          (l) => l.itemCode.toUpperCase() === codeCell.toUpperCase(),
        );
        if (!line) {
          errors.push(`Linha ${i + 2}: código "${codeCell}" não pertence a esta sessão.`);
          continue;
        }

        await prisma.stockInventoryCountLine.update({
          where: {id: line.id},
          data: {
            countedQty: intQty,
            divergenceQty: intQty - line.expectedQty,
            countedByUserId: actor.userId,
            countedByName: actor.name,
            countedAt: new Date(),
          },
        });
        matched += 1;
      }

      return reply.status(200).send({matched, errors});
    },
  );

  app.post('/api/v1/inventory/sessions/:id/submit', {preHandler: canAdjust}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const session = await prisma.stockInventorySession.findUnique({where: {id}});
    if (!session || session.status !== 'IN_PROGRESS') {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Apenas sessões em andamento podem ser enviadas para aprovação.',
      });
    }
    const updated = await prisma.stockInventorySession.update({
      where: {id},
      data: {status: 'PENDING_APPROVAL'},
    });
    return reply.status(200).send({session: updated});
  });

  app.post(
    '/api/v1/inventory/sessions/:id/approve',
    {preHandler: canAdjust},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const parsed = approveInventorySchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Informe a justificativa do ajuste.',
        });
      }
      const actor = request.authUser!;
      const justification = parsed.data.justification;

      const updated = await runSerializedWriteTx(prisma, async (tx) => {
        const session = await tx.stockInventorySession.findUnique({
          where: {id},
          include: {lines: true},
        });
        if (!session) {
          throw new AppError({
            code: ErrorCode.NOT_FOUND,
            message: 'Sessão de inventário não encontrada.',
            statusCode: 404,
          });
        }
        if (session.status === 'APPROVED' || session.status === 'CANCELLED') {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: 'Este inventário já foi encerrado.',
          });
        }

        const claimed = await tx.stockInventorySession.updateMany({
          where: {id, status: {notIn: ['APPROVED', 'CANCELLED']}},
          data: {
            status: 'APPROVED',
            approvedByUserId: actor.userId,
            approvedByName: actor.name,
            approvedAt: new Date(),
          },
        });
        if (claimed.count !== 1) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: 'Este inventário já foi aprovado ou cancelado simultaneamente.',
          });
        }

        const movementType: StockMovementType = session.isOpeningBalance
          ? 'OPENING_BALANCE'
          : 'ADJUSTMENT';

        for (const line of session.lines) {
          if (line.countedQty === null) continue;
          const finalCount = line.recountQty ?? line.countedQty;

          if (line.itemScope === 'PRODUCT' && line.productId) {
            const prod = await tx.product.findUnique({where: {id: line.productId}});
            if (!prod) continue;
            const delta = finalCount - prod.currentStockQty;
            if (delta !== 0 || session.isOpeningBalance) {
              await tx.product.update({
                where: {id: prod.id},
                data: {currentStockQty: finalCount, lastMovedAt: new Date()},
              });
              await tx.stockMovement.create({
                data: {
                  itemScope: 'PRODUCT',
                  productId: prod.id,
                  movementType,
                  quantityDelta: delta,
                  balanceAfter: finalCount,
                  unitCostCents: prod.costCents,
                  toLocation: prod.storeLocation,
                  reason: `${session.code}: ${justification}`,
                  documentRef: session.code,
                  originType: 'INVENTORY',
                  originId: session.id,
                  actorUserId: actor.userId,
                  actorName: actor.name,
                },
              });
            }
          } else if (line.itemScope === 'CONSUMABLE' && line.consumableId) {
            const cons = await tx.consumableItem.findUnique({where: {id: line.consumableId}});
            if (!cons) continue;
            const delta = finalCount - cons.currentStockQty;
            if (delta !== 0 || session.isOpeningBalance) {
              await tx.consumableItem.update({
                where: {id: cons.id},
                data: {currentStockQty: finalCount, lastMovedAt: new Date()},
              });
              await tx.stockMovement.create({
                data: {
                  itemScope: 'CONSUMABLE',
                  consumableId: cons.id,
                  movementType,
                  quantityDelta: delta,
                  balanceAfter: finalCount,
                  unitCostCents: cons.costCents,
                  toLocation: cons.location,
                  reason: `${session.code}: ${justification}`,
                  documentRef: session.code,
                  originType: 'INVENTORY',
                  originId: session.id,
                  actorUserId: actor.userId,
                  actorName: actor.name,
                },
              });
            }
          } else if (line.itemScope === 'RENTAL_UNIT' && line.rentalUnitId) {
            const unit = await tx.rentalUnit.findUnique({where: {id: line.rentalUnitId}});
            if (!unit) continue;

            // REGRA CRÍTICA (B): contagem física NÃO libera automaticamente peça ainda alugada, em limpeza ou manutenção!
            const isLockedOperational =
              unit.status === 'RENTED' ||
              unit.status === 'CLEANING' ||
              unit.status === 'MAINTENANCE';

            if (isLockedOperational) {
              await tx.stockInventoryCountLine.update({
                where: {id: line.id},
                data: {
                  rentalUnitCurrentStatus: unit.status,
                  rentalBlockReason:
                    'Bloqueio de segurança: peça ainda em locação/limpeza/manutenção não é liberada pela contagem física.',
                },
              });
            }

            await tx.stockMovement.create({
              data: {
                itemScope: 'RENTAL_UNIT',
                rentalUnitId: unit.id,
                movementType: 'ADJUSTMENT',
                quantityDelta: 0,
                balanceAfter: unit.status === 'AVAILABLE' ? 1 : 0,
                toLocation: unit.warehouseLocation,
                reason: isLockedOperational
                  ? `${session.code}: Conferência registrada mantendo status operacional ${unit.status}. ${justification}`
                  : `${session.code}: Conferência de acervo (${finalCount === 1 ? 'Localizada' : 'Não localizada'}). ${justification}`,
                documentRef: session.code,
                originType: 'INVENTORY',
                originId: session.id,
                actorUserId: actor.userId,
                actorName: actor.name,
              },
            });
          }
        }

        const approvedSession = await tx.stockInventorySession.findUniqueOrThrow({
          where: {id},
          include: {lines: true},
        });

        await writeAuditLog(tx, {
          actorUserId: actor.userId,
          actorName: actor.name,
          actorRole: actor.roleName,
          action: 'STOCK_INVENTORY_APPROVED',
          entityType: 'StockInventorySession',
          entityId: id,
          summary: `Inventário ${session.code} (${STOCK_SCOPE_LABELS[session.scope as StockScope]}) aprovado por ${actor.name}. Justificativa: ${justification}`,
          ipAddress: request.ip,
          requestId: request.id,
        });

        return approvedSession;
      });

      return reply.status(200).send({session: updated});
    },
  );

  // Relatórios separados (Posição, Curva ABC, Giro, Perdas e Itens a Vencer)
  app.get('/api/v1/inventory/reports', {preHandler: canView}, async (_request, reply) => {
    const today = todayIsoDateSP();
    const [products, consumables, rentalUnits, lots, movements, fixedAssets] = await Promise.all([
      prisma.product.findMany({where: {active: true}, orderBy: {name: 'asc'}, take: 500}),
      prisma.consumableItem.findMany({where: {active: true}, orderBy: {name: 'asc'}, take: 500}),
      prisma.rentalUnit.findMany({
        where: {active: true},
        include: {rentalModel: {select: {name: true, costCents: true}}},
        take: 500,
      }),
      prisma.inventoryLot.findMany({
        where: {active: true, remainingQty: {gt: 0}},
        include: {
          product: {select: {sku: true, name: true}},
          consumable: {select: {sku: true, name: true}},
        },
        orderBy: {expiresAt: 'asc'},
        take: 500,
      }),
      prisma.stockMovement.findMany({
        include: {
          product: {select: {sku: true, name: true}},
          consumable: {select: {sku: true, name: true}},
          rentalUnit: {select: {assetCode: true}},
        },
        orderBy: {createdAt: 'desc'},
        take: 300,
      }),
      prisma.fixedAsset.findMany({
        select: {id: true, status: true, acquisitionCostCents: true},
        take: 500,
      }),
    ]);

    // Curva ABC de mercadorias para venda (valor imobilizado)
    const productAbcRaw = computeAbcClassification(
      products.map((p) => ({id: p.id, valueCents: p.currentStockQty * p.costCents})),
    );
    const productById = new Map(products.map((p) => [p.id, p]));
    const abcProducts = productAbcRaw.map((row) => {
      const p = productById.get(row.id)!;
      return {
        ...row,
        sku: p.sku,
        name: p.name,
        qty: p.currentStockQty,
        unitCostCents: p.costCents,
      };
    });

    // Giro: produtos e consumíveis com movimentação recente vs sem movimentação
    const staleThreshold = new Date(Date.now() - 30 * 86_400_000);
    const lowTurnoverProducts = products
      .filter((p) => p.currentStockQty > 0 && (!p.lastMovedAt || p.lastMovedAt < staleThreshold))
      .map((p) => ({
        id: p.id,
        sku: p.sku,
        name: p.name,
        qty: p.currentStockQty,
        lastMovedAt: p.lastMovedAt?.toISOString() ?? null,
      }));

    // Perdas e avarias
    const lossAndDamageMovements = movements.filter(
      (m) => m.movementType === 'LOSS' || m.movementType === 'DAMAGE',
    );

    // Lotes a vencer / vencidos
    const expiringLots = lots
      .filter((l) => Boolean(l.expiresAt))
      .map((l) => ({
        ...l,
        itemCode: l.product?.sku ?? l.consumable?.sku ?? '',
        itemName: l.product?.name ?? l.consumable?.name ?? '',
        expiry: evaluateLotExpiration(l.expiresAt, today, 45),
      }));

    return reply.status(200).send({
      separatedPositions: {
        merchandiseProducts: {
          skuCount: products.length,
          totalQty: products.reduce((a, p) => a + p.currentStockQty, 0),
          totalCostCents: products.reduce((a, p) => a + p.currentStockQty * p.costCents, 0),
        },
        rentalAcervo: {
          unitCount: rentalUnits.length,
          availableCount: rentalUnits.filter((u) => u.status === 'AVAILABLE').length,
          rentedCount: rentalUnits.filter((u) => u.status === 'RENTED').length,
          maintenanceCount: rentalUnits.filter(
            (u) => u.status === 'MAINTENANCE' || u.status === 'CLEANING',
          ).length,
          totalCostCents: rentalUnits.reduce(
            (a, u) => a + (u.acquisitionCostCents || u.rentalModel.costCents || 0),
            0,
          ),
        },
        consumables: {
          itemCount: consumables.length,
          totalUsageUnits: consumables.reduce((a, c) => a + c.currentStockQty, 0),
          totalCostCents: consumables.reduce((a, c) => {
            const unitCost =
              c.conversionFactor > 1 ? Math.round(c.costCents / c.conversionFactor) : c.costCents;
            return a + c.currentStockQty * unitCost;
          }, 0),
        },
        fixedAssetsOwnUse: {
          assetCount: fixedAssets.filter((f) => f.status === 'IN_USE' || f.status === 'MAINTENANCE')
            .length,
          totalCostCents: fixedAssets
            .filter((f) => f.status === 'IN_USE' || f.status === 'MAINTENANCE')
            .reduce((a, f) => a + f.acquisitionCostCents, 0),
        },
      },
      abcProducts,
      lowTurnoverProducts,
      lossAndDamageMovements,
      expiringLots,
    });
  });

  app.get('/api/v1/inventory/reports/export', {preHandler: canView}, async (request, reply) => {
    const q = request.query as {scope?: string; format?: string};
    const scope = (q.scope ?? 'PRODUCT').toUpperCase();
    const format = (q.format ?? 'csv').toLowerCase();
    const today = todayIsoDateSP();

    let title = 'Relatorio de Estoque — Mercadorias para Venda';
    let headers: string[];
    let rows: Array<Array<string | number>>;

    if (scope === 'CONSUMABLE') {
      title = 'Relatorio de Estoque — Materiais Consumiveis';
      const items = await prisma.consumableItem.findMany({
        where: {active: true},
        orderBy: {name: 'asc'},
      });
      headers = ['Código', 'Nome', 'Categoria', 'Unid. Compra', 'Conversão', 'Saldo Atual', 'Mínimo', 'Local', 'Custo Un.'];
      rows = items.map((c) => [
        c.sku,
        c.name,
        c.categoryLabel,
        c.unit,
        `1 ${c.unit} = ${c.conversionFactor} ${c.usageUnit}`,
        `${c.currentStockQty} ${c.usageUnit}`,
        c.minStockQty,
        c.location || '-',
        formatBRL(c.costCents),
      ]);
    } else if (scope === 'RENTAL_ACERVO') {
      title = 'Relatorio de Acervo Fisico de Locacao';
      const units = await prisma.rentalUnit.findMany({
        where: {active: true},
        include: {rentalModel: {select: {code: true, name: true}}},
        orderBy: {assetCode: 'asc'},
      });
      headers = ['Patrimônio', 'Modelo', 'Cód. Modelo', 'Status', 'Local', 'Usos', 'Custo Aquis.'];
      rows = units.map((u) => [
        u.assetCode,
        u.rentalModel.name,
        u.rentalModel.code,
        u.status,
        u.warehouseLocation || '-',
        u.usageCount,
        formatBRL(u.acquisitionCostCents),
      ]);
    } else {
      const products = await prisma.product.findMany({
        where: {active: true},
        orderBy: {name: 'asc'},
      });
      headers = ['SKU', 'Produto', 'Unidade', 'Saldo Atual', 'Mínimo', 'Ponto Reposição', 'Local', 'Custo', 'Valor Estoque'];
      rows = products.map((p) => [
        p.sku,
        p.name,
        p.unit,
        p.currentStockQty,
        p.minStockQty,
        p.reorderPointQty,
        p.storeLocation || '-',
        formatBRL(p.costCents),
        formatBRL(p.currentStockQty * p.costCents),
      ]);
    }

    if (format === 'pdf') {
      const pdfBytes = generateTabularReportPdfBytes({
        title,
        generatedAtText: `Emissao: ${today}`,
        headers,
        rows,
      });
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `attachment; filename="zinc-estoque-${scope.toLowerCase()}-${today}.pdf"`)
        .send(Buffer.from(pdfBytes));
    }

    if (format === 'xlsx') {
      const bytes = generateXlsxBytes('Estoque_ZiNC', headers, rows);
      return reply
        .header(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        )
        .header('Content-Disposition', `attachment; filename="zinc-estoque-${scope.toLowerCase()}-${today}.xlsx"`)
        .send(Buffer.from(bytes));
    }

    const csv = generateCsvText(headers, rows);
    return reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="zinc-estoque-${scope.toLowerCase()}-${today}.csv"`)
      .send(csv);
  });

  app.patch(
    '/api/v1/inventory/products/:id/params',
    {preHandler: canAdjust},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const schema = z.object({
        minStockQty: z.number().int().min(0).optional(),
        reorderPointQty: z.number().int().min(0).optional(),
        targetMaxQty: z.number().int().min(0).optional(),
        storeLocation: z.string().trim().max(120).optional().nullable(),
        trackLots: z.boolean().optional(),
      });
      const parsed = schema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Parâmetros de estoque inválidos.',
        });
      }
      const existing = await prisma.product.findUnique({where: {id}});
      if (!existing) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Produto não encontrado.',
          statusCode: 404,
        });
      }
      const data = parsed.data;
      const updated = await prisma.product.update({
        where: {id},
        data: {
          minStockQty: data.minStockQty ?? existing.minStockQty,
          reorderPointQty: data.reorderPointQty ?? existing.reorderPointQty,
          targetMaxQty: data.targetMaxQty ?? existing.targetMaxQty,
          storeLocation:
            data.storeLocation !== undefined ? data.storeLocation || null : existing.storeLocation,
          trackLots: data.trackLots ?? existing.trackLots,
        },
      });
      return reply.status(200).send({product: updated});
    },
  );
}
