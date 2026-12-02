"use client";
import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { TrafficStatusGlyph } from "./TrafficStatusGlyph";
import "./CitizenStatusSurfaces.css";
import type { FloodRoute, SystemDataPayload } from "@/db/default-data";
import { DETAILED_TRAFFIC_STATUS_CONFIG, mapTrafficStatusToDetail, type DetailedTrafficStatus } from "@/lib/flood-event-schema";
import { PUBLIC_READ_MESSAGES, type PublicReadState } from "./public-read-state";
import { MapStatusRow } from "@/components/map/MapStatusRow";
import type { MapVisibleIncidentSummary } from "@/components/map/LongdoGisMap";

export type MapPassability = Exclude<DetailedTrafficStatus, "CAUTION">;
const statuses: readonly MapPassability[] = ["CLOSED", "NO_SMALL_VEHICLES", "LIGHT_VEHICLES_ONLY", "ONE_LANE", "PASSABLE", "PENDING_VERIFICATION"];
export function mapPassabilityLabel(value: MapPassability): string {
  return value === "NO_SMALL_VEHICLES" ? DETAILED_TRAFFIC_STATUS_CONFIG.CAUTION.label : DETAILED_TRAFFIC_STATUS_CONFIG[value].label;
}

export function recordedPassability(route: FloodRoute): MapPassability {
  const detail = route.direction_meta?.trafficStatusDetail;
  if (detail === "PENDING_VERIFICATION" || String(route.traffic_status) === "PENDING_VERIFICATION") return "PENDING_VERIFICATION";
  const status = mapTrafficStatusToDetail(route.traffic_status, detail);
  return status === "CAUTION" ? "NO_SMALL_VEHICLES" : status;
}

export function CitizenMapStatus({ systemData, summary, selected, onFilter, onDetours, readState, searchAction, children }: {
  systemData: SystemDataPayload;
  summary: MapVisibleIncidentSummary | null;
  searchAction: ReactNode;
  selected: MapPassability | "ALL";
  onFilter: (value: MapPassability | "ALL") => void;
  onDetours: () => void;
  readState: PublicReadState;
  children?: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const count = summary?.floodPointIds.length ?? 0;
  const detours = summary?.detourCount ?? 0;
  const totals = useMemo(() => {
    const byId = new Map(systemData.floodRoutes.map(route => [route.id, route]));
    const matched = new Map<MapPassability, number>();
    for (const ids of summary?.floodPointIds ?? []) {
      const pointStatuses = new Set<MapPassability>();
      for (const id of ids) {
        const route = byId.get(id);
        if (route) pointStatuses.add(recordedPassability(route));
      }
      for (const value of pointStatuses) matched.set(value, (matched.get(value) ?? 0) + 1);
    }
    return matched;
  }, [systemData.floodRoutes, summary]);
  const pending = totals.get("PENDING_VERIFICATION") ?? 0;
  // A saved result can still have zero visible points after filtering.
  const showCounts = summary !== null && (readState === "ready"
    || (readState === "stale" && (systemData.floodRoutes.length > 0 || systemData.detourRoutes.length > 0)));
  return (
    <aside aria-label="สรุปสถานการณ์บนแผนที่" className="citizen-map-status">
      {!showCounts ? (
        <>
          <p className="citizen-map-status-note">{PUBLIC_READ_MESSAGES[readState === "ready" ? "loading" : readState]}</p>
          {searchAction}
        </>
      ) : (
        <>
          <MapStatusRow floods={count} detours={detours} onFloods={() => setExpanded(open => !open)} onDetours={onDetours}
            floodExpanded={expanded} floodControlsId="citizen-map-status-filters" trailingAction={searchAction} />
          {readState === "stale" && <p className="citizen-map-status-note">{PUBLIC_READ_MESSAGES.stale}</p>}
        </>
      )}
      {children}
      {selected !== "ALL" && (
        <button type="button" className="citizen-clear-status" onClick={() => onFilter("ALL")} aria-label="ล้างตัวกรองสถานะ">
          {mapPassabilityLabel(selected)}<span aria-hidden="true">×</span>
        </button>
      )}
      {expanded && showCounts && (
        <div id="citizen-map-status-filters" className="citizen-map-status-filters" aria-label="กรองตามการผ่านทาง">
          <p className="citizen-map-status-note">นับจุดบนแผนที่ รายงานจุดเดียวกันอาจมีหลายรายการ</p>
          {pending > 0 && <p className="citizen-map-status-note">มี {pending} จุดรอตรวจสอบสถานะ</p>}
          {readState === "ready" && count === 0 && <p className="citizen-map-status-note">ไม่พบจุดน้ำท่วมที่แสดงบนแผนที่</p>}
          {statuses.filter((key) => (totals.get(key) ?? 0) > 0 || selected === key).map(key => {
            const status = DETAILED_TRAFFIC_STATUS_CONFIG[key];
            return (
              <button type="button" key={key} aria-pressed={selected === key} data-map-flood-status={key} data-passability-tone={status.colorName}
                style={{ "--flood-status-color": status.hex } as CSSProperties}
                onClick={() => onFilter(selected === key ? "ALL" : key)}>
                <span className="citizen-flood-filter-label">
                  <TrafficStatusGlyph color={status.colorName} />
                  <span>{mapPassabilityLabel(key)}</span>
                </span>
                <strong className="citizen-flood-filter-count">{totals.get(key) ?? 0}</strong>
              </button>
            );
          })}
        </div>
      )}
    </aside>
  );
}
