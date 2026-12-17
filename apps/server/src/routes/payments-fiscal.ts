import type {PrismaClient} from '@prisma/client';
import type {FastifyInstance} from 'fastify';
import {
  AppError,
  buildDeterministicFiscalAccessKey,
  buildFiscalXmlPreview,
  buildPixBrCodePayload,
  calculateCardTerminalFee,
  calculateFiscalDocumentTotals,
  ErrorCode,
  FISCAL_MODEL_LABELS,
  formatDateTimeBR,
  generateFiscalDanfeAuxPdfBytes,
  generatePixChargeReceiptPdfBytes,
  normalizeCreditInstallmentFeesBps,
  normalizePixKey,
  parseIsoDateParts,
  sanitizeFilenameForHeader,
  SYSTEM_CONSTANTS,
  TERMINAL_PROVIDER_LABELS,
  todayIsoDateSP,
  type FiscalDocumentLineItem,
  type FiscalDocumentModel,
  type FiscalDocumentStatus,
  type FiscalEnvironment,
  type PaymentTerminalProvider,
  type PixChargeStatus,
} from '@zinc/shared';
import {z} from 'zod';
import type {DataPaths} from '../paths.js';
import {writeAuditLog} from '../security/audit.js';
import {encryptIntegrationSecret} from '../security/crypto.js';
import {runSerializedWriteTx} from '../security/tx-lock.js';
import {allocateNextSequenceCode, requireAnyPermission} from './catalog-helpers.js';

const providerSchema = z.enum([
  'MANUAL',
  'SUMUP',
  'MERCADO_PAGO',
  'STONE',
  'CIELO',
  'PAGSEGURO',
  'GETNET',
  'REDE',
  'OTHER',
]);

const pixKeyTypeSchema = z.enum(['CNPJ', 'CPF', 'EMAIL', 'PHONE', 'EVP']);
const fiscalModelSchema = z.enum(['NFCE', 'NFE', 'NFSE']);
const fiscalEnvironmentSchema = z.enum(['HOMOLOGATION', 'PRODUCTION']);
const certificateStatusSchema = z.enum(['NOT_CONFIGURED', 'VALID', 'EXPIRING_SOON', 'EXPIRED']);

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

const createTerminalSchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome da maquininha.').max(80),
  provider: providerSchema.default('MANUAL'),
  serialNumber: z.string().trim().max(60).optional().nullable(),
  identifierCode: z.string().trim().max(60).optional().nullable(),
  destinationAccountId: z.string().trim().optional().nullable(),
  debitFeeBps: z.number().int().min(0).max(2500).default(190),
  credit1xFeeBps: z.number().int().min(0).max(2500).default(460),
  creditInstallmentFeesBps: z.record(z.string(), z.number().int().min(0).max(5000)).optional(),
  anticipationFeeBps: z.number().int().min(0).max(2000).default(0),
  settlementDaysDebit: z.number().int().min(0).max(60).default(1),
  settlementDaysCredit: z.number().int().min(0).max(90).default(1),
  passFeeToCustomer: z.boolean().default(false),
  apiKey: z.string().trim().max(400).optional().nullable(),
  notes: z.string().trim().max(400).optional().nullable(),
  isDefault: z.boolean().default(false),
});

const updateTerminalSchema = createTerminalSchema.partial().extend({
  active: z.boolean().optional(),
  clearApiKey: z.boolean().optional(),
});

const simulateFeeSchema = z.object({
  terminalId: z.string().trim().optional().nullable(),
  grossAmountCents: z
    .number()
    .int()
    .positive('Informe um valor bruto positivo.')
    .max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS),
  cardKind: z.enum(['DEBIT', 'CREDIT']),
  installments: z.number().int().min(1).max(12).default(1),
  debitFeeBps: z.number().int().min(0).max(2500).optional(),
  credit1xFeeBps: z.number().int().min(0).max(2500).optional(),
  creditInstallmentFeesBps: z.record(z.string(), z.number().int().min(0).max(5000)).optional(),
  anticipationFeeBps: z.number().int().min(0).max(2000).optional(),
  passFeeToCustomer: z.boolean().optional(),
  settlementDaysDebit: z.number().int().min(0).max(60).optional(),
  settlementDaysCredit: z.number().int().min(0).max(90).optional(),
});

const createPixChargeSchema = z.object({
  amountCents: z
    .number()
    .int()
    .positive('Informe o valor da cobrança Pix.')
    .max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS),
  description: z.string().trim().min(2, 'Informe a descrição da cobrança.').max(140),
  pixKeyType: pixKeyTypeSchema.optional().nullable(),
  pixKey: z.string().trim().max(120).optional().nullable(),
  terminalId: z.string().trim().optional().nullable(),
  accountId: z.string().trim().optional().nullable(),
  customerId: z.string().trim().optional().nullable(),
  customerName: z.string().trim().max(120).optional().nullable(),
  customerDocument: z.string().trim().max(30).optional().nullable(),
  posSaleId: z.string().trim().optional().nullable(),
  expiresInMinutes: z.number().int().min(5).max(43200).default(1440),
});

const confirmPixChargeSchema = z.object({
  accountId: z.string().trim().optional().nullable(),
  settledDate: isoDateSchema.optional(),
  registerInFinance: z.boolean().default(true),
  notes: z.string().trim().max(300).optional().nullable(),
});

const cancelReasonSchema = z.object({
  reason: z.string().trim().min(5, 'Informe o motivo do cancelamento (mínimo 5 caracteres).').max(240),
});

const reconcileCardsSchema = z.object({
  ids: z
    .array(z.string().trim().min(1))
    .min(1, 'Selecione ao menos uma transação para conciliar.')
    .max(SYSTEM_CONSTANTS.MAX_ITEMS_ARRAY),
  launchFeeExpenseInFinance: z.boolean().default(false),
  accountId: z.string().trim().optional().nullable(),
  settlementDate: isoDateSchema.optional(),
});

const updateFiscalConfigSchema = z.object({
  environment: fiscalEnvironmentSchema,
  defaultModel: fiscalModelSchema,
  nfceSeries: z.number().int().min(1).max(999),
  nfceNextNumber: z.number().int().min(1).max(999999999),
  nfeSeries: z.number().int().min(1).max(999),
  nfeNextNumber: z.number().int().min(1).max(999999999),
  nfseSeries: z.number().int().min(1).max(999),
  nfseNextNumber: z.number().int().min(1).max(999999999),
  cscId: z.string().trim().max(32).optional().nullable(),
  cscToken: z.string().trim().max(120).optional().nullable(),
  clearCscToken: z.boolean().optional(),
  certificateSubject: z.string().trim().max(160).optional().nullable(),
  certificateExpiresAt: isoDateSchema.optional().nullable(),
  certificateStatus: certificateStatusSchema.optional(),
  defaultCfopSale: z.string().trim().min(4).max(10),
  defaultNcm: z.string().trim().min(4).max(16),
  defaultCsosn: z.string().trim().min(2).max(10),
  defaultServiceCode: z.string().trim().min(2).max(16),
  natureOfOperation: z.string().trim().min(3).max(80),
  autoOfferOnPos: z.boolean().default(true),
});

const fiscalLineItemSchema = z.object({
  code: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1).max(140),
  ncm: z.string().trim().min(4).max(16).optional(),
  cfop: z.string().trim().min(4).max(10).optional(),
  csosn: z.string().trim().min(2).max(10).optional(),
  unit: z.string().trim().min(1).max(10).default('UN'),
  quantity: z.number().int().min(1).max(100_000),
  unitPriceCents: z.number().int().min(0).max(1_000_000_000),
  discountCents: z.number().int().min(0).max(1_000_000_000).default(0),
});

const issueFiscalDocumentSchema = z.object({
  model: fiscalModelSchema.optional(),
  posSaleId: z.string().trim().optional().nullable(),
  customerId: z.string().trim().optional().nullable(),
  customerName: z.string().trim().max(140).optional().nullable(),
  customerDocument: z.string().trim().max(30).optional().nullable(),
  natureOfOperation: z.string().trim().max(80).optional().nullable(),
  paymentSummaryLabel: z.string().trim().max(80).optional().nullable(),
  globalDiscountCents: z.number().int().min(0).max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).default(0),
  items: z.array(fiscalLineItemSchema).max(SYSTEM_CONSTANTS.MAX_ITEMS_ARRAY).optional(),
});

function formatCompanyAddress(company: {
  street?: string | null;
  number?: string | null;
  neighborhood?: string | null;
  city?: string | null;
  state?: string | null;
} | null): string | null {
  if (!company) return null;
  const parts = [
    company.street ? `${company.street}${company.number ? `, ${company.number}` : ''}` : null,
    company.neighborhood,
    company.city && company.state ? `${company.city} - ${company.state}` : company.city || company.state,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : null;
}

function serializeTerminal(t: {
  id: string;
  name: string;
  provider: string;
  serialNumber: string | null;
  identifierCode: string | null;
  destinationAccountId: string | null;
  debitFeeBps: number;
  credit1xFeeBps: number;
  creditInstallmentFeesJson: string;
  anticipationFeeBps: number;
  settlementDaysDebit: number;
  settlementDaysCredit: number;
  passFeeToCustomer: boolean;
  apiKeyEncrypted: string | null;
  apiKeyLast4: string | null;
  notes: string | null;
  isDefault: boolean;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
  destinationAccount?: {id: string; name: string} | null;
}) {
  return {
    id: t.id,
    name: t.name,
    provider: t.provider as PaymentTerminalProvider,
    providerLabel: TERMINAL_PROVIDER_LABELS[t.provider as PaymentTerminalProvider] ?? t.provider,
    serialNumber: t.serialNumber,
    identifierCode: t.identifierCode,
    destinationAccountId: t.destinationAccountId,
    destinationAccountName: t.destinationAccount?.name ?? null,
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
    hasApiKey: Boolean(t.apiKeyEncrypted),
    apiKeyLast4: t.apiKeyLast4,
    notes: t.notes,
    isDefault: t.isDefault,
    active: t.active,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  };
}

function serializeFiscalConfig(cfg: {
  id: string;
  environment: string;
  defaultModel: string;
  nfceSeries: number;
  nfceNextNumber: number;
  nfeSeries: number;
  nfeNextNumber: number;
  nfseSeries: number;
  nfseNextNumber: number;
  cscId: string | null;
  cscTokenEncrypted: string | null;
  cscTokenLast4: string | null;
  certificateSubject: string | null;
  certificateExpiresAt: string | null;
  certificateStatus: string;
  defaultCfopSale: string;
  defaultNcm: string;
  defaultCsosn: string;
  defaultServiceCode: string;
  natureOfOperation: string;
  autoOfferOnPos: boolean;
  updatedByName: string | null;
  updatedAt: Date;
}) {
  return {
    id: cfg.id,
    environment: cfg.environment as FiscalEnvironment,
    defaultModel: cfg.defaultModel as FiscalDocumentModel,
    nfceSeries: cfg.nfceSeries,
    nfceNextNumber: cfg.nfceNextNumber,
    nfeSeries: cfg.nfeSeries,
    nfeNextNumber: cfg.nfeNextNumber,
    nfseSeries: cfg.nfseSeries,
    nfseNextNumber: cfg.nfseNextNumber,
    cscId: cfg.cscId,
    hasCscToken: Boolean(cfg.cscTokenEncrypted),
    cscTokenLast4: cfg.cscTokenLast4,
    certificateSubject: cfg.certificateSubject,
    certificateExpiresAt: cfg.certificateExpiresAt,
    certificateStatus: cfg.certificateStatus,
    defaultCfopSale: cfg.defaultCfopSale,
    defaultNcm: cfg.defaultNcm,
    defaultCsosn: cfg.defaultCsosn,
    defaultServiceCode: cfg.defaultServiceCode,
    natureOfOperation: cfg.natureOfOperation,
    autoOfferOnPos: cfg.autoOfferOnPos,
    updatedByName: cfg.updatedByName,
    updatedAt: cfg.updatedAt.toISOString(),
  };
}

export function registerPaymentsAndFiscalRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  paths: DataPaths,
): void {
  const canManagePayments = requireAnyPermission(prisma, ['payments:manage']);
  const canIssueFiscalFromPos = requireAnyPermission(prisma, ['payments:manage', 'pos:operate']);

  // 1. Bootstrap completo da central Pix, Maquininhas e Documentos Fiscais
  app.get('/api/v1/payments/bootstrap', {preHandler: canManagePayments}, async (_request, reply) => {
    const [
      company,
      accounts,
      customers,
      terminalsRaw,
      pixChargesRaw,
      cardFeeLogsRaw,
      fiscalConfigRaw,
      fiscalDocumentsRaw,
      recentPosSales,
    ] = await Promise.all([
      prisma.company.findUnique({where: {id: 'zinc-loja-unica'}}),
      prisma.financeAccount.findMany({
        where: {active: true},
        orderBy: [{isDefault: 'desc'}, {name: 'asc'}],
      }),
      prisma.customer.findMany({
        where: {active: true},
        select: {
          id: true,
          name: true,
          document: true,
          phones: {where: {isPrimary: true}, take: 1, select: {phone: true}},
        },
        orderBy: {name: 'asc'},
        take: 250,
      }),
      prisma.paymentTerminal.findMany({
        include: {destinationAccount: {select: {id: true, name: true}}},
        orderBy: [{active: 'desc'}, {isDefault: 'desc'}, {name: 'asc'}],
      }),
      prisma.pixCharge.findMany({
        include: {
          account: {select: {id: true, name: true}},
          terminal: {select: {id: true, name: true}},
          posSale: {select: {id: true, code: true}},
          financeEntry: {select: {id: true, code: true}},
        },
        orderBy: {createdAt: 'desc'},
        take: 100,
      }),
      prisma.cardTransactionFeeLog.findMany({
        include: {
          posSale: {select: {id: true, code: true, customerName: true}},
          expenseFinanceEntry: {select: {id: true, code: true}},
        },
        orderBy: [{reconciliationStatus: 'asc'}, {createdAt: 'desc'}],
        take: 150,
      }),
      prisma.fiscalConfig.upsert({
        where: {id: 'zinc-fiscal-unica'},
        update: {},
        create: {id: 'zinc-fiscal-unica'},
      }),
      prisma.fiscalDocument.findMany({
        include: {
          posSale: {select: {id: true, code: true}},
        },
        orderBy: {issuedAt: 'desc'},
        take: 100,
      }),
      prisma.posSale.findMany({
        where: {status: {not: 'CANCELLED'}},
        select: {
          id: true,
          code: true,
          customerName: true,
          customerDocument: true,
          totalCents: true,
          createdAt: true,
          fiscalDocuments: {select: {id: true, code: true, status: true}},
        },
        orderBy: {createdAt: 'desc'},
        take: 40,
      }),
    ]);

    const terminals = terminalsRaw.map(serializeTerminal);
    const pixCharges = pixChargesRaw.map((c) => ({
      id: c.id,
      code: c.code,
      txId: c.txId,
      status: c.status as PixChargeStatus,
      amountCents: c.amountCents,
      description: c.description,
      pixKeyType: c.pixKeyType,
      pixKey: c.pixKey,
      merchantName: c.merchantName,
      merchantCity: c.merchantCity,
      brCodePayload: c.brCodePayload,
      terminalId: c.terminalId,
      terminalName: c.terminal?.name ?? null,
      accountId: c.accountId,
      accountName: c.account?.name ?? null,
      customerId: c.customerId,
      customerName: c.customerName,
      customerDocument: c.customerDocument,
      posSaleId: c.posSaleId,
      posSaleCode: c.posSale?.code ?? null,
      financeEntryId: c.financeEntryId,
      financeEntryCode: c.financeEntry?.code ?? null,
      expiresAt: c.expiresAt?.toISOString() ?? null,
      paidAt: c.paidAt?.toISOString() ?? null,
      cancelledAt: c.cancelledAt?.toISOString() ?? null,
      cancellationReason: c.cancellationReason,
      confirmedByName: c.confirmedByName,
      createdByName: c.createdByName,
      createdAt: c.createdAt.toISOString(),
    }));

    const cardFeeLogs = cardFeeLogsRaw.map((l) => ({
      id: l.id,
      terminalId: l.terminalId,
      terminalName: l.terminalName,
      provider: l.provider as PaymentTerminalProvider,
      posSaleId: l.posSaleId,
      posSaleCode: l.posSale?.code ?? null,
      customerName: l.posSale?.customerName ?? null,
      cardKind: l.cardKind as 'DEBIT' | 'CREDIT',
      cardBrand: l.cardBrand,
      installments: l.installments,
      authorizationCode: l.authorizationCode,
      grossAmountCents: l.grossAmountCents,
      appliedFeeBps: l.appliedFeeBps,
      feeCents: l.feeCents,
      netAmountCents: l.netAmountCents,
      transactionDate: l.transactionDate,
      expectedSettlementDate: l.expectedSettlementDate,
      reconciliationStatus: l.reconciliationStatus as 'PENDING' | 'RECONCILED',
      reconciledAt: l.reconciledAt?.toISOString() ?? null,
      reconciledByName: l.reconciledByName,
      expenseFinanceEntryId: l.expenseFinanceEntryId,
      expenseFinanceEntryCode: l.expenseFinanceEntry?.code ?? null,
      createdAt: l.createdAt.toISOString(),
    }));

    const fiscalDocuments = fiscalDocumentsRaw.map((d) => {
      let items: FiscalDocumentLineItem[];
      try {
        items = JSON.parse(d.itemsJson) as FiscalDocumentLineItem[];
      } catch {
        items = [];
      }
      return {
        id: d.id,
        code: d.code,
        model: d.model as FiscalDocumentModel,
        environment: d.environment as FiscalEnvironment,
        status: d.status as FiscalDocumentStatus,
        series: d.series,
        documentNumber: d.documentNumber,
        accessKey: d.accessKey,
        protocolNumber: d.protocolNumber,
        natureOfOperation: d.natureOfOperation,
        posSaleId: d.posSaleId,
        posSaleCode: d.posSale?.code ?? null,
        customerId: d.customerId,
        customerName: d.customerName,
        customerDocument: d.customerDocument,
        items,
        subtotalCents: d.subtotalCents,
        discountCents: d.discountCents,
        totalCents: d.totalCents,
        estimatedFederalTaxCents: d.estimatedFederalTaxCents,
        estimatedStateTaxCents: d.estimatedStateTaxCents,
        estimatedMunicipalTaxCents: d.estimatedMunicipalTaxCents,
        estimatedTotalTaxCents: d.estimatedTotalTaxCents,
        paymentSummaryLabel: d.paymentSummaryLabel,
        xmlContent: d.xmlContent,
        qrConsultUrl: d.qrConsultUrl,
        issuedAt: d.issuedAt.toISOString(),
        cancelledAt: d.cancelledAt?.toISOString() ?? null,
        cancellationReason: d.cancellationReason,
        cancelledByName: d.cancelledByName,
        createdByName: d.createdByName,
      };
    });

    const pendingPix = pixCharges.filter((p) => p.status === 'PENDING');
    const paidPix = pixCharges.filter((p) => p.status === 'PAID');
    const pendingCards = cardFeeLogs.filter((c) => c.reconciliationStatus === 'PENDING');

    return reply.status(200).send({
      company: {
        tradeName: company?.tradeName ?? 'ZiNC Decorações & Festas',
        legalName: company?.legalName ?? null,
        cnpj: company?.cnpj ?? null,
        stateRegistration: company?.stateRegistration ?? null,
        city: company?.city ?? null,
        state: company?.state ?? null,
        phone: company?.phone ?? null,
        address: formatCompanyAddress(company),
        pixKeyType: company?.pixKeyType ?? null,
        pixKey: company?.pixKey ?? null,
        pixReceiverName: company?.pixReceiverName ?? null,
        pixCity: company?.pixCity ?? null,
      },
      accounts: accounts.map((a) => ({
        id: a.id,
        name: a.name,
        accountType: a.accountType,
        balanceCents: a.balanceCents,
        pixKey: a.pixKey,
        isDefault: a.isDefault,
      })),
      customers: customers.map((c) => ({
        id: c.id,
        name: c.name,
        document: c.document,
        phone: c.phones[0]?.phone ?? null,
      })),
      terminals,
      pixCharges,
      cardFeeLogs,
      fiscalConfig: serializeFiscalConfig(fiscalConfigRaw),
      fiscalDocuments,
      recentPosSales: recentPosSales.map((s) => ({
        id: s.id,
        code: s.code,
        customerName: s.customerName,
        customerDocument: s.customerDocument,
        totalCents: s.totalCents,
        createdAt: s.createdAt.toISOString(),
        activeFiscalDocCode:
          s.fiscalDocuments.find((fd) => fd.status !== 'CANCELLED')?.code ?? null,
      })),
      summary: {
        activeTerminalsCount: terminals.filter((t) => t.active).length,
        pendingPixCount: pendingPix.length,
        pendingPixCents: pendingPix.reduce((s, p) => s + p.amountCents, 0),
        paidPixCents: paidPix.reduce((s, p) => s + p.amountCents, 0),
        pendingCardCount: pendingCards.length,
        pendingCardGrossCents: pendingCards.reduce((s, c) => s + c.grossAmountCents, 0),
        pendingCardFeeCents: pendingCards.reduce((s, c) => s + c.feeCents, 0),
        pendingCardNetCents: pendingCards.reduce((s, c) => s + c.netAmountCents, 0),
        fiscalIssuedCount: fiscalDocuments.filter((d) => d.status !== 'CANCELLED').length,
        fiscalCancelledCount: fiscalDocuments.filter((d) => d.status === 'CANCELLED').length,
      },
    });
  });

  // 2. CRUD de Maquininhas (SumUp e outras)
  app.get('/api/v1/payments/terminals', {preHandler: canManagePayments}, async (_request, reply) => {
    const list = await prisma.paymentTerminal.findMany({
      include: {destinationAccount: {select: {id: true, name: true}}},
      orderBy: [{active: 'desc'}, {isDefault: 'desc'}, {name: 'asc'}],
    });
    return reply.status(200).send({terminals: list.map(serializeTerminal)});
  });

  app.post('/api/v1/payments/terminals', {preHandler: canManagePayments}, async (request, reply) => {
    const parsed = createTerminalSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados de maquininha inválidos.',
      });
    }
    const data = parsed.data;

    if (data.destinationAccountId) {
      const account = await prisma.financeAccount.findUnique({
        where: {id: data.destinationAccountId},
      });
      if (!account) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Conta financeira de destino não encontrada.',
          statusCode: 404,
        });
      }
    }

    const feesTable = normalizeCreditInstallmentFeesBps(
      data.creditInstallmentFeesBps,
      data.credit1xFeeBps,
    );

    const apiKeyClean = data.apiKey?.trim() || null;
    const apiKeyEncrypted = apiKeyClean
      ? encryptIntegrationSecret(apiKeyClean, paths.rootDir)
      : null;
    const apiKeyLast4 = apiKeyClean
      ? apiKeyClean.length >= 4
        ? apiKeyClean.slice(-4)
        : '****'
      : null;

    const created = await prisma.$transaction(async (tx) => {
      if (data.isDefault) {
        await tx.paymentTerminal.updateMany({
          where: {isDefault: true},
          data: {isDefault: false},
        });
      }
      return tx.paymentTerminal.create({
        data: {
          name: data.name,
          provider: data.provider,
          serialNumber: data.serialNumber ?? null,
          identifierCode: data.identifierCode ?? null,
          destinationAccountId: data.destinationAccountId ?? null,
          debitFeeBps: data.debitFeeBps,
          credit1xFeeBps: data.credit1xFeeBps,
          creditInstallmentFeesJson: JSON.stringify(feesTable),
          anticipationFeeBps: data.anticipationFeeBps,
          settlementDaysDebit: data.settlementDaysDebit,
          settlementDaysCredit: data.settlementDaysCredit,
          passFeeToCustomer: data.passFeeToCustomer,
          apiKeyEncrypted,
          apiKeyLast4,
          notes: data.notes ?? null,
          isDefault: data.isDefault,
          active: true,
        },
        include: {destinationAccount: {select: {id: true, name: true}}},
      });
    });

    const actor = request.authUser!;
    await writeAuditLog(prisma, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'PAYMENT_TERMINAL_CREATED',
      entityType: 'PaymentTerminal',
      entityId: created.id,
      summary: `Maquininha "${created.name}" (${TERMINAL_PROVIDER_LABELS[created.provider as PaymentTerminalProvider] ?? created.provider}) cadastrada.`,
      after: {
        id: created.id,
        name: created.name,
        provider: created.provider,
        debitFeeBps: created.debitFeeBps,
        credit1xFeeBps: created.credit1xFeeBps,
        hasApiKey: Boolean(created.apiKeyEncrypted),
      },
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(201).send({terminal: serializeTerminal(created)});
  });

  app.patch('/api/v1/payments/terminals/:id', {preHandler: canManagePayments}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const parsed = updateTerminalSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados de maquininha inválidos.',
      });
    }
    const existing = await prisma.paymentTerminal.findUnique({where: {id}});
    if (!existing) {
      throw new AppError({
        code: ErrorCode.NOT_FOUND,
        message: 'Maquininha não encontrada.',
        statusCode: 404,
      });
    }
    const data = parsed.data;

    if (data.destinationAccountId) {
      const account = await prisma.financeAccount.findUnique({
        where: {id: data.destinationAccountId},
      });
      if (!account) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Conta financeira de destino não encontrada.',
          statusCode: 404,
        });
      }
    }

    let nextEncrypted = existing.apiKeyEncrypted;
    let nextLast4 = existing.apiKeyLast4;
    if (data.clearApiKey) {
      nextEncrypted = null;
      nextLast4 = null;
    } else if (data.apiKey && data.apiKey.trim().length > 0) {
      const clean = data.apiKey.trim();
      nextEncrypted = encryptIntegrationSecret(clean, paths.rootDir);
      nextLast4 = clean.length >= 4 ? clean.slice(-4) : '****';
    }

    const nextCredit1x = data.credit1xFeeBps ?? existing.credit1xFeeBps;
    const nextInstallmentJson =
      data.creditInstallmentFeesBps !== undefined
        ? JSON.stringify(normalizeCreditInstallmentFeesBps(data.creditInstallmentFeesBps, nextCredit1x))
        : existing.creditInstallmentFeesJson;

    const updated = await prisma.$transaction(async (tx) => {
      if (data.isDefault) {
        await tx.paymentTerminal.updateMany({
          where: {isDefault: true, id: {not: id}},
          data: {isDefault: false},
        });
      }
      return tx.paymentTerminal.update({
        where: {id},
        data: {
          ...(data.name !== undefined ? {name: data.name} : {}),
          ...(data.provider !== undefined ? {provider: data.provider} : {}),
          ...(data.serialNumber !== undefined ? {serialNumber: data.serialNumber ?? null} : {}),
          ...(data.identifierCode !== undefined ? {identifierCode: data.identifierCode ?? null} : {}),
          ...(data.destinationAccountId !== undefined
            ? {destinationAccountId: data.destinationAccountId ?? null}
            : {}),
          ...(data.debitFeeBps !== undefined ? {debitFeeBps: data.debitFeeBps} : {}),
          ...(data.credit1xFeeBps !== undefined ? {credit1xFeeBps: data.credit1xFeeBps} : {}),
          creditInstallmentFeesJson: nextInstallmentJson,
          ...(data.anticipationFeeBps !== undefined
            ? {anticipationFeeBps: data.anticipationFeeBps}
            : {}),
          ...(data.settlementDaysDebit !== undefined
            ? {settlementDaysDebit: data.settlementDaysDebit}
            : {}),
          ...(data.settlementDaysCredit !== undefined
            ? {settlementDaysCredit: data.settlementDaysCredit}
            : {}),
          ...(data.passFeeToCustomer !== undefined
            ? {passFeeToCustomer: data.passFeeToCustomer}
            : {}),
          ...(data.notes !== undefined ? {notes: data.notes ?? null} : {}),
          ...(data.isDefault !== undefined ? {isDefault: data.isDefault} : {}),
          ...(data.active !== undefined ? {active: data.active} : {}),
          apiKeyEncrypted: nextEncrypted,
          apiKeyLast4: nextLast4,
        },
        include: {destinationAccount: {select: {id: true, name: true}}},
      });
    });

    const actor = request.authUser!;
    await writeAuditLog(prisma, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'PAYMENT_TERMINAL_UPDATED',
      entityType: 'PaymentTerminal',
      entityId: updated.id,
      summary: `Maquininha "${updated.name}" atualizada.`,
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(200).send({terminal: serializeTerminal(updated)});
  });

  app.delete('/api/v1/payments/terminals/:id', {preHandler: canManagePayments}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const existing = await prisma.paymentTerminal.findUnique({where: {id}});
    if (!existing) {
      throw new AppError({
        code: ErrorCode.NOT_FOUND,
        message: 'Maquininha não encontrada.',
        statusCode: 404,
      });
    }

    const updated = await prisma.paymentTerminal.update({
      where: {id},
      data: {active: false, isDefault: false},
      include: {destinationAccount: {select: {id: true, name: true}}},
    });

    const actor = request.authUser!;
    await writeAuditLog(prisma, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'PAYMENT_TERMINAL_DEACTIVATED',
      entityType: 'PaymentTerminal',
      entityId: updated.id,
      summary: `Maquininha "${updated.name}" desativada.`,
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(200).send({terminal: serializeTerminal(updated)});
  });

  // 3. Simulador de Taxas e Repasse
  app.post('/api/v1/payments/simulate-fee', {preHandler: canManagePayments}, async (request, reply) => {
    const parsed = simulateFeeSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados de simulação inválidos.',
      });
    }
    const data = parsed.data;
    const terminal = data.terminalId
      ? await prisma.paymentTerminal.findUnique({where: {id: data.terminalId}})
      : null;

    if (data.terminalId && !terminal) {
      throw new AppError({
        code: ErrorCode.NOT_FOUND,
        message: 'Maquininha informada não encontrada.',
        statusCode: 404,
      });
    }

    const debitFeeBps = data.debitFeeBps ?? terminal?.debitFeeBps ?? 190;
    const credit1xFeeBps = data.credit1xFeeBps ?? terminal?.credit1xFeeBps ?? 460;
    const creditTable = normalizeCreditInstallmentFeesBps(
      data.creditInstallmentFeesBps ?? terminal?.creditInstallmentFeesJson ?? {},
      credit1xFeeBps,
    );
    const anticipationFeeBps = data.anticipationFeeBps ?? terminal?.anticipationFeeBps ?? 0;
    const passFeeToCustomer = data.passFeeToCustomer ?? terminal?.passFeeToCustomer ?? false;
    const settlementDaysDebit = data.settlementDaysDebit ?? terminal?.settlementDaysDebit ?? 1;
    const settlementDaysCredit = data.settlementDaysCredit ?? terminal?.settlementDaysCredit ?? 1;
    const today = todayIsoDateSP();

    const simulation = calculateCardTerminalFee({
      grossAmountCents: data.grossAmountCents,
      cardKind: data.cardKind,
      installments: data.installments,
      debitFeeBps,
      credit1xFeeBps,
      creditInstallmentFeesBps: creditTable,
      anticipationFeeBps,
      passFeeToCustomer,
      settlementDaysDebit,
      settlementDaysCredit,
      transactionDateIso: today,
    });

    const matrix = [
      calculateCardTerminalFee({
        grossAmountCents: data.grossAmountCents,
        cardKind: 'DEBIT',
        installments: 1,
        debitFeeBps,
        credit1xFeeBps,
        creditInstallmentFeesBps: creditTable,
        anticipationFeeBps,
        passFeeToCustomer,
        settlementDaysDebit,
        settlementDaysCredit,
        transactionDateIso: today,
      }),
      ...Array.from({length: 12}, (_, idx) =>
        calculateCardTerminalFee({
          grossAmountCents: data.grossAmountCents,
          cardKind: 'CREDIT',
          installments: idx + 1,
          debitFeeBps,
          credit1xFeeBps,
          creditInstallmentFeesBps: creditTable,
          anticipationFeeBps,
          passFeeToCustomer,
          settlementDaysDebit,
          settlementDaysCredit,
          transactionDateIso: today,
        }),
      ),
    ];

    return reply.status(200).send({simulation, matrix});
  });

  // 4. Cobranças Pix (BR Code Offline)
  app.post('/api/v1/payments/pix-charges', {preHandler: canManagePayments}, async (request, reply) => {
    const parsed = createPixChargeSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados de cobrança Pix inválidos.',
      });
    }
    const data = parsed.data;
    const [company, customer] = await Promise.all([
      prisma.company.findUnique({where: {id: 'zinc-loja-unica'}}),
      data.customerId ? prisma.customer.findUnique({where: {id: data.customerId}}) : null,
    ]);

    const rawPixKey = data.pixKey?.trim() || company?.pixKey?.trim() || '';
    if (!rawPixKey) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message:
          'Configure a Chave Pix da loja em Administração -> Empresa ou informe uma Chave Pix na cobrança.',
      });
    }
    const pixKeyType = data.pixKeyType || company?.pixKeyType || 'CNPJ';
    const normalizedKey = normalizePixKey(rawPixKey, pixKeyType);
    const merchantName = company?.pixReceiverName?.trim() || company?.tradeName || 'ZINC DECORACOES';
    const merchantCity = company?.pixCity?.trim() || company?.city?.trim() || 'SAO PAULO';

    const actor = request.authUser!;
    const created = await prisma.$transaction(async (tx) => {
      const code = await allocateNextSequenceCode(tx, 'PIX_COBRANCA', 'PIX-', 6);
      const txId = `ZINC${code.replace(/[^A-Z0-9]/gi, '').toUpperCase()}`.slice(0, 25);
      const brCodePayload = buildPixBrCodePayload({
        pixKey: normalizedKey,
        pixKeyType,
        merchantName,
        merchantCity,
        amountCents: data.amountCents,
        txId,
        description: data.description,
      });

      const expiresAt = new Date(Date.now() + data.expiresInMinutes * 60_000);

      return tx.pixCharge.create({
        data: {
          code,
          txId,
          status: 'PENDING',
          amountCents: data.amountCents,
          description: data.description,
          pixKeyType,
          pixKey: normalizedKey,
          merchantName,
          merchantCity,
          brCodePayload,
          terminalId: data.terminalId ?? null,
          accountId: data.accountId ?? null,
          customerId: customer?.id ?? null,
          customerName: data.customerName?.trim() || customer?.name || null,
          customerDocument: data.customerDocument?.trim() || customer?.document || null,
          posSaleId: data.posSaleId ?? null,
          expiresAt,
          createdByUserId: actor.userId,
          createdByName: actor.name,
        },
      });
    });

    await writeAuditLog(prisma, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'PIX_CHARGE_CREATED',
      entityType: 'PixCharge',
      entityId: created.id,
      summary: `Cobrança Pix ${created.code} gerada (${created.description}).`,
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(201).send({
      charge: {
        ...created,
        expiresAt: created.expiresAt?.toISOString() ?? null,
        createdAt: created.createdAt.toISOString(),
      },
    });
  });

  app.post('/api/v1/payments/pix-charges/:id/confirm', {preHandler: canManagePayments}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const parsed = confirmPixChargeSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados inválidos.',
      });
    }
    const data = parsed.data;
    const actor = request.authUser!;
    const settledDate = data.settledDate ?? todayIsoDateSP();

    const updated = await runSerializedWriteTx(prisma, async (tx) => {
      const existing = await tx.pixCharge.findUnique({where: {id}});
      if (!existing) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Cobrança Pix não encontrada.', statusCode: 404});
      }
      if (existing.status !== 'PENDING') {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Somente cobranças pendentes podem ser confirmadas.',
        });
      }

      const targetAccountId =
        data.accountId ||
        existing.accountId ||
        (await tx.financeAccount.findFirst({where: {active: true}, orderBy: {isDefault: 'desc'}}))?.id ||
        null;

      const paidAt = new Date();
      const claim = await tx.pixCharge.updateMany({
        where: {id, status: 'PENDING'},
        data: {
          status: 'PAID',
          paidAt,
          accountId: targetAccountId,
          confirmedByUserId: actor.userId,
          confirmedByName: actor.name,
        },
      });
      if (claim.count !== 1) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Esta cobrança Pix já foi processada por outra requisição.',
        });
      }

      let financeEntryId: string | null = existing.financeEntryId ?? null;

      if (data.registerInFinance && targetAccountId && !financeEntryId) {
        const revCategory = await tx.financeCategory.findFirst({
          where: {type: 'REVENUE', active: true},
          orderBy: {code: 'asc'},
        });
        const costCenter = await tx.financeCostCenter.findFirst({
          where: {active: true},
          orderBy: {code: 'asc'},
        });
        const finCode = await allocateNextSequenceCode(tx, 'FINANCEIRO', 'FIN-', 6);
        const createdEntry = await tx.financeEntry.create({
          data: {
            code: finCode,
            kind: 'RECEIVABLE',
            origin: 'MANUAL',
            originRefId: existing.id,
            description: `Recebimento Pix · ${existing.code} · ${existing.description}`,
            categoryId: revCategory?.id ?? null,
            costCenterId: costCenter?.id ?? null,
            customerId: existing.customerId ?? null,
            paymentMethod: 'PIX',
            totalCents: existing.amountCents,
            installmentCount: 1,
            recurrence: 'MONTHLY',
            issueDate: settledDate,
            firstDueDate: settledDate,
            notes: data.notes ?? null,
            createdByUserId: actor.userId,
            createdByName: actor.name,
          },
        });
        const inst = await tx.financeInstallment.create({
          data: {
            entryId: createdEntry.id,
            installmentNumber: 1,
            totalInstallments: 1,
            dueDate: settledDate,
            amountCents: existing.amountCents,
            paidCents: existing.amountCents,
            status: 'PAID',
            settledAt: paidAt,
          },
        });
        const settlement = await tx.financeSettlement.create({
          data: {
            installmentId: inst.id,
            accountId: targetAccountId,
            paymentMethod: 'PIX',
            settledDate,
            principalCents: existing.amountCents,
            totalCents: existing.amountCents,
            notes: `Confirmação Pix ${existing.code} (${existing.txId})`,
            actorUserId: actor.userId,
            actorName: actor.name,
          },
        });
        await tx.financeCashMovement.create({
          data: {
            accountId: targetAccountId,
            movementType: 'INFLOW',
            direction: 'IN',
            amountCents: existing.amountCents,
            movementDate: settledDate,
            description: `Pix ${existing.code} · ${existing.description}`,
            paymentMethod: 'PIX',
            categoryId: revCategory?.id ?? null,
            costCenterId: costCenter?.id ?? null,
            settlementId: settlement.id,
            actorUserId: actor.userId,
            actorName: actor.name,
          },
        });
        await tx.financeAccount.update({
          where: {id: targetAccountId},
          data: {balanceCents: {increment: existing.amountCents}},
        });
        financeEntryId = createdEntry.id;

        await tx.pixCharge.update({
          where: {id},
          data: {financeEntryId},
        });
      }

      return tx.pixCharge.findUniqueOrThrow({where: {id}});
    });

    await writeAuditLog(prisma, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'PIX_CHARGE_CONFIRMED',
      entityType: 'PixCharge',
      entityId: updated.id,
      summary: `Recebimento Pix ${updated.code} confirmado manualmente.`,
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(200).send({
      charge: {
        ...updated,
        paidAt: updated.paidAt?.toISOString() ?? null,
        expiresAt: updated.expiresAt?.toISOString() ?? null,
        createdAt: updated.createdAt.toISOString(),
      },
    });
  });

  app.post('/api/v1/payments/pix-charges/:id/cancel', {preHandler: canManagePayments}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const parsed = cancelReasonSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Informe o motivo do cancelamento.',
      });
    }
    const actor = request.authUser!;
    const updated = await prisma.$transaction(async (tx) => {
      const claim = await tx.pixCharge.updateMany({
        where: {id, status: 'PENDING'},
        data: {
          status: 'CANCELLED',
          cancelledAt: new Date(),
          cancellationReason: parsed.data.reason,
        },
      });
      if (claim.count !== 1) {
        const existing = await tx.pixCharge.findUnique({where: {id}});
        if (!existing) {
          throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Cobrança Pix não encontrada.', statusCode: 404});
        }
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Apenas cobranças pendentes podem ser canceladas.',
        });
      }
      return tx.pixCharge.findUniqueOrThrow({where: {id}});
    });
    await writeAuditLog(prisma, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'PIX_CHARGE_CANCELLED',
      entityType: 'PixCharge',
      entityId: updated.id,
      summary: `Cobrança Pix ${updated.code} cancelada: ${parsed.data.reason}`,
      ipAddress: request.ip,
      requestId: request.id,
    });
    return reply.status(200).send({charge: updated});
  });

  app.get('/api/v1/payments/pix-charges/:id/receipt.pdf', {preHandler: canManagePayments}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const [charge, company] = await Promise.all([
      prisma.pixCharge.findUnique({where: {id}}),
      prisma.company.findUnique({where: {id: 'zinc-loja-unica'}}),
    ]);
    if (!charge) {
      throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Cobrança Pix não encontrada.', statusCode: 404});
    }
    const pdfBytes = generatePixChargeReceiptPdfBytes({
      companyName: company?.tradeName ?? 'ZiNC Decorações & Festas',
      companyLegalName: company?.legalName ?? null,
      companyCnpj: company?.cnpj ?? null,
      companyPhone: company?.phone ?? null,
      companyAddress: formatCompanyAddress(company),
      chargeCode: charge.code,
      txId: charge.txId,
      status: charge.status as PixChargeStatus,
      amountCents: charge.amountCents,
      pixKey: charge.pixKey,
      pixKeyType: charge.pixKeyType,
      description: charge.description,
      brCode: charge.brCodePayload,
      customerName: charge.customerName,
      customerDocument: charge.customerDocument,
      createdAtLabel: formatDateTimeBR(charge.createdAt),
      expiresAtLabel: charge.expiresAt ? formatDateTimeBR(charge.expiresAt) : null,
      paidAtLabel: charge.paidAt ? formatDateTimeBR(charge.paidAt) : null,
    });
    return reply
      .header('Content-Type', 'application/pdf')
      .header(
        'Content-Disposition',
        `attachment; filename="${sanitizeFilenameForHeader(charge.code, 'pix')}-pix.pdf"`,
      )
      .send(Buffer.from(pdfBytes));
  });

  // 5. Conciliação de Transações de Cartão / Lançamento de Despesa de Taxas (Cat. 2.08)
  app.post('/api/v1/payments/card-transactions/reconcile', {preHandler: canManagePayments}, async (request, reply) => {
    const parsed = reconcileCardsSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados de conciliação inválidos.',
      });
    }
    const data = parsed.data;
    const actor = request.authUser!;
    const settlementDate = data.settlementDate ?? todayIsoDateSP();
    const uniqueIds = Array.from(new Set(data.ids));

    const result = await runSerializedWriteTx(prisma, async (tx) => {
      const logs = await tx.cardTransactionFeeLog.findMany({
        where: {id: {in: uniqueIds}, reconciliationStatus: 'PENDING'},
      });
      if (logs.length === 0 || logs.length !== uniqueIds.length) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message:
            'Uma ou mais transações selecionadas já foram conciliadas ou não estão pendentes.',
        });
      }

      const reconciledAt = new Date();
      const claim = await tx.cardTransactionFeeLog.updateMany({
        where: {id: {in: uniqueIds}, reconciliationStatus: 'PENDING'},
        data: {
          reconciliationStatus: 'RECONCILED',
          reconciledAt,
          reconciledByName: actor.name,
        },
      });
      if (claim.count !== uniqueIds.length) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Concorrência detectada: transações já conciliadas por outro operador.',
        });
      }

      const totalFeeCents = logs.reduce((s, l) => s + l.feeCents, 0);
      const totalGrossCents = logs.reduce((s, l) => s + l.grossAmountCents, 0);

      const targetAccountId =
        data.accountId ||
        (await tx.financeAccount.findFirst({where: {active: true}, orderBy: {isDefault: 'desc'}}))?.id ||
        null;

      let expenseEntryId: string | null = null;
      let expenseEntryCode: string | null = null;

      if (data.launchFeeExpenseInFinance && totalFeeCents > 0 && targetAccountId) {
        const feeCategory =
          (await tx.financeCategory.findFirst({where: {code: '2.08'}})) ??
          (await tx.financeCategory.findFirst({where: {type: 'EXPENSE', active: true}}));
        const costCenter = await tx.financeCostCenter.findFirst({
          where: {active: true},
          orderBy: {code: 'asc'},
        });
        const finCode = await allocateNextSequenceCode(tx, 'FINANCEIRO', 'FIN-', 6);
        const now = new Date();
        const createdExpense = await tx.financeEntry.create({
          data: {
            code: finCode,
            kind: 'PAYABLE',
            origin: 'DESPESA_AVULSA',
            description: `Taxas de maquininha (${logs.length} transação(ões) conciliadas)`,
            categoryId: feeCategory?.id ?? null,
            costCenterId: costCenter?.id ?? null,
            paymentMethod: 'OUTRA',
            totalCents: totalFeeCents,
            installmentCount: 1,
            recurrence: 'MONTHLY',
            issueDate: settlementDate,
            firstDueDate: settlementDate,
            notes: `Conciliação de cartões (${logs.length} itens · Bruto ${(totalGrossCents / 100).toFixed(2)})`,
            createdByUserId: actor.userId,
            createdByName: actor.name,
          },
        });
        const inst = await tx.financeInstallment.create({
          data: {
            entryId: createdExpense.id,
            installmentNumber: 1,
            totalInstallments: 1,
            dueDate: settlementDate,
            amountCents: totalFeeCents,
            paidCents: totalFeeCents,
            status: 'PAID',
            settledAt: now,
          },
        });
        const settlement = await tx.financeSettlement.create({
          data: {
            installmentId: inst.id,
            accountId: targetAccountId,
            paymentMethod: 'OUTRA',
            settledDate: settlementDate,
            principalCents: totalFeeCents,
            totalCents: totalFeeCents,
            notes: `Lançamento automático de taxas MDR (${finCode})`,
            actorUserId: actor.userId,
            actorName: actor.name,
          },
        });
        await tx.financeCashMovement.create({
          data: {
            accountId: targetAccountId,
            movementType: 'OUTFLOW',
            direction: 'OUT',
            amountCents: totalFeeCents,
            movementDate: settlementDate,
            description: `Taxas maquininha (${logs.length} transações)`,
            paymentMethod: 'OUTRA',
            categoryId: feeCategory?.id ?? null,
            costCenterId: costCenter?.id ?? null,
            settlementId: settlement.id,
            actorUserId: actor.userId,
            actorName: actor.name,
          },
        });
        await tx.financeAccount.update({
          where: {id: targetAccountId},
          data: {balanceCents: {decrement: totalFeeCents}},
        });
        expenseEntryId = createdExpense.id;
        expenseEntryCode = createdExpense.code;

        await tx.cardTransactionFeeLog.updateMany({
          where: {id: {in: uniqueIds}},
          data: {expenseFinanceEntryId: expenseEntryId},
        });
      }

      return {
        reconciledCount: logs.length,
        totalGrossCents,
        totalFeeCents,
        expenseEntryId,
        expenseEntryCode,
      };
    });

    await writeAuditLog(prisma, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'CARD_TRANSACTIONS_RECONCILED',
      entityType: 'CardTransactionFeeLog',
      summary: `${result.reconciledCount} transação(ões) de cartão conciliadas.${result.expenseEntryCode ? ` Despesa ${result.expenseEntryCode} lançada.` : ''}`,
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(200).send(result);
  });

  // 6. Configuração Fiscal (NFC-e / NF-e / NFS-e)
  app.put('/api/v1/fiscal/config', {preHandler: canManagePayments}, async (request, reply) => {
    const parsed = updateFiscalConfigSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Parâmetros fiscais inválidos.',
      });
    }
    const data = parsed.data;
    const actor = request.authUser!;

    const existing = await prisma.fiscalConfig.upsert({
      where: {id: 'zinc-fiscal-unica'},
      update: {},
      create: {id: 'zinc-fiscal-unica'},
    });

    let cscTokenEncrypted = existing.cscTokenEncrypted;
    let cscTokenLast4 = existing.cscTokenLast4;
    if (data.clearCscToken) {
      cscTokenEncrypted = null;
      cscTokenLast4 = null;
    } else if (data.cscToken && data.cscToken.trim().length > 0) {
      const clean = data.cscToken.trim();
      cscTokenEncrypted = encryptIntegrationSecret(clean, paths.rootDir);
      cscTokenLast4 = clean.length >= 4 ? clean.slice(-4) : '****';
    }

    const updated = await prisma.fiscalConfig.update({
      where: {id: 'zinc-fiscal-unica'},
      data: {
        environment: data.environment,
        defaultModel: data.defaultModel,
        nfceSeries: data.nfceSeries,
        nfceNextNumber: data.nfceNextNumber,
        nfeSeries: data.nfeSeries,
        nfeNextNumber: data.nfeNextNumber,
        nfseSeries: data.nfseSeries,
        nfseNextNumber: data.nfseNextNumber,
        cscId: data.cscId ?? null,
        cscTokenEncrypted,
        cscTokenLast4,
        certificateSubject: data.certificateSubject ?? null,
        certificateExpiresAt: data.certificateExpiresAt ?? null,
        certificateStatus: data.certificateStatus ?? existing.certificateStatus,
        defaultCfopSale: data.defaultCfopSale,
        defaultNcm: data.defaultNcm,
        defaultCsosn: data.defaultCsosn,
        defaultServiceCode: data.defaultServiceCode,
        natureOfOperation: data.natureOfOperation,
        autoOfferOnPos: data.autoOfferOnPos,
        updatedByUserId: actor.userId,
        updatedByName: actor.name,
      },
    });

    await writeAuditLog(prisma, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'FISCAL_CONFIG_UPDATED',
      entityType: 'FiscalConfig',
      entityId: updated.id,
      summary: `Parâmetros fiscais atualizados (${updated.environment}, padrão ${updated.defaultModel}).`,
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(200).send({fiscalConfig: serializeFiscalConfig(updated)});
  });

  // 7. Emissão de Documento Fiscal (a partir do PDV ou avulsa)
  app.post('/api/v1/fiscal/documents', {preHandler: canIssueFiscalFromPos}, async (request, reply) => {
    const parsed = issueFiscalDocumentSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados de emissão fiscal inválidos.',
      });
    }
    const data = parsed.data;
    const actor = request.authUser!;

    if (!data.posSaleId && !actor.isOwner && !actor.permissionSet.has('payments:manage')) {
      throw new AppError({
        code: ErrorCode.FORBIDDEN,
        statusCode: 403,
        message: 'Emissão fiscal avulsa exige permissão payments:manage.',
      });
    }

    const [company, config] = await Promise.all([
      prisma.company.findUnique({where: {id: 'zinc-loja-unica'}}),
      prisma.fiscalConfig.upsert({
        where: {id: 'zinc-fiscal-unica'},
        update: {},
        create: {id: 'zinc-fiscal-unica'},
      }),
    ]);

    const model: FiscalDocumentModel =
      data.model ?? (config.defaultModel as FiscalDocumentModel) ?? 'NFCE';

    let items: FiscalDocumentLineItem[] = [];
    let customerId = data.customerId ?? null;
    let customerName = data.customerName?.trim() || null;
    let customerDocument = data.customerDocument?.trim() || null;
    let paymentSummaryLabel = data.paymentSummaryLabel?.trim() || 'DINHEIRO';
    let globalDiscountCents = data.globalDiscountCents;

    if (data.posSaleId) {
      const sale = await prisma.posSale.findUnique({
        where: {id: data.posSaleId},
        include: {
          items: {orderBy: {sortOrder: 'asc'}},
          payments: true,
        },
      });
      if (!sale) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Venda PDV informada não encontrada.',
          statusCode: 404,
        });
      }
      if (sale.status === 'CANCELLED') {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Não é possível emitir documento fiscal para venda cancelada.',
        });
      }
      customerId = customerId ?? sale.customerId;
      customerName = customerName ?? sale.customerName;
      customerDocument = customerDocument ?? sale.customerDocument;
      if (sale.payments.length > 0) {
        paymentSummaryLabel = sale.payments.map((p) => p.paymentMethod).join(' + ');
      }
      const productIds = sale.items.map((i) => i.productId).filter(Boolean) as string[];
      const products =
        productIds.length > 0
          ? await prisma.product.findMany({
              where: {id: {in: productIds}},
              select: {id: true, ncm: true, cfop: true, unit: true},
            })
          : [];
      const productMap = new Map(products.map((p) => [p.id, p]));

      items = sale.items.map((i) => {
        const prod = i.productId ? productMap.get(i.productId) : undefined;
        return {
          code: i.code,
          name: i.name,
          ncm: prod?.ncm || config.defaultNcm,
          cfop: prod?.cfop || config.defaultCfopSale,
          csosn: config.defaultCsosn,
          unit: prod?.unit?.slice(0, 4) || 'UN',
          quantity: i.quantity,
          unitPriceCents: i.unitPriceCents,
          discountCents: i.discountCents,
          totalCents: i.totalCents,
        };
      });
      // Desconto global já deduzido apenas se não embutido nos itens
      const itemsSum = sale.items.reduce((s, i) => s + i.totalCents, 0);
      if (sale.totalCents < itemsSum) {
        globalDiscountCents = itemsSum - sale.totalCents;
      }
    } else if (data.items && data.items.length > 0) {
      items = data.items.map((i) => ({
        code: i.code,
        name: i.name,
        ncm: i.ncm || config.defaultNcm,
        cfop: i.cfop || config.defaultCfopSale,
        csosn: i.csosn || config.defaultCsosn,
        unit: i.unit,
        quantity: i.quantity,
        unitPriceCents: i.unitPriceCents,
        discountCents: i.discountCents,
        totalCents: Math.max(0, i.quantity * i.unitPriceCents - i.discountCents),
      }));
    }

    if (items.length === 0) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Informe ao menos um item ou vincule uma venda do PDV para emitir o documento.',
      });
    }

    const totals = calculateFiscalDocumentTotals(items, model, globalDiscountCents);
    const natureOfOperation = data.natureOfOperation?.trim() || config.natureOfOperation;
    const environment = config.environment as FiscalEnvironment;

    const created = await runSerializedWriteTx(prisma, async (tx) => {
      if (data.posSaleId) {
        const existingActive = await tx.fiscalDocument.findFirst({
          where: {posSaleId: data.posSaleId, status: {not: 'CANCELLED'}},
          select: {id: true, code: true},
        });
        if (existingActive) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: `Já existe documento fiscal ativo (${existingActive.code}) emitido para esta venda do PDV.`,
          });
        }
      }

      const updatedCfg = await tx.fiscalConfig.update({
        where: {id: 'zinc-fiscal-unica'},
        data:
          model === 'NFCE'
            ? {nfceNextNumber: {increment: 1}}
            : model === 'NFE'
              ? {nfeNextNumber: {increment: 1}}
              : {nfseNextNumber: {increment: 1}},
      });

      const series =
        model === 'NFCE'
          ? updatedCfg.nfceSeries
          : model === 'NFE'
            ? updatedCfg.nfeSeries
            : updatedCfg.nfseSeries;
      const documentNumber =
        model === 'NFCE'
          ? updatedCfg.nfceNextNumber - 1
          : model === 'NFE'
            ? updatedCfg.nfeNextNumber - 1
            : updatedCfg.nfseNextNumber - 1;

      const code = await allocateNextSequenceCode(tx, 'DOC_FISCAL', 'NFD-', 6);
      const now = new Date();
      const accessKey = buildDeterministicFiscalAccessKey({
        uf: company?.state ?? 'SP',
        cnpj: company?.cnpj ?? null,
        model,
        series,
        documentNumber,
        emissionType: environment === 'PRODUCTION' && config.certificateStatus === 'VALID' ? 1 : 9,
      });

      const protocolNumber = `${environment === 'PRODUCTION' ? '135' : '999'}${String(documentNumber).padStart(9, '0')}`;
      const qrConsultUrl = `https://www.nfce.fazenda.sp.gov.br/qrcode?p=${accessKey}|2|${environment === 'PRODUCTION' ? 1 : 2}|1`;

      const xmlContent = buildFiscalXmlPreview({
        model,
        environment,
        accessKey,
        series,
        documentNumber,
        issuedAtIso: now.toISOString(),
        issuerName: company?.tradeName ?? 'ZiNC Decorações & Festas',
        issuerLegalName: company?.legalName ?? null,
        issuerCnpj: company?.cnpj ?? null,
        issuerStateRegistration: company?.stateRegistration ?? null,
        issuerUf: company?.state ?? 'SP',
        customerName,
        customerDocument,
        items,
        totalCents: totals.totalCents,
        discountCents: totals.discountCents,
        paymentSummaryLabel,
        natureOfOperation,
      });

      return tx.fiscalDocument.create({
        data: {
          code,
          model,
          environment,
          status:
            environment === 'PRODUCTION' && config.certificateStatus === 'VALID'
              ? 'AUTHORIZED'
              : 'ISSUED_OFFLINE',
          series,
          documentNumber,
          accessKey,
          protocolNumber,
          natureOfOperation,
          posSaleId: data.posSaleId ?? null,
          customerId,
          customerName: customerName || 'CONSUMIDOR FINAL',
          customerDocument,
          itemsJson: JSON.stringify(items),
          subtotalCents: totals.subtotalCents,
          discountCents: totals.discountCents,
          totalCents: totals.totalCents,
          estimatedFederalTaxCents: totals.estimatedFederalTaxCents,
          estimatedStateTaxCents: totals.estimatedStateTaxCents,
          estimatedMunicipalTaxCents: totals.estimatedMunicipalTaxCents,
          estimatedTotalTaxCents: totals.estimatedTotalTaxCents,
          paymentSummaryLabel,
          xmlContent,
          qrConsultUrl,
          issuedAt: now,
          createdByUserId: actor.userId,
          createdByName: actor.name,
        },
      });
    });

    await writeAuditLog(prisma, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'FISCAL_DOCUMENT_ISSUED',
      entityType: 'FiscalDocument',
      entityId: created.id,
      summary: `${FISCAL_MODEL_LABELS[model]} Nº ${created.documentNumber} (${created.code}) emitida — Chave ${created.accessKey}.`,
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(201).send({
      document: {
        ...created,
        items,
        issuedAt: created.issuedAt.toISOString(),
      },
    });
  });

  app.post('/api/v1/fiscal/documents/:id/cancel', {preHandler: canManagePayments}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const parsed = cancelReasonSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Informe a justificativa do cancelamento.',
      });
    }

    const actor = request.authUser!;
    const updated = await prisma.$transaction(async (tx) => {
      const claim = await tx.fiscalDocument.updateMany({
        where: {id, status: {not: 'CANCELLED'}},
        data: {
          status: 'CANCELLED',
          cancelledAt: new Date(),
          cancellationReason: parsed.data.reason,
          cancelledByUserId: actor.userId,
          cancelledByName: actor.name,
        },
      });
      if (claim.count !== 1) {
        const existing = await tx.fiscalDocument.findUnique({where: {id}});
        if (!existing) {
          throw new AppError({
            code: ErrorCode.NOT_FOUND,
            message: 'Documento fiscal não encontrado.',
            statusCode: 404,
          });
        }
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Este documento já foi cancelado.',
        });
      }
      return tx.fiscalDocument.findUniqueOrThrow({where: {id}});
    });

    await writeAuditLog(prisma, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'FISCAL_DOCUMENT_CANCELLED',
      entityType: 'FiscalDocument',
      entityId: updated.id,
      summary: `Documento fiscal ${updated.code} cancelado: ${parsed.data.reason}`,
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(200).send({document: updated});
  });

  app.get('/api/v1/fiscal/documents/:id/danfe.pdf', {preHandler: canIssueFiscalFromPos}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const [doc, company] = await Promise.all([
      prisma.fiscalDocument.findUnique({where: {id}}),
      prisma.company.findUnique({where: {id: 'zinc-loja-unica'}}),
    ]);
    if (!doc) {
      throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Documento fiscal não encontrado.', statusCode: 404});
    }
    let items: FiscalDocumentLineItem[];
    try {
      items = JSON.parse(doc.itemsJson) as FiscalDocumentLineItem[];
    } catch {
      items = [];
    }

    const pdfBytes = generateFiscalDanfeAuxPdfBytes({
      companyName: company?.tradeName ?? 'ZiNC Decorações & Festas',
      companyLegalName: company?.legalName ?? null,
      companyCnpj: company?.cnpj ?? null,
      companyStateRegistration: company?.stateRegistration ?? null,
      companyPhone: company?.phone ?? null,
      companyAddress: formatCompanyAddress(company),
      documentCode: doc.code,
      model: doc.model as FiscalDocumentModel,
      environment: doc.environment as FiscalEnvironment,
      status: doc.status as FiscalDocumentStatus,
      series: doc.series,
      documentNumber: doc.documentNumber,
      accessKey: doc.accessKey,
      protocolNumber: doc.protocolNumber,
      natureOfOperation: doc.natureOfOperation,
      issuedAtLabel: formatDateTimeBR(doc.issuedAt),
      customerName: doc.customerName,
      customerDocument: doc.customerDocument,
      items,
      subtotalCents: doc.subtotalCents,
      discountCents: doc.discountCents,
      totalCents: doc.totalCents,
      estimatedFederalTaxCents: doc.estimatedFederalTaxCents,
      estimatedStateTaxCents: doc.estimatedStateTaxCents,
      estimatedMunicipalTaxCents: doc.estimatedMunicipalTaxCents,
      estimatedTotalTaxCents: doc.estimatedTotalTaxCents,
      paymentSummaryLabel: doc.paymentSummaryLabel,
      qrConsultUrl: doc.qrConsultUrl,
      cancellationReason: doc.cancellationReason,
    });

    return reply
      .header('Content-Type', 'application/pdf')
      .header(
        'Content-Disposition',
        `attachment; filename="${sanitizeFilenameForHeader(doc.code, 'danfe')}-danfe.pdf"`,
      )
      .send(Buffer.from(pdfBytes));
  });
}
