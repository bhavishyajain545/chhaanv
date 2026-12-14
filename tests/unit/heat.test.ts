import { describe, expect, it } from "vitest";
import {
  METABOLIC_W, allowedMetabolic, bandFor, buildPlan, estimateGlobeTemp, estimateWbgt, hourConditions,
  limitFor, limitMinutes, naturalWetBulbAllowance, safeWorkMinutes, type PlanInput, type WeatherDay,
} from "../../src/lib/heat";
import delhi from "../../src/data/replay/delhi.json";
import chennai from "../../src/data/replay/chennai.json";

const day = (d: typeof delhi): WeatherDay => ({
  t: d.hourly.temperature_2m, rh: d.hourly.relative_humidity_2m, tw: d.hourly.wet_bulb_temperature_2m,
  sr: d.hourly.shortwave_radiation, ws: d.hourly.wind_speed_10m,
});
const flat = (t: number, rh: number, tw: number, sr = 0): WeatherDay => ({
  t: Array(24).fill(t), rh: Array(24).fill(rh), tw: Array(24).fill(tw), sr: Array(24).fill(sr), ws: Array(24).fill(5),
});
/** a day that is cool except for the listed hot hours */
const mixed = (hot: number[]): WeatherDay => {
  const w = flat(22, 50, 16);
  for (const h of hot) { w.t[h] = 42; w.tw[h] = 34; w.rh[h] = 60; }
  return w;
};
const base = (weather: WeatherDay, over: Partial<PlanInput> = {}): PlanInput => ({
  weather, workload: "moderate", inShade: false, acclimatised: true, targetMinutes: 420,
  earliest: 5, latest: 21, usualStart: 9, usualEnd: 17, crewSize: 12, ...over,
});

describe("NIOSH limits", () => {
  it("matches published REL anchor points", () => {
    expect(limitFor(115, true)).toBeCloseTo(33.0, 1);
    expect(limitFor(300, true)).toBeCloseTo(28.2, 1);
    expect(limitFor(415, true)).toBeCloseTo(26.6, 1);
  });
  it("RAL is stricter than REL for the same work", () => {
    for (const m of [180, 300, 415, 520]) expect(limitFor(m, false)).toBeLessThan(limitFor(m, true));
  });
  it("allowedMetabolic inverts limitFor", () => {
    for (const acc of [true, false]) for (const m of [150, 300, 500])
      expect(allowedMetabolic(limitFor(m, acc), acc)).toBeCloseTo(m, 6);
  });
});

describe("safeWorkMinutes", () => {
  it("allows a full hour below the limit and nothing above the resting ceiling", () => {
    expect(safeWorkMinutes(25, "moderate", true)).toBe(60);
    expect(safeWorkMinutes(33.5, "moderate", true)).toBe(0);
    expect(safeWorkMinutes(NaN, "moderate", true)).toBe(0);
  });
  it("never increases as WBGT rises, for every workload", () => {
    for (const wl of ["light", "moderate", "heavy", "very_heavy"] as const) for (const acc of [true, false]) {
      let prev = 60;
      for (let w = 20; w <= 36; w += 0.1) { const m = safeWorkMinutes(w, wl, acc); expect(m).toBeLessThanOrEqual(prev); prev = m; }
    }
  });
  it("is stricter for heavier work and for new workers", () => {
    expect(safeWorkMinutes(29.5, "heavy", true)).toBeLessThan(safeWorkMinutes(29.5, "light", true));
    expect(safeWorkMinutes(29, "moderate", false)).toBeLessThanOrEqual(safeWorkMinutes(29, "moderate", true));
  });
  it("keeps the hourly average metabolic rate within the limit, for every workload and crew type", () => {
    for (const wl of ["light", "moderate", "heavy", "very_heavy"] as const) for (const acc of [true, false])
      for (let w = 24; w < 34; w += 0.1) {
        const min = safeWorkMinutes(w, wl, acc);
        const avg = (min * METABOLIC_W[wl] + (60 - min) * METABOLIC_W.rest) / 60;
        if (min > 0) expect(limitFor(avg, acc)).toBeGreaterThanOrEqual(w - 1e-6);
      }
  });
  it("only returns 0 or 15..60 in steps of 5; limitMinutes keeps the minutes under 15", () => {
    for (let w = 20; w < 36; w += 0.05) {
      const m = safeWorkMinutes(w, "moderate", true); const raw = limitMinutes(w, "moderate", true);
      expect(m % 5).toBe(0); expect(m === 0 || m >= 15).toBe(true); expect(m).toBe(raw < 15 ? 0 : raw);
    }
  });
});

describe("WBGT estimate", () => {
  it("globe equals air temperature with no sun and is hotter in sun", () => {
    expect(estimateGlobeTemp(30, 50, 0)).toBe(30);
    expect(estimateGlobeTemp(40, 20, 800)).toBeGreaterThan(50);
    expect(estimateGlobeTemp(5, 90, 50)).toBeGreaterThanOrEqual(5);
  });
  it("shade lowers WBGT in daytime and changes nothing at night", () => {
    expect(estimateWbgt(42, 20, 25, 800, true)).toBeLessThan(estimateWbgt(42, 20, 25, 800, false));
    expect(estimateWbgt(30, 60, 25, 0, true)).toBe(estimateWbgt(30, 60, 25, 0, false));
  });
  it("still air in sun is rated hotter than a breeze; the allowance is 0..2 °C and absent in shade or at night", () => {
    expect(estimateWbgt(40, 30, 26, 800, false, 2)).toBeGreaterThan(estimateWbgt(40, 30, 26, 800, false, 20));
    expect(naturalWetBulbAllowance(1000, 0, false)).toBe(2);
    expect(naturalWetBulbAllowance(1000, 30, false)).toBe(1);
    expect(naturalWetBulbAllowance(800, 0, true)).toBe(0);
    expect(naturalWetBulbAllowance(0, 0, false)).toBe(0);
    for (let sr = 0; sr <= 1200; sr += 100) for (let ws = 0; ws <= 40; ws += 4) {
      const a = naturalWetBulbAllowance(sr, ws, false); expect(a).toBeGreaterThanOrEqual(0); expect(a).toBeLessThanOrEqual(2);
    }
  });
  it("judges a working hour on its hotter end and on the radiation of that hour", () => {
    const d = day(delhi); const c = hourConditions(d, 7);
    expect(c.t).toBe(Math.max(d.t[7], d.t[8])); expect(c.tw).toBe(Math.max(d.tw[7], d.tw[8]));
    expect(c.sr).toBe(d.sr[8]); expect(hourConditions(d, 23).sr).toBe(d.sr[23]);
    // a warming morning must not be rated cooler than its start-of-hour reading
    expect(buildPlan(base(d)).hours[7].wbgt).toBeGreaterThanOrEqual(estimateWbgt(d.t[7], d.rh[7], d.tw[7], d.sr[7], false, d.ws[7]));
  });
  it("gives a plausible extreme value for the Delhi 2024 heat wave afternoon", () => {
    const p = buildPlan(base(day(delhi)));
    expect(p.peakWbgt).toBeGreaterThan(31); expect(p.peakWbgt).toBeLessThan(37);
    expect(p.peakHour).toBeGreaterThanOrEqual(10); expect(p.peakHour).toBeLessThanOrEqual(16);
  });
});

describe("buildPlan", () => {
  it("cool day: one block, exactly the hours needed, nothing over the limit", () => {
    const p = buildPlan(base(flat(22, 50, 16)));
    expect(p.blocks).toEqual([{ start: 5, end: 12 }]); expect(p.shortfallMin).toBe(0); expect(p.usualUnsafeMin).toBe(0);
    expect(p.usualUnsafeWorkerHours).toBe(0); expect(p.onSiteHours).toBe(7); expect(p.productiveMin).toBe(420);
    expect(p.crewNeeded).toBe(12); expect(p.waterLitres).toBe(Math.ceil(7 * 0.5 * 12));
  });
  it("Delhi heat wave in full sun: exact plan, and an honest shortfall", () => {
    const p = buildPlan(base(day(delhi)));
    expect(p.blocks).toEqual([{ start: 5, end: 7 }, { start: 18, end: 21 }]);
    expect(p.productiveMin).toBe(270); expect(p.shortfallMin).toBe(150); expect(p.crewNeeded).toBe(19);
    expect(p.usualUnsafeMin).toBe(440); expect(p.usualUnsafeWorkerHours).toBe(88);
    for (const h of p.hours) if (h.scheduled) expect(h.safeWorkMin).toBeGreaterThanOrEqual(30);
    expect(p.hours[p.peakHour].scheduled).toBe(false);
  });
  it("Delhi heat wave under shade: the whole job fits", () => {
    const p = buildPlan(base(day(delhi), { inShade: true }));
    expect(p.blocks).toEqual([{ start: 5, end: 10 }, { start: 13, end: 17 }]);
    expect(p.shortfallMin).toBe(0); expect(p.crewNeeded).toBe(12); expect(p.usualUnsafeWorkerHours).toBe(42);
  });
  it("the usual-shift figure describes the usual shift only: it does not change with the plan window", () => {
    const a = buildPlan(base(day(delhi))); const b = buildPlan(base(day(delhi), { earliest: 12, latest: 14, targetMinutes: 60 }));
    expect(b.usualUnsafeWorkerHours).toBe(a.usualUnsafeWorkerHours); expect(b.blocks).toEqual([]);
  });
  it("time over the limit counts only the minutes beyond it, even in a stop hour", () => {
    // find a night-time wet-bulb where 10 minutes of work are within the limit: a stop hour, but only 50 minutes are over
    let tw = 28; let p = buildPlan(base(flat(30, 50, tw), { usualStart: 9, usualEnd: 10 }));
    while (p.hours[9].limitMin !== 10 && tw < 36) { tw += 0.02; p = buildPlan(base(flat(30, 50, tw), { usualStart: 9, usualEnd: 10 })); }
    expect(p.hours[9].safeWorkMin).toBe(0);
    expect(p.hours[9].limitMin).toBe(10); expect(p.usualUnsafeMin).toBe(50);
  });
  it("blocks stay inside the window, ordered, separated by a break, on every replay and workload", () => {
    for (const src of [delhi, chennai]) for (const wl of ["light", "moderate", "heavy", "very_heavy"] as const) {
      const p = buildPlan(base(day(src), { workload: wl, earliest: 4, latest: 22 }));
      let prevEnd = -1;
      for (const b of p.blocks) {
        expect(b.start).toBeGreaterThanOrEqual(4); expect(b.end).toBeLessThanOrEqual(22);
        expect(b.end).toBeGreaterThan(b.start); expect(b.start).toBeGreaterThan(prevEnd); prevEnd = b.end;
      }
      expect(p.blocks.length).toBeLessThanOrEqual(2);
      expect(p.hours.filter((h) => h.scheduled).length).toBe(p.onSiteHours);
      expect(p.productiveMin).toBe(p.hours.filter((h) => h.scheduled).reduce((s, h) => s + h.safeWorkMin, 0));
    }
  });
  it("a one-hour window on a cool day gives a one-hour plan, not 'no safe hours'", () => {
    for (const [earliest, latest] of [[23, 24], [8, 9], [0, 1]]) {
      const p = buildPlan(base(flat(22, 50, 16), { earliest, latest, targetMinutes: 60 }));
      expect(p.blocks).toEqual([{ start: earliest, end: latest }]); expect(p.shortfallMin).toBe(0);
    }
  });
  it("isolated safe hours are used when no longer block exists", () => {
    // an hour is judged on both of its ends, so hours 6 and 10 are the only safe ones here
    const p = buildPlan(base(mixed([8, 9, 12, 13]), { earliest: 6, latest: 12, targetMinutes: 120 }));
    expect(p.blocks).toEqual([{ start: 6, end: 7 }, { start: 10, end: 11 }]);
    for (const h of p.hours) if (h.scheduled) expect(h.safeWorkMin).toBe(60);
  });
  it("prefers the shortest day, then one block, then the earlier start", () => {
    const p = buildPlan(base(flat(22, 50, 16), { targetMinutes: 240, earliest: 6, latest: 20 }));
    expect(p.blocks).toEqual([{ start: 6, end: 10 }]);
  });
  it("reports a shortfall instead of scheduling unsafe hours", () => {
    const p = buildPlan(base(flat(40, 70, 34, 600), { workload: "heavy" }));
    expect(p.blocks).toHaveLength(0); expect(p.productiveMin).toBe(0); expect(p.shortfallMin).toBe(420);
    expect(p.waterLitres).toBe(0); expect(p.crewNeeded).toBe(12); expect(p.usualUnsafeMin).toBe(480);
  });
  it("water follows the cup-every-20-minutes rule on warm hours", () => {
    const p = buildPlan(base(flat(34, 60, 27), { workload: "light" })); // WBGT about 29: full work for light, but warm
    expect(p.hours[10].safeWorkMin).toBe(60);
    expect(p.waterLitres).toBe(Math.ceil(p.onSiteHours * 0.75 * 12));
  });
  it("new workers get an equal or more cautious plan", () => {
    const a = buildPlan(base(day(chennai))); const b = buildPlan(base(day(chennai), { acclimatised: false }));
    for (let h = 0; h < 24; h++) expect(b.hours[h].safeWorkMin).toBeLessThanOrEqual(a.hours[h].safeWorkMin);
  });
  it("clamps hostile input to sane values", () => {
    const p = buildPlan(base(day(delhi), { earliest: -5, latest: 99, usualStart: 30, usualEnd: -2, crewSize: -4, targetMinutes: 1e9 }));
    expect(p.hours).toHaveLength(24); expect(p.hours.filter((h) => h.usual).map((h) => h.hour)).toEqual([23]);
    expect(p.usualUnsafeWorkerHours).toBe(Math.round((p.usualUnsafeMin / 60) * 10) / 10); // crew clamped to 1
    expect(p.shortfallMin).toBe(960 - p.productiveMin);
  });
  it("rejects malformed weather", () => {
    expect(() => buildPlan(base({ ...flat(30, 50, 24), t: [1, 2, 3] }))).toThrow();
    expect(() => buildPlan(base({ ...flat(30, 50, 24), tw: Array(24).fill(NaN) }))).toThrow();
  });
  it("is deterministic", () => { expect(buildPlan(base(day(delhi)))).toEqual(buildPlan(base(day(delhi)))); });
  it("bands", () => {
    expect(bandFor(60)).toBe("safe"); expect(bandFor(45)).toBe("caution"); expect(bandFor(20)).toBe("high"); expect(bandFor(0)).toBe("stop");
  });
});
