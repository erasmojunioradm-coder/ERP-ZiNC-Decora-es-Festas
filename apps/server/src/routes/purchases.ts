import type {PrismaClient} from '@prisma/client';
import type {FastifyInstance} from 'fastify';
import {
  AppError,
  calculateReorderSuggestion,
  ErrorCode,
  generateInstallmentSchedule,
  parseNfeXml,
  PURCHASE_CLASSIFICATION_META,
  PURCHASE_ORDER_STATUS_META,
  SYSTEM_CONSTANTS,
  todayIsoDateSP,
  type PurchaseClassification,
  type PurchaseOrderStatus,
} from '@zinc/shared';
import {z} from 'zod';
import {writeAuditLog} from '../security/audit.js';
import {runSerializedWriteTx} from '../security/tx-lock.js';
import {
  allocateNextRentalAssetCode,
  allocateNextSequenceCode,
  requireAnyPermission,
} from './catalog-helpers.js';
import {ensureCodeDoesNotConflictAcrossClasses} from './fixed-assets.js';

const purchaseItemInputSchema = z.object({
  classification: z.enum([
    'RESALE_PRODUCT',
    'RENTAL_ASSET_ACQUISITION',
    'FIXED_ASSET',
    'CONSUMABLE',
    'OPERATIONAL_EXPENSE',
  ]),
  productId: z.string().trim().optional().nullable(),
  consumableId: z.string().trim().optional().nullable(),
  rentalModelId: z.string().trim().optional().nullable(),
  fixedAssetCategory: z
    .enum([
      'COMPUTADOR_TI',
      'IMPRESSORA_PDV',
      'MOVEL_EXPOSITOR',
      'MAQUINA_FERRAMENTA',
      'VEICULO',
      'ELETRO_REFRIGERACAO',
      'OUTRO',
    ])
    .optional()
    .nullable(),
  description: z.string().trim().min(2, 'Informe a descrição do item de compra.').max(180),
  skuOrCode: z.string().trim().max(60).optional().nullable(),
  unit: z.string().trim().max(24).default('UNIDADE'),
  orderedQty: z.number().int().min(1).max(SYSTEM_CONSTANTS.MAX_QTY),
  unitCostCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS),
  targetLocation: z.string().trim().max(120).optional().nullable(),
  lotCode: z.string().trim().max(60).optional().nullable(),
  lotExpiresAt: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .nullable()
    .or(z.literal('').transform(() => null)),
  notes: z.string().trim().max(500).optional().nullable(),
});

const createPurchaseOrderSchema = z.object({
  supplierId: z.string().trim().optional().nullable(),
  supplierName: z.string().trim().min(2, 'Informe o fornecedor.').max(140),
  classification: z.enum([
    'RESALE_PRODUCT',
    'RENTAL_ASSET_ACQUISITION',
    'FIXED_ASSET',
    'CONSUMABLE',
    'OPERATIONAL_EXPENSE',
  ]),
  orderDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  expectedDeliveryDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .nullable()
    .or(z.literal('').transform(() => null)),
  paymentTerms: z.string().trim().max(120).optional().nullable(),
  paymentMethod: z
    .enum([
      'PIX',
      'DINHEIRO',
      'TRANSFERENCIA',
      'CARTAO_DEBITO',
      'CARTAO_CREDITO',
      'BOLETO',
      'CREDIARIO',
      'VALE_TROCA',
      'OUTRA',
    ])
    .default('BOLETO'),
  installmentCount: z.number().int().min(1).max(36).default(1),
  firstDueDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .nullable()
    .or(z.literal('').transform(() => null)),
  nfeNumber: z.string().trim().max(40).optional().nullable(),
  nfeSeries: z.string().trim().max(20).optional().nullable(),
  nfeAccessKey: z.string().trim().max(60).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
  saveAsDraft: z.boolean().default(false),
  receiveImmediately: z.boolean().default(false),
  items: z
    .array(purchaseItemInputSchema)
    .min(1, 'Inclua ao menos um item no pedido de compra.')
    .max(SYSTEM_CONSTANTS.MAX_ITEMS_ARRAY),
});

const receivePurchaseSchema = z.object({
  receiptDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  invoiceNumber: z.string().trim().max(60).optional().nullable(),
  nfeAccessKey: z.string().trim().max(60).optional().nullable(),
  generatePayable: z.boolean().default(true),
  installmentCount: z.number().int().min(1).max(36).optional(),
  firstDueDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
  items: z
    .array(
      z.object({
        purchaseOrderItemId: z.string().trim().min(1),
        qtyToReceive: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_QTY),
        unitCostCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).optional(),
        targetLocation: z.string().trim().max(120).optional().nullable(),
        lotCode: z.string().trim().max(60).optional().nullable(),
        lotExpiresAt: z
          .string()
          .trim()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .nullable()
          .or(z.literal('').transform(() => null)),
      }),
    )
    .min(1, 'Informe ao menos um item para recebimento.')
    .max(SYSTEM_CONSTANTS.MAX_ITEMS_ARRAY),
});

const parseXmlSchema = z.object({
  xmlContent: z
    .string()
    .min(30, 'Envie o conteúdo XML da NF-e.')
    .max(SYSTEM_CONSTANTS.MAX_XML_BYTES),
});

function resolveFinanceCategoryCodeForPurchase(classification: PurchaseClassification): string {
  switch (classification) {
    case 'RESALE_PRODUCT':
      return '2.01';
    case 'CONSUMABLE':
      return '2.04';
    case 'RENTAL_ASSET_ACQUISITION':
      return '2.06';
    case 'FIXED_ASSET':
    case 'OPERATIONAL_EXPENSE':
    default:
      return '2.09';
  }
}

function resolveFinanceCostCenterCodeForPurchase(classification: PurchaseClassification): string {
  switch (classification) {
    case 'RESALE_PRODUCT':
      return 'VENDAS_LOJA';
    case 'RENTAL_ASSET_ACQUISITION':
      return 'LOCACOES';
    case 'CONSUMABLE':
      return 'ENCOMENDAS';
    case 'FIXED_ASSET':
    case 'OPERATIONAL_EXPENSE':
    default:
      return 'DESPESAS_ADMIN';
  }
}

export function registerPurchaseRoutes(app: FastifyInstance, prisma: PrismaClient): void {
  const canView = requireAnyPermission(prisma, ['inventory:view', 'inventory:adjust']);
  const canManage = requireAnyPermission(prisma, ['inventory:adjust']);

  // Sugestão automática de compra pelo estoque mínimo e ponto de reposição
  app.get('/api/v1/purchases/suggestions', {preHandler: canView}, async (_request, reply) => {
    const [products, consumables] = await Promise.all([
      prisma.product.findMany({
        where: {active: true},
        orderBy: {name: 'asc'},
      }),
      prisma.consumableItem.findMany({
        where: {active: true},
        include: {preferredSupplier: {select: {id: true, name: true}}},
        orderBy: {name: 'asc'},
      }),
    ]);

    const suggestions: Array<{
      id: string;
      classification: 'RESALE_PRODUCT' | 'CONSUMABLE';
      sku: string;
      name: string;
      unit: string;
      currentQty: number;
      minStockQty: number;
      reorderPointQty: number;
      triggerQty: number;
      suggestedOrderQty: number;
      unitCostCents: number;
      estimatedTotalCents: number;
      location: string | null;
      preferredSupplierId: string | null;
      preferredSupplierName: string | null;
    }> = [];

    for (const p of products) {
      const evalRes = calculateReorderSuggestion({
        currentQty: p.currentStockQty,
        minQty: p.minStockQty,
        reorderPointQty: p.reorderPointQty,
        targetMaxQty: p.targetMaxQty,
      });
      if (evalRes.needsReorder) {
        suggestions.push({
          id: p.id,
          classification: 'RESALE_PRODUCT',
          sku: p.sku,
          name: p.name,
          unit: p.unit,
          currentQty: p.currentStockQty,
          minStockQty: p.minStockQty,
          reorderPointQty: p.reorderPointQty,
          triggerQty: evalRes.triggerQty,
          suggestedOrderQty: evalRes.suggestedOrderQty,
          unitCostCents: p.costCents,
          estimatedTotalCents: evalRes.suggestedOrderQty * p.costCents,
          location: p.storeLocation,
          preferredSupplierId: null,
          preferredSupplierName: null,
        });
      }
    }

    for (const c of consumables) {
      const evalRes = calculateReorderSuggestion({
        currentQty: c.currentStockQty,
        minQty: c.minStockQty,
        reorderPointQty: c.reorderPointQty,
        targetMaxQty: c.targetMaxQty,
      });
      if (evalRes.needsReorder) {
        const packsNeeded = Math.max(
          1,
          Math.ceil(evalRes.suggestedOrderQty / Math.max(1, c.conversionFactor)),
        );
        suggestions.push({
          id: c.id,
          classification: 'CONSUMABLE',
          sku: c.sku,
          name: c.name,
          unit: c.unit,
          currentQty: c.currentStockQty,
          minStockQty: c.minStockQty,
          reorderPointQty: c.reorderPointQty,
          triggerQty: evalRes.triggerQty,
          suggestedOrderQty: packsNeeded,
          unitCostCents: c.costCents,
          estimatedTotalCents: packsNeeded * c.costCents,
          location: c.location,
          preferredSupplierId: c.preferredSupplierId,
          preferredSupplierName: c.preferredSupplier?.name ?? null,
        });
      }
    }

    return reply.status(200).send({suggestions});
  });

  // Importação opcional e pré-visualização de XML de NF-e de entrada
  app.post('/api/v1/purchases/parse-nfe-xml', {preHandler: canManage}, async (request, reply) => {
    const parsed = parseXmlSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Envie um arquivo XML de NF-e válido.',
      });
    }

    let nfe;
    try {
      nfe = parseNfeXml(parsed.data.xmlContent);
    } catch (err) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: err instanceof Error ? err.message : 'Falha ao ler XML da NF-e.',
      });
    }

    const cnpjDigits = nfe.supplierCnpj.replace(/\D/g, '');
    const [matchedSupplier, products, consumables] = await Promise.all([
      cnpjDigits
        ? prisma.supplier.findFirst({
            where: {documentNormalized: cnpjDigits, active: true},
            select: {id: true, name: true, document: true},
          })
        : null,
      prisma.product.findMany({
        where: {active: true},
        include: {barcodes: {select: {barcode: true}}},
      }),
      prisma.consumableItem.findMany({where: {active: true}}),
    ]);

    const mappedItems = nfe.items.map((item) => {
      const matchedProduct = products.find(
        (p) =>
          (item.barcode && p.barcodes.some((b) => b.barcode === item.barcode)) ||
          (item.supplierSku && p.sku.toUpperCase() === item.supplierSku.toUpperCase()),
      );
      const matchedConsumable = consumables.find(
        (c) =>
          (item.barcode && c.barcode === item.barcode) ||
          (item.supplierSku && c.sku.toUpperCase() === item.supplierSku.toUpperCase()),
      );

      return {
        ...item,
        suggestedClassification: matchedConsumable
          ? 'CONSUMABLE'
          : matchedProduct
            ? 'RESALE_PRODUCT'
            : 'RESALE_PRODUCT',
        matchedProductId: matchedProduct?.id ?? null,
        matchedProductName: matchedProduct?.name ?? null,
        matchedConsumableId: matchedConsumable?.id ?? null,
        matchedConsumableName: matchedConsumable?.name ?? null,
      };
    });

    return reply.status(200).send({
      nfe: {
        ...nfe,
        matchedSupplier,
        items: mappedItems,
      },
    });
  });

  app.get('/api/v1/purchases', {preHandler: canView}, async (request, reply) => {
    const q = request.query as {status?: string; classification?: string; q?: string};
    const where: Record<string, unknown> = {};
    if (q.status && q.status !== 'ALL') where.status = q.status;
    if (q.classification && q.classification !== 'ALL') where.classification = q.classification;
    if (q.q?.trim()) {
      const term = q.q.trim();
      where.OR = [
        {code: {contains: term}},
        {supplierName: {contains: term}},
        {nfeNumber: {contains: term}},
      ];
    }

    const orders = await prisma.purchaseOrder.findMany({
      where,
      include: {
        supplier: {select: {id: true, name: true}},
        items: {
          include: {
            product: {select: {id: true, sku: true, name: true}},
            consumable: {select: {id: true, sku: true, name: true}},
            rentalModel: {select: {id: true, code: true, name: true}},
          },
        },
        receipts: {orderBy: {createdAt: 'desc'}},
      },
      orderBy: {createdAt: 'desc'},
      take: 200,
    });

    return reply.status(200).send({
      orders: orders.map((o) => ({
        ...o,
        classificationMeta:
          PURCHASE_CLASSIFICATION_META[o.classification as PurchaseClassification],
        statusMeta: PURCHASE_ORDER_STATUS_META[o.status as PurchaseOrderStatus],
      })),
    });
  });

  async function processPurchaseReceiptInternal(params: {
    tx: Parameters<Parameters<PrismaClient['$transaction']>[0]>[0];
    orderId: string;
    receiptDate: string;
    invoiceNumber?: string | null;
    nfeAccessKey?: string | null;
    generatePayable: boolean;
    installmentCountOverride?: number;
    firstDueDateOverride?: string | null;
    notes?: string | null;
    actor: {userId: string; name: string; roleName: string};
    requestMeta: {ip: string; requestId: string};
    itemsToReceive: Array<{
      purchaseOrderItemId: string;
      qtyToReceive: number;
      unitCostCents?: number;
      targetLocation?: string | null;
      lotCode?: string | null;
      lotExpiresAt?: string | null;
    }>;
  }) {
    const {tx, orderId, actor, requestMeta} = params;
    const order = await tx.purchaseOrder.findUnique({
      where: {id: orderId},
      include: {items: true},
    });
    if (!order) {
      throw new AppError({
        code: ErrorCode.NOT_FOUND,
        message: 'Pedido de compra não encontrado.',
        statusCode: 404,
      });
    }
    if (order.status === 'CANCELLED' || order.status === 'RECEIVED') {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Este pedido de compra já foi totalmente recebido ou cancelado.',
      });
    }

    const itemById = new Map(order.items.map((it) => [it.id, it]));
    let totalReceivedCents = 0;
    const summaryLog: Array<Record<string, unknown>> = [];

    for (const lineInput of params.itemsToReceive) {
      if (lineInput.qtyToReceive <= 0) continue;
      const item = itemById.get(lineInput.purchaseOrderItemId);
      if (!item) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Item do pedido de compra não localizado.',
        });
      }
      const remaining = Math.max(0, item.orderedQty - item.receivedQty);
      if (lineInput.qtyToReceive > remaining) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: `Quantidade a receber (${lineInput.qtyToReceive}) excede o saldo pendente (${remaining}) de "${item.description}".`,
        });
      }

      const claimedItem = await tx.purchaseOrderItem.updateMany({
        where: {id: item.id, receivedQty: item.receivedQty},
        data: {receivedQty: {increment: lineInput.qtyToReceive}},
      });
      if (claimedItem.count !== 1) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: `O recebimento de "${item.description}" foi processado simultaneamente por outra requisição.`,
        });
      }

      const unitCost = lineInput.unitCostCents ?? item.unitCostCents;
      const lineReceivedCents = lineInput.qtyToReceive * unitCost;
      totalReceivedCents += lineReceivedCents;
      const targetLoc = lineInput.targetLocation ?? item.targetLocation ?? 'Depósito Loja';
      const lotCode = lineInput.lotCode ?? item.lotCode;
      const lotExpiresAt = lineInput.lotExpiresAt ?? item.lotExpiresAt;

      // Efeitos próprios por classificação da compra (Regra C: sem mistura ou duplicidade)
      if (item.classification === 'RESALE_PRODUCT') {
        let productId = item.productId;
        if (!productId) {
          const sku = item.skuOrCode?.trim().toUpperCase() || (await allocateNextSequenceCode(tx, 'PRODUTO', 'PRD-', 5));
          await ensureCodeDoesNotConflictAcrossClasses(tx, sku, 'PRODUCT');
          const createdProd = await tx.product.create({
            data: {
              sku,
              name: item.description,
              unit: item.unit || 'UNIDADE',
              costCents: unitCost,
              salePriceCents: Math.round(unitCost * 1.5),
              marginBps: 5000,
              storeLocation: targetLoc,
              currentStockQty: 0,
            },
          });
          productId = createdProd.id;
        }

        const prod = await tx.product.findUnique({where: {id: productId}});
        if (!prod) continue;
        const updatedProd = await tx.product.update({
          where: {id: prod.id},
          data: {
            currentStockQty: {increment: lineInput.qtyToReceive},
            costCents: unitCost > 0 ? unitCost : prod.costCents,
            storeLocation: prod.storeLocation || targetLoc,
            trackLots: Boolean(lotCode || prod.trackLots),
            lastMovedAt: new Date(),
          },
          select: {currentStockQty: true},
        });
        const nextBalance = updatedProd.currentStockQty;

        let createdLotId: string | null = null;
        if (lotCode) {
          const lot = await tx.inventoryLot.create({
            data: {
              itemScope: 'PRODUCT',
              productId: prod.id,
              lotCode: lotCode.toUpperCase(),
              expiresAt: lotExpiresAt ?? null,
              initialQty: lineInput.qtyToReceive,
              remainingQty: lineInput.qtyToReceive,
              unitCostCents: unitCost,
              location: targetLoc,
              purchaseOrderId: order.id,
            },
          });
          createdLotId = lot.id;
        }

        await tx.stockMovement.create({
          data: {
            itemScope: 'PRODUCT',
            productId: prod.id,
            lotId: createdLotId,
            movementType: 'ENTRY',
            quantityDelta: lineInput.qtyToReceive,
            balanceAfter: nextBalance,
            unitCostCents: unitCost,
            toLocation: targetLoc,
            reason: `Recebimento pedido ${order.code}${params.invoiceNumber ? ` (NF ${params.invoiceNumber})` : ''}`,
            documentRef: params.invoiceNumber || order.code,
            originType: 'PURCHASE',
            originId: order.id,
            actorUserId: actor.userId,
            actorName: actor.name,
          },
        });
      } else if (item.classification === 'CONSUMABLE') {
        let consumableId = item.consumableId;
        if (!consumableId) {
          const sku =
            item.skuOrCode?.trim().toUpperCase() ||
            (await allocateNextSequenceCode(tx, 'CONSUMIVEL', 'CSM-', 4));
          const createdCons = await tx.consumableItem.create({
            data: {
              sku,
              name: item.description,
              unit: item.unit || 'PACOTE',
              usageUnit: 'UNIDADE',
              conversionFactor: 1,
              costCents: unitCost,
              location: targetLoc,
              trackLots: Boolean(lotCode),
            },
          });
          consumableId = createdCons.id;
        }

        const cons = await tx.consumableItem.findUnique({where: {id: consumableId}});
        if (!cons) continue;
        const addedUsageQty = lineInput.qtyToReceive * Math.max(1, cons.conversionFactor);
        const updatedCons = await tx.consumableItem.update({
          where: {id: cons.id},
          data: {
            currentStockQty: {increment: addedUsageQty},
            costCents: unitCost > 0 ? unitCost : cons.costCents,
            location: cons.location || targetLoc,
            trackLots: Boolean(lotCode || cons.trackLots),
            lastMovedAt: new Date(),
          },
          select: {currentStockQty: true},
        });
        const nextBalance = updatedCons.currentStockQty;

        let createdLotId: string | null = null;
        if (lotCode) {
          const lot = await tx.inventoryLot.create({
            data: {
              itemScope: 'CONSUMABLE',
              consumableId: cons.id,
              lotCode: lotCode.toUpperCase(),
              expiresAt: lotExpiresAt ?? null,
              initialQty: addedUsageQty,
              remainingQty: addedUsageQty,
              unitCostCents: unitCost,
              location: targetLoc,
              purchaseOrderId: order.id,
            },
          });
          createdLotId = lot.id;
        }

        await tx.stockMovement.create({
          data: {
            itemScope: 'CONSUMABLE',
            consumableId: cons.id,
            lotId: createdLotId,
            movementType: 'ENTRY',
            quantityDelta: addedUsageQty,
            balanceAfter: nextBalance,
            unitCostCents: unitCost,
            toLocation: targetLoc,
            reason: `Recebimento compra ${order.code} (${lineInput.qtyToReceive} ${cons.unit})`,
            documentRef: params.invoiceNumber || order.code,
            originType: 'PURCHASE',
            originId: order.id,
            actorUserId: actor.userId,
            actorName: actor.name,
          },
        });
      } else if (item.classification === 'RENTAL_ASSET_ACQUISITION') {
        let rentalModelId = item.rentalModelId;
        let prefix = 'ACE';
        if (!rentalModelId) {
          const modelCode = await allocateNextSequenceCode(tx, 'MODELO_LOCACAO', 'MOD-', 4);
          const createdModel = await tx.rentalModel.create({
            data: {
              code: modelCode,
              name: item.description,
              costCents: unitCost,
              rentalPercentBps: 3000,
              suggestedDailyPriceCents: Math.round(unitCost * 0.3),
              dailyPriceCents: Math.round(unitCost * 0.3),
              replacementValueCents: unitCost,
            },
          });
          rentalModelId = createdModel.id;
        } else {
          const rm = await tx.rentalModel.findUnique({
            where: {id: rentalModelId},
            include: {category: {select: {codePrefix: true}}},
          });
          prefix = rm?.category?.codePrefix ?? 'ACE';
        }

        const generatedCodes: string[] = [];
        for (let n = 0; n < lineInput.qtyToReceive; n++) {
          const {assetCode, qrCodePayload} = await allocateNextRentalAssetCode(tx, prefix);
          const createdUnit = await tx.rentalUnit.create({
            data: {
              rentalModelId,
              assetCode,
              qrCodePayload,
              status: 'AVAILABLE',
              acquiredAt: new Date(),
              acquisitionCostCents: unitCost,
              warehouseLocation: targetLoc,
              notes: `Aquisição via pedido ${order.code}`,
            },
          });
          await tx.rentalUnitEvent.create({
            data: {
              rentalUnitId: createdUnit.id,
              eventType: 'ACQUIRED',
              newStatus: 'AVAILABLE',
              costCents: unitCost,
              notes: `Entrada automática pela compra ${order.code}`,
              actorUserId: actor.userId,
              actorName: actor.name,
            },
          });
          generatedCodes.push(assetCode);
        }
        summaryLog.push({description: item.description, generatedRentalUnits: generatedCodes});
      } else if (item.classification === 'FIXED_ASSET') {
        const generatedAssets: string[] = [];
        for (let n = 0; n < lineInput.qtyToReceive; n++) {
          const assetCode = await allocateNextSequenceCode(tx, 'PATRIMONIO_BEM', 'BEM-', 4);
          const fixed = await tx.fixedAsset.create({
            data: {
              assetCode,
              qrCodePayload: `ZINC-BEM:${assetCode}`,
              description:
                lineInput.qtyToReceive > 1 ? `${item.description} (#${n + 1})` : item.description,
              category: item.fixedAssetCategory || 'OUTRO',
              acquiredAt: params.receiptDate,
              supplierId: order.supplierId,
              supplierName: order.supplierName,
              purchaseDocument: params.invoiceNumber || order.code,
              acquisitionCostCents: unitCost,
              residualValueCents: 0,
              usefulLifeMonths: 60,
              depreciationMethod: 'LINEAR',
              location: targetLoc,
              conservationState: 'NOVO',
              status: 'IN_USE',
            },
          });
          await tx.fixedAssetEvent.create({
            data: {
              fixedAssetId: fixed.id,
              eventType: 'REGISTERED',
              toLocation: targetLoc,
              newStatus: 'IN_USE',
              newState: 'NOVO',
              costCents: unitCost,
              justification: `Aquisição de patrimônio via pedido ${order.code}.`,
              actorUserId: actor.userId,
              actorName: actor.name,
            },
          });
          generatedAssets.push(assetCode);
        }
        summaryLog.push({description: item.description, generatedFixedAssets: generatedAssets});
      }

      summaryLog.push({
        itemId: item.id,
        classification: item.classification,
        description: item.description,
        qtyReceived: lineInput.qtyToReceive,
        unitCostCents: unitCost,
      });
    }

    if (totalReceivedCents === 0 && summaryLog.length === 0) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Informe ao menos 1 unidade recebida maior que zero.',
      });
    }

    // Gerar Conta a Pagar no Financeiro (ETAPA 7) quando aplicável
    let generatedFinanceEntryId: string | null = null;
    if (params.generatePayable && totalReceivedCents > 0) {
      const finCode = await allocateNextSequenceCode(tx, 'FINANCEIRO', 'FIN-', 6);
      const categoryCode = resolveFinanceCategoryCodeForPurchase(
        order.classification as PurchaseClassification,
      );
      const costCenterCode = resolveFinanceCostCenterCodeForPurchase(
        order.classification as PurchaseClassification,
      );
      const [categoryMatch, costCenterMatch] = await Promise.all([
        tx.financeCategory.findUnique({where: {code: categoryCode}}),
        tx.financeCostCenter.findUnique({where: {code: costCenterCode}}),
      ]);
      const category =
        categoryMatch ??
        (await tx.financeCategory.findFirst({where: {type: 'EXPENSE', active: true}}));
      const costCenter =
        costCenterMatch ?? (await tx.financeCostCenter.findFirst({where: {active: true}}));

      const installmentsCount = params.installmentCountOverride ?? order.installmentCount ?? 1;
      const firstDueDate = params.firstDueDateOverride || order.firstDueDate || params.receiptDate;
      const schedule = generateInstallmentSchedule({
        totalCents: totalReceivedCents,
        count: installmentsCount,
        firstDueDate,
        recurrence: 'MONTHLY',
      });

      const financeEntry = await tx.financeEntry.create({
        data: {
          code: finCode,
          kind: 'PAYABLE',
          origin: order.classification === 'OPERATIONAL_EXPENSE' ? 'DESPESA_AVULSA' : 'COMPRA',
          originRefId: order.id,
          description: `Compra ${order.code} — ${order.supplierName}${params.invoiceNumber ? ` (NF ${params.invoiceNumber})` : ''}`,
          categoryId: category?.id ?? null,
          costCenterId: costCenter?.id ?? null,
          supplierId: order.supplierId,
          paymentMethod: order.paymentMethod || 'BOLETO',
          totalCents: totalReceivedCents,
          installmentCount: installmentsCount,
          recurrence: 'MONTHLY',
          issueDate: params.receiptDate,
          firstDueDate,
          createdByUserId: actor.userId,
          createdByName: actor.name,
          installments: {
            create: schedule.map((s) => ({
              installmentNumber: s.installmentNumber,
              totalInstallments: installmentsCount,
              dueDate: s.dueDate,
              amountCents: s.amountCents,
              status: 'OPEN',
            })),
          },
        },
      });
      generatedFinanceEntryId = financeEntry.id;
    }

    const receipt = await tx.purchaseReceipt.create({
      data: {
        purchaseOrderId: order.id,
        receiptDate: params.receiptDate,
        invoiceNumber: params.invoiceNumber || order.nfeNumber || null,
        nfeAccessKey: params.nfeAccessKey || order.nfeAccessKey || null,
        totalReceivedCents,
        itemsSummaryJson: JSON.stringify(summaryLog),
        financeEntryId: generatedFinanceEntryId,
        actorUserId: actor.userId,
        actorName: actor.name,
        notes: params.notes || null,
      },
    });

    const reloadedItems = await tx.purchaseOrderItem.findMany({where: {purchaseOrderId: order.id}});
    const allReceived = reloadedItems.every((it) => it.receivedQty >= it.orderedQty);
    const someReceived = reloadedItems.some((it) => it.receivedQty > 0);
    const nextOrderStatus = allReceived
      ? 'RECEIVED'
      : someReceived
        ? 'PARTIALLY_RECEIVED'
        : order.status;

    const claimedOrder = await tx.purchaseOrder.updateMany({
      where: {id: order.id, status: order.status},
      data: {
        status: nextOrderStatus,
        financeEntryId: order.financeEntryId ?? generatedFinanceEntryId,
        nfeNumber: params.invoiceNumber || order.nfeNumber,
        nfeAccessKey: params.nfeAccessKey || order.nfeAccessKey,
      },
    });
    if (claimedOrder.count !== 1) {
      throw new AppError({
        code: ErrorCode.CONFLICT,
        statusCode: 409,
        message: 'O pedido de compra foi atualizado simultaneamente por outro processo.',
      });
    }
    const updatedOrder = await tx.purchaseOrder.findUniqueOrThrow({
      where: {id: order.id},
      include: {items: true, receipts: {orderBy: {createdAt: 'desc'}}},
    });

    await writeAuditLog(tx, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'PURCHASE_RECEIVED',
      entityType: 'PurchaseOrder',
      entityId: order.id,
      summary: `Recebimento (${nextOrderStatus}) do pedido ${order.code} de ${order.supplierName}. Total recebido: R$ ${(totalReceivedCents / 100).toFixed(2)}.`,
      ipAddress: requestMeta.ip,
      requestId: requestMeta.requestId,
    });

    return {order: updatedOrder, receipt, generatedFinanceEntryId};
  }

  app.post('/api/v1/purchases', {preHandler: canManage}, async (request, reply) => {
    const parsed = createPurchaseOrderSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados inválidos do pedido de compra.',
      });
    }
    const data = parsed.data;
    const actor = request.authUser!;

    const result = await runSerializedWriteTx(prisma, async (tx) => {
      const code = await allocateNextSequenceCode(tx, 'COMPRA', 'CMP-', 6);
      const orderDate = data.orderDate ?? todayIsoDateSP();
      const totalCents = data.items.reduce(
        (acc, it) => acc + it.orderedQty * it.unitCostCents,
        0,
      );

      const created = await tx.purchaseOrder.create({
        data: {
          code,
          supplierId: data.supplierId || null,
          supplierName: data.supplierName,
          classification: data.classification,
          status: data.saveAsDraft ? 'DRAFT' : 'ORDERED',
          orderDate,
          expectedDeliveryDate: data.expectedDeliveryDate ?? null,
          paymentTerms: data.paymentTerms || null,
          paymentMethod: data.paymentMethod,
          installmentCount: data.installmentCount,
          firstDueDate: data.firstDueDate ?? orderDate,
          nfeNumber: data.nfeNumber || null,
          nfeSeries: data.nfeSeries || null,
          nfeAccessKey: data.nfeAccessKey || null,
          totalCents,
          notes: data.notes || null,
          createdByUserId: actor.userId,
          createdByName: actor.name,
          items: {
            create: data.items.map((it) => ({
              classification: it.classification,
              productId: it.productId || null,
              consumableId: it.consumableId || null,
              rentalModelId: it.rentalModelId || null,
              fixedAssetCategory: it.fixedAssetCategory || null,
              description: it.description,
              skuOrCode: it.skuOrCode || null,
              unit: it.unit,
              orderedQty: it.orderedQty,
              receivedQty: 0,
              unitCostCents: it.unitCostCents,
              totalCents: it.orderedQty * it.unitCostCents,
              targetLocation: it.targetLocation || null,
              lotCode: it.lotCode || null,
              lotExpiresAt: it.lotExpiresAt ?? null,
              notes: it.notes || null,
            })),
          },
        },
        include: {items: true, receipts: true},
      });

      await writeAuditLog(tx, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'PURCHASE_ORDER_CREATED',
        entityType: 'PurchaseOrder',
        entityId: created.id,
        summary: `Criado pedido de compra ${created.code} (${PURCHASE_CLASSIFICATION_META[created.classification as PurchaseClassification].shortLabel}) para ${created.supplierName}.`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      if (data.receiveImmediately && !data.saveAsDraft) {
        return processPurchaseReceiptInternal({
          tx,
          orderId: created.id,
          receiptDate: orderDate,
          invoiceNumber: data.nfeNumber || null,
          nfeAccessKey: data.nfeAccessKey || null,
          generatePayable: true,
          installmentCountOverride: data.installmentCount,
          firstDueDateOverride: data.firstDueDate ?? orderDate,
          notes: data.notes || null,
          actor,
          requestMeta: {ip: request.ip, requestId: request.id},
          itemsToReceive: created.items.map((it) => ({
            purchaseOrderItemId: it.id,
            qtyToReceive: it.orderedQty,
            unitCostCents: it.unitCostCents,
            targetLocation: it.targetLocation,
            lotCode: it.lotCode,
            lotExpiresAt: it.lotExpiresAt,
          })),
        });
      }

      return {order: created, receipt: null, generatedFinanceEntryId: null};
    });

    return reply.status(201).send(result);
  });

  app.post('/api/v1/purchases/:id/receive', {preHandler: canManage}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const parsed = receivePurchaseSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados de recebimento inválidos.',
      });
    }
    const data = parsed.data;
    const actor = request.authUser!;

    const result = await runSerializedWriteTx(prisma, (tx) =>
      processPurchaseReceiptInternal({
        tx,
        orderId: id,
        receiptDate: data.receiptDate ?? todayIsoDateSP(),
        invoiceNumber: data.invoiceNumber ?? null,
        nfeAccessKey: data.nfeAccessKey ?? null,
        generatePayable: data.generatePayable,
        installmentCountOverride: data.installmentCount,
        firstDueDateOverride: data.firstDueDate ?? null,
        notes: data.notes ?? null,
        actor,
        requestMeta: {ip: request.ip, requestId: request.id},
        itemsToReceive: data.items,
      }),
    );

    return reply.status(200).send(result);
  });

  app.post('/api/v1/purchases/:id/cancel', {preHandler: canManage}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const actor = request.authUser!;

    const updated = await runSerializedWriteTx(prisma, async (tx) => {
      const order = await tx.purchaseOrder.findUnique({where: {id}});
      if (!order) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Pedido de compra não encontrado.',
          statusCode: 404,
        });
      }
      if (order.status === 'PARTIALLY_RECEIVED' || order.status === 'RECEIVED') {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Não é possível cancelar pedido que já possui recebimentos registrados.',
        });
      }
      if (order.status === 'CANCELLED') {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Este pedido de compra já foi cancelado.',
        });
      }

      const claimed = await tx.purchaseOrder.updateMany({
        where: {
          id,
          status: {notIn: ['PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED']},
        },
        data: {status: 'CANCELLED'},
      });
      if (claimed.count !== 1) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'O pedido de compra mudou de status simultaneamente.',
        });
      }
      const saved = await tx.purchaseOrder.findUniqueOrThrow({where: {id}});

      await writeAuditLog(tx, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'PURCHASE_ORDER_CANCELLED',
        entityType: 'PurchaseOrder',
        entityId: id,
        summary: `Pedido de compra ${order.code} cancelado por ${actor.name}.`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return saved;
    });

    return reply.status(200).send({order: updated});
  });
}
