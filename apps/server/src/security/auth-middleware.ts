import type {PrismaClient} from '@prisma/client';
import type {FastifyReply, FastifyRequest} from 'fastify';
import {ALL_PERMISSION_KEYS, AppError, ErrorCode} from '@zinc/shared';
import {hashToken} from './crypto.js';
import {isAllowedCorsOrigin, isSameServerHostOrigin} from './origin.js';

export const SESSION_COOKIE_NAME = 'zinc_session';

export interface AuthenticatedActor {
  sessionId: string;
  userId: string;
  name: string;
  email: string;
  cpf: string | null;
  phone: string | null;
  avatarDataUrl: string | null;
  isOwner: boolean;
  mustChangePassword: boolean;
  hasPin: boolean;
  roleId: string;
  roleCode: string;
  roleName: string;
  isAdminAreaAllowed: boolean;
  permissions: string[];
  permissionSet: Set<string>;
}

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthenticatedActor;
    authSource?: 'bearer' | 'cookie';
  }
}

export function isHttpsRequest(request: FastifyRequest): boolean {
  return request.protocol === 'https';
}

export function setSessionCookie(
  request: FastifyRequest,
  reply: FastifyReply,
  rawToken: string,
  expiresAt: Date,
): void {
  const secure = isHttpsRequest(request);
  reply.setCookie(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    secure,
    sameSite: secure ? 'none' : 'lax',
    partitioned: secure ? true : undefined,
    path: '/',
    expires: expiresAt,
  });
}

export function clearSessionCookie(request: FastifyRequest, reply: FastifyReply): void {
  const secure = isHttpsRequest(request);
  reply.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure,
    sameSite: secure ? 'none' : 'lax',
    partitioned: secure ? true : undefined,
    path: '/',
  });
}

function extractRawToken(request: FastifyRequest): {
  token: string | null;
  source: 'bearer' | 'cookie' | null;
} {
  const authHeader = request.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return {token, source: 'bearer'};
  }
  const cookieToken = request.cookies?.[SESSION_COOKIE_NAME];
  if (typeof cookieToken === 'string' && cookieToken.trim()) {
    return {token: cookieToken.trim(), source: 'cookie'};
  }
  return {token: null, source: null};
}

function verifyCookieOrigin(request: FastifyRequest): boolean {
  const method = request.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }

  const originHeader = request.headers.origin;
  if (typeof originHeader !== 'string' || !originHeader.trim() || originHeader === 'null') {
    return false;
  }

  // O Fastify resolve request.host respeitando a política configurada de trustProxy.
  const requestHost = typeof request.host === 'string' ? request.host : request.headers.host;
  return isAllowedCorsOrigin(originHeader) || isSameServerHostOrigin(originHeader, requestHost);
}

export function computeEffectivePermissions(params: {
  isOwner: boolean;
  rolePermissionKeys: string[];
  overrides: Array<{permissionKey: string; granted: boolean}>;
}): string[] {
  if (params.isOwner) {
    return [...ALL_PERMISSION_KEYS];
  }
  const set = new Set(params.rolePermissionKeys);
  for (const ov of params.overrides) {
    if (ov.granted) {
      set.add(ov.permissionKey);
    } else {
      set.delete(ov.permissionKey);
    }
  }
  return Array.from(set).sort();
}

export async function resolveActorFromRequest(
  prisma: PrismaClient,
  request: FastifyRequest,
): Promise<AuthenticatedActor | null> {
  if (request.authUser) return request.authUser;

  const {token, source} = extractRawToken(request);
  if (!token || !source) return null;

  if (source === 'cookie' && !verifyCookieOrigin(request)) {
    throw new AppError({
      code: ErrorCode.FORBIDDEN,
      message: 'Origem da requisição não autorizada para esta sessão.',
      statusCode: 403,
    });
  }

  const tokenHash = hashToken(token);
  const session = await prisma.session.findUnique({
    where: {tokenHash},
    include: {
      user: {
        include: {
          role: {
            include: {
              permissions: true,
            },
          },
          permissionOverrides: true,
        },
      },
    },
  });

  if (!session || session.revokedAt || session.expiresAt <= new Date()) {
    return null;
  }

  if (!session.user.active || !session.user.role.active) {
    return null;
  }

  const permissions = computeEffectivePermissions({
    isOwner: session.user.isOwner,
    rolePermissionKeys: session.user.role.permissions.map((rp) => rp.permissionKey),
    overrides: session.user.permissionOverrides,
  });

  const actor: AuthenticatedActor = {
    sessionId: session.id,
    userId: session.user.id,
    name: session.user.name,
    email: session.user.email,
    cpf: session.user.cpf,
    phone: session.user.phone,
    avatarDataUrl: session.user.avatarDataUrl,
    isOwner: session.user.isOwner,
    mustChangePassword: session.user.mustChangePassword,
    hasPin: Boolean(session.user.pinHash),
    roleId: session.user.roleId,
    roleCode: session.user.role.code,
    roleName: session.user.role.name,
    isAdminAreaAllowed: session.user.isOwner || session.user.role.isAdminAreaAllowed,
    permissions,
    permissionSet: new Set(permissions),
  };

  request.authUser = actor;
  request.authSource = source;

  // Atualiza lastSeenAt no máximo a cada 3 minutos para evitar escrita excessiva no SQLite
  const nowMs = Date.now();
  if (nowMs - session.lastSeenAt.getTime() >= 3 * 60 * 1000) {
    void prisma.session
      .update({
        where: {id: session.id},
        data: {lastSeenAt: new Date(nowMs)},
      })
      .catch(() => undefined);
  }

  return actor;
}

export function requireAuth(prisma: PrismaClient, options?: {allowMustChangePassword?: boolean}) {
  return async (request: FastifyRequest) => {
    const actor = await resolveActorFromRequest(prisma, request);
    if (!actor) {
      throw new AppError({
        code: ErrorCode.UNAUTHORIZED,
        message: 'Você precisa entrar com seu e-mail e senha para acessar esta função.',
        statusCode: 401,
      });
    }
    if (actor.mustChangePassword && !options?.allowMustChangePassword) {
      throw new AppError({
        code: ErrorCode.FORBIDDEN,
        message: 'É obrigatório cadastrar uma nova senha antes de continuar usando o sistema.',
        statusCode: 403,
      });
    }
  };
}

export function requirePermission(prisma: PrismaClient, permissionKey: string) {
  return async (request: FastifyRequest) => {
    const authPre = requireAuth(prisma);
    await authPre(request);
    const actor = request.authUser!;

    if (actor.isOwner) return;

    if (permissionKey.startsWith('admin:') && !actor.isAdminAreaAllowed && !actor.permissionSet.has(permissionKey)) {
      throw new AppError({
        code: ErrorCode.FORBIDDEN,
        message: 'Acesso restrito: somente o Dono ou usuários autorizados podem acessar a área administrativa.',
        statusCode: 403,
      });
    }

    if (!actor.permissionSet.has(permissionKey)) {
      throw new AppError({
        code: ErrorCode.FORBIDDEN,
        message: `Você não possui permissão para esta ação (${permissionKey}).`,
        statusCode: 403,
      });
    }
  };
}

export function serializeActor(actor: AuthenticatedActor) {
  return {
    id: actor.userId,
    name: actor.name,
    email: actor.email,
    cpf: actor.cpf,
    phone: actor.phone,
    avatarDataUrl: actor.avatarDataUrl,
    isOwner: actor.isOwner,
    mustChangePassword: actor.mustChangePassword,
    hasPin: actor.hasPin,
    roleId: actor.roleId,
    roleCode: actor.roleCode,
    roleName: actor.roleName,
    isAdminAreaAllowed: actor.isAdminAreaAllowed,
    permissions: actor.permissions,
  };
}
