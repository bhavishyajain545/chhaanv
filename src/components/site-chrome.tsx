"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LangToggle, useLang } from "./lang";
import { signOut, useSession } from "@/lib/session";

export function Logo({ size = 30 }: { size?: number }) {
  // a sun, half covered by a canopy of shade
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="15" fill="#0f6b5c" />
      <circle cx="16" cy="19" r="7" fill="#e2a72e" />
      <path d="M3.5 17.5C5 9.5 10 5 16 5s11 4.5 12.5 12.5c-3-2.2-5.5-2.2-8.3 0-2.8-2.2-5.6-2.2-8.4 0-2.8-2.2-5.3-2.2-8.3 0Z" fill="#fffdf8" />
      <rect x="15.2" y="16" width="1.6" height="10" rx="0.8" fill="#fffdf8" />
    </svg>
  );
}

export function SiteHeader() {
  const { t } = useLang();
  const session = useSession();
  const path = usePathname();
  const crewPage = path.startsWith("/p/");
  const link = (href: string, label: string) => (
    <Link
      href={href}
      aria-current={path === href ? "page" : undefined}
      className={`rounded-full px-3 py-1.5 text-sm font-semibold transition-colors ${
        path === href ? "bg-shade-soft text-shade-deep" : "text-ink-soft hover:text-ink"
      }`}
    >
      {label}
    </Link>
  );
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-sand/90 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center gap-2 px-4 py-2.5">
        <Link href="/" className="mr-auto flex items-center gap-2" aria-label="Chhaanv home">
          <Logo />
          <span className="font-display text-xl font-bold tracking-tight">{t("appName")}</span>
        </Link>
        {!crewPage && (
          <nav aria-label="Main" className="hidden items-center gap-1 sm:flex">
            {link("/", t("navPlanner"))}
            {link("/dashboard", t("navDashboard"))}
            {link("/impact", t("navImpact"))}
          </nav>
        )}
        <LangToggle />
        {!crewPage && session.status === "in" && (
          <button
            type="button"
            onClick={() => void signOut()}
            className="hidden rounded-full border border-line px-3 py-1.5 text-sm font-semibold text-ink-soft hover:text-ink sm:block"
          >
            {t("signOut")}
          </button>
        )}
      </div>
      {!crewPage && (
        <nav aria-label="Main mobile" className="flex items-center justify-center gap-1 border-t border-line px-2 py-1.5 sm:hidden">
          {link("/", t("navPlanner"))}
          {link("/dashboard", t("navDashboard"))}
          {link("/impact", t("navImpact"))}
        </nav>
      )}
    </header>
  );
}

export function SiteFooter() {
  const { t } = useLang();
  return (
    <footer className="mt-16 border-t border-line bg-sand-deep/60">
      <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-6 text-sm text-ink-soft">
        <p>{t("estimate")}</p>
        <p>
          <a className="underline underline-offset-2 hover:text-ink" href="https://open-meteo.com/" target="_blank" rel="noreferrer">
            {t("dataCredit")}
          </a>
          {" · "}
          <Link className="underline underline-offset-2 hover:text-ink" href="/impact">
            {t("navImpact")}
          </Link>
          {" · "}
          {t("madeFor")}
        </p>
      </div>
    </footer>
  );
}
