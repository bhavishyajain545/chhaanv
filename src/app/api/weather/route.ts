import { NextResponse } from "next/server";
import { guard } from "@/lib/rate-limit";
import { TtlCache } from "@/lib/ttl-cache";
import { dayOffset, splitDays, type ForecastDay } from "@/lib/weather";

const HOURLY = "temperature_2m,relative_humidity_2m,wet_bulb_temperature_2m,shortwave_radiation,wind_speed_10m,surface_pressure";
const NUMBER = /^-?\d{1,3}(\.\d+)?$/;

interface Forecast {
  timezone: string;
  /** null when Open-Meteo did not report it; the heat model then works from the longitude */
  utcOffsetSeconds: number | null;
  days: ForecastDay[];
}

/**
 * Forecasts by rounded coordinates, kept for 30 minutes at most. This is the only cache: the
 * upstream fetch is not cached by the framework (whose stale-while-revalidate could serve an old
 * forecast to a rarely asked-for place), and the response is private, so no CDN keeps a copy
 * whose "today" has become yesterday.
 */
const forecasts = new TtlCache<Forecast>(500, 30 * 60 * 1000);

async function fetchForecast(lat: string, lon: string): Promise<Forecast | "unavailable" | "incomplete"> {
  const upstream = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=${HOURLY}&timezone=auto&forecast_days=4`;
  const res = await fetch(upstream, { cache: "no-store", signal: AbortSignal.timeout(8000) });
  if (!res.ok) return "unavailable";
  const body = await res.json();
  const off = typeof body.utc_offset_seconds === "number" && Number.isFinite(body.utc_offset_seconds) ? body.utc_offset_seconds : undefined;
  const days = splitDays(body.hourly, off);
  if (days.length === 0) return "incomplete";
  return { timezone: typeof body.timezone === "string" ? body.timezone : "UTC", utcOffsetSeconds: off ?? null, days };
}

/** Hourly forecast for today and the next two local days at a place. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const latRaw = url.searchParams.get("lat") ?? "";
  const lonRaw = url.searchParams.get("lon") ?? "";
  const lat = Number(latRaw);
  const lon = Number(lonRaw);
  if (!NUMBER.test(latRaw) || !NUMBER.test(lonRaw) || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return NextResponse.json({ error: "bad_coordinates" }, { status: 400 });
  }
  const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
  let forecast = forecasts.get(key);
  if (!forecast) {
    // only a request that has to go to Open-Meteo counts against the limits
    const allowed = guard(request, "weather", 20, 300);
    if (!allowed.ok) {
      return NextResponse.json({ error: "too_many_requests" }, { status: 429, headers: { "Retry-After": String(allowed.retryAfter) } });
    }
    try {
      const result = await fetchForecast(lat.toFixed(2), lon.toFixed(2));
      if (result === "unavailable") return NextResponse.json({ error: "weather_unavailable" }, { status: 502 });
      if (result === "incomplete") return NextResponse.json({ error: "weather_incomplete" }, { status: 502 });
      forecasts.set(key, result);
      forecast = result;
    } catch {
      return NextResponse.json({ error: "weather_unavailable" }, { status: 502 });
    }
  }
  // Label the days by the place's calendar at the moment of the answer, and drop days already over.
  const now = Date.now();
  const days = forecast.days
    .map((d) => ({ ...d, offset: dayOffset(d.date, d.weather, lon, now) }))
    .filter((d) => d.offset >= 0 && d.offset <= 2);
  if (days.length === 0) return NextResponse.json({ error: "weather_incomplete" }, { status: 502 });
  return NextResponse.json(
    { timezone: forecast.timezone, utcOffsetSeconds: forecast.utcOffsetSeconds, days },
    { headers: { "Cache-Control": "private, max-age=300" } },
  );
}
