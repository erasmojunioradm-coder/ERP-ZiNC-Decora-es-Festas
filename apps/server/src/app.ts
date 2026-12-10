import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import Fastify, {type FastifyInstance} from 'fastify';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  AppError,
  ErrorCode,
  SYSTEM_CONSTANTS,
  toUTCISO,
  type HealthResponse,
} from '@zinc/shared';
import {CURRENT_SCHEMA_VERSION, initializeDatabase, type DatabaseContext} from './db.js';
import {appendServerLog} from './diagnostics/logger.js';
import {resolveServerPort} from './paths.js';
import {registerAuthRoutes} from './routes/auth.js';
import {registerCompanyRoutes} from './routes/company.js';
import {
  recordServerDiagnosticError,
  registerDiagnosticRoutes,
} from './routes/diagnostics.js';
import {registerEmployeeAndUserRoutes} from './routes/employees-users.js';
import {registerRolesAuditAndSettingsRoutes} from './routes/roles-audit.js';

export interface ServerOptions {
  dataDir?: string;
  port?: number;
  logger?: boolean;
  staticDir?: string;
}

export interface ZincServerInstance {
  app: FastifyInstance;
  db: DatabaseContext;
  port: number;
  close: () => Promise<void>;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
};

function isAllowedCorsOrigin(origin: string | undefined): boolean {
  if (!origin) return true; // Mesmo host, curl, inject ou Electron file://
  if (origin === 'null' || origin.startsWith('file://')) return true;
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host.endsWith('.local') ||
      host.endsWith('.run.app') ||
      host.startsWith('192.168.') ||
      host.startsWith('10.')
    ) {
      return true;
    }
    if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(host)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function createZincServer(options: ServerOptions = {}): Promise<ZincServerInstance> {
  const port = options.port ?? resolveServerPort();
  const db = await initializeDatabase(options.dataDir);
  const staticDir = options.staticDir ?? process.env.ZINC_STATIC_DIR;

  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 4 * 1024 * 1024, // Suportar logotipo com recorte
    trustProxy: true,
    genReqId: (req) => {
      const clientReqId = req.headers['x-request-id'];
      if (typeof clientReqId === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(clientReqId.trim())) {
        return clientReqId.trim();
      }
      return randomUUID();
    },
  });

  await app.register(cookie);

  await app.register(cors, {
    origin: (origin, callback) => {
      if (isAllowedCorsOrigin(origin)) {
        callback(null, true);
      } else {
        callback(new Error('Origem não autorizada pelo servidor da ZiNC.'), false);
      }
    },
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id'],
  });

  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('X-Request-Id', request.id);
    return payload;
  });

  app.addHook('onResponse', async (request, reply) => {
    if (!request.url.startsWith('/api/')) return;
    appendServerLog(db.paths.logsDir, {
      level: reply.statusCode >= 500 ? 'error' : reply.statusCode >= 400 ? 'warn' : 'info',
      event: 'http_request',
      requestId: request.id,
      method: request.method,
      path: request.url,
      statusCode: reply.statusCode,
      durationMs: Math.round(reply.elapsedTime),
      message: `${request.method} ${request.url.split('?')[0]} -> ${reply.statusCode}`,
      actorName: request.authUser?.name,
    });
  });

  app.setErrorHandler((error, request, reply) => {
    const requestId = request.id;

    if (error instanceof AppError) {
      void recordServerDiagnosticError({
        prisma: db.prisma,
        logsDir: db.paths.logsDir,
        requestId,
        code: error.code,
        httpStatus: error.statusCode,
        method: request.method,
        path: request.url,
        message: error.message,
        stack: error.stack,
        body: request.body,
        actorUserId: request.authUser?.userId,
        actorName: request.authUser?.name,
      });
      return reply.status(error.statusCode).send(error.toJSON(requestId));
    }

    const statusCode =
      typeof (error as {statusCode?: unknown}).statusCode === 'number'
        ? (error as {statusCode: number}).statusCode
        : 500;

    const rawTechnicalMessage =
      error instanceof Error ? error.message : 'Erro desconhecido na requisição.';

    const message =
      statusCode >= 500
        ? 'Ocorreu um erro interno no servidor da ZiNC Decorações & Festas.'
        : rawTechnicalMessage;

    const code = statusCode >= 500 ? ErrorCode.INTERNAL_ERROR : ErrorCode.VALIDATION_ERROR;

    void recordServerDiagnosticError({
      prisma: db.prisma,
      logsDir: db.paths.logsDir,
      requestId,
      code,
      httpStatus: statusCode,
      method: request.method,
      path: request.url,
      message: rawTechnicalMessage,
      stack: error instanceof Error ? error.stack : undefined,
      body: request.body,
      actorUserId: request.authUser?.userId,
      actorName: request.authUser?.name,
    });

    const appErr = new AppError({
      code,
      message,
      statusCode,
      requestId,
    });

    return reply.status(statusCode).send(appErr.toJSON(requestId));
  });

  app.get('/health', async (_request, reply) => {
    try {
      const schemaMeta = await db.prisma.systemMeta.findUnique({
        where: {key: 'schemaVersion'},
      });
      const company = await db.prisma.company.findUnique({
        where: {id: 'zinc-loja-unica'},
      });

      const payload: HealthResponse = {
        ok: true,
        service: 'zinc-server',
        companyName: company?.tradeName ?? SYSTEM_CONSTANTS.COMPANY_DISPLAY_NAME,
        version: SYSTEM_CONSTANTS.APP_VERSION,
        schemaVersion: schemaMeta?.value ?? CURRENT_SCHEMA_VERSION,
        dbStatus: 'ok',
        journalMode: db.journalMode,
        hasCompany: Boolean(company?.setupCompleted),
        port,
        timestamp: toUTCISO(new Date()),
      };

      return reply.status(200).send(payload);
    } catch {
      const payload: HealthResponse = {
        ok: false,
        service: 'zinc-server',
        companyName: SYSTEM_CONSTANTS.COMPANY_DISPLAY_NAME,
        version: SYSTEM_CONSTANTS.APP_VERSION,
        schemaVersion: CURRENT_SCHEMA_VERSION,
        dbStatus: 'error',
        journalMode: db.journalMode,
        hasCompany: false,
        port,
        timestamp: toUTCISO(new Date()),
      };
      return reply.status(503).send(payload);
    }
  });

  app.get('/api/v1/system/status', async (_request, reply) => {
    const schemaMeta = await db.prisma.systemMeta.findUnique({
      where: {key: 'schemaVersion'},
    });
    const company = await db.prisma.company.findUnique({
      where: {id: 'zinc-loja-unica'},
    });

    return reply.status(200).send({
      ok: true,
      appName: SYSTEM_CONSTANTS.APP_NAME,
      companyName: company?.tradeName ?? SYSTEM_CONSTANTS.COMPANY_DISPLAY_NAME,
      version: SYSTEM_CONSTANTS.APP_VERSION,
      schemaVersion: schemaMeta?.value ?? CURRENT_SCHEMA_VERSION,
      hasCompany: Boolean(company?.setupCompleted),
      dataDir: db.paths.rootDir,
      journalMode: db.journalMode,
      port,
      platform: process.platform,
      nodeVersion: process.version,
      timestamp: toUTCISO(new Date()),
    });
  });

  // Rotas de autenticação, primeiro acesso, empresa, funcionários, usuários, perfis, auditoria e diagnóstico
  registerAuthRoutes(app, db.prisma);
  registerCompanyRoutes(app, db.prisma);
  registerEmployeeAndUserRoutes(app, db.prisma);
  registerRolesAuditAndSettingsRoutes(app, db.prisma);
  registerDiagnosticRoutes(app, db.prisma, db.paths, db.journalMode, port);

  if (staticDir && fs.existsSync(staticDir)) {
    const resolvedStaticDir = path.resolve(staticDir);
    app.setNotFoundHandler(async (request, reply) => {
      if (request.url.startsWith('/api/') || request.url === '/health') {
        return reply.status(404).send({
          error: {
            code: ErrorCode.NOT_FOUND,
            message: 'Rota não encontrada.',
            requestId: request.id,
          },
        });
      }

      const urlPath = request.url.split('?')[0] || '/';
      const candidate = path.resolve(
        resolvedStaticDir,
        urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, ''),
      );

      const safeFile =
        candidate.startsWith(resolvedStaticDir + path.sep) &&
        fs.existsSync(candidate) &&
        fs.statSync(candidate).isFile()
          ? candidate
          : path.join(resolvedStaticDir, 'index.html');

      const ext = path.extname(safeFile).toLowerCase();
      const mime = MIME_TYPES[ext] ?? 'application/octet-stream';
      return reply.type(mime).send(fs.readFileSync(safeFile));
    });
  }

  const close = async () => {
    await app.close();
    await db.prisma.$disconnect();
  };

  return {
    app,
    db,
    port,
    close,
  };
}
