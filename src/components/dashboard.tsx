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

const POLL_MS = 8000;
const IDLE_AFTER_MS = 15 * 60 * 1000;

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
  const [urgent, setUrgent] = useState<Checkin[]>([]);
  const [failed, setFailed] = useState(false);
  const [updated, setUpdated] = useState<Date | null>(null);
  const [nowMs, setNowMs] = useState(0);
  const [copied, setCopied] = useState<string | null>(null);
  const busy = useRef(false);
  const lastActive = useRef(0);
  const [idle, setIdle] = useState(false);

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
        // asked for separately, so a flood of "I am fine" taps can never push a real alert out of the list
        backend()
          .from("checkins")
          .select("id, plan_id, worker_name, status, created_at")
          .in("status", ["unwell", "stopped"])
          .order("created_at", { ascending: false })
          .limit(100),
      ]);
      if (p.error || c.error || a.error) {
        setFailed(true);
      } else {
        setFailed(false);
        setPlans((p.data ?? []) as PlanRow[]);
        const rows = (c.data ?? []) as Checkin[];
        const urgent = (a.data ?? []) as Checkin[];
        setCheckins(rows);
        setUrgent(urgent);
        setUpdated(new Date());
        setNowMs(Date.now());
      }
    } catch {
      setFailed(true);
    } finally {
      busy.current = false;
    }
  }, []);

  const signedIn = session.status === "in";
  const userId = session.status === "in" ? session.user.id : null;
  useEffect(() => {
    // never show one supervisor's crews to the next person who signs in on this tab
    // eslint-disable-next-line react-hooks/set-state-in-effect -- clear rows when the signed-in user changes
    setPlans(null);
    setCheckins([]);
    setUrgent([]);
  }, [userId]);

  useEffect(() => {
    if (!signedIn) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads rows from the backend, then polls for new check-ins
    void loadAll();
    // Poll only while the supervisor is here: an open tab left overnight must not keep the database awake.
    lastActive.current = Date.now();
    const touch = () => {
      const wasIdle = Date.now() - lastActive.current > IDLE_AFTER_MS;
      lastActive.current = Date.now();
      if (wasIdle) {
        setIdle(false);
        void loadAll();
      }
    };
    const events = ["pointerdown", "pointermove", "keydown", "visibilitychange"] as const;
    events.forEach((e) => document.addEventListener(e, touch, { passive: true }));
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastActive.current > IDLE_AFTER_MS) return setIdle(true);
      void loadAll();
    }, POLL_MS);
    return () => {
      clearInterval(timer);
      events.forEach((e) => document.removeEventListener(e, touch));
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
  const hourAgo = nowMs - 2 * 3600_000; // an unwell or stopped check-in stays flagged for two hours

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
      {failed && <p role="alert" className="mt-4 rounded-xl bg-stop-soft px-3 py-2 text-sm font-semibold text-stop">{t("backendDown")}</p>}
      {plans === null && !failed && <p className="mt-8 text-ink-soft">…</p>}
      {plans && plans.length === 0 && (
        <div className="mt-8 rounded-3xl border border-dashed border-line bg-paper p-8 text-center text-ink-soft">{t("dashEmpty")}</div>
      )}
      <div className="mt-6 grid gap-5 lg:grid-cols-2">
        {(plans ?? []).map((p) => {
          const mine = checkins.filter((c) => c.plan_id === p.id);
          const alerts = urgent.filter((c) => c.plan_id === p.id && new Date(c.created_at).getTime() > hourAgo);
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
              {alerts.length > 0 && (
                <p role="alert" className="mt-4 flex items-center gap-2 rounded-xl bg-stop px-3 py-2 text-sm font-bold text-white" data-testid="plan-alert">
                  <BellRing size={16} aria-hidden /> {[...new Set(alerts.map((a) => a.worker_name))].join(", ")} {t("alertUnwell")}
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
                      <span className="truncate font-semibold">{c.worker_name}</span>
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
