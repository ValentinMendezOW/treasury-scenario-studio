import { RecoverableAIError } from "./errors";

export type LocalThrottleOptions = {
  limit?: number;
  windowMs?: number;
  maxKeys?: number;
};

type Bucket = { count: number; resetAt: number; touchedAt: number };

export class LocalRequestThrottle {
  private readonly buckets = new Map<string, Bucket>();
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly maxKeys: number;

  constructor(options: LocalThrottleOptions = {}) {
    this.limit = Math.max(1, Math.floor(options.limit ?? 12));
    this.windowMs = Math.max(1_000, Math.floor(options.windowMs ?? 60_000));
    this.maxKeys = Math.max(10, Math.floor(options.maxKeys ?? 5_000));
  }

  check(rawKey: string, now = Date.now()) {
    const key = rawKey.trim().slice(0, 200) || "anonymous";
    let bucket = this.buckets.get(key);

    if (!bucket || now >= bucket.resetAt) {
      this.prune(now);
      bucket = { count: 0, resetAt: now + this.windowMs, touchedAt: now };
      this.buckets.set(key, bucket);
    }

    bucket.count += 1;
    bucket.touchedAt = now;
    if (bucket.count > this.limit) {
      const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1_000));
      throw new RecoverableAIError(
        "AI_RATE_LIMITED",
        `Too many AI requests. Your work is preserved; retry in ${retryAfterSeconds} seconds.`,
        [`retryAfterSeconds=${retryAfterSeconds}`],
      );
    }

    return { remaining: this.limit - bucket.count, resetAt: bucket.resetAt };
  }

  private prune(now: number) {
    for (const [key, bucket] of this.buckets) {
      if (now >= bucket.resetAt) this.buckets.delete(key);
    }

    if (this.buckets.size < this.maxKeys) return;
    const oldest = [...this.buckets.entries()].sort(
      ([, left], [, right]) => left.touchedAt - right.touchedAt,
    )[0]?.[0];
    if (oldest) this.buckets.delete(oldest);
  }
}

export const aiRequestThrottle = new LocalRequestThrottle();

