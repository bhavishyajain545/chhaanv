import { describe, expect, it } from "vitest";
import {
  allowedMetabolic, bandFor, buildPlan, estimateHour, exactLimitMinutes, limitFor, limitMinutes, planFromSnapshot, safeWorkMinutes,
  timeWeightedMetabolic, toSnapshot, tryBuildPlan, utcOffsetSeconds, type PlanInput, type WeatherDay,
} from "../../src/lib/heat";
import { calcWbgt } from "../../src/lib/liljegren";
import { REPLAYS } from "../../src/lib/weather";

const delhi = REPLAYS.find((r) => r.id === "delhi-2024")!;
const kolkata = REPLAYS.find((r) => r.id === "kolkata-2024")!;
const chennai = REPLAYS.find((r) => r.id === "chennai-2024")!;

/** A day with the same air everywhere and no sunshine reaching the ground: WBGT is set by t and rh alone. */
const flat = (t: number, rh: number, sr = 0): WeatherDay => ({
  t: Array(24).fill(t), rh: Array(24).fill(rh), tw: Array(24).fill(t - 5), sr: Array(24).fill(sr), ws: Array(24).fill(8), p: Array(24).fill(1000), off: 19800,
});
const COOL: [number, number] = [24, 40];
const HOT: [number, number] = [42, 60];
const EXTREME: [number, number] = [50, 90];
/**
 * Cool except for the readings at the listed clock hours, which are so extreme that both hours touching
 * each reading are unworkable (an hour is judged on the mean of the readings at its two ends).
 */
const mixed = (extremeReadings: number[]): WeatherDay => {
  const w = flat(...COOL);
  for (const h of extremeReadings) { w.t[h] = EXTREME[0]; w.rh[h] = EXTREME[1]; }
  return w;
};
const base = (weather: WeatherDay, over: Partial<PlanInput> = {}): PlanInput => ({
  weather, lat: 28.61, lon: 77.21, date: "2024-05-29", workload: "moderate", inShade: false, acclimatised: true, targetMinutes: 420,
  earliest: 5, latest: 21, usualStart: 9, usualEnd: 17, crewSize: 12, ...over,
});
const replay = (r: typeof delhi, over: Partial<PlanInput> = {}) => base(r.weather, { lat: r.place.lat, lon: r.place.lon, date: r.date, ...over });

describe("NIOSH limits", () => {
  it("reproduces the published worked examples", () => {
    // Professional Safety (ASSP), August 2022, "Math Toolbox": TLV = NIOSH REL, action limit = NIOSH RAL
    expect(limitFor(270, true)).toBeCloseTo(28.74, 2);
    expect(limitFor(481, true)).toBeCloseTo(25.86, 2);
    expect(limitFor(270, false)).toBeCloseTo(25.62, 2);
    expect(limitFor(115, false)).toBeCloseTo(30.84, 2);
  });
  it("RAL is stricter than REL for the same work", () => {
    for (const m of [115, 180, 300, 415, 520]) expect(limitFor(m, false)).toBeLessThan(limitFor(m, true));
  });
  it("allowedMetabolic inverts limitFor", () => {
    for (const acc of [true, false]) for (const m of [150, 300, 500])
      expect(allowedMetabolic(limitFor(m, acc), acc)).toBeCloseTo(m, 6);
  });
  it("time-weights work and rest the way the limits are defined", () => {
    // Hess et al. (2025) describe the average as work rate x share of time working + resting rate x share resting
    expect(timeWeightedMetabolic(30, "heavy")).toBeCloseTo(0.5 * 415 + 0.5 * 115, 9);
    expect(timeWeightedMetabolic(60, "moderate")).toBe(300);
    expect(timeWeightedMetabolic(0, "very_heavy")).toBe(115);
    expect(timeWeightedMetabolic(45, "light")).toBeCloseTo(0.75 * 180 + 0.25 * 115, 9);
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
  it("keeps the hour's time-weighted metabolic rate within the limit, for every workload and crew type", () => {
    for (const wl of ["light", "moderate", "heavy", "very_heavy"] as const) for (const acc of [true, false])
      for (let w = 24; w < 34; w += 0.1) {
        const min = safeWorkMinutes(w, wl, acc);
        if (min > 0) expect(limitFor(timeWeightedMetabolic(min, wl), acc)).toBeGreaterThanOrEqual(w - 1e-6);
        // and five more minutes of work would break it (unless the hour is already full)
        const raw = limitMinutes(w, wl, acc);
        if (raw < 60) expect(limitFor(timeWeightedMetabolic(raw + 5, wl), acc)).toBeLessThan(w + 1e-6);
      }
  });
  it("only returns 0 or 15..60 in steps of 5; limitMinutes keeps the minutes under 15", () => {
    for (let w = 20; w < 36; w += 0.05) {
      const m = safeWorkMinutes(w, "moderate", true); const raw = limitMinutes(w, "moderate", true);
      expect(m % 5).toBe(0); expect(m === 0 || m >= 15).toBe(true); expect(m).toBe(raw < 15 ? 0 : raw);
    }
  });
  it("names the bands", () => {
    expect(bandFor(60)).toBe("safe"); expect(bandFor(45)).toBe("caution"); expect(bandFor(20)).toBe("high"); expect(bandFor(0)).toBe("stop");
  });
});

describe("hourly WBGT estimate", () => {
  const place = { lat: delhi.place.lat, lon: delhi.place.lon, date: delhi.date };

  it("uses the mean of the two ends of the hour and the radiation of that hour", () => {
    const e = estimateHour(delhi.weather, 12, place, false);
    expect(e.tair).toBeCloseTo((delhi.weather.t[12] + delhi.weather.t[13]) / 2, 9);
    expect(e.rh).toBeCloseTo((delhi.weather.rh[12] + delhi.weather.rh[13]) / 2, 9);
    expect(e.pres).toBeCloseTo((delhi.weather.p![12] + delhi.weather.p![13]) / 2, 9);
    expect(e.solar).toBeCloseTo(delhi.weather.sr[13], 6); // the forecast value at 13:00 is the mean of 12:00-13:00
    expect(e.wind2m).toBeLessThan((delhi.weather.ws[12] + delhi.weather.ws[13]) / 2 / 3.6); // 10 m wind brought down to 2 m
  });

  it("agrees with the instantaneous model at the middle of a midday hour", () => {
    for (const r of REPLAYS) for (const h of [10, 11, 12, 13]) {
      const e = estimateHour(r.weather, h, { lat: r.place.lat, lon: r.place.lon, date: r.date }, false);
      const [y, m, d] = r.date.split("-").map(Number);
      // an independent path: the raw readings, the 10 m wind brought down by calcWbgt itself, the sun at mid-hour
      const mean = (a: number[]) => (a[h] + a[h + 1]) / 2;
      const mid = calcWbgt({
        utcMs: Date.UTC(y, m - 1, d, h, 30) - r.weather.off! * 1000, lat: r.place.lat, lon: r.place.lon,
        solar: r.weather.sr[h + 1], pres: mean(r.weather.p!), tair: mean(r.weather.t), rh: mean(r.weather.rh),
        speed: mean(r.weather.ws) / 3.6, zspeed: 10, dT: -1, urban: true,
      });
      expect(Math.abs(e.wbgt - mid.wbgt)).toBeLessThan(0.15);
    }
  });

  it("gives plausible values for the Delhi heat wave", () => {
    const noon = estimateHour(delhi.weather, 12, place, false);
    expect(noon.tg).toBeGreaterThan(52); expect(noon.tg).toBeLessThan(62); // a black globe in 45 degC air under a May sun
    expect(noon.tnwb).toBeGreaterThan(noon.tpsy); expect(noon.tnwb - noon.tpsy).toBeLessThan(4);
    expect(noon.wbgt).toBeGreaterThan(31); expect(noon.wbgt).toBeLessThan(35);
    const night = estimateHour(delhi.weather, 1, place, false);
    expect(night.solar).toBe(0); expect(night.fdir).toBe(0); expect(night.tg).toBeLessThanOrEqual(night.tair);
    expect(night.wbgt).toBeLessThan(22);
  });

  it("the model's own wet-bulb stays close to the forecast's wet-bulb on all four replay days", () => {
    for (const r of REPLAYS) for (let h = 0; h < 23; h++) {
      const e = estimateHour(r.weather, h, { lat: r.place.lat, lon: r.place.lon, date: r.date }, false);
      expect(Math.abs(e.tpsy - (r.weather.tw[h] + r.weather.tw[h + 1]) / 2), `${r.id} ${h}h`).toBeLessThan(2);
    }
  });

  it("shade removes the sun while it is up, never below air temperature, and changes nothing at night", () => {
    const sun = estimateHour(delhi.weather, 12, place, false);
    const shade = estimateHour(delhi.weather, 12, place, true);
    expect(shade.solar).toBe(0);
    expect(shade.tg).toBeCloseTo(shade.tair, 9);
    expect(shade.tnwb).toBeGreaterThanOrEqual(shade.tpsy);
    expect(sun.wbgt - shade.wbgt).toBeGreaterThan(2.5);
    for (const h of [0, 2, 22]) expect(estimateHour(delhi.weather, h, place, true)).toEqual(estimateHour(delhi.weather, h, place, false));
    for (let h = 0; h < 24; h++) expect(estimateHour(delhi.weather, h, place, true).wbgt).toBeLessThanOrEqual(estimateHour(delhi.weather, h, place, false).wbgt + 0.35);
  });

  it("still air is rated hotter than a breeze under the same sun", () => {
    const calm: WeatherDay = { ...delhi.weather, ws: Array(24).fill(2) };
    const breezy: WeatherDay = { ...delhi.weather, ws: Array(24).fill(30) };
    expect(estimateHour(calm, 12, place, false).wbgt).toBeGreaterThan(estimateHour(breezy, 12, place, false).wbgt + 1);
  });

  it("falls back to sensible values when pressure or the UTC offset is missing", () => {
    const bare: WeatherDay = { t: delhi.weather.t, rh: delhi.weather.rh, tw: delhi.weather.tw, sr: delhi.weather.sr, ws: delhi.weather.ws };
    expect(utcOffsetSeconds(bare, 77.21)).toBe(5 * 3600); // nearest half hour of solar time; the true offset is +5:30
    expect(utcOffsetSeconds(bare, -112.07)).toBe(-7.5 * 3600);
    expect(utcOffsetSeconds({ ...bare, off: 19800 }, 0)).toBe(19800);
    expect(utcOffsetSeconds({ ...bare, off: 999999 }, 15)).toBe(3600);
    const withAll = estimateHour(delhi.weather, 12, place, false);
    const without = estimateHour(bare, 12, place, false);
    expect(without.pres).toBe(1005);
    expect(Math.abs(without.wbgt - withAll.wbgt)).toBeLessThan(0.4);
  });

  it("follows the sun to other longitudes and hemispheres", () => {
    const w = flat(35, 40, 0); w.sr = w.sr.map((_, h) => (h >= 8 && h <= 17 ? 800 : 0));
    const phoenix = estimateHour({ ...w, off: -7 * 3600 }, 12, { lat: 33.45, lon: -112.07, date: "2023-07-20" }, false);
    const alice = estimateHour({ ...w, off: 9.5 * 3600 }, 12, { lat: -23.7, lon: 133.88, date: "2025-01-15" }, false);
    for (const e of [phoenix, alice]) { expect(e.cza).toBeGreaterThan(0.9); expect(e.fdir).toBeGreaterThan(0.4); expect(e.tg).toBeGreaterThan(e.tair + 8); }
    // with the wrong offset the same clock hour is the middle of the night there: no direct beam
    const wrong = estimateHour({ ...w, off: 0 }, 8, { lat: 33.45, lon: -112.07, date: "2023-07-20" }, false);
    expect(wrong.fdir).toBe(0); expect(wrong.cza).toBe(0);
  });
});

describe("buildPlan", () => {
  it("cool day: one block, exactly the hours needed, nothing over the limit", () => {
    const p = buildPlan(base(flat(...COOL)));
    expect(p.blocks).toEqual([{ start: 5, end: 12 }]); expect(p.shortfallMin).toBe(0); expect(p.usualUnsafeMin).toBe(0);
    expect(p.usualUnsafeWorkerHours).toBe(0); expect(p.onSiteHours).toBe(7); expect(p.productiveMin).toBe(420);
    expect(p.crewNeeded).toBe(12); expect(p.waterLitres).toBe(Math.ceil(7 * 0.5 * 12));
  });

  it("Delhi heat wave in open sun: the day's work fits once it is split around the heat", () => {
    const p = buildPlan(replay(delhi));
    expect(p.blocks).toEqual([{ start: 5, end: 8 }, { start: 16, end: 21 }]);
    expect(p.productiveMin).toBe(430); expect(p.shortfallMin).toBe(0); expect(p.crewNeeded).toBe(12);
    // time over the limit is counted to the minute: 6 h 18 min a worker, 75.6 worker-hours for 12
    expect(p.usualUnsafeMin).toBe(378); expect(p.usualUnsafeWorkerHours).toBe(75.6);
    expect(p.peakWbgt).toBe(33.5); expect(p.peakHour).toBe(11);
    for (const h of p.hours) if (h.scheduled) expect(h.safeWorkMin).toBeGreaterThanOrEqual(30);
    expect(p.hours[p.peakHour].scheduled).toBe(false);
  });

  it("Delhi heat wave under shade: most of the usual shift becomes workable", () => {
    const p = buildPlan(replay(delhi, { inShade: true }));
    expect(p.shortfallMin).toBe(0); expect(p.usualUnsafeMin).toBe(78); expect(p.usualUnsafeWorkerHours).toBe(15.7);
    expect(p.peakWbgt).toBeLessThan(30);
  });

  it("humid Kolkata and Chennai: the job does not fit, and the plan says how many workers would finish it", () => {
    // Kolkata: a single safe morning hour is worth the trip only because the evening alone cannot deliver the job
    const k = buildPlan(replay(kolkata));
    expect(k.blocks).toEqual([{ start: 5, end: 6 }, { start: 16, end: 21 }]); expect(k.productiveMin).toBe(290); expect(k.shortfallMin).toBe(130); expect(k.crewNeeded).toBe(18);
    const c = buildPlan(replay(chennai));
    expect(c.blocks).toEqual([{ start: 5, end: 8 }, { start: 18, end: 21 }]); expect(c.shortfallMin).toBe(165); expect(c.crewNeeded).toBe(20);
    expect(c.usualUnsafeWorkerHours).toBe(93.9);
  });

  it("one-hour blocks are used only when longer blocks cannot deliver the job", () => {
    // Delhi with new workers: the full-hour 5-6 am slot is used, and the crew needed drops accordingly
    const n = buildPlan(replay(delhi, { acclimatised: false }));
    expect(n.blocks).toEqual([{ start: 5, end: 6 }, { start: 18, end: 21 }]); expect(n.crewNeeded).toBe(24);
    // when two-hour blocks deliver the job, no one-hour block is added
    for (const r of REPLAYS) for (const inShade of [false, true]) {
      const p = buildPlan(replay(r, { inShade }));
      if (p.shortfallMin === 0) for (const b of p.blocks) expect(b.end - b.start).toBeGreaterThanOrEqual(2);
    }
  });

  it("new workers on the humid days get no plan at all rather than an unsafe one", () => {
    for (const r of [kolkata, chennai]) {
      const p = buildPlan(replay(r, { acclimatised: false }));
      expect(p.blocks).toEqual([]); expect(p.productiveMin).toBe(0); expect(p.waterLitres).toBe(0); expect(p.crewNeeded).toBe(12);
    }
  });

  it("the usual-shift figure describes the usual shift only: it does not change with the plan window", () => {
    const a = buildPlan(replay(delhi)); const b = buildPlan(replay(delhi, { earliest: 11, latest: 13, targetMinutes: 60 }));
    expect(b.usualUnsafeWorkerHours).toBe(a.usualUnsafeWorkerHours); expect(b.blocks).toEqual([]);
  });

  it("time over the limit counts only the minutes beyond it, even in a stop hour", () => {
    // raise the humidity until 10 to 15 minutes of work are within the limit: a stop hour, but only 45 to 50 minutes are over
    let rh = 40; let p = buildPlan(base(flat(36, rh), { usualStart: 9, usualEnd: 10 }));
    while (p.hours[9].limitMin !== 10 && rh < 100) { rh += 0.25; p = buildPlan(base(flat(36, rh), { usualStart: 9, usualEnd: 10 })); }
    expect(p.hours[9].limitMin).toBe(10); expect(p.hours[9].safeWorkMin).toBe(0);
    expect(p.hours[9].overMin).toBeGreaterThan(45); expect(p.hours[9].overMin).toBeLessThanOrEqual(50);
    expect(p.usualUnsafeMin).toBe(Math.round(p.hours[9].overMin));
  });

  it("counts time over the limit without the rounding used for scheduling", () => {
    for (const r of REPLAYS) {
      const p = buildPlan(replay(r));
      const exact = p.hours.filter((h) => h.usual).reduce((s, h) => s + (60 - exactLimitMinutes(h.wbgt, "moderate", true)), 0);
      expect(p.usualUnsafeMin).toBe(Math.round(exact));
      const rounded = p.hours.filter((h) => h.usual).reduce((s, h) => s + (60 - h.limitMin), 0);
      expect(p.usualUnsafeMin).toBeLessThanOrEqual(rounded); // rounding down the allowed minutes could only overstate it
      for (const h of p.hours) { expect(h.overMin).toBeGreaterThanOrEqual(0); expect(h.overMin).toBeLessThanOrEqual(60); expect(h.overMin).toBeLessThanOrEqual(60 - h.limitMin + 1e-9); }
    }
  });

  it("uses a third block only when two cannot deliver the job", () => {
    // three cool windows, 5-7 (2 h), 9-12 (3 h) and 14-17 (3 h), separated by unworkable hours
    const w = mixed([8, 13, 18]);
    const win = { earliest: 5, latest: 19 };
    const three = buildPlan(base(w, { ...win, targetMinutes: 400 }));
    // 400 minutes need all three windows, but not all of each: the shortest day that delivers them is 7 hours
    expect(three.blocks).toHaveLength(3); expect(three.blocks[0].start).toBe(5);
    expect(three.onSiteHours).toBe(7); expect(three.productiveMin).toBe(420); expect(three.shortfallMin).toBe(0);
    const two = buildPlan(base(w, { ...win, targetMinutes: 300 }));
    expect(two.blocks).toHaveLength(2); expect(two.onSiteHours).toBe(5); expect(two.productiveMin).toBe(300); expect(two.shortfallMin).toBe(0);
    const one = buildPlan(base(w, { ...win, targetMinutes: 120 }));
    expect(one.blocks).toEqual([{ start: 5, end: 7 }]);
    // more work than the whole day holds: every safe run is used, and the shortfall is reported
    const all = buildPlan(base(w, { ...win, targetMinutes: 900 }));
    expect(all.blocks).toHaveLength(3); expect(all.shortfallMin).toBe(420); expect(all.crewNeeded).toBe(Math.ceil((12 * 900) / 480));
  });

  it("blocks stay inside the window, ordered, separated by a break, on every replay and workload", () => {
    for (const r of REPLAYS) for (const wl of ["light", "moderate", "heavy", "very_heavy"] as const) for (const inShade of [false, true]) {
      const p = buildPlan(replay(r, { workload: wl, inShade, earliest: 4, latest: 22 }));
      let prevEnd = -1;
      for (const b of p.blocks) {
        expect(b.start).toBeGreaterThanOrEqual(4); expect(b.end).toBeLessThanOrEqual(22);
        expect(b.end).toBeGreaterThan(b.start); expect(b.start).toBeGreaterThan(prevEnd); prevEnd = b.end;
      }
      expect(p.blocks.length).toBeLessThanOrEqual(3);
      expect(p.hours.filter((h) => h.scheduled).length).toBe(p.onSiteHours);
      expect(p.productiveMin).toBe(p.hours.filter((h) => h.scheduled).reduce((s, h) => s + h.safeWorkMin, 0));
      for (const h of p.hours) { expect(Number.isFinite(h.wbgt)).toBe(true); expect(Number.isFinite(h.tg)).toBe(true); }
    }
  });

  it("a night shift is planned on night-time conditions, with no sun in it", () => {
    const p = buildPlan(replay(delhi, { earliest: 0, latest: 6, usualStart: 0, usualEnd: 6, targetMinutes: 300 }));
    expect(p.blocks).toEqual([{ start: 0, end: 5 }]); expect(p.usualUnsafeMin).toBe(0);
    for (let h = 0; h < 5; h++) expect(p.hours[h].tg).toBeLessThanOrEqual(delhi.weather.t[h] + 0.5);
    // the evening before midnight on the humid coast is not a free pass
    const c = buildPlan(replay(chennai, { earliest: 18, latest: 24, usualStart: 18, usualEnd: 24, targetMinutes: 300 }));
    expect(c.usualUnsafeMin).toBeGreaterThan(100); expect(c.shortfallMin).toBeGreaterThan(0);
  });

  it("a one-hour window on a cool day gives a one-hour plan, not 'no safe hours'", () => {
    for (const [earliest, latest] of [[23, 24], [8, 9], [0, 1]]) {
      const p = buildPlan(base(flat(...COOL), { earliest, latest, targetMinutes: 60 }));
      expect(p.blocks).toEqual([{ start: earliest, end: latest }]); expect(p.shortfallMin).toBe(0);
    }
  });

  it("isolated safe hours are used when no longer block exists", () => {
    // with these extreme readings, hours 6 and 10 are the only workable ones in the window
    const p = buildPlan(base(mixed([5, 8, 9, 12]), { earliest: 6, latest: 12, targetMinutes: 120 }));
    expect(p.blocks).toEqual([{ start: 6, end: 7 }, { start: 10, end: 11 }]);
  });

  it("prefers the shortest day, then fewer blocks, then the earlier start", () => {
    const p = buildPlan(base(flat(...COOL), { targetMinutes: 240, earliest: 6, latest: 20 }));
    expect(p.blocks).toEqual([{ start: 6, end: 10 }]);
  });

  it("reports a shortfall instead of scheduling unsafe hours", () => {
    const p = buildPlan(base(flat(...HOT), { workload: "heavy" }));
    expect(p.blocks).toHaveLength(0); expect(p.productiveMin).toBe(0); expect(p.shortfallMin).toBe(420);
    expect(p.waterLitres).toBe(0); expect(p.crewNeeded).toBe(12); expect(p.usualUnsafeMin).toBe(480);
  });

  it("water follows the cup-every-20-minutes rule on warm hours", () => {
    const p = buildPlan(base(flat(33, 55), { workload: "light" })); // warm enough to need the full ration, still full work for light duty
    expect(p.hours[10].wbgt).toBeGreaterThanOrEqual(25); expect(p.hours[10].safeWorkMin).toBe(60);
    expect(p.waterLitres).toBe(Math.ceil(p.onSiteHours * 0.75 * 12));
  });

  it("new workers get an equal or more cautious plan", () => {
    const a = buildPlan(replay(chennai)); const b = buildPlan(replay(chennai, { acclimatised: false }));
    for (let h = 0; h < 24; h++) expect(b.hours[h].safeWorkMin).toBeLessThanOrEqual(a.hours[h].safeWorkMin);
  });

  it("clamps hostile numbers to sane values", () => {
    const p = buildPlan(replay(delhi, { earliest: -5, latest: 99, usualStart: 30, usualEnd: -2, crewSize: -4, targetMinutes: 1e9 }));
    expect(p.hours).toHaveLength(24); expect(p.hours.filter((h) => h.usual).map((h) => h.hour)).toEqual([23]);
    expect(p.usualUnsafeWorkerHours).toBe(Math.round((p.usualUnsafeMin / 60) * 10) / 10); // crew clamped to 1
    expect(p.shortfallMin).toBe(960 - p.productiveMin);
  });

  it("survives absurd weather without crashing or producing nonsense", () => {
    const storm: WeatherDay = { ...delhi.weather, ws: Array(24).fill(400) }; // 400 km/h at 10 m
    const fakeSun: WeatherDay = { ...delhi.weather, sr: Array(24).fill(1e5) }; // "sunshine" at night too
    for (const w of [flat(60, 100), flat(-40, 5), flat(50, 0), { ...flat(45, 30), ws: Array(24).fill(0), sr: Array(24).fill(1400) }, { ...flat(30, 50), ws: Array(24).fill(-5), sr: Array(24).fill(-50) }, storm, fakeSun]) {
      const p = buildPlan(base(w));
      for (const h of p.hours) { expect(Number.isFinite(h.wbgt)).toBe(true); expect(h.safeWorkMin).toBeGreaterThanOrEqual(0); expect(h.safeWorkMin).toBeLessThanOrEqual(60); }
    }
    expect(buildPlan(base(flat(60, 100))).blocks).toEqual([]);
    // no shortwave while the sun is down, whatever the data says
    const night = estimateHour(fakeSun, 1, { lat: delhi.place.lat, lon: delhi.place.lon, date: delhi.date }, false);
    expect(night.solar).toBe(0); expect(night.tg).toBeLessThanOrEqual(night.tair);
  });

  it("rejects malformed inputs; tryBuildPlan turns that into null", () => {
    const bad: PlanInput[] = [
      base({ ...flat(30, 50), t: [1, 2, 3] }),
      base({ ...flat(30, 50), rh: Array(24).fill(NaN) }),
      base({ ...flat(30, 50), p: [1000] }),
      base(flat(30, 50), { date: "tomorrow" }),
      base(flat(30, 50), { date: "2024-13-45" }),
      base(flat(30, 50), { lat: 123 }),
      base(flat(30, 50), { lon: NaN }),
    ];
    for (const input of bad) { expect(() => buildPlan(input)).toThrow(); expect(tryBuildPlan(input)).toBeNull(); }
    expect(tryBuildPlan(replay(delhi))).not.toBeNull();
  });

  it("is deterministic", () => { expect(buildPlan(replay(delhi))).toEqual(buildPlan(replay(delhi))); });
});

describe("plan snapshot", () => {
  it("round-trips the plan the supervisor saw", () => {
    for (const r of REPLAYS) for (const over of [{}, { inShade: true }, { acclimatised: false }, { workload: "heavy" as const }]) {
      const p = buildPlan(replay(r, over));
      const snap = toSnapshot(p);
      expect(JSON.stringify(snap).length).toBeLessThan(400);
      const back = planFromSnapshot(JSON.parse(JSON.stringify(snap)))!;
      expect(back.blocks).toEqual(p.blocks); expect(back.peakHour).toBe(p.peakHour); expect(back.productiveMin).toBe(p.productiveMin);
      expect(back.hours.map((h) => [h.safeWorkMin, h.band, h.scheduled])).toEqual(p.hours.map((h) => [h.safeWorkMin, h.band, h.scheduled]));
    }
  });

  it("rejects snapshots this app could not have written", () => {
    const good = toSnapshot(buildPlan(replay(delhi)));
    const bad: unknown[] = [
      null, "x", {}, { ...good, v: 2 }, { ...good, safe: good.safe.slice(1) }, { ...good, safe: good.safe.map(() => 7) },
      { ...good, safe: good.safe.map(() => 10) }, { ...good, peak: 24 }, { ...good, blocks: [[5, 8], [7, 10]] },
      { ...good, blocks: [[8, 5]] }, { ...good, blocks: [[5, 6], [8, 9], [11, 12], [14, 15]] }, { ...good, blocks: [[10, 12]] },
      { ...good, blocks: [["5", 8]] },
    ];
    for (const b of bad) expect(planFromSnapshot(b), JSON.stringify(b)).toBeNull();
  });
});
