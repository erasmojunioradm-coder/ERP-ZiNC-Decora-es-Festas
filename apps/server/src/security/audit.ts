import type {Prisma, PrismaClient} from '@prisma/client';
import {isSensitiveKeyName} from '@zinc/shared';

export function sanitizeAuditData(input: unknown): unknown {
  if (input === null || input === undefined) return input;
  if (Array.isArray(input)) {
    return input.map((item) => sanitizeAuditData(item));
  }
  if (typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
      const lower = key.toLowerCase();
      if (lower === 'logodataurl' || lower === 'avatardataurl') {
        out[key] = value ? '[IMAGEM_ANEXADA]' : null;
      } else if (isSensitiveKeyName(key)) {
        out[key] = '[PROTEGIDO]';
      } else {
        out[key] = sanitizeAuditData(value);
      }
    }
    return out;
  }
  return input;
}

export interface AuditEntryParams {
  actorUserId?: string | null;
  actorName?: string | null;
  actorRole?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  summary: string;
  before?: unknown;
  after?: unknown;
  ipAddress?: string | null;
  requestId?: string | null;
}

export async function writeAuditLog(
  prisma: Prisma.TransactionClient | PrismaClient,
  params: AuditEntryParams,
): Promise<void> {
  const beforeJson =
    params.before !== undefined ? JSON.stringify(sanitizeAuditData(params.before)) : null;
  const afterJson =
    params.after !== undefined ? JSON.stringify(sanitizeAuditData(params.after)) : null;

  await prisma.auditLog.create({
    data: {
      actorUserId: params.actorUserId ?? null,
      actorName: params.actorName ?? null,
      actorRole: params.actorRole ?? null,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId ?? null,
      summary: params.summary,
      beforeJson,
      afterJson,
      ipAddress: params.ipAddress ?? null,
      requestId: params.requestId ?? null,
    },
  });
}
