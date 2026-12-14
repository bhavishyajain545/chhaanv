import type { WeatherDay } from "./heat";
import delhi from "@/data/replay/delhi.json";
import ahmedabad from "@/data/replay/ahmedabad.json";
import kolkata from "@/data/replay/kolkata.json";
import chennai from "@/data/replay/chennai.json";

export interface Place {
  name: string;
  region: string;
  lat: number;
  lon: number;
}

export interface ForecastDay {
  date: string; // YYYY-MM-DD, local to the place
  weather: WeatherDay;
  /** days from the place's own "today": 0 today, 1 tomorrow (live forecast only) */
  offset?: number;
}

interface OpenMeteoHourly {
  time: string[];
  temperature_2m: (number | null)[];
  relative_humidity_2m: (number | null)[];
  wet_bulb_temperature_2m: (number | null)[];
  shortwave_radiation: (number | null)[];
  wind_speed_10m: (number | null)[];
  surface_pressure?: (number | null)[];
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * Split an Open-Meteo hourly block into complete local days. Days with gaps are dropped.
 * `utcOffsetSeconds` is the place's offset as Open-Meteo reports it; it travels with each day
 * because the heat model needs it for the position of the sun.
 */
export function splitDays(hourly: OpenMeteoHourly, utcOffsetSeconds?: number): ForecastDay[] {
  const out: ForecastDay[] = [];
  if (!hourly || !Array.isArray(hourly.time)) return out;
  for (let i = 0; i + 24 <= hourly.time.length; i += 24) {
    const date = String(hourly.time[i]).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !String(hourly.time[i]).endsWith("T00:00")) continue;
    const take = (a: (number | null)[] | undefined) => (a ?? []).slice(i, i + 24).map(num);
    const t = take(hourly.temperature_2m);
    const rh = take(hourly.relative_humidity_2m);
    const tw = take(hourly.wet_bulb_temperature_2m);
    const sr = take(hourly.shortwave_radiation);
    const ws = take(hourly.wind_speed_10m);
    const all = [t, rh, tw, sr, ws];
    if (all.some((a) => a.length !== 24 || a.some((v) => v === null))) continue;
    const weather = { t, rh, tw, sr, ws } as WeatherDay;
    // pressure is optional: the model falls back to a standard value for a day without it
    const p = take(hourly.surface_pressure);
    if (p.length === 24 && p.every((v) => v !== null && v > 300 && v < 1100)) weather.p = p as number[];
    if (typeof utcOffsetSeconds === "number" && Number.isFinite(utcOffsetSeconds) && Math.abs(utcOffsetSeconds) <= 14 * 3600) weather.off = utcOffsetSeconds;
    out.push({ date, weather });
  }
  return out;
}

export interface Replay {
  id: string;
  place: Place;
  date: string;
  note: { en: string; hi: string };
  weather: WeatherDay;
}

const replayDay = (d: { hourly: OpenMeteoHourly; utc_offset_seconds: number }) => splitDays(d.hourly, d.utc_offset_seconds)[0];

/** Real heat-wave days (Open-Meteo historical archive, ERA5-based reanalysis, CC BY 4.0). */
export const REPLAYS: Replay[] = [
  {
    id: "delhi-2024",
    place: { name: "New Delhi", region: "Delhi, India", lat: 28.61, lon: 77.21 },
    date: replayDay(delhi).date,
    note: { en: "Peak of the 2024 heat wave", hi: "2024 की लू का सबसे गर्म दिन" },
    weather: replayDay(delhi).weather,
  },
  {
    id: "ahmedabad-2024",
    place: { name: "Ahmedabad", region: "Gujarat, India", lat: 23.03, lon: 72.58 },
    date: replayDay(ahmedabad).date,
    note: { en: "Dry heat, 46 °C afternoon", hi: "सूखी गर्मी, दोपहर 46 °C" },
    weather: replayDay(ahmedabad).weather,
  },
  {
    id: "kolkata-2024",
    place: { name: "Kolkata", region: "West Bengal, India", lat: 22.57, lon: 88.36 },
    date: replayDay(kolkata).date,
    note: { en: "Hottest April day in decades", hi: "दशकों का सबसे गर्म अप्रैल" },
    weather: replayDay(kolkata).weather,
  },
  {
    id: "chennai-2024",
    place: { name: "Chennai", region: "Tamil Nadu, India", lat: 13.08, lon: 80.27 },
    date: replayDay(chennai).date,
    note: { en: "Humid coast: nights stay dangerous", hi: "उमस वाला तट: रात भी ख़तरनाक" },
    weather: replayDay(chennai).weather,
  },
];
