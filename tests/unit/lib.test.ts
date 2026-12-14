import { describe, expect, it } from "vitest";
import { buildPlan, type WeatherDay } from "../../src/lib/heat";
import { DICT, durationLabel, hourLabel, tr } from "../../src/lib/i18n";
import { crewMessage, crewSpeech, dateLabel, emergencyText } from "../../src/lib/message";
import { parseSharedPlan, sentPlanFor, toPlanInput } from "../../src/lib/shared-plan";
import { toSnapshot } from "../../src/lib/heat";
import { REPLAYS, dayOffset, hourAt, splitDays, todayAt } from "../../src/lib/weather";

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
    // a day whose clock jumps (daylight saving: 23 or 25 hours) is dropped, not shifted by an hour
    const dst = { ...hourly, time: [...time] };
    dst.time.splice(2, 1); dst.time.push("2026-12-17T00:00");
    expect(splitDays(dst).map((d) => d.date)).not.toContain("2026-12-14");
  });
});

describe("site clock", () => {
  const w = { ...REPLAYS[0].weather, off: 19800 };
  // 14 Dec 2026, 20:00 UTC is 15 Dec, 01:30 in India
  const now = Date.UTC(2026, 11, 14, 20, 0);
  it("uses the place's calendar and hour, not the phone's", () => {
    expect(todayAt(w, 77.21, now)).toBe("2026-12-15");
    expect(hourAt(w, 77.21, now)).toBe(1);
    expect(dayOffset("2026-12-15", w, 77.21, now)).toBe(0);
    expect(dayOffset("2026-12-16", w, 77.21, now)).toBe(1);
    expect(dayOffset("2026-12-14", w, 77.21, now)).toBe(-1);
  });
  it("works west of Greenwich and without a stored offset", () => {
    const bare = { ...w, off: undefined };
    expect(todayAt(bare, -112.07, now)).toBe("2026-12-14"); // about UTC-7.5 by longitude
    expect(hourAt({ ...w, off: -3 * 3600 - 1800 }, 0, now)).toBe(16); // Newfoundland-style -3:30
    expect(hourAt({ ...w, off: 13 * 3600 }, 0, now)).toBe(9); // Tonga +13
    expect(hourAt({ ...w, off: 5 * 3600 + 2700 }, 0, now)).toBe(1); // Nepal +5:45 -> 01:45
  });
});

describe("shared plan", () => {
  const row = { share_code: "abc", site_name: "S", place_name: "P", lat: 28.61, lon: 77.21, plan_date: "2026-12-14", workload: "heavy", crew_size: 8, in_shade: true, acclimatised: false, target_minutes: 300, earliest: 6, latest: 20, usual_start: 8, usual_end: 16, weather: delhi.weather };
  it("parses a good row and maps it to planner input", () => {
    const p = parseSharedPlan(row)!;
    expect(p.country_code).toBeNull(); expect(p.plan_snapshot).toBeNull();
    expect(toPlanInput(p)).toEqual({ weather: delhi.weather, lat: 28.61, lon: 77.21, date: "2026-12-14", workload: "heavy", inShade: true, acclimatised: false, targetMinutes: 300, earliest: 6, latest: 20, usualStart: 8, usualEnd: 16, crewSize: 8 });
    expect(() => buildPlan(toPlanInput(p))).not.toThrow();
  });
  it("rejects malformed rows instead of crashing the page", () => {
    const bad: WeatherDay = { ...delhi.weather, t: [1, 2] };
    expect(parseSharedPlan({ ...row, country_code: "IN" })!.country_code).toBe("IN");
    expect(parseSharedPlan({ ...row, country_code: "<b>" })!.country_code).toBeNull();
    for (const r of [null, undefined, "x", {}, { ...row, weather: null }, { ...row, weather: bad }, { ...row, workload: "extreme" }, { ...row, weather: { ...delhi.weather, sr: Array(24).fill("9") } },
      { ...row, weather: { ...delhi.weather, p: [1] } }, { ...row, lat: undefined }, { ...row, lon: 999 }, { ...row, plan_date: "soon" }])
      expect(parseSharedPlan(r)).toBeNull();
  });
});

describe("the plan the crew sees", () => {
  const row = { share_code: "abc", site_name: "S", place_name: "P", lat: 28.61, lon: 77.21, plan_date: delhi.date, workload: "moderate", crew_size: 12, in_shade: false, acclimatised: true, target_minutes: 420, earliest: 5, latest: 21, usual_start: 9, usual_end: 17, weather: delhi.weather };
  it("is the stored snapshot when there is one, even if the model would now say something else", () => {
    const sent = { v: 1, model: "older", blocks: [[6, 9]], safe: Array(24).fill(60), peak: 14 };
    const p = sentPlanFor(parseSharedPlan({ ...row, plan_snapshot: sent })!)!;
    expect(p.blocks).toEqual([{ start: 6, end: 9 }]); expect(p.peakHour).toBe(14); expect(p.productiveMin).toBe(180);
  });
  it("is worked out again for an old plan without a snapshot, or a snapshot that is not valid", () => {
    const fresh = buildPlan(toPlanInput(parseSharedPlan(row)!));
    expect(sentPlanFor(parseSharedPlan(row)!)!.blocks).toEqual(fresh.blocks);
    expect(sentPlanFor(parseSharedPlan({ ...row, plan_snapshot: { v: 1, blocks: [[9, 5]] } })!)!.blocks).toEqual(fresh.blocks);
    expect(toSnapshot(fresh).blocks).toEqual(fresh.blocks.map((b) => [b.start, b.end]));
  });
});

describe("crew message", () => {
  const plan = buildPlan(input);
  const m = { siteName: "Ring Road", placeName: "New Delhi", dateLabel: "29 May", plan };
  it("says the blocks, the break, the rest minutes and the link, in English", () => {
    const text = crewMessage({ ...m, lang: "en", link: "https://x.test/p/abc", countryCode: "IN" });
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
  it("gives India's emergency numbers only for a site in India", () => {
    expect(emergencyText("en", "IN")).toContain("108"); expect(emergencyText("hi", "IN")).toContain("108");
    for (const cc of ["NP", "AE", "BD", null, undefined]) { expect(emergencyText("en", cc)).not.toContain("108"); expect(emergencyText("en", cc)).toContain("local emergency number"); }
    expect(crewMessage({ ...m, lang: "en", countryCode: "NP" })).not.toContain("108");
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
