"use client";

import { useEffect, useLayoutEffect, type RefObject } from "react";
import type { LayerGroup, Map as LeafletMap, Marker, Renderer } from "leaflet";
import type { DetourRoute, FloodRoute, SystemDataPayload } from "@/db/default-data";
import { LAYER_CONFIG } from "@/lib/constants";
import { isDetourDirectionAllowed } from "@/lib/detour-presentation";
import { getLinkedEventsForDetour } from "@/lib/event-detour-links";
import { collectFocusBoundsPoints, resolveDetourFocusGeometry, resolveFloodFocusData, type GisFocusDirection, type GisFocusState } from "@/lib/gis-focus-mode";
import { resolveVisibleArrowColor } from "@/lib/map-style-utils";
import { getTrafficPresentation } from "@/lib/traffic-presentation";
import { placeArrowsOnLine } from "./longdo-arrow-layer";
import { drawFloodStatusAccent } from "./longdo-flood-status-accent";
import { buildDetourPhotoBadgeSpec, buildFloodMarkerCandidates, resolveDetourPhotoPointCoords } from "./longdo-layer-builders";
import {
  bindPublicEndpointInspector,
  bindSharedMapPopup,
  buildDetourFallbackPinSpec,
  buildMapDetourEndpointPopup,
  dashArrayFor,
  escapeHtml,
  getPublicMapDetourEndpointLabel,
  isFloodLineVisibleOnCurrentMap,
  labelPublicDetourEndpointMarker,
  parseRouteCoordinates,
  toLeafletLatLng,
} from "./longdo-map-popups";
import { resolveMapDetourDash } from "./useLongdoRouteLayers";
import { type PublishedTurnContext } from "@/lib/public-confirmed-turn-projection";
import { preparePublicFocusTurnReadSource } from "@/lib/public-focus-turn-read-source.mjs";
import { attachPublicFocusTurnLifecycle, PUBLIC_FOCUS_TURN_LEASE_MS } from "./public-focus-turn-lifecycle";
import { mountPublicFocusTurns } from "./mount-public-focus-turns";
import type { MapVisibleIncidentSummary } from "./LongdoGisMap";

/** Lay out rendered labels, not geography. Leaflet markers remain on the exact saved anchors. */
function layoutLinkedFloodBadges(markers: Marker[], map: LeafletMap): void {
  const gap = 10;
  const minGap = 4;
  const mapBounds = map.getContainer().getBoundingClientRect();
  const placed: { left: number; right: number; top: number; bottom: number }[] = [];
  for (const marker of markers) {
    const icon = marker.getElement();
    const box = icon?.querySelector<HTMLElement>("[data-focus-flood-badge-box]");
    const leader = icon?.querySelector<HTMLElement>("[data-focus-flood-leader]");
    if (!icon || !box || !leader || !box.offsetHeight) continue;
    const anchor = icon.getBoundingClientRect();
    const height = box.offsetHeight;
    const left = anchor.left - box.offsetWidth / 2;
    const right = left + box.offsetWidth;
    const above = anchor.top - gap - height;
    const horizontalMatches = placed.filter(rect => left < rect.right + minGap && right > rect.left - minGap);
    const clear = (top: number) => horizontalMatches.every(rect => top + height + minGap <= rect.top || top >= rect.bottom + minGap);
    const candidates = [above, anchor.top + gap];
    // Prefer the nearest unobstructed side, then extend only the colliding stack.
    candidates.push(...horizontalMatches.flatMap(rect => [rect.top - height - minGap, rect.bottom + minGap])
      .sort((a, b) => Math.abs(a - above) - Math.abs(b - above)));
    const top = candidates.find(y => (y + height <= anchor.top - gap || y >= anchor.top + gap) &&
        y >= mapBounds.top && y + height <= mapBounds.bottom && clear(y)) ??
      candidates.find(y => (y + height <= anchor.top - gap || y >= anchor.top + gap) && clear(y)) ?? above;
    const offset = top - anchor.top;
    box.style.top = `${offset}px`;
    placed.push({ left, right, top, bottom: top + height });
    const labelEdge = offset < 0 ? offset + height : offset;
    leader.style.top = `${Math.min(0, labelEdge)}px`;
    leader.style.height = `${Math.abs(labelEdge)}px`;
  }
}

interface FocusLayerOptions {
  mapReady: boolean;
  gisFocus?: GisFocusState | null;
  systemData: SystemDataPayload;
  mapStyles: NonNullable<SystemDataPayload["mapStyles"]>;
  publicMode: boolean;
  publicFocusReadReady?: boolean;
  onPublicMapSummaryChange?: (summary: MapVisibleIncidentSummary) => void;
  leafletRef: RefObject<typeof import("leaflet") | null>;
  leafletMapRef: RefObject<LeafletMap | null>;
  focusGroupRef: RefObject<LayerGroup | null>;
  rendererRef: RefObject<Renderer | undefined | null>;
  mapContainerRef: RefObject<HTMLDivElement | null>;
  isProgrammaticMoveRef: RefObject<boolean>;
  userInteractedDuringFocusRef: RefObject<boolean>;
  lastFittedRequestIdRef: RefObject<number>;
  onFocusDetourOnMapRef: RefObject<((detourId: string, direction: GisFocusDirection) => void) | undefined>;
}

export function useLongdoFocusLayer({
  mapReady, gisFocus, systemData, mapStyles, publicMode, publicFocusReadReady, onPublicMapSummaryChange, leafletRef, leafletMapRef, focusGroupRef, rendererRef,
  mapContainerRef, isProgrammaticMoveRef, userInteractedDuringFocusRef, lastFittedRequestIdRef, onFocusDetourOnMapRef,
}: FocusLayerOptions) {
  // A separate lifetime keeps authoritative public markers out of the existing map group.
  useLayoutEffect(() => {
    const origin = process.env.NEXT_PUBLIC_HDMS_CONFIRMED_TURNS_READ_ORIGIN;
    if (process.env.NEXT_PUBLIC_HDMS_CONFIRMED_FOCUS_TURNS !== "1" || !origin || !publicFocusReadReady ||
        !mapReady || !publicMode || !gisFocus || gisFocus.status !== "focused" || gisFocus.targetType !== "DETOUR") return;
    const map=leafletMapRef.current;
    const L=leafletRef.current;
    const detour=systemData.detourRoutes?.find(route=>route.id===gisFocus.targetId);
    if(!map||!L||!detour?.is_active||!isDetourDirectionAllowed(detour.direction_mode,gisFocus.direction))return;
    const geometry=resolveDetourFocusGeometry(detour,gisFocus.direction);
    if(geometry.coords.length<2||geometry.usedFallbackReverse)return;
    let current=true;
    let detach:(()=>void)|undefined;
    void preparePublicFocusTurnReadSource({enabled:true,approvedOrigin:origin,
      endpoint:origin+"/functions/v1/hdms-public-confirmed-turns",detour,direction:gisFocus.direction,transport:fetch})
      .then(source=>{
        if(!current||!source)return;
        const active=source.scopeFor(detour,gisFocus.direction);
        if(!active)return;
        detach=attachPublicFocusTurnLifecycle({
          enabled:true,current:active as PublishedTurnContext,
          readFresh:(scope,signal)=>source.readFresh(scope,signal),
          mount:batch=>mountPublicFocusTurns(L,map,batch),
          online:()=>navigator.onLine&&document.visibilityState==="visible",
          onInvalidate:clear=>{
            const onHidden=()=>{if(document.visibilityState!=="visible")clear();};
            window.addEventListener("offline",clear);
            document.addEventListener("visibilitychange",onHidden);
            return ()=>{
              window.removeEventListener("offline",clear);
              document.removeEventListener("visibilitychange",onHidden);
            };
          },
          startLease:clear=>{
            const timer=window.setTimeout(clear,PUBLIC_FOCUS_TURN_LEASE_MS);
            return ()=>window.clearTimeout(timer);
          },
        });
      });
    return ()=>{current=false;detach?.();};
  },[gisFocus,leafletMapRef,leafletRef,mapReady,publicFocusReadReady,publicMode,systemData.detourRoutes]);

  useEffect(() => {
    const L = leafletRef.current;
    const map = leafletMapRef.current;
    const group = focusGroupRef.current;
    if (!mapReady || !L || !map || !group) return;

    group.clearLayers();
    if (!gisFocus || gisFocus.status !== "focused" || !gisFocus.targetType || !gisFocus.targetId) {
      userInteractedDuringFocusRef.current = false;
      return;
    }

    const renderer = rendererRef.current ?? undefined;
    const allPolylines: [number, number][][] = [];
    const allPoints: ([number, number] | null)[] = [];
    const focusedFloodIds: string[] = [];
    const linkedFloodGroups: string[][] = [];
    let cleanupLinkedBadgeLayout: (() => void) | undefined;
    const focusedDetourIds = new Set<string>();
    const requestedEndpoint: { marker?: ReturnType<typeof L.marker> } = {};
    const shouldOpenDirectionEndpoint = publicMode && gisFocus.openDirectionEndpoint &&
      gisFocus.fitRequestId !== lastFittedRequestIdRef.current;

    const floodStyle = mapStyles.flood;
    const floodBorderColor = floodStyle?.borderActive ? floodStyle.borderColor || "#ffffff" : "#091326";
    const floodBorderWidth = floodStyle?.borderActive ? Math.max(1, Number(floodStyle.borderWidth) || 1) : 2;

    const drawFocusedFloodLine = (segment: FloodRoute, coords: [number, number][], interactive: boolean) => {
      const weight = (floodStyle?.weight || LAYER_CONFIG.FLOOD_RED_LINE.weight) + 0.5;
      const opacity = floodStyle?.opacity ?? 0.95;
      const latLngs = coords.map(toLeafletLatLng);
      L.polyline(latLngs, {
        renderer, color: floodBorderColor, weight: weight + floodBorderWidth * 2, opacity, interactive,
      }).addTo(group);
      const line = L.polyline(latLngs, {
        renderer, color: floodStyle?.color || LAYER_CONFIG.FLOOD_RED_LINE.color,
        weight, opacity, dashArray: dashArrayFor(floodStyle), interactive,
      }).addTo(group);
      drawFloodStatusAccent(L, group, latLngs, renderer, segment, weight, opacity);
      allPolylines.push(coords);
    };

    const drawLinkedFloodsForDetour = (detour: DetourRoute) => {
      const seen = new Set<string>();
      const badgesByAnchor = new Map<string, {
        position: [number, number];
        badges: string[];
      }>();
      for (const event of getLinkedEventsForDetour(detour, systemData)) {
        const segmentIds: string[] = [];
        for (const flood of event.floodRoutes) {
          if (seen.has(flood.id) || !isFloodLineVisibleOnCurrentMap(flood)) continue;
          seen.add(flood.id);
          const badge = buildFloodMarkerCandidates([flood])[0];
          if (!badge) continue;
          const position: [number, number] = [badge.lat, badge.lon];
          if (badge.recordedStart) {
            // Missing/invalid geometry: keep the recorded point, never invent a line.
            allPoints.push([badge.lon, badge.lat]);
          } else {
            drawFocusedFloodLine(flood, parseRouteCoordinates(flood.coordinates_json), false);
          }
          segmentIds.push(flood.id);

          const key = position.join(",");
          const atSamePoint = badgesByAnchor.get(key) ?? { position, badges: [] };
          atSamePoint.badges.push(
            `<span class="${badge.capsuleClass} doh-capsule-zoom-near" data-focus-linked-flood-id="${escapeHtml(flood.id)}" data-focus-flood-anchor="${badge.recordedStart ? "recorded-point" : "line-midpoint"}">` +
            `ทล.${escapeHtml(flood.route_no)}${escapeHtml(badge.sideBadge)} · ${escapeHtml(badge.statusLabel)}</span>`
          );
          badgesByAnchor.set(key, atSamePoint);
        }
        if (segmentIds.length) linkedFloodGroups.push(segmentIds);
      }

      const badgeMarkers = Array.from(badgesByAnchor.values(), ({ position, badges }) =>
        L.marker(position, {
          interactive: false, keyboard: false, zIndexOffset: 850,
          icon: L.divIcon({
            className: "hdms-focus-linked-flood pointer-events-none",
            iconSize: [0, 0],
            html: `<span aria-hidden="true" data-focus-flood-leader class="absolute left-0 w-px bg-slate-500" style="top:-10px;height:10px"></span>
              <div data-focus-flood-badge-box style="position:absolute;left:0;top:calc(-10px - 1.5rem);transform:translateX(-50%);width:max-content" class="grid justify-items-center gap-1">${badges.join("")}</div>`,
          }),
        }).addTo(group)
      );
      if (!badgeMarkers.length) return;
      let frame: number | undefined;
      const scheduleLayout = () => {
        if (frame !== undefined) cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          frame = undefined;
          layoutLinkedFloodBadges(badgeMarkers, map);
        });
      };
      scheduleLayout();
      map.on("moveend zoomend resize", scheduleLayout);
      cleanupLinkedBadgeLayout = () => {
        map.off("moveend zoomend resize", scheduleLayout);
        if (frame !== undefined) cancelAnimationFrame(frame);
      };
    };

    const drawDetourFocusOverlay = (
      detour: DetourRoute,
      direction: "FORWARD" | "REVERSE",
      isPrimary: boolean
    ) => {
      const geom = resolveDetourFocusGeometry(detour, direction);
      const style = mapStyles.detour;
      const color = style?.color || LAYER_CONFIG.DETOUR_YELLOW_LINE.color;
      const weight = (style?.weight || LAYER_CONFIG.DETOUR_YELLOW_LINE.weight) + (isPrimary ? 1.5 : 0);
      const borderColor = style?.borderActive ? style.borderColor || "#ffffff" : "#091326";
      const borderWidth = style?.borderActive ? Math.max(1, Number(style.borderWidth) || 1) : 2;
      const arrowColor = resolveVisibleArrowColor(color, style?.arrowColor || "#0f172a");

      if (geom.coords.length >= 2) {
        const latLngs = geom.coords.map(toLeafletLatLng);
        L.polyline(latLngs, {
          renderer,
          color: borderColor,
          weight: weight + borderWidth * 2,
          opacity: style?.opacity ?? 0.95,
        }).addTo(group);
        const line = L.polyline(latLngs, {
          renderer,
          color,
          weight,
          opacity: style?.opacity ?? 0.95,
          dashArray: isPrimary ? resolveMapDetourDash(style) : "10, 6",
        }).addTo(group);
        allPolylines.push(geom.coords);
        focusedDetourIds.add(detour.id);

        const viewport = map.getBounds().pad(0.6);
        placeArrowsOnLine(
          L,
          map,
          group,
          geom.coords,
          "FORWARD",
          arrowColor,
          style?.arrowSize || 14,
          style?.arrowSpacingPx || 96,
          color,
          viewport,
          { count: 0 }
        );
      } else if (geom.startCoord) {
        allPoints.push(geom.startCoord);
      }

      // Keep the A/B markers on their saved point coordinates (falling back to canonical
      // detour endpoints), regardless of travel direction, and keep Popups interactive
      // even when a point does not have a photo attached yet.
      const photoPoints = resolveDetourPhotoPointCoords(
        detour,
        parseRouteCoordinates(detour.coordinates_json)
      );
      const startPhoto = detour.detour_meta?.start_point_photo;
      const endPhoto = detour.detour_meta?.end_point_photo;
      const startPin = photoPoints.start;
      const endPin = photoPoints.end;
      const endpoints = [
        { point: "START" as const, lat: startPin.lat, lon: startPin.lon, photo: startPhoto },
        { point: "END" as const, lat: endPin.lat, lon: endPin.lon, photo: endPhoto },
      ];

      const validEndpoints = endpoints.filter(({ lat, lon }) =>
        Number.isFinite(lat) && Number.isFinite(lon) && !(lat === 0 && lon === 0)
      );
      const markers = new Map<"START" | "END", ReturnType<typeof L.marker>>();
      validEndpoints.forEach(({ point, lat, lon, photo }) => {
        const hasPhoto = Boolean(typeof photo?.url === "string" && photo.url.trim());
        const marker = L.marker([lat, lon], {
          interactive: true,
          zIndexOffset: 900,
          icon: L.divIcon(
            hasPhoto
              ? buildDetourPhotoBadgeSpec(point, "FULL", true)
              : buildDetourFallbackPinSpec(point, "FULL", true)
          ),
        }).addTo(group);
        markers.set(point, marker);
        if (shouldOpenDirectionEndpoint && isDetourDirectionAllowed(detour.direction_mode, direction) &&
            point === (direction === "FORWARD" ? "START" : "END")) requestedEndpoint.marker = marker;
        allPoints.push([lon, lat]);
        bindSharedMapPopup(L, map, marker, "focused-endpoint", publicMode, () =>
          buildMapDetourEndpointPopup(detour, point, photo, direction, systemData.floodRoutes || [], { lat, lon }, publicMode)
        );
        if (publicMode) {
          labelPublicDetourEndpointMarker(marker, getPublicMapDetourEndpointLabel(detour, point));
          bindPublicEndpointInspector(L, map, marker, markers, point, () => {
            const focusOnMap = onFocusDetourOnMapRef.current;
            if (focusOnMap && (!isPrimary || gisFocus.targetType !== "DETOUR")) focusOnMap(detour.id, direction);
            else marker.getElement()?.focus({ preventScroll: true });
          }, true);
        }
        marker.on("click", (event: any) => {
          L.DomEvent.stopPropagation(event);
          marker.openPopup();
        });
      });
    };

    if (gisFocus.targetType === "DETOUR") {
      const detour = (systemData.detourRoutes || []).find((d) => d.id === gisFocus.targetId);
      if (detour) {
        // Keep the detour and its A/B marker actions above the read-only context.
        drawLinkedFloodsForDetour(detour);
        drawDetourFocusOverlay(detour, gisFocus.direction, true);
      }
    } else if (gisFocus.targetType === "FLOOD") {
      const floodData = resolveFloodFocusData(gisFocus.targetId, systemData);
      if (floodData.primaryFlood && !floodData.isResolved) {
        // Draw all active segments (including LT/RT siblings) exempt from zoom-dependent hiding
        floodData.activeSegments.forEach((seg) => {
          const segCoords = (floodData.coordsList.find((_, idx) => floodData.activeSegments[idx]?.id === seg.id)) || [];
          if (segCoords.length >= 2) {
            drawFocusedFloodLine(seg, segCoords, true);
            focusedFloodIds.push(seg.id);
          } else if (Number.isFinite(seg.lon_start) && Number.isFinite(seg.lat_start)) {
            allPoints.push([seg.lon_start, seg.lat_start]);
            focusedFloodIds.push(seg.id);
            L.circleMarker([seg.lat_start, seg.lon_start], {
              renderer,
              radius: 10,
              color: floodBorderColor,
              weight: floodBorderWidth,
              fillColor: getTrafficPresentation(seg.traffic_status, seg.water_level_cm, seg.direction_meta?.trafficStatusDetail).hex,
              fillOpacity: floodStyle?.opacity ?? 0.95,
            }).addTo(group);
          }
        });
      } else if (floodData.primaryFlood && floodData.isResolved) {
        // Resolved / 0 cm flood: do NOT draw as an active impacted flood line; keep neutral location point only for bounds
        floodData.pointFallbacks.forEach((pt) => allPoints.push(pt));
        floodData.coordsList.forEach((line) => allPolylines.push(line));
      }

      if (gisFocus.showLinkedDetour && floodData.linkedDetours.length > 0) {
        const linked =
          floodData.linkedDetours.find((d) => d.id === gisFocus.linkedDetourId) ??
          floodData.linkedDetours[0];
        if (linked) {
          drawDetourFocusOverlay(linked, gisFocus.direction, false);
        }
      }
    }

    if (publicMode) onPublicMapSummaryChange?.({
      floodPointIds: gisFocus.targetType === "DETOUR" ? linkedFloodGroups : focusedFloodIds.length ? [focusedFloodIds] : [],
      detourCount: focusedDetourIds.size,
    });

    // Fit bounds only on explicit fit requests (not on live data refresh after user pan/zoom)
    const shouldFit =
      gisFocus.fitRequestId !== lastFittedRequestIdRef.current ||
      !userInteractedDuringFocusRef.current;

    if (shouldFit && gisFocus.fitRequestId !== lastFittedRequestIdRef.current) {
      lastFittedRequestIdRef.current = gisFocus.fitRequestId;
      userInteractedDuringFocusRef.current = false;
      map.closePopup();

      const boundsPoints = collectFocusBoundsPoints(allPolylines, allPoints);
      const isMobileViewport = typeof window !== "undefined" && window.innerWidth < 640;
      const mapEl = mapContainerRef.current;
      const mapRect = mapEl?.getBoundingClientRect();
      const focusBarRect = document
        .querySelector('[data-testid="gis-focus-mode-bar"]')
        ?.getBoundingClientRect();

      const leftPadding = isMobileViewport ? 58 : 24;
      const rightPadding = isMobileViewport ? 44 : 24;
      let topPadding = isMobileViewport ? 108 : 132;
      let bottomPadding = isMobileViewport ? 240 : 40;
      if (mapRect && focusBarRect && mapRect.height > 0) {
        const barCenterY = focusBarRect.top + focusBarRect.height / 2;
        const mapCenterY = mapRect.top + mapRect.height / 2;
        if (isMobileViewport && barCenterY > mapCenterY) {
          // Photo A/B markers have a visible 30px footprint, unlike the
          // former zero-size endpoint labels. Keep their full icon clear of
          // the Focus Bar rather than fitting only their coordinate center.
          const neededBottom = Math.ceil(mapRect.bottom - focusBarRect.top) + 48;
          const minimumVisibleRouteHeight = publicMode ? 64 : 96;
          if (publicMode) {
            // Reserve only the compact summary's height when an expanded focus bar or test banner makes the visible map short.
            topPadding = Math.min(topPadding, Math.max(58, Math.floor(mapRect.height - neededBottom - minimumVisibleRouteHeight)));
          }
          bottomPadding = Math.min(Math.max(120, neededBottom), Math.max(120, mapRect.height - topPadding - minimumVisibleRouteHeight));
        } else if (!isMobileViewport && barCenterY < mapCenterY) {
          const neededTop = Math.ceil(focusBarRect.bottom - mapRect.top) + 48;
          topPadding = Math.min(Math.max(132, neededTop), Math.max(132, mapRect.height - bottomPadding - 120));
        }
      }
      if (boundsPoints.length >= 2) {
        isProgrammaticMoveRef.current = true;
        map.stop();
        map.fitBounds(L.latLngBounds(boundsPoints.map(toLeafletLatLng)), {
          paddingTopLeft: [leftPadding, topPadding],
          paddingBottomRight: [rightPadding, bottomPadding],
          maxZoom: 15,
          animate: !requestedEndpoint.marker && !isMobileViewport,
        });
        window.setTimeout(() => {
          isProgrammaticMoveRef.current = false;
        }, 400);
      } else if (boundsPoints.length === 1) {
        isProgrammaticMoveRef.current = true;
        map.stop();
        const targetZoom = 14;
        const targetLatLng = toLeafletLatLng(boundsPoints[0]);
        const offsetY = Math.round((bottomPadding - topPadding) / 2);
        const targetCenter =
          offsetY !== 0 && typeof map.project === "function" && typeof map.unproject === "function"
            ? map.unproject(map.project(targetLatLng, targetZoom).add([0, offsetY]), targetZoom)
            : targetLatLng;
        map.setView(targetCenter, targetZoom, { animate: !requestedEndpoint.marker && !isMobileViewport });
        window.setTimeout(() => {
          isProgrammaticMoveRef.current = false;
        }, 400);
      }
      // This runs once for an explicit direction press, never on a data refresh.
      requestedEndpoint.marker?.openPopup();
    }

    return () => {
      cleanupLinkedBadgeLayout?.();
      group.clearLayers();
    };
  }, [mapReady, gisFocus, systemData, mapStyles, publicMode, onPublicMapSummaryChange, rendererRef, leafletRef, leafletMapRef, focusGroupRef, userInteractedDuringFocusRef, lastFittedRequestIdRef, onFocusDetourOnMapRef, mapContainerRef, isProgrammaticMoveRef]);
}
