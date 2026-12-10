-- CreateTable
CREATE TABLE "DiagnosticError" (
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

-- CreateIndex
CREATE INDEX "DiagnosticError_requestId_idx" ON "DiagnosticError"("requestId");

-- CreateIndex
CREATE INDEX "DiagnosticError_resolved_createdAt_idx" ON "DiagnosticError"("resolved", "createdAt");

-- CreateIndex
CREATE INDEX "DiagnosticError_source_createdAt_idx" ON "DiagnosticError"("source", "createdAt");
