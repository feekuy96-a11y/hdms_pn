"use client";

import { useEffect, useRef, useState } from "react";
import {
  coarseWeatherCoordinates, hasHistoryValue, pattaniHistoryDays, pattaniHistoryUrl,
  readWeatherHistory, WEATHER_HISTORY_PLACE, type WeatherHistoryCoordinates, type WeatherHistoryDay, type WeatherHistorySource,
} from "@/lib/map-weather-history";

const GEO_TIMEOUT = 8_000;
const REQUEST_TIMEOUT = 22_000;
const RETRY_MS = 30_000;
const BUDGET_WINDOW = 60_000;
const REQUEST_BUDGET = 6;
const CACHE_LIMIT = 4;
type State =
  | { type: "idle" }
  | { type: "loading"; source: WeatherHistorySource }
  | { type: "error"; source: WeatherHistorySource; backupAvailable: boolean }
  | { type: "ready"; source: WeatherHistorySource; days: WeatherHistoryDay[] };
type Location = "pattani" | "locating" | "nearby" | "fallback";
type Request = { key: string; controller: AbortController };
const pageCache = new Map<string, WeatherHistoryDay[]>();
const nextRequestAt = new Map<string, { until: number; backupAvailable: boolean }>();
let starts: number[] = [];

export function useMapWeatherArchive() {
  const [state, setState] = useState<State>({ type: "idle" });
  const [location, setLocation] = useState<Location>("pattani");
  const selected = useRef<WeatherHistoryCoordinates>(WEATHER_HISTORY_PLACE);
  const active = useRef<Request | null>(null);
  const open = useRef(false);
  const geoTimer = useRef<number | null>(null);
  const geoGeneration = useRef(0);

  useEffect(() => () => {
    open.current = false;
    geoGeneration.current++;
    if (geoTimer.current !== null) window.clearTimeout(geoTimer.current);
    geoTimer.current = null;
    const request = active.current;
    active.current = null;
    request?.controller.abort();
  }, []);

  async function load(position: WeatherHistoryCoordinates = selected.current, source: WeatherHistorySource = "archive") {
    if (!open.current) return;
    const now = Date.now();
    const dates = pattaniHistoryDays(new Date(now));
    const url = pattaniHistoryUrl(dates, position, source);
    if (active.current?.key === url) return;

    const previous = active.current;
    active.current = null;
    previous?.controller.abort();
    const cached = pageCache.get(url);
    if (cached) {
      pageCache.delete(url);
      pageCache.set(url, cached);
      setState({ type: "ready", days: cached, source });
      return;
    }

    starts = starts.filter(start => now - start < BUDGET_WINDOW);
    for (const [key, entry] of nextRequestAt) if (now >= entry.until) nextRequestAt.delete(key);
    const backoff = nextRequestAt.get(url);
    if (backoff || starts.length >= REQUEST_BUDGET) {
      setState({ type: "error", source, backupAvailable: Boolean(backoff?.backupAvailable) && starts.length < REQUEST_BUDGET });
      return;
    }

    const controller = new AbortController();
    const request = { key: url, controller };
    active.current = request;
    starts.push(now);
    const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
    setState({ type: "loading", source });
    let backupAvailable = source === "archive";
    let readingBody = false;
    try {
      const response = await fetch(url, {
        signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store",
      });
      // Only provider 5xx or a transport failure can offer the opt-in alternative.
      // In particular, a 429 must not send users to another endpoint on the same service.
      backupAvailable = source === "archive" && response.status >= 500 && response.status <= 599;
      if (!response.ok) throw new Error("weather archive unavailable");
      readingBody = true;
      const days = readWeatherHistory(await response.json(), dates);
      if (active.current !== request) return;
      if (controller.signal.aborted) throw new Error("weather archive timed out");
      if (days.some(hasHistoryValue)) {
        pageCache.set(url, days);
        for (const key of pageCache.keys()) {
          if (pageCache.size <= CACHE_LIMIT) break;
          pageCache.delete(key);
        }
      } else nextRequestAt.set(url, { until: Date.now() + RETRY_MS, backupAvailable: false });
      setState({ type: "ready", days, source });
    } catch {
      if (active.current === request) {
        // Fetch resolves at headers; the same deadline also applies while reading a 2xx body.
        // User cancellation clears active first, and a 429 never reaches the body reader.
        const canUseBackup = backupAvailable || (source === "archive" && readingBody && controller.signal.aborted);
        nextRequestAt.set(url, { until: Date.now() + RETRY_MS, backupAvailable: canUseBackup });
        setState({ type: "error", source, backupAvailable: canUseBackup });
      }
    } finally {
      window.clearTimeout(timer);
      if (active.current === request) active.current = null;
    }
  }

  function cancelLocation() {
    geoGeneration.current++;
    if (geoTimer.current !== null) window.clearTimeout(geoTimer.current);
    geoTimer.current = null;
  }

  function useCurrentLocation() {
    if (!open.current || geoTimer.current !== null) return;
    const generation = ++geoGeneration.current;
    const finish = (position: WeatherHistoryCoordinates | null) => {
      if (!open.current || geoGeneration.current !== generation) return;
      cancelLocation();
      selected.current = position ?? WEATHER_HISTORY_PLACE;
      setLocation(position ? "nearby" : "fallback");
      void load(selected.current);
    };
    setLocation("locating");
    geoTimer.current = window.setTimeout(() => finish(null), GEO_TIMEOUT);
    try {
      if (!navigator.geolocation) return finish(null);
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => finish(coarseWeatherCoordinates(coords)),
        () => finish(null),
        { enableHighAccuracy: false, timeout: GEO_TIMEOUT, maximumAge: 0 },
      );
    } catch {
      finish(null);
    }
  }

  function showPattani() {
    cancelLocation();
    selected.current = WEATHER_HISTORY_PLACE;
    setLocation("pattani");
    void load();
  }

  function openArchive() {
    open.current = true;
    showPattani();
  }

  function closeArchive() {
    open.current = false;
    cancelLocation();
    const request = active.current;
    active.current = null;
    request?.controller.abort();
    selected.current = WEATHER_HISTORY_PLACE;
    setLocation("pattani");
    setState({ type: "idle" });
  }

  function useBackup() {
    if (geoTimer.current !== null || state.type !== "error" || !state.backupAvailable) return;
    void load(selected.current, "archived-forecast");
  }

  return {
    state, location, openArchive, closeArchive, useCurrentLocation, showPattani, useBackup,
    retry: () => void load(selected.current, (state.type === "error" || state.type === "ready") ? state.source : "archive"),
  };
}
