"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Droplets, HeartPulse, Phone, Square, ThumbsUp, TriangleAlert, Volume2, Hand } from "lucide-react";
import { backend, backendConfigured } from "@/lib/backend";
import { hourLabel, type Key } from "@/lib/i18n";
import { crewSpeech, dateLabel, emergencyText } from "@/lib/message";
import { parseSharedPlan, sentPlanFor, type SharedPlan } from "@/lib/shared-plan";
import { hourAt, todayAt } from "@/lib/weather";
import { BAND_COLOR } from "./heat-dial";
import { useLang } from "./lang";
import { useSpeech } from "./share-panel";

type Load = { status: "loading" } | { status: "missing" } | { status: "error" } | { status: "ready"; plan: SharedPlan };
type Status = "ok" | "thirsty" | "unwell" | "stopped";
interface Counts {
  ok: number;
  thirsty: number;
  unwell: number;
  stopped: number;
}

const NAME_STORE = "chhaanv.worker";
const STATUS_UI: { id: Status; key: Key; cls: string; icon: React.ReactNode }[] = [
  { id: "ok", key: "st_ok", cls: "bg-safe text-white", icon: <ThumbsUp aria-hidden /> },
  { id: "thirsty", key: "st_thirsty", cls: "bg-[#2f7fc1] text-white", icon: <Droplets aria-hidden /> },
  { id: "unwell", key: "st_unwell", cls: "bg-high text-white", icon: <HeartPulse aria-hidden /> },
  { id: "stopped", key: "st_stopped", cls: "bg-stop text-white", icon: <Hand aria-hidden /> },
];

export function CrewView({ code }: { code: string }) {
  const { lang, setLang, t } = useLang();
  const speech = useSpeech();
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [counts, setCounts] = useState<Counts | null>(null);
  const [name, setName] = useState("");
  const [sending, setSending] = useState<Status | null>(null);
  const [note, setNote] = useState<{ kind: "ok" | "bad"; key: Key } | null>(null);
  const [now, setNow] = useState<number | null>(null);

  // the crew page opens in Hindi unless this phone already chose a language
  useEffect(() => {
    try {
      if (!window.localStorage.getItem("chhaanv.lang")) setLang("hi", false); // for this page only: not saved
      // eslint-disable-next-line react-hooks/set-state-in-effect -- restore the worker's saved name after hydration
      setName(window.localStorage.getItem(NAME_STORE) ?? "");
    } catch {
      /* ignore */
    }
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [setLang]);

  const refreshCounts = useCallback(() => {
    if (!backendConfigured()) return;
    Promise.resolve(backend().rpc("crew_status", { p_code: code }))
      .then(({ data }) => {
        if (data && typeof data === "object") {
          const d = data as Record<string, unknown>;
          const n = (v: unknown) => (typeof v === "number" ? v : 0);
          setCounts({ ok: n(d.ok), thirsty: n(d.thirsty), unwell: n(d.unwell), stopped: n(d.stopped) });
        }
      })
      .catch(() => undefined);
  }, [code]);

  useEffect(() => {
    let live = true;
    if (!backendConfigured()) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- no backend in this build: show the error state
      setLoad({ status: "error" });
      return;
    }
    Promise.resolve(backend().rpc("get_shared_plan", { p_code: code }))
      .then(({ data, error }) => {
        if (!live) return;
        if (error) return setLoad({ status: "error" });
        const plan = parseSharedPlan(data);
        setLoad(plan ? { status: "ready", plan } : { status: "missing" });
      })
      .catch(() => live && setLoad({ status: "error" }));
    refreshCounts();
    return () => {
      live = false;
    };
  }, [code, refreshCounts]);

  const shared = load.status === "ready" ? load.plan : null;
  const plan = useMemo(() => (shared ? sentPlanFor(shared) : null), [shared]);

  async function send(status: Status) {
    const clean = name.trim();
    if (!clean) return setNote({ kind: "bad", key: "checkinNameNeeded" });
    if (sending) return;
    setSending(status);
    setNote(null);
    try {
      window.localStorage.setItem(NAME_STORE, clean.slice(0, 40));
    } catch {
      /* ignore */
    }
    try {
      const { data, error } = await backend().rpc("submit_checkin", { p_code: code, p_name: clean, p_status: status });
      const res = (data ?? {}) as { ok?: boolean; reason?: string };
      if (error || !res.ok) {
        setNote({ kind: "bad", key: res.reason === "too_many" ? "checkinTooMany" : res.reason === "name_required" ? "checkinNameNeeded" : "checkinFailed" });
      } else {
        setNote({ kind: "ok", key: "checkinSent" });
        refreshCounts();
      }
    } catch {
      setNote({ kind: "bad", key: "checkinFailed" });
    } finally {
      setSending(null);
    }
  }

  if (load.status === "loading") return <p className="mx-auto max-w-md px-4 py-16 text-center text-lg text-ink-soft">…</p>;
  if (load.status !== "ready" || !plan || !shared) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center" role="alert">
        <TriangleAlert className="mx-auto text-high" size={36} aria-hidden />
        <p className="mt-3 text-lg font-semibold">
          {t(load.status === "error" ? "backendDown" : load.status === "ready" ? "crewPlanFailed" : "crewNotFound")}
        </p>
        {load.status === "ready" && <p className="mt-3 text-base">{emergencyText(lang, shared?.country_code)}</p>}
      </div>
    );
  }

  // the site's clock and calendar, not the phone's: a worker's phone can be set to another time zone
  const hourNow = now !== null ? hourAt(shared.weather, shared.lon, now) : null;
  const isToday = now !== null ? todayAt(shared.weather, shared.lon, now) === shared.plan_date : false;
  // "Right now" advice is only shown on the day the plan was made for
  const cur = isToday && hourNow !== null ? plan.hours[hourNow] : null;
  const nowText = !cur
    ? ""
    : !cur.scheduled
      ? cur.band === "stop" || cur.band === "high"
        ? t("crewNowStop")
        : t("crewNowOff")
      : cur.safeWorkMin >= 60
        ? t("crewNowFull")
        : t("crewNowWork", { w: cur.safeWorkMin, r: 60 - cur.safeWorkMin });
  const speechInput = {
    lang,
    siteName: shared.site_name,
    placeName: shared.place_name,
    dateLabel: dateLabel(lang, shared.plan_date),
    plan,
    countryCode: shared.country_code,
  };
  const india = shared.country_code === "IN";

  return (
    <div className="mx-auto flex max-w-md flex-col gap-4 px-4 py-5">
      <header>
        <p className="text-sm font-semibold text-shade">{t("crewTitle")}</p>
        <h1 className="font-display text-3xl font-extrabold leading-tight">{shared.site_name}</h1>
        <p className="text-base text-ink-soft">
          {shared.place_name} · {dateLabel(lang, shared.plan_date)}
        </p>
        {now && !isToday && (
          <p role="note" className="mt-2 rounded-xl bg-[#fdf1d8] px-3 py-2 text-base font-bold text-[#7a4b00]" data-testid="not-today">
            {t("notToday", { date: dateLabel(lang, shared.plan_date) })}
          </p>
        )}
      </header>

      <section className="rounded-3xl bg-ink p-5 text-paper" aria-label={t("crewTitle")} data-testid="crew-blocks">
        {plan.blocks.length === 0 ? (
          <p className="text-2xl font-bold">{t("noSafeTitle")}</p>
        ) : (
          plan.blocks.map((b, i) => (
            <div key={b.start}>
              <p className="font-display text-3xl font-extrabold text-[#8fe0c9]">
                {hourLabel(lang, b.start)} – {hourLabel(lang, b.end)}
              </p>
              <p className="text-sm text-paper/70">{t("work")}</p>
              {plan.blocks[i + 1] && (
                <p className="my-3 rounded-xl bg-paper/10 px-3 py-2 text-lg font-bold text-[#f0b648]">
                  {t("middayBreak")}: {hourLabel(lang, b.end)} – {hourLabel(lang, plan.blocks[i + 1].start)}
                </p>
              )}
            </div>
          ))
        )}
        {speech.supported && (
          <button
            type="button"
            onClick={() => (speech.speaking ? speech.stop() : speech.speak(crewSpeech(speechInput), lang))}
            className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-paper px-4 py-3 text-lg font-bold text-ink"
          >
            {speech.speaking ? <Square size={18} aria-hidden /> : <Volume2 aria-hidden />}
            {speech.speaking ? t("stopListening") : t("listen")}
          </button>
        )}
      </section>

      {cur && (
        <section className="rounded-3xl border-2 p-4" style={{ borderColor: BAND_COLOR[cur.band] }} aria-live="polite" data-testid="crew-now">
          <p className="text-sm font-bold uppercase tracking-wide text-ink-soft">
            {t("crewNow")} · {hourLabel(lang, cur.hour)}
          </p>
          <p className="mt-1 text-2xl font-bold leading-snug" style={{ color: BAND_COLOR[cur.band] }}>
            {nowText}
          </p>
        </section>
      )}

      <section className="rounded-3xl border border-line bg-paper p-4" aria-labelledby="checkin-h">
        <h2 id="checkin-h" className="font-display text-2xl font-bold">{t("crewCheckinTitle")}</h2>
        <label className="mt-3 flex flex-col gap-1 text-base font-semibold">
          {t("crewName")}
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={40}
            autoComplete="given-name"
            className="rounded-2xl border border-line bg-sand px-4 py-3 text-xl"
          />
        </label>
        <div className="mt-3 grid grid-cols-2 gap-2.5">
          {STATUS_UI.map((s) => (
            <button
              key={s.id}
              type="button"
              disabled={sending !== null}
              onClick={() => void send(s.id)}
              className={`flex min-h-24 flex-col items-center justify-center gap-1.5 rounded-2xl px-2 py-3 text-lg font-bold leading-tight shadow-sm transition-transform active:scale-95 disabled:opacity-60 ${s.cls}`}
            >
              {s.icon}
              {t(s.key)}
            </button>
          ))}
        </div>
        <p role="status" aria-live="polite" className={`mt-3 min-h-6 text-base font-bold ${note?.kind === "bad" ? "text-stop" : "text-shade"}`} data-testid="checkin-note">
          {note ? t(note.key) : ""}
        </p>
        {counts && counts.ok + counts.thirsty + counts.unwell + counts.stopped > 0 && (
          <p className="mt-1 text-sm text-ink-soft" data-testid="crew-counts">
            {t("crewToday")}: {counts.ok} {t("st_ok")} · {counts.thirsty} {t("st_thirsty")} · {counts.unwell} {t("st_unwell")} · {counts.stopped} {t("st_stopped")}
          </p>
        )}
      </section>

      <section className="rounded-3xl border border-line bg-paper p-4">
        <h2 className="text-sm font-bold uppercase tracking-wide text-ink-soft">{t("hourly")}</h2>
        <ul className="mt-2 flex flex-col gap-1.5">
          {plan.hours
            .filter((h) => h.scheduled)
            .map((h) => (
              <li key={h.hour} className={`flex items-center gap-3 rounded-xl px-3 py-2 ${isToday && hourNow === h.hour ? "bg-shade-soft" : "bg-sand"}`}>
                <span className="w-24 shrink-0 text-base font-bold">{hourLabel(lang, h.hour)}</span>
                <span className="flex h-3 flex-1 overflow-hidden rounded-full bg-sand-deep rest-hatch">
                  <span style={{ width: `${(h.safeWorkMin / 60) * 100}%`, background: BAND_COLOR[h.band] }} />
                </span>
                <span className="w-28 shrink-0 text-right text-sm font-semibold">
                  {h.safeWorkMin} {t("work")}
                  {h.safeWorkMin < 60 ? ` · ${60 - h.safeWorkMin} ${t("rest")}` : ""}
                </span>
              </li>
            ))}
        </ul>
      </section>

      <section className="flex flex-col gap-2 rounded-3xl bg-shade-soft p-4 text-base">
        <p className="flex gap-2 font-semibold"><Droplets className="mt-0.5 shrink-0 text-shade" aria-hidden /> {t("crewDrink")}</p>
        <p className="flex gap-2 font-semibold"><TriangleAlert className="mt-0.5 shrink-0 text-high" aria-hidden /> {t("crewSigns")}</p>
        {india ? (
          <a href="tel:108" className="mt-1 inline-flex items-center justify-center gap-2 rounded-2xl bg-stop px-4 py-3 text-lg font-bold text-white" data-testid="emergency">
            <Phone aria-hidden /> {emergencyText(lang, shared.country_code)}
          </a>
        ) : (
          <p className="mt-1 flex items-center justify-center gap-2 rounded-2xl bg-stop px-4 py-3 text-lg font-bold text-white" data-testid="emergency">
            <Phone aria-hidden /> {emergencyText(lang, shared.country_code)}
          </p>
        )}
      </section>
    </div>
  );
}
