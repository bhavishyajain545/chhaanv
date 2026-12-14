import { describe, expect, it } from "vitest";
import { buildPlan, type WeatherDay } from "../../src/lib/heat";
import { DICT, durationLabel, hourLabel, tr } from "../../src/lib/i18n";
import { crewMessage, crewSpeech, dateLabel } from "../../src/lib/message";
import { parseSharedPlan, toPlanInput } from "../../src/lib/shared-plan";
import { REPLAYS, splitDays } from "../../src/lib/weather";

const delhi = REPLAYS[0];
const input = { weather: delhi.weather, lat: delhi.place.lat, lon: delhi.place.lon, date: delhi.date, workload: "moderate" as const, inShade: false, acclimatised: true, targetMinutes: 420, earliest: 5, latest: 21, usualStart: 9, usualEnd: 17, crewSize: 12 };

describe("i18n", () => {
  it("has the same keys, all non-empty, in both languages", () => {
    expect(Object.keys(DICT.hi).sort()).toEqual(Object.keys(DICT.en).sort());
    for (const lang of ["en", "hi"] as const) for (const [k, v] of Object.entries(DICT[lang])) expect(v.trim().length, `${lang}.${k}`).toBeGreaterThan(0);
  });
  it("keeps the same placeholders in both languages", () => {
    const vars = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const k of Object.keys(DICT.en) as (keyof typeof DICT.en)[]) expect(vars(DICT.hi[k]), k).toEqual(vars(DICT.en[k]));
  });
  it("fills placeholders", () => {
    expect(tr("en", "crewNowWork", { w: 45, r: 15 })).toBe("Work 45 min, then rest 15 min in shade");
  });
  it("labels hours in both languages", () => {
    expect([0, 5, 12, 17, 23, 24].map((h) => hourLabel("en", h))).toEqual(["12 am", "5 am", "12 pm", "5 pm", "11 pm", "12 am"]);
    expect([0, 5, 12, 17, 21].map((h) => hourLabel("hi", h))).toEqual(["रात 12 बजे", "सुबह 5 बजे", "दोपहर 12 बजे", "शाम 5 बजे", "रात 9 बजे"]);
  });
  it("labels durations, with Hindi singular", () => {
    expect([0, 45, 60, 435].map((m) => durationLabel("en", m))).toEqual(["0 min", "45 min", "1 h", "7 h 15 min"]);
    expect([45, 60, 90, 120].map((m) => durationLabel("hi", m))).toEqual(["45 मिनट", "1 घंटा", "1 घंटा 30 मिनट", "2 घंटे"]);
  });
});

describe("weather", () => {
  it("bundles four complete replay days", () => {
    expect(REPLAYS).toHaveLength(4);
    for (const r of REPLAYS) {
      expect(r.date).toMatch(/^2024-\d\d-\d\d$/);
      for (const k of ["t", "rh", "tw", "sr", "ws", "p"] as const) expect(r.weather[k]).toHaveLength(24);
      expect(r.weather.off).toBe(19800); // India is UTC+5:30
    }
  });
  it("splits hourly data into local days and drops days with gaps", () => {
    const time = Array.from({ length: 72 }, (_, i) => `2026-12-${14 + Math.floor(i / 24)}T${String(i % 24).padStart(2, "0")}:00`);
    const col = () => Array.from({ length: 72 }, () => 20 as number | null);
    const hourly = { time, temperature_2m: col(), relative_humidity_2m: col(), wet_bulb_temperature_2m: col(), shortwave_radiation: col(), wind_speed_10m: col() };
    hourly.wet_bulb_temperature_2m[30] = null; // a gap on the second day
    expect(splitDays(hourly).map((d) => d.date)).toEqual(["2026-12-14", "2026-12-16"]);
    // pressure and the UTC offset travel with the day when they are present and sane
    expect(splitDays(hourly)[0].weather.p).toBeUndefined();
    expect(splitDays(hourly)[0].weather.off).toBeUndefined();
    const withP = { ...hourly, surface_pressure: Array.from({ length: 72 }, () => 990 as number | null) };
    const day = splitDays(withP, 19800)[0];
    expect(day.weather.p).toHaveLength(24); expect(day.weather.off).toBe(19800);
    withP.surface_pressure[3] = null;
    expect(splitDays(withP, 19800)[0].weather.p).toBeUndefined(); // a gap in pressure drops pressure, not the day
    expect(splitDays(withP, 1e9)[0].weather.off).toBeUndefined();
    expect(splitDays({ ...hourly, time: time.slice(5) })).toEqual([]); // does not start at midnight
    expect(splitDays(undefined as never)).toEqual([]);
  });
});

describe("shared plan", () => {
  const row = { share_code: "abc", site_name: "S", place_name: "P", lat: 28.61, lon: 77.21, plan_date: "2026-12-14", workload: "heavy", crew_size: 8, in_shade: true, acclimatised: false, target_minutes: 300, earliest: 6, latest: 20, usual_start: 8, usual_end: 16, weather: delhi.weather };
  it("parses a good row and maps it to planner input", () => {
    const p = parseSharedPlan(row)!;
    expect(toPlanInput(p)).toEqual({ weather: delhi.weather, lat: 28.61, lon: 77.21, date: "2026-12-14", workload: "heavy", inShade: true, acclimatised: false, targetMinutes: 300, earliest: 6, latest: 20, usualStart: 8, usualEnd: 16, crewSize: 8 });
    expect(() => buildPlan(toPlanInput(p))).not.toThrow();
  });
  it("rejects malformed rows instead of crashing the page", () => {
    const bad: WeatherDay = { ...delhi.weather, t: [1, 2] };
    for (const r of [null, undefined, "x", {}, { ...row, weather: null }, { ...row, weather: bad }, { ...row, workload: "extreme" }, { ...row, weather: { ...delhi.weather, sr: Array(24).fill("9") } },
      { ...row, weather: { ...delhi.weather, p: [1] } }, { ...row, lat: undefined }, { ...row, lon: 999 }, { ...row, plan_date: "soon" }])
      expect(parseSharedPlan(r)).toBeNull();
  });
});

describe("crew message", () => {
  const plan = buildPlan(input);
  const m = { siteName: "Ring Road", placeName: "New Delhi", dateLabel: "29 May", plan };
  it("says the blocks, the break, the rest minutes and the link, in English", () => {
    const text = crewMessage({ ...m, lang: "en", link: "https://x.test/p/abc" });
    expect(text.split("\n")[0]).toBe("🌡️ *Heat-safe work plan: Ring Road*");
    expect(text).toContain("Work: 5 am to 8 am"); expect(text).toContain("Break: 8 am to 4 pm"); expect(text).toContain("Work: 4 pm to 9 pm");
    expect(text).toContain("7 am: work 35 min, rest 25 min"); expect(text).toContain("4 pm: work 35 min, rest 25 min"); expect(text).toContain("Total safe work: 7 h 10 min");
    expect(text).toContain("https://x.test/p/abc"); expect(text).toContain("108");
  });
  it("is in Hindi when asked, and the spoken version has no symbols or link", () => {
    expect(crewMessage({ ...m, lang: "hi" })).toContain("काम: सुबह 5 बजे से सुबह 8 बजे तक");
    const speech = crewSpeech({ ...m, lang: "hi", link: "https://x.test/p/abc" });
    expect(speech).not.toMatch(/[*🌡✅⛔]|https?:/u);
  });
  it("tells the crew not to start when there are no safe hours", () => {
    const none = buildPlan({ ...input, workload: "very_heavy", acclimatised: false, earliest: 10, latest: 16 });
    expect(none.blocks).toEqual([]);
    expect(crewMessage({ ...m, plan: none, lang: "en" })).toContain("Do not start work");
  });
  it("formats dates without shifting the day in any time zone", () => {
    expect(dateLabel("en", "2024-05-29")).toContain("29 May"); expect(dateLabel("en", "garbage")).toBe("garbage");
  });
});
