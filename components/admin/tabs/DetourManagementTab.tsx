"use client";

import { SearchableSelect } from "@/components/ui/SearchableSelect";
import { compareFloodReferences, floodReferenceLabel } from "@/lib/flood-reference-options";
import type { AdminRegistryMapFilter } from "@/lib/admin-registry-map-filter";

import React from "react";
import { createPortal } from "react-dom";
import workspace from "../AdminWorkspace.module.css";
import { SmartRegistryFilter } from "../SmartRegistryFilter";
import { SystemDataPayload } from "@/db/default-data";
import {
  Signpost,
  Plus,
  FileText,
  Link2,
} from "lucide-react";
import { EventDetourLinkModal } from "@/components/admin/EventDetourLinkModal";
import { GisExportFormat } from "@/lib/gis-export";
import { useDetourManagement } from "./useDetourManagement";
import { DetourListSection } from "./DetourListCard";
import { DetourEditModal } from "./DetourEditModal";
import { DetourViewModal } from "./DetourViewModal";

interface DetourManagementTabProps {
  viewingId: string | null;
  viewingDirection?: "FORWARD" | "REVERSE";
  viewingSerial?: number;
  onViewingChange: (id: string | null) => void;
  detailHost: HTMLElement | null;
  docked: boolean;
  systemData: SystemDataPayload;
  onMapRouteIdsChange?: (filter: AdminRegistryMapFilter | null) => void;
  onDataRefresh: (data?: any) => Promise<any> | void;
  onToast: (msg: string) => void;
  showConfirmModal: (title: string, message: string, onConfirm: () => void) => void;
  showSuccessModal: (title: string, message: string) => void;
  showErrorModal?: (title: string, message: string) => void;
  onEditDetourOnMap: (detourId: string) => void;
  onAddDetour: () => void;
  onFocusCoordinates?: (coords: [number, number]) => void;
}

export function DetourManagementTab({
  viewingId, viewingDirection, viewingSerial, onViewingChange, detailHost, docked,
  systemData,
  onMapRouteIdsChange,
  onDataRefresh,
  onToast,
  showConfirmModal,
  showSuccessModal,
  showErrorModal,
  onEditDetourOnMap,
  onAddDetour,
  onFocusCoordinates,
}: DetourManagementTabProps) {
  const {
    detourFilter,
    setDetourFilter,
    floodFilter,
    setFloodFilter,
    searchQuery,
    setSearchQuery,
    smartChips, setSmartChips, smartIndices,
    viewingDetour,
    setViewingDetour,
    viewingDetourDir,
    setViewingDetourDir,
    editingDetour,
    setEditingDetour,
    editDetourName,
    setEditDetourName,
    editDetourRefId,
    setEditDetourRefId,
    editDetourDesc,
    setEditDetourDesc,
    editDetourAdviceView,
    setEditDetourAdviceView,
    editDetourGoogleMapsUrlFwd,
    setEditDetourGoogleMapsUrlFwd,
    editDetourGoogleMapsUrlRev,
    setEditDetourGoogleMapsUrlRev,
    editDetourDurationMinFwd,
    setEditDetourDurationMinFwd,
    editDetourDurationMinRev,
    setEditDetourDurationMinRev,
    editDetourStartPhotoUrl,
    setEditDetourStartPhotoUrl,
    editDetourStartPhotoCaption,
    setEditDetourStartPhotoCaption,
    editDetourEndPhotoUrl,
    setEditDetourEndPhotoUrl,
    editDetourEndPhotoCaption,
    setEditDetourEndPhotoCaption,
    editDetourRoadCondition,
    setEditDetourRoadCondition,
    editIsActive,
    setEditIsActive,
    isSubmitting,
    reorderingId,
    selectedDetourIds,
    setSelectedDetourIds,
    exportScope,
    setExportScope,
    linkModalState,
    setLinkModalState,
    viewingDialog,
    editingDialog,
    autoTableRef,
    tableLayoutMode,
    detourList,
    floodList,
    totalCount,
    activeCount,
    inactiveCount,
    linkedEventsByDetourId,
    filteredDetours,
    getReorderSiblings,
    handleMoveDetourOrder,
    handleToggleStatus,
    handleOpenEditModal,
    handleEditPointPhotoUpload,
    handleGenerateAdviceInModal,
    handleSaveModal,
    handleDeleteDetour,
    handleExport,
  } = useDetourManagement({
    viewingId, viewingDirection, viewingSerial, onViewingChange, docked,
    systemData,
    onDataRefresh,
    onToast,
    showConfirmModal,
    showSuccessModal,
    showErrorModal,
  });

  const searchField = React.useRef<HTMLInputElement>(null);
  const clearRegistryFilters = () => { setDetourFilter("ALL"); setFloodFilter("ALL"); setSearchQuery(""); setSmartChips([]); };
  const isMapRegistryNarrowed = detourFilter !== "ALL" || floodFilter !== "ALL" || searchQuery.trim() !== "" || smartChips.length > 0;
  React.useEffect(() => {
    if (!onMapRouteIdsChange) return;
    onMapRouteIdsChange({ matchedIds: new Set(filteredDetours.map((route) => route.id)), isNarrowed: isMapRegistryNarrowed });
    return () => onMapRouteIdsChange(null);
  }, [filteredDetours, isMapRegistryNarrowed, onMapRouteIdsChange]);


  const detail = (<DetourViewModal docked={docked}
        viewingDetour={viewingDetour}
        viewingDetourDir={viewingDetourDir}
        setViewingDetourDir={setViewingDetourDir}
        linkedEventsByDetourId={linkedEventsByDetourId}
        floodList={floodList}
        dialog={viewingDialog}
        onClose={() => setViewingDetour(null)}
        onManageLinks={(detourId) => setLinkModalState({ mode: "BY_DETOUR", detourId })}
        onEdit={handleOpenEditModal}
        onEditOnMap={onEditDetourOnMap}
        onDelete={handleDeleteDetour}
      />);

  return (
    <div>
      <section className={`${workspace.registry} space-y-3`} aria-label="งานจัดการเส้นทางเลี่ยง">
        <div className={`${workspace.registryHeading} flex flex-wrap items-start justify-between gap-3`}>
          <div>
            <h2 className="flex items-center gap-2 text-lg font-black text-white">
              <Signpost className="size-5 shrink-0 text-sky-300" aria-hidden="true" /> เส้นทางเลี่ยงทั้งหมด
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">ตรวจสถานะทางเลี่ยงและลำดับที่เชื่อมกับเหตุการณ์</p>
            <p className={`${workspace.registryFacts} mt-2 text-xs text-slate-400`}>
              <span>ทั้งหมด <strong>{totalCount}</strong> เส้น</span>
              <span>เปิดใช้งาน <strong className="text-emerald-300">{activeCount}</strong></span>
              <span>ปิดชั่วคราว <strong>{inactiveCount}</strong></span>
              <span>เชื่อมแล้ว <strong className="text-sky-300">{new Set(Array.from(linkedEventsByDetourId.values()).flatMap((evs) => evs.map((e) => e.eventId))).size}</strong> เหตุการณ์</span>
            </p>
          </div>
          <button type="button" onClick={onAddDetour}
            className={`${workspace.primary} flex min-h-11 items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold`}>
            <Plus className="size-4" aria-hidden="true" /> วาดทางเลี่ยงใหม่บนแผนที่
          </button>
        </div>

      {/* 2. Top Action Bar: Search, Filters & Buttons */}
      <div data-picker-frame className="space-y-2.5 bg-surface-panel p-3.5 rounded-2xl border border-surface">
        <div role="group" aria-label="ตัวกรองเส้นทางเลี่ยง" className="space-y-2">
          <div className={workspace.registryFilter}>
          <SmartRegistryFilter label="ค้นหาเส้นทางเลี่ยง" placeholder="ค้นหาเส้นทางเลี่ยง, ทล., ตอนควบคุม..." query={searchQuery}
            onQueryChange={setSearchQuery} chips={smartChips} onChipsChange={setSmartChips}
            indices={smartIndices} inputRef={searchField} />

            {/* Linked Flood Filter */}
            <SearchableSelect
              aria-label="กรองตามจุดน้ำท่วม"
              rootClassName="sm:flex-1 sm:basis-64"
              value={floodFilter}
              onChange={(e) => setFloodFilter(e.target.value)}
              className="min-h-10 bg-surface-card border border-surface text-slate-200 text-xs rounded-xl px-2.5 py-1.5 focus:outline-none focus:border-amber-400 font-heading tracking-normal"
            >
              <option value="ALL">จุดน้ำท่วมทั้งหมด</option>
              {[...floodList].sort(compareFloodReferences).map((f) => (
                <option key={f.id} value={f.id}>
                  {floodReferenceLabel(f).replace(/\s*[（(][^（）()]*[）)]/gu, "").replace(/\s{2,}/gu, " ").trim()}
                </option>
              ))}
            </SearchableSelect>
            {/* Status Filter */}
            <SearchableSelect
              aria-label="กรองตามสถานะทางเลี่ยง"
              rootClassName="sm:w-44"
              value={detourFilter}
              onChange={(e: any) => setDetourFilter(e.target.value)}
              className="min-h-10 bg-surface-card border border-surface text-slate-200 text-xs rounded-xl px-2.5 py-1.5 focus:outline-none focus:border-amber-400 font-heading tracking-normal"
            >
              <option value="ALL">สถานะทั้งหมด ({totalCount})</option>
              <option value="ACTIVE">เปิดใช้งาน ({activeCount})</option>
              <option value="INACTIVE">ปิดชั่วคราว ({inactiveCount})</option>
            </SearchableSelect>

          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-surface pt-2">
            <p role="status" aria-atomic="true" className="text-xs text-slate-300">
              พบ <strong className="text-white">{filteredDetours.length}</strong>
              {isMapRegistryNarrowed && <> จากทั้งหมด {totalCount}</>} เส้นทาง
            </p>
        {/* Primary Action Buttons */}
            <div className="flex flex-wrap items-center gap-2 max-w-full lg:ml-auto">
          <button
            type="button"
            onClick={() => setLinkModalState({ mode: "BY_DETOUR" })}
            className="min-h-10 bg-sky-500/15 hover:bg-sky-500 text-sky-300 hover:text-slate-950 border border-sky-500/50 font-heading font-bold tracking-normal text-xs px-3 py-1.5 rounded-xl flex items-center gap-1.5 transition cursor-pointer"
          >
            <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>จัดการความสัมพันธ์ (หลายจุด)</span>
          </button>
          <div className="flex items-center gap-1.5 rounded-xl border border-surface bg-surface-card px-2 text-xs text-slate-200">
            <FileText className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
            <SearchableSelect aria-label="ขอบเขตส่งออกทางเลี่ยง" value={exportScope} onChange={(e) => setExportScope(e.target.value as typeof exportScope)} className="min-h-10 max-w-28 bg-transparent font-heading outline-none">
              <option value="FILTERED">ตามตัวกรอง</option><option value="ALL">ทั้งหมด</option><option value="SELECTED">ที่เลือก</option>
            </SearchableSelect>
            <SearchableSelect aria-label="รูปแบบส่งออกทางเลี่ยง" defaultValue="" onChange={(e) => { if (e.target.value) void handleExport(e.target.value as GisExportFormat); e.target.value = ""; }} className="min-h-10 bg-transparent font-heading outline-none">
              <option value="" disabled>ส่งออก…</option>
              <option value="csv">CSV</option><option value="geojson">GeoJSON</option><option value="kml">KML</option><option value="kmz">KMZ</option><option value="shapefile">Shapefile ZIP</option>
            </SearchableSelect>
          </div>

        </div>
            <button
              type="button"
              disabled={!isMapRegistryNarrowed}
              onClick={() => {
                clearRegistryFilters();
                searchField.current?.focus();
              }}
              className="min-h-10 rounded-xl border border-surface bg-surface-card px-3 text-xs text-slate-300 transition enabled:cursor-pointer enabled:hover:bg-slate-800 enabled:hover:text-white disabled:opacity-50"
            >
              ล้างทั้งหมด
            </button>
          </div>
        </div>


      </div>

      {/* 3. Detour Routes Data Table */}
      <DetourListSection
        filteredDetours={filteredDetours}
        linkedEventsByDetourId={linkedEventsByDetourId}
        getReorderSiblings={getReorderSiblings}
        reorderingId={reorderingId}
        autoTableRef={autoTableRef}
        tableLayoutMode={tableLayoutMode}
        selectedDetourIds={selectedDetourIds}
        viewingId={viewingId}
        onToggleSelect={(detourId, checked) =>
          setSelectedDetourIds((prev) => {
            const next = new Set(prev);
            if (checked) next.add(detourId);
            else next.delete(detourId);
            return next;
          })
        }
        onToggleStatus={handleToggleStatus}
        onViewDetour={setViewingDetour}
        onMoveOrder={handleMoveDetourOrder}
        onFocusCoordinates={onFocusCoordinates}
        onOpenLinkModal={(detourId) => setLinkModalState({ mode: "BY_DETOUR", detourId })}
        onOpenEditModal={handleOpenEditModal}
        onDeleteDetour={handleDeleteDetour}
        onAddDetour={onAddDetour}
      />

      </section>
      {docked ? (detailHost && viewingDetour ? createPortal(<>{viewingId && !filteredDetours.some(route => route.id === viewingId) && <div role="status" className="mb-2 rounded-lg border border-amber-500/50 bg-surface-panel p-2 text-xs">รายการนี้อยู่นอกตัวกรองปัจจุบัน <button type="button" className="min-h-9 underline font-bold" onClick={clearRegistryFilters}>แสดงจากทุกตัวกรอง</button></div>}{detail}</>, detailHost) : null) : detail}

      {/* 4. Modal: Quick Detour Editor */}
      <DetourEditModal
        editingDetour={editingDetour}
        floodList={floodList}
        dialog={editingDialog}
        editDetourName={editDetourName}
        setEditDetourName={setEditDetourName}
        editDetourRefId={editDetourRefId}
        setEditDetourRefId={setEditDetourRefId}
        editDetourDesc={editDetourDesc}
        setEditDetourDesc={setEditDetourDesc}
        editDetourAdviceView={editDetourAdviceView}
        setEditDetourAdviceView={setEditDetourAdviceView}
        editDetourGoogleMapsUrlFwd={editDetourGoogleMapsUrlFwd}
        setEditDetourGoogleMapsUrlFwd={setEditDetourGoogleMapsUrlFwd}
        editDetourGoogleMapsUrlRev={editDetourGoogleMapsUrlRev}
        setEditDetourGoogleMapsUrlRev={setEditDetourGoogleMapsUrlRev}
        editDetourDurationMinFwd={editDetourDurationMinFwd}
        setEditDetourDurationMinFwd={setEditDetourDurationMinFwd}
        editDetourDurationMinRev={editDetourDurationMinRev}
        setEditDetourDurationMinRev={setEditDetourDurationMinRev}
        editDetourStartPhotoUrl={editDetourStartPhotoUrl}
        setEditDetourStartPhotoUrl={setEditDetourStartPhotoUrl}
        editDetourStartPhotoCaption={editDetourStartPhotoCaption}
        setEditDetourStartPhotoCaption={setEditDetourStartPhotoCaption}
        editDetourEndPhotoUrl={editDetourEndPhotoUrl}
        setEditDetourEndPhotoUrl={setEditDetourEndPhotoUrl}
        editDetourEndPhotoCaption={editDetourEndPhotoCaption}
        setEditDetourEndPhotoCaption={setEditDetourEndPhotoCaption}
        editDetourRoadCondition={editDetourRoadCondition}
        setEditDetourRoadCondition={setEditDetourRoadCondition}
        editIsActive={editIsActive}
        setEditIsActive={setEditIsActive}
        isSubmitting={isSubmitting}
        onClose={() => setEditingDetour(null)}
        onGenerateAdvice={handleGenerateAdviceInModal}
        onPointPhotoUpload={handleEditPointPhotoUpload}
        onEditOnMap={onEditDetourOnMap}
        onSave={handleSaveModal}
      />

      <EventDetourLinkModal
        isOpen={Boolean(linkModalState)}
        initialMode={linkModalState?.mode || "BY_DETOUR"}
        initialEventId={linkModalState?.eventId}
        initialDetourId={linkModalState?.detourId}
        systemData={systemData}
        onDataRefresh={onDataRefresh}
        onClose={() => setLinkModalState(null)}
        onToast={onToast}
      />
    </div>
  );
}
