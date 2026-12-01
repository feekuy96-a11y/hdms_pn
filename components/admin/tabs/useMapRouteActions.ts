"use client";

import React from "react";
import { SystemDataPayload } from "@/db/default-data";
import { resolveFloodRecordedKmGeometry } from "./flood-recorded-km-geometry";
import { RoadSideType } from "@/lib/constants";
import { FloodDirectionCode } from "@/lib/flood-event-schema";


export interface UseMapRouteActionsParams {
  highwayLayers: SystemDataPayload["highwayLayers"];
  routeMode: "FLOOD" | "DETOUR";
  activeEditTarget: "FORWARD" | "REVERSE";
  isSelectedHighwayDivided: boolean;
  routeNo: string;
  sectionName: string;
  kmStart: string;
  kmEnd: string;
  roadSide: RoadSideType;
  directionCode: FloodDirectionCode;
  carriagewayResolved: boolean;
  clearAreaSelections: () => void;
  startLat: number | string;
  setStartLat: (lat: number | string) => void;
  startLon: number | string;
  setStartLon: (lon: number | string) => void;
  endLat: number | string;
  setEndLat: (lat: number | string) => void;
  endLon: number | string;
  setEndLon: (lon: number | string) => void;
  revStartLat: number | string;
  setRevStartLat: (lat: number | string) => void;
  revStartLon: number | string;
  setRevStartLon: (lon: number | string) => void;
  revEndLat: number | string;
  setRevEndLat: (lat: number | string) => void;
  revEndLon: number | string;
  setRevEndLon: (lon: number | string) => void;
  draftCoordinates: [number, number][];
  setDraftCoordinates: (coords: [number, number][]) => void;
  draftWaypoints: [number, number][];
  setDraftWaypoints: (waypoints: [number, number][]) => void;
  draftReverseCoordinates: [number, number][];
  setDraftReverseCoordinates?: (coords: [number, number][]) => void;
  draftReverseWaypoints: [number, number][];
  setDraftReverseWaypoints?: React.Dispatch<React.SetStateAction<[number, number][]>>;
  detourStartPhotoUrl: string;
  setDetourStartPhotoUrl: (url: string) => void;
  detourStartPhotoCaption: string;
  setDetourStartPhotoCaption: (caption: string) => void;
  detourEndPhotoUrl: string;
  setDetourEndPhotoUrl: (url: string) => void;
  detourEndPhotoCaption: string;
  setDetourEndPhotoCaption: (caption: string) => void;
  routingRequestRef: React.MutableRefObject<number>;
  originalRouteCoordinatesRef: React.MutableRefObject<[number, number][]>;
  originalReverseRouteCoordinatesRef: React.MutableRefObject<[number, number][]>;
  triggerDualRoadSnapping: (
    sLat: number | string,
    sLon: number | string,
    eLat: number | string,
    eLon: number | string,
    fwdWps: [number, number][],
    revWps: [number, number][]
  ) => Promise<void> | void;
  setSnappingStatusText: (text: string) => void;
  onToast: (msg: string) => void;
}

/**
 * Encapsulates route geometry manipulation actions (swap endpoints, midpoint/undo/remove
 * waypoints, original route restoration, KM-range slicing, and coordinate reverse-geocoding).
 * Preserves [lon, lat] Longdo Map coordinate order and increments routingRequestRef to prevent
 * stale OSRM responses from overwriting restored routes.
 */
export function useMapRouteActions({
  highwayLayers,
  routeMode,
  activeEditTarget,
  isSelectedHighwayDivided,
  routeNo,
  sectionName,
  kmStart,
  kmEnd,
  roadSide,
  directionCode,
  carriagewayResolved,
  clearAreaSelections,
  startLat,
  setStartLat,
  startLon,
  setStartLon,
  endLat,
  setEndLat,
  endLon,
  setEndLon,
  revStartLat,
  setRevStartLat,
  revStartLon,
  setRevStartLon,
  revEndLat,
  setRevEndLat,
  revEndLon,
  setRevEndLon,
  draftCoordinates,
  setDraftCoordinates,
  draftWaypoints,
  setDraftWaypoints,
  draftReverseCoordinates,
  setDraftReverseCoordinates,
  draftReverseWaypoints,
  setDraftReverseWaypoints,
  detourStartPhotoUrl,
  setDetourStartPhotoUrl,
  detourStartPhotoCaption,
  setDetourStartPhotoCaption,
  detourEndPhotoUrl,
  setDetourEndPhotoUrl,
  detourEndPhotoCaption,
  setDetourEndPhotoCaption,
  routingRequestRef,
  originalRouteCoordinatesRef,
  originalReverseRouteCoordinatesRef,
  triggerDualRoadSnapping,
  setSnappingStatusText,
  onToast,
}: UseMapRouteActionsParams) {
  // Swap Endpoints
  const handleSwapEndpoints = () => {
    const tmpLat = startLat;
    const tmpLon = startLon;
    setStartLat(endLat);
    setStartLon(endLon);
    setEndLat(tmpLat);
    setEndLon(tmpLon);

    if (revStartLat !== "" || revStartLon !== "" || revEndLat !== "" || revEndLon !== "") {
      const tmpRevLat = revStartLat;
      const tmpRevLon = revStartLon;
      setRevStartLat(revEndLat);
      setRevStartLon(revEndLon);
      setRevEndLat(tmpRevLat);
      setRevEndLon(tmpRevLon);
    }

    if (routeMode === "DETOUR") {
      const tmpPhoto = detourStartPhotoUrl;
      const tmpCaption = detourStartPhotoCaption;
      setDetourStartPhotoUrl(detourEndPhotoUrl);
      setDetourStartPhotoCaption(detourEndPhotoCaption);
      setDetourEndPhotoUrl(tmpPhoto);
      setDetourEndPhotoCaption(tmpCaption);
    }

    if (draftCoordinates.length > 0) {
      const reversed = [...draftCoordinates].reverse() as [number, number][];
      setDraftCoordinates(reversed);
    }
    if (draftWaypoints.length > 0) {
      setDraftWaypoints([...draftWaypoints].reverse());
    }
    if (draftReverseCoordinates.length > 0) {
      setDraftReverseCoordinates?.([...draftReverseCoordinates].reverse() as [number, number][]);
    }
    if (draftReverseWaypoints.length > 0) {
      setDraftReverseWaypoints?.([...draftReverseWaypoints].reverse());
    }
    onToast("สลับจุดเริ่มต้นและสิ้นสุด A ⇄ B เรียบร้อย");
  };

  // Add Midpoint Waypoint (supports both A -> B and B -> A)
  const handleAddMidpointWaypoint = () => {
    const start: [number, number] = [Number(startLon), Number(startLat)];
    const end: [number, number] = [Number(endLon), Number(endLat)];
    const hasEndpoints =
      [...start, ...end].every(Number.isFinite) &&
      start.every((value) => value !== 0) &&
      end.every((value) => value !== 0);
    if (draftCoordinates.length < 2 && !hasEndpoints) {
      onToast("กรุณากำหนดจุด A และ B ก่อนเพิ่มจุดกึ่งกลาง");
      return;
    }
    if (activeEditTarget === "REVERSE") {
      const revStartPt: [number, number] = [Number(revStartLon) || end[0], Number(revStartLat) || end[1]];
      const revEndPt: [number, number] = [Number(revEndLon) || start[0], Number(revEndLat) || start[1]];
      const revSource =
        draftReverseCoordinates.length >= 2
          ? draftReverseCoordinates
          : [...draftCoordinates].reverse();
      const midPoint: [number, number] =
        revSource.length >= 2
          ? revSource[Math.floor(revSource.length / 2)]
          : [(revStartPt[0] + revEndPt[0]) / 2, (revStartPt[1] + revEndPt[1]) / 2];
      const nextRevWps = [...draftReverseWaypoints, midPoint];
      setDraftReverseWaypoints?.(nextRevWps);
      onToast(`เพิ่มจุดดัดแนวเส้นขากลับ (B → A) ที่พิกัด ${midPoint[1].toFixed(4)}, ${midPoint[0].toFixed(4)}`);
      if (startLat && startLon && endLat && endLon) {
        void triggerDualRoadSnapping(startLat, startLon, endLat, endLon, draftWaypoints, nextRevWps);
      }
      return;
    }
    const midPoint: [number, number] =
      draftCoordinates.length >= 2
        ? draftCoordinates[Math.floor(draftCoordinates.length / 2)]
        : [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
    const nextFwdWps = [...draftWaypoints, midPoint];
    setDraftWaypoints(nextFwdWps);
    onToast(`เพิ่มจุดดัดแนวเส้นทางที่พิกัด ${midPoint[1].toFixed(4)}, ${midPoint[0].toFixed(4)}`);
    if (startLat && startLon && endLat && endLon && routeMode === "DETOUR") {
      void triggerDualRoadSnapping(startLat, startLon, endLat, endLon, nextFwdWps, draftReverseWaypoints);
    }
  };

  // Undo Waypoint (supports both A -> B and B -> A)
  const handleUndoWaypoint = () => {
    if (activeEditTarget === "REVERSE") {
      if (draftReverseWaypoints.length > 0) {
        const updated = draftReverseWaypoints.slice(0, -1);
        setDraftReverseWaypoints?.(updated);
        onToast("ยกเลิกจุดดัดขากลับ (B → A) ล่าสุดเรียบร้อย");
        if (startLat && startLon && endLat && endLon) {
          void triggerDualRoadSnapping(startLat, startLon, endLat, endLon, draftWaypoints, updated);
        }
      } else {
        onToast("ไม่มีจุดดัดเส้นทางขากลับให้ยกเลิก");
      }
      return;
    }
    if (draftWaypoints.length > 0) {
      const updated = draftWaypoints.slice(0, -1);
      setDraftWaypoints(updated);
      onToast("ยกเลิกจุดดัดล่าสุดเรียบร้อย");
      if (startLat && startLon && endLat && endLon) {
        void triggerDualRoadSnapping(startLat, startLon, endLat, endLon, updated, draftReverseWaypoints);
      }
    } else {
      onToast("ไม่มีจุดดัดเส้นทางให้ยกเลิก");
    }
  };

  const handleRemoveWaypoint = (index: number) => {
    const updated = draftWaypoints.filter((_, waypointIndex) => waypointIndex !== index);
    setDraftWaypoints(updated);
    onToast(`ลบจุดดัดที่ ${index + 1} แล้ว`);
    if (startLat && startLon && endLat && endLon) {
      void triggerDualRoadSnapping(startLat, startLon, endLat, endLon, updated, draftReverseWaypoints);
    }
  };

  const handleRestoreOriginalRoute = () => {
    if (activeEditTarget === "REVERSE") {
      const source = originalReverseRouteCoordinatesRef.current;
      if (source.length < 2) {
        onToast("รายการนี้ไม่มีแนวเส้นขากลับเดิมสำหรับคืนค่า");
        return;
      }
      routingRequestRef.current += 1;
      setDraftReverseWaypoints?.([]);
      setDraftReverseCoordinates?.(source.map((coordinate) => [...coordinate] as [number, number]));
      setSnappingStatusText("คืนค่าแนวเส้นขากลับ (B → A) เดิมแล้ว กดบันทึกเพื่อยืนยัน");
      onToast("คืนค่าแนวเส้นขากลับ (B → A) เดิมเรียบร้อยแล้ว");
      return;
    }
    if (originalRouteCoordinatesRef.current.length < 2) {
      onToast("รายการนี้ไม่มีแนวเส้นเดิมสำหรับคืนค่า");
      return;
    }
    routingRequestRef.current += 1;
    setDraftWaypoints([]);
    setDraftCoordinates(originalRouteCoordinatesRef.current.map((coordinate) => [...coordinate] as [number, number]));
    setSnappingStatusText("คืนค่าแนวเส้นเดิมแล้ว กดบันทึกเพื่อยืนยัน");
    onToast("คืนค่าแนวเส้นเดิมเรียบร้อยแล้ว");
  };

  const kmSelection = JSON.stringify([routeMode, routeNo, sectionName, kmStart, kmEnd, roadSide, directionCode, isSelectedHighwayDivided, carriagewayResolved]);
  const lastRecordedDraft = React.useRef<{
    selection: string; layers: typeof highwayLayers; forward: typeof draftCoordinates; reverse: typeof draftReverseCoordinates;
  } | null>(null);
  React.useEffect(() => {
    const last = lastRecordedDraft.current;
    if (!last || (last.selection === kmSelection && last.layers === highwayLayers)) return;
    lastRecordedDraft.current = null;
    if (routeMode !== "FLOOD") return;
    const unchanged = (value: number | string, known: number | undefined) => value !== "" && Number(value) === known;
    const stillRecorded = draftCoordinates === last.forward;
    const stillRecordedReverse = last.reverse.length > 0 && draftReverseCoordinates === last.reverse;
    if (!stillRecorded && !stillRecordedReverse) return;
    routingRequestRef.current += 1;
    if (stillRecorded) {
      setDraftCoordinates([]);
      originalRouteCoordinatesRef.current = [];
      if (unchanged(startLon, last.forward[0]?.[0]) && unchanged(startLat, last.forward[0]?.[1])) { setStartLon(""); setStartLat(""); }
      if (unchanged(endLon, last.forward.at(-1)?.[0]) && unchanged(endLat, last.forward.at(-1)?.[1])) { setEndLon(""); setEndLat(""); }
    }
    if (stillRecordedReverse) {
      setDraftReverseCoordinates?.([]);
      originalReverseRouteCoordinatesRef.current = [];
      if (unchanged(revStartLon, last.reverse[0]?.[0]) && unchanged(revStartLat, last.reverse[0]?.[1])) { setRevStartLon(""); setRevStartLat(""); }
      if (unchanged(revEndLon, last.reverse.at(-1)?.[0]) && unchanged(revEndLat, last.reverse.at(-1)?.[1])) { setRevEndLon(""); setRevEndLat(""); }
    }
    clearAreaSelections();
    setSnappingStatusText("ข้อมูลช่วงหรือฝั่งเปลี่ยนแล้ว กรุณาหาแนวเส้นอีกครั้ง");
  }, [routeMode, kmSelection, highwayLayers, draftCoordinates, draftReverseCoordinates, routingRequestRef, originalRouteCoordinatesRef,
    originalReverseRouteCoordinatesRef, startLon, startLat, endLon, endLat, revStartLon, revStartLat, revEndLon, revEndLat,
    setDraftCoordinates, setDraftReverseCoordinates, setStartLon, setStartLat, setEndLon, setEndLat, setRevStartLon, setRevStartLat,
    setRevEndLon, setRevEndLat, setSnappingStatusText, clearAreaSelections]);

  // The form must name the recorded section and both chainage boundaries.
  // Do not substitute another carriageway, interpolate an out-of-range request,
  // or trigger a third-party location lookup from a geometry action.
  const handleSlicePolylineFromKm = () => {
    if (routeMode !== "FLOOD") return;
    const resolved = resolveFloodRecordedKmGeometry({
      highwayLayers, routeNo, sectionName, kmStart, kmEnd, roadSide, directionCode,
      divided: isSelectedHighwayDivided, carriagewayResolved,
    });
    if (!resolved) {
      onToast("ไม่พบแนวเส้นที่ตรงกับสายทาง ตอนควบคุม ฝั่ง และช่วง กม. ที่ระบุ ตรวจข้อมูลหรือเลือกจุดเอง");
      return;
    }
    const { forward, reverse } = resolved;
    lastRecordedDraft.current = { selection: kmSelection, layers: highwayLayers, forward, reverse };
    routingRequestRef.current += 1;
    clearAreaSelections();
    setDraftWaypoints([]);
    setDraftReverseWaypoints?.([]);
    setDraftCoordinates(forward);
    setDraftReverseCoordinates?.(reverse);
    originalRouteCoordinatesRef.current = forward.map(([lon, lat]) => [lon, lat]);
    originalReverseRouteCoordinatesRef.current = reverse.map(([lon, lat]) => [lon, lat]);
    setStartLon(forward[0][0]); setStartLat(forward[0][1]);
    setEndLon(forward.at(-1)![0]); setEndLat(forward.at(-1)![1]);
    setRevStartLon(reverse[0]?.[0] ?? ""); setRevStartLat(reverse[0]?.[1] ?? "");
    setRevEndLon(reverse.at(-1)?.[0] ?? ""); setRevEndLat(reverse.at(-1)?.[1] ?? "");
    setSnappingStatusText("ได้แนวเส้นประมาณจากข้อมูลช่วง กม. ที่บันทึกไว้ โปรดตรวจจุดก่อนบันทึก");
    onToast("เติมพิกัดเริ่มต้นและสิ้นสุดจากแนวเส้นทางหลวงแล้ว");
  };

  return {
    handleSwapEndpoints,
    handleAddMidpointWaypoint,
    handleUndoWaypoint,
    handleRemoveWaypoint,
    handleRestoreOriginalRoute,
    handleSlicePolylineFromKm,
  };
}
