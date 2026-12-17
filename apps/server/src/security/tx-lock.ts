import type {Prisma, PrismaClient} from '@prisma/client';

const writeQueues = new WeakMap<PrismaClient, Promise<unknown>>();

export function isSqliteBusyOrConflictError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const record = err as {code?: unknown; message?: unknown};
  const code = typeof record.code === 'string' ? record.code : '';
  const msg = typeof record.message === 'string' ? record.message : '';
  return (
    code === 'P2034' ||
    msg.includes('SQLITE_BUSY') ||
    msg.includes('database is locked') ||
    msg.includes('Transaction API error: Unable to start a transaction')
  );
}

/**
 * Serializes critical SQLite write transactions per PrismaClient instance (FIFO queue + BUSY retry)
 * so multi-step availability checks and balance updates cannot interleave between concurrent requests.
 */
export async function runSerializedWriteTx<T>(
  prisma: PrismaClient,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  options?: {maxWait?: number; timeout?: number},
): Promise<T> {
  const previous = writeQueues.get(prisma) ?? Promise.resolve();
  let releaseCurrent!: () => void;
  const currentBarrier = new Promise<void>((resolve) => {
    releaseCurrent = resolve;
  });
  const chained = previous.then(
    () => currentBarrier,
    () => currentBarrier,
  );
  writeQueues.set(prisma, chained);

  await previous.catch(() => undefined);

  try {
    const maxAttempts = 6;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await prisma.$transaction(fn, {
          maxWait: options?.maxWait ?? 10_000,
          timeout: options?.timeout ?? 25_000,
        });
      } catch (err) {
        if (attempt < maxAttempts && isSqliteBusyOrConflictError(err)) {
          await new Promise((resolve) => setTimeout(resolve, 20 * attempt));
          continue;
        }
        throw err;
      }
    }
    throw new Error('Falha ao concluir transação serializada no banco de dados.');
  } finally {
    releaseCurrent();
  }
}
