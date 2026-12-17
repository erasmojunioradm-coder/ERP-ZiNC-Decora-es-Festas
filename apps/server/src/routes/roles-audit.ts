import type {PrismaClient} from '@prisma/client';
import type {FastifyInstance} from 'fastify';
import {ALL_PERMISSION_KEYS, AppError, ErrorCode, PERMISSION_CATALOG} from '@zinc/shared';
import {z} from 'zod';
import {writeAuditLog} from '../security/audit.js';
import {
  requireAuth,
  requirePermission,
  type AuthenticatedActor,
} from '../security/auth-middleware.js';

const roleSchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome do perfil.'),
  description: z.string().trim().optional().nullable(),
  isAdminAreaAllowed: z.boolean().default(false),
  permissionKeys: z.array(z.string()),
});

function ensureActorCanGrantRolePermissions(
  actor: AuthenticatedActor,
  isAdminAreaAllowed: boolean,
  permissionKeys: string[],
  mode: 'grant' | 'manage_existing' = 'grant',
): void {
  if (actor.isOwner) return;

  if (isAdminAreaAllowed && !actor.isAdminAreaAllowed) {
    throw new AppError({
      code: ErrorCode.FORBIDDEN,
      message:
        mode === 'manage_existing'
          ? 'Você não pode editar um perfil com acesso à área administrativa sem possuí-lo.'
          : 'Você não pode habilitar acesso à área administrativa em um perfil.',
      statusCode: 403,
    });
  }

  for (const key of permissionKeys) {
    if (key === 'admin:company_sensitive' || !actor.permissionSet.has(key)) {
      throw new AppError({
        code: ErrorCode.FORBIDDEN,
        message:
          mode === 'manage_existing'
            ? `Você não pode editar um perfil que possui a permissão "${key}" além do seu acesso.`
            : `Você não pode conceder a permissão "${key}" sem possuí-la.`,
        statusCode: 403,
      });
    }
  }
}

function validateSettingEntry(key: string, value: string): void {
  if (key === 'auth.maxFailedAttempts') {
    const num = Number(value);
    if (!Number.isInteger(num) || num < 3 || num > 20) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Tentativas antes de bloqueio devem ficar entre 3 e 20.',
      });
    }
  } else if (key === 'auth.lockoutMinutes') {
    const num = Number(value);
    if (!Number.isInteger(num) || num < 1 || num > 240) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Tempo de bloqueio deve ficar entre 1 e 240 minutos.',
      });
    }
  } else if (key === 'auth.sessionHours') {
    const num = Number(value);
    if (!Number.isInteger(num) || num < 1 || num > 72) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Duração da sessão deve ficar entre 1 e 72 horas.',
      });
    }
  } else if (key === 'mail.configured') {
    if (value === 'true') {
      throw new AppError({
        code: ErrorCode.BUSINESS_RULE_ERROR,
        statusCode: 422,
        message:
          'O envio automático de e-mail (SMTP) não está implementado neste servidor. Mantenha mail.configured como "false" e use a recuperação presencial por código temporário emitido pelo Dono.',
      });
    }
    if (value !== 'false') {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'mail.configured deve permanecer "false" enquanto não houver serviço SMTP configurado.',
      });
    }
  } else if (key === 'audit.retentionDays') {
    const num = Number(value);
    if (!Number.isInteger(num) || (num !== 0 && (num < 30 || num > 3650))) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Retenção de auditoria deve ser 0 (manter indefinidamente) ou entre 30 e 3650 dias.',
      });
    }
  }
}

const settingsUpdateSchema = z.object({
  entries: z.array(
    z.object({
      key: z.string().trim().min(1),
      value: z.string(),
      category: z.string().trim().optional(),
      isSensitive: z.boolean().optional(),
    }),
  ),
});

export function registerRolesAuditAndSettingsRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
): void {
  app.get('/api/v1/permissions', {preHandler: requireAuth(prisma)}, async (_request, reply) => {
    return reply.status(200).send({permissions: PERMISSION_CATALOG});
  });

  app.get('/api/v1/roles', {preHandler: requireAuth(prisma)}, async (request, reply) => {
    const actor = request.authUser!;
    if (
      !actor.isOwner &&
      !actor.permissionSet.has('admin:roles') &&
      !actor.permissionSet.has('admin:users')
    ) {
      throw new AppError({
        code: ErrorCode.FORBIDDEN,
        message: 'Você não possui permissão para consultar perfis de acesso.',
        statusCode: 403,
      });
    }

    const roles = await prisma.role.findMany({
      orderBy: [{isSystem: 'desc'}, {name: 'asc'}],
      include: {
        permissions: true,
        _count: {select: {users: true}},
      },
    });

    return reply.status(200).send({
      roles: roles.map((r) => ({
        id: r.id,
        code: r.code,
        name: r.name,
        description: r.description,
        isSystem: r.isSystem,
        isAdminAreaAllowed: r.isAdminAreaAllowed,
        active: r.active,
        userCount: r._count.users,
        permissionKeys: r.permissions.map((p) => p.permissionKey),
      })),
    });
  });

  app.post(
    '/api/v1/roles',
    {preHandler: requirePermission(prisma, 'admin:roles')},
    async (request, reply) => {
      const parsed = roleSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados inválidos para perfil.',
        });
      }

      const validKeys = new Set(ALL_PERMISSION_KEYS);
      for (const k of parsed.data.permissionKeys) {
        if (!validKeys.has(k)) {
          throw new AppError({
            code: ErrorCode.VALIDATION_ERROR,
            message: `Permissão inválida: ${k}`,
          });
        }
      }

      const slug = parsed.data.name
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '_')
        .replace(/^_|_$/g, '')
        .slice(0, 32);
      const code = `${slug || 'PERFIL'}_${Date.now().toString(36).toUpperCase()}`;

      const actor = request.authUser!;
      ensureActorCanGrantRolePermissions(
        actor,
        parsed.data.isAdminAreaAllowed,
        parsed.data.permissionKeys,
      );

      const created = await prisma.role.create({
        data: {
          code,
          name: parsed.data.name,
          description: parsed.data.description || null,
          isSystem: false,
          isAdminAreaAllowed: parsed.data.isAdminAreaAllowed,
          permissions: {
            create: parsed.data.permissionKeys.map((permissionKey) => ({permissionKey})),
          },
        },
        include: {permissions: true},
      });

      await writeAuditLog(prisma, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'ROLE_CREATED',
        entityType: 'Role',
        entityId: created.id,
        summary: `Perfil "${created.name}" criado com ${created.permissions.length} permissões.`,
        after: {
          name: created.name,
          isAdminAreaAllowed: created.isAdminAreaAllowed,
          permissionKeys: created.permissions.map((p) => p.permissionKey),
        },
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(201).send({
        role: {
          ...created,
          permissionKeys: created.permissions.map((p) => p.permissionKey),
        },
      });
    },
  );

  app.put(
    '/api/v1/roles/:id',
    {preHandler: requirePermission(prisma, 'admin:roles')},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const parsed = roleSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados inválidos.',
        });
      }

      const before = await prisma.role.findUnique({
        where: {id},
        include: {permissions: true},
      });
      if (!before) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Perfil não encontrado.'});
      }

      if (before.code === 'DONO') {
        throw new AppError({
          code: ErrorCode.BUSINESS_RULE_ERROR,
          message: 'O perfil Dono possui acesso completo protegido por padrão.',
        });
      }

      const validKeys = new Set(ALL_PERMISSION_KEYS);
      for (const k of parsed.data.permissionKeys) {
        if (!validKeys.has(k)) {
          throw new AppError({
            code: ErrorCode.VALIDATION_ERROR,
            message: `Permissão inválida: ${k}`,
          });
        }
      }

      const actor = request.authUser!;
      ensureActorCanGrantRolePermissions(
        actor,
        before.isAdminAreaAllowed,
        before.permissions.map((p) => p.permissionKey),
        'manage_existing',
      );
      ensureActorCanGrantRolePermissions(
        actor,
        parsed.data.isAdminAreaAllowed,
        parsed.data.permissionKeys,
        'grant',
      );

      const updated = await prisma.$transaction(async (tx) => {
        await tx.rolePermission.deleteMany({where: {roleId: id}});
        return tx.role.update({
          where: {id},
          data: {
            name: parsed.data.name,
            description: parsed.data.description || null,
            isAdminAreaAllowed: parsed.data.isAdminAreaAllowed,
            permissions: {
              create: parsed.data.permissionKeys.map((permissionKey) => ({permissionKey})),
            },
          },
          include: {permissions: true},
        });
      });

      await writeAuditLog(prisma, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'ROLE_UPDATED',
        entityType: 'Role',
        entityId: updated.id,
        summary: `Matriz de permissões do perfil "${updated.name}" atualizada.`,
        before: {
          name: before.name,
          isAdminAreaAllowed: before.isAdminAreaAllowed,
          permissionKeys: before.permissions.map((p) => p.permissionKey),
        },
        after: {
          name: updated.name,
          isAdminAreaAllowed: updated.isAdminAreaAllowed,
          permissionKeys: updated.permissions.map((p) => p.permissionKey),
        },
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(200).send({
        role: {
          ...updated,
          permissionKeys: updated.permissions.map((p) => p.permissionKey),
        },
      });
    },
  );

  app.get(
    '/api/v1/audit-logs',
    {preHandler: requirePermission(prisma, 'admin:audit')},
    async (request, reply) => {
      const query = request.query as {
        action?: string;
        entityType?: string;
        search?: string;
        limit?: string;
      };

      const limit = Math.min(200, Math.max(10, Number(query.limit ?? 80) || 80));
      const where: Record<string, unknown> = {};
      if (query.action && query.action.trim()) {
        where.action = query.action.trim();
      }
      if (query.entityType && query.entityType.trim()) {
        where.entityType = query.entityType.trim();
      }
      if (query.search && query.search.trim()) {
        const term = query.search.trim();
        where.OR = [
          {summary: {contains: term}},
          {actorName: {contains: term}},
          {action: {contains: term}},
        ];
      }

      const logs = await prisma.auditLog.findMany({
        where,
        orderBy: {createdAt: 'desc'},
        take: limit,
      });

      return reply.status(200).send({logs});
    },
  );

  app.get(
    '/api/v1/settings',
    {preHandler: requirePermission(prisma, 'admin:settings')},
    async (_request, reply) => {
      const settings = await prisma.setting.findMany({
        orderBy: [{category: 'asc'}, {key: 'asc'}],
      });
      return reply.status(200).send({
        settings: settings.map((s) => ({
          ...s,
          value: s.isSensitive ? '[PROTEGIDO]' : s.value,
        })),
      });
    },
  );

  app.put(
    '/api/v1/settings',
    {preHandler: requirePermission(prisma, 'admin:settings')},
    async (request, reply) => {
      const parsed = settingsUpdateSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Parâmetros de configuração inválidos.',
        });
      }

      const actor = request.authUser!;
      for (const entry of parsed.data.entries) {
        validateSettingEntry(entry.key, entry.value);
      }

      for (const entry of parsed.data.entries) {
        await prisma.setting.upsert({
          where: {key: entry.key},
          update: {
            value: entry.value,
            category: entry.category ?? 'general',
            isSensitive: entry.isSensitive ?? false,
            updatedByUserId: actor.userId,
          },
          create: {
            key: entry.key,
            value: entry.value,
            category: entry.category ?? 'general',
            isSensitive: entry.isSensitive ?? false,
            updatedByUserId: actor.userId,
          },
        });
      }

      await writeAuditLog(prisma, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'SETTING_UPDATED',
        entityType: 'Setting',
        summary: `Parâmetros do sistema atualizados (${parsed.data.entries.map((e) => e.key).join(', ')}).`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(200).send({ok: true});
    },
  );
}
