import { beforeEach, describe, expect, it } from "vitest";
import { MAX_BUCKETS, bucketCount, clientKey, guard, rateLimit, resetRateLimits } from "../../src/lib/rate-limit";
import { TtlCache } from "../../src/lib/ttl-cache";

const req = (forwarded?: string) => new Request("https://example.test/api", { headers: forwarded ? { "x-forwarded-for": forwarded } : {} });

describe("rate limit", () => {
  beforeEach(() => resetRateLimits());

  it("allows up to the limit in a window, then refuses with a wait time, then allows again", () => {
    const t0 = 1_000_000;
    for (let i = 0; i < 5; i++) expect(rateLimit("k", 5, 60_000, t0 + i)).toEqual({ ok: true, retryAfter: 0 });
    expect(rateLimit("k", 5, 60_000, t0 + 10)).toEqual({ ok: false, retryAfter: 60 });
    expect(rateLimit("k", 5, 60_000, t0 + 30_000).retryAfter).toBe(30);
    expect(rateLimit("other", 5, 60_000, t0 + 10).ok).toBe(true); // another caller is not affected
    expect(rateLimit("k", 5, 60_000, t0 + 60_000).ok).toBe(true); // the window has passed
  });

  it("identifies the caller from the first forwarded address and ignores junk", () => {
    expect(clientKey(req("203.0.113.9, 10.0.0.1"))).toBe("203.0.113.9");
    expect(clientKey(req("2001:db8::1"))).toBe("2001:db8::1");
    expect(clientKey(req("<script>"))).toBe("unknown");
    expect(clientKey(req())).toBe("unknown");
  });

  it("limits each caller and the instance as a whole", () => {
    const t0 = 5_000_000;
    for (let i = 0; i < 3; i++) expect(guard(req("198.51.100.1"), "r", 3, 5, t0).ok).toBe(true);
    expect(guard(req("198.51.100.1"), "r", 3, 5, t0).ok).toBe(false); // this caller is done for the minute
    expect(guard(req("198.51.100.2"), "r", 3, 5, t0).ok).toBe(true);
    expect(guard(req("198.51.100.3"), "r", 3, 5, t0).ok).toBe(true);
    expect(guard(req("198.51.100.4"), "r", 3, 5, t0).ok).toBe(false); // the instance budget of 5 is spent
    expect(guard(req("198.51.100.4"), "other-route", 3, 5, t0).ok).toBe(true); // budgets are per route
    expect(guard(req("198.51.100.4"), "r", 3, 5, t0 + 600_001).ok).toBe(true);
  });

  it("does not grow without bound, and never refuses a new caller because of a flood", () => {
    const t0 = 9_000_000;
    let refused = 0;
    for (let i = 0; i < 6000; i++) if (!rateLimit(`flood-${i}`, 1, 60_000, t0).ok) refused++;
    expect(refused).toBe(0); // the oldest entries are evicted instead
    expect(bucketCount()).toBeLessThanOrEqual(MAX_BUCKETS);
    expect(rateLimit("fresh", 1, 60_000, t0).ok).toBe(true);
    expect(rateLimit("flood-5999", 1, 60_000, t0).ok).toBe(false); // a recent caller is still limited
  });
});

describe("ttl cache", () => {
  it("expires entries and keeps at most the newest ones", () => {
    const c = new TtlCache<number>(3, 1000);
    c.set("a", 1, 0); c.set("b", 2, 0); c.set("c", 3, 0);
    expect(c.get("a", 500)).toBe(1);
    expect(c.get("a", 1000)).toBeUndefined(); // hard expiry
    c.set("d", 4, 0); c.set("e", 5, 0);
    expect(c.size).toBeLessThanOrEqual(3);
    expect(c.get("b", 10)).toBeUndefined(); // the oldest went first
    expect(c.get("e", 10)).toBe(5);
  });
});
