"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { BellRing, Copy, ExternalLink, Trash2 } from "lucide-react";
import { backend } from "@/lib/backend";
import { useSession } from "@/lib/session";
import { dateLabel } from "@/lib/message";
import type { Key } from "@/lib/i18n";
import { AuthForm } from "./auth-form";
import { useLang } from "./lang";
import { QrImage } from "./share-panel";

interface PlanRow {
  id: number;
  share_code: string;
  site_name: string;
  place_name: string;
  plan_date: string;
  crew_size: number;
  workload: string;
  usual_unsafe_minutes: number;
  productive_minutes: number;
  peak_wbgt: number;
}
interface Checkin {
  id: number;
  plan_id: number;
  worker_name: string;
  status: "ok" | "thirsty" | "unwell" | "stopped";
  created_at: string;
}
interface Alert extends Checkin {
  site_name: string;
}

/** Every few seconds while the supervisor is here; once a minute when away or in another tab, never stopping. */
const POLL_ACTIVE_MS = 8000;
const POLL_AWAY_MS = 60_000;
const IDLE_AFTER_MS = 15 * 60 * 1000;
const MAX_ALERTS_SHOWN = 50;

/** Tell the supervisor about new alerts: page title, sound, vibration and a notification where allowed. */
function announceAlerts(unseen: Alert[], ctx: AudioContext | null, baseTitle: { current: string }, headline: (a: Alert) => string) {
  if (typeof document === "undefined" || unseen.length === 0) return;
  if (!baseTitle.current) baseTitle.current = document.title;
  document.title = `(${unseen.length}) ⚠ ${baseTitle.current}`;
  try {
    if (ctx) beep(ctx);
    navigator.vibrate?.([300, 150, 300]);
    if ("Notification" in window && Notification.permission === "granted") {
      new Notification(headline(unseen[0]), { body: unseen[0].site_name, tag: "chhaanv-alert" });
    }
  } catch {
    /* a phone browser may not allow page notifications; the title and the banner still change */
  }
}

/** A short two-tone beep. Browsers allow sound only after the page has been clicked or tapped once. */
function beep(ctx: AudioContext) {
  const t0 = ctx.currentTime;
  for (const [i, freq] of [880, 660].entries()) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t0 + i * 0.25);
    gain.gain.exponentialRampToValueAtTime(0.4, t0 + i * 0.25 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.25 + 0.22);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0 + i * 0.25);
    osc.stop(t0 + i * 0.25 + 0.24);
  }
}

const STATUS_CLS: Record<Checkin["status"], string> = {
  ok: "bg-shade-soft text-shade-deep",
  thirsty: "bg-[#dcecf9] text-[#1d5a8c]",
  unwell: "bg-[#fde5d6] text-[#a4410f]",
  stopped: "bg-stop-soft text-stop",
};

export function Dashboard() {
  const { lang, t } = useLang();
  const session = useSession();
  const [plans, setPlans] = useState<PlanRow[] | null>(null);
  const [checkins, setCheckins] = useState<Checkin[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const seenAlerts = useRef<Set<number> | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const [cueOn, setCueOn] = useState(false);
  const [cueBlocked, setCueBlocked] = useState(false);
  const baseTitle = useRef("");
  const [failed, setFailed] = useState(false);
  const [updated, setUpdated] = useState<Date | null>(null);
  const [nowMs, setNowMs] = useState(0);
  const [copied, setCopied] = useState<string | null>(null);
  const busy = useRef(false);
  const lastActive = useRef(0);
  const [idle, setIdle] = useState(false);

  // the newest announce function, so the polling loop always speaks the current language
  const announceRef = useRef<(unseen: Alert[]) => void>(() => undefined);
  useEffect(() => {
    announceRef.current = (unseen) =>
      announceAlerts(unseen, audio.current, baseTitle, (x) => `${x.worker_name}: ${t(`st_${x.status}` as Key)}`);
  });

  const loadAll = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const [p, c, a] = await Promise.all([
        backend()
          .from("plans")
          .select("id, share_code, site_name, place_name, plan_date, crew_size, workload, usual_unsafe_minutes, productive_minutes, peak_wbgt")
          .order("created_at", { ascending: false })
          .limit(50),
        backend().from("checkins").select("id, plan_id, worker_name, status, created_at").order("created_at", { ascending: false }).limit(300),
        // Alerts come from their own view: the latest unwell or stopped check-in per worker per plan in the
        // last two hours, across ALL of this supervisor's plans, filtered by the database clock. A flood of
        // routine taps, or more than 50 plans, cannot push a real alert out.
        backend()
          .from("recent_alerts")
          .select("id, plan_id, site_name, worker_name, status, created_at")
          .order("created_at", { ascending: false })
          .limit(1000),
      ]);
      if (p.error || c.error || a.error) {
        setFailed(true);
      } else {
        setFailed(false);
        setPlans((p.data ?? []) as PlanRow[]);
        const rows = (c.data ?? []) as Checkin[];
        const fresh = (a.data ?? []) as Alert[];
        setCheckins(rows);
        setAlerts(fresh);
        setUpdated(new Date());
        setNowMs(Date.now());
        // A cue for alerts not seen before on this page (none on the first load: those are already on screen).
        const seen = seenAlerts.current;
        const unseen = seen ? fresh.filter((x) => !seen.has(x.id)) : [];
        seenAlerts.current = new Set([...(seen ?? []), ...fresh.map((x) => x.id)]);
        if (unseen.length > 0) announceRef.current(unseen);
      }
    } catch {
      setFailed(true);
    } finally {
      busy.current = false;
    }
  }, []);

  async function enableCues() {
    try {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctx && !audio.current) audio.current = new Ctx();
      await audio.current?.resume();
      if (audio.current) beep(audio.current); // a test beep, so the supervisor knows what to listen for
      if ("Notification" in window && Notification.permission === "default") await Notification.requestPermission();
      setCueBlocked("Notification" in window && Notification.permission === "denied");
    } catch {
      /* sound or notifications are not available here; the banner still shows */
    }
    setCueOn(true);
  }

  const signedIn = session.status === "in";
  const userId = session.status === "in" ? session.user.id : null;
  useEffect(() => {
    // never show one supervisor's crews to the next person who signs in on this tab
    // eslint-disable-next-line react-hooks/set-state-in-effect -- clear rows when the signed-in user changes
    setPlans(null);
    setCheckins([]);
    setAlerts([]);
    seenAlerts.current = null;
  }, [userId]);

  useEffect(() => {
    if (!signedIn) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads rows from the backend, then polls for new check-ins
    void loadAll();
    // Every few seconds while the supervisor is here; once a minute when they are away or in another tab,
    // so an alert still arrives within a minute, while an unattended tab does not hammer the database.
    lastActive.current = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const away = () => document.visibilityState !== "visible" || Date.now() - lastActive.current > IDLE_AFTER_MS;
    const schedule = () => {
      timer = setTimeout(() => {
        setIdle(away());
        void loadAll().finally(schedule);
      }, away() ? POLL_AWAY_MS : POLL_ACTIVE_MS);
    };
    schedule();
    const touch = () => {
      const wasAway = away();
      lastActive.current = Date.now();
      if (document.visibilityState === "visible" && baseTitle.current) document.title = baseTitle.current;
      if (wasAway && !away()) {
        setIdle(false);
        if (timer) clearTimeout(timer);
        void loadAll().finally(schedule);
      }
    };
    const events = ["pointerdown", "pointermove", "keydown", "visibilitychange", "focus"] as const;
    events.forEach((e) => (e === "focus" ? window : document).addEventListener(e, touch, { passive: true }));
    return () => {
      if (timer) clearTimeout(timer);
      events.forEach((e) => (e === "focus" ? window : document).removeEventListener(e, touch));
    };
  }, [signedIn, loadAll]);

  async function remove(plan: PlanRow) {
    if (!window.confirm(t("confirmDelete"))) return;
    const { error } = await backend().from("plans").delete().eq("id", plan.id);
    if (error) return setFailed(true);
    setPlans((rows) => (rows ?? []).filter((r) => r.id !== plan.id));
    void loadAll();
  }

  async function copyLink(code: string) {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/p/${code}`);
      setCopied(code);
      setTimeout(() => setCopied((c) => (c === code ? null : c)), 1600);
    } catch {
      /* clipboard blocked: the link is visible on the card */
    }
  }

  if (session.status === "checking") return <p className="mx-auto max-w-md px-4 py-16 text-center text-ink-soft">{t("checking")}</p>;
  if (session.status === "unavailable")
    return <p role="alert" className="mx-auto max-w-md px-4 py-16 text-center font-semibold text-ink-soft">{t("backendDown")}</p>;
  if (session.status === "out")
    return (
      <div className="mx-auto max-w-md px-4 py-10">
        <p className="mb-4 text-ink-soft">{t("needSignIn")}</p>
        <div className="rounded-3xl border border-line bg-paper p-6">
          <AuthForm />
        </div>
      </div>
    );

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const fmtTime = (iso: string) =>
    new Intl.DateTimeFormat(lang === "hi" ? "hi-IN" : "en-IN", { hour: "numeric", minute: "2-digit", day: "numeric", month: "short" }).format(new Date(iso));
  const minutesAgo = (iso: string) => Math.max(0, Math.round((nowMs - Date.parse(iso)) / 60_000));

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-extrabold">{t("dashTitle")}</h1>
          <p className="text-sm text-ink-soft">
            {session.user.name || session.user.email}
            {updated && ` · ${t("lastUpdated")} ${new Intl.DateTimeFormat(lang === "hi" ? "hi-IN" : "en-IN", { hour: "numeric", minute: "2-digit", second: "2-digit" }).format(updated)}`}
          </p>
        </div>
        <Link href="/" className="rounded-xl bg-shade px-4 py-2.5 text-sm font-bold text-paper hover:bg-shade-deep">
          {t("makePlan")}
        </Link>
      </div>
      {idle && <p className="mt-4 rounded-xl bg-sand-deep px-3 py-2 text-sm font-semibold text-ink-soft">{t("dashPaused")}</p>}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void enableCues()}
          disabled={cueOn}
          className="inline-flex items-center gap-2 rounded-xl border border-line bg-paper px-3 py-2 text-sm font-bold disabled:opacity-70"
          data-testid="alert-cues"
        >
          <BellRing size={15} aria-hidden /> {t(cueOn ? "alertsCueOn" : "alertsCueOff")}
        </button>
        {cueOn && cueBlocked && <span className="text-xs text-ink-soft">{t("alertsCueBlocked")}</span>}
      </div>
      {alerts.length > 0 && (
        <section role="alert" aria-labelledby="alerts-h" className="mt-4 rounded-3xl bg-stop p-4 text-white" data-testid="alerts">
          <h2 id="alerts-h" className="flex items-center gap-2 font-display text-xl font-bold">
            <BellRing size={20} aria-hidden /> {t("alertsTitle")} ({alerts.length})
          </h2>
          <ul className="mt-2 flex flex-col gap-1.5">
            {alerts.slice(0, MAX_ALERTS_SHOWN).map((x) => (
              <li key={x.id} className="flex flex-wrap items-baseline gap-x-2 rounded-xl bg-white/10 px-3 py-1.5 text-sm">
                <bdi className="font-bold">{x.worker_name}</bdi>
                <span>{t(`st_${x.status}` as Key)}</span>
                <span className="text-white/80">
                  · <bdi>{x.site_name}</bdi> · {t("alertAgo", { min: minutesAgo(x.created_at) })}
                </span>
              </li>
            ))}
          </ul>
          {alerts.length > MAX_ALERTS_SHOWN && <p className="mt-2 text-sm">+{alerts.length - MAX_ALERTS_SHOWN}</p>}
        </section>
      )}
      {failed && <p role="alert" className="mt-4 rounded-xl bg-stop-soft px-3 py-2 text-sm font-semibold text-stop">{t("backendDown")}</p>}
      {plans === null && !failed && <p className="mt-8 text-ink-soft">…</p>}
      {plans && plans.length === 0 && (
        <div className="mt-8 rounded-3xl border border-dashed border-line bg-paper p-8 text-center text-ink-soft">{t("dashEmpty")}</div>
      )}
      <div className="mt-6 grid gap-5 lg:grid-cols-2">
        {(plans ?? []).map((p) => {
          const mine = checkins.filter((c) => c.plan_id === p.id);
          const planAlerts = alerts.filter((c) => c.plan_id === p.id);
          return (
            <article key={p.id} className="rounded-3xl border border-line bg-paper p-5" data-testid="plan-card">
              <div className="flex gap-4">
                <QrImage value={`${origin}/p/${p.share_code}`} size={96} />
                <div className="min-w-0 flex-1">
                  <h2 className="truncate font-display text-xl font-bold">{p.site_name}</h2>
                  <p className="text-sm text-ink-soft">
                    {p.place_name} · {dateLabel(lang, p.plan_date)}
                  </p>
                  <p className="mt-1 text-sm">
                    {p.crew_size} {t("crewSize")} · {t(`wl_${p.workload}` as Key)} · {t("peak")} {Number(p.peak_wbgt).toFixed(1)}°C
                  </p>
                  <p className="text-sm font-semibold text-shade">
                    {Math.round((p.usual_unsafe_minutes * p.crew_size) / 6) / 10} {t("usualOver")}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Link href={`/p/${p.share_code}`} className="inline-flex items-center gap-1 rounded-lg bg-shade-soft px-2.5 py-1.5 text-xs font-bold text-shade-deep">
                      <ExternalLink size={13} aria-hidden /> {t("openCrewPage")}
                    </Link>
                    <button type="button" onClick={() => void copyLink(p.share_code)} className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-xs font-bold">
                      <Copy size={13} aria-hidden /> {copied === p.share_code ? t("copied") : t("copyLink")}
                    </button>
                    <button type="button" onClick={() => void remove(p)} className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-xs font-bold text-stop">
                      <Trash2 size={13} aria-hidden /> {t("deletePlan")}
                    </button>
                  </div>
                </div>
              </div>
              {planAlerts.length > 0 && (
                <p className="mt-4 flex flex-wrap items-center gap-x-1.5 gap-y-1 rounded-xl bg-stop px-3 py-2 text-sm font-bold text-white" data-testid="plan-alert">
                  <BellRing size={16} aria-hidden />
                  {planAlerts.slice(0, 12).map((x, i) => (
                    <span key={x.id}>
                      <bdi>{x.worker_name}</bdi>
                      {i < Math.min(planAlerts.length, 12) - 1 ? "," : ""}
                    </span>
                  ))}
                  {planAlerts.length > 12 && <span>+{planAlerts.length - 12}</span>} {t("alertUnwell")}
                </p>
              )}
              <h3 className="mt-4 text-xs font-bold uppercase tracking-wide text-ink-soft">
                {t("checkins")} ({mine.length})
              </h3>
              {mine.length === 0 ? (
                <p className="mt-1 text-sm text-ink-soft">{t("noCheckins")}</p>
              ) : (
                <ul className="mt-2 flex max-h-56 flex-col gap-1.5 overflow-auto" data-testid="checkin-list">
                  {mine.slice(0, 40).map((c) => (
                    <li key={c.id} className="flex items-center justify-between gap-2 rounded-xl bg-sand px-3 py-1.5 text-sm">
                      <bdi className="truncate font-semibold">{c.worker_name}</bdi>
                      <span className="flex shrink-0 items-center gap-2">
                        <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${STATUS_CLS[c.status] ?? ""}`}>{t(`st_${c.status}` as Key)}</span>
                        <time className="text-xs text-ink-soft" dateTime={c.created_at}>{fmtTime(c.created_at)}</time>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}
