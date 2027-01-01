"use client";

import React, { useEffect } from "react";
import { incidentPolylineMidpoint } from "./incident-polyline-midpoint";
import type { LatLng, Marker, Polyline } from "leaflet";
import { DetourRoute, FloodRoute, SystemDataPayload } from "@/db/default-data";
import { LAYER_CONFIG } from "@/lib/constants";
import { buildDetourPopupHtml, detourMapNavigationCaption, detourMapNavigationLabel } from "./detour-map-popup";
import { resolveDetourGoogleMapsNavigation } from "@/lib/detour-navigation";
import { isDetourDirectionAllowed, type DetourDirection } from "@/lib/detour-presentation";
import { getLinkedDetoursForFlood } from "@/lib/event-detour-links";
import { groupFloodRoutesIntoEvents, parseFloodDirectionMeta, resolveFloodWaterReading } from "@/lib/flood-event-schema";
import { getTrafficPresentation, TRAFFIC_ACCENT } from "@/lib/traffic-presentation";
import { getDetourSymbolOffsets } from "./detour-symbol-spacing";
import { drawFloodStatusAccent } from "./longdo-flood-status-accent";
import {
  addLineCasing,
  bindPublicEndpointInspector,
  bindSharedMapPopup,
  buildMapDetourEndpointPopup,
  buildDetourFallbackPinSpec,
  hasSeparateDetourLines,
  bindFloodMapPopup,
  dashArrayFor,
  getPublicMapDetourEndpointLabel,
  isFloodLineVisibleOnCurrentMap,
  labelPublicDetourEndpointMarker,
  parseRouteCoordinates,
  toLeafletLatLng,
  type AnimatedLineEntry,
  type FloodLineEntry,
} from "./longdo-map-popups";
import {
  buildDetourPhotoBadgeSpec,
  buildDetourSymbolIconSpec,
  type FloodPinPresentation,
  buildFloodMarkerCandidates,
  buildZoomAdaptiveFloodPinSpec,
  resolveFloodIncidentAnchor,
  resolveDetourDefaultDirection,
  resolveDetourPhotoPointCoords,
} from "./longdo-layer-builders";

type IncidentSymbol = { key: string; marker: Marker; left: number; top: number; kind: "flood" | "detour" };

export function resolveMapDetourDash(style: Parameters<typeof dashArrayFor>[0]): string | undefined {
  if (style?.pattern === "solid") return undefined;
  return dashArrayFor(style) ?? "8 6";
}

const DETOUR_DIRECTION_CHANGED = "hdms:detourdirectionchange";

export interface UseLongdoPopupBridgeParams {
  leafletMapRef: React.MutableRefObject<any>;
  leafletRef: React.MutableRefObject<any>;
  systemDataRef: React.MutableRefObject<SystemDataPayload>;
  onSelectFloodRef: React.MutableRefObject<((id: string) => void) | undefined>;
  onOpenFloodDetoursRef: React.MutableRefObject<((id: string) => void) | undefined>;
  onSelectDetourRef: React.MutableRefObject<((detour: DetourRoute, endpointDirection?: DetourDirection) => void) | undefined>;
  setPreviewPointPhoto: React.Dispatch<React.SetStateAction<{ url: string; title: string } | null>>;
}

/**
 * Registers global popup DOM event handlers (window.__toggleDetourPopupDir,
 * __openFloodDossier, __openDetourModal, etc.) and cleans them up on unmount.
 */
export function useLongdoPopupBridge({
  leafletMapRef,
  leafletRef,
  systemDataRef,
  onSelectFloodRef,
  onOpenFloodDetoursRef,
  onSelectDetourRef,
  setPreviewPointPhoto,
}: UseLongdoPopupBridgeParams) {
  useEffect(() => {
    const activeDirMap: Record<string, "FORWARD" | "REVERSE"> = {};

    (window as any).__getDetourCurrentDir = (id: string, fallback: "FORWARD" | "REVERSE" = "FORWARD") => {
      return activeDirMap[id] || fallback;
    };

    (window as any).__openFloodDossier = (id: string) => {
      leafletMapRef.current?.closePopup();
      onSelectFloodRef.current?.(id);
    };

    (window as any).__openFloodDetourDossier = (id: string) => {
      leafletMapRef.current?.closePopup();
      if (onOpenFloodDetoursRef.current) {
        onOpenFloodDetoursRef.current(id);
      } else {
        onSelectFloodRef.current?.(id);
      }
    };

    (window as any).__focusFloodOnMap = (id: string) => {
      const map = leafletMapRef.current;
      const L = leafletRef.current;
      const flood = (systemDataRef.current.floodRoutes || []).find((f) => f.id === id);
      if (!map || !L || !flood) return;
      const coords = parseRouteCoordinates(flood.coordinates_json);
      if (coords.length >= 2) {
        map.fitBounds(L.latLngBounds(coords.map(toLeafletLatLng)), { padding: [48, 48], maxZoom: 16 });
      } else if (
        coords.length === 1 &&
        Number.isFinite(coords[0][0]) &&
        Number.isFinite(coords[0][1]) &&
        (coords[0][0] !== 0 || coords[0][1] !== 0)
      ) {
        map.setView(toLeafletLatLng(coords[0]), 15);
      } else if (
        Number.isFinite(flood.lat_start) &&
        Number.isFinite(flood.lon_start) &&
        (flood.lat_start !== 0 || flood.lon_start !== 0)
      ) {
        map.setView([flood.lat_start, flood.lon_start], 15);
      }
    };

    (window as any).__openDetourModal = (id: string, endpointDirection?: DetourDirection) => {
      const routes = systemDataRef.current.detourRoutes || [];
      const detour = routes.find((d) => d.id === id);
      if (detour) {
        onSelectDetourRef.current?.(detour, endpointDirection);
      }
    };

    (window as any).__openDetourPointPhoto = (url: string, title?: string) => {
      if (!url) return;
      setPreviewPointPhoto({ url, title: title || "ภาพทางเข้าเส้นทางเลี่ยง" });
    };

    const handleMapsClick = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[data-map-detour-navigation]") : null;
      if (!link || !link.hasAttribute("href")) return;
      const detour = (systemDataRef.current.detourRoutes || []).find((route) => route.id === link.dataset.routeId);
      const direction = link.dataset.direction;
      const nav = detour && (direction === "FORWARD" || direction === "REVERSE")
        ? resolveDetourGoogleMapsNavigation(detour, direction, systemDataRef.current.floodRoutes || [])
        : undefined;
      if (!nav?.url) {
        event.preventDefault();
        link.removeAttribute("href");
        link.setAttribute("aria-disabled", "true");
        link.tabIndex = -1;
        if (nav?.warning) alert(nav.warning);
        return;
      }
      if (link.href !== nav.url) link.href = nav.url;
    };
    // Capture before Leaflet stops bubbling; let the native link open Maps.
    document.addEventListener("click", handleMapsClick, true);
    const handleAdminDossierClick = (event: MouseEvent) => {
      const button = event.target instanceof Element
        ? event.target.closest<HTMLButtonElement>("button[data-admin-detour-dossier]") : null;
      if (!button || !leafletMapRef.current?.getContainer?.().contains(button)) return;
      const detour = (systemDataRef.current.detourRoutes || []).find(route => route.id === button.dataset.routeId);
      if (!detour) return;
      const popup = button.closest("[data-detour-map-popup]");
      const direction = popup?.querySelector('button[id^="detour-btn-rev-"][aria-pressed="true"]') ? "REVERSE" : "FORWARD";
      event.preventDefault();
      event.stopPropagation();
      leafletMapRef.current?.closePopup();
      onSelectDetourRef.current?.(detour, direction);
    };
    document.addEventListener("click", handleAdminDossierClick, true);


    (window as any).__toggleDetourPopupDir = (id: string, dir: "FORWARD" | "REVERSE", confirmed = false) => {
      const routes = systemDataRef.current.detourRoutes || [];
      const route = routes.find((d) => String(d.id || "").replace(/[^a-zA-Z0-9_-]/g, "_") === id);
      if (!isDetourDirectionAllowed(route?.direction_mode, dir)) return;
      activeDirMap[id] = dir;
      if (route) leafletMapRef.current?.fire(DETOUR_DIRECTION_CHANGED, { detourId: route.id });
      const fwdBtn = document.getElementById(`detour-btn-fwd-${id}`);
      const revBtn = document.getElementById(`detour-btn-rev-${id}`);
      const fwdDesc = document.getElementById(`detour-desc-fwd-${id}`);
      const revDesc = document.getElementById(`detour-desc-rev-${id}`);
      if (!fwdBtn || !revBtn || !fwdDesc || !revDesc) return;

      const navBtn = document.getElementById(`detour-nav-btn-${id}`) as HTMLAnchorElement | null;
      const navSub = navBtn?.querySelector(".doh-detour-nav-sub");
      if (navBtn && route && confirmed) {
        const caption = detourMapNavigationCaption(dir);
        if (navSub) navSub.textContent = caption;
        navBtn.setAttribute("aria-label", detourMapNavigationLabel(caption, dir === "FORWARD" ? navBtn.dataset.fwd : navBtn.dataset.rev));
        const navigation = resolveDetourGoogleMapsNavigation(route, dir, systemDataRef.current.floodRoutes || []);
        navBtn.dataset.direction = dir;
        if (navigation.url) {
          navBtn.href = navigation.url;
          navBtn.removeAttribute("aria-disabled");
          navBtn.removeAttribute("tabindex");
          navBtn.removeAttribute("title");
        } else {
          navBtn.removeAttribute("href");
          navBtn.setAttribute("aria-disabled", "true");
          navBtn.tabIndex = -1;
          navBtn.title = navigation.warning ?? "";
        }
      }

      if (dir === "FORWARD") {
        fwdBtn.setAttribute("aria-pressed", "true");
        revBtn.setAttribute("aria-pressed", "false");
        fwdDesc.classList.remove("hidden");
        fwdDesc.classList.add("block");
        revDesc.classList.remove("block");
        revDesc.classList.add("hidden");
      } else {
        revBtn.setAttribute("aria-pressed", "true");
        fwdBtn.setAttribute("aria-pressed", "false");
        revDesc.classList.remove("hidden");
        revDesc.classList.add("block");
        fwdDesc.classList.remove("block");
        fwdDesc.classList.add("hidden");
      }
    };

    return () => {
      delete (window as any).__openFloodDossier;
      delete (window as any).__openFloodDetourDossier;
      delete (window as any).__focusFloodOnMap;
      delete (window as any).__toggleDetourPopupDir;
      delete (window as any).__openDetourModal;
      delete (window as any).__openDetourPointPhoto;
      document.removeEventListener("click", handleMapsClick, true);
      document.removeEventListener("click", handleAdminDossierClick, true);
      delete (window as any).__getDetourCurrentDir;
    };
  }, []);
}

export interface UseLongdoRouteLayersParams {
  publicMode: boolean;
  leafletMapRef: React.MutableRefObject<any>;
  onFocusOverviewDetour: (id: string, direction: "FORWARD" | "REVERSE") => void;
  onActivateMapEntity?: (entity: { type: "FLOOD" | "DETOUR"; id: string }) => void;
  mapReady: boolean;
  systemData: SystemDataPayload;
  drawnFloodRoutes: SystemDataPayload["floodRoutes"];
  drawnDetourRoutes: SystemDataPayload["detourRoutes"];
  mapStyles: NonNullable<SystemDataPayload["mapStyles"]>;
  effectiveShowDetourLayer: boolean;
  effectiveShowFloodLayer: boolean;
  floodDisplayMode: "EVENTS" | "SEGMENTS";
  detourDisplayMode: "GROUPED" | "DIRECTIONS";
  currentZoom: number;
  selectedDetourPopupId: string | null;
  leafletRef: React.MutableRefObject<any>;
  rendererRef: React.MutableRefObject<any>;
  detourGroupRef: React.MutableRefObject<any>;
  floodGroupRef: React.MutableRefObject<any>;
  detourLinesRef: React.MutableRefObject<Array<AnimatedLineEntry & { id: string; filterOpacity: number }>>;
  floodLinesRef: React.MutableRefObject<Record<string, FloodLineEntry & { baseOpacity: number; filterOpacity: number }>>;
  selectedFloodIdRef: React.MutableRefObject<string | null | undefined>;
}

// A marker is a button, not the map background. Leaflet focuses the map on
// a bubbled mousedown, which can scroll the Admin workspace before mouseup.
function keepFloodMarkerPressOnButton(marker: Marker) {
  marker.getElement()?.addEventListener("mousedown", event => event.stopPropagation());
}

/**
 * Manages drawing active Detour routes (forward, reverse, entrance photo markers)
 * and Flood routes (polylines + de-overlapped segment/event capsule markers).
 */
export function useLongdoRouteLayers({
  publicMode,
  leafletMapRef,
  onFocusOverviewDetour,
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
  selectedDetourPopupId,
  leafletRef,
  rendererRef,
  detourGroupRef,
  floodGroupRef,
  detourLinesRef,
  floodLinesRef,
  selectedFloodIdRef,
  onActivateMapEntity,
}: UseLongdoRouteLayersParams) {
  const overviewFocusRef = React.useRef(onFocusOverviewDetour);
  overviewFocusRef.current = onFocusOverviewDetour;
  const activationRef = React.useRef(onActivateMapEntity);
  activationRef.current = onActivateMapEntity;
  const detourPhotoMarkerRefs = React.useRef<Array<{
    marker: any;
    point: "START" | "END";
    hasPhoto: boolean;
    detourId: string;
    refreshLabel?: () => void;
  }>>([]);
  // Flood markers are retained across zoom changes in both display modes. Replacing only
  // their icon preserves an open Leaflet popup instead of destroying its layer.
  const floodMarkerRefs = React.useRef<Array<{
    marker: any;
    item: FloodPinPresentation;
    ariaLabel: string;
    color: string;
  }>>([]);

  const incidentFloodSymbols = React.useRef<IncidentSymbol[]>([]);
  const incidentDetourSymbols = React.useRef<IncidentSymbol[]>([]);
  const incidentLayoutFrame = React.useRef(0);
  const scheduleIncidentLayout = React.useCallback(() => {
    if (incidentLayoutFrame.current) return;
    incidentLayoutFrame.current = window.requestAnimationFrame(() => {
      incidentLayoutFrame.current = 0;
      const map = leafletMapRef.current;
      if (!map) return;
      const visible = [...incidentDetourSymbols.current, ...incidentFloodSymbols.current].flatMap(item => {
        const element = item.marker.getElement();
        return element && element.style.display !== "none" ? [{ ...item, element }] : [];
      });
      const offsets = getDetourSymbolOffsets(visible.map(({ key, marker }) => {
        const { x, y } = map.project(marker.getLatLng()).round();
        return { key, x, y };
      }));
      for (const { key, element, left, top, kind } of visible) {
        const { x, y } = offsets.get(key) ?? { x: 0, y: 0 };
        element.style.marginLeft = left + x + "px";
        element.style.marginTop = top + y + "px";
        element.toggleAttribute(kind === "detour" ? "data-detour-symbol-shifted" : "data-flood-symbol-shifted", Boolean(x || y));
        element.style.setProperty("--hdms-detour-leader-length", Math.hypot(x, y) + "px");
        element.style.setProperty("--hdms-detour-leader-angle", Math.atan2(-y, -x) + "rad");
      }
    });
  }, [leafletMapRef]);
  useEffect(() => {
    const map = leafletMapRef.current;
    if (!mapReady || !map) return;
    map.on("zoomend", scheduleIncidentLayout);
    return () => {
      map.off("zoomend", scheduleIncidentLayout);
      if (incidentLayoutFrame.current) window.cancelAnimationFrame(incidentLayoutFrame.current);
      incidentLayoutFrame.current = 0;
    };
  }, [mapReady, leafletMapRef, scheduleIncidentLayout]);

  const endpointPresentation = React.useRef({ currentZoom, selectedDetourPopupId });
  endpointPresentation.current = { currentZoom, selectedDetourPopupId };

  const syncDetourPhotoMarker = (
    L: any, marker: any, point: "START" | "END", hasPhoto: boolean, detourId: string
  ) => {
    const { currentZoom: zoom, selectedDetourPopupId: selected } = endpointPresentation.current;
    const visible = marker.__dohEndpointFilterVisible !== false &&
      (selected ? selected === detourId : zoom >= 14);
    const variant = selected === detourId || zoom >= 14 ? "FULL" : "COMPACT";
    // Keep Leaflet interaction bound. CSS removes hidden pins from hit testing and tab order.
    if (marker.__dohEndpointVariant !== variant) {
      marker.__dohEndpointVariant = variant;
      marker.setIcon(L.divIcon(hasPhoto
        ? buildDetourPhotoBadgeSpec(point, variant)
        : buildDetourFallbackPinSpec(point, variant)));
    }
    marker.setOpacity(visible ? 1 : 0);
    const element = marker.getElement?.();
    if (element) {
      element.style.display = visible ? "" : "none";
      element.style.pointerEvents = visible ? "" : "none";
    }
  };
  // 4c. Detour routes + bidirectional symbol & entrance photo markers
  useEffect(() => {
    const L = leafletRef.current;
    const group = detourGroupRef.current;
    const map = leafletMapRef.current;
    detourLinesRef.current = [];
    detourPhotoMarkerRefs.current = [];
    if (!mapReady || !L || !group || !map) return;
    group.clearLayers();
    incidentDetourSymbols.current = [];
    scheduleIncidentLayout();
    if (!effectiveShowDetourLayer) return;
    const renderer = rendererRef.current;
    const detourStyle = mapStyles.detour;
    const dColor = detourStyle?.color || LAYER_CONFIG.DETOUR_YELLOW_LINE.color;
    const detourPinColor = TRAFFIC_ACCENT.amber;
    const dDash = resolveMapDetourDash(detourStyle);

    drawnDetourRoutes.forEach((detour) => {
      if (!detour.is_active) return;
      const dirMode = detour.direction_mode || "TWO_WAY";
      const fwdCoords = parseRouteCoordinates(detour.coordinates_json);
      const revCoords = parseRouteCoordinates(detour.reverse_coordinates_json);

      const defaultDir = resolveDetourDefaultDirection(detour, systemData);
      const paired = dirMode === "TWO_WAY" && hasSeparateDetourLines(detour, fwdCoords, revCoords);
      const grouped = paired && detourDisplayMode === "GROUPED";
      const forwardPopupDir = paired ? "FORWARD" : defaultDir;
      const safeDetourId = String(detour.id).replace(/[^a-zA-Z0-9_-]/g, "_");
      const popupFor = (direction: "FORWARD" | "REVERSE", split: boolean) => {
        const remembered = split ? direction : (window as any).__getDetourCurrentDir?.(safeDetourId, direction) || direction;
        return buildDetourPopupHtml(detour, isDetourDirectionAllowed(detour.direction_mode, remembered) ? remembered : direction, systemData, publicMode, !split);
      };
      const activateDirection = (direction: "FORWARD" | "REVERSE", split: boolean) => {
        activationRef.current?.({ type: "DETOUR", id: detour.id });
        if (split) (window as any).__toggleDetourPopupDir?.(safeDetourId, direction);
      };
      const addDirectionMarker = (latLngs: ReturnType<typeof toLeafletLatLng>[], direction: "FORWARD" | "REVERSE", split: boolean) => {
        // Geometry, popup and filtering all keep the original detour identity.
        const center = incidentPolylineMidpoint(latLngs.map(([lat, lon]) => [lon, lat]));
        if (!center) return;
        const marker = L.marker(center, { icon: L.divIcon(buildDetourSymbolIconSpec(detourPinColor)), interactive: true })
          .addTo(group);
        bindSharedMapPopup(L, map, marker, "detour", publicMode, () => popupFor(direction, split));
        marker.__dohFilterId = detour.id;
        const title = split && direction === "REVERSE" ? "ขากลับ B → A" : split ? "ขาไป A → B" : "ทางเลี่ยง";
        const element = marker.getElement?.() as HTMLElement | undefined;
        if (element) {
          element.setAttribute("aria-label", `${title}: ${detour.route_name}`);
          incidentDetourSymbols.current.push({
            key: `detour:${String(detour.id)}:${direction}`, marker, kind: "detour",
            left: Number.parseFloat(element.style.marginLeft) || 0,
            top: Number.parseFloat(element.style.marginTop) || 0,
          });
          marker.__dohAfterMarkerFilter = scheduleIncidentLayout;
        }
        marker.on("popupopen", () => activateDirection(direction, split));
        marker.on("click", (e: any) => {
          L.DomEvent.stopPropagation(e);
          marker.openPopup();
        });
      };

      let forwardLine: Polyline | undefined;

      // Draw forward A->B line if mode is TWO_WAY or FORWARD_ONLY
      if (dirMode !== "REVERSE_ONLY" && fwdCoords.length >= 2) {
        const latLngs = fwdCoords.map(toLeafletLatLng);
        const forwardWeight = detourStyle?.weight || LAYER_CONFIG.DETOUR_YELLOW_LINE.weight;
        const casing = addLineCasing(L, group, latLngs, detourStyle || {}, forwardWeight, renderer);
        if (casing) {
          casing.__dohFilterId = detour.id;
          casing.__dohBaseOpacity = detourStyle?.opacity ?? LAYER_CONFIG.DETOUR_YELLOW_LINE.opacity;
        }
        const polyline = L.polyline(latLngs as any, {
          color: dColor,
          weight: forwardWeight,
          dashArray: dDash,
          opacity: detourStyle?.opacity ?? LAYER_CONFIG.DETOUR_YELLOW_LINE.opacity,
          renderer,
        }).addTo(group);
        forwardLine = polyline;
        polyline.__dohFilterId = detour.id;
        polyline.__dohBaseOpacity = detourStyle?.opacity ?? LAYER_CONFIG.DETOUR_YELLOW_LINE.opacity;
        detourLinesRef.current.push({
          id: detour.id,
          line: polyline,
          motionDirection: dirMode === "TWO_WAY" && !paired ? "both" : "forward",
          baseWeight: detourStyle?.weight || LAYER_CONFIG.DETOUR_YELLOW_LINE.weight,
          baseOpacity: detourStyle?.opacity ?? LAYER_CONFIG.DETOUR_YELLOW_LINE.opacity,
          filterOpacity: 1,
        });
        bindSharedMapPopup(L, map, polyline, "detour", publicMode, () => popupFor(forwardPopupDir, paired));
        polyline.on("popupopen", () => activateDirection(forwardPopupDir, paired));
        polyline.on("click", (e: any) => {
          L.DomEvent.stopPropagation(e);
          polyline.openPopup(e.latlng);
        });
        // Grouping is a marker choice, never a change to travel geometry.
        const markerLine = grouped && defaultDir === "REVERSE" && revCoords.length >= 2 ? revCoords.map(toLeafletLatLng) : latLngs;
        addDirectionMarker(markerLine, grouped ? defaultDir : forwardPopupDir, paired && !grouped);
      }

      // Draw reverse B->A line if present and distinct (or when REVERSE_ONLY)
      if (dirMode === "REVERSE_ONLY" || (dirMode === "TWO_WAY" && (fwdCoords.length < 2 || paired))) {
        const effectiveRev = revCoords.length >= 2 ? revCoords : dirMode === "REVERSE_ONLY" ? fwdCoords : [];
        if (effectiveRev.length >= 2) {
          const revLatLngs = effectiveRev.map(toLeafletLatLng);
          const revColor = dColor;
          const reverseWeight = detourStyle?.weight || LAYER_CONFIG.DETOUR_YELLOW_LINE.weight;
          const casing = addLineCasing(L, group, revLatLngs, detourStyle || {}, reverseWeight, renderer);
          if (casing) {
            casing.__dohFilterId = detour.id;
            casing.__dohBaseOpacity = detourStyle?.opacity ?? LAYER_CONFIG.DETOUR_YELLOW_LINE.opacity;
          }
          const revPolyline = L.polyline(revLatLngs as any, {
            color: revColor,
            weight: reverseWeight,
            dashArray: dDash,
            opacity: detourStyle?.opacity ?? LAYER_CONFIG.DETOUR_YELLOW_LINE.opacity,
            renderer,
          }).addTo(group);
          revPolyline.__dohFilterId = detour.id;
          revPolyline.__dohBaseOpacity = detourStyle?.opacity ?? LAYER_CONFIG.DETOUR_YELLOW_LINE.opacity;
          detourLinesRef.current.push({
            id: detour.id,
            line: revPolyline,
            motionDirection: revCoords.length >= 2 ? "forward" : "reverse",
            baseWeight: reverseWeight,
            baseOpacity: detourStyle?.opacity ?? LAYER_CONFIG.DETOUR_YELLOW_LINE.opacity,
            filterOpacity: 1,
          });
          const reversePopupIsExplicit = (anchor?: LatLng) => {
            if (!grouped || !forwardLine?.options.interactive || !anchor) return true;
            // Canvas gives the topmost (reverse) stroke the click when both
            // directions are hit at this zoom. Keep that common hit generic.
            const point = map.latLngToLayerPoint(anchor);
            const nearest = forwardLine.closestLayerPoint(point);
            const hitRadius = forwardWeightForHit + (renderer?.options.tolerance ?? 0);
            return !nearest || point.distanceTo(nearest) > hitRadius;
          };
          const forwardWeightForHit = (forwardLine?.options.weight ?? 0) / 2;
          bindSharedMapPopup(L, map, revPolyline, "detour", publicMode, () =>
            reversePopupIsExplicit(revPolyline.getPopup()?.getLatLng()) ? popupFor("REVERSE", true) : popupFor("FORWARD", false)
          );
          if (!grouped) addDirectionMarker(revLatLngs, "REVERSE", true);
          revPolyline.on("popupopen", () => {
            const explicit = reversePopupIsExplicit(revPolyline.getPopup()?.getLatLng());
            activateDirection(explicit ? "REVERSE" : "FORWARD", explicit);
          });
          revPolyline.on("click", (e: any) => {
            L.DomEvent.stopPropagation(e);
            revPolyline.openPopup(e.latlng);
          });
        }
      }

      // The same valid A/B geometry may be shown at close zoom, even without photos.
      const startPhoto = detour.detour_meta?.start_point_photo;
      const endPhoto = detour.detour_meta?.end_point_photo;
      const { start, end } = resolveDetourPhotoPointCoords(detour, fwdCoords);
      const endpointEntries = [
        {
          point: "START" as const,
          photo: startPhoto,
          pin: start,
          photoTooltip: `📷 ภาพทางเข้าจุดเริ่มต้น A (${detour.route_name})`,
          fallbackTooltip: `📍 จุดเริ่มต้น A (${detour.route_name})`,
        },
        {
          point: "END" as const,
          photo: endPhoto,
          pin: end,
          photoTooltip: `📷 ภาพทางเข้าจุดสิ้นสุด B - ฝั่งขากลับ (${detour.route_name})`,
          fallbackTooltip: `📍 จุดสิ้นสุด B - ฝั่งขากลับ (${detour.route_name})`,
        },
      ];

      const validEntries = endpointEntries.filter(({ pin }) =>
        Number.isFinite(pin.lat) && Number.isFinite(pin.lon) && !(pin.lat === 0 && pin.lon === 0)
      );
      const markers = new Map<"START" | "END", any>();
      const directionForEndpoint = () => {
        const id = String(detour.id || "").replace(/[^a-zA-Z0-9_-]/g, "_");
        const chosen = (window as Window & { __getDetourCurrentDir?: (id: string, fallback: "FORWARD" | "REVERSE") => "FORWARD" | "REVERSE" }).__getDetourCurrentDir?.(id, defaultDir);
        return chosen && isDetourDirectionAllowed(detour.direction_mode, chosen) ? chosen : defaultDir;
      };
      validEntries.forEach(({ point, photo, pin, photoTooltip, fallbackTooltip }) => {
        const hasPhoto = Boolean(typeof photo?.url === "string" && photo.url.trim());
        const markerIcon = L.divIcon(
          hasPhoto ? buildDetourPhotoBadgeSpec(point) : buildDetourFallbackPinSpec(point)
        );
        const marker = L.marker([pin.lat, pin.lon], {
          icon: markerIcon,
          interactive: true,
          zIndexOffset: 200,
        })
          .bindTooltip(hasPhoto ? photoTooltip : fallbackTooltip, { direction: "top" })
          .addTo(group);
        bindSharedMapPopup(L, map, marker, "endpoint", publicMode, () =>
          buildMapDetourEndpointPopup(detour, point, photo, directionForEndpoint(), systemData.floodRoutes || [], pin, publicMode)
        );
        markers.set(point, marker);
        const refreshLabel = publicMode
          ? () => labelPublicDetourEndpointMarker(marker, getPublicMapDetourEndpointLabel(detour, point))
          : undefined;
        if (publicMode) bindPublicEndpointInspector(L, map, marker, markers, point,
          () => overviewFocusRef.current(detour.id, directionForEndpoint()), false);
        detourPhotoMarkerRefs.current.push({ marker, point, hasPhoto, detourId: detour.id, refreshLabel });
        marker.__dohApplyEndpointFilter = (visible: boolean) => {
          marker.__dohEndpointFilterVisible = visible;
          syncDetourPhotoMarker(L, marker, point, hasPhoto, detour.id);
          refreshLabel?.();
        };
        syncDetourPhotoMarker(L, marker, point, hasPhoto, detour.id);
        refreshLabel?.();
        marker.__dohFilterId = detour.id;
        marker.on("popupopen", () => activationRef.current?.({ type: "DETOUR", id: detour.id }));
        marker.on("click", (e: any) => {
          L.DomEvent.stopPropagation(e);
          marker.openPopup();
        });
      });
    });

    const refreshDirectionLabels = ({ detourId }: { detourId: string }) => {
      for (const entry of detourPhotoMarkerRefs.current) {
        if (entry.detourId === detourId) entry.refreshLabel?.();
      }
    };
    if (publicMode) map.on(DETOUR_DIRECTION_CHANGED, refreshDirectionLabels);
    return () => {
      if (publicMode) map.off(DETOUR_DIRECTION_CHANGED, refreshDirectionLabels);
      incidentDetourSymbols.current = [];
      scheduleIncidentLayout();
      detourLinesRef.current = [];
      detourPhotoMarkerRefs.current = [];
      group.clearLayers();
    };
  }, [mapReady, drawnDetourRoutes, effectiveShowDetourLayer, detourDisplayMode, mapStyles, publicMode, scheduleIncidentLayout]);

  // A/B photo markers reveal progressively without recreating detour layers or
  // their open popups: show only the selected detour, or nearby endpoints at close zoom.
  useEffect(() => {
    const L = leafletRef.current;
    if (!mapReady || !L) return;
    detourPhotoMarkerRefs.current.forEach(({ marker, point, hasPhoto, detourId, refreshLabel }) => {
      syncDetourPhotoMarker(L, marker, point, hasPhoto, detourId);
      refreshLabel?.();
    });
  }, [mapReady, currentZoom, selectedDetourPopupId, leafletRef]);

  // 4d. Flood routes + capsule markers (Hide flood line when confirmed water_level_cm === 0 while preserving DB history).
  useEffect(() => {
    const L = leafletRef.current;
    const group = floodGroupRef.current;
    const map = leafletMapRef.current;
    floodLinesRef.current = {};
    floodMarkerRefs.current = [];
    if (!mapReady || !L || !group || !map) return;
    group.clearLayers();
    incidentFloodSymbols.current = [];
    scheduleIncidentLayout();
    if (!effectiveShowFloodLayer) return;
    const registerFloodSymbol = (key: string, marker: Marker) => {
      incidentFloodSymbols.current.push({ key: "flood:" + key, marker, left: -14, top: -14, kind: "flood" });
      Object.assign(marker, { __dohAfterMarkerFilter: scheduleIncidentLayout });
    };
    const renderer = rendererRef.current;
    const floodStyle = mapStyles.flood;
    const fColor = floodStyle?.color || LAYER_CONFIG.FLOOD_RED_LINE.color;
    const segmentAccent = (flood: FloodRoute) =>
      getTrafficPresentation(flood.traffic_status, flood.water_level_cm, flood.direction_meta?.trafficStatusDetail).hex;
    const fBaseWeight = floodStyle?.weight || LAYER_CONFIG.FLOOD_RED_LINE.weight;
    const fOpacity = floodStyle?.opacity ?? LAYER_CONFIG.FLOOD_RED_LINE.opacity;
    const fDash = dashArrayFor(floodStyle);

    const countDetoursForFlood = (flood: FloodRoute) => getLinkedDetoursForFlood(flood, systemData).length;

    const visibleFloods = drawnFloodRoutes.filter(isFloodLineVisibleOnCurrentMap);

    // First draw polylines for all visible flood routes using configured unified line style
    visibleFloods.forEach((flood) => {
      const coords = parseRouteCoordinates(flood.coordinates_json);
      if (coords.length >= 2) {
        const selectedWeight = fBaseWeight + (flood.id === selectedFloodIdRef.current ? 1.5 : 0);
        const latLngs = coords.map(toLeafletLatLng);
        const casing = addLineCasing(L, group, latLngs, floodStyle || {}, selectedWeight, renderer);
        if (casing) {
          casing.__dohFilterId = flood.id;
          casing.__dohBaseOpacity = fOpacity;
        }
        const polyline = L.polyline(coords.map(toLeafletLatLng) as any, {
          color: fColor,
          weight: selectedWeight,
          opacity: fOpacity,
          dashArray: fDash,
          renderer,
        }).addTo(group);
        polyline.__dohFilterId = flood.id;
        polyline.__dohBaseOpacity = fOpacity;
        const accent = drawFloodStatusAccent(L, group, latLngs, renderer, flood, selectedWeight, fOpacity) as ReturnType<typeof drawFloodStatusAccent> & {
          __dohFilterId: string;
          __dohBaseOpacity: number;
        };
        accent.__dohFilterId = flood.id;
        accent.__dohBaseOpacity = fOpacity;
        floodLinesRef.current[flood.id] = {
          line: polyline,
          baseWeight: fBaseWeight,
          baseOpacity: fOpacity,
          filterOpacity: 1,
          casing,
          baseBorderWidth: Number(floodStyle?.borderWidth) || 0,
        };
        bindFloodMapPopup(L, map, polyline, flood, countDetoursForFlood(flood), publicMode);
        polyline.on("click", (e: any) => {
          L.DomEvent.stopPropagation(e);
          activationRef.current?.({ type: "FLOOD", id: flood.id });
          polyline.openPopup(e.latlng);
        });
      }
    });

    if (floodDisplayMode === "EVENTS") {
      // Merged parent event capsule markers
      const parentEvents = groupFloodRoutesIntoEvents(visibleFloods);
      parentEvents.forEach((ev) => {
        const evPresentation = getTrafficPresentation(ev.mostSevereStatus, ev.maxWaterLevelCm);
        const zIndexMap = { red: 1000, orange: 800, amber: 700, sky: 600, slate: 400, emerald: 200 } as const;
        const zIndex = zIndexMap[evPresentation.color];
        const hasReading = ev.segments.some(seg => resolveFloodWaterReading(seg.direction_meta, seg.water_level_cm).known);
        const level = hasReading ? `${ev.maxWaterLevelCm} ซม.` : "รอตรวจสอบระดับน้ำ";
        const item: FloodPinPresentation = {
          flood: { route_no: ev.routeNo },
          capsuleClass: evPresentation.capsuleClass,
          statusLabel: evPresentation.label,
          sideBadge: "",
          segmentCount: ev.segments.length,
          levelText: level,
        };
        const pinColor = evPresentation.hex;
        const pinIcon = L.divIcon(buildZoomAdaptiveFloodPinSpec(item, currentZoom, pinColor));

        // Match the marker’s severity with the actual representative taken
        // from the portal's already-visible records, not the wider registry.
        const primarySeg = ev.segments.filter(seg =>
          parseFloodDirectionMeta(seg.direction_meta, seg).trafficStatusDetail === ev.mostSevereStatus
        ).sort((a, b) => String(a.id).localeCompare(String(b.id)))[0] ?? ev.segments[0];
        const anchor = primarySeg && resolveFloodIncidentAnchor(primarySeg);
        if (!anchor) return;
        const locationNote = anchor.recordedStart ? " · พิกัดเริ่มต้นตามรายงาน" : "";
        const clusterAriaLabel = `ทล.${ev.routeNo} (${ev.segments.length} ช่วง) ${hasReading ? "ระดับน้ำสูงสุด " : ""}${level} — ${evPresentation.label}${locationNote}`;
        const marker = L.marker(anchor.position, {
          icon: pinIcon,
          zIndexOffset: zIndex,
          alt: clusterAriaLabel,
          title: clusterAriaLabel,
        }).addTo(group);
        keepFloodMarkerPressOnButton(marker);
        marker.__dohFilterIds = ev.segments.map((segment) => segment.id);
        registerFloodSymbol("event:" + String(primarySeg.id), marker);
        marker.getElement()?.setAttribute("aria-label", clusterAriaLabel);
        fitFloodPinLabel(map, marker);
        floodMarkerRefs.current.push({ marker, item, ariaLabel: clusterAriaLabel, color: pinColor });
        bindFloodMapPopup(L, map, marker, primarySeg, countDetoursForFlood(primarySeg), publicMode);
        marker.on("click", (e: any) => {
          L.DomEvent.stopPropagation(e);
          activationRef.current?.({ type: "FLOOD", id: primarySeg.id });
          marker.openPopup();
        });
      });
    } else {
      // Individual segment markers with smart de-overlapping & priority z-index
      buildFloodMarkerCandidates(visibleFloods).forEach((item) => {
          const locationNote = item.recordedStart ? " · พิกัดเริ่มต้นตามรายงาน" : "";
          const pinColor = segmentAccent(item.flood);
          const pinIcon = L.divIcon(
            buildZoomAdaptiveFloodPinSpec(item, currentZoom, pinColor)
          );

          const markerAriaLabel = `ทล.${item.flood.route_no}${item.sideBadge} ${item.flood.section_name} กม.${item.flood.km_start} — ${item.statusLabel}${locationNote}`;
          const marker = L.marker([item.lat, item.lon], {
            icon: pinIcon,
            zIndexOffset: item.zIndex,
            alt: markerAriaLabel,
            title: markerAriaLabel,
          }).addTo(group);
          keepFloodMarkerPressOnButton(marker);
          marker.__dohFilterId = item.flood.id;
          registerFloodSymbol("segment:" + String(item.flood.id), marker);
          marker.getElement()?.setAttribute("aria-label", markerAriaLabel);
          fitFloodPinLabel(map, marker);
          floodMarkerRefs.current.push({
            marker,
            item,
            ariaLabel: markerAriaLabel,
            color: pinColor,
          });

          bindFloodMapPopup(L, map, marker, item.flood, countDetoursForFlood(item.flood), publicMode);
          marker.on("click", (e: any) => {
            L.DomEvent.stopPropagation(e);
            activationRef.current?.({ type: "FLOOD", id: item.flood.id });
            marker.openPopup();
          });
      });
    }

    return () => {
      group.clearLayers();
      floodLinesRef.current = {};
      floodMarkerRefs.current = [];
      incidentFloodSymbols.current = [];
      scheduleIncidentLayout();
    };
  }, [mapReady, drawnFloodRoutes, systemData.detourRoutes, effectiveShowFloodLayer, floodDisplayMode, mapStyles, publicMode, scheduleIncidentLayout]);

  function fitFloodPinLabel(map: any, marker: any) {
    const pin = marker.getElement();
    const badge = pin?.querySelector(".doh-flood-pin-label");
    if (!badge || !map) return;
    const x = map.latLngToContainerPoint(marker.getLatLng()).x;
    const clearance = 26; // 14 px pin radius + the gap and viewport breathing room.
    const right = map.getSize().x - x - clearance;
    const left = x - clearance;
    const showLeft = right < 180 && left > right;
    badge.classList.toggle("doh-flood-pin-label-left", showLeft);
    badge.style.setProperty("--flood-label-limit", `${Math.max(56, Math.floor(showLeft ? left : right))}px`);
  }

  // Zoom must never recreate flood layers: an open popup belongs to the marker,
  // so update only its responsive icon in-place.
  useEffect(() => {
    const L = leafletRef.current;
    const map = leafletMapRef.current;
    if (!mapReady || !L || !map) return;

    floodMarkerRefs.current.forEach(({ marker, item, ariaLabel, color }) => {
      marker.setIcon(
        L.divIcon(buildZoomAdaptiveFloodPinSpec(item, currentZoom, color))
      );
      marker.getElement()?.setAttribute("aria-label", ariaLabel);
      fitFloodPinLabel(map, marker);
    });
    scheduleIncidentLayout();
    const dockLabels = () => floodMarkerRefs.current.forEach(({ marker }) => fitFloodPinLabel(map, marker));
    map.on("moveend resize", dockLabels);
    return () => { map.off("moveend resize", dockLabels); };
  }, [mapReady, floodDisplayMode, currentZoom, leafletRef, leafletMapRef, scheduleIncidentLayout]);
}
