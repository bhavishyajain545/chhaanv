import { NextResponse } from "next/server";
import { guard } from "@/lib/rate-limit";

interface GeoResult {
  name?: unknown;
  admin1?: unknown;
  country?: unknown;
  latitude?: unknown;
  longitude?: unknown;
}

/** Place search (Open-Meteo geocoding, GeoNames data). */
export async function GET(request: Request) {
  const q = (new URL(request.url).searchParams.get("q") ?? "").trim();
  if (q.length < 2 || q.length > 60) return NextResponse.json({ places: [] });
  const allowed = guard(request, "places", 40, 1200);
  if (!allowed.ok) {
    return NextResponse.json({ error: "too_many_requests" }, { status: 429, headers: { "Retry-After": String(allowed.retryAfter) } });
  }
  const upstream = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=en&format=json`;
  try {
    const res = await fetch(upstream, { next: { revalidate: 86400 }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return NextResponse.json({ error: "search_unavailable" }, { status: 502 });
    const body = (await res.json()) as { results?: GeoResult[] };
    const places = (body.results ?? [])
      .filter((r) => typeof r.name === "string" && typeof r.latitude === "number" && typeof r.longitude === "number")
      .map((r) => ({
        name: String(r.name).slice(0, 60),
        region: [r.admin1, r.country].filter((p) => typeof p === "string" && p).join(", ").slice(0, 80),
        lat: r.latitude as number,
        lon: r.longitude as number,
      }));
    return NextResponse.json({ places }, { headers: { "Cache-Control": "public, max-age=3600, s-maxage=86400" } });
  } catch {
    return NextResponse.json({ error: "search_unavailable" }, { status: 502 });
  }
}
