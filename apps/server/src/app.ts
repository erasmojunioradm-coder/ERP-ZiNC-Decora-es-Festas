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
import {registerAttachmentRoutes} from './routes/attachments.js';
import {registerCatalogKitsAndServicesRoutes} from './routes/catalog-kits-services.js';
import {registerCatalogProductRoutes} from './routes/catalog-products.js';
import {registerCatalogRentalRoutes} from './routes/catalog-rentals.js';
import {registerCompanyRoutes} from './routes/company.js';
import {registerContractRoutes} from './routes/contracts.js';
import {registerCustomOrderRoutes} from './routes/custom-orders.js';
import {registerCustomerRoutes} from './routes/customers.js';
import {
  recordServerDiagnosticError,
  registerDiagnosticRoutes,
} from './routes/diagnostics.js';
import {registerEmployeeAndUserRoutes} from './routes/employees-users.js';
import {registerFinanceRoutes} from './routes/finance.js';
import {registerFixedAssetRoutes} from './routes/fixed-assets.js';
import {registerInventoryRoutes} from './routes/inventory.js';
import {registerPaymentsAndFiscalRoutes} from './routes/payments-fiscal.js';
import {registerPosRoutes} from './routes/pos.js';
import {registerPurchaseRoutes} from './routes/purchases.js';
import {registerQuoteRoutes} from './routes/quotes.js';
import {registerRentalRoutes} from './routes/rentals.js';
import {registerRolesAuditAndSettingsRoutes} from './routes/roles-audit.js';
import {registerSupplierRoutes} from './routes/suppliers.js';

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

function getConfiguredAppHostname(): string | null {
  const appUrl = process.env.APP_URL?.trim();
  if (!appUrl) return null;
  try {
    return new URL(appUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function getRequestHostname(requestHostHeader: string | string[] | undefined): string | null {
  const raw = Array.isArray(requestHostHeader) ? requestHostHeader[0] : requestHostHeader;
  if (!raw) return null;
  const first = raw.split(',')[0]?.trim().toLowerCase() ?? '';
  if (!first) return null;
  return first.replace(/:\d+$/, '');
}

function isAllowedCorsOrigin(
  origin: string | undefined,
  requestHostHeader?: string | string[],
): boolean {
  if (!origin) return true; // Mesmo host, curl ou fastify.inject
  if (origin === 'null') return false; // Bloqueia origem falsificável via <iframe sandbox>
  if (origin.startsWith('file://')) return true; // Electron Desktop empacotado
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase();
    const configuredHost = getConfiguredAppHostname();
    const requestHost = getRequestHostname(requestHostHeader);

    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host.endsWith('.local') ||
      host.startsWith('192.168.') ||
      host.startsWith('10.') ||
      (configuredHost !== null && host === configuredHost) ||
      (requestHost !== null && host === requestHost)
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
    bodyLimit: 8 * 1024 * 1024, // Suportar logotipo e anexos (imagens/PDF até 5MB)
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
    delegator: (req, callback) => {
      const originHeader = typeof req.headers?.origin === 'string' ? req.headers.origin : undefined;
      const reqHost = req.headers?.['x-forwarded-host'] ?? req.headers?.host;
      const allowed = isAllowedCorsOrigin(originHeader, reqHost);

      callback(null, {
        origin: allowed,
        credentials: true,
        allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Request-Id'],
        exposedHeaders: ['X-Request-Id'],
      });
    },
  });

  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('X-Request-Id', request.id);
    if (!reply.hasHeader('X-Content-Type-Options')) {
      reply.header('X-Content-Type-Options', 'nosniff');
    }
    if (!reply.hasHeader('Referrer-Policy')) {
      reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    }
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

  // Rotas de autenticação, primeiro acesso, empresa, pessoas, anexos, perfis, auditoria e diagnóstico
  registerAuthRoutes(app, db.prisma);
  registerCompanyRoutes(app, db.prisma);
  registerEmployeeAndUserRoutes(app, db.prisma);
  registerRolesAuditAndSettingsRoutes(app, db.prisma);
  registerDiagnosticRoutes(app, db.prisma, db.paths, db.journalMode, port);
  registerCustomerRoutes(app, db.prisma);
  registerSupplierRoutes(app, db.prisma);
  registerAttachmentRoutes(app, db.prisma, db.paths);
  registerCatalogProductRoutes(app, db.prisma);
  registerCatalogRentalRoutes(app, db.prisma);
  registerCatalogKitsAndServicesRoutes(app, db.prisma);
  registerFinanceRoutes(app, db.prisma);
  registerFixedAssetRoutes(app, db.prisma);
  registerInventoryRoutes(app, db.prisma);
  registerPurchaseRoutes(app, db.prisma);
  registerQuoteRoutes(app, db.prisma);
  registerRentalRoutes(app, db.prisma);
  registerCustomOrderRoutes(app, db.prisma);
  registerContractRoutes(app, db.prisma, db.paths);
  registerPaymentsAndFiscalRoutes(app, db.prisma, db.paths);
  registerPosRoutes(app, db.prisma);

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
