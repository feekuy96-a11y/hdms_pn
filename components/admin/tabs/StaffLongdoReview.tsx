import { compareStaffDetourCorridor } from "@/lib/detour-longdo-review";
import { readStaffClosureSnapshot } from "@/lib/public-closure-notices";

export function StaffLongdoReview({ direction, recordedLine, matchedSteps, closureInput, checkedAt }: {
  direction: "FORWARD" | "REVERSE";
  recordedLine: unknown;
  matchedSteps: unknown;
  closureInput: unknown;
  checkedAt: number;
}) {
  // The caller must supply an already matched route, revision, direction and endpoints.
  const offsets = compareStaffDetourCorridor(recordedLine, matchedSteps);
  const closure = readStaffClosureSnapshot(closureInput, checkedAt);
  return (
    <aside aria-label="ตรวจแนวทางเลี่ยง Longdo" className="space-y-2 rounded-md border p-3">
      <h2 className="font-semibold">ตรวจแนว {direction === "FORWARD" ? "A → B" : "B → A"}</h2>
      {offsets ? (
        <dl>
          <dt>แนว Longdo ห่างจากแนวที่บันทึกสูงสุดโดยประมาณ</dt>
          <dd>{offsets.providerOffsetMeters.toLocaleString("th-TH")} ม.</dd>
          <dt>แนวที่บันทึกห่างจากแนว Longdo สูงสุดโดยประมาณ</dt>
          <dd>{offsets.savedOffsetMeters.toLocaleString("th-TH")} ม.</dd>
        </dl>
      ) : <p>ยังไม่มีแนวที่บันทึกหรือผล Longdo สำหรับทิศนี้ให้เทียบ</p>}
      {closure.state === "unavailable" && <p role="status">อ่านข้อมูลปิดทางไม่ได้</p>}
      {closure.state === "incomplete" && <p role="status">ข้อมูลปิดทางไม่ครบ</p>}
      {closure.notices.length > 0 && <p>มีประกาศปิดทางในชุดข้อมูล {closure.notices.length} รายการ ยังไม่ได้ตรวจว่าทับแนวเส้นหรือไม่</p>}
      <p>ผลเทียบแนวไม่ใช่การยืนยันว่าถนนผ่านได้</p>
    </aside>
  );
}
