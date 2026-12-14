/**
 * Heat engine: turns an hourly weather day into a work/rest plan.
 *
 * Method (all public-domain sources, see /method):
 *  - Outdoor WBGT = 0.7·Tnwb + 0.2·Tg + 0.1·Ta   (ISO 7243). In shade, Tg ≈ Ta.
 *  - Tnwb (natural wet-bulb) is the forecast's psychrometric wet-bulb temperature plus a
 *    safety allowance of up to 2 °C in strong sun and still air (it runs warmer than the
 *    psychrometric value there); the allowance halves in wind above 3 m/s.
 *  - Tg (globe) is estimated from air temperature, humidity and solar radiation.
 *  - Each working hour h→h+1 is judged on the hotter of its two ends, and on the solar
 *    radiation averaged over that hour, so a fast-warming morning is not under-rated.
 *  - Limits are the NIOSH (2016) Recommended Exposure/Alert Limits:
 *      REL = 56.7 − 11.5·log10(M)   acclimatised workers
 *      RAL = 59.9 − 14.1·log10(M)   new / unacclimatised workers
 *    where M is the hourly time-weighted metabolic rate in watts.
 *  - The largest share of an hour a crew may work is the share that keeps the
 *    time-weighted M under the limit for that hour's WBGT.
 *
 * WBGT here is an estimate from forecast data, not a measurement on site.
 */

export type Workload = "light" | "moderate" | "heavy" | "very_heavy";

/** Metabolic rates in watts (NIOSH 2016, Table 8-1 categories). */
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
  t: number[]; // air temperature °C
  rh: number[]; // relative humidity %
  tw: number[]; // wet-bulb temperature °C
  sr: number[]; // shortwave radiation W/m²
  ws: number[]; // wind speed km/h
}

export interface PlanInput {
  weather: WeatherDay;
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
  wbgt: number;
  /** minutes of safe work in this hour (0-60, steps of 5; under 15 is given as 0 = stop) */
  safeWorkMin: number;
  /** the same before the "under 15 minutes means stop" rule, used to count time over the limit */
  limitMin: number;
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

/**
 * Globe temperature estimate (°C) in full sun.
 * Regression of Hajizadeh et al. (2017) on air temperature, humidity and solar
 * radiation, faded in with radiation so that it equals air temperature at night.
 */
export function estimateGlobeTemp(ta: number, rh: number, sr: number): number {
  if (!(sr > 0)) return ta;
  const regression = 0.01498 * sr + 1.184 * ta - 0.0789 * rh - 2.739;
  const sun = clamp(sr / 150, 0, 1);
  return Math.max(ta, ta + (regression - ta) * sun);
}

/**
 * Allowance (°C) added to the psychrometric wet-bulb temperature to stand in for the natural
 * wet-bulb temperature: up to 2 °C in strong sun with still air, half of that in wind above
 * 3 m/s, nothing in shade or at night. A deliberate safety margin, not a published formula.
 */
export function naturalWetBulbAllowance(sr: number, windKmh: number, inShade: boolean): number {
  if (inShade || !(sr > 0)) return 0;
  const sun = clamp(sr / 800, 0, 1);
  const v = Math.max(0, windKmh) / 3.6; // m/s
  const still = clamp(1 - (v - 1) / 4, 0.5, 1); // 1 up to 1 m/s, 0.5 from 3 m/s
  return 2 * sun * still;
}

export function estimateWbgt(ta: number, rh: number, tw: number, sr: number, inShade: boolean, windKmh = 10): number {
  const tg = inShade ? ta : estimateGlobeTemp(ta, rh, sr);
  const tnwb = tw + naturalWetBulbAllowance(sr, windKmh, inShade);
  return round1(0.7 * tnwb + 0.2 * tg + 0.1 * ta);
}

/** Weather for the working hour h→h+1: the hotter end for temperature, the hour's own mean radiation. */
export function hourConditions(w: WeatherDay, h: number) {
  const n = Math.min(h + 1, 23);
  return {
    t: Math.max(w.t[h], w.t[n]),
    tw: Math.max(w.tw[h], w.tw[n]),
    rh: Math.min(w.rh[h], w.rh[n]),
    sr: w.sr[n], // Open-Meteo radiation at n is the mean of the hour that ends at n
    ws: Math.min(w.ws[h], w.ws[n]),
  };
}

/** NIOSH limit (°C WBGT) for a time-weighted metabolic rate in watts. */
export function limitFor(metabolicW: number, acclimatised: boolean): number {
  const m = Math.max(metabolicW, 1);
  return acclimatised ? 56.7 - 11.5 * Math.log10(m) : 59.9 - 14.1 * Math.log10(m);
}

/** Highest time-weighted metabolic rate (W) allowed at a WBGT. Inverse of limitFor. */
export function allowedMetabolic(wbgt: number, acclimatised: boolean): number {
  return acclimatised ? Math.pow(10, (56.7 - wbgt) / 11.5) : Math.pow(10, (59.9 - wbgt) / 14.1);
}

/**
 * Minutes of work per hour that keep the hourly average metabolic rate within
 * the limit, rounded down to 5 minutes. Under 15 minutes is treated as "stop".
 */
export function safeWorkMinutes(wbgt: number, workload: Workload, acclimatised: boolean): number {
  const minutes = limitMinutes(wbgt, workload, acclimatised);
  return minutes < 15 ? 0 : minutes;
}

/** Work minutes per hour within the limit, rounded down to 5, without the "under 15 means stop" rule. */
export function limitMinutes(wbgt: number, workload: Workload, acclimatised: boolean): number {
  if (!Number.isFinite(wbgt)) return 0;
  const mWork = METABOLIC_W[workload];
  const mRest = METABOLIC_W.rest;
  const allowed = allowedMetabolic(wbgt, acclimatised);
  const fraction = clamp((allowed - mRest) / (mWork - mRest), 0, 1);
  return Math.floor((fraction * 60 + 1e-9) / 5) * 5;
}

export function bandFor(safeWorkMin: number): Band {
  if (safeWorkMin >= 60) return "safe";
  if (safeWorkMin >= 45) return "caution";
  if (safeWorkMin >= 15) return "high";
  return "stop";
}

/** Minimum minutes of work in an hour for it to be worth keeping people on site. */
export const MIN_SCHEDULABLE_MIN = 30;
/** A block shorter than this is not worth travelling for; 1-hour blocks are used only when nothing longer exists. */
const MIN_BLOCK_HOURS = 2;

function validDay(w: WeatherDay): boolean {
  return [w.t, w.rh, w.tw, w.sr, w.ws].every(
    (a) => Array.isArray(a) && a.length === 24 && a.every((v) => typeof v === "number" && Number.isFinite(v)),
  );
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
    // neither meets the target: most productive first, then shortest day
    if (a.productive !== b.productive) return a.productive > b.productive;
    if (a.onSite !== b.onSite) return a.onSite < b.onSite;
    return a.blocks.length < b.blocks.length;
  }
  // both meet the target: shortest day on site, then one block over two,
  // then the cooler hours, then the earlier start
  if (a.onSite !== b.onSite) return a.onSite < b.onSite;
  if (a.blocks.length !== b.blocks.length) return a.blocks.length < b.blocks.length;
  if (Math.abs(a.heat - b.heat) > 1e-6) return a.heat < b.heat;
  return a.blocks[0].start < b.blocks[0].start;
}

export function buildPlan(input: PlanInput): Plan {
  if (!validDay(input.weather)) throw new Error("Weather day must have 24 finite hourly values per field");
  const earliest = clamp(Math.round(input.earliest), 0, 23);
  const latest = clamp(Math.round(input.latest), earliest + 1, 24);
  const usualStart = clamp(Math.round(input.usualStart), 0, 23);
  const usualEnd = clamp(Math.round(input.usualEnd), usualStart + 1, 24);
  const target = clamp(Math.round(input.targetMinutes), 30, 16 * 60);
  const crew = clamp(Math.round(input.crewSize), 1, 5000);
  const w = input.weather;

  const hours: HourPlan[] = [];
  for (let h = 0; h < 24; h++) {
    const c = hourConditions(w, h);
    const wbgt = estimateWbgt(c.t, c.rh, c.tw, c.sr, input.inShade, c.ws);
    const limitMin = limitMinutes(wbgt, input.workload, input.acclimatised);
    const safeWorkMin = limitMin < 15 ? 0 : limitMin;
    hours.push({
      hour: h,
      wbgt,
      safeWorkMin,
      limitMin,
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
  let singles = runsOfAtLeast(MIN_BLOCK_HOURS);
  if (singles.length === 0) singles = runsOfAtLeast(1); // a short window or isolated safe hours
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

  let best: Candidate | null = null;
  for (const a of singles) {
    const c = score([a]);
    if (better(c, best, target)) best = c;
  }
  for (const a of singles) {
    for (const b of singles) {
      if (b.start <= a.end) continue; // need a real break of at least one hour between blocks
      const c = score([a, b]);
      if (better(c, best, target)) best = c;
    }
  }

  const blocks = best ? best.blocks : [];
  for (const b of blocks) for (let h = b.start; h < b.end; h++) hours[h].scheduled = true;
  const productiveMin = best ? best.productive : 0;
  const onSiteHours = best ? best.onSite : 0;

  let usualUnsafeMin = 0;
  let usualSafeMin = 0;
  for (let h = usualStart; h < usualEnd; h++) {
    usualUnsafeMin += 60 - hours[h].limitMin;
    usualSafeMin += hours[h].safeWorkMin;
  }
  const usualClaimedMin = (usualEnd - usualStart) * 60;

  let peakHour = 0;
  for (let h = 1; h < 24; h++) if (hours[h].wbgt > hours[peakHour].wbgt) peakHour = h;

  // Water: 1 cup (≈0.25 L) every 20 min in the heat → 0.75 L/h (NIOSH/OSHA guidance); 0.5 L/h on cool hours.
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
    usualUnsafeWorkerHours: round1((usualUnsafeMin * crew) / 60),
    waterLitres: Math.ceil(litresPerWorker * crew),
    crewNeeded: productiveMin >= target || productiveMin === 0 ? crew : Math.ceil((crew * target) / productiveMin),
  };
}
