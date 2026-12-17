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
  stripDocument,
} from '@zinc/shared';
import {z} from 'zod';
import {writeAuditLog} from '../security/audit.js';
import {requirePermission} from '../security/auth-middleware.js';

const supplierPayloadSchema = z.object({
  personType: z.enum(['PJ', 'PF']).default('PJ'),
  name: z.string().trim().min(2, 'Informe a razão social ou nome do fornecedor.').max(160),
  tradeName: z.string().trim().max(120).optional().nullable(),
  document: z.string().trim().max(40).optional().nullable(),
  stateRegistration: z.string().trim().max(40).optional().nullable(),
  contactName: z.string().trim().max(100).optional().nullable(),
  phone: z.string().trim().max(30).optional().nullable(),
  whatsapp: z.string().trim().max(30).optional().nullable(),
  email: z.string().trim().max(160).email('E-mail do fornecedor inválido.').optional().nullable().or(z.literal('')),
  website: z.string().trim().max(160).optional().nullable(),
  zipCode: z.string().trim().max(15).optional().nullable(),
  street: z.string().trim().max(140).optional().nullable(),
  number: z.string().trim().max(30).optional().nullable(),
  complement: z.string().trim().max(80).optional().nullable(),
  neighborhood: z.string().trim().max(80).optional().nullable(),
  city: z.string().trim().max(80).optional().nullable(),
  state: z.string().trim().max(2).optional().nullable(),
  paymentTerms: z.string().trim().max(140).optional().nullable(),
  categories: z.array(z.string().trim().min(1).max(60)).max(15).optional().default([]),
  rating: z.number().int().min(1).max(5).default(5),
  leadTimeDays: z.number().int().min(0).max(365).optional().nullable(),
  suppliedItemsText: z.string().trim().max(3000).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
});

const supplierImportRowSchema = z.object({
  rowNumber: z.number().int().min(1).max(100_000),
  personType: z.enum(['PF', 'PJ']).optional(),
  name: z.string().trim().max(160),
  tradeName: z.string().trim().max(120).optional().nullable(),
  document: z.string().trim().max(40).optional().nullable(),
  contactName: z.string().trim().max(100).optional().nullable(),
  phone: z.string().trim().max(30).optional().nullable(),
  whatsapp: z.string().trim().max(30).optional().nullable(),
  email: z.string().trim().max(160).optional().nullable(),
  paymentTerms: z.string().trim().max(140).optional().nullable(),
  categories: z.string().trim().max(300).optional().nullable(),
  rating: z.union([z.number().min(1).max(5), z.string().max(10)]).optional().nullable(),
  suppliedItemsText: z.string().trim().max(2000).optional().nullable(),
  city: z.string().trim().max(80).optional().nullable(),
  state: z.string().trim().max(10).optional().nullable(),
});

const supplierImportPayloadSchema = z.object({
  rows: z.array(supplierImportRowSchema).min(1).max(1000),
  skipDuplicates: z.boolean().optional().default(true),
});

function parseCategoriesJson(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((v) => String(v)) : [];
  } catch {
    return [];
  }
}

function validateSupplierDocument(personType: 'PF' | 'PJ', rawDoc: string | null | undefined) {
  const clean = (rawDoc ?? '').trim();
  if (!clean) return {formatted: null, normalized: null};
  const digits = stripDocument(clean);
  if (personType === 'PJ' && !isValidCNPJ(digits)) {
    throw new AppError({
      code: ErrorCode.INVALID_DOCUMENT,
      message: 'O CNPJ informado para o fornecedor é inválido.',
    });
  }
  if (personType === 'PF' && !isValidCPF(digits)) {
    throw new AppError({
      code: ErrorCode.INVALID_DOCUMENT,
      message: 'O CPF informado para o fornecedor é inválido.',
    });
  }
  return {
    formatted: formatCpfOrCnpj(digits),
    normalized: digits,
  };
}

function serializeSupplier(s: Prisma.SupplierGetPayload<object>, attachmentCount = 0) {
  return {
    id: s.id,
    personType: s.personType as 'PF' | 'PJ',
    name: s.name,
    tradeName: s.tradeName,
    document: s.document,
    stateRegistration: s.stateRegistration,
    contactName: s.contactName,
    phone: s.phone,
    whatsapp: s.whatsapp,
    email: s.email,
    website: s.website,
    zipCode: s.zipCode,
    street: s.street,
    number: s.number,
    complement: s.complement,
    neighborhood: s.neighborhood,
    city: s.city,
    state: s.state,
    paymentTerms: s.paymentTerms,
    categories: parseCategoriesJson(s.categoriesJson),
    rating: s.rating,
    leadTimeDays: s.leadTimeDays,
    suppliedItemsText: s.suppliedItemsText,
    notes: s.notes,
    active: s.active,
    attachmentCount,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
  };
}

export function registerSupplierRoutes(app: FastifyInstance, prisma: PrismaClient): void {
  app.get(
    '/api/v1/suppliers',
    {preHandler: requirePermission(prisma, 'suppliers:view')},
    async (request, reply) => {
      const query = request.query as {
        search?: string;
        category?: string;
        includeInactive?: string;
      };
      const search = (query.search ?? '').trim();
      const digits = stripDocument(search);
      const includeInactive = query.includeInactive === 'true';

      const suppliers = await prisma.supplier.findMany({
        where: {
          ...(includeInactive ? {} : {active: true}),
          ...(query.category && query.category !== 'ALL'
            ? {categoriesJson: {contains: query.category}}
            : {}),
          ...(search
            ? {
                OR: [
                  {name: {contains: search}},
                  {tradeName: {contains: search}},
                  {contactName: {contains: search}},
                  {suppliedItemsText: {contains: search}},
                  ...(digits.length >= 3 ? [{documentNormalized: {contains: digits}}] : []),
                ],
              }
            : {}),
        },
        orderBy: [{active: 'desc'}, {name: 'asc'}],
        take: 300,
      });

      const counts = await prisma.attachment.groupBy({
        by: ['entityId'],
        where: {
          entityType: 'SUPPLIER',
          entityId: {in: suppliers.map((s) => s.id)},
        },
        _count: {_all: true},
      });
      const countMap = new Map(counts.map((c) => [c.entityId, c._count._all]));

      return reply.status(200).send({
        suppliers: suppliers.map((s) => serializeSupplier(s, countMap.get(s.id) ?? 0)),
      });
    },
  );

  app.get(
    '/api/v1/suppliers/export.csv',
    {preHandler: requirePermission(prisma, 'suppliers:view')},
    async (_request, reply) => {
      const suppliers = await prisma.supplier.findMany({
        where: {active: true},
        orderBy: {name: 'asc'},
        take: 5000,
      });

      const headers = [
        'Tipo',
        'Razão Social / Nome',
        'Nome Fantasia',
        'CNPJ / CPF',
        'IE',
        'Contato Principal',
        'Telefone',
        'WhatsApp',
        'E-mail',
        'Condições de Pagamento',
        'Categorias',
        'Avaliação (1-5)',
        'Prazo Entrega (dias)',
        'Produtos que Fornece',
        'Cidade',
        'UF',
      ];

      const rows = suppliers.map((s) => [
        s.personType,
        s.name,
        s.tradeName ?? '',
        s.document ?? '',
        s.stateRegistration ?? '',
        s.contactName ?? '',
        s.phone ?? '',
        s.whatsapp ?? '',
        s.email ?? '',
        s.paymentTerms ?? '',
        parseCategoriesJson(s.categoriesJson).join(', '),
        s.rating,
        s.leadTimeDays ?? '',
        s.suppliedItemsText ?? '',
        s.city ?? '',
        s.state ?? '',
      ]);

      const csv = generateCsvText(headers, rows);
      return reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', 'attachment; filename="fornecedores-zinc-decoracoes.csv"')
        .send(csv);
    },
  );

  app.post(
    '/api/v1/suppliers',
    {preHandler: requirePermission(prisma, 'suppliers:create')},
    async (request, reply) => {
      const parsed = supplierPayloadSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados de fornecedor inválidos.',
        });
      }

      const data = parsed.data;
      const {formatted: formattedDoc, normalized: normalizedDoc} = validateSupplierDocument(
        data.personType,
        data.document,
      );

      if (normalizedDoc) {
        const dup = await prisma.supplier.findFirst({
          where: {active: true, documentNormalized: normalizedDoc},
        });
        if (dup) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: `Já existe um fornecedor ativo com este documento nesta empresa: ${dup.name}.`,
          });
        }
      }

      const created = await prisma.supplier.create({
        data: {
          personType: data.personType,
          name: data.name,
          tradeName: data.tradeName || null,
          document: formattedDoc,
          documentNormalized: normalizedDoc,
          stateRegistration: data.stateRegistration || null,
          contactName: data.contactName || null,
          phone: data.phone ? formatPhoneBR(data.phone) : null,
          whatsapp: data.whatsapp ? formatPhoneBR(data.whatsapp) : null,
          email: data.email ? data.email.toLowerCase() : null,
          website: data.website || null,
          zipCode: data.zipCode || null,
          street: data.street || null,
          number: data.number || null,
          complement: data.complement || null,
          neighborhood: data.neighborhood || null,
          city: data.city || null,
          state: data.state ? data.state.toUpperCase() : null,
          paymentTerms: data.paymentTerms || null,
          categoriesJson: JSON.stringify(data.categories),
          rating: data.rating,
          leadTimeDays: data.leadTimeDays ?? null,
          suppliedItemsText: data.suppliedItemsText || null,
          notes: data.notes || null,
          active: true,
        },
      });

      const actor = request.authUser!;
      await writeAuditLog(prisma, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'SUPPLIER_CREATED',
        entityType: 'Supplier',
        entityId: created.id,
        summary: `Fornecedor "${created.name}" cadastrado.`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(201).send({supplier: serializeSupplier(created, 0)});
    },
  );

  app.put(
    '/api/v1/suppliers/:id',
    {preHandler: requirePermission(prisma, 'suppliers:edit')},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const before = await prisma.supplier.findUnique({where: {id}});
      if (!before) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Fornecedor não encontrado.'});
      }

      const parsed = supplierPayloadSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados de fornecedor inválidos.',
        });
      }

      const data = parsed.data;
      const {formatted: formattedDoc, normalized: normalizedDoc} = validateSupplierDocument(
        data.personType,
        data.document,
      );

      if (normalizedDoc) {
        const dup = await prisma.supplier.findFirst({
          where: {active: true, documentNormalized: normalizedDoc, id: {not: id}},
        });
        if (dup) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: `Outro fornecedor ativo já utiliza este documento: ${dup.name}.`,
          });
        }
      }

      const updated = await prisma.supplier.update({
        where: {id},
        data: {
          personType: data.personType,
          name: data.name,
          tradeName: data.tradeName || null,
          document: formattedDoc,
          documentNormalized: normalizedDoc,
          stateRegistration: data.stateRegistration || null,
          contactName: data.contactName || null,
          phone: data.phone ? formatPhoneBR(data.phone) : null,
          whatsapp: data.whatsapp ? formatPhoneBR(data.whatsapp) : null,
          email: data.email ? data.email.toLowerCase() : null,
          website: data.website || null,
          zipCode: data.zipCode || null,
          street: data.street || null,
          number: data.number || null,
          complement: data.complement || null,
          neighborhood: data.neighborhood || null,
          city: data.city || null,
          state: data.state ? data.state.toUpperCase() : null,
          paymentTerms: data.paymentTerms || null,
          categoriesJson: JSON.stringify(data.categories),
          rating: data.rating,
          leadTimeDays: data.leadTimeDays ?? null,
          suppliedItemsText: data.suppliedItemsText || null,
          notes: data.notes || null,
        },
      });

      const actor = request.authUser!;
      await writeAuditLog(prisma, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'SUPPLIER_UPDATED',
        entityType: 'Supplier',
        entityId: updated.id,
        summary: `Fornecedor "${updated.name}" atualizado.`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      const attachmentCount = await prisma.attachment.count({
        where: {entityType: 'SUPPLIER', entityId: id},
      });

      return reply.status(200).send({supplier: serializeSupplier(updated, attachmentCount)});
    },
  );

  app.delete(
    '/api/v1/suppliers/:id',
    {preHandler: requirePermission(prisma, 'suppliers:delete')},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const before = await prisma.supplier.findUnique({where: {id}});
      if (!before) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Fornecedor não encontrado.'});
      }

      const updated = await prisma.supplier.update({
        where: {id},
        data: {active: false},
      });

      const actor = request.authUser!;
      await writeAuditLog(prisma, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'SUPPLIER_DEACTIVATED',
        entityType: 'Supplier',
        entityId: updated.id,
        summary: `Fornecedor "${updated.name}" inativado (exclusão lógica).`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(200).send({supplier: serializeSupplier(updated)});
    },
  );

  app.post(
    '/api/v1/suppliers/import',
    {preHandler: requirePermission(prisma, 'suppliers:create')},
    async (request, reply) => {
      const parsed = supplierImportPayloadSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados inválidos para importação de fornecedores.',
        });
      }

      const errors: Array<{rowNumber: number; name: string; reason: string}> = [];
      let importedCount = 0;

      for (const row of parsed.data.rows) {
        if (!row.name || row.name.trim().length < 2) {
          errors.push({
            rowNumber: row.rowNumber,
            name: row.name || '-',
            reason: 'Razão social / nome obrigatório.',
          });
          continue;
        }

        const docDigits = stripDocument(row.document ?? '');
        const inferredType: 'PF' | 'PJ' =
          row.personType ?? (docDigits.length === 11 ? 'PF' : 'PJ');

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

          const dup = await prisma.supplier.findFirst({
            where: {active: true, documentNormalized: normalizedDoc},
          });
          if (dup && parsed.data.skipDuplicates) {
            errors.push({
              rowNumber: row.rowNumber,
              name: row.name,
              reason: `Fornecedor já cadastrado com este documento (${dup.name}).`,
            });
            continue;
          }
        }

        if (row.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) {
          errors.push({
            rowNumber: row.rowNumber,
            name: row.name,
            reason: `E-mail inválido: "${row.email}".`,
          });
          continue;
        }

        const ratingNum = Math.min(5, Math.max(1, Math.round(Number(row.rating ?? 5) || 5)));
        const categories = (row.categories ?? '')
          .split(/[,;]/)
          .map((c) => c.trim())
          .filter(Boolean);

        const phoneNorm = row.phone ? normalizePhoneDigits(row.phone) : '';
        const whatsappNorm = row.whatsapp ? normalizePhoneDigits(row.whatsapp) : '';

        await prisma.supplier.create({
          data: {
            personType: inferredType,
            name: row.name.trim(),
            tradeName: row.tradeName || null,
            document: formattedDoc,
            documentNormalized: normalizedDoc,
            contactName: row.contactName || null,
            phone: phoneNorm ? formatPhoneBR(phoneNorm) : null,
            whatsapp: whatsappNorm ? formatPhoneBR(whatsappNorm) : null,
            email: row.email ? row.email.trim().toLowerCase() : null,
            paymentTerms: row.paymentTerms || null,
            categoriesJson: JSON.stringify(categories),
            rating: ratingNum,
            suppliedItemsText: row.suppliedItemsText || null,
            city: row.city || null,
            state: row.state ? row.state.trim().slice(0, 2).toUpperCase() : null,
            active: true,
          },
        });

        importedCount++;
      }

      const actor = request.authUser!;
      await writeAuditLog(prisma, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'SUPPLIER_BULK_IMPORT',
        entityType: 'Supplier',
        summary: `Importação de fornecedores concluída: ${importedCount} importado(s), ${errors.length} rejeitado(s)/ignorado(s).`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(200).send({
        totalRows: parsed.data.rows.length,
        importedCount,
        errorCount: errors.length,
        errors,
      });
    },
  );
}
