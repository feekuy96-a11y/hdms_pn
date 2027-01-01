"use client";

import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import "leaflet/dist/leaflet.css";
import { mountPublishedClosureOverlay, type PublishedClosureOverlay } from "./published-closure-overlay";
import type { LatLng, Polyline } from "leaflet";
import { SystemDataPayload, DetourRoute } from "@/db/default-data";
import { APP_CONFIG, DEFAULT_MAP_STYLES } from "@/lib/constants";
import { getLinkedEventsForDetour } from "@/lib/event-detour-links";
import { MAP_BASE_LABELS, MapLegendOverlay, type MapBaseKey, type MapSidePaneControl } from "./MapLegendOverlay";
import { longdoVectorKey, readCombinedBasemapMode, readLongdoVectorPreview, shouldPrewarmLongdoVector, stageLongdoVector, type LongdoVectorProfile, type LongdoVectorStage } from "./stage-longdo-v3";
import { LongdoPublicPlaceControl } from "./LongdoPublicPlaceControl";
import { LONGDO_PLACES_AVAILABLE } from "@/lib/longdo-public-places";
import { MapCurrentWeatherCard } from "./MapCurrentWeatherCard";
import { MapWeatherHistory } from "./MapWeatherHistory";
import { WEATHER_LIVE_TEST_PARAM, WEATHER_PUBLIC_ENABLED, WEATHER_TEST_ENABLED } from "@/lib/map-current-weather";
import {
  escapeHtml,
  isFloodLineVisibleOnCurrentMap,
  toLeafletLatLng,
  EMPTY_COORDS,
  EMPTY_LINES,
  EMPTY_PICK_MARKERS,
  MAX_VISIBLE_SHIELDS,
  type FloodLineEntry,
  type AnimatedLineEntry,
  routeCodeOf,
  routeNameOf,
  geoJsonFeatures,
  dashArrayFor,
  bindSharedMapPopup,
  openSharedHighwayPopup,
  buildHighwayShieldPopupHtml,
  buildOfficePopupHtml,
} from "./longdo-map-popups";
import {
  collectCriticalHighwayRouteNos,
  collectHighwayShieldCandidates,
  collectLegendRoutes,
  resolveHighwayForegroundStyle,
  shouldShowHighwayFeature,
} from "./longdo-layer-builders";
import { renderDirectionalArrows } from "./longdo-arrow-layer";
import { installRouteMotion } from "./longdo-route-motion";
import { HIGHWAY_MOTION_MIN_ZOOM, routeMotionEffect, routeMotionSpeedPercent } from "@/lib/route-motion";
import { renderVertexEditHandles } from "./longdo-vertex-handles";
import { renderDraftAndConflictLayer, type SavedRouteEditReference } from "./longdo-draft-layer";
import { installSharedPathOrder } from "./shared-path-order";
import { useLongdoFocusLayer } from "./useLongdoFocusLayer";
import { useAdministrativeBoundaries } from "./useAdministrativeBoundaries";
import { useLongdoPopupBridge, useLongdoRouteLayers } from "./useLongdoRouteLayers";
import {
  type GisFocusDirection,
  type GisFocusState,
  type GisFocusViewportSnapshot,
} from "@/lib/gis-focus-mode";

export interface GisMapViewportApi {
  getViewport: () => GisFocusViewportSnapshot | null;
  restoreViewport: (viewport: GisFocusViewportSnapshot) => void;
  closePopup: () => void;
}

export { isFloodLineVisibleOnCurrentMap } from "./longdo-map-popups";

const EMPTY_IDS: string[] = [];

export interface MapVisibleIncidentSummary {
  /** One row per rendered flood pin, with only report IDs matching the map mask. */
  floodPointIds: string[][];
  detourCount: number;
}

interface LongdoGisMapProps {
  systemData: SystemDataPayload;
  initialBasemap?: "longdo" | "road";
  selectedFloodId: string;
  onSelectFlood: (id: string) => void;
  onOpenFloodDetours?: (id: string) => void;
  onSelectDetour?: (detour: DetourRoute, endpointDirection?: GisFocusDirection) => void;
  adminPickMode?: string | null;
  onCoordinatePicked?: (lat: number, lon: number, mode: string) => void;
  savedEditReference?: SavedRouteEditReference | null;
  isolateRouteDraft?: boolean;
  showMapExtras?: boolean;
  draftCoordinates?: [number, number][];
  draftReverseCoordinates?: [number, number][];
  draftWaypoints?: [number, number][];
  draftReverseWaypoints?: [number, number][];
  detourTurnDirection?: "FORWARD" | "REVERSE";
  onInspectDraftDetour?: () => void;
  onDismissDraftDetour?: () => void;
  detourTurnMarkers?: import("@/lib/detour-turn-preview").DetourTurnPoint[];
  draftPickMarkers?: { lat: number; lon: number; label: string; mode: string; draggable?: boolean }[];
  draftDirectionMeta?: "TWO_WAY" | "FORWARD" | "REVERSE" | "UNKNOWN";
  draftConflictPoints?: [number, number][];
  onWaypointDragged?: (index: number, newCoord: [number, number]) => void;
  onReverseWaypointDragged?: (index: number, newCoord: [number, number]) => void;
  /** Freeform line editor (Google My Maps style): show draggable handles on every vertex of the draft line. */
  vertexEditable?: boolean;
  vertexEditCoordinates?: [number, number][];
  onVertexMoved?: (index: number, newCoord: [number, number]) => void;
  onVertexInserted?: (index: number, coord: [number, number]) => void;
  onVertexClicked?: (index: number, via: "click" | "contextmenu") => void;
  onOfficeDragged?: (officeId: string, newPosition: { lat: number; lon: number }) => void;
  editableOfficeId?: string | null;
  draftMode?: "FLOOD" | "DETOUR";
  focusCoordinates?: [number, number] | null;
  fitPreviewCoordinates?: [number, number][];
  publishedClosureOverlay?: PublishedClosureOverlay;
  incomingGisLines?: [number, number][][];
  className?: string;
  publicMode?: boolean;
  publicStatusSummary?: React.ReactNode;
  onPublicMapSummaryChange?: (summary: MapVisibleIncidentSummary) => void;
  suspendRouteFiltering?: boolean;
  registryRoutes?: Pick<SystemDataPayload, "floodRoutes" | "detourRoutes">;
  isSidebarCollapsed?: boolean;
  sidePaneControl?: MapSidePaneControl;
  /** Public-list filter: keep non-matching safety routes visible but de-emphasized. */
  highlightFloodIds?: string[];
  highlightDetourIds?: string[];
  isFilterActive?: boolean;
  searchQuery?: string;
  highlightHighwayRouteNos?: string[];
  activeCardFocus?: { floodIds: string[]; detourIds: string[]; highwayRouteNos: string[] } | null;
  /** Shared GIS Focus Mode state (Presentation Override on the existing Map Instance). */
  gisFocus?: GisFocusState | null;
  publicFocusReadReady?: boolean;
  /** Imperative viewport snapshot/restore bridge for Shared GIS Focus Mode. */
  mapViewportApiRef?: React.MutableRefObject<GisMapViewportApi | null>;
  /** Enter Shared GIS Focus Mode directly from flood map popup. */
  onFocusFloodOnMap?: (floodId: string) => void;
  /** Enter Shared GIS Focus Mode directly from detour map popup. */
  onFocusDetourOnMap?: (detourId: string, direction: GisFocusDirection) => void;
}

// A deliberate per-document opt-in, never stored or selected by default.
function readTerrainPreview(): boolean {
  if (typeof window === "undefined" || process.env.NEXT_PUBLIC_HDMS_OPEN_TOPO_MAP_ENABLED === "0") return false;
  const previews = new URLSearchParams(window.location.search).getAll("preview");
  return readCombinedBasemapMode() || (previews.length === 1 && previews[0] === "opentopomap");
}
const noTerrainPreview = () => false;
const subscribeTerrainPreview = () => () => {};

export function LongdoGisMap({
  systemData,
  initialBasemap = "longdo",
  selectedFloodId,
  onSelectFlood,
  onOpenFloodDetours,
  onSelectDetour,
  adminPickMode = null,
  onCoordinatePicked,
  savedEditReference,
  isolateRouteDraft = false, showMapExtras = true,
  draftCoordinates = EMPTY_COORDS,
  draftReverseCoordinates = EMPTY_COORDS,
  draftWaypoints = EMPTY_COORDS,
  draftReverseWaypoints = EMPTY_COORDS,
  detourTurnDirection, onInspectDraftDetour, onDismissDraftDetour,
  detourTurnMarkers,
  draftPickMarkers = EMPTY_PICK_MARKERS,
  draftDirectionMeta = "TWO_WAY",
  draftConflictPoints = EMPTY_COORDS,
  onWaypointDragged,
  onReverseWaypointDragged,
  vertexEditable = false,
  vertexEditCoordinates,
  onVertexMoved,
  onVertexInserted,
  onVertexClicked,
  onOfficeDragged,
  editableOfficeId = null,
  draftMode = "FLOOD",
  focusCoordinates = null,
  fitPreviewCoordinates,
  publishedClosureOverlay,
  incomingGisLines = EMPTY_LINES,
  className = "h-full w-full",
  publicMode = false,
  publicStatusSummary,
  onPublicMapSummaryChange,
  suspendRouteFiltering,
  registryRoutes,
  isSidebarCollapsed = false,
  sidePaneControl,
  highlightFloodIds = EMPTY_IDS,
  highlightDetourIds = EMPTY_IDS,
  isFilterActive = false,
  searchQuery = "",
  highlightHighwayRouteNos = EMPTY_IDS,
  activeCardFocus = null,
  gisFocus = null,
  publicFocusReadReady,
  mapViewportApiRef,
  onFocusFloodOnMap,
  onFocusDetourOnMap,
}: LongdoGisMapProps) {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const leafletMapRef = useRef<any>(null);
  const leafletRef = useRef<any>(null);
  const rendererRef = useRef<any>(null);
  const highwayGroupRef = useRef<any>(null);
  const highwayMotionLinesRef = useRef<Record<"primary" | "secondary", Polyline[]>>({ primary: [], secondary: [] });
  const highwayFeatureKeysRef = useRef(new WeakMap<object, string>());
  const shieldGroupRef = useRef<any>(null);
  const detourGroupRef = useRef<any>(null);
  const floodGroupRef = useRef<any>(null);
  const draftGroupRef = useRef<any>(null);
  const arrowGroupRef = useRef<any>(null);
  const draftLineRef = useRef<any>(null);
  const revDraftLineRef = useRef<any>(null);
  const vertexGroupRef = useRef<any>(null);
  const officeGroupRef = useRef<any>(null);
  const focusGroupRef = useRef<any>(null);
  const isProgrammaticMoveRef = useRef(false);
  const userInteractedDuringFocusRef = useRef(false);
  const lastFittedRequestIdRef = useRef<number>(0);
  const floodLinesRef = useRef<Record<string, FloodLineEntry & { baseOpacity: number; filterOpacity: number }>>({});
  const detourLinesRef = useRef<Array<AnimatedLineEntry & { id: string; filterOpacity: number }>>([]);
  const userLocationMarkerRef = useRef<any>(null);
  const baseLayersRef = useRef<Partial<Record<MapBaseKey, import("leaflet").TileLayer>>>({});
  const initialBasemapRef = useRef(initialBasemap);
  const currentBaseKeyRef = useRef<MapBaseKey>(initialBasemap);
  const cancelBaseMapLoadRef = useRef<(() => void) | null>(null);
  const stopLongdoVectorRef = useRef<LongdoVectorStage | null>(null);
  const warmLongdoVectorRef = useRef<LongdoVectorStage | null>(null);
  const preventLongdoWarmupRef = useRef(false);

  const terrainPreview = useSyncExternalStore(subscribeTerrainPreview, readTerrainPreview, noTerrainPreview);
  const longdoVectorPreview = useSyncExternalStore(subscribeTerrainPreview, readLongdoVectorPreview, noTerrainPreview);
  const combinedBasemapPreview = useSyncExternalStore(subscribeTerrainPreview, readCombinedBasemapMode, noTerrainPreview);
  const [activeBaseMap, setActiveBaseMap] = useState<MapBaseKey>(initialBasemap);
  const [pendingBaseMap, setPendingBaseMap] = useState<MapBaseKey | null>(null);
  const [baseMapStatus, setBaseMapStatus] = useState<string | null>(null);
  const [isLayerControlCollapsed, setIsLayerControlCollapsed] = useState(true);
  const [weatherLiveTest, setWeatherLiveTest] = useState(false);
  const [weatherMapLocation, setWeatherMapLocation] = useState<{ latitude: number; longitude: number } | null>(null);
  useEffect(() => {
    if (publicMode) setWeatherLiveTest(new URLSearchParams(window.location.search).get(WEATHER_LIVE_TEST_PARAM) === "1");
  }, [publicMode]);
  const [mapReady, setMapReady] = useState(false);
  const [isMapPopupOpen, setIsMapPopupOpen] = useState(false);
  const [activePopupEntity, setActivePopupEntity] = useState<{ type: "HIGHWAY" | "FLOOD" | "DETOUR"; id: string } | null>(null);
  const routeFilteringEnabled = publicMode || suspendRouteFiltering === false;

  useEffect(() => {
    if (suspendRouteFiltering) leafletMapRef.current?.closePopup();
  }, [suspendRouteFiltering]);
  const [currentZoom, setCurrentZoom] = useState<number>(APP_CONFIG.DEFAULT_ZOOM);
  const [forceShowAllHighways, setForceShowAllHighways] = useState(false);
  const isFocusMode = gisFocus?.status === "focused";
  const administrativeBoundaries = useAdministrativeBoundaries(mapReady && !isFocusMode, leafletMapRef, leafletRef);
  const [showFloodLayer, setShowFloodLayer] = useState(true);
  const [detourDisplayMode, setDetourDisplayMode] = useState<"GROUPED" | "DIRECTIONS">("GROUPED");
  const [floodDisplayMode, setFloodDisplayMode] = useState<"SEGMENTS" | "EVENTS">("EVENTS");
  const [showDetourLayer, setShowDetourLayer] = useState(true);
  const adminDraftIsolation = !publicMode && isolateRouteDraft;
  const showOverviewRoutes = !isFocusMode && !adminDraftIsolation;
  const effectiveShowFloodLayer = showOverviewRoutes && showFloodLayer;
  const effectiveShowDetourLayer = showOverviewRoutes && showDetourLayer;
  const [showMainHwy, setShowMainHwy] = useState(true);
  const [showSecHwy, setShowSecHwy] = useState(true);
  const [showHighwayShields, setShowHighwayShields] = useState(true);
  const [showOffices, setShowOffices] = useState(true);
  const effectiveShowMainHwy = showOverviewRoutes && showMainHwy;
  const effectiveShowSecHwy = showOverviewRoutes && showSecHwy;
  const effectiveShowHighwayShields = showOverviewRoutes && showHighwayShields;
  const effectiveShowOffices = isFocusMode ? false : showOffices;
  const [showRoadLabels, setShowRoadLabels] = useState(true);
  const [legendRouteList, setLegendRouteList] = useState<"MAIN_HIGHWAY" | "SECOND_HIGHWAY" | null>(null);
  const [animationsEnabled, setAnimationsEnabled] = useState(true);
  const [isLocating, setIsLocating] = useState(false);
  const [locationStatus, setLocationStatus] = useState<string | null>(null);
  const [previewPointPhoto, setPreviewPointPhoto] = useState<{ url: string; title: string } | null>(null);

  const mapStyles = systemData.mapStyles || DEFAULT_MAP_STYLES;
  const legendRoutes = (type: "MAIN_HIGHWAY" | "SECOND_HIGHWAY") =>
    collectLegendRoutes(systemData.highwayLayers, type);

  // Sync dynamic CSS variables on root when mapStyles update
  useEffect(() => {
    if (typeof document !== "undefined") {
      const root = document.documentElement;
      const styles = systemData.mapStyles || DEFAULT_MAP_STYLES;
      if (styles.flood?.color) root.style.setProperty("--doh-color-flood", styles.flood.color);
      if (styles.detour?.color) root.style.setProperty("--doh-color-detour", styles.detour.color);
      if (styles.primary?.color) root.style.setProperty("--doh-color-primary", styles.primary.color);
      if (styles.secondary?.color) root.style.setProperty("--doh-color-secondary", styles.secondary.color);
    }
  }, [systemData.mapStyles]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const syncAnimationState = () => setAnimationsEnabled(!document.hidden && !media.matches);
    syncAnimationState();
    document.addEventListener("visibilitychange", syncAnimationState);
    media.addEventListener?.("change", syncAnimationState);
    return () => {
      document.removeEventListener("visibilitychange", syncAnimationState);
      media.removeEventListener?.("change", syncAnimationState);
    };
  }, []);

  // Sync refs to avoid stale closures in Leaflet events
  const dismissDraftTurnRef = useRef(onDismissDraftDetour);
  dismissDraftTurnRef.current = onDismissDraftDetour;
  const inspectDraftTurnRef = useRef(onInspectDraftDetour);
  inspectDraftTurnRef.current = onInspectDraftDetour;
  const adminPickModeRef = useRef(adminPickMode);
  adminPickModeRef.current = adminPickMode;
  const onCoordinatePickedRef = useRef(onCoordinatePicked);
  onCoordinatePickedRef.current = onCoordinatePicked;
  const onWaypointDraggedRef = useRef(onWaypointDragged);
  onWaypointDraggedRef.current = onWaypointDragged;
  const onReverseWaypointDraggedRef = useRef(onReverseWaypointDragged);
  onReverseWaypointDraggedRef.current = onReverseWaypointDragged;
  const onOfficeDraggedRef = useRef(onOfficeDragged);
  onOfficeDraggedRef.current = onOfficeDragged;
  const onVertexMovedRef = useRef(onVertexMoved);
  onVertexMovedRef.current = onVertexMoved;
  const onVertexInsertedRef = useRef(onVertexInserted);
  onVertexInsertedRef.current = onVertexInserted;
  const onVertexClickedRef = useRef(onVertexClicked);
  onVertexClickedRef.current = onVertexClicked;
  const onSelectFloodRef = useRef(onSelectFlood);
  onSelectFloodRef.current = onSelectFlood;
  const onOpenFloodDetoursRef = useRef(onOpenFloodDetours);
  onOpenFloodDetoursRef.current = onOpenFloodDetours;
  const onSelectDetourRef = useRef(onSelectDetour);
  onSelectDetourRef.current = onSelectDetour;
  const onFocusFloodOnMapRef = useRef(onFocusFloodOnMap);
  onFocusFloodOnMapRef.current = onFocusFloodOnMap;
  const onFocusDetourOnMapRef = useRef(onFocusDetourOnMap);
  onFocusDetourOnMapRef.current = onFocusDetourOnMap;
  const selectedFloodIdRef = useRef(selectedFloodId);
  selectedFloodIdRef.current = selectedFloodId;
  const systemDataRef = useRef(systemData);
  systemDataRef.current = systemData;

  // Global popup handlers for direction toggling, opening modal, focusing map, and Google Maps navigation
  useLongdoPopupBridge({
    leafletMapRef,
    leafletRef,
    systemDataRef,
    onSelectFloodRef,
    onOpenFloodDetoursRef,
    onSelectDetourRef,
    setPreviewPointPhoto,
  });

  // Route flood & detour popup "ดูตำแหน่งบนแผนที่" actions into Shared GIS Focus Mode when provided
  useEffect(() => {
    const prevFocusFlood = (window as any).__focusFloodOnMap;
    (window as any).__focusFloodOnMap = (id: string) => {
      if (onFocusFloodOnMapRef.current) {
        leafletMapRef.current?.closePopup?.();
        onFocusFloodOnMapRef.current(id);
        return;
      }
      prevFocusFlood?.(id);
    };

    const container = mapContainerRef.current;
    const handlePopupFocusClick = (evt: Event) => {
      if (!onFocusDetourOnMapRef.current) return;
      const target = evt.target as HTMLElement | null;
      const detailBtn = target?.closest?.(".doh-detour-detail-btn") as HTMLButtonElement | null;
      if (!detailBtn) return;
      const popupRoot = detailBtn.closest?.(".doh-detour-popup") as HTMLElement | null;
      if (!popupRoot) return;
      const onclickAttr = detailBtn.getAttribute("onclick") || "";
      const match = onclickAttr.match(/__openDetourModal\((['"])([^'"]+)\1\)/);
      const rawId = match?.[2];
      if (!rawId) return;
      const detour = (systemDataRef.current.detourRoutes || []).find(
        (d) => d.id === rawId || escapeHtml(d.id) === rawId
      );
      const detourId = detour?.id ?? rawId;
      const isReverse = Boolean(
        popupRoot.querySelector('button[id^="detour-btn-rev-"][aria-pressed="true"]')
      );
      evt.preventDefault();
      evt.stopPropagation();
      leafletMapRef.current?.closePopup?.();
      onFocusDetourOnMapRef.current(detourId, isReverse ? "REVERSE" : "FORWARD");
    };

    container?.addEventListener("click", handlePopupFocusClick, true);
    return () => {
      container?.removeEventListener("click", handlePopupFocusClick, true);
      if (prevFocusFlood) {
        (window as any).__focusFloodOnMap = prevFocusFlood;
      } else {
        delete (window as any).__focusFloodOnMap;
      }
    };
  }, []);

  // 1. Initialize Leaflet Map Instance
  useEffect(() => {
    let isMounted = true;
    let stopPathOrder: (() => void) | undefined;
    const initialResizeTimers: ReturnType<typeof setTimeout>[] = [];

    async function initMap() {
      if (typeof window === "undefined" || !mapContainerRef.current) return;
      if (leafletMapRef.current) return;

      try {
        const leafletModule = await import("leaflet");
        const L = (leafletModule as any).default?.map
          ? (leafletModule as any).default
          : (leafletModule as any);

        if (!isMounted || !mapContainerRef.current) return;

        const sharedRenderer = L.canvas({ padding: 0.5, tolerance: 10 });

        // Clean up previous leaflet id on DOM element to prevent "Map container is already initialized" error
        if ((mapContainerRef.current as any)._leaflet_id) {
          delete (mapContainerRef.current as any)._leaflet_id;
        }

        const map = L.map(mapContainerRef.current, {
          center: [APP_CONFIG.DEFAULT_CENTER.lat, APP_CONFIG.DEFAULT_CENTER.lon],
          zoom: APP_CONFIG.DEFAULT_ZOOM,
          zoomControl: false,
          fadeAnimation: false,
          // One shared canvas renderer for every vector layer (created once, never per redraw).
          renderer: sharedRenderer,
        });

        const longdoKey = process.env.NEXT_PUBLIC_LONGDO_MAP_KEY || process.env.NEXT_PUBLIC_HDMS_LONGDO_PLACES_KEY;

        const baseLayers = {
          road: L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
            maxZoom: 19,
            attribution: "© OpenStreetMap • ขท.ปัตตานี",
          }),
          sat: L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
            maxZoom: 19,
            attribution: "Tiles © Esri • ขท.ปัตตานี",
          }),
          longdo: L.tileLayer(
            `https://ms.longdo.com/mmmap/tile.php?zoom={z}&x={x}&y={y}&key=${longdoKey}&proj=epsg3857&mode=icons`,
            {
              maxZoom: 19,
              attribution: "© Longdo Map / ขท.ปัตตานี",
            }
          ),
        };

        baseLayers[initialBasemapRef.current].addTo(map);
        baseLayersRef.current = baseLayers;
        leafletMapRef.current = map;

        leafletRef.current = L;
        rendererRef.current = sharedRenderer;
        highwayGroupRef.current = L.layerGroup().addTo(map);
        detourGroupRef.current = L.layerGroup().addTo(map);
        floodGroupRef.current = L.layerGroup().addTo(map);
        draftGroupRef.current = L.layerGroup().addTo(map);
        arrowGroupRef.current = L.layerGroup().addTo(map);
        vertexGroupRef.current = L.layerGroup().addTo(map);
        officeGroupRef.current = L.layerGroup().addTo(map);
        shieldGroupRef.current = L.layerGroup().addTo(map);
        focusGroupRef.current = L.layerGroup().addTo(map);
        stopPathOrder = installSharedPathOrder(map, L.Path, [
          detourGroupRef.current, floodGroupRef.current, focusGroupRef.current, draftGroupRef.current,
        ]);

        setCurrentZoom(map.getZoom());
        map.on("zoomend", () => {
          setCurrentZoom(map.getZoom());
        });
        map.on("dragstart zoomstart", () => {
          if (!isProgrammaticMoveRef.current) {
            userInteractedDuringFocusRef.current = true;
          }
        });

        if (mapViewportApiRef) {
          mapViewportApiRef.current = {
            getViewport: () => {
              const center = map.getCenter();
              return {
                center: [center.lng, center.lat],
                zoom: map.getZoom(),
              };
            },
            restoreViewport: (vp) => {
              isProgrammaticMoveRef.current = true;
              map.stop();
              map.setView([vp.center[1], vp.center[0]], vp.zoom, { animate: publicMode });
              window.setTimeout(() => {
                isProgrammaticMoveRef.current = false;
              }, 350);
            },
            closePopup: () => {
              map.closePopup();
            },
          };
        }

        setMapReady(true);

        // Invalidate size multiple times to ensure full canvas coverage across viewports
        [100, 300, 600, 1000].forEach((delay) => {
          initialResizeTimers.push(setTimeout(() => {
            const container = mapContainerRef.current;
            if (container && container.clientWidth > 0 && container.clientHeight > 0) map.invalidateSize();
          }, delay));
        });

        // Handle map clicks for coordinate picking
        map.on("click", (e: any) => {
          if (!adminPickModeRef.current) {
            dismissDraftTurnRef.current?.();
            return;
          }
          const lat = Number(e.latlng.lat.toFixed(6));
          const lon = Number(e.latlng.lng.toFixed(6));
          onCoordinatePickedRef.current?.(lat, lon, adminPickModeRef.current);
        });

        // Ensure popup controls and buttons respond smoothly to clicks and touch
        map.on("popupopen", (e: any) => {
          setIsMapPopupOpen(true);
          const container = e?.popup?.getElement?.();
          if (container && L?.DomEvent) {
            L.DomEvent.disableClickPropagation(container);
            L.DomEvent.disableScrollPropagation(container);
          }
        });
        map.on("popupclose", (e: any) => {
          const activePopup = (map as any)._popup;
          setIsMapPopupOpen(Boolean(activePopup && activePopup !== e?.popup && activePopup.isOpen?.()));
          queueMicrotask(() => {
            if (!(map as any)._popup?.isOpen?.()) setActivePopupEntity(null);
          });
        });
      } catch (err) {
        console.error("[LongdoGisMap] Failed to initialize Leaflet map:", err);
      }
    }

    initMap();

    return () => {
      isMounted = false;
      initialResizeTimers.forEach(clearTimeout);
      stopPathOrder?.();
      cancelBaseMapLoadRef.current?.();
      stopLongdoVectorRef.current?.();
      stopLongdoVectorRef.current = null;
      setIsMapPopupOpen(false);
      setMapReady(false);
      if (leafletMapRef.current) {
        try {
          leafletMapRef.current.remove();
        } catch (e) { }
        leafletMapRef.current = null;
      }
      leafletRef.current = null;
      rendererRef.current = null;
      highwayGroupRef.current = null;
      detourGroupRef.current = null;
      floodGroupRef.current = null;
      draftGroupRef.current = null;
      arrowGroupRef.current = null;
      draftLineRef.current = null;
      vertexGroupRef.current = null;
      officeGroupRef.current = null;
      shieldGroupRef.current = null;
      floodLinesRef.current = {};
      detourLinesRef.current = [];
      userLocationMarkerRef.current = null;
    };
  }, []);

  // Responsive Container Resize Observer & Sidebar Toggle Invalidator
  useEffect(() => {
    if (!leafletMapRef.current) return;
    const timers = [50, 150, 300, 500].map((delay) =>
      setTimeout(() => {
        const container = mapContainerRef.current;
        if (container && container.clientWidth > 0 && container.clientHeight > 0) {
          leafletMapRef.current?.invalidateSize();
        }
      }, delay)
    );
    return () => timers.forEach(clearTimeout);
  }, [isSidebarCollapsed]);

  useEffect(() => {
    if (!mapContainerRef.current || !leafletMapRef.current) return;
    const handleWindowResize = () => {
      const container = mapContainerRef.current;
      // Hidden panes stay mounted; avoid caching a zero-size viewport.
      if (container && container.clientWidth > 0 && container.clientHeight > 0) {
        leafletMapRef.current?.invalidateSize();
      }
    };
    const ro = new ResizeObserver(handleWindowResize);
    ro.observe(mapContainerRef.current);
    window.addEventListener("resize", handleWindowResize);

    return () => {
      ro.disconnect();
      window.removeEventListener("resize", handleWindowResize);
    };
  }, [mapReady]);

  useEffect(() => {
    const map = leafletMapRef.current;
    const L = leafletRef.current;
    if (!mapReady || !map || !L || !publishedClosureOverlay) return;
    return mountPublishedClosureOverlay(L, map, publishedClosureOverlay);
  }, [mapReady, publishedClosureOverlay]);

  // Wait for initialization; a read-only record may have widely separated endpoints.
  useEffect(() => {
    const map = leafletMapRef.current;
    const container = mapContainerRef.current;
    if (!mapReady || !map || !container || (!focusCoordinates && !(fitPreviewCoordinates && fitPreviewCoordinates.length >= 2))) return;
    let applied = false;
    const apply = () => {
      // A mounted but hidden admin map has a zero-size Leaflet viewport.
      // Never start a flight or compute bounds from it; replay the latest request on reveal.
      if (applied || container.clientWidth <= 0 || container.clientHeight <= 0) return;
      applied = true;
      map.invalidateSize({ pan: false, animate: false });
      map.stop();
      if (fitPreviewCoordinates && fitPreviewCoordinates.length >= 2) {
        map.fitBounds(fitPreviewCoordinates.map(toLeafletLatLng) as any, { padding: [28, 28], maxZoom: 14, animate: false });
      } else if (focusCoordinates) {
        if (publicMode) map.flyTo(toLeafletLatLng(focusCoordinates) as any, 13, { duration: 1.2 });
        else map.setView(toLeafletLatLng(focusCoordinates) as any, 13, { animate: false });
      }
    };
    apply();
    if (applied) return;
    const observer = new ResizeObserver(() => { apply(); if (applied) observer.disconnect(); });
    observer.observe(container);
    return () => observer.disconnect();
  }, [focusCoordinates, fitPreviewCoordinates, mapReady, publicMode]);

  // Coordinate editing has priority over feature inspection. The cursor is also
  // restored reliably when the operator exits the edit command.
  useEffect(() => {
    const container = leafletMapRef.current?.getContainer?.();
    if (!container) return;
    container.style.cursor = adminPickMode ? "crosshair" : "";
    if (adminPickMode) leafletMapRef.current?.closePopup?.();
    return () => { container.style.cursor = ""; };
  }, [adminPickMode]);

  // Spend no network on vector startup before the citizen's default raster
  // has a real image, its first tile batch settled, and shared map effects painted.
  useEffect(() => {
    const map = leafletMapRef.current;
    const raster = baseLayersRef.current.longdo;
    if (!publicMode || !mapReady || !map || !raster || !shouldPrewarmLongdoVector() || preventLongdoWarmupRef.current) return;
    let firstFrame = 0, secondFrame = 0, idle: number | undefined, started = false;
    const hasIdle = typeof window.requestIdleCallback === "function" && typeof window.cancelIdleCallback === "function";
    const stopWarmup = () => {
      raster.off("load", schedule);
      document.removeEventListener("visibilitychange", onVisibility);
      if (firstFrame) cancelAnimationFrame(firstFrame);
      if (secondFrame) cancelAnimationFrame(secondFrame);
      if (idle !== undefined) {
        if (hasIdle) window.cancelIdleCallback(idle);
        else window.clearTimeout(idle);
      }
      warmLongdoVectorRef.current?.();
      warmLongdoVectorRef.current = null;
    };
    function onVisibility() {
      if (document.visibilityState === "hidden") stopWarmup();
    }
    function prepare() {
      if (preventLongdoWarmupRef.current || !shouldPrewarmLongdoVector() ||
        stopLongdoVectorRef.current || currentBaseKeyRef.current !== "longdo" ||
        map.getContainer().dataset.hdmsLongdoVectorFailureReason === "webgl2-unavailable") return;
      preventLongdoWarmupRef.current = true;
      warmLongdoVectorRef.current = stageLongdoVector(map, longdoVectorKey(), () => {}, stopWarmup, "osm", true, true);
    }
    function schedule() {
      const pane = map.getPane("tilePane") as HTMLElement | undefined;
      if (started || !pane || raster!.isLoading() || !Array.from(pane.querySelectorAll<HTMLImageElement>("img.leaflet-tile-loaded"))
        .some(tile => tile.complete && tile.naturalWidth > 0)) return;
      started = true;
      raster!.off("load", schedule);
      firstFrame = requestAnimationFrame(() => {
        secondFrame = requestAnimationFrame(() => {
          idle = hasIdle ? window.requestIdleCallback(prepare) : window.setTimeout(prepare, 100);
        });
      });
    }
    raster.on("load", schedule);
    document.addEventListener("visibilitychange", onVisibility);
    schedule();
    return stopWarmup;
  }, [mapReady, publicMode]);

  // Preserve the current raster and the same Leaflet camera/overlay objects while
  // the requested background proves it can draw a visible tile.
  const switchBaseMap = (key: MapBaseKey) => {
    const map = leafletMapRef.current;
    const layers = baseLayersRef.current;
    if (!map) return;
    preventLongdoWarmupRef.current = true;
    if (key === "longdo-osm" || key === "longdo-political" || key === "longdo-traffic") {
      const combined = readCombinedBasemapMode();
      if (!combined && (key !== "longdo-osm" || !readLongdoVectorPreview() || stopLongdoVectorRef.current)) return;
      const profile: LongdoVectorProfile = key === "longdo-osm" ? "osm" : key === "longdo-political" ? "political" : "traffic";
      setActiveBaseMap(currentBaseKeyRef.current);
      cancelBaseMapLoadRef.current?.();
      setPendingBaseMap(key);
      setBaseMapStatus(`กำลังโหลดแผนที่ ${MAP_BASE_LABELS[key]}…`);
      const ready = () => {
        setActiveBaseMap(key);
        setPendingBaseMap(null);
        setBaseMapStatus(null);
      };
      const failure = () => {
        stopLongdoVectorRef.current?.();
        stopLongdoVectorRef.current = null;
        setActiveBaseMap(currentBaseKeyRef.current);
        setPendingBaseMap(null);
        setBaseMapStatus(`โหลด ${MAP_BASE_LABELS[key]} ไม่สำเร็จ ยังแสดง ${MAP_BASE_LABELS[currentBaseKeyRef.current]}`);
      };
      const warm = warmLongdoVectorRef.current;
      warmLongdoVectorRef.current = null;
      if (combined && warm?.activateWarm(profile, ready, failure)) {
        stopLongdoVectorRef.current = warm;
        return;
      }
      warm?.();
      if (combined && stopLongdoVectorRef.current?.switchProfile(profile, ready, failure)) return;
      stopLongdoVectorRef.current?.();
      stopLongdoVectorRef.current = stageLongdoVector(map, longdoVectorKey(), ready, failure, profile, combined);
      return;
    }
    warmLongdoVectorRef.current?.();
    warmLongdoVectorRef.current = null;
    if (stopLongdoVectorRef.current) {
      stopLongdoVectorRef.current();
      stopLongdoVectorRef.current = null;
      setActiveBaseMap(currentBaseKeyRef.current);
    }
    if (key === "terrain") {
      if (!readTerrainPreview() || !leafletRef.current) return;
      layers.terrain ??= leafletRef.current.tileLayer("https://a.tile.opentopomap.org/{z}/{x}/{y}.png", {
        maxNativeZoom: 17,
        maxZoom: 19,
        updateWhenIdle: true,
        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>, SRTM, <a href="https://sonny.4lima.de/">Sonny</a> | © <a href="https://opentopomap.org/about">OpenTopoMap</a> (<a href="https://creativecommons.org/licenses/by-sa/3.0/">CC BY-SA</a>)',
      });
    }
    const requested = layers[key];
    if (!requested) return;
    cancelBaseMapLoadRef.current?.();
    if (key === currentBaseKeyRef.current) {
      setPendingBaseMap(null);
      setBaseMapStatus(null);
      return;
    }

    const previousKey = currentBaseKeyRef.current;
    const previous = layers[previousKey];
    const commit = () => {
      requested.setOpacity(1);
      currentBaseKeyRef.current = key;
      setActiveBaseMap(key);
    };
    setPendingBaseMap(key);
    setBaseMapStatus(`กำลังโหลดแผนที่ ${MAP_BASE_LABELS[key]}…`);
    let finished = false;
    let loadedTiles = 0;
    let failedTiles = 0;
    const detach = () => {
      clearTimeout(timer);
      requested.off("tileload", onTileLoad);
      requested.off("tileerror", onTileError);
      requested.off("load", onLoad);
      cancelBaseMapLoadRef.current = null;
    };
    const finish = (keepNewLayer: boolean, report: boolean) => {
      if (finished) return;
      finished = true;
      detach();
      if (keepNewLayer) {
        if (previous) map.removeLayer(previous);
        commit();
      } else {
        map.removeLayer(requested);
        requested.setOpacity(1);
      }
      if (report) {
        setPendingBaseMap(null);
        setBaseMapStatus(keepNewLayer ? null : `โหลด ${MAP_BASE_LABELS[key]} ไม่สำเร็จ ยังแสดง ${MAP_BASE_LABELS[previousKey]}`);
      }
    };
    const onTileLoad = () => { loadedTiles++; };
    const onTileError = () => { failedTiles++; };
    const onLoad = () => finish(loadedTiles > 0 && loadedTiles >= failedTiles, true);
    const timer = setTimeout(() => finish(false, true), 10_000);
    cancelBaseMapLoadRef.current = () => finish(false, false);
    requested.setOpacity(0);
    requested.on("tileload", onTileLoad).on("tileerror", onTileError).on("load", onLoad);
    try {
      requested.addTo(map);
    } catch {
      finish(false, true);
    }
  };

  const resetCamera = () => {
    if (!leafletMapRef.current) return;
    leafletMapRef.current.setView([APP_CONFIG.DEFAULT_CENTER.lat, APP_CONFIG.DEFAULT_CENTER.lon], APP_CONFIG.DEFAULT_ZOOM);
  };

  // This stays entirely in the browser: the current position is never sent to
  // Supabase or stored with a flood report. Low accuracy/short cache avoids an
  // unnecessary GPS wake-up while still centering the map for most travelers.
  const locateUser = () => {
    if (!navigator.geolocation) {
      setLocationStatus("อุปกรณ์นี้ไม่รองรับการระบุตำแหน่ง");
      return;
    }
    const executeLocate = () => {
      const map = leafletMapRef.current;
      const L = leafletRef.current;
      if (!map || !L) {
        setLocationStatus("แผนที่ยังไม่พร้อม กรุณาลองอีกครั้ง");
        setIsLocating(false);
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const m = leafletMapRef.current;
          const l = leafletRef.current;
          if (!m || !l) return;
          const latLng: [number, number] = [position.coords.latitude, position.coords.longitude];
          if (publicMode && weatherLiveTest) {
            setWeatherMapLocation({ latitude: Number(latLng[0].toFixed(2)), longitude: Number(latLng[1].toFixed(2)) });
          }
          if (userLocationMarkerRef.current) userLocationMarkerRef.current.setLatLng(latLng);
          else {
            userLocationMarkerRef.current = l.circleMarker(latLng, {
              radius: 8,
              color: "#ffffff",
              weight: 2,
              fillColor: "#2563eb",
              fillOpacity: 0.95,
              interactive: false,
              pane: "markerPane",
            }).addTo(m);
            if (publicMode && window.matchMedia("(min-width: 1024px)").matches) {
              const markerElement = userLocationMarkerRef.current.getElement();
              markerElement?.setAttribute("role", "img");
              markerElement?.setAttribute("aria-label", "ตำแหน่งของคุณ");
            } else {
              userLocationMarkerRef.current.bindTooltip("ตำแหน่งของคุณ", { direction: "top", offset: [0, -8] });
            }
          }
          m.flyTo(latLng, Math.max(m.getZoom(), 14), { duration: 0.7 });
          setLocationStatus("แสดงตำแหน่งของคุณแล้ว");
          setIsLocating(false);
        },
        (error) => {
          if (publicMode && weatherLiveTest) setWeatherMapLocation(null);
          const message = error.code === error.PERMISSION_DENIED
            ? "ไม่ได้รับอนุญาตให้ใช้ตำแหน่ง กรุณาเปิดสิทธิ์ในเบราว์เซอร์"
            : "ไม่พบตำแหน่งของคุณ กรุณาลองอีกครั้ง";
          setLocationStatus(message);
          setIsLocating(false);
        },
        { enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 }
      );
    };

    setIsLocating(true);
    setLocationStatus("กำลังค้นหาตำแหน่งของคุณ…");

    if (!leafletMapRef.current || !leafletRef.current) {
      const start = Date.now();
      const timer = setInterval(() => {
        if (leafletMapRef.current && leafletRef.current) {
          clearInterval(timer);
          executeLocate();
        } else if (Date.now() - start > 3000) {
          clearInterval(timer);
          setLocationStatus("แผนที่ยังไม่พร้อม กรุณาลองอีกครั้ง");
          setIsLocating(false);
        }
      }, 100);
      return;
    }

    executeLocate();
  };

  // 4. Overlay layers
  // Each layer group below redraws ONLY when its own data/toggles change. Previously one effect
  // cleared and rebuilt everything (all highways, floods, detours, drafts, labels) on every zoom,
  // click, drag or selection, and created a brand-new <canvas> renderer each time.
  const shieldCandidates = useMemo(
    () => collectHighwayShieldCandidates(systemData.highwayLayers),
    [systemData.highwayLayers]
  );

  // Set of highway numbers that currently have active flood or detour incidents (must remain visible even when zoomed out)
  const criticalHighwayRouteNos = useMemo(
    () => collectCriticalHighwayRouteNos(systemData.floodRoutes),
    [systemData.floodRoutes]
  );

  // 4a. Highway network (Zoom-dependent rendering per Item 1: Zoom < 11 hides secondary highways unless they have active critical incidents or forceShowAllHighways is toggled).
  const isLowZoom = currentZoom < 11;
  const showSecondaryAtCurrentZoom = forceShowAllHighways || currentZoom >= 11;
  const highwayMotionZoomAllowed = currentZoom >= HIGHWAY_MOTION_MIN_ZOOM;

  useEffect(() => {
    const L = leafletRef.current;
    const group = highwayGroupRef.current;
    if (!mapReady || !L || !group) return;
    group.clearLayers();
    const renderer = rendererRef.current;
    const motionLines: Record<"primary" | "secondary", Polyline[]> = { primary: [], secondary: [] };
    highwayMotionLinesRef.current = motionLines;
    if (adminDraftIsolation) return;
    const collectMotion = (kind: "primary" | "secondary") => {
      const style = mapStyles[kind];
      return highwayMotionZoomAllowed && routeMotionEffect(style) !== "none"
        && routeMotionSpeedPercent(style?.animationSpeed) > 0;
    };
    const motionRequested = { primary: collectMotion("primary"), secondary: collectMotion("secondary") };

    (systemData.highwayLayers || []).forEach((layer) => {
      if (!layer.is_visible || !layer.geojson_data) return;
      geoJsonFeatures(layer.geojson_data).forEach((feature: object, index: number) => {
        highwayFeatureKeysRef.current.set(feature, `${layer.layer_id}:${index}`);
      });
      const isMain = layer.layer_id === "MAIN_HIGHWAY";
      const style = isMain ? mapStyles.primary : mapStyles.secondary;
      const color = style?.color || (isMain ? "#1B5E20" : "#0284c7");
      const weight = style?.weight || (isMain ? 5 : 3.5);
      const opacity = style?.opacity ?? 0.85;

    const shouldShowFeature = (feature: any) =>
      shouldShowHighwayFeature(
        feature,
        isMain,
        effectiveShowMainHwy,
        effectiveShowSecHwy,
        showSecondaryAtCurrentZoom,
        criticalHighwayRouteNos
      );

    const highwayForegroundStyle = (feature: any) =>
      resolveHighwayForegroundStyle(feature, isMain, mapStyles, weight, isLowZoom);

      try {
      // Casing is a separate non-interactive Canvas path.  It must be drawn
      // before the foreground GeoJSON so clicks and labels stay on the road.
      const hasHighwayCasing = [mapStyles.primary, mapStyles.secondary].some(
        (item) => item?.borderActive && Number(item.borderWidth) > 0,
      );
      if (hasHighwayCasing) {
        L.geoJSON(layer.geojson_data, {
          renderer,
          interactive: false,
          filter: (feature: any) => {
            const { featureStyle } = highwayForegroundStyle(feature);
            return shouldShowFeature(feature) && Boolean(featureStyle?.borderActive && Number(featureStyle.borderWidth) > 0);
          },
          style: (feature: any) => {
            const { featureStyle, featureWeight } = highwayForegroundStyle(feature);
            const borderWidth = Math.max(0, Number(featureStyle?.borderWidth) || 0);
            return {
              color: featureStyle?.borderColor || "#ffffff",
              weight: featureWeight + borderWidth * 2,
              opacity: featureStyle?.opacity ?? opacity,
              interactive: false,
            };
          },
        }).addTo(group);
      }
        const geoLayer = L.geoJSON(layer.geojson_data, {
          renderer,
          filter: shouldShowFeature,
          style: (feature: any) => {
            const { featureStyle, featureWeight } = highwayForegroundStyle(feature);
            return {
              color: featureStyle?.color || color,
              weight: featureWeight,
              opacity: featureStyle?.opacity ?? opacity,
              dashArray: dashArrayFor(featureStyle),
            };
          },
          onEachFeature: (feature: any, featureLayer: any) => {
            const props = feature.properties || {};
            const featureIsMain = props.highway_type === "MAIN_HIGHWAY" ? true : props.highway_type === "SECOND_HIGHWAY" ? false : isMain;

            const kind = featureIsMain ? "primary" : "secondary";
            if (motionRequested[kind] && featureLayer instanceof L.Polyline &&
              (feature.geometry?.type === "LineString" || feature.geometry?.type === "MultiLineString")) {
              motionLines[kind].push(featureLayer);
            }

            // Tooltip text is produced only when the tooltip opens.
            if (showRoadLabels) {
              featureLayer.bindTooltip(() => {
                const code = routeCodeOf(props);
                const name = routeNameOf(props);
                return escapeHtml(code ? `ทล.${code} • ${name}` : name);
              }, { sticky: true, className: "doh-map-tooltip" });
            }

            // One click handler per feature, no per-feature popup object or popup HTML.
            // Editing commands take precedence over the normal road popup.
            featureLayer.on("click", (event: any) => {
              const map = leafletMapRef.current;
              if (!map) return;
              const mode = adminPickModeRef.current;
              if (mode) {
                L.DomEvent.stopPropagation(event);
                map.closePopup();
                onCoordinatePickedRef.current?.(Number(event.latlng.lat.toFixed(6)), Number(event.latlng.lng.toFixed(6)), mode);
                return;
              }
              openSharedHighwayPopup(L, map, event.latlng, publicMode, props, featureIsMain, color);
              setActivePopupEntity({ type: "HIGHWAY", id: highwayFeatureKeysRef.current.get(feature)! });
            });
          },
        }).addTo(group);
        geoLayer.bringToBack();
      } catch (error) {
        console.warn("[LongdoGisMap] Skipped invalid highway layer:", layer.layer_id, error);
      }
    });

    return () => {
      highwayMotionLinesRef.current = { primary: [], secondary: [] };
      group.clearLayers();
    };
  }, [mapReady, systemData.highwayLayers, mapStyles, adminDraftIsolation, effectiveShowMainHwy, effectiveShowSecHwy, showRoadLabels, showSecondaryAtCurrentZoom, criticalHighwayRouteNos, isLowZoom, highwayMotionZoomAllowed, publicMode]);

  // 4b. Highway shield labels - viewport-limited, grid-based collision check, redrawn on pan/zoom.
  useEffect(() => {
    const L = leafletRef.current;
    const map = leafletMapRef.current;
    const group = shieldGroupRef.current;
    if (!mapReady || !L || !map || !group) return;
    group.clearLayers();
    if (!effectiveShowHighwayShields) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    const draw = () => {
      group.clearLayers();
      const z = map.getZoom();
      if (z < 10 && !isFilterActive && !searchQuery.trim() && !activeCardFocus) return;
      const viewport = map.getBounds().pad(0.25);
      const occupied: Record<string, Array<{ x: number; y: number }>> = {};
      let drawn = 0;

      for (const item of shieldCandidates) {
        if (!shouldShowHighwayFeature(
          { properties: { route_no: item.code } }, item.isMain,
          effectiveShowMainHwy, effectiveShowSecHwy, true, criticalHighwayRouteNos,
          Boolean(activeCardFocus) || isFilterActive || Boolean(searchQuery.trim()),
          activeCardFocus?.highwayRouteNos ?? highlightHighwayRouteNos, searchQuery
        )) continue;
        if (drawn >= MAX_VISIBLE_SHIELDS) break;
        if (item.isMain ? !effectiveShowMainHwy : !effectiveShowSecHwy) continue;
        if (!viewport.contains(item.latlng)) continue;
        const point = map.latLngToContainerPoint(item.latlng);
        const cellX = Math.floor(point.x / 48);
        const cellY = Math.floor(point.y / 28);
        let collides = false;
        for (let dx = -1; dx <= 1 && !collides; dx++) {
          for (let dy = -1; dy <= 1 && !collides; dy++) {
            const bucket = occupied[`${cellX + dx}:${cellY + dy}`];
            if (bucket && bucket.some((other) => Math.abs(other.x - point.x) < 48 && Math.abs(other.y - point.y) < 28)) collides = true;
          }
        }
        if (collides) continue;
        const key = `${cellX}:${cellY}`;
        if (!occupied[key]) occupied[key] = [];
        occupied[key].push({ x: point.x, y: point.y });

        const signIcon = L.divIcon({
          html: `<div style="width:28px;height:18px;background:#fff;border:1px solid #64748b;border-radius:3px;color:#334155;text-align:center;line-height:16px;font-size:10px;font-weight:600">${escapeHtml(item.code)}</div>`,
          className: "doh-highway-sign",
          iconSize: [28, 18],
          iconAnchor: [14, 9],
        });
        const sign = L.marker(item.latlng, { icon: signIcon, interactive: true }).addTo(group);
        sign.bindTooltip(`ทล.${escapeHtml(item.code)} · ${escapeHtml(item.name)}`, { direction: "top", offset: [0, -18] });
        bindSharedMapPopup(L, map, sign, "highway-shield", publicMode, () => buildHighwayShieldPopupHtml(item.code, item.name));
        sign.on("popupopen", () => {
          let closest: { key: string; distance: number } | null = null;
          const visit = (path: any) => {
            if (path.eachLayer) { path.eachLayer(visit); return; }
            const feature = path.feature;
            if (!feature || String(routeCodeOf(feature.properties)) !== String(item.code)) return;
            const key = highwayFeatureKeysRef.current.get(feature);
            const center = path.getBounds?.().getCenter();
            if (!key || !center) return;
            const distance = L.latLng(item.latlng).distanceTo(center);
            if (!closest || distance < closest.distance) closest = { key, distance };
          };
          highwayGroupRef.current?.eachLayer(visit);
          if (closest) setActivePopupEntity({ type: "HIGHWAY", id: (closest as { key: string }).key });
        });
        drawn++;
      }
    };
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(draw, 150);
    };

    draw();
    map.on("moveend zoomend", schedule);
    return () => {
      if (timer) clearTimeout(timer);
      map.off("moveend zoomend", schedule);
      group.clearLayers();
    };
  }, [mapReady, shieldCandidates, effectiveShowHighwayShields, effectiveShowMainHwy, effectiveShowSecHwy, forceShowAllHighways, criticalHighwayRouteNos, isFilterActive, searchQuery, activeCardFocus, highlightHighwayRouteNos, publicMode]);

  // 4c & 4d. Detour routes + Flood routes & markers Hook
  // Restrict the admin overlays to the active registry without trimming linked popup data.
  const editReference = publicMode ? null : savedEditReference;
  const drawnFloodRoutes = useMemo(() => {
    const routes = registryRoutes?.floodRoutes ?? systemData.floodRoutes;
    return editReference?.type === "FLOOD"
      ? routes.filter((route) => !editReference.lines.some((line) => line.id === route.id))
      : routes;
  }, [editReference, registryRoutes?.floodRoutes, systemData.floodRoutes]);
  const drawnDetourRoutes = useMemo(() => {
    const routes = registryRoutes?.detourRoutes ?? systemData.detourRoutes;
    return editReference?.type === "DETOUR" ? routes.filter((route) => route.id !== editReference.id) : routes;
  }, [editReference, registryRoutes?.detourRoutes, systemData.detourRoutes]);
  const legendSystemData = useMemo(() => registryRoutes ? { ...systemData, ...registryRoutes } : systemData, [registryRoutes, systemData]);

  useLongdoRouteLayers({
    publicMode,
    leafletMapRef,
    onFocusOverviewDetour: (id, direction) => onFocusDetourOnMapRef.current?.(id, direction),
    onActivateMapEntity: setActivePopupEntity,
    mapReady,
    systemData,
    drawnFloodRoutes,
    drawnDetourRoutes,
    mapStyles,
    effectiveShowDetourLayer,
    effectiveShowFloodLayer,
    floodDisplayMode,
    detourDisplayMode,
    currentZoom,
    selectedDetourPopupId: activePopupEntity?.type === "DETOUR" ? activePopupEntity.id : null,
    leafletRef,
    rendererRef,
    detourGroupRef,
    floodGroupRef,
    detourLinesRef,
    floodLinesRef,
    selectedFloodIdRef,
  });

  // Incident and highway overlays have separate budgets so network density cannot disable incident cues.
  useEffect(() => {
    const L = leafletRef.current;
    const map = leafletMapRef.current;
    if (!mapReady || !L || !map || isFocusMode || vertexEditable) return;
    const highwayBounds = () => map.getBounds();
    const highwayGroup = (name: "primary" | "secondary") => ({
      name,
      style: mapStyles[name] ?? DEFAULT_MAP_STYLES[name],
      minZoom: HIGHWAY_MOTION_MIN_ZOOM,
      sources: function* () {
        const bounds = highwayBounds();
        for (const line of highwayMotionLinesRef.current[name]) {
          const opacity = line.options.opacity ?? 1;
          if (opacity === 0 || !bounds.intersects(line.getBounds())) continue;
          const coordinates = line.getLatLngs() as LatLng[] | LatLng[][];
          const spans = Array.isArray(coordinates[0]) ? coordinates as LatLng[][] : [coordinates as LatLng[]];
          for (const span of spans) {
            // Geometry order alone does not establish a permitted direction on a highway.
            yield { line, coordinates: span, baseOpacity: opacity, filterOpacity: 1, motionDirection: "both" as const };
          }
        }
      },
    });
    return installRouteMotion(L, map, [
      { name: "flood", style: mapStyles.flood ?? DEFAULT_MAP_STYLES.flood,
        sources: () => effectiveShowFloodLayer ? Object.values(floodLinesRef.current) : [] },
      { name: "detour", style: mapStyles.detour ?? DEFAULT_MAP_STYLES.detour,
        sources: () => effectiveShowDetourLayer ? detourLinesRef.current : [] },
      highwayGroup("primary"), highwayGroup("secondary"),
    ], animationsEnabled);
  }, [mapReady, animationsEnabled, isFocusMode, vertexEditable, mapStyles,
    drawnFloodRoutes, drawnDetourRoutes, systemData.highwayLayers, effectiveShowMainHwy, effectiveShowSecHwy,
    showRoadLabels, showSecondaryAtCurrentZoom, currentZoom, effectiveShowFloodLayer, effectiveShowDetourLayer,
    floodDisplayMode, detourDisplayMode, activeCardFocus, activePopupEntity, isFilterActive, searchQuery,
    highlightFloodIds, highlightDetourIds, routeFilteringEnabled]);

  // 4e. Selected flood: restyle one polyline in place instead of redrawing the map.
  useEffect(() => {
    Object.entries(floodLinesRef.current).forEach(([id, entry]) => {
      const selectedDelta = id === selectedFloodId ? 1.5 : 0;
      entry.line.setStyle({ weight: entry.baseWeight + selectedDelta });
      entry.casing?.setStyle({ weight: entry.baseWeight + selectedDelta + (entry.baseBorderWidth || 0) * 2 });
    });
  }, [selectedFloodId, mapReady, drawnFloodRoutes, showFloodLayer, mapStyles]);

  // Public filters reuse the existing Canvas paths. Non-matching routes remain
  // visible at 25% opacity so a traveler can still notice nearby safety data.
  useEffect(() => {
    if (!publicMode && suspendRouteFiltering === undefined) return;
    const selectedDetour = routeFilteringEnabled && publicMode && activePopupEntity?.type === "DETOUR"
      ? drawnDetourRoutes.find((route) => route.id === activePopupEntity.id)
      : undefined;
    const popupFocus = routeFilteringEnabled && activePopupEntity ? {
      floodIds: activePopupEntity.type === "FLOOD" ? [activePopupEntity.id] : selectedDetour
        ? getLinkedEventsForDetour(selectedDetour, systemData).flatMap(({ floodRoutes }) =>
          floodRoutes.filter(isFloodLineVisibleOnCurrentMap).map(({ id }) => id))
        : [],
      detourIds: activePopupEntity.type === "DETOUR" ? [activePopupEntity.id] : [],
      highwayRouteNos: activePopupEntity.type === "HIGHWAY" ? [activePopupEntity.id] : [],
    } : null;
    const focus = routeFilteringEnabled ? popupFocus ?? activeCardFocus : null;
    const hasFocus = focus !== null;
    const active = routeFilteringEnabled && (hasFocus || isFilterActive || Boolean(searchQuery.trim()));
    const floodMatches = new Set(focus?.floodIds ?? highlightFloodIds);
    const detourMatches = new Set(focus?.detourIds ?? highlightDetourIds);
    Object.entries(floodLinesRef.current).forEach(([id, entry]) => {
      entry.filterOpacity = !active || floodMatches.has(id) ? 1 : 0;
      entry.line.setStyle({ opacity: entry.baseOpacity * entry.filterOpacity });
      if (entry.line.__dohBaseInteractive === undefined) entry.line.__dohBaseInteractive = entry.line.options.interactive ?? true;
      entry.line.options.interactive = Boolean(entry.filterOpacity) && entry.line.__dohBaseInteractive;
      entry.casing?.setStyle({ opacity: entry.filterOpacity });
      if (entry.casing) entry.casing.options.interactive = false;
    });
    detourLinesRef.current.forEach((entry) => {
      entry.filterOpacity = !active || detourMatches.has(entry.id) ? 1 : 0;
      entry.line.setStyle({ opacity: entry.baseOpacity * entry.filterOpacity });
      if (entry.line.__dohBaseInteractive === undefined) entry.line.__dohBaseInteractive = entry.line.options.interactive ?? true;
      entry.line.options.interactive = Boolean(entry.filterOpacity) && entry.line.__dohBaseInteractive;
    });
    const applyGroupOpacity = (group: any, matches: Set<string>) => group?.eachLayer?.((layer: any) => {
      const ids = layer.__dohFilterIds || (layer.__dohFilterId ? [layer.__dohFilterId] : null);
      if (!ids) return;
      const baseOpacity = Number.isFinite(layer.__dohBaseOpacity) ? layer.__dohBaseOpacity : 1;
      const visible = !active || ids.some((id: string) => matches.has(id));
      if (layer.__dohApplyEndpointFilter) {
        layer.__dohApplyEndpointFilter(visible);
        return;
      }
      const opacity = baseOpacity * (visible ? 1 : 0);
      if (layer.__dohBaseInteractive === undefined) layer.__dohBaseInteractive = layer.options?.interactive ?? true;
      layer.options.interactive = visible && layer.__dohBaseInteractive;
      if (layer.setStyle) layer.setStyle({ opacity });
      const element = layer.getElement?.();
      if (element) {
        element.style.opacity = String(opacity);
        element.style.display = visible ? "" : "none";
        element.style.pointerEvents = visible ? "" : "none";
        element.dataset.filterOpacity = String(opacity);
        layer.__dohAfterMarkerFilter?.();
      }
    });
    applyGroupOpacity(floodGroupRef.current, floodMatches);
    applyGroupOpacity(detourGroupRef.current, detourMatches);
    if (publicMode && mapReady && onPublicMapSummaryChange && !isFocusMode) {
      const floodPointIds: string[][] = [];
      if (effectiveShowFloodLayer) {
        floodGroupRef.current?.eachLayer((layer: any) => {
          // Only the real point markers, never their path/casing/arrow overlays.
          if (typeof layer.setIcon !== "function" || !layer.getElement?.()) return;
          const ids: string[] = layer.__dohFilterIds ?? (layer.__dohFilterId ? [layer.__dohFilterId] : []);
          const matchingIds = active ? ids.filter(id => floodMatches.has(id)) : ids;
          if (matchingIds.length) floodPointIds.push(matchingIds);
        });
      }
      const detourCount = effectiveShowDetourLayer
        ? new Set(detourLinesRef.current.filter(entry => entry.filterOpacity > 0).map(entry => entry.id)).size
        : 0;
      onPublicMapSummaryChange({ floodPointIds, detourCount });
    }
    const normalize = (value: string) => value.replace(/^ทล\.?\s*/i, "").trim();
    const highways = new Set((focus?.highwayRouteNos ?? highlightHighwayRouteNos).map(normalize));
    if (hasFocus && !activePopupEntity) {
      systemData.floodRoutes.forEach((route) => {
        if (floodMatches.has(route.id)) highways.add(normalize(route.route_no));
      });
    }
    const applyHighwayOpacity = (layer: any) => {
      if (layer.eachLayer) { layer.eachLayer(applyHighwayOpacity); return; }
      if (!layer.feature || !layer.setStyle) return;
      if (layer.__dohBaseOpacity === undefined) layer.__dohBaseOpacity = layer.options.opacity ?? 1;
      const matched = activePopupEntity?.type === "HIGHWAY"
        ? highwayFeatureKeysRef.current.get(layer.feature) === activePopupEntity.id
        : highways.has(normalize(String(routeCodeOf(layer.feature.properties))));
      const visible = !active || matched;
      if (layer.__dohBaseInteractive === undefined) layer.__dohBaseInteractive = layer.options.interactive ?? true;
      layer.options.interactive = visible && layer.__dohBaseInteractive;
      layer.setStyle({ opacity: layer.__dohBaseOpacity * (visible ? 1 : 0) });
      const element = layer.getElement?.();
      if (element) {
        element.style.display = visible ? "" : "none";
        element.style.pointerEvents = visible ? "" : "none";
      }
    };
    highwayGroupRef.current?.eachLayer(applyHighwayOpacity);
    if (mapContainerRef.current) {
      const highwayOpacities: Record<string, number> = {};
      const highwayFeatures: Record<string, { opacity: number; x: number; y: number }> = {};
      const collectHighwayOpacity = (layer: any) => {
        if (layer.eachLayer) { layer.eachLayer(collectHighwayOpacity); return; }
        if (!layer.feature) return;
        const routeNo = normalize(String(routeCodeOf(layer.feature.properties)));
        const opacity = Number(layer.options?.opacity);
        const key = highwayFeatureKeysRef.current.get(layer.feature);
        const center = layer.getBounds?.().getCenter();
        if (key && center) {
          const point = leafletMapRef.current.latLngToContainerPoint(center);
          highwayFeatures[key] = { opacity, x: point.x, y: point.y };
        }
        if (routeNo && Number.isFinite(opacity)) {
          highwayOpacities[routeNo] = Math.max(highwayOpacities[routeNo] ?? 0, opacity);
        }
      };
      highwayGroupRef.current?.eachLayer(collectHighwayOpacity);
      mapContainerRef.current.dataset.publicLayerOpacities = JSON.stringify({
        zoom: leafletMapRef.current?.getZoom(),
        highwayFeatures,
        floods: Object.fromEntries(Object.entries(floodLinesRef.current).map(([id, entry]) => [id, entry.line.options.opacity])),
        detours: Object.fromEntries(detourLinesRef.current.map((entry) => [entry.id, entry.line.options.opacity])),
        highways: highwayOpacities,
        interactive: {
          floods: Object.fromEntries(Object.entries(floodLinesRef.current).map(([id, entry]) => [id, Boolean(entry.line.options.interactive)])),
          detours: Object.fromEntries(detourLinesRef.current.map((entry) => [entry.id, Boolean(entry.line.options.interactive)])),
        },
      });
    }
  }, [publicMode, onPublicMapSummaryChange, isFocusMode, suspendRouteFiltering, routeFilteringEnabled, highlightFloodIds, highlightDetourIds, isFilterActive, searchQuery, highlightHighwayRouteNos, activeCardFocus, activePopupEntity, mapReady, systemData, drawnFloodRoutes, drawnDetourRoutes, detourDisplayMode, floodDisplayMode, effectiveShowDetourLayer, effectiveShowFloodLayer, systemData.highwayLayers, mapStyles, showMainHwy, showSecHwy, showRoadLabels, showSecondaryAtCurrentZoom, criticalHighwayRouteNos, currentZoom, showFloodLayer, showDetourLayer]);

  // Saved reference has no listeners, editing handles, route arrows, or effect animation.
  useEffect(() => {
    const map = leafletMapRef.current;
    const L = leafletRef.current;
    if (!mapReady || !map || !L || !editReference) return;
    const paneName = "hdms-saved-edit-reference";
    const pane = map.getPane(paneName) || map.createPane(paneName);
    pane.style.zIndex = "399"; // Below the existing draft renderer (overlayPane, 400).
    pane.style.pointerEvents = "none";
    const renderer = L.svg({ pane: paneName, padding: 0.5 });
    const group = L.layerGroup().addTo(map);
    for (const { coordinates } of editReference.lines) {
      L.polyline(coordinates.map(toLeafletLatLng), {
        renderer,
        className: "doh-saved-edit-line",
        color: "var(--hdms-slate-500)",
        weight: 11,
        dashArray: "8 8",
        lineCap: "butt",
        opacity: 0.9,
        interactive: false,
      }).addTo(group);
    }
    return () => {
      group.remove();
      renderer.remove();
    };
  }, [editReference, mapReady]);

  // 4f. Admin draft route (A->B and B->A), conflict alerts, imported-GIS preview and draggable markers.
  useEffect(() => {
    const L = leafletRef.current;
    const group = draftGroupRef.current;
    if (!mapReady || !L || !group) return;
    renderDraftAndConflictLayer({
      L,
      group,
      renderer: rendererRef.current,
      incomingGisLines,
      draftCoordinates,
      draftReverseCoordinates,
      draftWaypoints,
      draftReverseWaypoints,
      draftConflictPoints,
      draftPickMarkers,
      detourTurnDirection: draftMode === "DETOUR" && !adminPickMode ? detourTurnDirection : undefined,
      inspectDraftTurnRef,
      detourTurnMarkers: draftMode === "DETOUR" && !adminPickMode ? detourTurnMarkers : undefined,
      draftMode,
      isolateRouteDraft: adminDraftIsolation,
      mapStyles,
      vertexEditable,
      draftLineRef,
      revDraftLineRef,
      adminPickModeRef,
      onCoordinatePickedRef,
      onWaypointDraggedRef,
      onReverseWaypointDraggedRef,
    });
    return () => {
      draftLineRef.current = null;
      revDraftLineRef.current = null;
      group.clearLayers();
    };
  }, [mapReady, incomingGisLines, draftCoordinates, draftReverseCoordinates, draftWaypoints, draftReverseWaypoints, draftConflictPoints, draftPickMarkers, detourTurnMarkers, detourTurnDirection, adminPickMode, draftMode, adminDraftIsolation, mapStyles, vertexEditable]);

  // 4f-arrows. Directional Arrow System (Items 2 & 4): Viewport-culled, zoom-gated directional arrows for highways, detours, and active draft previews.
  useEffect(() => {
    const L = leafletRef.current;
    const map = leafletMapRef.current;
    const group = arrowGroupRef.current;
    if (!mapReady || !L || !map || !group) return;
    group.clearLayers();

    let timer: ReturnType<typeof setTimeout> | null = null;
    const drawArrows = () => {
      const visibleDetourIds = new Set(detourLinesRef.current
        .filter((entry) => entry.line.options.opacity > 0)
        .map((entry) => entry.id));
      const visibleFloodIds = new Set(Object.entries(floodLinesRef.current)
        .filter(([, entry]) => entry.line.options.opacity > 0)
        .map(([id]) => id));
      const visibleHighwayKeys = new Set<string>();
      const collectVisibleHighways = (path: any) => {
        if (path.eachLayer) { path.eachLayer(collectVisibleHighways); return; }
        if (!path.feature || !(path.options?.opacity > 0)) return;
        const key = highwayFeatureKeysRef.current.get(path.feature);
        if (key) visibleHighwayKeys.add(key);
      };
      highwayGroupRef.current?.eachLayer(collectVisibleHighways);
      renderDirectionalArrows({
        L,
        map,
        group,
        mapStyles,
        highwayLayers: systemData.highwayLayers,
        detourRoutes: drawnDetourRoutes,
        floodRoutes: drawnFloodRoutes,
        visibleFloodIds,
        showMainHwy: effectiveShowMainHwy,
        showSecHwy: effectiveShowSecHwy,
        showDetourLayer: effectiveShowDetourLayer,
        showSecondaryAtCurrentZoom,
        draftCoordinates,
        draftReverseCoordinates,
        draftDirectionMeta,
        draftMode,
        vertexEditable,
        visibleDetourIds,
        visibleHighwayKeys,
        isFilterOrFocusActive: routeFilteringEnabled && (isFilterActive || Boolean(searchQuery.trim()) || Boolean(activeCardFocus) || Boolean(activePopupEntity)),
      });
    };

    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(drawArrows, 150);
    };

    drawArrows();
    map.on("moveend zoomend", schedule);
    return () => {
      if (timer) clearTimeout(timer);
      map.off("moveend zoomend", schedule);
      group.clearLayers();
    };
  }, [mapReady, systemData.highwayLayers, drawnDetourRoutes, drawnFloodRoutes, detourDisplayMode, floodDisplayMode, mapStyles, effectiveShowMainHwy, effectiveShowSecHwy, effectiveShowDetourLayer, effectiveShowFloodLayer, showSecondaryAtCurrentZoom, currentZoom, draftCoordinates, draftReverseCoordinates, draftDirectionMeta, draftMode, vertexEditable, routeFilteringEnabled, isFilterActive, searchQuery, activeCardFocus, activePopupEntity, highlightDetourIds, highlightHighwayRouteNos]);

  const activeVertexDirectionRef = useRef<string | null>(null);
  // Fit the selected direction only on entry and only when its handles would
  // otherwise be clipped by the adaptive map. Keep the user's view during drag.
  useEffect(() => {
    const map = leafletMapRef.current;
    if (!mapReady || !map || !vertexEditable || publicMode) {
      activeVertexDirectionRef.current = null;
      return;
    }
    const geometry = vertexEditCoordinates ?? draftCoordinates;
    if (geometry.length < 2) return;
    const direction = vertexEditCoordinates === draftReverseCoordinates ? "REVERSE"
      : !vertexEditCoordinates || vertexEditCoordinates === draftCoordinates ? "FORWARD" : "CUSTOM";
    if (activeVertexDirectionRef.current === direction) return;
    const size = map.getSize();
    if (size.x < 180 || size.y < 180) return;
    activeVertexDirectionRef.current = direction;
    const latLngs = geometry.map(toLeafletLatLng);
    const tooClose = latLngs.some(coord => {
      const point = map.latLngToContainerPoint(coord);
      return point.x < 24 || point.x > size.x - 64 || point.y < 82 || point.y > size.y - 28;
    });
    if (tooClose) {
      map.stop();
      map.fitBounds(latLngs, { paddingTopLeft: [30, 88], paddingBottomRight: [68, 32], maxZoom: map.getZoom(), animate: false });
    }
  }, [mapReady, vertexEditable, vertexEditCoordinates, draftCoordinates, draftReverseCoordinates, publicMode]);

  // 4h. Freeform vertex editor: draggable handle on every vertex + "+" handle on every segment middle.
  // Only vertices inside the viewport are drawn (at most MAX_VERTEX_HANDLES), so long lines stay fast.
  useEffect(() => {
    const L = leafletRef.current;
    const map = leafletMapRef.current;
    const group = vertexGroupRef.current;
    if (!mapReady || !L || !map || !group) return;
    group.clearLayers();
    const geometryToEdit = vertexEditCoordinates ?? draftCoordinates;
    if (!vertexEditable || geometryToEdit.length < 2) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    let dragging = false;
    const draw = () =>
      renderVertexEditHandles({
        L,
        map,
        group,
        geometryToEdit,
        draftCoordinates,
        draftReverseCoordinates,
        vertexEditCoordinates,
        draftLineRef,
        revDraftLineRef,
        onVertexMovedRef,
        onVertexInsertedRef,
        onVertexClickedRef,
        onDragStateChange: active => {
          dragging = active;
          if (active && timer) { clearTimeout(timer); timer = null; }
        },
      });
    const schedule = () => {
      if (timer) clearTimeout(timer);
      if (!dragging) timer = setTimeout(() => { if (!dragging) draw(); }, 150);
    };

    draw();
    map.on("moveend", schedule);
    return () => {
      if (timer) clearTimeout(timer);
      map.off("moveend", schedule);
      group.clearLayers();
    };
  }, [mapReady, vertexEditable, draftCoordinates, draftReverseCoordinates, vertexEditCoordinates]);

  // 4g. DOH offices & highway stations
  useEffect(() => {
    const L = leafletRef.current;
    const map = leafletMapRef.current;
    const group = officeGroupRef.current;
    if (!mapReady || !L || !map || !group) return;
    group.clearLayers();
    if (!effectiveShowOffices) return;

    (systemData.offices || []).forEach((office) => {
      if (!office.is_active) return;
      // The circular badge is already centered on its coordinate by Leaflet’s iconAnchor.
      const officeIcon = L.divIcon({
        html: `
              <div class="relative cursor-pointer">
                <div class="w-7 h-7 rounded-full bg-slate-100 border border-slate-500 flex items-center justify-center shadow-md text-slate-600">
                  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/>
                    <path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"/>
                    <path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"/>
                    <path d="M10 6h4"/><path d="M10 10h4"/><path d="M10 14h4"/><path d="M10 18h4"/>
                  </svg>
                </div>
              </div>
            `,
        className: "doh-office-marker",
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });

      const isOfficeEditable = !publicMode && editableOfficeId === office.id && Boolean(onOfficeDraggedRef.current);
      const marker = L.marker([office.lat, office.lon], { icon: officeIcon, draggable: isOfficeEditable }).addTo(group);
      if (isOfficeEditable) {
        marker.on("dragend", (event: any) => {
          const position = event.target.getLatLng();
          onOfficeDraggedRef.current?.(office.id, { lat: Number(position.lat.toFixed(6)), lon: Number(position.lng.toFixed(6)) });
        });
      }
      bindSharedMapPopup(L, map, marker, "office", publicMode, () => buildOfficePopupHtml(office));
    });

    return () => {
      group.clearLayers();
    };
  }, [mapReady, systemData.offices, effectiveShowOffices, publicMode, editableOfficeId]);

  useLongdoFocusLayer({
    mapReady, gisFocus, systemData, mapStyles, publicMode, publicFocusReadReady, leafletRef, leafletMapRef, focusGroupRef, rendererRef,
    mapContainerRef, isProgrammaticMoveRef, userInteractedDuringFocusRef, lastFittedRequestIdRef, onFocusDetourOnMapRef,
    onPublicMapSummaryChange,
  });

  // Area lookup captures map clicks while armed. Draft tools must win in both
  // the coordinate-picking and dragging/vertex-edit flows.
  const isEditingMap = Boolean(adminPickMode || vertexEditable || editableOfficeId ||
    draftWaypoints.length || draftReverseWaypoints.length || draftPickMarkers.some((marker) => marker.draggable !== false));
  const showReadOnlyTools = mapReady && !isFocusMode && !isEditingMap;

  return (
    <div data-hdms-map data-active-base-map={activeBaseMap} data-public-filter-counts={`flood:${highlightFloodIds.length};detour:${highlightDetourIds.length}`} className={`relative ${className} ${isMapPopupOpen ? "doh-map-popup-open" : ""} overflow-hidden w-full h-full`}>
      <div
        ref={mapContainerRef}
        className="hdms-map-canvas w-full h-full relative z-0"
        style={{ position: "absolute", inset: 0 }}
      />

      {(WEATHER_TEST_ENABLED || WEATHER_PUBLIC_ENABLED || weatherLiveTest) && publicMode && !isFocusMode && !isMapPopupOpen && isLayerControlCollapsed && (
        <MapCurrentWeatherCard key={focusCoordinates?.join(",") ?? "pattani"} focusCoordinates={focusCoordinates} liveTest={weatherLiveTest} mapLocation={weatherMapLocation} />
      )}

      {showMapExtras && showReadOnlyTools && !isMapPopupOpen && isLayerControlCollapsed && <MapWeatherHistory />}

      {showMapExtras ? <MapLegendOverlay
        publicMode={publicMode}
        placeControl={LONGDO_PLACES_AVAILABLE && activeBaseMap === "longdo" && showReadOnlyTools && leafletMapRef.current
          ? <LongdoPublicPlaceControl map={leafletMapRef.current} /> : undefined}
        publicStatusSummary={publicStatusSummary}
        isSidebarCollapsed={isSidebarCollapsed}
        sidePaneControl={sidePaneControl}
        systemData={legendSystemData}
        mapStyles={mapStyles}
        mapReady={mapReady}
        isMapPopupOpen={isMapPopupOpen}
        isLayerControlCollapsed={isLayerControlCollapsed}
        setIsLayerControlCollapsed={setIsLayerControlCollapsed}
        administrativeBoundaries={administrativeBoundaries}
        showFloodLayer={showFloodLayer}
        setShowFloodLayer={setShowFloodLayer}
        effectiveShowFloodLayer={effectiveShowFloodLayer}
        detourDisplayMode={detourDisplayMode}
        setDetourDisplayMode={setDetourDisplayMode}
        floodDisplayMode={floodDisplayMode}
        setFloodDisplayMode={setFloodDisplayMode}
        showDetourLayer={showDetourLayer}
        setShowDetourLayer={setShowDetourLayer}
        effectiveShowDetourLayer={effectiveShowDetourLayer}
        showMainHwy={showMainHwy}
        setShowMainHwy={setShowMainHwy}
        showSecHwy={showSecHwy}
        setShowSecHwy={setShowSecHwy}
        showSecondaryAtCurrentZoom={showSecondaryAtCurrentZoom}
        forceShowAllHighways={forceShowAllHighways}
        setForceShowAllHighways={setForceShowAllHighways}
        showOffices={showOffices}
        setShowOffices={setShowOffices}
        showHighwayShields={showHighwayShields}
        setShowHighwayShields={setShowHighwayShields}
        legendRouteList={legendRouteList}
        setLegendRouteList={setLegendRouteList}
        legendRoutes={legendRoutes}
        activeBaseMap={activeBaseMap}
        terrainPreview={terrainPreview}
        longdoVectorPreview={longdoVectorPreview}
        combinedBasemapPreview={combinedBasemapPreview}
        pendingBaseMap={pendingBaseMap}
        baseMapStatus={baseMapStatus}
        switchBaseMap={switchBaseMap}
        resetCamera={resetCamera}
        locateUser={locateUser}
        onZoomIn={() => leafletMapRef.current?.zoomIn()}
        onZoomOut={() => leafletMapRef.current?.zoomOut()}
        isLocating={isLocating}
        locationStatus={locationStatus}
        previewPointPhoto={previewPointPhoto}
        setPreviewPointPhoto={setPreviewPointPhoto}
      /> : <div className="absolute right-3 top-3 z-[520] flex gap-1" aria-label="ปรับขนาดแผนที่" role="group">
        <button type="button" className="hdms-map-control min-h-11 min-w-11 rounded-lg shadow" aria-label="ซูมเข้า" onClick={() => leafletMapRef.current?.zoomIn()}>+</button>
        <button type="button" className="hdms-map-control min-h-11 min-w-11 rounded-lg shadow" aria-label="ซูมออก" onClick={() => leafletMapRef.current?.zoomOut()}>−</button>
      </div>}
    </div>
  );
}
