"use client";

import { toggleFloodImpactPart } from "@/lib/flood-event-schema";
import React, { useMemo, useRef, useState } from "react";
import { SystemDataPayload } from "@/db/default-data";
import {
  AFFECTED_LANES_OPTIONS,
  AffectedShoulderType,
  RoadSideType,
  SAFETY_MEASURES,
} from "@/lib/constants";
import {
  AffectedRoadPart,
  FloodDirectionCode,
  parseKmPostMeters,
} from "@/lib/flood-event-schema";
import {
  cleanHighwaySectionName,
  getAvailableHighwayRoutes,
} from "@/lib/highway-schema";
import { deriveTrafficStatusFromWaterLevel } from "@/lib/traffic-presentation";

export type TrafficStatusValue =
  | "WARNING"
  | "CLOSED"
  | "PASSABLE"
  | "LIGHT_VEHICLES_ONLY"
  | "ONE_LANE";

export interface UseMapFloodSituationParams {
  systemData: SystemDataPayload;
  routeMode: "FLOOD" | "DETOUR";
  routeEditId: string;
  carriagewayChoice: "" | "SHARED" | "DIVIDED";
  routeNo: string;
  selectedHighwayName: string;
  sectionName: string;
  kmStart: string;
  kmEnd: string;
}

/**
 * Manages flood severity, traffic status auto-derivation, dual-carriageway division checks,
 * highway selection lookup and flood state reset.
 */
export function useMapFloodSituation({
  systemData,
  routeMode,
  routeEditId,
  carriagewayChoice,
  routeNo,
  selectedHighwayName,
  sectionName,
  kmStart,
  kmEnd,
}: UseMapFloodSituationParams) {
  // Directional & Lane-Specific Flood Attributes
  const [roadSide, setRoadSide] = useState<RoadSideType>("UNKNOWN");
  const [affectedLanes, setAffectedLanes] = useState<string>(AFFECTED_LANES_OPTIONS[0]);
  const [affectedShoulder, setAffectedShoulder] = useState<AffectedShoulderType>("NONE");
  const [useCarriagewaySnapping, setUseCarriagewaySnapping] = useState<boolean>(false);

  // Flood Severity & Traffic Status + Dual Carriageway Support
  const [routeWaterLevel, setRouteWaterLevel] = useState<number | string>("");
  const [routeStatus, setRouteStatus] = useState<TrafficStatusValue>("WARNING");
  const [selectedMeasure, setSelectedMeasure] = useState<string>(SAFETY_MEASURES[0]);
  const [directionCode, setDirectionCode] = useState<FloodDirectionCode>("UNKNOWN");
  const [affectedParts, setAffectedParts] = useState<AffectedRoadPart[]>(["ALL_LANES"]);
  const [reverseRouteWaterLevel, setReverseRouteWaterLevel] = useState<number | string>("");
  const [reverseRouteStatus, setReverseRouteStatus] = useState<TrafficStatusValue>("WARNING");
  const waterLevelKnown = routeWaterLevel !== "";
  const reverseWaterLevelKnown = reverseRouteWaterLevel !== "";
  const [reverseAffectedParts, setReverseAffectedParts] = useState<AffectedRoadPart[]>(["ALL_LANES"]);

  // Dynamic Highway Routes strictly from highwayLayers database
  const availableHighways = useMemo(() => getAvailableHighwayRoutes(systemData), [systemData]);

  const selectedHighwayOption = useMemo(() => {
    if (!routeNo && !selectedHighwayName) return undefined;
    if (selectedHighwayName) {
      const byName = availableHighways.find((h) => h.name === selectedHighwayName);
      if (byName) return byName;
    }
    const cleanNo = String(routeNo || "").replace(/^ทล\.?/i, "").trim();
    const candidates = availableHighways.filter((h) => h.no === cleanNo);
    if (candidates.length === 0) return undefined;
    const cleanSec = cleanHighwaySectionName(sectionName);
    if (cleanSec) {
      const bySec = candidates.find((h) => cleanHighwaySectionName(h.sectionName) === cleanSec);
      if (bySec) return bySec;
    }
    const kmSMeters = parseKmPostMeters(kmStart);
    const kmEMeters = parseKmPostMeters(kmEnd);
    if (kmSMeters !== null && kmEMeters !== null) {
      const mid = (kmSMeters + kmEMeters) / 2;
      const containing = candidates.find((h) => {
        const hs = parseKmPostMeters(h.kmStart);
        const he = parseKmPostMeters(h.kmEnd);
        return hs !== null && he !== null && mid >= Math.min(hs, he) && mid <= Math.max(hs, he);
      });
      if (containing) return containing;
    }
    return candidates[0];
  }, [availableHighways, routeNo, selectedHighwayName, sectionName, kmStart, kmEnd]);

  const selectedHighwayLaneCount = selectedHighwayOption?.laneCount ?? 0;
  const isSelectedHighwayDivided = Boolean(
    selectedHighwayOption && (selectedHighwayOption.laneCount >= 4 || selectedHighwayOption.hasDualCarriageway)
  );
  const floodCarriageway: "" | "SHARED" | "DIVIDED" = carriagewayChoice || selectedHighwayOption?.carriagewayStructure || "";
  const isDividedBothFlood =
    routeMode === "FLOOD" && roadSide === "BOTH" && directionCode === "BOTH" && floodCarriageway === "DIVIDED";

  const availableOfficeNames = useMemo(() => {
    const names = new Set<string>();
    (systemData.offices || []).forEach((o) => {
      if (o.is_active && o.name) names.add(o.name.trim());
    });
    availableHighways.forEach((h) => {
      if (h.responsibleOffice) names.add(h.responsibleOffice);
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b, "th"));
  }, [systemData.offices, availableHighways]);

  // Keep track of provenance: clearing an edited reading must not leave an
  // automatic PASSABLE suggestion behind on a historical unknown report.
  type SuggestedStatus = { editId: string; previous: TrafficStatusValue; suggested: TrafficStatusValue };
  const forwardAutoStatus = useRef<SuggestedStatus | null>(null);
  const reverseAutoStatus = useRef<SuggestedStatus | null>(null);
  const applyReadingStatus = (
    nextVal: string | number, status: TrafficStatusValue, parts: AffectedRoadPart[],
    captured: React.RefObject<SuggestedStatus | null>, setStatus: (value: TrafficStatusValue) => void,
  ) => {
    const last = captured.current?.editId === routeEditId ? captured.current : null;
    const suggested = nextVal === "" ? null : deriveTrafficStatusFromWaterLevel(nextVal, parts);
    if (!suggested) {
      if (last && status === last.suggested) setStatus(last.previous);
      captured.current = null;
      return;
    }
    captured.current = { editId: routeEditId, previous: last && status === last.suggested ? last.previous : status, suggested };
    setStatus(suggested);
  };
  const handleWaterLevelInputChange = (rawValue: string) => {
    const nextVal = rawValue === "" ? "" : Number(rawValue);
    setRouteWaterLevel(nextVal);
    applyReadingStatus(nextVal, routeStatus, affectedParts, forwardAutoStatus, setRouteStatus);
  };
  const handleReverseWaterLevelInputChange = (rawValue: string) => {
    const nextVal = rawValue === "" ? "" : Number(rawValue);
    setReverseRouteWaterLevel(nextVal);
    applyReadingStatus(nextVal, reverseRouteStatus, reverseAffectedParts, reverseAutoStatus, setReverseRouteStatus);
  };

  const toggleAffectedPartWithAutoStatus = (
    part: AffectedRoadPart,
    currentParts: AffectedRoadPart[],
    setParts: React.Dispatch<React.SetStateAction<AffectedRoadPart[]>>,
    waterLevelValue: number | string,
    isKnown: boolean,
    setStatus: React.Dispatch<React.SetStateAction<TrafficStatusValue>>
  ) => {
    const nextParts = toggleFloodImpactPart(currentParts, part);
    setParts(nextParts);
    if (isKnown && waterLevelValue !== "") {
      const suggested = deriveTrafficStatusFromWaterLevel(waterLevelValue, nextParts);
      if (suggested) setStatus(suggested);
    }
  };

  const resetFloodSituationState = () => {
    forwardAutoStatus.current = null;
    reverseAutoStatus.current = null;
    setRouteWaterLevel("");
    setRoadSide("UNKNOWN");
    setAffectedLanes(AFFECTED_LANES_OPTIONS[0]);
    setAffectedShoulder("NONE");
    setUseCarriagewaySnapping(false);
    setDirectionCode("UNKNOWN");
    setAffectedParts(["ALL_LANES"]);
    setRouteStatus("WARNING");
    setReverseRouteWaterLevel("");
    setReverseRouteStatus("WARNING");
    setReverseAffectedParts(["ALL_LANES"]);
  };

  return {
    roadSide,
    setRoadSide,
    affectedLanes,
    setAffectedLanes,
    affectedShoulder,
    setAffectedShoulder,
    waterLevelKnown,
    useCarriagewaySnapping,
    setUseCarriagewaySnapping,
    routeWaterLevel,
    setRouteWaterLevel,
    routeStatus,
    setRouteStatus,
    selectedMeasure,
    setSelectedMeasure,
    directionCode,
    setDirectionCode,
    affectedParts,
    setAffectedParts,
    reverseRouteWaterLevel,
    setReverseRouteWaterLevel,
    reverseRouteStatus,
    setReverseRouteStatus,
    reverseWaterLevelKnown,
    reverseAffectedParts,
    setReverseAffectedParts,
    availableHighways,
    selectedHighwayOption,
    selectedHighwayLaneCount,
    floodCarriageway,
    isSelectedHighwayDivided,
    isDividedBothFlood,
    availableOfficeNames,
    handleWaterLevelInputChange,
    handleReverseWaterLevelInputChange,
    toggleAffectedPartWithAutoStatus,
    resetFloodSituationState,
  };
}
