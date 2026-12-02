export const WEATHER_HISTORY_SOURCE = "https://archive-api.open-meteo.com/v1/archive";
const WEATHER_HISTORY_BACKUP = "https://api.open-meteo.com/v1/forecast";
export type WeatherHistorySource = "archive" | "archived-forecast";
export const WEATHER_HISTORY_ZONE = "Asia/Bangkok";
export const WEATHER_HISTORY_PLACE = { latitude: 6.87, longitude: 101.25 } as const;
const DAY_MS = 86_400_000;
const DATE_FORMAT = new Intl.DateTimeFormat("en-CA", { timeZone: WEATHER_HISTORY_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });

export function pattaniHistoryDays(now: Date) {
  const parts = DATE_FORMAT.formatToParts(now);
  const value = (part: "year" | "month" | "day") => Number(parts.find(item => item.type === part)?.value);
  const today = Date.UTC(value("year"), value("month") - 1, value("day"));
  return Array.from({ length: 7 }, (_, i) => new Date(today - (7 - i) * DAY_MS).toISOString().slice(0, 10));
}

export type WeatherHistoryCoordinates = { latitude: number; longitude: number };

export function coarseWeatherCoordinates(position: WeatherHistoryCoordinates): WeatherHistoryCoordinates | null {
  const { latitude, longitude } = position;
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      !Number.isFinite(longitude) || Math.abs(longitude) > 180) return null;
  return { latitude: Number(latitude.toFixed(2)), longitude: Number(longitude.toFixed(2)) };
}

export function pattaniHistoryUrl(
  days: readonly string[], position: WeatherHistoryCoordinates = WEATHER_HISTORY_PLACE,
  source: WeatherHistorySource = "archive",
) {
  const approximate = coarseWeatherCoordinates(position);
  if (!approximate) throw new Error("Invalid weather archive coordinates");
  const params = new URLSearchParams({
    latitude: String(approximate.latitude),
    longitude: String(approximate.longitude),
    start_date: days[0],
    end_date: days[days.length - 1],
    daily: "precipitation_sum,temperature_2m_min,temperature_2m_max",
    timezone: WEATHER_HISTORY_ZONE,
  });
  if (source === "archive") params.set("models", "ecmwf_ifs");
  return `${source === "archive" ? WEATHER_HISTORY_SOURCE : WEATHER_HISTORY_BACKUP}?${params}`;
}

export type WeatherHistoryDay = {
  date: string;
  rain: number | null;
  low: number | null;
  high: number | null;
};

const asRecord = (input: unknown): Record<string, unknown> =>
  input && typeof input === "object" ? input as Record<string, unknown> : {};
const number = (value: unknown, min: number, max: number) =>
  typeof value === "number" && Number.isFinite(value) && value >= min && value <= max ? value : null;

export function readWeatherHistory(payload: unknown, expected: readonly string[]): WeatherHistoryDay[] {
  const response = asRecord(payload);
  const daily = asRecord(response.daily);
  const units = asRecord(response.daily_units);
  const times = Array.isArray(daily.time) ? daily.time : [];
  const limit = Math.min(times.length, 14);
  const findDay = (date: string) => {
    for (let i = 0; i < limit; i++) if (times[i] === date) return i;
    return -1;
  };
  const get = (field: string, i: number, unit: string, min: number, max: number) => {
    const values = daily[field];
    return units[field] === unit && i >= 0 && Array.isArray(values) ? number(values[i], min, max) : null;
  };

  return expected.map(date => {
    const i = findDay(date);
    const rain = get("precipitation_sum", i, "mm", 0, 4000);
    const low = get("temperature_2m_min", i, "°C", -80, 80);
    const high = get("temperature_2m_max", i, "°C", -80, 80);
    if (low !== null && high !== null && high < low) return { date, rain, low: null, high: null };
    return { date, rain, low, high };
  });
}

export function hasHistoryValue(day: WeatherHistoryDay) {
  return day.rain !== null || day.low !== null || day.high !== null;
}
