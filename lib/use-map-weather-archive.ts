"use client";

import { useEffect, useRef, useState } from "react";
import {
  coarseWeatherCoordinates, hasHistoryValue, pattaniHistoryDays, pattaniHistoryUrl,
  readWeatherHistory, WEATHER_HISTORY_PLACE, type WeatherHistoryCoordinates, type WeatherHistoryDay,
} from "@/lib/map-weather-history";

const GEO_TIMEOUT = 8_000;
const REQUEST_TIMEOUT = 22_000;
const RETRY_MS = 30_000;
const BUDGET_WINDOW = 60_000;
const REQUEST_BUDGET = 6;
const CACHE_LIMIT = 4;
type State = { type: "idle" | "loading" | "error" } | { type: "ready"; days: WeatherHistoryDay[] };
type Location = "pattani" | "locating" | "nearby" | "fallback";
type Request = { key: string; controller: AbortController };
const pageCache = new Map<string, WeatherHistoryDay[]>();
const nextRequestAt = new Map<string, number>();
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

  async function load(position: WeatherHistoryCoordinates = selected.current) {
    if (!open.current) return;
    const now = Date.now();
    const dates = pattaniHistoryDays(new Date(now));
    const url = pattaniHistoryUrl(dates, position);
    if (active.current?.key === url) return;

    const previous = active.current;
    active.current = null;
    previous?.controller.abort();
    const cached = pageCache.get(url);
    if (cached) {
      pageCache.delete(url);
      pageCache.set(url, cached);
      setState({ type: "ready", days: cached });
      return;
    }

    starts = starts.filter(start => now - start < BUDGET_WINDOW);
    for (const [key, until] of nextRequestAt) if (now >= until) nextRequestAt.delete(key);
    if (nextRequestAt.has(url) || starts.length >= REQUEST_BUDGET) {
      setState({ type: "error" });
      return;
    }

    const controller = new AbortController();
    const request = { key: url, controller };
    active.current = request;
    starts.push(now);
    const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
    setState({ type: "loading" });
    try {
      const response = await fetch(url, {
        signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store",
      });
      if (!response.ok) throw new Error("weather archive unavailable");
      const days = readWeatherHistory(await response.json(), dates);
      if (active.current !== request) return;
      if (controller.signal.aborted) throw new Error("weather archive timed out");
      if (days.some(hasHistoryValue)) {
        pageCache.set(url, days);
        for (const key of pageCache.keys()) {
          if (pageCache.size <= CACHE_LIMIT) break;
          pageCache.delete(key);
        }
      } else nextRequestAt.set(url, Date.now() + RETRY_MS);
      setState({ type: "ready", days });
    } catch {
      if (active.current === request) {
        nextRequestAt.set(url, Date.now() + RETRY_MS);
        setState({ type: "error" });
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

  return { state, location, openArchive, closeArchive, useCurrentLocation, showPattani, retry: () => void load() };
}
