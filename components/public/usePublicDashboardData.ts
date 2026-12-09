"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { INITIAL_SYSTEM_DATA, type FloodRoute, type SystemDataPayload } from "@/db/default-data";
import { getPublicSystemDataAction } from "@/app/actions/doh-actions";
import { createClient } from "@/lib/supabase/client";
import { extractDirectionalAdvice } from "@/lib/gis-utils";
import { getLinkedDetoursForFlood, getLinkedEventsForDetour } from "@/lib/event-detour-links";
import { computeGisFilterHighlights } from "@/lib/gis-filter-rules";
import { isCurrentFloodReport, normalizeMediaUrl, parseFloodDirectionMeta } from "@/lib/flood-event-schema";
import {
  getTrafficPresentation,
  type StatusColor,
  type TrafficStatus,
} from "@/lib/traffic-presentation";
import { usePollingActivity } from "@/lib/use-polling-activity";
import { useSystemFavicon } from "@/lib/use-system-favicon";
import { inspectPublicReports, resolvePublicReadState } from "./public-read-state";
import { readPublicOfflineDisplay, writePublicOfflineDisplay } from "./public-offline-snapshot";
import { retirePublicOfflineShell, warmPublicOfflineShell } from "./public-offline-worker";

const PUBLIC_OFFLINE = process.env.NEXT_PUBLIC_HDMS_PUBLIC_OFFLINE === "1";

export type PublicFloodAlbumPhoto = { dataUrl: string; sizeBytes?: number; id?: string };
export type PublicFloodAlbum =
  | { status: "loading" | "empty" | "failed" }
  | { status: "photos"; photos: PublicFloodAlbumPhoto[] };

function readAlbumPhotos(raw: unknown[]): PublicFloodAlbumPhoto[] {
  return raw.flatMap((photo) => {
    if (!photo || typeof photo !== "object" || !("dataUrl" in photo)) return [];
    const dataUrl = normalizeMediaUrl(photo.dataUrl).trim();
    if (!/^(?:https?:\/\/[^\s]+|data:image\/[a-z.+-]+[;,]|\/(?!\/))/i.test(dataUrl)) return [];
    const id = "id" in photo && typeof photo.id === "string" ? photo.id : undefined;
    const sizeBytes = "sizeBytes" in photo && typeof photo.sizeBytes === "number" ? photo.sizeBytes : undefined;
    return [{ dataUrl, id, sizeBytes }];
  });
}

export interface UsePublicDashboardDataParams {
  selectedFloodId: string;
  sidebarTab: "FLOOD" | "DETOUR";
  searchQuery: string;
  selectedRouteFilter: string;
  setSelectedRouteFilter: (v: string) => void;
  selectedStatusFilter: StatusColor | "ALL";
  matchFloodPassability?: (route: FloodRoute) => boolean;
  showToast: (msg: string) => void;
}

export function usePublicDashboardData({
  selectedFloodId,
  sidebarTab,
  searchQuery,
  selectedRouteFilter,
  setSelectedRouteFilter,
  selectedStatusFilter,
  matchFloodPassability,
  showToast,
}: UsePublicDashboardDataParams) {
  const isPollingActive = usePollingActivity();
  const previousDataFingerprint = useRef<string>("");
  const [floodAlbums, setFloodAlbums] = useState<Record<string, PublicFloodAlbum>>({});
  const floodAlbumCache = useRef(new Map<string, PublicFloodAlbum>());
  const requestedFloodAlbumId = useRef<string | null>(null);
  const inlineFloodAlbumId = useRef<string | null>(null);
  const [diskSnapshot, setDiskSnapshot] = useState<ReturnType<typeof readPublicOfflineDisplay>>(null);
  useEffect(() => {
    if (!PUBLIC_OFFLINE) {
      retirePublicOfflineShell();
      return;
    }
    setDiskSnapshot(readPublicOfflineDisplay());
    return warmPublicOfflineShell();
  }, []);

  // TanStack Query for Data Fetching & Sync with automatic background refetch (Network-First live data)
  const { data: snapshot, dataUpdatedAt, isError, fetchStatus, refetch } = useQuery<SystemDataPayload>({
    queryKey: ["dohSystemData"],
    queryFn: async () => {
      const payload = await getPublicSystemDataAction();
      if (!Array.isArray(payload?.floodRoutes) || !Array.isArray(payload?.detourRoutes)) {
        throw new Error("ข้อมูลสถานการณ์ไม่ครบถ้วน");
      }
      if (PUBLIC_OFFLINE) setDiskSnapshot(writePublicOfflineDisplay(payload));
      return payload;
    },
    staleTime: 0,
    retry: false, // A failed public read must not start another expensive display RPC right away.
    refetchOnMount: "always",
    refetchInterval: isPollingActive ? 30 * 60 * 1000 : false,
    refetchIntervalInBackground: false,
  });

  const retryPublicRead = useCallback(() => refetch({ cancelRefetch: false }), [refetch]);

  const systemData = snapshot ?? diskSnapshot?.data ?? INITIAL_SYSTEM_DATA;
  useSystemFavicon(
    systemData.systemSettings?.logoUrl,
    systemData.systemSettings?.name,
    systemData.systemSettings?.org
  );

  const showingSavedDisplay = snapshot === undefined && diskSnapshot !== null;
  const readState = showingSavedDisplay ? "stale" : resolvePublicReadState(snapshot !== undefined, isError || fetchStatus === "paused");
  const reports = useMemo(() => snapshot || diskSnapshot ? inspectPublicReports(systemData) : null, [snapshot, diskSnapshot, systemData]);

  useEffect(() => {
    if (readState !== "ready" || !reports) return;
    if (previousDataFingerprint.current && previousDataFingerprint.current !== reports.fingerprint) {
      showToast("🔔 มีข้อมูลสถานการณ์อัปเดตล่าสุดจากศูนย์ปฏิบัติการ");
    }
    previousDataFingerprint.current = reports.fingerprint;
  }, [readState, reports, showToast]);

  const selectedFlood =
    systemData.floodRoutes.find((r) => r.id === selectedFloodId) || systemData.floodRoutes[0];
  const selectedFloodMeta = useMemo(
    () => parseFloodDirectionMeta(selectedFlood?.direction_meta, selectedFlood),
    [selectedFlood]
  );

  // Parsing the advice text is regex heavy; do it once per advice text, not on every render.
  const selectedFloodKey = selectedFlood?.id;
  const selectedFloodAdvice = selectedFlood?.detour_advice || "";
  const directionalAdvice = useMemo(
    () => extractDirectionalAdvice(selectedFloodAdvice),
    [selectedFloodAdvice]
  );

  // Latest 3 updates of the selected flood, computed once per data/selection change.
  const selectedFloodRecentUpdates = useMemo(
    () =>
      selectedFloodKey
        ? systemData.timelineUpdates.filter((u) => u.flood_id_ref === selectedFloodKey).slice(0, 3)
        : [],
    [systemData.timelineUpdates, selectedFloodKey]
  );

  // Sibling segments under the same parent event or same control section
  const siblingSegments = useMemo(() => {
    if (!selectedFlood) return [];
    const eventId = selectedFloodMeta?.eventId;
    return (systemData.floodRoutes || []).filter(
      (r) =>
        r.is_active &&
        ((eventId && r.direction_meta?.eventId === eventId) ||
          (r.route_no === selectedFlood.route_no && r.section_name === selectedFlood.section_name))
    );
  }, [selectedFlood, selectedFloodMeta?.eventId, systemData.floodRoutes]);

  // Keep the unfiltered snapshot available for dossier history and detour links.
  const currentFloodReports = useMemo(
    () => (systemData.floodRoutes || []).filter(isCurrentFloodReport),
    [systemData.floodRoutes]
  );
  const floodRouteChips = useMemo(() => {
    const counts = new Map<string, number>();
    for (const flood of currentFloodReports) {
      if (!flood.route_no || /^(?:ปน)\.?/i.test(flood.route_no)) continue;
      const number = flood.route_no.replace(/^ทล\.?\s*/i, "").trim();
      if (number) counts.set(number, (counts.get(number) || 0) + 1);
    }
    const sorted = [...counts.keys()].sort((a, b) => a.localeCompare(b, "th", { numeric: true }));
    return [
      { id: "ALL", label: "ทุกสายทาง", count: currentFloodReports.length },
      ...sorted.map((id) => ({ id, label: `ทล.${id}`, count: counts.get(id) || 0 })),
    ];
  }, [currentFloodReports]);

  // Build detour chips only when requested, once per data snapshot.
  const getDetourRouteChips = useMemo(() => {
    let chips: typeof floodRouteChips | undefined;
    return () => {
      if (chips) return chips;
      const counts = new Map<string, { label: string; count: number }>();
      for (const detour of systemData.detourRoutes || []) {
        if (!detour.is_active) continue;
        const linked = getLinkedEventsForDetour(detour, systemData);
        const labels =
          linked.length > 0
            ? linked.map((event) => ({ id: event.routeNo, label: `ทล.${event.routeNo}` }))
            : [...`${detour.route_name || ""} ${detour.description || ""}`.matchAll(/(ปน\.(?:ถ\.)?\s*\d{1,5})/gi)].map(
                (match) => ({ id: match[1].replace(/\s+/g, ""), label: match[1].replace(/\s+/g, "") })
              );
        for (const item of labels) {
          const current = counts.get(item.id);
          counts.set(item.id, { label: item.label, count: (current?.count || 0) + 1 });
        }
      }
      const sorted = [...counts.entries()].sort(([a], [b]) => a.localeCompare(b, "th", { numeric: true }));
      chips = [
        { id: "ALL", label: "ทุกสายทาง", count: (systemData.detourRoutes || []).filter((route) => route.is_active).length },
        ...sorted.map(([id, item]) => ({ id, ...item })),
      ];
      return chips;
    };
  }, [systemData]);

  const routeChips = sidebarTab === "FLOOD" ? floodRouteChips : getDetourRouteChips();
  useEffect(() => {
    if (!routeChips.some((chip) => chip.id === selectedRouteFilter)) setSelectedRouteFilter("ALL");
  }, [routeChips, selectedRouteFilter, setSelectedRouteFilter]);

  // Shared flood, detour & highway filtering rules (Public active-only)
  const {
    filteredFloods,
    filteredDetours,
    highlightFloodIds,
    highlightDetourIds,
    highlightHighwayRouteNos,
    isFilterActive,
  } = useMemo(
    () =>
      computeGisFilterHighlights(systemData, {
        searchQuery,
        routeFilter: selectedRouteFilter,
        statusFilter: selectedStatusFilter,
        matchFloodPassability: (route) => isCurrentFloodReport(route) && (matchFloodPassability?.(route) ?? true),
        includeInactive: false,
        matchFloodKilometers: true,
      }),
    [systemData, searchQuery, selectedRouteFilter, selectedStatusFilter, matchFloodPassability]
  );

  const situationCounts = useMemo(() => {
    const counts: Record<StatusColor, number> = { red: 0, orange: 0, amber: 0, sky: 0, emerald: 0, slate: 0 };
    for (const route of filteredFloods) {
      counts[getTrafficPresentation(route.traffic_status as TrafficStatus, route.water_level_cm,
        route.direction_meta?.trafficStatusDetail).color] += 1;
    }
    return counts;
  }, [filteredFloods]);

  const activeFloodCount =
    situationCounts.red +
    situationCounts.orange +
    situationCounts.amber +
    situationCounts.sky +
    situationCounts.emerald +
    situationCounts.slate;

  const dossierStatus = getTrafficPresentation(
    (selectedFlood?.traffic_status ?? "PASSABLE") as TrafficStatus,
    selectedFlood?.water_level_cm ?? 0,
    selectedFlood?.direction_meta?.trafficStatusDetail
  );

  // On-demand load of full photo album (photos 1..4) without bloating initial page payload
  const loadFloodPhotosOnDemand = useCallback(
    (flood: FloodRoute) => {
      const id = flood.id;
      requestedFloodAlbumId.current = id;
      const cached = floodAlbumCache.current.get(id);
      if (cached && cached.status !== "failed") return;
      const save = (album: PublicFloodAlbum) => {
        const hasInlinePhotos = album.status === "photos" && album.photos.some(({ dataUrl }) => /^data:/i.test(dataUrl));
        let discard: string | null = null;
        if (hasInlinePhotos) {
          // Retain at most one legacy inline album; late results must not replace the active one.
          if (requestedFloodAlbumId.current !== id) discard = id;
          else {
            discard = inlineFloodAlbumId.current === id ? null : inlineFloodAlbumId.current;
            inlineFloodAlbumId.current = id;
          }
        }
        if (discard !== id) floodAlbumCache.current.set(id, album);
        if (discard !== null) floodAlbumCache.current.delete(discard);
        setFloodAlbums((prev) => {
          const next = { ...prev };
          if (discard !== id) next[id] = album;
          if (discard !== null) delete next[discard];
          return next;
        });
      };
      save({ status: "loading" });
      void (async () => {
        try {
          const client = createClient();
          const { data, error } = await client
            .from("doh_flood_routes")
            .select("direction_meta")
            .eq("id", flood.id)
            .maybeSingle();
          const raw = data?.direction_meta?.photos;
          if (error || (raw != null && !Array.isArray(raw))) {
            save({ status: "failed" });
          } else if (!raw?.length) {
            save({ status: "empty" });
          } else {
            const photos = readAlbumPhotos(raw);
            save(photos.length ? { status: "photos", photos } : { status: "failed" });
          }
        } catch {
          save({ status: "failed" });
        }
      })();
    },
    []
  );

  const detourCountByFloodId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const flood of systemData.floodRoutes || []) {
      if (!flood.is_active) continue;
      counts.set(flood.id, getLinkedDetoursForFlood(flood, systemData).length);
    }
    return counts;
  }, [systemData]);

  const activeRouteChip = routeChips.find((chip) => chip.id === selectedRouteFilter);

  const selectedFloodDetourEntries = useMemo(
    () => getLinkedDetoursForFlood(selectedFlood, systemData),
    [selectedFlood, systemData]
  );
  const selectedFloodDetours = useMemo(
    () => selectedFloodDetourEntries.map((entry) => entry.detour),
    [selectedFloodDetourEntries]
  );

  return {
    systemData,
    readState,
    dataUpdatedAt: snapshot !== undefined ? dataUpdatedAt : diskSnapshot?.fetchedAt ?? 0,
    showingSavedDisplay,
    latestReportMs: reports?.latestReportMs ?? null,
    refetch: retryPublicRead,
    floodAlbums,
    loadFloodPhotosOnDemand,
    selectedFlood,
    selectedFloodMeta,
    directionalAdvice,
    selectedFloodRecentUpdates,
    siblingSegments,
    routeChips,
    currentFloodReportCount: currentFloodReports.length,
    filteredFloods,
    filteredDetours,
    situationCounts,
    activeFloodCount,
    dossierStatus,
    detourCountByFloodId,
    highlightFloodIds,
    highlightDetourIds,
    isFilterActive,
    highlightHighwayRouteNos,
    activeRouteChip,
    selectedFloodDetourEntries,
    selectedFloodDetours,
  };
}
