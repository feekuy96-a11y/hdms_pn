import type { LocalClosureRecord } from "./closure-local-record";
import { closureImportDraft as validateClosureImportDraft } from "../supabase/functions/hdms-api/closure-import-draft";

export type ClosureImportDraft = LocalClosureRecord & { roadMode: "MAP_AB"; direction: "BOTH" };

export function closureImportDraft(value: unknown, eventId: string): ClosureImportDraft | null {
  return validateClosureImportDraft(value, eventId);
}
