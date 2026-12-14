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
      ["Hourly weather", "Air temperature, humidity, wind, pressure and solar radiation for the place, hour by hour, from Open-Meteo. Replay days use its historical archive."],
      ["Heat stress, not just temperature", "For each working hour the app estimates the wet-bulb globe temperature (WBGT), the index of ISO 7243: 0.7 × natural wet-bulb + 0.2 × globe + 0.1 × air temperature. The natural wet-bulb and globe temperatures come from the heat-balance model of Liljegren and colleagues (2008), the model behind the US OSHA outdoor WBGT calculator. Our translation of that model is tested against 34 results from OSHA's calculator and agrees to a thousandth of a degree."],
      ["A limit that depends on the work", "The NIOSH (2016) recommended limits fall as work gets harder: REL = 56.7 − 11.5 × log10(M) for acclimatised workers and RAL = 59.9 − 14.1 × log10(M) for new ones, with M the metabolic rate in watts. WBGT and M are both one-hour averages. These are the same curves as the ACGIH threshold limit value and action limit."],
      ["Work and rest minutes", "Resting lowers the hour's average metabolic rate (rest counts as 115 W). For each hour the app finds the most work minutes for which the time-weighted average stays under the limit at that hour's WBGT, rounded down to 5 minutes. Under 15 minutes it says stop."],
      ["The shortest safe day", "Among all plans with one or two work blocks of at least two hours inside the hours you allow, it picks the one that delivers the work you need in the fewest hours on site, using only hours with at least 30 safe work minutes. Only when that cannot deliver the job does it also use one-hour blocks and a third block. If nothing delivers it, the app says so and shows how many workers would. Time over the limit in the usual shift is counted to the minute, without rounding."],
      ["In step with India's national guidance", "The NDMA heat-wave guidelines (2019) tell employers to “schedule strenuous jobs to cooler times of the day” and to increase “the frequency and length of rest breaks for outdoor activities”, and warn against the sun “especially between 12.00 noon and 3.00 p.m.” Chhaanv turns that advice into hours and minutes for one site on one day."],
    ],
    limitsTitle: "Full-hour work limits used",
    wl: "Kind of work",
    watts: "Metabolic rate",
    rel: "Limit, regular crew",
    ral: "Limit, new workers",
    names: { light: "Light", moderate: "Moderate", heavy: "Heavy", very_heavy: "Very heavy" },
    honest: "What this app does not do",
    caveats: [
      "It does not measure anything on site. It is an estimate from a forecast: the forecast can be wrong, and a tin roof, hot asphalt or a windless corner can be hotter than the open ground the model assumes. A WBGT meter on site is better.",
      "Shade is modelled as no sun at all. A thin or small canopy gives less than that.",
      "Around sunrise and sunset the model tends to overrate a low sun. That errs on the cautious side.",
      "The limits are for healthy, hydrated adults in ordinary single-layer work clothes. Age, illness, medicines, pregnancy and protective clothing lower a person's limit. In a 2025 laboratory study, staying within the alert limit kept average core temperature at or below 38 °C in 93% of trials with young healthy adults; older or unwell workers were not studied. The supervisor decides.",
      "It does not prove that a crew followed the plan. The impact numbers count risk that was flagged in the usual shift, and say so.",
      "It is open to misuse like any free sign-up: the totals are range-checked and capped per account, not audited.",
    ],
    sources: "Sources",
    notice: "This product includes software produced by UChicago Argonne, LLC under Contract No. DE-AC02-06CH11357 with the Department of Energy.",
  },
  hi: {
    how: "प्लान कैसे बनता है",
    steps: [
      ["हर घंटे का मौसम", "उस जगह का तापमान, नमी, हवा, दबाव और धूप, घंटे-दर-घंटे, Open-Meteo से। रीप्ले दिनों के लिए उसका पुराना रिकॉर्ड।"],
      ["सिर्फ़ तापमान नहीं, गर्मी का दबाव", "हर काम के घंटे के लिए ऐप वेट-बल्ब ग्लोब तापमान (WBGT) का अनुमान लगाता है, जो ISO 7243 का सूचकांक है: 0.7 × प्राकृतिक वेट-बल्ब + 0.2 × ग्लोब + 0.1 × हवा का तापमान। वेट-बल्ब और ग्लोब तापमान लिलजेग्रेन व साथियों (2008) के ताप-संतुलन मॉडल से निकलते हैं, वही मॉडल जो अमेरिका की OSHA संस्था का WBGT कैलकुलेटर चलाता है। हमारे अनुवाद को OSHA के कैलकुलेटर के 34 नतीजों से जाँचा गया है और वह डिग्री के हज़ारवें हिस्से तक मिलता है।"],
      ["काम के हिसाब से सीमा", "NIOSH (2016) की सीमा काम भारी होने पर घटती है: आदी मज़दूरों के लिए REL = 56.7 − 11.5 × log10(M) और नए मज़दूरों के लिए RAL = 59.9 − 14.1 × log10(M), जहाँ M वाट में शरीर की ऊर्जा-खपत है। WBGT और M दोनों एक घंटे के औसत हैं। यही वक्र ACGIH की TLV और एक्शन लिमिट भी हैं।"],
      ["काम और आराम के मिनट", "आराम से घंटे की औसत ऊर्जा-खपत घटती है (आराम 115 वाट गिना जाता है)। ऐप हर घंटे के लिए काम के उतने अधिकतम मिनट निकालता है जिससे समय-भारित औसत उस घंटे के WBGT की सीमा के भीतर रहे, 5 मिनट के नीचे गोल करके। 15 मिनट से कम हो तो काम बंद।"],
      ["सबसे छोटा सुरक्षित दिन", "आपके दिए घंटों के भीतर कम से कम दो-दो घंटे के एक या दो हिस्सों वाले सभी प्लानों में से वह चुना जाता है जो ज़रूरी काम सबसे कम घंटों में पूरा करे, और सिर्फ़ वे घंटे ले जिनमें कम से कम 30 मिनट सुरक्षित काम हो। इससे काम पूरा न हो, तभी एक-एक घंटे के हिस्से और तीसरा हिस्सा भी जोड़े जाते हैं। कुछ भी काम पूरा न कर पाए तो ऐप साफ़ बताता है और दिखाता है कि कितने मज़दूर चाहिए। आम शिफ्ट में सीमा से ऊपर का समय बिना गोल किए, मिनट तक गिना जाता है।"],
      ["भारत के राष्ट्रीय दिशानिर्देशों के अनुरूप", "NDMA के लू दिशानिर्देश (2019) नियोक्ताओं से कहते हैं कि मेहनत वाले काम दिन के ठंडे समय में रखें और बाहर के काम में आराम के ब्रेक बढ़ाएँ, और ख़ासकर दोपहर 12 से 3 बजे की धूप से बचने को कहते हैं। छाँव इसी सलाह को एक साइट और एक दिन के घंटों और मिनटों में बदलता है।"],
    ],
    limitsTitle: "पूरे घंटे काम की सीमाएँ",
    wl: "काम कैसा है",
    watts: "ऊर्जा-खपत",
    rel: "सीमा, नियमित टीम",
    ral: "सीमा, नए मज़दूर",
    names: { light: "हल्का", moderate: "मध्यम", heavy: "भारी", very_heavy: "बहुत भारी" },
    honest: "यह ऐप क्या नहीं करता",
    caveats: [
      "यह साइट पर कुछ नहीं नापता। यह पूर्वानुमान से निकला अनुमान है: पूर्वानुमान ग़लत हो सकता है, और टिन की छत, गर्म डामर या बिना हवा वाला कोना उस खुले मैदान से ज़्यादा गर्म हो सकता है जिसे मॉडल मानता है। साइट पर WBGT मीटर बेहतर है।",
      "छाँव को बिल्कुल बिना धूप माना गया है। पतला या छोटा तिरपाल इतना नहीं देता।",
      "सूर्योदय और सूर्यास्त के आसपास मॉडल नीची धूप को ज़्यादा आँकता है। यह चूक सावधानी की तरफ़ है।",
      "ये सीमाएँ स्वस्थ, पानी पिए हुए वयस्कों और साधारण एक-परत कपड़ों के लिए हैं। उम्र, बीमारी, दवाएँ, गर्भावस्था और सुरक्षा के कपड़े सीमा घटाते हैं। 2025 के एक प्रयोगशाला अध्ययन में सीमा के भीतर रहने पर युवा स्वस्थ लोगों के 93% परीक्षणों में शरीर का औसत तापमान 38 °C या कम रहा; बुज़ुर्ग या बीमार मज़दूरों पर यह नहीं जाँचा गया। फ़ैसला सुपरवाइज़र का है।",
      "यह साबित नहीं करता कि टीम ने प्लान माना। असर के आँकड़े सिर्फ़ आम शिफ्ट में पहचाने गए ख़तरे गिनते हैं।",
      "मुफ़्त साइन-अप का दुरुपयोग हो सकता है: आँकड़ों की सीमा जाँची जाती है और हर खाते पर रोक है, पर उनका ऑडिट नहीं होता।",
    ],
    sources: "स्रोत",
    notice: "This product includes software produced by UChicago Argonne, LLC under Contract No. DE-AC02-06CH11357 with the Department of Energy.",
  },
};

const SOURCES = [
  ["Liljegren JC, Carhart RA, Lawday P, Tschopp S, Sharp R (2008). Modeling the wet bulb globe temperature using standard meteorological measurements. Journal of Occupational and Environmental Hygiene 5(10): 645–655. Program: WBGT, Version 1.1, © 2008 UChicago Argonne, LLC.", "https://www.osha.gov/heat-exposure/wbgt-calculator"],
  ["US OSHA. Outdoor WBGT Calculator (the reference our model translation is tested against).", "https://www.osha.gov/heat-exposure/wbgt-calculator"],
  ["NIOSH (2016). Criteria for a Recommended Standard: Occupational Exposure to Heat and Hot Environments. DHHS (NIOSH) Publication 2016-106.", "https://www.cdc.gov/niosh/docs/2016-106/"],
  ["Ricketts M (2022). The case of the heat-stressed tree feller. Professional Safety 67(8): 24–29. (Worked examples of the two limit formulas, used in our tests.)", "https://www.assp.org/docs/default-source/psj-articles/mt_0822.pdf"],
  ["Hess HW, Hite MJ, Heikkinen ME, Tarr ML, Tourula E, Johnson BD, Hostler D, Schlader ZJ (2025). Critical assessment of the recommended alert limit curves for occupational heat exposure. American Journal of Industrial Medicine 68(11): 1004–1012.", "https://doi.org/10.1002/ajim.70022"],
  ["ISO 7243:2017. Ergonomics of the thermal environment: assessment of heat stress using the WBGT index.", "https://www.iso.org/standard/67188.html"],
  ["National Disaster Management Authority, Government of India (2019). National Guidelines for Preparation of Action Plan – Prevention and Management of Heat Wave. Annexure 4.", "https://ndma.gov.in/sites/default/files/PDF/Guidelines/heatwaveguidelines.pdf"],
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
          <li key={label}>
            <a href={href} target="_blank" rel="noreferrer" className="text-shade underline underline-offset-2">{label}</a>
          </li>
        ))}
      </ul>
      <p className="mt-6 text-xs text-ink-soft">{m.notice}</p>
    </div>
  );
}
