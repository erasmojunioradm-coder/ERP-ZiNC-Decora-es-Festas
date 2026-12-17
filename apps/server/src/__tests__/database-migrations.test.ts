import {PrismaClient} from '@prisma/client';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach, describe, expect, it} from 'vitest';
import {
  CURRENT_SCHEMA_VERSION,
  DB_MIGRATIONS,
  initializeDatabase,
  type SqlExecutor,
} from '../db.js';
import {ensureDataPaths} from '../paths.js';

const PRISMA_SCALARS = new Set([
  'String',
  'Int',
  'Float',
  'Boolean',
  'DateTime',
  'Decimal',
  'BigInt',
  'Bytes',
  'Json',
]);

function parsePrismaSchemaModels(schemaSource: string): Map<string, string[]> {
  const models = new Map<string, string[]>();
  const modelRegex = /^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm;

  let match: RegExpExecArray | null;
  while ((match = modelRegex.exec(schemaSource)) !== null) {
    const modelName = match[1]!;
    const body = match[2]!;
    const columns: string[] = [];

    for (const rawLine of body.split('\n')) {
      const line = rawLine.trim();
      if (!line || line.startsWith('//') || line.startsWith('@@')) {
        continue;
      }
      const fieldMatch = /^(\w+)\s+([^\s]+)/.exec(line);
      if (!fieldMatch) {
        continue;
      }
      const fieldName = fieldMatch[1]!;
      const rawType = fieldMatch[2]!.replace(/[?[\]]/g, '');
      if (PRISMA_SCALARS.has(rawType)) {
        columns.push(fieldName);
      }
    }

    models.set(modelName, columns);
  }

  return models;
}

async function listDatabaseSchema(prisma: PrismaClient): Promise<Map<string, string[]>> {
  const tables = (await prisma.$queryRawUnsafe(
    `SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name != '_ZincSchemaMigration' ORDER BY name ASC;`,
  )) as Array<{name: string}>;

  const result = new Map<string, string[]>();
  for (const table of tables) {
    const cols = (await prisma.$queryRawUnsafe(`PRAGMA table_info("${table.name}");`)) as Array<{
      name: string;
    }>;
    result.set(
      table.name,
      cols.map((c) => c.name).sort(),
    );
  }
  return result;
}

describe('@zinc/server - Migrações versionadas e paridade com schema.prisma', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs) {
      fs.rmSync(dir, {recursive: true, force: true});
    }
    tempDirs.length = 0;
  });

  it('garante paridade total entre todos os modelos do schema.prisma e o banco criado por db.ts', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zinc-db-parity-'));
    tempDirs.push(tmpDir);

    const schemaPath = path.resolve(import.meta.dirname, '../../prisma/schema.prisma');
    const schemaSource = fs.readFileSync(schemaPath, 'utf-8');
    const expectedModels = parsePrismaSchemaModels(schemaSource);

    expect(expectedModels.size).toBeGreaterThanOrEqual(80);

    const ctx = await initializeDatabase(tmpDir);
    try {
      const actualSchema = await listDatabaseSchema(ctx.prisma);

      for (const [modelName, expectedColumns] of expectedModels.entries()) {
        const actualColumns = actualSchema.get(modelName);
        expect(actualColumns, `Tabela ausente no db.ts: ${modelName}`).toBeDefined();
        for (const col of expectedColumns) {
          expect(
            actualColumns,
            `Coluna ausente em db.ts para ${modelName}.${col}`,
          ).toContain(col);
        }
      }

      const applied = (await ctx.prisma.$queryRawUnsafe(
        `SELECT "id" FROM "_ZincSchemaMigration" ORDER BY "id" ASC;`,
      )) as Array<{id: string}>;
      expect(applied.map((r) => r.id)).toEqual(DB_MIGRATIONS.map((m) => m.id));

      const meta = await ctx.prisma.systemMeta.findUnique({where: {key: 'schemaVersion'}});
      expect(meta?.value).toBe(CURRENT_SCHEMA_VERSION);
    } finally {
      await ctx.prisma.$disconnect();
    }
  });

  it('faz backup pré-migração (incluindo WAL/SHM quando presentes), migra banco legado e iguala ao banco novo', async () => {
    const freshDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zinc-db-fresh-'));
    const legacyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zinc-db-legacy-'));
    tempDirs.push(freshDir, legacyDir);

    // 1. Banco novo de referência
    const freshCtx = await initializeDatabase(freshDir);
    const freshSchema = await listDatabaseSchema(freshCtx.prisma);
    await freshCtx.prisma.$disconnect();

    // 2. Banco legado no estado da Etapa 1 (com CompanyProfile e SystemMeta antigos)
    const legacyPaths = ensureDataPaths(legacyDir);
    const legacyClient = new PrismaClient({
      datasources: {db: {url: `file:${legacyPaths.dbFile}`}},
    });
    await legacyClient.$connect();
    await legacyClient.$queryRawUnsafe('PRAGMA journal_mode = WAL;');
    await legacyClient.$executeRawUnsafe(`
      CREATE TABLE "SystemMeta" (
        "key" TEXT NOT NULL PRIMARY KEY,
        "value" TEXT NOT NULL,
        "updatedAt" DATETIME NOT NULL
      );
    `);
    await legacyClient.$executeRawUnsafe(`
      CREATE TABLE "CompanyProfile" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "legalName" TEXT,
        "tradeName" TEXT NOT NULL,
        "cnpj" TEXT,
        "setupCompleted" BOOLEAN NOT NULL DEFAULT false,
        "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" DATETIME NOT NULL
      );
    `);
    await legacyClient.$executeRawUnsafe(`
      INSERT INTO "CompanyProfile" ("id", "legalName", "tradeName", "cnpj", "setupCompleted", "createdAt", "updatedAt")
      VALUES ('zinc-loja-unica', 'ZiNC Festas Legado LTDA', 'ZiNC Legado', '12345678000199', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
    `);
    await legacyClient.$disconnect();

    // Simular sidecar -wal existente para validar cópia junto ao backup
    const walPath = `${legacyPaths.dbFile}-wal`;
    if (!fs.existsSync(walPath)) {
      fs.writeFileSync(walPath, Buffer.from('wal-marker'));
    }

    // 3. Rodar initializeDatabase sobre o banco legado
    const migratedCtx = await initializeDatabase(legacyDir);
    try {
      const migratedSchema = await listDatabaseSchema(migratedCtx.prisma);
      expect(migratedSchema).toEqual(freshSchema);

      const migratedCompany = await migratedCtx.prisma.company.findUnique({
        where: {id: 'zinc-loja-unica'},
      });
      expect(migratedCompany?.tradeName).toBe('ZiNC Legado');
      expect(migratedCompany?.legalName).toBe('ZiNC Festas Legado LTDA');
      expect(migratedCompany?.setupCompleted).toBe(true);

      const legacyTableStillExists = (await migratedCtx.prisma.$queryRawUnsafe(
        `SELECT name FROM sqlite_master WHERE type='table' AND name='CompanyProfile';`,
      )) as Array<{name: string}>;
      expect(legacyTableStillExists).toHaveLength(0);

      const backups = fs.readdirSync(legacyPaths.backupsDir);
      const dbBackup = backups.find(
        (file) => file.startsWith('pre-migration-') && file.endsWith(`${CURRENT_SCHEMA_VERSION}.db`),
      );
      expect(dbBackup).toBeDefined();
      expect(backups).toContain(`${dbBackup}-wal`);
    } finally {
      await migratedCtx.prisma.$disconnect();
    }
  });

  it('aborta inicialização e reverte transação se uma migração falhar', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zinc-db-fail-'));
    tempDirs.push(tmpDir);
    const paths = ensureDataPaths(tmpDir);

    const firstCtx = await initializeDatabase(tmpDir);
    await firstCtx.prisma.$disconnect();

    await expect(
      initializeDatabase(tmpDir, {
        extraMigrations: [
          {
            id: '9999_broken_migration',
            description: 'Migração propositalmente falha para testar rollback',
            up: async (tx: SqlExecutor) => {
              await tx.$executeRawUnsafe(
                `CREATE TABLE "ShouldRollbackTable" ("id" TEXT NOT NULL PRIMARY KEY);`,
              );
              throw new Error('erro simulado no meio da migração');
            },
          },
        ],
      }),
    ).rejects.toThrow(/\[db-migration\] Falha ao aplicar migração "9999_broken_migration"/);

    const checkClient = new PrismaClient({
      datasources: {db: {url: `file:${paths.dbFile}`}},
    });
    await checkClient.$connect();
    try {
      const rollbackTable = (await checkClient.$queryRawUnsafe(
        `SELECT name FROM sqlite_master WHERE type='table' AND name='ShouldRollbackTable';`,
      )) as Array<{name: string}>;
      expect(rollbackTable).toHaveLength(0);

      const applied = (await checkClient.$queryRawUnsafe(
        `SELECT "id" FROM "_ZincSchemaMigration";`,
      )) as Array<{id: string}>;
      expect(applied.map((r) => r.id)).not.toContain('9999_broken_migration');
    } finally {
      await checkClient.$disconnect();
    }
  });
});
