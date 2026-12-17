import type {Prisma, PrismaClient} from '@prisma/client';
import type {FastifyInstance} from 'fastify';
import {
  AppError,
  ErrorCode,
  formatCpfOrCnpj,
  formatPhoneBR,
  generateCsvText,
  isValidCNPJ,
  isValidCPF,
  normalizePhoneDigits,
  parseBRLToCents,
  stripDocument,
  SYSTEM_CONSTANTS,
} from '@zinc/shared';
import {z} from 'zod';
import {writeAuditLog} from '../security/audit.js';
import {requireAuth, requirePermission} from '../security/auth-middleware.js';

const customerEmailInputSchema = z.object({
  email: z.string().trim().max(160).email('E-mail do cliente inválido.').toLowerCase(),
  label: z.string().trim().max(40).optional().nullable(),
  isPrimary: z.boolean().optional(),
});

const customerPhoneInputSchema = z.object({
  phone: z.string().trim().min(8, 'Informe um telefone válido (mínimo 8 dígitos).').max(30),
  label: z.string().trim().max(40).optional().nullable(),
  isWhatsapp: z.boolean().optional(),
  isPrimary: z.boolean().optional(),
});

const customerAddressInputSchema = z.object({
  addressType: z
    .enum(['ENTREGA_MONTAGEM', 'COBRANCA', 'RESIDENCIAL', 'COMERCIAL'])
    .default('ENTREGA_MONTAGEM'),
  zipCode: z.string().trim().max(15).optional().nullable(),
  street: z.string().trim().min(2, 'Informe o logradouro.').max(160),
  number: z.string().trim().min(1, 'Informe o número.').max(30),
  complement: z.string().trim().max(80).optional().nullable(),
  neighborhood: z.string().trim().min(2, 'Informe o bairro.').max(80),
  city: z.string().trim().min(2, 'Informe a cidade.').max(100),
  state: z.string().trim().length(2, 'Informe a UF com 2 letras.').toUpperCase(),
  referencePoint: z.string().trim().max(160).optional().nullable(),
  isPrimary: z.boolean().optional(),
});

const customerPayloadSchema = z.object({
  personType: z.enum(['PF', 'PJ']).default('PF'),
  name: z.string().trim().min(2, 'Informe o nome ou razão social do cliente.').max(160),
  tradeName: z.string().trim().max(120).optional().nullable(),
  document: z.string().trim().max(40).optional().nullable(),
  rgIe: z.string().trim().max(40).optional().nullable(),
  birthDate: z.string().trim().max(20).optional().nullable(),
  origin: z.string().trim().max(60).optional().nullable(),
  tags: z.array(z.string().trim().min(1).max(32)).max(20).optional().default([]),
  creditLimitCents: z
    .number()
    .int()
    .min(0, 'O limite de crédito não pode ser negativo.')
    .max(SYSTEM_CONSTANTS.MAX_MONEY_CENTS)
    .default(0),
  status: z
    .enum(['ACTIVE', 'BLOCKED_DEFAULT', 'RESTRICTED_DAMAGE', 'INACTIVE'])
    .default('ACTIVE'),
  notes: z.string().trim().max(2000).optional().nullable(),
  emails: z.array(customerEmailInputSchema).max(10).optional().default([]),
  phones: z.array(customerPhoneInputSchema).max(10).optional().default([]),
  addresses: z.array(customerAddressInputSchema).max(10).optional().default([]),
  confirmDuplicate: z.boolean().optional().default(false),
});

const customerImportRowSchema = z.object({
  rowNumber: z.number().int().min(1).max(100_000),
  personType: z.enum(['PF', 'PJ']).optional(),
  name: z.string().trim().max(160),
  tradeName: z.string().trim().max(120).optional().nullable(),
  document: z.string().trim().max(40).optional().nullable(),
  rgIe: z.string().trim().max(40).optional().nullable(),
  birthDate: z.string().trim().max(20).optional().nullable(),
  email: z.string().trim().max(160).optional().nullable(),
  phone: z.string().trim().max(30).optional().nullable(),
  isWhatsapp: z.boolean().optional(),
  zipCode: z.string().trim().max(15).optional().nullable(),
  street: z.string().trim().max(160).optional().nullable(),
  number: z.string().trim().max(30).optional().nullable(),
  neighborhood: z.string().trim().max(80).optional().nullable(),
  city: z.string().trim().max(100).optional().nullable(),
  state: z.string().trim().max(10).optional().nullable(),
  origin: z.string().trim().max(60).optional().nullable(),
  tags: z.string().trim().max(300).optional().nullable(),
  creditLimit: z.union([z.string().max(40), z.number()]).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
});

const customerImportPayloadSchema = z.object({
  rows: z.array(customerImportRowSchema).min(1).max(1000),
  skipDuplicates: z.boolean().optional().default(true),
});

function parseTagsJson(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((v) => String(v)) : [];
  } catch {
    return [];
  }
}

function validateAndNormalizeDocument(
  personType: 'PF' | 'PJ',
  rawDoc: string | null | undefined,
): {formatted: string | null; normalized: string | null} {
  const clean = (rawDoc ?? '').trim();
  if (!clean) return {formatted: null, normalized: null};
  const digits = stripDocument(clean);
  if (personType === 'PF') {
    if (!isValidCPF(digits)) {
      throw new AppError({
        code: ErrorCode.INVALID_DOCUMENT,
        message: 'O CPF informado para o cliente é inválido.',
      });
    }
  } else if (!isValidCNPJ(digits)) {
    throw new AppError({
      code: ErrorCode.INVALID_DOCUMENT,
      message: 'O CNPJ informado para o cliente é inválido.',
    });
  }
  return {
    formatted: formatCpfOrCnpj(digits),
    normalized: digits,
  };
}

async function findDuplicateCustomers(
  prisma: PrismaClient,
  params: {
    documentNormalized: string | null;
    phoneNormalizedList: string[];
    excludeId?: string;
  },
) {
  const conditions: Prisma.CustomerWhereInput[] = [];
  if (params.documentNormalized) {
    conditions.push({documentNormalized: params.documentNormalized});
  }
  if (params.phoneNormalizedList.length > 0) {
    conditions.push({
      phones: {
        some: {
          phoneNormalized: {in: params.phoneNormalizedList},
        },
      },
    });
  }
  if (conditions.length === 0) return [];

  const matches = await prisma.customer.findMany({
    where: {
      active: true,
      ...(params.excludeId ? {id: {not: params.excludeId}} : {}),
      OR: conditions,
    },
    include: {
      phones: true,
    },
    take: 5,
  });

  return matches.map((m) => ({
    id: m.id,
    name: m.name,
    document: m.document,
    status: m.status,
    phones: m.phones.map((p) => p.phone),
    matchedByDocument: Boolean(
      params.documentNormalized && m.documentNormalized === params.documentNormalized,
    ),
    matchedByPhone: m.phones.some((p) => params.phoneNormalizedList.includes(p.phoneNormalized)),
  }));
}

function serializeCustomer(
  c: Prisma.CustomerGetPayload<{
    include: {emails: true; phones: true; addresses: true};
  }>,
  attachmentCount = 0,
) {
  return {
    id: c.id,
    personType: c.personType as 'PF' | 'PJ',
    name: c.name,
    tradeName: c.tradeName,
    document: c.document,
    rgIe: c.rgIe,
    birthDate: c.birthDate,
    origin: c.origin,
    tags: parseTagsJson(c.tagsJson),
    creditLimitCents: c.creditLimitCents,
    creditBalanceCents: c.creditBalanceCents,
    status: c.status,
    notes: c.notes,
    active: c.active,
    emails: c.emails,
    phones: c.phones,
    addresses: c.addresses,
    attachmentCount,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

export function registerCustomerRoutes(app: FastifyInstance, prisma: PrismaClient): void {
  // Busca rápida para Caixa PDV e atendimento
  app.get(
    '/api/v1/customers/quick-search',
    {preHandler: requireAuth(prisma)},
    async (request, reply) => {
      const actor = request.authUser!;
      if (
        !actor.isOwner &&
        !actor.permissionSet.has('customers:view') &&
        !actor.permissionSet.has('pos:operate')
      ) {
        throw new AppError({
          code: ErrorCode.FORBIDDEN,
          message: 'Você não possui permissão para pesquisar clientes.',
          statusCode: 403,
        });
      }

      const query = request.query as {q?: string; limit?: string};
      const term = (query.q ?? '').trim();
      const digits = stripDocument(term);
      const limit = Math.min(25, Math.max(1, Number(query.limit ?? 12) || 12));

      const where: Prisma.CustomerWhereInput = {
        active: true,
        ...(term
          ? {
              OR: [
                {name: {contains: term}},
                {tradeName: {contains: term}},
                {document: {contains: term}},
                ...(digits.length >= 3
                  ? [
                      {documentNormalized: {contains: digits}},
                      {phones: {some: {phoneNormalized: {contains: digits}}}},
                    ]
                  : []),
                {emails: {some: {email: {contains: term}}}},
              ],
            }
          : {}),
      };

      const rows = await prisma.customer.findMany({
        where,
        include: {phones: true, emails: true, addresses: true},
        orderBy: [{updatedAt: 'desc'}, {name: 'asc'}],
        take: limit,
      });

      return reply.status(200).send({
        customers: rows.map((r) => serializeCustomer(r)),
      });
    },
  );

  // Checagem preventiva de duplicidade dentro da empresa
  app.get(
    '/api/v1/customers/check-duplicate',
    {preHandler: requirePermission(prisma, 'customers:view')},
    async (request, reply) => {
      const query = request.query as {
        document?: string;
        phones?: string;
        excludeId?: string;
      };
      const docDigits = stripDocument(query.document ?? '');
      const phoneList = (query.phones ?? '')
        .split(',')
        .map((p) => normalizePhoneDigits(p))
        .filter((d) => d.length >= 8);

      const duplicates = await findDuplicateCustomers(prisma, {
        documentNormalized: docDigits.length >= 11 ? docDigits : null,
        phoneNormalizedList: phoneList,
        excludeId: query.excludeId,
      });

      return reply.status(200).send({
        hasDuplicate: duplicates.length > 0,
        duplicates,
      });
    },
  );

  // Listagem completa de clientes com filtros
  app.get(
    '/api/v1/customers',
    {preHandler: requirePermission(prisma, 'customers:view')},
    async (request, reply) => {
      const query = request.query as {
        search?: string;
        status?: string;
        personType?: string;
        origin?: string;
        includeInactive?: string;
      };

      const search = (query.search ?? '').trim();
      const digits = stripDocument(search);
      const includeInactive = query.includeInactive === 'true';

      const where: Prisma.CustomerWhereInput = {
        ...(includeInactive ? {} : {active: true}),
        ...(query.status && query.status !== 'ALL' ? {status: query.status} : {}),
        ...(query.personType && query.personType !== 'ALL'
          ? {personType: query.personType}
          : {}),
        ...(query.origin && query.origin !== 'ALL' ? {origin: query.origin} : {}),
        ...(search
          ? {
              OR: [
                {name: {contains: search}},
                {tradeName: {contains: search}},
                {document: {contains: search}},
                {notes: {contains: search}},
                ...(digits.length >= 3
                  ? [
                      {documentNormalized: {contains: digits}},
                      {phones: {some: {phoneNormalized: {contains: digits}}}},
                    ]
                  : []),
                {emails: {some: {email: {contains: search}}}},
              ],
            }
          : {}),
      };

      const customers = await prisma.customer.findMany({
        where,
        include: {
          emails: true,
          phones: true,
          addresses: true,
        },
        orderBy: [{active: 'desc'}, {name: 'asc'}],
        take: 300,
      });

      const counts = await prisma.attachment.groupBy({
        by: ['entityId'],
        where: {
          entityType: 'CUSTOMER',
          entityId: {in: customers.map((c) => c.id)},
        },
        _count: {_all: true},
      });
      const countMap = new Map(counts.map((c) => [c.entityId, c._count._all]));

      return reply.status(200).send({
        customers: customers.map((c) => serializeCustomer(c, countMap.get(c.id) ?? 0)),
      });
    },
  );

  // Exportação CSV UTF-8 com BOM
  app.get(
    '/api/v1/customers/export.csv',
    {preHandler: requirePermission(prisma, 'customers:view')},
    async (_request, reply) => {
      const customers = await prisma.customer.findMany({
        where: {active: true},
        include: {emails: true, phones: true, addresses: true},
        orderBy: {name: 'asc'},
        take: 5000,
      });

      const headers = [
        'Tipo',
        'Nome / Razão Social',
        'Nome Fantasia / Apelido',
        'CPF / CNPJ',
        'RG / IE',
        'Nascimento',
        'E-mail Principal',
        'Telefone Principal',
        'WhatsApp',
        'CEP',
        'Logradouro',
        'Número',
        'Bairro',
        'Cidade',
        'UF',
        'Origem',
        'Tags',
        'Limite de Crédito (R$)',
        'Status',
        'Observações',
      ];

      const rows = customers.map((c) => {
        const primaryEmail = c.emails.find((e) => e.isPrimary) ?? c.emails[0];
        const primaryPhone = c.phones.find((p) => p.isPrimary) ?? c.phones[0];
        const primaryAddr = c.addresses.find((a) => a.isPrimary) ?? c.addresses[0];
        return [
          c.personType,
          c.name,
          c.tradeName ?? '',
          c.document ?? '',
          c.rgIe ?? '',
          c.birthDate ?? '',
          primaryEmail?.email ?? '',
          primaryPhone?.phone ?? '',
          primaryPhone?.isWhatsapp ? 'SIM' : 'NÃO',
          primaryAddr?.zipCode ?? '',
          primaryAddr?.street ?? '',
          primaryAddr?.number ?? '',
          primaryAddr?.neighborhood ?? '',
          primaryAddr?.city ?? '',
          primaryAddr?.state ?? '',
          c.origin ?? '',
          parseTagsJson(c.tagsJson).join(', '),
          (c.creditLimitCents / 100).toFixed(2).replace('.', ','),
          c.status,
          c.notes ?? '',
        ];
      });

      const csv = generateCsvText(headers, rows);
      return reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', 'attachment; filename="clientes-zinc-decoracoes.csv"')
        .send(csv);
    },
  );

  // Detalhe do cliente
  app.get(
    '/api/v1/customers/:id',
    {preHandler: requirePermission(prisma, 'customers:view')},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const customer = await prisma.customer.findUnique({
        where: {id},
        include: {emails: true, phones: true, addresses: true},
      });
      if (!customer) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Cliente não encontrado.'});
      }

      const attachmentCount = await prisma.attachment.count({
        where: {entityType: 'CUSTOMER', entityId: id},
      });

      return reply.status(200).send({
        customer: serializeCustomer(customer, attachmentCount),
      });
    },
  );

  // Aba Histórico do cliente (alimentada por orçamentos, locações, financeiro, anexos e auditoria)
  app.get(
    '/api/v1/customers/:id/history',
    {preHandler: requirePermission(prisma, 'customers:view')},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const customer = await prisma.customer.findUnique({where: {id}});
      if (!customer) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Cliente não encontrado.'});
      }

      const [attachments, auditLogs, quotes, rentals, customOrders, financeEntries, contracts, posSales] =
        await Promise.all([
          prisma.attachment.findMany({
            where: {entityType: 'CUSTOMER', entityId: id},
            orderBy: {createdAt: 'desc'},
            take: 100,
          }),
          prisma.auditLog.findMany({
            where: {entityType: 'Customer', entityId: id},
            orderBy: {createdAt: 'desc'},
            take: 50,
          }),
          prisma.rentalQuote.findMany({
            where: {customerId: id},
            orderBy: {createdAt: 'desc'},
            take: 50,
          }),
          prisma.rentalOrder.findMany({
            where: {customerId: id},
            include: {allocations: {select: {unitAssetCode: true}}},
            orderBy: {createdAt: 'desc'},
            take: 50,
          }),
          prisma.customOrder.findMany({
            where: {customerId: id},
            orderBy: {createdAt: 'desc'},
            take: 50,
          }),
          prisma.financeEntry.findMany({
            where: {customerId: id, kind: 'RECEIVABLE', cancelledAt: null},
            include: {installments: true},
            orderBy: {createdAt: 'desc'},
            take: 50,
          }),
          prisma.contract.findMany({
            where: {customerId: id},
            orderBy: {createdAt: 'desc'},
            take: 50,
          }),
          prisma.posSale.findMany({
            where: {customerId: id},
            include: {items: {select: {id: true, name: true, quantity: true}}},
            orderBy: {createdAt: 'desc'},
            take: 50,
          }),
        ]);

      let totalSpentCents = 0;
      let pendingCents = 0;
      const payments: Array<{
        id: string;
        code: string;
        description: string;
        totalCents: number;
        paidCents: number;
        issueDate: string;
      }> = [];

      for (const entry of financeEntries) {
        const entryPaid = entry.installments.reduce((acc, inst) => acc + inst.paidCents, 0);
        const entryOpen = entry.installments.reduce(
          (acc, inst) => acc + Math.max(0, inst.amountCents - inst.paidCents),
          0,
        );
        totalSpentCents += entryPaid;
        pendingCents += entryOpen;
        payments.push({
          id: entry.id,
          code: entry.code,
          description: entry.description,
          totalCents: entry.totalCents,
          paidCents: entryPaid,
          issueDate: entry.issueDate,
        });
      }

      const rentalsActiveCount = rentals.filter(
        (r) => !['CLOSED', 'CANCELLED'].includes(r.status),
      ).length;
      const rentalsCompletedCount = rentals.filter((r) => r.status === 'CLOSED').length;

      return reply.status(200).send({
        customerId: id,
        creditBalanceCents: customer.creditBalanceCents,
        summary: {
          totalSpentCents,
          pendingCents,
          quotesCount: quotes.length,
          contractsCount: contracts.length,
          posSalesCount: posSales.filter((s) => s.status !== 'CANCELLED').length,
          rentalsActiveCount,
          rentalsCompletedCount,
          customOrdersCount: customOrders.filter((co) => co.stage !== 'CANCELLED').length,
          paymentsCount: payments.length,
          attachmentsCount: attachments.length,
        },
        quotes: quotes.map((q) => ({
          id: q.id,
          code: q.code,
          status: q.status,
          pickupDate: q.pickupDate,
          returnDate: q.returnDate,
          totalCents: q.totalCents,
        })),
        contracts: contracts.map((c) => ({
          id: c.id,
          code: c.code,
          contractType: c.contractType,
          status: c.status,
          pickupDate: c.pickupDate,
          returnDate: c.returnDate,
          totalCents: c.totalCents,
          signedAt: c.signedAt?.toISOString() ?? null,
        })),
        posSales: posSales.map((s) => ({
          id: s.id,
          code: s.code,
          kind: s.kind,
          status: s.status,
          totalCents: s.totalCents,
          itemsCount: s.items.length,
          createdAt: s.createdAt.toISOString(),
        })),
        rentals: rentals.map((r) => ({
          id: r.id,
          code: r.code,
          status: r.status,
          pickupDate: r.pickupDate,
          returnDate: r.returnDate,
          totalCents: r.totalCents,
          unitsCount: r.allocations.length,
        })),
        customOrders: customOrders.map((co) => ({
          id: co.id,
          code: co.code,
          orderType: co.orderType,
          stage: co.stage,
          title: co.title,
          dueDate: co.dueDate,
          dueTime: co.dueTime,
          totalCents: co.totalCents,
          signalPaidCents: co.signalPaidCents,
          remainingCents: co.remainingCents,
        })),
        payments,
        auditEvents: auditLogs.map((a) => ({
          id: a.id,
          action: a.action,
          summary: a.summary,
          actorName: a.actorName,
          createdAt: a.createdAt.toISOString(),
        })),
      });
    },
  );

  // Cadastro de cliente
  app.post(
    '/api/v1/customers',
    {preHandler: requirePermission(prisma, 'customers:create')},
    async (request, reply) => {
      const parsed = customerPayloadSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados de cliente inválidos.',
          details: parsed.error.issues,
        });
      }

      const data = parsed.data;
      const {formatted: formattedDoc, normalized: normalizedDoc} = validateAndNormalizeDocument(
        data.personType,
        data.document,
      );

      const primaryPhoneIdx = Math.max(
        0,
        data.phones.findIndex((x) => x.isPrimary),
      );
      const primaryEmailIdx = Math.max(
        0,
        data.emails.findIndex((x) => x.isPrimary),
      );
      const primaryAddressIdx = Math.max(
        0,
        data.addresses.findIndex((x) => x.isPrimary),
      );

      const normalizedPhones = data.phones.map((p, idx) => ({
        phone: formatPhoneBR(p.phone),
        phoneNormalized: normalizePhoneDigits(p.phone),
        label: p.label || null,
        isWhatsapp: Boolean(p.isWhatsapp),
        isPrimary: idx === primaryPhoneIdx,
      }));

      for (const ph of normalizedPhones) {
        if (ph.phoneNormalized.length < 8) {
          throw new AppError({
            code: ErrorCode.VALIDATION_ERROR,
            message: `O telefone "${ph.phone}" precisa ter pelo menos 8 números.`,
          });
        }
      }

      const duplicates = await findDuplicateCustomers(prisma, {
        documentNormalized: normalizedDoc,
        phoneNormalizedList: normalizedPhones.map((p) => p.phoneNormalized),
      });

      if (duplicates.length > 0 && !data.confirmDuplicate) {
        const first = duplicates[0]!;
        const reason = first.matchedByDocument ? 'CPF/CNPJ' : 'telefone';
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: `Já existe um cliente cadastrado nesta empresa com o mesmo ${reason}: ${first.name}.`,
          details: {duplicateMatches: duplicates},
        });
      }

      const actor = request.authUser!;
      const created = await prisma.customer.create({
        data: {
          personType: data.personType,
          name: data.name,
          tradeName: data.tradeName || null,
          document: formattedDoc,
          documentNormalized: normalizedDoc,
          rgIe: data.rgIe || null,
          birthDate: data.personType === 'PF' ? data.birthDate || null : null,
          origin: data.origin || null,
          tagsJson: JSON.stringify(data.tags),
          creditLimitCents: data.creditLimitCents,
          status: data.status,
          notes: data.notes || null,
          active: data.status !== 'INACTIVE',
          emails: {
            create: data.emails.map((e, idx) => ({
              email: e.email,
              label: e.label || null,
              isPrimary: idx === primaryEmailIdx,
            })),
          },
          phones: {
            create: normalizedPhones,
          },
          addresses: {
            create: data.addresses.map((a, idx) => ({
              addressType: a.addressType,
              zipCode: a.zipCode || null,
              street: a.street,
              number: a.number,
              complement: a.complement || null,
              neighborhood: a.neighborhood,
              city: a.city,
              state: a.state,
              referencePoint: a.referencePoint || null,
              isPrimary: idx === primaryAddressIdx,
            })),
          },
        },
        include: {emails: true, phones: true, addresses: true},
      });

      await writeAuditLog(prisma, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'CUSTOMER_CREATED',
        entityType: 'Customer',
        entityId: created.id,
        summary: `Cliente "${created.name}" (${created.personType}) cadastrado.`,
        after: {id: created.id, name: created.name, personType: created.personType, status: created.status},
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(201).send({customer: serializeCustomer(created, 0)});
    },
  );

  // Atualização de cliente
  app.put(
    '/api/v1/customers/:id',
    {preHandler: requirePermission(prisma, 'customers:edit')},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const before = await prisma.customer.findUnique({
        where: {id},
        include: {emails: true, phones: true, addresses: true},
      });
      if (!before) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Cliente não encontrado.'});
      }

      const parsed = customerPayloadSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados de cliente inválidos.',
          details: parsed.error.issues,
        });
      }

      const data = parsed.data;
      const {formatted: formattedDoc, normalized: normalizedDoc} = validateAndNormalizeDocument(
        data.personType,
        data.document,
      );

      const primaryPhoneIdx = Math.max(
        0,
        data.phones.findIndex((x) => x.isPrimary),
      );
      const primaryEmailIdx = Math.max(
        0,
        data.emails.findIndex((x) => x.isPrimary),
      );
      const primaryAddressIdx = Math.max(
        0,
        data.addresses.findIndex((x) => x.isPrimary),
      );

      const normalizedPhones = data.phones.map((p, idx) => ({
        phone: formatPhoneBR(p.phone),
        phoneNormalized: normalizePhoneDigits(p.phone),
        label: p.label || null,
        isWhatsapp: Boolean(p.isWhatsapp),
        isPrimary: idx === primaryPhoneIdx,
      }));

      for (const ph of normalizedPhones) {
        if (ph.phoneNormalized.length < 8) {
          throw new AppError({
            code: ErrorCode.VALIDATION_ERROR,
            message: `O telefone "${ph.phone}" precisa ter pelo menos 8 números.`,
          });
        }
      }

      const duplicates = await findDuplicateCustomers(prisma, {
        documentNormalized: normalizedDoc,
        phoneNormalizedList: normalizedPhones.map((p) => p.phoneNormalized),
        excludeId: id,
      });

      if (duplicates.length > 0 && !data.confirmDuplicate) {
        const first = duplicates[0]!;
        const reason = first.matchedByDocument ? 'CPF/CNPJ' : 'telefone';
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: `Outro cliente ativo já utiliza este ${reason}: ${first.name}.`,
          details: {duplicateMatches: duplicates},
        });
      }

      const updated = await prisma.$transaction(async (tx) => {
        await tx.customerEmail.deleteMany({where: {customerId: id}});
        await tx.customerPhone.deleteMany({where: {customerId: id}});
        await tx.customerAddress.deleteMany({where: {customerId: id}});

        return tx.customer.update({
          where: {id},
          data: {
            personType: data.personType,
            name: data.name,
            tradeName: data.tradeName || null,
            document: formattedDoc,
            documentNormalized: normalizedDoc,
            rgIe: data.rgIe || null,
            birthDate: data.personType === 'PF' ? data.birthDate || null : null,
            origin: data.origin || null,
            tagsJson: JSON.stringify(data.tags),
            creditLimitCents: data.creditLimitCents,
            status: data.status,
            notes: data.notes || null,
            active: data.status !== 'INACTIVE',
            emails: {
              create: data.emails.map((e, idx) => ({
                email: e.email,
                label: e.label || null,
                isPrimary: idx === primaryEmailIdx,
              })),
            },
            phones: {
              create: normalizedPhones,
            },
            addresses: {
              create: data.addresses.map((a, idx) => ({
                addressType: a.addressType,
                zipCode: a.zipCode || null,
                street: a.street,
                number: a.number,
                complement: a.complement || null,
                neighborhood: a.neighborhood,
                city: a.city,
                state: a.state,
                referencePoint: a.referencePoint || null,
                isPrimary: idx === primaryAddressIdx,
              })),
            },
          },
          include: {emails: true, phones: true, addresses: true},
        });
      });

      const actor = request.authUser!;
      await writeAuditLog(prisma, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'CUSTOMER_UPDATED',
        entityType: 'Customer',
        entityId: updated.id,
        summary: `Cadastro do cliente "${updated.name}" atualizado (status: ${updated.status}).`,
        before: {name: before.name, status: before.status, creditLimitCents: before.creditLimitCents},
        after: {name: updated.name, status: updated.status, creditLimitCents: updated.creditLimitCents},
        ipAddress: request.ip,
        requestId: request.id,
      });

      const attachmentCount = await prisma.attachment.count({
        where: {entityType: 'CUSTOMER', entityId: id},
      });

      return reply.status(200).send({customer: serializeCustomer(updated, attachmentCount)});
    },
  );

  // Exclusão lógica de cliente
  app.delete(
    '/api/v1/customers/:id',
    {preHandler: requirePermission(prisma, 'customers:delete')},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const before = await prisma.customer.findUnique({where: {id}});
      if (!before) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Cliente não encontrado.'});
      }

      const updated = await prisma.customer.update({
        where: {id},
        data: {active: false, status: 'INACTIVE'},
        include: {emails: true, phones: true, addresses: true},
      });

      const actor = request.authUser!;
      await writeAuditLog(prisma, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'CUSTOMER_DEACTIVATED',
        entityType: 'Customer',
        entityId: updated.id,
        summary: `Cliente "${updated.name}" inativado (exclusão lógica).`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(200).send({customer: serializeCustomer(updated)});
    },
  );

  // Importação em lote de clientes (CSV / Excel já mapeado no assistente)
  app.post(
    '/api/v1/customers/import',
    {preHandler: requirePermission(prisma, 'customers:create')},
    async (request, reply) => {
      const parsed = customerImportPayloadSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados inválidos para importação de clientes.',
        });
      }

      const errors: Array<{rowNumber: number; name: string; reason: string}> = [];
      let importedCount = 0;
      let skippedDuplicates = 0;

      for (const row of parsed.data.rows) {
        if (!row.name || row.name.trim().length < 2) {
          errors.push({
            rowNumber: row.rowNumber,
            name: row.name || '-',
            reason: 'Nome / Razão Social obrigatório (mínimo 2 caracteres).',
          });
          continue;
        }

        const docDigits = stripDocument(row.document ?? '');
        const inferredType: 'PF' | 'PJ' =
          row.personType ?? (docDigits.length === 14 ? 'PJ' : 'PF');

        let formattedDoc: string | null = null;
        let normalizedDoc: string | null = null;
        if (docDigits) {
          const valid = inferredType === 'PJ' ? isValidCNPJ(docDigits) : isValidCPF(docDigits);
          if (!valid) {
            errors.push({
              rowNumber: row.rowNumber,
              name: row.name,
              reason: `${inferredType === 'PJ' ? 'CNPJ' : 'CPF'} inválido: "${row.document}".`,
            });
            continue;
          }
          formattedDoc = formatCpfOrCnpj(docDigits);
          normalizedDoc = docDigits;
        }

        const phoneDigits = normalizePhoneDigits(row.phone ?? '');
        if (row.phone && phoneDigits.length > 0 && phoneDigits.length < 8) {
          errors.push({
            rowNumber: row.rowNumber,
            name: row.name,
            reason: `Telefone inválido: "${row.phone}".`,
          });
          continue;
        }

        if (row.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) {
          errors.push({
            rowNumber: row.rowNumber,
            name: row.name,
            reason: `E-mail inválido: "${row.email}".`,
          });
          continue;
        }

        const duplicates = await findDuplicateCustomers(prisma, {
          documentNormalized: normalizedDoc,
          phoneNormalizedList: phoneDigits.length >= 8 ? [phoneDigits] : [],
        });

        if (duplicates.length > 0) {
          if (parsed.data.skipDuplicates) {
            skippedDuplicates++;
            errors.push({
              rowNumber: row.rowNumber,
              name: row.name,
              reason: `Duplicidade detectada nesta empresa (já existe "${duplicates[0]!.name}").`,
            });
            continue;
          }
        }

        let creditLimitCents = 0;
        if (row.creditLimit !== undefined && row.creditLimit !== null && String(row.creditLimit).trim()) {
          try {
            creditLimitCents = Math.max(0, parseBRLToCents(row.creditLimit));
          } catch {
            errors.push({
              rowNumber: row.rowNumber,
              name: row.name,
              reason: `Limite de crédito inválido: "${row.creditLimit}".`,
            });
            continue;
          }
        }

        const tags = (row.tags ?? '')
          .split(/[,;]/)
          .map((t) => t.trim())
          .filter(Boolean);

        const hasAddress = Boolean(row.street?.trim() && row.city?.trim() && row.state?.trim());

        await prisma.customer.create({
          data: {
            personType: inferredType,
            name: row.name.trim(),
            tradeName: row.tradeName || null,
            document: formattedDoc,
            documentNormalized: normalizedDoc,
            rgIe: row.rgIe || null,
            birthDate: inferredType === 'PF' ? row.birthDate || null : null,
            origin: row.origin || 'Importação de planilha',
            tagsJson: JSON.stringify(tags),
            creditLimitCents,
            status: 'ACTIVE',
            notes: row.notes || null,
            active: true,
            emails: row.email
              ? {
                  create: [{email: row.email.trim().toLowerCase(), label: 'Principal', isPrimary: true}],
                }
              : undefined,
            phones:
              phoneDigits.length >= 8
                ? {
                    create: [
                      {
                        phone: formatPhoneBR(phoneDigits),
                        phoneNormalized: phoneDigits,
                        label: 'Principal',
                        isWhatsapp: row.isWhatsapp ?? true,
                        isPrimary: true,
                      },
                    ],
                  }
                : undefined,
            addresses: hasAddress
              ? {
                  create: [
                    {
                      addressType: 'ENTREGA_MONTAGEM',
                      zipCode: row.zipCode || null,
                      street: row.street!.trim(),
                      number: row.number?.trim() || 'S/N',
                      neighborhood: row.neighborhood?.trim() || 'Centro',
                      city: row.city!.trim(),
                      state: row.state!.trim().slice(0, 2).toUpperCase(),
                      isPrimary: true,
                    },
                  ],
                }
              : undefined,
          },
        });

        importedCount++;
      }

      const actor = request.authUser!;
      await writeAuditLog(prisma, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'CUSTOMER_BULK_IMPORT',
        entityType: 'Customer',
        summary: `Importação de clientes concluída: ${importedCount} importado(s), ${errors.length} rejeitado(s)/ignorado(s).`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(200).send({
        totalRows: parsed.data.rows.length,
        importedCount,
        skippedDuplicates,
        errorCount: errors.length,
        errors,
      });
    },
  );
}
