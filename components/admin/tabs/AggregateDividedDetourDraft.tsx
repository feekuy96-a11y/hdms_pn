"use client";
import { useEffect, useRef, useState, type ComponentProps } from "react";
import { ActionButton } from "@/components/admin/ui";
import { prepareDraftWrite, privateDraftRequest, uncertainWrite, type PendingDraftWrite, type DraftPage, type DraftRecord, type DraftShared, type DraftRequester } from "@/lib/aggregate-detour-draft-api";
import { encodeSplitDetourPhoto, SplitDetourApiError, type SplitDetourSavedDirection } from "@/lib/split-detour-api";
import { DividedDetourLocalEditor, type SplitRouteServices } from "./DividedDetourLocalEditor";
import type { DividedDetourDirectionDraft, DividedDetourDirectionPersistence } from "./divided-detour-direction-draft";

// Independent opt-in: the older bridge remains usable without these keys.
const loopbackMetadataFields = process.env.NEXT_PUBLIC_HDMS_SPLIT_DETOUR_METADATA === "1";
const toEditor = (saved?: SplitDetourSavedDirection): DividedDetourDirectionDraft | undefined => saved && ({
  start: saved.start.coord, end: saved.end.coord, line: saved.line,
  routeNote: saved.routeNote, guidance: saved.guidance, roadSide: saved.roadSide,
  durationMinutes: saved.durationMinutes, surfaceCondition: saved.surfaceCondition, googleMapsUrl: saved.googleMapsUrl,
  endpoints: { start: { url: saved.start.url, caption: saved.start.caption, photoCoord: saved.start.photoCoord, area: saved.start.area },
    end: { url: saved.end.url, caption: saved.end.caption, photoCoord: saved.end.photoCoord, area: saved.end.area } },
});

export function AggregateDividedDetourDraft({ shared, referenceResolved, selected, record, onRecord, onHydrate, hasUnsavedStandardGeometry, map, editing, onEditingChange, onSaveGuard, requestDraft = privateDraftRequest, routeServices, metadataFields = loopbackMetadataFields, sideRevisions = false }: {
  shared: DraftShared; referenceResolved: boolean; selected: boolean; requestDraft?: DraftRequester;
  routeServices?: SplitRouteServices | null;
  /** The qualified host can explicitly choose the receiver with the side metadata contract. */
  metadataFields?: boolean;
  sideRevisions?: boolean;
  editing: boolean; onEditingChange: (editing: boolean) => void; onSaveGuard: (guard: boolean) => void;
  hasUnsavedStandardGeometry: boolean;
  record: DraftRecord | null; onRecord: (next: DraftRecord | null) => void;
  onHydrate: (record: DraftRecord) => void;
  map: ComponentProps<typeof DividedDetourLocalEditor>["map"];
}) {
  const lock = useRef(false);
  const unresolved = useRef<PendingDraftWrite | undefined>(undefined);
  const [page, setPage] = useState<DraftPage>();
  const [pendingAction, setPendingAction] = useState<PendingDraftWrite["action"]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [refreshNeeded, setRefreshNeeded] = useState(false);
  const [resetEditor, setResetEditor] = useState(0);
  const saveGuard = busy || Boolean(pendingAction);
  useEffect(() => {
    onSaveGuard(saveGuard);
    return () => onSaveGuard(false);
  }, [onSaveGuard, saveGuard]);

  const validatedShared = () => {
    if (!shared.name.trim() || !referenceResolved) throw new Error("ต้องมีชื่อทางเลี่ยงและระบุเหตุการณ์น้ำท่วมที่ยืนยันได้ หากเลือกผูกเหตุการณ์");
    return { ...shared, name: shared.name.trim() };
  };

  async function run(work: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError("");
    try { await work(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "ดำเนินการกับรายการไม่สำเร็จ"); }
    finally { lock.current = false; setBusy(false); }
  }

  async function write(request: PendingDraftWrite) {
    try {
      const saved = await requestDraft(request);
      unresolved.current = undefined; setPendingAction(undefined); onRecord(saved);
      return saved;
    } catch (reason) {
      unresolved.current = uncertainWrite(reason) ? request : undefined;
      setPendingAction(unresolved.current?.action);
      if (reason instanceof SplitDetourApiError && reason.status === 409 && request.action !== "createDraft") setRefreshNeeded(true);
      throw reason;
    }
  }

  const saveDirection: DividedDetourDirectionPersistence["saveDirection"] = async (direction, draft) => {
    if (lock.current || !selected || refreshNeeded) return { ok: false, message: "กรุณาเปิดรายการล่าสุดก่อนบันทึก" };
    lock.current = true; setBusy(true);
    try {
      const endpoint = async (side: "start" | "end") => {
        const media = draft.endpoints[side];
        return { coord: draft[side], ...(metadataFields ? { photoCoord: media?.photoCoord ?? null, area: media?.area ?? null } : {}), caption: media?.caption?.trim() || undefined,
          ...(media?.file ? { newPhoto: await encodeSplitDetourPhoto(media.file) } : media?.url ? { keepPhoto: true as const } : {}) };
      };
      const sharedToCreate = record ? undefined : validatedShared();
      const [start, end] = await Promise.all([endpoint("start"), endpoint("end")]);
      const target = record ?? await write(prepareDraftWrite({ action: "createDraft", shared: sharedToCreate! }, unresolved.current));
      if (sideRevisions && !target.directionRevisions)
        throw new SplitDetourApiError(502, "ไม่ได้รับรุ่นข้อมูลแยกฝั่งที่รองรับ");
      const revision = sideRevisions
        ? { expectedDirectionRevision: target.directionRevisions![direction] }
        : { expectedRevision: target.revision };
      await write(prepareDraftWrite({ action: "saveDraftDirection", detourId: target.detourId,
        ...revision, direction, details: { start, end, line: draft.line,
          roadSide: draft.roadSide, routeNote: draft.routeNote, guidance: draft.guidance,
          ...(metadataFields ? { durationMinutes: draft.durationMinutes ?? null, surfaceCondition: draft.surfaceCondition ?? null,
            googleMapsUrl: draft.googleMapsUrl ?? null } : {}) } }, unresolved.current));
      return { ok: true };
    } catch (reason) {
      return { ok: false, message: reason instanceof Error ? reason.message : "บันทึกทิศทางไม่สำเร็จ" };
    } finally { lock.current = false; setBusy(false); }
  };

  const canOpenSaved = !hasUnsavedStandardGeometry && !shared.name.trim() && !shared.eventId;
  return <section aria-label="ทางเลี่ยงแยกฝั่งสำหรับเจ้าหน้าที่" className="min-w-0 space-y-3 rounded-xl border border-surface bg-surface-card p-3">
    <h3 className="font-bold">ทางเลี่ยงแยกฝั่ง</h3>
    <p className="text-sm text-slate-400">ชื่อและเหตุการณ์น้ำท่วมใช้ร่วมกัน เก็บแต่ละทิศได้แยกกัน ไม่เผยแพร่หน้าประชาชน</p>
    <div className="flex flex-wrap gap-2">
      {record && <ActionButton type="button" variant="primary" disabled={busy || editing || refreshNeeded || pendingAction === "saveDraftDirection"} onClick={() => run(async () => {
        const mutation = prepareDraftWrite({ action: "updateDraftShared", detourId: record.detourId,
          expectedRevision: record.revision, shared: validatedShared() }, unresolved.current);
        const saved = await write(mutation); onHydrate(saved);
      })}>บันทึกข้อมูลร่วม</ActionButton>}
      {!record && <ActionButton type="button" variant="secondary" disabled={busy || editing || Boolean(pendingAction) || !canOpenSaved} onClick={() =>
        run(async () => setPage(await requestDraft({ action: "listDrafts", limit: 20 })))}>เปิดรายการที่บันทึก</ActionButton>}
      {record && <ActionButton type="button" variant="secondary" disabled={busy || editing || Boolean(pendingAction)} onClick={() => {
        onRecord(null); setResetEditor(n => n+1); setPage(undefined); setError(""); setRefreshNeeded(false);
      }}>ปิดรายการนี้</ActionButton>}
      {record && refreshNeeded && <ActionButton type="button" variant="secondary" disabled={busy} onClick={() => run(async () => {
        const latest = await requestDraft({ action: "readDraft", detourId: record.detourId });
        onRecord(latest); onHydrate(latest); setResetEditor(n => n + 1); setRefreshNeeded(false);
      })}>ละทิ้งการแก้ฝั่งที่ยังไม่บันทึกและเปิดล่าสุด</ActionButton>}
    </div>
    {!record && !canOpenSaved && <p className="text-xs">บันทึกข้อมูลในฟอร์มนี้ก่อนเปิดรายการเดิม</p>}
    {busy && <p role="status">กำลังประมวลผล…</p>}
    {error && <p role="alert" className="text-sm text-red-500 dark:text-red-300">{error}</p>}
    {!record && page && <ul aria-label="รายการที่บันทึก" className="space-y-2">
      {!page.items.length && <li>ยังไม่มีรายการที่บันทึก</li>}
      {page.items.map(item => <li key={item.detourId}><ActionButton type="button" variant="secondary" disabled={busy || editing || !canOpenSaved || Boolean(pendingAction)}
        onClick={() => run(async () => { const saved = await requestDraft({ action: "readDraft", detourId: item.detourId }); onRecord(saved); onHydrate(saved); setResetEditor(n => n+1); })}>{item.shared.name}</ActionButton></li>)}
      {page.cursor && <li><ActionButton type="button" variant="secondary" disabled={busy} onClick={() => run(async () => {
        const next = await requestDraft({ action: "listDrafts", cursor: page.cursor, limit: 20 }); setPage({ ...next, items: [...page.items, ...next.items] });
      })}>ดูรายการถัดไป</ActionButton></li>}
    </ul>}
    {record && <p role="status" className="text-sm">รายการที่เปิด: {record.shared.name}</p>}
    {selected && <DividedDetourLocalEditor key={resetEditor} map={{ ...map, detourDirectionMode: record?.shared.mode ?? shared.mode }}
      onEditingChange={onEditingChange} routeServices={routeServices}
      persistence={{ metadataFields, drafts: { ab: toEditor(record?.details.ab), ba: toEditor(record?.details.ba) }, saveDirection }} />}
  </section>;
}
