"use client";

import { useEffect, useState } from "react";
import { backend, backendConfigured } from "@/lib/backend";
import { METABOLIC_W, limitFor } from "@/lib/heat";
import { useLang } from "./lang";

interface Totals {
  plans: number;
  workers: number;
  usual_unsafe_worker_hours: number;
  checkins: number;
}

const METHOD = {
  en: {
    how: "How the plan is worked out",
    steps: [
      ["Hourly weather", "Air temperature, humidity, wet-bulb temperature, solar radiation and wind for the place, from Open-Meteo. Replay days use its historical archive."],
      ["Heat stress, not just temperature", "For each hour the app estimates WBGT (wet-bulb globe temperature), the index used by ISO 7243 and by occupational-health agencies: 0.7 × wet-bulb + 0.2 × globe + 0.1 × air temperature. Globe temperature is estimated from air temperature, humidity and sunshine; in shade it is taken as air temperature. Two safety margins are built in: each working hour is judged on its hotter end, and in strong sun with still air up to 2 °C is added to the wet-bulb temperature."],
      ["A limit that depends on the work", "The NIOSH (2016) recommended limit falls as work gets harder: REL = 56.7 − 11.5 × log10(M), with M the metabolic rate in watts. For new workers the stricter alert limit applies: RAL = 59.9 − 14.1 × log10(M)."],
      ["Work and rest minutes", "Resting in shade lowers the hourly average metabolic rate. For each hour the app finds the largest number of work minutes that keeps that average under the limit, rounded down to 5 minutes. Under 15 minutes it says stop."],
      ["The shortest safe day", "Among all plans with one or two work blocks inside the hours you allow, it picks the one that delivers the work you need in the fewest hours on site, using only hours with at least 30 safe work minutes. If none delivers it, it says so and shows how many workers would."],
    ],
    limitsTitle: "Full-hour work limits used",
    wl: "Kind of work",
    watts: "Metabolic rate",
    rel: "Limit, regular crew",
    ral: "Limit, new workers",
    names: { light: "Light", moderate: "Moderate", heavy: "Heavy", very_heavy: "Very heavy" },
    honest: "What this app does not do",
    caveats: [
      "It does not measure anything on site. WBGT from forecast data can be off by a degree or more, more under still air or reflective surfaces.",
      "It does not know the people. Age, illness, medicines, protective clothing and pregnancy all lower a person's limit. The supervisor decides.",
      "It does not prove that a crew followed the plan. The impact numbers count risk that was flagged in the usual shift, and say so.",
      "It is open to misuse like any free sign-up: the totals are range-checked and capped per account, not audited.",
    ],
    sources: "Sources",
  },
  hi: {
    how: "प्लान कैसे बनता है",
    steps: [
      ["हर घंटे का मौसम", "उस जगह का तापमान, नमी, वेट-बल्ब तापमान, धूप और हवा, Open-Meteo से। रीप्ले दिनों के लिए उसका पुराना रिकॉर्ड।"],
      ["सिर्फ़ तापमान नहीं, गर्मी का दबाव", "हर घंटे के लिए ऐप WBGT का अनुमान लगाता है, जो ISO 7243 और कार्य-स्वास्थ्य संस्थाओं का सूचकांक है: 0.7 × वेट-बल्ब + 0.2 × ग्लोब + 0.1 × हवा का तापमान। छाँव में ग्लोब तापमान को हवा के तापमान के बराबर माना जाता है। दो सुरक्षा-गुंजाइशें रखी गई हैं: हर घंटे को उसके ज़्यादा गर्म सिरे से आँका जाता है, और तेज़ धूप व थमी हवा में वेट-बल्ब तापमान में 2 °C तक जोड़ा जाता है।"],
      ["काम के हिसाब से सीमा", "NIOSH (2016) की सीमा काम भारी होने पर घटती है: REL = 56.7 − 11.5 × log10(M), जहाँ M वाट में शरीर की ऊर्जा-खपत है। नए मज़दूरों के लिए सख़्त सीमा: RAL = 59.9 − 14.1 × log10(M)।"],
      ["काम और आराम के मिनट", "छाँव में आराम से घंटे की औसत ऊर्जा-खपत घटती है। ऐप हर घंटे के लिए काम के उतने अधिकतम मिनट निकालता है जिससे औसत सीमा के भीतर रहे, 5 मिनट के नीचे गोल करके। 15 मिनट से कम हो तो काम बंद।"],
      ["सबसे छोटा सुरक्षित दिन", "आपके दिए घंटों के भीतर एक या दो हिस्सों वाले सभी प्लानों में से वह चुना जाता है जो ज़रूरी काम सबसे कम घंटों में पूरा करे, और सिर्फ़ वे घंटे ले जिनमें कम से कम 30 मिनट सुरक्षित काम हो। कोई न हो तो ऐप साफ़ बताता है और दिखाता है कि कितने मज़दूर चाहिए।"],
    ],
    limitsTitle: "पूरे घंटे काम की सीमाएँ",
    wl: "काम कैसा है",
    watts: "ऊर्जा-खपत",
    rel: "सीमा, नियमित टीम",
    ral: "सीमा, नए मज़दूर",
    names: { light: "हल्का", moderate: "मध्यम", heavy: "भारी", very_heavy: "बहुत भारी" },
    honest: "यह ऐप क्या नहीं करता",
    caveats: [
      "यह साइट पर कुछ नहीं नापता। पूर्वानुमान से निकला WBGT एक डिग्री या ज़्यादा ग़लत हो सकता है।",
      "यह लोगों को नहीं जानता। उम्र, बीमारी, दवाएँ, सुरक्षा के कपड़े और गर्भावस्था सीमा घटाते हैं। फ़ैसला सुपरवाइज़र का है।",
      "यह साबित नहीं करता कि टीम ने प्लान माना। असर के आँकड़े सिर्फ़ आम शिफ्ट में पहचाने गए ख़तरे गिनते हैं।",
      "मुफ़्त साइन-अप का दुरुपयोग हो सकता है: आँकड़ों की सीमा जाँची जाती है और हर खाते पर रोक है, पर उनका ऑडिट नहीं होता।",
    ],
    sources: "स्रोत",
  },
};

const SOURCES = [
  ["NIOSH (2016). Criteria for a Recommended Standard: Occupational Exposure to Heat and Hot Environments. Publication 2016-106.", "https://www.cdc.gov/niosh/docs/2016-106/"],
  ["ISO 7243:2017. Ergonomics of the thermal environment: assessment of heat stress using the WBGT index.", "https://www.iso.org/standard/67188.html"],
  ["Hajizadeh R. et al. (2017). Offering a model for estimating black globe temperature according to meteorological measurements. Meteorological Applications 24(2).", "https://doi.org/10.1002/met.1631"],
  ["Open-Meteo weather forecast and historical weather APIs (CC BY 4.0).", "https://open-meteo.com/"],
];

export function Impact() {
  const { lang, t } = useLang();
  const [totals, setTotals] = useState<Totals | null>(null);
  const [failed, setFailed] = useState(false);
  const m = METHOD[lang];

  useEffect(() => {
    if (!backendConfigured()) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- no backend in this build
      setFailed(true);
      return;
    }
    Promise.resolve(backend().rpc("impact_totals"))
      .then(({ data, error }) => {
        if (error || !data) return setFailed(true);
        const d = data as Record<string, unknown>;
        const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
        setTotals({ plans: n(d.plans), workers: n(d.workers), usual_unsafe_worker_hours: n(d.usual_unsafe_worker_hours), checkins: n(d.checkins) });
      })
      .catch(() => setFailed(true));
  }, []);

  const tile = (value: number | undefined, label: string, big = false) => (
    <div className={`rounded-3xl p-5 ${big ? "bg-ink text-paper sm:col-span-2" : "border border-line bg-paper"}`}>
      <p className={`font-display font-extrabold ${big ? "text-5xl text-[#f0b648]" : "text-4xl text-shade"}`} data-testid={big ? "impact-hours" : undefined}>
        {value === undefined ? "–" : new Intl.NumberFormat(lang === "hi" ? "hi-IN" : "en-IN").format(value)}
      </p>
      <p className={`mt-1 text-sm font-semibold ${big ? "text-paper/80" : "text-ink-soft"}`}>{label}</p>
    </div>
  );

  return (
    <div className="mx-auto max-w-4xl px-4 py-10">
      <h1 className="font-display text-4xl font-extrabold">{t("impactTitle")}</h1>
      <p className="mt-3 max-w-2xl text-lg text-ink-soft">{t("impactLead")}</p>
      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {tile(totals?.usual_unsafe_worker_hours, t("imHours"), true)}
        {tile(totals?.plans, t("imPlans"))}
        {tile(totals?.workers, t("imWorkers"))}
        {tile(totals?.checkins, t("imCheckins"))}
      </div>
      {failed && <p role="alert" className="mt-3 text-sm font-semibold text-ink-soft">{t("backendDown")}</p>}
      <p className="mt-3 text-sm text-ink-soft">{t("impactNote")}</p>

      <h2 className="mt-12 font-display text-2xl font-bold">{m.how}</h2>
      <ol className="mt-4 flex flex-col gap-3">
        {m.steps.map(([title, body], i) => (
          <li key={title} className="flex gap-4 rounded-3xl border border-line bg-paper p-5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-shade font-display text-lg font-bold text-paper">{i + 1}</span>
            <div>
              <h3 className="font-bold">{title}</h3>
              <p className="mt-1 text-ink-soft">{body}</p>
            </div>
          </li>
        ))}
      </ol>

      <h2 className="mt-12 font-display text-2xl font-bold">{m.limitsTitle}</h2>
      <div className="mt-3 overflow-x-auto rounded-3xl border border-line bg-paper">
        <table className="w-full text-left text-sm">
          <thead className="bg-sand-deep text-xs uppercase tracking-wide text-ink-soft">
            <tr>
              <th scope="col" className="px-4 py-3">{m.wl}</th>
              <th scope="col" className="px-4 py-3">{m.watts}</th>
              <th scope="col" className="px-4 py-3">{m.rel}</th>
              <th scope="col" className="px-4 py-3">{m.ral}</th>
            </tr>
          </thead>
          <tbody>
            {(["light", "moderate", "heavy", "very_heavy"] as const).map((w) => (
              <tr key={w} className="border-t border-line">
                <th scope="row" className="px-4 py-3 font-bold">{m.names[w]}</th>
                <td className="px-4 py-3">{METABOLIC_W[w]} W</td>
                <td className="px-4 py-3">{limitFor(METABOLIC_W[w], true).toFixed(1)} °C WBGT</td>
                <td className="px-4 py-3">{limitFor(METABOLIC_W[w], false).toFixed(1)} °C WBGT</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2 className="mt-12 font-display text-2xl font-bold">{m.honest}</h2>
      <ul className="mt-3 flex list-disc flex-col gap-2 pl-6 text-ink-soft">
        {m.caveats.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>

      <h2 className="mt-12 font-display text-2xl font-bold">{m.sources}</h2>
      <ul className="mt-3 flex flex-col gap-2 text-sm">
        {SOURCES.map(([label, href]) => (
          <li key={href}>
            <a href={href} target="_blank" rel="noreferrer" className="text-shade underline underline-offset-2">{label}</a>
          </li>
        ))}
      </ul>
    </div>
  );
}
