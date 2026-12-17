import type {Prisma, PrismaClient} from '@prisma/client';
import type {FastifyInstance} from 'fastify';
import {
  AppError,
  ASSET_ACCOUNTING_NOTICE,
  calculateAssetDepreciation,
  ErrorCode,
  evaluateFixedAssetAlerts,
  FIXED_ASSET_CATEGORY_LABELS,
  FIXED_ASSET_CONSERVATION_LABELS,
  FIXED_ASSET_STATUS_META,
  formatBRL,
  generateCsvText,
  generateLabelsPdfBytes,
  generateTabularReportPdfBytes,
  generateXlsxBytes,
  sanitizeFilenameForHeader,
  SYSTEM_CONSTANTS,
  todayIsoDateSP,
  type FixedAssetCategory,
  type FixedAssetConservation,
  type FixedAssetStatus,
} from '@zinc/shared';
import {z} from 'zod';
import {writeAuditLog} from '../security/audit.js';
import {runSerializedWriteTx} from '../security/tx-lock.js';
import {
  allocateNextSequenceCode,
  isSafeRasterPhotoDataUrl,
  requireAnyPermission,
} from './catalog-helpers.js';

const isoDateOptionalSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Informe a data no formato AAAA-MM-DD.')
  .optional()
  .nullable()
  .or(z.literal('').transform(() => null));

const fixedAssetPayloadSchema = z.object({
  assetCode: z.string().trim().max(40).optional().nullable(),
  description: z.string().trim().min(2, 'Informe a descrição do bem patrimonial.').max(180),
  category: z
    .enum([
      'COMPUTADOR_TI',
      'IMPRESSORA_PDV',
      'MOVEL_EXPOSITOR',
      'MAQUINA_FERRAMENTA',
      'VEICULO',
      'ELETRO_REFRIGERACAO',
      'OUTRO',
    ])
    .default('OUTRO'),
  brand: z.string().trim().max(80).optional().nullable(),
  modelName: z.string().trim().max(100).optional().nullable(),
  serialNumber: z.string().trim().max(100).optional().nullable(),
  photoDataUrl: z
    .string()
    .refine((v) => isSafeRasterPhotoDataUrl(v), {
      message: 'Foto inválida ou muito grande. Envie PNG, JPEG ou WebP comprimido.',
    })
    .optional()
    .nullable(),
  acquiredAt: isoDateOptionalSchema,
  supplierId: z.string().trim().optional().nullable(),
  supplierName: z.string().trim().max(140).optional().nullable(),
  purchaseDocument: z.string().trim().max(120).optional().nullable(),
  acquisitionCostCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).default(0),
  residualValueCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).default(0),
  usefulLifeMonths: z.number().int().min(1).max(1200).default(60),
  depreciationMethod: z.enum(['LINEAR', 'ACCELERATED', 'NONE']).default('LINEAR'),
  depreciationRateBpsAnnual: z.number().int().min(0).max(100_000).optional().nullable(),
  location: z.string().trim().min(2, 'Informe a localização do bem na loja.').max(120),
  responsibleEmployeeId: z.string().trim().optional().nullable(),
  responsibleName: z.string().trim().max(120).optional().nullable(),
  conservationState: z.enum(['NOVO', 'BOM', 'REGULAR', 'RUIM', 'INSERVIVEL']).default('BOM'),
  warrantyUntil: isoDateOptionalSchema,
  warrantyNotes: z.string().trim().max(500).optional().nullable(),
  insurancePolicy: z.string().trim().max(120).optional().nullable(),
  insuranceCompany: z.string().trim().max(120).optional().nullable(),
  insuranceExpiresAt: isoDateOptionalSchema,
  insuredValueCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).optional().nullable(),
  nextReviewDate: isoDateOptionalSchema,
  notes: z.string().trim().max(2000).optional().nullable(),
});

const moveAssetSchema = z.object({
  toLocation: z.string().trim().min(2).max(120).optional().nullable(),
  responsibleEmployeeId: z.string().trim().optional().nullable(),
  toResponsible: z.string().trim().max(120).optional().nullable(),
  conservationState: z.enum(['NOVO', 'BOM', 'REGULAR', 'RUIM', 'INSERVIVEL']).optional(),
  eventType: z
    .enum([
      'MOVEMENT_LOCATION',
      'CHANGE_RESPONSIBLE',
      'MAINTENANCE_START',
      'MAINTENANCE_RETURN',
      'INSURANCE_WARRANTY_UPDATE',
    ])
    .default('MOVEMENT_LOCATION'),
  costCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).default(0),
  justification: z.string().trim().min(3, 'Informe o motivo da movimentação.').max(1000),
});

const adjustAssetSchema = z.object({
  status: z.enum(['IN_USE', 'MAINTENANCE', 'RETIRED', 'SOLD', 'LOST']),
  conservationState: z.enum(['NOVO', 'BOM', 'REGULAR', 'RUIM', 'INSERVIVEL']).optional(),
  location: z.string().trim().max(120).optional().nullable(),
  acquisitionCostCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).optional(),
  residualValueCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).optional(),
  usefulLifeMonths: z.number().int().min(1).max(1200).optional(),
  depreciationMethod: z.enum(['LINEAR', 'ACCELERATED', 'NONE']).optional(),
  justification: z
    .string()
    .trim()
    .min(5, 'Justificativa obrigatória para baixa ou ajuste patrimonial.')
    .max(1200),
});

const createAssetInventorySessionSchema = z.object({
  title: z.string().trim().min(3, 'Informe o título da conferência patrimonial.').max(140),
  locationFilter: z.string().trim().max(120).optional().nullable(),
  responsibleName: z.string().trim().min(2, 'Informe o responsável pela conferência.').max(120),
  referenceDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  notes: z.string().trim().max(1000).optional().nullable(),
});

const scanAssetInventorySchema = z.object({
  scannedCode: z.string().trim().min(1, 'Leia ou digite o código patrimonial / QR.'),
  foundLocation: z.string().trim().min(1, 'Informe o local encontrado.').max(120),
  foundConservation: z.enum(['NOVO', 'BOM', 'REGULAR', 'RUIM', 'INSERVIVEL']).default('BOM'),
  resolutionNotes: z.string().trim().max(600).optional().nullable(),
});

const approveAssetInventorySchema = z.object({
  justification: z
    .string()
    .trim()
    .min(4, 'Informe a justificativa para aprovação e atualização do inventário patrimonial.')
    .max(1000),
  applyDivergences: z.boolean().default(true),
});

/**
 * Regra C: garante que código patrimonial de bem de uso próprio não colida com mercadoria, acervo de locação ou consumível.
 */
export async function ensureCodeDoesNotConflictAcrossClasses(
  tx: Prisma.TransactionClient | PrismaClient,
  code: string,
  allowedClass: 'FIXED_ASSET' | 'PRODUCT' | 'RENTAL_UNIT' | 'CONSUMABLE',
): Promise<void> {
  const clean = code.trim().toUpperCase();
  if (!clean) return;

  if (allowedClass !== 'FIXED_ASSET') {
    const asset = await tx.fixedAsset.findFirst({
      where: {OR: [{assetCode: clean}, {qrCodePayload: clean}]},
      select: {assetCode: true, description: true},
    });
    if (asset) {
      throw new AppError({
        code: ErrorCode.CONFLICT,
        message: `Conflito de classificação (Regra anti-duplicação): o código "${clean}" já pertence ao Patrimônio de Uso Próprio (${asset.assetCode} - ${asset.description}).`,
        statusCode: 409,
      });
    }
  }

  if (allowedClass !== 'PRODUCT') {
    const product = await tx.product.findFirst({
      where: {sku: clean},
      select: {sku: true, name: true},
    });
    const barcode = await tx.productBarcode.findFirst({
      where: {barcode: clean},
      select: {barcode: true, product: {select: {name: true}}},
    });
    if (product || barcode) {
      throw new AppError({
        code: ErrorCode.CONFLICT,
        message: `Conflito de classificação (Regra anti-duplicação): o código "${clean}" já pertence a uma Mercadoria de Venda (${product?.name ?? barcode?.product.name}).`,
        statusCode: 409,
      });
    }
  }

  if (allowedClass !== 'RENTAL_UNIT') {
    const unit = await tx.rentalUnit.findFirst({
      where: {OR: [{assetCode: clean}, {qrCodePayload: clean}]},
      select: {assetCode: true, rentalModel: {select: {name: true}}},
    });
    if (unit) {
      throw new AppError({
        code: ErrorCode.CONFLICT,
        message: `Conflito de classificação (Regra anti-duplicação): o código "${clean}" já pertence ao Acervo de Locação (${unit.assetCode} - ${unit.rentalModel.name}).`,
        statusCode: 409,
      });
    }
  }

  if (allowedClass !== 'CONSUMABLE') {
    const consumable = await tx.consumableItem.findFirst({
      where: {OR: [{sku: clean}, {barcode: clean}]},
      select: {sku: true, name: true},
    });
    if (consumable) {
      throw new AppError({
        code: ErrorCode.CONFLICT,
        message: `Conflito de classificação (Regra anti-duplicação): o código "${clean}" já pertence a um Material Consumível (${consumable.sku} - ${consumable.name}).`,
        statusCode: 409,
      });
    }
  }
}

function normalizeAssetQrInput(raw: string): string {
  const trimmed = raw.trim().toUpperCase();
  if (trimmed.startsWith('ZINC-BEM:')) {
    return trimmed.slice('ZINC-BEM:'.length).trim();
  }
  return trimmed;
}

export function registerFixedAssetRoutes(app: FastifyInstance, prisma: PrismaClient): void {
  const canView = requireAnyPermission(prisma, ['assets:view', 'assets:edit', 'assets:adjust']);
  const canEdit = requireAnyPermission(prisma, ['assets:edit', 'assets:adjust']);
  const canAdjust = requireAnyPermission(prisma, ['assets:adjust', 'approvals:manage']);

  app.get('/api/v1/fixed-assets', {preHandler: canView}, async (request, reply) => {
    const q = request.query as {
      q?: string;
      category?: string;
      location?: string;
      status?: string;
      conservationState?: string;
      referenceDate?: string;
    };
    const refDate =
      q.referenceDate && /^\d{4}-\d{2}-\d{2}$/.test(q.referenceDate)
        ? q.referenceDate
        : todayIsoDateSP();

    const search = (q.q ?? '').trim();
    const where: Prisma.FixedAssetWhereInput = {};
    if (q.category && q.category !== 'ALL') where.category = q.category;
    if (q.location && q.location !== 'ALL') where.location = q.location;
    if (q.status && q.status !== 'ALL') where.status = q.status;
    if (q.conservationState && q.conservationState !== 'ALL') {
      where.conservationState = q.conservationState;
    }
    if (search) {
      where.OR = [
        {assetCode: {contains: search}},
        {description: {contains: search}},
        {brand: {contains: search}},
        {modelName: {contains: search}},
        {serialNumber: {contains: search}},
        {responsibleName: {contains: search}},
        {location: {contains: search}},
      ];
    }

    const [rows, suppliers, employees, distinctLocs] = await Promise.all([
      prisma.fixedAsset.findMany({
        where,
        include: {
          supplier: {select: {id: true, name: true}},
          responsible: {select: {id: true, name: true}},
        },
        orderBy: [{status: 'asc'}, {assetCode: 'asc'}],
        take: 500,
      }),
      prisma.supplier.findMany({
        where: {active: true},
        select: {id: true, name: true},
        orderBy: {name: 'asc'},
        take: 500,
      }),
      prisma.employee.findMany({
        where: {active: true},
        select: {id: true, name: true, jobTitle: true},
        orderBy: {name: 'asc'},
        take: 500,
      }),
      prisma.fixedAsset.findMany({
        select: {location: true},
        distinct: ['location'],
        orderBy: {location: 'asc'},
        take: 500,
      }),
    ]);

    const assets = rows.map((row) => {
      const depreciation = calculateAssetDepreciation(row, refDate);
      const alerts = evaluateFixedAssetAlerts(row, refDate);
      return {
        ...row,
        supplierName: row.supplier?.name ?? row.supplierName,
        responsibleName: row.responsible?.name ?? row.responsibleName,
        categoryLabel:
          FIXED_ASSET_CATEGORY_LABELS[row.category as FixedAssetCategory] ?? row.category,
        conservationLabel:
          FIXED_ASSET_CONSERVATION_LABELS[row.conservationState as FixedAssetConservation] ??
          row.conservationState,
        statusMeta:
          FIXED_ASSET_STATUS_META[row.status as FixedAssetStatus] ??
          FIXED_ASSET_STATUS_META.IN_USE,
        depreciation,
        alerts,
      };
    });

    const summary = assets.reduce(
      (acc, asset) => {
        const isOperational = asset.status === 'IN_USE' || asset.status === 'MAINTENANCE';
        if (isOperational) {
          acc.activeCount += 1;
          acc.totalAcquisitionCostCents += asset.acquisitionCostCents;
          acc.totalAccumulatedDepreciationCents += asset.depreciation.accumulatedDepreciationCents;
          acc.totalBookValueCents += asset.depreciation.bookValueCents;
        }
        if (asset.status === 'MAINTENANCE') acc.maintenanceCount += 1;
        if (asset.status === 'RETIRED' || asset.status === 'SOLD' || asset.status === 'LOST') {
          acc.retiredOrWrittenOffCount += 1;
        }
        acc.alertsCount += asset.alerts.length;
        return acc;
      },
      {
        totalCount: assets.length,
        activeCount: 0,
        maintenanceCount: 0,
        retiredOrWrittenOffCount: 0,
        totalAcquisitionCostCents: 0,
        totalAccumulatedDepreciationCents: 0,
        totalBookValueCents: 0,
        alertsCount: 0,
      },
    );

    return reply.status(200).send({
      assets,
      summary,
      referenceDate: refDate,
      accountingNotice: ASSET_ACCOUNTING_NOTICE,
      metadata: {
        suppliers,
        employees,
        locations: distinctLocs.map((l) => l.location).filter(Boolean),
      },
    });
  });

  app.get('/api/v1/fixed-assets/export', {preHandler: canView}, async (request, reply) => {
    const q = request.query as {
      format?: string;
      status?: string;
      category?: string;
      referenceDate?: string;
    };
    const format = (q.format ?? 'csv').toLowerCase();
    const refDate =
      q.referenceDate && /^\d{4}-\d{2}-\d{2}$/.test(q.referenceDate)
        ? q.referenceDate
        : todayIsoDateSP();

    const where: Prisma.FixedAssetWhereInput = {};
    if (q.status && q.status !== 'ALL') where.status = q.status;
    if (q.category && q.category !== 'ALL') where.category = q.category;

    const rows = await prisma.fixedAsset.findMany({
      where,
      include: {
        supplier: {select: {name: true}},
        responsible: {select: {name: true}},
      },
      orderBy: [{assetCode: 'asc'}],
      take: 2000,
    });

    const headers = [
      'Código',
      'Descrição',
      'Categoria',
      'Marca/Modelo',
      'Nº Série',
      'Data Aquisição',
      'Documento',
      'Fornecedor',
      'Localização',
      'Responsável',
      'Estado',
      'Situação',
      'Custo Aquisição',
      'Valor Residual',
      'Depreciação Acumulada',
      'Valor Contábil',
      'Apólice Seguro',
      'Venc. Seguro',
    ];

    let totalCost = 0;
    let totalDep = 0;
    let totalBook = 0;

    const dataRows = rows.map((row) => {
      const dep = calculateAssetDepreciation(row, refDate);
      totalCost += row.acquisitionCostCents;
      totalDep += dep.accumulatedDepreciationCents;
      totalBook += dep.bookValueCents;
      return [
        row.assetCode,
        row.description,
        FIXED_ASSET_CATEGORY_LABELS[row.category as FixedAssetCategory] ?? row.category,
        [row.brand, row.modelName].filter(Boolean).join(' ') || '-',
        row.serialNumber || '-',
        row.acquiredAt || '-',
        row.purchaseDocument || '-',
        row.supplier?.name ?? row.supplierName ?? '-',
        row.location,
        row.responsible?.name ?? row.responsibleName ?? '-',
        FIXED_ASSET_CONSERVATION_LABELS[row.conservationState as FixedAssetConservation] ??
          row.conservationState,
        FIXED_ASSET_STATUS_META[row.status as FixedAssetStatus]?.label ?? row.status,
        formatBRL(row.acquisitionCostCents),
        formatBRL(row.residualValueCents),
        formatBRL(dep.accumulatedDepreciationCents),
        formatBRL(dep.bookValueCents),
        row.insurancePolicy || '-',
        row.insuranceExpiresAt || '-',
      ];
    });

    if (format === 'pdf') {
      const pdfBytes = generateTabularReportPdfBytes({
        title: 'Inventario Patrimonial — Bens de Uso Proprio',
        subtitle: `Data base: ${refDate} · ${rows.length} bem(ns) listado(s)`,
        generatedAtText: `Emissao: ${todayIsoDateSP()}`,
        headers: [
          'Codigo',
          'Descricao',
          'Categoria',
          'Local',
          'Responsavel',
          'Situacao',
          'Custo Aquis.',
          'Deprec. Acum.',
          'Valor Contabil',
          'Seguro',
        ],
        rows: rows.map((row) => {
          const dep = calculateAssetDepreciation(row, refDate);
          return [
            row.assetCode,
            row.description,
            FIXED_ASSET_CATEGORY_LABELS[row.category as FixedAssetCategory] ?? row.category,
            row.location,
            row.responsible?.name ?? row.responsibleName ?? '-',
            FIXED_ASSET_STATUS_META[row.status as FixedAssetStatus]?.label ?? row.status,
            formatBRL(row.acquisitionCostCents),
            formatBRL(dep.accumulatedDepreciationCents),
            formatBRL(dep.bookValueCents),
            row.insurancePolicy ? `${row.insurancePolicy} (${row.insuranceExpiresAt || ''})` : '-',
          ];
        }),
        summaryLines: [
          `Totais consolidados (data-base ${refDate}): Custo de aquisicao ${formatBRL(totalCost)} | Depreciacao acumulada ${formatBRL(totalDep)} | Valor contabil liquido ${formatBRL(totalBook)}`,
        ],
        disclaimer: ASSET_ACCOUNTING_NOTICE,
        colWeights: [0.8, 1.8, 1.3, 1.0, 1.0, 0.9, 1.0, 1.0, 1.0, 1.1],
      });

      const safePdfName = sanitizeFilenameForHeader(`zinc-patrimonio-${refDate}.pdf`);
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `attachment; filename="${safePdfName}"`)
        .send(Buffer.from(pdfBytes));
    }

    if (format === 'xlsx') {
      const xlsxRows = [
        ...dataRows,
        ['AVISO CONTÁBIL', ASSET_ACCOUNTING_NOTICE],
      ];
      const bytes = generateXlsxBytes('Patrimonio_ZiNC', headers, xlsxRows);
      const safeXlsxName = sanitizeFilenameForHeader(`zinc-patrimonio-${refDate}.xlsx`);
      return reply
        .header(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        )
        .header('Content-Disposition', `attachment; filename="${safeXlsxName}"`)
        .send(Buffer.from(bytes));
    }

    const csv = generateCsvText(headers, [...dataRows, ['AVISO CONTÁBIL', ASSET_ACCOUNTING_NOTICE]]);
    const safeCsvName = sanitizeFilenameForHeader(`zinc-patrimonio-${refDate}.csv`);
    return reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="${safeCsvName}"`)
      .send(csv);
  });

  app.post('/api/v1/fixed-assets/labels-pdf', {preHandler: canView}, async (request, reply) => {
    const body = (request.body ?? {}) as {assetIds?: string[]};
    const ids = Array.isArray(body.assetIds) ? body.assetIds.filter(Boolean) : [];
    const assets = await prisma.fixedAsset.findMany({
      where: ids.length > 0 ? {id: {in: ids}} : {status: {in: ['IN_USE', 'MAINTENANCE']}},
      orderBy: {assetCode: 'asc'},
      take: 210,
    });

    const pdfBytes = generateLabelsPdfBytes(
      assets.map((asset) => ({
        kind: 'FIXED_ASSET',
        code: asset.assetCode,
        qrValue: asset.qrCodePayload,
        title: asset.description,
        subtitle: [asset.brand, asset.modelName].filter(Boolean).join(' ') || asset.category,
        location: asset.location,
      })),
    );

    return reply
      .header('Content-Type', 'application/pdf')
      .header('Content-Disposition', 'attachment; filename="etiquetas-patrimonio-zinc.pdf"')
      .send(Buffer.from(pdfBytes));
  });

  // Inventário físico periódico de patrimônio (rotas estáticas antes de /:id)
  app.get('/api/v1/fixed-assets/inventory-sessions', {preHandler: canView}, async (_request, reply) => {
    const sessions = await prisma.fixedAssetInventorySession.findMany({
      include: {
        items: {
          orderBy: {checkedAt: 'desc'},
        },
      },
      orderBy: {createdAt: 'desc'},
      take: 100,
    });

    return reply.status(200).send({
      sessions: sessions.map((s) => {
        const counts = {
          total: s.items.length,
          matched: s.items.filter((i) => i.divergenceType === 'MATCHED').length,
          notFound: s.items.filter((i) => i.divergenceType === 'NOT_FOUND').length,
          locationDivergence: s.items.filter((i) => i.divergenceType === 'LOCATION_DIVERGENCE').length,
          stateDivergence: s.items.filter((i) => i.divergenceType === 'STATE_DIVERGENCE').length,
          unregistered: s.items.filter((i) => i.divergenceType === 'UNREGISTERED_FOUND').length,
        };
        return {...s, counts};
      }),
    });
  });

  app.get(
    '/api/v1/fixed-assets/inventory-sessions/:id',
    {preHandler: canView},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const session = await prisma.fixedAssetInventorySession.findUnique({
        where: {id},
        include: {
          items: {
            include: {
              fixedAsset: {
                select: {
                  id: true,
                  assetCode: true,
                  description: true,
                  location: true,
                  conservationState: true,
                  status: true,
                },
              },
            },
            orderBy: [{divergenceType: 'asc'}, {scannedCode: 'asc'}],
          },
        },
      });
      if (!session) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Sessão de inventário patrimonial não encontrada.',
          statusCode: 404,
        });
      }
      return reply.status(200).send({session});
    },
  );

  app.post(
    '/api/v1/fixed-assets/inventory-sessions',
    {preHandler: canEdit},
    async (request, reply) => {
      const parsed = createAssetInventorySessionSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados inválidos para iniciar conferência.',
        });
      }
      const data = parsed.data;
      const actor = request.authUser!;

      const session = await runSerializedWriteTx(prisma, async (tx) => {
        const code = await allocateNextSequenceCode(tx, 'INVENTARIO_PAT', 'INVP-', 5);
        const whereAsset: Prisma.FixedAssetWhereInput = {
          status: {in: ['IN_USE', 'MAINTENANCE']},
        };
        if (data.locationFilter && data.locationFilter !== 'ALL') {
          whereAsset.location = data.locationFilter;
        }
        const expectedAssets = await tx.fixedAsset.findMany({
          where: whereAsset,
          orderBy: {assetCode: 'asc'},
        });

        const created = await tx.fixedAssetInventorySession.create({
          data: {
            code,
            title: data.title,
            locationFilter: data.locationFilter || null,
            responsibleName: data.responsibleName,
            referenceDate: data.referenceDate ?? todayIsoDateSP(),
            status: 'IN_PROGRESS',
            notes: data.notes || null,
            createdByUserId: actor.userId,
            createdByName: actor.name,
            items: {
              create: expectedAssets.map((a) => ({
                fixedAssetId: a.id,
                scannedCode: a.assetCode,
                expectedDescription: a.description,
                expectedLocation: a.location,
                expectedConservation: a.conservationState,
                divergenceType: 'NOT_FOUND',
                isMatched: false,
              })),
            },
          },
          include: {items: true},
        });

        await writeAuditLog(tx, {
          actorUserId: actor.userId,
          actorName: actor.name,
          actorRole: actor.roleName,
          action: 'FIXED_ASSET_INVENTORY_CREATED',
          entityType: 'FixedAssetInventorySession',
          entityId: created.id,
          summary: `Iniciado inventário patrimonial ${created.code} (${created.title}) com ${expectedAssets.length} bem(ns) esperado(s).`,
          ipAddress: request.ip,
          requestId: request.id,
        });

        return created;
      });

      return reply.status(201).send({session});
    },
  );

  app.post(
    '/api/v1/fixed-assets/inventory-sessions/:id/scan',
    {preHandler: canEdit},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const parsed = scanAssetInventorySchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados de leitura inválidos.',
        });
      }
      const data = parsed.data;
      const actor = request.authUser!;
      const normalizedCode = normalizeAssetQrInput(data.scannedCode);

      const session = await prisma.fixedAssetInventorySession.findUnique({where: {id}});
      if (!session) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Sessão de inventário patrimonial não encontrada.',
          statusCode: 404,
        });
      }
      if (session.status === 'APPROVED' || session.status === 'CANCELLED') {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Esta conferência patrimonial já foi encerrada.',
        });
      }

      const asset = await prisma.fixedAsset.findFirst({
        where: {
          OR: [{assetCode: normalizedCode}, {qrCodePayload: data.scannedCode.trim().toUpperCase()}],
        },
      });

      if (!asset) {
        // Bem encontrado sem cadastro no sistema
        const existingUnreg = await prisma.fixedAssetInventoryItem.findFirst({
          where: {sessionId: id, fixedAssetId: null, scannedCode: normalizedCode},
        });

        const item = existingUnreg
          ? await prisma.fixedAssetInventoryItem.update({
              where: {id: existingUnreg.id},
              data: {
                foundLocation: data.foundLocation,
                foundConservation: data.foundConservation,
                divergenceType: 'UNREGISTERED_FOUND',
                isMatched: false,
                resolutionNotes: data.resolutionNotes || 'Bem localizado sem cadastro prévio',
                checkedByUserId: actor.userId,
                checkedByName: actor.name,
                checkedAt: new Date(),
              },
            })
          : await prisma.fixedAssetInventoryItem.create({
              data: {
                sessionId: id,
                scannedCode: normalizedCode,
                foundLocation: data.foundLocation,
                foundConservation: data.foundConservation,
                divergenceType: 'UNREGISTERED_FOUND',
                isMatched: false,
                resolutionNotes: data.resolutionNotes || 'Bem localizado sem cadastro prévio',
                checkedByUserId: actor.userId,
                checkedByName: actor.name,
                checkedAt: new Date(),
              },
            });

        return reply.status(200).send({item});
      }

      const locationDiff =
        asset.location.trim().toLowerCase() !== data.foundLocation.trim().toLowerCase();
      const stateDiff = asset.conservationState !== data.foundConservation;
      const divergenceType = locationDiff
        ? 'LOCATION_DIVERGENCE'
        : stateDiff
          ? 'STATE_DIVERGENCE'
          : 'MATCHED';

      const existingLine = await prisma.fixedAssetInventoryItem.findFirst({
        where: {sessionId: id, fixedAssetId: asset.id},
      });

      const item = existingLine
        ? await prisma.fixedAssetInventoryItem.update({
            where: {id: existingLine.id},
            data: {
              foundLocation: data.foundLocation,
              foundConservation: data.foundConservation,
              divergenceType,
              isMatched: divergenceType === 'MATCHED',
              resolutionNotes: data.resolutionNotes || null,
              checkedByUserId: actor.userId,
              checkedByName: actor.name,
              checkedAt: new Date(),
            },
          })
        : await prisma.fixedAssetInventoryItem.create({
            data: {
              sessionId: id,
              fixedAssetId: asset.id,
              scannedCode: asset.assetCode,
              expectedDescription: asset.description,
              expectedLocation: asset.location,
              foundLocation: data.foundLocation,
              expectedConservation: asset.conservationState,
              foundConservation: data.foundConservation,
              divergenceType,
              isMatched: divergenceType === 'MATCHED',
              resolutionNotes: data.resolutionNotes || null,
              checkedByUserId: actor.userId,
              checkedByName: actor.name,
              checkedAt: new Date(),
            },
          });

      return reply.status(200).send({item});
    },
  );

  app.post(
    '/api/v1/fixed-assets/inventory-sessions/:id/approve',
    {preHandler: canAdjust},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const parsed = approveAssetInventorySchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Informe a justificativa de aprovação.',
        });
      }
      const data = parsed.data;
      const actor = request.authUser!;

      const updated = await runSerializedWriteTx(prisma, async (tx) => {
        const session = await tx.fixedAssetInventorySession.findUnique({
          where: {id},
          include: {items: true},
        });
        if (!session) {
          throw new AppError({
            code: ErrorCode.NOT_FOUND,
            message: 'Sessão de inventário patrimonial não encontrada.',
            statusCode: 404,
          });
        }
        if (session.status === 'APPROVED' || session.status === 'CANCELLED') {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: 'Este inventário patrimonial já foi aprovado ou encerrado.',
          });
        }

        const now = new Date();
        const claim = await tx.fixedAssetInventorySession.updateMany({
          where: {id, status: {notIn: ['APPROVED', 'CANCELLED']}},
          data: {
            status: 'APPROVED',
            approvedByUserId: actor.userId,
            approvedByName: actor.name,
            approvedAt: now,
          },
        });
        if (claim.count !== 1) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: 'Este inventário patrimonial já foi aprovado simultaneamente.',
          });
        }

        for (const item of session.items) {
          if (!item.fixedAssetId) continue;
          const asset = await tx.fixedAsset.findUnique({where: {id: item.fixedAssetId}});
          if (!asset) continue;

          if (item.divergenceType === 'NOT_FOUND') {
            await tx.fixedAssetEvent.create({
              data: {
                fixedAssetId: asset.id,
                eventType: 'INVENTORY_CHECK',
                fromLocation: asset.location,
                toLocation: asset.location,
                previousStatus: asset.status,
                newStatus: asset.status,
                justification: `Inventário ${session.code}: Bem não localizado durante conferência. ${data.justification}`,
                authorizedByUserId: actor.userId,
                authorizedByName: actor.name,
                actorUserId: actor.userId,
                actorName: actor.name,
              },
            });
            continue;
          }

          const nextLocation =
            data.applyDivergences && item.foundLocation ? item.foundLocation : asset.location;
          const nextConservation =
            data.applyDivergences && item.foundConservation
              ? item.foundConservation
              : asset.conservationState;

          await tx.fixedAsset.update({
            where: {id: asset.id},
            data: {
              location: nextLocation,
              conservationState: nextConservation,
              lastInventoryAt: now,
            },
          });

          await tx.fixedAssetEvent.create({
            data: {
              fixedAssetId: asset.id,
              eventType:
                nextLocation !== asset.location || nextConservation !== asset.conservationState
                  ? 'ADJUSTMENT'
                  : 'INVENTORY_CHECK',
              fromLocation: asset.location,
              toLocation: nextLocation,
              previousState: asset.conservationState,
              newState: nextConservation,
              justification: `Inventário ${session.code}: ${data.justification}`,
              authorizedByUserId: actor.userId,
              authorizedByName: actor.name,
              actorUserId: actor.userId,
              actorName: actor.name,
            },
          });
        }

        const approvedSession = await tx.fixedAssetInventorySession.findUniqueOrThrow({
          where: {id},
          include: {items: true},
        });

        await writeAuditLog(tx, {
          actorUserId: actor.userId,
          actorName: actor.name,
          actorRole: actor.roleName,
          action: 'FIXED_ASSET_INVENTORY_APPROVED',
          entityType: 'FixedAssetInventorySession',
          entityId: id,
          summary: `Inventário patrimonial ${session.code} aprovado por ${actor.name}. Justificativa: ${data.justification}`,
          ipAddress: request.ip,
          requestId: request.id,
        });

        return approvedSession;
      });

      return reply.status(200).send({session: updated});
    },
  );

  // Detalhe individual de bem patrimonial
  app.get('/api/v1/fixed-assets/:id', {preHandler: canView}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const refDate = todayIsoDateSP();
    const asset = await prisma.fixedAsset.findUnique({
      where: {id},
      include: {
        supplier: {select: {id: true, name: true}},
        responsible: {select: {id: true, name: true}},
        events: {orderBy: {createdAt: 'desc'}, take: 200},
      },
    });
    if (!asset) {
      throw new AppError({
        code: ErrorCode.NOT_FOUND,
        message: 'Bem patrimonial não encontrado.',
        statusCode: 404,
      });
    }

    const depreciation = calculateAssetDepreciation(asset, refDate);
    const alerts = evaluateFixedAssetAlerts(asset, refDate);
    return reply.status(200).send({
      asset: {
        ...asset,
        supplierName: asset.supplier?.name ?? asset.supplierName,
        responsibleName: asset.responsible?.name ?? asset.responsibleName,
        depreciation,
        alerts,
      },
    });
  });

  app.post('/api/v1/fixed-assets', {preHandler: canEdit}, async (request, reply) => {
    const parsed = fixedAssetPayloadSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados inválidos do bem patrimonial.',
      });
    }
    const data = parsed.data;
    const actor = request.authUser!;

    const created = await runSerializedWriteTx(prisma, async (tx) => {
      const assetCode = data.assetCode?.trim()
        ? data.assetCode.trim().toUpperCase()
        : await allocateNextSequenceCode(tx, 'PATRIMONIO_BEM', 'BEM-', 4);

      const qrCodePayload = `ZINC-BEM:${assetCode}`;
      await ensureCodeDoesNotConflictAcrossClasses(tx, assetCode, 'FIXED_ASSET');
      if (data.serialNumber) {
        const dupSerial = await tx.fixedAsset.findFirst({
          where: {serialNumber: data.serialNumber},
          select: {assetCode: true},
        });
        if (dupSerial) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            message: `Número de série já vinculado ao bem ${dupSerial.assetCode}.`,
            statusCode: 409,
          });
        }
      }

      const dupOwn = await tx.fixedAsset.findUnique({where: {assetCode}});
      if (dupOwn) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          message: `Já existe um bem patrimonial com o código ${assetCode}.`,
          statusCode: 409,
        });
      }

      const supplier = data.supplierId
        ? await tx.supplier.findUnique({where: {id: data.supplierId}, select: {name: true}})
        : null;
      const employee = data.responsibleEmployeeId
        ? await tx.employee.findUnique({
            where: {id: data.responsibleEmployeeId},
            select: {name: true},
          })
        : null;

      const asset = await tx.fixedAsset.create({
        data: {
          assetCode,
          qrCodePayload,
          description: data.description,
          category: data.category,
          brand: data.brand || null,
          modelName: data.modelName || null,
          serialNumber: data.serialNumber || null,
          photoDataUrl: data.photoDataUrl || null,
          acquiredAt: data.acquiredAt ?? todayIsoDateSP(),
          supplierId: data.supplierId || null,
          supplierName: supplier?.name ?? data.supplierName ?? null,
          purchaseDocument: data.purchaseDocument || null,
          acquisitionCostCents: data.acquisitionCostCents,
          residualValueCents: Math.min(data.acquisitionCostCents, data.residualValueCents),
          usefulLifeMonths: data.usefulLifeMonths,
          depreciationMethod: data.depreciationMethod,
          depreciationRateBpsAnnual: data.depreciationRateBpsAnnual ?? null,
          location: data.location,
          responsibleEmployeeId: data.responsibleEmployeeId || null,
          responsibleName: employee?.name ?? data.responsibleName ?? null,
          conservationState: data.conservationState,
          warrantyUntil: data.warrantyUntil ?? null,
          warrantyNotes: data.warrantyNotes || null,
          insurancePolicy: data.insurancePolicy || null,
          insuranceCompany: data.insuranceCompany || null,
          insuranceExpiresAt: data.insuranceExpiresAt ?? null,
          insuredValueCents: data.insuredValueCents ?? null,
          nextReviewDate: data.nextReviewDate ?? null,
          notes: data.notes || null,
          status: 'IN_USE',
        },
      });

      await tx.fixedAssetEvent.create({
        data: {
          fixedAssetId: asset.id,
          eventType: 'REGISTERED',
          toLocation: asset.location,
          toResponsible: asset.responsibleName,
          newStatus: asset.status,
          newState: asset.conservationState,
          costCents: asset.acquisitionCostCents,
          justification: 'Cadastro individual de bem patrimonial de uso próprio.',
          actorUserId: actor.userId,
          actorName: actor.name,
        },
      });

      await writeAuditLog(tx, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'FIXED_ASSET_CREATED',
        entityType: 'FixedAsset',
        entityId: asset.id,
        summary: `Cadastrado bem patrimonial ${asset.assetCode} — ${asset.description} (${asset.location}).`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return asset;
    });

    return reply.status(201).send({
      asset: {
        ...created,
        depreciation: calculateAssetDepreciation(created),
        alerts: evaluateFixedAssetAlerts(created),
      },
    });
  });

  app.patch('/api/v1/fixed-assets/:id', {preHandler: canEdit}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const parsed = fixedAssetPayloadSchema.partial().safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados inválidos para atualizar o bem.',
      });
    }
    const data = parsed.data;
    const actor = request.authUser!;

    const existing = await prisma.fixedAsset.findUnique({where: {id}});
    if (!existing) {
      throw new AppError({
        code: ErrorCode.NOT_FOUND,
        message: 'Bem patrimonial não encontrado.',
        statusCode: 404,
      });
    }

    const updated = await prisma.fixedAsset.update({
      where: {id},
      data: {
        description: data.description ?? existing.description,
        category: data.category ?? existing.category,
        brand: data.brand !== undefined ? data.brand : existing.brand,
        modelName: data.modelName !== undefined ? data.modelName : existing.modelName,
        serialNumber: data.serialNumber !== undefined ? data.serialNumber : existing.serialNumber,
        photoDataUrl: data.photoDataUrl !== undefined ? data.photoDataUrl : existing.photoDataUrl,
        acquiredAt: data.acquiredAt !== undefined ? data.acquiredAt : existing.acquiredAt,
        supplierId: data.supplierId !== undefined ? data.supplierId || null : existing.supplierId,
        supplierName: data.supplierName !== undefined ? data.supplierName : existing.supplierName,
        purchaseDocument:
          data.purchaseDocument !== undefined ? data.purchaseDocument : existing.purchaseDocument,
        warrantyUntil: data.warrantyUntil !== undefined ? data.warrantyUntil : existing.warrantyUntil,
        warrantyNotes: data.warrantyNotes !== undefined ? data.warrantyNotes : existing.warrantyNotes,
        insurancePolicy:
          data.insurancePolicy !== undefined ? data.insurancePolicy : existing.insurancePolicy,
        insuranceCompany:
          data.insuranceCompany !== undefined ? data.insuranceCompany : existing.insuranceCompany,
        insuranceExpiresAt:
          data.insuranceExpiresAt !== undefined
            ? data.insuranceExpiresAt
            : existing.insuranceExpiresAt,
        insuredValueCents:
          data.insuredValueCents !== undefined ? data.insuredValueCents : existing.insuredValueCents,
        nextReviewDate:
          data.nextReviewDate !== undefined ? data.nextReviewDate : existing.nextReviewDate,
        notes: data.notes !== undefined ? data.notes : existing.notes,
      },
    });

    await writeAuditLog(prisma, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'FIXED_ASSET_UPDATED',
      entityType: 'FixedAsset',
      entityId: updated.id,
      summary: `Atualizada ficha do bem patrimonial ${updated.assetCode} — ${updated.description}.`,
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(200).send({
      asset: {
        ...updated,
        depreciation: calculateAssetDepreciation(updated),
        alerts: evaluateFixedAssetAlerts(updated),
      },
    });
  });

  app.post('/api/v1/fixed-assets/:id/move', {preHandler: canEdit}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const parsed = moveAssetSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados de movimentação inválidos.',
      });
    }
    const data = parsed.data;
    const actor = request.authUser!;

    const updated = await runSerializedWriteTx(prisma, async (tx) => {
      const asset = await tx.fixedAsset.findUnique({where: {id}});
      if (!asset) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Bem patrimonial não encontrado.',
          statusCode: 404,
        });
      }
      if (asset.status === 'RETIRED' || asset.status === 'SOLD' || asset.status === 'LOST') {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Bem já baixado/vendido/perdido requer autorização de ajuste para reativação.',
        });
      }

      const employee = data.responsibleEmployeeId
        ? await tx.employee.findUnique({
            where: {id: data.responsibleEmployeeId},
            select: {id: true, name: true},
          })
        : null;

      const nextStatus =
        data.eventType === 'MAINTENANCE_START'
          ? 'MAINTENANCE'
          : data.eventType === 'MAINTENANCE_RETURN'
            ? 'IN_USE'
            : asset.status;

      const nextLocation = data.toLocation || asset.location;
      const nextResponsible =
        employee?.name ??
        (data.toResponsible !== undefined ? data.toResponsible || null : asset.responsibleName);

      const saved = await tx.fixedAsset.update({
        where: {id},
        data: {
          location: nextLocation,
          responsibleEmployeeId:
            data.responsibleEmployeeId !== undefined
              ? data.responsibleEmployeeId || null
              : asset.responsibleEmployeeId,
          responsibleName: nextResponsible,
          conservationState: data.conservationState ?? asset.conservationState,
          status: nextStatus,
        },
      });

      await tx.fixedAssetEvent.create({
        data: {
          fixedAssetId: asset.id,
          eventType: data.eventType,
          fromLocation: asset.location,
          toLocation: nextLocation,
          fromResponsible: asset.responsibleName,
          toResponsible: nextResponsible,
          previousStatus: asset.status,
          newStatus: nextStatus,
          previousState: asset.conservationState,
          newState: data.conservationState ?? asset.conservationState,
          costCents: data.costCents,
          justification: data.justification,
          actorUserId: actor.userId,
          actorName: actor.name,
        },
      });

      await writeAuditLog(tx, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'FIXED_ASSET_MOVED',
        entityType: 'FixedAsset',
        entityId: asset.id,
        summary: `Movimentação ${data.eventType} do bem ${asset.assetCode}: ${asset.location} -> ${nextLocation}. Motivo: ${data.justification}`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return saved;
    });

    return reply.status(200).send({
      asset: {
        ...updated,
        depreciation: calculateAssetDepreciation(updated),
        alerts: evaluateFixedAssetAlerts(updated),
      },
    });
  });

  // Ajustes críticos, descarte, venda, perda e parâmetros contábeis exigem Dono ou perfil com assets:adjust / approvals:manage
  app.post('/api/v1/fixed-assets/:id/adjust', {preHandler: canAdjust}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const parsed = adjustAssetSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados de ajuste patrimonial inválidos.',
      });
    }
    const data = parsed.data;
    const actor = request.authUser!;

    const updated = await runSerializedWriteTx(prisma, async (tx) => {
      const asset = await tx.fixedAsset.findUnique({where: {id}});
      if (!asset) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Bem patrimonial não encontrado.',
          statusCode: 404,
        });
      }

      const isTerminal =
        data.status === 'RETIRED' || data.status === 'SOLD' || data.status === 'LOST';
      const eventType =
        data.status === 'RETIRED'
          ? 'WRITE_OFF'
          : data.status === 'SOLD'
            ? 'SOLD'
            : data.status === 'LOST'
              ? 'LOST'
              : 'ADJUSTMENT';

      const nextCost = data.acquisitionCostCents ?? asset.acquisitionCostCents;
      const nextResidual = Math.min(nextCost, data.residualValueCents ?? asset.residualValueCents);

      const saved = await tx.fixedAsset.update({
        where: {id},
        data: {
          status: data.status,
          conservationState: data.conservationState ?? asset.conservationState,
          location: data.location || asset.location,
          acquisitionCostCents: nextCost,
          residualValueCents: nextResidual,
          usefulLifeMonths: data.usefulLifeMonths ?? asset.usefulLifeMonths,
          depreciationMethod: data.depreciationMethod ?? asset.depreciationMethod,
          retiredAt: isTerminal ? new Date() : null,
          retiredReason: isTerminal ? data.justification : null,
          approvedByUserId: actor.userId,
          approvedByName: actor.name,
        },
      });

      await tx.fixedAssetEvent.create({
        data: {
          fixedAssetId: asset.id,
          eventType,
          fromLocation: asset.location,
          toLocation: saved.location,
          previousStatus: asset.status,
          newStatus: saved.status,
          previousState: asset.conservationState,
          newState: saved.conservationState,
          justification: data.justification,
          authorizedByUserId: actor.userId,
          authorizedByName: actor.name,
          actorUserId: actor.userId,
          actorName: actor.name,
        },
      });

      await writeAuditLog(tx, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'FIXED_ASSET_ADJUSTED',
        entityType: 'FixedAsset',
        entityId: asset.id,
        summary: `Ajuste/Baixa autorizada (${eventType}) no bem ${asset.assetCode} por ${actor.name}: ${data.justification}`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return saved;
    });

    return reply.status(200).send({
      asset: {
        ...updated,
        depreciation: calculateAssetDepreciation(updated),
        alerts: evaluateFixedAssetAlerts(updated),
      },
    });
  });
}
