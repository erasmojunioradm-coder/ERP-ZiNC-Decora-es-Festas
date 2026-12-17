import type {PrismaClient} from '@prisma/client';
import type {FastifyInstance} from 'fastify';
import os from 'node:os';
import {
  AppError,
  ErrorCode,
  formatDiagnosticReportMarkdown,
  sanitizeDiagnosticData,
  sanitizeDiagnosticText,
  sanitizeRequestBodyForDiagnostic,
  SYSTEM_CONSTANTS,
  toUTCISO,
} from '@zinc/shared';
import {z} from 'zod';
import {CURRENT_SCHEMA_VERSION} from '../db.js';
import type {DataPaths} from '../paths.js';
import {writeAuditLog} from '../security/audit.js';
import {
  requireAuth,
  requirePermission,
  resolveActorFromRequest,
} from '../security/auth-middleware.js';
import {
  appendServerLog,
  exportSanitizedServerLogs,
  readRecentServerLogLines,
} from '../diagnostics/logger.js';
import {MemoryRateLimiter} from '../security/rate-limit.js';

const clientErrorSchema = z.object({
  requestId: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_-]{4,100}$/, 'requestId inválido.')
    .optional(),
  source: z.enum(['web', 'desktop']).default('web'),
  severity: z.enum(['error', 'warn']).default('error'),
  code: z.string().trim().max(64).default('CLIENT_RUNTIME_ERROR'),
  httpStatus: z.number().int().optional(),
  method: z.string().trim().max(16).optional(),
  path: z.string().trim().max(300).optional(),
  route: z.string().trim().max(240).optional(),
  screen: z.string().trim().max(120).optional(),
  userAction: z.string().trim().max(160).optional(),
  message: z.string().trim().min(1).max(2000),
  stack: z.string().max(8000).optional().nullable(),
  context: z.unknown().optional(),
});

const resolveErrorSchema = z.object({
  resolved: z.boolean(),
});

const DIAGNOSTICS_WINDOW_MS = 60_000;
const DIAGNOSTICS_ANON_LIMIT = 25;
const DIAGNOSTICS_AUTH_LIMIT = 90;

export function registerDiagnosticRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  paths: DataPaths,
  journalMode: string,
  port: number,
): void {
  const anonDiagnosticsLimiter = new MemoryRateLimiter({
    maxAttempts: DIAGNOSTICS_ANON_LIMIT,
    windowMs: DIAGNOSTICS_WINDOW_MS,
    maxEntries: 5000,
  });
  const authDiagnosticsLimiter = new MemoryRateLimiter({
    maxAttempts: DIAGNOSTICS_AUTH_LIMIT,
    windowMs: DIAGNOSTICS_WINDOW_MS,
    maxEntries: 5000,
  });
  anonDiagnosticsLimiter.startCleanupInterval(5 * 60 * 1000);
  authDiagnosticsLimiter.startCleanupInterval(5 * 60 * 1000);

  app.addHook('onClose', async () => {
    anonDiagnosticsLimiter.stopCleanupInterval();
    authDiagnosticsLimiter.stopCleanupInterval();
  });

  // Registrar erro ocorrido no navegador ou no Desktop Electron (com sanitização obrigatória e rate limit)
  app.post('/api/v1/diagnostics/client-errors', async (request, reply) => {
    const actor = await resolveActorFromRequest(prisma, request).catch(() => null);
    const decision = actor
      ? authDiagnosticsLimiter.consume(`user:${actor.userId}`)
      : anonDiagnosticsLimiter.consume(`ip:${request.ip || 'unknown'}`);
    if (!decision.allowed) {
      throw new AppError({
        code: ErrorCode.RATE_LIMITED,
        message: 'Limite temporário de envio de eventos de diagnóstico atingido. Aguarde alguns instantes.',
        statusCode: 429,
      });
    }

    const parsed = clientErrorSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Dados inválidos no registro de diagnóstico.',
      });
    }

    const data = parsed.data;
    const reqId = data.requestId || request.id;

    const cleanMessage = sanitizeDiagnosticText(data.message, 1500);
    const cleanStack = data.stack ? sanitizeDiagnosticText(data.stack, 4000) : null;
    const rawContext =
      data.context !== undefined ? JSON.stringify(sanitizeDiagnosticData(data.context)) : null;
    const cleanContext = rawContext && rawContext.length > 8000 ? rawContext.slice(0, 8000) : rawContext;

    const created = await prisma.diagnosticError.create({
      data: {
        requestId: reqId,
        source: data.source,
        severity: data.severity,
        code: sanitizeDiagnosticText(data.code, 64),
        httpStatus: data.httpStatus ?? null,
        method: data.method ?? null,
        path: data.path ? sanitizeDiagnosticText(data.path, 300) : null,
        route: data.route ? sanitizeDiagnosticText(data.route, 240) : null,
        screen: data.screen ? sanitizeDiagnosticText(data.screen, 120) : null,
        userAction: data.userAction ? sanitizeDiagnosticText(data.userAction, 160) : null,
        message: cleanMessage,
        stack: cleanStack,
        contextJson: cleanContext,
        actorUserId: actor?.userId ?? null,
        actorName: actor?.name ?? null,
      },
    });

    appendServerLog(paths.logsDir, {
      level: data.severity === 'warn' ? 'warn' : 'error',
      event: `client_diagnostic_${data.source}`,
      requestId: reqId,
      method: data.method,
      path: data.path,
      statusCode: data.httpStatus,
      code: data.code,
      message: cleanMessage,
      stack: cleanStack ?? undefined,
      actorName: actor?.name,
    });

    return reply.status(201).send({
      id: created.id,
      requestId: created.requestId,
    });
  });

  // Buscar erro por requestId (ou id) — pilha do servidor só vai para quem tem diagnostics:view
  app.get(
    '/api/v1/diagnostics/errors/:id',
    {preHandler: requireAuth(prisma)},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const actor = request.authUser!;
      const canViewStack = actor.isOwner || actor.permissionSet.has('diagnostics:view');

      const record = await prisma.diagnosticError.findFirst({
        where: {
          OR: [{requestId: id}, {id}],
        },
        orderBy: {createdAt: 'desc'},
      });

      if (!canViewStack) {
        return reply.status(200).send({
          found: Boolean(record),
          requestId: record?.requestId ?? id,
          stackIncluded: false,
          stack: null,
          recentLogs: [],
          omittedReason:
            'Seu perfil não possui a permissão diagnostics:view; a pilha técnica e os logs do servidor foram omitidos.',
          error: record
            ? {
                id: record.id,
                requestId: record.requestId,
                source: record.source,
                code: record.code,
                httpStatus: record.httpStatus,
                method: record.method,
                path: record.path,
                route: record.route,
                screen: record.screen,
                userAction: record.userAction,
                message: sanitizeDiagnosticText(record.message, 1000),
                resolved: record.resolved,
                createdAt: record.createdAt,
              }
            : null,
        });
      }

      const recentLogs = readRecentServerLogLines(paths.logsDir, {
        requestId: record?.requestId ?? id,
        limit: 20,
      });

      return reply.status(200).send({
        found: Boolean(record),
        requestId: record?.requestId ?? id,
        stackIncluded: true,
        stack: record?.stack ? sanitizeDiagnosticText(record.stack, 4000) : null,
        recentLogs,
        omittedReason: null,
        error: record
          ? {
              ...record,
              message: sanitizeDiagnosticText(record.message, 1500),
              stack: record.stack ? sanitizeDiagnosticText(record.stack, 4000) : null,
            }
          : null,
      });
    },
  );

  // Listar últimos 100 erros para Configurações -> Diagnóstico
  app.get(
    '/api/v1/diagnostics/errors',
    {preHandler: requirePermission(prisma, 'diagnostics:view')},
    async (request, reply) => {
      const query = request.query as {
        source?: string;
        resolved?: string;
        code?: string;
        search?: string;
      };

      const where: Record<string, unknown> = {};
      if (query.source && query.source !== 'all') {
        where.source = query.source;
      }
      if (query.resolved === 'true') {
        where.resolved = true;
      } else if (query.resolved === 'false') {
        where.resolved = false;
      }
      if (query.code && query.code.trim()) {
        where.code = query.code.trim();
      }
      if (query.search && query.search.trim()) {
        const term = query.search.trim();
        where.OR = [
          {message: {contains: term}},
          {requestId: {contains: term}},
          {path: {contains: term}},
          {code: {contains: term}},
        ];
      }

      const errors = await prisma.diagnosticError.findMany({
        where,
        orderBy: {createdAt: 'desc'},
        take: 100,
      });

      const [openCount, resolvedCount] = await Promise.all([
        prisma.diagnosticError.count({where: {resolved: false}}),
        prisma.diagnosticError.count({where: {resolved: true}}),
      ]);

      return reply.status(200).send({
        errors,
        counts: {open: openCount, resolved: resolvedCount, total: openCount + resolvedCount},
      });
    },
  );

  // Marcar erro como resolvido / pendente
  app.patch(
    '/api/v1/diagnostics/errors/:id/resolve',
    {preHandler: requirePermission(prisma, 'diagnostics:view')},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const parsed = resolveErrorSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Informe resolved como verdadeiro ou falso.',
        });
      }

      const existing = await prisma.diagnosticError.findUnique({where: {id}});
      if (!existing) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Registro de erro não encontrado.',
        });
      }

      const actor = request.authUser!;
      const updated = await prisma.diagnosticError.update({
        where: {id},
        data: {
          resolved: parsed.data.resolved,
          resolvedAt: parsed.data.resolved ? new Date() : null,
          resolvedByUserId: parsed.data.resolved ? actor.userId : null,
          resolvedByName: parsed.data.resolved ? actor.name : null,
        },
      });

      await writeAuditLog(prisma, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: parsed.data.resolved ? 'DIAGNOSTIC_ERROR_RESOLVED' : 'DIAGNOSTIC_ERROR_REOPENED',
        entityType: 'DiagnosticError',
        entityId: updated.id,
        summary: `Erro ${updated.requestId} marcado como ${parsed.data.resolved ? 'resolvido' : 'pendente'}.`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(200).send({errorRecord: updated});
    },
  );

  // Relatório geral do sistema (ambiente, banco, conexão e últimos erros)
  app.get(
    '/api/v1/diagnostics/overview',
    {preHandler: requirePermission(prisma, 'diagnostics:view')},
    async (_request, reply) => {
      const [company, schemaMeta, openCount, latestErrors] = await Promise.all([
        prisma.company.findUnique({where: {id: 'zinc-loja-unica'}}),
        prisma.systemMeta.findUnique({where: {key: 'schemaVersion'}}),
        prisma.diagnosticError.count({where: {resolved: false}}),
        prisma.diagnosticError.findMany({orderBy: {createdAt: 'desc'}, take: 10}),
      ]);

      const recentLogs = readRecentServerLogLines(paths.logsDir, {limit: 25});
      const osLabel = `${os.type()} ${os.release()} (${os.arch()})`;
      const schemaVersion = schemaMeta?.value ?? CURRENT_SCHEMA_VERSION;
      const companyName = company?.tradeName ?? SYSTEM_CONSTANTS.COMPANY_DISPLAY_NAME;

      const summaryLines = latestErrors.map(
        (err) =>
          `- [${err.resolved ? 'Resolvido' : 'Aberto'}] (${err.source}) \`${err.code}\` — ${sanitizeDiagnosticText(err.message, 180)} (req: \`${err.requestId}\`)`,
      );

      const generalReportMarkdown = formatDiagnosticReportMarkdown({
        appVersion: SYSTEM_CONSTANTS.APP_VERSION,
        schemaVersion,
        occurredAt: toUTCISO(new Date()),
        companyName,
        screen: 'Configurações → Sistema, Rede e Diagnóstico',
        route: '/configuracoes/sistema',
        userAction: 'Copiar relatório geral de diagnóstico do sistema',
        os: osLabel,
        mode: 'server',
        technicalMessage: [
          `Saúde do banco SQLite: OK (journalMode=${journalMode})`,
          `Pasta de dados isolada: ${paths.rootDir}`,
          `Porta do servidor: ${port}`,
          `Node.js: ${process.version}`,
          `Erros em aberto no diagnóstico: ${openCount}`,
          summaryLines.length > 0
            ? `\nÚltimos erros registrados:\n${summaryLines.join('\n')}`
            : '\nNenhum erro pendente registrado até o momento.',
        ].join('\n'),
        recentLogs,
      });

      return reply.status(200).send({
        appVersion: SYSTEM_CONSTANTS.APP_VERSION,
        schemaVersion,
        companyName,
        os: osLabel,
        nodeVersion: process.version,
        journalMode,
        port,
        dataDir: paths.rootDir,
        openErrorsCount: openCount,
        recentLogsCount: recentLogs.length,
        generalReportMarkdown,
      });
    },
  );

  // Exportar logs sanitizados em arquivo texto NDJSON
  app.get(
    '/api/v1/diagnostics/logs/export',
    {preHandler: requirePermission(prisma, 'diagnostics:view')},
    async (_request, reply) => {
      const content = exportSanitizedServerLogs(paths.logsDir, 1000);
      return reply
        .header('Content-Type', 'text/plain; charset=utf-8')
        .header('Content-Disposition', 'attachment; filename="zinc-server-logs.jsonl"')
        .status(200)
        .send(content || '{"info":"Nenhum log registrado ainda."}\n');
    },
  );
}

export async function recordServerDiagnosticError(params: {
  prisma: PrismaClient;
  logsDir: string;
  requestId: string;
  code: string;
  httpStatus: number;
  method?: string;
  path?: string;
  message: string;
  stack?: string;
  body?: unknown;
  actorUserId?: string;
  actorName?: string;
}): Promise<void> {
  const cleanMessage = sanitizeDiagnosticText(params.message, 1500);
  const cleanStack = params.stack ? sanitizeDiagnosticText(params.stack, 4000) : null;
  const sanitizedBody = sanitizeRequestBodyForDiagnostic(params.body);

  appendServerLog(params.logsDir, {
    level: params.httpStatus >= 500 ? 'error' : 'warn',
    event: 'http_error',
    requestId: params.requestId,
    method: params.method,
    path: params.path,
    statusCode: params.httpStatus,
    code: params.code,
    message: cleanMessage,
    stack: cleanStack ?? undefined,
    actorName: params.actorName,
    meta: sanitizedBody ? {body: sanitizedBody} : undefined,
  });

  // Gravar na tabela DiagnosticError para erros >= 500 ou falhas inesperadas de sistema/banco
  if (
    params.httpStatus >= 500 ||
    params.code === ErrorCode.DATABASE_ERROR ||
    params.code === ErrorCode.INTERNAL_ERROR
  ) {
    try {
      await params.prisma.diagnosticError.create({
        data: {
          requestId: params.requestId,
          source: 'server',
          severity: 'error',
          code: params.code,
          httpStatus: params.httpStatus,
          method: params.method ?? null,
          path: params.path ? sanitizeDiagnosticText(params.path, 300) : null,
          message: cleanMessage,
          stack: cleanStack,
          contextJson: sanitizedBody ? JSON.stringify(sanitizedBody) : null,
          actorUserId: params.actorUserId ?? null,
          actorName: params.actorName ?? null,
        },
      });
    } catch {
      // Nunca impedir a resposta HTTP se o SQLite estiver inacessível no momento do erro
    }
  }
}
