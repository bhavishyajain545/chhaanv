/**
 * Rate limits for the two public API routes, which proxy the free Open-Meteo service.
 *
 * Only requests that have to go to Open-Meteo are counted: an answer from this server's cache is
 * always served. Each caller gets a per-minute allowance of such requests, and the whole server
 * instance a ten-minute allowance, which keeps the shared upstream quota safe.
 *
 * The caller is the first address in x-forwarded-for. A browser does not send that header, so for
 * real visitors it is the address the platform's CDN puts there. A script can set it to anything;
 * that only lets it spend the instance allowance, it cannot lock out other callers' cached answers,
 * and old caller entries are evicted, never refused. All of this lives in the memory of one
 * instance: a best-effort throttle, not a guarantee.
 */

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();
export const MAX_BUCKETS = 5000;

export interface RateResult {
  ok: boolean;
  /** seconds until the window resets (0 when allowed) */
  retryAfter: number;
}

export function rateLimit(key: string, limit: number, windowMs: number, now: number = Date.now()): RateResult {
  let bucket = buckets.get(key);
  if (bucket && bucket.resetAt <= now) {
    buckets.delete(key);
    bucket = undefined;
  }
  if (!bucket) {
    if (buckets.size >= MAX_BUCKETS) {
      for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
      // still full: evict the oldest entries rather than refuse a new caller
      while (buckets.size >= MAX_BUCKETS) {
        const oldest = buckets.keys().next().value;
        if (oldest === undefined) break;
        buckets.delete(oldest);
      }
    }
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true, retryAfter: 0 };
  }
  if (bucket.count >= limit) return { ok: false, retryAfter: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) };
  bucket.count++;
  return { ok: true, retryAfter: 0 };
}

/** The caller as the platform reports it; callers the platform cannot tell apart share one bucket. */
export function clientKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for") ?? "";
  const first = forwarded.split(",")[0].trim();
  return /^[0-9a-fA-F.:]{3,45}$/.test(first) ? first : "unknown";
}

/** Limits for one route's upstream requests: per caller per minute, and for the whole instance per ten minutes. */
export function guard(request: Request, route: string, perMinute: number, perTenMinutesAll: number, now: number = Date.now()): RateResult {
  const mine = rateLimit(`${route}:${clientKey(request)}`, perMinute, 60_000, now);
  if (!mine.ok) return mine;
  return rateLimit(`${route}:*`, perTenMinutesAll, 600_000, now);
}

/** For tests. */
export function resetRateLimits() {
  buckets.clear();
}

export function bucketCount(): number {
  return buckets.size;
}
