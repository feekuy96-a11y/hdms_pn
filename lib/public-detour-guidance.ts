import type { DetourPointPhoto, DetourRoute } from "@/db/default-data";
import { parseDetourAdvice, type DetourDirection } from "@/lib/detour-presentation";
import { cleanPublicDetourAdvice, splitDetourAdviceByDirection } from "@/lib/detour-directional-guidance";
export { cleanPublicDetourAdvice } from "@/lib/detour-directional-guidance";

function endpointArea(photo?: DetourPointPhoto): string {
  return [photo?.subdistrict?.trim() ? `ต.${photo.subdistrict.trim()}` : "",
    photo?.district?.trim() ? `อ.${photo.district.trim()}` : ""].filter(Boolean).join(" ");
}

function endpointReference(steps: string[], role: "origin" | "destination"): string {
  const start = /^(?:จุดเริ่มต้น|เริ่มต้น)(?:\s|[:：]|$)/;
  const end = /^(?:จุดสิ้นสุด|สิ้นสุด|ถึงจุดบรรจบ(?:ทางหลวงสายหลัก)?|ถึงจุดหมาย)/;
  const line = role === "origin" ? steps[0] : steps.at(-1);
  if (!line) return "";
  const prefix = line.match(role === "origin" ? start : end)?.[0];
  if (!prefix) return "";
  const road = line.match(/(?:ทล\s*\.?|ปน\s*\.?|ทางหลวงชนบท\s+ปน\s*\.?|ทางหลวง(?:แผ่นดิน)?(?:\s*หมายเลข)?\s*)\s*([0-9๐-๙]+)(?![0-9๐-๙])/);
  if (road) return `${road[0].includes("ปน") ? "ปน." : "ทล."}${road[1]}`;
  const landmark = line.slice(prefix.length).replace(/^[:：\s]*(?:บริเวณ\s+|บรรจบ\s*)?/, "")
    .replace(/\s+(?:สัญจรต่อ|ให้ขับ|เลี้ยวเข้า|มุ่งหน้า).*$/, "").trim();
  // Only treat staff-written names identifying a place as endpoint labels.
  return /^(?:แยก|บ้าน|สะพาน|ตลาด|โรงเรียน|วัด|มัสยิด|สถานี|ต\.|อ\.)\S/.test(landmark) && landmark.length <= 70 ? landmark : "";
}

export function publicDetourDirectionText(detour: DetourRoute, direction: DetourDirection) {
  const reverse = direction === "REVERSE";
  const originPoint = reverse ? "B" : "A";
  const destinationPoint = reverse ? "A" : "B";
  const saved = splitDetourAdviceByDirection(detour.description, detour.direction_mode);
  const current = reverse ? saved.reverseText : saved.forwardText;
  const other = reverse ? saved.forwardText : saved.reverseText;
  const steps = parseDetourAdvice(cleanPublicDetourAdvice(current)).steps;
  const opposite = parseDetourAdvice(cleanPublicDetourAdvice(other)).steps;
  const originArea = endpointArea(reverse ? detour.detour_meta?.end_point_photo : detour.detour_meta?.start_point_photo);
  const destinationArea = endpointArea(reverse ? detour.detour_meta?.start_point_photo : detour.detour_meta?.end_point_photo);
  // Some legacy two-way records share the outward advice. It must never label
  // the reverse trip unless the outward road endpoints can actually be swapped.
  const sharedAdvice = reverse && /^ยังไม่มีคำแนะนำเลี้ยวทีละขั้น/.test(saved.reverseText);
  const origin = (sharedAdvice ? endpointReference(opposite, "destination") : endpointReference(steps, "origin")) ||
    originArea || `จุด ${originPoint}`;
  const destination = (sharedAdvice ? endpointReference(opposite, "origin") : endpointReference(steps, "destination")) ||
    destinationArea || `จุด ${destinationPoint}`;
  return { label: `จาก ${origin} ไป ${destination}`, markerLabel: `${originPoint} → ${destinationPoint}` };
}
