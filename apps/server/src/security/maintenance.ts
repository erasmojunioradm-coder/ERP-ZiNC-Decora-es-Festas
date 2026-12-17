import type {PrismaClient} from '@prisma/client';

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_BATCH_SIZE = 500;
export const DEFAULT_AUDIT_RETENTION_DAYS = 730;

export interface MaintenanceCleanupResult {
  sessionsDeleted: number;
  resetTokensDeleted: number;
  diagnosticErrorsDeleted: number;
  auditLogsDeleted: number;
  auditRetentionDays: number;
}

async function deleteInBatches(
  batchSize: number,
  shouldStop: () => boolean,
  fetchIds: (take: number) => Promise<Array<{id: string}>>,
  deleteByIds: (ids: string[]) => Promise<{count: number}>,
): Promise<number> {
  let total = 0;
  for (;;) {
    if (shouldStop()) break;
    const rows = await fetchIds(batchSize);
    if (rows.length === 0) break;
    const ids = rows.map((r) => r.id);
    const res = await deleteByIds(ids);
    total += res.count;
    if (rows.length < batchSize) break;
  }
  return total;
}

function parseAuditRetentionDays(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_AUDIT_RETENTION_DAYS;
  const trimmed = raw.trim();
  if (trimmed === '0') return 0;
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 0) return DEFAULT_AUDIT_RETENTION_DAYS;
  return parsed;
}

export async function runDatabaseMaintenanceCleanup(
  prisma: PrismaClient,
  options: {
    now?: Date;
    batchSize?: number;
    shouldStop?: () => boolean;
  } = {},
): Promise<MaintenanceCleanupResult> {
  const now = options.now ?? new Date();
  const batchSize = Math.max(10, Math.min(2000, options.batchSize ?? DEFAULT_BATCH_SIZE));
  const shouldStop = options.shouldStop ?? (() => false);

  const sevenDaysAgo = new Date(now.getTime() - 7 * DAY_MS);
  const ninetyDaysAgo = new Date(now.getTime() - 90 * DAY_MS);

  const sessionsDeleted = await deleteInBatches(
    batchSize,
    shouldStop,
    (take) =>
      prisma.session.findMany({
        where: {
          OR: [{expiresAt: {lte: sevenDaysAgo}}, {revokedAt: {not: null, lte: sevenDaysAgo}}],
        },
        select: {id: true},
        take,
      }),
    (ids) => prisma.session.deleteMany({where: {id: {in: ids}}}),
  );

  const resetTokensDeleted = await deleteInBatches(
    batchSize,
    shouldStop,
    (take) =>
      prisma.passwordResetToken.findMany({
        where: {
          OR: [{expiresAt: {lte: sevenDaysAgo}}, {usedAt: {not: null, lte: sevenDaysAgo}}],
        },
        select: {id: true},
        take,
      }),
    (ids) => prisma.passwordResetToken.deleteMany({where: {id: {in: ids}}}),
  );

  const diagnosticErrorsDeleted = await deleteInBatches(
    batchSize,
    shouldStop,
    (take) =>
      prisma.diagnosticError.findMany({
        where: {createdAt: {lte: ninetyDaysAgo}},
        select: {id: true},
        take,
      }),
    (ids) => prisma.diagnosticError.deleteMany({where: {id: {in: ids}}}),
  );

  const retentionSetting = await prisma.setting.findUnique({
    where: {key: 'audit.retentionDays'},
    select: {value: true},
  });
  const auditRetentionDays = parseAuditRetentionDays(retentionSetting?.value);

  let auditLogsDeleted = 0;
  if (auditRetentionDays > 0 && !shouldStop()) {
    const auditCutoff = new Date(now.getTime() - auditRetentionDays * DAY_MS);
    auditLogsDeleted = await deleteInBatches(
      batchSize,
      shouldStop,
      (take) =>
        prisma.auditLog.findMany({
          where: {createdAt: {lte: auditCutoff}},
          select: {id: true},
          take,
        }),
      (ids) => prisma.auditLog.deleteMany({where: {id: {in: ids}}}),
    );
  }

  return {
    sessionsDeleted,
    resetTokensDeleted,
    diagnosticErrorsDeleted,
    auditLogsDeleted,
    auditRetentionDays,
  };
}

export function startMaintenanceScheduler(
  prisma: PrismaClient,
  intervalMs = 6 * 60 * 60 * 1000,
): {stop: () => void} {
  let stopped = false;

  const execute = () => {
    if (stopped) return;
    void runDatabaseMaintenanceCleanup(prisma, {shouldStop: () => stopped}).catch(() => undefined);
  };

  // Executa após pequeno atraso na inicialização para não disputar a partida do servidor
  const bootTimer = setTimeout(execute, 1500);
  bootTimer.unref();

  const intervalTimer = setInterval(execute, intervalMs);
  intervalTimer.unref();

  return {
    stop: () => {
      stopped = true;
      clearTimeout(bootTimer);
      clearInterval(intervalTimer);
    },
  };
}
