import type {PrismaClient} from '@prisma/client';
import type {FastifyInstance} from 'fastify';
import {
  AppError,
  ErrorCode,
  formatCpfOrCnpj,
  isValidCNPJ,
  isValidCPF,
  stripDocument,
} from '@zinc/shared';
import {z} from 'zod';
import type {DataPaths} from '../paths.js';
import {writeAuditLog} from '../security/audit.js';
import {
  clearSessionCookie,
  computeEffectivePermissions,
  requireAuth,
  resolveActorFromRequest,
  serializeActor,
  setSessionCookie,
} from '../security/auth-middleware.js';
import * as securityCrypto from '../security/crypto.js';
import {
  generateOpaqueToken,
  getDummyPasswordHash,
  hashSecret,
  hashToken,
  verifySecret,
} from '../security/crypto.js';
import {isLoopbackIp} from '../security/origin.js';
import {computeProgressiveLockMinutes, MemoryRateLimiter} from '../security/rate-limit.js';
import {clearSetupToken, verifySetupToken} from '../security/setup-token.js';

function validateDataImageUrl(val: string | null | undefined): boolean {
  if (!val) return true;
  if (val.length > 1_500_000) return false;
  return /^data:image\/(png|jpeg|jpg|webp);base64,[a-zA-Z0-9+/=]+$/i.test(val);
}

const setupCompleteSchema = z.object({
  owner: z.object({
    name: z.string().trim().min(2, 'Informe o nome completo do Dono.'),
    email: z.string().trim().email('Informe um e-mail válido para o Dono.').toLowerCase(),
    cpf: z.string().trim().min(11, 'Informe o CPF do Dono.'),
    phone: z.string().trim().optional().nullable(),
    password: z.string().min(8, 'A senha do Dono deve ter no mínimo 8 caracteres.'),
    pin: z
      .string()
      .trim()
      .regex(/^\d{6,8}$/, 'O PIN do PDV deve ter entre 6 e 8 dígitos numéricos.')
      .optional()
      .or(z.literal('')),
  }),
  company: z.object({
    legalName: z.string().trim().min(2, 'Informe a razão social da empresa.'),
    tradeName: z.string().trim().min(2, 'Informe o nome fantasia da empresa.'),
    cnpj: z.string().trim().min(14, 'Informe o CNPJ da ZiNC Decorações & Festas.'),
    stateRegistration: z.string().trim().optional().nullable(),
    municipalRegistration: z.string().trim().optional().nullable(),
    taxRegime: z.string().trim().min(2, 'Selecione o regime tributário.'),
    cnae: z.string().trim().optional().nullable(),
    zipCode: z.string().trim().optional().nullable(),
    street: z.string().trim().min(2, 'Informe o logradouro da loja.'),
    number: z.string().trim().min(1, 'Informe o número do endereço.'),
    complement: z.string().trim().optional().nullable(),
    neighborhood: z.string().trim().min(2, 'Informe o bairro.'),
    city: z.string().trim().min(2, 'Informe a cidade.'),
    state: z.string().trim().length(2, 'Informe a UF com 2 letras.').toUpperCase(),
    phone: z.string().trim().min(8, 'Informe o telefone da loja.'),
    whatsapp: z.string().trim().optional().nullable(),
    email: z.string().trim().email('Informe um e-mail válido da empresa.').toLowerCase(),
    website: z.string().trim().optional().nullable(),
    instagram: z.string().trim().optional().nullable(),
    logoDataUrl: z.string().optional().nullable(),
    legalRepName: z.string().trim().min(2, 'Informe o nome do responsável legal.'),
    legalRepCpf: z.string().trim().min(11, 'Informe o CPF do responsável legal.'),
    legalRepRole: z.string().trim().min(2, 'Informe o cargo do responsável legal.'),
    openingHours: z.string().trim().optional().nullable(),
    pixKeyType: z.string().trim().optional().nullable(),
    pixKey: z.string().trim().optional().nullable(),
    pixReceiverName: z.string().trim().optional().nullable(),
    pixCity: z.string().trim().optional().nullable(),
    bankDetails: z.string().trim().optional().nullable(),
    receiptFooterText: z.string().trim().optional().nullable(),
    rentalContractDefaultText: z.string().trim().optional().nullable(),
    orderContractDefaultText: z.string().trim().optional().nullable(),
  }),
});

const loginSchema = z.object({
  email: z.string().trim().email('Informe um e-mail válido.').toLowerCase(),
  password: z.string().min(1, 'Informe sua senha.'),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Informe a senha atual.'),
  newPassword: z.string().min(8, 'A nova senha deve ter no mínimo 8 caracteres.'),
});

const pinSwitchSchema = z.object({
  email: z.string().trim().email('Informe o e-mail do operador.').toLowerCase(),
  pin: z.string().trim().regex(/^\d{4,8}$/, 'O PIN deve conter de 4 a 8 números.'),
});

const forgotPasswordSchema = z.object({
  email: z.string().trim().email('Informe um e-mail válido.').toLowerCase(),
});

const resetPasswordSchema = z.object({
  token: z.string().trim().min(6, 'Informe o código/token de recuperação.'),
  newPassword: z.string().min(8, 'A nova senha deve ter no mínimo 8 caracteres.'),
});

const profilePatchSchema = z.object({
  name: z.string().trim().min(2, 'Informe seu nome completo.'),
  cpf: z.string().trim().optional().nullable(),
  phone: z.string().trim().optional().nullable(),
  avatarDataUrl: z.string().optional().nullable(),
  currentPassword: z.string().optional(),
  pin: z
    .string()
    .trim()
    .regex(/^\d{6,8}$/, 'O PIN do PDV deve ter entre 6 e 8 dígitos numéricos.')
    .optional()
    .or(z.literal('')),
  clearPin: z.boolean().optional(),
});

const localUnlockSchema = z.object({
  email: z.string().trim().email('Informe um e-mail válido.').toLowerCase(),
});

function parseSettingInt(value: string | undefined, fallback: number): number {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : fallback;
}

export function registerAuthRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  paths?: DataPaths,
): void {
  const setupRateLimiter = new MemoryRateLimiter({
    maxAttempts: 15,
    windowMs: 15 * 60 * 1000,
    maxEntries: 2000,
  });
  const loginIpRateLimiter = new MemoryRateLimiter({
    maxAttempts: 30,
    windowMs: 5 * 60 * 1000,
    maxEntries: 5000,
  });
  const unknownLoginAuditLimiter = new MemoryRateLimiter({
    maxAttempts: 3,
    windowMs: 60 * 1000,
    maxEntries: 2000,
  });
  const pinSessionRateLimiter = new MemoryRateLimiter({
    maxAttempts: 10,
    windowMs: 60 * 60 * 1000,
    maxEntries: 5000,
  });
  const localUnlockRateLimiter = new MemoryRateLimiter({
    maxAttempts: 10,
    windowMs: 5 * 60 * 1000,
    maxEntries: 500,
  });
  const forgotPasswordIpLimiter = new MemoryRateLimiter({
    maxAttempts: 10,
    windowMs: 15 * 60 * 1000,
    maxEntries: 5000,
  });
  const forgotPasswordEmailLimiter = new MemoryRateLimiter({
    maxAttempts: 5,
    windowMs: 15 * 60 * 1000,
    maxEntries: 5000,
  });
  const resetPasswordIpLimiter = new MemoryRateLimiter({
    maxAttempts: 15,
    windowMs: 15 * 60 * 1000,
    maxEntries: 5000,
  });

  setupRateLimiter.startCleanupInterval(5 * 60 * 1000);
  loginIpRateLimiter.startCleanupInterval(5 * 60 * 1000);
  unknownLoginAuditLimiter.startCleanupInterval(5 * 60 * 1000);
  pinSessionRateLimiter.startCleanupInterval(5 * 60 * 1000);
  localUnlockRateLimiter.startCleanupInterval(5 * 60 * 1000);
  forgotPasswordIpLimiter.startCleanupInterval(5 * 60 * 1000);
  forgotPasswordEmailLimiter.startCleanupInterval(5 * 60 * 1000);
  resetPasswordIpLimiter.startCleanupInterval(5 * 60 * 1000);
  void getDummyPasswordHash();

  app.addHook('onClose', async () => {
    setupRateLimiter.stopCleanupInterval();
    loginIpRateLimiter.stopCleanupInterval();
    unknownLoginAuditLimiter.stopCleanupInterval();
    pinSessionRateLimiter.stopCleanupInterval();
    localUnlockRateLimiter.stopCleanupInterval();
    forgotPasswordIpLimiter.stopCleanupInterval();
    forgotPasswordEmailLimiter.stopCleanupInterval();
    resetPasswordIpLimiter.stopCleanupInterval();
  });

  app.get('/api/v1/setup/status', async (_request, reply) => {
    const [company, ownerCount] = await Promise.all([
      prisma.company.findUnique({where: {id: 'zinc-loja-unica'}}),
      prisma.user.count({where: {isOwner: true, active: true}}),
    ]);

    const hasCompany = Boolean(company?.setupCompleted);
    const hasOwner = ownerCount > 0;
    return reply.status(200).send({
      needsSetup: !hasCompany || !hasOwner,
      hasCompany,
      hasOwner,
    });
  });

  app.post('/api/v1/setup/complete', async (request, reply) => {
    const rateDecision = setupRateLimiter.consume(request.ip || 'unknown');
    if (!rateDecision.allowed) {
      throw new AppError({
        code: ErrorCode.RATE_LIMITED,
        message: `Muitas tentativas de configuração inicial. Aguarde ${rateDecision.retryAfterSeconds}s e tente novamente.`,
        statusCode: 429,
      });
    }

    const existingCompany = await prisma.company.findUnique({
      where: {id: 'zinc-loja-unica'},
    });
    const existingOwners = await prisma.user.count({where: {isOwner: true}});

    if (existingCompany?.setupCompleted && existingOwners > 0) {
      throw new AppError({
        code: ErrorCode.CONFLICT,
        message: 'O assistente de primeira configuração já foi concluído para esta instalação.',
        statusCode: 409,
      });
    }

    const setupTokenHeader = request.headers['x-zinc-setup-token'];
    const providedSetupToken =
      typeof setupTokenHeader === 'string'
        ? setupTokenHeader
        : Array.isArray(setupTokenHeader)
          ? setupTokenHeader[0]
          : undefined;
    const allowedByLoopback = isLoopbackIp(request.ip);
    const allowedByToken =
      Boolean(paths?.setupTokenFile) &&
      verifySetupToken(paths!.setupTokenFile, providedSetupToken);

    if (!allowedByLoopback && !allowedByToken) {
      throw new AppError({
        code: ErrorCode.FORBIDDEN,
        message:
          'A primeira configuração só pode ser concluída no computador do Servidor (127.0.0.1) ou informando o token de instalação válido no cabeçalho X-Zinc-Setup-Token.',
        statusCode: 403,
      });
    }

    const parsed = setupCompleteSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados de configuração inválidos.',
        details: parsed.error.issues,
      });
    }

    const {owner, company} = parsed.data;

    if (!isValidCPF(owner.cpf)) {
      throw new AppError({
        code: ErrorCode.INVALID_DOCUMENT,
        message: 'O CPF informado para a conta do Dono é inválido.',
      });
    }
    if (!isValidCNPJ(company.cnpj)) {
      throw new AppError({
        code: ErrorCode.INVALID_DOCUMENT,
        message: 'O CNPJ informado para a empresa é inválido.',
      });
    }
    if (!isValidCPF(company.legalRepCpf)) {
      throw new AppError({
        code: ErrorCode.INVALID_DOCUMENT,
        message: 'O CPF do responsável legal é inválido.',
      });
    }
    if (!validateDataImageUrl(company.logoDataUrl)) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'A imagem do logotipo é inválida ou ultrapassa o limite permitido.',
      });
    }

    const ownerRole = await prisma.role.findUnique({
      where: {code: 'DONO'},
      include: {permissions: true},
    });

    if (!ownerRole) {
      throw new AppError({
        code: ErrorCode.INTERNAL_ERROR,
        message: 'Perfil inicial Dono não encontrado no banco.',
      });
    }

    const passwordHash = await hashSecret(owner.password);
    const pinHash = owner.pin ? await hashSecret(owner.pin) : null;
    const rawSessionToken = generateOpaqueToken(32);
    const sessionTokenHash = hashToken(rawSessionToken);
    const expiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000);

    const normalizedOwnerCpf = formatCpfOrCnpj(stripDocument(owner.cpf));
    const normalizedCnpj = formatCpfOrCnpj(stripDocument(company.cnpj));
    const normalizedLegalRepCpf = formatCpfOrCnpj(stripDocument(company.legalRepCpf));

    const result = await prisma.$transaction(async (tx) => {
      // Lock atômico contra concorrência na criação inicial
      const currentCompany = await tx.company.findUnique({where: {id: 'zinc-loja-unica'}});
      const currentOwners = await tx.user.count({where: {isOwner: true}});
      if (currentCompany?.setupCompleted && currentOwners > 0) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          message: 'A configuração inicial já foi concluída.',
          statusCode: 409,
        });
      }

      const savedCompany = await tx.company.upsert({
        where: {id: 'zinc-loja-unica'},
        update: {
          legalName: company.legalName,
          tradeName: company.tradeName,
          cnpj: normalizedCnpj,
          stateRegistration: company.stateRegistration || null,
          municipalRegistration: company.municipalRegistration || null,
          taxRegime: company.taxRegime,
          cnae: company.cnae || null,
          zipCode: company.zipCode || null,
          street: company.street,
          number: company.number,
          complement: company.complement || null,
          neighborhood: company.neighborhood,
          city: company.city,
          state: company.state,
          phone: company.phone,
          whatsapp: company.whatsapp || null,
          email: company.email,
          website: company.website || null,
          instagram: company.instagram || null,
          logoDataUrl: company.logoDataUrl || null,
          legalRepName: company.legalRepName,
          legalRepCpf: normalizedLegalRepCpf,
          legalRepRole: company.legalRepRole,
          openingHours: company.openingHours || null,
          pixKeyType: company.pixKeyType || null,
          pixKey: company.pixKey || null,
          pixReceiverName: company.pixReceiverName || null,
          pixCity: company.pixCity || null,
          bankDetails: company.bankDetails || null,
          receiptFooterText: company.receiptFooterText || null,
          rentalContractDefaultText: company.rentalContractDefaultText || null,
          orderContractDefaultText: company.orderContractDefaultText || null,
          setupCompleted: true,
        },
        create: {
          id: 'zinc-loja-unica',
          legalName: company.legalName,
          tradeName: company.tradeName,
          cnpj: normalizedCnpj,
          stateRegistration: company.stateRegistration || null,
          municipalRegistration: company.municipalRegistration || null,
          taxRegime: company.taxRegime,
          cnae: company.cnae || null,
          zipCode: company.zipCode || null,
          street: company.street,
          number: company.number,
          complement: company.complement || null,
          neighborhood: company.neighborhood,
          city: company.city,
          state: company.state,
          phone: company.phone,
          whatsapp: company.whatsapp || null,
          email: company.email,
          website: company.website || null,
          instagram: company.instagram || null,
          logoDataUrl: company.logoDataUrl || null,
          legalRepName: company.legalRepName,
          legalRepCpf: normalizedLegalRepCpf,
          legalRepRole: company.legalRepRole,
          openingHours: company.openingHours || null,
          pixKeyType: company.pixKeyType || null,
          pixKey: company.pixKey || null,
          pixReceiverName: company.pixReceiverName || null,
          pixCity: company.pixCity || null,
          bankDetails: company.bankDetails || null,
          receiptFooterText: company.receiptFooterText || null,
          rentalContractDefaultText: company.rentalContractDefaultText || null,
          orderContractDefaultText: company.orderContractDefaultText || null,
          setupCompleted: true,
        },
      });

      const createdOwner = await tx.user.create({
        data: {
          roleId: ownerRole.id,
          name: owner.name,
          email: owner.email,
          cpf: normalizedOwnerCpf,
          phone: owner.phone || null,
          passwordHash,
          pinHash,
          isOwner: true,
          mustChangePassword: false,
          active: true,
          lastLoginAt: new Date(),
        },
      });

      const createdSession = await tx.session.create({
        data: {
          userId: createdOwner.id,
          tokenHash: sessionTokenHash,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'] ?? null,
          expiresAt,
        },
      });

      return {savedCompany, createdOwner, createdSession};
    });

    await writeAuditLog(prisma, {
      actorUserId: result.createdOwner.id,
      actorName: result.createdOwner.name,
      actorRole: ownerRole.name,
      action: 'COMPANY_CREATED',
      entityType: 'Company',
      entityId: result.savedCompany.id,
      summary: `Primeiro acesso concluído: empresa ${result.savedCompany.tradeName} (${normalizedCnpj}) e conta do Dono cadastradas.`,
      after: result.savedCompany,
      ipAddress: request.ip,
      requestId: request.id,
    });

    if (paths?.setupTokenFile) {
      clearSetupToken(paths.setupTokenFile);
    }

    setSessionCookie(request, reply, rawSessionToken, expiresAt);

    const permissions = computeEffectivePermissions({
      isOwner: true,
      rolePermissionKeys: ownerRole.permissions.map((p) => p.permissionKey),
      overrides: [],
    });

    return reply.status(201).send({
      sessionToken: rawSessionToken,
      company: result.savedCompany,
      user: {
        id: result.createdOwner.id,
        name: result.createdOwner.name,
        email: result.createdOwner.email,
        cpf: result.createdOwner.cpf,
        phone: result.createdOwner.phone,
        avatarDataUrl: result.createdOwner.avatarDataUrl,
        isOwner: true,
        mustChangePassword: false,
        hasPin: Boolean(result.createdOwner.pinHash),
        roleId: ownerRole.id,
        roleCode: ownerRole.code,
        roleName: ownerRole.name,
        isAdminAreaAllowed: true,
        permissions,
      },
    });
  });

  app.post('/api/v1/auth/login', async (request, reply) => {
    const ipDecision = loginIpRateLimiter.consume(request.ip || 'unknown');
    if (!ipDecision.allowed) {
      throw new AppError({
        code: ErrorCode.RATE_LIMITED,
        message: `Muitas tentativas de login a partir deste endereço. Aguarde ${ipDecision.retryAfterSeconds}s e tente novamente.`,
        statusCode: 429,
      });
    }

    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados de login inválidos.',
      });
    }

    const {email, password} = parsed.data;
    const settingsRows = await prisma.setting.findMany({
      where: {key: {in: ['auth.maxFailedAttempts', 'auth.lockoutMinutes', 'auth.sessionHours']}},
    });
    const settingsMap = new Map(settingsRows.map((s) => [s.key, s.value]));
    const maxAttempts = parseSettingInt(settingsMap.get('auth.maxFailedAttempts'), 5);
    const lockoutMinutes = parseSettingInt(settingsMap.get('auth.lockoutMinutes'), 15);
    const sessionHours = parseSettingInt(settingsMap.get('auth.sessionHours'), 12);

    const user = await prisma.user.findUnique({
      where: {email},
      include: {
        role: {include: {permissions: true}},
        permissionOverrides: true,
      },
    });

    if (!user || !user.active || !user.role.active) {
      const dummyHash = await getDummyPasswordHash();
      await verifySecret(dummyHash, password);
      if (unknownLoginAuditLimiter.consume(request.ip || 'unknown').allowed) {
        await writeAuditLog(prisma, {
          actorName: email,
          action: 'AUTH_LOGIN_FAILED',
          entityType: 'Session',
          summary: `Tentativa de login com e-mail não encontrado ou conta inativa (${email}).`,
          ipAddress: request.ip,
          requestId: request.id,
        });
      }
      throw new AppError({
        code: ErrorCode.UNAUTHORIZED,
        message: 'E-mail ou senha inválidos.',
        statusCode: 401,
      });
    }

    const now = new Date();
    if (user.lockedUntil && user.lockedUntil > now) {
      const remainingMinutes = Math.max(
        1,
        Math.ceil((user.lockedUntil.getTime() - now.getTime()) / 60000),
      );
      throw new AppError({
        code: ErrorCode.ACCOUNT_LOCKED,
        message: `Conta temporariamente bloqueada após várias tentativas incorretas. Tente novamente em ${remainingMinutes} minuto(s) ou peça redefinição ao Dono.`,
        statusCode: 423,
      });
    }

    const passwordValid = await verifySecret(user.passwordHash, password);
    if (!passwordValid) {
      const incremented = await prisma.user.update({
        where: {id: user.id},
        data: {
          failedLoginCount: {increment: 1},
        },
        select: {failedLoginCount: true},
      });
      const nextCount = incremented.failedLoginCount;
      const shouldLock = nextCount >= maxAttempts;
      const appliedLockMinutes = shouldLock
        ? computeProgressiveLockMinutes(nextCount, maxAttempts, lockoutMinutes)
        : 0;
      const lockedUntil = shouldLock
        ? new Date(Date.now() + appliedLockMinutes * 60 * 1000)
        : null;

      if (lockedUntil) {
        await prisma.user.updateMany({
          where: {id: user.id, failedLoginCount: nextCount},
          data: {lockedUntil},
        });
      }

      await writeAuditLog(prisma, {
        actorUserId: user.id,
        actorName: user.name,
        actorRole: user.role.name,
        action: shouldLock ? 'AUTH_LOGIN_LOCKED' : 'AUTH_LOGIN_FAILED',
        entityType: 'User',
        entityId: user.id,
        summary: shouldLock
          ? `Conta de ${user.name} bloqueada temporariamente por ${appliedLockMinutes} minuto(s) após ${nextCount} falha(s) de senha.`
          : `Falha de login (${nextCount}/${maxAttempts}) para ${user.email}.`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      if (shouldLock) {
        throw new AppError({
          code: ErrorCode.ACCOUNT_LOCKED,
          message: `Muitas tentativas incorretas. Conta bloqueada por ${appliedLockMinutes} minuto(s).`,
          statusCode: 423,
        });
      }

      throw new AppError({
        code: ErrorCode.UNAUTHORIZED,
        message: 'E-mail ou senha inválidos.',
        statusCode: 401,
      });
    }

    const rawSessionToken = generateOpaqueToken(32);
    const tokenHash = hashToken(rawSessionToken);
    const expiresAt = new Date(Date.now() + sessionHours * 60 * 60 * 1000);

    await prisma.$transaction([
      prisma.user.update({
        where: {id: user.id},
        data: {
          failedLoginCount: 0,
          lockedUntil: null,
          lastLoginAt: now,
        },
      }),
      prisma.session.create({
        data: {
          userId: user.id,
          tokenHash,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'] ?? null,
          expiresAt,
        },
      }),
    ]);

    await writeAuditLog(prisma, {
      actorUserId: user.id,
      actorName: user.name,
      actorRole: user.role.name,
      action: 'AUTH_LOGIN_SUCCESS',
      entityType: 'Session',
      entityId: user.id,
      summary: `Login realizado por ${user.name} (${user.role.name}).`,
      ipAddress: request.ip,
      requestId: request.id,
    });

    setSessionCookie(request, reply, rawSessionToken, expiresAt);

    const permissions = computeEffectivePermissions({
      isOwner: user.isOwner,
      rolePermissionKeys: user.role.permissions.map((p) => p.permissionKey),
      overrides: user.permissionOverrides,
    });

    return reply.status(200).send({
      sessionToken: rawSessionToken,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        cpf: user.cpf,
        phone: user.phone,
        avatarDataUrl: user.avatarDataUrl,
        isOwner: user.isOwner,
        mustChangePassword: user.mustChangePassword,
        hasPin: Boolean(user.pinHash),
        roleId: user.roleId,
        roleCode: user.role.code,
        roleName: user.role.name,
        isAdminAreaAllowed: user.isOwner || user.role.isAdminAreaAllowed,
        permissions,
      },
    });
  });

  // Desbloqueio local emergencial (exclusivo em loopback no computador Servidor)
  app.post('/api/v1/auth/unlock-account-local', async (request, reply) => {
    if (!isLoopbackIp(request.ip)) {
      throw new AppError({
        code: ErrorCode.FORBIDDEN,
        statusCode: 403,
        message: 'O desbloqueio emergencial só pode ser executado localmente no computador do Servidor.',
      });
    }

    const rateDecision = localUnlockRateLimiter.consume(request.ip || '127.0.0.1');
    if (!rateDecision.allowed) {
      throw new AppError({
        code: ErrorCode.RATE_LIMITED,
        statusCode: 429,
        message: `Muitas tentativas de desbloqueio local. Aguarde ${rateDecision.retryAfterSeconds}s.`,
      });
    }

    const parsed = localUnlockSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Informe o e-mail da conta para desbloquear.',
      });
    }

    const target = await prisma.user.findUnique({
      where: {email: parsed.data.email},
      include: {role: true},
    });

    if (target) {
      await prisma.user.update({
        where: {id: target.id},
        data: {
          failedLoginCount: 0,
          lockedUntil: null,
          pinFailedCount: 0,
          pinLockedUntil: null,
        },
      });
      await writeAuditLog(prisma, {
        actorUserId: target.id,
        actorName: target.name,
        actorRole: target.role.name,
        action: 'AUTH_ACCOUNT_UNLOCKED_LOCAL',
        entityType: 'User',
        entityId: target.id,
        summary: `Bloqueio temporário de login e PIN limpo localmente em loopback para ${target.email}.`,
        ipAddress: request.ip,
        requestId: request.id,
      });
    }

    return reply.status(200).send({
      ok: true,
      message: 'Se a conta existir neste servidor, o bloqueio temporário foi removido.',
    });
  });

  app.post('/api/v1/auth/logout', async (request, reply) => {
    const actor = await resolveActorFromRequest(prisma, request).catch(() => null);
    if (actor) {
      await prisma.session.update({
        where: {id: actor.sessionId},
        data: {revokedAt: new Date()},
      });

      await writeAuditLog(prisma, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'AUTH_LOGOUT',
        entityType: 'Session',
        entityId: actor.sessionId,
        summary: `Sessão encerrada por ${actor.name}.`,
        ipAddress: request.ip,
        requestId: request.id,
      });
    }
    clearSessionCookie(request, reply);
    return reply.status(200).send({ok: true});
  });

  app.get(
    '/api/v1/auth/me',
    {preHandler: requireAuth(prisma, {allowMustChangePassword: true})},
    async (request, reply) => {
      return reply.status(200).send({user: serializeActor(request.authUser!)});
    },
  );

  app.post(
    '/api/v1/auth/change-password',
    {preHandler: requireAuth(prisma, {allowMustChangePassword: true})},
    async (request, reply) => {
      const parsed = changePasswordSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Senha inválida.',
        });
      }

      const actor = request.authUser!;
      const user = await prisma.user.findUnique({where: {id: actor.userId}});
      if (!user) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Usuário não encontrado.'});
      }

      const currentMatches = await verifySecret(user.passwordHash, parsed.data.currentPassword);
      if (!currentMatches) {
        throw new AppError({
          code: ErrorCode.UNAUTHORIZED,
          message: 'A senha atual informada está incorreta.',
        });
      }

      if (parsed.data.currentPassword === parsed.data.newPassword) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'A nova senha precisa ser diferente da senha atual.',
        });
      }

      const newHash = await securityCrypto.hashSecret(parsed.data.newPassword);
      const now = new Date();
      await prisma.$transaction([
        prisma.user.update({
          where: {id: user.id},
          data: {
            passwordHash: newHash,
            mustChangePassword: false,
            failedLoginCount: 0,
            lockedUntil: null,
          },
        }),
        prisma.session.updateMany({
          where: {
            userId: user.id,
            id: {not: actor.sessionId},
            revokedAt: null,
          },
          data: {revokedAt: now},
        }),
      ]);

      await writeAuditLog(prisma, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'AUTH_PASSWORD_CHANGED',
        entityType: 'User',
        entityId: actor.userId,
        summary: `Senha alterada pelo próprio usuário (${actor.name}).`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(200).send({ok: true});
    },
  );

  app.post(
    '/api/v1/auth/pin-switch',
    {preHandler: requireAuth(prisma)},
    async (request, reply) => {
      const currentActor = request.authUser!;
      const sessionPinDecision = pinSessionRateLimiter.consume(currentActor.sessionId);
      if (!sessionPinDecision.allowed) {
        throw new AppError({
          code: ErrorCode.RATE_LIMITED,
          statusCode: 429,
          message: `Limite de tentativas de troca por PIN nesta sessão excedido. Aguarde ${sessionPinDecision.retryAfterSeconds}s ou entre com e-mail e senha.`,
        });
      }

      const parsed = pinSwitchSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados inválidos para troca por PIN.',
        });
      }

      const target = await prisma.user.findUnique({
        where: {email: parsed.data.email},
        include: {
          role: {include: {permissions: true}},
          permissionOverrides: true,
        },
      });

      if (!target || !target.active || !target.role.active) {
        throw new AppError({
          code: ErrorCode.UNAUTHORIZED,
          message: 'Operador não encontrado ou inativo.',
        });
      }

      const permissions = computeEffectivePermissions({
        isOwner: target.isOwner,
        rolePermissionKeys: target.role.permissions.map((p) => p.permissionKey),
        overrides: target.permissionOverrides,
      }).filter((p) => !p.startsWith('admin:'));

      const rawEffective = computeEffectivePermissions({
        isOwner: target.isOwner,
        rolePermissionKeys: target.role.permissions.map((p) => p.permissionKey),
        overrides: target.permissionOverrides,
      });

      if (
        target.isOwner ||
        target.role.code === 'DONO' ||
        target.role.isAdminAreaAllowed ||
        rawEffective.some((p) => p.startsWith('admin:'))
      ) {
        throw new AppError({
          code: ErrorCode.FORBIDDEN,
          statusCode: 403,
          message:
            'A troca rápida por PIN no balcão não é permitida para o Dono nem para perfis administrativos. Entre com e-mail e senha.',
        });
      }

      if (target.mustChangePassword) {
        throw new AppError({
          code: ErrorCode.FORBIDDEN,
          message: 'Este operador possui troca de senha pendente e precisa entrar com e-mail e senha.',
        });
      }

      if (!target.pinHash) {
        throw new AppError({
          code: ErrorCode.BUSINESS_RULE_ERROR,
          message: 'Este operador ainda não cadastrou um PIN rápido em Meu Perfil.',
        });
      }

      const now = new Date();
      if (target.pinLockedUntil && target.pinLockedUntil > now) {
        throw new AppError({
          code: ErrorCode.ACCOUNT_LOCKED,
          message: 'PIN deste operador temporariamente bloqueado. Aguarde ou entre com e-mail e senha.',
          statusCode: 423,
        });
      }

      const settingsRows = await prisma.setting.findMany({
        where: {key: {in: ['auth.maxFailedAttempts', 'auth.lockoutMinutes', 'auth.sessionHours']}},
      });
      const settingsMap = new Map(settingsRows.map((s) => [s.key, s.value]));
      const maxAttempts = parseSettingInt(settingsMap.get('auth.maxFailedAttempts'), 5);
      const lockoutMinutes = parseSettingInt(settingsMap.get('auth.lockoutMinutes'), 15);
      const sessionHours = parseSettingInt(settingsMap.get('auth.sessionHours'), 12);

      const pinOk = await verifySecret(target.pinHash, parsed.data.pin);
      if (!pinOk) {
        const incremented = await prisma.user.update({
          where: {id: target.id},
          data: {
            pinFailedCount: {increment: 1},
          },
          select: {pinFailedCount: true},
        });
        const nextCount = incremented.pinFailedCount;
        const shouldLock = nextCount >= maxAttempts;
        const appliedLockMinutes = shouldLock
          ? computeProgressiveLockMinutes(nextCount, maxAttempts, lockoutMinutes)
          : 0;
        const pinLockedUntil = shouldLock
          ? new Date(Date.now() + appliedLockMinutes * 60 * 1000)
          : null;

        if (pinLockedUntil) {
          await prisma.user.updateMany({
            where: {id: target.id, pinFailedCount: nextCount},
            data: {pinLockedUntil},
          });
        }

        await writeAuditLog(prisma, {
          actorUserId: currentActor.userId,
          actorName: currentActor.name,
          actorRole: currentActor.roleName,
          action: shouldLock ? 'AUTH_PIN_SWITCH_LOCKED' : 'AUTH_PIN_SWITCH_FAILED',
          entityType: 'User',
          entityId: target.id,
          summary: shouldLock
            ? `PIN do operador ${target.email} bloqueado por ${appliedLockMinutes} minuto(s) após ${nextCount} falha(s) no PDV.`
            : `Tentativa de troca de operador no PDV falhou para ${target.email} (PIN incorreto ${nextCount}/${maxAttempts}).`,
          ipAddress: request.ip,
          requestId: request.id,
        });

        if (shouldLock) {
          throw new AppError({
            code: ErrorCode.ACCOUNT_LOCKED,
            message: `Muitas tentativas incorretas de PIN. PIN bloqueado por ${appliedLockMinutes} minuto(s).`,
            statusCode: 423,
          });
        }

        throw new AppError({
          code: ErrorCode.UNAUTHORIZED,
          message: 'PIN do operador incorreto.',
        });
      }

      const rawSessionToken = generateOpaqueToken(32);
      const tokenHash = hashToken(rawSessionToken);
      const expiresAt = new Date(now.getTime() + sessionHours * 60 * 60 * 1000);

      await prisma.$transaction([
        prisma.user.update({
          where: {id: target.id},
          data: {
            pinFailedCount: 0,
            pinLockedUntil: null,
            lastLoginAt: now,
          },
        }),
        prisma.session.update({
          where: {id: currentActor.sessionId},
          data: {revokedAt: now},
        }),
        prisma.session.create({
          data: {
            userId: target.id,
            tokenHash,
            ipAddress: request.ip,
            userAgent: request.headers['user-agent'] ?? null,
            expiresAt,
          },
        }),
      ]);

      await writeAuditLog(prisma, {
        actorUserId: target.id,
        actorName: target.name,
        actorRole: target.role.name,
        action: 'AUTH_PIN_SWITCH',
        entityType: 'Session',
        entityId: target.id,
        summary: `Troca rápida de operador via PIN: de ${currentActor.name} para ${target.name}.`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      setSessionCookie(request, reply, rawSessionToken, expiresAt);

      return reply.status(200).send({
        sessionToken: rawSessionToken,
        user: {
          id: target.id,
          name: target.name,
          email: target.email,
          cpf: target.cpf,
          phone: target.phone,
          avatarDataUrl: target.avatarDataUrl,
          isOwner: false,
          mustChangePassword: target.mustChangePassword,
          hasPin: true,
          roleId: target.roleId,
          roleCode: target.role.code,
          roleName: target.role.name,
          isAdminAreaAllowed: false,
          permissions,
        },
      });
    },
  );

  app.post('/api/v1/auth/forgot-password', async (request, reply) => {
    const ipDecision = forgotPasswordIpLimiter.consume(request.ip || 'unknown');
    if (!ipDecision.allowed) {
      throw new AppError({
        code: ErrorCode.RATE_LIMITED,
        statusCode: 429,
        message: `Muitas solicitações de recuperação de senha. Aguarde ${ipDecision.retryAfterSeconds}s e tente novamente.`,
      });
    }

    const parsed = forgotPasswordSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Informe um e-mail válido.',
      });
    }

    const emailDecision = forgotPasswordEmailLimiter.consume(parsed.data.email);
    if (!emailDecision.allowed) {
      throw new AppError({
        code: ErrorCode.RATE_LIMITED,
        statusCode: 429,
        message: `Limite de solicitações de recuperação atingido para este e-mail. Aguarde ${emailDecision.retryAfterSeconds}s.`,
      });
    }

    const mailSetting = await prisma.setting.findUnique({where: {key: 'mail.configured'}});
    const mailConfigured = mailSetting?.value === 'true';

    if (!mailConfigured) {
      return reply.status(200).send({
        mailConfigured: false,
        ownerRecoveryRequired: true,
        message:
          'Este servidor está operando offline sem serviço de e-mail configurado. Peça ao Dono ou Administrador da ZiNC Decorações & Festas para validar sua identidade e gerar um código temporário de uso único ou senha provisória em Administração → Funcionários e Perfis.',
      });
    }

    const user = await prisma.user.findUnique({where: {email: parsed.data.email}});
    if (user && user.active) {
      const rawToken = generateOpaqueToken(24);
      const tokenHash = hashToken(rawToken);
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
      await prisma.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash,
          expiresAt,
        },
      });
      await writeAuditLog(prisma, {
        actorUserId: user.id,
        actorName: user.name,
        action: 'AUTH_FORGOT_PASSWORD_REQUESTED',
        entityType: 'User',
        entityId: user.id,
        summary: `Solicitação de recuperação de senha registrada para ${user.email}.`,
        ipAddress: request.ip,
        requestId: request.id,
      });
    }

    return reply.status(200).send({
      mailConfigured: true,
      ownerRecoveryRequired: false,
      message:
        'Se o e-mail informado estiver cadastrado e ativo, as instruções com token de curta duração foram preparadas.',
    });
  });

  app.post('/api/v1/auth/reset-password', async (request, reply) => {
    const ipDecision = resetPasswordIpLimiter.consume(request.ip || 'unknown');
    if (!ipDecision.allowed) {
      throw new AppError({
        code: ErrorCode.RATE_LIMITED,
        statusCode: 429,
        message: `Muitas tentativas de redefinição de senha. Aguarde ${ipDecision.retryAfterSeconds}s e tente novamente.`,
      });
    }

    const parsed = resetPasswordSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados de redefinição inválidos.',
      });
    }

    // Valida o token ANTES de calcular o hash Argon2 (custo de 64 MB por tentativa)
    const tokenHash = hashToken(parsed.data.token.trim());
    const now = new Date();
    const precheckToken = await prisma.passwordResetToken.findUnique({
      where: {tokenHash},
      select: {id: true, usedAt: true, expiresAt: true},
    });
    if (!precheckToken || precheckToken.usedAt || precheckToken.expiresAt <= now) {
      throw new AppError({
        code: ErrorCode.UNAUTHORIZED,
        message: 'Código de recuperação inválido, já utilizado ou expirado.',
        statusCode: 401,
      });
    }

    const newPasswordHash = await securityCrypto.hashSecret(parsed.data.newPassword);

    const targetUser = await prisma.$transaction(async (tx) => {
      const tokenRow = await tx.passwordResetToken.findUnique({
        where: {tokenHash},
        include: {
          user: {include: {role: true}},
        },
      });

      if (!tokenRow || tokenRow.usedAt || tokenRow.expiresAt <= now) {
        throw new AppError({
          code: ErrorCode.UNAUTHORIZED,
          message: 'Código de recuperação inválido, já utilizado ou expirado.',
          statusCode: 401,
        });
      }

      // Consumo atômico de uso único
      const consumed = await tx.passwordResetToken.updateMany({
        where: {id: tokenRow.id, usedAt: null},
        data: {usedAt: now},
      });
      if (consumed.count !== 1) {
        throw new AppError({
          code: ErrorCode.UNAUTHORIZED,
          message: 'Este código de recuperação já foi utilizado.',
          statusCode: 401,
        });
      }

      await tx.user.update({
        where: {id: tokenRow.userId},
        data: {
          passwordHash: newPasswordHash,
          mustChangePassword: false,
          failedLoginCount: 0,
          lockedUntil: null,
          pinFailedCount: 0,
          pinLockedUntil: null,
        },
      });

      // Revogar sessões antigas após redefinição de senha
      await tx.session.updateMany({
        where: {userId: tokenRow.userId, revokedAt: null},
        data: {revokedAt: now},
      });

      return tokenRow.user;
    });

    await writeAuditLog(prisma, {
      actorUserId: targetUser.id,
      actorName: targetUser.name,
      actorRole: targetUser.role.name,
      action: 'AUTH_PASSWORD_RESET_COMPLETED',
      entityType: 'User',
      entityId: targetUser.id,
      summary: `Senha redefinida com token de uso único para ${targetUser.name}.`,
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(200).send({
      ok: true,
      message: 'Senha redefinida com sucesso! Você já pode entrar com a nova senha.',
    });
  });

  app.patch(
    '/api/v1/auth/profile',
    {preHandler: requireAuth(prisma)},
    async (request, reply) => {
      const parsed = profilePatchSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados de perfil inválidos.',
        });
      }

      const data = parsed.data;
      if (data.cpf && data.cpf.trim()) {
        if (!isValidCPF(data.cpf)) {
          throw new AppError({
            code: ErrorCode.INVALID_DOCUMENT,
            message: 'O CPF informado no seu perfil é inválido.',
          });
        }
      }
      if (!validateDataImageUrl(data.avatarDataUrl)) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'A foto de perfil é inválida ou muito grande.',
        });
      }

      const actor = request.authUser!;
      const beforeUser = await prisma.user.findUnique({where: {id: actor.userId}});
      if (!beforeUser) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Usuário não encontrado.'});
      }

      const wantsPinChange = Boolean(data.clearPin) || Boolean(data.pin && data.pin.trim());
      if (wantsPinChange) {
        if (!data.currentPassword) {
          throw new AppError({
            code: ErrorCode.VALIDATION_ERROR,
            statusCode: 422,
            message: 'Informe sua senha atual para definir, alterar ou remover o PIN do PDV.',
          });
        }
        const passwordOk = await verifySecret(beforeUser.passwordHash, data.currentPassword);
        if (!passwordOk) {
          throw new AppError({
            code: ErrorCode.UNAUTHORIZED,
            statusCode: 401,
            message: 'Senha atual incorreta. O PIN do PDV não foi alterado.',
          });
        }
      }

      let nextPinHash = beforeUser.pinHash;
      if (data.clearPin) {
        nextPinHash = null;
      } else if (data.pin && data.pin.trim()) {
        nextPinHash = await securityCrypto.hashSecret(data.pin.trim());
      }

      const normalizedCpf =
        data.cpf === undefined
          ? beforeUser.cpf
          : data.cpf && data.cpf.trim()
            ? formatCpfOrCnpj(stripDocument(data.cpf))
            : null;
      const normalizedPhone =
        data.phone === undefined
          ? beforeUser.phone
          : data.phone && data.phone.trim()
            ? data.phone.trim()
            : null;

      // Atualiza SOMENTE campos pessoais não privilegiados (nunca roleId, isOwner ou active)
      const updated = await prisma.user.update({
        where: {id: actor.userId},
        data: {
          name: data.name,
          cpf: normalizedCpf,
          phone: normalizedPhone,
          avatarDataUrl:
            data.avatarDataUrl !== undefined ? data.avatarDataUrl : beforeUser.avatarDataUrl,
          pinHash: nextPinHash,
        },
      });

      await writeAuditLog(prisma, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'PROFILE_UPDATED',
        entityType: 'User',
        entityId: actor.userId,
        summary: `Perfil pessoal atualizado por ${actor.name}.`,
        before: {
          name: beforeUser.name,
          cpf: beforeUser.cpf,
          phone: beforeUser.phone,
          hasPin: Boolean(beforeUser.pinHash),
        },
        after: {
          name: updated.name,
          cpf: updated.cpf,
          phone: updated.phone,
          hasPin: Boolean(updated.pinHash),
        },
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(200).send({
        user: {
          ...serializeActor(actor),
          name: updated.name,
          cpf: updated.cpf,
          phone: updated.phone,
          avatarDataUrl: updated.avatarDataUrl,
          hasPin: Boolean(updated.pinHash),
        },
      });
    },
  );
}
