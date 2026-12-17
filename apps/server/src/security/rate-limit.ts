export interface RateLimitDecision {
  allowed: boolean;
  count: number;
  remaining: number;
  resetAt: number;
  retryAfterSeconds: number;
}

interface BucketEntry {
  count: number;
  resetAt: number;
}

export class MemoryRateLimiter {
  private readonly buckets = new Map<string, BucketEntry>();
  private readonly maxAttempts: number;
  private readonly windowMs: number;
  private readonly maxEntries: number;
  private cleanupTimer: NodeJS.Timeout | null = null;

  constructor(options: {maxAttempts: number; windowMs: number; maxEntries?: number}) {
    this.maxAttempts = Math.max(1, options.maxAttempts);
    this.windowMs = Math.max(1000, options.windowMs);
    this.maxEntries = Math.max(100, options.maxEntries ?? 5000);
  }

  public consume(key: string, now = Date.now()): RateLimitDecision {
    const existing = this.buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      if (this.buckets.size >= this.maxEntries) {
        this.pruneExpired(now);
        while (this.buckets.size >= this.maxEntries) {
          const oldestKey = this.buckets.keys().next().value;
          if (oldestKey === undefined) break;
          this.buckets.delete(oldestKey);
        }
      }
      const entry: BucketEntry = {count: 1, resetAt: now + this.windowMs};
      this.buckets.set(key, entry);
      return {
        allowed: true,
        count: 1,
        remaining: Math.max(0, this.maxAttempts - 1),
        resetAt: entry.resetAt,
        retryAfterSeconds: Math.ceil(this.windowMs / 1000),
      };
    }

    existing.count += 1;
    // Atualiza ordem LRU simples
    this.buckets.delete(key);
    this.buckets.set(key, existing);

    const allowed = existing.count <= this.maxAttempts;
    return {
      allowed,
      count: existing.count,
      remaining: Math.max(0, this.maxAttempts - existing.count),
      resetAt: existing.resetAt,
      retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }

  public pruneExpired(now = Date.now()): number {
    let removed = 0;
    for (const [key, entry] of this.buckets.entries()) {
      if (entry.resetAt <= now) {
        this.buckets.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  public get size(): number {
    return this.buckets.size;
  }

  public startCleanupInterval(intervalMs = 5 * 60 * 1000): void {
    if (this.cleanupTimer) return;
    this.cleanupTimer = setInterval(() => {
      this.pruneExpired();
    }, intervalMs);
    this.cleanupTimer.unref();
  }

  public stopCleanupInterval(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }
}

const PROGRESSIVE_LOCK_MINUTES = [1, 3, 5, 10, 15];

export function computeProgressiveLockMinutes(
  attemptCount: number,
  maxAttempts: number,
  configuredCapMinutes: number,
): number {
  const safeCap = Math.max(1, configuredCapMinutes);
  const overage = Math.max(0, attemptCount - maxAttempts);
  const step =
    PROGRESSIVE_LOCK_MINUTES[Math.min(overage, PROGRESSIVE_LOCK_MINUTES.length - 1)] ?? 15;
  return Math.min(safeCap, step);
}

