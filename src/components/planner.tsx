"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { CloudSun, Droplets, History, MapPin, Search, ShieldCheck, Sunrise, Sunset, Timer, TriangleAlert, Users } from "lucide-react";
import { tryBuildPlan, type HourPlan, type PlanInput, type Workload } from "@/lib/heat";
import { REPLAYS, dayOffset, type ForecastDay, type Place } from "@/lib/weather";
import { durationLabel, hourLabel } from "@/lib/i18n";
import { dateLabel } from "@/lib/message";
import { BAND_COLOR, HeatDial } from "./heat-dial";
import { HourChart } from "./hour-chart";
import { useLang } from "./lang";
import { SharePanel } from "./share-panel";

type Source = { kind: "replay"; id: string } | { kind: "live"; place: Place; day: number };
type Live =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; tooMany?: boolean }
  | { status: "ready"; days: ForecastDay[] };

const WORKLOADS: Workload[] = ["light", "moderate", "heavy", "very_heavy"];
const card = "rounded-3xl border border-line bg-paper p-5 sm:p-6";
const selectCls = "rounded-xl border border-line bg-paper px-2.5 py-2 text-base font-semibold";

function HourSelect({ value, onChange, from, to, label }: { value: number; onChange: (v: number) => void; from: number; to: number; label: string }) {
  const { lang } = useLang();
  const opts = [];
  for (let h = from; h <= to; h++) opts.push(h);
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(Number(e.target.value))} className={selectCls}>
      {opts.map((h) => (
        <option key={h} value={h}>
          {hourLabel(lang, h)}
        </option>
      ))}
    </select>
  );
}

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-line bg-sand px-3.5 py-3">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-1 h-5 w-5 accent-[#0f6b5c]" />
      <span>
        <span className="block text-sm font-bold">{label}</span>
        <span className="block text-xs text-ink-soft">{hint}</span>
      </span>
    </label>
  );
}

export function Planner() {
  const { lang, t } = useLang();
  const [source, setSource] = useState<Source>({ kind: "replay", id: REPLAYS[0].id });
  const [live, setLive] = useState<Live>({ status: "idle" });
  const [query, setQuery] = useState("");
  const [places, setPlaces] = useState<Place[] | null>(null);
  const [searchState, setSearchState] = useState<"idle" | "loading" | "error" | "busy">("idle");
  const [workload, setWorkload] = useState<Workload>("moderate");
  const [crewText, setCrewText] = useState("12");
  const crewSize = Math.min(500, Math.max(1, Math.round(Number(crewText)) || 1));
  const [hoursNeeded, setHoursNeeded] = useState(7);
  const [usualStart, setUsualStart] = useState(9);
  const [usualEnd, setUsualEnd] = useState(17);
  const [earliest, setEarliest] = useState(5);
  const [latest, setLatest] = useState(21);
  const [inShade, setInShade] = useState(false);
  const [newWorkers, setNewWorkers] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const reqId = useRef(0);
  // the clock used to label forecast days; refreshed every minute so "Today" moves at the place's midnight
  const [clock, setClock] = useState(0);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read the clock after hydration
    setClock(Date.now());
    const timer = setInterval(() => setClock(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  // place search, debounced; a newer request always wins
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return;
    const ctrl = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- results of the previous query must not stay clickable
    setPlaces(null);
    const timer = setTimeout(() => {
      setSearchState("loading");
      fetch(`/api/places?q=${encodeURIComponent(q)}`, { signal: ctrl.signal })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status === 429 ? "busy" : "search"))))
        .then((body: { places: Place[] }) => {
          setPlaces(body.places ?? []);
          setSearchState("idle");
        })
        .catch((e: unknown) => {
          if ((e as Error).name !== "AbortError") setSearchState((e as Error).message === "busy" ? "busy" : "error");
        });
    }, 300);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [query]);

  function loadForecast(place: Place) {
    const id = ++reqId.current;
    setSource({ kind: "live", place, day: 0 });
    setLive({ status: "loading" });
    setPlaces(null);
    setQuery("");
    fetch(`/api/weather?lat=${place.lat.toFixed(2)}&lon=${place.lon.toFixed(2)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status === 429 ? "busy" : "weather"))))
      .then((body: { days: ForecastDay[] }) => {
        if (id !== reqId.current) return;
        if (!body.days?.length) return setLive({ status: "error" });
        setLive({ status: "ready", days: body.days });
      })
      .catch((e: unknown) => {
        if (id === reqId.current) setLive({ status: "error", tooMany: (e as Error).message === "busy" });
      });
  }

  const replay = source.kind === "replay" ? REPLAYS.find((r) => r.id === source.id) ?? REPLAYS[0] : null;
  const liveDay = source.kind === "live" && live.status === "ready" ? live.days[Math.min(source.day, live.days.length - 1)] : null;
  const weather = replay ? replay.weather : liveDay?.weather ?? null;
  const place = replay ? replay.place : source.kind === "live" ? source.place : REPLAYS[0].place;
  const date = replay ? replay.date : liveDay?.date ?? "";
  const placeName = [place.name, place.region].filter(Boolean).join(", ");

  const input: PlanInput | null = useMemo(
    () =>
      weather && date
        ? {
            weather,
            lat: place.lat,
            lon: place.lon,
            date,
            workload,
            inShade,
            acclimatised: !newWorkers,
            targetMinutes: hoursNeeded * 60,
            earliest,
            latest: Math.max(latest, earliest + 1),
            usualStart,
            usualEnd: Math.max(usualEnd, usualStart + 1),
            crewSize,
          }
        : null,
    [weather, place.lat, place.lon, date, workload, inShade, newWorkers, hoursNeeded, earliest, latest, usualStart, usualEnd, crewSize],
  );
  const plan = useMemo(() => (input ? tryBuildPlan(input) : null), [input]);

  const stat = (icon: React.ReactNode, label: string, value: string, sub?: string) => (
    <div className="rounded-2xl bg-sand px-4 py-3">
      <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-ink-soft">
        {icon} {label}
      </div>
      <div className="mt-1 font-display text-2xl font-bold leading-tight">{value}</div>
      {sub && <div className="text-xs text-ink-soft">{sub}</div>}
    </div>
  );

  const dayNames = [t("today"), t("tomorrow"), t("dayAfter")];

  return (
    <div className="mx-auto max-w-6xl px-4">
      <section className="grid gap-6 pb-8 pt-8 sm:pt-12 lg:grid-cols-[1.15fr_0.85fr] lg:items-end">
        <div>
          <p className="text-sm font-semibold text-shade">{t("heroKicker")}</p>
          <h1 className="mt-2 font-display text-4xl font-extrabold leading-[1.05] tracking-tight sm:text-5xl">{t("heroTitle")}</h1>
          <p className="mt-4 max-w-2xl text-lg text-ink-soft">{t("heroBody")}</p>
        </div>
        {plan && plan.usualUnsafeWorkerHours > 0 && (
          <motion.div
            key={`${placeName}${date}`}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="rounded-3xl bg-ink p-5 text-paper"
          >
            <p className="text-sm text-paper/70">
              {placeName} · {dateLabel(lang, date)}
            </p>
            <p className="mt-2 font-display text-5xl font-extrabold text-[#f0b648]" data-testid="hero-usual-over">
              {plan.usualUnsafeWorkerHours}
            </p>
            <p className="text-base font-semibold">{t("usualOver")}</p>
            <p className="mt-1 text-sm text-paper/70">
              {crewSize} × {hourLabel(lang, usualStart)}–{hourLabel(lang, usualEnd)}
            </p>
          </motion.div>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-[380px_minmax(0,1fr)]">
        <div className="flex flex-col gap-6">
          <section className={card} aria-labelledby="place-h">
            <h2 id="place-h" className="font-display text-lg font-bold">{t("stepPlace")}</h2>
            <label className="relative mt-3 block">
              <span className="sr-only">{t("searchPlace")}</span>
              <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-soft" aria-hidden />
              <input
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  if (e.target.value.trim().length < 2) {
                    setPlaces(null);
                    setSearchState("idle");
                  }
                }}
                placeholder={t("searchPlace")}
                maxLength={60}
                className="w-full rounded-xl border border-line bg-sand py-2.5 pl-10 pr-3 text-base"
              />
            </label>
            {searchState === "loading" && <p className="mt-2 text-sm text-ink-soft">{t("searching")}</p>}
            {searchState === "error" && <p role="alert" className="mt-2 text-sm text-stop">{t("searchFailed")}</p>}
            {searchState === "busy" && <p role="alert" className="mt-2 text-sm text-stop">{t("tooMany")}</p>}
            {places && searchState === "idle" && query.trim().length >= 2 && (
              <ul className="mt-2 overflow-hidden rounded-xl border border-line" data-testid="place-results">
                {places.length === 0 && <li className="px-3 py-2 text-sm text-ink-soft">{t("noPlaces")}</li>}
                {places.map((p) => (
                  <li key={`${p.name}${p.lat}${p.lon}`}>
                    <button
                      type="button"
                      onClick={() => loadForecast(p)}
                      className="flex w-full items-center gap-2 border-b border-line bg-paper px-3 py-2.5 text-left text-sm last:border-b-0 hover:bg-shade-soft"
                    >
                      <MapPin size={15} className="shrink-0 text-shade" aria-hidden />
                      <span>
                        <span className="font-semibold">{p.name}</span>
                        {p.region && <span className="text-ink-soft"> · {p.region}</span>}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {source.kind === "live" && (
              <div className="mt-3 rounded-2xl bg-shade-soft p-3">
                <p className="flex items-center gap-1.5 text-sm font-bold text-shade-deep">
                  <CloudSun size={16} aria-hidden /> {t("liveForecast")}: {placeName}
                </p>
                {live.status === "loading" && <p className="mt-1 text-sm text-ink-soft">{t("loadingForecast")}</p>}
                {live.status === "error" && (
                  <p role="alert" className="mt-1 text-sm text-stop">
                    {t(live.tooMany ? "tooMany" : "forecastFailed")}{" "}
                    <button type="button" className="font-bold underline" onClick={() => loadForecast(source.place)}>
                      {t("retry")}
                    </button>
                  </p>
                )}
                {live.status === "ready" && (
                  <div className="mt-2 flex gap-1.5" role="group" aria-label={t("planFor")}>
                    {live.days.slice(0, 3).map((d, i) => (
                      <button
                        key={d.date}
                        title={dateLabel(lang, d.date)}
                        type="button"
                        aria-pressed={source.day === i}
                        onClick={() => setSource({ ...source, day: i })}
                        className={`flex-1 rounded-xl px-2 py-1.5 text-sm font-bold ${
                          source.day === i ? "bg-shade text-paper" : "bg-paper text-ink-soft"
                        }`}
                      >
                        {(() => {
                          const off = clock > 0 && source.kind === "live" ? dayOffset(d.date, d.weather, source.place.lon, clock) : d.offset;
                          return off !== undefined && dayNames[off] ? dayNames[off] : dateLabel(lang, d.date);
                        })()}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <p className="mt-4 flex items-center gap-1.5 text-sm font-semibold text-ink-soft">
              <History size={15} aria-hidden /> {t("replayTitle")}
            </p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {REPLAYS.map((r) => {
                const on = source.kind === "replay" && source.id === r.id;
                return (
                  <button
                    key={r.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      reqId.current++;
                      setSource({ kind: "replay", id: r.id });
                    }}
                    className={`rounded-2xl border px-3 py-2 text-left transition-colors ${
                      on ? "border-shade bg-shade-soft" : "border-line bg-sand hover:border-shade/50"
                    }`}
                  >
                    <span className="block text-sm font-bold">{r.place.name}</span>
                    <span className="block text-xs text-ink-soft">{dateLabel(lang, r.date)}</span>
                    <span className="mt-0.5 block text-xs text-ink-soft">{r.note[lang]}</span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className={card} aria-labelledby="crew-h">
            <h2 id="crew-h" className="font-display text-lg font-bold">{t("stepCrew")}</h2>
            <fieldset className="mt-3">
              <legend className="text-sm font-semibold">{t("workload")}</legend>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {WORKLOADS.map((w) => (
                  <label
                    key={w}
                    className={`cursor-pointer rounded-2xl border px-3 py-2 transition-colors ${
                      workload === w ? "border-shade bg-shade-soft" : "border-line bg-sand hover:border-shade/50"
                    }`}
                  >
                    <input type="radio" name="workload" value={w} checked={workload === w} onChange={() => setWorkload(w)} className="sr-only" />
                    <span className="block text-sm font-bold">{t(`wl_${w}`)}</span>
                    <span className="block text-xs text-ink-soft">{t(`wl_${w}_eg`)}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="mt-4 grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1 text-sm font-semibold">
                {t("crewSize")}
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={500}
                  value={crewText}
                  onChange={(e) => setCrewText(e.target.value.replace(/[^0-9]/g, "").slice(0, 3))}
                  onBlur={() => setCrewText(String(crewSize))}
                  className={selectCls}
                />
              </label>
              <label className="flex flex-col gap-1 text-sm font-semibold">
                {t("hoursNeeded")}
                <select value={hoursNeeded} onChange={(e) => setHoursNeeded(Number(e.target.value))} className={selectCls}>
                  {[4, 5, 6, 7, 8, 9, 10].map((h) => (
                    <option key={h} value={h}>
                      {durationLabel(lang, h * 60)}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="mt-4">
              <p className="text-sm font-semibold">{t("usualShift")}</p>
              <div className="mt-1 flex items-center gap-2">
                <HourSelect label={`${t("usualShift")} ${t("startAt")}`} value={usualStart} from={0} to={22} onChange={(v) => { setUsualStart(v); if (usualEnd <= v) setUsualEnd(v + 1); }} />
                <span className="text-sm text-ink-soft">{t("to")}</span>
                <HourSelect label={`${t("usualShift")} ${t("finishBy")}`} value={Math.max(usualEnd, usualStart + 1)} from={usualStart + 1} to={24} onChange={setUsualEnd} />
              </div>
            </div>
            <div className="mt-4">
              <p className="text-sm font-semibold">{t("window")}</p>
              <div className="mt-1 flex items-center gap-2">
                <HourSelect label={`${t("window")} ${t("startAt")}`} value={earliest} from={0} to={22} onChange={(v) => { setEarliest(v); if (latest <= v) setLatest(v + 1); }} />
                <span className="text-sm text-ink-soft">{t("to")}</span>
                <HourSelect label={`${t("window")} ${t("finishBy")}`} value={Math.max(latest, earliest + 1)} from={earliest + 1} to={24} onChange={setLatest} />
              </div>
            </div>
            <div className="mt-4 flex flex-col gap-2">
              <Toggle checked={inShade} onChange={setInShade} label={t("shade")} hint={t("shadeHint")} />
              <Toggle checked={newWorkers} onChange={setNewWorkers} label={t("newWorkers")} hint={t("newWorkersHint")} />
            </div>
          </section>
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          {!plan || !input ? (
            <section className={`${card} flex min-h-64 items-center justify-center text-ink-soft`} aria-live="polite">
              {live.status === "error" ? t(live.tooMany ? "tooMany" : "forecastFailed") : input ? t("planFailed") : t("loadingForecast")}
            </section>
          ) : (
            <>
              <section className={card} aria-labelledby="result-h" data-testid="plan-result">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 id="result-h" className="font-display text-2xl font-bold">{t("resultTitle")}</h2>
                  <p className="text-sm text-ink-soft">
                    {placeName} · {dateLabel(lang, date)}
                    {replay && <span className="ml-2 rounded-full bg-sand-deep px-2 py-0.5 text-xs font-bold">{t("replay")}</span>}
                  </p>
                </div>

                {plan.blocks.length === 0 ? (
                  <div role="alert" className="mt-4 flex gap-3 rounded-2xl bg-stop-soft p-4 text-stop">
                    <TriangleAlert className="mt-0.5 shrink-0" aria-hidden />
                    <div>
                      <p className="font-bold">{t("noSafeTitle")}</p>
                      <p className="text-sm">{t("noSafeBody")}</p>
                    </div>
                  </div>
                ) : (
                  <ol className="mt-4 flex flex-wrap items-stretch gap-2" data-testid="plan-blocks">
                    {plan.blocks.map((b, i) => (
                      <li key={b.start} className="contents">
                        <span className="flex items-center gap-2 rounded-2xl bg-shade px-4 py-3 font-display text-xl font-bold text-paper">
                          {i === 0 ? <Sunrise size={20} aria-hidden /> : <Sunset size={20} aria-hidden />}
                          {hourLabel(lang, b.start)} – {hourLabel(lang, b.end)}
                        </span>
                        {plan.blocks[i + 1] && (
                          <span className="rest-hatch flex items-center rounded-2xl border border-line bg-sand px-4 py-3 text-sm font-bold text-ink-soft">
                            {t("middayBreak")}: {hourLabel(lang, b.end)} – {hourLabel(lang, plan.blocks[i + 1].start)}
                          </span>
                        )}
                      </li>
                    ))}
                  </ol>
                )}

                {plan.blocks.length > 0 && plan.shortfallMin > 0 && (
                  <div role="status" className="mt-3 flex gap-3 rounded-2xl bg-[#fdf1d8] p-4 text-[#7a4b00]" data-testid="shortfall">
                    <TriangleAlert className="mt-0.5 shrink-0" aria-hidden />
                    <div>
                      <p className="font-bold">{t("shortfallTitle")}</p>
                      <p className="text-sm">
                        {t("shortfallBody", {
                          got: durationLabel(lang, plan.productiveMin),
                          want: durationLabel(lang, input.targetMinutes),
                          crew: plan.crewNeeded,
                          have: crewSize,
                        })}
                      </p>
                    </div>
                  </div>
                )}
                {plan.usualUnsafeMin === 0 && plan.shortfallMin === 0 && (
                  <p className="mt-3 flex items-center gap-2 rounded-2xl bg-shade-soft p-3 text-sm font-bold text-shade-deep">
                    <ShieldCheck size={18} aria-hidden /> {t("coolDay")}
                  </p>
                )}

                <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
                  {stat(<Timer size={14} aria-hidden />, t("productive"), durationLabel(lang, plan.productiveMin), t("perWorker"))}
                  {stat(
                    <TriangleAlert size={14} aria-hidden />,
                    t("peak"),
                    `${plan.peakWbgt.toFixed(1)}°C`,
                    `${t("wbgt")} · ${hourLabel(lang, plan.peakHour)}`,
                  )}
                  {stat(<Droplets size={14} aria-hidden />, t("water"), `${plan.waterLitres} ${t("litres")}`, t("forCrew"))}
                  {stat(<Users size={14} aria-hidden />, t("crewSize"), String(crewSize), t(`wl_${workload}`))}
                </div>

                <div className="mt-6 grid items-center gap-6 md:grid-cols-[300px_minmax(0,1fr)]">
                  <HeatDial plan={plan} selected={selected} onSelect={setSelected} />
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold uppercase tracking-wide text-ink-soft">{t("hourly")}</h3>
                    <div className="mt-2">
                      <HourChart plan={plan} selected={selected} onSelect={setSelected} />
                    </div>
                    <HourDetail hour={plan.hours[selected ?? plan.peakHour]} />
                  </div>
                </div>
              </section>

              <section className={card} aria-labelledby="compare-h">
                <h2 id="compare-h" className="font-display text-xl font-bold">{t("usualVsPlan")}</h2>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <div className="rounded-2xl border border-stop/30 bg-stop-soft p-4">
                    <p className="text-sm font-bold text-stop">
                      {t("usualLabel")} · {hourLabel(lang, usualStart)} – {hourLabel(lang, input.usualEnd)}
                    </p>
                    <p className="mt-1 font-display text-3xl font-extrabold text-stop" data-testid="usual-unsafe">
                      {durationLabel(lang, plan.usualUnsafeMin)}
                    </p>
                    <p className="text-sm text-stop">{t("overLimit")} · {t("perWorker")}</p>
                    <CompareBar hours={plan.hours.filter((h) => h.usual).map((h) => ({ work: h.limitMin, over: 60 - h.limitMin, color: BAND_COLOR[h.band] }))} />
                  </div>
                  <div className="rounded-2xl border border-shade/30 bg-shade-soft p-4">
                    <p className="text-sm font-bold text-shade-deep">{t("planLabel")}</p>
                    <p className="mt-1 font-display text-3xl font-extrabold text-shade-deep">
                      {plan.blocks.length === 0 ? t("noPlan") : durationLabel(lang, 0)}
                    </p>
                    <p className="text-sm text-shade-deep">{plan.blocks.length === 0 ? t("noSafeTitle") : t("withinLimit")}</p>
                    <CompareBar hours={plan.hours.filter((h) => h.scheduled).map((h) => ({ work: h.safeWorkMin, over: 0, color: BAND_COLOR[h.band] }))} />
                  </div>
                </div>
                <p className="mt-4 text-base">
                  <span className="font-display text-2xl font-extrabold text-stop">{plan.usualUnsafeWorkerHours}</span>{" "}
                  <span className="font-semibold">{t("usualOver")}</span>
                  {plan.blocks.length > 0 && (
                    <>
                      {" · "}
                      <span className="font-display text-2xl font-extrabold text-shade">0</span>{" "}
                      <span className="font-semibold">{t("planOver")}</span>
                    </>
                  )}
                </p>
                <p className="mt-1 text-xs text-ink-soft">{t("estimate")}</p>
              </section>

              <SharePanel plan={plan} input={input} placeName={placeName} lat={place.lat} lon={place.lon} date={date} countryCode={place.countryCode} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** The numbers behind one hour: what the model estimated and what it allows. */
function HourDetail({ hour }: { hour: HourPlan }) {
  const { lang, t } = useLang();
  return (
    <p className="mt-3 rounded-xl bg-sand px-3 py-2 text-sm text-ink-soft" data-testid="hour-detail">
      <span className="font-bold text-ink">{hourLabel(lang, hour.hour)}</span>
      {" · "}
      {t("wbgt")} <span className="font-bold" style={{ color: BAND_COLOR[hour.band] }}>{hour.wbgt.toFixed(1)}°C</span>
      {" · "}
      {t("globe")} {hour.tg.toFixed(1)}°C · {t("wetBulb")} {hour.tnwb.toFixed(1)}°C
      {" · "}
      {hour.safeWorkMin === 0 ? t("stopWork") : `${hour.safeWorkMin} ${t("work")} / ${60 - hour.safeWorkMin} ${t("rest")}`}
    </p>
  );
}

function CompareBar({ hours }: { hours: { work: number; over: number; color: string }[] }) {
  if (hours.length === 0) return <div className="mt-3 h-4 rounded-full bg-paper/70" />;
  return (
    <div className="mt-3 flex h-4 gap-[2px] overflow-hidden rounded-full" aria-hidden="true">
      {hours.map((h, i) => (
        <div key={i} className="flex flex-1 overflow-hidden rounded-sm bg-paper/70">
          <div style={{ width: `${(h.work / 60) * 100}%`, background: "#1f8a70" }} />
          <div style={{ width: `${(h.over / 60) * 100}%`, background: "#c0362c" }} />
        </div>
      ))}
    </div>
  );
}
