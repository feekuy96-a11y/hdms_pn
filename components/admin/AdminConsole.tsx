"use client";

import type { SavedRouteEditReference } from "@/components/map/longdo-draft-layer";
import type { AdminRegistryMapFilter } from "@/lib/admin-registry-map-filter";

import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import dynamic from "next/dynamic";
import workspace from "./AdminWorkspace.module.css";
import { SystemDataPayload } from "@/db/default-data";
import { DEFAULT_MAP_STYLES } from "@/lib/constants";
import {
  Settings,
  MapPinned,
  ClipboardList,
  Signpost,
  FileSpreadsheet,
  Palette,
  Briefcase,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronRight,
  ShieldCheck,
  FileText,
  Activity,
  SlidersHorizontal,
} from "lucide-react";
import { AnimatedStatusModal } from "@/components/ui/AnimatedStatusModal";
import { OfficialReportDispatchModal } from "@/components/admin/OfficialReportDispatchModal";

// Modular Subcomponents (Code-Split Heavy Tabs)
import { IncidentRegistryTab } from "@/components/admin/tabs/IncidentRegistryTab";
import type { VertexEditEvent } from "@/lib/line-edit";

const SystemSettingsTab = dynamic(
  () => import("@/components/admin/tabs/SystemSettingsTab").then((m) => m.SystemSettingsTab),
  { ssr: false }
);
const MapManagementTab = dynamic(
  () => import("@/components/admin/tabs/MapManagementTab").then((m) => m.MapManagementTab),
  { ssr: false }
);
const DetourManagementTab = dynamic(
  () => import("@/components/admin/tabs/DetourManagementTab").then((m) => m.DetourManagementTab),
  { ssr: false }
);
const GisDataImportTab = dynamic(
  () => import("@/components/admin/tabs/GisDataImportTab").then((m) => m.GisDataImportTab),
  { ssr: false }
);
const LineStylingTab = dynamic(
  () => import("@/components/admin/tabs/LineStylingTab").then((m) => m.LineStylingTab),
  { ssr: false }
);
const GovernorProjectsTab = dynamic(
  () => import("@/components/admin/tabs/GovernorProjectsTab").then((m) => m.GovernorProjectsTab),
  { ssr: false }
);
const ExternalJobsTab = dynamic(
  () => import("@/components/admin/tabs/ExternalJobsTab").then((m) => m.ExternalJobsTab),
  { ssr: false }
);

interface AdminConsoleProps {
  systemData: SystemDataPayload;
  onFloodMapIdsChange?: (filter: AdminRegistryMapFilter | null) => void;
  onDetourMapIdsChange?: (filter: AdminRegistryMapFilter | null) => void;
  onDataRefresh: (data?: any) => Promise<any> | void;
  adminPickMode: string | null;
  setAdminPickMode: (mode: string | null) => void;
  draftCoordinates: [number, number][];
  setDraftCoordinates: (coords: [number, number][]) => void;
  draftWaypoints: [number, number][];
  setDraftWaypoints: React.Dispatch<React.SetStateAction<[number, number][]>>;
  draftReverseCoordinates?: [number, number][];
  setDraftReverseCoordinates?: (coords: [number, number][]) => void;
  draftReverseWaypoints?: [number, number][];
  setDraftReverseWaypoints?: React.Dispatch<React.SetStateAction<[number, number][]>>;
  draftDirectionMeta?: {
    arrowDirection?: "TWO_WAY" | "FORWARD" | "REVERSE" | "UNKNOWN";
    showArrows?: boolean;
    directionMode?: "TWO_WAY" | "FORWARD_ONLY" | "REVERSE_ONLY";
  } | null;
  setDraftDirectionMeta?: (meta: {
    arrowDirection?: "TWO_WAY" | "FORWARD" | "REVERSE" | "UNKNOWN";
    showArrows?: boolean;
    directionMode?: "TWO_WAY" | "FORWARD_ONLY" | "REVERSE_ONLY";
  } | null) => void;
  draftConflictPoints?: Array<{ coord: [number, number]; label: string }>;
  setDraftConflictPoints?: (points: Array<{ coord: [number, number]; label: string }>) => void;
  onRouteDraftViewChange?: (active: boolean) => void;
  onSavedEditReferenceChange?: (reference: SavedRouteEditReference | null) => void;
  onDraftModeChange?: (mode: "FLOOD" | "DETOUR") => void;
  pickedCoordinate?: { lat: number; lon: number; mode: string } | null;
  onInspectDetourTurn?: (coordinate: [number, number]) => void;
  onDetourTurnMarkersChange?: (points: import("@/lib/detour-turn-preview").DetourTurnPoint[]) => void;
  onFocusCoordinates?: (coords: [number, number]) => void;
  onToast: (msg: string) => void;
  setIncomingGisLines?: (lines: [number, number][][], referenceOnly?: boolean) => void;
  setDraftPickMarkers?: React.Dispatch<React.SetStateAction<Array<{ lat: number; lon: number; label: string; mode: string }>>>;
  onOfficeEditModeChange?: (officeId: string | null) => void;
  vertexEvent?: VertexEditEvent | null;
  onVertexEditChange?: (active: boolean) => void;
  onVertexEditTargetChange?: (target: "FORWARD" | "REVERSE") => void;
  isPaneCollapsed?: boolean;
  onTogglePaneCollapse?: () => void;
  onRequestFullGeometry?: () => void;
  mapPane: React.ReactNode;
  mobileMapActive: boolean;
  desktopMapHidden: boolean;
  onRevealMap: () => void;
  dataPaneRef: React.RefObject<HTMLElement | null>;
  onWorkspaceResize: () => void;
}

export function AdminConsole({
  systemData,
  onFloodMapIdsChange,
  onDetourMapIdsChange,
  onDataRefresh,
  adminPickMode,
  setAdminPickMode,
  draftCoordinates,
  setDraftCoordinates,
  draftWaypoints,
  setDraftWaypoints,
  draftReverseCoordinates,
  setDraftReverseCoordinates,
  draftReverseWaypoints,
  setDraftReverseWaypoints,
  draftDirectionMeta,
  setDraftDirectionMeta,
  draftConflictPoints,
  setDraftConflictPoints,
  onDraftModeChange,
  onRouteDraftViewChange,
  onSavedEditReferenceChange,
  pickedCoordinate,
  onInspectDetourTurn,
  onDetourTurnMarkersChange,
  onFocusCoordinates,
  onToast,
  setIncomingGisLines,
  setDraftPickMarkers,
  onOfficeEditModeChange,
  vertexEvent,
  onVertexEditChange,
  onVertexEditTargetChange,
  isPaneCollapsed,
  onTogglePaneCollapse,
  onRequestFullGeometry,
  mapPane,
  mobileMapActive,
  desktopMapHidden,
  onRevealMap,
  dataPaneRef,
  onWorkspaceResize,
}: AdminConsoleProps) {
  // Navigation & View
  const [activeTab, setActiveTab] = useState<
    "system" | "map" | "incidents" | "detours" | "routes" | "style" | "projects" | "jobs"
  >("map");
  const editorSerial = useRef(0);
  const [editorSession, setEditorSession] = useState<{
    key: number; initialMode: "FLOOD" | "DETOUR";
    preset?: { routeNo?: string; sectionName?: string; eventId?: string };
  } | null>(null);
  const upperRef = useRef<HTMLDivElement>(null);
  const editorPaneRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (editorSession) editorPaneRef.current?.focus({ preventScroll: true });
  }, [editorSession]);
  const [editorWidth, setEditorWidth] = useState(50);
  const editorDrag = useRef<{ startX: number; width: number; startPercent: number } | null>(null);
  const resizeEditor = (percent: number) => {
    setEditorWidth(Math.max(35, Math.min(65, percent)));
    onWorkspaceResize();
  };
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const navDescriptionId = useId();
  // Desktop workspace width: drag the divider without changing the map's flex layout.
  const [sidebarWidth, setSidebarWidth] = useState(280);
  const resizeState = useRef<{ startX: number; startWidth: number } | null>(null);
  const startSidebarResize = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (isSidebarCollapsed) return;
    event.preventDefault();
    resizeState.current = { startX: event.clientX, startWidth: sidebarWidth };
    event.currentTarget.setPointerCapture(event.pointerId);
  }, [isSidebarCollapsed, sidebarWidth]);
  const moveSidebarResize = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const drag = resizeState.current;
    if (!drag) return;
    setSidebarWidth(Math.min(440, Math.max(220, drag.startWidth + event.clientX - drag.startX)));
    onWorkspaceResize();
  }, [onWorkspaceResize]);
  const stopSidebarResize = useCallback(() => { resizeState.current = null; }, []);

  // On laptop-width screens the menu starts as an icon rail so the forms get the room.
  // It runs once after mount (not during render) to stay hydration safe; the user can still toggle it.
  useEffect(() => {
    if (window.matchMedia("(max-width: 1279px)").matches) setIsSidebarCollapsed(true);
  }, []);
  const [dataPercent, setDataPercent] = useState<number | null>(null);
  const columnRef = useRef<HTMLElement>(null);
  const [columnHeight, setColumnHeight] = useState(0);
  useEffect(() => {
    const element = columnRef.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      setColumnHeight(element.clientHeight);
      onWorkspaceResize();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [onWorkspaceResize]);
  const maxDataPercent = columnHeight > 0
    ? Math.max(0, Math.min(65, Math.floor(100 * (columnHeight - 232) / columnHeight)))
    : 65;
  const minDataPercent = Math.min(25, maxDataPercent);
  const defaultDataPercent = editorSession ? 35 : activeTab === "detours" ? 58 : activeTab === "incidents" ? 50 : 42;
  const renderedDataPercent = Math.max(minDataPercent, Math.min(dataPercent ?? defaultDataPercent, maxDataPercent));
  const dataDrag = useRef<{ startY: number; startPercent: number; height: number } | null>(null);
  const clampDataPercent = (value: number) => Math.min(maxDataPercent, Math.max(minDataPercent, value));
  const startDataResize = (event: React.PointerEvent<HTMLDivElement>) => {
    const height = columnRef.current?.clientHeight ?? 0;
    if (!height) return;
    event.preventDefault();
    dataDrag.current = { startY: event.clientY, startPercent: renderedDataPercent, height };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveDataResize = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dataDrag.current;
    if (!drag) return;
    setDataPercent(clampDataPercent(drag.startPercent - 100 * (event.clientY - drag.startY) / drag.height));
    onWorkspaceResize();
  };
  const stopDataResize = () => { dataDrag.current = null; onWorkspaceResize(); };
  const [isDispatchModalOpen, setIsDispatchModalOpen] = useState(false);

  // Cross-tab route editing
  const [editingRoute, setEditingRoute] = useState<{
    type: "FLOOD" | "DETOUR";
    id: string;
  } | null>(null);
  const floodExitGuard = useRef<((leave: () => void) => void) | null>(null);
  const registerFloodExitGuard = useCallback((guard: ((leave: () => void) => void) | null) => {
    floodExitGuard.current = guard;
  }, []);
  const adminTabBody = useRef<HTMLDivElement>(null);
  const floodEditReturn = useRef<{ id: string; trigger: HTMLElement | null; paneTop: number; pageTop: number } | null>(null);
  const resumeIncidentRegistry = useCallback(() => {
    const source = floodEditReturn.current;
    floodEditReturn.current = null;
    setEditingRoute(null);
    setEditorSession(null);
    setActiveTab("incidents");
    if (!source) return;
    requestAnimationFrame(() => {
      if (adminTabBody.current) adminTabBody.current.scrollTop = source.paneTop;
      window.scrollTo({ top: source.pageTop, behavior: "instant" });
      const trigger = source.trigger?.isConnected && source.trigger.getClientRects().length
        ? source.trigger
        : Array.from(document.querySelectorAll<HTMLElement>("[data-admin-flood-edit]"))
          .find((button) => button.dataset.adminFloodEdit === source.id);
      trigger?.focus({ preventScroll: true });
    });
  }, []);


  const clearWorkspaceDraft = useCallback(() => {
    setAdminPickMode(null);
    setDraftCoordinates([]);
    setDraftReverseCoordinates?.([]);
    setDraftWaypoints([]);
    setDraftReverseWaypoints?.([]);
    setDraftPickMarkers?.([]);
    setDraftConflictPoints?.([]);
    onVertexEditChange?.(false);
    onDetourTurnMarkersChange?.([]);
  }, [setAdminPickMode, setDraftCoordinates, setDraftReverseCoordinates, setDraftWaypoints,
      setDraftReverseWaypoints, setDraftPickMarkers, setDraftConflictPoints, onVertexEditChange, onDetourTurnMarkersChange]);
  const restoreRegistryFocus = useCallback(() => {
    const source = floodEditReturn.current;
    floodEditReturn.current = null;
    clearWorkspaceDraft();
    setEditingRoute(null);
    setEditorSession(null);
    if (!source) return;
    requestAnimationFrame(() => {
      if (adminTabBody.current) adminTabBody.current.scrollTop = source.paneTop;
      window.scrollTo({ top: source.pageTop, behavior: "instant" });
      if (source.trigger?.isConnected && source.trigger.getClientRects().length) source.trigger.focus({ preventScroll: true });
    });
  }, [clearWorkspaceDraft]);
  const openRegistryEditor = (kind: "FLOOD" | "DETOUR", id?: string, preset?: { routeNo?: string; sectionName?: string; eventId?: string }) => {
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const paneTop = adminTabBody.current?.scrollTop ?? 0;
    const pageTop = window.scrollY;
    const open = () => {
      clearWorkspaceDraft();
      floodEditReturn.current = { id: id ?? "", trigger, paneTop, pageTop };
      setActiveTab(kind === "FLOOD" ? "incidents" : "detours");
      setEditingRoute(id ? { type: kind, id } : null);
      setEditorSession({ key: ++editorSerial.current, initialMode: kind, preset });
      onRevealMap();
      if (isPaneCollapsed) onTogglePaneCollapse?.();
    };
    if (editorSession && floodExitGuard.current) floodExitGuard.current(open);
    else open();
  };
  const handleEditorModeChange = useCallback((mode: "FLOOD" | "DETOUR") => {
    onDraftModeChange?.(mode);
    if (editorSession) setActiveTab(mode === "FLOOD" ? "incidents" : "detours");
  }, [editorSession, onDraftModeChange]);

  // Stable callback: an inline arrow here changed identity on every render and re-fired the
  // MapManagementTab effect that depends on it. It also skips the state update when nothing changed.
  const handleDraftPickMarkersChange = useCallback(
    (markers: { lat: number; lon: number; label: string; mode: string }[]) => {
      setDraftPickMarkers?.((previous) => {
        const unchanged = previous.length === markers.length && previous.every((item, index) => {
          const next = markers[index];
          return item.lat === next?.lat && item.lon === next?.lon && item.label === next?.label && item.mode === next?.mode;
        });
        return unchanged ? previous : markers;
      });
    },
    [setDraftPickMarkers]
  );

  // Status Modal State
  const [modalState, setModalState] = useState<{
    isOpen: boolean;
    type: "confirm" | "success" | "error" | "info";
    title: string;
    message: string;
    onConfirm?: () => void;
    confirmLabel?: string;
    cancelLabel?: string;
  }>({
    isOpen: false,
    type: "success",
    title: "",
    message: "",
  });

  const showConfirmModal = (title: string, message: string, onConfirm: () => void, labels?: { confirmLabel: string; cancelLabel: string }) => {
    setModalState({
      isOpen: true,
      type: "confirm",
      ...labels,
      title,
      message,
      onConfirm: () => {
        setModalState((prev) => ({ ...prev, isOpen: false }));
        onConfirm();
      },
    });
  };

  const showSuccessModal = (title: string, message: string) => {
    setModalState({
      isOpen: true,
      type: "success",
      title,
      message,
    });
  };

  const showErrorModal = (title: string, message: string) => {
    setModalState({
      isOpen: true,
      type: "error",
      title,
      message,
    });
  };

  // One navigation inventory feeds both layouts. Visibility is unchanged.
  const NAV_ITEMS = [
    {
      id: "system" as const,
      label: "จัดการระบบ",
      subLabel: "หน่วยงาน ผู้ติดต่อ และตำแหน่งสำนักงาน",
      icon: Settings,
    },
    {
      id: "map" as const,
      label: "รายงานสถานการณ์น้ำท่วม",
      subLabel: "บันทึกเหตุการณ์หรือวาดทางเลี่ยง",
      icon: MapPinned,
    },
    {
      id: "incidents" as const,
      label: "รายการเหตุการณ์",
      subLabel: "ติดตามน้ำและอัปเดตสถานะ",
      icon: ClipboardList,
      badge: systemData.floodRoutes?.filter((r) => r.is_active).length || 0,
    },
    {
      id: "detours" as const,
      label: "รายการทางเลี่ยง",
      subLabel: "จัดอันดับและเชื่อมกับเหตุการณ์",
      icon: Signpost,
      badge: systemData.detourRoutes?.filter((r) => r.is_active).length || 0,
    },
    {
      id: "routes" as const,
      label: "โครงข่ายสายทาง",
      subLabel: "นำเข้า GIS และแก้ข้อมูลสายทาง",
      icon: FileSpreadsheet,
    },
    {
      id: "style" as const,
      label: "สไตล์เส้นทาง",
      subLabel: "รูปแบบเส้นและการเคลื่อนไหว",
      icon: Palette,
    },
    {
      id: "jobs" as const,
      label: "งานเบื้องหลัง",
      subLabel: "ตรวจสถานะการส่ง Drive และ Sheets",
      icon: Activity,
    },
    {
      id: "projects" as const,
      label: "โครงการผู้ว่าฯ",
      subLabel: "ติดตามแผนงานและงบประมาณ",
      icon: Briefcase,
    },
  ];

  // UI visibility flag: hide Governor & Quick Dispatch controls without removing APIs, tables, or permissions
  const HIDE_GOVERNOR_EXECUTIVE_UI = true;

  type WorkspaceId = (typeof NAV_ITEMS)[number]["id"];
  type NavItem = (typeof NAV_ITEMS)[number];
  const getNavItem = (id: WorkspaceId): NavItem => NAV_ITEMS.find((item) => item.id === id)!;
  const primaryIds: WorkspaceId[] = ["incidents", "map", "detours"];
  const toolGroups: Array<{ title: string; ids: WorkspaceId[] }> = [
    { title: "ข้อมูลแผนที่", ids: ["routes", "style"] },
    ...(!HIDE_GOVERNOR_EXECUTIVE_UI ? [{ title: "รายงานและโครงการ", ids: ["projects"] as WorkspaceId[] }] : []),
    { title: "ระบบและการส่งข้อมูล", ids: ["jobs", "system"] },
  ];
  const navGroups = [{ title: "งานภาคสนาม", ids: primaryIds }, ...toolGroups];
  const toolIsActive = !primaryIds.includes(activeTab);

  const openWorkspace = (id: WorkspaceId, expandPane: boolean) => {
    const open = () => {
      // Leaving the route form discards only its transient map working layers.
      if ((id !== "map" && activeTab === "map") || editorSession) {
        setAdminPickMode(null);
        setDraftCoordinates([]);
        setDraftReverseCoordinates?.([]);
        setDraftWaypoints([]);
        setDraftReverseWaypoints?.([]);
        setDraftPickMarkers?.([]);
        setDraftConflictPoints?.([]);
        onVertexEditChange?.(false);
        onDetourTurnMarkersChange?.([]);
      }
      setActiveTab(id);
      if (id === "map" || id === "routes" || id === "style") onRevealMap();
      if (id === "routes") onRequestFullGeometry?.();
      if (id !== "map" || editorSession) {
        setEditorSession(null);
        setEditingRoute(null);
        floodEditReturn.current = null;
      }
      if (id !== "system") onOfficeEditModeChange?.(null);
      if (expandPane && isPaneCollapsed) onTogglePaneCollapse?.();
    };
    if ((editorSession || (id !== "map" && editingRoute?.type === "FLOOD")) && floodExitGuard.current) {
      floodExitGuard.current(id === "incidents" && editingRoute?.type === "FLOOD" ? resumeIncidentRegistry : open);
    } else {
      open();
    }
  };

  const openToolsHint = toolIsActive ? getNavItem(activeTab).label : "ระบบและแผนที่";
  const describeCount = (item: NavItem) =>
    `${item.badge} ${item.id === "incidents" ? "ช่วงถนนกำลังแสดง" : "ทางเปิดใช้งาน"}`;
  const countId = (layout: "mobile" | "desktop", id: WorkspaceId) => `${navDescriptionId}-${layout}-${id}`;
  const renderMobileItem = (id: WorkspaceId, compact: boolean) => {
    const item = getNavItem(id);
    const Icon = item.icon;
    return (
      <button key={id} type="button"
        aria-label={item.label}
        aria-describedby={item.badge ? countId("mobile", id) : undefined}
        aria-current={activeTab === id ? "page" : undefined}
        onClick={() => openWorkspace(id, false)}
        className={`${workspace.mobileNavItem} ${compact ? workspace.mobileNavPrimary : ""} min-h-11 min-w-0 rounded-lg border border-transparent text-xs font-semibold leading-snug`}>
        <span className={workspace.mobileNavGlyph} aria-hidden="true">
          <Icon className="size-3.5 shrink-0" />
          {!!item.badge && <span className={workspace.navCount}>{item.badge > 99 ? "99+" : item.badge}</span>}
        </span>
        <span className={workspace.mobileNavLabel}>{id === "map" ? "รายงานสถานการณ์" : item.label}</span>
        {!!item.badge && <span id={countId("mobile", id)} className="sr-only">{describeCount(item)}</span>}
      </button>
    );
  };

  const editorPanel = (<MapManagementTab
              key={editorSession?.key ?? "legacy"}
              initialRouteMode={editorSession?.initialMode}
              presetFloodContext={editorSession?.preset}
              guardAllExits={Boolean(editorSession)}
              onEditorComplete={editorSession ? restoreRegistryFocus : undefined}
              systemData={systemData}
              onDataRefresh={onDataRefresh}
              onToast={onToast}
              showConfirmModal={showConfirmModal}
              showSuccessModal={showSuccessModal}
              showErrorModal={showErrorModal}
              onNavigateToIncidents={resumeIncidentRegistry}
              adminPickMode={adminPickMode}
              setAdminPickMode={setAdminPickMode}
              pickedCoordinate={pickedCoordinate}
              draftCoordinates={draftCoordinates}
              setDraftCoordinates={setDraftCoordinates}
              draftWaypoints={draftWaypoints}
              setDraftWaypoints={setDraftWaypoints}
              draftReverseCoordinates={draftReverseCoordinates}
              setDraftReverseCoordinates={setDraftReverseCoordinates}
              draftReverseWaypoints={draftReverseWaypoints}
              setDraftReverseWaypoints={setDraftReverseWaypoints}
              draftDirectionMeta={draftDirectionMeta}
              setDraftDirectionMeta={setDraftDirectionMeta}
              draftConflictPoints={draftConflictPoints}
              setDraftConflictPoints={setDraftConflictPoints}
              onDraftModeChange={handleEditorModeChange}
              onDraftPickMarkersChange={handleDraftPickMarkersChange}
              onDetourTurnMarkersChange={onDetourTurnMarkersChange}
              onInspectDetourTurn={onInspectDetourTurn}
              vertexEvent={vertexEvent}
              onVertexEditChange={onVertexEditChange}
              onVertexEditTargetChange={onVertexEditTargetChange}
              onRouteDraftViewChange={onRouteDraftViewChange}
              onSavedEditReferenceChange={onSavedEditReferenceChange}
              editingRoute={editingRoute}
              onClearEditingRoute={() => setEditingRoute(null)}
              onCancelFloodEdit={resumeIncidentRegistry}
              onAbandonFloodReturn={() => { floodEditReturn.current = null; }}
              registerFloodExitGuard={registerFloodExitGuard}
            />);
  const mobileNavPanel = (        <nav aria-label="เมนูจัดการแอดมินมือถือ"
          className={`${workspace.chrome} ${workspace.mobileNav} lg:hidden shrink-0 border-b px-2.5 py-2`}>
          <div role="group" aria-label="งานภาคสนาม" className="grid grid-cols-3 gap-1">
            {primaryIds.map((id) => renderMobileItem(id, true))}
          </div>
          <details className={workspace.mobileTools}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || !event.currentTarget.open) return;
              event.currentTarget.open = false;
              event.currentTarget.querySelector("summary")?.focus();
            }}>
            <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 px-1.5 text-xs font-semibold">
              <SlidersHorizontal className="size-3.5 shrink-0" aria-hidden="true" />
              <span>เครื่องมือและตั้งค่า</span>
              <span className={`${workspace.toolsHint} ml-auto text-[11px] text-slate-400`}>{openToolsHint}</span>
              <ChevronRight className={`${workspace.disclosureArrow} size-3 shrink-0`} aria-hidden="true" />
            </summary>
            <div className="grid gap-2 pb-0.5 pt-1 sm:grid-cols-2">
              {toolGroups.map(({ title, ids }) => (
                <div key={title} role="group" aria-label={title} className="min-w-0">
                  <p aria-hidden="true" className="px-2.5 text-[11px] font-semibold text-slate-400">{title}</p>
                  <div className="grid grid-cols-2 gap-0.5 sm:grid-cols-1">
                    {ids.map((id) => renderMobileItem(id, false))}
                  </div>
                </div>
              ))}
            </div>
          </details>
        </nav>);

  return (
    <div className={`${workspace.cityShell} flex lg:h-full w-full bg-surface-canvas text-slate-100 font-body lg:overflow-hidden min-h-0`}>
      {/* ===================================================================== */}
      {/* 1. LEFT AUTHENTIC SIDEBAR (Matching reference site)                   */}
      {/* ===================================================================== */}
      <aside
        className={`${workspace.chrome} ${workspace.citySidebar} doh-readable select-none relative hidden shrink-0 flex-col bg-surface-panel border-r border-surface text-white lg:flex ${isSidebarCollapsed ? "w-[4.5rem] transition-[width] duration-200" : ""}`}
        style={{ width: isSidebarCollapsed ? "4.5rem" : sidebarWidth }}
      >
        {/* Sidebar Header: persistent icon-only disclosure, even in icon-rail mode. */}
        <div className={`flex h-16 items-center border-b border-surface gap-2 ${isSidebarCollapsed ? "justify-center px-2" : "px-3"}`}>
          {!isSidebarCollapsed && (
            <>
              {systemData.systemSettings?.logoUrl ? (
                <img src={systemData.systemSettings.logoUrl} alt="Logo" className="h-8 w-8 shrink-0 rounded-lg object-contain" />
              ) : (
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white/10">
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                </span>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold leading-snug text-white">แขวงทางหลวงปัตตานี</p>
                <p className="truncate text-xs">พื้นที่จัดการเหตุการณ์</p>
              </div>
            </>
          )}
          <button type="button"
            onClick={() => { setIsSidebarCollapsed(!isSidebarCollapsed); onWorkspaceResize(); }}
            className="hdms-map-control min-h-11 min-w-11 shrink-0 flex items-center justify-center rounded-lg transition cursor-pointer"
            title={isSidebarCollapsed ? "ขยายเมนู" : "ย่อเมนู"}
            aria-label={isSidebarCollapsed ? "ขยายเมนู" : "ย่อเมนู"}
            aria-expanded={!isSidebarCollapsed} aria-controls="admin-workspace-navigation">
            {isSidebarCollapsed
              ? <PanelLeftOpen className="w-5 h-5" aria-hidden="true" />
              : <PanelLeftClose className="w-5 h-5" aria-hidden="true" />}
          </button>
        </div>

        {/* Sidebar Nav Items */}
        <nav id="admin-workspace-navigation" aria-label="เมนูระบบจัดการ" className="flex-1 overflow-y-auto p-3">
          {navGroups.map((group, groupIndex) => (
            <div key={group.title} className={groupIndex === 0 ? "" : "mt-4"}>
              {isSidebarCollapsed ? (
                groupIndex > 0 && <div aria-hidden="true" className="mx-3 mb-3 border-t border-surface" />
              ) : (
                <p className="px-2.5 pb-1.5 text-xs font-semibold tracking-normal leading-snug text-slate-400">{group.title}</p>
              )}
              <div className="space-y-1">
                {group.ids.map(getNavItem).map((item) => {
                  const Icon = item.icon;
                  const isActive = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={item.label}
                      aria-label={item.label}
                      aria-current={isActive ? "page" : undefined}
                      aria-describedby={item.badge ? countId("desktop", item.id) : undefined}
                      onClick={() => openWorkspace(item.id, true)}
                      className={`flex w-full items-center rounded-xl p-[0.833em] text-left transition cursor-pointer ${isActive
                          ? "bg-amber-500 text-slate-950 font-bold shadow-md"
                          : "text-slate-300 hover:bg-surface-card hover:text-white"
                        }`}
                    >
                      <Icon className={`w-5 h-5 shrink-0 ${isActive ? "text-slate-950" : "text-amber-400"}`} aria-hidden="true" />
                      {!!item.badge && <span id={countId("desktop", item.id)} className="sr-only">{describeCount(item)}</span>}
                      {!isSidebarCollapsed && (
                        <div className="ml-3 min-w-0 flex-1">
                          <div className="flex items-center justify-between">
                            <p className="truncate text-xs font-heading font-bold tracking-normal leading-snug">{item.label}</p>
                            {item.badge !== undefined && item.badge > 0 && (
                              <span className={workspace.navCount} aria-hidden="true">
                                {item.badge > 99 ? "99+" : item.badge}
                              </span>
                            )}
                          </div>
                          <p
                            className={`truncate text-[0.75rem] ${isActive ? "text-slate-800" : "text-slate-400"
                              }`}
                          >
                            {item.subLabel}
                          </p>
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Sidebar Footer Actions */}
        <div className="p-3 border-t border-surface space-y-2">
          {!HIDE_GOVERNOR_EXECUTIVE_UI && (
            <button
              type="button"
              onClick={() => setIsDispatchModalOpen(true)}
              className="w-full flex items-center justify-center gap-2 p-2 rounded-xl bg-red-600/90 hover:bg-red-600 text-white text-xs font-heading font-bold shadow transition"
              title="ออกรายงานเสนอผู้ว่าฯ (ด่วนที่สุด)"
            >
              <FileText className="w-4 h-4 shrink-0" />
              {!isSidebarCollapsed && <span>รายงานผู้ว่าฯ ด่วน</span>}
            </button>
          )}

        </div>
        {!isSidebarCollapsed && (
          <div
            role="separator"
            aria-label="ปรับความกว้างแถบเมนู"
            aria-orientation="vertical"
            aria-valuemin={220}
            aria-valuemax={440}
            aria-valuenow={sidebarWidth}
            tabIndex={0}
            title="ลากเพื่อปรับความกว้างเมนู หรือใช้ปุ่มลูกศรซ้ายขวา"
            onPointerDown={startSidebarResize}
            onPointerMove={moveSidebarResize}
            onPointerUp={stopSidebarResize}
            onPointerCancel={stopSidebarResize}
            onLostPointerCapture={stopSidebarResize}
            onKeyDown={(event) => {
              if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                event.preventDefault();
                setSidebarWidth((width) => Math.min(440, Math.max(220, width + (event.key === "ArrowRight" ? 16 : -16))));
                onWorkspaceResize();
              }
            }}
            className="absolute right-0 top-0 z-30 h-full w-2 translate-x-1/2 cursor-col-resize touch-none bg-transparent hover:bg-amber-400/40 focus-visible:bg-amber-400/40 focus-visible:outline-none"
          />
        )}
      </aside>

      {/* ===================================================================== */}
      {/* 2. MAIN WORKING PANE                                                  */}
      {/* ===================================================================== */}
      <section ref={columnRef} data-collapsed={isPaneCollapsed ? "true" : "false"} data-map-hidden={desktopMapHidden ? "true" : "false"} data-editor={editorSession ? "true" : "false"}
        style={{ "--hdms-data-height": renderedDataPercent + "%", "--hdms-editor-width": editorWidth + "%" } as React.CSSProperties}
        className={`${workspace.cityColumn} flex flex-col flex-1 min-w-0 min-h-0 lg:h-full`}>
        {editorSession && !mobileMapActive && mobileNavPanel}
        <div ref={upperRef} className={workspace.cityUpper}>
          {mapPane}
          {editorSession && <>
            <section ref={editorPaneRef} tabIndex={-1} aria-label="แบบฟอร์มจัดการข้อมูล"
              className={`${workspace.cityEditorPane} doh-form min-w-0 lg:min-h-0 ${mobileMapActive ? "hidden lg:block" : "block"}`}>
              <button type="button" className="mb-2 min-h-11 rounded-lg border border-surface bg-surface-panel px-3 text-xs font-bold"
                onClick={() => { if (floodExitGuard.current) floodExitGuard.current(restoreRegistryFocus); else restoreRegistryFocus(); }}>
                กลับไปที่รายการ
              </button>
              {editorPanel}
            </section>
            {!desktopMapHidden && <div role="separator" aria-label="ปรับความกว้างฟอร์มและแผนที่"
              aria-orientation="vertical" aria-valuemin={35} aria-valuemax={65} aria-valuenow={Math.round(editorWidth)}
              tabIndex={0} className={`${workspace.cityEditorSplitter} hidden lg:flex items-center justify-center touch-none cursor-col-resize`}
              onPointerDown={event => {
                const width = upperRef.current?.clientWidth ?? 0;
                if (!width) return;
                event.preventDefault(); editorDrag.current = { startX: event.clientX, width, startPercent: editorWidth };
                event.currentTarget.setPointerCapture(event.pointerId);
              }}
              onPointerMove={event => { const drag = editorDrag.current; if (drag) resizeEditor(drag.startPercent + 100 * (event.clientX - drag.startX) / drag.width); }}
              onPointerUp={() => { editorDrag.current = null; onWorkspaceResize(); }}
              onPointerCancel={() => { editorDrag.current = null; onWorkspaceResize(); }}
              onLostPointerCapture={() => { editorDrag.current = null; }}
              onKeyDown={event => {
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                event.preventDefault(); resizeEditor(editorWidth + (event.key === "ArrowRight" ? 5 : -5));
              }}><span aria-hidden="true" /></div>}
          </>}
        </div>
        {!isPaneCollapsed && (!desktopMapHidden || editorSession) && (
          <div role="separator" aria-orientation="horizontal" aria-controls="admin-map-workspace-pane"
            aria-label="ลากเพื่อปรับความสูงแผงข้อมูลและแผนที่"
            aria-valuemin={minDataPercent} aria-valuemax={maxDataPercent} aria-valuenow={Math.round(renderedDataPercent)}
            tabIndex={0} onPointerDown={startDataResize} onPointerMove={moveDataResize}
            onPointerUp={stopDataResize} onPointerCancel={stopDataResize} onLostPointerCapture={stopDataResize}
            onKeyDown={(event) => {
              if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
              event.preventDefault();
              setDataPercent(clampDataPercent(renderedDataPercent + (event.key === "ArrowUp" ? 5 : -5)));
              onWorkspaceResize();
            }}
            className={`${workspace.citySplitter} hidden lg:flex cursor-row-resize touch-none items-center justify-center`}>
            <span aria-hidden="true" />
          </div>
        )}
      <main id="admin-map-workspace-pane" ref={dataPaneRef}
        className={`${workspace.cityDataPane} doh-readable select-none flex-1 flex-col min-w-0 min-h-[72dvh] lg:min-h-0 overflow-hidden bg-surface-canvas ${mobileMapActive ? "hidden" : "flex"} ${isPaneCollapsed ? "lg:hidden" : "lg:flex"}`}>
        {!editorSession && mobileNavPanel}

        {/* Scrollable Tab Workspace (do not use layout/paint containment so fixed modals stay viewport-centered) */}
        <div ref={adminTabBody} className={`doh-form flex-1 min-w-0 lg:min-h-0 overflow-y-auto p-3 sm:p-5 lg:p-6 ${activeTab !== "projects" ? workspace.canvas : ""}`}>
          {/* TAB 1: System Settings */}
          {activeTab === "system" && (
            <SystemSettingsTab
              systemData={systemData}
              onDataRefresh={() => onDataRefresh("static")}
              onToast={onToast}
              showConfirmModal={showConfirmModal}
              showSuccessModal={showSuccessModal}
              adminPickMode={adminPickMode}
              setAdminPickMode={setAdminPickMode}
              pickedCoordinate={pickedCoordinate}
              onOfficeEditModeChange={onOfficeEditModeChange}
            />
          )}

          {activeTab === "map" && !editorSession && editorPanel}

          {/* TAB 3: Incident Registry & CSV */}
          {activeTab === "incidents" && (
            <IncidentRegistryTab
              onMapRouteIdsChange={onFloodMapIdsChange}
              systemData={systemData}
              onDataRefresh={onDataRefresh}
              onToast={onToast}
              showConfirmModal={showConfirmModal}
              showSuccessModal={showSuccessModal}
              onEditFlood={id => openRegistryEditor("FLOOD", id)}
              onAddFlood={ctx => openRegistryEditor("FLOOD", undefined, ctx)}
            />
          )}

          {/* TAB 4: Detour Routes Management */}
          {activeTab === "detours" && (
            <DetourManagementTab
              onMapRouteIdsChange={onDetourMapIdsChange}
              systemData={systemData}
              onDataRefresh={onDataRefresh}
              onToast={onToast}
              showConfirmModal={showConfirmModal}
              showSuccessModal={showSuccessModal}
              showErrorModal={showErrorModal}
              onEditDetourOnMap={id => openRegistryEditor("DETOUR", id)}
              onAddDetour={() => openRegistryEditor("DETOUR")}
              onFocusCoordinates={onFocusCoordinates}
            />
          )}

          {/* TAB 5: GIS Data Import & Highway Layers */}
          {activeTab === "routes" && (
            <GisDataImportTab
              systemData={systemData}
              lineStyles={systemData.mapStyles || DEFAULT_MAP_STYLES}
              onDataRefresh={() => onDataRefresh("static")}
              onToast={onToast}
              showConfirmModal={showConfirmModal}
              showSuccessModal={showSuccessModal}
              showErrorModal={showErrorModal}
              setIncomingGisLines={setIncomingGisLines}
              adminPickMode={adminPickMode}
              setAdminPickMode={setAdminPickMode}
              pickedCoordinate={pickedCoordinate}
              draftCoordinates={draftCoordinates}
              setDraftCoordinates={setDraftCoordinates}
              draftWaypoints={draftWaypoints}
              setDraftWaypoints={setDraftWaypoints}
              draftReverseCoordinates={draftReverseCoordinates}
              setDraftReverseCoordinates={setDraftReverseCoordinates}
              draftReverseWaypoints={draftReverseWaypoints}
              setDraftReverseWaypoints={setDraftReverseWaypoints}
              draftDirectionMeta={draftDirectionMeta}
              setDraftDirectionMeta={setDraftDirectionMeta}
              onDraftModeChange={onDraftModeChange}
              setDraftPickMarkers={setDraftPickMarkers}
              vertexEvent={vertexEvent}
              onVertexEditChange={onVertexEditChange}
            />
          )}

          {/* TAB 5: Line Styling & SVG Studio */}
          {activeTab === "style" && (
            <LineStylingTab
              systemData={systemData}
              onDataRefresh={() => onDataRefresh("static")}
              onToast={onToast}
              showSuccessModal={showSuccessModal}
            />
          )}

          {/* TAB 6: Governor & Mitigation Projects */}
          {activeTab === "projects" && (
            <GovernorProjectsTab
              systemData={systemData}
              onDataRefresh={onDataRefresh}
              onToast={onToast}
              setIsDispatchModalOpen={setIsDispatchModalOpen}
              showConfirmModal={showConfirmModal}
              showSuccessModal={showSuccessModal}
            />
          )}

          {activeTab === "jobs" && <ExternalJobsTab onToast={onToast} />}
        </div>
      </main>
      </section>

      {/* Official Governor Dispatch Modal */}
      <OfficialReportDispatchModal
        isOpen={isDispatchModalOpen}
        onClose={() => setIsDispatchModalOpen(false)}
        systemData={systemData}
      />

      {/* Global Status Modal */}
      <AnimatedStatusModal
        isOpen={modalState.isOpen}
        type={modalState.type}
        title={modalState.title}
        message={modalState.message}
        onConfirm={modalState.onConfirm}
        confirmLabel={modalState.confirmLabel}
        cancelLabel={modalState.cancelLabel}
        onClose={() => setModalState((prev) => ({ ...prev, isOpen: false }))}
      />
    </div>
  );
}
