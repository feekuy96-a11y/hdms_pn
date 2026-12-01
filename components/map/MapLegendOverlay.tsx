"use client";

import { SearchableSelect } from "@/components/ui/SearchableSelect";
import React from "react";
import { Layers, Plus, Minus, Building2, ChevronUp, LocateFixed, Info, X, PanelLeftOpen, PanelLeftClose, ArrowLeftRight, Check } from "lucide-react";
import { SystemDataPayload } from "@/db/default-data";
import { FLOOD_WAVE_PATH } from "@/lib/flood-map-symbol";
import { LAYER_CONFIG } from "@/lib/constants";
import { resolveVisibleArrowColor } from "@/lib/map-style-utils";
import type { AdministrativeBoundaryControls } from "./useAdministrativeBoundaries";
import legendHint from "./HighwayTypeHint.module.css";
import { MapStatusRow } from "./MapStatusRow";
import { isFloodLineVisibleOnCurrentMap } from "./longdo-map-popups";

export const MAP_BASE_LABELS = {
  longdo: "Longdo",
  road: "ถนน OSM",
  sat: "ดาวเทียม",
} as const;
export type MapBaseKey = keyof typeof MAP_BASE_LABELS;

export interface MapSidePaneControl {
  controlsId: string;
  openLabel: string;
  closeLabel: string;
  onToggle: () => void;
}

interface MapLegendOverlayProps {
  systemData: SystemDataPayload;
  mapStyles: any;
  mapReady: boolean;
  isLayerControlCollapsed: boolean;
  setIsLayerControlCollapsed: (collapsed: boolean) => void;
  administrativeBoundaries?: AdministrativeBoundaryControls;
  showFloodLayer: boolean;
  setShowFloodLayer: (show: boolean) => void;
  effectiveShowFloodLayer: boolean;
  detourDisplayMode: "GROUPED" | "DIRECTIONS";
  setDetourDisplayMode: (mode: "GROUPED" | "DIRECTIONS") => void;
  floodDisplayMode: "SEGMENTS" | "EVENTS";
  setFloodDisplayMode: (mode: "SEGMENTS" | "EVENTS") => void;
  showDetourLayer: boolean;
  setShowDetourLayer: (show: boolean) => void;
  effectiveShowDetourLayer: boolean;
  showMainHwy: boolean;
  setShowMainHwy: (show: boolean) => void;
  showSecHwy: boolean;
  setShowSecHwy: (show: boolean) => void;
  showSecondaryAtCurrentZoom: boolean;
  forceShowAllHighways: boolean;
  setForceShowAllHighways: (force: boolean) => void;
  showOffices: boolean;
  setShowOffices: (show: boolean) => void;
  showHighwayShields: boolean;
  setShowHighwayShields: (show: boolean) => void;
  legendRouteList: "MAIN_HIGHWAY" | "SECOND_HIGHWAY" | null;
  setLegendRouteList: (list: "MAIN_HIGHWAY" | "SECOND_HIGHWAY" | null) => void;
  legendRoutes: (type: "MAIN_HIGHWAY" | "SECOND_HIGHWAY") => { code: string; name: string }[];
  activeBaseMap: MapBaseKey;
  pendingBaseMap?: MapBaseKey | null;
  baseMapStatus?: string | null;
  switchBaseMap: (key: MapBaseKey) => void;
  resetCamera: () => void;
  locateUser: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  isLocating: boolean;
  locationStatus: string | null;
  previewPointPhoto: { url: string; title: string } | null;
  setPreviewPointPhoto: (photo: { url: string; title: string } | null) => void;
  isMapPopupOpen?: boolean;
  publicMode?: boolean;
  publicStatusSummary?: React.ReactNode;
  isSidebarCollapsed?: boolean;
  sidePaneControl?: MapSidePaneControl;
  placeControl?: React.ReactNode;
}

export function MapLegendOverlay({
  systemData,
  mapStyles,
  mapReady,
  isLayerControlCollapsed,
  setIsLayerControlCollapsed,
  administrativeBoundaries,
  showFloodLayer,
  setShowFloodLayer,
  effectiveShowFloodLayer,
  detourDisplayMode,
  setDetourDisplayMode,
  floodDisplayMode,
  setFloodDisplayMode,
  showDetourLayer,
  setShowDetourLayer,
  effectiveShowDetourLayer,
  showMainHwy,
  setShowMainHwy,
  showSecHwy,
  setShowSecHwy,
  showSecondaryAtCurrentZoom,
  forceShowAllHighways,
  setForceShowAllHighways,
  showOffices,
  setShowOffices,
  showHighwayShields,
  setShowHighwayShields,
  legendRouteList,
  setLegendRouteList,
  legendRoutes,
  activeBaseMap,
  pendingBaseMap,
  baseMapStatus,
  switchBaseMap,
  resetCamera,
  locateUser,
  onZoomIn,
  onZoomOut,
  isLocating,
  locationStatus,
  previewPointPhoto,
  setPreviewPointPhoto,
  isMapPopupOpen = false,
  publicMode = true,
  publicStatusSummary,
  isSidebarCollapsed = false,
  sidePaneControl,
  placeControl,
}: MapLegendOverlayProps) {
  const layerPanelId = React.useId();
  const layersButton = React.useRef<HTMLButtonElement>(null);
  const layersPanel = React.useRef<HTMLDivElement>(null);
  const [pinnedRouteList, setPinnedRouteList] = React.useState<"MAIN_HIGHWAY" | "SECOND_HIGHWAY" | null>(null);
  type HighwayType = "MAIN_HIGHWAY" | "SECOND_HIGHWAY";
  type HighwayHint = `${"layers" | "guide"}:${HighwayType}`;
  const typeHintId = React.useId();
  const [pinnedTypeHint, setPinnedTypeHint] = React.useState<HighwayHint | null>(null);
  const [focusedTypeHint, setFocusedTypeHint] = React.useState<HighwayHint | null>(null);
  const [hoveredTypeHint, setHoveredTypeHint] = React.useState<HighwayHint | null>(null);
  const activeTypeHint = focusedTypeHint ?? hoveredTypeHint ?? pinnedTypeHint;
  const clearTypeHint = () => {
    setPinnedTypeHint(null);
    setFocusedTypeHint(null);
    setHoveredTypeHint(null);
  };
  React.useEffect(() => {
    if (!pinnedTypeHint) return;
    const dismiss = (event: PointerEvent) => {
      const trigger = event.target instanceof Element && event.target.closest("[data-highway-type-hint]");
      if (!trigger || !layersPanel.current?.contains(trigger)) {
        setPinnedTypeHint(null);
        setFocusedTypeHint(null);
        setHoveredTypeHint(null);
      }
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [pinnedTypeHint]);
  const mobileOverlayHiddenClass = isMapPopupOpen ? "max-sm:opacity-0 max-sm:pointer-events-none" : "";
  const mobileInteractiveClass = isMapPopupOpen ? "pointer-events-auto max-sm:pointer-events-none" : "pointer-events-auto";

  const closeLayerControl = () => {
    if (layersPanel.current?.contains(document.activeElement)) layersButton.current?.focus();
    layersPanel.current?.querySelectorAll("details[open]").forEach(details => details.removeAttribute("open"));
    layersPanel.current?.querySelector(".citizen-legend")?.scrollTo(0, 0);
    clearTypeHint();
    setPinnedRouteList(null);
    setLegendRouteList(null);
    setIsLayerControlCollapsed(true);
  };
  const highwayLayerItems = [
    {
      key: "MAIN_HIGHWAY" as const,
      label: "ทางหลวงสายหลัก",
      infoLabel: "ดูรายชื่อทางหลวงสายหลัก",
      color: mapStyles.primary?.color || LAYER_CONFIG.MAIN_HIGHWAY.color,
      checked: showMainHwy,
      onChange: setShowMainHwy,
      checkboxAccent: "accent-emerald-500",
      activeBtnClass: "border-emerald-400/70 bg-emerald-950/70 text-emerald-300",
      codeTextClass: "hdms-map-primary-code",
    },
    {
      key: "SECOND_HIGHWAY" as const,
      label: "ทางหลวงสายรอง",
      infoLabel: "ดูรายชื่อทางหลวงสายรอง",
      color: mapStyles.secondary?.color || LAYER_CONFIG.SECONDARY_HIGHWAY.color,
      checked: showSecHwy,
      onChange: setShowSecHwy,
      checkboxAccent: "accent-sky-400",
      activeBtnClass: "border-sky-400/70 bg-sky-950/70 text-sky-300",
      codeTextClass: "hdms-map-link",
    },
  ];
  const activeHighwayConfig = highwayLayerItems.find((item) => item.key === legendRouteList) ?? null;

  const highwayListPanel = legendRouteList && activeHighwayConfig && (
            <div
              role="tooltip"
              aria-label={`รายชื่อ${activeHighwayConfig.label}`}
              className={`citizen-layer-route-list hdms-map-surface pointer-events-auto w-full sm:w-64 max-h-40 sm:max-h-[min(20rem,75dvh)] overflow-y-auto rounded-xl border p-3 text-xs shadow-2xl`}
            >
              <div className="mb-1.5 flex items-center justify-between gap-2 border-b border-slate-800 pb-1.5">
                <span className="font-heading font-bold">
                  รายชื่อ{activeHighwayConfig.label}
                </span>
                {pinnedRouteList && (
                  <button
                    type="button"
                    aria-label="ปิดรายชื่อสายทางหลวง" data-hdms-popup-close
                    onClick={() => {
                      setPinnedRouteList(null);
                      setLegendRouteList(null);
                    }}
                    className="hdms-map-control grid h-7 w-7 place-items-center rounded-md cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
              {legendRoutes(legendRouteList).length ? (
                legendRoutes(legendRouteList).map((route) => (
                  <div key={`${route.code}-${route.name}`} className="border-b border-slate-800/80 py-1.5 last:border-0 leading-snug">
                    <strong className={activeHighwayConfig.codeTextClass}>ทล.{route.code}</strong> — {route.name}
                  </div>
                ))
              ) : (
                <p className="py-1 hdms-map-muted">ไม่มีสายทางที่แสดง</p>
              )}
            </div>
          );

  const floodSwatch = mapStyles.flood?.color || LAYER_CONFIG.FLOOD_RED_LINE.color;
  const detourSwatch = mapStyles.detour?.color || LAYER_CONFIG.DETOUR_YELLOW_LINE.color;

  const baseMapChooser = publicMode ? (
    <>
      <select
        aria-label="เลือกแผนที่ฐาน"
        value={pendingBaseMap || activeBaseMap}
        onChange={(event) => {
          const key = event.currentTarget.value;
          if (Object.hasOwn(MAP_BASE_LABELS, key)) switchBaseMap(key as MapBaseKey);
        }}
        className="hdms-citizen-basemap-select hdms-map-control w-full min-w-0 rounded-lg"
      >
        {(Object.keys(MAP_BASE_LABELS) as MapBaseKey[]).map((key) => (
          <option key={key} value={key}>{MAP_BASE_LABELS[key]}</option>
        ))}
      </select>
      <p role="status" className="hdms-map-muted text-xs leading-snug empty:hidden">{baseMapStatus}</p>
    </>
  ) : (
            <div className="citizen-basemap-options hdms-contrast-switch mt-2.5 pt-2 border-t border-slate-800 grid grid-cols-3 gap-[0.333em] text-[0.75rem]/[1.1rem] font-heading font-bold">
              <button
                type="button"
                onClick={() => switchBaseMap("longdo")}
                aria-pressed={activeBaseMap === "longdo"}
                className="min-h-11 sm:min-h-10 py-[0.333em] rounded-lg transition text-center px-[0.333em] truncate cursor-pointer"
              >
                Longdo
              </button>
              <button
                type="button"
                onClick={() => switchBaseMap("road")}
                aria-pressed={activeBaseMap === "road"}
                className="min-h-11 sm:min-h-10 py-[0.333em] rounded-lg transition text-center px-[0.333em] truncate cursor-pointer"
              >
                ถนน OSM
              </button>
              <button
                type="button"
                onClick={() => switchBaseMap("sat")}
                aria-pressed={activeBaseMap === "sat"}
                className="min-h-11 sm:min-h-10 py-[0.333em] rounded-lg transition text-center px-[0.333em] truncate cursor-pointer"
              >
                ดาวเทียม
              </button>
            </div>

  );

  const secondaryDisplaySetting = showSecHwy && (
                <div className="pl-5 pb-1">
                  <label className="flex min-h-11 sm:min-h-9 items-center justify-between gap-[0.667em] cursor-pointer py-1.5 text-[0.75rem]/[1.1rem] hdms-guide-title touch-manipulation">
                    <span className="truncate">
                      แสดงสายรองทุกระดับซูม {!showSecondaryAtCurrentZoom ? "(ซูมออกซ่อนอัตโนมัติ)" : ""}
                    </span>
                    <input
                      type="checkbox"
                      checked={forceShowAllHighways}
                      onChange={(e) => setForceShowAllHighways(e.target.checked)}
                      className="accent-amber-400 rounded h-5 w-5 sm:h-4 sm:w-4 shrink-0 cursor-pointer"
                    />
                  </label>
                </div>
              );
  const displayOptionClass = "min-h-11 min-w-0 rounded px-1 py-1 font-semibold cursor-pointer inline-flex flex-wrap items-center justify-center gap-1";
  const floodMarkerSetting = effectiveShowFloodLayer && (
    <fieldset className="hdms-legend-setting">
      <legend>หมุดน้ำท่วม</legend>
      <p>เลือกรวมช่วงของเหตุการณ์เดียวกัน หรือดูหมุดทีละช่วง</p>
      <div role="group" aria-label="รูปแบบแสดงหมุดน้ำท่วม" className="hdms-contrast-switch hdms-map-subtle grid grid-cols-2 gap-0.5 rounded-lg border p-[0.167em]">
        <button type="button" onClick={() => setFloodDisplayMode("EVENTS")} aria-pressed={floodDisplayMode === "EVENTS"} className={displayOptionClass}>
          {floodDisplayMode === "EVENTS" && <Check size={13} aria-hidden="true" />} รวมเหตุการณ์
        </button>
        <button type="button" onClick={() => setFloodDisplayMode("SEGMENTS")} aria-pressed={floodDisplayMode === "SEGMENTS"} className={displayOptionClass}>
          {floodDisplayMode === "SEGMENTS" && <Check size={13} aria-hidden="true" />} แยกช่วง
        </button>
      </div>
    </fieldset>
  );

  const detourDirectionSetting = effectiveShowDetourLayer && (
    <fieldset className="hdms-legend-setting">
      <legend>หมุดทางเลี่ยง</legend>
      <p>ใช้หมุดเดียวต่อทางเลี่ยง หรือดูขาไปกับขากลับแยกกันเมื่อมีคนละเส้น</p>
      <div role="group" aria-label="รูปแบบแสดงทางเลี่ยง" className="hdms-contrast-switch hdms-map-subtle grid grid-cols-2 gap-0.5 rounded-lg border p-[0.167em]">
        <button type="button" onClick={() => setDetourDisplayMode("GROUPED")} aria-pressed={detourDisplayMode === "GROUPED"} className={displayOptionClass}>
          {detourDisplayMode === "GROUPED" && <Check size={13} aria-hidden="true" />} รวมทางเลี่ยง
        </button>
        <button type="button" onClick={() => setDetourDisplayMode("DIRECTIONS")} aria-pressed={detourDisplayMode === "DIRECTIONS"} className={displayOptionClass}>
          {detourDisplayMode === "DIRECTIONS" && <Check size={13} aria-hidden="true" />} แยกตามทิศทาง
        </button>
      </div>
    </fieldset>
  );

  const highwayTypeSample = (item: (typeof highwayLayerItems)[number], where: "layers" | "guide") => {
    const key: HighwayHint = `${where}:${item.key}`;
    const isOpen = activeTypeHint === key;
    const hintId = `${typeHintId}-${where}-${item.key}`;
    return (
      <div
        className={where === "guide" ? "hdms-legend-road-example" : legendHint.anchor}
        data-highway-type-hint
        onPointerEnter={(event) => { if (event.pointerType === "mouse") setHoveredTypeHint(key); }}
        onPointerLeave={() => setHoveredTypeHint((current) => current === key ? null : current)}
      >
        <button
          type="button"
          className={where === "guide" ? "hdms-legend-road-sample hdms-map-control" : legendHint.swatch}
          aria-label={`อธิบายสัญลักษณ์${item.label}`}
          aria-expanded={isOpen}
          aria-describedby={isOpen ? hintId : undefined}
          onFocus={(event) => { if (event.currentTarget.matches(":focus-visible")) setFocusedTypeHint(key); }}
          onBlur={() => setFocusedTypeHint((current) => current === key ? null : current)}
          onClick={() => {
            if (pinnedTypeHint === key) clearTypeHint();
            else { setFocusedTypeHint(null); setHoveredTypeHint(null); setPinnedTypeHint(key); }
          }}
        >
          <span className="hdms-map-symbol w-4 h-1.5 inline-block rounded shrink-0" style={{ backgroundColor: item.color }} />
          {where === "guide" && <span>{item.key === "MAIN_HIGHWAY" ? "เส้นสายหลัก" : "เส้นสายรอง"}</span>}
        </button>
        {isOpen && (
          <span id={hintId} role="tooltip" className={`${where === "guide" ? "hdms-legend-road-hint" : legendHint.hint} hdms-map-surface`}>
            {item.label}
          </span>
        )}
      </div>
    );
  };

  const mapSymbolGuide = (
    <details className="citizen-legend-explainer" onToggle={(event) => {
      if (!event.currentTarget.open && pinnedTypeHint?.startsWith("guide:")) clearTypeHint();
    }}>
      <summary>คำอธิบายสัญลักษณ์</summary>
      <ul className="hdms-legend-key">
        <li>
          <span className="hdms-legend-sample" data-kind="flood" aria-hidden="true"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path data-flood-type-glyph="wave" d={FLOOD_WAVE_PATH} /></svg></span>
          <div><strong>จุดน้ำท่วม</strong><p>หมุดรูปคลื่นระบุจุดน้ำท่วม แตะเพื่อดูสถานะการผ่านทาง แสงรอบหมุดและป้ายเมื่อซูมเข้าลงสีตามสถานะ</p></div>
        </li>
        <li>
          <span className="hdms-legend-sample" data-kind="detour" aria-hidden="true"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 19V9a4 4 0 0 1 4-4h9m-3-3 3 3-3 3M9 19h10m-3-3 3 3-3 3" /></svg></span>
          <div><strong>ทางเลี่ยง</strong><p>แตะหมุดสี่เหลี่ยมเพื่อดูเส้นทางและทิศที่แนะนำ</p></div>
        </li>
        <li>
          <span className="hdms-legend-sample" data-kind="direction" aria-hidden="true"><ArrowLeftRight size={17} /></span>
          <div><strong>ลูกศรบนเส้น</strong><p>ลูกศรบอกทิศที่แสดงบนแผนที่ ลูกศรสองหัวหมายถึงแสดงทั้งขาไปและขากลับ</p></div>
        </li>
      </ul>
      <div className="hdms-legend-road-keys" role="group" aria-label="ตัวอย่างเส้นทางหลวง">
        <p>แตะเส้นตัวอย่างเพื่อดูประเภททางหลวง</p>
        {highwayLayerItems.map((item) => <React.Fragment key={item.key}>{highwayTypeSample(item, "guide")}</React.Fragment>)}
      </div>
      <p className="hdms-legend-caution">ไม่มีหมุด ไม่ได้แปลว่าถนนผ่านได้เสมอ ให้ตรวจสถานะล่าสุดก่อนเดินทาง</p>
    </details>
  );

  const PaneIcon = isSidebarCollapsed ? PanelLeftOpen : PanelLeftClose;
  const paneLabel = isSidebarCollapsed ? sidePaneControl?.openLabel : sidePaneControl?.closeLabel;

  return (
    <>
      <div className="hdms-map-leading" data-hdms-map-leading>
        {sidePaneControl && (
          <button
            type="button"
            data-hdms-map-pane-toggle
            className="hdms-map-control hidden lg:grid pointer-events-auto shrink-0 place-items-center h-11 w-11 rounded-xl border shadow-lg cursor-pointer"
            aria-controls={sidePaneControl.controlsId}
            aria-expanded={!isSidebarCollapsed}
            aria-label={paneLabel}
            title={paneLabel}
            onClick={sidePaneControl.onToggle}
          >
            <PaneIcon size={18} aria-hidden="true" />
          </button>
        )}
      {isLayerControlCollapsed && (publicMode ? (!isMapPopupOpen && publicStatusSummary) : (
        <div>
          <MapStatusRow
            label="สรุปสถานการณ์และแถบควบคุมบนแผนที่"
            floods={showFloodLayer ? (systemData.floodRoutes || []).filter((item) => item.is_active).length : 0}
            detours={showDetourLayer ? (systemData.detourRoutes || []).filter((item) => item.is_active).length : 0}
          />
        </div>
      ))}

      </div>

        <div className={`citizen-map-toolwrap ${mobileOverlayHiddenClass}`}>
          <div role="group" aria-label="เครื่องมือแผนที่" className={`citizen-map-tools hdms-map-surface ${mobileInteractiveClass}`}>
            <button type="button" className="leaflet-control-zoom-in hdms-map-control" aria-label="Zoom in" title="ซูมเข้า" onClick={onZoomIn} disabled={!mapReady}>
              <Plus size={19} aria-hidden="true" />
            </button>
            <button type="button" className="leaflet-control-zoom-out hdms-map-control" aria-label="Zoom out" title="ซูมออก" onClick={onZoomOut} disabled={!mapReady}>
              <Minus size={19} aria-hidden="true" />
            </button>
            <button type="button" className="hdms-map-control" aria-label="ตำแหน่งของฉัน" title="ตำแหน่งของฉัน" aria-busy={isLocating} onClick={locateUser} disabled={isLocating || !mapReady}>
              <LocateFixed size={19} aria-hidden="true" />
            </button>
            <button ref={layersButton} type="button" className="hdms-map-control" aria-label="เลเยอร์" title="เลเยอร์" aria-expanded={!isLayerControlCollapsed} aria-controls={layerPanelId}
              onClick={() => isLayerControlCollapsed ? setIsLayerControlCollapsed(false) : closeLayerControl()}>
              <Layers size={19} aria-hidden="true" />
            </button>
            {placeControl}
          </div>
          {locationStatus && <p role="status" aria-live="polite" className="citizen-map-location-status">{locationStatus}</p>}
        </div>
      {/* The same toolbar, basemap and layer controls are used in both map views. */}
        <div
          ref={layersPanel}
          data-hdms-layers-open={!isLayerControlCollapsed}
          inert={isLayerControlCollapsed || undefined}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.stopPropagation();
            if (activeTypeHint) {
              clearTypeHint();
            } else if (legendRouteList) {
              setPinnedRouteList(null);
              setLegendRouteList(null);
            } else closeLayerControl();
          }}
          className="citizen-map-layer-wrap"
        >
          <div
            id={layerPanelId}
            role="region"
            aria-label="เลเยอร์และสัญลักษณ์แผนที่"
            className="citizen-legend hdms-map-surface pointer-events-auto border text-xs overflow-y-auto"
          >
            <div className="citizen-layer-head font-heading font-bold flex items-center justify-between pb-2 mb-2 border-b border-slate-800">
              <span className="flex items-center gap-[0.5em] text-xs">
                <Layers className="w-3.5 h-3.5 hdms-guide-accent" /> เลเยอร์
              </span>
              <div className="flex items-center gap-[0.667em]">
                <button type="button" onClick={resetCamera} className="min-h-9 sm:min-h-8 px-1.5 text-[0.75rem]/[1.1rem] hdms-map-link hover:underline cursor-pointer">
                  รีเซ็ต
                </button>
                <button
                  type="button"
                  onClick={closeLayerControl}
                  className="grid h-9 w-9 sm:h-8 sm:w-8 place-items-center hdms-map-control rounded-lg transition cursor-pointer"
                  title="ย่อแถบควบคุมเลเยอร์"
                  aria-label="ย่อแถบควบคุมเลเยอร์"
                >
                  <ChevronUp className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {mapSymbolGuide}
            <div className="citizen-basemap">
              <h3>แผนที่ฐาน</h3>
              {baseMapChooser}
            </div>
            <h3 className="citizen-layer-label">แสดงบนแผนที่</h3>
            <div className="citizen-visibility space-y-1">
              {highwayLayerItems.map((item) => {
                const isOpen = legendRouteList === item.key;
                return (
                  <div
                    key={item.key}
                    className="citizen-layer-road-row flex items-center gap-1.5"
                  >
                    {highwayTypeSample(item, "layers")}
                    <label className="flex flex-1 min-w-0 min-h-11 sm:min-h-10 items-center justify-between gap-[0.667em] cursor-pointer py-1.5 hdms-guide-title touch-manipulation">
                      <span className="min-w-0 break-words">{item.label}</span>
                      <input
                        type="checkbox"
                        checked={item.checked}
                        onChange={(e) => item.onChange(e.target.checked)}
                        className={`${item.checkboxAccent} rounded h-5 w-5 sm:h-4 sm:w-4 shrink-0 cursor-pointer`}
                      />
                    </label>
                    <button
                      type="button"
                      aria-label={item.infoLabel}
                      aria-expanded={isOpen}
                      onClick={() => {
                        const next = pinnedRouteList === item.key ? null : item.key;
                        setPinnedRouteList(next);
                        setLegendRouteList(next);
                      }}

                      className={`citizen-layer-info hdms-map-control grid h-11 w-10 sm:h-8 sm:w-7 shrink-0 place-items-center rounded-lg border transition cursor-pointer touch-manipulation focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400 ${
                        isOpen
                          ? item.activeBtnClass
                          : "border-slate-800 bg-slate-900/70 text-slate-400 hover:text-white hover:border-slate-700"
                      }`}
                      title={item.infoLabel}
                    >
                      <Info className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                );
              })}

              <label className="flex min-h-11 sm:min-h-10 items-center justify-between gap-[0.667em] cursor-pointer py-1.5 hdms-guide-title touch-manipulation">
                <span className="flex items-center gap-[0.667em]">
                  <span className="hdms-map-symbol inline-flex h-5 w-5 items-center justify-center rounded-md" style={{ backgroundColor: floodSwatch, color: resolveVisibleArrowColor(floodSwatch) }}><svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path data-flood-type-glyph="wave" d={FLOOD_WAVE_PATH} /></svg></span>
                  <span>จุดน้ำท่วม <span data-map-tone="danger" className="ml-1 rounded-full px-[0.5em] py-[0.167em] text-[0.75rem]/[1.1rem]">{effectiveShowFloodLayer ? (systemData.floodRoutes || []).filter((item) => isFloodLineVisibleOnCurrentMap(item)).length : 0}</span></span>
                </span>
                <input
                  type="checkbox"
                  checked={effectiveShowFloodLayer}
                  onChange={(e) => setShowFloodLayer(e.target.checked)}
                  className="accent-red-500 rounded h-5 w-5 sm:h-4 sm:w-4 shrink-0 cursor-pointer disabled:opacity-50"
                />
              </label>

              <label className="flex min-h-11 sm:min-h-10 items-center justify-between gap-[0.667em] cursor-pointer py-1.5 hdms-guide-title touch-manipulation">
                <span className="flex items-center gap-[0.667em]">
                  <span className="hdms-map-symbol inline-flex h-5 w-5 items-center justify-center rounded-md" style={{ backgroundColor: detourSwatch, color: resolveVisibleArrowColor(detourSwatch) }}><svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 19V9a4 4 0 0 1 4-4h9" /><path d="m15 2 3 3-3 3" /><path d="M9 19h10" /></svg></span>
                  <span>ทางเลี่ยง <span data-map-tone="warning" className="ml-1 rounded-full px-[0.5em] py-[0.167em] text-[0.75rem]/[1.1rem]">{effectiveShowDetourLayer ? (systemData.detourRoutes || []).filter((item) => item.is_active).length : 0}</span></span>
                </span>
                <input
                  type="checkbox"
                  checked={effectiveShowDetourLayer}
                  onChange={(e) => setShowDetourLayer(e.target.checked)}
                  className="accent-yellow-400 rounded h-5 w-5 sm:h-4 sm:w-4 shrink-0 cursor-pointer disabled:opacity-50"
                />
              </label>

              <label className="flex min-h-11 sm:min-h-10 items-center justify-between gap-[0.667em] cursor-pointer py-1.5 hdms-guide-title touch-manipulation">
                <span className="flex items-center gap-[0.667em]">
                  <Building2 className="w-3.5 h-3.5 hdms-map-link inline-block shrink-0" />
                  <span>สำนักงาน/หมวดทางหลวง</span>
                </span>
                <input
                  type="checkbox"
                  checked={showOffices}
                  onChange={(e) => setShowOffices(e.target.checked)}
                  className="accent-sky-400 rounded h-5 w-5 sm:h-4 sm:w-4 shrink-0 cursor-pointer"
                />
              </label>
              <label className="flex min-h-11 sm:min-h-10 items-center justify-between gap-[0.667em] cursor-pointer py-1.5 hdms-guide-title touch-manipulation">
                <span className="flex items-center gap-[0.667em]">
                  <span className="flex h-4 min-w-5 items-center justify-center rounded-sm border border-slate-800 bg-white px-[0.167em] text-[0.625rem] font-bold text-slate-900 shrink-0">42</span>
                  <span>หมายเลขทางหลวง</span>
                </span>
                <input type="checkbox" checked={showHighwayShields} onChange={(e) => setShowHighwayShields(e.target.checked)} className="accent-slate-400 rounded h-5 w-5 sm:h-4 sm:w-4 shrink-0 cursor-pointer" />
              </label>
            </div>

            {administrativeBoundaries && (
              <fieldset className="hdms-map-muted space-y-1.5 rounded-lg border px-2">
                <legend className="hdms-guide-title px-1 font-semibold">ขอบเขตการปกครอง</legend>
                <label className="flex min-h-11 items-center justify-between gap-2">
                  <span>แสดงขอบเขตการปกครอง</span>
                  <input
                    type="checkbox"
                    checked={administrativeBoundaries.enabled}
                    onChange={event => administrativeBoundaries.onToggle(event.target.checked)}
                    className="h-5 w-5 accent-sky-400"
                  />
                </label>
                {administrativeBoundaries.enabled && (
                  <div className="space-y-1.5 pb-2">
                    {administrativeBoundaries.index && (
                      <>
                        <div className="block">
                          <label htmlFor={`${layerPanelId}-province`}>จังหวัด</label>
                          <SearchableSelect id={`${layerPanelId}-province`} searchLabel="จังหวัด" className="hdms-map-control block min-h-10 w-full rounded-md border px-2" value={administrativeBoundaries.provinceCode}
                            onChange={event => administrativeBoundaries.onProvince(event.target.value)}>
                            {administrativeBoundaries.index.provinces.map(area => <option key={area.code} value={area.code}>{area.name}</option>)}
                          </SearchableSelect>
                        </div>
                        <div className="block">
                          <label htmlFor={`${layerPanelId}-district`}>อำเภอ/เขต</label>
                          <SearchableSelect id={`${layerPanelId}-district`} searchLabel="อำเภอ/เขต" className="hdms-map-control block min-h-10 w-full rounded-md border px-2" value={administrativeBoundaries.districtCode}
                            disabled={!administrativeBoundaries.districts.length}
                            onChange={event => administrativeBoundaries.onDistrict(event.target.value)}>
                            <option value="">ทุกอำเภอ/เขต</option>
                            {administrativeBoundaries.districts.map(area => <option key={area.code} value={area.code}>{area.name}</option>)}
                          </SearchableSelect>
                        </div>
                        <div className="block">
                          <label htmlFor={`${layerPanelId}-subdistrict`}>ตำบล/แขวง</label>
                          <SearchableSelect id={`${layerPanelId}-subdistrict`} searchLabel="ตำบล/แขวง" className="hdms-map-control block min-h-10 w-full rounded-md border px-2" value={administrativeBoundaries.subdistrictCode}
                            disabled={!administrativeBoundaries.subdistricts.length}
                            onChange={event => administrativeBoundaries.onSubdistrict(event.target.value)}>
                            <option value="">ทุกตำบล/แขวง</option>
                            {administrativeBoundaries.subdistricts.map(area => <option key={area.code} value={area.code}>{area.name}</option>)}
                          </SearchableSelect>
                        </div>
                        <p className="break-words text-xs">
                          ที่มา: <a className="underline" href="https://github.com/GeoThai/boundaries/releases/tag/v2026.10.23">GeoThai / OCHA COD-AB / กรมแผนที่ทหาร</a>
                          {" · "}<a className="underline" href="https://creativecommons.org/licenses/by/3.0/igo/">CC BY 3.0 IGO</a>
                          {" · "}<a className="underline" href="https://github.com/GeoThai/data/tree/v2026.10.22">ชื่อและรหัส GeoThai</a>
                          {" · "}<a className="underline" href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>
                          {" · ขอบเขตอ้างอิง ไม่ใช่แนวเขตตามกฎหมาย"}
                        </p>
                        {administrativeBoundaries.sharedNames.length > 1 && (
                          <p role="status">ขอบเขตร่วม: {administrativeBoundaries.sharedNames.join(" / ")} (ไม่มีเส้นขอบเขตแยกรายแขวงในชุดข้อมูล)</p>
                        )}
                      </>
                    )}
                    {administrativeBoundaries.status === "loading" && <p role="status">กำลังโหลดขอบเขตการปกครอง</p>}
                    {administrativeBoundaries.status === "error" && (
                      <div>
                        <p role="status">โหลดขอบเขตการปกครองไม่สำเร็จ</p>
                        <button type="button" onClick={administrativeBoundaries.onRetry} className="hdms-map-control min-h-11 underline">ลองใหม่</button>
                      </div>
                    )}
                  </div>
                )}
              </fieldset>
            )}

            {(secondaryDisplaySetting || floodMarkerSetting || detourDirectionSetting) && (
              <details className="citizen-layer-advanced">
                <summary>ตั้งค่าเพิ่มเติม</summary>
                {secondaryDisplaySetting}
                {floodMarkerSetting}
                {detourDirectionSetting}
              </details>
            )}
            {highwayListPanel}
          </div>
        </div>

      {previewPointPhoto && (
        <div
          role="dialog"
          data-hdms-popup="photo"
          aria-modal="true"
          aria-label={previewPointPhoto.title}
          className="fixed inset-0 z-[1200] flex items-center justify-center bg-slate-950/90 p-[1em]"
          onClick={() => setPreviewPointPhoto(null)}
        >
          <button
            type="button"
            aria-label="ปิดภาพทางเข้าทางเลี่ยง" data-hdms-popup-close
            onClick={() => setPreviewPointPhoto(null)}
            className="absolute top-[1em] right-4 grid h-11 w-11 place-items-center rounded-full bg-slate-800 text-white hover:bg-slate-700 cursor-pointer"
          >
            ✕
          </button>
          <div className="max-w-[92vw] space-y-2 text-center" onClick={(e) => e.stopPropagation()}>
            <img
              src={previewPointPhoto.url}
              alt={previewPointPhoto.title}
              className="max-h-[82dvh] max-w-[92vw] rounded-2xl object-contain shadow-2xl mx-auto"
            />
            <p className="text-xs sm:text-sm font-heading font-bold text-amber-200">{previewPointPhoto.title}</p>
          </div>
        </div>
      )}
    </>
  );
}
