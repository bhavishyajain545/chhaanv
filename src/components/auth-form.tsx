"use client";

import { useState } from "react";
import { backend } from "@/lib/backend";
import { notifySessionChanged } from "@/lib/session";
import type { Key } from "@/lib/i18n";
import { useLang } from "./lang";

const field =
  "w-full rounded-xl border border-line bg-paper px-3.5 py-2.5 text-base text-ink placeholder:text-ink-soft/60 focus:border-shade";

export function AuthForm({ onDone, compact = false }: { onDone?: () => void; compact?: boolean }) {
  const { t } = useLang();
  const [mode, setMode] = useState<"up" | "in">("up");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Key | null>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    const name = String(form.get("name") ?? "").trim();
    if (password.length < 8) return setError("authWeak");
    setBusy(true);
    setError(null);
    try {
      const res =
        mode === "up"
          ? await backend().auth.signUp.email({ email, password, name: name || email.split("@")[0] })
          : await backend().auth.signIn.email({ email, password });
      if (res.error) {
        const code = String(res.error.code ?? "");
        if (code.startsWith("USER_ALREADY_EXISTS")) setError("authExists");
        else if (code === "PASSWORD_TOO_SHORT") setError("authWeak");
        else if ((res.error as { status?: number }).status === 0) setError("backendDown");
        else setError("authFailed");
        return;
      }
      notifySessionChanged();
      onDone?.();
    } catch {
      setError("backendDown");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3" aria-label={t(mode === "up" ? "authTitleUp" : "authTitleIn")}>
      {!compact && <h2 className="font-display text-2xl font-bold">{t(mode === "up" ? "authTitleUp" : "authTitleIn")}</h2>}
      {mode === "up" && (
        <label className="flex flex-col gap-1 text-sm font-semibold">
          {t("name")}
          <input name="name" autoComplete="name" maxLength={60} className={field} />
        </label>
      )}
      <label className="flex flex-col gap-1 text-sm font-semibold">
        {t("email")}
        <input name="email" type="email" required autoComplete="email" maxLength={120} className={field} />
      </label>
      <label className="flex flex-col gap-1 text-sm font-semibold">
        {t("password")}
        <input
          name="password"
          type="password"
          required
          minLength={8}
          maxLength={128}
          autoComplete={mode === "up" ? "new-password" : "current-password"}
          className={field}
        />
        <span className="text-xs font-normal text-ink-soft">{t("passwordHint")}</span>
      </label>
      {error && (
        <p role="alert" className="rounded-lg bg-stop-soft px-3 py-2 text-sm font-medium text-stop">
          {t(error)}
        </p>
      )}
      <button
        type="submit"
        disabled={busy}
        className="rounded-xl bg-shade px-4 py-3 text-base font-bold text-paper transition-colors hover:bg-shade-deep disabled:opacity-60"
      >
        {busy ? "…" : t(mode === "up" ? "createAccount" : "signIn")}
      </button>
      <button
        type="button"
        onClick={() => {
          setMode(mode === "up" ? "in" : "up");
          setError(null);
        }}
        className="self-start text-sm font-semibold text-shade underline underline-offset-2"
      >
        {t(mode === "up" ? "haveAccount" : "noAccount")}
      </button>
    </form>
  );
}
