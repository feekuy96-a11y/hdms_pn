"use client";

import { SearchableSelect } from "@/components/ui/SearchableSelect";
import React from "react";
import type { DetourTurnPoint, DetourTurnPreview } from "@/lib/detour-turn-preview";

const NO_TURNS: DetourTurnPoint[] = [];
import { ArrowRightLeft, Clock, Navigation, Route, Sparkles } from "lucide-react";
import { AdviceText } from "@/components/AdviceText";
import { FormSection } from "@/components/admin/ui";
import { DirectionSwitch } from "@/components/ui/DirectionSwitch";
import { buildGoogleMapsDirectionsUrl } from "@/lib/advice-format";
import { DETOUR_ADVICE_PRESETS } from "@/lib/detour-advice-presets";
import { calculatePolylineRoadDistanceKm } from "@/lib/detour-presentation";
import {
  composeDirectionalAdvice,
  extractDirectionalAdvice,
  extractDirectionalAdviceForEdit,
} from "@/lib/gis-utils";

interface DetourAdviceSectionProps {
  detourDesc: string;
  setDetourDesc: (value: string) => void;
  detourAdviceView: "FORWARD" | "REVERSE" | "COMBINED";
  setDetourAdviceView: React.Dispatch<React.SetStateAction<"FORWARD" | "REVERSE" | "COMBINED">>;
  detourRoadCondition: string;
  setDetourRoadCondition: (value: string) => void;
  detourDurationMinFwd: string;
  setDetourDurationMinFwd: (value: string) => void;
  detourDurationMinRev: string;
  setDetourDurationMinRev: (value: string) => void;
  detourDirectionMode?: "TWO_WAY" | "FORWARD_ONLY" | "REVERSE_ONLY";
  detourGoogleMapsUrlFwd: string;
  setDetourGoogleMapsUrlFwd: (value: string) => void;
  detourGoogleMapsUrlRev: string;
  setDetourGoogleMapsUrlRev: (value: string) => void;
  draftCoordinates: [number, number][];
  draftReverseCoordinates?: [number, number][];
  onGenerateAdvice: () => Promise<{ advice: string; turnPreviews: DetourTurnPreview[] } | undefined>;
  turnPreviewBoundaryKey?: string;
  dividedTurnPreview?: boolean;
  canInspectTurnPoints?: boolean;
  onDetourTurnMarkersChange?: (points: DetourTurnPoint[]) => void;
  onInspectDetourTurn?: (coordinate: [number, number]) => void;
}

export const DetourAdviceSection = React.memo(function DetourAdviceSection({
  detourDesc,
  setDetourDesc,
  detourAdviceView,
  setDetourAdviceView,
  detourRoadCondition,
  setDetourRoadCondition,
  detourDurationMinFwd,
  setDetourDurationMinFwd,
  detourDurationMinRev,
  setDetourDurationMinRev,
  detourDirectionMode = "TWO_WAY",
  detourGoogleMapsUrlFwd,
  setDetourGoogleMapsUrlFwd,
  detourGoogleMapsUrlRev,
  setDetourGoogleMapsUrlRev,
  draftCoordinates,
  draftReverseCoordinates = [],
  onGenerateAdvice,
  turnPreviewBoundaryKey, dividedTurnPreview, canInspectTurnPoints, onDetourTurnMarkersChange, onInspectDetourTurn,
}: DetourAdviceSectionProps) {
  // Defer parsing of the live citizen preview so typing in the textarea never blocks the main thread.
  const deferredDetourDesc = React.useDeferredValue(detourDesc);

  const geometryKey = React.useMemo(() => JSON.stringify([
    draftCoordinates, draftReverseCoordinates, detourDirectionMode, dividedTurnPreview, turnPreviewBoundaryKey,
  ]), [draftCoordinates, draftReverseCoordinates, detourDirectionMode, dividedTurnPreview, turnPreviewBoundaryKey]);
  const [generated, setGenerated] = React.useState<{ advice: string; turnPreviews: DetourTurnPreview[]; geometryKey: string }>();
  const generationInFlight = React.useRef(false);
  const [generating, setGenerating] = React.useState(false);
  const points = canInspectTurnPoints && detourAdviceView !== "COMBINED"
    && !(detourAdviceView === "REVERSE" && dividedTurnPreview && draftReverseCoordinates.length < 2)
    && generated?.geometryKey === geometryKey && generated.advice === detourDesc
    ? generated.turnPreviews.find((item) => item.direction === detourAdviceView)?.points ?? NO_TURNS : NO_TURNS;
  React.useEffect(() => {
    onDetourTurnMarkersChange?.(points);
    return () => onDetourTurnMarkersChange?.(NO_TURNS);
  }, [onDetourTurnMarkersChange, points]);
  const generateWithTurns = async () => {
    if (generationInFlight.current) return;
    generationInFlight.current = true;
    setGenerating(true);
    setGenerated(undefined);
    try {
      const result = await onGenerateAdvice();
      if (result) setGenerated({ ...result, geometryKey });
    } finally {
      generationInFlight.current = false;
      setGenerating(false);
    }
  };

  const googleCompareLinks = React.useMemo(() => {
    if (draftCoordinates.length < 2) return null;
    const first = draftCoordinates[0];
    const last = draftCoordinates[draftCoordinates.length - 1];
    const middle = draftCoordinates.slice(1, -1);
    return {
      forward: buildGoogleMapsDirectionsUrl(first, last, middle),
      reverse: buildGoogleMapsDirectionsUrl(last, first, middle.slice().reverse()),
    };
  }, [draftCoordinates]);

  const fwdPolyKm = React.useMemo(() => calculatePolylineRoadDistanceKm(draftCoordinates), [draftCoordinates]);
  const revPolyKm = React.useMemo(
    () => calculatePolylineRoadDistanceKm(draftReverseCoordinates.length >= 2 ? draftReverseCoordinates : draftCoordinates),
    [draftReverseCoordinates, draftCoordinates]
  );

  const editParts = React.useMemo(() => extractDirectionalAdviceForEdit(detourDesc), [detourDesc]);
  const previewParts = React.useMemo(() => extractDirectionalAdvice(deferredDetourDesc), [deferredDetourDesc]);
  const advicePreviewText =
    detourAdviceView === "FORWARD"
      ? [previewParts.forwardHeader, previewParts.forward].filter(Boolean).join("\n")
      : detourAdviceView === "REVERSE"
        ? [previewParts.reverseHeader, previewParts.reverse].filter(Boolean).join("\n")
        : deferredDetourDesc;

  const handleApplyAdvicePreset = (presetId: string) => {
    const preset = DETOUR_ADVICE_PRESETS.find((item) => item.id === presetId);
    if (!preset) return;
    if (detourDesc.trim() && !window.confirm("แทนที่ข้อความคำแนะนำเดิมด้วยข้อความตัวอย่างนี้ใช่หรือไม่?")) return;
    setDetourDesc(preset.text);
    setDetourAdviceView("COMBINED");
  };

  return (
    <FormSection step={3} tone="amber" title="คำแนะนำสำหรับประชาชน" description="ตรวจคำแนะนำ ทิศทาง และข้อมูลนำทางที่ประชาชนจะเห็น">
      {generated?.geometryKey === geometryKey && generated.advice === detourDesc && canInspectTurnPoints && !points.length && (
        <p className="text-sm">
          {detourAdviceView === "COMBINED" && generated.turnPreviews.length
            ? "เลือกขาไปหรือขากลับเพื่อดูจุดเลี้ยวบนแผนที่"
            : "ไม่มีพิกัดจุดเลี้ยวที่ยืนยันได้สำหรับมุมมองนี้"}
        </p>
      )}
      {points.length > 0 && (
        <section aria-label="จุดเลี้ยวบนแผนที่" className="flex flex-wrap items-center gap-2">
          <span className="text-sm">จุดเลี้ยวจากการคำนวณ (ร่างสำหรับเจ้าหน้าที่)</span>
          {points.map(({ number, coordinate }) => (
            <button key={number} type="button" aria-label={`ดูจุดเลี้ยวที่ ${number} บนแผนที่`}
              className="min-h-11 min-w-11 rounded-lg border border-current font-bold tabular-nums focus-visible:outline focus-visible:outline-2"
              onClick={() => onInspectDetourTurn?.([...coordinate])}>{number}</button>
          ))}
        </section>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="detour-advice-textarea" className="text-xs font-heading font-bold text-amber-300">
            คำแนะนำเส้นทางเลี่ยงสำหรับประชาชน
          </label>
          <DirectionSwitch
            size="sm"
            ariaLabel="เลือกมุมมองทิศทางคำแนะนำ"
            value={detourAdviceView}
            onChange={setDetourAdviceView}
            options={[
              { value: "FORWARD", label: "ขาไป (A → B)", ariaLabel: "ขาไป A → B" },
              { value: "REVERSE", label: "ขากลับ (B → A)", ariaLabel: "ขากลับ B → A" },
              { value: "COMBINED", label: "ทั้ง ๒ ทิศทาง", ariaLabel: "ทั้ง ๒ ทิศทาง" },
            ]}
          />
        </div>

        <button
          type="button"
          onClick={generateWithTurns}
          disabled={generating}
          className="min-h-[2.5rem] text-[0.75rem] bg-amber-500 text-slate-950 font-heading font-bold px-[0.9em] py-[0.45em] rounded-lg shadow hover:bg-amber-400 flex items-center gap-[0.4em] shrink-0"
        >
          <Sparkles className="w-3 h-3" /> วิเคราะห์คำแนะนำ (ไป-กลับ)
        </button>
      </div>

      <textarea
        id="detour-advice-textarea"
        rows={8}
        value={
          detourAdviceView === "FORWARD"
            ? editParts.forward
            : detourAdviceView === "REVERSE"
              ? editParts.reverse
              : detourDesc
        }
        onChange={(e) => {
          const val = e.target.value;
          if (detourAdviceView === "FORWARD" || detourAdviceView === "REVERSE") {
            const forwardText = detourAdviceView === "FORWARD" ? val : editParts.forward;
            const reverseText = detourAdviceView === "REVERSE" ? val : editParts.reverse;
            setDetourDesc(
              composeDirectionalAdvice(editParts.forwardHeader, forwardText, editParts.reverseHeader, reverseText)
            );
          } else {
            setDetourDesc(val);
          }
        }}
        placeholder="วิเคราะห์คำแนะนำอัตโนมัติ หรือกรอกคำแนะนำทั้ง ๒ ทิศทาง..."
        className="w-full bg-slate-900 border border-slate-700 rounded-xl p-2.5 text-xs text-white font-mono leading-relaxed"
      />

      <h4 className="border-t border-surface pt-3 text-sm font-bold text-white">ตัวอย่างและตรวจเส้นทาง</h4>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="detour-advice-preset" className="text-xs text-slate-300">
            ใช้ข้อความตัวอย่างสไตล์มาตรฐาน
          </label>
          <SearchableSelect searchLabel="คำแนะนำสำเร็จรูป"
            id="detour-advice-preset"
            value=""
            onChange={(event) => handleApplyAdvicePreset(event.target.value)}
            className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm text-white"
          >
            <option value="">เลือกตัวอย่าง...</option>
            {DETOUR_ADVICE_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.title} — {preset.hint}
              </option>
            ))}
          </SearchableSelect>
          <p className="mt-1 text-[11px] text-slate-500">ตัวอย่างเป็นแนวทางรูปแบบ ต้องตรวจชื่อถนน ระยะทาง และเวลากับเส้นที่วาดจริงก่อนบันทึก</p>
        </div>
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-slate-300">เทียบกับ Google Maps</p>
          {googleCompareLinks ? (
            <div className="flex flex-wrap gap-2">
              <a
                href={googleCompareLinks.forward}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-10 items-center rounded-lg border border-slate-700 bg-slate-800 px-3 text-xs font-heading font-bold text-sky-300 hover:bg-slate-700"
              >
                ขาไป A → B ↗
              </a>
              <a
                href={googleCompareLinks.reverse}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-10 items-center rounded-lg border border-slate-700 bg-slate-800 px-3 text-xs font-heading font-bold text-sky-300 hover:bg-slate-700"
              >
                ขากลับ B → A ↗
              </a>
            </div>
          ) : (
            <p className="text-[11px] text-slate-500">วาดหรือเลือกจุด A และ B ก่อน แล้วลิงก์เทียบเส้นทางจะปรากฏที่นี่</p>
          )}
          <p className="text-[11px] text-slate-500">เปิดในแท็บใหม่ ใช้ดูระยะทาง เวลา และชื่อถนนเปรียบเทียบด้วยตา (ระบบไม่ดึงข้อความจาก Google มาใส่ให้อัตโนมัติ)</p>
        </div>
      </div>

      {deferredDetourDesc.trim() && (
        <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
          <p className="mb-2 text-xs font-semibold text-slate-400">ตัวอย่างที่ประชาชนจะเห็น</p>
          <AdviceText text={advicePreviewText} className="text-slate-200" />
        </div>
      )}

      <div className="flex items-center justify-between text-[11px] text-slate-400">
        <span>💡 ประชาชนสามารถสลับทิศทางเดินทางได้ทันทีในหน้าหลัก</span>
        <button
          type="button"
          onClick={() => {
            setDetourAdviceView((prev) => (prev === "FORWARD" ? "REVERSE" : prev === "REVERSE" ? "FORWARD" : "FORWARD"));
          }}
          className="text-amber-400 hover:underline flex items-center gap-1 font-heading"
        >
          <ArrowRightLeft className="w-3 h-3" /> สลับมุมมองทิศทาง
        </button>
      </div>

      <div className="space-y-3 border-t border-surface pt-3">
        <h4 className="text-sm font-bold text-white">เวลา สภาพทาง และลิงก์นำทาง</h4>
        <div className="p-3 bg-slate-900/80 rounded-xl border border-slate-800 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-heading font-bold text-sky-300 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" />
              <span>เวลาเดินทางโดยประมาณสำหรับประชาชน (นาที)</span>
            </span>
            {fwdPolyKm > 0 && (
              <span className="inline-flex items-center gap-1 text-[11px] text-amber-200 font-mono">
                <Route className="w-3.5 h-3.5" />
                ความยาวเส้นบนแผนที่: ขาไป {fwdPolyKm.toFixed(1)} กม.
                {detourDirectionMode === "TWO_WAY" && revPolyKm > 0 ? ` · ขากลับ ${revPolyKm.toFixed(1)} กม.` : ""}
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="detour-duration-fwd" className="text-[11px] text-slate-300 block mb-1">
                เวลาโดยประมาณ ขาไป (A → B) (นาที):
              </label>
              <input
                id="detour-duration-fwd"
                type="number"
                min={1}
                max={1440}
                step={1}
                disabled={detourDirectionMode === "REVERSE_ONLY"}
                value={detourDurationMinFwd}
                onChange={(e) => setDetourDurationMinFwd(e.target.value)}
                placeholder="เช่น 25"
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-slate-500 font-mono disabled:opacity-40"
              />
            </div>
            <div>
              <label htmlFor="detour-duration-rev" className="text-[11px] text-slate-300 block mb-1">
                เวลาโดยประมาณ ขากลับ (B → A) (นาที):
              </label>
              <input
                id="detour-duration-rev"
                type="number"
                min={1}
                max={1440}
                step={1}
                disabled={detourDirectionMode === "FORWARD_ONLY"}
                value={detourDurationMinRev}
                onChange={(e) => setDetourDurationMinRev(e.target.value)}
                placeholder="เช่น 25"
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-slate-500 font-mono disabled:opacity-40"
              />
            </div>
          </div>
          <p className="text-[11px] text-slate-400">
            ระยะทางเลี่ยงจะคำนวณจากความยาวแนวเส้นจริงบนแผนที่อัตโนมัติ ส่วนเวลาโดยประมาณจะดึงจากค่าที่เจ้าหน้าที่บันทึกในช่องนี้
          </p>
        </div>

        <div>
          <label htmlFor="detour-road-condition" className="text-xs text-slate-300 block mb-1">สภาพผิวทาง (Road Surface Condition)</label>
          <input
            id="detour-road-condition"
            type="text"
            value={detourRoadCondition}
            onChange={(e) => setDetourRoadCondition(e.target.value)}
            placeholder="เช่น ผิวทางลาดยาง สัญจรได้ตามปกติ หรือ ทางลูกรัง/หินคลุก"
            className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
          />
        </div>

        <div className="p-3 bg-slate-900/80 rounded-xl border border-slate-800 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-heading font-bold text-emerald-400 flex items-center gap-1.5">
              <Navigation className="w-3.5 h-3.5" />
              <span>Google Maps URL ที่เจ้าหน้าที่อนุมัติแล้ว (Optional)</span>
            </span>
            <span className="text-[10px] text-slate-400">เว้นว่างเพื่อใช้ลิงก์อัตโนมัติแยกตามทิศ</span>
          </div>
          <p id="detour-gmaps-help" className="text-xs text-slate-300">ใช้ลิงก์ Google Maps แบบเต็มที่มี api=1 และพิกัดต้นทาง–ปลายทางตรงกับทิศที่เลือก ไม่รองรับลิงก์ย่อ</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label htmlFor="detour-gmaps-url-fwd" className="text-[11px] text-slate-300 block mb-1">ลิงก์ขาไป (A → B):</label>
              <input
                id="detour-gmaps-url-fwd"
                type="url"
                value={detourGoogleMapsUrlFwd}
                onChange={(e) => setDetourGoogleMapsUrlFwd(e.target.value)}
                aria-describedby="detour-gmaps-help"
                placeholder="https://www.google.com/maps/dir/?api=1&origin=…&destination=…"
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-slate-500 font-mono"
              />
            </div>
            <div>
              <label htmlFor="detour-gmaps-url-rev" className="text-[11px] text-slate-300 block mb-1">ลิงก์ขากลับ (B → A):</label>
              <input
                id="detour-gmaps-url-rev"
                type="url"
                value={detourGoogleMapsUrlRev}
                onChange={(e) => setDetourGoogleMapsUrlRev(e.target.value)}
                aria-describedby="detour-gmaps-help"
                placeholder="https://www.google.com/maps/dir/?api=1&origin=…&destination=…"
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-slate-500 font-mono"
              />
            </div>
          </div>
        </div>
      </div>
    </FormSection>
  );
});

