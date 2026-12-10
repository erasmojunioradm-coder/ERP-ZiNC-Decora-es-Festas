import {PrismaClient} from '@prisma/client';
import {ensureDataPaths, type DataPaths} from './paths.js';

export const CURRENT_SCHEMA_VERSION = '0001_init';

export interface DatabaseContext {
  prisma: PrismaClient;
  paths: DataPaths;
  journalMode: string;
}

export async function initializeDatabase(customDataDir?: string): Promise<DatabaseContext> {
  const paths = ensureDataPaths(customDataDir);
  const databaseUrl = process.env.DATABASE_URL || `file:${paths.dbFile}`;

  const prisma = new PrismaClient({
    datasources: {
      db: {
        url: databaseUrl,
      },
    },
  });

  await prisma.$connect();

  // Ativar modo WAL e chaves estrangeiras no SQLite
  const walRows = (await prisma.$queryRawUnsafe(
    'PRAGMA journal_mode = WAL;',
  )) as Array<{journal_mode?: string}>;
  await prisma.$executeRawUnsafe('PRAGMA synchronous = NORMAL;');
  await prisma.$executeRawUnsafe('PRAGMA foreign_keys = ON;');

  // Garantir estrutura inicial caso o banco tenha sido recém-criado sem CLI de migração
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "SystemMeta" (
      "key" TEXT NOT NULL PRIMARY KEY,
      "value" TEXT NOT NULL,
      "updatedAt" DATETIME NOT NULL
    );
  `);

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "CompanyProfile" (
      "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'zinc-loja-unica',
      "legalName" TEXT,
      "tradeName" TEXT NOT NULL DEFAULT 'ZiNC Decorações & Festas',
      "cnpj" TEXT,
      "setupCompleted" BOOLEAN NOT NULL DEFAULT false,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
    );
  `);

  await prisma.systemMeta.upsert({
    where: {key: 'schemaVersion'},
    update: {value: CURRENT_SCHEMA_VERSION},
    create: {key: 'schemaVersion', value: CURRENT_SCHEMA_VERSION},
  });

  const journalMode = walRows[0]?.journal_mode?.toLowerCase() ?? 'wal';

  return {
    prisma,
    paths,
    journalMode,
  };
}
