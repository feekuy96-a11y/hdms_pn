"use client";

import type { SavedRouteEditReference } from "@/components/map/longdo-draft-layer";
import workspace from "../AdminWorkspace.module.css";

import React from "react";
import { SystemDataPayload } from "@/db/default-data";
import { isAdminFormOffline, useAdminOfflineForm } from "./AdminOfflineFormNotice";
import { clearAdminMapDraft } from "@/components/admin/tabs/map-draft-storage";
import {
  MapTabHeader,
  DraftRecoveryBanner,
  MapFormSections,
} from "@/components/admin/tabs/MapFormSections";
import { useDualRoadSnapping } from "@/components/admin/tabs/useDualRoadSnapping";
import { useMapRouteSubmit } from "@/components/admin/tabs/useMapRouteSubmit";
import { useMapRouteDraft } from "@/components/admin/tabs/useMapRouteDraft";
import { useMapRouteMediaAndImport } from "@/components/admin/tabs/useMapRouteMediaAndImport";
import { useMapRouteHydration } from "@/components/admin/tabs/useMapRouteHydration";
import { useMapCoordinatePicker } from "@/components/admin/tabs/useMapCoordinatePicker";
import { useMapFreeGeometryEdit } from "@/components/admin/tabs/useMapFreeGeometryEdit";
import { useMapRouteActions } from "@/components/admin/tabs/useMapRouteActions";
import { useMapFloodSituation } from "@/components/admin/tabs/useMapFloodSituation";
import { useMapMetaAndMarkerSync, useMapRouteFormState } from "@/components/admin/tabs/useMapRouteFormState";
export { buildDetourRoutingParams } from "@/components/admin/tabs/map-management-helpers";
import type { VertexEditEvent } from "@/lib/line-edit";


interface MapManagementTabProps {
  initialRouteMode?: "FLOOD" | "DETOUR";
  presetFloodContext?: { routeNo?: string; sectionName?: string; eventId?: string };
  onEditorComplete?: () => void;
  guardAllExits?: boolean;
  systemData: SystemDataPayload;
  onDataRefresh: (data?: any) => Promise<any> | void;
  onToast: (msg: string) => void;
  showConfirmModal?: (title: string, message: string, onConfirm: () => void, labels?: { confirmLabel: string; cancelLabel: string }) => void;
  showSuccessModal: (title: string, message: string) => void;
  showErrorModal?: (title: string, message: string) => void;
  onNavigateToIncidents?: () => void;

  // Map interactions
  adminPickMode: string | null;
  setAdminPickMode: (mode: string | null) => void;
  pickedCoordinate?: { lat: number; lon: number; mode: string } | null;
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
  onDraftModeChange?: (mode: "FLOOD" | "DETOUR") => void;
  onDetourTurnMarkersChange?: (points: import("@/lib/detour-turn-preview").DetourTurnPoint[]) => void;
  onInspectDetourTurn?: (coords: [number, number]) => void;
  onDraftPickMarkersChange?: (markers: { lat: number; lon: number; label: string; mode: string }[]) => void;
  vertexEvent?: VertexEditEvent | null;
  onVertexEditChange?: (active: boolean) => void;
  onVertexEditTargetChange?: (target: "FORWARD" | "REVERSE") => void;

  // Editing state passed from parent
  editingRoute?: { type: "FLOOD" | "DETOUR"; id: string } | null;
  onClearEditingRoute?: () => void;
  onCancelFloodEdit?: () => void;
  onAbandonFloodReturn?: () => void;
  onRouteDraftViewChange?: (active: boolean) => void;
  onSavedEditReferenceChange?: (reference: SavedRouteEditReference | null) => void;
  registerFloodExitGuard?: (guard: ((leave: () => void) => void) | null) => void;
}

export function MapManagementTab({
  initialRouteMode, presetFloodContext, onEditorComplete, guardAllExits,
  systemData,
  onDataRefresh,
  onToast,
  showConfirmModal,
  showSuccessModal,
  showErrorModal,
  onNavigateToIncidents,
  adminPickMode,
  setAdminPickMode,
  pickedCoordinate,
  draftCoordinates,
  setDraftCoordinates,
  draftWaypoints,
  setDraftWaypoints,
  draftReverseCoordinates = [],
  setDraftReverseCoordinates,
  draftReverseWaypoints = [],
  setDraftReverseWaypoints,
  draftDirectionMeta,
  setDraftDirectionMeta,
  draftConflictPoints = [],
  setDraftConflictPoints,
  onDraftModeChange,
  onDraftPickMarkersChange,
  onDetourTurnMarkersChange,
  onInspectDetourTurn,
  vertexEvent,
  onVertexEditChange,
  onVertexEditTargetChange,
  editingRoute,
  onClearEditingRoute,
  onCancelFloodEdit,
  onAbandonFloodReturn,
  registerFloodExitGuard,
  onSavedEditReferenceChange,
  onRouteDraftViewChange,
}: MapManagementTabProps) {
  const {
    routeMode, setRouteMode, routingRequest, originalRouteCoordinates, originalReverseRouteCoordinates,
    routeEditId, setRouteEditId, routeNo, setRouteNo, kmStart, setKmStart, kmEnd, setKmEnd,
    sectionName, setSectionName, startArea, setStartArea, endArea, setEndArea, beginEndpointAreaLookup,
    sectionNameManuallyEdited, reporterName, setReporterName,
    selectedHighwayName, setSelectedHighwayName, isHighwayDropdownOpen, setIsHighwayDropdownOpen,
    highwaySearchQuery, setHighwaySearchQuery, highwayComboboxRef,
    detourRefId, setDetourRefId, detourName, setDetourName, detourDesc, setDetourDesc,
    detourAdviceView, setDetourAdviceView, detourGoogleMapsUrlFwd, setDetourGoogleMapsUrlFwd,
    detourGoogleMapsUrlRev, setDetourGoogleMapsUrlRev, detourRoadCondition, setDetourRoadCondition,
    detourDurationMinFwd, setDetourDurationMinFwd, detourDurationMinRev, setDetourDurationMinRev,
    durationFwdManualRef, durationRevManualRef, editOriginalFloodDirRef,
    detourStartPhotoUrl, setDetourStartPhotoUrl, detourStartPhotoCaption, setDetourStartPhotoCaption,
    detourStartPhotoLocation, setDetourStartPhotoLocation,
    detourEndPhotoUrl, setDetourEndPhotoUrl, detourEndPhotoCaption, setDetourEndPhotoCaption,
    detourEndPhotoLocation, setDetourEndPhotoLocation,
    startPhotoLocManualRef, endPhotoLocManualRef, resolveDetourPhotoArea, updateDetourPhotoLocation,
    forceStraightThrough, setForceStraightThrough, detourDirectionMode, setDetourDirectionMode, carriagewayChoice, setCarriagewayChoice,
    detourDistanceMeters, setDetourDistanceMeters, detourDurationSeconds, setDetourDurationSeconds,
    closedRoadConflicts, setClosedRoadConflicts, passabilityWarnings, setPassabilityWarnings,
    startLat, setStartLat, startLon, setStartLon, endLat, setEndLat, endLon, setEndLon,
    startCoordinateText, setStartCoordinateText, endCoordinateText, setEndCoordinateText,
    revStartLat, setRevStartLat, revStartLon, setRevStartLon, revEndLat, setRevEndLat, revEndLon, setRevEndLon,
    revStartCoordinateText, setRevStartCoordinateText, revEndCoordinateText, setRevEndCoordinateText,
    snappingStatusText, setSnappingStatusText,
    fieldImages, setFieldImages, isSubmitting, setIsSubmitting, saveAsDraft, setSaveAsDraft,
    detailedPhotos, setDetailedPhotos, parentEventMode, setParentEventMode,
    selectedParentEventId, setSelectedParentEventId, eventCode, setEventCode, eventTitle, setEventTitle,
    villageOrLandmark, setVillageOrLandmark,
    startedAt, setStartedAt, causeAndNote, setCauseAndNote, existingParentEvents,
    handleDetourPointPhotoUpload, resetBaseFormState, isFormDirty,
  } = useMapRouteFormState({
    initialRouteMode,
    systemData,
    onDraftModeChange,
    setDraftCoordinates,
    setDraftWaypoints,
    setDraftReverseCoordinates,
    setDraftReverseWaypoints,
    setDraftConflictPoints,
    onDraftPickMarkersChange,
    draftCoordinates,
    draftWaypoints,
    onToast,
  });

  const [presetApplied, setPresetApplied] = React.useState(false);
  React.useEffect(() => {
    if (!presetFloodContext || presetApplied) return;
    if (presetFloodContext.eventId) {
      const event = existingParentEvents.find(item => item.eventId === presetFloodContext.eventId);
      if (!event) return;
      setParentEventMode("EXISTING");
      setSelectedParentEventId(event.eventId);
      setRouteNo(event.routeNo);
      setSectionName(event.sectionName);
      setSelectedHighwayName(`ทล.${event.routeNo} - ${event.sectionName}`);
      setEventCode(event.eventCode);
      setEventTitle(event.eventTitle);
      if (event.villageOrLandmark) setVillageOrLandmark(event.villageOrLandmark);
      if (event.subdivisionName) setReporterName(event.subdivisionName);
    } else {
      if (presetFloodContext.routeNo) setRouteNo(presetFloodContext.routeNo);
      if (presetFloodContext.sectionName) setSectionName(presetFloodContext.sectionName);
    }
    sectionNameManuallyEdited.current = true;
    setPresetApplied(true);
  }, [presetFloodContext, presetApplied, existingParentEvents, setParentEventMode, setSelectedParentEventId,
    setRouteNo, setSectionName, setSelectedHighwayName, setEventCode, setEventTitle,
    setVillageOrLandmark, setReporterName, sectionNameManuallyEdited]);

  // Flood Situation, Highway Division & Traffic Status Hook
  const {
    roadSide, setRoadSide,
    affectedLanes, setAffectedLanes,
    affectedShoulder, setAffectedShoulder,
    waterLevelKnown,
    useCarriagewaySnapping, setUseCarriagewaySnapping,
    routeWaterLevel, setRouteWaterLevel,
    routeStatus, setRouteStatus,
    selectedMeasure, setSelectedMeasure,
    directionCode, setDirectionCode,
    affectedParts, setAffectedParts,
    reverseRouteWaterLevel, setReverseRouteWaterLevel,
    reverseRouteStatus, setReverseRouteStatus,
    reverseWaterLevelKnown,
    reverseAffectedParts, setReverseAffectedParts,
    availableHighways, selectedHighwayOption,
    isSelectedHighwayDivided, isDividedBothFlood, floodCarriageway, availableOfficeNames,
    handleWaterLevelInputChange, handleReverseWaterLevelInputChange,
    toggleAffectedPartWithAutoStatus,
    resetFloodSituationState,
  } = useMapFloodSituation({
    systemData,
    routeMode,
    routeEditId,
    carriagewayChoice,
    routeNo,
    selectedHighwayName,
    sectionName,
    kmStart,
    kmEnd,
  });

  const bothDirections = routeMode === "DETOUR" ? detourDirectionMode === "TWO_WAY" : roadSide === "BOTH";
  const effectiveCarriageway = routeMode === "DETOUR" ? carriagewayChoice : floodCarriageway;
  const needsCarriagewayChoice = bothDirections && !effectiveCarriageway;
  const twoWayDividedDetour = routeMode === "DETOUR" && bothDirections && effectiveCarriageway === "DIVIDED";
  const supportsTwoWayLineEdit = twoWayDividedDetour || isDividedBothFlood;
  const changeCarriagewayChoice = (value: "" | "SHARED" | "DIVIDED") => {
    if (value === effectiveCarriageway) return;
    setCarriagewayChoice(value);
    routingRequest.current += 1;
    setDraftCoordinates([]);
    setDraftReverseCoordinates?.([]);
    setDraftReverseWaypoints?.([]);
    setRevStartLat("");
    setRevStartLon("");
    setRevEndLat("");
    setRevEndLon("");
    setSnappingStatusText("");
  };

  useMapMetaAndMarkerSync({
    routeMode, roadSide, detourDirectionMode, showBothWays: Boolean(effectiveCarriageway), setDraftDirectionMeta,
    startLat, startLon, endLat, endLon, revStartLat, revStartLon, revEndLat, revEndLon,
    supportsTwoWayLineEdit, onDraftPickMarkersChange,
    sectionNameManuallyEdited, startArea, endArea,
    selectedHighwaySectionName: selectedHighwayOption?.sectionName,
    routeNo, sectionName, setSectionName,
  });

  // Freehand Vertex Editing & Reverse Endpoints Hook
  const {
    freeEditEnabled,
    setFreeEditEnabled,
    setFreeEditTarget,
    activeEditTarget,
    freeVertexTool,
    setFreeVertexTool,
    freePastRef: freePast,
    freeFutureRef: freeFuture,
    updateFreeGeometry,
    undoFreeGeometry,
    resetFreeGeometryHistory,
    handleSeedReverseEndpoints,
    handleClearReverseEndpoints,
    handleSelectEditDirection,
  } = useMapFreeGeometryEdit({
    routeMode,
    editingRouteId: editingRoute?.id,
    supportsTwoWayLineEdit,
    detourDirectionMode,
    directionCode,
    vertexEvent,
    onVertexEditChange,
    onVertexEditTargetChange,
    draftCoordinates,
    setDraftCoordinates,
    draftReverseCoordinates,
    setDraftReverseCoordinates,
    startLat, setStartLat, startLon, setStartLon,
    endLat, setEndLat, endLon, setEndLon,
    revStartLat, setRevStartLat, revStartLon, setRevStartLon,
    revEndLat, setRevEndLat, revEndLon, setRevEndLon,
    routingRequestRef: routingRequest,
    originalReverseRouteCoordinatesRef: originalReverseRouteCoordinates,
    setAdminPickMode,
    setSnappingStatusText,
    onToast,
  });

  const offlineForm = useAdminOfflineForm(`${routeMode}:${editingRoute?.id || routeEditId || "new"}`);
  const { recoverableDraft, setRecoverableDraft, handleRestoreSavedDraft } = useMapRouteDraft({
    routeEditId,
    pauseLocalStorage: offlineForm.pauseLocalStorage,
    editingRouteId: editingRoute?.id,
    routeMode, setRouteMode,
    routeNo, setRouteNo,
    kmStart, setKmStart,
    kmEnd, setKmEnd,
    sectionName, setSectionName,
    reporterName, setReporterName,
    routeWaterLevel, setRouteWaterLevel,
    routeStatus, setRouteStatus,
    causeAndNote, setCauseAndNote,
    villageOrLandmark, setVillageOrLandmark,
    detourRefId, setDetourRefId,
    detourName, setDetourName,
    detourDesc, setDetourDesc,
    detourGoogleMapsUrlFwd, setDetourGoogleMapsUrlFwd,
    detourGoogleMapsUrlRev, setDetourGoogleMapsUrlRev,
    detourRoadCondition, setDetourRoadCondition,
    detourDurationMinFwd, setDetourDurationMinFwd,
    detourDurationMinRev, setDetourDurationMinRev,
    detourDirectionMode, setDetourDirectionMode, carriagewayChoice, setCarriagewayChoice,
    detourStartPhotoUrl, setDetourStartPhotoUrl,
    detourStartPhotoCaption, setDetourStartPhotoCaption,
    detourStartPhotoLocation, setDetourStartPhotoLocation,
    detourEndPhotoUrl, setDetourEndPhotoUrl,
    detourEndPhotoCaption, setDetourEndPhotoCaption,
    detourEndPhotoLocation, setDetourEndPhotoLocation,
    startPhotoLocManualRef,
    endPhotoLocManualRef,
    saveAsDraft, setSaveAsDraft,
    draftCoordinates, setDraftCoordinates,
    draftWaypoints, setDraftWaypoints,
    draftReverseCoordinates, setDraftReverseCoordinates,
    draftReverseWaypoints, setDraftReverseWaypoints,
    onToast,
  });

  const [clearedDraftViewId, setClearedDraftViewId] = React.useState<string | null>(null);
  const isPickingRoute = /^(?:PICK_(?:START|END|REV_START|REV_END)|ADD_(?:WAYPOINT|REVERSE_WAYPOINT|LINE_VERTEX))$/.test(adminPickMode ?? "");
  const hasPickedRoutePoint = [[startLat, startLon], [endLat, endLon], [revStartLat, revStartLon], [revEndLat, revEndLon]]
    .some(([lat, lon]) => Number.isFinite(Number(lat)) && Number.isFinite(Number(lon)) && Number(lat) !== 0 && Number(lon) !== 0);
  const routeDraftViewActive = Boolean((editingRoute?.id && routeEditId === editingRoute.id && clearedDraftViewId !== routeEditId) ||
    isPickingRoute || hasPickedRoutePoint || draftCoordinates.length || draftReverseCoordinates.length);
  React.useLayoutEffect(() => {
    onRouteDraftViewChange?.(routeDraftViewActive);
    return () => onRouteDraftViewChange?.(false);
  }, [onRouteDraftViewChange, routeDraftViewActive]);

  const [savedEditReference, setSavedEditReference] = React.useState<SavedRouteEditReference | null>(null);
  React.useLayoutEffect(() => {
    const active = savedEditReference?.id === routeEditId && savedEditReference?.id === editingRoute?.id &&
      savedEditReference?.type === routeMode && savedEditReference?.type === editingRoute?.type
      ? savedEditReference : null;
    onSavedEditReferenceChange?.(active);
    return () => onSavedEditReferenceChange?.(null);
  }, [editingRoute?.id, editingRoute?.type, onSavedEditReferenceChange, routeEditId, routeMode, savedEditReference]);

  // Hydrate existing record on edit + listen to preset flood context
  useMapRouteHydration({
    editingRoute,
    setSavedEditReference,
    systemData,
    setRouteMode,
    setRouteEditId,
    setRouteNo,
    setKmStart,
    setKmEnd,
    setSectionName,
    setSelectedHighwayName,
    sectionNameManuallyEdited,
    setRouteWaterLevel,
    setRouteStatus,
    editOriginalFloodDirRef,
    setRoadSide,
    setAffectedLanes,
    setAffectedShoulder,
    setReporterName,
    setUseCarriagewaySnapping,
    setSaveAsDraft,
    setStartLat,
    setStartLon,
    setEndLat,
    setEndLon,
    setRevStartLat,
    setRevStartLon,
    setRevEndLat,
    setRevEndLon,
    setStartArea,
    beginEndpointAreaLookup,
    originalRouteCoordinates,
    originalReverseRouteCoordinates,
    setDraftCoordinates,
    setDraftReverseCoordinates,
    setDraftReverseWaypoints,
    setDraftConflictPoints,
    setClosedRoadConflicts,
    setReverseRouteWaterLevel,
    setReverseRouteStatus,
    setReverseAffectedParts,
    setSelectedParentEventId,
    setEventCode,
    setEventTitle,
    setVillageOrLandmark,
    setStartedAt,
    setCauseAndNote,
    setDirectionCode,
    setAffectedParts,
    setDetailedPhotos,
    setFieldImages,
    setDetourRefId,
    setDetourName,
    setDetourDesc,
    setDetourDirectionMode,
    setCarriagewayChoice,
    setDetourGoogleMapsUrlFwd,
    setDetourGoogleMapsUrlRev,
    setDetourRoadCondition,
    setDetourDistanceMeters,
    setDetourDurationSeconds,
    durationFwdManualRef,
    durationRevManualRef,
    setDetourDurationMinFwd,
    setDetourDurationMinRev,
    setPassabilityWarnings,
    setDetourStartPhotoUrl,
    setDetourStartPhotoCaption,
    setDetourStartPhotoLocation,
    setDetourEndPhotoUrl,
    setDetourEndPhotoCaption,
    setDetourEndPhotoLocation,
    startPhotoLocManualRef,
    endPhotoLocManualRef,
  });

  // Trigger Road Snapping
  const { triggerDualRoadSnapping } = useDualRoadSnapping({
    systemData,
    routeMode,
    detourDirectionMode,
    twoWayDividedDetour, needsCarriagewayChoice,
    forceStraightThrough,
    useCarriagewaySnapping,
    isDividedBothFlood,
    roadSide,
    freeEditEnabled,
    setFreeEditEnabled,
    revStartLat,
    revStartLon,
    revEndLat,
    revEndLon,
    draftCoordinates,
    setDraftCoordinates,
    setDraftReverseCoordinates,
    draftWaypoints,
    draftReverseWaypoints,
    routingRequest,
    durationFwdManualRef,
    durationRevManualRef,
    detourDurationSeconds,
    setDetourDistanceMeters,
    setDetourDurationSeconds,
    setDetourDurationMinFwd,
    setDetourDurationMinRev,
    setClosedRoadConflicts,
    setPassabilityWarnings,
    setDraftConflictPoints,
    setSnappingStatusText,
    onToast,
  });

  // Coordinate Picker & Auto Geocode
  useMapCoordinatePicker({
    pickedCoordinate,
    startLat, startLon, endLat, endLon,
    revStartLat, revStartLon, revEndLat, revEndLon,
    setStartLat, setStartLon, setEndLat, setEndLon,
    setRevStartLat, setRevStartLon, setRevEndLat, setRevEndLon,
    beginEndpointAreaLookup, resolveDetourPhotoArea,
    setAdminPickMode,
    freeEditEnabled, setFreeEditEnabled,
    activeEditTarget,
    draftCoordinates, setDraftCoordinates,
    draftReverseCoordinates, setDraftReverseCoordinates,
    draftWaypoints, setDraftWaypoints,
    draftReverseWaypoints, setDraftReverseWaypoints,
    updateFreeGeometry,
    triggerDualRoadSnapping,
    onToast,
  });

  // Waypoint, Endpoint Swap, Restore, KM Slicing & Address Lookup Hook
  const {
    handleSwapEndpoints,
    handleAddMidpointWaypoint,
    handleUndoWaypoint,
    handleRemoveWaypoint,
    handleRestoreOriginalRoute,
    handleSlicePolylineFromKm,
  } = useMapRouteActions({
    highwayLayers: systemData.highwayLayers,
    routeMode,
    activeEditTarget,
    isSelectedHighwayDivided: roadSide === "BOTH" ? isDividedBothFlood : isSelectedHighwayDivided,
    routeNo,
    sectionName,
    kmStart,
    kmEnd,
    roadSide,
    directionCode,
    carriagewayResolved: !needsCarriagewayChoice,
    clearAreaSelections: () => { setStartArea(null); setEndArea(null); },
    startLat, setStartLat, startLon, setStartLon,
    endLat, setEndLat, endLon, setEndLon,
    revStartLat, setRevStartLat, revStartLon, setRevStartLon,
    revEndLat, setRevEndLat, revEndLon, setRevEndLon,
    draftCoordinates, setDraftCoordinates,
    draftWaypoints, setDraftWaypoints,
    draftReverseCoordinates, setDraftReverseCoordinates,
    draftReverseWaypoints, setDraftReverseWaypoints,
    detourStartPhotoUrl, setDetourStartPhotoUrl,
    detourStartPhotoCaption, setDetourStartPhotoCaption,
    detourEndPhotoUrl, setDetourEndPhotoUrl,
    detourEndPhotoCaption, setDetourEndPhotoCaption,
    routingRequestRef: routingRequest,
    originalRouteCoordinatesRef: originalRouteCoordinates,
    originalReverseRouteCoordinatesRef: originalReverseRouteCoordinates,
    triggerDualRoadSnapping,
    setSnappingStatusText,
    onToast,
  });

  // Clear Route
  const handleClearRoute = () => {
    setClearedDraftViewId(routeEditId || null);
    setAdminPickMode(null);
    resetFreeGeometryHistory(true);
    resetFloodSituationState();
    resetBaseFormState(offlineForm.pauseLocalStorage || isAdminFormOffline() || (editingRoute?.type === "FLOOD" && Boolean(routeEditId)));
    setFreeEditTarget("FORWARD");
    setRecoverableDraft(null);
    offlineForm.clear();
    onToast("ล้างเส้นทางร่างและแบบฟอร์มแล้ว");
  };

  // Adaptive Image Upload, Detour Advice Generator & Route File Import
  const {
    handleImageUpload,
    handleGenerateDetourAdviceClick,
    handleRouteFileImport,
  } = useMapRouteMediaAndImport({
    systemData,
    routeMode,
    routeNo, setRouteNo,
    setSectionName,
    setDetourName,
    setDetourDesc,
    startLat, startLon, endLat, endLon,
    detourStartPin: detourStartPhotoLocation, detourEndPin: detourEndPhotoLocation,
    setStartLat, setStartLon, setEndLat, setEndLon,
    draftCoordinates, setDraftCoordinates,
    draftWaypoints, setDraftWaypoints,
    draftReverseCoordinates, draftReverseWaypoints,
    detourDirectionMode,
    setSaveAsDraft,
    detailedPhotos, setDetailedPhotos, setFieldImages,
    sectionNameManuallyEdited,
    onToast, showErrorModal,
  });

  const requestClearRoute = () => {
    if (isFormDirty && showConfirmModal) {
      showConfirmModal(
        "ล้างข้อมูลทั้งหมด?",
        "ข้อมูลที่ยังไม่ได้บันทึก จุด A/B จุดดัด เส้นพรีวิว และรูปภาพในแบบฟอร์มนี้จะถูกล้าง โดยไม่กระทบข้อมูลที่บันทึกแล้ว",
        handleClearRoute
      );
      return;
    }
    handleClearRoute();
  };

  // Compare editable state only after the saved flood record is hydrated. Async area hints,
  // focus and tool selection are not edits; route geometry and newly staged media are.
  const editingExistingFlood = routeMode === "FLOOD" && Boolean(routeEditId) && editingRoute?.type === "FLOOD";
  const editableFloodState = [
    routeNo, sectionName, kmStart, kmEnd, roadSide, directionCode, affectedParts,
    reverseAffectedParts, affectedLanes, affectedShoulder, routeWaterLevel,
    reverseRouteWaterLevel, waterLevelKnown, reverseWaterLevelKnown, routeStatus,
    reverseRouteStatus, parentEventMode, selectedParentEventId, eventCode, eventTitle, villageOrLandmark, useCarriagewaySnapping,
    startedAt, selectedMeasure, reporterName, causeAndNote, saveAsDraft,
    startLat, startLon, endLat, endLon, revStartLat, revStartLon, revEndLat, revEndLon,
    draftCoordinates, draftReverseCoordinates, draftWaypoints, draftReverseWaypoints,
    detailedPhotos, fieldImages,
  ];
  const floodEditBaseline = React.useRef<{ id: string; values: unknown[] } | null>(null);
  React.useLayoutEffect(() => {
    if (!editingExistingFlood || !routeEditId) {
      floodEditBaseline.current = null;
    } else if (floodEditBaseline.current?.id !== routeEditId) {
      floodEditBaseline.current = { id: routeEditId, values: editableFloodState };
    }
  });
  const requestExitFloodEdit = (leave: () => void) => {
    if (isSubmitting) return;
    const exit = () => {
      setAdminPickMode(null);
      resetFreeGeometryHistory(true);
      resetFloodSituationState();
      resetBaseFormState(true);
      setFreeEditTarget("FORWARD");
      setRouteEditId("");
      leave();
    };
    const baseline = floodEditBaseline.current;
    if (baseline?.values.some((value, index) => !Object.is(value, editableFloodState[index]))) {
      if (showConfirmModal) {
        showConfirmModal(
          "ออกจากการแก้ไขโดยไม่บันทึก?",
          "การเปลี่ยนแปลงครั้งนี้จะถูกละทิ้ง ข้อมูลและรูปที่บันทึกไว้ยังคงเดิม",
          exit,
          { confirmLabel: "ละทิ้งการเปลี่ยนแปลง", cancelLabel: "แก้ไขต่อ" }
        );
      }
      return;
    }
    exit();
  };
  const editorValues = [...editableFloodState, detourRefId, detourName, detourDesc, detourAdviceView,
    detourGoogleMapsUrlFwd, detourGoogleMapsUrlRev, detourRoadCondition, detourDurationMinFwd,
    detourDurationMinRev, detourDirectionMode, carriagewayChoice, detourStartPhotoUrl, detourEndPhotoUrl,
    detourStartPhotoCaption, detourEndPhotoCaption, detourStartPhotoLocation, detourEndPhotoLocation];
  const editorBaseline = React.useRef<{ id: string; values: unknown[] } | null>(null);
  React.useLayoutEffect(() => {
    if (!guardAllExits) { editorBaseline.current = null; return; }
    if (presetFloodContext && !presetApplied) return;
    if (editingRoute?.id && routeEditId !== editingRoute.id) return;
    const id = editingRoute?.id || `new:${routeMode}`;
    if (editorBaseline.current?.id !== id) editorBaseline.current = { id, values: editorValues };
  });
  const requestExitEditor = (leave: () => void) => {
    if (editingExistingFlood) { requestExitFloodEdit(leave); return; }
    if (isSubmitting) return;
    const baseline = editorBaseline.current;
    const dirty = baseline ? baseline.values.some((value, index) => !Object.is(value, editorValues[index])) : isFormDirty;
    if (!dirty) { leave(); return; }
    const exit = () => { handleClearRoute(); setRouteEditId(""); leave(); };
    showConfirmModal?.("ออกจากการแก้ไขโดยไม่บันทึก?", "ข้อมูลที่ยังไม่ได้บันทึกจะถูกละทิ้ง ข้อมูลที่บันทึกไว้ยังคงเดิม",
      exit, { confirmLabel: "ละทิ้งการเปลี่ยนแปลง", cancelLabel: "แก้ไขต่อ" });
  };
  React.useLayoutEffect(() => {
    registerFloodExitGuard?.(guardAllExits ? requestExitEditor : editingExistingFlood ? requestExitFloodEdit : null);
    return () => registerFloodExitGuard?.(null);
  });
  const cancelEditingRoute = () => {
    if (isSubmitting) return;
    if (editingExistingFlood && onCancelFloodEdit) {
      requestExitFloodEdit(onCancelFloodEdit);
    } else if (guardAllExits) {
      requestExitEditor(() => { setRouteEditId(""); onClearEditingRoute?.(); onEditorComplete?.(); });
    } else {
      setRouteEditId("");
      handleClearRoute();
      onClearEditingRoute?.();
    }
  };

  // Submit Flood or Detour Route
  const { handleSubmitRoute, linkedDetourPending, dualFloodSaveState, floodValidation } = useMapRouteSubmit({
    systemData, onDataRefresh, onToast, showSuccessModal, showErrorModal,
    onNavigateToIncidents, onClearEditingRoute, onEditorComplete, editingRoute,
    routeMode, routeEditId, setRouteEditId, saveAsDraft, setIsSubmitting,
    startLat, startLon, endLat, endLon,
    draftCoordinates, draftReverseCoordinates, draftReverseWaypoints,
    closedRoadConflicts, detourName, detourRefId, detourDesc, detourDirectionMode, twoWayDividedDetour, needsCarriagewayChoice,
    detourRoadCondition, detourDurationMinFwd, detourDurationMinRev,
    detourDistanceMeters, detourGoogleMapsUrlFwd, detourGoogleMapsUrlRev,
    detourStartPhotoUrl, detourStartPhotoCaption, detourStartPhotoLocation,
    detourEndPhotoUrl, detourEndPhotoCaption, detourEndPhotoLocation,
    routeNo, sectionName, kmStart, kmEnd, directionCode, roadSide, isDividedBothFlood,
    affectedParts, reverseAffectedParts, routeWaterLevel, reverseRouteWaterLevel,
    waterLevelKnown, reverseWaterLevelKnown, routeStatus, reverseRouteStatus,
    startedAt, selectedMeasure, reporterName, causeAndNote,
    startArea, endArea, villageOrLandmark, detailedPhotos, fieldImages, setFieldImages,
    selectedParentEventId, eventCode, eventTitle, existingParentEvents,
    affectedLanes, affectedShoulder, startCoordinateText, endCoordinateText,
    setClosedRoadConflicts, availableHighways, useCarriagewaySnapping,
    editOriginalFloodDirRef, handleClearRoute,
  });

  return (
    <div className={`${workspace.editor} space-y-3 max-w-4xl`}>
      {/* Workspace introduction, draft recovery and current edit state */}
      <div className={`${workspace.intro} rounded-2xl border border-surface bg-surface-panel space-y-2.5`}>
        {/* Switcher: Flood vs Detour Header */}
        <MapTabHeader
          routeMode={routeMode}
          onSelectRouteMode={(mode) => {
            if (routeMode === mode || isSubmitting) return;
            if (editingExistingFlood) {
              requestExitFloodEdit(() => {
                onClearEditingRoute?.();
                onAbandonFloodReturn?.();
                setRouteMode(mode);
              });
            } else if (guardAllExits) {
              requestExitEditor(() => { setRouteEditId(""); onClearEditingRoute?.(); onAbandonFloodReturn?.(); setRouteMode(mode); });
            } else {
              handleClearRoute();
              setRouteEditId("");
              setRouteMode(mode);
            }
          }}
        />

        {routeEditId && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-500/40 bg-sky-950/40 px-3 py-2 text-xs text-sky-100">
            <span>
              กำลังแก้ไขข้อมูล{routeMode === "DETOUR" ? "เส้นทางเลี่ยง" : "เหตุการณ์น้ำท่วม"}:{" "}
              <strong className="font-heading text-white">{routeNo ? `ทล.${routeNo}` : routeEditId}</strong>
            </span>
            <button
              type="button"
              onClick={cancelEditingRoute}
              disabled={isSubmitting}
              className="min-h-8 rounded-lg border border-sky-400/50 bg-surface-card px-2.5 py-1 text-xs font-heading font-bold text-sky-200 hover:text-white transition cursor-pointer"
            >
              ออกจากโหมดแก้ไข
            </button>
          </div>
        )}

        <p className="text-xs text-[var(--text-secondary)]">ข้อมูลที่ยังไม่ได้บันทึกจะอยู่ในแท็บนี้เท่านั้น ปิดหรือรีเฟรชแล้วต้องกรอกใหม่</p>

        {/* In-memory draft recovery while this page remains open */}
        <DraftRecoveryBanner
          recoverableDraft={offlineForm.pauseLocalStorage ? null : recoverableDraft}
          routeEditId={routeEditId}
          onRestore={handleRestoreSavedDraft}
          onClear={() => {
            clearAdminMapDraft();
            setRecoverableDraft(null);
            onToast("ลบร่างข้อมูลที่ค้างไว้แล้ว");
          }}
        />

      </div>

      {/* Main Map Form Container */}
      <MapFormSections
        routeMode={routeMode}
        floodValidation={floodValidation}
        highwayProps={{
          parentEventMode, setParentEventMode,
          selectedParentEventId, setSelectedParentEventId,
          eventCode, setEventCode, setEventTitle, existingParentEvents,
          routeNo, setRouteNo, selectedHighwayName, setSelectedHighwayName,
          sectionName, setSectionName, sectionNameManuallyEditedRef: sectionNameManuallyEdited,
          villageOrLandmark, setVillageOrLandmark, setReporterName,
          highwayComboboxRef, isHighwayDropdownOpen, setIsHighwayDropdownOpen,
          availableHighways, highwaySearchQuery, setHighwaySearchQuery,
          kmStart, setKmStart, kmEnd, setKmEnd, directionCode, setDirectionCode,
          roadSide, setRoadSide,
          setDraftReverseCoordinates, setDraftReverseWaypoints,
          setFreeEditTarget, routeEditId, handleSlicePolylineFromKm,
          detourRefId, setDetourRefId, floodRoutes: systemData.floodRoutes,
          detourName, setDetourName, detourDirectionMode, setDetourDirectionMode,
          detourCarriageway: carriagewayChoice, onDetourCarriagewayChange: changeCarriagewayChoice,
          startLon, startLat, setStartArea,
        }}
        geometryProps={{
          onToast, adminPickMode, setAdminPickMode,
          startLat, setStartLat, startLon, setStartLon, endLat, setEndLat, endLon, setEndLon,
          startCoordinateText, setStartCoordinateText, endCoordinateText, setEndCoordinateText,
          revStartLat, setRevStartLat, revStartLon, setRevStartLon,
          revEndLat, setRevEndLat, revEndLon, setRevEndLon,
          revStartCoordinateText, setRevStartCoordinateText,
          revEndCoordinateText, setRevEndCoordinateText,
          onSeedReverseEndpoints: handleSeedReverseEndpoints,
          onClearReverseEndpoints: handleClearReverseEndpoints,
          detourStartPhotoUrl, setDetourStartPhotoUrl,
          detourStartPhotoCaption, setDetourStartPhotoCaption,
          detourStartPhotoLocation,
          detourEndPhotoUrl, setDetourEndPhotoUrl,
          detourEndPhotoCaption, setDetourEndPhotoCaption,
          detourEndPhotoLocation,
          startPhotoLocManualRef,
          endPhotoLocManualRef,
          resolveDetourPhotoArea,
          updateDetourPhotoLocation,
          handleDetourPointPhotoUpload, snappingStatusText, setSnappingStatusText,
          freeEditEnabled, setFreeEditEnabled, freeVertexTool, setFreeVertexTool,
          supportsTwoWayLineEdit, activeEditTarget, handleSelectEditDirection,
          bothDirections, effectiveCarriageway, onCarriagewayChange: changeCarriagewayChoice,
          draftCoordinates, setDraftCoordinates,
          draftReverseCoordinates, setDraftReverseCoordinates,
          draftWaypoints, draftReverseWaypoints, setDraftReverseWaypoints,
          routingRequestRef: routingRequest, freePastRef: freePast, freeFutureRef: freeFuture,
          undoFreeGeometry, forceStraightThrough, setForceStraightThrough,
          triggerDualRoadSnapping, handleSwapEndpoints, handleAddMidpointWaypoint,
          handleUndoWaypoint, handleRemoveWaypoint,
          originalRouteCoordsRef: originalRouteCoordinates,
          originalReverseRouteCoordsRef: originalReverseRouteCoordinates,
          handleRestoreOriginalRoute,
          closedRoadConflicts, passabilityWarnings, detourDirectionMode, detourDistanceMeters,
        }}
        detourProps={{
          detourDesc, setDetourDesc, detourAdviceView, setDetourAdviceView,
          detourRoadCondition, setDetourRoadCondition, detourDurationMinFwd,
          setDetourDurationMinFwd: (val) => {
            durationFwdManualRef.current = val.trim() !== "";
            setDetourDurationMinFwd(val);
          },
          detourDurationMinRev,
          setDetourDurationMinRev: (val) => {
            durationRevManualRef.current = val.trim() !== "";
            setDetourDurationMinRev(val);
          },
          detourDirectionMode,
          detourGoogleMapsUrlFwd, setDetourGoogleMapsUrlFwd,
          detourGoogleMapsUrlRev, setDetourGoogleMapsUrlRev,
          draftCoordinates, draftReverseCoordinates,
          onGenerateAdvice: handleGenerateDetourAdviceClick,
          dividedTurnPreview: twoWayDividedDetour,
          turnPreviewBoundaryKey: JSON.stringify([routeEditId, detourRefId, startLon, startLat, endLon, endLat,
            detourStartPhotoLocation?.lon, detourStartPhotoLocation?.lat, detourEndPhotoLocation?.lon, detourEndPhotoLocation?.lat,
            draftWaypoints, draftReverseWaypoints]),
          canInspectTurnPoints: !adminPickMode && !freeEditEnabled && !needsCarriagewayChoice,
          onDetourTurnMarkersChange, onInspectDetourTurn,
        }}
        floodProps={{
          isDividedBothFlood, directionCode, roadSide,
          affectedParts, setAffectedParts, reverseAffectedParts, setReverseAffectedParts,
          routeWaterLevel, reverseRouteWaterLevel, waterLevelKnown, reverseWaterLevelKnown,
          routeStatus, setRouteStatus, reverseRouteStatus, setReverseRouteStatus,
          handleWaterLevelInputChange, handleReverseWaterLevelInputChange,
          toggleAffectedPartWithAutoStatus,
          useCarriagewaySnapping, setUseCarriagewaySnapping,
          startedAt, setStartedAt, selectedMeasure, setSelectedMeasure,
          reporterName, setReporterName, availableOfficeNames,
          causeAndNote, setCauseAndNote, detailedPhotos, setDetailedPhotos,
          setFieldImages, handleImageUpload,
        }}
        onImportFile={handleRouteFileImport}
        onSaveAsDraftChange={setSaveAsDraft}
        onClearForm={requestClearRoute}
        submitBarProps={{
          saveAsDraft, isSubmitting, routeEditId, linkedDetourPending, dualFloodSaveState,
          offline: offlineForm.offline, heldOffline: offlineForm.held,
          onSubmit: () => isAdminFormOffline() ? offlineForm.keepOpen() : void handleSubmitRoute(),
          onCancelEdit: cancelEditingRoute,
        }}
      />
    </div>
  );
}

