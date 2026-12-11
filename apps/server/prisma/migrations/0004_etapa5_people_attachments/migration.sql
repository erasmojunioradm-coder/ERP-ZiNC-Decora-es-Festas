-- AlterTable Employee
ALTER TABLE "Employee" ADD COLUMN "staffRole" TEXT DEFAULT 'ATENDENTE';
ALTER TABLE "Employee" ADD COLUMN "employmentType" TEXT DEFAULT 'CLT';
ALTER TABLE "Employee" ADD COLUMN "dailyRateCents" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Employee" ADD COLUMN "availabilitySummary" TEXT;
ALTER TABLE "Employee" ADD COLUMN "isSeller" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Employee" ADD COLUMN "commissionSaleBps" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Employee" ADD COLUMN "commissionRentalBps" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Employee" ADD COLUMN "commissionOrderBps" INTEGER NOT NULL DEFAULT 0;

-- CreateTable Customer
CREATE TABLE "Customer" (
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

-- CreateTable CustomerEmail
CREATE TABLE "CustomerEmail" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "customerId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "label" TEXT,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "CustomerEmail_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable CustomerPhone
CREATE TABLE "CustomerPhone" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "customerId" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "phoneNormalized" TEXT NOT NULL,
    "label" TEXT,
    "isWhatsapp" BOOLEAN NOT NULL DEFAULT false,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "CustomerPhone_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable CustomerAddress
CREATE TABLE "CustomerAddress" (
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

-- CreateTable Supplier
CREATE TABLE "Supplier" (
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

-- CreateTable Attachment
CREATE TABLE "Attachment" (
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

-- CreateIndex
CREATE INDEX "Customer_documentNormalized_idx" ON "Customer"("documentNormalized");
CREATE INDEX "Customer_name_idx" ON "Customer"("name");
CREATE INDEX "Customer_status_active_idx" ON "Customer"("status", "active");
CREATE INDEX "CustomerEmail_customerId_idx" ON "CustomerEmail"("customerId");
CREATE INDEX "CustomerPhone_customerId_idx" ON "CustomerPhone"("customerId");
CREATE INDEX "CustomerPhone_phoneNormalized_idx" ON "CustomerPhone"("phoneNormalized");
CREATE INDEX "CustomerAddress_customerId_idx" ON "CustomerAddress"("customerId");
CREATE INDEX "Supplier_documentNormalized_idx" ON "Supplier"("documentNormalized");
CREATE INDEX "Supplier_name_idx" ON "Supplier"("name");
CREATE INDEX "Attachment_entityType_entityId_createdAt_idx" ON "Attachment"("entityType", "entityId", "createdAt");
