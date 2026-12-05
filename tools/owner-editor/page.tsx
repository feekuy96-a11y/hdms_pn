"use client";

import { useCallback, useState, type ComponentProps } from "react";
import { ManagedOwnerSplitEditor } from "@/components/admin/tabs/ManagedOwnerSplitEditor";
import type { DraftRecord } from "@/lib/aggregate-detour-draft-api";

const emptyMap: ComponentProps<typeof ManagedOwnerSplitEditor>["map"] = {
  detourDirectionMode: "TWO_WAY",
  startLat: "", startLon: "", endLat: "", endLon: "",
  revStartLat: "", revStartLon: "", revEndLat: "", revEndLon: "",
  draftCoordinates: [], draftReverseCoordinates: [],
};

export default function OwnerEditorPage() {
  const [record, setRecord] = useState<DraftRecord | null>(null);
  const [name, setName] = useState("");
  const [editing, setEditing] = useState(false);
  const [saveGuard, setSaveGuard] = useState(false);
  const readRecord = useCallback((next: DraftRecord | null) => {
    setRecord(next);
    setName(next?.shared.name ?? "");
  }, []);
  return <main data-admin-theme="light" className="mx-auto max-w-4xl space-y-4 p-4">
    <h1 className="text-xl font-bold">HDMS ปัตตานี · ฟอร์มทางเลี่ยงส่วนตัว</h1>
    <ManagedOwnerSplitEditor selected referenceResolved
      shared={record ? { ...record.shared, name } : { name, mode: "TWO_WAY" }}
      record={record} onRecord={readRecord} onHydrate={readRecord} hasUnsavedStandardGeometry={false}
      map={emptyMap} editing={editing} onEditingChange={setEditing} onSaveGuard={setSaveGuard}
      platformSignOutPath="/signout-with-chatgpt"
      ownerFields={<label className="block">
        <span className="mb-1 block font-medium">ชื่อทางเลี่ยง</span>
        <input className="w-full rounded-md border border-surface bg-surface-card px-3 py-2"
          value={name} maxLength={160} disabled={saveGuard} onChange={event => setName(event.currentTarget.value)} />
      </label>} />
  </main>;
}
