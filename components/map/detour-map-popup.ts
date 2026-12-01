// Authoritative detour popup for both portals. Keep markup and presentation
// here; page-specific permissions and navigation callbacks stay in the map bridge.
import type { DetourRoute, SystemDataPayload } from "@/db/default-data";
import { resolveDetourGoogleMapsNavigation } from "@/lib/detour-navigation";
import {
  calculatePolylineRoadDistanceKm, detourDirectionDetailedBadge, detourDistanceMeters, detourDurationSeconds,
  getDetourTimelinePresentation, isDetourDirectionAllowed, isRecordedDetourDirection,
  type DetourDirection, type DetourTimelinePresentation, type DetourTimelineStep,
} from "@/lib/detour-presentation";
import { getLinkedEventsForDetour } from "@/lib/event-detour-links";
import { splitDetourAdviceByDirection } from "@/lib/gis-utils";
import { cleanPublicDetourAdvice, publicDetourDirectionText } from "@/lib/public-detour-guidance";
import { formatPublicRouteDistance } from "@/lib/public-route-distance";
import { escapeHtml } from "./popup-html-escape";

function getDetourStepIconSvg(iconType: DetourTimelineStep["iconType"]): string {
  switch (iconType) {
    case "start":
      return `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" class="hdms-guide-icon doh-detour-step-icon--start shrink-0" aria-hidden="true"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5a2.5 2.5 0 0 1 0-5 2.5 2.5 0 0 1 0 5z"/></svg>`;
    case "end":
      return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="hdms-guide-icon doh-detour-step-icon--end shrink-0" aria-hidden="true"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>`;
    case "turn_right":
      return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="hdms-guide-icon doh-detour-step-icon--turn shrink-0" aria-hidden="true"><polyline points="15 10 20 15 15 20"/><path d="M4 4v7a4 4 0 0 0 4 4h12"/></svg>`;
    case "turn_left":
      return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="hdms-guide-icon doh-detour-step-icon--turn shrink-0" aria-hidden="true"><polyline points="9 10 4 15 9 20"/><path d="M20 4v7a4 4 0 0 1-4 4H4"/></svg>`;
    case "slight_right":
      return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="hdms-guide-icon doh-detour-step-icon--guide shrink-0" aria-hidden="true"><line x1="7" y1="17" x2="17" y2="7"/><polyline points="7 7 17 7 17 17"/></svg>`;
    case "slight_left":
      return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="hdms-guide-icon doh-detour-step-icon--guide shrink-0" aria-hidden="true"><line x1="17" y1="17" x2="7" y2="7"/><polyline points="17 7 7 7 7 17"/></svg>`;
    case "uturn":
      return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="hdms-guide-icon doh-detour-step-icon--uturn shrink-0" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11"/></svg>`;
    case "roundabout":
      return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="hdms-guide-icon doh-detour-step-icon--guide shrink-0" aria-hidden="true"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>`;
    case "instruction":
      return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" class="hdms-guide-icon shrink-0" aria-hidden="true"><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/></svg>`;
    case "straight":
      return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="hdms-guide-icon doh-detour-step-icon--turn shrink-0" aria-hidden="true"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>`;
  }
}

export function buildDetourStepsHtml(steps: DetourTimelineStep[]): string {
  return steps
    .map((step, idx) => {
      const isLast = idx === steps.length - 1;
      const iconSvg = getDetourStepIconSvg(step.iconType);

      return `
      <li class="doh-detour-step-row relative flex items-start" data-guidance-maneuver="${step.iconType}">
        ${!isLast ? `<div class="doh-detour-timeline-line absolute left-[0.6875rem] top-6 bottom-[-8px] border-l-2 border-dashed border-amber-500/45" aria-hidden="true"></div>` : ""}
        <div class="doh-detour-step-number hdms-guide-number relative z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-black tabular-nums shadow" aria-hidden="true">
          ${step.stepNumber}
        </div>
        <div class="doh-detour-step-card hdms-guide-card flex-1 min-w-0 rounded-lg border shadow-sm">
          <div class="doh-detour-step-top">
            <div class="doh-detour-step-lead">
              ${iconSvg}
              <span class="doh-detour-step-title hdms-guide-title font-bold text-xs font-heading break-words">${escapeHtml(step.title)}</span>
            </div>
            ${step.badge ? `<span class="doh-detour-step-badge hdms-guide-badge shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold">
              ${escapeHtml(step.badge)}
            </span>` : ""}
          </div>
          ${step.detail ? `<p class="doh-detour-step-detail hdms-guide-copy mt-1 text-xs leading-relaxed break-words [overflow-wrap:anywhere]">${escapeHtml(step.detail)}</p>` : ""}
        </div>
      </li>
    `;
    })
    .join("");
}

export function buildDetourTimelineSummaryHtml(presentation: DetourTimelinePresentation, publicMode = false): string {
  const knownCondition = presentation.roadCondition !== "ไม่ระบุ" && presentation.roadCondition !== "-";
  const conditionClass = knownCondition
    ? "border-emerald-500/70 bg-emerald-950/80 text-emerald-200"
    : "border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)]";
  const duration = presentation.estimatedDurationText.replace(/^เวลา(?=ประมาณ)/, "");
  const isEstimate = duration.startsWith("ประมาณ ");
  return `
      <div class="doh-detour-metrics">
        <div class="doh-detour-metric-card hdms-guide-card rounded-xl border">
          <div class="doh-detour-metric-label hdms-guide-copy flex items-center gap-1 text-[11px] font-medium leading-none mb-1">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0" aria-hidden="true"><path d="M4 19h4"/><path d="M10 19h4"/><path d="M16 19h4"/><path d="M5 13 9 5h6l4 8"/></svg>
            <span>ระยะทางรวม</span>
          </div>
          <strong class="doh-detour-metric-value hdms-guide-title font-heading font-bold tabular-nums">${escapeHtml(publicMode ? formatPublicRouteDistance(presentation.totalDistanceKm * 1000) ?? "ไม่ระบุ" :
            presentation.totalDistanceKm > 0 ? `${presentation.totalDistanceFormatted} กม.` : "ไม่ระบุ")}</strong>
        </div>
        <div class="doh-detour-metric-card hdms-guide-card rounded-xl border">
          <div class="doh-detour-metric-label hdms-guide-copy flex items-center gap-1 text-[11px] font-medium leading-none mb-1">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
            <span>เวลาเดินทาง</span>
          </div>
          <strong class="doh-detour-metric-value hdms-guide-title font-heading font-bold tabular-nums"${isEstimate ? ' data-detour-estimate' : ''}>${escapeHtml(duration)}</strong>
        </div>
      </div>
      <div class="doh-detour-condition-row flex flex-wrap items-center justify-between gap-2 border-t border-surface pt-2 text-xs">
        <div class="doh-detour-condition-label hdms-guide-title flex items-center gap-1.5 font-bold text-xs">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m9 12 2 2 4-4"/></svg>
          <span>สภาพเส้นทาง</span>
        </div>
        <span class="doh-detour-condition-badge rounded-full border ${conditionClass} px-2.5 py-0.5 text-xs font-semibold inline-flex items-center gap-1">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" class="shrink-0" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>
          <span>${escapeHtml(presentation.roadCondition)}</span>
        </span>
      </div>
  `;
}

function buildDetourTimelineSectionHtml(presentation: DetourTimelinePresentation, publicMode = false): string {
  if (!presentation.steps.length) {
    return `<div class="doh-detour-empty hdms-guide-card hdms-guide-warning rounded-xl border p-3 text-xs text-center">${escapeHtml(presentation.directionNotice || "ไม่มีข้อมูลขั้นตอนการเดินทางสำหรับทิศทางนี้")}</div>`;
  }

  return `
    <div class="space-y-2">
      <ol class="doh-detour-step-list m-0 list-none p-0" role="list">
        ${buildDetourStepsHtml(presentation.steps)}
      </ol>
      ${buildDetourTimelineSummaryHtml(presentation, publicMode)}
    </div>
  `;
}

export function detourMapNavigationCaption(direction: DetourDirection): string {
  return direction === "FORWARD" ? "ขาไป A → B" : "ขากลับ B → A";
}

export function detourMapNavigationLabel(caption: string, routeLabel?: string): string {
  return ["ดูบน Google Map", caption, routeLabel].filter(Boolean).join(" · ");
}

export function buildMapGoogleNavigation(
  detourId: string,
  direction: DetourDirection,
  navigation: ReturnType<typeof resolveDetourGoogleMapsNavigation> | undefined,
  subtitle: string,
  attributes = "",
): string {
  const url = navigation?.url;
  const warning = navigation?.warning;
  return `<a role="link" ${attributes} data-map-detour-navigation data-route-id="${escapeHtml(detourId)}" data-direction="${direction}"
    ${url ? `href="${escapeHtml(url)}"` : 'aria-disabled="true" tabindex="-1"'}
    ${warning ? `title="${escapeHtml(warning)}"` : ""}
    target="_blank" rel="noopener noreferrer"
    class="doh-detour-nav-btn w-full min-h-[2.75rem] py-2 px-3 bg-amber-500 hover:bg-amber-400 active:bg-amber-600 text-slate-950 rounded-xl flex items-center justify-between gap-2 shadow-md transition touch-manipulation cursor-pointer aria-disabled:opacity-40 aria-disabled:cursor-not-allowed">
          <div class="flex items-center gap-2 min-w-0">
            <div class="doh-detour-nav-pin doh-detour-nav-icon w-6 h-6 rounded-full flex items-center justify-center shrink-0 shadow-sm" aria-hidden="true">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5a2.5 2.5 0 0 1 0-5 2.5 2.5 0 0 1 0 5z"/></svg>
            </div>
            <div class="text-left min-w-0">
              <div class="doh-detour-nav-label font-black text-xs leading-tight">ดูบน <span class="doh-detour-google-map-name">Google Map</span></div>
              <div class="doh-detour-nav-sub text-[11px] font-bold leading-tight mt-0.5">
                ${escapeHtml(subtitle)}
              </div>
            </div>
          </div>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="shrink-0" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
  </a>`;
}

export function buildDetourPopupHtml(
  detour: DetourRoute,
  defaultDir: DetourDirection = "FORWARD",
  systemData?: SystemDataPayload,
  publicMode = false,
  autoForward = false,
): string {
  const dirMode = detour.direction_mode || "TWO_WAY";
  const { forwardText, reverseText } = splitDetourAdviceByDirection(detour.description || "", dirMode);
  const safeId = String(detour.id || "").replace(/[^a-zA-Z0-9_-]/g, "_");
  const recorded = isRecordedDetourDirection(publicMode ? detour.direction_mode : dirMode);
  const needsPublicChoice = publicMode && detour.direction_mode === "TWO_WAY";
  const startsForward = publicMode && autoForward && isDetourDirectionAllowed(detour.direction_mode, "FORWARD");
  const forwardLabel = publicDetourDirectionText(detour, "FORWARD").label;
  const reverseLabel = publicDetourDirectionText(detour, "REVERSE").label;
  const fwdAllowed = isDetourDirectionAllowed(dirMode, "FORWARD");
  const revAllowed = isDetourDirectionAllowed(dirMode, "REVERSE");
  const isRev = !startsForward && revAllowed && (!fwdAllowed || defaultDir === "REVERSE");
  const selectedDirection = isRev ? "REVERSE" : "FORWARD";
  const awaitingChoice = needsPublicChoice && !startsForward;
  const initialNavigation = awaitingChoice ? undefined : resolveDetourGoogleMapsNavigation(detour, selectedDirection, systemData?.floodRoutes);
  const navigationData = `data-fwd="${escapeHtml(forwardLabel)}" data-rev="${escapeHtml(reverseLabel)}"`;
  const navigationSubtitle = awaitingChoice ? "เลือกฝั่งที่คุณจะเริ่มเดินทาง" : detourMapNavigationCaption(selectedDirection);
  const navigationLabel = detourMapNavigationLabel(navigationSubtitle, awaitingChoice ? undefined : isRev ? reverseLabel : forwardLabel);

  const linkedEvents = systemData ? getLinkedEventsForDetour(detour, systemData) : [];
  const linked = linkedEvents[0]?.primaryFlood ?? null;
  const startHint = linked ? `ทล.${linked.route_no} (${linked.section_name})` : detour.route_name;
  const areaParts = [
    linked?.subdistrict ? `ต.${linked.subdistrict}` : "",
    linked?.district ? `อ.${linked.district}` : "",
    linked?.province ? `จ.${linked.province}` : "",
  ].filter(Boolean);
  const endHint = areaParts.length ? `(${areaParts.join(" ")})` : "";

  const fwdRoadKm = calculatePolylineRoadDistanceKm(detour.coordinates_json);
  const revPolyKmRaw = calculatePolylineRoadDistanceKm(detour.reverse_coordinates_json);
  const revRoadKm = revPolyKmRaw > 0 ? revPolyKmRaw : fwdRoadKm;

  const forwardPresentation = getDetourTimelinePresentation(
    cleanPublicDetourAdvice(forwardText),
    detourDistanceMeters(detour.detour_meta, "FORWARD"),
    fwdRoadKm,
    startHint,
    endHint,
    detour.detour_meta?.road_condition,
    detourDurationSeconds(detour.detour_meta, "FORWARD")
  );

  const reversePresentation = getDetourTimelinePresentation(
    cleanPublicDetourAdvice(reverseText),
    detourDistanceMeters(detour.detour_meta, "REVERSE"),
    revRoadKm,
    endHint || startHint,
    startHint,
    detour.detour_meta?.road_condition,
    detourDurationSeconds(detour.detour_meta, "REVERSE")
  );

  const scopeText = linkedEvents.length > 0
    ? linkedEvents
        .map((ev) => `ทล.${ev.routeNo}${ev.kmRangeLabel ? ` ${ev.kmRangeLabel}` : ` (${ev.sectionName})`}`)
        .join(" · ")
    : (detour.flood_id_ref ? "เชื่อมโยงจุดน้ำท่วม" : "ทางเลี่ยงอิสระ (โครงข่ายทางหลวง)");

  const directionBtnClass = "min-h-[2.75rem] py-2 px-2.5 text-xs font-bold rounded-lg transition cursor-pointer flex items-center justify-center gap-1.5 border disabled:cursor-not-allowed";

  return `
    <div data-detour-map-popup class="doh-detour-popup hdms-detour-density text-xs max-w-full overscroll-contain font-body rounded-2xl border-t-4 flex flex-col gap-2.5 select-text">
      <!-- ส่วนที่ 1: Header (แถวเดียว: ไอคอนทางเลี่ยง + ชื่อ + ป้ายโหมดทิศทาง) -->
      <div class="doh-detour-header hdms-map-popup-heading flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-surface shrink-0">
        <div class="flex items-center gap-2 min-w-0">
          <span class="doh-detour-header-badge inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-amber-500/45 bg-amber-500/15 text-amber-300" aria-hidden="true">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m16 3 4 4-4 4"/><path d="M20 7H9a4 4 0 0 0-4 4v1"/><path d="m8 21-4-4 4-4"/><path d="M4 17h11a4 4 0 0 0 4-4v-1"/></svg>
          </span>
          <h4 class="doh-detour-heading font-bold text-sm sm:text-base font-heading leading-tight break-words">เส้นทางเลี่ยง</h4>
        </div>
        <span class="doh-detour-mode-badge rounded-full border border-amber-500/45 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-bold text-amber-300 whitespace-nowrap shrink-0">
          ${escapeHtml(detourDirectionDetailedBadge(dirMode))}
        </span>
      </div>

      <!-- ส่วนที่ 2: การ์ดระบุชื่อทางเลี่ยงและจุดเชื่อมโยง (Rule 2: โทนเหลืองอำพันมีขอบ + สัญลักษณ์เส้นประ) -->
      <div class="doh-detour-hero-card hdms-guide-card rounded-xl border p-2.5 flex items-start gap-2.5 shadow-sm shrink-0">
        <div class="doh-detour-hero-icon hdms-guide-icon-tile w-8 h-8 rounded-lg flex items-center justify-center shrink-0 shadow-sm" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 18H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h3"/><path d="M19 6h2a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-3"/><path d="M8 12h2"/><path d="M14 12h2"/><path d="m14 9 3 3-3 3"/></svg>
        </div>
        <div class="min-w-0 flex-1">
          <h5 class="doh-detour-route-name hdms-guide-title font-bold text-xs sm:text-sm font-heading leading-snug break-words [overflow-wrap:anywhere]">${escapeHtml(detour.route_name)}</h5>
          <p class="doh-detour-scope hdms-guide-copy text-xs mt-0.5 break-words [overflow-wrap:anywhere] flex items-start gap-1.5">
            <span class="doh-detour-dash-sample mt-1.5 inline-block w-3.5 shrink-0 border-t-2 border-dashed border-amber-400" aria-hidden="true"></span>
            <span class="min-w-0 flex-1">${escapeHtml(scopeText)}</span>
          </p>
        </div>
      </div>

      <!-- ส่วนที่ 3: สวิตช์เลือกทิศทาง (Rule 4 + Rule 10: ≥ 44px touch target) -->
      <div class="shrink-0">
        <div class="doh-detour-section-label hdms-guide-title text-xs font-bold mb-1.5">เลือกทิศทางการเดินทาง</div>
        <div role="group" aria-label="เลือกทิศทางการเดินทาง" class="doh-detour-dir-group hdms-contrast-switch hdms-guide-card grid grid-cols-2 gap-1 rounded-xl border p-1">
          <button
            type="button"
            id="detour-btn-fwd-${safeId}"
            aria-label="${escapeHtml(forwardLabel)}${forwardLabel === reverseLabel ? " (A → B)" : ""}"
            aria-pressed="${!isRev && fwdAllowed ? "true" : "false"}"
            ${fwdAllowed ? "" : "disabled aria-disabled=\"true\""}
            onclick="window.__toggleDetourPopupDir && window.__toggleDetourPopupDir('${safeId}', 'FORWARD', true)"
            class="${directionBtnClass}"
          >
            <span>A ไป B<br><small>${escapeHtml(forwardLabel.replace(/(ทล\.|ปน\.)(?=[0-9])/g, "$1 "))}</small></span>
          </button>
          <button
            type="button"
            id="detour-btn-rev-${safeId}"
            aria-label="${escapeHtml(reverseLabel)}${forwardLabel === reverseLabel ? " (B → A)" : ""}"
            aria-pressed="${isRev ? "true" : "false"}"
            ${revAllowed ? "" : "disabled aria-disabled=\"true\""}
            onclick="window.__toggleDetourPopupDir && window.__toggleDetourPopupDir('${safeId}', 'REVERSE', true)"
            class="${directionBtnClass}"
          >
            <span>B ไป A<br><small>${escapeHtml(reverseLabel.replace(/(ทล\.|ปน\.)(?=[0-9])/g, "$1 "))}</small></span>
          </button>
        </div>
        ${recorded ? "" : `<p class="doh-detour-unconfirmed hdms-guide-warning mt-1.5 text-xs rounded-lg border px-2.5 py-1.5" role="status">⚠️ ยังไม่ได้ยืนยันทิศทางเดินรถ กรุณาตรวจสอบกับเจ้าหน้าที่ก่อนเดินทาง</p>`}
      </div>

      <!-- ส่วนที่ 4: คำแนะนำเส้นทางและสรุปตัวเลข (tabular-nums) -->
      <div class="doh-detour-guidance">
        <div class="flex items-center gap-1.5 mb-1.5">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" class="doh-detour-advice-icon hdms-guide-accent shrink-0" aria-hidden="true"><path d="M5 19V9a4 4 0 0 1 4-4h9"/><path d="m15 2 3 3-3 3"/><path d="M9 19h10"/><path d="m16 16 3 3-3 3"/></svg>
          <span class="doh-detour-section-label hdms-guide-title font-bold text-xs font-heading">คำแนะนำเส้นทาง</span>
        </div>
        <div id="detour-desc-fwd-${safeId}" tabindex="0" role="region" aria-label="คำแนะนำขา A ไป B" class="${!isRev ? "block" : "hidden"} doh-detour-direction-body">
          ${buildDetourTimelineSectionHtml(forwardPresentation, true)}
        </div>
        <div id="detour-desc-rev-${safeId}" tabindex="0" role="region" aria-label="คำแนะนำขา B ไป A" class="${isRev ? "block" : "hidden"} doh-detour-direction-body">
          ${buildDetourTimelineSectionHtml(reversePresentation, true)}
        </div>
      </div>

      <!-- ส่วนที่ 5: ปุ่มดำเนินการ (CTA อำพันทอง + ปุ่มโฟกัสแผนที่ ≥ 44px) -->
      <div class="doh-detour-actions pt-2 border-t border-surface gap-2 shrink-0">
        ${buildMapGoogleNavigation(detour.id, selectedDirection, initialNavigation, navigationSubtitle, `id="detour-nav-btn-${safeId}" aria-label="${escapeHtml(navigationLabel)}" ${navigationData}`)}

        <button
          type="button"
          onclick="window.__openDetourModal && window.__openDetourModal('${escapeHtml(detour.id)}')"
          class="doh-detour-detail-btn hdms-map-control w-full min-h-[2.75rem] py-2 px-3 border font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 shadow-sm transition touch-manipulation cursor-pointer shrink-0"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"/><line x1="9" y1="3" x2="9" y2="18"/><line x1="15" y1="6" x2="15" y2="21"/></svg>
          <span>ดูตำแหน่งบนแผนที่</span>
        </button>
      </div>
    </div>
  `;
}

