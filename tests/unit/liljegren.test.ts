import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { calcWbgt, directFraction, esat, solarParameters, solarPosition, solveWbgt, tGlobe, tWetBulb, viscosity } from "../../src/lib/liljegren";

/**
 * Reference values computed with the code of the OSHA Outdoor WBGT Calculator
 * (the official implementation of Liljegren et al. 2008). See the header of the CSV.
 */
const rows = readFileSync(path.join(__dirname, "fixtures", "osha-wbgt-reference.csv"), "utf8")
  .split(/\r?\n/)
  .filter((l) => l && !l.startsWith("#"));
const header = rows[0].split(",");
const cases = rows.slice(1).map((line) => {
  const cells = line.split(",");
  const get = (k: string) => cells[header.indexOf(k)];
  const num = (k: string) => Number(get(k));
  const utcMs = Date.UTC(num("year"), num("month") - 1, num("day")) + ((num("hour") - num("gmt")) * 60 + (num("minute") - 0.5 * num("avg"))) * 60_000;
  const year = num("year");
  return {
    name: get("name"),
    // The original program is one day ahead in leap years after 2000 (see liljegren.ts). The reference
    // values contain that offset, so for those rows the comparison is made one day later.
    leap: year > 2000 && ((year % 4 === 0 && year % 100 !== 0) || year % 400 === 0),
    input: { utcMs, lat: num("lat"), lon: num("lon"), solar: num("solar"), pres: num("pres"), tair: num("tair"), rh: num("rh"), speed: num("speed"), zspeed: num("zspeed"), dT: num("dT"), urban: num("urban") === 1 },
    estSpeed: get("est_speed") === "" ? null : num("est_speed"),
    tg: num("Tg"), tnwb: num("Tnwb"), tpsy: num("Tpsy"), wbgt: num("Twbg"), solarAdj: num("solar_adj"), cza: num("cza"), fdir: num("fdir"),
  };
});

describe("Liljegren WBGT model, checked against the OSHA calculator", () => {
  it("has the full reference set", () => {
    expect(cases).toHaveLength(34);
    expect(new Set(cases.map((c) => c.name)).size).toBe(34);
  });

  it.each(cases.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    const r = calcWbgt({ ...c.input, utcMs: c.input.utcMs + (c.leap ? 86_400_000 : 0) });
    // the reference is rounded to 4 decimals; both sides iterate to the same 0.02 K tolerance
    expect(r.tg).toBeCloseTo(c.tg, 3);
    expect(r.tnwb).toBeCloseTo(c.tnwb, 3);
    expect(r.tpsy).toBeCloseTo(c.tpsy, 3);
    expect(r.wbgt).toBeCloseTo(c.wbgt, 3);
    expect(r.cza).toBeCloseTo(c.cza, 5);
    expect(r.fdir).toBeCloseTo(c.fdir, 5);
    expect(r.solar).toBeCloseTo(c.solarAdj, 3);
    if (c.estSpeed !== null) expect(r.speed2m).toBeCloseTo(c.estSpeed, 3);
    else expect(r.speed2m).toBe(c.input.speed);
  });

  it("differs from the original's leap-year day count by a negligible amount", () => {
    const leap = cases.filter((c) => c.leap);
    expect(leap.length).toBeGreaterThan(20);
    let worst = 0;
    for (const c of leap) {
      const r = calcWbgt(c.input); // the true date
      worst = Math.max(worst, Math.abs(r.wbgt - c.wbgt));
      expect(Math.abs(r.cza - c.cza)).toBeLessThan(0.006);
    }
    expect(worst).toBeLessThan(0.05); // degC WBGT
  });

  it("matches the calculator's building blocks", () => {
    expect(esat(300)).toBeCloseTo(35.477767222344795, 9);
    expect(esat(310)).toBeCloseTo(62.53490569491585, 9);
    expect(viscosity(300)).toBeCloseTo(0.000018438189252043272, 15);
    expect(tWetBulb(318.25, 0.14, 985, 2.7493, 820, 0.615863, 0.990322, true)).toBeCloseTo(24.26056015201374, 6);
    expect(tGlobe(318.25, 0.14, 985, 2.7493, 820, 0.615863, 0.990322)).toBeCloseTo(57.19199985982493, 6);
  });

  it("places the sun correctly", () => {
    const delhi = solarPosition(Date.UTC(2024, 4, 30, 7, 0), 28.61, 77.21); // 29 May 2024 in the original's leap-year count
    expect(delhi.distance).toBeCloseTo(1.01377, 5);
    expect(delhi.declination).toBeCloseTo(21.851834, 4);
    expect(Math.abs(delhi.altitude - 82.78299)).toBeLessThan(0.003); // with or without the 0.002 degree refraction
    const alice = solarPosition(Date.UTC(2025, 0, 15, 3, 30), -23.7, 133.88);
    expect(alice.distance).toBeCloseTo(0.983635, 5);
    expect(alice.declination).toBeCloseTo(-21.08612, 4);
    expect(Math.abs(alice.altitude - 85.44437)).toBeLessThan(0.003);
    // sanity: night on the other side of the planet, and the equinox sun overhead at the equator
    expect(solarPosition(Date.UTC(2024, 4, 29, 19, 0), 28.61, 77.21).cza).toBeLessThan(0);
    expect(solarPosition(Date.UTC(2025, 2, 20, 12, 7), 0, 0).cza).toBeGreaterThan(0.999);
  });

  it("caps irradiance at 85 % of the top of the atmosphere and bounds the direct fraction", () => {
    expect(directFraction(2000, 1000)).toEqual({ solar: 850, fdir: 0.9 });
    expect(directFraction(0, 1000)).toEqual({ solar: 0, fdir: 0 });
    expect(directFraction(300, 0)).toEqual({ solar: 300, fdir: 0 });
    for (let s = 0; s <= 1400; s += 50) {
      const d = directFraction(s, 1300);
      expect(d.fdir).toBeGreaterThanOrEqual(0); expect(d.fdir).toBeLessThanOrEqual(0.9); expect(d.solar).toBeLessThanOrEqual(1300 * 0.85 + 1e-9);
    }
    const night = solarParameters(Date.UTC(2024, 4, 29, 19, 0), 28.61, 77.21, 0);
    expect(night.fdir).toBe(0); expect(night.solar).toBe(0);
  });

  it("behaves physically", () => {
    const base = { tair: 38, rh: 40, pres: 1000, speed2m: 2, solar: 800, fdir: 0.7, cza: 0.9 };
    const sun = solveWbgt(base);
    const shade = solveWbgt({ ...base, solar: 0, fdir: 0 });
    expect(sun.tg).toBeGreaterThan(shade.tg + 10); // the sun heats the globe
    expect(sun.tnwb).toBeGreaterThan(sun.tpsy); // and the wet wick
    expect(sun.wbgt).toBeGreaterThan(shade.wbgt + 2);
    expect(solveWbgt({ ...base, speed2m: 0.3 }).wbgt).toBeGreaterThan(solveWbgt({ ...base, speed2m: 6 }).wbgt); // still air is worse
    expect(solveWbgt({ ...base, rh: 70 }).wbgt).toBeGreaterThan(sun.wbgt + 3); // humidity is worse
    expect(solveWbgt({ ...base, tair: 44 }).wbgt).toBeGreaterThan(sun.wbgt + 2);
    // a sun on the horizon with no direct beam must not produce NaN
    expect(Number.isFinite(solveWbgt({ ...base, solar: 20, fdir: 0, cza: 0 }).wbgt)).toBe(true);
  });

  it("gives a finite answer across the whole range the app can meet, even where the original iteration fails", () => {
    let worst = 0;
    for (const tair of [5, 15, 25, 35, 45, 50]) for (const rh of [5, 20, 50, 80, 100]) for (const speed2m of [0.05, 0.5, 2, 6, 15, 40, 80])
      for (const [solar, fdir, cza] of [[0, 0, -0.5], [60, 0, 0.02], [300, 0.3, 0.3], [700, 0.7, 0.7], [1100, 0.9, 1]] as const)
        for (const pres of [650, 850, 1013]) {
          const r = solveWbgt({ tair, rh, pres, speed2m, solar, fdir, cza });
          if (!Number.isFinite(r.wbgt)) worst++;
        }
    expect(worst).toBe(0);
  });
});
