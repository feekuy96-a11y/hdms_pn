"use client";

import { CloudSun, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { hasHistoryValue, pattaniHistoryDays, pattaniHistoryUrl, readWeatherHistory, type WeatherHistoryDay } from "@/lib/map-weather-history";
import styles from "./MapWeatherHistory.module.css";

const heading = "สภาพอากาศย้อนหลัง";
const thaiDate = new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeZone: "Asia/Bangkok" });
const metric = new Intl.NumberFormat("th-TH", { maximumFractionDigits: 1 });
const RETRY_MS = 30_000;
let cached: { days: WeatherHistoryDay[]; key: string } | undefined;
let nextRequestAt = 0;
type State = { type: "idle" | "loading" | "error" } | { type: "ready"; days: WeatherHistoryDay[] };

export function MapWeatherHistory() {
  const [state, setState] = useState<State>({ type: "idle" });
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  async function load() {
    active.current?.abort();
    const now = Date.now();
    const days = pattaniHistoryDays(new Date(now));
    const key = days[0];
    if (cached?.key === key) {
      setState({ type: "ready", days: cached.days });
      return;
    }
    if (now < nextRequestAt) {
      setState({ type: "error" });
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 22_000);
    setState({ type: "loading" });
    try {
      const response = await fetch(pattaniHistoryUrl(days), {
        signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store",
      });
      if (!response.ok) throw new Error("weather archive unavailable");
      const result = readWeatherHistory(await response.json(), days);
      if (active.current !== controller || controller.signal.aborted) return;
      if (result.some(hasHistoryValue)) cached = { days: result, key };
      else nextRequestAt = Date.now() + RETRY_MS;
      setState({ type: "ready", days: result });
    } catch {
      if (active.current === controller) {
        nextRequestAt = Date.now() + RETRY_MS;
        setState({ type: "error" });
      }
    } finally {
      window.clearTimeout(timer);
      if (active.current === controller) active.current = null;
    }
  }

  function closePanel() {
    const request = active.current;
    active.current = null;
    request?.abort();
    setState({ type: "idle" });
    trigger.current?.focus({ preventScroll: true });
  }

  return (
    <div className={styles.anchor} data-map-weather-history>
      <button ref={trigger} type="button" aria-label={heading} aria-haspopup="dialog"
        className={styles.trigger} onClick={() => {
          if (!dialog.current || dialog.current.open) return;
          dialog.current.showModal();
          closeButton.current?.focus();
          void load();
        }}>
        <span className={styles.pill}><CloudSun aria-hidden="true" size={15} />สภาพอากาศ</span>
      </button>
      <dialog ref={dialog} aria-labelledby={titleId} data-hdms-popup="panel"
        className={`${styles.dialog} hdms-map-surface rounded-2xl border border-surface px-4 py-3 text-sm shadow-xl`}
        onClose={closePanel}>
        <div className="flex items-center justify-between gap-2">
          <h2 id={titleId} className="text-base font-bold">{heading}</h2>
          <button ref={closeButton} type="button" aria-label="ปิดสภาพอากาศย้อนหลัง"
            className="hdms-map-control grid size-11 shrink-0 place-items-center rounded-xl"
            onClick={() => dialog.current?.close()}><X aria-hidden="true" size={18} /></button>
        </div>
        <p className="mb-3 text-xs leading-relaxed">บริเวณ อ.เมืองปัตตานี · 7 วันล่าสุดที่ครบวัน (เวลาไทย)<br />
          ข้อมูลประมาณจากแบบจำลอง ECMWF IFS ไม่ใช่ค่าจากสถานีหรือประกาศเตือนภัย</p>
        {state.type === "loading" && <p role="status">กำลังโหลดข้อมูลย้อนหลัง…</p>}
        {state.type === "error" && <p role="status">โหลดข้อมูลย้อนหลังไม่ได้ ลองเปิดอีกครั้งหลัง 30 วินาที</p>}
        {state.type === "ready" && (state.days.some(hasHistoryValue) ? (
          <table className={styles.table}>
            <caption className="sr-only">ฝนและอุณหภูมิรายวันย้อนหลังของปัตตานี</caption>
            <thead><tr><th scope="col">วันที่</th><th scope="col">หยาดน้ำฟ้ารวม<br />(มม.)</th><th scope="col">ต่ำสุด / สูงสุด<br />(°C)</th></tr></thead>
            <tbody>{[...state.days].reverse().map(day => <tr key={day.date}>
              <th scope="row"><time dateTime={day.date}>{thaiDate.format(new Date(`${day.date}T00:00:00+07:00`))}</time></th>
              {hasHistoryValue(day) ? <>
                <td>{day.rain === null ? "—" : metric.format(day.rain)}</td>
                <td>{day.low === null ? "—" : metric.format(day.low)} / {day.high === null ? "—" : metric.format(day.high)}</td>
              </> : <td colSpan={2}>ไม่มีข้อมูล</td>}
            </tr>)}</tbody>
          </table>
        ) : <p role="status">ยังไม่มีข้อมูลย้อนหลังสำหรับช่วงนี้</p>)}
        <p className="mt-3 text-xs">แหล่งข้อมูล:{" "}
          <a href="https://open-meteo.com/en/docs/historical-weather-api" className="underline" target="_blank" rel="noreferrer">Open-Meteo</a>{" "}
          (<a href="https://creativecommons.org/licenses/by/4.0/" className="underline" target="_blank" rel="noreferrer">CC BY 4.0</a>; HDMS จัดรูปแบบและแสดงเวลาไทย)</p>
      </dialog>
    </div>
  );
}
