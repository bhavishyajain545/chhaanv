"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { tr, type Key, type Lang } from "@/lib/i18n";

interface LangState {
  lang: Lang;
  /** persist = false changes the language for this page view only */
  setLang: (l: Lang, persist?: boolean) => void;
  t: (key: Key, vars?: Record<string, string | number>) => string;
}

const Ctx = createContext<LangState | null>(null);
const STORE = "chhaanv.lang";

export function LangProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Lang>("en");

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORE);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time read of a saved preference after hydration
      if (saved === "hi" || saved === "en") setLangState(saved);
    } catch {
      /* private mode: keep the default */
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const setLang = useCallback((l: Lang, persist = true) => {
    setLangState(l);
    if (!persist) return;
    try {
      window.localStorage.setItem(STORE, l);
    } catch {
      /* ignore */
    }
  }, []);

  const value = useMemo<LangState>(() => ({ lang, setLang, t: (key, vars) => tr(lang, key, vars) }), [lang, setLang]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useLang(): LangState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useLang must be used inside LangProvider");
  return v;
}

export function LangToggle({ className = "" }: { className?: string }) {
  const { lang, setLang, t } = useLang();
  return (
    <div role="group" aria-label={t("language")} className={`inline-flex rounded-full border border-line bg-paper p-0.5 text-sm ${className}`}>
      {(["en", "hi"] as const).map((l) => (
        <button
          key={l}
          type="button"
          onClick={() => setLang(l)}
          aria-pressed={lang === l}
          className={`rounded-full px-3 py-1 font-semibold transition-colors ${
            lang === l ? "bg-shade text-paper" : "text-ink-soft hover:text-ink"
          }`}
        >
          {l === "en" ? "EN" : "हिं"}
        </button>
      ))}
    </div>
  );
}
