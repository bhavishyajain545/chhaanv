import { NextResponse } from "next/server";
import { guard } from "@/lib/rate-limit";
import { TtlCache } from "@/lib/ttl-cache";
import type { Place } from "@/lib/weather";

interface GeoResult {
  name?: unknown;
  admin1?: unknown;
  country?: unknown;
  country_code?: unknown;
  latitude?: unknown;
  longitude?: unknown;
}

/** Search answers by normalised query, kept for a day: place names do not change. */
const answers = new TtlCache<Place[]>(2000, 24 * 60 * 60 * 1000);

/** Place search (Open-Meteo geocoding, GeoNames data). */
export async function GET(request: Request) {
  const q = (new URL(request.url).searchParams.get("q") ?? "").trim();
  if (q.length < 2 || q.length > 60) return NextResponse.json({ places: [] });
  const key = q.toLowerCase().replace(/\s+/g, " ");
  const cached = answers.get(key);
  if (cached) return NextResponse.json({ places: cached }, { headers: { "Cache-Control": "private, max-age=3600" } });

  // only a request that has to go to Open-Meteo counts against the limits
  const allowed = guard(request, "places", 40, 600);
  if (!allowed.ok) {
    return NextResponse.json({ error: "too_many_requests" }, { status: 429, headers: { "Retry-After": String(allowed.retryAfter) } });
  }
  const upstream = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=en&format=json`;
  try {
    const res = await fetch(upstream, { cache: "no-store", signal: AbortSignal.timeout(8000) });
    if (!res.ok) return NextResponse.json({ error: "search_unavailable" }, { status: 502 });
    const body = (await res.json()) as { results?: GeoResult[] };
    const places: Place[] = (body.results ?? [])
      .filter((r) => typeof r.name === "string" && typeof r.latitude === "number" && typeof r.longitude === "number")
      .map((r) => ({
        name: String(r.name).slice(0, 60),
        region: [r.admin1, r.country].filter((p) => typeof p === "string" && p).join(", ").slice(0, 80),
        lat: r.latitude as number,
        lon: r.longitude as number,
        ...(typeof r.country_code === "string" && /^[A-Za-z]{2}$/.test(r.country_code) ? { countryCode: r.country_code.toUpperCase() } : {}),
      }));
    answers.set(key, places);
    return NextResponse.json({ places }, { headers: { "Cache-Control": "private, max-age=3600" } });
  } catch {
    return NextResponse.json({ error: "search_unavailable" }, { status: 502 });
  }
}
