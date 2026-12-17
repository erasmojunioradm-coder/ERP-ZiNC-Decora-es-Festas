import type {Prisma, PrismaClient} from '@prisma/client';
import type {FastifyInstance} from 'fastify';
import {createHash} from 'node:crypto';
import {
  AppError,
  buildEscPosReceiptCommands,
  buildPixBrCodePayload,
  calculateCardTerminalFee,
  calculateCashClosingDiffs,
  calculateLateReturnFeeCents,
  calculatePosCartTotals,
  calculatePosPaymentSummary,
  calculateRentalPeriodDays,
  calculateRentalPeriodUnitPriceCents,
  ErrorCode,
  formatBRL,
  formatContractItemsBlock,
  formatDateTimeBR,
  generateInstallmentSchedule,
  generatePosReceiptPdfBytes,
  generatePosReportPdfBytes,
  interpolateContractTemplate,
  ManualPaymentProvider,
  normalizeCreditInstallmentFeesBps,
  normalizePixKey,
  normalizePosMethodMap,
  parseIsoDateParts,
  parsePosScanInput,
  POS_CART_ITEM_TYPE_META,
  POS_SALE_KIND_LABELS,
  RENTAL_DELIVERY_MODE_LABELS,
  sanitizeFilenameForHeader,
  shiftIsoDateDays,
  SYSTEM_CONSTANTS,
  todayIsoDateSP,
  type PaymentTerminalProvider,
  type PosCartItemType,
  type PosPaymentMethodCode,
  type PosReceiptInput,
  type PosSaleKind,
} from '@zinc/shared';
import {z} from 'zod';
import {writeAuditLog} from '../security/audit.js';
import {computeEffectivePermissions, type AuthenticatedActor} from '../security/auth-middleware.js';
import {verifySecret} from '../security/crypto.js';
import {computeProgressiveLockMinutes, MemoryRateLimiter} from '../security/rate-limit.js';
import {runSerializedWriteTx} from '../security/tx-lock.js';
import {allocateNextSequenceCode, requireAnyPermission} from './catalog-helpers.js';
import {checkAvailabilityAndResolveUnits} from './rental-availability.js';

const paymentProvider = new ManualPaymentProvider();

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

const posPaymentMethodSchema = z.enum([
  'DINHEIRO',
  'PIX',
  'CARTAO_DEBITO',
  'CARTAO_CREDITO',
  'VALE_TROCA',
  'CREDIARIO',
  'TRANSFERENCIA',
]);

const supervisorAuthSchema = z.object({
  email: z.string().trim().email('Informe o e-mail do supervisor.').toLowerCase(),
  credential: z.string().trim().min(4, 'Informe o PIN ou senha do supervisor.').max(120),
});

const openSessionSchema = z.object({
  accountId: z.string().trim().min(1, 'Selecione a conta/gaveta do caixa.'),
  registerName: z.string().trim().min(2).max(80).default('Caixa Balcão 01'),
  openingFloatCents: z.number().int().min(0).max(100_000_000).default(0),
  openingNotes: z.string().trim().max(400).optional().nullable(),
});

const cashMovementSchema = z.object({
  movementType: z.enum(['SANGRIA', 'SUPRIMENTO']),
  amountCents: z.number().int().min(1, 'O valor deve ser maior que zero.').max(100_000_000),
  description: z.string().trim().min(2, 'Informe o motivo da movimentação.').max(240),
});

const closeSessionSchema = z.object({
  countedByMethod: z.record(z.string(), z.number().int().min(0).max(500_000_000)),
  closingNotes: z.string().trim().max(1000).optional().nullable(),
});

const posSaleItemInputSchema = z.object({
  itemType: z.enum(['PRODUCT', 'RENTAL_MODEL', 'KIT', 'SERVICE', 'CUSTOM_VALUE']),
  productId: z.string().trim().optional().nullable(),
  productVariantId: z.string().trim().optional().nullable(),
  rentalModelId: z.string().trim().optional().nullable(),
  kitId: z.string().trim().optional().nullable(),
  serviceId: z.string().trim().optional().nullable(),
  customName: z.string().trim().max(140).optional().nullable(),
  customUnitPriceCents: z.number().int().min(0).max(100_000_000).optional().nullable(),
  overridePriceCents: z.number().int().min(0).max(100_000_000).optional().nullable(),
  quantity: z.number().int().min(1).max(500).default(1),
  discountCents: z.number().int().min(0).max(100_000_000).default(0),
  notes: z.string().trim().max(240).optional().nullable(),
});

const createPosSaleSchema = z.object({
  clientRequestId: z.string().trim().min(8).max(120).optional().nullable(),
  sessionId: z.string().trim().optional().nullable(),
  customerId: z.string().trim().optional().nullable(),
  customerName: z.string().trim().max(140).optional().nullable(),
  sellerEmployeeId: z.string().trim().optional().nullable(),
  quoteId: z.string().trim().optional().nullable(),
  isRentalMode: z.boolean().default(false),
  pickupDate: isoDateSchema.optional(),
  pickupTime: timeHHmmSchema.default('09:00'),
  returnDate: isoDateSchema.optional(),
  returnTime: timeHHmmSchema.default('18:00'),
  checkoutImmediately: z.boolean().default(true),
  emitContract: z.boolean().default(false),
  depositHeldCents: z.number().int().min(0).max(100_000_000).default(0),
  globalDiscountCents: z.number().int().min(0).max(100_000_000).default(0),
  allowRestrictedCustomer: z.boolean().default(false),
  crediarioInstallments: z.number().int().min(1).max(12).default(1),
  firstDueDate: isoDateSchema.optional(),
  notes: z.string().trim().max(1000).optional().nullable(),
  supervisorAuth: supervisorAuthSchema.optional().nullable(),
  items: z
    .array(posSaleItemInputSchema)
    .min(1, 'Adicione ao menos um item ao carrinho.')
    .max(SYSTEM_CONSTANTS.MAX_ITEMS_ARRAY),
  tenders: z
    .array(
      z.object({
        paymentMethod: posPaymentMethodSchema,
        amountCents: z.number().int().min(0).max(100_000_000),
        installments: z.number().int().min(1).max(12).default(1),
        terminalId: z.string().trim().optional().nullable(),
        cardBrand: z.string().trim().max(30).optional().nullable(),
        authorizationCode: z.string().trim().max(40).optional().nullable(),
      }),
    )
    .max(30)
    .default([]),
});

function runSerializableSqliteTx<T>(
  prisma: PrismaClient,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return runSerializedWriteTx(prisma, fn);
}

const suspendedCartItemSchema = z
  .object({
    localId: z.string().trim().max(120).optional(),
    itemType: z.enum(['PRODUCT', 'RENTAL_MODEL', 'KIT', 'SERVICE', 'CUSTOM_VALUE']),
    productId: z.string().trim().max(80).optional().nullable(),
    productVariantId: z.string().trim().max(80).optional().nullable(),
    rentalModelId: z.string().trim().max(80).optional().nullable(),
    kitId: z.string().trim().max(80).optional().nullable(),
    serviceId: z.string().trim().max(80).optional().nullable(),
    code: z.string().trim().max(80).optional(),
    name: z.string().trim().max(180).optional(),
    variantLabel: z.string().trim().max(140).optional().nullable(),
    quantity: z.number().int().min(1).max(SYSTEM_CONSTANTS.MAX_QTY).default(1),
    unitPriceCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).optional(),
    discountCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).optional(),
    depositUnitCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).optional(),
    photoDataUrl: z.string().max(SYSTEM_CONSTANTS.MAX_UPLOAD_BASE64_LENGTH).optional().nullable(),
    isRental: z.boolean().optional(),
    notes: z.string().trim().max(300).optional().nullable(),
  })
  .strip();

const suspendCartSchema = z.object({
  label: z.string().trim().min(1).max(120),
  customerId: z.string().trim().optional().nullable(),
  customerName: z.string().trim().max(140).optional().nullable(),
  isRentalMode: z.boolean().default(false),
  pickupDate: z.string().trim().optional().nullable(),
  pickupTime: z.string().trim().optional().nullable(),
  returnDate: z.string().trim().optional().nullable(),
  returnTime: z.string().trim().optional().nullable(),
  globalDiscountCents: z.number().int().min(0).max(100_000_000).default(0),
  items: z
    .array(suspendedCartItemSchema)
    .min(1, 'Carrinho vazio não pode ser suspenso.')
    .max(SYSTEM_CONSTANTS.MAX_ITEMS_ARRAY),
  notes: z.string().trim().max(500).optional().nullable(),
});

const cancelSaleSchema = z.object({
  reason: z.string().trim().min(3, 'Informe o motivo do cancelamento.').max(400),
  supervisorAuth: supervisorAuthSchema.optional().nullable(),
});

const returnSaleItemsSchema = z.object({
  sessionId: z.string().trim().optional().nullable(),
  customerId: z.string().trim().optional().nullable(),
  reason: z.string().trim().min(3, 'Informe o motivo da troca ou devolução.').max(400),
  refundMode: z.enum(['STORE_CREDIT', 'CASH_REFUND']).default('STORE_CREDIT'),
  items: z
    .array(
      z.object({
        saleItemId: z.string().trim().min(1),
        quantity: z.number().int().min(1).max(500),
      }),
    )
    .min(1, 'Selecione ao menos um item para devolução.')
    .max(SYSTEM_CONSTANTS.MAX_ITEMS_ARRAY),
});

const qrReturnSchema = z.object({
  qrOrCode: z.string().trim().min(1, 'Bipe ou digite o QR Code/código da peça.'),
  sessionId: z.string().trim().optional().nullable(),
  actualReturnDate: isoDateSchema.optional(),
  itemCondition: z.enum(['NO_DAMAGE', 'DAMAGED', 'MISSING_ITEM']).default('NO_DAMAGE'),
  damageFeeCents: z.number().int().min(0).max(100_000_000).default(0),
  cleaningFeeCents: z.number().int().min(0).max(100_000_000).default(0),
  deductFromDeposit: z.boolean().default(true),
  settleDifferenceMethod: posPaymentMethodSchema.optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
});

const settleCustomOrderPosSchema = z.object({
  clientRequestId: z.string().trim().min(8).max(120).optional().nullable(),
  customOrderId: z.string().trim().min(1, 'Selecione a encomenda para recebimento.'),
  sessionId: z.string().trim().optional().nullable(),
  notes: z.string().trim().max(400).optional().nullable(),
  tenders: z
    .array(
      z.object({
        paymentMethod: z.enum([
          'DINHEIRO',
          'PIX',
          'CARTAO_DEBITO',
          'CARTAO_CREDITO',
          'TRANSFERENCIA',
          'VALE_TROCA',
        ]),
        amountCents: z.number().int().min(1).max(500_000_000),
        installments: z.number().int().min(1).max(12).default(1),
      }),
    )
    .min(1, 'Informe ao menos uma forma de recebimento.')
    .max(30),
});

interface SupervisorVerifyContext {
  sessionId?: string;
  ip?: string;
  sessionLimiter?: MemoryRateLimiter;
  ipLimiter?: MemoryRateLimiter;
}

async function verifySupervisorCredential(
  prisma: PrismaClient,
  authInput: {email?: string | null; credential: string},
  requiredPermissions: string[],
  context?: SupervisorVerifyContext,
): Promise<{id: string; name: string; roleName: string; permissions: string[]} | null> {
  if (context?.sessionLimiter && context.sessionId) {
    const d = context.sessionLimiter.consume(context.sessionId);
    if (!d.allowed) {
      throw new AppError({
        code: ErrorCode.RATE_LIMITED,
        statusCode: 429,
        message: `Muitas tentativas de autorização gerencial nesta sessão. Aguarde ${d.retryAfterSeconds}s.`,
      });
    }
  }
  if (context?.ipLimiter && context.ip) {
    const d = context.ipLimiter.consume(context.ip);
    if (!d.allowed) {
      throw new AppError({
        code: ErrorCode.RATE_LIMITED,
        statusCode: 429,
        message: `Muitas tentativas de autorização gerencial a partir deste endereço. Aguarde ${d.retryAfterSeconds}s.`,
      });
    }
  }

  const normalizedEmail = authInput.email?.trim().toLowerCase() || null;
  if (!normalizedEmail) {
    return null;
  }
  const trimmedCred = authInput.credential.trim();
  const isPinLike = /^\d{4,8}$/.test(trimmedCred);
  const now = new Date();

  const settingsRows = await prisma.setting.findMany({
    where: {key: {in: ['auth.maxFailedAttempts', 'auth.lockoutMinutes']}},
  });
  const settingsMap = new Map(settingsRows.map((s) => [s.key, s.value]));
  const maxAttemptsRaw = Number(settingsMap.get('auth.maxFailedAttempts'));
  const maxAttempts = Number.isFinite(maxAttemptsRaw) && maxAttemptsRaw > 0 ? Math.floor(maxAttemptsRaw) : 5;
  const lockoutMinRaw = Number(settingsMap.get('auth.lockoutMinutes'));
  const lockoutMinutes = Number.isFinite(lockoutMinRaw) && lockoutMinRaw > 0 ? Math.floor(lockoutMinRaw) : 15;

  const target = await prisma.user.findFirst({
    where: {
      active: true,
      email: normalizedEmail,
    },
    include: {
      role: {include: {permissions: true}},
      permissionOverrides: true,
    },
  });

  if (!target || !target.role.active) {
    return null;
  }

  const perms = computeEffectivePermissions({
    isOwner: target.isOwner,
    rolePermissionKeys: target.role.permissions.map((p) => p.permissionKey),
    overrides: target.permissionOverrides,
  });
  const permSet = new Set(perms);
  const hasRequired = target.isOwner || requiredPermissions.some((p) => permSet.has(p));
  if (!hasRequired) return null;

  if (isPinLike) {
    if (target.pinLockedUntil && target.pinLockedUntil > now) {
      throw new AppError({
        code: ErrorCode.ACCOUNT_LOCKED,
        statusCode: 423,
        message: 'PIN do supervisor temporariamente bloqueado. Use senha ou aguarde.',
      });
    }
  } else if (target.lockedUntil && target.lockedUntil > now) {
    throw new AppError({
      code: ErrorCode.ACCOUNT_LOCKED,
      statusCode: 423,
      message: 'Conta do supervisor temporariamente bloqueada.',
    });
  }

  let ok = false;
  let matchedViaPin = false;
  if (isPinLike && target.pinHash) {
    ok = await verifySecret(target.pinHash, trimmedCred);
    if (ok) matchedViaPin = true;
  }
  if (!ok) {
    ok = await verifySecret(target.passwordHash, authInput.credential);
  }

  if (ok) {
    if (matchedViaPin && (target.pinFailedCount > 0 || target.pinLockedUntil)) {
      await prisma.user.update({
        where: {id: target.id},
        data: {pinFailedCount: 0, pinLockedUntil: null},
      });
    } else if (!matchedViaPin && (target.failedLoginCount > 0 || target.lockedUntil)) {
      await prisma.user.update({
        where: {id: target.id},
        data: {failedLoginCount: 0, lockedUntil: null},
      });
    }
    return {
      id: target.id,
      name: target.name,
      roleName: target.role.name,
      permissions: perms,
    };
  }

  if (isPinLike && target.pinHash) {
    const inc = await prisma.user.update({
      where: {id: target.id},
      data: {pinFailedCount: {increment: 1}},
      select: {pinFailedCount: true},
    });
    if (inc.pinFailedCount >= maxAttempts) {
      const lockMinutes = computeProgressiveLockMinutes(
        inc.pinFailedCount,
        maxAttempts,
        lockoutMinutes,
      );
      const pinLockedUntil = new Date(Date.now() + lockMinutes * 60 * 1000);
      await prisma.user.updateMany({
        where: {id: target.id, pinFailedCount: inc.pinFailedCount},
        data: {pinLockedUntil},
      });
      throw new AppError({
        code: ErrorCode.ACCOUNT_LOCKED,
        statusCode: 423,
        message: `PIN do supervisor bloqueado por ${lockMinutes} minuto(s) após várias tentativas incorretas.`,
      });
    }
  } else {
    const inc = await prisma.user.update({
      where: {id: target.id},
      data: {failedLoginCount: {increment: 1}},
      select: {failedLoginCount: true},
    });
    if (inc.failedLoginCount >= maxAttempts) {
      const lockMinutes = computeProgressiveLockMinutes(
        inc.failedLoginCount,
        maxAttempts,
        lockoutMinutes,
      );
      const lockedUntil = new Date(Date.now() + lockMinutes * 60 * 1000);
      await prisma.user.updateMany({
        where: {id: target.id, failedLoginCount: inc.failedLoginCount},
        data: {lockedUntil},
      });
      throw new AppError({
        code: ErrorCode.ACCOUNT_LOCKED,
        statusCode: 423,
        message: `Conta do supervisor bloqueada por ${lockMinutes} minuto(s) após várias tentativas incorretas.`,
      });
    }
  }
  return null;
}

function actorHasAny(actor: AuthenticatedActor, perms: string[]): boolean {
  return actor.isOwner || perms.some((p) => actor.permissionSet.has(p));
}

async function resolvePosFinanceMeta(tx: Prisma.TransactionClient, kind: PosSaleKind) {
  const catCode = kind === 'RENTAL' ? '1.02' : '1.01';
  const ccCode = kind === 'RENTAL' ? 'LOCACOES' : 'VENDAS_LOJA';
  const [cat, fallbackCat, cc, fallbackCc] = await Promise.all([
    tx.financeCategory.findFirst({where: {code: catCode, active: true}}),
    tx.financeCategory.findFirst({where: {type: 'REVENUE', active: true}, orderBy: {code: 'asc'}}),
    tx.financeCostCenter.findFirst({where: {code: ccCode, active: true}}),
    tx.financeCostCenter.findFirst({where: {active: true}, orderBy: {code: 'asc'}}),
  ]);
  return {
    categoryId: cat?.id ?? fallbackCat?.id ?? null,
    costCenterId: cc?.id ?? fallbackCc?.id ?? null,
  };
}

async function computeSessionReportMetrics(
  prisma: PrismaClient | Prisma.TransactionClient,
  sessionId: string,
) {
  const session = await prisma.posCashSession.findUnique({
    where: {id: sessionId},
    include: {
      account: true,
      movements: {orderBy: {createdAt: 'asc'}},
      sales: {
        include: {payments: true, items: true},
        orderBy: {createdAt: 'asc'},
      },
      returns: {orderBy: {createdAt: 'asc'}},
    },
  });
  if (!session) {
    throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Sessão de caixa não encontrada.'});
  }

  let suprimentoCents = 0;
  let sangriaCents = 0;
  let cashRefundsCents = 0;

  for (const m of session.movements) {
    if (m.movementType === 'SUPRIMENTO') suprimentoCents += m.amountCents;
    else if (m.movementType === 'SANGRIA') sangriaCents += m.amountCents;
    else if (m.movementType === 'REFUND_OUT') cashRefundsCents += m.amountCents;
  }

  const expectedSalesByMethod: Partial<Record<PosPaymentMethodCode, number>> = {};
  let salesCount = 0;
  let cancelledCount = 0;
  let grossSalesCents = 0;
  let discountsCents = 0;
  let netSalesCents = 0;

  for (const sale of session.sales) {
    if (sale.status === 'CANCELLED') {
      cancelledCount += 1;
      continue;
    }
    salesCount += 1;
    grossSalesCents += sale.subtotalCents;
    discountsCents += sale.discountCents;
    netSalesCents += sale.totalCents;

    for (const p of sale.payments) {
      if (p.status !== 'APPROVED') continue;
      const code = p.paymentMethod as PosPaymentMethodCode;
      expectedSalesByMethod[code] = (expectedSalesByMethod[code] ?? 0) + p.netAmountCents;
    }
  }

  const countedByMethod: Partial<Record<PosPaymentMethodCode, number>> = session.countedBreakdownJson
    ? normalizePosMethodMap(JSON.parse(session.countedBreakdownJson) as Record<string, unknown>)
    : {};

  const closingDiff = calculateCashClosingDiffs({
    openingFloatCents: session.openingFloatCents,
    suprimentoCents,
    sangriaCents,
    cashRefundsCents,
    expectedSalesByMethod,
    countedByMethod,
  });

  return {
    session,
    salesCount,
    cancelledCount,
    returnsCount: session.returns.length,
    grossSalesCents,
    discountsCents,
    netSalesCents,
    suprimentoCents,
    sangriaCents,
    cashRefundsCents,
    expectedSalesByMethod,
    closingDiff,
  };
}

function buildPosReceiptInputFromSale(params: {
  company: {
    tradeName: string;
    legalName: string | null;
    cnpj: string | null;
    phone: string | null;
    street: string | null;
    number: string | null;
    neighborhood: string | null;
    city: string | null;
    state: string | null;
    receiptFooterText: string | null;
  } | null;
  sale: Prisma.PosSaleGetPayload<{
    include: {
      items: true;
      payments: true;
      rentalOrder: true;
    };
  }>;
}): PosReceiptInput {
  const {company, sale} = params;
  const addrParts = [
    company?.street ? `${company.street}${company.number ? `, ${company.number}` : ''}` : null,
    company?.neighborhood,
    company?.city && company?.state ? `${company.city}/${company.state}` : company?.city,
  ].filter(Boolean);

  return {
    companyName: company?.tradeName ?? 'ZiNC Decorações & Festas',
    companyLegalName: company?.legalName ?? null,
    companyCnpj: company?.cnpj ?? null,
    companyPhone: company?.phone ?? null,
    companyAddress: addrParts.length > 0 ? addrParts.join(' - ') : null,
    receiptFooterText: company?.receiptFooterText ?? null,
    saleCode: sale.code,
    kind: (sale.kind as PosSaleKind) || 'SALE',
    issuedAtLabel: formatDateTimeBR(sale.createdAt),
    operatorName: sale.operatorName || 'Operador Loja',
    customerName: sale.customerName,
    customerDocument: sale.customerDocument,
    customerPhone: sale.customerPhone,
    isRentalOrder: Boolean(sale.rentalOrderId),
    rentalOrderCode: sale.rentalOrder?.code ?? null,
    pickupDate: sale.rentalOrder?.pickupDate ?? null,
    returnDate: sale.rentalOrder?.returnDate ?? null,
    depositCents: sale.depositCents,
    items: sale.items.map((it) => ({
      code: it.code,
      name: it.variantLabel ? `${it.name} (${it.variantLabel})` : it.name,
      typeShortLabel:
        POS_CART_ITEM_TYPE_META[it.itemType as PosCartItemType]?.shortLabel ?? it.itemType,
      quantity: it.quantity,
      unitPriceCents: it.unitPriceCents,
      discountCents: it.discountCents,
      totalCents: it.totalCents,
      isRental: it.isRental,
    })),
    subtotalCents: sale.subtotalCents,
    discountCents: sale.discountCents,
    totalCents: sale.totalCents,
    paidCents: sale.paidCents,
    changeCents: sale.changeCents,
    tenders: sale.payments.map((p) => ({
      paymentMethod: p.paymentMethod as PosPaymentMethodCode,
      amountCents: p.amountCents,
      installments: p.installments,
    })),
    notes: sale.notes,
  };
}

export function registerPosRoutes(app: FastifyInstance, prisma: PrismaClient): void {
  const canOperatePos = requireAnyPermission(prisma, ['pos:operate']);
  const canViewPos = requireAnyPermission(prisma, ['pos:operate', 'sales:view']);

  const supervisorSessionLimiter = new MemoryRateLimiter({
    maxAttempts: 10,
    windowMs: 15 * 60 * 1000,
    maxEntries: 5000,
  });
  const supervisorIpLimiter = new MemoryRateLimiter({
    maxAttempts: 20,
    windowMs: 15 * 60 * 1000,
    maxEntries: 5000,
  });
  supervisorSessionLimiter.startCleanupInterval(5 * 60 * 1000);
  supervisorIpLimiter.startCleanupInterval(5 * 60 * 1000);
  app.addHook('onClose', async () => {
    supervisorSessionLimiter.stopCleanupInterval();
    supervisorIpLimiter.stopCleanupInterval();
  });

  // Bootstrap rapido do PDV (sessao aberta, caixas financeiros, categorias, itens populares e orcamentos aprovados)
  app.get('/api/v1/pos/bootstrap', {preHandler: canViewPos}, async (_request, reply) => {
    const [
      openSessionRow,
      accounts,
      categories,
      products,
      rentalModels,
      kits,
      services,
      pendingQuotes,
      pendingCustomOrders,
      activeRentals,
      sellers,
      company,
      suspendedCount,
      terminals,
      fiscalConfig,
    ] = await Promise.all([
      prisma.posCashSession.findFirst({
        where: {status: 'OPEN'},
        orderBy: {openedAt: 'desc'},
      }),
      prisma.financeAccount.findMany({
        where: {active: true},
        orderBy: [{accountType: 'asc'}, {isDefault: 'desc'}, {name: 'asc'}],
      }),
      prisma.catalogCategory.findMany({
        where: {active: true},
        orderBy: {name: 'asc'},
      }),
      prisma.product.findMany({
        where: {active: true},
        include: {
          barcodes: true,
          variants: {where: {active: true}},
          photos: {orderBy: {sortOrder: 'asc'}, take: 1},
          category: {select: {id: true, name: true, colorHex: true}},
        },
        orderBy: [{salesCount: 'desc'}, {name: 'asc'}],
        take: 100,
      }),
      prisma.rentalModel.findMany({
        where: {active: true},
        include: {
          photos: {orderBy: {sortOrder: 'asc'}, take: 1},
          category: {select: {id: true, name: true, colorHex: true}},
          units: {select: {id: true, status: true, assetCode: true, qrCodePayload: true}},
        },
        orderBy: {name: 'asc'},
        take: 60,
      }),
      prisma.kit.findMany({
        where: {active: true},
        include: {
          photos: {orderBy: {sortOrder: 'asc'}, take: 1},
          items: true,
        },
        orderBy: {name: 'asc'},
        take: 40,
      }),
      prisma.decorationService.findMany({
        where: {active: true},
        orderBy: {name: 'asc'},
        take: 40,
      }),
      prisma.rentalQuote.findMany({
        where: {status: {in: ['APPROVED', 'SENT', 'DRAFT']}},
        include: {
          items: {orderBy: {sortOrder: 'asc'}},
          customer: {
            select: {id: true, name: true, document: true, creditLimitCents: true, creditBalanceCents: true, status: true},
          },
        },
        orderBy: {updatedAt: 'desc'},
        take: 25,
      }),
      prisma.customOrder.findMany({
        where: {
          stage: {not: 'CANCELLED'},
          remainingCents: {gt: 0},
        },
        select: {
          id: true,
          code: true,
          orderType: true,
          stage: true,
          customerId: true,
          customerName: true,
          customerPhone: true,
          title: true,
          dueDate: true,
          dueTime: true,
          totalCents: true,
          signalPaidCents: true,
          remainingCents: true,
        },
        orderBy: [{dueDate: 'asc'}, {createdAt: 'desc'}],
        take: 30,
      }),
      prisma.rentalOrder.findMany({
        where: {status: {in: ['PICKED_UP', 'IN_RENTAL', 'RETURNED']}},
        include: {
          allocations: {select: {id: true, unitAssetCode: true, status: true}},
        },
        orderBy: {returnDate: 'asc'},
        take: 30,
      }),
      prisma.employee.findMany({
        where: {active: true, isSeller: true},
        select: {id: true, name: true, jobTitle: true},
        orderBy: {name: 'asc'},
      }),
      prisma.company.findUnique({
        where: {id: 'zinc-loja-unica'},
        select: {
          tradeName: true,
          legalName: true,
          cnpj: true,
          phone: true,
          city: true,
          pixKeyType: true,
          pixKey: true,
          pixReceiverName: true,
          pixCity: true,
          receiptFooterText: true,
        },
      }),
      prisma.posSuspendedCart.count(),
      prisma.paymentTerminal.findMany({
        where: {active: true},
        orderBy: [{isDefault: 'desc'}, {name: 'asc'}],
      }),
      prisma.fiscalConfig.upsert({
        where: {id: 'zinc-fiscal-unica'},
        update: {},
        create: {id: 'zinc-fiscal-unica'},
      }),
    ]);

    let openSession: Record<string, unknown> | null = null;
    if (openSessionRow) {
      const metrics = await computeSessionReportMetrics(prisma, openSessionRow.id);
      openSession = {
        ...metrics.session,
        liveSummary: {
          salesCount: metrics.salesCount,
          cancelledCount: metrics.cancelledCount,
          returnsCount: metrics.returnsCount,
          grossSalesCents: metrics.grossSalesCents,
          netSalesCents: metrics.netSalesCents,
          expectedCashCents: metrics.closingDiff.expectedCashCents,
          expectedTotalCents: metrics.closingDiff.expectedTotalCents,
        },
      };
    }

    const nowMs = Date.now();
    return reply.status(200).send({
      openSession,
      suspendedCount,
      accounts,
      categories,
      sellers,
      company,
      terminals: terminals.map((t) => ({
        id: t.id,
        name: t.name,
        provider: t.provider,
        debitFeeBps: t.debitFeeBps,
        credit1xFeeBps: t.credit1xFeeBps,
        creditInstallmentFeesBps: normalizeCreditInstallmentFeesBps(
          t.creditInstallmentFeesJson,
          t.credit1xFeeBps,
        ),
        anticipationFeeBps: t.anticipationFeeBps,
        settlementDaysDebit: t.settlementDaysDebit,
        settlementDaysCredit: t.settlementDaysCredit,
        passFeeToCustomer: t.passFeeToCustomer,
        isDefault: t.isDefault,
      })),
      fiscalConfig: {
        environment: fiscalConfig.environment,
        defaultModel: fiscalConfig.defaultModel,
        autoOfferOnPos: fiscalConfig.autoOfferOnPos,
      },
      pendingQuotes,
      pendingCustomOrders,
      activeRentals,
      catalog: {
        products: products.map((p) => {
          const promoActive =
            p.promoPriceCents != null &&
            (!p.promoStartAt || p.promoStartAt.getTime() <= nowMs) &&
            (!p.promoEndAt || p.promoEndAt.getTime() >= nowMs);
          return {
            id: p.id,
            sku: p.sku,
            name: p.name,
            categoryId: p.categoryId,
            categoryName: p.category?.name ?? 'Produtos',
            salePriceCents: promoActive ? p.promoPriceCents! : p.salePriceCents,
            regularPriceCents: p.salePriceCents,
            promoActive,
            currentStockQty: p.currentStockQty,
            unit: p.unit,
            salesCount: p.salesCount,
            photoDataUrl: p.photos[0]?.dataUrl ?? null,
            barcodes: p.barcodes.map((b) => b.barcode),
            variants: p.variants.map((v) => ({
              id: v.id,
              sku: v.sku,
              barcode: v.barcode,
              color: v.color,
              size: v.size,
              salePriceOverrideCents: v.salePriceCents,
              currentStockQty: v.stockQty,
            })),
          };
        }),
        rentalModels: rentalModels.map((rm) => ({
          id: rm.id,
          code: rm.code,
          name: rm.name,
          categoryId: rm.categoryId,
          categoryName: rm.category?.name ?? 'Acervo Locação',
          dailyPriceCents: rm.dailyPriceCents,
          weekendPriceCents: rm.weekendPriceCents,
          weeklyPriceCents: rm.weekPriceCents,
          depositCents: rm.depositCents,
          totalUnits: rm.units.length,
          availableUnitsNow: rm.units.filter((u) => u.status === 'AVAILABLE').length,
          photoDataUrl: rm.photos[0]?.dataUrl ?? null,
        })),
        kits: kits.map((k) => {
          const effectivePrice = k.promoPriceCents > 0 ? k.promoPriceCents : k.regularTotalCents;
          const isRentalKit =
            k.kitMode !== 'SALE' || k.items.some((ki) => ki.componentType === 'RENTAL_MODEL');
          return {
            id: k.id,
            code: k.code,
            name: k.name,
            kitType: isRentalKit ? 'RENTAL' : 'SALE',
            rentalPriceCents: isRentalKit ? effectivePrice : 0,
            salePriceCents: isRentalKit ? 0 : effectivePrice,
            depositCents: k.depositCents,
            photoDataUrl: k.photos[0]?.dataUrl ?? null,
            itemsCount: k.items.length,
          };
        }),
        services: services.map((s) => ({
          id: s.id,
          code: s.code,
          name: s.name,
          priceCents: s.basePriceCents > 0 ? s.basePriceCents : s.unitPriceCents,
          serviceType: s.serviceType,
        })),
      },
    });
  });

  // Busca omnibox ultrarrapida com suporte a 3*codigo e ZINC-PAT:...
  app.get('/api/v1/pos/search', {preHandler: canViewPos}, async (request, reply) => {
    const qRaw = ((request.query as {q?: string}).q ?? '').trim();
    const parsedScan = parsePosScanInput(qRaw);
    const term = parsedScan.query;

    if (!term) {
      return reply.status(200).send({
        parsedScan,
        exactMatch: null,
        rentalUnitMatch: null,
        results: [],
      });
    }

    const nowMs = Date.now();

    // 1. Verificar codigo de barras exato de Produto ou Variacao, ou QR patrimonial de acervo
    const [barcodeHit, variantHit, skuProdHit, unitHit] = await Promise.all([
      prisma.productBarcode.findUnique({
        where: {barcode: term},
        include: {
          product: {
            include: {
              photos: {orderBy: {sortOrder: 'asc'}, take: 1},
              variants: {where: {active: true}},
            },
          },
        },
      }),
      prisma.productVariant.findFirst({
        where: {
          active: true,
          OR: [{sku: term}, {barcode: term}],
        },
        include: {
          product: {
            include: {
              photos: {orderBy: {sortOrder: 'asc'}, take: 1},
            },
          },
        },
      }),
      prisma.product.findFirst({
        where: {active: true, sku: term},
        include: {
          photos: {orderBy: {sortOrder: 'asc'}, take: 1},
          variants: {where: {active: true}},
        },
      }),
      prisma.rentalUnit.findFirst({
        where: {
          active: true,
          OR: [
            ...(parsedScan.qrPayload ? [{qrCodePayload: parsedScan.qrPayload}] : []),
            {qrCodePayload: term},
            {assetCode: term},
          ],
        },
        include: {
          rentalModel: {
            include: {photos: {orderBy: {sortOrder: 'asc'}, take: 1}},
          },
          allocations: {
            where: {status: {in: ['RESERVED', 'SEPARATED', 'PICKED_UP', 'IN_RENTAL', 'RETURNED']}},
            include: {
              rentalOrder: true,
            },
            orderBy: {createdAt: 'desc'},
            take: 1,
          },
        },
      }),
    ]);

    let exactMatch: Record<string, unknown> | null = null;
    if (variantHit && variantHit.product.active) {
      const p = variantHit.product;
      const basePromo =
        p.promoPriceCents != null &&
        (!p.promoStartAt || p.promoStartAt.getTime() <= nowMs) &&
        (!p.promoEndAt || p.promoEndAt.getTime() >= nowMs);
      const effectivePrice =
        variantHit.salePriceCents ?? (basePromo ? p.promoPriceCents! : p.salePriceCents);
      exactMatch = {
        itemType: 'PRODUCT',
        productId: p.id,
        productVariantId: variantHit.id,
        code: variantHit.sku,
        name: p.name,
        variantLabel: [variantHit.color, variantHit.size].filter(Boolean).join(' / ') || variantHit.sku,
        unitPriceCents: effectivePrice,
        stockQty: variantHit.stockQty,
        photoDataUrl: p.photos[0]?.dataUrl ?? null,
      };
    } else if (barcodeHit && barcodeHit.product.active) {
      const p = barcodeHit.product;
      const promoActive =
        p.promoPriceCents != null &&
        (!p.promoStartAt || p.promoStartAt.getTime() <= nowMs) &&
        (!p.promoEndAt || p.promoEndAt.getTime() >= nowMs);
      exactMatch = {
        itemType: 'PRODUCT',
        productId: p.id,
        productVariantId: null,
        code: p.sku,
        name: p.name,
        variantLabel: null,
        unitPriceCents: promoActive ? p.promoPriceCents! : p.salePriceCents,
        stockQty: p.currentStockQty,
        photoDataUrl: p.photos[0]?.dataUrl ?? null,
        hasVariants: p.variants.length > 0,
      };
    } else if (skuProdHit) {
      const p = skuProdHit;
      const promoActive =
        p.promoPriceCents != null &&
        (!p.promoStartAt || p.promoStartAt.getTime() <= nowMs) &&
        (!p.promoEndAt || p.promoEndAt.getTime() >= nowMs);
      exactMatch = {
        itemType: 'PRODUCT',
        productId: p.id,
        productVariantId: null,
        code: p.sku,
        name: p.name,
        variantLabel: null,
        unitPriceCents: promoActive ? p.promoPriceCents! : p.salePriceCents,
        stockQty: p.currentStockQty,
        photoDataUrl: p.photos[0]?.dataUrl ?? null,
        hasVariants: p.variants.length > 0,
      };
    } else if (unitHit && unitHit.rentalModel.active) {
      const rm = unitHit.rentalModel;
      exactMatch = {
        itemType: 'RENTAL_MODEL',
        rentalModelId: rm.id,
        code: rm.code,
        name: rm.name,
        unitAssetCode: unitHit.assetCode,
        unitPriceCents: rm.dailyPriceCents,
        depositCents: rm.depositCents,
        photoDataUrl: rm.photos[0]?.dataUrl ?? null,
      };
    }

    // 2. Busca ampla para listagem
    const [products, rentalModels, kits, services] = await Promise.all([
      prisma.product.findMany({
        where: {
          active: true,
          OR: [
            {name: {contains: term}},
            {sku: {contains: term}},
            {barcodes: {some: {barcode: {contains: term}}}},
          ],
        },
        include: {
          photos: {orderBy: {sortOrder: 'asc'}, take: 1},
          variants: {where: {active: true}},
        },
        take: 20,
      }),
      prisma.rentalModel.findMany({
        where: {
          active: true,
          OR: [{name: {contains: term}}, {code: {contains: term}}],
        },
        include: {
          photos: {orderBy: {sortOrder: 'asc'}, take: 1},
          units: {select: {status: true}},
        },
        take: 15,
      }),
      prisma.kit.findMany({
        where: {
          active: true,
          OR: [{name: {contains: term}}, {code: {contains: term}}],
        },
        include: {
          photos: {orderBy: {sortOrder: 'asc'}, take: 1},
          items: true,
        },
        take: 10,
      }),
      prisma.decorationService.findMany({
        where: {
          active: true,
          OR: [{name: {contains: term}}, {code: {contains: term}}],
        },
        take: 10,
      }),
    ]);

    const results = [
      ...products.map((p) => {
        const promoActive =
          p.promoPriceCents != null &&
          (!p.promoStartAt || p.promoStartAt.getTime() <= nowMs) &&
          (!p.promoEndAt || p.promoEndAt.getTime() >= nowMs);
        return {
          itemType: 'PRODUCT' as const,
          productId: p.id,
          code: p.sku,
          name: p.name,
          unitPriceCents: promoActive ? p.promoPriceCents! : p.salePriceCents,
          stockQty: p.currentStockQty,
          photoDataUrl: p.photos[0]?.dataUrl ?? null,
          variants: p.variants,
        };
      }),
      ...rentalModels.map((rm) => ({
        itemType: 'RENTAL_MODEL' as const,
        rentalModelId: rm.id,
        code: rm.code,
        name: rm.name,
        unitPriceCents: rm.dailyPriceCents,
        weekendPriceCents: rm.weekendPriceCents,
        depositCents: rm.depositCents,
        availableUnitsNow: rm.units.filter((u) => u.status === 'AVAILABLE').length,
        photoDataUrl: rm.photos[0]?.dataUrl ?? null,
      })),
      ...kits.map((k) => {
        const effectivePrice = k.promoPriceCents > 0 ? k.promoPriceCents : k.regularTotalCents;
        const isRentalKit =
          k.kitMode !== 'SALE' || k.items.some((ki) => ki.componentType === 'RENTAL_MODEL');
        return {
          itemType: 'KIT' as const,
          kitId: k.id,
          code: k.code,
          name: k.name,
          unitPriceCents: effectivePrice,
          rentalPriceCents: isRentalKit ? effectivePrice : 0,
          salePriceCents: isRentalKit ? 0 : effectivePrice,
          depositCents: k.depositCents,
          photoDataUrl: k.photos[0]?.dataUrl ?? null,
        };
      }),
      ...services.map((s) => ({
        itemType: 'SERVICE' as const,
        serviceId: s.id,
        code: s.code,
        name: s.name,
        unitPriceCents: s.basePriceCents > 0 ? s.basePriceCents : s.unitPriceCents,
        photoDataUrl: null,
      })),
    ];

    const rentalUnitMatch = unitHit
      ? {
          id: unitHit.id,
          assetCode: unitHit.assetCode,
          qrCodePayload: unitHit.qrCodePayload,
          status: unitHit.status,
          rentalModelId: unitHit.rentalModelId,
          modelName: unitHit.rentalModel.name,
          activeAllocation: unitHit.allocations[0]
            ? {
                id: unitHit.allocations[0].id,
                status: unitHit.allocations[0].status,
                rentalOrderId: unitHit.allocations[0].rentalOrderId,
                rentalOrderCode: unitHit.allocations[0].rentalOrder.code,
                customerName: unitHit.allocations[0].rentalOrder.customerName,
                returnDate: unitHit.allocations[0].rentalOrder.returnDate,
                orderStatus: unitHit.allocations[0].rentalOrder.status,
              }
            : null,
        }
      : null;

    return reply.status(200).send({
      parsedScan,
      exactMatch,
      rentalUnitMatch,
      results,
    });
  });

  // Verificacao de autorizacao de supervisor (PIN ou senha) para desconto ou cancelamento
  const verifySupervisorSchema = supervisorAuthSchema.extend({
    action: z.enum(['DISCOUNT', 'CANCEL', 'CUSTOM_VALUE']).optional(),
  });
  app.post('/api/v1/pos/verify-supervisor', {preHandler: canOperatePos}, async (request, reply) => {
    const parsed = verifySupervisorSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Informe a credencial do supervisor.',
      });
    }

    const requiredPerms =
      parsed.data.action === 'CANCEL'
        ? ['pos:cancel', 'approvals:manage']
        : ['pos:discount', 'approvals:manage'];

    const actor = request.authUser!;
    const supervisor = await verifySupervisorCredential(prisma, parsed.data, requiredPerms, {
      sessionId: actor.sessionId,
      ip: request.ip,
      sessionLimiter: supervisorSessionLimiter,
      ipLimiter: supervisorIpLimiter,
    });

    if (!supervisor) {
      await writeAuditLog(prisma, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'POS_SUPERVISOR_OVERRIDE_FAILED',
        entityType: 'PosSale',
        summary: `Tentativa de autorização gerencial no PDV negada (${actor.name}).`,
        ipAddress: request.ip,
        requestId: request.id,
      });
      throw new AppError({
        code: ErrorCode.UNAUTHORIZED,
        message: 'PIN ou senha de supervisor inválido ou sem permissão gerencial.',
      });
    }

    await writeAuditLog(prisma, {
      actorUserId: supervisor.id,
      actorName: supervisor.name,
      actorRole: supervisor.roleName,
      action: 'POS_SUPERVISOR_OVERRIDE_VERIFIED',
      entityType: 'PosSale',
      summary: `Supervisor ${supervisor.name} autorizou operação (${parsed.data.action ?? 'GERAL'}) no caixa de ${actor.name}.`,
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(200).send({
      verified: true,
      supervisor,
    });
  });

  // Listar sessoes de caixa
  app.get('/api/v1/pos/sessions', {preHandler: canViewPos}, async (request, reply) => {
    const {status} = request.query as {status?: string};
    const sessions = await prisma.posCashSession.findMany({
      where: status ? {status} : {},
      include: {
        account: {select: {id: true, name: true, accountType: true}},
        _count: {select: {sales: true, movements: true, returns: true}},
      },
      orderBy: {openedAt: 'desc'},
      take: 40,
    });
    return reply.status(200).send({sessions});
  });

  // Sessao aberta atual
  app.get('/api/v1/pos/sessions/current', {preHandler: canViewPos}, async (_request, reply) => {
    const openSession = await prisma.posCashSession.findFirst({
      where: {status: 'OPEN'},
      orderBy: {openedAt: 'desc'},
    });
    if (!openSession) {
      return reply.status(200).send({session: null});
    }
    const metrics = await computeSessionReportMetrics(prisma, openSession.id);
    return reply.status(200).send({
      session: metrics.session,
      summary: {
        salesCount: metrics.salesCount,
        cancelledCount: metrics.cancelledCount,
        returnsCount: metrics.returnsCount,
        grossSalesCents: metrics.grossSalesCents,
        discountsCents: metrics.discountsCents,
        netSalesCents: metrics.netSalesCents,
        expectedCashCents: metrics.closingDiff.expectedCashCents,
        expectedTotalCents: metrics.closingDiff.expectedTotalCents,
      },
    });
  });

  // Abertura de caixa
  app.post('/api/v1/pos/sessions/open', {preHandler: canOperatePos}, async (request, reply) => {
    const parsed = openSessionSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados inválidos para abertura de caixa.',
      });
    }

    const data = parsed.data;
    const actor = request.authUser!;

    const session = await runSerializedWriteTx(prisma, async (tx) => {
      const existingOpen = await tx.posCashSession.findFirst({
        where: {status: 'OPEN'},
      });
      if (existingOpen) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: `Já existe um caixa aberto (${existingOpen.code} · operador ${existingOpen.operatorName}). Feche-o antes de abrir outra sessão.`,
        });
      }

      const account = await tx.financeAccount.findUnique({where: {id: data.accountId}});
      if (!account || !account.active) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Conta ou gaveta financeira informada não encontrada ou inativa.',
        });
      }

      const code = await allocateNextSequenceCode(tx, 'CAIXA_SESSAO', 'CX-', 6);
      const created = await tx.posCashSession.create({
        data: {
          code,
          registerName: data.registerName,
          accountId: account.id,
          operatorUserId: actor.userId,
          operatorName: actor.name,
          status: 'OPEN',
          openingFloatCents: data.openingFloatCents,
          expectedCashCents: data.openingFloatCents,
          openingNotes: data.openingNotes || null,
          movements: {
            create: [
              {
                movementType: 'OPENING',
                paymentMethod: 'DINHEIRO',
                amountCents: data.openingFloatCents,
                description: `Abertura do caixa ${code} (${account.name})`,
                financeAccountId: account.id,
                actorUserId: actor.userId,
                actorName: actor.name,
              },
            ],
          },
        },
        include: {
          account: true,
          movements: true,
        },
      });

      await writeAuditLog(tx, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'POS_SESSION_OPENED',
        entityType: 'PosCashSession',
        entityId: created.id,
        summary: `Caixa ${created.code} aberto por ${actor.name} na conta "${account.name}" com fundo de troco de ${formatBRL(data.openingFloatCents)}.`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return created;
    });

    return reply.status(201).send({session});
  });

  // Sangria e Suprimento no caixa aberto
  app.post(
    '/api/v1/pos/sessions/:id/movements',
    {preHandler: canOperatePos},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const parsed = cashMovementSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados inválidos para sangria/suprimento.',
        });
      }

      const data = parsed.data;
      const actor = request.authUser!;
      const todayIso = todayIsoDateSP();

      const result = await runSerializedWriteTx(prisma, async (tx) => {
        const session = await tx.posCashSession.findUnique({
          where: {id},
          include: {account: true},
        });
        if (!session) {
          throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Sessão de caixa não encontrada.'});
        }
        if (session.status !== 'OPEN') {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: 'Este caixa já foi fechado e não aceita novas movimentações.',
          });
        }

        const isSangria = data.movementType === 'SANGRIA';
        const metrics = await computeSessionReportMetrics(tx, session.id);
        if (isSangria && data.amountCents > metrics.closingDiff.expectedCashCents) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: `Saldo em dinheiro na gaveta insuficiente para sangria (disponível: ${formatBRL(metrics.closingDiff.expectedCashCents)}).`,
          });
        }

        const movement = await tx.posCashMovement.create({
          data: {
            sessionId: session.id,
            movementType: data.movementType,
            paymentMethod: 'DINHEIRO',
            amountCents: data.amountCents,
            description: data.description,
            financeAccountId: session.accountId,
            actorUserId: actor.userId,
            actorName: actor.name,
          },
        });

        const delta = isSangria ? -data.amountCents : data.amountCents;
        await tx.financeAccount.update({
          where: {id: session.accountId},
          data: {balanceCents: {increment: delta}},
        });

        await tx.financeCashMovement.create({
          data: {
            accountId: session.accountId,
            movementType: isSangria ? 'OUTFLOW' : 'INFLOW',
            direction: isSangria ? 'OUT' : 'IN',
            amountCents: data.amountCents,
            movementDate: todayIso,
            description: `PDV ${session.code} · ${isSangria ? 'Sangria' : 'Suprimento'}: ${data.description}`,
            paymentMethod: 'DINHEIRO',
            actorUserId: actor.userId,
            actorName: actor.name,
          },
        });

        const claimedSession = await tx.posCashSession.updateMany({
          where: {id: session.id, status: 'OPEN'},
          data: {
            expectedCashCents: metrics.closingDiff.expectedCashCents + delta,
          },
        });
        if (claimedSession.count !== 1) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: 'Este caixa já foi fechado e não aceita novas movimentações.',
          });
        }

        await writeAuditLog(tx, {
          actorUserId: actor.userId,
          actorName: actor.name,
          actorRole: actor.roleName,
          action: isSangria ? 'POS_SANGRIA' : 'POS_SUPRIMENTO',
          entityType: 'PosCashSession',
          entityId: session.id,
          summary: `${isSangria ? 'Sangria' : 'Suprimento'} de ${formatBRL(data.amountCents)} no caixa ${session.code}: ${data.description}`,
          ipAddress: request.ip,
          requestId: request.id,
        });

        return movement;
      });

      return reply.status(201).send({movement: result});
    },
  );

  // Relatorio X parcial
  app.get(
    '/api/v1/pos/sessions/:id/x-report',
    {preHandler: canViewPos},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const metrics = await computeSessionReportMetrics(prisma, id);
      const company = await prisma.company.findUnique({
        where: {id: 'zinc-loja-unica'},
        select: {tradeName: true},
      });

      const report = {
        reportKind: 'X' as const,
        companyName: company?.tradeName ?? 'ZiNC Decorações & Festas',
        sessionCode: metrics.session.code,
        registerName: metrics.session.registerName,
        accountName: metrics.session.account.name,
        operatorName: metrics.session.operatorName,
        openedAtLabel: formatDateTimeBR(metrics.session.openedAt),
        closedAtLabel: metrics.session.closedAt ? formatDateTimeBR(metrics.session.closedAt) : null,
        generatedAtLabel: formatDateTimeBR(new Date()),
        salesCount: metrics.salesCount,
        cancelledCount: metrics.cancelledCount,
        returnsCount: metrics.returnsCount,
        grossSalesCents: metrics.grossSalesCents,
        discountsCents: metrics.discountsCents,
        netSalesCents: metrics.netSalesCents,
        closingSummary: metrics.closingDiff,
        movements: metrics.session.movements,
      };

      const wantPdf = (request.query as {format?: string}).format === 'pdf';
      if (wantPdf) {
        const pdfBytes = generatePosReportPdfBytes(report);
        return reply
          .header('Content-Type', 'application/pdf')
          .header(
            'Content-Disposition',
            `inline; filename="${sanitizeFilenameForHeader(`relatorio-x-${metrics.session.code}.pdf`)}"`,
          )
          .send(Buffer.from(pdfBytes));
      }

      return reply.status(200).send({report});
    },
  );

  // Fechamento cego do caixa (Relatorio Z)
  app.post(
    '/api/v1/pos/sessions/:id/close',
    {preHandler: canOperatePos},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const parsed = closeSessionSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Informe os valores contados para fechamento.',
        });
      }

      const data = parsed.data;
      const actor = request.authUser!;
      const countedByMethod = normalizePosMethodMap(data.countedByMethod);

      const closed = await runSerializedWriteTx(prisma, async (tx) => {
        const metrics = await computeSessionReportMetrics(tx, id);
        if (metrics.session.status !== 'OPEN') {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: 'Esta sessão de caixa já foi encerrada.',
          });
        }

        const closingDiff = calculateCashClosingDiffs({
          openingFloatCents: metrics.session.openingFloatCents,
          suprimentoCents: metrics.suprimentoCents,
          sangriaCents: metrics.sangriaCents,
          cashRefundsCents: metrics.cashRefundsCents,
          expectedSalesByMethod: metrics.expectedSalesByMethod,
          countedByMethod,
        });

        const claimedClose = await tx.posCashSession.updateMany({
          where: {id, status: 'OPEN'},
          data: {
            status: 'CLOSED',
            expectedCashCents: closingDiff.expectedCashCents,
            countedCashCents: closingDiff.countedCashCents,
            expectedBreakdownJson: JSON.stringify(
              Object.fromEntries(closingDiff.methodBreakdown.map((m) => [m.method, m.expectedCents])),
            ),
            countedBreakdownJson: JSON.stringify(countedByMethod),
            differenceCents: closingDiff.totalDifferenceCents,
            closingNotes: data.closingNotes || null,
            closedByUserId: actor.userId,
            closedByName: actor.name,
            closedAt: new Date(),
          },
        });
        if (claimedClose.count !== 1) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: 'Esta sessão de caixa já foi encerrada simultaneamente.',
          });
        }
        const updated = await tx.posCashSession.findUniqueOrThrow({
          where: {id},
          include: {
            account: true,
            movements: {orderBy: {createdAt: 'asc'}},
          },
        });

        await writeAuditLog(tx, {
          actorUserId: actor.userId,
          actorName: actor.name,
          actorRole: actor.roleName,
          action: 'POS_SESSION_CLOSED',
          entityType: 'PosCashSession',
          entityId: updated.id,
          summary: `Caixa ${updated.code} encerrado (fechamento cego) por ${actor.name}. Esperado: ${formatBRL(closingDiff.expectedTotalCents)} · Contado: ${formatBRL(closingDiff.countedTotalCents)} · Diferença: ${formatBRL(closingDiff.totalDifferenceCents)}.`,
          ipAddress: request.ip,
          requestId: request.id,
        });

        return {updated, closingDiff, metrics};
      });

      return reply.status(200).send({
        session: closed.updated,
        zReport: {
          reportKind: 'Z',
          salesCount: closed.metrics.salesCount,
          cancelledCount: closed.metrics.cancelledCount,
          returnsCount: closed.metrics.returnsCount,
          grossSalesCents: closed.metrics.grossSalesCents,
          discountsCents: closed.metrics.discountsCents,
          netSalesCents: closed.metrics.netSalesCents,
          closingSummary: closed.closingDiff,
        },
      });
    },
  );

  app.get(
    '/api/v1/pos/sessions/:id/z-report.pdf',
    {preHandler: canViewPos},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const metrics = await computeSessionReportMetrics(prisma, id);
      const company = await prisma.company.findUnique({
        where: {id: 'zinc-loja-unica'},
        select: {tradeName: true},
      });

      const reportKind = metrics.session.status === 'CLOSED' ? 'Z' : 'X';
      const pdfBytes = generatePosReportPdfBytes({
        reportKind,
        companyName: company?.tradeName ?? 'ZiNC Decorações & Festas',
        sessionCode: metrics.session.code,
        registerName: metrics.session.registerName,
        accountName: metrics.session.account.name,
        operatorName: metrics.session.operatorName,
        openedAtLabel: formatDateTimeBR(metrics.session.openedAt),
        closedAtLabel: metrics.session.closedAt ? formatDateTimeBR(metrics.session.closedAt) : null,
        generatedAtLabel: formatDateTimeBR(new Date()),
        salesCount: metrics.salesCount,
        cancelledCount: metrics.cancelledCount,
        returnsCount: metrics.returnsCount,
        grossSalesCents: metrics.grossSalesCents,
        discountsCents: metrics.discountsCents,
        netSalesCents: metrics.netSalesCents,
        closingSummary: metrics.closingDiff,
        notes: metrics.session.closingNotes,
      });

      return reply
        .header('Content-Type', 'application/pdf')
        .header(
          'Content-Disposition',
          `inline; filename="${sanitizeFilenameForHeader(`relatorio-${reportKind.toLowerCase()}-${metrics.session.code}.pdf`)}"`,
        )
        .send(Buffer.from(pdfBytes));
    },
  );

  // Carrinhos suspensos (F5 / F6)
  app.get('/api/v1/pos/suspended', {preHandler: canViewPos}, async (_request, reply) => {
    const suspendedCarts = await prisma.posSuspendedCart.findMany({
      orderBy: {createdAt: 'desc'},
      take: 30,
    });
    return reply.status(200).send({suspendedCarts});
  });

  app.post('/api/v1/pos/suspended', {preHandler: canOperatePos}, async (request, reply) => {
    const parsed = suspendCartSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados inválidos para suspender carrinho.',
      });
    }
    const actor = request.authUser!;
    const data = parsed.data;
    const saved = await prisma.posSuspendedCart.create({
      data: {
        label: data.label,
        operatorUserId: actor.userId,
        operatorName: actor.name,
        customerId: data.customerId || null,
        customerName: data.customerName || 'Consumidor Balcão',
        isRentalMode: data.isRentalMode,
        pickupDate: data.pickupDate || null,
        pickupTime: data.pickupTime || null,
        returnDate: data.returnDate || null,
        returnTime: data.returnTime || null,
        globalDiscountCents: data.globalDiscountCents,
        cartJson: JSON.stringify(data.items),
        notes: data.notes || null,
      },
    });
    return reply.status(201).send({suspendedCart: saved});
  });

  app.delete('/api/v1/pos/suspended/:id', {preHandler: canOperatePos}, async (request, reply) => {
    const {id} = request.params as {id: string};
    await prisma.posSuspendedCart.deleteMany({where: {id}});
    return reply.status(200).send({ok: true});
  });

  // Finalizar venda / locacao / venda mista no caixa PDV
  app.post('/api/v1/pos/sales', {preHandler: canOperatePos}, async (request, reply) => {
    const parsed = createPosSaleSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados inválidos para concluir operação no PDV.',
      });
    }

    const data = parsed.data;
    const clientRequestId = data.clientRequestId?.trim() || null;
    const actor = request.authUser!;

    const fullSaleInclude = {
      items: {orderBy: {sortOrder: 'asc' as const}},
      payments: true,
      rentalOrder: true,
      contract: true,
      fiscalDocuments: {
        select: {
          id: true,
          code: true,
          model: true,
          environment: true,
          status: true,
          series: true,
          documentNumber: true,
          accessKey: true,
          issuedAt: true,
        },
        orderBy: {issuedAt: 'desc' as const},
      },
    };

    if (clientRequestId) {
      const existingSale = await prisma.posSale.findUnique({
        where: {clientRequestId},
        include: fullSaleInclude,
      });
      if (existingSale) {
        return reply.status(200).send({sale: existingSale, idempotentReplay: true});
      }
    }

    const todayIso = todayIsoDateSP();
    const pickupDate = data.pickupDate || todayIso;
    const returnDate = data.returnDate || shiftIsoDateDays(pickupDate, 1);
    if (returnDate < pickupDate) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'A data de devolução não pode ser anterior à retirada.',
      });
    }

    // Verificar permissões sensíveis (desconto / item valor livre / cliente restrito)
    const hasCustomItem = data.items.some((i) => i.itemType === 'CUSTOM_VALUE');
    const hasPriceOverride = data.items.some((i) => i.overridePriceCents != null);
    const hasDiscount =
      data.globalDiscountCents > 0 || data.items.some((i) => (i.discountCents ?? 0) > 0);

    let supervisorApprovedBy: string | null = null;
    const verifySupervisorOnce = async (requiredPerms: string[], reasonLabel: string) => {
      if (supervisorApprovedBy) return supervisorApprovedBy;
      if (!data.supervisorAuth) {
        throw new AppError({
          code: ErrorCode.FORBIDDEN,
          statusCode: 403,
          message: `${reasonLabel} exige permissão específica ou autorização do gerente/dono via PIN/senha.`,
        });
      }
      const sup = await verifySupervisorCredential(prisma, data.supervisorAuth, requiredPerms, {
        sessionId: actor.sessionId,
        ip: request.ip,
        sessionLimiter: supervisorSessionLimiter,
        ipLimiter: supervisorIpLimiter,
      });
      if (!sup) {
        throw new AppError({
          code: ErrorCode.UNAUTHORIZED,
          message: 'Credencial de autorização gerencial inválida ou sem permissão.',
        });
      }
      supervisorApprovedBy = `${sup.name} (${sup.roleName})`;
      return supervisorApprovedBy;
    };

    if ((hasDiscount || hasPriceOverride) && !actorHasAny(actor, ['pos:discount', 'approvals:manage'])) {
      await verifySupervisorOnce(['pos:discount', 'approvals:manage'], 'Aplicar desconto ou alterar preço');
    }
    if (hasCustomItem && !actorHasAny(actor, ['pos:discount', 'approvals:manage'])) {
      await verifySupervisorOnce(['pos:discount', 'approvals:manage'], 'Lançar item de valor livre');
    }

    let saleResult: {id: string; replay: boolean};
    try {
      saleResult = await runSerializableSqliteTx(prisma, async (tx) => {
        if (clientRequestId) {
          const existingInsideTx = await tx.posSale.findUnique({
            where: {clientRequestId},
            select: {id: true},
          });
          if (existingInsideTx) {
            return {id: existingInsideTx.id, replay: true};
          }
        }

        // 1. Validar sessão de caixa aberta
        const session = data.sessionId
          ? await tx.posCashSession.findUnique({
              where: {id: data.sessionId},
            include: {account: true},
          })
        : await tx.posCashSession.findFirst({
            where: {status: 'OPEN'},
            include: {account: true},
            orderBy: {openedAt: 'desc'},
          });

      if (!session || session.status !== 'OPEN') {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Nenhum caixa aberto encontrado. Abra o caixa antes de finalizar uma venda.',
        });
      }

      // 2. Validar cliente
      let customer: Prisma.CustomerGetPayload<{
        include: {phones: true; emails: true; addresses: true};
      }> | null = null;
      if (data.customerId) {
        customer = await tx.customer.findUnique({
          where: {id: data.customerId},
          include: {phones: true, emails: true, addresses: true},
        });
        if (!customer || !customer.active) {
          throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Cliente selecionado não encontrado ou inativo.'});
        }
      }

      const seller = data.sellerEmployeeId
        ? await tx.employee.findUnique({where: {id: data.sellerEmployeeId}})
        : null;

      // 3. Resolver itens do carrinho contra o banco real
      const rentalDays = Math.max(1, calculateRentalPeriodDays(pickupDate, returnDate));
      const nowMs = Date.now();
      const resolvedItems: Array<{
        itemType: PosCartItemType;
        productId: string | null;
        productVariantId: string | null;
        rentalModelId: string | null;
        kitId: string | null;
        serviceId: string | null;
        code: string;
        name: string;
        variantLabel: string | null;
        quantity: number;
        days: number;
        unitPriceCents: number;
        discountCents: number;
        totalCents: number;
        depositUnitCents: number;
        replacementValueCents: number;
        lateFeeDailyCents: number;
        isRental: boolean;
        photoDataUrl: string | null;
      }> = [];

      const requestedProductTotals = new Map<string, number>();
      const requestedVariantTotals = new Map<string, number>();

      for (const rawItem of data.items) {
        if (rawItem.itemType === 'PRODUCT') {
          if (!rawItem.productId) {
            throw new AppError({code: ErrorCode.VALIDATION_ERROR, message: 'Produto sem identificador.'});
          }
          const prod = await tx.product.findUnique({
            where: {id: rawItem.productId},
            include: {photos: {orderBy: {sortOrder: 'asc'}, take: 1}},
          });
          if (!prod || !prod.active) {
            throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Produto não encontrado ou inativo.'});
          }
          let variant: Prisma.ProductVariantGetPayload<object> | null = null;
          if (rawItem.productVariantId) {
            variant = await tx.productVariant.findFirst({
              where: {id: rawItem.productVariantId, productId: prod.id, active: true},
            });
            if (!variant) {
              throw new AppError({code: ErrorCode.NOT_FOUND, message: `Variação de ${prod.name} não encontrada.`});
            }
          }
          requestedProductTotals.set(
            prod.id,
            (requestedProductTotals.get(prod.id) ?? 0) + rawItem.quantity,
          );
          if (variant) {
            requestedVariantTotals.set(
              variant.id,
              (requestedVariantTotals.get(variant.id) ?? 0) + rawItem.quantity,
            );
          }
          const promoActive =
            prod.promoPriceCents != null &&
            (!prod.promoStartAt || prod.promoStartAt.getTime() <= nowMs) &&
            (!prod.promoEndAt || prod.promoEndAt.getTime() >= nowMs);
          const defaultUnitPrice =
            variant?.salePriceCents ?? (promoActive ? prod.promoPriceCents! : prod.salePriceCents);
          const unitPriceCents = rawItem.overridePriceCents ?? defaultUnitPrice;
          const lineSub = unitPriceCents * rawItem.quantity;
          const disc = Math.min(lineSub, rawItem.discountCents ?? 0);
          resolvedItems.push({
            itemType: 'PRODUCT',
            productId: prod.id,
            productVariantId: variant?.id ?? null,
            rentalModelId: null,
            kitId: null,
            serviceId: null,
            code: variant?.sku ?? prod.sku,
            name: prod.name,
            variantLabel: variant ? [variant.color, variant.size].filter(Boolean).join(' / ') || variant.sku : null,
            quantity: rawItem.quantity,
            days: 1,
            unitPriceCents,
            discountCents: disc,
            totalCents: Math.max(0, lineSub - disc),
            depositUnitCents: 0,
            replacementValueCents: 0,
            lateFeeDailyCents: 0,
            isRental: false,
            photoDataUrl: prod.photos[0]?.dataUrl ?? null,
          });
        } else if (rawItem.itemType === 'RENTAL_MODEL') {
          if (!rawItem.rentalModelId) {
            throw new AppError({code: ErrorCode.VALIDATION_ERROR, message: 'Modelo de locação sem identificador.'});
          }
          const rm = await tx.rentalModel.findUnique({
            where: {id: rawItem.rentalModelId},
            include: {photos: {orderBy: {sortOrder: 'asc'}, take: 1}},
          });
          if (!rm || !rm.active) {
            throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Peça de acervo não encontrada ou inativa.'});
          }
          const calcUnit = calculateRentalPeriodUnitPriceCents({
            dailyPriceCents: rm.dailyPriceCents,
            weekendPriceCents: rm.weekendPriceCents,
            weekPriceCents: rm.weekPriceCents,
            pickupDate,
            returnDate,
          }).unitPriceCents;
          const unitPriceCents = rawItem.overridePriceCents ?? calcUnit;
          const lineSub = unitPriceCents * rawItem.quantity;
          const disc = Math.min(lineSub, rawItem.discountCents ?? 0);
          resolvedItems.push({
            itemType: 'RENTAL_MODEL',
            productId: null,
            productVariantId: null,
            rentalModelId: rm.id,
            kitId: null,
            serviceId: null,
            code: rm.code,
            name: rm.name,
            variantLabel: `${rentalDays} dia(s)`,
            quantity: rawItem.quantity,
            days: rentalDays,
            unitPriceCents,
            discountCents: disc,
            totalCents: Math.max(0, lineSub - disc),
            depositUnitCents: rm.depositCents,
            replacementValueCents: rm.replacementValueCents,
            lateFeeDailyCents: rm.lateFeeDailyCents,
            isRental: true,
            photoDataUrl: rm.photos[0]?.dataUrl ?? null,
          });
        } else if (rawItem.itemType === 'KIT') {
          if (!rawItem.kitId) {
            throw new AppError({code: ErrorCode.VALIDATION_ERROR, message: 'Kit sem identificador.'});
          }
          const kit = await tx.kit.findUnique({
            where: {id: rawItem.kitId},
            include: {
              items: true,
              photos: {orderBy: {sortOrder: 'asc'}, take: 1},
            },
          });
          if (!kit || !kit.active) {
            throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Kit não encontrado ou inativo.'});
          }
          for (const ki of kit.items) {
            if (ki.componentType === 'PRODUCT' && ki.productId) {
              requestedProductTotals.set(
                ki.productId,
                (requestedProductTotals.get(ki.productId) ?? 0) + ki.quantity * rawItem.quantity,
              );
            }
          }
          const isRentalKit =
            data.isRentalMode ||
            kit.kitMode !== 'SALE' ||
            kit.items.some((ki) => ki.componentType === 'RENTAL_MODEL');
          const defaultUnit =
            kit.promoPriceCents > 0 ? kit.promoPriceCents : kit.regularTotalCents;
          const unitPriceCents = rawItem.overridePriceCents ?? defaultUnit;
          const lineSub = unitPriceCents * rawItem.quantity;
          const disc = Math.min(lineSub, rawItem.discountCents ?? 0);
          resolvedItems.push({
            itemType: 'KIT',
            productId: null,
            productVariantId: null,
            rentalModelId: null,
            kitId: kit.id,
            serviceId: null,
            code: kit.code,
            name: kit.name,
            variantLabel: isRentalKit ? `${rentalDays} dia(s) · Kit Locação` : 'Kit Venda',
            quantity: rawItem.quantity,
            days: isRentalKit ? rentalDays : 1,
            unitPriceCents,
            discountCents: disc,
            totalCents: Math.max(0, lineSub - disc),
            depositUnitCents: isRentalKit ? kit.depositCents : 0,
            replacementValueCents: 0,
            lateFeeDailyCents: 0,
            isRental: isRentalKit,
            photoDataUrl: kit.photos[0]?.dataUrl ?? null,
          });
        } else if (rawItem.itemType === 'SERVICE') {
          if (!rawItem.serviceId) {
            throw new AppError({code: ErrorCode.VALIDATION_ERROR, message: 'Serviço sem identificador.'});
          }
          const srv = await tx.decorationService.findUnique({where: {id: rawItem.serviceId}});
          if (!srv || !srv.active) {
            throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Serviço não encontrado ou inativo.'});
          }
          const defaultSrvPrice = srv.basePriceCents > 0 ? srv.basePriceCents : srv.unitPriceCents;
          const unitPriceCents = rawItem.overridePriceCents ?? defaultSrvPrice;
          const lineSub = unitPriceCents * rawItem.quantity;
          const disc = Math.min(lineSub, rawItem.discountCents ?? 0);
          resolvedItems.push({
            itemType: 'SERVICE',
            productId: null,
            productVariantId: null,
            rentalModelId: null,
            kitId: null,
            serviceId: srv.id,
            code: srv.code,
            name: srv.name,
            variantLabel: null,
            quantity: rawItem.quantity,
            days: 1,
            unitPriceCents,
            discountCents: disc,
            totalCents: Math.max(0, lineSub - disc),
            depositUnitCents: 0,
            replacementValueCents: 0,
            lateFeeDailyCents: 0,
            isRental: false,
            photoDataUrl: null,
          });
        } else {
          // CUSTOM_VALUE
          const customName = rawItem.customName?.trim();
          const unitPriceCents = rawItem.customUnitPriceCents ?? rawItem.overridePriceCents ?? 0;
          if (!customName || customName.length < 2 || unitPriceCents <= 0) {
            throw new AppError({
              code: ErrorCode.VALIDATION_ERROR,
              message: 'Informe descrição e valor positivo para o item de valor livre.',
            });
          }
          const lineSub = unitPriceCents * rawItem.quantity;
          const disc = Math.min(lineSub, rawItem.discountCents ?? 0);
          resolvedItems.push({
            itemType: 'CUSTOM_VALUE',
            productId: null,
            productVariantId: null,
            rentalModelId: null,
            kitId: null,
            serviceId: null,
            code: 'AVULSO',
            name: customName,
            variantLabel: 'Valor livre',
            quantity: rawItem.quantity,
            days: 1,
            unitPriceCents,
            discountCents: disc,
            totalCents: Math.max(0, lineSub - disc),
            depositUnitCents: 0,
            replacementValueCents: 0,
            lateFeeDailyCents: 0,
            isRental: false,
            photoDataUrl: null,
          });
        }
      }

      // Validar saldo somado por produto e variação (evita passar com múltiplas linhas ou kits)
      for (const [productId, totalReqQty] of requestedProductTotals.entries()) {
        const prod = await tx.product.findUnique({
          where: {id: productId},
          select: {id: true, name: true, active: true, currentStockQty: true},
        });
        if (!prod || !prod.active) {
          throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Produto componente do carrinho não encontrado ou inativo.'});
        }
        if (prod.currentStockQty < totalReqQty) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: `Estoque insuficiente para "${prod.name}": disponível ${prod.currentStockQty}, solicitado ${totalReqQty}.`,
          });
        }
      }
      for (const [variantId, totalReqQty] of requestedVariantTotals.entries()) {
        const variant = await tx.productVariant.findUnique({
          where: {id: variantId},
          include: {product: {select: {name: true}}},
        });
        if (!variant || !variant.active) {
          throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Variação de produto não encontrada ou inativa.'});
        }
        if (variant.stockQty < totalReqQty) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: `Estoque insuficiente na variação de "${variant.product.name}" (${variant.sku}): disponível ${variant.stockQty}, solicitado ${totalReqQty}.`,
          });
        }
      }

      const totals = calculatePosCartTotals({
        items: resolvedItems.map((it) => ({
          itemType: it.itemType,
          quantity: it.quantity,
          days: it.days,
          unitPriceCents: it.unitPriceCents,
          discountCents: it.discountCents,
          depositUnitCents: it.depositUnitCents,
        })),
        globalDiscountCents: data.globalDiscountCents,
      });

      const hasRentalItems = totals.hasRentalItems;
      if (hasRentalItems && !customer) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Selecione ou cadastre rapidamente o cliente para registrar itens de locação.',
        });
      }

      const paySummary = calculatePosPaymentSummary({
        totalCents: totals.totalCents,
        tenders: data.tenders,
      });
      if (!paySummary.isFullyCovered) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message:
            paySummary.remainingCents > 0
              ? `Faltam ${formatBRL(paySummary.remainingCents)} para completar o valor total da operação.`
              : 'Os pagamentos sem ser em dinheiro excedem o total da venda.',
        });
      }

      // Validar cliente bloqueado / crédito / vale-troca
      if (customer && (customer.status === 'BLOCKED_DEFAULT' || customer.status === 'RESTRICTED_DAMAGE')) {
        if ((paySummary.crediarioCents > 0 || hasRentalItems) && !data.allowRestrictedCustomer) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: `Cliente "${customer.name}" possui restrição cadastral (${customer.status}). Solicite liberação gerencial.`,
          });
        }
        if (data.allowRestrictedCustomer && !actorHasAny(actor, ['approvals:manage'])) {
          await verifySupervisorOnce(['approvals:manage'], 'Liberar cliente bloqueado/restrito');
        }
      }

      if (paySummary.creditUsedCents > 0) {
        if (!customer) {
          throw new AppError({
            code: ErrorCode.VALIDATION_ERROR,
            message: 'Selecione o cliente para utilizar saldo de Vale-Troca.',
          });
        }
        if (customer.creditBalanceCents < paySummary.creditUsedCents) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: `Saldo de Vale-Troca insuficiente (${formatBRL(customer.creditBalanceCents)} disponível).`,
          });
        }
      }

      if (paySummary.crediarioCents > 0) {
        if (!customer) {
          throw new AppError({
            code: ErrorCode.VALIDATION_ERROR,
            message: 'Selecione o cliente para lançar pagamento no Crediário da Loja.',
          });
        }
        const openEntries = await tx.financeInstallment.aggregate({
          where: {
            status: {in: ['OPEN', 'PARTIAL', 'OVERDUE']},
            entry: {customerId: customer.id, kind: 'RECEIVABLE', cancelledAt: null},
          },
          _sum: {amountCents: true, paidCents: true},
        });
        const currentDebt = Math.max(
          0,
          (openEntries._sum.amountCents ?? 0) - (openEntries._sum.paidCents ?? 0),
        );
        if (currentDebt + paySummary.crediarioCents > customer.creditLimitCents) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: `Limite de crédito excedido para ${customer.name}: limite ${formatBRL(customer.creditLimitCents)}, em aberto ${formatBRL(currentDebt)}.`,
          });
        }
      }

      const saleCode = await allocateNextSequenceCode(tx, 'VENDA_PDV', 'PDV-', 6);

      // 4. Processar provedor / maquininha / taxa MDR (nunca trafega nem armazena PAN/CVV)
      const remainingToSettleCashNeed = paySummary.totalCents - paySummary.nonCashImmediateCents - paySummary.crediarioCents - paySummary.creditUsedCents;
      let cashChangeLeft = paySummary.changeCents;

      const [activeTerminals, company] = await Promise.all([
        tx.paymentTerminal.findMany({where: {active: true}}),
        tx.company.findUnique({
          where: {id: 'zinc-loja-unica'},
          select: {
            tradeName: true,
            city: true,
            pixKeyType: true,
            pixKey: true,
            pixReceiverName: true,
            pixCity: true,
          },
        }),
      ]);
      const terminalMap = new Map(activeTerminals.map((tm) => [tm.id, tm]));
      const defaultTerminal = activeTerminals.find((tm) => tm.isDefault) ?? activeTerminals[0] ?? null;

      const paymentRows: Array<{
        paymentMethod: PosPaymentMethodCode;
        providerCode: string;
        terminalId: string | null;
        terminalName: string | null;
        cardBrand: string | null;
        authorizationCode: string | null;
        amountCents: number;
        netAmountCents: number;
        feeCents: number;
        installments: number;
        changeCents: number;
        externalRef: string | null;
        status: string;
      }> = [];

      const cardFeeMetaByIndex = new Map<
        number,
        {
          terminalId: string | null;
          terminalName: string;
          provider: PaymentTerminalProvider;
          cardKind: 'DEBIT' | 'CREDIT';
          cardBrand: string | null;
          installments: number;
          authorizationCode: string | null;
          grossAmountCents: number;
          appliedFeeBps: number;
          feeCents: number;
          netAmountCents: number;
          expectedSettlementDate: string;
        }
      >();

      for (const t of data.tenders) {
        if (t.amountCents <= 0) continue;
        let externalRef: string | null = null;
        let providerCode: string = paymentProvider.providerCode;
        let terminalId: string | null = null;
        let terminalName: string | null = null;
        let feeCents = 0;
        let thisChange = 0;
        let netAmt = t.amountCents;

        if (t.paymentMethod === 'PIX') {
          const res = await paymentProvider.createPixCharge({
            amountCents: t.amountCents,
            description: `PDV ${saleCode}`,
            externalRef: saleCode,
          });
          externalRef = res.chargeId;
        } else if (t.paymentMethod === 'CARTAO_CREDITO' || t.paymentMethod === 'CARTAO_DEBITO') {
          const term = t.terminalId ? (terminalMap.get(t.terminalId) ?? defaultTerminal) : defaultTerminal;
          const cardKind = t.paymentMethod === 'CARTAO_DEBITO' ? 'DEBIT' : 'CREDIT';
          const installments = cardKind === 'DEBIT' ? 1 : (t.installments ?? 1);
          const res = await paymentProvider.createCardPayment({
            amountCents: t.amountCents,
            cardKind,
            installments,
            description: `PDV ${saleCode}`,
            externalRef: saleCode,
          });
          externalRef = res.paymentId;

          if (term) {
            providerCode = term.provider;
            terminalId = term.id;
            terminalName = term.name;
            const feeRes = calculateCardTerminalFee({
              grossAmountCents: t.amountCents,
              cardKind,
              installments,
              debitFeeBps: term.debitFeeBps,
              credit1xFeeBps: term.credit1xFeeBps,
              creditInstallmentFeesBps: term.creditInstallmentFeesJson,
              anticipationFeeBps: term.anticipationFeeBps,
              passFeeToCustomer: false,
              settlementDaysDebit: term.settlementDaysDebit,
              settlementDaysCredit: term.settlementDaysCredit,
              transactionDateIso: todayIso,
            });
            feeCents = feeRes.totalFeeCents;
            netAmt = feeRes.netAmountCents;
            cardFeeMetaByIndex.set(paymentRows.length, {
              terminalId: term.id,
              terminalName: term.name,
              provider: term.provider as PaymentTerminalProvider,
              cardKind,
              cardBrand: t.cardBrand?.trim() || null,
              installments,
              authorizationCode: t.authorizationCode?.trim() || null,
              grossAmountCents: t.amountCents,
              appliedFeeBps: feeRes.totalFeeBps,
              feeCents: feeRes.totalFeeCents,
              netAmountCents: feeRes.netAmountCents,
              expectedSettlementDate: feeRes.expectedSettlementDate,
            });
          } else {
            cardFeeMetaByIndex.set(paymentRows.length, {
              terminalId: null,
              terminalName: 'Maquininha Avulsa',
              provider: 'MANUAL',
              cardKind,
              cardBrand: t.cardBrand?.trim() || null,
              installments,
              authorizationCode: t.authorizationCode?.trim() || null,
              grossAmountCents: t.amountCents,
              appliedFeeBps: 0,
              feeCents: 0,
              netAmountCents: t.amountCents,
              expectedSettlementDate: shiftIsoDateDays(todayIso, 1),
            });
          }
        } else if (t.paymentMethod === 'DINHEIRO' && cashChangeLeft > 0) {
          thisChange = Math.min(cashChangeLeft, t.amountCents);
          netAmt = Math.max(0, t.amountCents - thisChange);
          cashChangeLeft -= thisChange;
        }

        paymentRows.push({
          paymentMethod: t.paymentMethod,
          providerCode,
          terminalId,
          terminalName,
          cardBrand: t.cardBrand?.trim() || null,
          authorizationCode: t.authorizationCode?.trim() || null,
          amountCents: t.amountCents,
          netAmountCents: netAmt,
          feeCents,
          installments: t.installments ?? 1,
          changeCents: thisChange,
          externalRef,
          status: 'APPROVED',
        });
      }
      void remainingToSettleCashNeed;

      // 5. Se houver locacao no carrinho, validar disponibilidade e criar RentalOrder (+ Contrato opcional)
      let rentalOrderId: string | null = null;
      let contractId: string | null = null;
      const rentalOnlyItems = resolvedItems.filter(
        (it) => it.itemType === 'RENTAL_MODEL' || (it.itemType === 'KIT' && it.isRental),
      );

      if (rentalOnlyItems.length > 0 && customer) {
        const avail = await checkAvailabilityAndResolveUnits(tx, {
          pickupDate,
          pickupTime: data.pickupTime,
          returnDate,
          returnTime: data.returnTime,
          excludeQuoteId: data.quoteId ?? undefined,
          items: rentalOnlyItems.map((it) => ({
            itemType: it.itemType as 'RENTAL_MODEL' | 'KIT',
            rentalModelId: it.rentalModelId,
            kitId: it.kitId,
            quantity: it.quantity,
          })),
        });

        if (!avail.allAvailable) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: 'Peças de locação selecionadas estão indisponíveis no período escolhido.',
            details: avail,
          });
        }

        const pickupNow = Boolean(data.checkoutImmediately && pickupDate <= todayIso);
        const rentalCode = await allocateNextSequenceCode(tx, 'LOCACAO', 'LOC-', 6);
        const rentalSubtotal = rentalOnlyItems.reduce((acc, it) => acc + it.unitPriceCents * it.quantity, 0);
        const rentalDiscount = rentalOnlyItems.reduce((acc, it) => acc + it.discountCents, 0);
        const rentalTotal = Math.max(0, rentalSubtotal - rentalDiscount);
        const rentalPaidNow = Math.min(rentalTotal, paySummary.immediatePaidCents + paySummary.creditUsedCents);

        const createdRental = await tx.rentalOrder.create({
          data: {
            code: rentalCode,
            quoteId: data.quoteId || null,
            customerId: customer.id,
            customerName: customer.name,
            customerPhone: customer.phones[0]?.phone ?? null,
            sellerEmployeeId: seller?.id ?? null,
            sellerName: seller?.name ?? actor.name,
            status: pickupNow ? 'PICKED_UP' : 'RESERVED',
            pickupDate,
            pickupTime: data.pickupTime,
            returnDate,
            returnTime: data.returnTime,
            actualPickupAt: pickupNow ? new Date() : null,
            deliveryMode: 'PICKUP_STORE',
            subtotalCents: rentalSubtotal,
            discountCents: rentalDiscount,
            totalCents: rentalTotal,
            depositRequiredCents: totals.depositSuggestedCents,
            depositHeldCents: data.depositHeldCents,
            signalRequiredCents: Math.round(rentalTotal * 0.3),
            signalPaidCents: rentalPaidNow,
            signalPaymentMethod: paymentRows[0]?.paymentMethod ?? 'PIX',
            balancePaymentMethod: paySummary.crediarioCents > 0 ? 'CREDIARIO' : paymentRows[0]?.paymentMethod ?? 'PIX',
            installmentCount: data.crediarioInstallments,
            notes: `Gerada no Caixa PDV (${saleCode}). ${data.notes ?? ''}`.trim(),
            createdByUserId: actor.userId,
            createdByName: actor.name,
            items: {
              create: rentalOnlyItems.map((it, idx) => ({
                itemType: it.itemType,
                rentalModelId: it.rentalModelId,
                kitId: it.kitId,
                code: it.code,
                name: it.name,
                quantity: it.quantity,
                days: it.days,
                unitPriceCents: it.unitPriceCents,
                discountCents: it.discountCents,
                totalCents: it.totalCents,
                replacementValueCents: it.replacementValueCents,
                lateFeeDailyCents: it.lateFeeDailyCents,
                sortOrder: idx,
              })),
            },
            allocations: {
              create: avail.resolvedAllocations.map((a) => ({
                rentalUnitId: a.rentalUnitId,
                rentalModelId: a.rentalModelId,
                unitAssetCode: a.unitAssetCode,
                status: pickupNow ? 'IN_RENTAL' : 'RESERVED',
                checkoutCheckedAt: pickupNow ? new Date() : null,
                checkoutByName: pickupNow ? actor.name : null,
                checkoutCondition: pickupNow ? 'GOOD' : null,
              })),
            },
            events: {
              create: [
                {
                  fromStatus: null,
                  toStatus: pickupNow ? 'PICKED_UP' : 'RESERVED',
                  actionLabel: pickupNow
                    ? `Retirada no balcão via Caixa PDV (${saleCode})`
                    : `Reserva via Caixa PDV (${saleCode})`,
                  actorUserId: actor.userId,
                  actorName: actor.name,
                },
              ],
            },
          },
        });
        rentalOrderId = createdRental.id;

        if (pickupNow && avail.resolvedAllocations.length > 0) {
          for (const alloc of avail.resolvedAllocations) {
            await tx.rentalUnit.update({
              where: {id: alloc.rentalUnitId},
              data: {status: 'RENTED'},
            });
            await tx.rentalUnitEvent.create({
              data: {
                rentalUnitId: alloc.rentalUnitId,
                eventType: 'CHECKOUT_PDV',
                previousStatus: 'AVAILABLE',
                newStatus: 'RENTED',
                notes: `Retirada imediata no PDV (${saleCode} · ${rentalCode}).`,
                actorUserId: actor.userId,
                actorName: actor.name,
              },
            });
          }
        }

        // Opcional: emitir contrato da locacao no ato
        if (data.emitContract) {
          const tpl = await tx.contractTemplate.findFirst({
            where: {contractType: 'RENTAL', active: true},
            orderBy: [{isDefault: 'desc'}, {createdAt: 'asc'}],
          });
          if (tpl) {
            const company = await tx.company.findUnique({where: {id: 'zinc-loja-unica'}});
            const contractCode = await allocateNextSequenceCode(tx, 'CONTRATO', 'CTR-', 6);
            const primaryAddress = customer.addresses.find((a) => a.isPrimary) ?? customer.addresses[0];
            const customerAddress = primaryAddress
              ? `${primaryAddress.street}, ${primaryAddress.number} - ${primaryAddress.neighborhood}, ${primaryAddress.city}/${primaryAddress.state}`
              : '';
            const itemsText = formatContractItemsBlock(
              rentalOnlyItems.map((it) => ({
                code: it.code,
                name: it.name,
                quantity: it.quantity,
                days: it.days,
                totalCents: it.totalCents,
                unitPriceCents: it.unitPriceCents,
              })),
            );
            const paymentSummaryText = paymentRows
              .map((p) => `${p.paymentMethod}: ${formatBRL(p.netAmountCents)}`)
              .join(' + ');
            const renderedBody = interpolateContractTemplate(tpl.body, {
              CODIGO_CONTRATO: contractCode,
              DATA_EMISSAO: todayIso,
              EMPRESA_NOME: company?.tradeName ?? 'ZiNC Decorações & Festas',
              EMPRESA_RAZAO_SOCIAL: company?.legalName ?? company?.tradeName ?? 'ZiNC Decorações & Festas',
              EMPRESA_CNPJ: company?.cnpj ?? '-',
              EMPRESA_ENDERECO: company?.street ? `${company.street}, ${company.number ?? ''}` : 'Loja principal',
              EMPRESA_TELEFONE: company?.phone ?? '-',
              EMPRESA_PIX: company?.pixKey ?? '-',
              CLIENTE_NOME: customer.name,
              CLIENTE_DOCUMENTO: customer.document ?? '-',
              CLIENTE_TELEFONE: customer.phones[0]?.phone ?? '-',
              CLIENTE_EMAIL: customer.emails[0]?.email ?? '-',
              CLIENTE_ENDERECO: customerAddress || '-',
              DATA_EVENTO: pickupDate,
              TEMA_EVENTO: 'Locação Balcão PDV',
              DATA_RETIRADA: pickupDate,
              HORA_RETIRADA: data.pickupTime,
              DATA_DEVOLUCAO: returnDate,
              HORA_DEVOLUCAO: data.returnTime,
              MODALIDADE_ENTREGA: RENTAL_DELIVERY_MODE_LABELS.PICKUP_STORE,
              ENDERECO_ENTREGA: 'Retirada e devolução na loja',
              ITENS_LISTA: itemsText,
              SUBTOTAL: formatBRL(rentalSubtotal),
              DESCONTO: formatBRL(rentalDiscount),
              TAXA_FRETE: formatBRL(0),
              VALOR_TOTAL: formatBRL(rentalTotal),
              VALOR_CAUCAO: formatBRL(data.depositHeldCents),
              VALOR_SINAL: formatBRL(rentalPaidNow),
              FORMA_PAGAMENTO: paymentSummaryText || 'PDV',
              RESUMO_PARCELAS: paymentSummaryText || 'Quitado no balcão',
              MULTA_ATRASO: 'Conforme tabela vigente de diárias adicionais da ZiNC.',
              FORO_CIDADE: `${company?.city ?? 'Comarca da loja'}/${company?.state ?? 'BR'}`,
            });
            const hash = createHash('sha256').update(renderedBody).digest('hex');
            const contract = await tx.contract.create({
              data: {
                code: contractCode,
                contractType: 'RENTAL',
                originType: 'RENTAL_ORDER',
                status: 'AWAITING_SIGNATURE',
                templateId: tpl.id,
                customerId: customer.id,
                quoteId: data.quoteId || null,
                rentalOrderId: createdRental.id,
                customerName: customer.name,
                customerDocument: customer.document,
                customerPhone: customer.phones[0]?.phone ?? null,
                customerEmail: customer.emails[0]?.email ?? null,
                customerAddress: customerAddress || null,
                sellerEmployeeId: seller?.id ?? null,
                sellerName: seller?.name ?? actor.name,
                pickupDate,
                pickupTime: data.pickupTime,
                returnDate,
                returnTime: data.returnTime,
                deliveryMode: 'PICKUP_STORE',
                itemsJson: JSON.stringify(rentalOnlyItems),
                subtotalCents: rentalSubtotal,
                discountCents: rentalDiscount,
                totalCents: rentalTotal,
                depositCents: data.depositHeldCents,
                signalCents: rentalPaidNow,
                paymentMethod: paymentRows[0]?.paymentMethod ?? 'PIX',
                installmentCount: data.crediarioInstallments,
                paymentSummary: paymentSummaryText,
                renderedBody,
                contentHashSha256: hash,
                createdByUserId: actor.userId,
                createdByName: actor.name,
                versions: {
                  create: [
                    {
                      versionNumber: 1,
                      changeType: 'CREATED',
                      reason: `Contrato gerado no Caixa PDV (${saleCode})`,
                      renderedBody,
                      itemsJson: JSON.stringify(rentalOnlyItems),
                      totalCents: rentalTotal,
                      depositCents: data.depositHeldCents,
                      contentHashSha256: hash,
                      actorUserId: actor.userId,
                      actorName: actor.name,
                    },
                  ],
                },
              },
            });
            contractId = contract.id;
            await tx.rentalOrder.update({
              where: {id: createdRental.id},
              data: {contractId: contract.id},
            });
          }
        }
      }

      // 6. Baixar estoque de produtos vendidos e produtos dentro de kits com atualização condicional atômica
      for (const it of resolvedItems) {
        if (it.itemType === 'PRODUCT' && it.productId) {
          const prodUpdate = await tx.product.updateMany({
            where: {id: it.productId, currentStockQty: {gte: it.quantity}},
            data: {
              currentStockQty: {decrement: it.quantity},
              salesCount: {increment: it.quantity},
              lastMovedAt: new Date(),
            },
          });
          if (prodUpdate.count !== 1) {
            throw new AppError({
              code: ErrorCode.CONFLICT,
              statusCode: 409,
              message: `Estoque insuficiente para "${it.name}" ao concluir a venda.`,
            });
          }
          const refreshedProd = await tx.product.findUniqueOrThrow({
            where: {id: it.productId},
            select: {currentStockQty: true, costCents: true},
          });
          if (it.productVariantId) {
            const varUpdate = await tx.productVariant.updateMany({
              where: {id: it.productVariantId, stockQty: {gte: it.quantity}},
              data: {stockQty: {decrement: it.quantity}},
            });
            if (varUpdate.count !== 1) {
              throw new AppError({
                code: ErrorCode.CONFLICT,
                statusCode: 409,
                message: `Estoque insuficiente na variação de "${it.name}".`,
              });
            }
          }
          await tx.stockMovement.create({
            data: {
              itemScope: 'PRODUCT',
              productId: it.productId,
              movementType: 'SALE_OUT',
              quantityDelta: -it.quantity,
              balanceAfter: refreshedProd.currentStockQty,
              unitCostCents: refreshedProd.costCents,
              reason: `Venda PDV ${saleCode}`,
              documentRef: saleCode,
              originType: 'POS_SALE',
              originId: saleCode,
              actorUserId: actor.userId,
              actorName: actor.name,
            },
          });
        } else if (it.itemType === 'KIT' && it.kitId) {
          const kitProducts = await tx.kitItem.findMany({
            where: {kitId: it.kitId, componentType: 'PRODUCT'},
          });
          for (const kp of kitProducts) {
            if (!kp.productId) continue;
            const qtyOut = kp.quantity * it.quantity;
            const prodUpdate = await tx.product.updateMany({
              where: {id: kp.productId, currentStockQty: {gte: qtyOut}},
              data: {
                currentStockQty: {decrement: qtyOut},
                salesCount: {increment: qtyOut},
                lastMovedAt: new Date(),
              },
            });
            if (prodUpdate.count !== 1) {
              throw new AppError({
                code: ErrorCode.CONFLICT,
                statusCode: 409,
                message: `Estoque insuficiente do componente do kit "${it.name}".`,
              });
            }
            const refreshedProd = await tx.product.findUniqueOrThrow({
              where: {id: kp.productId},
              select: {currentStockQty: true, costCents: true},
            });
            await tx.stockMovement.create({
              data: {
                itemScope: 'PRODUCT',
                productId: kp.productId,
                movementType: 'SALE_OUT',
                quantityDelta: -qtyOut,
                balanceAfter: refreshedProd.currentStockQty,
                unitCostCents: refreshedProd.costCents,
                reason: `Kit vendido no PDV (${saleCode})`,
                documentRef: saleCode,
                originType: 'POS_SALE',
                originId: saleCode,
                actorUserId: actor.userId,
                actorName: actor.name,
              },
            });
          }
        }
      }

      // 7. Debitar saldo de Vale-Troca do cliente de forma atômica se utilizado
      if (paySummary.creditUsedCents > 0 && customer) {
        const creditDebit = await tx.customer.updateMany({
          where: {id: customer.id, creditBalanceCents: {gte: paySummary.creditUsedCents}},
          data: {
            creditBalanceCents: {decrement: paySummary.creditUsedCents},
          },
        });
        if (creditDebit.count !== 1) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: 'Saldo de Vale-Troca insuficiente ao concluir a venda.',
          });
        }
      }

      // 8. Registrar venda PDV
      const sale = await tx.posSale.create({
        data: {
          code: saleCode,
          clientRequestId,
          status: 'COMPLETED',
          kind: totals.derivedKind,
          sessionId: session.id,
          customerId: customer?.id ?? null,
          customerName: customer?.name ?? data.customerName?.trim() ?? 'Consumidor Balcão',
          customerDocument: customer?.document ?? null,
          customerPhone: customer?.phones[0]?.phone ?? null,
          sellerEmployeeId: seller?.id ?? null,
          sellerName: seller?.name ?? actor.name,
          quoteId: data.quoteId || null,
          rentalOrderId,
          contractId,
          subtotalCents: totals.subtotalCents,
          discountCents: totals.totalDiscountCents,
          totalCents: totals.totalCents,
          paidCents: paySummary.immediatePaidCents + paySummary.creditUsedCents,
          changeCents: paySummary.changeCents,
          creditUsedCents: paySummary.creditUsedCents,
          crediarioCents: paySummary.crediarioCents,
          depositCents: data.depositHeldCents,
          discountApprovedBy: supervisorApprovedBy,
          notes: data.notes || null,
          operatorUserId: actor.userId,
          operatorName: actor.name,
          items: {
            create: resolvedItems.map((it, idx) => ({
              itemType: it.itemType,
              productId: it.productId,
              productVariantId: it.productVariantId,
              rentalModelId: it.rentalModelId,
              kitId: it.kitId,
              serviceId: it.serviceId,
              code: it.code,
              name: it.name,
              variantLabel: it.variantLabel,
              quantity: it.quantity,
              days: it.days,
              unitPriceCents: it.unitPriceCents,
              discountCents: it.discountCents,
              totalCents: it.totalCents,
              isRental: it.isRental,
              photoDataUrl: it.photoDataUrl,
              sortOrder: idx,
            })),
          },
          payments: {
            create: paymentRows,
          },
        },
        include: {
          items: {orderBy: {sortOrder: 'asc'}},
          payments: true,
        },
      });

      // 9. Criar FinanceEntry + Parcelas + Baixas + Movimentação Financeira + Movimentação da Gaveta
      let financeEntryId: string | null = null;
      if (totals.totalCents > 0) {
        const finMeta = await resolvePosFinanceMeta(tx, totals.derivedKind);
        const finCode = await allocateNextSequenceCode(tx, 'FINANCEIRO', 'FIN-', 6);

        const immediatePayments = paymentRows.filter(
          (p) => p.paymentMethod !== 'CREDIARIO' && Math.max(0, p.amountCents - p.changeCents) > 0,
        );
        const crediarioSchedule =
          paySummary.crediarioCents > 0
            ? generateInstallmentSchedule({
                totalCents: paySummary.crediarioCents,
                count: data.crediarioInstallments,
                firstDueDate: data.firstDueDate || shiftIsoDateDays(todayIso, 30),
                recurrence: 'MONTHLY',
              })
            : [];
        const totalInstallmentsCount = immediatePayments.length + crediarioSchedule.length;

        const finEntry = await tx.financeEntry.create({
          data: {
            code: finCode,
            kind: 'RECEIVABLE',
            origin: 'VENDA_PDV',
            originRefId: sale.id,
            description: `${POS_SALE_KIND_LABELS[totals.derivedKind]} ${saleCode} · ${sale.customerName}`,
            categoryId: finMeta.categoryId,
            costCenterId: finMeta.costCenterId,
            customerId: customer?.id ?? null,
            paymentMethod: paymentRows[0]?.paymentMethod ?? 'DINHEIRO',
            totalCents: totals.totalCents,
            installmentCount: Math.max(1, totalInstallmentsCount),
            recurrence: 'MONTHLY',
            issueDate: todayIso,
            firstDueDate: data.firstDueDate || todayIso,
            notes: `Lançado automaticamente pelo Caixa PDV ${saleCode}.`,
            createdByUserId: actor.userId,
            createdByName: actor.name,
          },
        });
        financeEntryId = finEntry.id;

        let instNum = 1;
        let accountDelta = 0;
        for (const p of immediatePayments) {
          const isValeTroca = p.paymentMethod === 'VALE_TROCA';
          const settledAmt = Math.max(0, p.amountCents - p.changeCents);
          const inst = await tx.financeInstallment.create({
            data: {
              entryId: finEntry.id,
              installmentNumber: instNum++,
              totalInstallments: Math.max(1, totalInstallmentsCount),
              dueDate: todayIso,
              amountCents: settledAmt,
              paidCents: settledAmt,
              status: 'PAID',
              settledAt: new Date(),
              notes: isValeTroca ? 'Quitado com Vale-Troca da loja' : `Recebido no PDV (${p.paymentMethod})`,
            },
          });

          const settlement = await tx.financeSettlement.create({
            data: {
              installmentId: inst.id,
              accountId: session.accountId,
              paymentMethod: p.paymentMethod,
              settledDate: todayIso,
              principalCents: settledAmt,
              totalCents: settledAmt,
              notes: `Liquidação imediata no Caixa PDV ${saleCode}`,
              actorUserId: actor.userId,
              actorName: actor.name,
            },
          });

          if (!isValeTroca) {
            accountDelta += settledAmt;
            await tx.financeCashMovement.create({
              data: {
                accountId: session.accountId,
                movementType: 'INFLOW',
                direction: 'IN',
                amountCents: settledAmt,
                movementDate: todayIso,
                description: `${saleCode} · ${sale.customerName}`,
                paymentMethod: p.paymentMethod,
                categoryId: finMeta.categoryId,
                costCenterId: finMeta.costCenterId,
                settlementId: settlement.id,
                actorUserId: actor.userId,
                actorName: actor.name,
              },
            });
          }

          if (p.paymentMethod === 'DINHEIRO' && settledAmt > 0) {
            await tx.posCashMovement.create({
              data: {
                sessionId: session.id,
                movementType: 'SALE_IN',
                paymentMethod: 'DINHEIRO',
                amountCents: settledAmt,
                description: `Venda ${saleCode}${p.changeCents > 0 ? ` (Troco ${formatBRL(p.changeCents)})` : ''}`,
                financeAccountId: session.accountId,
                saleId: sale.id,
                actorUserId: actor.userId,
                actorName: actor.name,
              },
            });
          }
        }

        if (accountDelta !== 0) {
          await tx.financeAccount.update({
            where: {id: session.accountId},
            data: {balanceCents: {increment: accountDelta}},
          });
        }

        for (const cr of crediarioSchedule) {
          await tx.financeInstallment.create({
            data: {
              entryId: finEntry.id,
              installmentNumber: instNum++,
              totalInstallments: Math.max(1, totalInstallmentsCount),
              dueDate: cr.dueDate,
              amountCents: cr.amountCents,
              paidCents: 0,
              status: 'OPEN',
              notes: `Crediário PDV ${saleCode}`,
            },
          });
        }

        await tx.posSale.update({where: {id: sale.id}, data: {financeEntryId: finEntry.id}});
        if (rentalOrderId) {
          await tx.rentalOrder.update({where: {id: rentalOrderId}, data: {financeEntryId: finEntry.id}});
        }
      }

      // 9.b Registrar logs de taxa MDR para pagamentos em cartão e cobranças Pix quitadas
      for (let idx = 0; idx < sale.payments.length; idx++) {
        const payRow = sale.payments[idx]!;
        const cardMeta = cardFeeMetaByIndex.get(idx);
        if (cardMeta) {
          await tx.cardTransactionFeeLog.create({
            data: {
              terminalId: cardMeta.terminalId,
              terminalName: cardMeta.terminalName,
              provider: cardMeta.provider,
              posSaleId: sale.id,
              posSalePaymentId: payRow.id,
              financeEntryId,
              cardKind: cardMeta.cardKind,
              cardBrand: cardMeta.cardBrand,
              installments: cardMeta.installments,
              authorizationCode: cardMeta.authorizationCode,
              grossAmountCents: cardMeta.grossAmountCents,
              appliedFeeBps: cardMeta.appliedFeeBps,
              feeCents: cardMeta.feeCents,
              netAmountCents: cardMeta.netAmountCents,
              transactionDate: todayIso,
              expectedSettlementDate: cardMeta.expectedSettlementDate,
              reconciliationStatus: 'PENDING',
            },
          });
        } else if (payRow.paymentMethod === 'PIX' && company?.pixKey?.trim()) {
          const pixCode = await allocateNextSequenceCode(tx, 'PIX_COBRANCA', 'PIX-', 6);
          const txId = `ZINC${pixCode.replace(/[^A-Z0-9]/gi, '').toUpperCase()}`.slice(0, 25);
          const normalizedKey = normalizePixKey(company.pixKey, company.pixKeyType);
          const brCodePayload = buildPixBrCodePayload({
            pixKey: normalizedKey,
            pixKeyType: company.pixKeyType,
            merchantName: company.pixReceiverName?.trim() || company.tradeName || 'ZINC DECORACOES',
            merchantCity: company.pixCity?.trim() || company.city?.trim() || 'SAO PAULO',
            amountCents: payRow.amountCents,
            txId,
            description: `Venda ${saleCode}`,
          });
          const createdPix = await tx.pixCharge.create({
            data: {
              code: pixCode,
              txId,
              status: 'PAID',
              amountCents: payRow.amountCents,
              description: `Recebimento Caixa PDV ${saleCode}`,
              pixKeyType: company.pixKeyType || 'CNPJ',
              pixKey: normalizedKey,
              merchantName: company.pixReceiverName?.trim() || company.tradeName || 'ZINC DECORACOES',
              merchantCity: company.pixCity?.trim() || company.city?.trim() || 'SAO PAULO',
              brCodePayload,
              accountId: session.accountId,
              customerId: customer?.id ?? null,
              customerName: sale.customerName,
              customerDocument: sale.customerDocument,
              posSaleId: sale.id,
              financeEntryId,
              paidAt: new Date(),
              confirmedByUserId: actor.userId,
              confirmedByName: actor.name,
              createdByUserId: actor.userId,
              createdByName: actor.name,
            },
          });
          await tx.posSalePayment.update({
            where: {id: payRow.id},
            data: {pixChargeId: createdPix.id},
          });
        }
      }

      // 10. Se veio de Orcamento, marcar como convertido
      if (data.quoteId) {
        await tx.rentalQuote.updateMany({
          where: {id: data.quoteId, status: {not: 'CONVERTED'}},
          data: {
            status: 'CONVERTED',
            convertedRentalId: rentalOrderId,
            provisionalHoldEnabled: false,
            holdExpiresAt: null,
          },
        });
      }

      // Atualizar expectedCashCents da sessão
      const updatedMetrics = await computeSessionReportMetrics(tx, session.id);
      await tx.posCashSession.update({
        where: {id: session.id},
        data: {expectedCashCents: updatedMetrics.closingDiff.expectedCashCents},
      });

      await writeAuditLog(tx, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'POS_SALE_COMPLETED',
        entityType: 'PosSale',
        entityId: sale.id,
        summary: `${POS_SALE_KIND_LABELS[totals.derivedKind]} ${saleCode} finalizada por ${actor.name} · Cliente: ${sale.customerName} · Total ${formatBRL(totals.totalCents)}.`,
        ipAddress: request.ip,
        requestId: request.id,
      });

        return {
          id: sale.id,
          replay: false,
        };
      });
    } catch (err) {
      const code = (err as {code?: unknown})?.code;
      if (clientRequestId && code === 'P2002') {
        const existingSale = await prisma.posSale.findUnique({
          where: {clientRequestId},
          include: fullSaleInclude,
        });
        if (existingSale) {
          return reply.status(200).send({sale: existingSale, idempotentReplay: true});
        }
      }
      throw err;
    }

    const fullSale = await prisma.posSale.findUniqueOrThrow({
      where: {id: saleResult.id},
      include: fullSaleInclude,
    });

    return reply.status(saleResult.replay ? 200 : 201).send({
      sale: fullSale,
      ...(saleResult.replay ? {idempotentReplay: true} : {}),
    });
  });

  // Listar vendas do PDV
  app.get('/api/v1/pos/sales', {preHandler: canViewPos}, async (request, reply) => {
    const {sessionId, customerId, status, kind, q} = request.query as {
      sessionId?: string;
      customerId?: string;
      status?: string;
      kind?: string;
      q?: string;
    };

    const sales = await prisma.posSale.findMany({
      where: {
        ...(sessionId ? {sessionId} : {}),
        ...(customerId ? {customerId} : {}),
        ...(status && status !== 'ALL' ? {status} : {}),
        ...(kind && kind !== 'ALL' ? {kind} : {}),
        ...(q?.trim()
          ? {
              OR: [
                {code: {contains: q.trim()}},
                {customerName: {contains: q.trim()}},
                {operatorName: {contains: q.trim()}},
              ],
            }
          : {}),
      },
      include: {
        items: {orderBy: {sortOrder: 'asc'}},
        payments: true,
        rentalOrder: {select: {id: true, code: true, status: true, pickupDate: true, returnDate: true}},
        contract: {select: {id: true, code: true, status: true}},
        returns: {orderBy: {createdAt: 'desc'}},
        fiscalDocuments: {
          select: {
            id: true,
            code: true,
            model: true,
            environment: true,
            status: true,
            series: true,
            documentNumber: true,
            accessKey: true,
            issuedAt: true,
          },
          orderBy: {issuedAt: 'desc'},
        },
      },
      orderBy: {createdAt: 'desc'},
      take: 80,
    });

    return reply.status(200).send({sales});
  });

  // Detalhe de venda
  app.get('/api/v1/pos/sales/:id', {preHandler: canViewPos}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const sale = await prisma.posSale.findUnique({
      where: {id},
      include: {
        items: {orderBy: {sortOrder: 'asc'}},
        payments: true,
        returns: {orderBy: {createdAt: 'desc'}},
        rentalOrder: true,
        contract: true,
        fiscalDocuments: {
          select: {
            id: true,
            code: true,
            model: true,
            environment: true,
            status: true,
            series: true,
            documentNumber: true,
            accessKey: true,
            issuedAt: true,
          },
          orderBy: {issuedAt: 'desc'},
        },
      },
    });
    if (!sale) {
      throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Venda PDV não encontrada.'});
    }
    return reply.status(200).send({sale});
  });

  // PDF do comprovante (A4 ou 80mm termico offline)
  app.get('/api/v1/pos/sales/:id/receipt.pdf', {preHandler: canViewPos}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const fmtParam = (request.query as {format?: string}).format;
    const format = fmtParam === 'THERMAL_80MM' ? 'THERMAL_80MM' : 'A4';

    const [sale, company] = await Promise.all([
      prisma.posSale.findUnique({
        where: {id},
        include: {items: {orderBy: {sortOrder: 'asc'}}, payments: true, rentalOrder: true},
      }),
      prisma.company.findUnique({where: {id: 'zinc-loja-unica'}}),
    ]);
    if (!sale) {
      throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Venda PDV não encontrada.'});
    }

    const receiptInput = buildPosReceiptInputFromSale({company, sale});
    const pdfBytes = generatePosReceiptPdfBytes(receiptInput, {format});

    return reply
      .header('Content-Type', 'application/pdf')
      .header(
        'Content-Disposition',
        `inline; filename="${sanitizeFilenameForHeader(`cupom-${sale.code}.pdf`)}"`,
      )
      .send(Buffer.from(pdfBytes));
  });

  // Buffer ESC/POS 58mm/80mm + pulso gaveta + preview + link WhatsApp
  app.get('/api/v1/pos/sales/:id/escpos', {preHandler: canViewPos}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const {paperWidth, kickDrawer} = request.query as {paperWidth?: string; kickDrawer?: string};
    const width = paperWidth === '58mm' ? '58mm' : '80mm';

    const [sale, company] = await Promise.all([
      prisma.posSale.findUnique({
        where: {id},
        include: {items: {orderBy: {sortOrder: 'asc'}}, payments: true, rentalOrder: true},
      }),
      prisma.company.findUnique({where: {id: 'zinc-loja-unica'}}),
    ]);
    if (!sale) {
      throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Venda PDV não encontrada.'});
    }

    const receiptInput = buildPosReceiptInputFromSale({company, sale});
    const esc = buildEscPosReceiptCommands(receiptInput, {
      paperWidth: width,
      kickCashDrawer: kickDrawer === 'true',
    });

    return reply.status(200).send({
      saleCode: sale.code,
      paperWidth: esc.paperWidth,
      columns: esc.columns,
      base64: esc.base64,
      textPreview: esc.textPreview,
      receiptInput,
    });
  });

  // Cancelar venda PDV (exige pos:cancel ou PIN/senha de supervisor)
  app.post('/api/v1/pos/sales/:id/cancel', {preHandler: canOperatePos}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const parsed = cancelSaleSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Informe o motivo do cancelamento.',
      });
    }

    const data = parsed.data;
    const actor = request.authUser!;
    let cancelledByLabel = actor.name;

    if (!actorHasAny(actor, ['pos:cancel', 'approvals:manage'])) {
      if (!data.supervisorAuth) {
        throw new AppError({
          code: ErrorCode.FORBIDDEN,
          statusCode: 403,
          message: 'Cancelamento de venda exige permissão específica ou autorização gerencial.',
        });
      }
      const sup = await verifySupervisorCredential(
        prisma,
        data.supervisorAuth,
        ['pos:cancel', 'approvals:manage'],
        {
          sessionId: actor.sessionId,
          ip: request.ip,
          sessionLimiter: supervisorSessionLimiter,
          ipLimiter: supervisorIpLimiter,
        },
      );
      if (!sup) {
        throw new AppError({
          code: ErrorCode.UNAUTHORIZED,
          message: 'Credencial gerencial inválida ou sem permissão de cancelamento.',
        });
      }
      cancelledByLabel = `${actor.name} (autorizado por ${sup.name})`;
    }

    const todayIso = todayIsoDateSP();
    const cancelledSale = await runSerializableSqliteTx(prisma, async (tx) => {
      const sale = await tx.posSale.findUnique({
        where: {id},
        include: {items: true, payments: true, session: {include: {account: true}}},
      });
      if (!sale) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Venda PDV não encontrada.'});
      }
      if (sale.status === 'CANCELLED') {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Esta venda já está cancelada.',
        });
      }
      if (sale.status !== 'COMPLETED') {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Vendas com devoluções já processadas não podem ser canceladas integralmente.',
        });
      }

      const claimedCancel = await tx.posSale.updateMany({
        where: {id: sale.id, status: 'COMPLETED'},
        data: {
          status: 'CANCELLED',
          cancelledBy: cancelledByLabel,
          cancelReason: data.reason,
          cancelledAt: new Date(),
        },
      });
      if (claimedCancel.count !== 1) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Esta venda já foi cancelada ou alterada em outra operação.',
        });
      }

      // Restaurar estoque dos produtos vendidos (incluindo componentes de kits) de forma atômica
      for (const it of sale.items) {
        if (it.itemType === 'PRODUCT' && it.productId) {
          const existingProd = await tx.product.findUnique({
            where: {id: it.productId},
            select: {id: true, costCents: true},
          });
          if (existingProd) {
            const updatedProd = await tx.product.update({
              where: {id: existingProd.id},
              data: {currentStockQty: {increment: it.quantity}, lastMovedAt: new Date()},
              select: {currentStockQty: true},
            });
            if (it.productVariantId) {
              await tx.productVariant.updateMany({
                where: {id: it.productVariantId},
                data: {stockQty: {increment: it.quantity}},
              });
            }
            await tx.stockMovement.create({
              data: {
                itemScope: 'PRODUCT',
                productId: existingProd.id,
                movementType: 'RETURN_IN',
                quantityDelta: it.quantity,
                balanceAfter: updatedProd.currentStockQty,
                unitCostCents: existingProd.costCents,
                reason: `Estorno cancelamento ${sale.code}: ${data.reason}`,
                documentRef: sale.code,
                originType: 'POS_SALE_CANCEL',
                originId: sale.id,
                actorUserId: actor.userId,
                actorName: actor.name,
              },
            });
          }
        } else if (it.itemType === 'KIT' && it.kitId) {
          const kitProducts = await tx.kitItem.findMany({
            where: {kitId: it.kitId, componentType: 'PRODUCT'},
          });
          for (const kp of kitProducts) {
            if (!kp.productId) continue;
            const qtyIn = kp.quantity * it.quantity;
            const existingProd = await tx.product.findUnique({
              where: {id: kp.productId},
              select: {id: true, costCents: true},
            });
            if (!existingProd) continue;
            const updatedProd = await tx.product.update({
              where: {id: existingProd.id},
              data: {currentStockQty: {increment: qtyIn}, lastMovedAt: new Date()},
              select: {currentStockQty: true},
            });
            await tx.stockMovement.create({
              data: {
                itemScope: 'PRODUCT',
                productId: existingProd.id,
                movementType: 'RETURN_IN',
                quantityDelta: qtyIn,
                balanceAfter: updatedProd.currentStockQty,
                unitCostCents: existingProd.costCents,
                reason: `Estorno cancelamento kit ${sale.code}: ${data.reason}`,
                documentRef: sale.code,
                originType: 'POS_SALE_CANCEL',
                originId: sale.id,
                actorUserId: actor.userId,
                actorName: actor.name,
              },
            });
          }
        }
      }

      // Devolver Vale-Troca ao cliente caso tenha sido utilizado
      if (sale.creditUsedCents > 0 && sale.customerId) {
        await tx.customer.update({
          where: {id: sale.customerId},
          data: {creditBalanceCents: {increment: sale.creditUsedCents}},
        });
      }

      // Reverter entrada financeira e saldo da conta
      if (sale.financeEntryId) {
        await tx.financeEntry.update({
          where: {id: sale.financeEntryId},
          data: {cancelledAt: new Date()},
        });
        await tx.financeInstallment.updateMany({
          where: {entryId: sale.financeEntryId, status: {in: ['OPEN', 'PARTIAL', 'OVERDUE']}},
          data: {status: 'CANCELLED'},
        });
      }

      if (sale.session && sale.session.account) {
        const cashToRefund = sale.payments
          .filter((p) => p.paymentMethod === 'DINHEIRO' && p.status === 'APPROVED')
          .reduce((acc, p) => acc + p.netAmountCents, 0);
        const totalSettledNonCredit = sale.payments
          .filter(
            (p) =>
              p.paymentMethod !== 'CREDIARIO' &&
              p.paymentMethod !== 'VALE_TROCA' &&
              p.status === 'APPROVED',
          )
          .reduce((acc, p) => acc + p.netAmountCents, 0);

        if (totalSettledNonCredit > 0) {
          await tx.financeAccount.update({
            where: {id: sale.session.accountId},
            data: {balanceCents: {decrement: totalSettledNonCredit}},
          });
          await tx.financeCashMovement.create({
            data: {
              accountId: sale.session.accountId,
              movementType: 'REVERSAL_OUT',
              direction: 'OUT',
              amountCents: totalSettledNonCredit,
              movementDate: todayIso,
              description: `Estorno cancelamento PDV ${sale.code}: ${data.reason}`,
              paymentMethod: 'DINHEIRO',
              actorUserId: actor.userId,
              actorName: actor.name,
            },
          });
        }

        if (cashToRefund > 0 && sale.session.status === 'OPEN') {
          await tx.posCashMovement.create({
            data: {
              sessionId: sale.session.id,
              movementType: 'REFUND_OUT',
              paymentMethod: 'DINHEIRO',
              amountCents: cashToRefund,
              description: `Estorno venda cancelada ${sale.code}`,
              financeAccountId: sale.session.accountId,
              saleId: sale.id,
              actorUserId: actor.userId,
              actorName: actor.name,
            },
          });
        }
      }

      await tx.posSalePayment.updateMany({
        where: {saleId: sale.id},
        data: {status: 'REFUNDED'},
      });

      const saved = await tx.posSale.findUniqueOrThrow({
        where: {id: sale.id},
        include: {items: true, payments: true},
      });

      await writeAuditLog(tx, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'POS_SALE_CANCELLED',
        entityType: 'PosSale',
        entityId: sale.id,
        summary: `Venda ${sale.code} (${formatBRL(sale.totalCents)}) cancelada por ${cancelledByLabel}. Motivo: ${data.reason}`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return saved;
    });

    return reply.status(200).send({sale: cancelledSale});
  });

  // Troca e devolucao de venda (gera Vale-Troca no cadastro do cliente ou estorno em dinheiro)
  app.post('/api/v1/pos/sales/:id/return', {preHandler: canOperatePos}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const parsed = returnSaleItemsSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados inválidos para troca/devolução.',
      });
    }

    const data = parsed.data;
    const actor = request.authUser!;
    const todayIso = todayIsoDateSP();

    const result = await runSerializableSqliteTx(prisma, async (tx) => {
      const sale = await tx.posSale.findUnique({
        where: {id},
        include: {items: true},
      });
      if (!sale) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Venda PDV não encontrada.'});
      }
      if (sale.status === 'CANCELLED') {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Não é possível registrar devolução em venda cancelada.',
        });
      }

      const targetCustomerId = data.customerId || sale.customerId;
      if (data.refundMode === 'STORE_CREDIT' && !targetCustomerId) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Vincule um cliente para emitir Vale-Troca (crédito em loja).',
        });
      }

      let openSession: Prisma.PosCashSessionGetPayload<{include: {account: true}}> | null = null;
      if (data.refundMode === 'CASH_REFUND') {
        openSession = data.sessionId
          ? await tx.posCashSession.findUnique({
              where: {id: data.sessionId},
              include: {account: true},
            })
          : await tx.posCashSession.findFirst({
              where: {status: 'OPEN'},
              include: {account: true},
              orderBy: {openedAt: 'desc'},
            });
        if (!openSession || openSession.status !== 'OPEN') {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: 'É necessário ter um caixa aberto para efetuar estorno em dinheiro.',
          });
        }
      }

      const itemById = new Map(sale.items.map((it) => [it.id, it]));
      let totalRefundCents = 0;
      const returnLines: Array<{
        saleItemId: string;
        code: string;
        name: string;
        quantity: number;
        refundCents: number;
      }> = [];

      const devCode = await allocateNextSequenceCode(tx, 'DEVOLUCAO_PDV', 'DEV-', 6);

      for (const reqLine of data.items) {
        const item = itemById.get(reqLine.saleItemId);
        if (!item) {
          throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Item da venda não encontrado.'});
        }
        const remainingQty = item.quantity - item.returnedQty;
        if (reqLine.quantity > remainingQty) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: `Quantidade para devolução de "${item.name}" (${reqLine.quantity}) excede o saldo disponível (${remainingQty}).`,
          });
        }
        const perUnitNet = Math.round(item.totalCents / Math.max(1, item.quantity));
        const lineRefund = perUnitNet * reqLine.quantity;
        totalRefundCents += lineRefund;

        const updatedReturnItem = await tx.posSaleItem.update({
          where: {id: item.id},
          data: {returnedQty: {increment: reqLine.quantity}},
          select: {returnedQty: true, quantity: true},
        });
        if (updatedReturnItem.returnedQty > updatedReturnItem.quantity) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: `Quantidade para devolução de "${item.name}" excede o saldo disponível.`,
          });
        }

        // Devolver produto ao estoque atomicamente
        if (item.itemType === 'PRODUCT' && item.productId) {
          const existingProd = await tx.product.findUnique({
            where: {id: item.productId},
            select: {id: true, costCents: true},
          });
          if (existingProd) {
            const updatedProd = await tx.product.update({
              where: {id: existingProd.id},
              data: {currentStockQty: {increment: reqLine.quantity}, lastMovedAt: new Date()},
              select: {currentStockQty: true},
            });
            if (item.productVariantId) {
              await tx.productVariant.updateMany({
                where: {id: item.productVariantId},
                data: {stockQty: {increment: reqLine.quantity}},
              });
            }
            await tx.stockMovement.create({
              data: {
                itemScope: 'PRODUCT',
                productId: existingProd.id,
                movementType: 'RETURN_IN',
                quantityDelta: reqLine.quantity,
                balanceAfter: updatedProd.currentStockQty,
                unitCostCents: existingProd.costCents,
                reason: `Devolução/Troca ${devCode} (${sale.code}): ${data.reason}`,
                documentRef: devCode,
                originType: 'POS_RETURN',
                originId: sale.id,
                actorUserId: actor.userId,
                actorName: actor.name,
              },
            });
          }
        }

        returnLines.push({
          saleItemId: item.id,
          code: item.code,
          name: item.name,
          quantity: reqLine.quantity,
          refundCents: lineRefund,
        });
      }

      if (data.refundMode === 'STORE_CREDIT' && targetCustomerId) {
        await tx.customer.update({
          where: {id: targetCustomerId},
          data: {creditBalanceCents: {increment: totalRefundCents}},
        });
      } else if (data.refundMode === 'CASH_REFUND' && openSession) {
        await tx.posCashMovement.create({
          data: {
            sessionId: openSession.id,
            movementType: 'REFUND_OUT',
            paymentMethod: 'DINHEIRO',
            amountCents: totalRefundCents,
            description: `Devolução em dinheiro ${devCode} (${sale.code})`,
            financeAccountId: openSession.accountId,
            saleId: sale.id,
            actorUserId: actor.userId,
            actorName: actor.name,
          },
        });
        await tx.financeAccount.update({
          where: {id: openSession.accountId},
          data: {balanceCents: {decrement: totalRefundCents}},
        });
        await tx.financeCashMovement.create({
          data: {
            accountId: openSession.accountId,
            movementType: 'OUTFLOW',
            direction: 'OUT',
            amountCents: totalRefundCents,
            movementDate: todayIso,
            description: `Estorno devolução PDV ${devCode} (${sale.code})`,
            paymentMethod: 'DINHEIRO',
            actorUserId: actor.userId,
            actorName: actor.name,
          },
        });
      }

      const refreshedItems = await tx.posSaleItem.findMany({where: {saleId: sale.id}});
      const allReturned = refreshedItems.every((it) => it.returnedQty >= it.quantity);

      await tx.posSale.update({
        where: {id: sale.id},
        data: {status: allReturned ? 'RETURNED' : 'PARTIALLY_RETURNED'},
      });

      const saleReturn = await tx.posSaleReturn.create({
        data: {
          code: devCode,
          originalSaleId: sale.id,
          sessionId: openSession?.id ?? sale.sessionId,
          customerId: targetCustomerId ?? null,
          reason: data.reason,
          refundMode: data.refundMode,
          totalRefundCents,
          itemsJson: JSON.stringify(returnLines),
          actorUserId: actor.userId,
          actorName: actor.name,
        },
      });

      await writeAuditLog(tx, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'POS_SALE_RETURNED',
        entityType: 'PosSaleReturn',
        entityId: saleReturn.id,
        summary: `Devolução ${devCode} na venda ${sale.code}: ${formatBRL(totalRefundCents)} (${data.refundMode === 'STORE_CREDIT' ? 'Vale-Troca gerado' : 'Estorno em dinheiro'}).`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return saleReturn;
    });

    return reply.status(201).send({saleReturn: result});
  });

  // Lookup de peca alugada pelo QR Code / codigo patrimonial para devolucao no balcao
  app.get('/api/v1/pos/rentals/lookup-qr', {preHandler: canViewPos}, async (request, reply) => {
    const raw = ((request.query as {code?: string}).code ?? '').trim();
    const parsedScan = parsePosScanInput(raw);
    const term = parsedScan.query;
    if (!term) {
      throw new AppError({code: ErrorCode.VALIDATION_ERROR, message: 'Informe o QR Code ou código da peça.'});
    }

    const unit = await prisma.rentalUnit.findFirst({
      where: {
        active: true,
        OR: [
          ...(parsedScan.qrPayload ? [{qrCodePayload: parsedScan.qrPayload}] : []),
          {qrCodePayload: raw},
          {assetCode: term},
        ],
      },
      include: {
        rentalModel: true,
        allocations: {
          where: {
            status: {in: ['RESERVED', 'SEPARATED', 'PICKED_UP', 'IN_RENTAL', 'RETURNED']},
            rentalOrder: {status: {in: ['RESERVED', 'SEPARATED', 'PICKED_UP', 'IN_RENTAL', 'RETURNED']}},
          },
          include: {
            rentalOrder: {
              include: {
                items: true,
                allocations: true,
              },
            },
          },
          orderBy: {createdAt: 'desc'},
          take: 1,
        },
      },
    });

    if (!unit) {
      throw new AppError({
        code: ErrorCode.NOT_FOUND,
        message: `Nenhuma peça de acervo encontrada para "${raw}".`,
      });
    }

    const alloc = unit.allocations[0] ?? null;
    const todayIso = todayIsoDateSP();
    let suggestedLateFeeCents = 0;
    let lateDays = 0;
    if (alloc) {
      const order = alloc.rentalOrder;
      if (todayIso > order.returnDate) {
        const calc = calculateLateReturnFeeCents({
          expectedReturnDate: order.returnDate,
          actualReturnDate: todayIso,
          items: order.items
            .filter((i) => i.rentalModelId === unit.rentalModelId)
            .map((i) => ({
              name: i.name,
              quantity: 1,
              dailyPriceCents: Math.round(i.unitPriceCents / Math.max(1, i.days)),
              lateFeeDailyCents: i.lateFeeDailyCents,
            })),
        });
        suggestedLateFeeCents = calc.suggestedFeeCents;
        lateDays = calc.lateDays;
      }
    }

    return reply.status(200).send({
      unit: {
        id: unit.id,
        assetCode: unit.assetCode,
        qrCodePayload: unit.qrCodePayload,
        status: unit.status,
        modelName: unit.rentalModel.name,
        replacementValueCents: unit.rentalModel.replacementValueCents,
        lateFeeDailyCents: unit.rentalModel.lateFeeDailyCents,
      },
      allocation: alloc
        ? {
            id: alloc.id,
            status: alloc.status,
            rentalOrderId: alloc.rentalOrder.id,
            rentalOrderCode: alloc.rentalOrder.code,
            customerName: alloc.rentalOrder.customerName,
            pickupDate: alloc.rentalOrder.pickupDate,
            returnDate: alloc.rentalOrder.returnDate,
            orderStatus: alloc.rentalOrder.status,
            depositHeldCents: alloc.rentalOrder.depositHeldCents,
            depositDeductedCents: alloc.rentalOrder.depositDeductedCents,
            totalUnitsInOrder: alloc.rentalOrder.allocations.length,
            lateDays,
            suggestedLateFeeCents,
          }
        : null,
    });
  });

  // Devolucao rapida no caixa lendo QR Code da peca
  app.post('/api/v1/pos/rentals/return-by-qr', {preHandler: canOperatePos}, async (request, reply) => {
    const parsed = qrReturnSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados inválidos para devolução por QR Code.',
      });
    }

    const data = parsed.data;
    const actor = request.authUser!;
    const todayIso = todayIsoDateSP();
    const actualReturnDate = data.actualReturnDate || todayIso;
    const parsedScan = parsePosScanInput(data.qrOrCode);
    const term = parsedScan.query;

    const result = await runSerializedWriteTx(prisma, async (tx) => {
      const unit = await tx.rentalUnit.findFirst({
        where: {
          active: true,
          OR: [
            ...(parsedScan.qrPayload ? [{qrCodePayload: parsedScan.qrPayload}] : []),
            {qrCodePayload: data.qrOrCode.trim()},
            {assetCode: term},
          ],
        },
        include: {
          rentalModel: true,
          allocations: {
            where: {
              status: {in: ['RESERVED', 'SEPARATED', 'PICKED_UP', 'IN_RENTAL', 'RETURNED']},
              rentalOrder: {status: {in: ['PICKED_UP', 'IN_RENTAL', 'RETURNED']}},
            },
            include: {
              rentalOrder: {
                include: {items: true, allocations: true},
              },
            },
            orderBy: {createdAt: 'desc'},
            take: 1,
          },
        },
      });

      if (!unit) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Peça de acervo não encontrada.'});
      }

      const alloc = unit.allocations[0];
      if (!alloc) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: `A peça ${unit.assetCode} não possui locação ativa em saída para devolução.`,
        });
      }

      const order = alloc.rentalOrder;
      const isClean = data.itemCondition === 'NO_DAMAGE';
      const newUnitStatus =
        data.itemCondition === 'NO_DAMAGE'
          ? 'AVAILABLE'
          : data.itemCondition === 'DAMAGED'
            ? 'MAINTENANCE'
            : 'LOST';

      const claimedAlloc = await tx.rentalUnitAllocation.updateMany({
        where: {id: alloc.id, status: alloc.status},
        data: {
          status: isClean ? 'INSPECTED_OK' : 'INSPECTED_DAMAGED',
          returnCheckedAt: new Date(),
          returnByName: actor.name,
          returnCondition: data.itemCondition,
          returnNotes: data.notes || null,
        },
      });
      if (claimedAlloc.count !== 1) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: `A peça ${unit.assetCode} já foi conferida simultaneamente.`,
        });
      }

      await tx.rentalUnit.update({
        where: {id: unit.id},
        data: {status: newUnitStatus},
      });

      await tx.rentalUnitEvent.create({
        data: {
          rentalUnitId: unit.id,
          eventType: isClean ? 'RETURN_INSPECTED_OK' : 'RETURN_DAMAGED',
          previousStatus: unit.status,
          newStatus: newUnitStatus,
          costCents: data.damageFeeCents + data.cleaningFeeCents,
          notes: data.notes || `Devolução via QR no Caixa PDV (${order.code}).`,
          actorUserId: actor.userId,
          actorName: actor.name,
        },
      });

      if (data.itemCondition === 'DAMAGED') {
        const maintCode = await allocateNextSequenceCode(tx, 'MANUTENCAO_ACERVO', 'MNT-', 6);
        await tx.rentalMaintenanceOrder.create({
          data: {
            code: maintCode,
            rentalUnitId: unit.id,
            serviceKind: 'REPAIR',
            status: 'OPEN',
            priority: 'HIGH',
            description: data.notes || `Avaria registrada na devolução no balcão (${order.code})`,
            startDate: actualReturnDate,
            costCents: data.damageFeeCents,
            rentalOrderId: order.id,
            createdByUserId: actor.userId,
            createdByName: actor.name,
          },
        });
      }

      // Calcular atraso + avaria/limpeza
      let lateFeeCents = 0;
      if (actualReturnDate > order.returnDate) {
        const calc = calculateLateReturnFeeCents({
          expectedReturnDate: order.returnDate,
          actualReturnDate,
          items: order.items
            .filter((i) => i.rentalModelId === unit.rentalModelId)
            .map((i) => ({
              name: i.name,
              quantity: 1,
              dailyPriceCents: Math.round(i.unitPriceCents / Math.max(1, i.days)),
              lateFeeDailyCents: i.lateFeeDailyCents,
            })),
        });
        lateFeeCents = calc.suggestedFeeCents;
      }

      const extraTotalCents = lateFeeCents + data.damageFeeCents + data.cleaningFeeCents;
      let deductedFromDepositCents = 0;
      let balanceChargedCents = extraTotalCents;

      if (extraTotalCents > 0 && data.deductFromDeposit) {
        const availableDeposit = Math.max(0, order.depositHeldCents - order.depositDeductedCents);
        deductedFromDepositCents = Math.min(availableDeposit, extraTotalCents);
        balanceChargedCents = Math.max(0, extraTotalCents - deductedFromDepositCents);
      }

      if (lateFeeCents > 0) {
        await tx.rentalCharge.create({
          data: {
            rentalOrderId: order.id,
            rentalUnitId: unit.id,
            chargeType: 'LATE_FEE',
            description: `Multa por atraso na peça ${unit.assetCode} (devolvida ${actualReturnDate})`,
            amountCents: lateFeeCents,
            status: balanceChargedCents === 0 || data.settleDifferenceMethod ? 'APPROVED' : 'PENDING_APPROVAL',
            notes: data.notes || null,
            createdByUserId: actor.userId,
            createdByName: actor.name,
          },
        });
      }
      if (data.damageFeeCents + data.cleaningFeeCents > 0) {
        await tx.rentalCharge.create({
          data: {
            rentalOrderId: order.id,
            rentalUnitId: unit.id,
            chargeType: data.damageFeeCents > 0 ? 'DAMAGE_REPAIR' : 'CLEANING_FEE',
            description: `Taxa avaria/limpeza na peça ${unit.assetCode}`,
            amountCents: data.damageFeeCents + data.cleaningFeeCents,
            status: balanceChargedCents === 0 || data.settleDifferenceMethod ? 'APPROVED' : 'PENDING_APPROVAL',
            notes: data.notes || null,
            createdByUserId: actor.userId,
            createdByName: actor.name,
          },
        });
      }

      // Se houver saldo extra pago imediatamente no balcao
      if (balanceChargedCents > 0 && data.settleDifferenceMethod) {
        const openSession = data.sessionId
          ? await tx.posCashSession.findUnique({where: {id: data.sessionId}, include: {account: true}})
          : await tx.posCashSession.findFirst({
              where: {status: 'OPEN'},
              include: {account: true},
              orderBy: {openedAt: 'desc'},
            });
        if (openSession && openSession.status === 'OPEN') {
          await tx.financeAccount.update({
            where: {id: openSession.accountId},
            data: {balanceCents: {increment: balanceChargedCents}},
          });
          await tx.financeCashMovement.create({
            data: {
              accountId: openSession.accountId,
              movementType: 'INFLOW',
              direction: 'IN',
              amountCents: balanceChargedCents,
              movementDate: todayIso,
              description: `Multa/Avaria devolução ${order.code} (${unit.assetCode})`,
              paymentMethod: data.settleDifferenceMethod,
              actorUserId: actor.userId,
              actorName: actor.name,
            },
          });
          if (data.settleDifferenceMethod === 'DINHEIRO') {
            await tx.posCashMovement.create({
              data: {
                sessionId: openSession.id,
                movementType: 'SALE_IN',
                paymentMethod: 'DINHEIRO',
                amountCents: balanceChargedCents,
                description: `Taxa devolução ${order.code} (${unit.assetCode})`,
                financeAccountId: openSession.accountId,
                actorUserId: actor.userId,
                actorName: actor.name,
              },
            });
          }
        }
      }

      // Verificar se todas as alocacoes da locacao foram devolvidas
      const allAllocs = await tx.rentalUnitAllocation.findMany({where: {rentalOrderId: order.id}});
      const allReturned = allAllocs.every((a) =>
        ['INSPECTED_OK', 'INSPECTED_DAMAGED', 'RELEASED'].includes(a.status),
      );
      const nextDeducted = order.depositDeductedCents + deductedFromDepositCents;
      const depositToReturn = allReturned
        ? Math.max(0, order.depositHeldCents - nextDeducted)
        : 0;

      const updatedOrder = await tx.rentalOrder.update({
        where: {id: order.id},
        data: {
          status: allReturned ? 'INSPECTED' : order.status,
          actualReturnAt: allReturned ? order.actualReturnAt ?? new Date() : order.actualReturnAt,
          inspectedAt: allReturned ? new Date() : order.inspectedAt,
          extraChargesCents: order.extraChargesCents + extraTotalCents,
          depositDeductedCents: nextDeducted,
          depositReturnedCents: depositToReturn,
          returnCondition: allReturned ? data.itemCondition : order.returnCondition,
        },
      });

      await tx.rentalOrderEvent.create({
        data: {
          rentalOrderId: order.id,
          fromStatus: order.status,
          toStatus: updatedOrder.status,
          actionLabel: `Devolução via QR no Caixa: ${unit.assetCode} (${data.itemCondition})`,
          notes:
            extraTotalCents > 0
              ? `Extras: ${formatBRL(extraTotalCents)} · Abatido caução: ${formatBRL(deductedFromDepositCents)} · Saldo: ${formatBRL(balanceChargedCents)}.`
              : 'Devolvida intacta ao acervo.',
          actorUserId: actor.userId,
          actorName: actor.name,
        },
      });

      await writeAuditLog(tx, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'POS_RENTAL_QR_RETURNED',
        entityType: 'RentalOrder',
        entityId: order.id,
        summary: `Peça ${unit.assetCode} (${order.code}) devolvida pelo Caixa PDV (${data.itemCondition}). Extras: ${formatBRL(extraTotalCents)}.`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return {
        unitAssetCode: unit.assetCode,
        newUnitStatus,
        rentalOrderCode: order.code,
        rentalOrderStatus: updatedOrder.status,
        allUnitsReturned: allReturned,
        lateFeeCents,
        damageAndCleaningCents: data.damageFeeCents + data.cleaningFeeCents,
        extraTotalCents,
        deductedFromDepositCents,
        balanceChargedCents,
        depositToReturnCents: depositToReturn,
      };
    });

    return reply.status(200).send({returnResult: result});
  });

  // Receber pagamento (sinal ou saldo restante) de Encomenda Sob Medida diretamente no Caixa PDV
  app.post('/api/v1/pos/settle-custom-order', {preHandler: canOperatePos}, async (request, reply) => {
    const parsed = settleCustomOrderPosSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados inválidos para recebimento da encomenda no PDV.',
      });
    }

    const data = parsed.data;
    const headerIdem = request.headers['x-idempotency-key'];
    const clientRequestId =
      data.clientRequestId?.trim() ||
      (typeof headerIdem === 'string' ? headerIdem.trim() : '') ||
      null;
    const actor = request.authUser!;
    const todayIso = todayIsoDateSP();

    if (clientRequestId) {
      const existingSale = await prisma.posSale.findUnique({
        where: {clientRequestId},
        include: {items: {orderBy: {sortOrder: 'asc'}}, payments: true},
      });
      if (existingSale && existingSale.customOrderId) {
        const co = await prisma.customOrder.findUnique({
          where: {id: existingSale.customOrderId},
          select: {id: true, code: true, signalPaidCents: true, remainingCents: true},
        });
        if (co) {
          return reply.status(200).send({sale: existingSale, customOrder: co, idempotentReplay: true});
        }
      }
    }

    const settled = await runSerializedWriteTx(prisma, async (tx) => {
      if (clientRequestId) {
        const existingSale = await tx.posSale.findUnique({
          where: {clientRequestId},
          include: {items: {orderBy: {sortOrder: 'asc'}}, payments: true},
        });
        if (existingSale && existingSale.customOrderId) {
          const co = await tx.customOrder.findUnique({
            where: {id: existingSale.customOrderId},
            select: {id: true, code: true, signalPaidCents: true, remainingCents: true},
          });
          if (co) {
            return {sale: existingSale, customOrder: co, idempotentReplay: true};
          }
        }
      }

      const session = data.sessionId
        ? await tx.posCashSession.findUnique({where: {id: data.sessionId}, include: {account: true}})
        : await tx.posCashSession.findFirst({
            where: {status: 'OPEN'},
            include: {account: true},
            orderBy: {openedAt: 'desc'},
          });

      if (!session || session.status !== 'OPEN') {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Abra uma sessão do Caixa PDV antes de receber uma encomenda.',
        });
      }

      const order = await tx.customOrder.findUnique({
        where: {id: data.customOrderId},
        include: {customer: {include: {phones: true}}},
      });
      if (!order) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Encomenda não encontrada.'});
      }
      if (order.stage === 'CANCELLED') {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Encomenda cancelada não aceita recebimento no caixa.',
        });
      }
      if (order.remainingCents <= 0) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Esta encomenda já está quitada.',
        });
      }

      const tenderedTotal = data.tenders.reduce((acc, t) => acc + t.amountCents, 0);
      if (tenderedTotal <= 0) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Informe um valor positivo para recebimento no PDV.',
        });
      }

      const amountToApply = Math.min(order.remainingCents, tenderedTotal);
      const paySummary = calculatePosPaymentSummary({
        totalCents: amountToApply,
        tenders: data.tenders,
      });
      if (!paySummary.isFullyCovered) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message:
            paySummary.remainingCents > 0
              ? `Faltam ${formatBRL(paySummary.remainingCents)} para cobrir o valor aplicado (${formatBRL(amountToApply)}).`
              : 'Os pagamentos sem ser em dinheiro excedem o saldo restante da encomenda.',
        });
      }

      const valeTrocaUsed = paySummary.creditUsedCents;
      if (valeTrocaUsed > 0) {
        const creditClaim = await tx.customer.updateMany({
          where: {id: order.customerId, creditBalanceCents: {gte: valeTrocaUsed}},
          data: {creditBalanceCents: {decrement: valeTrocaUsed}},
        });
        if (creditClaim.count !== 1) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: `Saldo de Vale-Troca do cliente insuficiente (${formatBRL(order.customer.creditBalanceCents)} disponível).`,
          });
        }
      }

      const saleCode = await allocateNextSequenceCode(tx, 'VENDA_PDV', 'PDV-', 6);
      let cashChangeLeft = paySummary.changeCents;
      const paymentRows = data.tenders.map((t) => {
        let thisChange = 0;
        let netAmt = t.amountCents;
        if (t.paymentMethod === 'DINHEIRO' && cashChangeLeft > 0) {
          thisChange = Math.min(cashChangeLeft, t.amountCents);
          netAmt = Math.max(0, t.amountCents - thisChange);
          cashChangeLeft -= thisChange;
        }
        return {
          paymentMethod: t.paymentMethod,
          providerCode: 'MANUAL',
          amountCents: t.amountCents,
          netAmountCents: netAmt,
          feeCents: 0,
          installments: t.installments ?? 1,
          changeCents: thisChange,
          status: 'APPROVED',
        };
      });

      // Garantir FinanceEntry vinculado à encomenda (categoria 1.03 / centro ENCOMENDAS)
      const [cat103, fallbackCat, ccEnc, fallbackCc] = await Promise.all([
        tx.financeCategory.findFirst({where: {code: '1.03', active: true}}),
        tx.financeCategory.findFirst({where: {type: 'REVENUE', active: true}, orderBy: {code: 'asc'}}),
        tx.financeCostCenter.findFirst({where: {code: 'ENCOMENDAS', active: true}}),
        tx.financeCostCenter.findFirst({where: {active: true}, orderBy: {code: 'asc'}}),
      ]);
      const categoryId = cat103?.id ?? fallbackCat?.id ?? null;
      const costCenterId = ccEnc?.id ?? fallbackCc?.id ?? null;

      let financeEntryId = order.financeEntryId;
      if (!financeEntryId) {
        const finCode = await allocateNextSequenceCode(tx, 'FINANCEIRO', 'FIN-', 6);
        const createdEntry = await tx.financeEntry.create({
          data: {
            code: finCode,
            kind: 'RECEIVABLE',
            origin: 'ENCOMENDA',
            originRefId: order.id,
            description: `Encomenda ${order.code} · ${order.customerName} (${order.title})`,
            categoryId,
            costCenterId,
            customerId: order.customerId,
            paymentMethod: paymentRows[0]?.paymentMethod ?? 'PIX',
            totalCents: order.totalCents,
            installmentCount: 1,
            recurrence: 'MONTHLY',
            issueDate: todayIso,
            firstDueDate: order.dueDate,
            createdByUserId: actor.userId,
            createdByName: actor.name,
            installments: {
              create: [
                {
                  installmentNumber: 1,
                  totalInstallments: 1,
                  dueDate: order.dueDate,
                  amountCents: order.totalCents,
                  paidCents: order.signalPaidCents,
                  status: order.signalPaidCents >= order.totalCents ? 'PAID' : 'OPEN',
                },
              ],
            },
          },
        });
        financeEntryId = createdEntry.id;
      }

      const sale = await tx.posSale.create({
        data: {
          clientRequestId,
          code: saleCode,
          status: 'COMPLETED',
          kind: 'SALE',
          sessionId: session.id,
          customerId: order.customerId,
          customerName: order.customerName,
          customerDocument: order.customer.document,
          customerPhone: order.customerPhone,
          sellerEmployeeId: order.sellerEmployeeId,
          sellerName: order.sellerName ?? actor.name,
          customOrderId: order.id,
          contractId: order.contractId,
          financeEntryId,
          subtotalCents: amountToApply,
          discountCents: 0,
          totalCents: amountToApply,
          paidCents: amountToApply,
          changeCents: paySummary.changeCents,
          creditUsedCents: valeTrocaUsed,
          crediarioCents: 0,
          depositCents: 0,
          notes: `Recebimento de encomenda ${order.code}${data.notes ? ` · ${data.notes}` : ''}`,
          operatorUserId: actor.userId,
          operatorName: actor.name,
          items: {
            create: [
              {
                itemType: 'CUSTOM_VALUE',
                code: order.code,
                name: `Encomenda: ${order.title}`,
                quantity: 1,
                days: 1,
                unitPriceCents: amountToApply,
                discountCents: 0,
                totalCents: amountToApply,
                isRental: false,
                sortOrder: 0,
              },
            ],
          },
          payments: {create: paymentRows},
        },
        include: {
          items: {orderBy: {sortOrder: 'asc'}},
          payments: true,
        },
      });

      // Baixar parcelas abertas no Financeiro + Movimentar Caixa/Conta Financeira
      const entry = await tx.financeEntry.findUniqueOrThrow({
        where: {id: financeEntryId},
        include: {installments: {orderBy: {installmentNumber: 'asc'}}},
      });

      let cashAccountDelta = 0;
      for (const pay of paymentRows) {
        if (pay.netAmountCents <= 0) continue;
        const isValeTroca = pay.paymentMethod === 'VALE_TROCA';
        let remainingPay = pay.netAmountCents;

        for (const inst of entry.installments) {
          if (remainingPay <= 0) break;
          if (inst.status === 'PAID' || inst.status === 'CANCELLED') continue;
          const openPart = Math.max(0, inst.amountCents - inst.paidCents);
          if (openPart <= 0) continue;
          const applyPart = Math.min(remainingPay, openPart);
          const nextPaid = inst.paidCents + applyPart;
          const full = nextPaid >= inst.amountCents;

          const settlement = await tx.financeSettlement.create({
            data: {
              installmentId: inst.id,
              accountId: session.accountId,
              paymentMethod: pay.paymentMethod,
              settledDate: todayIso,
              principalCents: applyPart,
              totalCents: applyPart,
              notes: `Recebimento de encomenda ${order.code} via Caixa PDV ${saleCode}`,
              actorUserId: actor.userId,
              actorName: actor.name,
            },
          });

          const claimedInst = await tx.financeInstallment.updateMany({
            where: {
              id: inst.id,
              paidCents: inst.paidCents,
              status: {notIn: ['PAID', 'CANCELLED']},
            },
            data: {
              paidCents: nextPaid,
              status: full ? 'PAID' : 'PARTIAL',
              settledAt: full ? new Date() : inst.settledAt,
            },
          });
          if (claimedInst.count !== 1) {
            throw new AppError({
              code: ErrorCode.CONFLICT,
              statusCode: 409,
              message: 'Parcela da encomenda alterada simultaneamente.',
            });
          }
          inst.paidCents = nextPaid;
          if (full) inst.status = 'PAID';

          if (!isValeTroca) {
            cashAccountDelta += applyPart;
            await tx.financeCashMovement.create({
              data: {
                accountId: session.accountId,
                movementType: 'INFLOW',
                direction: 'IN',
                amountCents: applyPart,
                movementDate: todayIso,
                description: `${saleCode} · Encomenda ${order.code} (${order.customerName})`,
                paymentMethod: pay.paymentMethod,
                categoryId: entry.categoryId ?? categoryId,
                costCenterId: entry.costCenterId ?? costCenterId,
                settlementId: settlement.id,
                actorUserId: actor.userId,
                actorName: actor.name,
              },
            });
          }

          remainingPay -= applyPart;
        }

        if (pay.paymentMethod === 'DINHEIRO' && pay.netAmountCents > 0) {
          await tx.posCashMovement.create({
            data: {
              sessionId: session.id,
              movementType: 'SALE_IN',
              paymentMethod: 'DINHEIRO',
              amountCents: pay.netAmountCents,
              description: `Encomenda ${order.code} (${saleCode})${pay.changeCents > 0 ? ` · Troco ${formatBRL(pay.changeCents)}` : ''}`,
              financeAccountId: session.accountId,
              saleId: sale.id,
              actorUserId: actor.userId,
              actorName: actor.name,
            },
          });
        }
      }

      if (cashAccountDelta !== 0) {
        await tx.financeAccount.update({
          where: {id: session.accountId},
          data: {balanceCents: {increment: cashAccountDelta}},
        });
      }

      const nextPaidTotal = Math.min(order.totalCents, order.signalPaidCents + amountToApply);
      const nextRemaining = Math.max(0, order.totalCents - nextPaidTotal);

      const claimedOrder = await tx.customOrder.updateMany({
        where: {
          id: order.id,
          remainingCents: order.remainingCents,
          signalPaidCents: order.signalPaidCents,
        },
        data: {
          financeEntryId,
          posSaleId: sale.id,
          signalPaidCents: nextPaidTotal,
          remainingCents: nextRemaining,
          paymentMethod: paymentRows[0]?.paymentMethod ?? order.paymentMethod,
          accountId: session.accountId,
        },
      });
      if (claimedOrder.count !== 1) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Esta encomenda teve o saldo alterado simultaneamente.',
        });
      }

      await tx.customOrderEvent.create({
        data: {
          customOrderId: order.id,
          fromStage: order.stage,
          toStage: order.stage,
          actionLabel: `Recebimento no Caixa PDV ${saleCode}: ${formatBRL(amountToApply)}`,
          notes: `Saldo restante: ${formatBRL(nextRemaining)}.`,
          actorUserId: actor.userId,
          actorName: actor.name,
        },
      });

      const updatedMetrics = await computeSessionReportMetrics(tx, session.id);
      await tx.posCashSession.update({
        where: {id: session.id},
        data: {expectedCashCents: updatedMetrics.closingDiff.expectedCashCents},
      });

      await writeAuditLog(tx, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'POS_CUSTOM_ORDER_SETTLED',
        entityType: 'PosSale',
        entityId: sale.id,
        summary: `Recebimento de ${formatBRL(amountToApply)} da encomenda ${order.code} registrado no Caixa PDV (${saleCode}). Saldo restante: ${formatBRL(nextRemaining)}.`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return {
        sale,
        customOrder: {
          id: order.id,
          code: order.code,
          signalPaidCents: nextPaidTotal,
          remainingCents: nextRemaining,
        },
        idempotentReplay: false,
      };
    });

    return reply
      .status(settled.idempotentReplay ? 200 : 201)
      .send({
        sale: settled.sale,
        customOrder: settled.customOrder,
        ...(settled.idempotentReplay ? {idempotentReplay: true} : {}),
      });
  });
}
