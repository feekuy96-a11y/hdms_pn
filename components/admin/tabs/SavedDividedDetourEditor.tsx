"use client";

import { useRef, useState, type ComponentProps } from "react";
import { ActionButton } from "@/components/admin/ui";
import {
  encodeSplitDetourPhoto, invokeSplitDetour, SplitDetourApiError,
  type SplitDetourDirection, type SplitDetourDirectionInput, type SplitDetourRecord, type SplitDetourSavedDirection,
} from "@/lib/split-detour-api";
import { DividedDetourLocalEditor } from "./DividedDetourLocalEditor";
import type { DividedDetourDirectionDraft, DividedDetourDirectionPersistence } from "./divided-detour-direction-draft";

function savedDraft(value: SplitDetourSavedDirection | undefined): DividedDetourDirectionDraft | undefined {
  if (!value) return undefined;
  const { start, end, line, routeNote, guidance, roadSide } = value;
  return {
    start: start.coord, end: end.coord, line, routeNote, guidance, roadSide,
    endpoints: { start: { url: start.url, caption: start.caption }, end: { url: end.url, caption: end.caption } },
  };
}

async function directionInput(draft: DividedDetourDirectionDraft): Promise<SplitDetourDirectionInput> {
  const endpoint = async (side: "start" | "end") => {
    const media = draft.endpoints[side];
    return {
      coord: draft[side],
      caption: media?.caption?.trim() || undefined,
      ...(media?.file
        ? { newPhoto: await encodeSplitDetourPhoto(media.file) }
        : media?.url ? { keepPhoto: true as const } : {}),
    };
  };
  const [start, end] = await Promise.all([endpoint("start"), endpoint("end")]);
  return { start, end, line: draft.line, routeNote: draft.routeNote, guidance: draft.guidance, roadSide: draft.roadSide };
}

export function SavedDividedDetourEditor({ detourId, map }: {
  detourId: string;
  map: ComponentProps<typeof DividedDetourLocalEditor>["map"];
}) {
  const [record, setRecord] = useState<SplitDetourRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [refreshNeeded, setRefreshNeeded] = useState(false);
  const [editorVersion, setEditorVersion] = useState(0);
  const lock = useRef(false);

  async function open() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const data = await invokeSplitDetour({ action: "read", detourId });
      setRecord(data);
    } catch (failure) {
      setError(failure instanceof SplitDetourApiError ? failure.message : "เปิดฟอร์มแยกฝั่งไม่สำเร็จ");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function refreshRevision() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const latest = await invokeSplitDetour({ action: "read", detourId });
      setRecord(latest);
      setEditorVersion(n => n + 1);
      setRefreshNeeded(false);
    } catch (failure) {
      setError(failure instanceof SplitDetourApiError ? failure.message : "โหลดข้อมูลล่าสุดไม่สำเร็จ");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const saveDirection: DividedDetourDirectionPersistence["saveDirection"] = async (direction: SplitDetourDirection, draft: DividedDetourDirectionDraft) => {
    if (lock.current || !record || refreshNeeded) return { ok: false, message: "กรุณาโหลดข้อมูลล่าสุดก่อนบันทึก" };
    lock.current = true;
    setError("");
    try {
      const details = await directionInput(draft);
      const saved = await invokeSplitDetour({ action: "save", detourId, direction, expectedRevision: record.revision, details });
      setRecord(saved);
      return { ok: true };
    } catch (failure) {
      if (failure instanceof SplitDetourApiError && ([409, 502, 503].includes(failure.status))) {
        setRefreshNeeded(true);
      }
      return { ok: false, message: failure instanceof SplitDetourApiError ? failure.message : "บันทึกข้อมูลแยกฝั่งไม่สำเร็จ" };
    } finally {
      lock.current = false;
    }
  };

  return (
    <section className="space-y-3 rounded-xl border border-surface bg-surface-card p-3" aria-label="บันทึกจุดทางเลี่ยงแยกฝั่ง">
      <h3 className="font-bold">บันทึกจุด รูป และรายละเอียดแยกฝั่ง</h3>
      <p className="text-sm text-slate-400">บันทึกข้อมูล A → B และ B → A แยกกันสำหรับเจ้าหน้าที่ ไม่เผยแพร่หรือแทนที่เส้นเดิมบนหน้าประชาชน</p>
      {!record ? (
        <ActionButton type="button" variant="primary" onClick={open} disabled={busy}>
          {busy ? "กำลังเปิด…" : "เปิดฟอร์มแยกฝั่ง"}
        </ActionButton>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <ActionButton variant="secondary" disabled={busy} onClick={() => {
              if (lock.current) return;
              setRecord(null);
              setRefreshNeeded(false);
              setError("");
            }}>ปิดฟอร์มแยกฝั่ง</ActionButton>
            {refreshNeeded && <ActionButton variant="secondary" disabled={busy} onClick={refreshRevision}>ละทิ้งการแก้ที่ยังไม่บันทึกและโหลดล่าสุด</ActionButton>}
          </div>
          <DividedDetourLocalEditor key={editorVersion} map={map} persistence={{
            drafts: { ab: savedDraft(record.details.ab), ba: savedDraft(record.details.ba) },
            saveDirection,
          }} />
        </>
      )}
      {error && <p role="alert" className="text-sm text-red-500 dark:text-red-300">{error}</p>}
    </section>
  );
}
