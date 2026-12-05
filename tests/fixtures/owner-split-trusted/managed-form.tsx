"use client";
import { useState, type ComponentProps } from "react";
import { ManagedOwnerSplitEditor } from "@/components/admin/tabs/ManagedOwnerSplitEditor";
import type { DraftRecord } from "@/lib/aggregate-detour-draft-api";

const map: ComponentProps<typeof ManagedOwnerSplitEditor>["map"] = {
  detourDirectionMode: "TWO_WAY",
  startLat: "", startLon: "", endLat: "", endLon: "",
  revStartLat: "", revStartLon: "", revEndLat: "", revEndLon: "",
  draftCoordinates: [], draftReverseCoordinates: [],
};

export default function SplitFixture() {
  const [record, setRecord] = useState<DraftRecord | null>(null);
  const [editing, setEditing] = useState(false);
  return <main data-admin-theme="light">
    <ManagedOwnerSplitEditor selected referenceResolved shared={record?.shared ?? { name: "", mode: "TWO_WAY" }}
      record={record} onRecord={setRecord} onHydrate={setRecord} hasUnsavedStandardGeometry={false}
      map={map} editing={editing} onEditingChange={setEditing} onSaveGuard={() => {}} />
  </main>;
}
