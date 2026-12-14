import type { SentPlan } from "./heat";
import { durationLabel, hourLabel, tr, type Lang } from "./i18n";

export interface MessageInput {
  lang: Lang;
  siteName: string;
  placeName: string;
  dateLabel: string;
  plan: SentPlan;
  /** ISO country code of the site; decides the emergency number */
  countryCode?: string | null;
  link?: string;
}

/** The emergency line for a site: India's numbers in India, a general instruction elsewhere. */
export function emergencyText(lang: Lang, countryCode?: string | null): string {
  return tr(lang, countryCode === "IN" ? "emergencyIN" : "emergencyOther");
}

interface Line {
  icon: string;
  text: string;
}

function lines({ lang, siteName, placeName, dateLabel, plan, countryCode, link }: MessageInput): Line[] {
  const L = (en: string, hi: string) => (lang === "en" ? en : hi);
  const out: Line[] = [];
  const title = siteName.trim() || L("Crew", "टीम");
  out.push({ icon: "🌡️", text: L(`Heat-safe work plan: ${title}`, `गर्मी-सुरक्षित काम का प्लान: ${title}`) });
  out.push({ icon: "📍", text: `${placeName} · ${dateLabel}` });

  if (plan.blocks.length === 0) {
    out.push({
      icon: "⛔",
      text: L("No safe working hours in the hours allowed. Do not start work in them.", "दी गई समय-सीमा में कोई सुरक्षित घंटा नहीं है। उस दौरान काम शुरू न करें।"),
    });
  } else {
    plan.blocks.forEach((b, i) => {
      out.push({
        icon: "✅",
        text: L(
          `Work: ${hourLabel("en", b.start)} to ${hourLabel("en", b.end)}`,
          `काम: ${hourLabel("hi", b.start)} से ${hourLabel("hi", b.end)} तक`,
        ),
      });
      const next = plan.blocks[i + 1];
      if (next) {
        out.push({
          icon: "⛔",
          text: L(
            `Break: ${hourLabel("en", b.end)} to ${hourLabel("en", next.start)}. Rest in shade, no work.`,
            `ब्रेक: ${hourLabel("hi", b.end)} से ${hourLabel("hi", next.start)} तक। छाँव में आराम, काम बंद।`,
          ),
        });
      }
    });
    const rests = plan.hours.filter((h) => h.scheduled && h.safeWorkMin < 60);
    if (rests.length > 0) {
      out.push({ icon: "⏱️", text: L("Rest inside these hours:", "इन घंटों में बीच में आराम:") });
      for (const h of rests) {
        out.push({
          icon: "•",
          text: L(
            `${hourLabel("en", h.hour)}: work ${h.safeWorkMin} min, rest ${60 - h.safeWorkMin} min`,
            `${hourLabel("hi", h.hour)}: ${h.safeWorkMin} मिनट काम, ${60 - h.safeWorkMin} मिनट आराम`,
          ),
        });
      }
    }
    out.push({
      icon: "🔥",
      text: L(
        `Hottest around ${hourLabel("en", plan.peakHour)}. Total safe work: ${durationLabel("en", plan.productiveMin)}.`,
        `सबसे ज़्यादा गर्मी ${hourLabel("hi", plan.peakHour)} के आसपास। कुल सुरक्षित काम: ${durationLabel("hi", plan.productiveMin)}।`,
      ),
    });
  }
  out.push({ icon: "💧", text: tr(lang, "crewDrink") });
  out.push({ icon: "🚨", text: `${tr(lang, "crewSigns")} ${emergencyText(lang, countryCode)}` });
  if (link) out.push({ icon: "👉", text: L(`See the plan and check in: ${link}`, `प्लान देखें और अपना हाल बताएँ: ${link}`) });
  return out;
}

/** WhatsApp-ready text. The first line is bold in WhatsApp. */
export function crewMessage(input: MessageInput): string {
  return lines(input)
    .map((l, i) => (i === 0 ? `${l.icon} *${l.text}*` : `${l.icon} ${l.text}`))
    .join("\n");
}

/** The same content for text-to-speech: no symbols, no link. */
export function crewSpeech(input: MessageInput): string {
  return lines({ ...input, link: undefined })
    .map((l) => l.text)
    .join(input.lang === "hi" ? "। " : ". ")
    .replace(/[·:]/g, ",");
}

export function dateLabel(lang: Lang, isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  return new Intl.DateTimeFormat(lang === "hi" ? "hi-IN" : "en-IN", {
    weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
  }).format(d);
}
