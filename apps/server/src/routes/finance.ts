import type {PrismaClient} from '@prisma/client';
import type {FastifyInstance} from 'fastify';
import {randomUUID} from 'node:crypto';
import {
  AppError,
  calculateLateChargesCents,
  ErrorCode,
  FINANCE_ENTRY_KIND_LABELS,
  FINANCE_ORIGIN_LABELS,
  FINANCE_PAYMENT_METHOD_LABELS,
  generateCsvText,
  generateInstallmentSchedule,
  parseBRLToCents,
  parseCsvText,
  parseIsoDateParts,
  parseXlsxBytes,
  resolveEffectiveInstallmentStatus,
  SYSTEM_CONSTANTS,
  todayIsoDateSP,
  type FinanceAccountType,
  type FinanceCategoryType,
  type FinanceEntryKind,
  type FinanceEntryOrigin,
  type FinancePaymentMethod,
} from '@zinc/shared';
import {z} from 'zod';
import {writeAuditLog} from '../security/audit.js';
import {runSerializedWriteTx} from '../security/tx-lock.js';
import {allocateNextSequenceCode, requireAnyPermission} from './catalog-helpers.js';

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

const accountTypeSchema = z.enum(['BANK', 'POS_DRAWER', 'WALLET', 'SAFE']);
const categoryTypeSchema = z.enum(['REVENUE', 'EXPENSE']);
const entryKindSchema = z.enum(['RECEIVABLE', 'PAYABLE']);
const entryOriginSchema = z.enum([
  'MANUAL',
  'DESPESA_AVULSA',
  'SALDO_INICIAL',
  'VENDA_PDV',
  'LOCACAO',
  'ENCOMENDA',
  'COMPRA',
]);
const recurrenceSchema = z.enum(['MONTHLY', 'BIWEEKLY', 'WEEKLY']);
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

const createCostCenterSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[A-Z0-9_]+$/, 'Use apenas letras maiúsculas, números e sublinhado.')
    .optional(),
  name: z.string().trim().min(2, 'Informe o nome do centro de custo.').max(80),
  description: z.string().trim().max(240).optional().nullable(),
});

const updateCostCenterSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  description: z.string().trim().max(240).optional().nullable(),
  active: z.boolean().optional(),
});

const createCategorySchema = z.object({
  code: z.string().trim().min(2, 'Informe o código contábil (ex.: 2.10).').max(20),
  name: z.string().trim().min(2, 'Informe o nome da categoria.').max(100),
  type: categoryTypeSchema,
  description: z.string().trim().max(240).optional().nullable(),
});

const updateCategorySchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  type: categoryTypeSchema.optional(),
  description: z.string().trim().max(240).optional().nullable(),
  active: z.boolean().optional(),
});

const createAccountSchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome da conta ou gaveta.').max(90),
  accountType: accountTypeSchema.default('BANK'),
  bankName: z.string().trim().max(80).optional().nullable(),
  agency: z.string().trim().max(24).optional().nullable(),
  accountNumber: z.string().trim().max(40).optional().nullable(),
  pixKey: z.string().trim().max(120).optional().nullable(),
  initialBalanceCents: z.number().int().min(-1_000_000_000).max(1_000_000_000).default(0),
  openingBalanceDate: isoDateSchema.optional().nullable(),
  notes: z.string().trim().max(300).optional().nullable(),
  isDefault: z.boolean().default(false),
});

const updateAccountSchema = z.object({
  name: z.string().trim().min(2).max(90).optional(),
  accountType: accountTypeSchema.optional(),
  bankName: z.string().trim().max(80).optional().nullable(),
  agency: z.string().trim().max(24).optional().nullable(),
  accountNumber: z.string().trim().max(40).optional().nullable(),
  pixKey: z.string().trim().max(120).optional().nullable(),
  notes: z.string().trim().max(300).optional().nullable(),
  isDefault: z.boolean().optional(),
  active: z.boolean().optional(),
});

const createTransferSchema = z.object({
  fromAccountId: z.string().trim().min(1, 'Selecione a conta de origem.'),
  toAccountId: z.string().trim().min(1, 'Selecione a conta de destino.'),
  amountCents: z
    .number()
    .int()
    .positive('Informe um valor positivo para transferência.')
    .max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS),
  movementDate: isoDateSchema.optional(),
  description: z.string().trim().max(200).optional().nullable(),
});

const createEntrySchema = z.object({
  kind: entryKindSchema,
  origin: entryOriginSchema.default('MANUAL'),
  description: z.string().trim().min(2, 'Informe uma descrição para o lançamento.').max(180),
  categoryId: z.string().trim().optional().nullable(),
  costCenterId: z.string().trim().optional().nullable(),
  customerId: z.string().trim().optional().nullable(),
  supplierId: z.string().trim().optional().nullable(),
  paymentMethod: paymentMethodSchema.default('PIX'),
  totalCents: z
    .number()
    .int()
    .positive('O valor total deve ser maior que zero.')
    .max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS),
  installmentCount: z.number().int().min(1).max(60).default(1),
  recurrence: recurrenceSchema.default('MONTHLY'),
  issueDate: isoDateSchema.optional(),
  firstDueDate: isoDateSchema,
  lateFeeBps: z.number().int().min(0).max(2000).default(200),
  interestRateBpsMonthly: z.number().int().min(0).max(3000).default(100),
  notes: z.string().trim().max(600).optional().nullable(),
  settleImmediately: z
    .object({
      accountId: z.string().trim().min(1),
      paymentMethod: paymentMethodSchema.optional(),
      settledDate: isoDateSchema.optional(),
      notes: z.string().trim().max(240).optional().nullable(),
    })
    .optional()
    .nullable(),
});

const settleInstallmentSchema = z.object({
  accountId: z.string().trim().min(1, 'Selecione a conta ou caixa para movimentação.'),
  paymentMethod: paymentMethodSchema,
  settledDate: isoDateSchema.optional(),
  principalCents: z.number().int().positive().max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS).optional(),
  interestCents: z.number().int().min(0).max(1_000_000_000).optional(),
  lateFeeCents: z.number().int().min(0).max(1_000_000_000).optional(),
  discountCents: z.number().int().min(0).max(1_000_000_000).default(0),
  autoCalculateCharges: z.boolean().default(true),
  notes: z.string().trim().max(400).optional().nullable(),
});

const reverseSettlementSchema = z.object({
  reason: z.string().trim().min(3, 'Informe o motivo do estorno.').max(300),
});

const openingBalancesSchema = z.object({
  openingBalanceDate: isoDateSchema,
  accounts: z
    .array(
      z.object({
        accountId: z.string().trim().optional().nullable(),
        name: z.string().trim().min(2).max(90).optional(),
        accountType: accountTypeSchema.default('BANK'),
        bankName: z.string().trim().max(80).optional().nullable(),
        pixKey: z.string().trim().max(120).optional().nullable(),
        initialBalanceCents: z.number().int().min(-1_000_000_000).max(1_000_000_000),
        isDefault: z.boolean().optional(),
      }),
    )
    .max(500)
    .default([]),
  openEntries: z
    .array(
      z.object({
        kind: entryKindSchema,
        description: z.string().trim().min(2).max(180),
        dueDate: isoDateSchema,
        amountCents: z.number().int().positive().max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS),
        categoryId: z.string().trim().optional().nullable(),
        costCenterId: z.string().trim().optional().nullable(),
        customerId: z.string().trim().optional().nullable(),
        supplierId: z.string().trim().optional().nullable(),
        paymentMethod: paymentMethodSchema.default('BOLETO'),
        notes: z.string().trim().max(400).optional().nullable(),
      }),
    )
    .max(500)
    .default([]),
});

const importOpeningInstallmentsSchema = z.object({
  defaultKind: entryKindSchema.default('RECEIVABLE'),
  rawText: z.string().max(SYSTEM_CONSTANTS.MAX_IMPORT_BYTES).optional(),
  fileBase64: z.string().max(SYSTEM_CONSTANTS.MAX_UPLOAD_BASE64_LENGTH).optional(),
  fileName: z.string().max(180).optional(),
});

function normalizeHeaderKey(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function normalizeImportedIsoDate(raw: string, fallback: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    parseIsoDateParts(trimmed);
    return trimmed;
  }
  const brMatch = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (brMatch) {
    const candidate = `${brMatch[3]}-${brMatch[2]}-${brMatch[1]}`;
    parseIsoDateParts(candidate);
    return candidate;
  }
  throw new Error(`Data inválida na planilha: "${raw}". Use DD/MM/AAAA ou AAAA-MM-DD.`);
}

const MONTH_ABBR_PT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const WEEKDAY_ABBR_PT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

function buildPeriodWindow(period: 'weekly' | 'monthly' | 'annual', referenceIso: string) {
  const {year, month, day} = parseIsoDateParts(referenceIso);
  const pad2 = (n: number) => String(n).padStart(2, '0');

  if (period === 'weekly') {
    const refUtc = new Date(Date.UTC(year, month - 1, day));
    const dow = refUtc.getUTCDay(); // 0=Dom..6=Sáb
    const diffToMonday = dow === 0 ? -6 : 1 - dow;
    const startUtc = new Date(Date.UTC(year, month - 1, day + diffToMonday));
    const endUtc = new Date(Date.UTC(startUtc.getUTCFullYear(), startUtc.getUTCMonth(), startUtc.getUTCDate() + 6));
    const buckets: Array<{key: string; label: string; start: string; end: string}> = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(Date.UTC(startUtc.getUTCFullYear(), startUtc.getUTCMonth(), startUtc.getUTCDate() + i));
      const iso = `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
      buckets.push({
        key: iso,
        label: `${WEEKDAY_ABBR_PT[d.getUTCDay()] ?? ''} ${pad2(d.getUTCDate())}/${pad2(d.getUTCMonth() + 1)}`,
        start: iso,
        end: iso,
      });
    }
    const rangeStart = `${startUtc.getUTCFullYear()}-${pad2(startUtc.getUTCMonth() + 1)}-${pad2(startUtc.getUTCDate())}`;
    const rangeEnd = `${endUtc.getUTCFullYear()}-${pad2(endUtc.getUTCMonth() + 1)}-${pad2(endUtc.getUTCDate())}`;
    return {rangeStart, rangeEnd, buckets};
  }

  if (period === 'annual') {
    const rangeStart = `${year}-01-01`;
    const rangeEnd = `${year}-12-31`;
    const buckets = Array.from({length: 12}, (_, idx) => {
      const m = idx + 1;
      const lastDay = new Date(Date.UTC(year, m, 0)).getUTCDate();
      return {
        key: `${year}-${pad2(m)}`,
        label: MONTH_ABBR_PT[idx] ?? String(m),
        start: `${year}-${pad2(m)}-01`,
        end: `${year}-${pad2(m)}-${pad2(lastDay)}`,
      };
    });
    return {rangeStart, rangeEnd, buckets};
  }

  // monthly: semanas dentro do mês da referenceDate
  const lastDayOfMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const rangeStart = `${year}-${pad2(month)}-01`;
  const rangeEnd = `${year}-${pad2(month)}-${pad2(lastDayOfMonth)}`;
  const weekRanges: Array<[number, number]> = [
    [1, Math.min(7, lastDayOfMonth)],
    [8, Math.min(14, lastDayOfMonth)],
    [15, Math.min(21, lastDayOfMonth)],
    [22, Math.min(28, lastDayOfMonth)],
  ];
  if (lastDayOfMonth > 28) {
    weekRanges.push([29, lastDayOfMonth]);
  }
  const buckets = weekRanges.map(([sDay, eDay], idx) => ({
    key: `W${idx + 1}`,
    label: `Sem ${idx + 1} (${pad2(sDay)}-${pad2(eDay)})`,
    start: `${year}-${pad2(month)}-${pad2(sDay)}`,
    end: `${year}-${pad2(month)}-${pad2(eDay)}`,
  }));
  return {rangeStart, rangeEnd, buckets};
}

export function registerFinanceRoutes(app: FastifyInstance, prisma: PrismaClient): void {
  const canView = requireAnyPermission(prisma, ['finance:view', 'finance:reports']);
  const canSettle = requireAnyPermission(prisma, ['finance:settle']);

  // 1. Metadados gerais do financeiro (centros de custo, plano de contas, contas e data de implantação)
  app.get('/api/v1/finance/metadata', {preHandler: canView}, async (_request, reply) => {
    const [costCenters, categories, accounts, openingSetting, customers, suppliers] = await Promise.all([
      prisma.financeCostCenter.findMany({orderBy: {name: 'asc'}}),
      prisma.financeCategory.findMany({orderBy: {code: 'asc'}}),
      prisma.financeAccount.findMany({orderBy: [{isDefault: 'desc'}, {name: 'asc'}]}),
      prisma.setting.findUnique({where: {key: 'finance.openingBalanceDate'}}),
      prisma.customer.findMany({
        where: {active: true},
        select: {id: true, name: true, document: true, status: true},
        orderBy: {name: 'asc'},
        take: 300,
      }),
      prisma.supplier.findMany({
        where: {active: true},
        select: {id: true, name: true, document: true},
        orderBy: {name: 'asc'},
        take: 300,
      }),
    ]);

    return reply.status(200).send({
      costCenters,
      categories,
      accounts,
      openingBalanceDate: openingSetting?.value ?? null,
      customers,
      suppliers,
    });
  });

  // 2. Centros de Custo e Plano de Contas
  app.post('/api/v1/finance/cost-centers', {preHandler: canSettle}, async (request, reply) => {
    const parsed = createCostCenterSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados de centro de custo inválidos.',
      });
    }

    const data = parsed.data;
    const generatedCode =
      data.code ||
      data.name
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 28);

    const existing = await prisma.financeCostCenter.findUnique({where: {code: generatedCode}});
    if (existing) {
      throw new AppError({
        code: ErrorCode.CONFLICT,
        message: 'Já existe um centro de custo com esse código.',
        statusCode: 409,
      });
    }

    const created = await prisma.financeCostCenter.create({
      data: {
        code: generatedCode,
        name: data.name,
        description: data.description ?? null,
        active: true,
      },
    });

    const actor = request.authUser!;
    await writeAuditLog(prisma, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'FINANCE_COST_CENTER_CREATED',
      entityType: 'FinanceCostCenter',
      entityId: created.id,
      summary: `Centro de custo "${created.name}" (${created.code}) criado.`,
      after: created,
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(201).send({costCenter: created});
  });

  app.patch('/api/v1/finance/cost-centers/:id', {preHandler: canSettle}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const parsed = updateCostCenterSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados inválidos.',
      });
    }
    const existing = await prisma.financeCostCenter.findUnique({where: {id}});
    if (!existing) {
      throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Centro de custo não encontrado.'});
    }
    const updated = await prisma.financeCostCenter.update({
      where: {id},
      data: {
        ...(parsed.data.name !== undefined ? {name: parsed.data.name} : {}),
        ...(parsed.data.description !== undefined ? {description: parsed.data.description} : {}),
        ...(parsed.data.active !== undefined ? {active: parsed.data.active} : {}),
      },
    });
    return reply.status(200).send({costCenter: updated});
  });

  app.post('/api/v1/finance/categories', {preHandler: canSettle}, async (request, reply) => {
    const parsed = createCategorySchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados de categoria inválidos.',
      });
    }
    const existing = await prisma.financeCategory.findUnique({where: {code: parsed.data.code}});
    if (existing) {
      throw new AppError({
        code: ErrorCode.CONFLICT,
        message: `Já existe uma categoria com o código "${parsed.data.code}".`,
        statusCode: 409,
      });
    }
    const created = await prisma.financeCategory.create({
      data: {
        code: parsed.data.code,
        name: parsed.data.name,
        type: parsed.data.type,
        description: parsed.data.description ?? null,
        active: true,
      },
    });

    const actor = request.authUser!;
    await writeAuditLog(prisma, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'FINANCE_CATEGORY_CREATED',
      entityType: 'FinanceCategory',
      entityId: created.id,
      summary: `Categoria contábil "${created.code} - ${created.name}" (${created.type}) criada.`,
      after: created,
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(201).send({category: created});
  });

  app.patch('/api/v1/finance/categories/:id', {preHandler: canSettle}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const parsed = updateCategorySchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados inválidos.',
      });
    }
    const existing = await prisma.financeCategory.findUnique({where: {id}});
    if (!existing) {
      throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Categoria financeira não encontrada.'});
    }
    const updated = await prisma.financeCategory.update({
      where: {id},
      data: {
        ...(parsed.data.name !== undefined ? {name: parsed.data.name} : {}),
        ...(parsed.data.type !== undefined ? {type: parsed.data.type} : {}),
        ...(parsed.data.description !== undefined ? {description: parsed.data.description} : {}),
        ...(parsed.data.active !== undefined ? {active: parsed.data.active} : {}),
      },
    });
    return reply.status(200).send({category: updated});
  });

  // 3. Contas bancárias, gavetas de caixa e carteiras
  app.get('/api/v1/finance/accounts', {preHandler: canView}, async (_request, reply) => {
    const accounts = await prisma.financeAccount.findMany({
      orderBy: [{isDefault: 'desc'}, {name: 'asc'}],
    });
    return reply.status(200).send({accounts});
  });

  app.post('/api/v1/finance/accounts', {preHandler: canSettle}, async (request, reply) => {
    const parsed = createAccountSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados de conta inválidos.',
      });
    }

    const data = parsed.data;
    const actor = request.authUser!;
    const movementDate = data.openingBalanceDate ?? todayIsoDateSP();

    const account = await prisma.$transaction(async (tx) => {
      if (data.isDefault) {
        await tx.financeAccount.updateMany({where: {isDefault: true}, data: {isDefault: false}});
      }
      const created = await tx.financeAccount.create({
        data: {
          name: data.name,
          accountType: data.accountType,
          bankName: data.bankName ?? null,
          agency: data.agency ?? null,
          accountNumber: data.accountNumber ?? null,
          pixKey: data.pixKey ?? null,
          initialBalanceCents: data.initialBalanceCents,
          balanceCents: data.initialBalanceCents,
          openingBalanceDate: data.initialBalanceCents !== 0 ? movementDate : data.openingBalanceDate ?? null,
          notes: data.notes ?? null,
          isDefault: data.isDefault,
          active: true,
        },
      });

      if (data.initialBalanceCents !== 0) {
        await tx.financeCashMovement.create({
          data: {
            accountId: created.id,
            movementType: 'OPENING_BALANCE',
            direction: data.initialBalanceCents >= 0 ? 'IN' : 'OUT',
            amountCents: Math.abs(data.initialBalanceCents),
            movementDate,
            description: `Saldo inicial — ${created.name}`,
            actorUserId: actor.userId,
            actorName: actor.name,
          },
        });
      }

      return created;
    });

    await writeAuditLog(prisma, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'FINANCE_ACCOUNT_CREATED',
      entityType: 'FinanceAccount',
      entityId: account.id,
      summary: `Conta financeira "${account.name}" (${account.accountType}) criada com saldo inicial de ${account.initialBalanceCents} centavos.`,
      after: account,
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(201).send({account});
  });

  app.patch('/api/v1/finance/accounts/:id', {preHandler: canSettle}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const parsed = updateAccountSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados de atualização inválidos.',
      });
    }
    const existing = await prisma.financeAccount.findUnique({where: {id}});
    if (!existing) {
      throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Conta financeira não encontrada.'});
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (parsed.data.isDefault) {
        await tx.financeAccount.updateMany({where: {isDefault: true}, data: {isDefault: false}});
      }
      return tx.financeAccount.update({
        where: {id},
        data: {
          ...(parsed.data.name !== undefined ? {name: parsed.data.name} : {}),
          ...(parsed.data.accountType !== undefined ? {accountType: parsed.data.accountType} : {}),
          ...(parsed.data.bankName !== undefined ? {bankName: parsed.data.bankName} : {}),
          ...(parsed.data.agency !== undefined ? {agency: parsed.data.agency} : {}),
          ...(parsed.data.accountNumber !== undefined ? {accountNumber: parsed.data.accountNumber} : {}),
          ...(parsed.data.pixKey !== undefined ? {pixKey: parsed.data.pixKey} : {}),
          ...(parsed.data.notes !== undefined ? {notes: parsed.data.notes} : {}),
          ...(parsed.data.isDefault !== undefined ? {isDefault: parsed.data.isDefault} : {}),
          ...(parsed.data.active !== undefined ? {active: parsed.data.active} : {}),
        },
      });
    });

    const actor = request.authUser!;
    await writeAuditLog(prisma, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'FINANCE_ACCOUNT_UPDATED',
      entityType: 'FinanceAccount',
      entityId: updated.id,
      summary: `Conta financeira "${updated.name}" atualizada.`,
      before: existing,
      after: updated,
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(200).send({account: updated});
  });

  // 4. Saldos iniciais / implantação do módulo financeiro
  app.post('/api/v1/finance/opening-balances', {preHandler: canSettle}, async (request, reply) => {
    const parsed = openingBalancesSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados de saldos iniciais inválidos.',
      });
    }

    const {openingBalanceDate, accounts, openEntries} = parsed.data;
    const actor = request.authUser!;

    const result = await prisma.$transaction(async (tx) => {
      await tx.setting.upsert({
        where: {key: 'finance.openingBalanceDate'},
        update: {value: openingBalanceDate, category: 'finance', updatedByUserId: actor.userId},
        create: {
          key: 'finance.openingBalanceDate',
          value: openingBalanceDate,
          category: 'finance',
          isSensitive: false,
          updatedByUserId: actor.userId,
        },
      });

      const processedAccounts = [];
      for (const acc of accounts) {
        if (acc.accountId) {
          const current = await tx.financeAccount.findUnique({where: {id: acc.accountId}});
          if (!current) {
            throw new AppError({
              code: ErrorCode.NOT_FOUND,
              message: `Conta ${acc.accountId} não encontrada para implantação.`,
            });
          }
          const delta = acc.initialBalanceCents - current.initialBalanceCents;
          if (acc.isDefault) {
            await tx.financeAccount.updateMany({where: {isDefault: true}, data: {isDefault: false}});
          }
          const updated = await tx.financeAccount.update({
            where: {id: current.id},
            data: {
              initialBalanceCents: acc.initialBalanceCents,
              balanceCents: {increment: delta},
              openingBalanceDate,
              ...(acc.name ? {name: acc.name} : {}),
              ...(acc.isDefault !== undefined ? {isDefault: acc.isDefault} : {}),
            },
          });
          if (delta !== 0) {
            await tx.financeCashMovement.create({
              data: {
                accountId: updated.id,
                movementType: 'OPENING_BALANCE',
                direction: delta >= 0 ? 'IN' : 'OUT',
                amountCents: Math.abs(delta),
                movementDate: openingBalanceDate,
                description: `Ajuste de saldo inicial — ${updated.name}`,
                actorUserId: actor.userId,
                actorName: actor.name,
              },
            });
          }
          processedAccounts.push(updated);
        } else {
          if (!acc.name) {
            throw new AppError({
              code: ErrorCode.VALIDATION_ERROR,
              message: 'Informe o nome de cada nova conta na implantação.',
            });
          }
          if (acc.isDefault) {
            await tx.financeAccount.updateMany({where: {isDefault: true}, data: {isDefault: false}});
          }
          const created = await tx.financeAccount.create({
            data: {
              name: acc.name,
              accountType: acc.accountType,
              bankName: acc.bankName ?? null,
              pixKey: acc.pixKey ?? null,
              initialBalanceCents: acc.initialBalanceCents,
              balanceCents: acc.initialBalanceCents,
              openingBalanceDate,
              isDefault: Boolean(acc.isDefault),
              active: true,
            },
          });
          if (acc.initialBalanceCents !== 0) {
            await tx.financeCashMovement.create({
              data: {
                accountId: created.id,
                movementType: 'OPENING_BALANCE',
                direction: acc.initialBalanceCents >= 0 ? 'IN' : 'OUT',
                amountCents: Math.abs(acc.initialBalanceCents),
                movementDate: openingBalanceDate,
                description: `Saldo inicial — ${created.name}`,
                actorUserId: actor.userId,
                actorName: actor.name,
              },
            });
          }
          processedAccounts.push(created);
        }
      }

      const createdEntries = [];
      for (const item of openEntries) {
        const code = await allocateNextSequenceCode(tx, 'FINANCEIRO', 'FIN-', 6);
        const entry = await tx.financeEntry.create({
          data: {
            code,
            kind: item.kind,
            origin: 'SALDO_INICIAL',
            description: item.description,
            categoryId: item.categoryId ?? null,
            costCenterId: item.costCenterId ?? null,
            customerId: item.customerId ?? null,
            supplierId: item.supplierId ?? null,
            paymentMethod: item.paymentMethod,
            totalCents: item.amountCents,
            installmentCount: 1,
            recurrence: 'MONTHLY',
            issueDate: openingBalanceDate,
            firstDueDate: item.dueDate,
            notes: item.notes ?? null,
            createdByUserId: actor.userId,
            createdByName: actor.name,
            installments: {
              create: [
                {
                  installmentNumber: 1,
                  totalInstallments: 1,
                  dueDate: item.dueDate,
                  amountCents: item.amountCents,
                  paidCents: 0,
                  status: 'OPEN',
                },
              ],
            },
          },
          include: {installments: true},
        });
        createdEntries.push(entry);
      }

      return {openingBalanceDate, accounts: processedAccounts, createdEntries};
    });

    await writeAuditLog(prisma, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'FINANCE_OPENING_BALANCES_APPLIED',
      entityType: 'FinanceOpeningBalance',
      summary: `Saldos iniciais aplicados para corte em ${openingBalanceDate}: ${result.accounts.length} conta(s) e ${result.createdEntries.length} título(s) em aberto.`,
      after: {
        openingBalanceDate,
        accountsCount: result.accounts.length,
        openEntriesCount: result.createdEntries.length,
      },
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(200).send(result);
  });

  // 5. Transferência entre contas da mesma loja (ZiNC Decorações & Festas)
  app.post('/api/v1/finance/transfers', {preHandler: canSettle}, async (request, reply) => {
    const parsed = createTransferSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados de transferência inválidos.',
      });
    }

    const data = parsed.data;
    if (data.fromAccountId === data.toAccountId) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'A conta de origem e destino devem ser diferentes.',
      });
    }

    const movementDate = data.movementDate ?? todayIsoDateSP();
    const actor = request.authUser!;

    const transfer = await prisma.$transaction(async (tx) => {
      const [fromAcc, toAcc] = await Promise.all([
        tx.financeAccount.findUnique({where: {id: data.fromAccountId}}),
        tx.financeAccount.findUnique({where: {id: data.toAccountId}}),
      ]);

      if (!fromAcc || !fromAcc.active) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Conta de origem não encontrada ou inativa.',
        });
      }
      if (!toAcc || !toAcc.active) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Conta de destino não encontrada ou inativa.',
        });
      }

      const transferGroupId = randomUUID();
      const baseDesc = data.description?.trim()
        ? data.description.trim()
        : `Transferência entre contas (${fromAcc.name} → ${toAcc.name})`;

      const updatedFrom = await tx.financeAccount.update({
        where: {id: fromAcc.id},
        data: {balanceCents: {decrement: data.amountCents}},
      });
      const updatedTo = await tx.financeAccount.update({
        where: {id: toAcc.id},
        data: {balanceCents: {increment: data.amountCents}},
      });

      const outMov = await tx.financeCashMovement.create({
        data: {
          accountId: fromAcc.id,
          movementType: 'TRANSFER_OUT',
          direction: 'OUT',
          amountCents: data.amountCents,
          movementDate,
          description: `${baseDesc} [Saída]`,
          paymentMethod: 'TRANSFERENCIA',
          transferGroupId,
          counterpartAccountId: toAcc.id,
          actorUserId: actor.userId,
          actorName: actor.name,
        },
      });

      const inMov = await tx.financeCashMovement.create({
        data: {
          accountId: toAcc.id,
          movementType: 'TRANSFER_IN',
          direction: 'IN',
          amountCents: data.amountCents,
          movementDate,
          description: `${baseDesc} [Entrada]`,
          paymentMethod: 'TRANSFERENCIA',
          transferGroupId,
          counterpartAccountId: fromAcc.id,
          actorUserId: actor.userId,
          actorName: actor.name,
        },
      });

      return {transferGroupId, fromAccount: updatedFrom, toAccount: updatedTo, outMov, inMov};
    });

    await writeAuditLog(prisma, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'FINANCE_ACCOUNT_TRANSFER',
      entityType: 'FinanceCashMovement',
      entityId: transfer.transferGroupId,
      summary: `Transferência interna de ${data.amountCents} centavos de "${transfer.fromAccount.name}" para "${transfer.toAccount.name}".`,
      after: {
        transferGroupId: transfer.transferGroupId,
        amountCents: data.amountCents,
        movementDate,
      },
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(201).send(transfer);
  });

  // 6. Lançamentos (Contas a Receber, Contas a Pagar e Despesa Avulsa) com parcelas exatas
  app.get('/api/v1/finance/entries', {preHandler: canView}, async (request, reply) => {
    const query = request.query as {kind?: string; origin?: string; search?: string};
    const entries = await prisma.financeEntry.findMany({
      where: {
        ...(query.kind && ['RECEIVABLE', 'PAYABLE'].includes(query.kind) ? {kind: query.kind} : {}),
        ...(query.origin ? {origin: query.origin} : {}),
        ...(query.search
          ? {
              OR: [
                {description: {contains: query.search}},
                {code: {contains: query.search}},
              ],
            }
          : {}),
      },
      include: {
        category: true,
        costCenter: true,
        customer: {select: {id: true, name: true}},
        supplier: {select: {id: true, name: true}},
        installments: {orderBy: {installmentNumber: 'asc'}},
      },
      orderBy: {createdAt: 'desc'},
      take: 250,
    });

    return reply.status(200).send({entries});
  });

  app.post('/api/v1/finance/entries', {preHandler: canSettle}, async (request, reply) => {
    const parsed = createEntrySchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados de lançamento financeiro inválidos.',
      });
    }

    const data = parsed.data;
    const issueDate = data.issueDate ?? todayIsoDateSP();
    const actor = request.authUser!;

    if (data.settleImmediately && data.installmentCount > 1) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'A quitação imediata no lançamento só se aplica a lançamentos em parcela única.',
      });
    }

    const schedule = generateInstallmentSchedule({
      totalCents: data.totalCents,
      count: data.installmentCount,
      firstDueDate: data.firstDueDate,
      recurrence: data.recurrence,
    });

    const created = await prisma.$transaction(async (tx) => {
      if (data.categoryId) {
        const cat = await tx.financeCategory.findUnique({where: {id: data.categoryId}});
        if (!cat) {
          throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Categoria contábil não encontrada.'});
        }
      }
      if (data.costCenterId) {
        const cc = await tx.financeCostCenter.findUnique({where: {id: data.costCenterId}});
        if (!cc) {
          throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Centro de custo não encontrado.'});
        }
      }

      const code = await allocateNextSequenceCode(tx, 'FINANCEIRO', 'FIN-', 6);
      const entry = await tx.financeEntry.create({
        data: {
          code,
          kind: data.kind,
          origin: data.origin,
          description: data.description,
          categoryId: data.categoryId ?? null,
          costCenterId: data.costCenterId ?? null,
          customerId: data.customerId ?? null,
          supplierId: data.supplierId ?? null,
          paymentMethod: data.paymentMethod,
          totalCents: data.totalCents,
          installmentCount: data.installmentCount,
          recurrence: data.recurrence,
          issueDate,
          firstDueDate: data.firstDueDate,
          lateFeeBps: data.lateFeeBps,
          interestRateBpsMonthly: data.interestRateBpsMonthly,
          notes: data.notes ?? null,
          createdByUserId: actor.userId,
          createdByName: actor.name,
          installments: {
            create: schedule.map((item) => ({
              installmentNumber: item.installmentNumber,
              totalInstallments: item.totalInstallments,
              dueDate: item.dueDate,
              amountCents: item.amountCents,
              paidCents: 0,
              status: 'OPEN',
            })),
          },
        },
        include: {
          category: true,
          costCenter: true,
          customer: {select: {id: true, name: true}},
          supplier: {select: {id: true, name: true}},
          installments: {orderBy: {installmentNumber: 'asc'}},
        },
      });

      if (data.settleImmediately && entry.installments[0]) {
        const inst = entry.installments[0];
        const acc = await tx.financeAccount.findUnique({
          where: {id: data.settleImmediately.accountId},
        });
        if (!acc || !acc.active) {
          throw new AppError({
            code: ErrorCode.NOT_FOUND,
            message: 'Conta financeira informada para baixa imediata não encontrada ou inativa.',
          });
        }

        const settledDate = data.settleImmediately.settledDate ?? todayIsoDateSP();
        const method = data.settleImmediately.paymentMethod ?? data.paymentMethod;
        const delta = entry.kind === 'RECEIVABLE' ? inst.amountCents : -inst.amountCents;

        const settlement = await tx.financeSettlement.create({
          data: {
            installmentId: inst.id,
            accountId: acc.id,
            paymentMethod: method,
            settledDate,
            principalCents: inst.amountCents,
            interestCents: 0,
            lateFeeCents: 0,
            discountCents: 0,
            totalCents: inst.amountCents,
            notes: data.settleImmediately.notes ?? 'Baixa imediata no lançamento',
            actorUserId: actor.userId,
            actorName: actor.name,
          },
        });

        await tx.financeInstallment.update({
          where: {id: inst.id},
          data: {paidCents: inst.amountCents, status: 'PAID', settledAt: new Date()},
        });

        await tx.financeAccount.update({
          where: {id: acc.id},
          data: {balanceCents: {increment: delta}},
        });

        await tx.financeCashMovement.create({
          data: {
            accountId: acc.id,
            movementType: entry.kind === 'RECEIVABLE' ? 'INFLOW' : 'OUTFLOW',
            direction: entry.kind === 'RECEIVABLE' ? 'IN' : 'OUT',
            amountCents: inst.amountCents,
            movementDate: settledDate,
            description: `${entry.code} · ${entry.description}`,
            paymentMethod: method,
            categoryId: entry.categoryId,
            costCenterId: entry.costCenterId,
            settlementId: settlement.id,
            actorUserId: actor.userId,
            actorName: actor.name,
          },
        });
      }

      return tx.financeEntry.findUniqueOrThrow({
        where: {id: entry.id},
        include: {
          category: true,
          costCenter: true,
          customer: {select: {id: true, name: true}},
          supplier: {select: {id: true, name: true}},
          installments: {orderBy: {installmentNumber: 'asc'}},
        },
      });
    });

    await writeAuditLog(prisma, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'FINANCE_ENTRY_CREATED',
      entityType: 'FinanceEntry',
      entityId: created.id,
      summary: `${FINANCE_ENTRY_KIND_LABELS[created.kind as FinanceEntryKind]} ${created.code} ("${created.description}") lançado em ${created.installmentCount} parcela(s), total ${created.totalCents} centavos.`,
      after: {
        code: created.code,
        kind: created.kind,
        origin: created.origin,
        totalCents: created.totalCents,
        installmentCount: created.installmentCount,
      },
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(201).send({entry: created});
  });

  // 7. Listagem e detalhes de parcelas (Contas a Receber / Pagar)
  app.get('/api/v1/finance/installments', {preHandler: canView}, async (request, reply) => {
    const query = request.query as {
      kind?: string;
      status?: string;
      origin?: string;
      costCenterId?: string;
      categoryId?: string;
      paymentMethod?: string;
      fromDate?: string;
      toDate?: string;
      search?: string;
      referenceDate?: string;
    };

    const refDate = query.referenceDate && /^\d{4}-\d{2}-\d{2}$/.test(query.referenceDate)
      ? query.referenceDate
      : todayIsoDateSP();

    const rows = await prisma.financeInstallment.findMany({
      where: {
        ...(query.fromDate || query.toDate
          ? {
              dueDate: {
                ...(query.fromDate ? {gte: query.fromDate} : {}),
                ...(query.toDate ? {lte: query.toDate} : {}),
              },
            }
          : {}),
        entry: {
          ...(query.kind && ['RECEIVABLE', 'PAYABLE'].includes(query.kind)
            ? {kind: query.kind}
            : {}),
          ...(query.origin && query.origin !== 'ALL' ? {origin: query.origin} : {}),
          ...(query.costCenterId && query.costCenterId !== 'ALL'
            ? {costCenterId: query.costCenterId}
            : {}),
          ...(query.categoryId && query.categoryId !== 'ALL'
            ? {categoryId: query.categoryId}
            : {}),
          ...(query.paymentMethod && query.paymentMethod !== 'ALL'
            ? {paymentMethod: query.paymentMethod}
            : {}),
        },
      },
      include: {
        entry: {
          include: {
            category: true,
            costCenter: true,
            customer: {select: {id: true, name: true, document: true}},
            supplier: {select: {id: true, name: true, document: true}},
          },
        },
        settlements: {
          include: {account: {select: {id: true, name: true, accountType: true}}},
          orderBy: {createdAt: 'desc'},
        },
      },
      orderBy: [{dueDate: 'asc'}, {installmentNumber: 'asc'}],
      take: 600,
    });

    const ids = rows.map((r) => r.id);
    const attachmentCounts = ids.length
      ? await prisma.attachment.groupBy({
          by: ['entityId'],
          where: {entityType: 'FINANCE_INSTALLMENT', entityId: {in: ids}},
          _count: {_all: true},
        })
      : [];
    const countMap = new Map(attachmentCounts.map((c) => [c.entityId, c._count._all]));

    const searchQ = (query.search ?? '').trim().toLowerCase();
    const mapped = rows
      .map((inst) => {
        const effectiveStatus = resolveEffectiveInstallmentStatus(inst.status, inst.dueDate, refDate);
        const remainingCents = Math.max(0, inst.amountCents - inst.paidCents);
        const lateCharges = calculateLateChargesCents({
          principalRemainingCents: remainingCents,
          dueDate: inst.dueDate,
          referenceDate: refDate,
          lateFeeBps: inst.entry.lateFeeBps,
          interestRateBpsMonthly: inst.entry.interestRateBpsMonthly,
        });

        return {
          id: inst.id,
          entryId: inst.entryId,
          code: inst.entry.code,
          kind: inst.entry.kind as FinanceEntryKind,
          origin: inst.entry.origin as FinanceEntryOrigin,
          description: inst.entry.description,
          installmentNumber: inst.installmentNumber,
          totalInstallments: inst.totalInstallments,
          dueDate: inst.dueDate,
          issueDate: inst.entry.issueDate,
          amountCents: inst.amountCents,
          paidCents: inst.paidCents,
          remainingCents,
          status: effectiveStatus,
          storedStatus: inst.status,
          settledAt: inst.settledAt ? inst.settledAt.toISOString() : null,
          paymentMethod: inst.entry.paymentMethod as FinancePaymentMethod,
          lateFeeBps: inst.entry.lateFeeBps,
          interestRateBpsMonthly: inst.entry.interestRateBpsMonthly,
          lateCharges,
          category: inst.entry.category,
          costCenter: inst.entry.costCenter,
          customer: inst.entry.customer,
          supplier: inst.entry.supplier,
          notes: inst.notes ?? inst.entry.notes,
          attachmentCount: countMap.get(inst.id) ?? 0,
          settlements: inst.settlements.map((s) => ({
            ...s,
            reversedAt: s.reversedAt ? s.reversedAt.toISOString() : null,
            createdAt: s.createdAt.toISOString(),
          })),
        };
      })
      .filter((item) => {
        if (query.status && query.status !== 'ALL') {
          if (query.status === 'OPEN_GROUP') {
            if (!['OPEN', 'PARTIAL', 'OVERDUE'].includes(item.status)) return false;
          } else if (item.status !== query.status) {
            return false;
          }
        }
        if (searchQ) {
          const hay = [
            item.code,
            item.description,
            item.customer?.name,
            item.supplier?.name,
            item.category?.name,
            item.costCenter?.name,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (!hay.includes(searchQ)) return false;
        }
        return true;
      });

    return reply.status(200).send({installments: mapped, referenceDate: refDate});
  });

  app.get('/api/v1/finance/installments/:id', {preHandler: canView}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const query = request.query as {referenceDate?: string};
    const refDate = query.referenceDate && /^\d{4}-\d{2}-\d{2}$/.test(query.referenceDate)
      ? query.referenceDate
      : todayIsoDateSP();

    const inst = await prisma.financeInstallment.findUnique({
      where: {id},
      include: {
        entry: {
          include: {
            category: true,
            costCenter: true,
            customer: {select: {id: true, name: true, document: true}},
            supplier: {select: {id: true, name: true, document: true}},
          },
        },
        settlements: {
          include: {account: {select: {id: true, name: true, accountType: true}}},
          orderBy: {createdAt: 'desc'},
        },
      },
    });

    if (!inst) {
      throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Parcela financeira não encontrada.'});
    }

    const effectiveStatus = resolveEffectiveInstallmentStatus(inst.status, inst.dueDate, refDate);
    const remainingCents = Math.max(0, inst.amountCents - inst.paidCents);
    const lateCharges = calculateLateChargesCents({
      principalRemainingCents: remainingCents,
      dueDate: inst.dueDate,
      referenceDate: refDate,
      lateFeeBps: inst.entry.lateFeeBps,
      interestRateBpsMonthly: inst.entry.interestRateBpsMonthly,
    });

    return reply.status(200).send({
      installment: {
        id: inst.id,
        entryId: inst.entryId,
        code: inst.entry.code,
        kind: inst.entry.kind,
        origin: inst.entry.origin,
        description: inst.entry.description,
        installmentNumber: inst.installmentNumber,
        totalInstallments: inst.totalInstallments,
        dueDate: inst.dueDate,
        issueDate: inst.entry.issueDate,
        amountCents: inst.amountCents,
        paidCents: inst.paidCents,
        remainingCents,
        status: effectiveStatus,
        storedStatus: inst.status,
        settledAt: inst.settledAt ? inst.settledAt.toISOString() : null,
        paymentMethod: inst.entry.paymentMethod,
        lateFeeBps: inst.entry.lateFeeBps,
        interestRateBpsMonthly: inst.entry.interestRateBpsMonthly,
        lateCharges,
        category: inst.entry.category,
        costCenter: inst.entry.costCenter,
        customer: inst.entry.customer,
        supplier: inst.entry.supplier,
        notes: inst.notes ?? inst.entry.notes,
        settlements: inst.settlements.map((s) => ({
          ...s,
          reversedAt: s.reversedAt ? s.reversedAt.toISOString() : null,
          createdAt: s.createdAt.toISOString(),
        })),
      },
    });
  });

  // 8. Baixa parcial ou total de parcela (com juros, multa, desconto e vínculo com caixa/banco)
  app.post('/api/v1/finance/installments/:id/settle', {preHandler: canSettle}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const parsed = settleInstallmentSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados de baixa inválidos.',
      });
    }

    const data = parsed.data;
    const settledDate = data.settledDate ?? todayIsoDateSP();
    const actor = request.authUser!;

    const outcome = await runSerializedWriteTx(prisma, async (tx) => {
      const inst = await tx.financeInstallment.findUnique({
        where: {id},
        include: {entry: true},
      });
      if (!inst) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Parcela não encontrada.'});
      }
      if (inst.status === 'PAID') {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          message: 'Esta parcela já está totalmente quitada.',
          statusCode: 409,
        });
      }
      if (inst.status === 'CANCELLED') {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          message: 'Parcela cancelada não pode receber baixa.',
          statusCode: 409,
        });
      }

      const acc = await tx.financeAccount.findUnique({where: {id: data.accountId}});
      if (!acc || !acc.active) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Conta financeira selecionada não encontrada ou inativa.',
        });
      }

      const remainingCents = Math.max(0, inst.amountCents - inst.paidCents);
      const principalCents = data.principalCents ?? remainingCents;

      if (principalCents <= 0 || principalCents > remainingCents) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: `O valor principal da baixa deve ser entre R$ 0,01 e o saldo restante em aberto (${remainingCents} centavos).`,
        });
      }

      let interestCents = data.interestCents ?? 0;
      let lateFeeCents = data.lateFeeCents ?? 0;

      if (data.autoCalculateCharges && data.interestCents === undefined && data.lateFeeCents === undefined) {
        const calc = calculateLateChargesCents({
          principalRemainingCents: principalCents,
          dueDate: inst.dueDate,
          referenceDate: settledDate,
          lateFeeBps: inst.entry.lateFeeBps,
          interestRateBpsMonthly: inst.entry.interestRateBpsMonthly,
        });
        interestCents = calc.interestCents;
        lateFeeCents = calc.lateFeeCents;
      }

      const discountCents = Math.min(principalCents, data.discountCents);
      const totalCents = Math.max(0, principalCents + interestCents + lateFeeCents - discountCents);

      const nextPaidCents = inst.paidCents + principalCents;
      const isFullyPaid = nextPaidCents >= inst.amountCents;

      const claimedInst = await tx.financeInstallment.updateMany({
        where: {
          id: inst.id,
          paidCents: inst.paidCents,
          status: {notIn: ['PAID', 'CANCELLED']},
        },
        data: {
          paidCents: nextPaidCents,
          status: isFullyPaid ? 'PAID' : 'PARTIAL',
          settledAt: isFullyPaid ? new Date() : null,
        },
      });
      if (claimedInst.count !== 1) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Esta parcela foi baixada ou alterada simultaneamente.',
        });
      }
      const updatedInstallment = await tx.financeInstallment.findUniqueOrThrow({where: {id: inst.id}});

      const settlement = await tx.financeSettlement.create({
        data: {
          installmentId: inst.id,
          accountId: acc.id,
          paymentMethod: data.paymentMethod,
          settledDate,
          principalCents,
          interestCents,
          lateFeeCents,
          discountCents,
          totalCents,
          notes: data.notes ?? null,
          actorUserId: actor.userId,
          actorName: actor.name,
        },
      });

      const isReceivable = inst.entry.kind === 'RECEIVABLE';
      const balanceDelta = isReceivable ? totalCents : -totalCents;

      const updatedAccount = await tx.financeAccount.update({
        where: {id: acc.id},
        data: {balanceCents: {increment: balanceDelta}},
      });

      const cashMovement = await tx.financeCashMovement.create({
        data: {
          accountId: acc.id,
          movementType: isReceivable ? 'INFLOW' : 'OUTFLOW',
          direction: isReceivable ? 'IN' : 'OUT',
          amountCents: totalCents,
          movementDate: settledDate,
          description: `${inst.entry.code} (${inst.installmentNumber}/${inst.totalInstallments}) · ${inst.entry.description}`,
          paymentMethod: data.paymentMethod,
          categoryId: inst.entry.categoryId,
          costCenterId: inst.entry.costCenterId,
          settlementId: settlement.id,
          actorUserId: actor.userId,
          actorName: actor.name,
        },
      });

      return {settlement, installment: updatedInstallment, account: updatedAccount, cashMovement, entry: inst.entry};
    });

    await writeAuditLog(prisma, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'FINANCE_INSTALLMENT_SETTLED',
      entityType: 'FinanceSettlement',
      entityId: outcome.settlement.id,
      summary: `Baixa ${outcome.installment.status === 'PAID' ? 'total' : 'parcial'} de ${outcome.settlement.totalCents} centavos em ${outcome.entry.code} (${outcome.installment.installmentNumber}/${outcome.installment.totalInstallments}) na conta "${outcome.account.name}".`,
      after: {
        installmentId: outcome.installment.id,
        principalCents: outcome.settlement.principalCents,
        interestCents: outcome.settlement.interestCents,
        lateFeeCents: outcome.settlement.lateFeeCents,
        discountCents: outcome.settlement.discountCents,
        totalCents: outcome.settlement.totalCents,
      },
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(201).send(outcome);
  });

  // 9. Estorno de baixa (mantém rastro completo no extrato e restaura saldo da parcela e conta)
  app.post('/api/v1/finance/settlements/:id/reverse', {preHandler: canSettle}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const parsed = reverseSettlementSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Informe o motivo do estorno.',
      });
    }

    const reason = parsed.data.reason;
    const actor = request.authUser!;
    const today = todayIsoDateSP();

    const outcome = await runSerializedWriteTx(prisma, async (tx) => {
      const settlement = await tx.financeSettlement.findUnique({
        where: {id},
        include: {
          installment: {include: {entry: true}},
          account: true,
        },
      });

      if (!settlement) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Baixa não encontrada para estorno.'});
      }
      if (settlement.reversedAt) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          message: 'Esta baixa já foi estornada anteriormente.',
          statusCode: 409,
        });
      }

      const isReceivable = settlement.installment.entry.kind === 'RECEIVABLE';
      // Se foi entrada (+) no saldo, estornar subtrai (-). Se foi saída (-), estornar devolve (+).
      const accountDelta = isReceivable ? -settlement.totalCents : settlement.totalCents;

      const claimedRev = await tx.financeSettlement.updateMany({
        where: {id: settlement.id, reversedAt: null},
        data: {
          reversedAt: new Date(),
          reversalReason: reason,
          reversedByUserId: actor.userId,
          reversedByName: actor.name,
        },
      });
      if (claimedRev.count !== 1) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          message: 'Esta baixa já foi estornada anteriormente.',
          statusCode: 409,
        });
      }
      const updatedSettlement = await tx.financeSettlement.findUniqueOrThrow({
        where: {id: settlement.id},
      });

      const nextPaidCents = Math.max(0, settlement.installment.paidCents - settlement.principalCents);
      const updatedInstallment = await tx.financeInstallment.update({
        where: {id: settlement.installmentId},
        data: {
          paidCents: nextPaidCents,
          status: nextPaidCents === 0 ? 'OPEN' : 'PARTIAL',
          settledAt: null,
        },
      });

      const updatedAccount = await tx.financeAccount.update({
        where: {id: settlement.accountId},
        data: {balanceCents: {increment: accountDelta}},
      });

      await tx.financeCashMovement.updateMany({
        where: {settlementId: settlement.id},
        data: {isReversed: true},
      });

      const reversalMovement = await tx.financeCashMovement.create({
        data: {
          accountId: settlement.accountId,
          movementType: isReceivable ? 'REVERSAL_OUT' : 'REVERSAL_IN',
          direction: isReceivable ? 'OUT' : 'IN',
          amountCents: settlement.totalCents,
          movementDate: today,
          description: `Estorno: ${settlement.installment.entry.code} (${settlement.installment.installmentNumber}/${settlement.installment.totalInstallments}) — ${reason}`,
          paymentMethod: settlement.paymentMethod,
          categoryId: settlement.installment.entry.categoryId,
          costCenterId: settlement.installment.entry.costCenterId,
          settlementId: settlement.id,
          isReversed: true,
          actorUserId: actor.userId,
          actorName: actor.name,
        },
      });

      return {
        settlement: updatedSettlement,
        installment: updatedInstallment,
        account: updatedAccount,
        reversalMovement,
      };
    });

    await writeAuditLog(prisma, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'FINANCE_SETTLEMENT_REVERSED',
      entityType: 'FinanceSettlement',
      entityId: outcome.settlement.id,
      summary: `Estorno de ${outcome.settlement.totalCents} centavos na conta "${outcome.account.name}". Motivo: ${reason}.`,
      after: {
        settlementId: outcome.settlement.id,
        reason,
        newInstallmentStatus: outcome.installment.status,
      },
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(200).send(outcome);
  });

  // 10. Cancelar parcela em aberto
  app.post('/api/v1/finance/installments/:id/cancel', {preHandler: canSettle}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const actor = request.authUser!;

    const {updated, inst} = await runSerializedWriteTx(prisma, async (tx) => {
      const found = await tx.financeInstallment.findUnique({
        where: {id},
        include: {entry: true},
      });
      if (!found) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Parcela não encontrada.'});
      }
      if (found.paidCents > 0) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          message: 'Estorne os pagamentos desta parcela antes de cancelar.',
          statusCode: 409,
        });
      }
      if (found.status === 'PAID' || found.status === 'CANCELLED') {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          message: 'Esta parcela já está quitada ou cancelada.',
          statusCode: 409,
        });
      }
      const claimed = await tx.financeInstallment.updateMany({
        where: {id, paidCents: 0, status: {notIn: ['PAID', 'CANCELLED']}},
        data: {status: 'CANCELLED'},
      });
      if (claimed.count !== 1) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          message: 'Esta parcela foi alterada simultaneamente e não pôde ser cancelada.',
          statusCode: 409,
        });
      }
      const saved = await tx.financeInstallment.findUniqueOrThrow({where: {id}});
      return {updated: saved, inst: found};
    });

    await writeAuditLog(prisma, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'FINANCE_INSTALLMENT_CANCELLED',
      entityType: 'FinanceInstallment',
      entityId: updated.id,
      summary: `Parcela ${inst.entry.code} (${inst.installmentNumber}/${inst.totalInstallments}) cancelada.`,
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(200).send({installment: updated});
  });

  // 11. Importação de títulos em aberto (CSV ou XLSX) para implantação de saldos iniciais
  app.post('/api/v1/finance/installments/import', {preHandler: canSettle}, async (request, reply) => {
    const parsed = importOpeningInstallmentsSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Informe uma planilha CSV ou XLSX para importar.',
      });
    }

    const {defaultKind, rawText, fileBase64} = parsed.data;
    let sheet: {headers: string[]; rows: Record<string, string>[]};

    if (fileBase64) {
      const clean = fileBase64.replace(/^data:[^;]+;base64,/, '');
      const buf = Buffer.from(clean, 'base64');
      sheet = parseXlsxBytes(new Uint8Array(buf));
    } else if (rawText) {
      sheet = parseCsvText(rawText);
    } else {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Nenhum arquivo ou conteúdo CSV foi enviado.',
      });
    }

    if (sheet.rows.length === 0) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'A planilha está vazia ou sem linhas de dados.',
      });
    }

    const [categories, costCenters, customers, suppliers, openingSetting] = await Promise.all([
      prisma.financeCategory.findMany(),
      prisma.financeCostCenter.findMany(),
      prisma.customer.findMany({select: {id: true, name: true}}),
      prisma.supplier.findMany({select: {id: true, name: true}}),
      prisma.setting.findUnique({where: {key: 'finance.openingBalanceDate'}}),
    ]);

    const today = openingSetting?.value ?? todayIsoDateSP();
    const catByName = new Map(categories.map((c) => [c.name.toLowerCase(), c.id]));
    const catByCode = new Map(categories.map((c) => [c.code.toLowerCase(), c.id]));
    const ccByName = new Map(costCenters.map((c) => [c.name.toLowerCase(), c.id]));
    const ccByCode = new Map(costCenters.map((c) => [c.code.toLowerCase(), c.id]));
    const custByName = new Map(customers.map((c) => [c.name.toLowerCase(), c.id]));
    const supByName = new Map(suppliers.map((s) => [s.name.toLowerCase(), s.id]));

    const actor = request.authUser!;
    const warnings: string[] = [];
    const createdCodes: string[] = [];

    await prisma.$transaction(async (tx) => {
      for (let idx = 0; idx < sheet.rows.length; idx++) {
        const row = sheet.rows[idx]!;
        const byNorm = new Map<string, string>();
        for (const [k, v] of Object.entries(row)) {
          byNorm.set(normalizeHeaderKey(k), v);
        }

        const pick = (...keys: string[]) => {
          for (const k of keys) {
            const val = byNorm.get(k);
            if (val !== undefined && val.trim()) return val.trim();
          }
          return '';
        };

        const description = pick('descricao', 'historico', 'titulo', 'description');
        const rawAmount = pick('valor', 'valoremaberto', 'saldo', 'amount');
        if (!description || !rawAmount) {
          warnings.push(`Linha ${idx + 2}: ignorada por falta de descrição ou valor.`);
          continue;
        }

        let amountCents: number;
        try {
          amountCents = Math.abs(parseBRLToCents(rawAmount));
        } catch {
          warnings.push(`Linha ${idx + 2}: valor monetário inválido ("${rawAmount}").`);
          continue;
        }
        if (amountCents <= 0) {
          warnings.push(`Linha ${idx + 2}: valor precisa ser maior que zero.`);
          continue;
        }

        const rawKind = pick('tipo', 'natureza', 'kind').toUpperCase();
        const kind: FinanceEntryKind =
          rawKind.includes('PAG') || rawKind === 'PAYABLE'
            ? 'PAYABLE'
            : rawKind.includes('REC') || rawKind === 'RECEIVABLE'
              ? 'RECEIVABLE'
              : defaultKind;

        const rawDue = pick('vencimento', 'datavencimento', 'duedate');
        let dueDate: string;
        try {
          dueDate = normalizeImportedIsoDate(rawDue, today);
        } catch (err) {
          warnings.push(`Linha ${idx + 2}: ${err instanceof Error ? err.message : 'data inválida'}`);
          continue;
        }

        const counterpart = pick('pessoa', 'cliente', 'fornecedor', 'clientefornecedor');
        const customerId =
          kind === 'RECEIVABLE' && counterpart ? custByName.get(counterpart.toLowerCase()) ?? null : null;
        const supplierId =
          kind === 'PAYABLE' && counterpart ? supByName.get(counterpart.toLowerCase()) ?? null : null;

        const rawCat = pick('categoria', 'planodecontas', 'category').toLowerCase();
        const categoryId = rawCat ? catByCode.get(rawCat) ?? catByName.get(rawCat) ?? null : null;

        const rawCc = pick('centrodecusto', 'centrocusto', 'costcenter').toLowerCase();
        const costCenterId = rawCc ? ccByCode.get(rawCc) ?? ccByName.get(rawCc) ?? null : null;

        const rawPm = pick('formapagamento', 'forma', 'paymentmethod').toUpperCase();
        const paymentMethod: FinancePaymentMethod = (
          Object.keys(FINANCE_PAYMENT_METHOD_LABELS).includes(rawPm) ? rawPm : 'BOLETO'
        ) as FinancePaymentMethod;

        const code = await allocateNextSequenceCode(tx, 'FINANCEIRO', 'FIN-', 6);
        await tx.financeEntry.create({
          data: {
            code,
            kind,
            origin: 'SALDO_INICIAL',
            description: counterpart && !customerId && !supplierId ? `${description} (${counterpart})` : description,
            categoryId,
            costCenterId,
            customerId,
            supplierId,
            paymentMethod,
            totalCents: amountCents,
            installmentCount: 1,
            recurrence: 'MONTHLY',
            issueDate: today,
            firstDueDate: dueDate,
            notes: pick('observacao', 'obs', 'notes') || 'Importado via planilha de implantação',
            createdByUserId: actor.userId,
            createdByName: actor.name,
            installments: {
              create: [
                {
                  installmentNumber: 1,
                  totalInstallments: 1,
                  dueDate,
                  amountCents,
                  paidCents: 0,
                  status: 'OPEN',
                },
              ],
            },
          },
        });
        createdCodes.push(code);
      }
    });

    await writeAuditLog(prisma, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'FINANCE_OPENING_INSTALLMENTS_IMPORTED',
      entityType: 'FinanceEntry',
      summary: `Importação de títulos em aberto concluída: ${createdCodes.length} lançado(s), ${warnings.length} aviso(s).`,
      after: {createdCount: createdCodes.length, warningsCount: warnings.length},
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(200).send({
      createdCount: createdCodes.length,
      createdCodes,
      warnings,
    });
  });

  // 12. Exportação CSV das parcelas
  app.get('/api/v1/finance/installments/export', {preHandler: canView}, async (request, reply) => {
    const query = request.query as {kind?: string};
    const today = todayIsoDateSP();
    const rows = await prisma.financeInstallment.findMany({
      where: {
        entry: {
          ...(query.kind && ['RECEIVABLE', 'PAYABLE'].includes(query.kind) ? {kind: query.kind} : {}),
        },
      },
      include: {
        entry: {
          include: {
            category: true,
            costCenter: true,
            customer: {select: {name: true}},
            supplier: {select: {name: true}},
          },
        },
      },
      orderBy: [{dueDate: 'asc'}],
      take: 1500,
    });

    const headers = [
      'Código',
      'Tipo',
      'Origem',
      'Parcela',
      'Vencimento',
      'Descrição',
      'Cliente / Fornecedor',
      'Centro de Custo',
      'Categoria',
      'Forma',
      'Valor Original (R$)',
      'Valor Pago (R$)',
      'Em Aberto (R$)',
      'Situação',
    ];

    const dataRows = rows.map((r) => {
      const st = resolveEffectiveInstallmentStatus(r.status, r.dueDate, today);
      const remaining = Math.max(0, r.amountCents - r.paidCents);
      return [
        r.entry.code,
        FINANCE_ENTRY_KIND_LABELS[r.entry.kind as FinanceEntryKind] ?? r.entry.kind,
        FINANCE_ORIGIN_LABELS[r.entry.origin as FinanceEntryOrigin] ?? r.entry.origin,
        `${r.installmentNumber}/${r.totalInstallments}`,
        r.dueDate,
        r.entry.description,
        r.entry.customer?.name ?? r.entry.supplier?.name ?? '',
        r.entry.costCenter?.name ?? '',
        r.entry.category?.name ?? '',
        FINANCE_PAYMENT_METHOD_LABELS[r.entry.paymentMethod as FinancePaymentMethod] ??
          r.entry.paymentMethod,
        (r.amountCents / 100).toFixed(2).replace('.', ','),
        (r.paidCents / 100).toFixed(2).replace('.', ','),
        (remaining / 100).toFixed(2).replace('.', ','),
        st,
      ];
    });

    const csv = generateCsvText(headers, dataRows);
    return reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', 'attachment; filename="zinc-financeiro-parcelas.csv"')
      .send(csv);
  });

  // 13. Contas e Fluxo de Caixa (KPIs, séries 2D semanal/mensal/anual, distribuição e extrato)
  app.get('/api/v1/finance/cash-flow', {preHandler: canView}, async (request, reply) => {
    const query = request.query as {
      period?: string;
      referenceDate?: string;
      accountId?: string;
    };

    const period: 'weekly' | 'monthly' | 'annual' =
      query.period === 'weekly' || query.period === 'annual' ? query.period : 'monthly';
    const referenceDate =
      query.referenceDate && /^\d{4}-\d{2}-\d{2}$/.test(query.referenceDate)
        ? query.referenceDate
        : todayIsoDateSP();

    const {rangeStart, rangeEnd, buckets} = buildPeriodWindow(period, referenceDate);

    const [accounts, periodMovements, openInstallments, openingSetting, costCenters, categories] =
      await Promise.all([
        prisma.financeAccount.findMany({orderBy: [{isDefault: 'desc'}, {name: 'asc'}], take: 200}),
        prisma.financeCashMovement.findMany({
          where: {
            movementDate: {gte: rangeStart, lte: rangeEnd},
            ...(query.accountId && query.accountId !== 'ALL' ? {accountId: query.accountId} : {}),
          },
          include: {
            account: {select: {id: true, name: true, accountType: true}},
            category: {select: {id: true, code: true, name: true, type: true}},
            costCenter: {select: {id: true, code: true, name: true}},
          },
          orderBy: [{movementDate: 'desc'}, {createdAt: 'desc'}],
          take: 2000,
        }),
        prisma.financeInstallment.findMany({
          where: {status: {in: ['OPEN', 'PARTIAL']}},
          include: {entry: {select: {kind: true}}},
          take: 2000,
        }),
        prisma.setting.findUnique({where: {key: 'finance.openingBalanceDate'}}),
        prisma.financeCostCenter.findMany({where: {active: true}, orderBy: {name: 'asc'}, take: 200}),
        prisma.financeCategory.findMany({where: {active: true}, orderBy: {code: 'asc'}, take: 300}),
      ]);

    const accountNameMap = new Map(accounts.map((a) => [a.id, a.name]));

    let receivedInflowsCents = 0;
    let paidOutflowsCents = 0;

    const bucketTotals = buckets.map((b) => ({
      key: b.key,
      label: b.label,
      start: b.start,
      end: b.end,
      inflowsCents: 0,
      outflowsCents: 0,
      netCents: 0,
    }));

    const expenseByCategoryMap = new Map<string, number>();
    const byCostCenterMap = new Map<string, {label: string; inflowsCents: number; outflowsCents: number}>();

    for (const mov of periodMovements) {
      if (mov.isReversed) continue;
      // Transferências entre contas internas não alteram o resultado consolidado da loja
      if (mov.movementType === 'TRANSFER_IN' || mov.movementType === 'TRANSFER_OUT') {
        continue;
      }
      if (mov.movementType === 'OPENING_BALANCE') {
        continue;
      }

      if (mov.direction === 'IN') {
        receivedInflowsCents += mov.amountCents;
      } else {
        paidOutflowsCents += mov.amountCents;
      }

      const bucket = bucketTotals.find((b) => mov.movementDate >= b.start && mov.movementDate <= b.end);
      if (bucket) {
        if (mov.direction === 'IN') {
          bucket.inflowsCents += mov.amountCents;
        } else {
          bucket.outflowsCents += mov.amountCents;
        }
        bucket.netCents = bucket.inflowsCents - bucket.outflowsCents;
      }

      if (mov.direction === 'OUT') {
        const catLabel = mov.category?.name ?? 'Sem categoria';
        expenseByCategoryMap.set(catLabel, (expenseByCategoryMap.get(catLabel) ?? 0) + mov.amountCents);
      }

      const ccLabel = mov.costCenter?.name ?? 'Geral da Loja';
      const ccAgg = byCostCenterMap.get(ccLabel) ?? {label: ccLabel, inflowsCents: 0, outflowsCents: 0};
      if (mov.direction === 'IN') ccAgg.inflowsCents += mov.amountCents;
      else ccAgg.outflowsCents += mov.amountCents;
      byCostCenterMap.set(ccLabel, ccAgg);
    }

    let openReceivableCents = 0;
    let openPayableCents = 0;
    let overdueReceivableCents = 0;
    let overduePayableCents = 0;

    for (const inst of openInstallments) {
      const rem = Math.max(0, inst.amountCents - inst.paidCents);
      const effective = resolveEffectiveInstallmentStatus(inst.status, inst.dueDate, referenceDate);
      if (inst.entry.kind === 'RECEIVABLE') {
        openReceivableCents += rem;
        if (effective === 'OVERDUE') overdueReceivableCents += rem;
      } else {
        openPayableCents += rem;
        if (effective === 'OVERDUE') overduePayableCents += rem;
      }
    }

    const consolidatedBalanceCents = accounts
      .filter((a) => a.active)
      .reduce((acc, a) => acc + a.balanceCents, 0);

    const recentMovementsAll = await prisma.financeCashMovement.findMany({
      where: query.accountId && query.accountId !== 'ALL' ? {accountId: query.accountId} : {},
      include: {
        account: {select: {id: true, name: true, accountType: true}},
        category: {select: {id: true, code: true, name: true}},
        costCenter: {select: {id: true, code: true, name: true}},
      },
      orderBy: [{movementDate: 'desc'}, {createdAt: 'desc'}],
      take: 80,
    });

    const expensesByCategory = Array.from(expenseByCategoryMap.entries())
      .map(([label, valueCents]) => ({label, valueCents}))
      .sort((a, b) => b.valueCents - a.valueCents)
      .slice(0, 8);

    const cashByCostCenter = Array.from(byCostCenterMap.values()).sort(
      (a, b) => b.inflowsCents + b.outflowsCents - (a.inflowsCents + a.outflowsCents),
    );

    return reply.status(200).send({
      period,
      referenceDate,
      rangeStart,
      rangeEnd,
      openingBalanceDate: openingSetting?.value ?? null,
      kpis: {
        receivedInflowsCents,
        paidOutflowsCents,
        netCashResultCents: receivedInflowsCents - paidOutflowsCents,
        consolidatedBalanceCents,
        openReceivableCents,
        openPayableCents,
        overdueReceivableCents,
        overduePayableCents,
      },
      series: bucketTotals,
      expensesByCategory,
      cashByCostCenter,
      accounts: accounts.map((a) => ({
        ...a,
        accountType: a.accountType as FinanceAccountType,
      })),
      costCenters,
      categories: categories.map((c) => ({
        ...c,
        type: c.type as FinanceCategoryType,
      })),
      movements: recentMovementsAll.map((m) => ({
        ...m,
        counterpartAccountName: m.counterpartAccountId
          ? accountNameMap.get(m.counterpartAccountId) ?? null
          : null,
        createdAt: m.createdAt.toISOString(),
      })),
    });
  });
}
