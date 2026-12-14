import { beforeEach, describe, expect, it } from "vitest";
import { clientKey, guard, rateLimit, resetRateLimits } from "../../src/lib/rate-limit";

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

  it("does not grow without bound when flooded with new callers", () => {
    const t0 = 9_000_000;
    let refused = 0;
    for (let i = 0; i < 6000; i++) if (!rateLimit(`flood-${i}`, 1, 60_000, t0).ok) refused++;
    expect(refused).toBe(1000); // 5000 live windows are kept; the rest are refused
    expect(rateLimit("flood-0", 2, 60_000, t0).ok).toBe(true); // a known caller still gets through
    expect(rateLimit("fresh", 1, 60_000, t0 + 60_001).ok).toBe(true); // and everything clears with time
  });
});
