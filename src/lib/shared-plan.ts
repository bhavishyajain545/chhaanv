import { planFromSnapshot, tryBuildPlan, type PlanInput, type SentPlan, type WeatherDay, type Workload } from "./heat";

export interface SharedPlan {
  share_code: string;
  site_name: string;
  place_name: string;
  lat: number;
  lon: number;
  plan_date: string;
  workload: Workload;
  crew_size: number;
  in_shade: boolean;
  acclimatised: boolean;
  target_minutes: number;
  earliest: number;
  latest: number;
  usual_start: number;
  usual_end: number;
  weather: WeatherDay;
  /** ISO country code of the site, when the place search knew it */
  country_code: string | null;
  /** the plan exactly as the supervisor saw and sent it */
  plan_snapshot: unknown;
}

const WORKLOADS = ["light", "moderate", "heavy", "very_heavy"];
const isSeries = (a: unknown) => Array.isArray(a) && a.length === 24 && a.every((v) => typeof v === "number" && Number.isFinite(v));

/** Validate a row from the database before it is used: the page must not crash on a malformed plan. */
export function parseSharedPlan(row: unknown): SharedPlan | null {
  if (!row || typeof row !== "object") return null;
  const r = row as Record<string, unknown>;
  const w = r.weather as Record<string, unknown> | null;
  if (!w || typeof w !== "object") return null;
  if (![w.t, w.rh, w.tw, w.sr, w.ws].every(isSeries)) return null;
  if (w.p !== undefined && !isSeries(w.p)) return null;
  if (typeof r.workload !== "string" || !WORKLOADS.includes(r.workload)) return null;
  const n = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  const lat = n(r.lat, NaN);
  const lon = n(r.lon, NaN);
  const date = String(r.plan_date ?? "").slice(0, 10);
  if (!(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const weather: WeatherDay = { t: w.t, rh: w.rh, tw: w.tw, sr: w.sr, ws: w.ws } as WeatherDay;
  if (w.p !== undefined) weather.p = w.p as number[];
  if (typeof w.off === "number" && Number.isFinite(w.off)) weather.off = w.off;
  return {
    share_code: String(r.share_code ?? ""),
    site_name: String(r.site_name ?? ""),
    place_name: String(r.place_name ?? ""),
    lat,
    lon,
    plan_date: date,
    workload: r.workload as Workload,
    crew_size: n(r.crew_size, 1),
    in_shade: r.in_shade === true,
    acclimatised: r.acclimatised !== false,
    target_minutes: n(r.target_minutes, 420),
    earliest: n(r.earliest, 5),
    latest: n(r.latest, 21),
    usual_start: n(r.usual_start, 9),
    usual_end: n(r.usual_end, 17),
    weather,
    country_code: typeof r.country_code === "string" && /^[A-Z]{2}$/.test(r.country_code) ? r.country_code : null,
    plan_snapshot: r.plan_snapshot ?? null,
  };
}

export function toPlanInput(p: SharedPlan): PlanInput {
  return {
    weather: p.weather,
    lat: p.lat,
    lon: p.lon,
    date: p.plan_date,
    workload: p.workload,
    inShade: p.in_shade,
    acclimatised: p.acclimatised,
    targetMinutes: p.target_minutes,
    earliest: p.earliest,
    latest: p.latest,
    usualStart: p.usual_start,
    usualEnd: p.usual_end,
    crewSize: p.crew_size,
  };
}

/**
 * The plan the crew should see: the stored snapshot of what the supervisor sent, so a later change
 * to the heat model cannot change it. Plans saved before snapshots existed are worked out again.
 */
export function sentPlanFor(p: SharedPlan): SentPlan | null {
  return planFromSnapshot(p.plan_snapshot) ?? tryBuildPlan(toPlanInput(p));
}
