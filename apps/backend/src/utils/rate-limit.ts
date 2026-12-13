import type { Ctx, Next } from './context';
import { rateLimited } from './api-error';

interface Bucket {
  count: number;
  resetAt: number;
}

export interface RateLimitOptions {
  /** Requests allowed per window. */
  max: number;
  windowMs: number;
  /** Identifies the caller (IP, user id). */
  key: (ctx: Ctx) => string;
}

const SWEEP_THRESHOLD = 10_000;

/**
 * Fixed-window, in-process rate limiter. The backend is a single Strapi
 * process (docs/ARCHITECTURE.md D-02), so no shared store is needed; with
 * several instances each one would count on its own.
 */
export function createRateLimiter(options: RateLimitOptions) {
  const buckets = new Map<string, Bucket>();

  const sweep = (now: number) => {
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key);
    }
  };

  return async (ctx: Ctx, next: Next) => {
    const now = Date.now();
    if (buckets.size > SWEEP_THRESHOLD) sweep(now);

    const key = options.key(ctx);
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + options.windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    if (bucket.count > options.max) {
      throw rateLimited((bucket.resetAt - now) / 1000);
    }

    return next();
  };
}
