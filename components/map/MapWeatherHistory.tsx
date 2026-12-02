"use client";

import { CalendarDays, CloudSun, Droplets, History, LocateFixed, RotateCcw, Thermometer, X } from "lucide-react";
import { useId, useRef } from "react";
import { hasHistoryValue } from "@/lib/map-weather-history";
import { useMapWeatherArchive } from "@/lib/use-map-weather-archive";
import styles from "./MapWeatherHistory.module.css";

const heading = "สภาพอากาศย้อนหลัง";
const thaiDate = new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeZone: "Asia/Bangkok" });
const metric = new Intl.NumberFormat("th-TH", { maximumFractionDigits: 1 });
const locationHelp = "หากอนุญาต เว็บจะปัดพิกัดเป็นทศนิยม 2 ตำแหน่งก่อนส่งไปยัง Open-Meteo เพื่อดูข้อมูลย้อนหลัง โดยไม่บันทึกตำแหน่งลงอุปกรณ์หรือระบบ HDMS";

export function MapWeatherHistory() {
  const { state, location, openArchive, closeArchive, useCurrentLocation, showPattani, useBackup, retry } = useMapWeatherArchive();
  const titleId = useId();
  const descriptionId = useId();
  const locationHelpId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const usingBackup = "source" in state && state.source === "archived-forecast";
  const placeLabel = location === "nearby" ? "ใกล้ตำแหน่งของคุณ" : "อ.เมืองปัตตานี";

  function closePanel() {
    closeArchive();
    trigger.current?.focus({ preventScroll: true });
  }

  return (
    <div className={styles.anchor} data-map-weather-history>
      <button ref={trigger} type="button" aria-label={heading} aria-haspopup="dialog"
        className={styles.trigger} onClick={() => {
          if (!dialog.current || dialog.current.open) return;
          dialog.current.showModal();
          closeButton.current?.focus();
          openArchive();
        }}>
        <span className={styles.pill}><CloudSun aria-hidden="true" size={15} />สภาพอากาศ</span>
      </button>
      <dialog ref={dialog} aria-labelledby={titleId} aria-describedby={descriptionId} data-hdms-popup="panel"
        className={styles.dialog} onClose={closePanel}>
        <div className={styles.toolbar}>
          <h2 id={titleId}><History aria-hidden="true" size={17} />{heading}</h2>
          <button ref={closeButton} type="button" aria-label="ปิดสภาพอากาศย้อนหลัง"
            className={`${styles.close} hdms-map-control`}
            onClick={() => dialog.current?.close()}><X aria-hidden="true" size={19} /></button>
        </div>
        <div className={styles.content}>
          <div className={styles.overview}>
            <CloudSun className={styles.weatherGlyph} aria-hidden="true" strokeWidth={1.4} />
            <div className={styles.place}>
              <strong>{placeLabel}</strong>
              <p>7 วันล่าสุดที่ครบวัน (เวลาไทย)</p>
            </div>
          </div>
          <div className={styles.locationCard}>
            <p id={locationHelpId} className={styles.disclaimer}>{locationHelp}</p>
            <button type="button" className={`${styles.action} hdms-map-control`}
              aria-describedby={locationHelpId} aria-disabled={location === "locating"}
              onClick={location === "nearby" ? showPattani : useCurrentLocation}>
              <LocateFixed aria-hidden="true" size={16} />
              {location === "nearby" ? "กลับไปดูปัตตานี" : "ใช้ตำแหน่งของฉัน"}
            </button>
            <p aria-live="polite" className={location === "nearby" ? "sr-only" : styles.locationStatus}>
              {location === "locating" ? "กำลังขอตำแหน่ง หากใช้ไม่ได้จะแสดงข้อมูลปัตตานี" :
                location === "fallback" ? "ใช้ตำแหน่งไม่ได้ จึงแสดงข้อมูลปัตตานี" :
                  location === "nearby" ? "เปลี่ยนเป็นข้อมูลใกล้ตำแหน่งของคุณ" : ""}
            </p>
          </div>
          <p id={descriptionId} className={styles.disclaimer}>
            {usingBackup ? "ข้อมูลสำรองจากค่าพยากรณ์ที่เก็บย้อนหลัง ไม่ใช่ค่าจากสถานีหรือประกาศเตือนภัย" :
              "ข้อมูลประมาณจากแบบจำลอง ECMWF IFS ไม่ใช่ค่าจากสถานีหรือประกาศเตือนภัย"}
          </p>
          {state.type === "loading" && <p className={styles.notice} role="status">กำลังโหลดข้อมูลย้อนหลัง…</p>}
          {state.type === "error" && <p className={styles.notice} role="status">โหลดข้อมูลย้อนหลังไม่ได้ โปรดรอสักครู่แล้วลองใหม่</p>}
          {state.type === "ready" && (state.days.some(hasHistoryValue) ? (
            <div className={styles.metrics}>
              <table className={styles.table}>
                <caption className="sr-only">ฝนและอุณหภูมิรายวันย้อนหลัง {placeLabel}</caption>
                <thead><tr>
                  <th scope="col"><CalendarDays aria-hidden="true" size={15} />วันที่</th>
                  <th scope="col"><Droplets aria-hidden="true" size={15} />หยาดน้ำฟ้ารวม <span>(มม.)</span></th>
                  <th scope="col"><Thermometer aria-hidden="true" size={15} />ต่ำสุด / สูงสุด <span>(°C)</span></th>
                </tr></thead>
                <tbody>{[...state.days].reverse().map(day => <tr key={day.date}>
                  <th scope="row"><time dateTime={day.date}>{thaiDate.format(new Date(`${day.date}T00:00:00+07:00`))}</time></th>
                  {hasHistoryValue(day) ? <>
                    <td>{day.rain === null ? "—" : metric.format(day.rain)}</td>
                    <td>{day.low === null ? "—" : metric.format(day.low)} / {day.high === null ? "—" : metric.format(day.high)}</td>
                  </> : <td className={styles.unavailable} colSpan={2}>ไม่มีข้อมูล</td>}
                </tr>)}</tbody>
              </table>
            </div>
          ) : <p className={styles.notice} role="status">ยังไม่มีข้อมูลย้อนหลังสำหรับช่วงนี้</p>)}
          {(state.type === "error" || (state.type === "ready" && !state.days.some(hasHistoryValue))) &&
            <button type="button" className={`${styles.action} hdms-map-control`} onClick={retry}>
              <RotateCcw aria-hidden="true" size={16} />ลองใหม่
            </button>}
          {state.type === "error" && state.backupAvailable && location !== "locating" &&
            <button type="button" className={`${styles.action} hdms-map-control`} onClick={useBackup}>
              <History aria-hidden="true" size={16} />ดูข้อมูลย้อนหลังสำรอง
            </button>}
          <p className={styles.source}>แหล่งข้อมูล:{" "}
            <a href={usingBackup ? "https://open-meteo.com/en/docs" : "https://open-meteo.com/en/docs/historical-weather-api"} target="_blank" rel="noreferrer">Open-Meteo</a>{" "}
            (<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>; HDMS จัดรูปแบบและแสดงเวลาไทย)</p>
        </div>
      </dialog>
    </div>
  );
}
