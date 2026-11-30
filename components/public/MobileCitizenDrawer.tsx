"use client";

import { SearchableSelect } from "@/components/ui/SearchableSelect";

import React, { useEffect, useRef } from "react";
import { useMotionPresence } from "@/components/ui/use-motion-presence";
import { Waves, Map, Maximize2, Minimize2, Phone, Route, Search, X } from "lucide-react";
import type { DetourRoute, FloodRoute } from "@/db/default-data";
import type { StatusColor } from "@/lib/traffic-presentation";
import { SituationSummary } from "@/components/public/SituationSummary";
import { PUBLIC_READ_MESSAGES, type PublicReadState } from "./public-read-state";
import glass from "./CitizenMobileGlass.module.css";
import { PublicListFilterSummary } from "./PublicListFilterSummary";
import { FloodReportGroups } from "@/components/public/FloodReportGroups";
import { PUBLIC_ROAD_SEARCH_PLACEHOLDER, PublicListEmptyState } from "./PublicListEmptyState";

export interface MobileCitizenDrawerProps {
  mapSearchTriggerRef: React.RefObject<HTMLButtonElement | null>;
  mobileSearchRequested: React.RefObject<boolean>;
  openContacts: (event: React.MouseEvent<HTMLButtonElement>) => void;
  openFloodContacts: (flood: FloodRoute, event: React.MouseEvent<HTMLButtonElement>) => void;
  isMobileDrawerOpen: boolean;
  setIsMobileDrawerOpen: (open: boolean) => void;
  showDossier: boolean;
  isContactOpen: boolean;
  viewingDetourModal: DetourRoute | null;
  situationCounts: Record<StatusColor, number>;
  selectedStatusFilter: StatusColor | "ALL";
  mapStatusFilterLabel?: string;
  setSelectedStatusFilter: (filter: StatusColor | "ALL") => void;
  handleStatusFilter: (color: StatusColor) => void;
  mobileDrawerStage: "peek" | "list" | "full";
  setMobileDrawerStage: React.Dispatch<React.SetStateAction<"peek" | "list" | "full">>;
  sidebarTab: "FLOOD" | "DETOUR";
  setSidebarTab: (tab: "FLOOD" | "DETOUR") => void;
  filteredFloods: FloodRoute[];
  filteredDetours: DetourRoute[];
  totalFloodCount: number;
  totalDetourCount: number;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  selectedRouteFilter: string;
  setSelectedRouteFilter: (f: string) => void;
  routeChips: Array<{ id: string; label: string }>;
  selectedFloodId: string | null;
  detourCountByFloodId: Map<string, number>;
  handleSelectFlood: (flood: FloodRoute, openDossier: boolean) => void;
  handleOpenFloodDetourSection: (flood: FloodRoute) => void;
  detourList: React.ReactNode;
  readState: PublicReadState;
  fetchedAtLabel: string | null;
  latestReportLabel: string | null;
  hasCounts: boolean;
  refetch: () => Promise<unknown> | void;
}

export function MobileCitizenDrawer({
  mapSearchTriggerRef,
  mobileSearchRequested,
  openContacts,
  openFloodContacts,
  isMobileDrawerOpen,
  setIsMobileDrawerOpen,
  showDossier,
  isContactOpen,
  viewingDetourModal,
  situationCounts,
  selectedStatusFilter,
  mapStatusFilterLabel,
  setSelectedStatusFilter,
  handleStatusFilter,
  mobileDrawerStage,
  setMobileDrawerStage,
  sidebarTab,
  setSidebarTab,
  filteredFloods,
  filteredDetours,
  totalFloodCount,
  totalDetourCount,
  searchQuery,
  setSearchQuery,
  selectedRouteFilter,
  setSelectedRouteFilter,
  routeChips,
  selectedFloodId,
  detourCountByFloodId,
  handleSelectFlood,
  handleOpenFloodDetourSection,
  detourList,
  readState,
  fetchedAtLabel,
  latestReportLabel,
  hasCounts,
  refetch,
}: MobileCitizenDrawerProps) {
  const drawerRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const floodNavRef = useRef<HTMLButtonElement>(null);
  const detourNavRef = useRef<HTMLButtonElement>(null);
  const restoreFrame = useRef<number | null>(null);
  const cancelRestore = () => {
    if (restoreFrame.current !== null) window.cancelAnimationFrame(restoreFrame.current);
    restoreFrame.current = null;
  };
  useEffect(() => () => {
    if (restoreFrame.current !== null) window.cancelAnimationFrame(restoreFrame.current);
  }, []);
  const navSource = useRef<"FLOOD" | "DETOUR" | "SEARCH" | null>(null);
  const openSection = (section: "FLOOD" | "DETOUR") => {
    cancelRestore();
    navSource.current = section;
    setSidebarTab(section);
    setMobileDrawerStage((stage) => stage === "peek" ? "list" : stage);
    setIsMobileDrawerOpen(true);
  };
  const drawerOpen = isMobileDrawerOpen && !showDossier && !viewingDetourModal;
  const drawerPresent = useMotionPresence(drawerOpen, 145);
  useEffect(() => {
    if (!drawerOpen) return;
    const frame = window.requestAnimationFrame(() => {
      const dialog = drawerRef.current;
      if (mobileSearchRequested.current && searchRef.current) {
        mobileSearchRequested.current = false;
        navSource.current = "SEARCH";
        searchRef.current.focus();
      } else if (dialog && !dialog.contains(document.activeElement)) {
        dialog.querySelector<HTMLButtonElement>("[data-hdms-popup-close]")?.focus({ preventScroll: true });
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [drawerOpen, mobileSearchRequested]);

  const closeDrawer = () => {
    cancelRestore();
    const fromSearch = navSource.current === "SEARCH" || mobileSearchRequested.current;
    const buttonRef = fromSearch ? mapSearchTriggerRef : (navSource.current ?? sidebarTab) === "FLOOD" ? floodNavRef : detourNavRef;
    mobileSearchRequested.current = false;
    navSource.current = null;
    setIsMobileDrawerOpen(false);
    const previousDialog = drawerRef.current;
    restoreFrame.current = window.requestAnimationFrame(() => {
      restoreFrame.current = null;
      const button = buttonRef.current;
      if (!button?.getClientRects().length || button.closest("[inert]")) return;
      const { activeElement, body, documentElement } = button.ownerDocument;
      // A new direct interaction, modal or browser focus must win over this delayed restoration.
      if (activeElement && activeElement !== body && activeElement !== documentElement && !previousDialog?.contains(activeElement)) return;
      if (button.ownerDocument.querySelector("dialog[open]")) return;
      button.focus({ preventScroll: true });
    });
  };
  const showNavigation = !showDossier && !isContactOpen && !viewingDetourModal && !isMobileDrawerOpen;
  const navAction = "flex min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-lg px-0.5 text-center text-[0.75rem] leading-tight font-heading font-semibold text-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400 touch-manipulation";
  return (
    <>
      {showNavigation && (
        <nav aria-label="เมนูประชาชน" className={`citizen-nav ${glass.nav} fixed inset-x-0 bottom-0 z-[460] grid min-h-14 grid-cols-4 items-center gap-1 border-t border-surface px-1 pt-0.5 pb-[max(0.125rem,env(safe-area-inset-bottom))] lg:hidden`}>
          <button type="button" aria-current="page" className={navAction + " bg-surface-card text-sky-200"} onClick={() => setIsMobileDrawerOpen(false)}>
            <Map className="size-[1.125rem]" aria-hidden="true" />แผนที่
          </button>
          <button type="button" className={navAction} ref={floodNavRef} onClick={() => openSection("FLOOD")}>
            <Waves className="size-[1.125rem]" aria-hidden="true" /><span><span className="whitespace-nowrap">เหตุการณ์</span><wbr /><span className="whitespace-nowrap">น้ำท่วม</span></span>
          </button>
          <button type="button" className={navAction} ref={detourNavRef} onClick={() => openSection("DETOUR")}>
            <Route className="size-[1.125rem]" aria-hidden="true" />ทางเลี่ยง
          </button>
          <button type="button" data-citizen-contact onClick={openContacts} className={navAction}>
            <Phone className="size-[1.125rem]" aria-hidden="true" />ติดต่อ
          </button>
        </nav>
      )}
      {/* Mobile citizen list: one sheet, three heights; never stack it behind detour details. */}
      {drawerPresent && !showDossier && !viewingDetourModal && (!isContactOpen || drawerOpen) && (
        <div
          data-hdms-drawer-open={drawerOpen}
          inert={!drawerOpen}
          aria-hidden={drawerOpen ? undefined : true}
          className="lg:hidden fixed inset-0 z-[650] flex flex-col justify-end bg-slate-950/65"
          onClick={closeDrawer}
        >
          <div
            ref={drawerRef}
            role="dialog"
            data-hdms-popup="panel"
            aria-modal="true"
            aria-label="รายการสายทางและจุดเฝ้าระวัง"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              event.stopPropagation();
              closeDrawer();
            }}
            className={`citizen-drawer flex w-full flex-col overflow-y-auto overscroll-contain rounded-t-3xl border-t border-amber-500/60 bg-surface-panel text-slate-100 shadow-2xl transition-[height] duration-200 motion-reduce:transition-none ${mobileDrawerStage === "full" ? "h-[95dvh]" : mobileDrawerStage === "peek" ? "h-[14.6875rem]" : "h-[78dvh]"
              }`}
          >
            <div className={`${glass.sheetHeading} shrink-0 border-b border-surface bg-surface-panel px-3 pb-3 pt-2`}>
              <button
                type="button"
                onClick={() => setMobileDrawerStage((stage) => stage === "peek" ? "list" : stage === "list" ? "full" : "peek")}
                aria-label="สลับความสูงหน้าต่างรายการ"
                className="mx-auto mb-1.5 flex h-5 w-16 items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400 cursor-pointer"
              >
                <span className="h-1.5 w-10 rounded-full bg-slate-600" aria-hidden="true" />
              </button>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 py-0.5">
                  <h2 className="font-heading text-lg font-bold leading-snug tracking-normal text-white break-words [overflow-wrap:anywhere]">{sidebarTab === "FLOOD" ? "เหตุการณ์น้ำท่วม" : "ทางเลี่ยง"}</h2>
                  <p className="mt-0.5 text-xs text-slate-300">{sidebarTab === "FLOOD" ? "ค้นหาตามสายทาง พื้นที่ หรือสถานะ" : "ดูเส้นทางที่แนะนำและทิศที่ยืนยันแล้ว"}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setMobileDrawerStage((stage) => stage === "peek" ? "list" : stage === "list" ? "full" : "peek")}
                    aria-label={mobileDrawerStage === "peek" ? "แสดงรายการ" : mobileDrawerStage === "list" ? "ขยายรายการเต็มจอ" : "ย่อรายการ"}
                    className="grid h-11 w-11 place-items-center rounded-xl text-slate-300 hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400"
                  >
                    {mobileDrawerStage === "full" ? <Minimize2 className="h-5 w-5" /> : <Maximize2 className="h-5 w-5" />}
                  </button>
                  <button
                    type="button"
                    onClick={closeDrawer}
                    aria-label="ปิดรายการสายทาง" data-hdms-popup-close
                    className="grid h-11 w-11 place-items-center rounded-xl bg-slate-800 text-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>
              </div>
              <div role="group" aria-label="ตัวกรองรายการหน้าประชาชน">
                {mobileDrawerStage !== "peek" && (
                  <div className="relative mt-2">
                    <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="search"
                      ref={searchRef}
                      value={searchQuery}
                      onChange={(event) => setSearchQuery(event.target.value)}
                      placeholder={PUBLIC_ROAD_SEARCH_PLACEHOLDER}
                      aria-label="ค้นหาหมายเลขทางหลวงหรือพื้นที่"
                      className="min-h-11 w-full rounded-xl border border-surface bg-slate-900 pl-10 pr-3 text-sm text-white placeholder-slate-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400"
                    />
                  </div>
                )}
                {hasCounts && mobileDrawerStage !== "peek" && (
                  <section className="mt-2 space-y-1.5" aria-labelledby="citizen-mobile-passability">
                    <h3 id="citizen-mobile-passability" className="text-xs font-semibold text-slate-300">สถานะการผ่านทางจากรายงานน้ำท่วม</h3>
                    <SituationSummary counts={situationCounts} activeFilter={selectedStatusFilter} onFilter={handleStatusFilter} />
                  </section>
                )}
                {(selectedStatusFilter !== "ALL" || mapStatusFilterLabel) && (
                  <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-amber-400/40 bg-amber-950/35 px-2.5 py-1.5 text-xs">
                    <span className="text-amber-100">{mapStatusFilterLabel ? "กำลังกรอง: " + mapStatusFilterLabel : "กำลังกรองตามสถานะที่เลือก"}</span>
                    <button
                      type="button"
                      onClick={() => setSelectedStatusFilter("ALL")}
                      className="min-h-8 rounded-md px-2 font-semibold text-amber-300 underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
                    >
                      แสดงทุกสถานะ
                    </button>
                  </div>
                )}
                <div className="citizen-section-tabs mt-3 grid grid-cols-2 gap-1 rounded-xl border border-surface bg-slate-900/90 p-1 text-xs font-heading font-bold" role="group" aria-label="ประเภทข้อมูล">
                  {([
                    { id: "FLOOD", label: "น้ำท่วม", count: filteredFloods.length, Icon: Waves },
                    { id: "DETOUR", label: "ทางเลี่ยง", count: filteredDetours.length, Icon: Route },
                  ] as const).map(({ id, label, count, Icon }) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={sidebarTab === id}
                      onClick={() => { setSidebarTab(id); setMobileDrawerStage((stage) => stage === "peek" ? "list" : stage); }}
                      className={`min-h-11 rounded-lg px-1 py-1.5 transition flex items-center justify-center gap-1.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white ${sidebarTab === id ? "bg-amber-500 text-slate-950" : "text-slate-300 hover:bg-slate-800"}`}
                    >
                      <Icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                      <span>{label}{hasCounts && <> <span className="tabular-nums">({count})</span></>}</span>
                    </button>
                  ))}
                </div>
                {mobileDrawerStage !== "peek" && (
                  <div className="mt-3 space-y-2">
                    <div className="flex items-center gap-2">
                      <label htmlFor="citizen-highway-filter" className="shrink-0 text-xs font-semibold text-slate-300">สายทาง</label>
                      <SearchableSelect searchLabel="สายทาง" rootClassName="flex-1"
                        id="citizen-highway-filter"
                        value={selectedRouteFilter}
                        onChange={(event) => setSelectedRouteFilter(event.target.value)}
                        className="min-h-11 rounded-lg border border-surface bg-slate-900 px-3 text-sm text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400"
                      >
                        {routeChips.map((chip) => <option key={chip.id} value={chip.id}>{chip.label}</option>)}
                      </SearchableSelect>
                    </div>
                    <PublicListFilterSummary tab={sidebarTab} count={hasCounts ? (sidebarTab === "FLOOD" ? filteredFloods.length : filteredDetours.length) : null}
                      hasFilters={Boolean(searchQuery) || selectedRouteFilter !== "ALL" || selectedStatusFilter !== "ALL" || Boolean(mapStatusFilterLabel)}
                      onClear={() => { setSearchQuery(""); setSelectedRouteFilter("ALL"); setSelectedStatusFilter("ALL"); }} />
                  </div>
                )}
              </div>
            </div>
            {mobileDrawerStage !== "peek" && (
              <div className="space-y-2.5 px-3 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
                {readState !== "ready" && <p className="text-xs text-slate-300" role="status">{PUBLIC_READ_MESSAGES[readState]}</p>}
                {fetchedAtLabel && <p className="text-xs text-slate-300">
                  ดึงข้อมูลสำเร็จล่าสุด {fetchedAtLabel} น. (เวลาโหลดเว็บ)
                  {latestReportLabel && <><br />เวลาอัปเดตรายงานล่าสุดจากทุกจุด {latestReportLabel} น.</>}
                </p>}
                {sidebarTab === "FLOOD" && (
                  <section aria-label="รายการน้ำท่วม" className="space-y-2">
                    <FloodReportGroups
                      floods={filteredFloods}
                      selectedFloodId={selectedFloodId}
                      detourCountByFloodId={detourCountByFloodId}
                      onSelect={(item) => handleSelectFlood(item, false)}
                      onOpenDetours={handleOpenFloodDetourSection}
                      onContact={openFloodContacts}
                    />
                  </section>
                )}
                {sidebarTab === "DETOUR" && hasCounts && detourList}
                {readState === "ready" && ((sidebarTab === "FLOOD" && filteredFloods.length === 0) || (sidebarTab === "DETOUR" && filteredDetours.length === 0)) && (
                  <PublicListEmptyState tab={sidebarTab} hasFloodReports={totalFloodCount > 0}
                    hasDetours={totalDetourCount > 0} hasSearch={Boolean(searchQuery.trim())}
                    onClearSearch={() => { setSearchQuery(""); searchRef.current?.focus(); }} />
                )}
                {(readState === "stale" || readState === "unavailable") && <button type="button" onClick={() => void refetch()} className="min-h-11 w-full rounded-lg border border-amber-500/50 p-2 text-sm text-amber-300">โหลดข้อมูลล่าสุดไม่สำเร็จ · ลองใหม่</button>}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
