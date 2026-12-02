"use client";
import { useRef, useState, type ComponentProps } from "react";
import { ActionButton } from "@/components/admin/ui";
import { prepareDraftWrite, privateDraftRequest, uncertainWrite, type PendingDraftWrite, type DraftPage, type DraftRecord, type DraftShared } from "@/lib/aggregate-detour-draft-api";
import { encodeSplitDetourPhoto, SplitDetourApiError, type SplitDetourSavedDirection } from "@/lib/split-detour-api";
import { DividedDetourLocalEditor } from "./DividedDetourLocalEditor";
import type { DividedDetourDirectionDraft, DividedDetourDirectionPersistence } from "./divided-detour-direction-draft";

// Independent opt-in: the older bridge remains usable without these keys.
const metadataFields = process.env.NEXT_PUBLIC_HDMS_SPLIT_DETOUR_METADATA === "1";
const toEditor = (saved?: SplitDetourSavedDirection): DividedDetourDirectionDraft | undefined => saved && ({
  start: saved.start.coord, end: saved.end.coord, line: saved.line,
  routeNote: saved.routeNote, guidance: saved.guidance, roadSide: saved.roadSide,
  durationMinutes: saved.durationMinutes, surfaceCondition: saved.surfaceCondition, googleMapsUrl: saved.googleMapsUrl,
  endpoints: { start: { url: saved.start.url, caption: saved.start.caption, photoCoord: saved.start.photoCoord, area: saved.start.area },
    end: { url: saved.end.url, caption: saved.end.caption, photoCoord: saved.end.photoCoord, area: saved.end.area } },
});

export function AggregateDividedDetourDraft({ shared, referenceResolved, createEnabled, record, onRecord, onHydrate, hasUnsavedStandardGeometry, map }: {
  shared: DraftShared; referenceResolved: boolean; createEnabled: boolean;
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

  async function run(work: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError("");
    try { await work(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "ดำเนินการกับร่างไม่สำเร็จ"); }
    finally { lock.current = false; setBusy(false); }
  }

  async function write(request: PendingDraftWrite) {
    try {
      const saved = await privateDraftRequest(request);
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
    if (lock.current || !record || refreshNeeded) return { ok: false, message: "กรุณาเปิดร่างล่าสุดก่อนบันทึก" };
    lock.current = true; setBusy(true);
    try {
      const endpoint = async (side: "start" | "end") => {
        const media = draft.endpoints[side];
        return { coord: draft[side], ...(metadataFields ? { photoCoord: media?.photoCoord ?? null, area: media?.area ?? null } : {}), caption: media?.caption?.trim() || undefined,
          ...(media?.file ? { newPhoto: await encodeSplitDetourPhoto(media.file) } : media?.url ? { keepPhoto: true as const } : {}) };
      };
      const [start, end] = await Promise.all([endpoint("start"), endpoint("end")]);
      await write(prepareDraftWrite({ action: "saveDraftDirection", detourId: record.detourId,
        expectedRevision: record.revision, direction, details: { start, end, line: draft.line,
          roadSide: draft.roadSide, routeNote: draft.routeNote, guidance: draft.guidance,
          ...(metadataFields ? { durationMinutes: draft.durationMinutes ?? null, surfaceCondition: draft.surfaceCondition ?? null,
            googleMapsUrl: draft.googleMapsUrl ?? null } : {}) } }, unresolved.current));
      return { ok: true };
    } catch (reason) {
      return { ok: false, message: reason instanceof Error ? reason.message : "บันทึกทิศทางไม่สำเร็จ" };
    } finally { lock.current = false; setBusy(false); }
  };

  const canOpenSaved = !hasUnsavedStandardGeometry && !shared.name.trim() && !shared.eventId;
  return <section aria-label="ร่างทางเลี่ยงแยกฝั่งสำหรับเจ้าหน้าที่" className="min-w-0 space-y-3 rounded-xl border border-surface bg-surface-card p-3">
    <h3 className="font-bold">ร่างทางเลี่ยงแยกฝั่ง</h3>
    <p className="text-sm text-slate-400">ชื่อและเหตุการณ์น้ำท่วมใช้ร่วมกัน เก็บแต่ละทิศได้แยกกัน ไม่เผยแพร่หน้าประชาชน</p>
    <div className="flex flex-wrap gap-2">
      {(createEnabled || record) && <ActionButton type="button" variant="primary" disabled={busy || refreshNeeded || pendingAction === "saveDraftDirection"} onClick={() => run(async () => {
        if (!shared.name.trim() || !referenceResolved) throw new Error("ต้องมีชื่อทางเลี่ยงและระบุเหตุการณ์น้ำท่วมที่ยืนยันได้ หากเลือกผูกเหตุการณ์");
        const normalized = { ...shared, name: shared.name.trim() };
        const mutation = prepareDraftWrite(record
          ? { action: "updateDraftShared", detourId: record.detourId, expectedRevision: record.revision, shared: normalized }
          : { action: "createDraft", shared: normalized }, unresolved.current);
        const saved = await write(mutation); onHydrate(saved);
      })}>{record ? "บันทึกข้อมูลร่วม" : "สร้างร่างทางเลี่ยงแยกฝั่ง"}</ActionButton>}
      {!record && <ActionButton type="button" variant="secondary" disabled={busy || Boolean(pendingAction) || !canOpenSaved} onClick={() =>
        run(async () => setPage(await privateDraftRequest({ action: "listDrafts", limit: 20 })))}>เปิดรายการร่างแยกฝั่ง</ActionButton>}
      {record && <ActionButton type="button" variant="secondary" disabled={busy || Boolean(pendingAction)} onClick={() => {
        onRecord(null); setPage(undefined); setError(""); setRefreshNeeded(false);
      }}>ปิดร่างนี้</ActionButton>}
      {record && refreshNeeded && <ActionButton type="button" variant="secondary" disabled={busy} onClick={() => run(async () => {
        const latest = await privateDraftRequest({ action: "readDraft", detourId: record.detourId });
        onRecord(latest); onHydrate(latest); setResetEditor(n => n + 1); setRefreshNeeded(false);
      })}>ละทิ้งการแก้ฝั่งที่ยังไม่บันทึกและเปิดล่าสุด</ActionButton>}
    </div>
    {!record && !canOpenSaved && <p className="text-xs">เปิดร่างเดิมได้เมื่อยังไม่มีข้อมูลที่ไม่ได้บันทึกในฟอร์มนี้</p>}
    {busy && <p role="status">กำลังเชื่อมต่อร่าง…</p>}
    {error && <p role="alert" className="text-sm text-red-500 dark:text-red-300">{error}</p>}
    {!record && page && <ul aria-label="รายการร่างแยกฝั่ง" className="space-y-2">
      {!page.items.length && <li>ยังไม่มีร่าง</li>}
      {page.items.map(item => <li key={item.detourId}><ActionButton type="button" variant="secondary" disabled={busy || !canOpenSaved || Boolean(pendingAction)}
        onClick={() => run(async () => { const saved = await privateDraftRequest({ action: "readDraft", detourId: item.detourId }); onRecord(saved); onHydrate(saved); })}>{item.shared.name}</ActionButton></li>)}
      {page.cursor && <li><ActionButton type="button" variant="secondary" disabled={busy} onClick={() => run(async () => {
        const next = await privateDraftRequest({ action: "listDrafts", cursor: page.cursor, limit: 20 }); setPage({ ...next, items: [...page.items, ...next.items] });
      })}>ดูร่างถัดไป</ActionButton></li>}
    </ul>}
    {record && <>
      <p role="status" className="text-sm">เปิดร่าง: {record.shared.name}</p>
      <DividedDetourLocalEditor key={record.detourId + ":" + resetEditor} map={{ ...map, detourDirectionMode: record.shared.mode }}
        persistence={{ metadataFields, drafts: { ab: toEditor(record.details.ab), ba: toEditor(record.details.ba) }, saveDirection }} />
    </>}
  </section>;
}
