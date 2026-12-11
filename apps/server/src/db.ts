import {PrismaClient} from '@prisma/client';
import {ALL_PERMISSION_KEYS, INITIAL_ROLE_PRESETS, PERMISSION_CATALOG} from '@zinc/shared';
import {ensureDataPaths, type DataPaths} from './paths.js';

export const CURRENT_SCHEMA_VERSION = '0004_etapa5_people_attachments';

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
];

const INITIAL_SETTINGS = [
  {key: 'auth.maxFailedAttempts', value: '5', category: 'security', isSensitive: false},
  {key: 'auth.lockoutMinutes', value: '15', category: 'security', isSensitive: false},
  {key: 'auth.sessionHours', value: '12', category: 'security', isSensitive: false},
  {key: 'mail.configured', value: 'false', category: 'mail', isSensitive: false},
];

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
