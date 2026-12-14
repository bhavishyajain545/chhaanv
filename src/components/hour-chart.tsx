"use client";

import { motion } from "motion/react";
import type { Plan } from "@/lib/heat";
import { hourLabel } from "@/lib/i18n";
import { BAND_COLOR } from "./heat-dial";
import { useLang } from "./lang";

interface Props {
  plan: Plan;
  selected: number | null;
  onSelect: (hour: number | null) => void;
}

/** Safe work minutes for each hour of the day. Scheduled hours are solid; the rest are faded. */
export function HourChart({ plan, selected, onSelect }: Props) {
  const { lang, t } = useLang();
  return (
    <div>
      <div className="flex h-36 items-end gap-[3px]" role="img" aria-label={t("hourly")}>
        {plan.hours.map((h) => (
          <div
            key={h.hour}
            className="relative flex h-full flex-1 cursor-pointer flex-col justify-end"
            onMouseEnter={() => onSelect(h.hour)}
            onMouseLeave={() => onSelect(null)}
            title={`${hourLabel(lang, h.hour)} · ${h.safeWorkMin} ${t("work")} / ${60 - h.safeWorkMin} ${t("rest")} · ${h.wbgt.toFixed(1)}°`}
          >
            <div className="rest-hatch absolute inset-0 rounded-t-[3px] bg-sand-deep" />
            <motion.div
              className="relative rounded-t-[3px]"
              initial={false}
              animate={{ height: `${Math.max((h.safeWorkMin / 60) * 100, h.safeWorkMin === 0 ? 3 : 0)}%`, opacity: h.scheduled ? 1 : 0.32 }}
              transition={{ type: "spring", stiffness: 180, damping: 24 }}
              style={{ background: BAND_COLOR[h.band], outline: selected === h.hour ? "2px solid #231c17" : "none" }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-[3px]" aria-hidden="true">
        {plan.hours.map((h) => (
          <div key={h.hour} className={`h-1.5 flex-1 rounded-full ${h.scheduled ? "bg-shade" : "bg-transparent"}`} />
        ))}
      </div>
      <div className="mt-0.5 flex gap-[3px]" aria-hidden="true">
        {plan.hours.map((h) => (
          <div key={h.hour} className={`h-1 flex-1 rounded-full ${h.usual ? (h.safeWorkMin < 60 ? "bg-stop" : "bg-ink-soft/60") : "bg-transparent"}`} />
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[11px] font-medium text-ink-soft" aria-hidden="true">
        {[0, 6, 12, 18, 23].map((h) => (
          <span key={h}>{hourLabel("en", h)}</span>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-soft">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-1.5 w-5 rounded-full bg-shade" /> {t("planLabel")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-1 w-5 rounded-full bg-stop" /> {t("usualLabel")} ({t("overLimit")})
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="rest-hatch inline-block h-2.5 w-5 rounded-sm bg-sand-deep" /> {t("rest")}
        </span>
      </div>
    </div>
  );
}
