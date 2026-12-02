// No imports from Storage/Edge: this function cannot perform any operation.
const BUCKET = "hdms-split-detour-drafts-private";
const HOUR = 60 * 60 * 1000;
const MIN_AGE = 48 * HOUR;
const MIN_OBSERVATION = 24 * HOUR;
const pathPattern = /^D2-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/(ab|ba)\/(start|end)$/;

type Inventory = {
  bucket: string;
  observedAt: number;
  // Producer must prove both queries were complete and snapshots persisted securely.
  completeObjectListing: boolean;
  completeAllGenerationReferences: boolean;
  objects: Array<{ path: string; immutableVersion: string; modifiedAt: number }>;
  references: string[];
};
function normalize(snapshot: Inventory) {
  if (snapshot.bucket !== BUCKET || snapshot.completeObjectListing !== true ||
      snapshot.completeAllGenerationReferences !== true ||
      !Number.isSafeInteger(snapshot.observedAt) || snapshot.observedAt <= 0) throw new Error("incomplete_inventory");
  const objects = new Map<string, Inventory["objects"][number]>();
  for (const o of snapshot.objects) {
    if (!pathPattern.test(o.path) || !o.immutableVersion || !Number.isSafeInteger(o.modifiedAt) ||
        o.modifiedAt <= 0 || o.modifiedAt > snapshot.observedAt || objects.has(o.path))
      throw new Error("invalid_inventory");
    objects.set(o.path,o);
  }
  const references = new Set<string>();
  for (const path of snapshot.references) {
    if (!pathPattern.test(path) || !objects.has(path)) throw new Error("missing_or_invalid_referenced_object");
    references.add(path);
  }
  return { objects, references };
}

/** Report candidates for investigation only. Never use this output as deletion input. */
export function planSplitMediaRetentionDryRun(previous: Inventory, current: Inventory) {
  const a = normalize(previous);
  const b = normalize(current);
  const sameBucket = previous.bucket === current.bucket;
  if (!sameBucket || current.observedAt - previous.observedAt < MIN_OBSERVATION) throw new Error("insufficient_observation");
  const candidates: Array<{ path: string; immutableVersion: string }> = [];
  let protectedReferences = 0, protectedRecent = 0, protectedChanged = 0;
  for (const [path, object] of b.objects) {
    if (a.references.has(path) || b.references.has(path)) { protectedReferences++; continue; }
    if (previous.observedAt - object.modifiedAt < MIN_AGE) { protectedRecent++; continue; }
    const prior = a.objects.get(path);
    if (prior?.immutableVersion !== object.immutableVersion || prior.modifiedAt !== object.modifiedAt) {
      protectedChanged++; continue;
    }
    candidates.push({ path, immutableVersion: object.immutableVersion });
  }
  return { candidates, protectedReferences, protectedRecent, protectedChanged };
}
