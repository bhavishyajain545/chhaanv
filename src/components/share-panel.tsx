"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import QRCode from "qrcode";
import { Check, Copy, ExternalLink, MessageCircle, Square, Volume2 } from "lucide-react";
import { toSnapshot, type Plan, type PlanInput } from "@/lib/heat";
import { crewMessage, crewSpeech, dateLabel } from "@/lib/message";
import type { Lang } from "@/lib/i18n";
import { backend } from "@/lib/backend";
import { useSession } from "@/lib/session";
import { AuthForm } from "./auth-form";
import { useLang } from "./lang";

interface Props {
  plan: Plan;
  input: PlanInput;
  placeName: string;
  lat: number;
  lon: number;
  date: string;
  countryCode?: string;
}

const SAVED_STORE = "chhaanv.saved";

export function useSpeech() {
  const [speaking, setSpeaking] = useState(false);
  // false on the server and during hydration, so both render the same HTML
  const supported = useSyncExternalStore(
    () => () => undefined,
    () => "speechSynthesis" in window,
    () => false,
  );
  useEffect(() => () => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
  }, []);
  function speak(text: string, lang: Lang) {
    if (!supported) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang === "hi" ? "hi-IN" : "en-IN";
    u.rate = 0.92;
    u.onend = () => setSpeaking(false);
    u.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(u);
  }
  function stop() {
    if (supported) window.speechSynthesis.cancel();
    setSpeaking(false);
  }
  return { supported, speaking, speak, stop };
}

export function QrImage({ value, size = 148 }: { value: string; size?: number }) {
  const alt = useLang().t("qrAlt");
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    QRCode.toDataURL(value, { margin: 1, width: size * 2, color: { dark: "#231c17", light: "#fffdf8" } })
      .then((url) => live && setSrc(url))
      .catch(() => live && setSrc(null));
    return () => {
      live = false;
    };
  }, [value, size]);
  if (!src) return <div style={{ width: size, height: size }} className="rounded-lg bg-sand-deep" />;
  // eslint-disable-next-line @next/next/no-img-element -- a data URL generated in the browser
  return <img src={src} width={size} height={size} alt={alt} className="rounded-lg border border-line" />;
}

export function SharePanel({ plan, input, placeName, lat, lon, date, countryCode }: Props) {
  const { t } = useLang();
  const session = useSession();
  const speech = useSpeech();
  const [msgLang, setMsgLang] = useState<Lang>("hi");
  const [siteName, setSiteName] = useState("");
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<"saveFailed" | "backendDown" | "capReached" | null>(null);
  // plan inputs → share code, for this browser tab: saving the same plan twice must not make a second link
  const [savedCodes, setSavedCodes] = useState<Record<string, string>>({});
  const [showAuth, setShowAuth] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (copyTimer.current) clearTimeout(copyTimer.current);
  }, []);

  // a saved link belongs to one exact plan: any change to the inputs hides it again
  const planKey = useMemo(() => JSON.stringify([input, placeName, date]), [input, placeName, date]);
  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem(SAVED_STORE);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- restore links saved earlier in this tab
      if (raw) setSavedCodes(JSON.parse(raw) as Record<string, string>);
    } catch {
      /* ignore */
    }
  }, []);
  const savedCode = session.status === "in" ? savedCodes[`${session.user.id}|${planKey}`] : undefined;
  const link = savedCode ? `${window.location.origin}/p/${savedCode}` : undefined;

  const msgInput = { lang: msgLang, siteName, placeName, dateLabel: dateLabel(msgLang, date), plan, countryCode, link };
  const message = crewMessage(msgInput);

  async function copy() {
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  async function save() {
    if (saving) return;
    if (session.status !== "in") return setShowAuth(true);
    setSaving(true);
    setSaveError(null);
    try {
      const { data, error } = await backend()
        .from("plans")
        .insert({
          site_name: siteName.trim().slice(0, 80) || placeName.slice(0, 80),
          place_name: placeName.slice(0, 120),
          lat,
          lon,
          plan_date: date,
          workload: input.workload,
          crew_size: input.crewSize,
          in_shade: input.inShade,
          acclimatised: input.acclimatised,
          target_minutes: input.targetMinutes,
          earliest: input.earliest,
          latest: input.latest,
          usual_start: input.usualStart,
          usual_end: input.usualEnd,
          weather: input.weather,
          usual_unsafe_minutes: plan.usualUnsafeMin,
          productive_minutes: plan.productiveMin,
          peak_wbgt: plan.peakWbgt,
          // the plan exactly as sent: the crew page shows this, whatever the heat model does later
          plan_snapshot: toSnapshot(plan),
          country_code: countryCode && /^[A-Z]{2}$/.test(countryCode) ? countryCode : null,
        })
        .select("share_code")
        .single();
      if (error || !data?.share_code) {
        const e = error as { status?: number; code?: string; message?: string } | null;
        if (e?.code === "P0001" || /daily plan limit/i.test(e?.message ?? "")) return setSaveError("capReached");
        return setSaveError(e?.status === 0 ? "backendDown" : "saveFailed");
      }
      const next = { ...savedCodes, [`${session.user.id}|${planKey}`]: String(data.share_code) };
      setSavedCodes(next);
      try {
        window.sessionStorage.setItem(SAVED_STORE, JSON.stringify(next));
      } catch {
        /* ignore */
      }
    } catch {
      setSaveError("backendDown");
    } finally {
      setSaving(false);
    }
  }

  const btn =
    "inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold transition-colors disabled:opacity-60";

  return (
    <section aria-labelledby="share-h" className="rounded-3xl border border-line bg-paper p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="share-h" className="font-display text-2xl font-bold">{t("shareTitle")}</h2>
          <p className="mt-1 max-w-xl text-sm text-ink-soft">{t("shareBody")}</p>
        </div>
        <div role="group" aria-label={t("messageLang")} className="inline-flex rounded-full border border-line bg-sand p-0.5 text-sm">
          {(["hi", "en"] as const).map((l) => (
            <button
              key={l}
              type="button"
              aria-pressed={msgLang === l}
              onClick={() => setMsgLang(l)}
              className={`rounded-full px-3 py-1 font-semibold ${msgLang === l ? "bg-ink text-paper" : "text-ink-soft"}`}
            >
              {l === "hi" ? "हिंदी" : "English"}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          <pre
            data-testid="crew-message"
            lang={msgLang}
            className="max-h-80 overflow-auto whitespace-pre-wrap rounded-2xl rounded-tl-sm bg-[#e7f7d9] p-4 font-sans text-[15px] leading-relaxed text-ink shadow-sm"
          >
            {message}
          </pre>
          <div className="mt-3 flex flex-wrap gap-2">
            <a
              className={`${btn} bg-[#128c4a] text-white hover:bg-[#0e7a40]`}
              href={`https://wa.me/?text=${encodeURIComponent(message)}`}
              target="_blank"
              rel="noreferrer"
            >
              <MessageCircle size={17} aria-hidden /> {t("whatsapp")}
            </a>
            <button type="button" onClick={copy} className={`${btn} border border-line bg-paper text-ink hover:bg-sand`}>
              {copied ? <Check size={17} aria-hidden /> : <Copy size={17} aria-hidden />} {copied ? t("copied") : t("copy")}
            </button>
            {speech.supported && (
              <button
                type="button"
                onClick={() => (speech.speaking ? speech.stop() : speech.speak(crewSpeech(msgInput), msgLang))}
                className={`${btn} border border-line bg-paper text-ink hover:bg-sand`}
              >
                {speech.speaking ? <Square size={15} aria-hidden /> : <Volume2 size={17} aria-hidden />}
                {speech.speaking ? t("stopListening") : t("listen")}
              </button>
            )}
          </div>
        </div>

        <div className="rounded-2xl bg-sand p-4">
          <h3 className="font-display text-lg font-bold">{t("saveTitle")}</h3>
          <p className="mt-1 text-sm text-ink-soft">{t("saveBody")}</p>
          {link ? (
            <div className="mt-3 flex flex-wrap items-center gap-4" data-testid="saved-link">
              <QrImage value={link} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">{t("saved")}</p>
                <p className="mt-1 break-all rounded-lg bg-paper px-2.5 py-2 font-mono text-xs" data-testid="crew-link">{link}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Link href={`/p/${savedCode}`} className={`${btn} bg-shade text-paper hover:bg-shade-deep`}>
                    <ExternalLink size={15} aria-hidden /> {t("openCrewPage")}
                  </Link>
                  <Link href="/dashboard" className={`${btn} border border-line bg-paper text-ink hover:bg-sand-deep`}>
                    {t("openDashboard")}
                  </Link>
                </div>
              </div>
            </div>
          ) : (
            <>
              <label className="mt-3 flex flex-col gap-1 text-sm font-semibold">
                {t("siteName")}
                <input
                  value={siteName}
                  onChange={(e) => setSiteName(e.target.value)}
                  maxLength={80}
                  placeholder={t("siteNamePh")}
                  className="rounded-xl border border-line bg-paper px-3.5 py-2.5 text-base font-normal"
                />
              </label>
              {session.status === "unavailable" ? (
                <p className="mt-3 rounded-lg bg-sand-deep px-3 py-2 text-sm text-ink-soft">{t("backendDown")}</p>
              ) : showAuth && session.status !== "in" ? (
                <div className="mt-3 rounded-2xl border border-line bg-paper p-4">
                  <p className="mb-3 text-sm text-ink-soft">{t("needSignIn")}</p>
                  <AuthForm compact onDone={() => setShowAuth(false)} />
                </div>
              ) : (
                <button
                  type="button"
                  onClick={save}
                  disabled={saving || session.status === "checking"}
                  className={`${btn} mt-3 w-full bg-shade py-3 text-base text-paper hover:bg-shade-deep`}
                >
                  {saving ? t("saving") : t("save")}
                </button>
              )}
              {saveError && (
                <p role="alert" className="mt-2 rounded-lg bg-stop-soft px-3 py-2 text-sm font-medium text-stop">
                  {t(saveError)}
                </p>
              )}
              <Link href="/p/demo-delhi-heatwave" className="mt-3 inline-block text-sm font-semibold text-shade underline underline-offset-2">
                {t("tryDemo")} →
              </Link>
            </>
          )}
        </div>
      </div>
      <p className="sr-only" aria-live="polite">{copied ? t("copied") : ""}</p>
    </section>
  );
}
