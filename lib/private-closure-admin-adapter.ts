import type { LocalClosureRecord } from "./closure-local-record";

export type ClosureImportStatus = "available" | "exists" | "missing" | "blocked" | "ready" |
  "rejected" | "expired" | "inserted" | "unknown";
export type ClosureImportReply = { eventId?: string; status: ClosureImportStatus; token?: string; expiresAt?: number; receipt?: string };

export interface PrivateClosureImportTransport {
  lookup(eventId: string): Promise<ClosureImportReply>;
  validate(input: { eventId: string; draftJson: string }): Promise<ClosureImportReply>;
  commit(input: { eventId: string; token: string }): Promise<ClosureImportReply>;
}

const station = (km:string) => {
  const match = /^(\d{1,4})\+(\d{3})$/.exec(km);
  return match ? Number(match[1])*1000+Number(match[2]) : -1;
};
const usablePoint = (value:unknown): value is [number, number] =>
  Array.isArray(value) && value.length===2 && value.every(n=>typeof n==="number"&&Number.isFinite(n)) &&
  Math.abs(value[0])<=180 && Math.abs(value[1])<=90 && (value[0]!==0 || value[1]!==0);

export function snapshotPrivateClosureDraft(record: LocalClosureRecord, confirmedEventId: string | null, locallySaved: boolean): string | null {
  if (!confirmedEventId || record.eventId!==confirmedEventId || !locallySaved || !record.savedAt ||
      !record.route.trim() || !record.begins || !record.reason.trim() || station(record.a.km)<0 ||
      station(record.b.km)<=station(record.a.km) || !usablePoint(record.a.position) || !usablePoint(record.b.position) ||
      record.line.length<2 || record.line.length>2000 || !record.line.every(usablePoint)) return null;
  // The current form explicitly closes both directions and saves the snapped A/B line.
  // Neither the KM nor geometry is derived from the display route or a guessed straight line.
  return JSON.stringify({...record,roadMode:"MAP_AB",direction:"BOTH"});
}
