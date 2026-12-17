import type {Prisma, PrismaClient} from '@prisma/client';
import type {FastifyInstance} from 'fastify';
import {
  AppError,
  calculateMarginBpsFromPrices,
  calculateSuggestedSalePriceCents,
  ErrorCode,
  formatBRL,
  generateCsvText,
  getEffectiveProductPriceCents,
  normalizeCategoryPrefix,
  parseBRLToCents,
  SYSTEM_CONSTANTS,
} from '@zinc/shared';
import {z} from 'zod';
import {writeAuditLog} from '../security/audit.js';
import {requirePermission} from '../security/auth-middleware.js';
import {
  allocateNextSequenceCode,
  appendPriceHistoryEntry,
  isSafeRasterPhotoDataUrl,
  requireAnyPermission,
} from './catalog-helpers.js';

const categoryPayloadSchema = z.object({
  kind: z.enum(['PRODUCT', 'RENTAL', 'SERVICE']).default('PRODUCT'),
  parentId: z.string().trim().optional().nullable(),
  name: z.string().trim().min(2, 'Informe o nome da categoria ou subcategoria.').max(80),
  codePrefix: z.string().trim().max(12).optional().nullable(),
  iconName: z.string().trim().min(1).max(40).default('Package'),
  colorHex: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Cor inválida. Use formato #RRGGBB.')
    .default('#7C3AED'),
});

const photoInputSchema = z.object({
  caption: z.string().trim().max(120).optional().nullable(),
  dataUrl: z.string().refine((v) => isSafeRasterPhotoDataUrl(v), {
    message: 'Foto inválida ou muito grande. Envie PNG, JPEG ou WebP comprimido.',
  }),
});

const variantInputSchema = z.object({
  sku: z.string().trim().min(1, 'Informe o SKU da variação.').max(60),
  barcode: z.string().trim().max(60).optional().nullable(),
  color: z.string().trim().max(50).optional().nullable(),
  size: z.string().trim().max(50).optional().nullable(),
  modelName: z.string().trim().max(60).optional().nullable(),
  theme: z.string().trim().max(60).optional().nullable(),
  costCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).optional().nullable(),
  salePriceCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).optional().nullable(),
  stockQty: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_QTY).default(0),
  minStockQty: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_QTY).default(0),
});

const productPayloadSchema = z.object({
  sku: z.string().trim().max(60).optional().nullable(),
  name: z.string().trim().min(2, 'Informe o nome do produto.').max(140),
  description: z.string().trim().max(2000).optional().nullable(),
  categoryId: z.string().trim().optional().nullable(),
  subcategoryId: z.string().trim().optional().nullable(),
  brand: z.string().trim().max(80).optional().nullable(),
  unit: z.enum(['UNIDADE', 'PAR', 'CONJUNTO', 'PACOTE', 'METRO']).default('UNIDADE'),
  costCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).default(0),
  marginBps: z.number().int().min(-9900).max(500_000).optional().nullable(),
  salePriceCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).optional().nullable(),
  promoPriceCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).optional().nullable(),
  promoStartAt: z.string().trim().optional().nullable(),
  promoEndAt: z.string().trim().optional().nullable(),
  minStockQty: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_QTY).default(0),
  currentStockQty: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_QTY).default(0),
  storeLocation: z.string().trim().max(100).optional().nullable(),
  ncm: z.string().trim().max(16).optional().nullable(),
  cest: z.string().trim().max(16).optional().nullable(),
  fiscalOrigin: z.string().trim().max(4).optional().nullable(),
  cfop: z.string().trim().max(10).optional().nullable(),
  theme: z.string().trim().max(80).optional().nullable(),
  color: z.string().trim().max(60).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
  barcodes: z.array(z.string().trim().min(1).max(60)).max(15).optional().default([]),
  variants: z.array(variantInputSchema).max(60).optional().default([]),
  photos: z.array(photoInputSchema).max(8, 'Máximo de 8 fotos por produto.').optional().default([]),
});

const productImportRowSchema = z.object({
  rowNumber: z.number().int().min(1),
  sku: z.string().trim().optional().nullable(),
  barcode: z.string().trim().optional().nullable(),
  name: z.string().trim(),
  description: z.string().trim().optional().nullable(),
  categoryName: z.string().trim().optional().nullable(),
  brand: z.string().trim().optional().nullable(),
  unit: z.string().trim().optional().nullable(),
  cost: z.union([z.string(), z.number()]).optional().nullable(),
  salePrice: z.union([z.string(), z.number()]).optional().nullable(),
  currentStockQty: z.union([z.string(), z.number()]).optional().nullable(),
  minStockQty: z.union([z.string(), z.number()]).optional().nullable(),
  storeLocation: z.string().trim().optional().nullable(),
  theme: z.string().trim().optional().nullable(),
  color: z.string().trim().optional().nullable(),
  ncm: z.string().trim().optional().nullable(),
});

const productImportPayloadSchema = z.object({
  rows: z.array(productImportRowSchema).min(1).max(1000),
  skipDuplicates: z.boolean().optional().default(true),
});

function parseOptionalDate(raw: string | null | undefined): Date | null {
  if (!raw || !raw.trim()) return null;
  const parsed = new Date(raw.trim());
  if (Number.isNaN(parsed.getTime())) {
    throw new AppError({
      code: ErrorCode.VALIDATION_ERROR,
      message: `Data inválida: ${raw}`,
      statusCode: 400,
    });
  }
  return parsed;
}

function normalizeUnit(raw: string | null | undefined): 'UNIDADE' | 'PAR' | 'CONJUNTO' | 'PACOTE' | 'METRO' {
  const norm = (raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
  if (norm === 'PAR') return 'PAR';
  if (norm === 'CONJUNTO' || norm === 'CJ') return 'CONJUNTO';
  if (norm === 'PACOTE' || norm === 'PCT') return 'PACOTE';
  if (norm === 'METRO' || norm === 'M') return 'METRO';
  return 'UNIDADE';
}

const PRODUCT_INCLUDE = {
  category: true,
  subcategory: true,
  barcodes: {orderBy: {isPrimary: 'desc' as const}},
  variants: {where: {active: true}, orderBy: {sku: 'asc' as const}},
  photos: {orderBy: {sortOrder: 'asc' as const}},
} satisfies Prisma.ProductInclude;

type ProductFull = Prisma.ProductGetPayload<{include: typeof PRODUCT_INCLUDE}>;

function serializeProduct(p: ProductFull) {
  const effective = getEffectiveProductPriceCents(p);
  return {
    id: p.id,
    sku: p.sku,
    name: p.name,
    description: p.description,
    categoryId: p.categoryId,
    subcategoryId: p.subcategoryId,
    category: p.category,
    subcategory: p.subcategory,
    brand: p.brand,
    unit: p.unit,
    costCents: p.costCents,
    marginBps: p.marginBps,
    salePriceCents: p.salePriceCents,
    promoPriceCents: p.promoPriceCents,
    promoStartAt: p.promoStartAt?.toISOString() ?? null,
    promoEndAt: p.promoEndAt?.toISOString() ?? null,
    effectivePriceCents: effective.effectivePriceCents,
    isPromoActive: effective.isPromoActive,
    minStockQty: p.minStockQty,
    currentStockQty: p.currentStockQty,
    storeLocation: p.storeLocation,
    ncm: p.ncm,
    cest: p.cest,
    fiscalOrigin: p.fiscalOrigin,
    cfop: p.cfop,
    theme: p.theme,
    color: p.color,
    notes: p.notes,
    salesCount: p.salesCount,
    lastMovedAt: p.lastMovedAt?.toISOString() ?? null,
    active: p.active,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    barcodes: p.barcodes,
    variants: p.variants,
    photos: p.photos.map((ph) => ({
      id: ph.id,
      sortOrder: ph.sortOrder,
      caption: ph.caption,
      dataUrl: ph.dataUrl,
    })),
  };
}

export function registerCatalogProductRoutes(app: FastifyInstance, prisma: PrismaClient): void {
  // =========================================================================
  // CATEGORIAS E SUBCATEGORIAS DO CATÁLOGO
  // =========================================================================
  app.get(
    '/api/v1/catalog/categories',
    {preHandler: requireAnyPermission(prisma, ['catalog:view', 'rentals:catalog'])},
    async (request, reply) => {
      const q = request.query as {kind?: string; includeInactive?: string};
      const where: Prisma.CatalogCategoryWhereInput = {};
      if (q.kind && ['PRODUCT', 'RENTAL', 'SERVICE'].includes(q.kind.toUpperCase())) {
        where.kind = q.kind.toUpperCase();
      }
      if (q.includeInactive !== 'true') {
        where.active = true;
      }

      const items = await prisma.catalogCategory.findMany({
        where,
        include: {
          parent: true,
          children: {where: {active: true}, orderBy: {name: 'asc'}},
        },
        orderBy: [{parentId: 'asc'}, {name: 'asc'}],
        take: 500,
      });

      return reply.status(200).send({items});
    },
  );

  app.post(
    '/api/v1/catalog/categories',
    {preHandler: requirePermission(prisma, 'catalog:edit')},
    async (request, reply) => {
      const parsed = categoryPayloadSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados de categoria inválidos.',
          statusCode: 400,
        });
      }

      const data = parsed.data;
      if (data.parentId) {
        const parent = await prisma.catalogCategory.findUnique({where: {id: data.parentId}});
        if (!parent || parent.kind !== data.kind) {
          throw new AppError({
            code: ErrorCode.VALIDATION_ERROR,
            message: 'Categoria pai não encontrada para este tipo.',
            statusCode: 400,
          });
        }
      }

      const prefix = normalizeCategoryPrefix(data.codePrefix || data.name, 'ACE');
      const created = await prisma.catalogCategory.create({
        data: {
          kind: data.kind,
          parentId: data.parentId || null,
          name: data.name,
          codePrefix: prefix,
          iconName: data.iconName,
          colorHex: data.colorHex,
          active: true,
        },
        include: {parent: true, children: true},
      });

      await writeAuditLog(prisma, {
        actorUserId: request.authUser?.userId,
        actorName: request.authUser?.name,
        actorRole: request.authUser?.roleName,
        action: 'CATALOG_CATEGORY_CREATED',
        entityType: 'CATALOG_CATEGORY',
        entityId: created.id,
        summary: `Categoria criada (${created.kind}): ${created.name}`,
        after: created,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(201).send({category: created});
    },
  );

  app.put(
    '/api/v1/catalog/categories/:id',
    {preHandler: requirePermission(prisma, 'catalog:edit')},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const before = await prisma.catalogCategory.findUnique({where: {id}});
      if (!before) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Categoria não encontrada.',
          statusCode: 404,
        });
      }

      const parsed = categoryPayloadSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados de categoria inválidos.',
          statusCode: 400,
        });
      }

      const data = parsed.data;
      const updated = await prisma.catalogCategory.update({
        where: {id},
        data: {
          parentId: data.parentId && data.parentId !== id ? data.parentId : null,
          name: data.name,
          codePrefix: normalizeCategoryPrefix(data.codePrefix || data.name, before.codePrefix),
          iconName: data.iconName,
          colorHex: data.colorHex,
        },
        include: {parent: true, children: true},
      });

      await writeAuditLog(prisma, {
        actorUserId: request.authUser?.userId,
        actorName: request.authUser?.name,
        actorRole: request.authUser?.roleName,
        action: 'CATALOG_CATEGORY_UPDATED',
        entityType: 'CATALOG_CATEGORY',
        entityId: id,
        summary: `Categoria atualizada: ${updated.name}`,
        before,
        after: updated,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(200).send({category: updated});
    },
  );

  app.delete(
    '/api/v1/catalog/categories/:id',
    {preHandler: requirePermission(prisma, 'catalog:edit')},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const before = await prisma.catalogCategory.findUnique({where: {id}});
      if (!before) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Categoria não encontrada.',
          statusCode: 404,
        });
      }

      const updated = await prisma.catalogCategory.update({
        where: {id},
        data: {active: false},
      });

      await writeAuditLog(prisma, {
        actorUserId: request.authUser?.userId,
        actorName: request.authUser?.name,
        actorRole: request.authUser?.roleName,
        action: 'CATALOG_CATEGORY_DEACTIVATED',
        entityType: 'CATALOG_CATEGORY',
        entityId: id,
        summary: `Categoria inativada: ${before.name}`,
        before,
        after: updated,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(200).send({ok: true});
    },
  );

  // =========================================================================
  // PRODUTOS DE VENDA
  // =========================================================================
  app.get(
    '/api/v1/catalog/products',
    {preHandler: requirePermission(prisma, 'catalog:view')},
    async (request, reply) => {
      const q = request.query as {
        search?: string;
        categoryId?: string;
        lowStock?: string;
        promoOnly?: string;
        includeInactive?: string;
      };

      const where: Prisma.ProductWhereInput = {};
      if (q.includeInactive !== 'true') {
        where.active = true;
      }
      if (q.categoryId && q.categoryId !== 'ALL') {
        where.OR = [{categoryId: q.categoryId}, {subcategoryId: q.categoryId}];
      }
      if (q.search && q.search.trim()) {
        const term = q.search.trim();
        const searchOr: Prisma.ProductWhereInput[] = [
          {name: {contains: term}},
          {sku: {contains: term}},
          {brand: {contains: term}},
          {theme: {contains: term}},
          {barcodes: {some: {barcode: {contains: term}}}},
          {variants: {some: {OR: [{sku: {contains: term}}, {barcode: {contains: term}}]}}},
        ];
        if (where.OR) {
          where.AND = [{OR: where.OR}, {OR: searchOr}];
          delete where.OR;
        } else {
          where.OR = searchOr;
        }
      }

      const rows = await prisma.product.findMany({
        where,
        include: PRODUCT_INCLUDE,
        orderBy: [{updatedAt: 'desc'}, {name: 'asc'}],
        take: 500,
      });

      let serialized = rows.map(serializeProduct);
      if (q.lowStock === 'true') {
        serialized = serialized.filter((p) => p.currentStockQty <= p.minStockQty);
      }
      if (q.promoOnly === 'true') {
        serialized = serialized.filter((p) => p.isPromoActive);
      }

      return reply.status(200).send({
        items: serialized,
        total: serialized.length,
      });
    },
  );

  app.get(
    '/api/v1/catalog/products/export',
    {preHandler: requirePermission(prisma, 'catalog:view')},
    async (_request, reply) => {
      const rows = await prisma.product.findMany({
        where: {active: true},
        include: PRODUCT_INCLUDE,
        orderBy: {name: 'asc'},
        take: 5000,
      });

      const headers = [
        'SKU',
        'Nome',
        'Categoria',
        'Marca',
        'Unidade',
        'Custo',
        'Margem (%)',
        'Preço de Venda',
        'Preço Promocional',
        'Estoque Atual',
        'Estoque Mínimo',
        'Localização',
        'Códigos de Barras',
        'NCM',
      ];
      const csvRows = rows.map((r) => [
        r.sku,
        r.name,
        r.category?.name ?? '',
        r.brand ?? '',
        r.unit,
        formatBRL(r.costCents),
        `${(r.marginBps / 100).toFixed(2)}%`,
        formatBRL(r.salePriceCents),
        typeof r.promoPriceCents === 'number' ? formatBRL(r.promoPriceCents) : '',
        String(r.currentStockQty),
        String(r.minStockQty),
        r.storeLocation ?? '',
        r.barcodes.map((b) => b.barcode).join(' | '),
        r.ncm ?? '',
      ]);

      const csv = generateCsvText(headers, csvRows);
      return reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', 'attachment; filename="produtos-zinc-decoracoes.csv"')
        .send(csv);
    },
  );

  app.get(
    '/api/v1/catalog/products/:id',
    {preHandler: requirePermission(prisma, 'catalog:view')},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const item = await prisma.product.findUnique({
        where: {id},
        include: PRODUCT_INCLUDE,
      });
      if (!item) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Produto não encontrado.',
          statusCode: 404,
        });
      }
      return reply.status(200).send({product: serializeProduct(item)});
    },
  );

  app.post(
    '/api/v1/catalog/products',
    {preHandler: requirePermission(prisma, 'catalog:edit')},
    async (request, reply) => {
      const parsed = productPayloadSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados do produto inválidos.',
          statusCode: 400,
        });
      }

      const data = parsed.data;
      const promoStartAt = parseOptionalDate(data.promoStartAt);
      const promoEndAt = parseOptionalDate(data.promoEndAt);
      if (promoStartAt && promoEndAt && promoEndAt < promoStartAt) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'A data final da promoção deve ser maior ou igual à data inicial.',
          statusCode: 400,
        });
      }

      const costCents = data.costCents;
      const computedSalePrice =
        typeof data.salePriceCents === 'number'
          ? data.salePriceCents
          : calculateSuggestedSalePriceCents(costCents, data.marginBps ?? 0);
      const computedMarginBps =
        typeof data.marginBps === 'number' && typeof data.salePriceCents !== 'number'
          ? data.marginBps
          : calculateMarginBpsFromPrices(costCents, computedSalePrice);

      const cleanBarcodes = Array.from(new Set(data.barcodes.map((b) => b.trim()).filter(Boolean)));
      const actor = request.authUser;

      const created = await prisma.$transaction(async (tx) => {
        const sku = data.sku?.trim()
          ? data.sku.trim().toUpperCase()
          : await allocateNextSequenceCode(tx, 'PRODUTO', 'PRD-', 5);

        const dupSku = await tx.product.findUnique({where: {sku}});
        if (dupSku) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            message: `Já existe um produto cadastrado com o SKU ${sku}.`,
            statusCode: 409,
          });
        }

        for (const barcode of cleanBarcodes) {
          const dupBc = await tx.productBarcode.findUnique({where: {barcode}});
          if (dupBc) {
            throw new AppError({
              code: ErrorCode.CONFLICT,
              message: `O código de barras ${barcode} já está vinculado a outro produto.`,
              statusCode: 409,
            });
          }
        }

        const variantSkus = new Set<string>();
        for (const v of data.variants) {
          const vSku = v.sku.trim().toUpperCase();
          if (vSku === sku || variantSkus.has(vSku)) {
            throw new AppError({
              code: ErrorCode.CONFLICT,
              message: `SKU de variação duplicado: ${vSku}.`,
              statusCode: 409,
            });
          }
          variantSkus.add(vSku);
          const dupVariant = await tx.productVariant.findUnique({where: {sku: vSku}});
          if (dupVariant) {
            throw new AppError({
              code: ErrorCode.CONFLICT,
              message: `O SKU de variação ${vSku} já está em uso.`,
              statusCode: 409,
            });
          }
        }

        const product = await tx.product.create({
          data: {
            sku,
            name: data.name,
            description: data.description || null,
            categoryId: data.categoryId || null,
            subcategoryId: data.subcategoryId || null,
            brand: data.brand || null,
            unit: data.unit,
            costCents,
            marginBps: computedMarginBps,
            salePriceCents: computedSalePrice,
            promoPriceCents: data.promoPriceCents ?? null,
            promoStartAt,
            promoEndAt,
            minStockQty: data.minStockQty,
            currentStockQty: data.currentStockQty,
            storeLocation: data.storeLocation || null,
            ncm: data.ncm || null,
            cest: data.cest || null,
            fiscalOrigin: data.fiscalOrigin || null,
            cfop: data.cfop || null,
            theme: data.theme || null,
            color: data.color || null,
            notes: data.notes || null,
            lastMovedAt: new Date(),
            active: true,
            barcodes: {
              create: cleanBarcodes.map((barcode, idx) => ({
                barcode,
                isPrimary: idx === 0,
              })),
            },
            variants: {
              create: data.variants.map((v) => ({
                sku: v.sku.trim().toUpperCase(),
                barcode: v.barcode?.trim() || null,
                color: v.color || null,
                size: v.size || null,
                modelName: v.modelName || null,
                theme: v.theme || null,
                costCents: v.costCents ?? null,
                salePriceCents: v.salePriceCents ?? null,
                stockQty: v.stockQty,
                minStockQty: v.minStockQty,
                active: true,
              })),
            },
            photos: {
              create: data.photos.map((ph, idx) => ({
                sortOrder: idx,
                caption: ph.caption || null,
                dataUrl: ph.dataUrl,
              })),
            },
          },
          include: PRODUCT_INCLUDE,
        });

        await appendPriceHistoryEntry(tx, {
          itemType: 'PRODUCT',
          itemId: product.id,
          itemCode: product.sku,
          itemName: product.name,
          previousPriceCents: 0,
          newPriceCents: product.salePriceCents,
          previousPromoCents: null,
          newPromoCents: product.promoPriceCents,
          reason: 'Cadastro inicial do produto',
          actorUserId: actor?.userId,
          actorName: actor?.name,
        });

        return product;
      });

      await writeAuditLog(prisma, {
        actorUserId: actor?.userId,
        actorName: actor?.name,
        actorRole: actor?.roleName,
        action: 'PRODUCT_CREATED',
        entityType: 'PRODUCT',
        entityId: created.id,
        summary: `Produto cadastrado: ${created.sku} — ${created.name}`,
        after: {id: created.id, sku: created.sku, name: created.name, salePriceCents: created.salePriceCents},
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(201).send({product: serializeProduct(created)});
    },
  );

  app.put(
    '/api/v1/catalog/products/:id',
    {preHandler: requirePermission(prisma, 'catalog:edit')},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const before = await prisma.product.findUnique({
        where: {id},
        include: PRODUCT_INCLUDE,
      });
      if (!before) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Produto não encontrado.',
          statusCode: 404,
        });
      }

      const parsed = productPayloadSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados do produto inválidos.',
          statusCode: 400,
        });
      }

      const data = parsed.data;
      const promoStartAt = parseOptionalDate(data.promoStartAt);
      const promoEndAt = parseOptionalDate(data.promoEndAt);
      if (promoStartAt && promoEndAt && promoEndAt < promoStartAt) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'A data final da promoção deve ser maior ou igual à data inicial.',
          statusCode: 400,
        });
      }

      const sku = (data.sku?.trim() || before.sku).toUpperCase();
      const costCents = data.costCents;
      const computedSalePrice =
        typeof data.salePriceCents === 'number'
          ? data.salePriceCents
          : calculateSuggestedSalePriceCents(costCents, data.marginBps ?? before.marginBps);
      const computedMarginBps =
        typeof data.marginBps === 'number' && typeof data.salePriceCents !== 'number'
          ? data.marginBps
          : calculateMarginBpsFromPrices(costCents, computedSalePrice);
      const cleanBarcodes = Array.from(new Set(data.barcodes.map((b) => b.trim()).filter(Boolean)));
      const actor = request.authUser;

      const updated = await prisma.$transaction(async (tx) => {
        if (sku !== before.sku) {
          const dupSku = await tx.product.findUnique({where: {sku}});
          if (dupSku && dupSku.id !== id) {
            throw new AppError({
              code: ErrorCode.CONFLICT,
              message: `O SKU ${sku} já está em uso por outro produto.`,
              statusCode: 409,
            });
          }
        }

        for (const barcode of cleanBarcodes) {
          const dupBc = await tx.productBarcode.findUnique({where: {barcode}});
          if (dupBc && dupBc.productId !== id) {
            throw new AppError({
              code: ErrorCode.CONFLICT,
              message: `O código de barras ${barcode} já pertence a outro produto.`,
              statusCode: 409,
            });
          }
        }

        const variantSkus = new Set<string>();
        for (const v of data.variants) {
          const vSku = v.sku.trim().toUpperCase();
          if (vSku === sku || variantSkus.has(vSku)) {
            throw new AppError({
              code: ErrorCode.CONFLICT,
              message: `SKU de variação duplicado: ${vSku}.`,
              statusCode: 409,
            });
          }
          variantSkus.add(vSku);
          const dupVar = await tx.productVariant.findUnique({where: {sku: vSku}});
          if (dupVar && dupVar.productId !== id) {
            throw new AppError({
              code: ErrorCode.CONFLICT,
              message: `O SKU de variação ${vSku} já está cadastrado em outro item.`,
              statusCode: 409,
            });
          }
        }

        await tx.productBarcode.deleteMany({where: {productId: id}});
        await tx.productVariant.deleteMany({where: {productId: id}});
        await tx.catalogPhoto.deleteMany({where: {productId: id}});

        const saved = await tx.product.update({
          where: {id},
          data: {
            sku,
            name: data.name,
            description: data.description || null,
            categoryId: data.categoryId || null,
            subcategoryId: data.subcategoryId || null,
            brand: data.brand || null,
            unit: data.unit,
            costCents,
            marginBps: computedMarginBps,
            salePriceCents: computedSalePrice,
            promoPriceCents: data.promoPriceCents ?? null,
            promoStartAt,
            promoEndAt,
            minStockQty: data.minStockQty,
            // MED-01: edição cadastral preserva currentStockQty atual (ajustes auditados devem usar /api/v1/inventory/movements)
            currentStockQty: before.currentStockQty,
            storeLocation: data.storeLocation || null,
            ncm: data.ncm || null,
            cest: data.cest || null,
            fiscalOrigin: data.fiscalOrigin || null,
            cfop: data.cfop || null,
            theme: data.theme || null,
            color: data.color || null,
            notes: data.notes || null,
            barcodes: {
              create: cleanBarcodes.map((barcode, idx) => ({
                barcode,
                isPrimary: idx === 0,
              })),
            },
            variants: {
              create: data.variants.map((v) => ({
                sku: v.sku.trim().toUpperCase(),
                barcode: v.barcode?.trim() || null,
                color: v.color || null,
                size: v.size || null,
                modelName: v.modelName || null,
                theme: v.theme || null,
                costCents: v.costCents ?? null,
                salePriceCents: v.salePriceCents ?? null,
                stockQty: v.stockQty,
                minStockQty: v.minStockQty,
                active: true,
              })),
            },
            photos: {
              create: data.photos.map((ph, idx) => ({
                sortOrder: idx,
                caption: ph.caption || null,
                dataUrl: ph.dataUrl,
              })),
            },
          },
          include: PRODUCT_INCLUDE,
        });

        await appendPriceHistoryEntry(tx, {
          itemType: 'PRODUCT',
          itemId: saved.id,
          itemCode: saved.sku,
          itemName: saved.name,
          previousPriceCents: before.salePriceCents,
          newPriceCents: saved.salePriceCents,
          previousPromoCents: before.promoPriceCents,
          newPromoCents: saved.promoPriceCents,
          reason: 'Edição cadastral do produto',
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
          before.salePriceCents !== updated.salePriceCents
            ? 'PRODUCT_PRICE_CHANGED'
            : 'PRODUCT_UPDATED',
        entityType: 'PRODUCT',
        entityId: id,
        summary: `Produto atualizado: ${updated.sku} — ${updated.name}`,
        before: {salePriceCents: before.salePriceCents, promoPriceCents: before.promoPriceCents},
        after: {salePriceCents: updated.salePriceCents, promoPriceCents: updated.promoPriceCents},
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(200).send({product: serializeProduct(updated)});
    },
  );

  app.post(
    '/api/v1/catalog/products/:id/duplicate',
    {preHandler: requirePermission(prisma, 'catalog:edit')},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const source = await prisma.product.findUnique({
        where: {id},
        include: PRODUCT_INCLUDE,
      });
      if (!source) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Produto de origem não encontrado.',
          statusCode: 404,
        });
      }

      const actor = request.authUser;
      const duplicated = await prisma.$transaction(async (tx) => {
        const newSku = await allocateNextSequenceCode(tx, 'PRODUTO', 'PRD-', 5);
        return tx.product.create({
          data: {
            sku: newSku,
            name: `${source.name} (Cópia)`,
            description: source.description,
            categoryId: source.categoryId,
            subcategoryId: source.subcategoryId,
            brand: source.brand,
            unit: source.unit,
            costCents: source.costCents,
            marginBps: source.marginBps,
            salePriceCents: source.salePriceCents,
            promoPriceCents: source.promoPriceCents,
            promoStartAt: source.promoStartAt,
            promoEndAt: source.promoEndAt,
            minStockQty: source.minStockQty,
            currentStockQty: 0,
            storeLocation: source.storeLocation,
            ncm: source.ncm,
            cest: source.cest,
            fiscalOrigin: source.fiscalOrigin,
            cfop: source.cfop,
            theme: source.theme,
            color: source.color,
            notes: source.notes,
            active: true,
            variants: {
              create: source.variants.map((v, idx) => ({
                sku: `${newSku}-V${idx + 1}`,
                barcode: null,
                color: v.color,
                size: v.size,
                modelName: v.modelName,
                theme: v.theme,
                costCents: v.costCents,
                salePriceCents: v.salePriceCents,
                stockQty: 0,
                minStockQty: v.minStockQty,
                active: true,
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
          include: PRODUCT_INCLUDE,
        });
      });

      await writeAuditLog(prisma, {
        actorUserId: actor?.userId,
        actorName: actor?.name,
        actorRole: actor?.roleName,
        action: 'PRODUCT_DUPLICATED',
        entityType: 'PRODUCT',
        entityId: duplicated.id,
        summary: `Produto duplicado a partir de ${source.sku}: ${duplicated.sku} — ${duplicated.name}`,
        after: {sourceId: source.id, newSku: duplicated.sku},
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(201).send({product: serializeProduct(duplicated)});
    },
  );

  app.delete(
    '/api/v1/catalog/products/:id',
    {preHandler: requirePermission(prisma, 'catalog:edit')},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const before = await prisma.product.findUnique({where: {id}});
      if (!before) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Produto não encontrado.',
          statusCode: 404,
        });
      }

      const updated = await prisma.product.update({
        where: {id},
        data: {active: false},
      });

      await writeAuditLog(prisma, {
        actorUserId: request.authUser?.userId,
        actorName: request.authUser?.name,
        actorRole: request.authUser?.roleName,
        action: 'PRODUCT_DEACTIVATED',
        entityType: 'PRODUCT',
        entityId: id,
        summary: `Produto inativado: ${before.sku} — ${before.name}`,
        before,
        after: updated,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(200).send({ok: true});
    },
  );

  app.post(
    '/api/v1/catalog/products/import',
    {preHandler: requirePermission(prisma, 'catalog:edit')},
    async (request, reply) => {
      const parsed = productImportPayloadSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados de importação de produtos inválidos.',
          statusCode: 400,
        });
      }

      const {rows, skipDuplicates} = parsed.data;
      const errors: Array<{rowNumber: number; name: string; reason: string}> = [];
      let importedCount = 0;

      for (const row of rows) {
        const name = row.name.trim();
        if (name.length < 2) {
          errors.push({rowNumber: row.rowNumber, name: name || '(sem nome)', reason: 'Nome do produto obrigatório.'});
          continue;
        }

        const costCents =
          row.cost !== undefined && row.cost !== null && String(row.cost).trim() !== ''
            ? parseBRLToCents(row.cost) ?? 0
            : 0;
        const salePriceCents =
          row.salePrice !== undefined && row.salePrice !== null && String(row.salePrice).trim() !== ''
            ? parseBRLToCents(row.salePrice)
            : 0;

        if (salePriceCents === null || salePriceCents < 0) {
          errors.push({rowNumber: row.rowNumber, name, reason: 'Preço de venda inválido.'});
          continue;
        }

        const cleanSku = row.sku?.trim().toUpperCase() || null;
        const cleanBarcode = row.barcode?.trim() || null;

        if (cleanSku) {
          const dup = await prisma.product.findUnique({where: {sku: cleanSku}});
          if (dup) {
            if (skipDuplicates) {
              errors.push({
                rowNumber: row.rowNumber,
                name,
                reason: `SKU duplicado (${cleanSku}) — ignorado.`,
              });
              continue;
            }
          }
        }

        if (cleanBarcode) {
          const dupBc = await prisma.productBarcode.findUnique({where: {barcode: cleanBarcode}});
          if (dupBc) {
            errors.push({
              rowNumber: row.rowNumber,
              name,
              reason: `Código de barras duplicado (${cleanBarcode}).`,
            });
            continue;
          }
        }

        let categoryId: string | null = null;
        if (row.categoryName && row.categoryName.trim()) {
          const catName = row.categoryName.trim();
          const existingCat = await prisma.catalogCategory.findFirst({
            where: {kind: 'PRODUCT', name: catName, active: true},
          });
          if (existingCat) {
            categoryId = existingCat.id;
          } else {
            const newCat = await prisma.catalogCategory.create({
              data: {
                kind: 'PRODUCT',
                name: catName,
                codePrefix: normalizeCategoryPrefix(catName, 'PRD'),
                iconName: 'Package',
                colorHex: '#7C3AED',
              },
            });
            categoryId = newCat.id;
          }
        }

        const stockQty = Math.max(0, Math.floor(Number(row.currentStockQty ?? 0) || 0));
        const minStockQty = Math.max(0, Math.floor(Number(row.minStockQty ?? 0) || 0));

        await prisma.$transaction(async (tx) => {
          const finalSku = cleanSku || (await allocateNextSequenceCode(tx, 'PRODUTO', 'PRD-', 5));
          const created = await tx.product.create({
            data: {
              sku: finalSku,
              name,
              description: row.description?.trim() || null,
              categoryId,
              brand: row.brand?.trim() || null,
              unit: normalizeUnit(row.unit),
              costCents,
              marginBps: calculateMarginBpsFromPrices(costCents, salePriceCents),
              salePriceCents,
              currentStockQty: stockQty,
              minStockQty,
              storeLocation: row.storeLocation?.trim() || null,
              theme: row.theme?.trim() || null,
              color: row.color?.trim() || null,
              ncm: row.ncm?.trim() || null,
              lastMovedAt: new Date(),
              active: true,
              ...(cleanBarcode
                ? {barcodes: {create: [{barcode: cleanBarcode, isPrimary: true}]}}
                : {}),
            },
          });

          await appendPriceHistoryEntry(tx, {
            itemType: 'PRODUCT',
            itemId: created.id,
            itemCode: created.sku,
            itemName: created.name,
            previousPriceCents: 0,
            newPriceCents: created.salePriceCents,
            reason: 'Importação em lote de produtos',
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
        action: 'PRODUCT_BATCH_IMPORTED',
        entityType: 'PRODUCT',
        summary: `Importação de produtos: ${importedCount} importado(s), ${errors.length} erro(s)`,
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
