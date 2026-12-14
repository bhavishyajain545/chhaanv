"use client";

import { motion } from "motion/react";
import type { Band, Plan } from "@/lib/heat";
import { hourLabel } from "@/lib/i18n";
import { useLang } from "./lang";

export const BAND_COLOR: Record<Band, string> = {
  safe: "#1f8a70",
  caution: "#e2a72e",
  high: "#e8743b",
  stop: "#c0362c",
};

const C = 130;
function polar(r: number, hour: number) {
  // midnight at the top, clockwise, 24 hours per turn
  const a = (hour / 24) * Math.PI * 2 - Math.PI / 2;
  return [C + r * Math.cos(a), C + r * Math.sin(a)] as const;
}
function sector(r0: number, r1: number, h0: number, h1: number, pad = 0.04) {
  const a = h0 + pad;
  const b = h1 - pad;
  const [x0, y0] = polar(r1, a);
  const [x1, y1] = polar(r1, b);
  const [x2, y2] = polar(r0, b);
  const [x3, y3] = polar(r0, a);
  const f = (n: number) => n.toFixed(2);
  return `M${f(x0)} ${f(y0)}A${r1} ${r1} 0 0 1 ${f(x1)} ${f(y1)}L${f(x2)} ${f(y2)}A${r0} ${r0} 0 0 0 ${f(x3)} ${f(y3)}Z`;
}

interface Props {
  plan: Plan;
  selected: number | null;
  onSelect: (hour: number | null) => void;
}

/** A 24-hour clock of heat stress. Middle ring: risk per hour. Outer: the usual shift. Inner: the plan. */
export function HeatDial({ plan, selected, onSelect }: Props) {
  const { lang, t } = useLang();
  const focus = selected !== null ? plan.hours[selected] : plan.hours[plan.peakHour];
  const label = (h: number) =>
    `${hourLabel(lang, h)}: ${t(`band_${plan.hours[h].band}` as "band_safe")}, ${t("wbgt")} ${plan.hours[h].wbgt.toFixed(1)}°C`;
  return (
    <figure className="mx-auto w-full max-w-[340px]">
      <svg viewBox="0 0 260 260" role="group" aria-label={t("hourly")} className="w-full">
        {plan.hours.map((h) => (
          <motion.path
            key={h.hour}
            d={sector(74, 104, h.hour, h.hour + 1)}
            fill={BAND_COLOR[h.band]}
            initial={false}
            animate={{ opacity: selected === null || selected === h.hour ? 1 : 0.45, fill: BAND_COLOR[h.band] }}
            transition={{ duration: 0.35 }}
            tabIndex={0}
            role="button"
            aria-label={label(h.hour)}
            aria-pressed={selected === h.hour}
            onMouseEnter={() => onSelect(h.hour)}
            onMouseLeave={() => onSelect(null)}
            onFocus={() => onSelect(h.hour)}
            onBlur={() => onSelect(null)}
            onClick={() => onSelect(selected === h.hour ? null : h.hour)}
            style={{ cursor: "pointer", outline: "none" }}
            stroke={selected === h.hour ? "#231c17" : "none"}
            strokeWidth={2}
          />
        ))}
        {plan.hours.map((h) =>
          h.usual ? (
            <path
              key={`u${h.hour}`}
              d={sector(109, 115, h.hour, h.hour + 1, 0)}
              fill={h.safeWorkMin < 60 ? "#c0362c" : "#5d5148"}
              opacity={h.safeWorkMin < 60 ? 0.9 : 0.55}
            />
          ) : null,
        )}
        {plan.hours.map((h) =>
          h.scheduled ? <path key={`p${h.hour}`} d={sector(62, 69, h.hour, h.hour + 1, 0)} fill="#0f6b5c" /> : null,
        )}
        {[0, 6, 12, 18].map((h) => {
          const [x, y] = polar(123, h);
          return (
            <text key={h} x={x} y={y} textAnchor="middle" dominantBaseline="middle" fontSize="9" fontWeight="600" fill="#5d5148">
              {h === 0 ? "12a" : h === 6 ? "6a" : h === 12 ? "12p" : "6p"}
            </text>
          );
        })}
        <text x={C} y={C - 20} textAnchor="middle" fontSize="10" fontWeight="600" fill="#5d5148">
          {selected !== null ? hourLabel(lang, focus.hour) : t("peak")}
        </text>
        <text x={C} y={C + 12} textAnchor="middle" fontSize="34" fontWeight="700" fill={BAND_COLOR[focus.band]} fontFamily="var(--font-display)">
          {focus.wbgt.toFixed(1)}°
        </text>
        <text x={C} y={C + 28} textAnchor="middle" fontSize="9" fill="#5d5148">
          {t("wbgt")}
        </text>
        <text x={C} y={C + 42} textAnchor="middle" fontSize="9.5" fontWeight="600" fill="#231c17">
          {selected !== null
            ? focus.safeWorkMin === 0
              ? t("stopWork")
              : `${focus.safeWorkMin} ${t("work")} · ${60 - focus.safeWorkMin} ${t("rest")}`
            : hourLabel(lang, plan.peakHour)}
        </text>
      </svg>
      <figcaption className="mt-1 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-ink-soft">
        {(["safe", "caution", "high", "stop"] as const).map((b) => (
          <span key={b} className="inline-flex items-center gap-1">
            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: BAND_COLOR[b] }} />
            {t(`band_${b}` as "band_safe")}
          </span>
        ))}
        <span className="basis-full text-center">
          {t("dialUsual")} · {t("dialPlan")}
        </span>
      </figcaption>
    </figure>
  );
}
