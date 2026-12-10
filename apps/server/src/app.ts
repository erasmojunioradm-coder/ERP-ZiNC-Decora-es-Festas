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
import {resolveServerPort} from './paths.js';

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

export async function createZincServer(options: ServerOptions = {}): Promise<ZincServerInstance> {
  const port = options.port ?? resolveServerPort();
  const db = await initializeDatabase(options.dataDir);
  const staticDir = options.staticDir ?? process.env.ZINC_STATIC_DIR;

  const app = Fastify({
    logger: options.logger ?? false,
    genReqId: () => randomUUID(),
  });

  await app.register(cors, {
    origin: true,
    credentials: true,
  });

  app.setErrorHandler((error, request, reply) => {
    const requestId = request.id;

    if (error instanceof AppError) {
      return reply.status(error.statusCode).send(error.toJSON(requestId));
    }

    const statusCode =
      typeof (error as {statusCode?: unknown}).statusCode === 'number'
        ? (error as {statusCode: number}).statusCode
        : 500;

    const message =
      statusCode >= 500
        ? 'Ocorreu um erro interno no servidor da ZiNC Decorações & Festas.'
        : error instanceof Error
          ? error.message
          : 'Erro na requisição.';

    const appErr = new AppError({
      code: statusCode >= 500 ? ErrorCode.INTERNAL_ERROR : ErrorCode.VALIDATION_ERROR,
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
      const company = await db.prisma.companyProfile.findUnique({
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
    const company = await db.prisma.companyProfile.findUnique({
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
        candidate.startsWith(resolvedStaticDir) &&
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
