import type {PrismaClient} from '@prisma/client';
import type {FastifyInstance} from 'fastify';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {AppError, ErrorCode, sanitizeFilenameForHeader, SYSTEM_CONSTANTS} from '@zinc/shared';
import {z} from 'zod';
import type {DataPaths} from '../paths.js';
import {writeAuditLog} from '../security/audit.js';
import {requireAuth, type AuthenticatedActor} from '../security/auth-middleware.js';

const ALLOWED_ENTITY_TYPES = new Set([
  'CUSTOMER',
  'SUPPLIER',
  'EMPLOYEE',
  'PAYMENT',
  'EXPENSE',
  'FINANCE_ENTRY',
  'FINANCE_INSTALLMENT',
  'CONTRACT',
  'RENTAL',
  'ORDER',
  'QUOTE',
  'PRODUCT',
  'RENTAL_MODEL',
  'KIT',
  'SERVICE',
  'ASSET',
  'PURCHASE_ORDER',
  'OTHER',
]);

const ALLOWED_CATEGORIES = new Set([
  'DOCUMENT',
  'RECEIPT',
  'DELIVERY_RETURN_PHOTO',
  'ARCH_ORDER_REFERENCE',
  'OTHER',
]);

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
};

const MAX_PDF_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

const uploadAttachmentSchema = z.object({
  entityType: z.string().trim().toUpperCase(),
  entityId: z.string().trim().min(1, 'Informe o registro vinculado ao anexo.').max(120),
  category: z.string().trim().toUpperCase().default('DOCUMENT'),
  fileName: z.string().trim().min(1).max(180),
  mimeType: z.string().trim().toLowerCase(),
  dataBase64: z
    .string()
    .min(16, 'Conteúdo do arquivo inválido ou vazio.')
    .max(SYSTEM_CONSTANTS.MAX_UPLOAD_BASE64_LENGTH, 'Arquivo excede o limite máximo suportado.'),
  thumbnailDataUrl: z.string().max(150_000).optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
});

function verifyMagicBytes(mimeType: string, buf: Buffer): boolean {
  if (buf.length < 8) return false;
  if (mimeType === 'application/pdf') {
    return buf.subarray(0, 5).toString('ascii') === '%PDF-';
  }
  if (mimeType === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (mimeType === 'image/webp') {
    return (
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

function sanitizeFileName(raw: string): string {
  const base = path.basename(raw).replace(/[^\w.\- ()À-ÿ]/g, '_');
  return base.slice(0, 140) || 'anexo';
}

const ENTITY_PERMISSION_MAP: Record<
  string,
  {readAny: string[]; writeAny: string[]; label: string}
> = {
  CUSTOMER: {
    readAny: ['customers:view'],
    writeAny: ['customers:edit', 'customers:create'],
    label: 'clientes',
  },
  SUPPLIER: {
    readAny: ['suppliers:view'],
    writeAny: ['suppliers:edit', 'suppliers:create'],
    label: 'fornecedores',
  },
  EMPLOYEE: {
    readAny: ['staff:view', 'admin:employees', 'admin:users'],
    writeAny: ['staff:edit', 'admin:employees'],
    label: 'equipe',
  },
  PAYMENT: {
    readAny: ['finance:view'],
    writeAny: ['finance:settle', 'finance:edit'],
    label: 'financeiro',
  },
  EXPENSE: {
    readAny: ['finance:view'],
    writeAny: ['finance:settle', 'finance:edit'],
    label: 'despesas',
  },
  FINANCE_ENTRY: {
    readAny: ['finance:view'],
    writeAny: ['finance:settle'],
    label: 'lançamentos financeiros',
  },
  FINANCE_INSTALLMENT: {
    readAny: ['finance:view'],
    writeAny: ['finance:settle'],
    label: 'parcelas e títulos financeiros',
  },
  CONTRACT: {
    readAny: ['contracts:view'],
    writeAny: ['contracts:edit', 'contracts:create'],
    label: 'contratos',
  },
  RENTAL: {readAny: ['rentals:view'], writeAny: ['rentals:edit'], label: 'locações'},
  ORDER: {
    readAny: ['orders:view'],
    writeAny: ['orders:edit', 'orders:create'],
    label: 'encomendas',
  },
  QUOTE: {
    readAny: ['quotes:view'],
    writeAny: ['quotes:edit', 'quotes:create'],
    label: 'orçamentos',
  },
  PRODUCT: {readAny: ['catalog:view'], writeAny: ['catalog:edit'], label: 'produtos'},
  RENTAL_MODEL: {
    readAny: ['rentals:catalog', 'catalog:view'],
    writeAny: ['catalog:edit'],
    label: 'acervo de locação',
  },
  KIT: {readAny: ['catalog:view'], writeAny: ['catalog:edit'], label: 'kits'},
  SERVICE: {readAny: ['catalog:view'], writeAny: ['catalog:edit'], label: 'serviços'},
  ASSET: {
    readAny: ['assets:view', 'assets:edit', 'assets:adjust'],
    writeAny: ['assets:edit', 'assets:adjust'],
    label: 'patrimônio',
  },
  PURCHASE_ORDER: {
    readAny: ['inventory:view', 'inventory:adjust'],
    writeAny: ['inventory:adjust'],
    label: 'pedidos de compra',
  },
};

function ensureAttachmentPermission(
  actor: AuthenticatedActor,
  entityType: string,
  mode: 'read' | 'write',
): void {
  if (actor.isOwner) return;

  if (entityType === 'OTHER') {
    if (!actor.isAdminAreaAllowed) {
      throw new AppError({
        code: ErrorCode.FORBIDDEN,
        message: 'Sem permissão para acessar anexos gerais do sistema.',
        statusCode: 403,
      });
    }
    return;
  }

  const rule = ENTITY_PERMISSION_MAP[entityType];
  if (!rule) {
    throw new AppError({
      code: ErrorCode.FORBIDDEN,
      message: 'Tipo de registro não autorizado para anexos.',
      statusCode: 403,
    });
  }

  const requiredKeys = mode === 'read' ? rule.readAny : rule.writeAny;
  const hasPermission = requiredKeys.some((key) => actor.permissionSet.has(key));
  if (!hasPermission) {
    throw new AppError({
      code: ErrorCode.FORBIDDEN,
      message:
        mode === 'read'
          ? `Sem permissão para visualizar anexos de ${rule.label}.`
          : `Sem permissão para gerenciar anexos de ${rule.label}.`,
      statusCode: 403,
    });
  }
}

function isSafeRasterThumbnailDataUrl(val: string | null | undefined): boolean {
  if (!val) return false;
  if (val.length > 150_000) return false;
  return /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(val);
}

export function registerAttachmentRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  paths: DataPaths,
): void {
  app.get(
    '/api/v1/attachments',
    {preHandler: requireAuth(prisma)},
    async (request, reply) => {
      const query = request.query as {entityType?: string; entityId?: string};
      const entityType = (query.entityType ?? '').trim().toUpperCase();
      const entityId = (query.entityId ?? '').trim();

      if (!ALLOWED_ENTITY_TYPES.has(entityType) || !entityId) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Informe um tipo de registro e identificador válidos para listar anexos.',
        });
      }

      ensureAttachmentPermission(request.authUser!, entityType, 'read');

      const rows = await prisma.attachment.findMany({
        where: {entityType, entityId},
        orderBy: {createdAt: 'desc'},
        take: 200,
      });

      return reply.status(200).send({
        attachments: rows.map((a) => ({
          id: a.id,
          entityType: a.entityType,
          entityId: a.entityId,
          category: a.category,
          fileName: a.fileName,
          mimeType: a.mimeType,
          sizeBytes: a.sizeBytes,
          thumbnailDataUrl: a.thumbnailDataUrl,
          notes: a.notes,
          uploadedByName: a.uploadedByName,
          createdAt: a.createdAt.toISOString(),
          contentUrl: `/api/v1/attachments/${a.id}/content`,
        })),
      });
    },
  );

  app.post(
    '/api/v1/attachments',
    {preHandler: requireAuth(prisma)},
    async (request, reply) => {
      const parsed = uploadAttachmentSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados de anexo inválidos.',
        });
      }

      const data = parsed.data;
      if (!ALLOWED_ENTITY_TYPES.has(data.entityType)) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Tipo de registro não suportado para anexo.',
        });
      }
      if (!ALLOWED_CATEGORIES.has(data.category)) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Categoria de anexo inválida.',
        });
      }

      const ext = MIME_TO_EXT[data.mimeType];
      if (!ext) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Formato de arquivo não permitido. Envie apenas JPG, PNG, WebP ou PDF.',
        });
      }

      const actor = request.authUser!;
      ensureAttachmentPermission(actor, data.entityType, 'write');

      const cleanBase64 = data.dataBase64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
      if (!cleanBase64 || !/^[A-Za-z0-9+/=]+$/.test(cleanBase64)) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Conteúdo base64 do anexo inválido.',
        });
      }
      const buffer = Buffer.from(cleanBase64, 'base64');

      const maxBytes = data.mimeType === 'application/pdf' ? MAX_PDF_BYTES : MAX_IMAGE_BYTES;
      if (buffer.length === 0 || buffer.length > maxBytes) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message:
            data.mimeType === 'application/pdf'
              ? 'O arquivo PDF ultrapassa o limite máximo de 5 MB.'
              : 'A imagem ultrapassa o limite máximo de 3 MB após compressão.',
        });
      }

      if (!verifyMagicBytes(data.mimeType, buffer)) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'O conteúdo real do arquivo não confere com a extensão informada.',
        });
      }

      const id = randomUUID();
      const storageName = `${id}${ext}`;
      const targetPath = path.resolve(paths.attachmentsDir, storageName);
      if (!targetPath.startsWith(path.resolve(paths.attachmentsDir) + path.sep)) {
        throw new AppError({code: ErrorCode.VALIDATION_ERROR, message: 'Caminho de arquivo inválido.'});
      }

      fs.mkdirSync(paths.attachmentsDir, {recursive: true});
      fs.writeFileSync(targetPath, buffer);

      const safeFileName = sanitizeFileName(data.fileName);
      const safeThumb = isSafeRasterThumbnailDataUrl(data.thumbnailDataUrl)
        ? data.thumbnailDataUrl!
        : null;

      const created = await prisma.attachment.create({
        data: {
          id,
          entityType: data.entityType,
          entityId: data.entityId,
          category: data.category,
          fileName: safeFileName,
          mimeType: data.mimeType,
          sizeBytes: buffer.length,
          storageName,
          thumbnailDataUrl: safeThumb,
          notes: data.notes || null,
          uploadedByUserId: actor.userId,
          uploadedByName: actor.name,
        },
      });

      await writeAuditLog(prisma, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'ATTACHMENT_UPLOADED',
        entityType: 'Attachment',
        entityId: created.id,
        summary: `Anexo "${created.fileName}" (${created.category}) vinculado a ${created.entityType}:${created.entityId}.`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(201).send({
        attachment: {
          id: created.id,
          entityType: created.entityType,
          entityId: created.entityId,
          category: created.category,
          fileName: created.fileName,
          mimeType: created.mimeType,
          sizeBytes: created.sizeBytes,
          thumbnailDataUrl: created.thumbnailDataUrl,
          notes: created.notes,
          uploadedByName: created.uploadedByName,
          createdAt: created.createdAt.toISOString(),
          contentUrl: `/api/v1/attachments/${created.id}/content`,
        },
      });
    },
  );

  app.get(
    '/api/v1/attachments/:id/content',
    {preHandler: requireAuth(prisma)},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const attachment = await prisma.attachment.findUnique({where: {id}});
      if (!attachment) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Anexo não encontrado.'});
      }

      ensureAttachmentPermission(request.authUser!, attachment.entityType, 'read');

      const filePath = path.resolve(paths.attachmentsDir, attachment.storageName);
      if (!filePath.startsWith(path.resolve(paths.attachmentsDir) + path.sep) || !fs.existsSync(filePath)) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Arquivo físico do anexo não localizado no disco.',
        });
      }

      const bytes = fs.readFileSync(filePath);
      const safeDispositionName = sanitizeFilenameForHeader(attachment.fileName);
      return reply
        .header('Content-Type', attachment.mimeType)
        .header('X-Content-Type-Options', 'nosniff')
        .header('Content-Security-Policy', 'sandbox')
        .header('Content-Disposition', `inline; filename="${safeDispositionName}"`)
        .send(bytes);
    },
  );

  app.delete(
    '/api/v1/attachments/:id',
    {preHandler: requireAuth(prisma)},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const attachment = await prisma.attachment.findUnique({where: {id}});
      if (!attachment) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Anexo não encontrado.'});
      }

      const actor = request.authUser!;
      ensureAttachmentPermission(actor, attachment.entityType, 'write');

      const filePath = path.resolve(paths.attachmentsDir, attachment.storageName);
      if (
        filePath.startsWith(path.resolve(paths.attachmentsDir) + path.sep) &&
        fs.existsSync(filePath)
      ) {
        fs.unlinkSync(filePath);
      }

      await prisma.attachment.delete({where: {id}});

      await writeAuditLog(prisma, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'ATTACHMENT_DELETED',
        entityType: 'Attachment',
        entityId: id,
        summary: `Anexo "${attachment.fileName}" removido de ${attachment.entityType}:${attachment.entityId}.`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(200).send({ok: true});
    },
  );
}
