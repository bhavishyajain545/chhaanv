import { NextResponse } from "next/server";
import { guard } from "@/lib/rate-limit";
import { splitDays } from "@/lib/weather";

const HOURLY = "temperature_2m,relative_humidity_2m,wet_bulb_temperature_2m,shortwave_radiation,wind_speed_10m,surface_pressure";

const NUMBER = /^-?\d{1,3}(\.\d+)?$/;

/** Hourly forecast for the next three local days. Coordinates are rounded so nearby requests share a cache entry. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const lat = Number(url.searchParams.get("lat"));
  const lon = Number(url.searchParams.get("lon"));
  if (
    !NUMBER.test(url.searchParams.get("lat") ?? "") || !NUMBER.test(url.searchParams.get("lon") ?? "") ||
    !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180
  ) {
    return NextResponse.json({ error: "bad_coordinates" }, { status: 400 });
  }
  const allowed = guard(request, "weather", 20, 600);
  if (!allowed.ok) {
    return NextResponse.json({ error: "too_many_requests" }, { status: 429, headers: { "Retry-After": String(allowed.retryAfter) } });
  }
  const upstream =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}` +
    `&hourly=${HOURLY}&timezone=auto&forecast_days=4`;
  try {
    const res = await fetch(upstream, { next: { revalidate: 1800 }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return NextResponse.json({ error: "weather_unavailable" }, { status: 502 });
    const body = await res.json();
    // Label days by the place's own calendar: a cached answer may be from before local midnight,
    // and a day with gaps is dropped, so the first day in the list is not always "today".
    const offsetSeconds = typeof body.utc_offset_seconds === "number" ? body.utc_offset_seconds : 0;
    const todayThere = new Date(Date.now() + offsetSeconds * 1000).toISOString().slice(0, 10);
    const dayNumber = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);
    const days = splitDays(body.hourly, offsetSeconds)
      .map((d) => ({ ...d, offset: dayNumber(d.date) - dayNumber(todayThere) }))
      .filter((d) => d.offset >= 0 && d.offset <= 2);
    if (days.length === 0) return NextResponse.json({ error: "weather_incomplete" }, { status: 502 });
    return NextResponse.json(
      { timezone: typeof body.timezone === "string" ? body.timezone : "UTC", days },
      { headers: { "Cache-Control": "public, max-age=600, s-maxage=1800" } },
    );
  } catch {
    return NextResponse.json({ error: "weather_unavailable" }, { status: 502 });
  }
}
