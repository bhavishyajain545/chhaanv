/**
 * Heat engine: turns an hourly weather day into a work/rest plan.
 *
 * Method and sources (details and citations on the /impact page and in the README):
 *
 *  1. Heat stress for each working hour is the outdoor wet-bulb globe temperature,
 *       WBGT = 0.7·Tnwb + 0.2·Tg + 0.1·Ta                                    (ISO 7243)
 *     with the natural wet-bulb (Tnwb) and globe (Tg) temperatures computed from air
 *     temperature, humidity, wind, pressure and solar radiation by the heat- and mass-balance
 *     model of Liljegren et al. (2008), the model behind the US OSHA outdoor WBGT calculator.
 *     The translation of that model is in ./liljegren.ts.
 *
 *  2. The limit is the NIOSH (2016) recommended limit, a function of the metabolic rate M in
 *     watts, both as one-hour time-weighted averages:
 *       REL = 56.7 − 11.5·log10(M)   acclimatised workers   (the same curve as the ACGIH TLV)
 *       RAL = 59.9 − 14.1·log10(M)   unacclimatised workers (the same curve as the ACGIH action limit)
 *
 *  3. Resting lowers the hour's average metabolic rate. The safe work minutes in an hour are
 *     the most minutes of work for which the time-weighted average of the work rate and the
 *     resting rate stays under the limit at that hour's WBGT.
 *
 * Everything here is an estimate from forecast data, not a measurement on site, and the limits
 * are for healthy, hydrated adults in ordinary single-layer work clothes.
 */

import { CZA_MIN, SOLAR_CONST, directFraction, estWindSpeed, solarPosition, solveWbgt, stabilityClass } from "./liljegren";

export type Workload = "light" | "moderate" | "heavy" | "very_heavy";

/**
 * Representative metabolic rates in watts for a 70 kg worker, by work category
 * (the ACGIH categories that the NIOSH and ACGIH limits are used with).
 */
export const METABOLIC_W: Record<Workload | "rest", number> = {
  rest: 115,
  light: 180,
  moderate: 300,
  heavy: 415,
  very_heavy: 520,
};

export type Band = "safe" | "caution" | "high" | "stop";

export interface WeatherDay {
  /** 24 hourly values, local time, index = hour of day */
  t: number[]; // air temperature at 2 m, °C
  rh: number[]; // relative humidity, %
  tw: number[]; // the forecast's own wet-bulb temperature, °C (kept for cross-checks; the model computes its own)
  sr: number[]; // shortwave radiation, W/m², mean of the hour that ends at the index
  ws: number[]; // wind speed at 10 m, km/h
  /** surface pressure, hPa. 1005 is assumed when absent. */
  p?: number[];
  /** the place's UTC offset in seconds. Estimated from the longitude when absent. */
  off?: number;
}

export interface PlanInput {
  weather: WeatherDay;
  /** where and when: needed for the position of the sun */
  lat: number;
  lon: number;
  /** local calendar date of the plan, YYYY-MM-DD */
  date: string;
  workload: Workload;
  inShade: boolean;
  acclimatised: boolean;
  /** productive minutes each worker should deliver */
  targetMinutes: number;
  /** earliest hour work may start, 0-23 */
  earliest: number;
  /** hour by which work must end, 1-24 */
  latest: number;
  /** the crew's usual shift */
  usualStart: number;
  usualEnd: number;
  crewSize: number;
}

export interface HourPlan {
  hour: number;
  /** estimated WBGT for the hour that starts at `hour`, °C */
  wbgt: number;
  /** estimated globe and natural wet-bulb temperatures behind it, °C */
  tg: number;
  tnwb: number;
  /** minutes of safe work in this hour (0-60, steps of 5; under 15 is given as 0 = stop) */
  safeWorkMin: number;
  /** the same before the "under 15 minutes means stop" rule */
  limitMin: number;
  /** minutes of a fully worked hour that are over the limit, unrounded (0-60); used to count time over the limit */
  overMin: number;
  band: Band;
  /** part of the recommended plan */
  scheduled: boolean;
  /** part of the crew's usual shift */
  usual: boolean;
}

export interface Block {
  start: number;
  end: number; // exclusive
}

export interface Plan {
  hours: HourPlan[];
  blocks: Block[];
  /** safe work minutes per worker in the recommended plan (may exceed the target by part of an hour) */
  productiveMin: number;
  /** minutes short of the target (0 when met) */
  shortfallMin: number;
  onSiteHours: number;
  peakWbgt: number;
  peakHour: number;
  /** usual shift: minutes per worker worked beyond the safe limit */
  usualUnsafeMin: number;
  /** usual shift: productive minutes if the crew worked straight through */
  usualClaimedMin: number;
  /** usual shift: productive minutes if they followed safe ratios */
  usualSafeMin: number;
  /**
   * Worker-hours of the usual shift that are above the limit, for the whole crew, if it is
   * worked straight through. This describes the usual shift; it does not depend on the plan.
   */
  usualUnsafeWorkerHours: number;
  /** litres of drinking water for the whole crew over the plan */
  waterLitres: number;
  /** workers needed to finish the same job today inside the safe plan (equals crew size when the target is met) */
  crewNeeded: number;
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Pressure assumed when the weather day carries none, hPa. */
export const DEFAULT_PRESSURE = 1005;
/** Physical caps on the inputs: 10 m wind in m/s, solar radiation in W/m2. */
export const MAX_WIND_10M = 70;
export const MAX_SOLAR = 1400;
/** Identifies the heat model in a saved plan's snapshot. */
export const MODEL_VERSION = "liljegren2008-hourly-1";

/** The UTC offset to use for a weather day: its own, or the nearest half hour of solar time for the longitude. */
export function utcOffsetSeconds(w: WeatherDay, lon: number): number {
  if (typeof w.off === "number" && Number.isFinite(w.off) && Math.abs(w.off) <= 14 * 3600) return w.off;
  return (Math.round((lon / 15) * 2) / 2) * 3600;
}

export interface HourEstimate {
  /** one-hour average conditions used */
  tair: number;
  rh: number;
  pres: number;
  /** wind at 2 m, m/s */
  wind2m: number;
  /** irradiance used, W/m² (0 in shade) */
  solar: number;
  fdir: number;
  /** mean cosine of the zenith angle over the sunlit part of the hour */
  cza: number;
  tg: number;
  tnwb: number;
  tpsy: number;
  wbgt: number;
}

export interface Place {
  lat: number;
  lon: number;
  /** YYYY-MM-DD, local */
  date: string;
}

/**
 * WBGT for the working hour h → h+1, as a one-hour average (the limits are one-hour averages).
 *
 * How hourly forecast data is fed to the model, which was written for minute-by-minute readings:
 *  - temperature, humidity, wind and pressure are the mean of the readings at the two ends of the hour;
 *  - solar radiation is the forecast's mean for that hour;
 *  - the sun's position is taken at six instants in the hour. The mean of the cosine of the zenith
 *    angle (zero while the sun is down) sets the top-of-atmosphere irradiance for the direct/diffuse
 *    split; the mean over the sunlit instants sets the direction of the direct beam. A single
 *    mid-hour position would misplace a low sun at sunrise and sunset;
 *  - wind at 10 m is brought down to 2 m with the program's own stability classes, using the urban
 *    profile and, at night, a stable atmosphere;
 *  - in shade the irradiance is zero while the sun is up (the OSHA calculator's convention). Because a
 *    canopy replaces the cold sky, the shaded globe is not allowed to fall below air temperature, nor
 *    the wick below the psychrometric wet-bulb temperature. At night shade changes nothing.
 */
export function estimateHour(w: WeatherDay, h: number, place: Place, inShade: boolean): HourEstimate {
  const n = Math.min(h + 1, 23);
  const mean = (a: number[]) => 0.5 * (a[h] + a[n]);
  const tair = clamp(mean(w.t), -60, 60);
  const rh = clamp(mean(w.rh), 1, 100);
  // physical caps: no forecast wind above 70 m/s (252 km/h), no radiation above 1400 W/m2
  const wind10 = clamp(mean(w.ws) / 3.6, 0, MAX_WIND_10M);
  const pres = w.p ? clamp(mean(w.p), 300, 1100) : DEFAULT_PRESSURE;
  let solarMean = clamp(w.sr[n], 0, MAX_SOLAR);

  const [year, month, day] = place.date.split("-").map(Number);
  const startUtc = Date.UTC(year, month - 1, day, h) - utcOffsetSeconds(w, place.lon) * 1000;
  let czaAll = 0;
  let czaSunlit = 0;
  let sunlit = 0;
  let distance = 0;
  const STEPS = 6;
  for (let k = 0; k < STEPS; k++) {
    const pos = solarPosition(startUtc + (5 + 10 * k) * 60_000, place.lat, place.lon);
    distance += pos.distance / STEPS;
    if (pos.cza > CZA_MIN) {
      czaAll += pos.cza / STEPS;
      czaSunlit += pos.cza;
      sunlit++;
    }
  }
  const cza = sunlit > 0 ? czaSunlit / sunlit : 0;
  if (sunlit === 0) solarMean = 0; // no sunshine while the sun is below the horizon, whatever the data says
  const toa = distance > 0 ? (SOLAR_CONST * czaAll) / (distance * distance) : 0;
  const split = directFraction(solarMean, toa);

  const daytime = sunlit > 0;
  const stability = stabilityClass(daytime, wind10, split.solar, daytime ? -1 : 1);
  const wind2m = estWindSpeed(wind10, 10, stability, true);

  const shaded = inShade && daytime;
  const solar = shaded ? 0 : split.solar;
  const fdir = shaded ? 0 : split.fdir;
  const r = solveWbgt({ tair, rh, pres, speed2m: wind2m, solar, fdir, cza });
  const tg = shaded ? Math.max(r.tg, tair) : r.tg;
  const tnwb = shaded ? Math.max(r.tnwb, r.tpsy) : r.tnwb;
  return { tair, rh, pres, wind2m, solar, fdir, cza, tg, tnwb, tpsy: r.tpsy, wbgt: 0.1 * tair + 0.2 * tg + 0.7 * tnwb };
}

/** NIOSH limit (°C WBGT) for a time-weighted metabolic rate in watts: REL when acclimatised, RAL when not. */
export function limitFor(metabolicW: number, acclimatised: boolean): number {
  const m = Math.max(metabolicW, 1);
  return acclimatised ? 56.7 - 11.5 * Math.log10(m) : 59.9 - 14.1 * Math.log10(m);
}

/** Highest time-weighted metabolic rate (W) allowed at a WBGT. Inverse of limitFor. */
export function allowedMetabolic(wbgt: number, acclimatised: boolean): number {
  return acclimatised ? Math.pow(10, (56.7 - wbgt) / 11.5) : Math.pow(10, (59.9 - wbgt) / 14.1);
}

/** Time-weighted average metabolic rate (W) of an hour with `workMin` minutes of work and the rest resting. */
export function timeWeightedMetabolic(workMin: number, workload: Workload): number {
  const share = clamp(workMin, 0, 60) / 60;
  return share * METABOLIC_W[workload] + (1 - share) * METABOLIC_W.rest;
}

/**
 * Minutes of work per hour that keep the hourly average metabolic rate within
 * the limit, rounded down to 5 minutes. Under 15 minutes is treated as "stop".
 */
export function safeWorkMinutes(wbgt: number, workload: Workload, acclimatised: boolean): number {
  const minutes = limitMinutes(wbgt, workload, acclimatised);
  return minutes < 15 ? 0 : minutes;
}

/** Work minutes per hour within the limit, unrounded (0-60). */
export function exactLimitMinutes(wbgt: number, workload: Workload, acclimatised: boolean): number {
  if (!Number.isFinite(wbgt)) return 0;
  const mWork = METABOLIC_W[workload];
  const mRest = METABOLIC_W.rest;
  const allowed = allowedMetabolic(wbgt, acclimatised);
  return clamp((allowed - mRest) / (mWork - mRest), 0, 1) * 60;
}

/** Work minutes per hour within the limit, rounded down to 5, without the "under 15 means stop" rule. */
export function limitMinutes(wbgt: number, workload: Workload, acclimatised: boolean): number {
  return Math.floor((exactLimitMinutes(wbgt, workload, acclimatised) + 1e-9) / 5) * 5;
}

export function bandFor(safeWorkMin: number): Band {
  if (safeWorkMin >= 60) return "safe";
  if (safeWorkMin >= 45) return "caution";
  if (safeWorkMin >= 15) return "high";
  return "stop";
}

/** Minimum minutes of work in an hour for it to be worth keeping people on site. */
export const MIN_SCHEDULABLE_MIN = 30;
/**
 * A block shorter than this is not worth the trip to site, so plans that deliver the job are built from
 * blocks of at least two hours. One-hour blocks, and a third block, are added only when the job cannot
 * be delivered without them.
 */
const MIN_BLOCK_HOURS = 2;
/** Most work blocks in a day. */
export const MAX_BLOCKS = 3;

const series = (a: unknown): a is number[] => Array.isArray(a) && a.length === 24 && a.every((v) => typeof v === "number" && Number.isFinite(v));

function validDay(w: WeatherDay): boolean {
  return [w.t, w.rh, w.tw, w.sr, w.ws].every(series) && (w.p === undefined || series(w.p));
}

interface Candidate {
  blocks: Block[];
  productive: number;
  onSite: number;
  heat: number;
}

function better(a: Candidate, b: Candidate | null, target: number): boolean {
  if (!b) return true;
  const aMet = a.productive >= target;
  const bMet = b.productive >= target;
  if (aMet !== bMet) return aMet;
  if (!aMet) {
    // neither meets the target: most productive first, then fewer blocks, then the shortest day
    if (a.productive !== b.productive) return a.productive > b.productive;
    if (a.blocks.length !== b.blocks.length) return a.blocks.length < b.blocks.length;
    return a.onSite < b.onSite;
  }
  // both meet the target: shortest day on site, then fewer blocks, then the cooler hours, then the earlier start
  if (a.onSite !== b.onSite) return a.onSite < b.onSite;
  if (a.blocks.length !== b.blocks.length) return a.blocks.length < b.blocks.length;
  if (Math.abs(a.heat - b.heat) > 1e-6) return a.heat < b.heat;
  return a.blocks[0].start < b.blocks[0].start;
}

export function buildPlan(input: PlanInput): Plan {
  if (!validDay(input.weather)) throw new Error("Weather day must have 24 finite hourly values per field");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date) || Number.isNaN(Date.parse(`${input.date}T00:00:00Z`))) throw new Error("Plan date must be YYYY-MM-DD");
  if (!Number.isFinite(input.lat) || !Number.isFinite(input.lon) || Math.abs(input.lat) > 90 || Math.abs(input.lon) > 180) throw new Error("Place must have a latitude and longitude");
  const earliest = clamp(Math.round(input.earliest), 0, 23);
  const latest = clamp(Math.round(input.latest), earliest + 1, 24);
  const usualStart = clamp(Math.round(input.usualStart), 0, 23);
  const usualEnd = clamp(Math.round(input.usualEnd), usualStart + 1, 24);
  const target = clamp(Math.round(input.targetMinutes), 30, 16 * 60);
  const crew = clamp(Math.round(input.crewSize), 1, 5000);
  const place: Place = { lat: input.lat, lon: input.lon, date: input.date };

  const hours: HourPlan[] = [];
  for (let h = 0; h < 24; h++) {
    const e = estimateHour(input.weather, h, place, input.inShade);
    if (!Number.isFinite(e.wbgt)) throw new Error("Heat stress could not be estimated from this weather");
    const wbgt = round1(e.wbgt);
    const exact = exactLimitMinutes(wbgt, input.workload, input.acclimatised);
    const limitMin = Math.floor((exact + 1e-9) / 5) * 5;
    const safeWorkMin = limitMin < 15 ? 0 : limitMin;
    hours.push({
      hour: h,
      wbgt,
      tg: round1(e.tg),
      tnwb: round1(e.tnwb),
      safeWorkMin,
      limitMin,
      overMin: 60 - exact,
      band: bandFor(safeWorkMin),
      scheduled: false,
      usual: h >= usualStart && h < usualEnd,
    });
  }

  const ok = (h: number) => hours[h].safeWorkMin >= MIN_SCHEDULABLE_MIN;
  const prefixMin = [0];
  const prefixHeat = [0];
  for (let h = 0; h < 24; h++) {
    prefixMin.push(prefixMin[h] + hours[h].safeWorkMin);
    prefixHeat.push(prefixHeat[h] + hours[h].wbgt);
  }
  // runs of consecutive schedulable hours inside the allowed window
  const isRun = (s: number, e: number) => {
    for (let h = s; h < e; h++) if (!ok(h)) return false;
    return true;
  };
  const runsOfAtLeast = (minHours: number) => {
    const out: Block[] = [];
    for (let s = earliest; s < latest; s++) {
      for (let e = s + minHours; e <= latest; e++) {
        if (!isRun(s, e)) break;
        out.push({ start: s, end: e });
      }
    }
    return out;
  };
  const longRuns = runsOfAtLeast(MIN_BLOCK_HOURS);
  const allRuns = runsOfAtLeast(1);
  const score = (blocks: Block[]): Candidate => {
    let productive = 0;
    let onSite = 0;
    let heat = 0;
    for (const b of blocks) {
      productive += prefixMin[b.end] - prefixMin[b.start];
      onSite += b.end - b.start;
      heat += prefixHeat[b.end] - prefixHeat[b.start];
    }
    return { blocks, productive, onSite, heat: onSite ? heat / onSite : 0 };
  };

  // Every schedule of up to `count` blocks from `runs`, with a real break of at least one hour between blocks.
  let best: Candidate | null = null;
  const search = (runs: Block[], count: number, chosen: Block[], from: number) => {
    if (chosen.length > 0) {
      const c = score(chosen);
      if (better(c, best, target)) best = c;
    }
    if (chosen.length === count) return;
    for (let i = from; i < runs.length; i++) {
      const b = runs[i];
      if (chosen.length > 0 && b.start <= chosen[chosen.length - 1].end) continue;
      search(runs, count, [...chosen, b], i + 1);
    }
  };
  const meets = () => best !== null && (best as Candidate).productive >= target;
  // 1. one or two blocks of at least two hours
  search(longRuns, 2, [], 0);
  // 2. only when that cannot deliver the job: one-hour blocks too, and up to three blocks
  if (!meets()) search(allRuns, MAX_BLOCKS, [], 0);
  const chosenPlan = best as Candidate | null;

  const blocks = chosenPlan ? chosenPlan.blocks : [];
  for (const b of blocks) for (let h = b.start; h < b.end; h++) hours[h].scheduled = true;
  const productiveMin = chosenPlan ? chosenPlan.productive : 0;
  const onSiteHours = chosenPlan ? chosenPlan.onSite : 0;

  let usualOver = 0;
  let usualSafeMin = 0;
  for (let h = usualStart; h < usualEnd; h++) {
    usualOver += hours[h].overMin;
    usualSafeMin += hours[h].safeWorkMin;
  }
  const usualUnsafeMin = Math.round(usualOver);
  const usualClaimedMin = (usualEnd - usualStart) * 60;

  let peakHour = 0;
  for (let h = 1; h < 24; h++) if (hours[h].wbgt > hours[peakHour].wbgt) peakHour = h;

  // Water: one cup (about 0.25 L) every 20 minutes in the heat is 0.75 L an hour; 0.5 L an hour on cool hours.
  let litresPerWorker = 0;
  for (const h of hours) if (h.scheduled) litresPerWorker += h.wbgt >= 25 ? 0.75 : 0.5;

  return {
    hours,
    blocks,
    productiveMin,
    shortfallMin: Math.max(0, target - productiveMin),
    onSiteHours,
    peakWbgt: hours[peakHour].wbgt,
    peakHour,
    usualUnsafeMin,
    usualClaimedMin,
    usualSafeMin,
    usualUnsafeWorkerHours: round1((usualOver * crew) / 60),
    waterLitres: Math.ceil(litresPerWorker * crew),
    crewNeeded: productiveMin >= target || productiveMin === 0 ? crew : Math.ceil((crew * target) / productiveMin),
  };
}

/** buildPlan for the UI: null instead of an exception when the inputs cannot be used. */
export function tryBuildPlan(input: PlanInput): Plan | null {
  try {
    return buildPlan(input);
  } catch {
    return null;
  }
}

/** What the crew page needs of a plan: the blocks and the safe minutes of each hour. */
export interface SentHour {
  hour: number;
  safeWorkMin: number;
  band: Band;
  scheduled: boolean;
}

export interface SentPlan {
  blocks: Block[];
  hours: SentHour[];
  peakHour: number;
  productiveMin: number;
}

/** The plan as the supervisor saw and sent it, stored with the saved plan (`plans.plan_snapshot`). */
export interface PlanSnapshot {
  v: 1;
  model: string;
  blocks: [number, number][];
  safe: number[];
  peak: number;
}

export function toSnapshot(plan: Plan): PlanSnapshot {
  return {
    v: 1,
    model: MODEL_VERSION,
    blocks: plan.blocks.map((b) => [b.start, b.end]),
    safe: plan.hours.map((h) => h.safeWorkMin),
    peak: plan.peakHour,
  };
}

/** Rebuild the sent plan from a stored snapshot; null if the snapshot is not one this app could have written. */
export function planFromSnapshot(raw: unknown): SentPlan | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const int = (v: unknown, lo: number, hi: number) => typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;
  if (r.v !== 1 || !Array.isArray(r.blocks) || !Array.isArray(r.safe) || r.safe.length !== 24 || !int(r.peak, 0, 23)) return null;
  if (r.blocks.length > MAX_BLOCKS) return null;
  if (!r.safe.every((m) => int(m, 0, 60) && (m as number) % 5 === 0 && ((m as number) === 0 || (m as number) >= 15))) return null;
  const blocks: Block[] = [];
  let prevEnd = -1;
  for (const b of r.blocks) {
    if (!Array.isArray(b) || b.length !== 2 || !int(b[0], 0, 23) || !int(b[1], 1, 24)) return null;
    const [start, end] = b as [number, number];
    if (end <= start || start <= prevEnd) return null;
    blocks.push({ start, end });
    prevEnd = end;
  }
  const safe = r.safe as number[];
  const hours: SentHour[] = safe.map((m, hour) => ({
    hour,
    safeWorkMin: m,
    band: bandFor(m),
    scheduled: blocks.some((b) => hour >= b.start && hour < b.end),
  }));
  // a scheduled hour always has at least 15 minutes of work: anything else was not written by this app
  if (hours.some((h) => h.scheduled && h.safeWorkMin === 0)) return null;
  const productiveMin = hours.filter((h) => h.scheduled).reduce((sum, h) => sum + h.safeWorkMin, 0);
  return { blocks, hours, peakHour: r.peak as number, productiveMin };
}
