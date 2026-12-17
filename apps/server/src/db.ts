import {PrismaClient} from '@prisma/client';
import fs from 'node:fs';
import path from 'node:path';
import {
  ALL_PERMISSION_KEYS,
  INITIAL_CONTRACT_CLAUSES,
  INITIAL_CONTRACT_TEMPLATES,
  INITIAL_COST_CENTERS,
  INITIAL_FINANCE_CATEGORIES,
  INITIAL_ROLE_PRESETS,
  PERMISSION_CATALOG,
} from '@zinc/shared';
import {ensureDataPaths, type DataPaths} from './paths.js';

export type SqlExecutor = Pick<PrismaClient, '$executeRawUnsafe' | '$queryRawUnsafe'>;

export interface DbMigration {
  id: string;
  description: string;
  up: (tx: SqlExecutor) => Promise<void>;
}

export const DB_MIGRATIONS: ReadonlyArray<DbMigration> = [
  {
    id: '0012_etapa13_payments_fiscal',
    description: 'Estrutura completa consolidada (Etapas 1 a 13)',
    up: applyBaselineEtapa1To13Migration,
  },
  {
    id: '0013_security_pin_counters',
    description: 'Contadores e bloqueio separados para PIN na tabela User',
    up: applyMigration0013PinCounters,
  },
  {
    id: '0014_contract_sign_attempts',
    description: 'Contador de tentativas de código na assinatura remota de contratos',
    up: applyMigration0014ContractSignAttempts,
  },
  {
    id: '0015_pos_sale_client_request_id',
    description: 'Chave de idempotência clientRequestId em PosSale',
    up: applyMigration0015PosSaleClientRequestId,
  },
];

export const CURRENT_SCHEMA_VERSION = DB_MIGRATIONS[DB_MIGRATIONS.length - 1]!.id;

async function applyMigration0013PinCounters(prisma: SqlExecutor): Promise<void> {
  const userCols = (await prisma.$queryRawUnsafe(`PRAGMA table_info("User");`)) as Array<{
    name?: string;
  }>;
  const colNames = new Set(userCols.map((c) => c.name));
  if (!colNames.has('pinFailedCount')) {
    await prisma.$executeRawUnsafe(
      `ALTER TABLE "User" ADD COLUMN "pinFailedCount" INTEGER NOT NULL DEFAULT 0;`,
    );
  }
  if (!colNames.has('pinLockedUntil')) {
    await prisma.$executeRawUnsafe(`ALTER TABLE "User" ADD COLUMN "pinLockedUntil" DATETIME;`);
  }
}

async function applyMigration0014ContractSignAttempts(prisma: SqlExecutor): Promise<void> {
  const cols = (await prisma.$queryRawUnsafe(`PRAGMA table_info("Contract");`)) as Array<{
    name?: string;
  }>;
  const colNames = new Set(cols.map((c) => c.name));
  if (!colNames.has('signAttempts')) {
    await prisma.$executeRawUnsafe(
      `ALTER TABLE "Contract" ADD COLUMN "signAttempts" INTEGER NOT NULL DEFAULT 0;`,
    );
  }
}

async function applyMigration0015PosSaleClientRequestId(prisma: SqlExecutor): Promise<void> {
  const cols = (await prisma.$queryRawUnsafe(`PRAGMA table_info("PosSale");`)) as Array<{
    name?: string;
  }>;
  const colNames = new Set(cols.map((c) => c.name));
  if (!colNames.has('clientRequestId')) {
    await prisma.$executeRawUnsafe(`ALTER TABLE "PosSale" ADD COLUMN "clientRequestId" TEXT;`);
  }
  await prisma.$executeRawUnsafe(
    `CREATE UNIQUE INDEX IF NOT EXISTS "PosSale_clientRequestId_key" ON "PosSale"("clientRequestId");`,
  );
}

export interface InitializeDatabaseOptions {
  extraMigrations?: ReadonlyArray<DbMigration>;
}

export interface DatabaseContext {
  prisma: PrismaClient;
  paths: DataPaths;
  journalMode: string;
}

const INITIAL_SEQUENCES = [
  {id: 'ORCAMENTO', prefix: 'ORC-', nextNumber: 1, padding: 6},
  {id: 'CONTRATO', prefix: 'CTR-', nextNumber: 1, padding: 6},
  {id: 'LOCACAO', prefix: 'LOC-', nextNumber: 1, padding: 6},
  {id: 'ENCOMENDA', prefix: 'ENC-', nextNumber: 1, padding: 6},
  {id: 'VENDA_PDV', prefix: 'PDV-', nextNumber: 1, padding: 6},
  {id: 'CAIXA_SESSAO', prefix: 'CX-', nextNumber: 1, padding: 6},
  {id: 'DEVOLUCAO_PDV', prefix: 'DEV-', nextNumber: 1, padding: 6},
  {id: 'PIX_COBRANCA', prefix: 'PIX-', nextNumber: 1, padding: 6},
  {id: 'DOC_FISCAL', prefix: 'NFD-', nextNumber: 1, padding: 6},
  {id: 'PRODUTO', prefix: 'PRD-', nextNumber: 1, padding: 5},
  {id: 'MODELO_LOCACAO', prefix: 'MOD-', nextNumber: 1, padding: 4},
  {id: 'SERVICO', prefix: 'SRV-', nextNumber: 1, padding: 4},
  {id: 'KIT', prefix: 'KIT-', nextNumber: 1, padding: 4},
  {id: 'FINANCEIRO', prefix: 'FIN-', nextNumber: 1, padding: 6},
  {id: 'PATRIMONIO_BEM', prefix: 'BEM-', nextNumber: 1, padding: 4},
  {id: 'INVENTARIO_PAT', prefix: 'INVP-', nextNumber: 1, padding: 5},
  {id: 'INVENTARIO_EST', prefix: 'INVE-', nextNumber: 1, padding: 5},
  {id: 'COMPRA', prefix: 'CMP-', nextNumber: 1, padding: 6},
  {id: 'CONSUMIVEL', prefix: 'CSM-', nextNumber: 1, padding: 4},
  {id: 'MANUTENCAO_ACERVO', prefix: 'MNT-', nextNumber: 1, padding: 6},
  {id: 'ADITIVO', prefix: 'ADT-', nextNumber: 1, padding: 6},
];

const INITIAL_SETTINGS = [
  {key: 'auth.maxFailedAttempts', value: '5', category: 'security', isSensitive: false},
  {key: 'auth.lockoutMinutes', value: '15', category: 'security', isSensitive: false},
  {key: 'auth.sessionHours', value: '12', category: 'security', isSensitive: false},
  {key: 'audit.retentionDays', value: '730', category: 'security', isSensitive: false},
  {key: 'mail.configured', value: 'false', category: 'mail', isSensitive: false},
  {key: 'rental.provisionalQuoteHoldHours', value: '48', category: 'rental', isSensitive: false},
  {key: 'rental.requireDepositConfirmation', value: 'true', category: 'rental', isSensitive: false},
  {key: 'rental.defaultPrepTurnoverHours', value: '12', category: 'rental', isSensitive: false},
];

function buildPreMigrationBackupBaseName(targetVersion: string): string {
  const safeVersion = targetVersion.replace(/[^a-zA-Z0-9._-]/g, '_');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  return `pre-migration-${stamp}-${safeVersion}`;
}

function backupDatabaseBeforeMigration(paths: DataPaths, targetVersion: string): void {
  if (!fs.existsSync(paths.dbFile)) return;
  const stat = fs.statSync(paths.dbFile);
  if (stat.size === 0) return;

  fs.mkdirSync(paths.backupsDir, {recursive: true});
  const baseName = buildPreMigrationBackupBaseName(targetVersion);
  const destDb = path.join(paths.backupsDir, `${baseName}.db`);
  fs.copyFileSync(paths.dbFile, destDb);

  for (const suffix of ['-wal', '-shm']) {
    const srcSidecar = `${paths.dbFile}${suffix}`;
    if (fs.existsSync(srcSidecar)) {
      fs.copyFileSync(srcSidecar, `${destDb}${suffix}`);
    }
  }
}

async function applyBaselineEtapa1To13Migration(prisma: SqlExecutor): Promise<void> {
  // Garantir estrutura completa de forma idempotente (suporta banco novo ou atualização da Etapa 1)
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "SystemMeta" (
      "key" TEXT NOT NULL PRIMARY KEY,
      "value" TEXT NOT NULL,
      "updatedAt" DATETIME NOT NULL
    );
  `);

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "Company" (
      "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'zinc-loja-unica',
      "legalName" TEXT,
      "tradeName" TEXT NOT NULL DEFAULT 'ZiNC Decorações & Festas',
      "cnpj" TEXT,
      "stateRegistration" TEXT,
      "municipalRegistration" TEXT,
      "taxRegime" TEXT,
      "cnae" TEXT,
      "zipCode" TEXT,
      "street" TEXT,
      "number" TEXT,
      "complement" TEXT,
      "neighborhood" TEXT,
      "city" TEXT,
      "state" TEXT,
      "phone" TEXT,
      "whatsapp" TEXT,
      "email" TEXT,
      "website" TEXT,
      "instagram" TEXT,
      "logoDataUrl" TEXT,
      "legalRepName" TEXT,
      "legalRepCpf" TEXT,
      "legalRepRole" TEXT,
      "openingHours" TEXT,
      "pixKeyType" TEXT,
      "pixKey" TEXT,
      "pixReceiverName" TEXT,
      "pixCity" TEXT,
      "bankDetails" TEXT,
      "receiptFooterText" TEXT,
      "rentalContractDefaultText" TEXT,
      "orderContractDefaultText" TEXT,
      "setupCompleted" BOOLEAN NOT NULL DEFAULT false,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
    );
  `);

  // Migrar dados caso exista tabela legada CompanyProfile da Etapa 1
  const legacyProfileTable = (await prisma.$queryRawUnsafe(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='CompanyProfile';`,
  )) as Array<{name?: string}>;

  if (legacyProfileTable.length > 0) {
    await prisma.$executeRawUnsafe(`
      INSERT OR IGNORE INTO "Company" ("id", "legalName", "tradeName", "cnpj", "setupCompleted", "createdAt", "updatedAt")
      SELECT "id", "legalName", "tradeName", "cnpj", "setupCompleted", "createdAt", "updatedAt"
      FROM "CompanyProfile";
    `);
    const unmigratedRows = (await prisma.$queryRawUnsafe(`
      SELECT COUNT(*) AS cnt
      FROM "CompanyProfile" cp
      WHERE NOT EXISTS (SELECT 1 FROM "Company" c WHERE c."id" = cp."id");
    `)) as Array<{cnt?: number | bigint}>;
    const unmigratedCount = Number(unmigratedRows[0]?.cnt ?? 0);
    if (unmigratedCount > 0) {
      throw new Error(
        `[db-migration] Tabela legada CompanyProfile ainda possui ${unmigratedCount} registro(s) não migrado(s).`,
      );
    }
    await prisma.$executeRawUnsafe(`DROP TABLE IF EXISTS "CompanyProfile";`);
  }

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "Employee" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "name" TEXT NOT NULL,
      "cpf" TEXT,
      "phone" TEXT,
      "email" TEXT,
      "jobTitle" TEXT,
      "staffRole" TEXT DEFAULT 'ATENDENTE',
      "employmentType" TEXT DEFAULT 'CLT',
      "dailyRateCents" INTEGER NOT NULL DEFAULT 0,
      "availabilitySummary" TEXT,
      "isSeller" BOOLEAN NOT NULL DEFAULT false,
      "commissionSaleBps" INTEGER NOT NULL DEFAULT 0,
      "commissionRentalBps" INTEGER NOT NULL DEFAULT 0,
      "commissionOrderBps" INTEGER NOT NULL DEFAULT 0,
      "notes" TEXT,
      "active" BOOLEAN NOT NULL DEFAULT true,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
    );
  `);

  const empCols = (await prisma.$queryRawUnsafe(`PRAGMA table_info("Employee");`)) as Array<{
    name: string;
  }>;
  const empColNames = new Set(empCols.map((c) => c.name));
  const missingEmployeeColumns: Array<[string, string]> = [
    ['staffRole', `ALTER TABLE "Employee" ADD COLUMN "staffRole" TEXT DEFAULT 'ATENDENTE';`],
    ['employmentType', `ALTER TABLE "Employee" ADD COLUMN "employmentType" TEXT DEFAULT 'CLT';`],
    ['dailyRateCents', `ALTER TABLE "Employee" ADD COLUMN "dailyRateCents" INTEGER NOT NULL DEFAULT 0;`],
    ['availabilitySummary', `ALTER TABLE "Employee" ADD COLUMN "availabilitySummary" TEXT;`],
    ['isSeller', `ALTER TABLE "Employee" ADD COLUMN "isSeller" BOOLEAN NOT NULL DEFAULT false;`],
    ['commissionSaleBps', `ALTER TABLE "Employee" ADD COLUMN "commissionSaleBps" INTEGER NOT NULL DEFAULT 0;`],
    ['commissionRentalBps', `ALTER TABLE "Employee" ADD COLUMN "commissionRentalBps" INTEGER NOT NULL DEFAULT 0;`],
    ['commissionOrderBps', `ALTER TABLE "Employee" ADD COLUMN "commissionOrderBps" INTEGER NOT NULL DEFAULT 0;`],
  ];
  for (const [colName, ddl] of missingEmployeeColumns) {
    if (!empColNames.has(colName)) {
      await prisma.$executeRawUnsafe(ddl);
    }
  }

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "Role" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "code" TEXT NOT NULL UNIQUE,
      "name" TEXT NOT NULL,
      "description" TEXT,
      "isSystem" BOOLEAN NOT NULL DEFAULT false,
      "isAdminAreaAllowed" BOOLEAN NOT NULL DEFAULT false,
      "active" BOOLEAN NOT NULL DEFAULT true,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
    );
  `);

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "Permission" (
      "key" TEXT NOT NULL PRIMARY KEY,
      "module" TEXT NOT NULL,
      "action" TEXT NOT NULL,
      "label" TEXT NOT NULL,
      "description" TEXT
    );
  `);

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "RolePermission" (
      "roleId" TEXT NOT NULL,
      "permissionKey" TEXT NOT NULL,
      PRIMARY KEY ("roleId", "permissionKey"),
      CONSTRAINT "RolePermission_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT "RolePermission_permissionKey_fkey" FOREIGN KEY ("permissionKey") REFERENCES "Permission" ("key") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "User" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "employeeId" TEXT UNIQUE,
      "roleId" TEXT NOT NULL,
      "name" TEXT NOT NULL,
      "email" TEXT NOT NULL UNIQUE,
      "cpf" TEXT,
      "phone" TEXT,
      "avatarDataUrl" TEXT,
      "passwordHash" TEXT NOT NULL,
      "pinHash" TEXT,
      "isOwner" BOOLEAN NOT NULL DEFAULT false,
      "mustChangePassword" BOOLEAN NOT NULL DEFAULT false,
      "failedLoginCount" INTEGER NOT NULL DEFAULT 0,
      "lockedUntil" DATETIME,
      "pinFailedCount" INTEGER NOT NULL DEFAULT 0,
      "pinLockedUntil" DATETIME,
      "active" BOOLEAN NOT NULL DEFAULT true,
      "lastLoginAt" DATETIME,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      CONSTRAINT "User_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "User_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
    );
  `);

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "UserPermissionOverride" (
      "userId" TEXT NOT NULL,
      "permissionKey" TEXT NOT NULL,
      "granted" BOOLEAN NOT NULL,
      PRIMARY KEY ("userId", "permissionKey"),
      CONSTRAINT "UserPermissionOverride_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT "UserPermissionOverride_permissionKey_fkey" FOREIGN KEY ("permissionKey") REFERENCES "Permission" ("key") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "Session" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "userId" TEXT NOT NULL,
      "tokenHash" TEXT NOT NULL UNIQUE,
      "ipAddress" TEXT,
      "userAgent" TEXT,
      "expiresAt" DATETIME NOT NULL,
      "revokedAt" DATETIME,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "Session_userId_idx" ON "Session"("userId");`);

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "PasswordResetToken" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "userId" TEXT NOT NULL,
      "createdByUserId" TEXT,
      "tokenHash" TEXT NOT NULL UNIQUE,
      "expiresAt" DATETIME NOT NULL,
      "usedAt" DATETIME,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "PasswordResetToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT "PasswordResetToken_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "PasswordResetToken_userId_idx" ON "PasswordResetToken"("userId");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "AuditLog" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "actorUserId" TEXT,
      "actorName" TEXT,
      "actorRole" TEXT,
      "action" TEXT NOT NULL,
      "entityType" TEXT NOT NULL,
      "entityId" TEXT,
      "summary" TEXT NOT NULL,
      "beforeJson" TEXT,
      "afterJson" TEXT,
      "ipAddress" TEXT,
      "requestId" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "AuditLog_action_idx" ON "AuditLog"("action");`);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "AuditLog_entityType_idx" ON "AuditLog"("entityType");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "Setting" (
      "key" TEXT NOT NULL PRIMARY KEY,
      "value" TEXT NOT NULL,
      "category" TEXT NOT NULL DEFAULT 'general',
      "isSensitive" BOOLEAN NOT NULL DEFAULT false,
      "updatedByUserId" TEXT,
      "updatedAt" DATETIME NOT NULL
    );
  `);

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "DocumentSequence" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "prefix" TEXT NOT NULL,
      "nextNumber" INTEGER NOT NULL DEFAULT 1,
      "padding" INTEGER NOT NULL DEFAULT 6,
      "updatedAt" DATETIME NOT NULL
    );
  `);

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "DiagnosticError" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "requestId" TEXT NOT NULL,
      "source" TEXT NOT NULL DEFAULT 'server',
      "severity" TEXT NOT NULL DEFAULT 'error',
      "code" TEXT NOT NULL DEFAULT 'INTERNAL_ERROR',
      "httpStatus" INTEGER,
      "method" TEXT,
      "path" TEXT,
      "route" TEXT,
      "screen" TEXT,
      "userAction" TEXT,
      "message" TEXT NOT NULL,
      "stack" TEXT,
      "contextJson" TEXT,
      "actorUserId" TEXT,
      "actorName" TEXT,
      "resolved" BOOLEAN NOT NULL DEFAULT false,
      "resolvedAt" DATETIME,
      "resolvedByUserId" TEXT,
      "resolvedByName" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "DiagnosticError_requestId_idx" ON "DiagnosticError"("requestId");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "DiagnosticError_resolved_createdAt_idx" ON "DiagnosticError"("resolved", "createdAt");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "DiagnosticError_source_createdAt_idx" ON "DiagnosticError"("source", "createdAt");`,
  );

  // Tabelas ETAPA 5: Clientes, Fornecedores e Anexos Genéricos
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "Customer" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "personType" TEXT NOT NULL DEFAULT 'PF',
      "name" TEXT NOT NULL,
      "tradeName" TEXT,
      "document" TEXT,
      "documentNormalized" TEXT,
      "rgIe" TEXT,
      "birthDate" TEXT,
      "origin" TEXT,
      "tagsJson" TEXT NOT NULL DEFAULT '[]',
      "creditLimitCents" INTEGER NOT NULL DEFAULT 0,
      "status" TEXT NOT NULL DEFAULT 'ACTIVE',
      "notes" TEXT,
      "active" BOOLEAN NOT NULL DEFAULT true,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "Customer_documentNormalized_idx" ON "Customer"("documentNormalized");`,
  );
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "Customer_name_idx" ON "Customer"("name");`);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "Customer_status_active_idx" ON "Customer"("status", "active");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "CustomerEmail" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "customerId" TEXT NOT NULL,
      "email" TEXT NOT NULL,
      "label" TEXT,
      "isPrimary" BOOLEAN NOT NULL DEFAULT false,
      CONSTRAINT "CustomerEmail_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "CustomerEmail_customerId_idx" ON "CustomerEmail"("customerId");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "CustomerPhone" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "customerId" TEXT NOT NULL,
      "phone" TEXT NOT NULL,
      "phoneNormalized" TEXT NOT NULL,
      "label" TEXT,
      "isWhatsapp" BOOLEAN NOT NULL DEFAULT false,
      "isPrimary" BOOLEAN NOT NULL DEFAULT false,
      CONSTRAINT "CustomerPhone_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "CustomerPhone_customerId_idx" ON "CustomerPhone"("customerId");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "CustomerPhone_phoneNormalized_idx" ON "CustomerPhone"("phoneNormalized");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "CustomerAddress" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "customerId" TEXT NOT NULL,
      "addressType" TEXT NOT NULL DEFAULT 'ENTREGA_MONTAGEM',
      "zipCode" TEXT,
      "street" TEXT NOT NULL,
      "number" TEXT NOT NULL,
      "complement" TEXT,
      "neighborhood" TEXT NOT NULL,
      "city" TEXT NOT NULL,
      "state" TEXT NOT NULL,
      "referencePoint" TEXT,
      "isPrimary" BOOLEAN NOT NULL DEFAULT false,
      CONSTRAINT "CustomerAddress_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "CustomerAddress_customerId_idx" ON "CustomerAddress"("customerId");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "Supplier" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "personType" TEXT NOT NULL DEFAULT 'PJ',
      "name" TEXT NOT NULL,
      "tradeName" TEXT,
      "document" TEXT,
      "documentNormalized" TEXT,
      "stateRegistration" TEXT,
      "contactName" TEXT,
      "phone" TEXT,
      "whatsapp" TEXT,
      "email" TEXT,
      "website" TEXT,
      "zipCode" TEXT,
      "street" TEXT,
      "number" TEXT,
      "complement" TEXT,
      "neighborhood" TEXT,
      "city" TEXT,
      "state" TEXT,
      "paymentTerms" TEXT,
      "categoriesJson" TEXT NOT NULL DEFAULT '[]',
      "rating" INTEGER NOT NULL DEFAULT 5,
      "leadTimeDays" INTEGER,
      "suppliedItemsText" TEXT,
      "notes" TEXT,
      "active" BOOLEAN NOT NULL DEFAULT true,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "Supplier_documentNormalized_idx" ON "Supplier"("documentNormalized");`,
  );
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "Supplier_name_idx" ON "Supplier"("name");`);

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "Attachment" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "entityType" TEXT NOT NULL,
      "entityId" TEXT NOT NULL,
      "category" TEXT NOT NULL DEFAULT 'DOCUMENT',
      "fileName" TEXT NOT NULL,
      "mimeType" TEXT NOT NULL,
      "sizeBytes" INTEGER NOT NULL,
      "storageName" TEXT NOT NULL,
      "thumbnailDataUrl" TEXT,
      "notes" TEXT,
      "uploadedByUserId" TEXT,
      "uploadedByName" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "Attachment_entityType_entityId_createdAt_idx" ON "Attachment"("entityType", "entityId", "createdAt");`,
  );

  // Tabelas ETAPA 6: Catálogo de Produtos, Acervo de Locação, Serviços, Kits, Fotos e Histórico de Preços
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "CatalogCategory" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "kind" TEXT NOT NULL DEFAULT 'PRODUCT',
      "parentId" TEXT,
      "name" TEXT NOT NULL,
      "codePrefix" TEXT NOT NULL DEFAULT 'ACE',
      "iconName" TEXT NOT NULL DEFAULT 'Package',
      "colorHex" TEXT NOT NULL DEFAULT '#7C3AED',
      "active" BOOLEAN NOT NULL DEFAULT true,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      CONSTRAINT "CatalogCategory_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "CatalogCategory" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "CatalogCategory_kind_active_idx" ON "CatalogCategory"("kind", "active");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "CatalogCategory_parentId_idx" ON "CatalogCategory"("parentId");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "Product" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "sku" TEXT NOT NULL UNIQUE,
      "name" TEXT NOT NULL,
      "description" TEXT,
      "categoryId" TEXT,
      "subcategoryId" TEXT,
      "brand" TEXT,
      "unit" TEXT NOT NULL DEFAULT 'UNIDADE',
      "costCents" INTEGER NOT NULL DEFAULT 0,
      "marginBps" INTEGER NOT NULL DEFAULT 0,
      "salePriceCents" INTEGER NOT NULL DEFAULT 0,
      "promoPriceCents" INTEGER,
      "promoStartAt" DATETIME,
      "promoEndAt" DATETIME,
      "minStockQty" INTEGER NOT NULL DEFAULT 0,
      "currentStockQty" INTEGER NOT NULL DEFAULT 0,
      "storeLocation" TEXT,
      "ncm" TEXT,
      "cest" TEXT,
      "fiscalOrigin" TEXT,
      "cfop" TEXT,
      "theme" TEXT,
      "color" TEXT,
      "notes" TEXT,
      "salesCount" INTEGER NOT NULL DEFAULT 0,
      "lastMovedAt" DATETIME,
      "active" BOOLEAN NOT NULL DEFAULT true,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      CONSTRAINT "Product_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "CatalogCategory" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "Product_subcategoryId_fkey" FOREIGN KEY ("subcategoryId") REFERENCES "CatalogCategory" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "Product_name_idx" ON "Product"("name");`);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "Product_categoryId_active_idx" ON "Product"("categoryId", "active");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "Product_active_salesCount_idx" ON "Product"("active", "salesCount");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "ProductBarcode" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "productId" TEXT NOT NULL,
      "barcode" TEXT NOT NULL UNIQUE,
      "isPrimary" BOOLEAN NOT NULL DEFAULT false,
      CONSTRAINT "ProductBarcode_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "ProductBarcode_productId_idx" ON "ProductBarcode"("productId");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "ProductVariant" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "productId" TEXT NOT NULL,
      "sku" TEXT NOT NULL UNIQUE,
      "barcode" TEXT,
      "color" TEXT,
      "size" TEXT,
      "modelName" TEXT,
      "theme" TEXT,
      "costCents" INTEGER,
      "salePriceCents" INTEGER,
      "stockQty" INTEGER NOT NULL DEFAULT 0,
      "minStockQty" INTEGER NOT NULL DEFAULT 0,
      "active" BOOLEAN NOT NULL DEFAULT true,
      CONSTRAINT "ProductVariant_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "ProductVariant_productId_idx" ON "ProductVariant"("productId");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "ProductVariant_barcode_idx" ON "ProductVariant"("barcode");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "RentalModel" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "code" TEXT NOT NULL UNIQUE,
      "name" TEXT NOT NULL,
      "description" TEXT,
      "categoryId" TEXT,
      "subcategoryId" TEXT,
      "dimensions" TEXT,
      "weightGrams" INTEGER,
      "color" TEXT,
      "sizeLabel" TEXT,
      "modelSpec" TEXT,
      "theme" TEXT,
      "characterOrPrint" TEXT,
      "material" TEXT,
      "costCents" INTEGER NOT NULL DEFAULT 0,
      "rentalPercentBps" INTEGER NOT NULL DEFAULT 3000,
      "suggestedDailyPriceCents" INTEGER NOT NULL DEFAULT 0,
      "dailyPriceCents" INTEGER NOT NULL DEFAULT 0,
      "weekendPriceCents" INTEGER,
      "weekPriceCents" INTEGER,
      "packagePriceCents" INTEGER,
      "replacementValueCents" INTEGER NOT NULL DEFAULT 0,
      "depositCents" INTEGER NOT NULL DEFAULT 0,
      "lateFeeDailyCents" INTEGER NOT NULL DEFAULT 0,
      "prepTurnoverHours" INTEGER NOT NULL DEFAULT 12,
      "totalRentalsCount" INTEGER NOT NULL DEFAULT 0,
      "lastRentedAt" DATETIME,
      "notes" TEXT,
      "active" BOOLEAN NOT NULL DEFAULT true,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      CONSTRAINT "RentalModel_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "CatalogCategory" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "RentalModel_subcategoryId_fkey" FOREIGN KEY ("subcategoryId") REFERENCES "CatalogCategory" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "RentalModel_name_idx" ON "RentalModel"("name");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "RentalModel_categoryId_active_idx" ON "RentalModel"("categoryId", "active");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "RentalModel_active_totalRentalsCount_idx" ON "RentalModel"("active", "totalRentalsCount");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "RentalUnit" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "rentalModelId" TEXT NOT NULL,
      "assetCode" TEXT NOT NULL UNIQUE,
      "qrCodePayload" TEXT NOT NULL UNIQUE,
      "status" TEXT NOT NULL DEFAULT 'AVAILABLE',
      "acquiredAt" DATETIME,
      "acquisitionCostCents" INTEGER NOT NULL DEFAULT 0,
      "warehouseLocation" TEXT,
      "usageCount" INTEGER NOT NULL DEFAULT 0,
      "notes" TEXT,
      "active" BOOLEAN NOT NULL DEFAULT true,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      CONSTRAINT "RentalUnit_rentalModelId_fkey" FOREIGN KEY ("rentalModelId") REFERENCES "RentalModel" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "RentalUnit_rentalModelId_status_idx" ON "RentalUnit"("rentalModelId", "status");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "RentalUnit_status_active_idx" ON "RentalUnit"("status", "active");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "RentalUnitEvent" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "rentalUnitId" TEXT NOT NULL,
      "eventType" TEXT NOT NULL,
      "previousStatus" TEXT,
      "newStatus" TEXT,
      "costCents" INTEGER NOT NULL DEFAULT 0,
      "notes" TEXT,
      "actorUserId" TEXT,
      "actorName" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "RentalUnitEvent_rentalUnitId_fkey" FOREIGN KEY ("rentalUnitId") REFERENCES "RentalUnit" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "RentalUnitEvent_rentalUnitId_createdAt_idx" ON "RentalUnitEvent"("rentalUnitId", "createdAt");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "RentalCustomerPrice" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "rentalModelId" TEXT NOT NULL,
      "customerId" TEXT NOT NULL,
      "dailyPriceCents" INTEGER NOT NULL,
      "weekendPriceCents" INTEGER,
      "weekPriceCents" INTEGER,
      "notes" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      CONSTRAINT "RentalCustomerPrice_rentalModelId_fkey" FOREIGN KEY ("rentalModelId") REFERENCES "RentalModel" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT "RentalCustomerPrice_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE UNIQUE INDEX IF NOT EXISTS "RentalCustomerPrice_rentalModelId_customerId_key" ON "RentalCustomerPrice"("rentalModelId", "customerId");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "RentalCustomerPrice_customerId_idx" ON "RentalCustomerPrice"("customerId");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "DecorationService" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "code" TEXT NOT NULL UNIQUE,
      "name" TEXT NOT NULL,
      "description" TEXT,
      "categoryId" TEXT,
      "serviceType" TEXT NOT NULL DEFAULT 'MONTAGEM',
      "pricingMode" TEXT NOT NULL DEFAULT 'FIXED',
      "basePriceCents" INTEGER NOT NULL DEFAULT 0,
      "unitPriceCents" INTEGER NOT NULL DEFAULT 0,
      "estimatedMinutes" INTEGER NOT NULL DEFAULT 60,
      "requiredStaffCount" INTEGER NOT NULL DEFAULT 1,
      "distanceRulesJson" TEXT NOT NULL DEFAULT '[]',
      "notes" TEXT,
      "active" BOOLEAN NOT NULL DEFAULT true,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      CONSTRAINT "DecorationService_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "CatalogCategory" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "DecorationService_serviceType_active_idx" ON "DecorationService"("serviceType", "active");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "Kit" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "code" TEXT NOT NULL UNIQUE,
      "name" TEXT NOT NULL,
      "description" TEXT,
      "theme" TEXT,
      "color" TEXT,
      "characterOrPrint" TEXT,
      "kitMode" TEXT NOT NULL DEFAULT 'PEGUE_E_MONTE',
      "regularTotalCents" INTEGER NOT NULL DEFAULT 0,
      "promoPriceCents" INTEGER NOT NULL DEFAULT 0,
      "depositCents" INTEGER NOT NULL DEFAULT 0,
      "notes" TEXT,
      "active" BOOLEAN NOT NULL DEFAULT true,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
    );
  `);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "Kit_name_idx" ON "Kit"("name");`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "Kit_theme_active_idx" ON "Kit"("theme", "active");`);

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "KitItem" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "kitId" TEXT NOT NULL,
      "componentType" TEXT NOT NULL,
      "rentalModelId" TEXT,
      "productId" TEXT,
      "productVariantId" TEXT,
      "serviceId" TEXT,
      "quantity" INTEGER NOT NULL DEFAULT 1,
      "unitPriceCents" INTEGER NOT NULL DEFAULT 0,
      "sortOrder" INTEGER NOT NULL DEFAULT 0,
      CONSTRAINT "KitItem_kitId_fkey" FOREIGN KEY ("kitId") REFERENCES "Kit" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT "KitItem_rentalModelId_fkey" FOREIGN KEY ("rentalModelId") REFERENCES "RentalModel" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "KitItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "KitItem_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "DecorationService" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "KitItem_kitId_idx" ON "KitItem"("kitId");`);

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "CatalogPhoto" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "productId" TEXT,
      "rentalModelId" TEXT,
      "kitId" TEXT,
      "sortOrder" INTEGER NOT NULL DEFAULT 0,
      "caption" TEXT,
      "dataUrl" TEXT NOT NULL,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "CatalogPhoto_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT "CatalogPhoto_rentalModelId_fkey" FOREIGN KEY ("rentalModelId") REFERENCES "RentalModel" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT "CatalogPhoto_kitId_fkey" FOREIGN KEY ("kitId") REFERENCES "Kit" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "CatalogPhoto_productId_sortOrder_idx" ON "CatalogPhoto"("productId", "sortOrder");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "CatalogPhoto_rentalModelId_sortOrder_idx" ON "CatalogPhoto"("rentalModelId", "sortOrder");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "CatalogPhoto_kitId_sortOrder_idx" ON "CatalogPhoto"("kitId", "sortOrder");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "CatalogPriceHistory" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "itemType" TEXT NOT NULL,
      "itemId" TEXT NOT NULL,
      "itemCode" TEXT NOT NULL,
      "itemName" TEXT NOT NULL,
      "previousPriceCents" INTEGER NOT NULL,
      "newPriceCents" INTEGER NOT NULL,
      "previousPromoCents" INTEGER,
      "newPromoCents" INTEGER,
      "reason" TEXT,
      "actorUserId" TEXT,
      "actorName" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "CatalogPriceHistory_itemType_itemId_createdAt_idx" ON "CatalogPriceHistory"("itemType", "itemId", "createdAt");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "CatalogPriceHistory_createdAt_idx" ON "CatalogPriceHistory"("createdAt");`,
  );

  // Tabelas ETAPA 7: Financeiro Base (Centros de Custo, Plano de Contas, Contas, Lançamentos, Parcelas, Baixas e Movimentações)
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "FinanceCostCenter" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "code" TEXT NOT NULL UNIQUE,
      "name" TEXT NOT NULL,
      "description" TEXT,
      "active" BOOLEAN NOT NULL DEFAULT true,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "FinanceCostCenter_active_name_idx" ON "FinanceCostCenter"("active", "name");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "FinanceCategory" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "code" TEXT NOT NULL UNIQUE,
      "name" TEXT NOT NULL,
      "type" TEXT NOT NULL DEFAULT 'EXPENSE',
      "parentId" TEXT,
      "description" TEXT,
      "active" BOOLEAN NOT NULL DEFAULT true,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      CONSTRAINT "FinanceCategory_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "FinanceCategory" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "FinanceCategory_type_active_idx" ON "FinanceCategory"("type", "active");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "FinanceAccount" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "name" TEXT NOT NULL,
      "accountType" TEXT NOT NULL DEFAULT 'BANK',
      "bankName" TEXT,
      "agency" TEXT,
      "accountNumber" TEXT,
      "pixKey" TEXT,
      "initialBalanceCents" INTEGER NOT NULL DEFAULT 0,
      "balanceCents" INTEGER NOT NULL DEFAULT 0,
      "openingBalanceDate" TEXT,
      "notes" TEXT,
      "isDefault" BOOLEAN NOT NULL DEFAULT false,
      "active" BOOLEAN NOT NULL DEFAULT true,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "FinanceAccount_active_accountType_idx" ON "FinanceAccount"("active", "accountType");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "FinanceEntry" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "code" TEXT NOT NULL UNIQUE,
      "kind" TEXT NOT NULL,
      "origin" TEXT NOT NULL DEFAULT 'MANUAL',
      "originRefId" TEXT,
      "description" TEXT NOT NULL,
      "categoryId" TEXT,
      "costCenterId" TEXT,
      "customerId" TEXT,
      "supplierId" TEXT,
      "paymentMethod" TEXT NOT NULL DEFAULT 'PIX',
      "totalCents" INTEGER NOT NULL DEFAULT 0,
      "installmentCount" INTEGER NOT NULL DEFAULT 1,
      "recurrence" TEXT NOT NULL DEFAULT 'MONTHLY',
      "issueDate" TEXT NOT NULL,
      "firstDueDate" TEXT NOT NULL,
      "lateFeeBps" INTEGER NOT NULL DEFAULT 200,
      "interestRateBpsMonthly" INTEGER NOT NULL DEFAULT 100,
      "notes" TEXT,
      "cancelledAt" DATETIME,
      "createdByUserId" TEXT,
      "createdByName" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      CONSTRAINT "FinanceEntry_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "FinanceCategory" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "FinanceEntry_costCenterId_fkey" FOREIGN KEY ("costCenterId") REFERENCES "FinanceCostCenter" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "FinanceEntry_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "FinanceEntry_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "FinanceEntry_kind_origin_createdAt_idx" ON "FinanceEntry"("kind", "origin", "createdAt");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "FinanceEntry_customerId_idx" ON "FinanceEntry"("customerId");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "FinanceEntry_supplierId_idx" ON "FinanceEntry"("supplierId");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "FinanceInstallment" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "entryId" TEXT NOT NULL,
      "installmentNumber" INTEGER NOT NULL,
      "totalInstallments" INTEGER NOT NULL,
      "dueDate" TEXT NOT NULL,
      "amountCents" INTEGER NOT NULL DEFAULT 0,
      "paidCents" INTEGER NOT NULL DEFAULT 0,
      "status" TEXT NOT NULL DEFAULT 'OPEN',
      "settledAt" DATETIME,
      "notes" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      CONSTRAINT "FinanceInstallment_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "FinanceEntry" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "FinanceInstallment_entryId_installmentNumber_idx" ON "FinanceInstallment"("entryId", "installmentNumber");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "FinanceInstallment_status_dueDate_idx" ON "FinanceInstallment"("status", "dueDate");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "FinanceSettlement" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "installmentId" TEXT NOT NULL,
      "accountId" TEXT NOT NULL,
      "paymentMethod" TEXT NOT NULL,
      "settledDate" TEXT NOT NULL,
      "principalCents" INTEGER NOT NULL DEFAULT 0,
      "interestCents" INTEGER NOT NULL DEFAULT 0,
      "lateFeeCents" INTEGER NOT NULL DEFAULT 0,
      "discountCents" INTEGER NOT NULL DEFAULT 0,
      "totalCents" INTEGER NOT NULL DEFAULT 0,
      "notes" TEXT,
      "reversedAt" DATETIME,
      "reversalReason" TEXT,
      "reversedByUserId" TEXT,
      "reversedByName" TEXT,
      "actorUserId" TEXT,
      "actorName" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "FinanceSettlement_installmentId_fkey" FOREIGN KEY ("installmentId") REFERENCES "FinanceInstallment" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT "FinanceSettlement_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "FinanceAccount" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "FinanceSettlement_installmentId_createdAt_idx" ON "FinanceSettlement"("installmentId", "createdAt");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "FinanceSettlement_accountId_settledDate_idx" ON "FinanceSettlement"("accountId", "settledDate");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "FinanceCashMovement" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "accountId" TEXT NOT NULL,
      "movementType" TEXT NOT NULL,
      "direction" TEXT NOT NULL,
      "amountCents" INTEGER NOT NULL DEFAULT 0,
      "movementDate" TEXT NOT NULL,
      "description" TEXT NOT NULL,
      "paymentMethod" TEXT,
      "categoryId" TEXT,
      "costCenterId" TEXT,
      "settlementId" TEXT,
      "transferGroupId" TEXT,
      "counterpartAccountId" TEXT,
      "isReversed" BOOLEAN NOT NULL DEFAULT false,
      "actorUserId" TEXT,
      "actorName" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "FinanceCashMovement_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "FinanceAccount" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
      CONSTRAINT "FinanceCashMovement_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "FinanceCategory" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "FinanceCashMovement_costCenterId_fkey" FOREIGN KEY ("costCenterId") REFERENCES "FinanceCostCenter" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "FinanceCashMovement_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "FinanceSettlement" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "FinanceCashMovement_accountId_movementDate_idx" ON "FinanceCashMovement"("accountId", "movementDate");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "FinanceCashMovement_movementDate_direction_idx" ON "FinanceCashMovement"("movementDate", "direction");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "FinanceCashMovement_transferGroupId_idx" ON "FinanceCashMovement"("transferGroupId");`,
  );

  // Migração idempotente de colunas de ponto de reposição e lotes na tabela Product
  const productCols = (await prisma.$queryRawUnsafe(`PRAGMA table_info("Product");`)) as Array<{
    name?: string;
  }>;
  const productColSet = new Set(productCols.map((c) => c.name));
  if (!productColSet.has('reorderPointQty')) {
    await prisma.$executeRawUnsafe(
      `ALTER TABLE "Product" ADD COLUMN "reorderPointQty" INTEGER NOT NULL DEFAULT 0;`,
    );
  }
  if (!productColSet.has('targetMaxQty')) {
    await prisma.$executeRawUnsafe(
      `ALTER TABLE "Product" ADD COLUMN "targetMaxQty" INTEGER NOT NULL DEFAULT 0;`,
    );
  }
  if (!productColSet.has('trackLots')) {
    await prisma.$executeRawUnsafe(
      `ALTER TABLE "Product" ADD COLUMN "trackLots" BOOLEAN NOT NULL DEFAULT false;`,
    );
  }

  // Tabelas ETAPA 8: Patrimônio de Uso Próprio, Consumíveis, Lotes, Movimentações, Inventário e Compras
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "FixedAsset" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "assetCode" TEXT NOT NULL UNIQUE,
      "qrCodePayload" TEXT NOT NULL UNIQUE,
      "description" TEXT NOT NULL,
      "category" TEXT NOT NULL DEFAULT 'OUTRO',
      "brand" TEXT,
      "modelName" TEXT,
      "serialNumber" TEXT,
      "photoDataUrl" TEXT,
      "acquiredAt" TEXT,
      "supplierId" TEXT,
      "supplierName" TEXT,
      "purchaseDocument" TEXT,
      "acquisitionCostCents" INTEGER NOT NULL DEFAULT 0,
      "residualValueCents" INTEGER NOT NULL DEFAULT 0,
      "usefulLifeMonths" INTEGER NOT NULL DEFAULT 60,
      "depreciationMethod" TEXT NOT NULL DEFAULT 'LINEAR',
      "depreciationRateBpsAnnual" INTEGER,
      "location" TEXT NOT NULL DEFAULT 'Loja Principal',
      "responsibleEmployeeId" TEXT,
      "responsibleName" TEXT,
      "conservationState" TEXT NOT NULL DEFAULT 'BOM',
      "warrantyUntil" TEXT,
      "warrantyNotes" TEXT,
      "insurancePolicy" TEXT,
      "insuranceCompany" TEXT,
      "insuranceExpiresAt" TEXT,
      "insuredValueCents" INTEGER,
      "status" TEXT NOT NULL DEFAULT 'IN_USE',
      "nextReviewDate" TEXT,
      "lastInventoryAt" DATETIME,
      "notes" TEXT,
      "retiredAt" DATETIME,
      "retiredReason" TEXT,
      "approvedByUserId" TEXT,
      "approvedByName" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      CONSTRAINT "FixedAsset_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "FixedAsset_responsibleEmployeeId_fkey" FOREIGN KEY ("responsibleEmployeeId") REFERENCES "Employee" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "FixedAsset_category_status_idx" ON "FixedAsset"("category", "status");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "FixedAsset_location_status_idx" ON "FixedAsset"("location", "status");`,
  );
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "FixedAsset_status_idx" ON "FixedAsset"("status");`);

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "FixedAssetEvent" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "fixedAssetId" TEXT NOT NULL,
      "eventType" TEXT NOT NULL,
      "fromLocation" TEXT,
      "toLocation" TEXT,
      "fromResponsible" TEXT,
      "toResponsible" TEXT,
      "previousStatus" TEXT,
      "newStatus" TEXT,
      "previousState" TEXT,
      "newState" TEXT,
      "costCents" INTEGER NOT NULL DEFAULT 0,
      "justification" TEXT,
      "authorizedByUserId" TEXT,
      "authorizedByName" TEXT,
      "actorUserId" TEXT,
      "actorName" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "FixedAssetEvent_fixedAssetId_fkey" FOREIGN KEY ("fixedAssetId") REFERENCES "FixedAsset" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "FixedAssetEvent_fixedAssetId_createdAt_idx" ON "FixedAssetEvent"("fixedAssetId", "createdAt");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "FixedAssetInventorySession" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "code" TEXT NOT NULL UNIQUE,
      "title" TEXT NOT NULL,
      "locationFilter" TEXT,
      "responsibleName" TEXT NOT NULL,
      "referenceDate" TEXT NOT NULL,
      "status" TEXT NOT NULL DEFAULT 'IN_PROGRESS',
      "notes" TEXT,
      "createdByUserId" TEXT,
      "createdByName" TEXT,
      "approvedByUserId" TEXT,
      "approvedByName" TEXT,
      "approvedAt" DATETIME,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "FixedAssetInventorySession_status_createdAt_idx" ON "FixedAssetInventorySession"("status", "createdAt");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "FixedAssetInventoryItem" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "sessionId" TEXT NOT NULL,
      "fixedAssetId" TEXT,
      "scannedCode" TEXT NOT NULL,
      "expectedDescription" TEXT,
      "expectedLocation" TEXT,
      "foundLocation" TEXT,
      "expectedConservation" TEXT,
      "foundConservation" TEXT,
      "divergenceType" TEXT NOT NULL DEFAULT 'MATCHED',
      "isMatched" BOOLEAN NOT NULL DEFAULT true,
      "resolutionNotes" TEXT,
      "checkedByUserId" TEXT,
      "checkedByName" TEXT,
      "checkedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "FixedAssetInventoryItem_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "FixedAssetInventorySession" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT "FixedAssetInventoryItem_fixedAssetId_fkey" FOREIGN KEY ("fixedAssetId") REFERENCES "FixedAsset" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "FixedAssetInventoryItem_sessionId_divergenceType_idx" ON "FixedAssetInventoryItem"("sessionId", "divergenceType");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "FixedAssetInventoryItem_fixedAssetId_idx" ON "FixedAssetInventoryItem"("fixedAssetId");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "ConsumableItem" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "sku" TEXT NOT NULL UNIQUE,
      "barcode" TEXT UNIQUE,
      "name" TEXT NOT NULL,
      "categoryLabel" TEXT NOT NULL DEFAULT 'Balões e Produção',
      "unit" TEXT NOT NULL DEFAULT 'PACOTE',
      "usageUnit" TEXT NOT NULL DEFAULT 'UNIDADE',
      "conversionFactor" INTEGER NOT NULL DEFAULT 1,
      "costCents" INTEGER NOT NULL DEFAULT 0,
      "currentStockQty" INTEGER NOT NULL DEFAULT 0,
      "minStockQty" INTEGER NOT NULL DEFAULT 0,
      "reorderPointQty" INTEGER NOT NULL DEFAULT 0,
      "targetMaxQty" INTEGER NOT NULL DEFAULT 0,
      "location" TEXT,
      "trackLots" BOOLEAN NOT NULL DEFAULT false,
      "preferredSupplierId" TEXT,
      "notes" TEXT,
      "active" BOOLEAN NOT NULL DEFAULT true,
      "lastMovedAt" DATETIME,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      CONSTRAINT "ConsumableItem_preferredSupplierId_fkey" FOREIGN KEY ("preferredSupplierId") REFERENCES "Supplier" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "ConsumableItem_name_idx" ON "ConsumableItem"("name");`);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "ConsumableItem_active_currentStockQty_idx" ON "ConsumableItem"("active", "currentStockQty");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "InventoryLot" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "itemScope" TEXT NOT NULL,
      "productId" TEXT,
      "consumableId" TEXT,
      "lotCode" TEXT NOT NULL,
      "expiresAt" TEXT,
      "initialQty" INTEGER NOT NULL DEFAULT 0,
      "remainingQty" INTEGER NOT NULL DEFAULT 0,
      "unitCostCents" INTEGER NOT NULL DEFAULT 0,
      "location" TEXT,
      "purchaseOrderId" TEXT,
      "notes" TEXT,
      "active" BOOLEAN NOT NULL DEFAULT true,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      CONSTRAINT "InventoryLot_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT "InventoryLot_consumableId_fkey" FOREIGN KEY ("consumableId") REFERENCES "ConsumableItem" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "InventoryLot_itemScope_expiresAt_idx" ON "InventoryLot"("itemScope", "expiresAt");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "InventoryLot_productId_active_idx" ON "InventoryLot"("productId", "active");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "InventoryLot_consumableId_active_idx" ON "InventoryLot"("consumableId", "active");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "StockMovement" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "itemScope" TEXT NOT NULL,
      "productId" TEXT,
      "productVariantId" TEXT,
      "consumableId" TEXT,
      "lotId" TEXT,
      "rentalUnitId" TEXT,
      "movementType" TEXT NOT NULL,
      "quantityDelta" INTEGER NOT NULL DEFAULT 0,
      "balanceAfter" INTEGER NOT NULL DEFAULT 0,
      "unitCostCents" INTEGER NOT NULL DEFAULT 0,
      "fromLocation" TEXT,
      "toLocation" TEXT,
      "reason" TEXT NOT NULL,
      "documentRef" TEXT,
      "originType" TEXT NOT NULL DEFAULT 'MANUAL',
      "originId" TEXT,
      "actorUserId" TEXT,
      "actorName" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "StockMovement_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT "StockMovement_consumableId_fkey" FOREIGN KEY ("consumableId") REFERENCES "ConsumableItem" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT "StockMovement_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "InventoryLot" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "StockMovement_rentalUnitId_fkey" FOREIGN KEY ("rentalUnitId") REFERENCES "RentalUnit" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "StockMovement_itemScope_createdAt_idx" ON "StockMovement"("itemScope", "createdAt");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "StockMovement_productId_createdAt_idx" ON "StockMovement"("productId", "createdAt");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "StockMovement_consumableId_createdAt_idx" ON "StockMovement"("consumableId", "createdAt");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "StockMovement_rentalUnitId_createdAt_idx" ON "StockMovement"("rentalUnitId", "createdAt");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "StockInventorySession" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "code" TEXT NOT NULL UNIQUE,
      "scope" TEXT NOT NULL,
      "title" TEXT NOT NULL,
      "locationFilter" TEXT,
      "isBlindCount" BOOLEAN NOT NULL DEFAULT false,
      "isOpeningBalance" BOOLEAN NOT NULL DEFAULT false,
      "status" TEXT NOT NULL DEFAULT 'IN_PROGRESS',
      "notes" TEXT,
      "createdByUserId" TEXT,
      "createdByName" TEXT,
      "approvedByUserId" TEXT,
      "approvedByName" TEXT,
      "approvedAt" DATETIME,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "StockInventorySession_scope_status_createdAt_idx" ON "StockInventorySession"("scope", "status", "createdAt");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "StockInventoryCountLine" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "sessionId" TEXT NOT NULL,
      "itemScope" TEXT NOT NULL,
      "productId" TEXT,
      "productVariantId" TEXT,
      "consumableId" TEXT,
      "rentalUnitId" TEXT,
      "itemCode" TEXT NOT NULL,
      "itemName" TEXT NOT NULL,
      "location" TEXT,
      "expectedQty" INTEGER NOT NULL DEFAULT 0,
      "countedQty" INTEGER,
      "recountQty" INTEGER,
      "divergenceQty" INTEGER NOT NULL DEFAULT 0,
      "rentalUnitCurrentStatus" TEXT,
      "rentalBlockReason" TEXT,
      "notes" TEXT,
      "countedByUserId" TEXT,
      "countedByName" TEXT,
      "countedAt" DATETIME,
      "updatedAt" DATETIME NOT NULL,
      CONSTRAINT "StockInventoryCountLine_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "StockInventorySession" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT "StockInventoryCountLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "StockInventoryCountLine_consumableId_fkey" FOREIGN KEY ("consumableId") REFERENCES "ConsumableItem" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "StockInventoryCountLine_rentalUnitId_fkey" FOREIGN KEY ("rentalUnitId") REFERENCES "RentalUnit" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "StockInventoryCountLine_sessionId_itemCode_idx" ON "StockInventoryCountLine"("sessionId", "itemCode");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "PurchaseOrder" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "code" TEXT NOT NULL UNIQUE,
      "supplierId" TEXT,
      "supplierName" TEXT NOT NULL,
      "classification" TEXT NOT NULL DEFAULT 'RESALE_PRODUCT',
      "status" TEXT NOT NULL DEFAULT 'ORDERED',
      "orderDate" TEXT NOT NULL,
      "expectedDeliveryDate" TEXT,
      "paymentTerms" TEXT,
      "paymentMethod" TEXT NOT NULL DEFAULT 'BOLETO',
      "installmentCount" INTEGER NOT NULL DEFAULT 1,
      "firstDueDate" TEXT,
      "nfeNumber" TEXT,
      "nfeSeries" TEXT,
      "nfeAccessKey" TEXT,
      "totalCents" INTEGER NOT NULL DEFAULT 0,
      "notes" TEXT,
      "financeEntryId" TEXT,
      "createdByUserId" TEXT,
      "createdByName" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      CONSTRAINT "PurchaseOrder_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "PurchaseOrder_financeEntryId_fkey" FOREIGN KEY ("financeEntryId") REFERENCES "FinanceEntry" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "PurchaseOrder_status_orderDate_idx" ON "PurchaseOrder"("status", "orderDate");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "PurchaseOrder_classification_createdAt_idx" ON "PurchaseOrder"("classification", "createdAt");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "PurchaseOrderItem" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "purchaseOrderId" TEXT NOT NULL,
      "classification" TEXT NOT NULL,
      "productId" TEXT,
      "consumableId" TEXT,
      "rentalModelId" TEXT,
      "fixedAssetCategory" TEXT,
      "description" TEXT NOT NULL,
      "skuOrCode" TEXT,
      "unit" TEXT NOT NULL DEFAULT 'UNIDADE',
      "orderedQty" INTEGER NOT NULL DEFAULT 1,
      "receivedQty" INTEGER NOT NULL DEFAULT 0,
      "unitCostCents" INTEGER NOT NULL DEFAULT 0,
      "totalCents" INTEGER NOT NULL DEFAULT 0,
      "targetLocation" TEXT,
      "lotCode" TEXT,
      "lotExpiresAt" TEXT,
      "notes" TEXT,
      CONSTRAINT "PurchaseOrderItem_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "PurchaseOrder" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT "PurchaseOrderItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "PurchaseOrderItem_consumableId_fkey" FOREIGN KEY ("consumableId") REFERENCES "ConsumableItem" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "PurchaseOrderItem_rentalModelId_fkey" FOREIGN KEY ("rentalModelId") REFERENCES "RentalModel" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "PurchaseOrderItem_purchaseOrderId_idx" ON "PurchaseOrderItem"("purchaseOrderId");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "PurchaseReceipt" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "purchaseOrderId" TEXT NOT NULL,
      "receiptDate" TEXT NOT NULL,
      "invoiceNumber" TEXT,
      "nfeAccessKey" TEXT,
      "totalReceivedCents" INTEGER NOT NULL DEFAULT 0,
      "itemsSummaryJson" TEXT NOT NULL DEFAULT '[]',
      "financeEntryId" TEXT,
      "actorUserId" TEXT,
      "actorName" TEXT,
      "notes" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "PurchaseReceipt_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "PurchaseOrder" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "PurchaseReceipt_purchaseOrderId_createdAt_idx" ON "PurchaseReceipt"("purchaseOrderId", "createdAt");`,
  );

  // ETAPA 9 — Orçamentos, Reservas/Locações, Alocações Físicas, Ocorrências, Cobranças e Manutenção do Acervo
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "RentalQuote" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "code" TEXT NOT NULL UNIQUE,
      "kind" TEXT NOT NULL DEFAULT 'RENTAL',
      "status" TEXT NOT NULL DEFAULT 'DRAFT',
      "customerId" TEXT,
      "customerName" TEXT NOT NULL,
      "customerPhone" TEXT,
      "customerEmail" TEXT,
      "sellerEmployeeId" TEXT,
      "sellerName" TEXT,
      "eventDate" TEXT,
      "pickupDate" TEXT NOT NULL,
      "pickupTime" TEXT NOT NULL DEFAULT '09:00',
      "returnDate" TEXT NOT NULL,
      "returnTime" TEXT NOT NULL DEFAULT '18:00',
      "deliveryMode" TEXT NOT NULL DEFAULT 'PICKUP_STORE',
      "deliveryAddress" TEXT,
      "eventTheme" TEXT,
      "provisionalHoldEnabled" BOOLEAN NOT NULL DEFAULT false,
      "holdExpiresAt" DATETIME,
      "validUntil" TEXT NOT NULL,
      "subtotalCents" INTEGER NOT NULL DEFAULT 0,
      "discountCents" INTEGER NOT NULL DEFAULT 0,
      "discountReason" TEXT,
      "serviceFeeCents" INTEGER NOT NULL DEFAULT 0,
      "totalCents" INTEGER NOT NULL DEFAULT 0,
      "depositCents" INTEGER NOT NULL DEFAULT 0,
      "suggestedSignalCents" INTEGER NOT NULL DEFAULT 0,
      "paymentTerms" TEXT,
      "notes" TEXT,
      "lostReason" TEXT,
      "sentVia" TEXT,
      "sentAt" DATETIME,
      "approvedAt" DATETIME,
      "convertedRentalId" TEXT,
      "createdByUserId" TEXT,
      "createdByName" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      CONSTRAINT "RentalQuote_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "RentalQuote_sellerEmployeeId_fkey" FOREIGN KEY ("sellerEmployeeId") REFERENCES "Employee" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "RentalQuote_status_pickupDate_idx" ON "RentalQuote"("status", "pickupDate");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "RentalQuote_customerId_createdAt_idx" ON "RentalQuote"("customerId", "createdAt");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "RentalQuote_provisionalHoldEnabled_holdExpiresAt_idx" ON "RentalQuote"("provisionalHoldEnabled", "holdExpiresAt");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "RentalQuoteItem" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "quoteId" TEXT NOT NULL,
      "itemType" TEXT NOT NULL,
      "rentalModelId" TEXT,
      "kitId" TEXT,
      "productId" TEXT,
      "productVariantId" TEXT,
      "serviceId" TEXT,
      "code" TEXT NOT NULL,
      "name" TEXT NOT NULL,
      "quantity" INTEGER NOT NULL DEFAULT 1,
      "days" INTEGER NOT NULL DEFAULT 1,
      "unitPriceCents" INTEGER NOT NULL DEFAULT 0,
      "discountCents" INTEGER NOT NULL DEFAULT 0,
      "totalCents" INTEGER NOT NULL DEFAULT 0,
      "depositCents" INTEGER NOT NULL DEFAULT 0,
      "photoDataUrl" TEXT,
      "notes" TEXT,
      "sortOrder" INTEGER NOT NULL DEFAULT 0,
      CONSTRAINT "RentalQuoteItem_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "RentalQuote" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT "RentalQuoteItem_rentalModelId_fkey" FOREIGN KEY ("rentalModelId") REFERENCES "RentalModel" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "RentalQuoteItem_kitId_fkey" FOREIGN KEY ("kitId") REFERENCES "Kit" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "RentalQuoteItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "RentalQuoteItem_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "DecorationService" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "RentalQuoteItem_quoteId_sortOrder_idx" ON "RentalQuoteItem"("quoteId", "sortOrder");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "RentalOrder" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "code" TEXT NOT NULL UNIQUE,
      "quoteId" TEXT,
      "customerId" TEXT NOT NULL,
      "customerName" TEXT NOT NULL,
      "customerPhone" TEXT,
      "sellerEmployeeId" TEXT,
      "sellerName" TEXT,
      "contractId" TEXT,
      "status" TEXT NOT NULL DEFAULT 'RESERVED',
      "eventDate" TEXT,
      "pickupDate" TEXT NOT NULL,
      "pickupTime" TEXT NOT NULL DEFAULT '09:00',
      "returnDate" TEXT NOT NULL,
      "returnTime" TEXT NOT NULL DEFAULT '18:00',
      "actualPickupAt" DATETIME,
      "actualReturnAt" DATETIME,
      "inspectedAt" DATETIME,
      "closedAt" DATETIME,
      "cancelledAt" DATETIME,
      "cancellationReason" TEXT,
      "deliveryMode" TEXT NOT NULL DEFAULT 'PICKUP_STORE',
      "deliveryAddress" TEXT,
      "eventTheme" TEXT,
      "subtotalCents" INTEGER NOT NULL DEFAULT 0,
      "discountCents" INTEGER NOT NULL DEFAULT 0,
      "serviceFeeCents" INTEGER NOT NULL DEFAULT 0,
      "extraChargesCents" INTEGER NOT NULL DEFAULT 0,
      "totalCents" INTEGER NOT NULL DEFAULT 0,
      "depositRequiredCents" INTEGER NOT NULL DEFAULT 0,
      "depositHeldCents" INTEGER NOT NULL DEFAULT 0,
      "depositDeductedCents" INTEGER NOT NULL DEFAULT 0,
      "depositReturnedCents" INTEGER NOT NULL DEFAULT 0,
      "signalRequiredCents" INTEGER NOT NULL DEFAULT 0,
      "signalPaidCents" INTEGER NOT NULL DEFAULT 0,
      "signalPaymentMethod" TEXT,
      "balancePaymentMethod" TEXT,
      "installmentCount" INTEGER NOT NULL DEFAULT 1,
      "financeEntryId" TEXT,
      "extraFinanceEntryId" TEXT,
      "returnCondition" TEXT,
      "returnNotes" TEXT,
      "notes" TEXT,
      "createdByUserId" TEXT,
      "createdByName" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      CONSTRAINT "RentalOrder_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "RentalQuote" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "RentalOrder_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
      CONSTRAINT "RentalOrder_sellerEmployeeId_fkey" FOREIGN KEY ("sellerEmployeeId") REFERENCES "Employee" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "RentalOrder_financeEntryId_fkey" FOREIGN KEY ("financeEntryId") REFERENCES "FinanceEntry" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "RentalOrder_extraFinanceEntryId_fkey" FOREIGN KEY ("extraFinanceEntryId") REFERENCES "FinanceEntry" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "RentalOrder_status_pickupDate_returnDate_idx" ON "RentalOrder"("status", "pickupDate", "returnDate");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "RentalOrder_customerId_createdAt_idx" ON "RentalOrder"("customerId", "createdAt");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "RentalOrder_quoteId_idx" ON "RentalOrder"("quoteId");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "RentalOrderItem" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "rentalOrderId" TEXT NOT NULL,
      "itemType" TEXT NOT NULL,
      "rentalModelId" TEXT,
      "kitId" TEXT,
      "productId" TEXT,
      "serviceId" TEXT,
      "code" TEXT NOT NULL,
      "name" TEXT NOT NULL,
      "quantity" INTEGER NOT NULL DEFAULT 1,
      "days" INTEGER NOT NULL DEFAULT 1,
      "unitPriceCents" INTEGER NOT NULL DEFAULT 0,
      "discountCents" INTEGER NOT NULL DEFAULT 0,
      "totalCents" INTEGER NOT NULL DEFAULT 0,
      "replacementValueCents" INTEGER NOT NULL DEFAULT 0,
      "lateFeeDailyCents" INTEGER NOT NULL DEFAULT 0,
      "sortOrder" INTEGER NOT NULL DEFAULT 0,
      CONSTRAINT "RentalOrderItem_rentalOrderId_fkey" FOREIGN KEY ("rentalOrderId") REFERENCES "RentalOrder" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT "RentalOrderItem_rentalModelId_fkey" FOREIGN KEY ("rentalModelId") REFERENCES "RentalModel" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "RentalOrderItem_kitId_fkey" FOREIGN KEY ("kitId") REFERENCES "Kit" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "RentalOrderItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "RentalOrderItem_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "DecorationService" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "RentalOrderItem_rentalOrderId_sortOrder_idx" ON "RentalOrderItem"("rentalOrderId", "sortOrder");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "RentalUnitAllocation" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "rentalOrderId" TEXT NOT NULL,
      "rentalOrderItemId" TEXT,
      "rentalUnitId" TEXT NOT NULL,
      "rentalModelId" TEXT NOT NULL,
      "unitAssetCode" TEXT NOT NULL,
      "status" TEXT NOT NULL DEFAULT 'RESERVED',
      "checkoutCheckedAt" DATETIME,
      "checkoutByName" TEXT,
      "checkoutCondition" TEXT,
      "checkoutNotes" TEXT,
      "checkoutPhotoDataUrl" TEXT,
      "returnCheckedAt" DATETIME,
      "returnByName" TEXT,
      "returnCondition" TEXT,
      "returnNotes" TEXT,
      "returnPhotoDataUrl" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      CONSTRAINT "RentalUnitAllocation_rentalOrderId_fkey" FOREIGN KEY ("rentalOrderId") REFERENCES "RentalOrder" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT "RentalUnitAllocation_rentalUnitId_fkey" FOREIGN KEY ("rentalUnitId") REFERENCES "RentalUnit" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT "RentalUnitAllocation_rentalModelId_fkey" FOREIGN KEY ("rentalModelId") REFERENCES "RentalModel" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "RentalUnitAllocation_rentalOrderId_idx" ON "RentalUnitAllocation"("rentalOrderId");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "RentalUnitAllocation_rentalUnitId_status_idx" ON "RentalUnitAllocation"("rentalUnitId", "status");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "RentalUnitAllocation_rentalModelId_status_idx" ON "RentalUnitAllocation"("rentalModelId", "status");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "RentalOrderEvent" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "rentalOrderId" TEXT NOT NULL,
      "fromStatus" TEXT,
      "toStatus" TEXT NOT NULL,
      "actionLabel" TEXT NOT NULL,
      "notes" TEXT,
      "actorUserId" TEXT,
      "actorName" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "RentalOrderEvent_rentalOrderId_fkey" FOREIGN KEY ("rentalOrderId") REFERENCES "RentalOrder" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "RentalOrderEvent_rentalOrderId_createdAt_idx" ON "RentalOrderEvent"("rentalOrderId", "createdAt");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "RentalCharge" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "rentalOrderId" TEXT NOT NULL,
      "rentalUnitId" TEXT,
      "chargeType" TEXT NOT NULL,
      "description" TEXT NOT NULL,
      "amountCents" INTEGER NOT NULL,
      "deductedFromDepositCents" INTEGER NOT NULL DEFAULT 0,
      "receivableBalanceCents" INTEGER NOT NULL DEFAULT 0,
      "status" TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
      "approvedByUserId" TEXT,
      "approvedByName" TEXT,
      "approvedAt" DATETIME,
      "financeEntryId" TEXT,
      "notes" TEXT,
      "createdByUserId" TEXT,
      "createdByName" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "RentalCharge_rentalOrderId_fkey" FOREIGN KEY ("rentalOrderId") REFERENCES "RentalOrder" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT "RentalCharge_rentalUnitId_fkey" FOREIGN KEY ("rentalUnitId") REFERENCES "RentalUnit" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "RentalCharge_financeEntryId_fkey" FOREIGN KEY ("financeEntryId") REFERENCES "FinanceEntry" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "RentalCharge_rentalOrderId_status_idx" ON "RentalCharge"("rentalOrderId", "status");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "RentalCharge_status_createdAt_idx" ON "RentalCharge"("status", "createdAt");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "RentalMaintenanceOrder" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "code" TEXT NOT NULL UNIQUE,
      "rentalUnitId" TEXT NOT NULL,
      "serviceKind" TEXT NOT NULL DEFAULT 'MAINTENANCE',
      "status" TEXT NOT NULL DEFAULT 'OPEN',
      "priority" TEXT NOT NULL DEFAULT 'NORMAL',
      "description" TEXT NOT NULL,
      "startDate" TEXT NOT NULL,
      "expectedEndDate" TEXT,
      "completedAt" DATETIME,
      "costCents" INTEGER NOT NULL DEFAULT 0,
      "providerName" TEXT,
      "notes" TEXT,
      "financeEntryId" TEXT,
      "rentalOrderId" TEXT,
      "createdByUserId" TEXT,
      "createdByName" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      CONSTRAINT "RentalMaintenanceOrder_rentalUnitId_fkey" FOREIGN KEY ("rentalUnitId") REFERENCES "RentalUnit" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT "RentalMaintenanceOrder_financeEntryId_fkey" FOREIGN KEY ("financeEntryId") REFERENCES "FinanceEntry" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "RentalMaintenanceOrder_rentalOrderId_fkey" FOREIGN KEY ("rentalOrderId") REFERENCES "RentalOrder" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "RentalMaintenanceOrder_rentalUnitId_status_idx" ON "RentalMaintenanceOrder"("rentalUnitId", "status");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "RentalMaintenanceOrder_status_startDate_idx" ON "RentalMaintenanceOrder"("status", "startDate");`,
  );

  // Etapa 10: Contratos, Modelos, Cláusulas, Versões e Aditivos
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "ContractClause" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "code" TEXT NOT NULL UNIQUE,
      "title" TEXT NOT NULL,
      "category" TEXT NOT NULL DEFAULT 'GENERAL',
      "body" TEXT NOT NULL,
      "sortOrder" INTEGER NOT NULL DEFAULT 0,
      "active" INTEGER NOT NULL DEFAULT 1,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "ContractClause_category_active_idx" ON "ContractClause"("category", "active");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "ContractTemplate" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "code" TEXT NOT NULL UNIQUE,
      "name" TEXT NOT NULL,
      "contractType" TEXT NOT NULL DEFAULT 'RENTAL',
      "description" TEXT,
      "body" TEXT NOT NULL,
      "isDefault" INTEGER NOT NULL DEFAULT 0,
      "active" INTEGER NOT NULL DEFAULT 1,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "ContractTemplate_contractType_active_idx" ON "ContractTemplate"("contractType", "active");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "Contract" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "code" TEXT NOT NULL UNIQUE,
      "contractType" TEXT NOT NULL DEFAULT 'RENTAL',
      "originType" TEXT NOT NULL DEFAULT 'DIRECT',
      "status" TEXT NOT NULL DEFAULT 'DRAFT',
      "versionNumber" INTEGER NOT NULL DEFAULT 1,
      "templateId" TEXT,
      "customerId" TEXT NOT NULL,
      "quoteId" TEXT,
      "rentalOrderId" TEXT,
      "financeEntryId" TEXT,
      "customOrderId" TEXT,
      "customerName" TEXT NOT NULL,
      "customerDocument" TEXT,
      "customerPhone" TEXT,
      "customerEmail" TEXT,
      "customerAddress" TEXT,
      "sellerEmployeeId" TEXT,
      "sellerName" TEXT,
      "eventDate" TEXT,
      "pickupDate" TEXT,
      "pickupTime" TEXT DEFAULT '09:00',
      "returnDate" TEXT,
      "returnTime" TEXT DEFAULT '18:00',
      "deliveryMode" TEXT NOT NULL DEFAULT 'PICKUP_STORE',
      "deliveryAddress" TEXT,
      "eventTheme" TEXT,
      "itemsJson" TEXT NOT NULL DEFAULT '[]',
      "checklistJson" TEXT NOT NULL DEFAULT '[]',
      "subtotalCents" INTEGER NOT NULL DEFAULT 0,
      "discountCents" INTEGER NOT NULL DEFAULT 0,
      "serviceFeeCents" INTEGER NOT NULL DEFAULT 0,
      "totalCents" INTEGER NOT NULL DEFAULT 0,
      "depositCents" INTEGER NOT NULL DEFAULT 0,
      "signalCents" INTEGER NOT NULL DEFAULT 0,
      "paymentMethod" TEXT NOT NULL DEFAULT 'PIX',
      "installmentCount" INTEGER NOT NULL DEFAULT 1,
      "firstDueDate" TEXT,
      "paymentSummary" TEXT,
      "lateFeeRuleText" TEXT,
      "renderedBody" TEXT NOT NULL,
      "contentHashSha256" TEXT,
      "sentAt" DATETIME,
      "sentChannel" TEXT,
      "signTokenHash" TEXT UNIQUE,
      "signCodeHash" TEXT,
      "signTokenExpiresAt" DATETIME,
      "signAttempts" INTEGER NOT NULL DEFAULT 0,
      "signatureMethod" TEXT,
      "signedAt" DATETIME,
      "signedIp" TEXT,
      "signedUserAgent" TEXT,
      "signerName" TEXT,
      "signerDocument" TEXT,
      "signatureImageDataUrl" TEXT,
      "physicalAttachmentId" TEXT,
      "physicalAttachmentName" TEXT,
      "signedDocumentHash" TEXT,
      "activatedAt" DATETIME,
      "completedAt" DATETIME,
      "cancelledAt" DATETIME,
      "cancellationReason" TEXT,
      "cancellationFeeCents" INTEGER NOT NULL DEFAULT 0,
      "distratoNotes" TEXT,
      "createdByUserId" TEXT,
      "createdByName" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      CONSTRAINT "Contract_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "ContractTemplate" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "Contract_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
      CONSTRAINT "Contract_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "RentalQuote" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "Contract_rentalOrderId_fkey" FOREIGN KEY ("rentalOrderId") REFERENCES "RentalOrder" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "Contract_financeEntryId_fkey" FOREIGN KEY ("financeEntryId") REFERENCES "FinanceEntry" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "Contract_status_createdAt_idx" ON "Contract"("status", "createdAt");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "Contract_customerId_createdAt_idx" ON "Contract"("customerId", "createdAt");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "Contract_quoteId_idx" ON "Contract"("quoteId");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "Contract_rentalOrderId_idx" ON "Contract"("rentalOrderId");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "Contract_returnDate_status_idx" ON "Contract"("returnDate", "status");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "ContractVersion" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "contractId" TEXT NOT NULL,
      "versionNumber" INTEGER NOT NULL,
      "changeType" TEXT NOT NULL,
      "reason" TEXT,
      "renderedBody" TEXT NOT NULL,
      "itemsJson" TEXT NOT NULL DEFAULT '[]',
      "totalCents" INTEGER NOT NULL DEFAULT 0,
      "depositCents" INTEGER NOT NULL DEFAULT 0,
      "contentHashSha256" TEXT NOT NULL,
      "actorUserId" TEXT,
      "actorName" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "ContractVersion_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE UNIQUE INDEX IF NOT EXISTS "ContractVersion_contractId_versionNumber_key" ON "ContractVersion"("contractId", "versionNumber");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "ContractVersion_contractId_createdAt_idx" ON "ContractVersion"("contractId", "createdAt");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "ContractAddendum" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "contractId" TEXT NOT NULL,
      "code" TEXT NOT NULL UNIQUE,
      "addendumNumber" INTEGER NOT NULL,
      "title" TEXT NOT NULL,
      "reason" TEXT NOT NULL,
      "previousTotalCents" INTEGER NOT NULL DEFAULT 0,
      "newTotalCents" INTEGER NOT NULL DEFAULT 0,
      "previousDepositCents" INTEGER NOT NULL DEFAULT 0,
      "newDepositCents" INTEGER NOT NULL DEFAULT 0,
      "previousPickupDate" TEXT,
      "newPickupDate" TEXT,
      "previousReturnDate" TEXT,
      "newReturnDate" TEXT,
      "deltaItemsJson" TEXT NOT NULL DEFAULT '[]',
      "financeAdjusted" INTEGER NOT NULL DEFAULT 0,
      "actorUserId" TEXT,
      "actorName" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "ContractAddendum_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "ContractAddendum_contractId_addendumNumber_idx" ON "ContractAddendum"("contractId", "addendumNumber");`,
  );

  // Migração idempotente ETAPA 11: saldo de vale-troca / crédito em loja do cliente + tabelas PDV
  const customerCols = (await prisma.$queryRawUnsafe(`PRAGMA table_info("Customer");`)) as Array<{
    name?: string;
  }>;
  const customerColSet = new Set(customerCols.map((c) => c.name));
  if (!customerColSet.has('creditBalanceCents')) {
    await prisma.$executeRawUnsafe(
      `ALTER TABLE "Customer" ADD COLUMN "creditBalanceCents" INTEGER NOT NULL DEFAULT 0;`,
    );
  }

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "PosCashSession" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "code" TEXT NOT NULL UNIQUE,
      "registerName" TEXT NOT NULL DEFAULT 'Caixa Balcão 01',
      "accountId" TEXT NOT NULL,
      "operatorUserId" TEXT NOT NULL,
      "operatorName" TEXT NOT NULL,
      "status" TEXT NOT NULL DEFAULT 'OPEN',
      "openingFloatCents" INTEGER NOT NULL DEFAULT 0,
      "expectedCashCents" INTEGER NOT NULL DEFAULT 0,
      "countedCashCents" INTEGER NOT NULL DEFAULT 0,
      "expectedBreakdownJson" TEXT,
      "countedBreakdownJson" TEXT,
      "differenceCents" INTEGER NOT NULL DEFAULT 0,
      "openingNotes" TEXT,
      "closingNotes" TEXT,
      "closedByUserId" TEXT,
      "closedByName" TEXT,
      "openedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "closedAt" DATETIME,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      CONSTRAINT "PosCashSession_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "FinanceAccount" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "PosCashSession_status_openedAt_idx" ON "PosCashSession"("status", "openedAt");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "PosCashSession_accountId_status_idx" ON "PosCashSession"("accountId", "status");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "PosSale" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "code" TEXT NOT NULL UNIQUE,
      "clientRequestId" TEXT,
      "status" TEXT NOT NULL DEFAULT 'COMPLETED',
      "kind" TEXT NOT NULL DEFAULT 'SALE',
      "sessionId" TEXT,
      "customerId" TEXT,
      "customerName" TEXT NOT NULL DEFAULT 'Consumidor Balcão',
      "customerDocument" TEXT,
      "customerPhone" TEXT,
      "sellerEmployeeId" TEXT,
      "sellerName" TEXT,
      "quoteId" TEXT,
      "rentalOrderId" TEXT,
      "contractId" TEXT,
      "financeEntryId" TEXT,
      "subtotalCents" INTEGER NOT NULL DEFAULT 0,
      "discountCents" INTEGER NOT NULL DEFAULT 0,
      "totalCents" INTEGER NOT NULL DEFAULT 0,
      "paidCents" INTEGER NOT NULL DEFAULT 0,
      "changeCents" INTEGER NOT NULL DEFAULT 0,
      "creditUsedCents" INTEGER NOT NULL DEFAULT 0,
      "crediarioCents" INTEGER NOT NULL DEFAULT 0,
      "depositCents" INTEGER NOT NULL DEFAULT 0,
      "discountApprovedBy" TEXT,
      "cancelledBy" TEXT,
      "cancelReason" TEXT,
      "cancelledAt" DATETIME,
      "notes" TEXT,
      "operatorUserId" TEXT,
      "operatorName" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      CONSTRAINT "PosSale_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "PosCashSession" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "PosSale_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "PosSale_sellerEmployeeId_fkey" FOREIGN KEY ("sellerEmployeeId") REFERENCES "Employee" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "PosSale_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "RentalQuote" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "PosSale_rentalOrderId_fkey" FOREIGN KEY ("rentalOrderId") REFERENCES "RentalOrder" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "PosSale_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "PosSale_financeEntryId_fkey" FOREIGN KEY ("financeEntryId") REFERENCES "FinanceEntry" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE UNIQUE INDEX IF NOT EXISTS "PosSale_clientRequestId_key" ON "PosSale"("clientRequestId");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "PosSale_sessionId_createdAt_idx" ON "PosSale"("sessionId", "createdAt");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "PosSale_customerId_createdAt_idx" ON "PosSale"("customerId", "createdAt");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "PosSale_status_createdAt_idx" ON "PosSale"("status", "createdAt");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "PosCashMovement" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "sessionId" TEXT NOT NULL,
      "movementType" TEXT NOT NULL,
      "paymentMethod" TEXT NOT NULL DEFAULT 'DINHEIRO',
      "amountCents" INTEGER NOT NULL DEFAULT 0,
      "description" TEXT NOT NULL,
      "financeAccountId" TEXT NOT NULL,
      "saleId" TEXT,
      "actorUserId" TEXT,
      "actorName" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "PosCashMovement_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "PosCashSession" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT "PosCashMovement_financeAccountId_fkey" FOREIGN KEY ("financeAccountId") REFERENCES "FinanceAccount" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
      CONSTRAINT "PosCashMovement_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "PosSale" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "PosCashMovement_sessionId_createdAt_idx" ON "PosCashMovement"("sessionId", "createdAt");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "PosCashMovement_saleId_idx" ON "PosCashMovement"("saleId");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "PosSaleItem" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "saleId" TEXT NOT NULL,
      "itemType" TEXT NOT NULL,
      "productId" TEXT,
      "productVariantId" TEXT,
      "rentalModelId" TEXT,
      "kitId" TEXT,
      "serviceId" TEXT,
      "code" TEXT NOT NULL,
      "name" TEXT NOT NULL,
      "variantLabel" TEXT,
      "quantity" INTEGER NOT NULL DEFAULT 1,
      "days" INTEGER NOT NULL DEFAULT 1,
      "unitPriceCents" INTEGER NOT NULL DEFAULT 0,
      "discountCents" INTEGER NOT NULL DEFAULT 0,
      "totalCents" INTEGER NOT NULL DEFAULT 0,
      "returnedQty" INTEGER NOT NULL DEFAULT 0,
      "isRental" BOOLEAN NOT NULL DEFAULT false,
      "photoDataUrl" TEXT,
      "sortOrder" INTEGER NOT NULL DEFAULT 0,
      CONSTRAINT "PosSaleItem_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "PosSale" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "PosSaleItem_saleId_sortOrder_idx" ON "PosSaleItem"("saleId", "sortOrder");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "PosSaleItem_productId_idx" ON "PosSaleItem"("productId");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "PosSalePayment" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "saleId" TEXT NOT NULL,
      "paymentMethod" TEXT NOT NULL,
      "providerCode" TEXT NOT NULL DEFAULT 'MANUAL',
      "amountCents" INTEGER NOT NULL DEFAULT 0,
      "netAmountCents" INTEGER NOT NULL DEFAULT 0,
      "feeCents" INTEGER NOT NULL DEFAULT 0,
      "installments" INTEGER NOT NULL DEFAULT 1,
      "changeCents" INTEGER NOT NULL DEFAULT 0,
      "externalRef" TEXT,
      "status" TEXT NOT NULL DEFAULT 'APPROVED',
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "PosSalePayment_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "PosSale" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "PosSalePayment_saleId_idx" ON "PosSalePayment"("saleId");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "PosSalePayment_paymentMethod_idx" ON "PosSalePayment"("paymentMethod");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "PosSuspendedCart" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "label" TEXT NOT NULL,
      "operatorUserId" TEXT,
      "operatorName" TEXT,
      "customerId" TEXT,
      "customerName" TEXT,
      "isRentalMode" BOOLEAN NOT NULL DEFAULT false,
      "pickupDate" TEXT,
      "pickupTime" TEXT,
      "returnDate" TEXT,
      "returnTime" TEXT,
      "globalDiscountCents" INTEGER NOT NULL DEFAULT 0,
      "cartJson" TEXT NOT NULL DEFAULT '[]',
      "notes" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      CONSTRAINT "PosSuspendedCart_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "PosSuspendedCart_createdAt_idx" ON "PosSuspendedCart"("createdAt");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "PosSaleReturn" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "code" TEXT NOT NULL UNIQUE,
      "originalSaleId" TEXT NOT NULL,
      "sessionId" TEXT,
      "customerId" TEXT,
      "reason" TEXT NOT NULL,
      "refundMode" TEXT NOT NULL DEFAULT 'STORE_CREDIT',
      "totalRefundCents" INTEGER NOT NULL DEFAULT 0,
      "itemsJson" TEXT NOT NULL DEFAULT '[]',
      "actorUserId" TEXT,
      "actorName" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "PosSaleReturn_originalSaleId_fkey" FOREIGN KEY ("originalSaleId") REFERENCES "PosSale" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT "PosSaleReturn_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "PosCashSession" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "PosSaleReturn_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "PosSaleReturn_originalSaleId_createdAt_idx" ON "PosSaleReturn"("originalSaleId", "createdAt");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "PosSaleReturn_customerId_createdAt_idx" ON "PosSaleReturn"("customerId", "createdAt");`,
  );

  // Migração idempotente ETAPA 12: Encomendas e produção sob medida
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "CustomOrder" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "code" TEXT NOT NULL UNIQUE,
      "orderType" TEXT NOT NULL DEFAULT 'BALLOON_ARCH',
      "stage" TEXT NOT NULL DEFAULT 'RECEIVED',
      "customerId" TEXT NOT NULL,
      "customerName" TEXT NOT NULL,
      "customerPhone" TEXT,
      "assignedEmployeeId" TEXT,
      "assignedName" TEXT,
      "sellerEmployeeId" TEXT,
      "sellerName" TEXT,
      "title" TEXT NOT NULL,
      "description" TEXT NOT NULL,
      "colorsPalette" TEXT,
      "theme" TEXT,
      "dimensionsText" TEXT,
      "deliveryMode" TEXT NOT NULL DEFAULT 'PICKUP_STORE',
      "deliveryAddress" TEXT,
      "dueDate" TEXT NOT NULL,
      "dueTime" TEXT NOT NULL DEFAULT '14:00',
      "startedAt" DATETIME,
      "readyAt" DATETIME,
      "deliveredAt" DATETIME,
      "closedAt" DATETIME,
      "cancelledAt" DATETIME,
      "cancellationReason" TEXT,
      "deliveredToName" TEXT,
      "deliveryNotes" TEXT,
      "subtotalCents" INTEGER NOT NULL DEFAULT 0,
      "discountCents" INTEGER NOT NULL DEFAULT 0,
      "extraFeeCents" INTEGER NOT NULL DEFAULT 0,
      "totalCents" INTEGER NOT NULL DEFAULT 0,
      "signalPaidCents" INTEGER NOT NULL DEFAULT 0,
      "remainingCents" INTEGER NOT NULL DEFAULT 0,
      "paymentMethod" TEXT NOT NULL DEFAULT 'PIX',
      "accountId" TEXT,
      "installmentCount" INTEGER NOT NULL DEFAULT 1,
      "materialCostCents" INTEGER NOT NULL DEFAULT 0,
      "extraCostCents" INTEGER NOT NULL DEFAULT 0,
      "totalCostCents" INTEGER NOT NULL DEFAULT 0,
      "profitCents" INTEGER NOT NULL DEFAULT 0,
      "marginBps" INTEGER NOT NULL DEFAULT 0,
      "financeEntryId" TEXT,
      "contractId" TEXT,
      "posSaleId" TEXT,
      "notes" TEXT,
      "createdByUserId" TEXT,
      "createdByName" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      CONSTRAINT "CustomOrder_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
      CONSTRAINT "CustomOrder_assignedEmployeeId_fkey" FOREIGN KEY ("assignedEmployeeId") REFERENCES "Employee" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "CustomOrder_sellerEmployeeId_fkey" FOREIGN KEY ("sellerEmployeeId") REFERENCES "Employee" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "CustomOrder_financeEntryId_fkey" FOREIGN KEY ("financeEntryId") REFERENCES "FinanceEntry" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "CustomOrder_stage_dueDate_idx" ON "CustomOrder"("stage", "dueDate");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "CustomOrder_customerId_createdAt_idx" ON "CustomOrder"("customerId", "createdAt");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "CustomOrder_orderType_stage_idx" ON "CustomOrder"("orderType", "stage");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "CustomOrder_dueDate_idx" ON "CustomOrder"("dueDate");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "CustomOrderMaterial" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "customOrderId" TEXT NOT NULL,
      "consumableId" TEXT NOT NULL,
      "lotId" TEXT,
      "sku" TEXT NOT NULL,
      "name" TEXT NOT NULL,
      "usageUnit" TEXT NOT NULL,
      "quantityUsed" INTEGER NOT NULL,
      "unitCostCents" INTEGER NOT NULL DEFAULT 0,
      "totalCostCents" INTEGER NOT NULL DEFAULT 0,
      "notes" TEXT,
      "reversedAt" DATETIME,
      "reversedByName" TEXT,
      "actorUserId" TEXT,
      "actorName" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "CustomOrderMaterial_customOrderId_fkey" FOREIGN KEY ("customOrderId") REFERENCES "CustomOrder" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT "CustomOrderMaterial_consumableId_fkey" FOREIGN KEY ("consumableId") REFERENCES "ConsumableItem" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
      CONSTRAINT "CustomOrderMaterial_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "InventoryLot" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "CustomOrderMaterial_customOrderId_createdAt_idx" ON "CustomOrderMaterial"("customOrderId", "createdAt");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "CustomOrderMaterial_consumableId_idx" ON "CustomOrderMaterial"("consumableId");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "CustomOrderEvent" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "customOrderId" TEXT NOT NULL,
      "fromStage" TEXT,
      "toStage" TEXT NOT NULL,
      "actionLabel" TEXT NOT NULL,
      "notes" TEXT,
      "actorUserId" TEXT,
      "actorName" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "CustomOrderEvent_customOrderId_fkey" FOREIGN KEY ("customOrderId") REFERENCES "CustomOrder" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "CustomOrderEvent_customOrderId_createdAt_idx" ON "CustomOrderEvent"("customOrderId", "createdAt");`,
  );

  const posSaleCols = (await prisma.$queryRawUnsafe(`PRAGMA table_info("PosSale");`)) as Array<{
    name?: string;
  }>;
  const posSaleColSet = new Set(posSaleCols.map((c) => c.name));
  if (!posSaleColSet.has('customOrderId')) {
    await prisma.$executeRawUnsafe(`ALTER TABLE "PosSale" ADD COLUMN "customOrderId" TEXT;`);
  }
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "PosSale_customOrderId_idx" ON "PosSale"("customOrderId");`,
  );
  const contractCols = (await prisma.$queryRawUnsafe(`PRAGMA table_info("Contract");`)) as Array<{
    name?: string;
  }>;
  const contractColSet = new Set(contractCols.map((c) => c.name));
  if (!contractColSet.has('customOrderId')) {
    await prisma.$executeRawUnsafe(`ALTER TABLE "Contract" ADD COLUMN "customOrderId" TEXT;`);
  }
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "Contract_customOrderId_idx" ON "Contract"("customOrderId");`,
  );

  // Migração idempotente ETAPA 13: Pix, Maquininhas (SumUp e outras) e Documentos Fiscais
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "PaymentTerminal" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "name" TEXT NOT NULL,
      "provider" TEXT NOT NULL DEFAULT 'MANUAL',
      "serialNumber" TEXT,
      "identifierCode" TEXT,
      "destinationAccountId" TEXT,
      "debitFeeBps" INTEGER NOT NULL DEFAULT 190,
      "credit1xFeeBps" INTEGER NOT NULL DEFAULT 460,
      "creditInstallmentFeesJson" TEXT NOT NULL DEFAULT '{}',
      "anticipationFeeBps" INTEGER NOT NULL DEFAULT 0,
      "settlementDaysDebit" INTEGER NOT NULL DEFAULT 1,
      "settlementDaysCredit" INTEGER NOT NULL DEFAULT 1,
      "passFeeToCustomer" BOOLEAN NOT NULL DEFAULT false,
      "apiKeyEncrypted" TEXT,
      "apiKeyLast4" TEXT,
      "notes" TEXT,
      "isDefault" BOOLEAN NOT NULL DEFAULT false,
      "active" BOOLEAN NOT NULL DEFAULT true,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      CONSTRAINT "PaymentTerminal_destinationAccountId_fkey" FOREIGN KEY ("destinationAccountId") REFERENCES "FinanceAccount" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "PaymentTerminal_active_isDefault_idx" ON "PaymentTerminal"("active", "isDefault");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "PaymentTerminal_provider_idx" ON "PaymentTerminal"("provider");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "PixCharge" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "code" TEXT NOT NULL UNIQUE,
      "txId" TEXT NOT NULL UNIQUE,
      "status" TEXT NOT NULL DEFAULT 'PENDING',
      "amountCents" INTEGER NOT NULL DEFAULT 0,
      "description" TEXT NOT NULL,
      "pixKeyType" TEXT NOT NULL,
      "pixKey" TEXT NOT NULL,
      "merchantName" TEXT NOT NULL,
      "merchantCity" TEXT NOT NULL,
      "brCodePayload" TEXT NOT NULL,
      "terminalId" TEXT,
      "accountId" TEXT,
      "customerId" TEXT,
      "customerName" TEXT,
      "customerDocument" TEXT,
      "posSaleId" TEXT,
      "financeEntryId" TEXT,
      "expiresAt" DATETIME,
      "paidAt" DATETIME,
      "cancelledAt" DATETIME,
      "cancellationReason" TEXT,
      "confirmedByUserId" TEXT,
      "confirmedByName" TEXT,
      "createdByUserId" TEXT,
      "createdByName" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      CONSTRAINT "PixCharge_terminalId_fkey" FOREIGN KEY ("terminalId") REFERENCES "PaymentTerminal" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "PixCharge_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "FinanceAccount" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "PixCharge_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "PixCharge_posSaleId_fkey" FOREIGN KEY ("posSaleId") REFERENCES "PosSale" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "PixCharge_financeEntryId_fkey" FOREIGN KEY ("financeEntryId") REFERENCES "FinanceEntry" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "PixCharge_status_createdAt_idx" ON "PixCharge"("status", "createdAt");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "PixCharge_customerId_idx" ON "PixCharge"("customerId");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "PixCharge_posSaleId_idx" ON "PixCharge"("posSaleId");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "CardTransactionFeeLog" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "terminalId" TEXT,
      "terminalName" TEXT NOT NULL,
      "provider" TEXT NOT NULL DEFAULT 'MANUAL',
      "posSaleId" TEXT,
      "posSalePaymentId" TEXT,
      "financeEntryId" TEXT,
      "cardKind" TEXT NOT NULL,
      "cardBrand" TEXT,
      "installments" INTEGER NOT NULL DEFAULT 1,
      "authorizationCode" TEXT,
      "grossAmountCents" INTEGER NOT NULL DEFAULT 0,
      "appliedFeeBps" INTEGER NOT NULL DEFAULT 0,
      "feeCents" INTEGER NOT NULL DEFAULT 0,
      "netAmountCents" INTEGER NOT NULL DEFAULT 0,
      "transactionDate" TEXT NOT NULL,
      "expectedSettlementDate" TEXT NOT NULL,
      "reconciliationStatus" TEXT NOT NULL DEFAULT 'PENDING',
      "reconciledAt" DATETIME,
      "reconciledByName" TEXT,
      "expenseFinanceEntryId" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "CardTransactionFeeLog_terminalId_fkey" FOREIGN KEY ("terminalId") REFERENCES "PaymentTerminal" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "CardTransactionFeeLog_posSaleId_fkey" FOREIGN KEY ("posSaleId") REFERENCES "PosSale" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "CardTransactionFeeLog_posSalePaymentId_fkey" FOREIGN KEY ("posSalePaymentId") REFERENCES "PosSalePayment" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "CardTransactionFeeLog_financeEntryId_fkey" FOREIGN KEY ("financeEntryId") REFERENCES "FinanceEntry" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "CardTransactionFeeLog_expenseFinanceEntryId_fkey" FOREIGN KEY ("expenseFinanceEntryId") REFERENCES "FinanceEntry" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "CardTransactionFeeLog_reconciliationStatus_expectedSettlementDate_idx" ON "CardTransactionFeeLog"("reconciliationStatus", "expectedSettlementDate");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "CardTransactionFeeLog_terminalId_transactionDate_idx" ON "CardTransactionFeeLog"("terminalId", "transactionDate");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "CardTransactionFeeLog_posSaleId_idx" ON "CardTransactionFeeLog"("posSaleId");`,
  );

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "FiscalConfig" (
      "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'zinc-fiscal-unica',
      "environment" TEXT NOT NULL DEFAULT 'HOMOLOGATION',
      "defaultModel" TEXT NOT NULL DEFAULT 'NFCE',
      "nfceSeries" INTEGER NOT NULL DEFAULT 1,
      "nfceNextNumber" INTEGER NOT NULL DEFAULT 1,
      "nfeSeries" INTEGER NOT NULL DEFAULT 1,
      "nfeNextNumber" INTEGER NOT NULL DEFAULT 1,
      "nfseSeries" INTEGER NOT NULL DEFAULT 1,
      "nfseNextNumber" INTEGER NOT NULL DEFAULT 1,
      "cscId" TEXT,
      "cscTokenEncrypted" TEXT,
      "cscTokenLast4" TEXT,
      "certificateSubject" TEXT,
      "certificateExpiresAt" TEXT,
      "certificateStatus" TEXT NOT NULL DEFAULT 'NOT_CONFIGURED',
      "defaultCfopSale" TEXT NOT NULL DEFAULT '5102',
      "defaultNcm" TEXT NOT NULL DEFAULT '95059000',
      "defaultCsosn" TEXT NOT NULL DEFAULT '102',
      "defaultServiceCode" TEXT NOT NULL DEFAULT '1401',
      "natureOfOperation" TEXT NOT NULL DEFAULT 'VENDA DE MERCADORIA',
      "autoOfferOnPos" BOOLEAN NOT NULL DEFAULT true,
      "updatedByUserId" TEXT,
      "updatedByName" TEXT,
      "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "FiscalDocument" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "code" TEXT NOT NULL UNIQUE,
      "model" TEXT NOT NULL DEFAULT 'NFCE',
      "environment" TEXT NOT NULL DEFAULT 'HOMOLOGATION',
      "status" TEXT NOT NULL DEFAULT 'ISSUED_OFFLINE',
      "series" INTEGER NOT NULL DEFAULT 1,
      "documentNumber" INTEGER NOT NULL DEFAULT 1,
      "accessKey" TEXT NOT NULL UNIQUE,
      "protocolNumber" TEXT,
      "natureOfOperation" TEXT NOT NULL DEFAULT 'VENDA DE MERCADORIA',
      "posSaleId" TEXT,
      "customerId" TEXT,
      "customerName" TEXT,
      "customerDocument" TEXT,
      "itemsJson" TEXT NOT NULL DEFAULT '[]',
      "subtotalCents" INTEGER NOT NULL DEFAULT 0,
      "discountCents" INTEGER NOT NULL DEFAULT 0,
      "totalCents" INTEGER NOT NULL DEFAULT 0,
      "estimatedFederalTaxCents" INTEGER NOT NULL DEFAULT 0,
      "estimatedStateTaxCents" INTEGER NOT NULL DEFAULT 0,
      "estimatedMunicipalTaxCents" INTEGER NOT NULL DEFAULT 0,
      "estimatedTotalTaxCents" INTEGER NOT NULL DEFAULT 0,
      "paymentSummaryLabel" TEXT NOT NULL DEFAULT 'DINHEIRO',
      "xmlContent" TEXT NOT NULL,
      "qrConsultUrl" TEXT NOT NULL,
      "issuedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "cancelledAt" DATETIME,
      "cancellationReason" TEXT,
      "cancelledByUserId" TEXT,
      "cancelledByName" TEXT,
      "createdByUserId" TEXT,
      "createdByName" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      CONSTRAINT "FiscalDocument_posSaleId_fkey" FOREIGN KEY ("posSaleId") REFERENCES "PosSale" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "FiscalDocument_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "FiscalDocument_model_status_issuedAt_idx" ON "FiscalDocument"("model", "status", "issuedAt");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "FiscalDocument_posSaleId_idx" ON "FiscalDocument"("posSaleId");`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "FiscalDocument_customerId_idx" ON "FiscalDocument"("customerId");`,
  );

  const posPayCols = (await prisma.$queryRawUnsafe(`PRAGMA table_info("PosSalePayment");`)) as Array<{
    name?: string;
  }>;
  const posPayColSet = new Set(posPayCols.map((c) => c.name));
  if (!posPayColSet.has('terminalId')) {
    await prisma.$executeRawUnsafe(`ALTER TABLE "PosSalePayment" ADD COLUMN "terminalId" TEXT;`);
  }
  if (!posPayColSet.has('terminalName')) {
    await prisma.$executeRawUnsafe(`ALTER TABLE "PosSalePayment" ADD COLUMN "terminalName" TEXT;`);
  }
  if (!posPayColSet.has('cardBrand')) {
    await prisma.$executeRawUnsafe(`ALTER TABLE "PosSalePayment" ADD COLUMN "cardBrand" TEXT;`);
  }
  if (!posPayColSet.has('authorizationCode')) {
    await prisma.$executeRawUnsafe(`ALTER TABLE "PosSalePayment" ADD COLUMN "authorizationCode" TEXT;`);
  }
  if (!posPayColSet.has('pixChargeId')) {
    await prisma.$executeRawUnsafe(`ALTER TABLE "PosSalePayment" ADD COLUMN "pixChargeId" TEXT;`);
  }
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "PosSalePayment_terminalId_idx" ON "PosSalePayment"("terminalId");`,
  );
}

export async function initializeDatabase(
  customDataDir?: string,
  options?: InitializeDatabaseOptions,
): Promise<DatabaseContext> {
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

  try {
    // Ativar modo WAL e chaves estrangeiras no SQLite
    const walRows = (await prisma.$queryRawUnsafe(
      'PRAGMA journal_mode = WAL;',
    )) as Array<{journal_mode?: string}>;
    await prisma.$executeRawUnsafe('PRAGMA synchronous = NORMAL;');
    await prisma.$executeRawUnsafe('PRAGMA foreign_keys = ON;');

    const preExistingTables = (await prisma.$queryRawUnsafe(
      `SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name != '_ZincSchemaMigration';`,
    )) as Array<{name: string}>;

    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "_ZincSchemaMigration" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "appliedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);

    const appliedRows = (await prisma.$queryRawUnsafe(
      `SELECT "id" FROM "_ZincSchemaMigration";`,
    )) as Array<{id: string}>;
    const appliedSet = new Set(appliedRows.map((r) => r.id));

    const allMigrations: ReadonlyArray<DbMigration> = [
      ...DB_MIGRATIONS,
      ...(options?.extraMigrations ?? []),
    ];
    const pendingMigrations = allMigrations.filter((m) => !appliedSet.has(m.id));

    if (preExistingTables.length > 0 && pendingMigrations.length > 0) {
      await prisma.$queryRawUnsafe('PRAGMA wal_checkpoint(PASSIVE);').catch(() => undefined);
      const targetVersion = pendingMigrations[pendingMigrations.length - 1]!.id;
      backupDatabaseBeforeMigration(paths, targetVersion);
    }

    for (const migration of pendingMigrations) {
      try {
        await prisma.$transaction(
          async (tx) => {
            await migration.up(tx);
            await tx.$executeRawUnsafe(
              `INSERT INTO "_ZincSchemaMigration" ("id", "appliedAt") VALUES (?, CURRENT_TIMESTAMP);`,
              migration.id,
            );
          },
          {maxWait: 10000, timeout: 30000},
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(`[db-migration] Falha ao aplicar migração "${migration.id}": ${msg}`, {
          cause: err,
        });
      }
    }

    const activeVersion = allMigrations[allMigrations.length - 1]?.id ?? CURRENT_SCHEMA_VERSION;

    // Sincronizar catálogo de permissões
    for (const perm of PERMISSION_CATALOG) {
    await prisma.permission.upsert({
      where: {key: perm.key},
      update: {
        module: perm.module,
        action: perm.action,
        label: perm.label,
        description: perm.description,
      },
      create: {
        key: perm.key,
        module: perm.module,
        action: perm.action,
        label: perm.label,
        description: perm.description,
      },
    });
  }

  // Criar perfis iniciais sugeridos se ainda não existirem e garantir novas permissões em bancos migrados
  for (const preset of INITIAL_ROLE_PRESETS) {
    const permKeys = preset.permissions === '*' ? ALL_PERMISSION_KEYS : preset.permissions;
    const existingRole = await prisma.role.findUnique({where: {code: preset.code}});
    if (!existingRole) {
      await prisma.role.create({
        data: {
          code: preset.code,
          name: preset.name,
          description: preset.description,
          isSystem: preset.isSystem,
          isAdminAreaAllowed: preset.isAdminAreaAllowed,
          active: true,
          permissions: {
            create: permKeys.map((permissionKey) => ({permissionKey})),
          },
        },
      });
    } else if (preset.isSystem) {
      for (const permissionKey of permKeys) {
        await prisma.rolePermission.upsert({
          where: {
            roleId_permissionKey: {
              roleId: existingRole.id,
              permissionKey,
            },
          },
          update: {},
          create: {
            roleId: existingRole.id,
            permissionKey,
          },
        });
      }
    }
  }

  // Garantir registro único da empresa (inicialmente com setupCompleted = false)
  await prisma.company.upsert({
    where: {id: 'zinc-loja-unica'},
    update: {},
    create: {
      id: 'zinc-loja-unica',
      tradeName: 'ZiNC Decorações & Festas',
      setupCompleted: false,
    },
  });

  // Garantir registro único de parâmetros fiscais (homologação padrão)
  await prisma.fiscalConfig.upsert({
    where: {id: 'zinc-fiscal-unica'},
    update: {},
    create: {
      id: 'zinc-fiscal-unica',
    },
  });

  // Sequências iniciais de numeração exclusiva desta loja
  for (const seq of INITIAL_SEQUENCES) {
    await prisma.documentSequence.upsert({
      where: {id: seq.id},
      update: {},
      create: seq,
    });
  }

  // Configurações iniciais
  for (const setting of INITIAL_SETTINGS) {
    await prisma.setting.upsert({
      where: {key: setting.key},
      update: {},
      create: setting,
    });
  }

  // Centros de custo estruturais iniciais (sem saldos ou movimentações fictícias)
  for (const cc of INITIAL_COST_CENTERS) {
    await prisma.financeCostCenter.upsert({
      where: {code: cc.code},
      update: {},
      create: {
        code: cc.code,
        name: cc.name,
        description: cc.description,
        active: true,
      },
    });
  }

  // Plano de contas simples inicial (estrutural)
  for (const cat of INITIAL_FINANCE_CATEGORIES) {
    await prisma.financeCategory.upsert({
      where: {code: cat.code},
      update: {},
      create: {
        code: cat.code,
        name: cat.name,
        type: cat.type,
        description: cat.description,
        active: true,
      },
    });
  }

  // Cláusulas e modelos iniciais de contrato da ZiNC Decorações & Festas
  for (const clause of INITIAL_CONTRACT_CLAUSES) {
    await prisma.contractClause.upsert({
      where: {code: clause.code},
      update: {},
      create: {
        code: clause.code,
        title: clause.title,
        category: clause.category,
        body: clause.body,
        sortOrder: clause.sortOrder,
        active: true,
      },
    });
  }

  for (const tpl of INITIAL_CONTRACT_TEMPLATES) {
    await prisma.contractTemplate.upsert({
      where: {code: tpl.code},
      update: {},
      create: {
        code: tpl.code,
        name: tpl.name,
        contractType: tpl.contractType,
        description: tpl.description,
        body: tpl.body,
        isDefault: tpl.isDefault,
        active: true,
      },
    });
  }

  await prisma.systemMeta.upsert({
    where: {key: 'schemaVersion'},
    update: {value: activeVersion},
    create: {key: 'schemaVersion', value: activeVersion},
  });

  const journalMode = walRows[0]?.journal_mode?.toLowerCase() ?? 'wal';

  return {
    prisma,
    paths,
    journalMode,
  };
  } catch (error) {
    await prisma.$disconnect().catch(() => undefined);
    throw error;
  }
}
