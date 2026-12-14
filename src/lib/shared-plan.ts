import type { PlanInput, WeatherDay, Workload } from "./heat";

export interface SharedPlan {
  share_code: string;
  site_name: string;
  place_name: string;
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
  if (typeof r.workload !== "string" || !WORKLOADS.includes(r.workload)) return null;
  const n = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  return {
    share_code: String(r.share_code ?? ""),
    site_name: String(r.site_name ?? ""),
    place_name: String(r.place_name ?? ""),
    plan_date: String(r.plan_date ?? "").slice(0, 10),
    workload: r.workload as Workload,
    crew_size: n(r.crew_size, 1),
    in_shade: r.in_shade === true,
    acclimatised: r.acclimatised !== false,
    target_minutes: n(r.target_minutes, 420),
    earliest: n(r.earliest, 5),
    latest: n(r.latest, 21),
    usual_start: n(r.usual_start, 9),
    usual_end: n(r.usual_end, 17),
    weather: w as unknown as WeatherDay,
  };
}

export function toPlanInput(p: SharedPlan): PlanInput {
  return {
    weather: p.weather,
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
