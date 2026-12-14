import { expect, test, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { createClient } from "@aws-amplifygen3/backend-client-js";
import delhi from "../../src/data/replay/delhi.json";
import { buildPlan, toSnapshot } from "../../src/lib/heat";
import { hourLabel } from "../../src/lib/i18n";

const replayWeather = () => ({
  t: delhi.hourly.temperature_2m, rh: delhi.hourly.relative_humidity_2m, tw: delhi.hourly.wet_bulb_temperature_2m,
  sr: delhi.hourly.shortwave_radiation, ws: delhi.hourly.wind_speed_10m, p: delhi.hourly.surface_pressure,
});

// the local stack's Data API, as `aws amplifygen3 local run` exposes it
const BACKEND = process.env.AMPLIFY_BACKEND_URL ?? "http://localhost:3001";
const KEY = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY ?? "hpk_v1.local";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const anon = () => createClient<any>(BACKEND, KEY);

const DEMO = "/p/demo-delhi-heatwave";
const stamp = Date.now().toString(36);
const password = randomBytes(12).toString("base64url"); // throwaway, never stored

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  return errors;
}

async function signUp(page: Page, email: string, name: string) {
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
}

test.describe("planner", () => {
  test("opens on a real heat-wave day with a complete plan and no errors", async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("shade of the clock");
    const blocks = page.getByTestId("plan-blocks");
    await expect(blocks).toContainText("5 am – 8 am");
    await expect(blocks).toContainText("Long break: 8 am – 4 pm");
    await expect(blocks).toContainText("4 pm – 9 pm");
    await expect(page.getByTestId("hero-usual-over")).toHaveText("75.6");
    await expect(page.getByTestId("usual-unsafe")).toHaveText("6 h 18 min");
    await expect(page.getByTestId("shortfall")).toHaveCount(0); // split around the heat, the 7-hour job fits
    await expect(page.getByTestId("crew-message")).toContainText("काम: सुबह 5 बजे से सुबह 8 बजे तक");
    // the numbers behind the hottest hour are on the page: WBGT, globe and natural wet-bulb temperatures
    await expect(page.getByTestId("hour-detail")).toContainText("11 am");
    await expect(page.getByTestId("hour-detail")).toContainText("33.5°C");
    await expect(page.getByTestId("hour-detail")).toContainText("globe 57.3°C");
    expect(errors).toEqual([]);
  });

  test("inputs change the plan: shade, lighter work, crew size", async ({ page }) => {
    await page.goto("/");
    const hero = page.getByTestId("hero-usual-over");
    const workers = page.getByRole("spinbutton", { name: "Workers" });
    await expect(hero).toHaveText("75.6");
    await workers.fill("20");
    await expect(hero).toHaveText("125.9");
    await workers.fill(""); // the field can be emptied while typing; the plan falls back to one worker
    await expect(hero).toHaveText("6.3");
    await workers.fill("5");
    await expect(workers).toHaveValue("5");
    await workers.fill("12");
    await page.getByText("Work is under shade").click();
    await expect(hero).toHaveText("15.7"); // under shade, most of the usual shift is within the limit
    await expect(page.getByTestId("shortfall")).toHaveCount(0);
    await page.getByText("Light", { exact: true }).click();
    const light = Number((await hero.count()) ? await hero.innerText() : "0");
    expect(light).toBeLessThan(15.7);
    // heavy work in open sun on the same day does not fit: the app says how many workers would finish it
    await page.getByText("Work is under shade").click();
    await page.getByText("Heavy", { exact: true }).click();
    await expect(page.getByTestId("shortfall")).toContainText("16 workers instead of 12");
  });

  test("the humid coast: the job does not fit, and with new workers there is no plan at all", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: /Kolkata/ }).click();
    // only the evening is long enough; one safe morning hour is added because the evening alone falls short
    await expect(page.getByTestId("plan-blocks")).toContainText("5 am – 6 am");
    await expect(page.getByTestId("plan-blocks")).toContainText("4 pm – 9 pm");
    await expect(page.getByTestId("shortfall")).toContainText("18 workers instead of 12");
    await page.getByRole("button", { name: /Chennai/ }).click();
    await expect(page.getByTestId("shortfall")).toContainText("20 workers instead of 12");
    await page.getByText("Crew includes new workers").click();
    await expect(page.getByTestId("plan-result")).toContainText("No safe working hours in this window");
    await expect(page.getByTestId("plan-blocks")).toHaveCount(0);
    await expect(page.getByTestId("crew-message")).toContainText("काम शुरू न करें");
    await expect(page.getByTestId("plan-result").locator("..")).not.toContainText("avoided");
  });

  test("switches to Hindi and remembers it", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "हिं", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("घड़ी की छाँव");
    await expect(page.locator("html")).toHaveAttribute("lang", "hi");
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("घड़ी की छाँव");
  });

  test("English message can be copied to WhatsApp link", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("group", { name: "Message language" }).getByRole("button", { name: "English" }).click();
    await expect(page.getByTestId("crew-message")).toContainText("Work: 5 am to 8 am");
    const href = await page.getByRole("link", { name: "Share on WhatsApp" }).getAttribute("href");
    expect(href).toContain("https://wa.me/?text=");
    expect(decodeURIComponent(href!.split("text=")[1])).toContain("Break: 8 am to 4 pm");
  });

  test("no horizontal overflow on a small phone", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    for (const path of ["/", DEMO, "/impact", "/dashboard"]) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `overflow on ${path}`).toBeLessThanOrEqual(1);
    }
  });
});

test.describe("weather API", () => {
  test("rejects bad coordinates", async ({ request }) => {
    for (const q of ["", "?lat=abc&lon=1", "?lat=95&lon=10", "?lat=10&lon=500", "?lat=10", "?lat=&lon=", "?lat=1e1&lon=2", "?lat=10&lon=20;rm"]) {
      const res = await request.get(`/api/weather${q}`);
      expect(res.status(), q).toBe(400);
    }
  });

  test("returns complete local days for a real place", async ({ request }) => {
    const res = await request.get("/api/weather?lat=26.91&lon=75.79");
    test.skip(res.status() === 502, "Open-Meteo not reachable from this machine");
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.days.length).toBeGreaterThanOrEqual(2);
    expect(body.days.map((d: { offset: number }) => d.offset)).toEqual(body.days.map((_: unknown, i: number) => i)); // today, tomorrow, ...
    for (const d of body.days) {
      expect(d.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      for (const k of ["t", "rh", "tw", "sr", "ws", "p"]) expect(d.weather[k]).toHaveLength(24);
      expect(d.weather.off).toBe(19800); // Jaipur is UTC+5:30; the heat model needs it for the sun's position
    }
  });

  test("only requests that reach Open-Meteo are limited: cached answers always come back", async ({ request }) => {
    const me = { "x-forwarded-for": "203.0.113.79" };
    // the same place again and again is served from the cache and never limited
    const same: number[] = [];
    for (let i = 0; i < 30; i++) same.push((await request.get("/api/places?q=Pune", { headers: me })).status());
    expect(same.filter((x) => x === 429)).toEqual([]);
    // 22 different places in a minute from one caller: the last two have to wait
    const w: number[] = [];
    for (let i = 0; i < 22; i++) w.push((await request.get(`/api/weather?lat=${(18.6 + i * 0.01).toFixed(2)}&lon=73.86`, { headers: me })).status());
    expect(w.slice(0, 20).every((x) => x === 200 || x === 502)).toBe(true);
    expect(w.slice(20)).toEqual([429, 429]);
    const refused = await request.get("/api/weather?lat=18.99&lon=73.86", { headers: me });
    expect(refused.status()).toBe(429);
    expect(Number(refused.headers()["retry-after"])).toBeGreaterThan(0);
    // ...but a place that is already cached still comes back for that caller, and other callers are not affected
    if (w[0] === 200) expect((await request.get("/api/weather?lat=18.60&lon=73.86", { headers: me })).status()).toBe(200);
    expect((await request.get("/api/weather?lat=18.99&lon=73.86", { headers: { "x-forwarded-for": "203.0.113.80" } })).status()).not.toBe(429);
    // the answer is private: no shared cache may keep a "today" that has become yesterday
    const ok = await request.get("/api/weather?lat=18.60&lon=73.86", { headers: me });
    if (ok.status() === 200) expect(ok.headers()["cache-control"]).toContain("private");
  });

  test("place search ignores too-short and too-long queries", async ({ request }) => {
    expect((await (await request.get("/api/places?q=a")).json()).places).toEqual([]);
    expect((await (await request.get(`/api/places?q=${"x".repeat(80)}`)).json()).places).toEqual([]);
  });

  test("search a town, pick it, get a live plan", async ({ page }) => {
    await page.goto("/");
    await page.getByPlaceholder("Search a town or city").fill("Jaipur");
    const first = page.getByTestId("place-results").getByRole("button").first();
    await expect(first).toContainText("Jaipur");
    await first.click();
    await expect(page.getByText("Live forecast: Jaipur")).toBeVisible();
    await expect(page.getByRole("button", { name: "Tomorrow" })).toBeVisible();
    await expect(page.getByTestId("plan-result")).toContainText("Jaipur");
    await page.getByRole("button", { name: "Tomorrow" }).click();
    await expect(page.getByTestId("plan-result")).toContainText("Safe work time");
  });
});

test.describe("crew page", () => {
  test("demo plan opens in Hindi, needs a name, then accepts a check-in", async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto(DEMO);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Demo site");
    await expect(page.getByTestId("crew-blocks")).toContainText("सुबह 5 बजे – सुबह 8 बजे");
    await expect(page.getByTestId("crew-blocks")).toContainText("शाम 4 बजे – रात 9 बजे");
    // the demo plan is for a day in 2024: it must say so, and must not give "right now" advice
    await expect(page.getByTestId("not-today")).toContainText("आज का नहीं");
    await expect(page.getByTestId("crew-now")).toHaveCount(0);
    // a site in India gets India's emergency numbers
    await expect(page.getByTestId("emergency")).toContainText("108");
    await page.getByRole("button", { name: "मैं ठीक हूँ" }).click();
    await expect(page.getByTestId("checkin-note")).toHaveText("पहले अपना नाम लिखें।");
    await page.getByLabel("आपका नाम").fill(`Ramesh ${stamp}`);
    await page.getByRole("button", { name: "मैं ठीक हूँ" }).click();
    await expect(page.getByTestId("checkin-note")).toHaveText("आपके सुपरवाइज़र को भेज दिया।");
    await expect(page.getByTestId("crew-counts")).toContainText("मैं ठीक हूँ");
    await page.reload();
    await expect(page.getByLabel("आपका नाम")).toHaveValue(`Ramesh ${stamp}`);
    // opening a crew page must not change the language a supervisor sees elsewhere
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("shade of the clock");
    expect(errors).toEqual([]);
  });

  test("a plan for today shows 'right now' by the site's clock, on a phone set to another time zone", async ({ browser }) => {
    // a supervisor saves today's plan for New Delhi (UTC+5:30)
    const sup = anon();
    const email = `check-c-${stamp}@example.com`;
    expect((await sup.auth.signUp.email({ email, password, name: "c" })).error).toBeNull();
    expect((await sup.auth.signIn.email({ email, password })).error).toBeNull();
    console.log(`test user to delete: ${email}`);
    const ist = (ms: number) => new Date(ms + 19800_000);
    const todayIst = ist(Date.now()).toISOString().slice(0, 10);
    const weather = { ...replayWeather(), off: 19800 };
    const plan = buildPlan({ weather, lat: 28.61, lon: 77.21, date: todayIst, workload: "moderate", inShade: false, acclimatised: true, targetMinutes: 420, earliest: 5, latest: 21, usualStart: 9, usualEnd: 17, crewSize: 12 });
    const made = await sup.from("plans").insert({
      site_name: `clock ${stamp}`, place_name: "New Delhi, Delhi, India", lat: 28.61, lon: 77.21, plan_date: todayIst, workload: "moderate", crew_size: 12,
      in_shade: false, acclimatised: true, target_minutes: 420, earliest: 5, latest: 21, usual_start: 9, usual_end: 17, weather,
      usual_unsafe_minutes: plan.usualUnsafeMin, productive_minutes: plan.productiveMin, peak_wbgt: plan.peakWbgt,
      plan_snapshot: toSnapshot(plan), country_code: "IN",
    }).select("share_code").single();
    expect(made.error).toBeNull();

    // the worker's phone is set to Gulf time (UTC+4), an hour and a half behind the site
    const ctx = await browser.newContext({ timezoneId: "Asia/Dubai", viewport: { width: 390, height: 800 } });
    const worker = await ctx.newPage();
    await worker.goto(`/p/${made.data!.share_code}`);
    await expect(worker.getByTestId("not-today")).toHaveCount(0);
    const before = ist(Date.now()).getUTCHours();
    const label = await worker.getByTestId("crew-now").innerText();
    const after = ist(Date.now()).getUTCHours();
    expect([hourLabel("hi", before), hourLabel("hi", after)].some((l) => label.includes(l))).toBe(true);
    await ctx.close();
  });

  test("unknown or malformed codes show a plain message", async ({ page }) => {
    for (const code of ["nope-nope-nope", "x", "%3Cscript%3Ealert(1)%3C%2Fscript%3E", "a".repeat(200), "%25zz"]) {
      await page.goto(`/p/${code}`);
      await expect(page.locator("main [role=alert]")).toContainText(/लिंक नहीं चल रहा|link does not work/);
    }
  });
});

test("a URL with a broken escape is refused by the server, not crashed on", async ({ request }) => {
  expect((await request.get("/p/%E0%A4%A")).status()).toBe(400);
});

test.describe("supervisor flow", () => {
  const emailA = `check-a-${stamp}@example.com`;
  const emailB = `check-b-${stamp}@example.com`;
  const site = `Test site <b>${stamp}</b>`;

  test("sign up, save a plan, worker checks in unwell, supervisor is alerted; another supervisor sees nothing", async ({ browser }) => {
    const totalsBefore = (await anon().rpc("impact_totals")).data;
    const sup = await browser.newContext();
    const page = await sup.newPage();
    const errors = watchErrors(page);
    await page.goto("/");
    await page.getByLabel("Site or crew name").fill(site);
    await page.getByRole("button", { name: "Save and create link" }).click();
    await signUp(page, emailA, "Asha Supervisor");
    await page.getByRole("button", { name: "Save and create link" }).click();
    const link = await page.getByTestId("crew-link").innerText();
    expect(link).toMatch(/\/p\/[0-9a-f]{32}$/);
    // the same plan keeps its link after a reload: saving twice must not create a second one
    await page.reload();
    await expect(page.getByTestId("crew-link")).toHaveText(link);

    // the worker has no account and a different browser
    const workerCtx = await browser.newContext({ viewport: { width: 390, height: 800 } });
    const worker = await workerCtx.newPage();
    await worker.goto(link);
    await expect(worker.getByRole("heading", { level: 1 })).toHaveText(site); // rendered as text, not HTML
    await expect(worker.locator("h1 b")).toHaveCount(0);
    await worker.getByLabel("आपका नाम").fill('Sunita <img src=x onerror=alert(1)>');
    await worker.getByRole("button", { name: "तबीयत ठीक नहीं" }).click();
    await expect(worker.getByTestId("checkin-note")).toHaveText("आपके सुपरवाइज़र को भेज दिया।");

    await page.goto("/dashboard");
    const card = page.getByTestId("plan-card").filter({ hasText: stamp });
    await expect(card).toBeVisible();
    await expect(card.getByTestId("plan-alert")).toContainText("Sunita");
    await expect(page.getByTestId("alerts")).toContainText("Sunita");
    await expect(page.getByTestId("alerts")).toContainText(stamp); // which site
    await expect(card.getByTestId("checkin-list")).toContainText("Feeling unwell");
    await expect(card.locator("img[src='x']")).toHaveCount(0);
    expect(await card.getByTestId("checkin-list").innerText()).not.toContain("<");

    // a second supervisor cannot see the first one's plan or check-ins
    const otherCtx = await browser.newContext();
    const other = await otherCtx.newPage();
    await other.goto("/dashboard");
    await signUp(other, emailB, "Bilal Supervisor");
    await expect(other.getByRole("heading", { name: "My crews" })).toBeVisible();
    await expect(other.getByText("No saved plans yet")).toBeVisible();
    await expect(other.getByTestId("plan-card")).toHaveCount(0);

    // a replayed 2024 day is not counted as impact
    await other.goto("/impact");
    await expect(other.getByTestId("impact-hours")).not.toHaveText("–");
    expect((await anon().rpc("impact_totals")).data).toEqual(totalsBefore);

    // the owner deletes the plan; the crew link stops working
    page.once("dialog", (d) => d.accept());
    await card.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByTestId("plan-card").filter({ hasText: stamp })).toHaveCount(0);
    await worker.reload();
    await expect(worker.locator("main [role=alert]")).toBeVisible();

    // sign out returns the dashboard to the sign-in form and leaves no rows behind
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("button", { name: "Create account" })).toBeVisible();
    await expect(page.getByTestId("plan-card")).toHaveCount(0);
    expect(errors).toEqual([]);
    console.log(`test users to delete: ${emailA} ${emailB}`);
    await Promise.all([sup.close(), workerCtx.close(), otherCtx.close()]);
  });

  test("wrong password is refused with a plain message", async ({ page }) => {
    await page.goto("/dashboard");
    await page.getByRole("button", { name: "I already have an account" }).click();
    await page.getByLabel("Email").fill(emailA);
    await page.getByLabel("Password").fill("definitely-wrong-password");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.locator("main [role=alert]")).toContainText("Check the email and password");
  });
});

test.describe("data access rules, straight at the Data API", () => {
  const h = delhi.hourly;
  const weather = { t: h.temperature_2m, rh: h.relative_humidity_2m, tw: h.wet_bulb_temperature_2m, sr: h.shortwave_radiation, ws: h.wind_speed_10m };
  const today = new Date().toISOString().slice(0, 10);
  const row = (over: Record<string, unknown> = {}) => ({
    site_name: `rules ${stamp}`, place_name: "Testville", lat: 10, lon: 10, plan_date: today, workload: "moderate", crew_size: 10,
    in_shade: false, acclimatised: true, target_minutes: 420, earliest: 5, latest: 21, usual_start: 9, usual_end: 17,
    weather, usual_unsafe_minutes: 300, productive_minutes: 400, peak_wbgt: 33.1, ...over,
  });
  async function user(tag: string) {
    const client = anon();
    const email = `rules-${tag}-${stamp}@example.com`;
    const up = await client.auth.signUp.email({ email, password, name: tag });
    expect(up.error, `sign up ${tag}`).toBeNull();
    const inn = await client.auth.signIn.email({ email, password });
    expect(inn.error, `sign in ${tag}`).toBeNull();
    console.log(`test user to delete: ${email}`);
    return client;
  }

  test("signed-out callers cannot read or write the tables", async () => {
    for (const table of ["plans", "checkins"]) {
      const read = await anon().from(table).select("*");
      expect(read.error?.code, table).toBe("42501");
      expect(read.data).toBeNull();
    }
    expect((await anon().from("plans").insert(row())).error).not.toBeNull();
    expect((await anon().from("checkins").insert({ plan_id: 1, worker_name: "x", status: "ok" })).error).not.toBeNull();
  });

  test("the shared plan exposes no owner or internal id, and only by exact code", async () => {
    const { data } = await anon().rpc("get_shared_plan", { p_code: "demo-delhi-heatwave" });
    expect(Object.keys(data).sort()).toEqual(
      ["acclimatised", "country_code", "crew_size", "earliest", "in_shade", "lat", "latest", "lon", "place_name", "plan_date", "plan_snapshot", "share_code", "site_name", "target_minutes", "usual_end", "usual_start", "weather", "workload"],
    );
    for (const code of ["demo-delhi", "demo-delhi-heatwave%", "%", "", "DEMO-DELHI-HEATWAVE", "' or 1=1 --"]) {
      expect((await anon().rpc("get_shared_plan", { p_code: code })).data, code).toBeNull();
    }
  });

  test("check-ins are validated and cleaned by the database", async () => {
    const send = async (p_code: string, p_name: unknown, p_status: unknown) => (await anon().rpc("submit_checkin", { p_code, p_name, p_status })).data;
    expect(await send("nope-nope-nope", "A", "ok")).toEqual({ ok: false, reason: "not_found" });
    expect(await send("demo-delhi-heatwave", "A", "dead")).toEqual({ ok: false, reason: "bad_status" });
    expect(await send("demo-delhi-heatwave", "A", null)).toEqual({ ok: false, reason: "bad_status" });
    expect(await send("demo-delhi-heatwave", "  <>&\"  ", "ok")).toEqual({ ok: false, reason: "name_required" });
    expect(await send("demo-delhi-heatwave", null, "ok")).toEqual({ ok: false, reason: "name_required" });
    // invisible and text-direction characters are not a name
    expect(await send("demo-delhi-heatwave", "\u200b\u200b\u200b", "unwell")).toEqual({ ok: false, reason: "name_required" });
    expect(await send("demo-delhi-heatwave", "\u202e\u2066 \u00ad", "ok")).toEqual({ ok: false, reason: "name_required" });
  });

  test("owners are isolated; forged owners, codes and impossible numbers are refused", async () => {
    const a = await user("a");
    const b = await user("b");
    const before = (await anon().rpc("impact_totals")).data;

    const made = await a.from("plans").insert(row()).select("id, share_code, owner_id").single();
    expect(made.error).toBeNull();
    const { id, share_code, owner_id } = made.data!;
    expect(share_code).toMatch(/^[0-9a-f]{32}$/);

    // a plan made for today counts on the impact page: 10 workers x 300 min = 50 worker-hours
    const after = (await anon().rpc("impact_totals")).data;
    expect(after.plans).toBe(before.plans + 1);
    expect(after.usual_unsafe_worker_hours).toBeCloseTo(before.usual_unsafe_worker_hours + 50, 1);

    // B cannot see, change or delete A's plan
    expect((await b.from("plans").select("id").eq("id", id)).data).toEqual([]);
    expect((await b.from("plans").delete().eq("id", id).select()).data ?? []).toEqual([]);
    expect((await b.from("plans").update({ site_name: "hacked" }).eq("id", id).select()).data ?? []).toEqual([]);
    expect((await a.from("plans").select("site_name").eq("id", id).single()).data!.site_name).toBe(`rules ${stamp}`);

    // nobody can choose the owner or the share code, or write rows that cannot be true
    expect((await b.from("plans").insert(row({ owner_id }))).error).not.toBeNull();
    expect((await b.from("plans").insert(row({ owner_id: "chhaanv-demo" }))).error).not.toBeNull();
    expect((await b.from("plans").insert(row({ share_code: "pick-my-own-code" }))).error).not.toBeNull();
    expect((await b.from("plans").insert(row({ usual_unsafe_minutes: 1440 }))).error).not.toBeNull(); // more than the 8 h shift
    expect((await b.from("plans").insert(row({ crew_size: 100000 }))).error).not.toBeNull();
    expect((await b.from("plans").insert(row({ weather: { t: [1] } }))).error).not.toBeNull();
    expect((await b.from("plans").insert(row({ workload: "extreme" }))).error).not.toBeNull();
    expect((await b.from("plans").insert(row({ plan_snapshot: { v: 1, blocks: [], safe: [60], peak: 1 } }))).error).not.toBeNull();
    expect((await b.from("plans").insert(row({ plan_snapshot: { v: 1, blocks: [], safe: Array(24).fill(60), peak: 1, pad: "x".repeat(5000) } }))).error).not.toBeNull();
    expect((await b.from("plans").insert(row({ country_code: "india" }))).error).not.toBeNull();
    expect((await b.from("plans").select("id")).data).toEqual([]);

    // a worker's check-in reaches A, not B, and nobody can insert one directly
    expect((await anon().rpc("submit_checkin", { p_code: share_code, p_name: "  Meena   Devi <script> ", p_status: "stopped" })).data).toEqual({ ok: true });
    const seen = await a.from("checkins").select("worker_name, status").eq("plan_id", id);
    expect(seen.data).toEqual([{ worker_name: "Meena Devi script", status: "stopped" }]);
    expect((await b.from("checkins").select("id").eq("plan_id", id)).data).toEqual([]);
    expect((await a.from("checkins").insert({ plan_id: id, worker_name: "x", status: "ok" })).error).not.toBeNull();
    expect((await anon().rpc("crew_status", { p_code: share_code })).data).toMatchObject({ ok: 0, thirsty: 0, unwell: 0, stopped: 1 });

    // the alerts view: A sees the alert, B and signed-out callers see nothing
    const alertsA = await a.from("recent_alerts").select("plan_id, site_name, worker_name, status");
    expect(alertsA.data).toEqual([{ plan_id: id, site_name: `rules ${stamp}`, worker_name: "Meena Devi script", status: "stopped" }]);
    expect((await b.from("recent_alerts").select("id")).data).toEqual([]);
    expect((await anon().from("recent_alerts").select("id")).error?.code).toBe("42501");

    // the same name and status again within 10 minutes is one message, not a second row
    for (let i = 0; i < 3; i++) expect((await anon().rpc("submit_checkin", { p_code: share_code, p_name: "meena devi SCRIPT", p_status: "stopped" })).data).toEqual({ ok: true });
    expect((await a.from("checkins").select("id").eq("plan_id", id)).data).toHaveLength(1);

    // a flood of routine taps cannot block an urgent one: routine and urgent are capped apart
    const worker = anon();
    let refused = 0;
    for (let i = 0; i < 125; i++) {
      const r = await worker.rpc("submit_checkin", { p_code: share_code, p_name: `filler ${i}`, p_status: "ok" });
      if ((r.data as { reason?: string } | null)?.reason === "too_many") refused++;
    }
    expect(refused).toBe(5); // 120 routine check-ins an hour on one plan, no more
    expect((await anon().rpc("submit_checkin", { p_code: share_code, p_name: "Ravi", p_status: "unwell" })).data).toEqual({ ok: true });
    const latest = await a.from("recent_alerts").select("worker_name").order("created_at", { ascending: false });
    expect(latest.data!.map((r) => r.worker_name)).toContain("Ravi");

    // the demo plan cannot be deleted by a real user
    expect((await a.from("plans").delete().eq("share_code", "demo-delhi-heatwave").select()).data ?? []).toEqual([]);
    expect((await anon().rpc("get_shared_plan", { p_code: "demo-delhi-heatwave" })).data).not.toBeNull();

    // a plan saved with a snapshot is shown to the crew as saved
    const snap = { v: 1, model: "test", blocks: [[6, 9]], safe: Array(24).fill(60), peak: 14 };
    const withSnap = await a.from("plans").insert(row({ site_name: `snap ${stamp}`, plan_snapshot: snap, country_code: "NP" })).select("id, share_code").single();
    expect(withSnap.error).toBeNull();
    const shared = (await anon().rpc("get_shared_plan", { p_code: withSnap.data!.share_code })).data;
    expect(shared.plan_snapshot).toEqual(snap); expect(shared.country_code).toBe("NP");
    expect((await a.from("plans").delete().eq("id", withSnap.data!.id).select("id")).data).toEqual([{ id: withSnap.data!.id }]);

    // clean up: A deletes the plan, its check-ins go with it, the totals return
    expect((await a.from("plans").delete().eq("id", id).select("id")).data).toEqual([{ id }]);
    expect((await anon().rpc("get_shared_plan", { p_code: share_code })).data).toBeNull();
    expect((await anon().rpc("impact_totals")).data).toEqual(before);
  });
});
