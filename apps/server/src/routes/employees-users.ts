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
  type AuthenticatedActor,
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
  staffRole: z
    .enum([
      'DECORADOR',
      'MONTADOR_PAINEL_ARCO',
      'MOTORISTA_ENTREGADOR',
      'CONFERENTE_ACERVO',
      'ATENDENTE',
      'CAIXA',
      'ADMINISTRATIVO',
    ])
    .optional()
    .nullable(),
  employmentType: z.enum(['CLT', 'MEI', 'DIARISTA']).optional().nullable(),
  dailyRateCents: z.number().int().min(0).optional().default(0),
  availabilitySummary: z.string().trim().max(300).optional().nullable(),
  isSeller: z.boolean().optional().default(false),
  commissionSaleBps: z.number().int().min(0).max(10000).optional().default(0),
  commissionRentalBps: z.number().int().min(0).max(10000).optional().default(0),
  commissionOrderBps: z.number().int().min(0).max(10000).optional().default(0),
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
    .regex(/^\d{6,8}$/, 'O PIN do PDV deve ter entre 6 e 8 dígitos numéricos.')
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

type RoleWithPermissions = {
  id: string;
  code: string;
  name: string;
  isAdminAreaAllowed: boolean;
  active: boolean;
  permissions: Array<{permissionKey: string}>;
};

type TargetUserWithAccess = {
  id: string;
  isOwner: boolean;
  role: {
    code: string;
    isAdminAreaAllowed: boolean;
    permissions: Array<{permissionKey: string}>;
  };
  permissionOverrides: Array<{permissionKey: string; granted: boolean}>;
};

function assertActorCanAssignRole(actor: AuthenticatedActor, role: RoleWithPermissions): void {
  if (actor.isOwner) return;

  if (role.code === 'DONO') {
    throw new AppError({
      code: ErrorCode.FORBIDDEN,
      message: 'Somente o Dono pode atribuir o perfil Dono a outra conta.',
      statusCode: 403,
    });
  }

  if (role.isAdminAreaAllowed && !actor.isAdminAreaAllowed) {
    throw new AppError({
      code: ErrorCode.FORBIDDEN,
      message: 'Você não pode atribuir um perfil com acesso à área administrativa.',
      statusCode: 403,
    });
  }

  for (const rp of role.permissions) {
    if (rp.permissionKey === 'admin:company_sensitive' || !actor.permissionSet.has(rp.permissionKey)) {
      throw new AppError({
        code: ErrorCode.FORBIDDEN,
        message: `Você não pode atribuir um perfil com a permissão "${rp.permissionKey}" sem possuí-la.`,
        statusCode: 403,
      });
    }
  }
}

function assertActorCanManageUser(actor: AuthenticatedActor, target: TargetUserWithAccess): void {
  if (actor.isOwner) return;

  if (target.isOwner || target.role.code === 'DONO') {
    throw new AppError({
      code: ErrorCode.FORBIDDEN,
      message: 'Somente o Dono pode gerenciar a conta de Dono.',
      statusCode: 403,
    });
  }

  if (target.role.isAdminAreaAllowed && !actor.isAdminAreaAllowed) {
    throw new AppError({
      code: ErrorCode.FORBIDDEN,
      message: 'Você não pode gerenciar uma conta com acesso à área administrativa.',
      statusCode: 403,
    });
  }

  const targetEffectivePermissions = computeEffectivePermissions({
    isOwner: target.isOwner,
    rolePermissionKeys: target.role.permissions.map((p) => p.permissionKey),
    overrides: target.permissionOverrides,
  });

  for (const key of targetEffectivePermissions) {
    if (key === 'admin:company_sensitive' || !actor.permissionSet.has(key)) {
      throw new AppError({
        code: ErrorCode.FORBIDDEN,
        message: `Você não pode gerenciar um usuário que possui a permissão "${key}" além do seu acesso.`,
        statusCode: 403,
      });
    }
  }
}

function serializePublicUser(u: {
  id: string;
  employeeId: string | null;
  roleId: string;
  name: string;
  email: string;
  cpf: string | null;
  phone: string | null;
  isOwner: boolean;
  mustChangePassword: boolean;
  pinHash: string | null;
  active: boolean;
  role: {code: string; name: string};
}) {
  return {
    id: u.id,
    employeeId: u.employeeId,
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
  };
}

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
        !actor.permissionSet.has('admin:users') &&
        !actor.permissionSet.has('staff:view') &&
        !actor.permissionSet.has('staff:edit')
      ) {
        throw new AppError({
          code: ErrorCode.FORBIDDEN,
          message: 'Você não possui permissão para consultar equipe e funcionários.',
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
    {preHandler: requireAuth(prisma)},
    async (request, reply) => {
      const actor = request.authUser!;
      if (
        !actor.isOwner &&
        !actor.permissionSet.has('admin:employees') &&
        !actor.permissionSet.has('staff:edit')
      ) {
        throw new AppError({
          code: ErrorCode.FORBIDDEN,
          message: 'Você não possui permissão para cadastrar equipe ou funcionários.',
          statusCode: 403,
        });
      }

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

      const created = await prisma.employee.create({
        data: {
          name: data.name,
          cpf: normalizedCpf,
          phone: data.phone || null,
          email: data.email || null,
          jobTitle: data.jobTitle || null,
          staffRole: data.staffRole || 'ATENDENTE',
          employmentType: data.employmentType || 'CLT',
          dailyRateCents: data.dailyRateCents ?? 0,
          availabilitySummary: data.availabilitySummary || null,
          isSeller: Boolean(data.isSeller),
          commissionSaleBps: data.commissionSaleBps ?? 0,
          commissionRentalBps: data.commissionRentalBps ?? 0,
          commissionOrderBps: data.commissionOrderBps ?? 0,
          notes: data.notes || null,
          active: true,
        },
        include: {
          userAccount: {
            select: {id: true, email: true, active: true, roleId: true},
          },
        },
      });

      await writeAuditLog(prisma, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'EMPLOYEE_CREATED',
        entityType: 'Employee',
        entityId: created.id,
        summary: `Membro da equipe "${created.name}" (${created.staffRole}) cadastrado (sem criação automática de login).`,
        after: created,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(201).send({employee: created});
    },
  );

  app.put(
    '/api/v1/employees/:id',
    {preHandler: requireAuth(prisma)},
    async (request, reply) => {
      const actor = request.authUser!;
      if (
        !actor.isOwner &&
        !actor.permissionSet.has('admin:employees') &&
        !actor.permissionSet.has('staff:edit')
      ) {
        throw new AppError({
          code: ErrorCode.FORBIDDEN,
          message: 'Você não possui permissão para editar equipe ou funcionários.',
          statusCode: 403,
        });
      }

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
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Membro da equipe não encontrado.'});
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
          staffRole: data.staffRole ?? before.staffRole,
          employmentType: data.employmentType ?? before.employmentType,
          dailyRateCents: data.dailyRateCents ?? before.dailyRateCents,
          availabilitySummary:
            data.availabilitySummary !== undefined
              ? data.availabilitySummary || null
              : before.availabilitySummary,
          isSeller: data.isSeller ?? before.isSeller,
          commissionSaleBps: data.commissionSaleBps ?? before.commissionSaleBps,
          commissionRentalBps: data.commissionRentalBps ?? before.commissionRentalBps,
          commissionOrderBps: data.commissionOrderBps ?? before.commissionOrderBps,
          notes: data.notes || null,
          active: data.active ?? before.active,
        },
        include: {
          userAccount: {
            select: {id: true, email: true, active: true, roleId: true},
          },
        },
      });

      await writeAuditLog(prisma, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'EMPLOYEE_UPDATED',
        entityType: 'Employee',
        entityId: updated.id,
        summary: `Ficha de "${updated.name}" (${updated.staffRole}) atualizada.`,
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
    {preHandler: requireAuth(prisma)},
    async (request, reply) => {
      const actor = request.authUser!;
      if (
        !actor.isOwner &&
        !actor.permissionSet.has('admin:employees') &&
        !actor.permissionSet.has('staff:edit')
      ) {
        throw new AppError({
          code: ErrorCode.FORBIDDEN,
          message: 'Você não possui permissão para inativar membros da equipe.',
          statusCode: 403,
        });
      }

      const {id} = request.params as {id: string};
      const before = await prisma.employee.findUnique({where: {id}});
      if (!before) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Membro da equipe não encontrado.'});
      }

      const updated = await prisma.employee.update({
        where: {id},
        data: {active: false},
      });

      await writeAuditLog(prisma, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'EMPLOYEE_DEACTIVATED',
        entityType: 'Employee',
        entityId: updated.id,
        summary: `Membro da equipe "${updated.name}" inativado (exclusão lógica).`,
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

      const role = await prisma.role.findUnique({
        where: {id: data.roleId},
        include: {permissions: true},
      });
      if (!role || !role.active) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'O perfil de acesso selecionado não foi encontrado ou está inativo.',
        });
      }

      const actor = request.authUser!;
      assertActorCanAssignRole(actor, role);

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
        user: serializePublicUser(created),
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

      const target = await prisma.user.findUnique({
        where: {id},
        include: {
          role: {include: {permissions: true}},
          permissionOverrides: true,
        },
      });
      if (!target) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Usuário não encontrado.'});
      }

      const actor = request.authUser!;
      assertActorCanManageUser(actor, target);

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

      const role = await prisma.role.findUnique({
        where: {id: data.roleId},
        include: {permissions: true},
      });
      if (!role || !role.active) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Perfil de acesso inválido ou inativo.',
        });
      }

      assertActorCanAssignRole(actor, role);

      if (!actor.isOwner && target.id === actor.userId) {
        if (role.id !== target.roleId || !data.active) {
          throw new AppError({
            code: ErrorCode.FORBIDDEN,
            message: 'Você não pode alterar seu próprio perfil de acesso ou desativar sua própria conta.',
            statusCode: 403,
          });
        }
      }

      const duplicateEmail = await prisma.user.findFirst({
        where: {email: data.email, id: {not: id}},
      });
      if (duplicateEmail) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          message: 'Já existe outra conta de acesso cadastrada com este e-mail.',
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
        if (emp.userAccount && emp.userAccount.id !== id) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            message: 'Este funcionário já está vinculado a outra conta de acesso.',
          });
        }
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

      return reply.status(200).send({user: serializePublicUser(updated)});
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
        include: {
          role: {include: {permissions: true}},
          permissionOverrides: true,
        },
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
      assertActorCanManageUser(actor, target);

      if (!actor.isOwner) {
        if (target.id === actor.userId) {
          throw new AppError({
            code: ErrorCode.FORBIDDEN,
            message: 'Você não pode alterar suas próprias permissões individuais.',
            statusCode: 403,
          });
        }
        for (const ov of parsed.data.overrides) {
          if (
            ov.granted &&
            (ov.permissionKey === 'admin:company_sensitive' || !actor.permissionSet.has(ov.permissionKey))
          ) {
            throw new AppError({
              code: ErrorCode.FORBIDDEN,
              message: `Você não pode conceder a permissão "${ov.permissionKey}" sem possuí-la.`,
              statusCode: 403,
            });
          }
        }
      }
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

      const target = await prisma.user.findUnique({
        where: {id},
        include: {
          role: {include: {permissions: true}},
          permissionOverrides: true,
        },
      });
      if (!target) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Usuário não encontrado.'});
      }

      const actor = request.authUser!;
      assertActorCanManageUser(actor, target);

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
            pinFailedCount: 0,
            pinLockedUntil: null,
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
