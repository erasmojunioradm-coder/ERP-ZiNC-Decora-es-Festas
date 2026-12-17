import type {Prisma, PrismaClient} from '@prisma/client';
import type {FastifyInstance} from 'fastify';
import {
  AppError,
  buildRentalQrPayload,
  calculateSuggestedRentalPriceCents,
  ErrorCode,
  formatBRL,
  generateCsvText,
  normalizeCategoryPrefix,
  parseBRLToCents,
  RENTAL_UNIT_STATUS_META,
  SYSTEM_CONSTANTS,
  type RentalUnitStatus,
} from '@zinc/shared';
import {z} from 'zod';
import {writeAuditLog} from '../security/audit.js';
import {
  allocateNextRentalAssetCode,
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

const rentalModelPayloadSchema = z.object({
  code: z.string().trim().max(60).optional().nullable(),
  name: z.string().trim().min(2, 'Informe o nome da peça de locação.').max(140),
  description: z.string().trim().max(2000).optional().nullable(),
  categoryId: z.string().trim().optional().nullable(),
  subcategoryId: z.string().trim().optional().nullable(),
  dimensions: z.string().trim().max(100).optional().nullable(),
  weightGrams: z.number().int().min(0).optional().nullable(),
  color: z.string().trim().max(60).optional().nullable(),
  sizeLabel: z.string().trim().max(60).optional().nullable(),
  modelSpec: z.string().trim().max(80).optional().nullable(),
  theme: z.string().trim().max(80).optional().nullable(),
  characterOrPrint: z.string().trim().max(80).optional().nullable(),
  material: z.string().trim().max(80).optional().nullable(),
  costCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).default(0),
  rentalPercentBps: z.number().int().min(0).max(500_000).default(3000),
  dailyPriceCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).optional().nullable(),
  weekendPriceCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).optional().nullable(),
  weekPriceCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).optional().nullable(),
  packagePriceCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).optional().nullable(),
  replacementValueCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).default(0),
  depositCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).default(0),
  lateFeeDailyCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).default(0),
  prepTurnoverHours: z.number().int().min(0).max(720).default(12),
  notes: z.string().trim().max(2000).optional().nullable(),
  photos: z.array(photoInputSchema).max(8, 'Máximo de 8 fotos por modelo.').optional().default([]),
  initialUnitsCount: z.number().int().min(0).max(50).optional().default(0),
  initialWarehouseLocation: z.string().trim().max(100).optional().nullable(),
});

const generateUnitsPayloadSchema = z.object({
  quantity: z.number().int().min(1, 'Informe pelo menos 1 unidade.').max(50, 'Máximo de 50 unidades por vez.'),
  warehouseLocation: z.string().trim().max(100).optional().nullable(),
  acquisitionCostCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).optional().nullable(),
  acquiredAt: z.string().trim().optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
});

const updateRentalUnitSchema = z.object({
  status: z.enum(['AVAILABLE', 'RENTED', 'MAINTENANCE', 'CLEANING', 'LOST', 'RETIRED']),
  warehouseLocation: z.string().trim().max(100).optional().nullable(),
  maintenanceCostCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).optional().default(0),
  notes: z.string().trim().max(1000).optional().nullable(),
});

const customerPriceSchema = z.object({
  customerId: z.string().trim().min(1, 'Selecione o cliente.'),
  dailyPriceCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS),
  weekendPriceCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).optional().nullable(),
  weekPriceCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
});

const rentalImportRowSchema = z.object({
  rowNumber: z.number().int().min(1),
  code: z.string().trim().optional().nullable(),
  name: z.string().trim(),
  description: z.string().trim().optional().nullable(),
  categoryName: z.string().trim().optional().nullable(),
  dimensions: z.string().trim().optional().nullable(),
  color: z.string().trim().optional().nullable(),
  theme: z.string().trim().optional().nullable(),
  characterOrPrint: z.string().trim().optional().nullable(),
  material: z.string().trim().optional().nullable(),
  cost: z.union([z.string(), z.number()]).optional().nullable(),
  dailyPrice: z.union([z.string(), z.number()]).optional().nullable(),
  replacementValue: z.union([z.string(), z.number()]).optional().nullable(),
  unitsCount: z.union([z.string(), z.number()]).optional().nullable(),
  warehouseLocation: z.string().trim().optional().nullable(),
});

const rentalImportPayloadSchema = z.object({
  rows: z.array(rentalImportRowSchema).min(1).max(500),
  skipDuplicates: z.boolean().optional().default(true),
});

const RENTAL_MODEL_INCLUDE = {
  category: true,
  subcategory: true,
  photos: {orderBy: {sortOrder: 'asc' as const}},
  units: {where: {active: true}, orderBy: {assetCode: 'asc' as const}},
  customerPrices: {
    include: {customer: {select: {id: true, name: true, document: true}}},
    orderBy: {updatedAt: 'desc' as const},
  },
} satisfies Prisma.RentalModelInclude;

type RentalModelFull = Prisma.RentalModelGetPayload<{include: typeof RENTAL_MODEL_INCLUDE}>;

function serializeRentalModel(model: RentalModelFull) {
  const statusCounts: Record<RentalUnitStatus, number> = {
    AVAILABLE: 0,
    RENTED: 0,
    MAINTENANCE: 0,
    CLEANING: 0,
    LOST: 0,
    RETIRED: 0,
  };
  for (const unit of model.units) {
    const key = (unit.status as RentalUnitStatus) in statusCounts ? (unit.status as RentalUnitStatus) : 'AVAILABLE';
    statusCounts[key]++;
  }

  return {
    id: model.id,
    code: model.code,
    name: model.name,
    description: model.description,
    categoryId: model.categoryId,
    subcategoryId: model.subcategoryId,
    category: model.category,
    subcategory: model.subcategory,
    dimensions: model.dimensions,
    weightGrams: model.weightGrams,
    color: model.color,
    sizeLabel: model.sizeLabel,
    modelSpec: model.modelSpec,
    theme: model.theme,
    characterOrPrint: model.characterOrPrint,
    material: model.material,
    costCents: model.costCents,
    rentalPercentBps: model.rentalPercentBps,
    suggestedDailyPriceCents: model.suggestedDailyPriceCents,
    dailyPriceCents: model.dailyPriceCents,
    weekendPriceCents: model.weekendPriceCents,
    weekPriceCents: model.weekPriceCents,
    packagePriceCents: model.packagePriceCents,
    replacementValueCents: model.replacementValueCents,
    depositCents: model.depositCents,
    lateFeeDailyCents: model.lateFeeDailyCents,
    prepTurnoverHours: model.prepTurnoverHours,
    totalRentalsCount: model.totalRentalsCount,
    lastRentedAt: model.lastRentedAt?.toISOString() ?? null,
    notes: model.notes,
    active: model.active,
    createdAt: model.createdAt.toISOString(),
    updatedAt: model.updatedAt.toISOString(),
    totalUnits: model.units.length,
    availableUnits: statusCounts.AVAILABLE,
    statusCounts,
    photos: model.photos.map((ph) => ({
      id: ph.id,
      sortOrder: ph.sortOrder,
      caption: ph.caption,
      dataUrl: ph.dataUrl,
    })),
    units: model.units.map((u) => ({
      id: u.id,
      rentalModelId: u.rentalModelId,
      assetCode: u.assetCode,
      qrCodePayload: u.qrCodePayload,
      status: u.status,
      acquiredAt: u.acquiredAt?.toISOString() ?? null,
      acquisitionCostCents: u.acquisitionCostCents,
      warehouseLocation: u.warehouseLocation,
      usageCount: u.usageCount,
      notes: u.notes,
      createdAt: u.createdAt.toISOString(),
      updatedAt: u.updatedAt.toISOString(),
    })),
    customerPrices: model.customerPrices.map((cp) => ({
      id: cp.id,
      rentalModelId: cp.rentalModelId,
      customerId: cp.customerId,
      customerName: cp.customer.name,
      customerDocument: cp.customer.document,
      dailyPriceCents: cp.dailyPriceCents,
      weekendPriceCents: cp.weekendPriceCents,
      weekPriceCents: cp.weekPriceCents,
      notes: cp.notes,
    })),
  };
}

function parseOptionalDate(raw: string | null | undefined): Date | null {
  if (!raw || !raw.trim()) return null;
  const parsed = new Date(raw.trim());
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

export function registerCatalogRentalRoutes(app: FastifyInstance, prisma: PrismaClient): void {
  // Listar modelos do acervo de locação
  app.get(
    '/api/v1/catalog/rentals',
    {preHandler: requireAnyPermission(prisma, ['rentals:catalog', 'catalog:view', 'rentals:view'])},
    async (request, reply) => {
      const q = request.query as {
        search?: string;
        categoryId?: string;
        theme?: string;
        color?: string;
        onlyAvailable?: string;
        includeInactive?: string;
      };

      const where: Prisma.RentalModelWhereInput = {};
      if (q.includeInactive !== 'true') where.active = true;
      if (q.categoryId && q.categoryId !== 'ALL') {
        where.OR = [{categoryId: q.categoryId}, {subcategoryId: q.categoryId}];
      }
      if (q.theme && q.theme.trim()) {
        where.theme = {contains: q.theme.trim()};
      }
      if (q.color && q.color.trim()) {
        where.color = {contains: q.color.trim()};
      }
      if (q.search && q.search.trim()) {
        const term = q.search.trim();
        const searchOr: Prisma.RentalModelWhereInput[] = [
          {name: {contains: term}},
          {code: {contains: term}},
          {theme: {contains: term}},
          {characterOrPrint: {contains: term}},
          {color: {contains: term}},
          {material: {contains: term}},
          {units: {some: {assetCode: {contains: term}}}},
        ];
        if (where.OR) {
          where.AND = [{OR: where.OR}, {OR: searchOr}];
          delete where.OR;
        } else {
          where.OR = searchOr;
        }
      }

      const rows = await prisma.rentalModel.findMany({
        where,
        include: RENTAL_MODEL_INCLUDE,
        orderBy: [{updatedAt: 'desc'}, {name: 'asc'}],
        take: 400,
      });

      let serialized = rows.map(serializeRentalModel);
      if (q.onlyAvailable === 'true') {
        serialized = serialized.filter((m) => m.availableUnits > 0);
      }

      return reply.status(200).send({
        items: serialized,
        total: serialized.length,
      });
    },
  );

  // Exportação CSV do acervo
  app.get(
    '/api/v1/catalog/rentals/export',
    {preHandler: requireAnyPermission(prisma, ['rentals:catalog', 'catalog:view'])},
    async (_request, reply) => {
      const rows = await prisma.rentalModel.findMany({
        where: {active: true},
        include: RENTAL_MODEL_INCLUDE,
        orderBy: {name: 'asc'},
        take: 2000,
      });

      const headers = [
        'Código',
        'Nome',
        'Categoria',
        'Tema',
        'Personagem/Estampa',
        'Cor',
        'Dimensões',
        'Material',
        'Custo',
        'Percentual Locação (%)',
        'Diária',
        'Fim de Semana',
        'Semana',
        'Valor de Reposição',
        'Caução',
        'Unidades Físicas',
        'Disponíveis',
        'Patrimônios',
      ];

      const csvRows = rows.map((r) => [
        r.code,
        r.name,
        r.category?.name ?? '',
        r.theme ?? '',
        r.characterOrPrint ?? '',
        r.color ?? '',
        r.dimensions ?? '',
        r.material ?? '',
        formatBRL(r.costCents),
        `${(r.rentalPercentBps / 100).toFixed(2)}%`,
        formatBRL(r.dailyPriceCents),
        typeof r.weekendPriceCents === 'number' ? formatBRL(r.weekendPriceCents) : '',
        typeof r.weekPriceCents === 'number' ? formatBRL(r.weekPriceCents) : '',
        formatBRL(r.replacementValueCents),
        formatBRL(r.depositCents),
        String(r.units.length),
        String(r.units.filter((u) => u.status === 'AVAILABLE').length),
        r.units.map((u) => u.assetCode).join(' | '),
      ]);

      const csv = generateCsvText(headers, csvRows);
      return reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', 'attachment; filename="acervo-locacao-zinc.csv"')
        .send(csv);
    },
  );

  // Detalhe de modelo de locação
  app.get(
    '/api/v1/catalog/rentals/:id',
    {preHandler: requireAnyPermission(prisma, ['rentals:catalog', 'catalog:view', 'rentals:view'])},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const item = await prisma.rentalModel.findUnique({
        where: {id},
        include: RENTAL_MODEL_INCLUDE,
      });
      if (!item) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Peça do acervo não encontrada.',
          statusCode: 404,
        });
      }
      return reply.status(200).send({rentalModel: serializeRentalModel(item)});
    },
  );

  // Criar modelo de locação (+ unidades patrimoniais iniciais opcionais)
  app.post(
    '/api/v1/catalog/rentals',
    {preHandler: requireAnyPermission(prisma, ['catalog:edit', 'rentals:edit'])},
    async (request, reply) => {
      const parsed = rentalModelPayloadSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados da peça de locação inválidos.',
          statusCode: 400,
        });
      }

      const data = parsed.data;
      const suggestedDaily = calculateSuggestedRentalPriceCents(data.costCents, data.rentalPercentBps);
      const finalDaily = typeof data.dailyPriceCents === 'number' ? data.dailyPriceCents : suggestedDaily;
      const actor = request.authUser;

      const created = await prisma.$transaction(async (tx) => {
        const code = data.code?.trim()
          ? data.code.trim().toUpperCase()
          : await allocateNextSequenceCode(tx, 'MODELO_LOCACAO', 'MOD-', 4);

        const dupCode = await tx.rentalModel.findUnique({where: {code}});
        if (dupCode) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            message: `Já existe uma peça de locação com o código ${code}.`,
            statusCode: 409,
          });
        }

        let categoryPrefix = 'ACE';
        if (data.categoryId) {
          const cat = await tx.catalogCategory.findUnique({where: {id: data.categoryId}});
          if (cat) {
            categoryPrefix = cat.codePrefix || normalizeCategoryPrefix(cat.name, 'ACE');
          }
        }

        const model = await tx.rentalModel.create({
          data: {
            code,
            name: data.name,
            description: data.description || null,
            categoryId: data.categoryId || null,
            subcategoryId: data.subcategoryId || null,
            dimensions: data.dimensions || null,
            weightGrams: data.weightGrams ?? null,
            color: data.color || null,
            sizeLabel: data.sizeLabel || null,
            modelSpec: data.modelSpec || null,
            theme: data.theme || null,
            characterOrPrint: data.characterOrPrint || null,
            material: data.material || null,
            costCents: data.costCents,
            rentalPercentBps: data.rentalPercentBps,
            suggestedDailyPriceCents: suggestedDaily,
            dailyPriceCents: finalDaily,
            weekendPriceCents: data.weekendPriceCents ?? null,
            weekPriceCents: data.weekPriceCents ?? null,
            packagePriceCents: data.packagePriceCents ?? null,
            replacementValueCents: data.replacementValueCents,
            depositCents: data.depositCents,
            lateFeeDailyCents: data.lateFeeDailyCents,
            prepTurnoverHours: data.prepTurnoverHours,
            notes: data.notes || null,
            active: true,
            photos: {
              create: data.photos.map((ph, idx) => ({
                sortOrder: idx,
                caption: ph.caption || null,
                dataUrl: ph.dataUrl,
              })),
            },
          },
        });

        for (let i = 0; i < data.initialUnitsCount; i++) {
          const allocated = await allocateNextRentalAssetCode(tx, categoryPrefix);
          const unit = await tx.rentalUnit.create({
            data: {
              rentalModelId: model.id,
              assetCode: allocated.assetCode,
              qrCodePayload: allocated.qrCodePayload,
              status: 'AVAILABLE',
              acquiredAt: new Date(),
              acquisitionCostCents: data.costCents,
              warehouseLocation: data.initialWarehouseLocation || null,
              active: true,
            },
          });
          await tx.rentalUnitEvent.create({
            data: {
              rentalUnitId: unit.id,
              eventType: 'CREATED',
              newStatus: 'AVAILABLE',
              costCents: data.costCents,
              notes: 'Unidade patrimonial gerada no cadastro da peça.',
              actorUserId: actor?.userId ?? null,
              actorName: actor?.name ?? null,
            },
          });
        }

        await appendPriceHistoryEntry(tx, {
          itemType: 'RENTAL_MODEL',
          itemId: model.id,
          itemCode: model.code,
          itemName: model.name,
          previousPriceCents: 0,
          newPriceCents: model.dailyPriceCents,
          reason: 'Cadastro inicial do modelo de locação',
          actorUserId: actor?.userId,
          actorName: actor?.name,
        });

        return tx.rentalModel.findUniqueOrThrow({
          where: {id: model.id},
          include: RENTAL_MODEL_INCLUDE,
        });
      });

      await writeAuditLog(prisma, {
        actorUserId: actor?.userId,
        actorName: actor?.name,
        actorRole: actor?.roleName,
        action: 'RENTAL_MODEL_CREATED',
        entityType: 'RENTAL_MODEL',
        entityId: created.id,
        summary: `Peça de locação cadastrada: ${created.code} — ${created.name} (${created.units.length} un.)`,
        after: {id: created.id, code: created.code, dailyPriceCents: created.dailyPriceCents},
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(201).send({rentalModel: serializeRentalModel(created)});
    },
  );

  // Atualizar modelo de locação
  app.put(
    '/api/v1/catalog/rentals/:id',
    {preHandler: requireAnyPermission(prisma, ['catalog:edit', 'rentals:edit'])},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const before = await prisma.rentalModel.findUnique({
        where: {id},
        include: RENTAL_MODEL_INCLUDE,
      });
      if (!before) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Peça do acervo não encontrada.',
          statusCode: 404,
        });
      }

      const parsed = rentalModelPayloadSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados inválidos.',
          statusCode: 400,
        });
      }

      const data = parsed.data;
      const code = (data.code?.trim() || before.code).toUpperCase();
      const suggestedDaily = calculateSuggestedRentalPriceCents(data.costCents, data.rentalPercentBps);
      const finalDaily = typeof data.dailyPriceCents === 'number' ? data.dailyPriceCents : suggestedDaily;
      const actor = request.authUser;

      const updated = await prisma.$transaction(async (tx) => {
        if (code !== before.code) {
          const dup = await tx.rentalModel.findUnique({where: {code}});
          if (dup && dup.id !== id) {
            throw new AppError({
              code: ErrorCode.CONFLICT,
              message: `O código ${code} já está em uso por outra peça.`,
              statusCode: 409,
            });
          }
        }

        await tx.catalogPhoto.deleteMany({where: {rentalModelId: id}});

        const saved = await tx.rentalModel.update({
          where: {id},
          data: {
            code,
            name: data.name,
            description: data.description || null,
            categoryId: data.categoryId || null,
            subcategoryId: data.subcategoryId || null,
            dimensions: data.dimensions || null,
            weightGrams: data.weightGrams ?? null,
            color: data.color || null,
            sizeLabel: data.sizeLabel || null,
            modelSpec: data.modelSpec || null,
            theme: data.theme || null,
            characterOrPrint: data.characterOrPrint || null,
            material: data.material || null,
            costCents: data.costCents,
            rentalPercentBps: data.rentalPercentBps,
            suggestedDailyPriceCents: suggestedDaily,
            dailyPriceCents: finalDaily,
            weekendPriceCents: data.weekendPriceCents ?? null,
            weekPriceCents: data.weekPriceCents ?? null,
            packagePriceCents: data.packagePriceCents ?? null,
            replacementValueCents: data.replacementValueCents,
            depositCents: data.depositCents,
            lateFeeDailyCents: data.lateFeeDailyCents,
            prepTurnoverHours: data.prepTurnoverHours,
            notes: data.notes || null,
            photos: {
              create: data.photos.map((ph, idx) => ({
                sortOrder: idx,
                caption: ph.caption || null,
                dataUrl: ph.dataUrl,
              })),
            },
          },
          include: RENTAL_MODEL_INCLUDE,
        });

        await appendPriceHistoryEntry(tx, {
          itemType: 'RENTAL_MODEL',
          itemId: saved.id,
          itemCode: saved.code,
          itemName: saved.name,
          previousPriceCents: before.dailyPriceCents,
          newPriceCents: saved.dailyPriceCents,
          reason: 'Edição do modelo de locação',
          actorUserId: actor?.userId,
          actorName: actor?.name,
        });

        return saved;
      });

      await writeAuditLog(prisma, {
        actorUserId: actor?.userId,
        actorName: actor?.name,
        actorRole: actor?.roleName,
        action:
          before.dailyPriceCents !== updated.dailyPriceCents
            ? 'RENTAL_PRICE_CHANGED'
            : 'RENTAL_MODEL_UPDATED',
        entityType: 'RENTAL_MODEL',
        entityId: id,
        summary: `Peça atualizada: ${updated.code} — ${updated.name}`,
        before: {dailyPriceCents: before.dailyPriceCents},
        after: {dailyPriceCents: updated.dailyPriceCents},
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(200).send({rentalModel: serializeRentalModel(updated)});
    },
  );

  // Duplicar modelo de locação
  app.post(
    '/api/v1/catalog/rentals/:id/duplicate',
    {preHandler: requireAnyPermission(prisma, ['catalog:edit', 'rentals:edit'])},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const source = await prisma.rentalModel.findUnique({
        where: {id},
        include: RENTAL_MODEL_INCLUDE,
      });
      if (!source) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Peça de origem não encontrada.',
          statusCode: 404,
        });
      }

      const actor = request.authUser;
      const duplicated = await prisma.$transaction(async (tx) => {
        const newCode = await allocateNextSequenceCode(tx, 'MODELO_LOCACAO', 'MOD-', 4);
        return tx.rentalModel.create({
          data: {
            code: newCode,
            name: `${source.name} (Cópia)`,
            description: source.description,
            categoryId: source.categoryId,
            subcategoryId: source.subcategoryId,
            dimensions: source.dimensions,
            weightGrams: source.weightGrams,
            color: source.color,
            sizeLabel: source.sizeLabel,
            modelSpec: source.modelSpec,
            theme: source.theme,
            characterOrPrint: source.characterOrPrint,
            material: source.material,
            costCents: source.costCents,
            rentalPercentBps: source.rentalPercentBps,
            suggestedDailyPriceCents: source.suggestedDailyPriceCents,
            dailyPriceCents: source.dailyPriceCents,
            weekendPriceCents: source.weekendPriceCents,
            weekPriceCents: source.weekPriceCents,
            packagePriceCents: source.packagePriceCents,
            replacementValueCents: source.replacementValueCents,
            depositCents: source.depositCents,
            lateFeeDailyCents: source.lateFeeDailyCents,
            prepTurnoverHours: source.prepTurnoverHours,
            notes: source.notes,
            active: true,
            photos: {
              create: source.photos.map((ph, idx) => ({
                sortOrder: idx,
                caption: ph.caption,
                dataUrl: ph.dataUrl,
              })),
            },
          },
          include: RENTAL_MODEL_INCLUDE,
        });
      });

      await writeAuditLog(prisma, {
        actorUserId: actor?.userId,
        actorName: actor?.name,
        actorRole: actor?.roleName,
        action: 'RENTAL_MODEL_DUPLICATED',
        entityType: 'RENTAL_MODEL',
        entityId: duplicated.id,
        summary: `Peça duplicada a partir de ${source.code}: ${duplicated.code}`,
        after: {sourceId: source.id, newCode: duplicated.code},
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(201).send({rentalModel: serializeRentalModel(duplicated)});
    },
  );

  // Inativar modelo
  app.delete(
    '/api/v1/catalog/rentals/:id',
    {preHandler: requireAnyPermission(prisma, ['catalog:edit', 'rentals:edit'])},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const before = await prisma.rentalModel.findUnique({where: {id}});
      if (!before) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Peça não encontrada.',
          statusCode: 404,
        });
      }

      const updated = await prisma.rentalModel.update({
        where: {id},
        data: {active: false},
      });

      await writeAuditLog(prisma, {
        actorUserId: request.authUser?.userId,
        actorName: request.authUser?.name,
        actorRole: request.authUser?.roleName,
        action: 'RENTAL_MODEL_DEACTIVATED',
        entityType: 'RENTAL_MODEL',
        entityId: id,
        summary: `Peça de locação inativada: ${before.code} — ${before.name}`,
        before,
        after: updated,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(200).send({ok: true});
    },
  );

  // Gerar N unidades físicas sequenciais com QR Code único (ex.: ARC-0001)
  app.post(
    '/api/v1/catalog/rentals/:id/units',
    {preHandler: requireAnyPermission(prisma, ['catalog:edit', 'rentals:edit'])},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const model = await prisma.rentalModel.findUnique({
        where: {id},
        include: {category: true},
      });
      if (!model) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Peça do acervo não encontrada.',
          statusCode: 404,
        });
      }

      const parsed = generateUnitsPayloadSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados de geração inválidos.',
          statusCode: 400,
        });
      }

      const data = parsed.data;
      const prefix = model.category?.codePrefix || normalizeCategoryPrefix(model.category?.name || model.name, 'ACE');
      const actor = request.authUser;
      const acquiredAt = parseOptionalDate(data.acquiredAt) ?? new Date();
      const acqCost = typeof data.acquisitionCostCents === 'number' ? data.acquisitionCostCents : model.costCents;

      const createdUnits = await prisma.$transaction(async (tx) => {
        const list = [];
        for (let i = 0; i < data.quantity; i++) {
          const allocated = await allocateNextRentalAssetCode(tx, prefix);
          const unit = await tx.rentalUnit.create({
            data: {
              rentalModelId: model.id,
              assetCode: allocated.assetCode,
              qrCodePayload: buildRentalQrPayload(allocated.assetCode),
              status: 'AVAILABLE',
              acquiredAt,
              acquisitionCostCents: acqCost,
              warehouseLocation: data.warehouseLocation || null,
              notes: data.notes || null,
              active: true,
            },
          });
          await tx.rentalUnitEvent.create({
            data: {
              rentalUnitId: unit.id,
              eventType: 'CREATED',
              newStatus: 'AVAILABLE',
              costCents: acqCost,
              notes: data.notes || 'Unidade patrimonial gerada em lote.',
              actorUserId: actor?.userId ?? null,
              actorName: actor?.name ?? null,
            },
          });
          list.push(unit);
        }
        return list;
      });

      await writeAuditLog(prisma, {
        actorUserId: actor?.userId,
        actorName: actor?.name,
        actorRole: actor?.roleName,
        action: 'RENTAL_UNITS_GENERATED',
        entityType: 'RENTAL_MODEL',
        entityId: model.id,
        summary: `${createdUnits.length} unidade(s) gerada(s) para ${model.name}: ${createdUnits.map((u) => u.assetCode).join(', ')}`,
        after: {codes: createdUnits.map((u) => u.assetCode)},
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(201).send({
        units: createdUnits,
      });
    },
  );

  // Atualizar status / manutenção / localização de unidade física
  app.patch(
    '/api/v1/catalog/rental-units/:unitId',
    {preHandler: requireAnyPermission(prisma, ['catalog:edit', 'rentals:edit'])},
    async (request, reply) => {
      const {unitId} = request.params as {unitId: string};
      const before = await prisma.rentalUnit.findUnique({where: {id: unitId}});
      if (!before) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Unidade física não encontrada.',
          statusCode: 404,
        });
      }

      const parsed = updateRentalUnitSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados de atualização inválidos.',
          statusCode: 400,
        });
      }

      const data = parsed.data;
      const actor = request.authUser;
      const eventType =
        data.maintenanceCostCents > 0 || data.status === 'MAINTENANCE'
          ? 'MAINTENANCE'
          : data.status === 'CLEANING'
            ? 'CLEANING'
            : data.status !== before.status
              ? 'STATUS_CHANGE'
              : 'NOTE';

      const updated = await prisma.$transaction(async (tx) => {
        const saved = await tx.rentalUnit.update({
          where: {id: unitId},
          data: {
            status: data.status,
            warehouseLocation:
              data.warehouseLocation !== undefined ? data.warehouseLocation || null : before.warehouseLocation,
            notes: data.notes !== undefined ? data.notes || null : before.notes,
          },
        });

        await tx.rentalUnitEvent.create({
          data: {
            rentalUnitId: unitId,
            eventType,
            previousStatus: before.status,
            newStatus: data.status,
            costCents: data.maintenanceCostCents,
            notes:
              data.notes ||
              `Status alterado para ${RENTAL_UNIT_STATUS_META[data.status].label}.`,
            actorUserId: actor?.userId ?? null,
            actorName: actor?.name ?? null,
          },
        });

        return saved;
      });

      await writeAuditLog(prisma, {
        actorUserId: actor?.userId,
        actorName: actor?.name,
        actorRole: actor?.roleName,
        action: 'RENTAL_UNIT_UPDATED',
        entityType: 'RENTAL_UNIT',
        entityId: unitId,
        summary: `Patrimônio ${updated.assetCode}: ${before.status} -> ${updated.status}${data.maintenanceCostCents > 0 ? ` (Custo: ${formatBRL(data.maintenanceCostCents)})` : ''}`,
        before: {status: before.status, warehouseLocation: before.warehouseLocation},
        after: {status: updated.status, warehouseLocation: updated.warehouseLocation, costCents: data.maintenanceCostCents},
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(200).send({unit: updated});
    },
  );

  // Histórico de manutenção e uso da unidade física
  app.get(
    '/api/v1/catalog/rental-units/:unitId/history',
    {preHandler: requireAnyPermission(prisma, ['rentals:catalog', 'catalog:view', 'rentals:view'])},
    async (request, reply) => {
      const {unitId} = request.params as {unitId: string};
      const unit = await prisma.rentalUnit.findUnique({
        where: {id: unitId},
        include: {
          rentalModel: {select: {id: true, code: true, name: true}},
          events: {orderBy: {createdAt: 'desc'}, take: 200},
        },
      });
      if (!unit) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Unidade patrimonial não encontrada.',
          statusCode: 404,
        });
      }

      const totalMaintenanceCostCents = unit.events
        .filter((ev) => ev.eventType !== 'CREATED')
        .reduce((acc, ev) => acc + (ev.costCents || 0), 0);

      return reply.status(200).send({
        unit: {
          id: unit.id,
          assetCode: unit.assetCode,
          qrCodePayload: unit.qrCodePayload,
          status: unit.status,
          usageCount: unit.usageCount,
          warehouseLocation: unit.warehouseLocation,
          rentalModel: unit.rentalModel,
        },
        totalMaintenanceCostCents,
        events: unit.events.map((ev) => ({
          id: ev.id,
          eventType: ev.eventType,
          previousStatus: ev.previousStatus,
          newStatus: ev.newStatus,
          costCents: ev.costCents,
          notes: ev.notes,
          actorName: ev.actorName,
          createdAt: ev.createdAt.toISOString(),
        })),
      });
    },
  );

  // Preços específicos por cliente para o modelo de locação
  app.put(
    '/api/v1/catalog/rentals/:id/customer-prices',
    {preHandler: requireAnyPermission(prisma, ['catalog:edit', 'rentals:edit'])},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const model = await prisma.rentalModel.findUnique({where: {id}});
      if (!model) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Peça de locação não encontrada.',
          statusCode: 404,
        });
      }

      const parsed = customerPriceSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados de preço por cliente inválidos.',
          statusCode: 400,
        });
      }

      const data = parsed.data;
      const customer = await prisma.customer.findUnique({where: {id: data.customerId}});
      if (!customer) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Cliente selecionado não encontrado.',
          statusCode: 404,
        });
      }

      const saved = await prisma.rentalCustomerPrice.upsert({
        where: {
          rentalModelId_customerId: {
            rentalModelId: id,
            customerId: data.customerId,
          },
        },
        create: {
          rentalModelId: id,
          customerId: data.customerId,
          dailyPriceCents: data.dailyPriceCents,
          weekendPriceCents: data.weekendPriceCents ?? null,
          weekPriceCents: data.weekPriceCents ?? null,
          notes: data.notes || null,
        },
        update: {
          dailyPriceCents: data.dailyPriceCents,
          weekendPriceCents: data.weekendPriceCents ?? null,
          weekPriceCents: data.weekPriceCents ?? null,
          notes: data.notes || null,
        },
        include: {customer: {select: {id: true, name: true, document: true}}},
      });

      await writeAuditLog(prisma, {
        actorUserId: request.authUser?.userId,
        actorName: request.authUser?.name,
        actorRole: request.authUser?.roleName,
        action: 'RENTAL_CUSTOMER_PRICE_SAVED',
        entityType: 'RENTAL_MODEL',
        entityId: id,
        summary: `Preço específico para ${customer.name} em ${model.name}: ${formatBRL(saved.dailyPriceCents)}/dia`,
        after: saved,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(200).send({
        customerPrice: {
          id: saved.id,
          rentalModelId: saved.rentalModelId,
          customerId: saved.customerId,
          customerName: saved.customer.name,
          customerDocument: saved.customer.document,
          dailyPriceCents: saved.dailyPriceCents,
          weekendPriceCents: saved.weekendPriceCents,
          weekPriceCents: saved.weekPriceCents,
          notes: saved.notes,
        },
      });
    },
  );

  app.delete(
    '/api/v1/catalog/rentals/:id/customer-prices/:priceId',
    {preHandler: requireAnyPermission(prisma, ['catalog:edit', 'rentals:edit'])},
    async (request, reply) => {
      const {id, priceId} = request.params as {id: string; priceId: string};
      const existing = await prisma.rentalCustomerPrice.findFirst({
        where: {id: priceId, rentalModelId: id},
      });
      if (!existing) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Preço específico não encontrado.',
          statusCode: 404,
        });
      }
      await prisma.rentalCustomerPrice.delete({where: {id: priceId}});
      return reply.status(200).send({ok: true});
    },
  );

  // Importação em lote de peças de locação (CSV/Excel)
  app.post(
    '/api/v1/catalog/rentals/import',
    {preHandler: requireAnyPermission(prisma, ['catalog:edit', 'rentals:edit'])},
    async (request, reply) => {
      const parsed = rentalImportPayloadSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados de importação inválidos.',
          statusCode: 400,
        });
      }

      const {rows, skipDuplicates} = parsed.data;
      const errors: Array<{rowNumber: number; name: string; reason: string}> = [];
      let importedCount = 0;

      for (const row of rows) {
        const name = row.name.trim();
        if (name.length < 2) {
          errors.push({rowNumber: row.rowNumber, name: name || '(sem nome)', reason: 'Nome da peça obrigatório.'});
          continue;
        }

        const costCents =
          row.cost !== undefined && row.cost !== null && String(row.cost).trim() !== ''
            ? parseBRLToCents(row.cost) ?? 0
            : 0;
        const dailyPriceCents =
          row.dailyPrice !== undefined && row.dailyPrice !== null && String(row.dailyPrice).trim() !== ''
            ? parseBRLToCents(row.dailyPrice) ?? 0
            : calculateSuggestedRentalPriceCents(costCents, 3000);
        const replacementValueCents =
          row.replacementValue !== undefined &&
          row.replacementValue !== null &&
          String(row.replacementValue).trim() !== ''
            ? parseBRLToCents(row.replacementValue) ?? costCents
            : costCents;

        const cleanCode = row.code?.trim().toUpperCase() || null;
        if (cleanCode) {
          const dup = await prisma.rentalModel.findUnique({where: {code: cleanCode}});
          if (dup && skipDuplicates) {
            errors.push({rowNumber: row.rowNumber, name, reason: `Código duplicado (${cleanCode}) — ignorado.`});
            continue;
          }
        }

        let categoryId: string | null = null;
        let prefix = 'ACE';
        if (row.categoryName && row.categoryName.trim()) {
          const catName = row.categoryName.trim();
          const existingCat = await prisma.catalogCategory.findFirst({
            where: {kind: 'RENTAL', name: catName, active: true},
          });
          if (existingCat) {
            categoryId = existingCat.id;
            prefix = existingCat.codePrefix;
          } else {
            prefix = normalizeCategoryPrefix(catName, 'ACE');
            const newCat = await prisma.catalogCategory.create({
              data: {
                kind: 'RENTAL',
                name: catName,
                codePrefix: prefix,
                iconName: 'Sparkles',
                colorHex: '#7C3AED',
              },
            });
            categoryId = newCat.id;
          }
        }

        const unitsCount = Math.min(30, Math.max(0, Math.floor(Number(row.unitsCount ?? 1) || 0)));

        await prisma.$transaction(async (tx) => {
          const finalCode = cleanCode || (await allocateNextSequenceCode(tx, 'MODELO_LOCACAO', 'MOD-', 4));
          const created = await tx.rentalModel.create({
            data: {
              code: finalCode,
              name,
              description: row.description?.trim() || null,
              categoryId,
              dimensions: row.dimensions?.trim() || null,
              color: row.color?.trim() || null,
              theme: row.theme?.trim() || null,
              characterOrPrint: row.characterOrPrint?.trim() || null,
              material: row.material?.trim() || null,
              costCents,
              rentalPercentBps: costCents > 0 ? Math.round((dailyPriceCents / costCents) * 10_000) : 3000,
              suggestedDailyPriceCents: dailyPriceCents,
              dailyPriceCents,
              replacementValueCents,
              active: true,
            },
          });

          for (let i = 0; i < unitsCount; i++) {
            const allocated = await allocateNextRentalAssetCode(tx, prefix);
            const u = await tx.rentalUnit.create({
              data: {
                rentalModelId: created.id,
                assetCode: allocated.assetCode,
                qrCodePayload: allocated.qrCodePayload,
                status: 'AVAILABLE',
                acquiredAt: new Date(),
                acquisitionCostCents: costCents,
                warehouseLocation: row.warehouseLocation?.trim() || null,
                active: true,
              },
            });
            await tx.rentalUnitEvent.create({
              data: {
                rentalUnitId: u.id,
                eventType: 'CREATED',
                newStatus: 'AVAILABLE',
                costCents,
                notes: 'Unidade gerada via importação em lote.',
                actorUserId: request.authUser?.userId ?? null,
                actorName: request.authUser?.name ?? null,
              },
            });
          }

          await appendPriceHistoryEntry(tx, {
            itemType: 'RENTAL_MODEL',
            itemId: created.id,
            itemCode: created.code,
            itemName: created.name,
            previousPriceCents: 0,
            newPriceCents: created.dailyPriceCents,
            reason: 'Importação em lote de acervo',
            actorUserId: request.authUser?.userId,
            actorName: request.authUser?.name,
          });
        });

        importedCount++;
      }

      await writeAuditLog(prisma, {
        actorUserId: request.authUser?.userId,
        actorName: request.authUser?.name,
        actorRole: request.authUser?.roleName,
        action: 'RENTAL_BATCH_IMPORTED',
        entityType: 'RENTAL_MODEL',
        summary: `Importação de acervo: ${importedCount} importado(s), ${errors.length} erro(s)`,
        after: {totalRows: rows.length, importedCount, errorCount: errors.length},
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(200).send({
        totalRows: rows.length,
        importedCount,
        errorCount: errors.length,
        errors,
      });
    },
  );
}
