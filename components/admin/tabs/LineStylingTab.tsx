"use client";

import { SearchableSelect } from "@/components/ui/SearchableSelect";
import workspace from "../AdminWorkspace.module.css";

import React, { useState } from "react";
import { SystemDataPayload } from "@/db/default-data";
import { DEFAULT_MAP_STYLES, LINE_STYLE_PRESET_THEMES, MapLineStyleItem } from "@/lib/constants";
import { Palette, Save, Sparkles } from "lucide-react";
import { updateMapStyleAction } from "@/app/actions/doh-actions";
import { HIGHWAY_MOTION_MIN_ZOOM, routeIncidentMotionEffect, routeMotionEffect, routeMotionSpeedPercent, routeMotionToggle } from "@/lib/route-motion";
import { RouteMotionPreview } from "@/components/map/RouteMotionPreview";

interface LineStylingTabProps {
  systemData: SystemDataPayload;
  onDataRefresh: (data?: any) => Promise<any> | void;
  onToast: (msg: string) => void;
  showSuccessModal: (title: string, message: string) => void;
}

export function LineStylingTab({
  systemData,
  onDataRefresh,
  onToast,
  showSuccessModal,
}: LineStylingTabProps) {
  const [lineStyles, setLineStyles] = useState<Record<string, MapLineStyleItem>>(
    systemData.mapStyles || DEFAULT_MAP_STYLES
  );
  const [selectedStyleKey, setSelectedStyleKey] = useState<"flood" | "detour" | "primary" | "secondary">("flood");

  const handleUpdateCurrentStyle = (patch: Partial<MapLineStyleItem>) => {
    const updated = {
      ...lineStyles,
      [selectedStyleKey]: {
        ...lineStyles[selectedStyleKey],
        ...patch,
      },
    };
    setLineStyles(updated);
    if (systemData) {
      systemData.mapStyles = updated as any;
    }
  };

  const handleApplyPresetTheme = (theme: (typeof LINE_STYLE_PRESET_THEMES)[number]) => {
    setLineStyles(theme.styles);
    if (systemData) {
      systemData.mapStyles = theme.styles as any;
    }
    showSuccessModal(
      "ปรับใช้ชุดสไตล์สำเร็จ",
      `เปิดใช้งาน "${theme.name}" แล้ว เส้นบนแผนที่จะสะท้อนผลทันที กรุณากด "บันทึกสไตล์เส้น" เพื่อจัดเก็บถาวร`
    );
  };

  const handleResetStylesToDefault = () => {
    setLineStyles(DEFAULT_MAP_STYLES);
    if (systemData) {
      systemData.mapStyles = DEFAULT_MAP_STYLES;
    }
    onToast("รีเซ็ตเป็นค่าเริ่มต้นกรมทางหลวงเรียบร้อย");
  };

  const handleSaveLineStyles = async () => {
    try {
      const res = await updateMapStyleAction(lineStyles);
      if (res.success) {
        onDataRefresh(res.systemData);
        showSuccessModal("บันทึกสไตล์เส้นสำเร็จ", "เส้นบนแผนที่ของหน้าประชาชนถูกอัปเดตทันที");
      }
    } catch (e: any) {
      onToast("เกิดข้อผิดพลาด: " + e.message);
    }
  };

  const currentItem = lineStyles[selectedStyleKey] || DEFAULT_MAP_STYLES[selectedStyleKey];
  const incidentLayer = selectedStyleKey === "flood" || selectedStyleKey === "detour" ? selectedStyleKey : null;
  const speed = routeMotionSpeedPercent(currentItem.animationSpeed);
  const previewEffect = routeIncidentMotionEffect(routeMotionEffect(currentItem), selectedStyleKey);
  const ribbon = incidentLayer === "flood" && previewEffect === "ribbon";

  return (
    <div className={`${workspace.registry} max-w-4xl space-y-3`}>
      <div className={`${workspace.registryHeading} flex flex-wrap items-start justify-between gap-3`}>
        <div>
          <h2 className="font-heading font-black text-lg text-white flex items-center gap-2">
            <Palette className="w-5 h-5 text-amber-400" /> สตูดิโอปรับแต่งสไตล์เส้น & เอฟเฟกต์อนิเมชัน
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            เลือกชั้นข้อมูล ตรวจตัวอย่าง และบันทึกเมื่อพร้อมใช้บนแผนที่
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleResetStylesToDefault}
            className="min-h-10 bg-slate-800 hover:bg-slate-700 text-slate-300 font-heading font-semibold text-xs px-3.5 py-2 rounded-xl border border-slate-700 transition"
          >
            รีเซ็ตค่าเริ่มต้น
          </button>
          <button
            type="button"
            onClick={handleSaveLineStyles}
            className={`${workspace.primary} flex min-h-11 items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold`}
          >
            <Save className="w-4 h-4" aria-hidden="true" /> บันทึกสไตล์เส้น
          </button>
        </div>
      </div>

      {/* Line Type Selector Pills */}
      <div role="group" aria-label="เลือกชั้นข้อมูลที่จะปรับ" className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {[
          { key: "flood", label: "เส้นน้ำท่วม" },
          { key: "detour", label: "ทางเลี่ยง" },
          { key: "primary", label: "ทางหลวงสายหลัก" },
          { key: "secondary", label: "ทางหลวงสายรอง" },
        ].map((item) => {
          const currentItemColor = lineStyles[item.key as any]?.color || DEFAULT_MAP_STYLES[item.key as any]?.color;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setSelectedStyleKey(item.key as any)}
              aria-pressed={selectedStyleKey === item.key}
              className={`p-3 rounded-2xl border text-left transition flex items-center gap-2.5 ${
                selectedStyleKey === item.key
                  ? "bg-slate-800 border-amber-400 text-white shadow-xl ring-2 ring-amber-400/20"
                  : "bg-slate-950 border-slate-800 text-slate-400 hover:text-white"
              }`}
            >
              <span
                className="w-4 h-4 rounded-full border border-white/50 shadow-sm shrink-0 transition-colors"
                style={{ backgroundColor: currentItemColor }}
              />
              <span className="font-heading font-bold text-xs truncate">{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* Live Interactive SVG Line Preview Box */}
      {currentItem && (
        <div className="bg-slate-950 p-4 rounded-2xl border border-slate-800 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-heading font-bold text-amber-300 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-amber-400" /> ตัวอย่างก่อนบันทึก
            </span>
            <span className="text-[10px] text-slate-400 font-mono">
              {selectedStyleKey.toUpperCase()} • {currentItem.color} • {currentItem.weight}px
            </span>
          </div>

          <div className={`${workspace.motionStage} relative flex h-24 w-full items-center justify-center overflow-hidden rounded-xl border`}>
            <div className="absolute inset-0 opacity-15 bg-[radial-gradient(#94a3b8_1px,transparent_1px)] [background-size:12px_12px]" />

            <RouteMotionPreview style={currentItem} layer={selectedStyleKey} />

            <div className="absolute z-[500] bottom-2 right-3 bg-slate-950/80 px-2 py-0.5 rounded text-[10px] text-slate-300 font-mono border border-slate-800">
              เอฟเฟกต์: {currentItem.animation} • ลวดลาย: {currentItem.pattern}
            </div>
          </div>
          {previewEffect !== "none" && speed > 0 && (
            <p className="text-xs text-[color:var(--text-secondary)]">
              <span className="hidden motion-reduce:inline">หยุดการเคลื่อนไหวตามการตั้งค่าลดการเคลื่อนไหวของอุปกรณ์</span>
              {ribbon && <span className="motion-reduce:hidden">แถบน้ำท่วมสว่าง–จางเป็นจังหวะอยู่กับที่ ไม่เลื่อนไปตามแนวถนน</span>}
            </p>
          )}
        </div>
      )}

      {/* Preset Style Themes Bar */}
      <div className="bg-slate-950 p-3.5 rounded-2xl border border-slate-800 space-y-2">
        <h3 className="text-sm font-bold text-white">
          ชุดสไตล์สำเร็จรูป
        </h3>
        <p className="text-xs text-slate-400">ใช้เป็นจุดเริ่มต้นของทุกชั้น แล้วปรับต่อได้ก่อนกดบันทึก</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          {LINE_STYLE_PRESET_THEMES.map((theme) => (
            <button
              key={theme.id}
              type="button"
              onClick={() => handleApplyPresetTheme(theme)}
              className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 hover:border-amber-400 text-left transition flex flex-col justify-between group"
            >
              <div>
                <strong className="text-xs text-white group-hover:text-amber-300 transition block">
                  {theme.name}
                </strong>
                <p className="text-[10px] text-slate-400 mt-1 line-clamp-2">
                  {theme.description}
                </p>
              </div>
              <div className="flex gap-1.5 mt-2">
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: theme.styles.flood.color }} />
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: theme.styles.detour.color }} />
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: theme.styles.primary.color }} />
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: theme.styles.secondary.color }} />
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Style Controls Box */}
      {currentItem && (
        <div className="bg-slate-950 p-5 rounded-2xl border border-slate-800 space-y-5">
          <h3 className="text-sm font-bold text-white">รูปลักษณ์เส้นบนแผนที่</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            {/* Color Picker & Quick Palettes */}
            <div className="space-y-2">
              <label htmlFor="line-style-color-hex" className="text-xs text-slate-300 block font-heading font-medium">สีของเส้นทาง (Line Color)</label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  aria-label="เลือกสีของเส้นทาง"
                  value={currentItem.color}
                  onChange={(e) => handleUpdateCurrentStyle({ color: e.target.value })}
                  className="w-10 h-10 rounded-xl cursor-pointer bg-slate-900 border border-slate-700 p-0.5"
                />
                <input
                  id="line-style-color-hex"
                  type="text"
                  value={currentItem.color}
                  onChange={(e) => handleUpdateCurrentStyle({ color: e.target.value.toUpperCase() })}
                  className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white font-mono flex-1 uppercase"
                />
              </div>

              {/* Quick Palette Chips */}
              <div className="flex flex-wrap gap-1.5 pt-1" role="group" aria-label="ชุดสีแนะนำสำหรับเส้นทาง">
                {[
                  "#D32F2F", "#EF4444", "#B91C1C",
                  "#FBC02D", "#F59E0B", "#EAB308",
                  "#1B5E20", "#10B981", "#059669",
                  "#0284C7", "#0EA5E9", "#3B82F6",
                  "#8B5CF6", "#EC4899", "#FFFFFF"
                ].map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={`เลือกสี ${c}`}
                    title={`เลือกสี ${c}`}
                    onClick={() => handleUpdateCurrentStyle({ color: c })}
                    className="w-8 h-8 rounded-lg border border-slate-700 transition hover:scale-110"
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </div>

            {/* Line Weight & Opacity */}
            <div className="space-y-4">
              <div>
                <div className="flex justify-between text-xs text-slate-300 mb-1">
                  <label htmlFor="line-style-weight-range">ความหนาเส้น (Line Weight):</label>
                  <span className="font-mono text-amber-400 font-bold">{currentItem.weight} px</span>
                </div>
                <input
                  id="line-style-weight-range"
                  type="range"
                  min="0.1"
                  max="16"
                  step="0.1"
                  value={currentItem.weight}
                  onChange={(e) => handleUpdateCurrentStyle({ weight: Number(e.target.value) })}
                  className="w-full accent-amber-500 cursor-pointer"
                />
                <input
                  type="number"
                  aria-label="ความหนาเส้นเป็นพิกเซล"
                  min="0.1"
                  max="16"
                  step="0.1"
                  value={currentItem.weight}
                  onChange={(e) => handleUpdateCurrentStyle({ weight: Math.min(16, Math.max(0.1, Number(e.target.value) || 0.1)) })}
                  className="mt-2 w-28 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-white font-mono"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs text-slate-300 mb-1">
                  <label htmlFor="line-style-opacity-range">ความทึบแสง (Opacity):</label>
                  <span className="font-mono text-amber-400 font-bold">{Math.round((currentItem.opacity ?? 0.9) * 100)}%</span>
                </div>
                <input
                  id="line-style-opacity-range"
                  type="range"
                  min="0.2"
                  max="1"
                  step="0.05"
                  value={currentItem.opacity ?? 0.9}
                  onChange={(e) => handleUpdateCurrentStyle({ opacity: Number(e.target.value) })}
                  className="w-full accent-amber-500 cursor-pointer"
                />
              </div>
            </div>
          </div>

          <h3 className="border-t border-surface pt-3 text-sm font-bold text-white">ลวดลายและการเคลื่อนไหว</h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="line-style-pattern-select" className="text-xs text-slate-300 block mb-1.5 font-heading font-medium">ลวดลายเส้น (Line Pattern)</label>
              <SearchableSelect searchLabel="รูปแบบเส้น"
                id="line-style-pattern-select"
                value={currentItem.pattern}
                onChange={(e: any) => handleUpdateCurrentStyle({ pattern: e.target.value })}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
              >
                <option value="solid">เส้นทึบมาตรฐาน (Solid)</option>
                <option value="dash">เส้นประ (Dashed Line)</option>
                <option value="dot">เส้นจุดไข่ปลา (Dotted Line)</option>
                <option value="long-dash-dot">เส้นประยาวสลับจุด (Long Dash Dot)</option>
              </SearchableSelect>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={routeMotionEffect(currentItem) !== "none"}
                  onChange={(e) => handleUpdateCurrentStyle(routeMotionToggle(currentItem, selectedStyleKey, e.target.checked))}
                />
                เปิดแอนิเมชันชั้นนี้
            </label>
            <div>
              <label htmlFor="line-style-animation-select" className="text-xs text-slate-300 block mb-1.5 font-heading font-medium">อนิเมชันลูกเล่น (Animation Effect)</label>
              <SearchableSelect searchLabel="แอนิเมชันเส้น"
                id="line-style-animation-select"
                value={currentItem.animation}
                onChange={(e) => {
                  const animation = e.target.value as MapLineStyleItem["animation"];
                  handleUpdateCurrentStyle({ animation, animationEnabled: animation !== "none" });
                }}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
              >
                <option value="none">ไม่มีอนิเมชัน (Static)</option>
                <option value="chaser">{incidentLayer === "flood" ? "แถบสถานะน้ำท่วม (ค่าเดิม: ไฟวิ่ง)" : "แสงไล่ตามทาง (Light Chaser)"}</option>
                <option value="pulse">กระพริบเตือนชีพจร (Pulsing)</option>
                <option value="blink">กระพริบฉุกเฉิน (Warning Blink)</option>
                <option value="arrows">{incidentLayer === "flood" ? "แถบสถานะน้ำท่วม (ค่าเดิม: ลูกศร)" : "ลูกศรคงที่ + แสงไล่ตามทาง"}</option>
                {(incidentLayer || currentItem.animation === "wave") && <option value="wave">แบบ B: แถบสถานะสว่างขึ้นเป็นจังหวะ</option>}
                {(incidentLayer || currentItem.animation === "flow") && <option value="flow">แบบ B: ลูกศรคงที่ + แสงสลับจังหวะ</option>}
                {(incidentLayer === "flood" || currentItem.animation === "extent") &&
                  <option value="extent">แบบ C: แถบขอบเขตน้ำท่วมและหมุดหัว–ท้าย</option>}
                {(incidentLayer === "flood" || currentItem.animation === "spotlight") &&
                  <option value="spotlight">แบบ A: จุดเน้นสว่างขึ้นเป็นจังหวะ</option>}
                {(incidentLayer === "detour" || currentItem.animation === "chevrons") &&
                  <option value="chevrons">แบบ A: ลูกศรเล็กเคลื่อนตามทาง</option>}
              </SearchableSelect>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label htmlFor="line-style-speed-range" className="text-xs text-slate-300 font-heading font-medium">ความเร็วการเคลื่อนไหว</label>
                <output htmlFor="line-style-speed-range" className="text-xs text-amber-300 font-mono tabular-nums">{speed}%</output>
              </div>
              <input
                type="range" id="line-style-speed-range" min={0} max={100} step={1} value={speed}
                aria-valuetext={speed === 0 ? "0% หยุดการเคลื่อนไหว" : `${speed}%`}
                aria-describedby="line-style-speed-hint"
                onChange={(e) => handleUpdateCurrentStyle({ animationSpeed: e.currentTarget.valueAsNumber })}
                className="min-h-8 w-full accent-amber-400"
              />
              <p id="line-style-speed-hint" className="text-[11px] text-slate-400">0% คงสไตล์เส้นไว้โดยไม่เคลื่อนไหว · 100% เร็วที่สุด
                {!incidentLayer && <> · บนแผนที่แสดงเอฟเฟกต์เฉพาะบางช่วงที่มองเห็น ตั้งแต่ระดับซูม {HIGHWAY_MOTION_MIN_ZOOM} ขึ้นไป</>}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 border-t border-slate-800 pt-4 sm:grid-cols-3">
            <label className="flex min-h-11 items-center gap-2 text-xs text-slate-200">
              <input
                type="checkbox"
                checked={Boolean(currentItem.borderActive)}
                onChange={(e) => handleUpdateCurrentStyle({ borderActive: e.target.checked })}
                className="h-4 w-4 accent-amber-500"
              />
              เปิดเส้นขอบ (Stroke/Casing)
            </label>
            <div>
              <label htmlFor="line-style-border-color" className="mb-1 block text-xs text-slate-300">สีเส้นขอบ</label>
              <input
                id="line-style-border-color"
                type="color"
                value={currentItem.borderColor || "#ffffff"}
                disabled={!currentItem.borderActive}
                onChange={(e) => handleUpdateCurrentStyle({ borderColor: e.target.value })}
                className="h-10 w-full rounded-lg border border-slate-700 bg-slate-900 disabled:opacity-40"
              />
            </div>
            <div>
              <label htmlFor="line-style-border-width-range" className="mb-1 block text-xs text-slate-300">ความหนาเส้นขอบ (px)</label>
              <div className="flex items-center gap-2">
                <input
                  id="line-style-border-width-range"
                  type="range"
                  min="0.1"
                  max="8"
                  step="0.1"
                  value={currentItem.borderWidth || 0.1}
                  disabled={!currentItem.borderActive}
                  onChange={(e) => handleUpdateCurrentStyle({ borderWidth: Number(e.target.value) })}
                  className="min-w-0 flex-1 accent-amber-500 disabled:opacity-40"
                />
                <input
                  type="number"
                  aria-label="ความหนาเส้นขอบเป็นพิกเซล"
                  min="0.1"
                  max="8"
                  step="0.1"
                  value={currentItem.borderWidth || 0.1}
                  disabled={!currentItem.borderActive}
                  onChange={(e) => handleUpdateCurrentStyle({ borderWidth: Math.min(8, Math.max(0.1, Number(e.target.value) || 0.1)) })}
                  className="w-20 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-white disabled:opacity-40"
                />
              </div>
            </div>
          </div>

          {/* Directional Arrow System Controls (Items 2 & 4) */}
          <div className="border-t border-slate-800 pt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex min-h-10 items-center gap-2 text-xs font-heading font-bold text-amber-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={currentItem.showArrows ?? (selectedStyleKey !== "flood")}
                  onChange={(e) => handleUpdateCurrentStyle({ showArrows: e.target.checked })}
                  className="h-4 w-4 accent-amber-500 rounded"
                />
                เปิดแสดงลูกศรบอกทิศทางการจราจรบนแผนที่ (Directional Arrows)
              </label>
              <span className="text-[11px] text-slate-400">
                ซ่อนอัตโนมัติเมื่อซูมออกไกลเพื่อป้องกันเส้นทึบและรักษาความเร็วแผนที่
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label htmlFor="line-style-arrow-color-hex" className="mb-1 block text-xs text-slate-300">สีลูกศรบอกทิศทาง</label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    aria-label="เลือกสีลูกศรบอกทิศทาง"
                    value={currentItem.arrowColor || (selectedStyleKey === "detour" ? "#0f172a" : "#ffffff")}
                    disabled={!(currentItem.showArrows ?? (selectedStyleKey !== "flood"))}
                    onChange={(e) => handleUpdateCurrentStyle({ arrowColor: e.target.value })}
                    className="h-10 w-12 rounded-lg border border-slate-700 bg-slate-900 p-0.5 disabled:opacity-40"
                  />
                  <input
                    id="line-style-arrow-color-hex"
                    type="text"
                    value={currentItem.arrowColor || (selectedStyleKey === "detour" ? "#0f172a" : "#ffffff")}
                    disabled={!(currentItem.showArrows ?? (selectedStyleKey !== "flood"))}
                    onChange={(e) => handleUpdateCurrentStyle({ arrowColor: e.target.value })}
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-white disabled:opacity-40"
                  />
                </div>
              </div>

              <div>
                <div className="flex justify-between text-xs text-slate-300 mb-1">
                  <label htmlFor="line-style-arrow-size">ขนาดหัวลูกศร (Size):</label>
                  <span className="font-mono text-amber-400 font-bold">{currentItem.arrowSize || 12} px</span>
                </div>
                <input
                  id="line-style-arrow-size"
                  type="range"
                  min="8"
                  max="22"
                  step="1"
                  value={currentItem.arrowSize || 12}
                  disabled={!(currentItem.showArrows ?? (selectedStyleKey !== "flood"))}
                  onChange={(e) => handleUpdateCurrentStyle({ arrowSize: Number(e.target.value) })}
                  className="w-full accent-amber-500 cursor-pointer disabled:opacity-40"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs text-slate-300 mb-1">
                  <label htmlFor="line-style-arrow-spacing">ระยะห่างลูกศร (Spacing):</label>
                  <span className="font-mono text-amber-400 font-bold">{currentItem.arrowSpacingPx || 140} px</span>
                </div>
                <input
                  id="line-style-arrow-spacing"
                  type="range"
                  min="70"
                  max="300"
                  step="10"
                  value={currentItem.arrowSpacingPx || 140}
                  disabled={!(currentItem.showArrows ?? (selectedStyleKey !== "flood"))}
                  onChange={(e) => handleUpdateCurrentStyle({ arrowSpacingPx: Number(e.target.value) })}
                  className="w-full accent-amber-500 cursor-pointer disabled:opacity-40"
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

