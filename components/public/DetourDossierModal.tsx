"use client";

import React from "react";
import { DetourRouteMiniMap } from "@/components/map/DetourRouteMiniMap";
import { DetourLongdoComparison } from "./DetourLongdoComparison";
import { DetourEndpointDetailsCard } from "./DetourEndpointDetailsCard";
import {
  ArrowLeftRight,
  ArrowUp,
  ArrowUpLeft,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  Clock,
  CornerUpLeft,
  CornerUpRight,
  ExternalLink,
  Flag,
  Link2,
  List,
  MapPin,
  Milestone,
  RefreshCw,
  Route,
  Undo2,
  X,
} from "lucide-react";
import type { DetourRoute, SystemDataPayload } from "@/db/default-data";
import { PublicDetourDirectionChoice } from "./PublicDetourDirectionChoice";
import { formatPublicRouteDistance } from "@/lib/public-route-distance";
import { cleanPublicDetourAdvice, publicDetourDirectionText } from "@/lib/public-detour-guidance";
import { splitDetourAdviceByDirection } from "@/lib/gis-utils";
import { resolveDetourGoogleMapsNavigation } from "@/lib/detour-navigation";
import {
  calculatePolylineRoadDistanceKm,
  detourDirectionDetailedBadge,
  detourDistanceMeters,
  detourDurationSeconds,
  getDetourTimelinePresentation,
  isDetourDirectionAllowed,
  isRecordedDetourDirection,
  type DetourTimelineStep,
} from "@/lib/detour-presentation";

function renderStepIcon(iconType: DetourTimelineStep["iconType"]) {
  switch (iconType) {
    case "start":
      return <MapPin aria-hidden="true" className="w-4 h-4 hdms-guide-icon shrink-0 stroke-[2.5]" />;
    case "end":
      return <Flag aria-hidden="true" className="w-4 h-4 hdms-guide-icon shrink-0 stroke-[2.5]" />;
    case "turn_left":
      return <CornerUpLeft aria-hidden="true" className="w-4 h-4 hdms-guide-icon shrink-0 stroke-[2.5]" />;
    case "turn_right":
      return <CornerUpRight aria-hidden="true" className="w-4 h-4 hdms-guide-icon shrink-0 stroke-[2.5]" />;
    case "slight_left":
      return <ArrowUpLeft aria-hidden="true" className="w-4 h-4 hdms-guide-icon shrink-0 stroke-[2.5]" />;
    case "slight_right":
      return <ArrowUpRight aria-hidden="true" className="w-4 h-4 hdms-guide-icon shrink-0 stroke-[2.5]" />;
    case "uturn":
      return <Undo2 aria-hidden="true" className="w-4 h-4 hdms-guide-icon shrink-0 stroke-[2.5]" />;
    case "roundabout":
      return <RefreshCw aria-hidden="true" className="w-4 h-4 hdms-guide-icon shrink-0 stroke-[2.5]" />;
    case "instruction":
      return <List aria-hidden="true" className="w-4 h-4 hdms-guide-icon shrink-0 stroke-[2.5]" />;
    case "straight":
      return <ArrowUp aria-hidden="true" className="w-4 h-4 hdms-guide-icon shrink-0 stroke-[2.5]" />;
  }
}
import { getLinkedEventsForDetour } from "@/lib/event-detour-links";
import { normalizeMediaUrl } from "@/lib/flood-event-schema";
import {
  formatFloodAreaLine,
  parseRouteCoordinates,
} from "@/components/public/public-route-helpers";

export interface DetourDossierModalProps {
  viewingDetourModal: DetourRoute;
  canComparePublishedDetour?: boolean;
  savedDisplayLabel?: string | null;
  systemData: SystemDataPayload;
  modalDetourDirection: "FORWARD" | "REVERSE";
  endpointDirection?: "FORWARD" | "REVERSE";
  setModalDetourDirection: (dir: "FORWARD" | "REVERSE") => void;
  detourDialogRef: React.RefObject<HTMLDivElement | null>;
  detourCloseRef: React.RefObject<HTMLButtonElement | null>;
  closeDetourDetails: () => void;
  onFocusMapLocation: (coords?: [number, number]) => void;
}

export function DetourDossierModal({
  viewingDetourModal,
  canComparePublishedDetour,
  savedDisplayLabel,
  systemData,
  modalDetourDirection,
  endpointDirection,
  setModalDetourDirection,
  detourDialogRef,
  detourCloseRef,
  closeDetourDetails,
  onFocusMapLocation,
}: DetourDossierModalProps) {
  const [confirmedDirection, setConfirmedDirection] = React.useState<{ id: string; direction: "FORWARD" | "REVERSE" }>();
  const hasChosenDirection = confirmedDirection?.id === viewingDetourModal.id && confirmedDirection.direction === modalDetourDirection;
  const startsAtUnavailableEnd = Boolean(endpointDirection && isRecordedDetourDirection(viewingDetourModal.direction_mode) &&
    !isDetourDirectionAllowed(viewingDetourModal.direction_mode, endpointDirection));
  const chosenByEndpoint = endpointDirection === modalDetourDirection &&
    isDetourDirectionAllowed(viewingDetourModal.direction_mode, modalDetourDirection);
  const requiresDirectionChoice = !hasChosenDirection && !chosenByEndpoint &&
    (viewingDetourModal.direction_mode === "TWO_WAY" || startsAtUnavailableEnd);
  const publishedDetour = canComparePublishedDetour && !requiresDirectionChoice
    ? systemData.detourRoutes.find((route) => route.id === viewingDetourModal.id && route.is_active === true)
    : undefined;
  return (
    <div
      className="citizen-detour-dossier fixed inset-0 z-[700] hdms-detail-popup-layout bg-slate-950/80 backdrop-blur-xs animate-fade-in sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) closeDetourDetails();
      }}
    >
      <div
        ref={detourDialogRef}
        role="dialog"
        data-hdms-popup="panel"
        data-hdms-detail-panel="public-detour"
        aria-modal="true"
        aria-label={`คำแนะนำเส้นทางเลี่ยง ${viewingDetourModal.route_name}`}
        className="citizen-dossier-frame relative flex max-h-[92dvh] flex-col overflow-hidden rounded-t-[1.75rem] border-x-0 border-t border-b-0 border-sky-950 bg-[#081120] text-slate-100 shadow-2xl sm:max-h-[88dvh] sm:rounded-[1.75rem] sm:border-0 sm:ring-1 sm:ring-sky-950"
      >
        {/* 1. Top Header Bar (Fixed outside scroll container) */}
        <div className="shrink-0 z-20 border-b border-slate-800/80 bg-[#0c182e] px-4 pb-3 pt-2.5 shadow-md">
          <div aria-hidden="true" className="mx-auto mb-2 h-1.5 w-12 rounded-full bg-slate-600 sm:hidden" />
          <div className="citizen-detour-head flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <ArrowLeftRight className="citizen-detour-glyph mt-1 size-5 shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <h3 className="text-base font-bold leading-snug text-white break-words [overflow-wrap:anywhere]">{viewingDetourModal.route_name}</h3>
                <span className="citizen-detour-confirmation">{detourDirectionDetailedBadge(viewingDetourModal.direction_mode)}</span>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                ref={detourCloseRef}
                type="button"
                onClick={closeDetourDetails}
                className="grid min-h-[2.75rem] min-w-[2.75rem] sm:min-h-9 sm:min-w-9 sm:h-9 sm:w-9 place-items-center rounded-xl text-slate-400 hover:text-white hover:bg-slate-800/80 transition-colors cursor-pointer"
                aria-label="ปิดหน้าต่างคำแนะนำทางเลี่ยง"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>

        {savedDisplayLabel && <p className="shrink-0 bg-surface-panel px-4 py-2 text-xs font-semibold text-slate-300">{savedDisplayLabel}</p>}
        {/* Body Content */}
        <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto overscroll-contain p-4">
          {/* 2. Sub-header Card (Route Info Card) */}
          {(() => {
            const linkedEvents = getLinkedEventsForDetour(viewingDetourModal, systemData);
            const scopeText = linkedEvents.length > 0
              ? linkedEvents
                .map((ev) => `ทล.${ev.routeNo} (${ev.sectionName || ev.kmRangeLabel})${ev.kmRangeLabel ? ` · ${ev.kmRangeLabel}` : ""}`)
                .join(" | ")
              : viewingDetourModal.description && viewingDetourModal.description.includes("ทล.")
                ? viewingDetourModal.description.split("\n")[0].replace(/^===?\s*/, "").replace(/\s*===?$/, "")
                : "โครงข่ายทางหลวงแผ่นดิน แขวงทางหลวงปัตตานี";

            return (
              <div className="citizen-detour-context">
                <Link2 className="size-4 shrink-0" aria-hidden="true" />
                <div>
                  <strong className="text-xs">เชื่อมโยงกับ</strong>
                  <p className="text-xs break-words">{scopeText}</p>
                </div>
              </div>
            );
          })()}

          {/* Optional: Linked Flood Event Photos */}
          {(() => {
            const linkedEvents = getLinkedEventsForDetour(viewingDetourModal, systemData);
            const photoFloods = linkedEvents
              .map((ev) => ev.primaryFlood)
              .filter((f) => Boolean(f?.latest_photo_url));
            if (photoFloods.length === 0) return null;
            return (
              <details className="rounded-xl border border-slate-700/80 bg-slate-900/70">
                <summary className="min-h-10 cursor-pointer px-3 py-2 text-xs font-semibold text-sky-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400">
                  ดูภาพประกอบจุดเกิดเหตุน้ำท่วม{photoFloods.length > 1 ? ` (${photoFloods.length} จุด)` : ""}
                </summary>
                <div className="space-y-2 p-2 bg-slate-950 rounded-b-xl">
                  {photoFloods.map((linked) => (
                    <div key={linked.id} className="overflow-hidden rounded-lg bg-slate-950">
                      <img
                        src={normalizeMediaUrl(linked.latest_photo_url)}
                        alt="ภาพจุดน้ำท่วมที่ผูกกับทางเลี่ยง"
                        className="h-auto max-h-[min(42dvh,20rem)] w-full object-contain"
                      />
                      <div className="border-t border-slate-800 bg-slate-950/95 p-2 text-xs text-white">
                        <span className="font-bold text-amber-300">จุดเกิดเหตุ:</span> ทล.{linked.route_no} {linked.section_name} (กม.{linked.km_start} - {linked.km_end})
                      </div>
                    </div>
                  ))}
                </div>
              </details>
            );
          })()}

          {/* 3. Direction Selector */}
          <section className="citizen-detour-direction" aria-label="เลือกทิศทางการเดินทาง">
            <label className="text-sm font-semibold text-slate-200 block mb-2">
              เลือกทิศทางการเดินทาง
            </label>
            <PublicDetourDirectionChoice
              detour={viewingDetourModal}
              value={requiresDirectionChoice ? undefined : modalDetourDirection}
              onChange={(direction) => {
                setConfirmedDirection({ id: viewingDetourModal.id, direction });
                setModalDetourDirection(direction);
              }}
            />
            {requiresDirectionChoice && <p className="mt-2 text-xs text-slate-300">
              {startsAtUnavailableEnd ? "จุดนี้ไม่ใช่ฝั่งเริ่มเดินทางของทางเลี่ยงทางเดียว เลือกทิศทางที่เปิดให้ใช้ก่อนนำทาง" : "เลือกฝั่งที่คุณจะเริ่มเดินทางก่อนเปิดการนำทาง"}
            </p>}
            {!isRecordedDetourDirection(viewingDetourModal.direction_mode) && (
              <p className="text-xs text-amber-300 mt-1.5 flex items-center gap-1.5" role="status">
                <span>⚠️</span>ยังไม่ได้ยืนยันทิศทางเดินรถ กรุณาตรวจสอบกับเจ้าหน้าที่ก่อนเดินทาง
              </p>
            )}
            <DetourEndpointDetailsCard detour={viewingDetourModal} direction={modalDetourDirection} />
          </section>

          <DetourRouteMiniMap detour={viewingDetourModal} direction={modalDetourDirection} />

          {/* 4. Timeline (คำแนะนำเส้นทาง) + 5. Metrics + 6. Condition */}
          {(() => {
            const parsed = splitDetourAdviceByDirection(
              viewingDetourModal.description || "",
              viewingDetourModal.direction_mode
            );
            const adviceText = modalDetourDirection === "FORWARD" ? parsed.forwardText : parsed.reverseText;
            const meters = detourDistanceMeters(viewingDetourModal.detour_meta, modalDetourDirection);
            const durationSeconds = detourDurationSeconds(viewingDetourModal.detour_meta, modalDetourDirection);
            const fwdCoords = parseRouteCoordinates(viewingDetourModal.coordinates_json);
            const revCoords = parseRouteCoordinates(viewingDetourModal.reverse_coordinates_json);
            const polyCoords =
              modalDetourDirection === "REVERSE" && revCoords.length > 0
                ? revCoords
                : fwdCoords;
            const fallbackPolyKm = calculatePolylineRoadDistanceKm(polyCoords);
            const linked = getLinkedEventsForDetour(viewingDetourModal, systemData)[0]?.primaryFlood ?? null;
            const baseStartHint = linked ? `ทล.${linked.route_no} (${linked.section_name})` : viewingDetourModal.route_name;
            const areaText = linked ? formatFloodAreaLine(linked) : null;
            const baseEndHint = areaText ? `(${areaText})` : "";
            const effectiveStartHint =
              modalDetourDirection === "REVERSE" ? (baseEndHint || baseStartHint) : baseStartHint;
            const effectiveEndHint =
              modalDetourDirection === "REVERSE" ? baseStartHint : baseEndHint;

            const timeline = getDetourTimelinePresentation(
              cleanPublicDetourAdvice(adviceText),
              meters,
              fallbackPolyKm,
              effectiveStartHint,
              effectiveEndHint,
              viewingDetourModal.detour_meta?.road_condition,
              durationSeconds
            );

            return (
              <section aria-label="คำแนะนำเส้นทาง" className="hdms-detour-density space-y-3 pt-1">
                {/* Section Header */}
                <div className="flex items-center gap-2 text-sm sm:text-base font-bold text-white">
                  <Route className="w-5 h-5 hdms-guide-accent" />
                  <span>คำแนะนำเส้นทาง</span>
                </div>

                {/* Step Timeline Container (numbered strictly for travel steps 1..N) */}
                {timeline.steps.length > 0 ? (
                  <div className="doh-detour-step-list relative pl-1">
                    {/* Vertical Connector Line */}
                    {timeline.steps.length > 1 && (
                      <div
                        aria-hidden="true"
                        className="absolute left-[17px] top-4 bottom-4 w-0.5 hdms-guide-line"
                      />
                    )}

                    {timeline.steps.map((st) => (
                      <div key={st.stepNumber} className="doh-detour-step-row relative flex items-start" data-guidance-maneuver={st.iconType}>
                        {/* Step Number Circle */}
                        <div
                          aria-hidden="true"
                          className="relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full hdms-guide-number text-xs font-black shadow-md"
                        >
                          {st.stepNumber}
                        </div>

                        {/* Step Card */}
                        <div className="citizen-detour-step doh-detour-step-card hdms-guide-card flex-1 min-w-0 rounded-lg border shadow-sm">
                          <div className="doh-detour-step-top">
                            <div className="doh-detour-step-lead">
                              {renderStepIcon(st.iconType)}
                              <span className="doh-detour-step-title font-heading font-bold hdms-guide-title break-words">
                                {st.title}
                              </span>
                            </div>
                            {st.badge && <span className="doh-detour-step-badge hdms-guide-badge rounded-md border font-mono">
                              {st.badge}
                            </span>}
                          </div>
                          {st.detail && (
                            <p className="doh-detour-step-detail hdms-guide-copy break-words">
                              {st.detail}
                            </p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="hdms-guide-card hdms-guide-warning rounded-2xl border p-3.5 text-xs leading-relaxed">
                    {timeline.directionNotice || "ไม่มีข้อมูลขั้นตอนการเดินทางสำหรับทิศทางนี้"}
                  </div>
                )}

                {/* 5. Metrics Bar: ระยะทางรวม & เวลาโดยประมาณ */}
                <div className="grid grid-cols-2 gap-2.5 mt-3">
                  <div className="hdms-guide-card rounded-2xl border px-3 py-2.5 flex items-center gap-2.5 shadow-sm">
                    <Route aria-hidden="true" className="w-4 h-4 text-slate-300 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-[0.75rem]/[1.1rem] text-slate-400">ระยะทางรวม</div>
                      <strong className="font-heading font-bold text-sm text-white block">
                        {formatPublicRouteDistance(timeline.totalDistanceKm * 1000) ?? "ไม่ระบุ"}
                      </strong>
                    </div>
                  </div>
                  <div className="hdms-guide-card rounded-2xl border px-3 py-2.5 flex items-center gap-2.5 shadow-sm">
                    <Clock aria-hidden="true" className="w-4 h-4 text-slate-300 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-[0.75rem]/[1.1rem] text-slate-400">เวลาเดินทาง</div>
                      <strong className="font-heading font-bold text-xs sm:text-sm text-white block break-words">
                        {timeline.estimatedMinutes !== null ? `${timeline.estimatedMinutes} นาที` : timeline.estimatedDurationText}
                      </strong>
                    </div>
                  </div>
                </div>

                {/* 6. Road Condition Bar: สภาพเส้นทาง */}
                <div className="flex flex-wrap items-center justify-between gap-2 mt-3 px-1">
                  <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-slate-200">
                    <Milestone className="w-4 h-4 text-slate-300" />
                    <span>สภาพเส้นทาง</span>
                  </div>
                  <div className="rounded-full border border-emerald-500/70 bg-emerald-950/80 px-3 py-1 text-xs font-semibold text-emerald-300 flex items-center gap-1.5 shadow-sm">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span>{timeline.roadCondition}</span>
                  </div>
                </div>
              </section>
            );
          })()}

          {/* Navigation stays at the end of the scroll, leaving room to read on small screens. */}
          {(() => {
            const nav = resolveDetourGoogleMapsNavigation(
              viewingDetourModal,
              modalDetourDirection,
              systemData.floodRoutes
            );

            const getFocusCoords = (): [number, number] | undefined => {
              const fwdCoords = parseRouteCoordinates(viewingDetourModal.coordinates_json);
              const revCoords = parseRouteCoordinates(viewingDetourModal.reverse_coordinates_json);
              if (modalDetourDirection === "REVERSE") {
                if (revCoords.length > 0 && Number.isFinite(revCoords[0][0]) && Number.isFinite(revCoords[0][1])) {
                  return revCoords[0];
                }
                if (Number.isFinite(viewingDetourModal.lon_end) && Number.isFinite(viewingDetourModal.lat_end)) {
                  return [viewingDetourModal.lon_end, viewingDetourModal.lat_end];
                }
                if (fwdCoords.length > 0) {
                  const last = fwdCoords[fwdCoords.length - 1];
                  if (Number.isFinite(last[0]) && Number.isFinite(last[1])) return last;
                }
              }
              if (Number.isFinite(viewingDetourModal.lon_start) && Number.isFinite(viewingDetourModal.lat_start)) {
                return [viewingDetourModal.lon_start, viewingDetourModal.lat_start];
              }
              if (fwdCoords.length > 0 && Number.isFinite(fwdCoords[0][0]) && Number.isFinite(fwdCoords[0][1])) {
                return fwdCoords[0];
              }
              return undefined;
            };

            return (
              <div className="space-y-2 border-t border-slate-800/90 pt-3 pb-[env(safe-area-inset-bottom)]">
                <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] items-stretch gap-2.5">
                  {requiresDirectionChoice ? (
                    <p className="self-center text-center text-xs text-slate-300">เลือกทิศทางการเดินทางด้านบนก่อนนำทาง</p>
                  ) : nav.isValid && nav.url ? (
                    <a
                      href={nav.url} data-hdms-primary
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full min-w-0 min-h-[2.75rem] flex items-center justify-between rounded-2xl bg-[#10b981] hover:bg-[#059669] px-3.5 py-2.5 text-white shadow-lg shadow-emerald-950/40 transition-all touch-manipulation cursor-pointer group"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="h-8 w-8 sm:h-9 sm:w-9 shrink-0 rounded-full bg-white p-1 flex items-center justify-center shadow">
                          <svg viewBox="0 0 24 24" className="w-5 h-5" aria-hidden="true">
                            <path fill="#EA4335" d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z" />
                            <circle fill="#FFFFFF" cx="12" cy="9" r="2.8" />
                            <circle fill="#4285F4" cx="12" cy="9" r="1.8" />
                          </svg>
                        </div>
                        <div className="text-left min-w-0">
                          <div className="font-heading text-xs sm:text-sm font-bold text-white leading-tight break-words">
                            ดูบน Google Map
                          </div>
                          <div className="text-[0.75rem]/[1.1rem] font-medium text-emerald-100 mt-0.5 break-words">
                            {publicDetourDirectionText(viewingDetourModal, modalDetourDirection).label}
                          </div>
                        </div>
                      </div>
                      <ExternalLink aria-hidden="true" className="w-4 h-4 sm:w-5 sm:h-5 text-white shrink-0 ml-1 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
                    </a>
                  ) : (
                    <div className="w-full min-w-0 min-h-[2.75rem] flex items-center justify-center rounded-2xl border border-amber-500/40 bg-slate-900 px-3.5 py-2.5 text-center text-xs text-amber-200">
                      ⚠️ {nav.warning || "เส้นทางยังไม่พร้อมสำหรับการนำทาง"}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => onFocusMapLocation(getFocusCoords())}
                    className="w-full min-w-0 min-h-[2.75rem] flex items-center justify-center gap-2 rounded-2xl border border-slate-700/80 bg-[#13203c] hover:bg-[#1a2b50] px-3.5 py-2.5 font-heading text-xs sm:text-sm font-bold text-white shadow transition-all touch-manipulation cursor-pointer shrink-0"
                  >
                    <BookOpen aria-hidden="true" className="w-4 h-4 sm:w-5 sm:h-5 text-white shrink-0" />
                    <span>ดูตำแหน่งบนแผนที่</span>
                  </button>
                </div>
                {nav.disclaimer && (
                  <details className="text-xs text-slate-300">
                    <summary className="cursor-pointer py-0.5 text-center text-slate-300 underline underline-offset-2 hover:text-white">ข้อควรทราบก่อนนำทาง</summary>
                    <p className="mt-1 text-center leading-relaxed text-slate-300">{nav.disclaimer}</p>
                  </details>
                )}
              </div>
            );
          })()}
          {publishedDetour && (
            <DetourLongdoComparison key={`${publishedDetour.id}:${publishedDetour.updated_at}:${publishedDetour.geometry_revision}:${modalDetourDirection}`}
              detour={publishedDetour} direction={modalDetourDirection} />
          )}
        </div>
      </div>
    </div>
  );
}
