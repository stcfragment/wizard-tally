import type { Context, MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';

export interface RateLimitOptions {
  windowMs: number;
  max: number;
  /** Groups requests into buckets — see clientKeyOf. */
  keyOf: (c: Context) => string;
  now?: () => number;
}

/**
 * Who to charge for a request, in trust order:
 * 1. the guest token (identity-keyed — survives NAT-shared IPs),
 * 2. the session cookie (hashed; keying needs no DB verification),
 * 3. the rightmost X-Forwarded-For hop — the one the trusted reverse proxy appended; anything
 *    left of it is client-supplied and spoofable,
 * 4. a shared bucket (direct dev access has no XFF).
 */
export function clientKeyOf(c: Context): string {
  const token = c.req.header('x-player-token');
  if (token) return `guest:${token}`;
  const session = getCookie(c, 'wizard_session');
  if (session) {
    return `sess:${new Bun.CryptoHasher('sha256').update(session).digest('hex').slice(0, 16)}`;
  }
  const xff = c.req.header('x-forwarded-for');
  if (xff) {
    const last = xff.split(',').pop()?.trim();
    if (last) return `ip:${last}`;
  }
  return 'ip:unknown';
}

/** The trusted client IP: the rightmost X-Forwarded-For hop (proxy-appended). */
export function clientIp(c: Context): string {
  const last = c.req.header('x-forwarded-for')?.split(',').pop()?.trim();
  return last || 'unknown';
}

/** Fixed-window in-memory limiter. 429 + Retry-After when a bucket overflows. */
export function rateLimit(opts: RateLimitOptions): MiddlewareHandler {
  const { windowMs, max, keyOf, now = Date.now } = opts;
  const buckets = new Map<string, { windowStart: number; count: number }>();
  let hits = 0;

  return async (c, next) => {
    const t = now();

    // Opportunistic sweep so abandoned buckets can't grow the map forever.
    if (++hits % 1024 === 0) {
      for (const [key, b] of buckets) {
        if (t - b.windowStart >= windowMs) buckets.delete(key);
      }
    }

    const key = keyOf(c);
    let bucket = buckets.get(key);
    if (!bucket || t - bucket.windowStart >= windowMs) {
      bucket = { windowStart: t, count: 0 };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    if (bucket.count > max) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.windowStart + windowMs - t) / 1000));
      c.header('Retry-After', String(retryAfterSec));
      return c.json(
        { error: { code: 'RATE_LIMITED', message: 'Too many requests — slow down.' } },
        429
      );
    }
    await next();
  };
}
