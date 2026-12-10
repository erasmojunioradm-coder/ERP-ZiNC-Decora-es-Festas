import type {PrismaClient} from '@prisma/client';
import type {FastifyInstance} from 'fastify';
import {
  ALL_PERMISSION_KEYS,
  AppError,
  ErrorCode,
  formatCpfOrCnpj,
  isValidCPF,
  stripDocument,
} from '@zinc/shared';
import {z} from 'zod';
import {writeAuditLog} from '../security/audit.js';
import {
  computeEffectivePermissions,
  requireAuth,
  requirePermission,
} from '../security/auth-middleware.js';
import {
  generateReadableResetCode,
  hashSecret,
  hashToken,
} from '../security/crypto.js';

const employeeSchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome do funcionário.'),
  cpf: z.string().trim().optional().nullable(),
  phone: z.string().trim().optional().nullable(),
  email: z.string().trim().email('E-mail inválido.').optional().nullable().or(z.literal('')),
  jobTitle: z.string().trim().optional().nullable(),
  notes: z.string().trim().optional().nullable(),
  active: z.boolean().optional(),
});

const createUserSchema = z.object({
  employeeId: z.string().trim().optional().nullable(),
  roleId: z.string().trim().min(1, 'Selecione um perfil de acesso.'),
  name: z.string().trim().min(2, 'Informe o nome do usuário.'),
  email: z.string().trim().email('Informe um e-mail válido.').toLowerCase(),
  cpf: z.string().trim().optional().nullable(),
  phone: z.string().trim().optional().nullable(),
  password: z.string().min(8, 'A senha inicial deve ter no mínimo 8 caracteres.'),
  mustChangePassword: z.boolean().optional(),
  pin: z
    .string()
    .trim()
    .regex(/^\d{4,6}$/, 'O PIN do PDV deve ter entre 4 e 6 dígitos numéricos.')
    .optional()
    .or(z.literal('')),
});

const updateUserSchema = z.object({
  employeeId: z.string().trim().optional().nullable(),
  roleId: z.string().trim().min(1, 'Selecione um perfil de acesso.'),
  name: z.string().trim().min(2, 'Informe o nome do usuário.'),
  email: z.string().trim().email('Informe um e-mail válido.').toLowerCase(),
  cpf: z.string().trim().optional().nullable(),
  phone: z.string().trim().optional().nullable(),
  active: z.boolean(),
});

const userPermissionOverridesSchema = z.object({
  overrides: z.array(
    z.object({
      permissionKey: z.string(),
      granted: z.boolean(),
    }),
  ),
});

const adminResetPasswordSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('token'),
    expiresInMinutes: z.number().int().min(5).max(120).optional(),
  }),
  z.object({
    mode: z.literal('provisional'),
    provisionalPassword: z.string().min(8, 'A senha provisória deve ter no mínimo 8 caracteres.'),
  }),
]);

export function registerEmployeeAndUserRoutes(app: FastifyInstance, prisma: PrismaClient): void {
  // ---- FUNCIONÁRIOS (separados de contas de acesso) ----
  app.get(
    '/api/v1/employees',
    {preHandler: requireAuth(prisma)},
    async (request, reply) => {
      const actor = request.authUser!;
      if (
        !actor.isOwner &&
        !actor.permissionSet.has('admin:employees') &&
        !actor.permissionSet.has('admin:users')
      ) {
        throw new AppError({
          code: ErrorCode.FORBIDDEN,
          message: 'Você não possui permissão para consultar funcionários.',
          statusCode: 403,
        });
      }

      const employees = await prisma.employee.findMany({
        orderBy: [{active: 'desc'}, {name: 'asc'}],
        include: {
          userAccount: {
            select: {id: true, email: true, active: true, roleId: true},
          },
        },
      });
      return reply.status(200).send({employees});
    },
  );

  app.post(
    '/api/v1/employees',
    {preHandler: requirePermission(prisma, 'admin:employees')},
    async (request, reply) => {
      const parsed = employeeSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados inválidos de funcionário.',
        });
      }

      const data = parsed.data;
      let normalizedCpf: string | null = null;
      if (data.cpf && data.cpf.trim()) {
        if (!isValidCPF(data.cpf)) {
          throw new AppError({
            code: ErrorCode.INVALID_DOCUMENT,
            message: 'O CPF informado para o funcionário é inválido.',
          });
        }
        normalizedCpf = formatCpfOrCnpj(stripDocument(data.cpf));
      }

      const actor = request.authUser!;
      const created = await prisma.employee.create({
        data: {
          name: data.name,
          cpf: normalizedCpf,
          phone: data.phone || null,
          email: data.email || null,
          jobTitle: data.jobTitle || null,
          notes: data.notes || null,
          active: true,
        },
      });

      await writeAuditLog(prisma, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'EMPLOYEE_CREATED',
        entityType: 'Employee',
        entityId: created.id,
        summary: `Funcionário "${created.name}" cadastrado (sem criação automática de login).`,
        after: created,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(201).send({employee: created});
    },
  );

  app.put(
    '/api/v1/employees/:id',
    {preHandler: requirePermission(prisma, 'admin:employees')},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const parsed = employeeSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados inválidos.',
        });
      }

      const before = await prisma.employee.findUnique({where: {id}});
      if (!before) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Funcionário não encontrado.'});
      }

      const data = parsed.data;
      let normalizedCpf: string | null = null;
      if (data.cpf && data.cpf.trim()) {
        if (!isValidCPF(data.cpf)) {
          throw new AppError({
            code: ErrorCode.INVALID_DOCUMENT,
            message: 'O CPF informado é inválido.',
          });
        }
        normalizedCpf = formatCpfOrCnpj(stripDocument(data.cpf));
      }

      const updated = await prisma.employee.update({
        where: {id},
        data: {
          name: data.name,
          cpf: normalizedCpf,
          phone: data.phone || null,
          email: data.email || null,
          jobTitle: data.jobTitle || null,
          notes: data.notes || null,
          active: data.active ?? before.active,
        },
      });

      const actor = request.authUser!;
      await writeAuditLog(prisma, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'EMPLOYEE_UPDATED',
        entityType: 'Employee',
        entityId: updated.id,
        summary: `Ficha do funcionário "${updated.name}" atualizada.`,
        before,
        after: updated,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(200).send({employee: updated});
    },
  );

  app.delete(
    '/api/v1/employees/:id',
    {preHandler: requirePermission(prisma, 'admin:employees')},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const before = await prisma.employee.findUnique({where: {id}});
      if (!before) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Funcionário não encontrado.'});
      }

      const updated = await prisma.employee.update({
        where: {id},
        data: {active: false},
      });

      const actor = request.authUser!;
      await writeAuditLog(prisma, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'EMPLOYEE_DEACTIVATED',
        entityType: 'Employee',
        entityId: updated.id,
        summary: `Funcionário "${updated.name}" inativado (exclusão lógica).`,
        before,
        after: updated,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(200).send({employee: updated});
    },
  );

  // ---- CONTAS DE USUÁRIO (logins individuais + permissões) ----
  app.get(
    '/api/v1/users',
    {preHandler: requirePermission(prisma, 'admin:users')},
    async (_request, reply) => {
      const users = await prisma.user.findMany({
        orderBy: [{isOwner: 'desc'}, {active: 'desc'}, {name: 'asc'}],
        include: {
          role: {include: {permissions: true}},
          employee: true,
          permissionOverrides: true,
        },
      });

      return reply.status(200).send({
        users: users.map((u) => ({
          id: u.id,
          employeeId: u.employeeId,
          employeeName: u.employee?.name ?? null,
          roleId: u.roleId,
          roleCode: u.role.code,
          roleName: u.role.name,
          name: u.name,
          email: u.email,
          cpf: u.cpf,
          phone: u.phone,
          isOwner: u.isOwner,
          mustChangePassword: u.mustChangePassword,
          hasPin: Boolean(u.pinHash),
          active: u.active,
          lockedUntil: u.lockedUntil,
          lastLoginAt: u.lastLoginAt,
          createdAt: u.createdAt,
          permissionOverrides: u.permissionOverrides.map((ov) => ({
            permissionKey: ov.permissionKey,
            granted: ov.granted,
          })),
          effectivePermissions: computeEffectivePermissions({
            isOwner: u.isOwner,
            rolePermissionKeys: u.role.permissions.map((rp) => rp.permissionKey),
            overrides: u.permissionOverrides,
          }),
        })),
      });
    },
  );

  app.post(
    '/api/v1/users',
    {preHandler: requirePermission(prisma, 'admin:users')},
    async (request, reply) => {
      const parsed = createUserSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados inválidos para criação do usuário.',
        });
      }

      const data = parsed.data;
      let normalizedCpf: string | null = null;
      if (data.cpf && data.cpf.trim()) {
        if (!isValidCPF(data.cpf)) {
          throw new AppError({
            code: ErrorCode.INVALID_DOCUMENT,
            message: 'O CPF informado para o usuário é inválido.',
          });
        }
        normalizedCpf = formatCpfOrCnpj(stripDocument(data.cpf));
      }

      const existingEmail = await prisma.user.findUnique({where: {email: data.email}});
      if (existingEmail) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          message: 'Já existe uma conta de acesso cadastrada com este e-mail.',
        });
      }

      const role = await prisma.role.findUnique({where: {id: data.roleId}});
      if (!role || !role.active) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'O perfil de acesso selecionado não foi encontrado ou está inativo.',
        });
      }

      const actor = request.authUser!;
      if (role.code === 'DONO' && !actor.isOwner) {
        throw new AppError({
          code: ErrorCode.FORBIDDEN,
          message: 'Somente o Dono pode atribuir o perfil Dono a outra conta.',
          statusCode: 403,
        });
      }

      if (data.employeeId) {
        const emp = await prisma.employee.findUnique({
          where: {id: data.employeeId},
          include: {userAccount: true},
        });
        if (!emp) {
          throw new AppError({
            code: ErrorCode.NOT_FOUND,
            message: 'Funcionário vinculado não encontrado.',
          });
        }
        if (emp.userAccount) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            message: 'Este funcionário já possui uma conta de acesso vinculada.',
          });
        }
      }

      const passwordHash = await hashSecret(data.password);
      const pinHash = data.pin ? await hashSecret(data.pin) : null;

      const created = await prisma.user.create({
        data: {
          employeeId: data.employeeId || null,
          roleId: role.id,
          name: data.name,
          email: data.email,
          cpf: normalizedCpf,
          phone: data.phone || null,
          passwordHash,
          pinHash,
          isOwner: false,
          mustChangePassword: data.mustChangePassword ?? true,
          active: true,
        },
        include: {role: true},
      });

      await writeAuditLog(prisma, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'USER_CREATED',
        entityType: 'User',
        entityId: created.id,
        summary: `Conta de acesso criada para ${created.name} (${created.email}) no perfil ${role.name}.`,
        after: {
          id: created.id,
          name: created.name,
          email: created.email,
          roleId: created.roleId,
          roleName: role.name,
          employeeId: created.employeeId,
        },
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(201).send({
        user: {
          id: created.id,
          employeeId: created.employeeId,
          roleId: created.roleId,
          roleCode: created.role.code,
          roleName: created.role.name,
          name: created.name,
          email: created.email,
          cpf: created.cpf,
          phone: created.phone,
          isOwner: created.isOwner,
          mustChangePassword: created.mustChangePassword,
          hasPin: Boolean(created.pinHash),
          active: created.active,
        },
      });
    },
  );

  app.put(
    '/api/v1/users/:id',
    {preHandler: requirePermission(prisma, 'admin:users')},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const parsed = updateUserSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados inválidos.',
        });
      }

      const target = await prisma.user.findUnique({where: {id}, include: {role: true}});
      if (!target) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Usuário não encontrado.'});
      }

      const actor = request.authUser!;
      if (target.isOwner && !actor.isOwner) {
        throw new AppError({
          code: ErrorCode.FORBIDDEN,
          message: 'Somente o Dono pode alterar a própria conta de Dono.',
          statusCode: 403,
        });
      }

      const data = parsed.data;
      if (target.isOwner && !data.active) {
        const ownerCount = await prisma.user.count({where: {isOwner: true, active: true}});
        if (ownerCount <= 1) {
          throw new AppError({
            code: ErrorCode.BUSINESS_RULE_ERROR,
            message: 'Não é possível desativar o único Dono ativo da empresa.',
          });
        }
      }

      let normalizedCpf: string | null = null;
      if (data.cpf && data.cpf.trim()) {
        if (!isValidCPF(data.cpf)) {
          throw new AppError({
            code: ErrorCode.INVALID_DOCUMENT,
            message: 'O CPF informado é inválido.',
          });
        }
        normalizedCpf = formatCpfOrCnpj(stripDocument(data.cpf));
      }

      const role = await prisma.role.findUnique({where: {id: data.roleId}});
      if (!role || !role.active) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Perfil de acesso inválido ou inativo.',
        });
      }

      if (role.code === 'DONO' && !actor.isOwner) {
        throw new AppError({
          code: ErrorCode.FORBIDDEN,
          message: 'Somente o Dono pode atribuir o perfil Dono.',
          statusCode: 403,
        });
      }

      const updated = await prisma.user.update({
        where: {id},
        data: {
          employeeId: data.employeeId || null,
          roleId: role.id,
          name: data.name,
          email: data.email,
          cpf: normalizedCpf,
          phone: data.phone || null,
          active: data.active,
        },
        include: {role: true},
      });

      if (!updated.active) {
        await prisma.session.updateMany({
          where: {userId: updated.id, revokedAt: null},
          data: {revokedAt: new Date()},
        });
      }

      await writeAuditLog(prisma, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'USER_UPDATED',
        entityType: 'User',
        entityId: updated.id,
        summary: `Usuário ${updated.name} atualizado (${role.name}, ${updated.active ? 'ativo' : 'inativo'}).`,
        before: {
          name: target.name,
          email: target.email,
          roleName: target.role.name,
          active: target.active,
        },
        after: {
          name: updated.name,
          email: updated.email,
          roleName: updated.role.name,
          active: updated.active,
        },
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(200).send({user: updated});
    },
  );

  app.put(
    '/api/v1/users/:id/permissions',
    {preHandler: requirePermission(prisma, 'admin:users')},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const parsed = userPermissionOverridesSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Lista de permissões individuais inválida.',
        });
      }

      const target = await prisma.user.findUnique({
        where: {id},
        include: {role: true, permissionOverrides: true},
      });
      if (!target) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Usuário não encontrado.'});
      }
      if (target.isOwner) {
        throw new AppError({
          code: ErrorCode.BUSINESS_RULE_ERROR,
          message: 'A conta do Dono possui acesso integral automático.',
        });
      }

      const validKeys = new Set(ALL_PERMISSION_KEYS);
      for (const ov of parsed.data.overrides) {
        if (!validKeys.has(ov.permissionKey)) {
          throw new AppError({
            code: ErrorCode.VALIDATION_ERROR,
            message: `Permissão desconhecida: ${ov.permissionKey}`,
          });
        }
      }

      const actor = request.authUser!;
      await prisma.$transaction(async (tx) => {
        await tx.userPermissionOverride.deleteMany({where: {userId: id}});
        if (parsed.data.overrides.length > 0) {
          await tx.userPermissionOverride.createMany({
            data: parsed.data.overrides.map((ov) => ({
              userId: id,
              permissionKey: ov.permissionKey,
              granted: ov.granted,
            })),
          });
        }
      });

      await writeAuditLog(prisma, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'USER_PERMISSIONS_UPDATED',
        entityType: 'User',
        entityId: target.id,
        summary: `Permissões individuais ajustadas para ${target.name}.`,
        before: target.permissionOverrides,
        after: parsed.data.overrides,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(200).send({ok: true});
    },
  );

  app.post(
    '/api/v1/users/:id/reset-password',
    {preHandler: requirePermission(prisma, 'admin:users')},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const parsed = adminResetPasswordSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados de recuperação inválidos.',
        });
      }

      const target = await prisma.user.findUnique({where: {id}, include: {role: true}});
      if (!target) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Usuário não encontrado.'});
      }

      const actor = request.authUser!;
      if (target.isOwner && !actor.isOwner) {
        throw new AppError({
          code: ErrorCode.FORBIDDEN,
          message: 'Somente o Dono pode redefinir a senha de outra conta Dono.',
          statusCode: 403,
        });
      }

      const now = new Date();
      if (parsed.data.mode === 'token') {
        const minutes = parsed.data.expiresInMinutes ?? 30;
        const resetCode = generateReadableResetCode();
        const tokenHash = hashToken(resetCode);
        const expiresAt = new Date(now.getTime() + minutes * 60 * 1000);

        await prisma.$transaction([
          // Invalidar códigos anteriores não usados do mesmo usuário
          prisma.passwordResetToken.updateMany({
            where: {userId: target.id, usedAt: null},
            data: {usedAt: now},
          }),
          prisma.passwordResetToken.create({
            data: {
              userId: target.id,
              createdByUserId: actor.userId,
              tokenHash,
              expiresAt,
            },
          }),
        ]);

        await writeAuditLog(prisma, {
          actorUserId: actor.userId,
          actorName: actor.name,
          actorRole: actor.roleName,
          action: 'AUTH_PASSWORD_RESET_ISSUED',
          entityType: 'User',
          entityId: target.id,
          summary: `Código temporário de uso único gerado por ${actor.name} para ${target.name} (válido por ${minutes} min).`,
          ipAddress: request.ip,
          requestId: request.id,
        });

        return reply.status(200).send({
          mode: 'token',
          resetCode,
          expiresAt: expiresAt.toISOString(),
          message: `Código de uso único gerado para ${target.name}. Válido por ${minutes} minutos.`,
        });
      }

      const provisionalHash = await hashSecret(parsed.data.provisionalPassword);
      await prisma.$transaction([
        prisma.user.update({
          where: {id: target.id},
          data: {
            passwordHash: provisionalHash,
            mustChangePassword: true,
            failedLoginCount: 0,
            lockedUntil: null,
          },
        }),
        prisma.session.updateMany({
          where: {userId: target.id, revokedAt: null},
          data: {revokedAt: now},
        }),
      ]);

      await writeAuditLog(prisma, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'AUTH_PASSWORD_RESET_ISSUED',
        entityType: 'User',
        entityId: target.id,
        summary: `Senha provisória definida por ${actor.name} para ${target.name} (troca obrigatória no próximo acesso).`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(200).send({
        mode: 'provisional',
        message: `Senha provisória salva para ${target.name}. O sistema exigirá a criação de nova senha no próximo login.`,
      });
    },
  );
}
