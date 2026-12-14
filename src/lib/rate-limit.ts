/**
 * A small fixed-window rate limiter for the two public API routes.
 *
 * It lives in the memory of one server instance, so it is a best-effort throttle, not a guarantee:
 * it stops one client (or a script) from spending the shared, free Open-Meteo quota through this
 * app, and caps what the instance as a whole will send upstream. Cached answers do not count.
 */

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 5000;

export interface RateResult {
  ok: boolean;
  /** seconds until the window resets (0 when allowed) */
  retryAfter: number;
}

export function rateLimit(key: string, limit: number, windowMs: number, now: number = Date.now()): RateResult {
  if (buckets.size >= MAX_BUCKETS) {
    for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
    // still full of live windows: refuse new keys rather than grow without bound
    if (buckets.size >= MAX_BUCKETS && !buckets.has(key)) return { ok: false, retryAfter: Math.ceil(windowMs / 1000) };
  }
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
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

/** Limits for one route: per caller per minute, and for the whole instance per ten minutes. */
export function guard(request: Request, route: string, perMinute: number, perTenMinutesAll: number, now: number = Date.now()): RateResult {
  const mine = rateLimit(`${route}:${clientKey(request)}`, perMinute, 60_000, now);
  if (!mine.ok) return mine;
  return rateLimit(`${route}:*`, perTenMinutesAll, 600_000, now);
}

/** For tests. */
export function resetRateLimits() {
  buckets.clear();
}
