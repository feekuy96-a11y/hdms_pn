"use client";
import { RouteImportControl } from "./RouteImportControl";

import React from "react";
import workspace from "../AdminWorkspace.module.css";
import { ClipboardList, FileText, MapPinned, Navigation, Save } from "lucide-react";
import { ActionButton } from "@/components/admin/ui";
import { HighwayIdentificationSection } from "@/components/admin/tabs/HighwayIdentificationSection";
import { RouteGeometryEditorSection } from "@/components/admin/tabs/RouteGeometryEditorSection";
import { AggregateDividedDetourDraft } from "./AggregateDividedDetourDraft";
import { SplitOwnerSignIn, useSplitOwnerSignIn } from "./SplitOwnerSignIn";
import { splitOwnerAuthConfigured } from "@/lib/split-owner-auth";
import { privateAggregateAvailable, type DraftRecord } from "@/lib/aggregate-detour-draft-api";
import type { EventSegmentRecord, FloodEventVersionRecord } from "@/db/default-data";
import { DividedDetourLocalEditor, previewEnabled } from "./DividedDetourLocalEditor";
import { DetourAdviceSection } from "@/components/admin/tabs/DetourAdviceSection";
import { AdminOfflineFormNotice } from "./AdminOfflineFormNotice";
import { FloodSaveError, type FloodSaveValidation } from "./flood-save-validation";
import { FloodSituationSection } from "@/components/admin/tabs/FloodSituationSection";

// ============================================================================
// 1. Header & Mode Switcher (เส้นน้ำท่วม vs ทางเลี่ยง)
// ============================================================================
export interface MapTabHeaderProps {
  routeMode: "FLOOD" | "DETOUR";
  onSelectRouteMode: (mode: "FLOOD" | "DETOUR") => void;
}

export function MapTabHeader({ routeMode, onSelectRouteMode }: MapTabHeaderProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5">
      <div>
        <h2 className={`${workspace.formHeadingTitle} flex items-center gap-2 font-heading font-black leading-snug tracking-normal text-white`}>
          <MapPinned className={`${workspace.formHeadingIcon} shrink-0 text-amber-400`} aria-hidden="true" /> {routeMode === "FLOOD" ? "รายงานสถานการณ์น้ำท่วม" : "วาดและบันทึกทางเลี่ยง"}
        </h2>
        <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
          เลือกประเภทงาน ใช้แผนที่ GIS กำหนดแนวเส้น แล้วบันทึกในแบบฟอร์มนี้
        </p>
      </div>
      {/* Switcher: Flood vs Detour */}
      <div role="group" aria-label="ประเภทงานภาคสนาม"
        className="grid w-full grid-cols-2 rounded-xl border border-surface bg-surface-canvas p-1 sm:flex sm:w-auto">
        <button
          type="button"
          onClick={() => onSelectRouteMode("FLOOD")}
          aria-pressed={routeMode === "FLOOD"}
          className={`min-h-11 px-[0.9em] py-[0.45em] rounded-lg text-xs font-heading font-bold tracking-normal transition cursor-pointer ${
            routeMode === "FLOOD" ? "bg-red-600 text-white shadow-sm" : "text-slate-400 hover:text-white"
          }`}
        >
          เส้นน้ำท่วม
        </button>
        <button
          type="button"
          onClick={() => onSelectRouteMode("DETOUR")}
          aria-pressed={routeMode === "DETOUR"}
          className={`min-h-11 px-[0.9em] py-[0.45em] rounded-lg text-xs font-heading font-bold tracking-normal transition cursor-pointer ${
            routeMode === "DETOUR" ? "bg-amber-500 text-slate-950 shadow-sm" : "text-slate-400 hover:text-white"
          }`}
        >
          ทางเลี่ยง
        </button>
      </div>
    </div>
  );
}

// ============================================================================
// 2. Draft Auto-Save Recovery Banner
// ============================================================================
export interface DraftRecoveryBannerProps {
  recoverableDraft: {
    routeMode: "FLOOD" | "DETOUR";
    savedAt: number | string;
  } | null;
  routeEditId: string;
  onRestore: () => void;
  onClear: () => void;
}

export function DraftRecoveryBanner({
  recoverableDraft,
  routeEditId,
  onRestore,
  onClear,
}: DraftRecoveryBannerProps) {
  if (!recoverableDraft || routeEditId) return null;

  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-[0.65em] rounded-xl border border-amber-500/50 bg-amber-950/35 px-[1rem] py-[0.75rem]"
    >
      <p className="max-w-[65ch] text-[0.8125rem] text-amber-200">
        <strong className="font-heading text-amber-300">พบร่างข้อมูลในแท็บนี้</strong>{" "}
        ({recoverableDraft.routeMode === "FLOOD" ? "เส้นน้ำท่วม" : "ทางเลี่ยง"} · แก้ไขล่าสุด{" "}
        {new Date(recoverableDraft.savedAt).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" })} น.)
      </p>
      <div className="flex flex-wrap items-center gap-[0.5em]">
        <button
          type="button"
          onClick={onRestore}
          className="min-h-[2.5rem] rounded-lg bg-amber-500 px-[0.9em] py-[0.45em] text-[0.75rem] font-heading font-bold tracking-normal text-slate-950 hover:bg-amber-400 transition cursor-pointer"
        >
          กู้คืนร่างที่ค้างไว้
        </button>
        <button
          type="button"
          onClick={onClear}
          className="min-h-[2.5rem] rounded-lg border border-surface bg-surface-card px-[0.9em] py-[0.45em] text-[0.75rem] font-heading font-bold tracking-normal text-slate-300 hover:text-white transition cursor-pointer"
        >
          ลบร่าง
        </button>
      </div>
    </div>
  );
}

// ============================================================================
// 3. File Import & Save As Draft Options
// ============================================================================
function DraftPublicationChoice({
  saveAsDraft, onSaveAsDraftChange,
}: {
  saveAsDraft: boolean;
  onSaveAsDraftChange: (checked: boolean) => void;
}) {
  return (
    <div className="rounded-2xl border border-surface bg-surface-panel px-4 py-3">
      <h3 className="text-sm font-bold text-white">บันทึกและเผยแพร่</h3>
      <p className="mt-1 text-xs text-slate-400">ถ้าข้อมูลยังไม่พร้อมให้ประชาชนเห็น ให้เลือกบันทึกเป็นฉบับร่าง</p>
      <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-surface bg-surface-card px-3 py-2 text-xs font-semibold text-slate-200">
        <input type="checkbox" checked={saveAsDraft}
          onChange={(event) => onSaveAsDraftChange(event.target.checked)}
          className="h-4 w-4 shrink-0 cursor-pointer accent-amber-500" />
        <span>บันทึกเป็นฉบับร่าง (ยังไม่แสดงบนแผนที่ประชาชน)</span>
      </label>
    </div>
  );
}
// ============================================================================
// 4. Submit & Cancel Sticky Action Bar
// ============================================================================
export interface MapSubmitActionBarProps {
  saveAsDraft: boolean;
  isSubmitting: boolean;
  linkedDetourPending?: boolean;
  dualFloodSaveState?: "idle" | "retry-right" | "verify";
  onSubmit: () => void;
  offline: boolean;
  heldOffline: boolean;
  routeEditId: string;
  routeMode: "FLOOD" | "DETOUR";
  onCancelEdit?: () => void;
  onClearForm: () => void;
  onFooterHeight: (height: number) => void;
}

export function MapSubmitActionBar({
  saveAsDraft,
  isSubmitting,
  linkedDetourPending,
  dualFloodSaveState,
  onSubmit,
  offline,
  heldOffline,
  routeEditId,
  routeMode,
  onCancelEdit,
  onClearForm,
  onFooterHeight,
}: MapSubmitActionBarProps) {
  const footerRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const footer = footerRef.current;
    if (!footer) return;
    const measure = () => onFooterHeight(Math.ceil(footer.getBoundingClientRect().height));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(footer);
    return () => observer.disconnect();
  }, [onFooterHeight]);
  return (
    <div ref={footerRef} aria-label="การบันทึกแบบฟอร์ม" role="region"
      className={`${workspace.actionBar} fixed inset-x-0 bottom-0 z-[510] space-y-2 border-t border-surface bg-surface-floating px-2.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 lg:sticky lg:inset-x-auto lg:bottom-0 lg:z-10`}>
      <AdminOfflineFormNotice offline={offline} held={heldOffline} />
      {saveAsDraft && (
          <span className="col-span-full inline-flex w-fit max-w-full items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-950/50 px-2.5 py-1 text-xs font-bold leading-snug text-amber-200 sm:py-1.5">
            <FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            โหมดฉบับร่าง (ยังไม่แสดงประชาชน)
          </span>
        )}
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={isSubmitting || (!offline && dualFloodSaveState === "verify")}
          onClick={onSubmit}
          className={`min-w-0 flex-1 min-h-11 font-heading font-black tracking-normal py-2 px-2.5 rounded-xl text-xs sm:px-4 sm:text-sm shadow-xl flex items-center justify-center gap-2 disabled:opacity-50 transition cursor-pointer ${
            saveAsDraft
              ? "bg-surface-card hover:bg-slate-800 text-amber-200 border border-amber-500/50"
              : workspace.primary
          }`}
        >
          <Save className="w-4 h-4 shrink-0" />
          <span>
            {offline ? "เก็บไว้ในฟอร์มนี้ (ยังไม่ส่ง)"
              : dualFloodSaveState === "verify" ? "ตรวจผลบันทึกในทะเบียนเหตุการณ์ก่อน"
              : dualFloodSaveState === "retry-right" ? "ลองบันทึกฝั่งขวาอีกครั้ง"
              : routeMode === "DETOUR" && !routeEditId && linkedDetourPending
              ? "ลองผูกเหตุการณ์อีกครั้ง"
              : saveAsDraft
                ? routeMode === "DETOUR" ? "บันทึกร่างทางเลี่ยง" : "บันทึกร่างเหตุการณ์"
                : routeEditId
                  ? routeMode === "DETOUR" ? "บันทึกการแก้ไขทางเลี่ยง" : "บันทึกการแก้ไขเหตุการณ์"
                  : routeMode === "DETOUR" ? "บันทึกทางเลี่ยงเข้าสู่ระบบสารสนเทศ" : "บันทึกเหตุการณ์"}
          </span>
        </button>
        <ActionButton variant="danger" onClick={onClearForm} title="ล้างเฉพาะแบบฟอร์มนี้ ไม่ลบข้อมูลที่บันทึกแล้ว">
          ล้างข้อมูลทั้งหมด
        </ActionButton>
      {routeEditId && onCancelEdit && (
        <button
          type="button"
          onClick={onCancelEdit}
          disabled={isSubmitting}
          className="min-h-11 basis-full border border-surface sm:basis-auto bg-surface-card hover:bg-slate-800 text-slate-200 px-3 py-2.5 sm:px-4 rounded-xl text-xs font-heading font-semibold tracking-normal transition cursor-pointer"
        >
          ยกเลิก
        </button>
      )}
      </div>
    </div>
  );
}

// ============================================================================
// 5. Main Form Section Container Wrapper
// ============================================================================
export interface MapFormSectionsProps {
  routeMode: "FLOOD" | "DETOUR";
  aggregateEventSegments?: EventSegmentRecord[];
  aggregateFloodEvents?: FloodEventVersionRecord[];
  floodValidation?: FloodSaveValidation | null;
  highwayProps: Omit<React.ComponentProps<typeof HighwayIdentificationSection>, "routeMode">;
  geometryProps: Omit<React.ComponentProps<typeof RouteGeometryEditorSection>, "routeMode">;
  detourProps: React.ComponentProps<typeof DetourAdviceSection>;
  floodProps: React.ComponentProps<typeof FloodSituationSection>;
  submitBarProps: Omit<MapSubmitActionBarProps, "routeMode" | "onClearForm" | "onFooterHeight">;
  onImportFile: React.ChangeEventHandler<HTMLInputElement>;
  onSaveAsDraftChange: (checked: boolean) => void;
  onClearForm: () => void;
  onProtectSplitExit: (protect: boolean) => void;
}

const noPreviewOnServer = () => false;
const readDividedPreviewRequest = () => {
  const request = new URLSearchParams(window.location.search).getAll("preview");
  return request.length === 1 && request[0] === "divided-detour";
};
const subscribeDividedPreviewRequest = (notify: () => void) => {
  window.addEventListener("popstate", notify);
  return () => window.removeEventListener("popstate", notify);
};

function setDividedPreviewRequest(enabled: boolean) {
  const url = new URL(window.location.href);
  if (enabled) url.searchParams.set("preview", "divided-detour");
  else url.searchParams.delete("preview");
  window.history.replaceState(window.history.state, "", url);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

export function MapFormSections({
  routeMode, floodValidation, aggregateEventSegments, aggregateFloodEvents,
  highwayProps,
  geometryProps,
  detourProps,
  floodProps,
  submitBarProps,
  onImportFile,
  onSaveAsDraftChange,
  onClearForm, onProtectSplitExit,
}: MapFormSectionsProps) {
  const previewRequested = React.useSyncExternalStore(subscribeDividedPreviewRequest, readDividedPreviewRequest, noPreviewOnServer);
  const previewConfigured = process.env.NEXT_PUBLIC_HDMS_DIVIDED_DETOUR_DRAFT !== "0";
  const aggregateAvailable = React.useSyncExternalStore(subscribeDividedPreviewRequest, privateAggregateAvailable, noPreviewOnServer);
  const newDetour = routeMode === "DETOUR" && !submitBarProps.routeEditId;
  const ownerAvailable = !aggregateAvailable && splitOwnerAuthConfigured() && newDetour;
  const ownerSelected = ownerAvailable && geometryProps.effectiveCarriageway === "DIVIDED";
  const owner = useSplitOwnerSignIn(ownerSelected);
  const ownerReady = ownerSelected && owner.status === "ready";
  const aggregateVisible = (aggregateAvailable && newDetour) || ownerReady;
  const previewAvailable = !aggregateVisible && !ownerSelected && previewRequested && previewConfigured;
  const mayOfferPreview = !aggregateVisible && !ownerSelected && previewConfigured && !previewRequested &&
    previewEnabled("1", routeMode, geometryProps.effectiveCarriageway, submitBarProps.routeEditId);
  const dividedLocalPreview = previewEnabled(previewAvailable ? "1" : undefined, routeMode,
    geometryProps.effectiveCarriageway, submitBarProps.routeEditId);
  const [aggregateRecord, setAggregateRecord] = React.useState<DraftRecord | null>(null);
  const [editingSplit, setEditingSplit] = React.useState(false);
  const [splitSaveGuard, setSplitSaveGuard] = React.useState(false);
  const [splitModeNotice, setSplitModeNotice] = React.useState("");
  // A denied/expired split session must not fall through to the legacy submit bar.
  const aggregateSelected = ownerSelected || (aggregateVisible && (geometryProps.effectiveCarriageway === "DIVIDED" || Boolean(aggregateRecord)));
  React.useEffect(() => {
    if (!ownerAvailable || ownerReady) return;
    setAggregateRecord(null);
    setEditingSplit(false);
    setSplitSaveGuard(false);
  }, [ownerAvailable, ownerReady]);
  const protectSplitExit = aggregateSelected && Boolean(editingSplit || splitSaveGuard || aggregateRecord);
  React.useEffect(() => {
    onProtectSplitExit(protectSplitExit);
    return () => onProtectSplitExit(false);
  }, [onProtectSplitExit, protectSplitExit]);
  const changeDetourShape = (value: "" | "SHARED" | "DIVIDED") => {
    if (aggregateSelected && value !== "DIVIDED" && (editingSplit || splitSaveGuard || aggregateRecord)) {
      setSplitModeNotice("ปิดแผงทิศที่กำลังแก้หรือปิดร่างที่บันทึกก่อนเปลี่ยนรูปแบบ");
      return;
    }
    setSplitModeNotice("");
    geometryProps.onCarriagewayChange(value, aggregateVisible || ownerAvailable);
  };
  const newReference = highwayProps.detourRefId;
  const canonicalMatches = new Set(aggregateEventSegments?.filter(segment => segment.flood_id === newReference).map(segment => segment.event_id));
  if (aggregateFloodEvents?.some(event => event.id === newReference)) canonicalMatches.add(newReference);
  const canonicalEventId = canonicalMatches.size === 1 ? [...canonicalMatches][0] : undefined;
  const restoreShared = (record: DraftRecord) => {
    const event = record.shared.eventId;
    const segment = aggregateEventSegments?.find(item => item.event_id === event &&
      highwayProps.floodRoutes.some(route => route.id === item.flood_id));
    highwayProps.setDetourName(record.shared.name);
    highwayProps.setDetourRefId(segment?.flood_id ?? event ?? "");
    highwayProps.setDetourDirectionMode(record.shared.mode);
    if (geometryProps.effectiveCarriageway !== "DIVIDED") geometryProps.onCarriagewayChange("DIVIDED", true);
  };
  const sectionId = React.useId();
  const [footerHeight, setFooterHeight] = React.useState(96);
  const sections = [
    { key: "route", text: "ตำแหน่ง", label: "สายทางและหลักกิโลเมตร", icon: MapPinned },
    { key: "geometry", text: "แนวเส้น", label: "แนวเส้นและพิกัด", icon: Navigation },
    { key: "details", text: routeMode === "FLOOD" ? "สถานการณ์" : "คำแนะนำ", label: routeMode === "FLOOD" ? "ข้อมูลสถานการณ์น้ำท่วม" : "คำแนะนำเส้นทางเลี่ยง", icon: ClipboardList },
    { key: "publish", text: "บันทึก", label: "เลือกวิธีบันทึกและเผยแพร่", icon: Save },
  ] as const;
  const getId = (key: string) => `${sectionId}-${key}`;
  const focusSection = (key: string) => {
    const target = document.getElementById(getId(key));
    if (!target) return;
    target.focus({ preventScroll: true });
    const offset = Number.parseFloat(getComputedStyle(target).scrollMarginTop) || 0;
    // Desktop scrolls the form pane; mobile can scroll a wider workspace or the page.
    // Never move the overflow-hidden shell that also contains the map.
    let pane = target.parentElement;
    while (pane && pane !== document.body && pane !== document.documentElement) {
      if (/^(auto|scroll|overlay)$/.test(getComputedStyle(pane).overflowY) &&
          pane.scrollHeight > pane.clientHeight + 1) {
        pane.scrollTo({ top: pane.scrollTop + target.getBoundingClientRect().top -
          pane.getBoundingClientRect().top - pane.clientTop - offset, behavior: "instant" });
        return;
      }
      pane = pane.parentElement;
    }
    window.scrollTo({ top: window.scrollY + target.getBoundingClientRect().top - offset, behavior: "instant" });
  };

  return (
    <div className="min-w-0 space-y-4 pb-[calc(var(--route-footer-height)+1rem)] sm:space-y-5 lg:pb-0"
      style={{ "--route-footer-height": `${footerHeight}px` } as React.CSSProperties}>
      {previewAvailable && (
        <aside aria-label="พรีวิวร่างทางเลี่ยง" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/70 bg-surface-panel p-3 text-sm text-slate-100">
          <div className="min-w-0">
            <p className="font-bold">พรีวิวทางเลี่ยงแยกฝั่ง</p>
            <p className="text-xs">เลือกทางเลี่ยงใหม่ แล้วเลือกแยกซ้ายทาง–ขวาทาง ใช้ข้อมูลทดสอบเท่านั้น ร่างและรูปไม่ได้ส่งขึ้นระบบ</p>
          </div>
          <button type="button" className="min-h-11 rounded-lg border border-surface px-3 text-xs font-bold" onClick={() => { setDividedPreviewRequest(false); }}>ออกจากพรีวิว</button>
        </aside>
      )}
      <nav aria-label="ข้ามไปยังส่วนของแบบฟอร์ม"
        className={`${workspace.sectionJumps} rounded-xl border border-surface bg-surface-panel`}>
        <p className="mb-1 px-1 text-[11px] font-semibold text-slate-400">หัวข้องานในแบบฟอร์ม</p>
        <div className={`grid gap-1 ${(dividedLocalPreview || aggregateSelected) ? "grid-cols-2" : "grid-cols-4"}`}>
          {sections.filter(({ key }) => (!dividedLocalPreview && !aggregateSelected) || key === "route" || key === "geometry").map(({ key, text, label, icon: Icon }) => (
            <button key={key} type="button" aria-label={label} aria-controls={getId(key)}
              onClick={() => focusSection(key)}
              className="flex min-h-11 min-w-0 flex-col items-center justify-center gap-0.5 rounded-lg bg-surface-card px-1 py-1.5 text-center text-[11px] font-heading font-bold leading-tight text-slate-100 hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400 sm:flex-row sm:gap-1.5 sm:text-xs">
              <Icon className="size-3.5 shrink-0 text-sky-300" aria-hidden="true" />
              <span className="min-w-0">{text}</span>
            </button>
          ))}
        </div>
      </nav>
      <section id={getId("route")} tabIndex={-1} aria-label={sections[0].label}
        className="min-w-0 scroll-mt-32 rounded-xl lg:scroll-mt-3 focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400">
        <HighwayIdentificationSection routeMode={routeMode} {...highwayProps} validation={floodValidation}
          setDetourName={value => {
            if (!splitSaveGuard) highwayProps.setDetourName(value);
          }}
          setDetourRefId={value => {
            if (!splitSaveGuard) highwayProps.setDetourRefId(value);
          }}
          onDetourCarriagewayChange={aggregateVisible || ownerAvailable ? changeDetourShape : highwayProps.onDetourCarriagewayChange}
          setDetourDirectionMode={value => {
            if (aggregateSelected && (editingSplit || splitSaveGuard)) {
              setSplitModeNotice("ปิดแผงทิศที่กำลังแก้ก่อนเปลี่ยนทิศทางเดินรถ");
              return;
            }
            setSplitModeNotice(""); highwayProps.setDetourDirectionMode(value);
          }}
          dividedPreviewEntry={mayOfferPreview && !aggregateSelected ? <div className="space-y-1 rounded-lg border border-surface bg-surface-card p-2.5">
            <button type="button" className="min-h-11 rounded-md border border-sky-400/70 px-3 text-sm font-bold"
              onClick={() => setDividedPreviewRequest(true)}>ทดลองแบบฟอร์มแยกฝั่ง</button>
            <p className="text-xs text-slate-300">เปิดในหน้านี้เพื่อดูแผงแยกทิศ ร่างในพรีวิวไม่บันทึกขึ้นระบบ</p>
          </div> : undefined} />
      </section>

      {splitModeNotice && aggregateSelected && <p role="status" className="text-sm text-amber-400">{splitModeNotice}</p>}
      <section id={getId("geometry")} tabIndex={-1} aria-label={sections[1].label}
        className="min-w-0 scroll-mt-32 rounded-xl lg:scroll-mt-3 focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400">
        <div className="space-y-2">
          {routeMode === "FLOOD" && (
            <div id="flood-geometry-validation-target" tabIndex={-1} role="group" aria-label="ตรวจแนวเส้นน้ำท่วม"
              aria-describedby={floodValidation?.target === "flood-geometry-validation-target" ? "flood-save-validation-message" : undefined}>
              <FloodSaveError validation={floodValidation} target="flood-geometry-validation-target" />
            </div>
          )}
          {ownerSelected && <SplitOwnerSignIn owner={owner} signOutDisabled={editingSplit || splitSaveGuard} />}
          {aggregateVisible && <AggregateDividedDetourDraft
            requestDraft={ownerReady ? owner.requester : undefined}
            shared={{ name: highwayProps.detourName, mode: highwayProps.detourDirectionMode, eventId: canonicalEventId }}
            referenceResolved={!newReference || Boolean(canonicalEventId)}
            selected={aggregateSelected} record={aggregateRecord}
            editing={editingSplit} onEditingChange={setEditingSplit} onSaveGuard={setSplitSaveGuard}
            hasUnsavedStandardGeometry={Boolean(newReference || geometryProps.draftCoordinates.length || geometryProps.draftReverseCoordinates.length)}
            onRecord={setAggregateRecord} onHydrate={restoreShared} map={geometryProps} />}
          {aggregateSelected && !aggregateRecord && <button type="button" className="min-h-11 rounded-md border border-surface px-3 text-sm"
            disabled={editingSplit || splitSaveGuard} onClick={() => changeDetourShape("SHARED")}>กลับไปฟอร์มเส้นเดียว</button>}
          {!aggregateSelected && (dividedLocalPreview
            ? <DividedDetourLocalEditor key={geometryProps.detourDirectionMode} map={geometryProps} />
            : <>
              <RouteGeometryEditorSection routeMode={routeMode} {...geometryProps} onCarriagewayChange={value => {
                geometryProps.onCarriagewayChange(value);
              }} />
              <RouteImportControl onImportFile={onImportFile} />
            </>)}
        </div>
      </section>

      {!dividedLocalPreview && !aggregateSelected && <section id={getId("details")} tabIndex={-1} aria-label={sections[2].label}
        className="min-w-0 scroll-mt-32 rounded-xl lg:scroll-mt-3 focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400">
        {routeMode === "DETOUR" ? <DetourAdviceSection {...detourProps} /> : <FloodSituationSection {...floodProps} validation={floodValidation} />}
      </section>}

      <section id={getId("publish")} tabIndex={-1} aria-label={sections[3].label}
        className="min-w-0 scroll-mt-32 rounded-xl lg:scroll-mt-3 focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400">
        {aggregateSelected ? <p role="status" className="rounded-lg border border-surface p-3 text-sm">บันทึกข้อมูลแยกตามทิศ ข้อมูลที่บันทึกจะไม่เผยแพร่หน้าประชาชน</p> : dividedLocalPreview ? <p role="status" className="rounded-lg border border-amber-400/70 p-3 text-sm text-slate-100">โหมดร่างแยกฝั่งนี้ไม่มีปุ่มบันทึกขึ้นระบบ</p>
          : <DraftPublicationChoice saveAsDraft={submitBarProps.saveAsDraft} onSaveAsDraftChange={onSaveAsDraftChange} />}
      </section>
      {!dividedLocalPreview && !aggregateSelected && <MapSubmitActionBar routeMode={routeMode} onClearForm={onClearForm} onFooterHeight={setFooterHeight} {...submitBarProps} />}
    </div>
  );
}
