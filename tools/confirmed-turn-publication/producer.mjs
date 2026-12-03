// Inactive server producer. No production application or Edge entry imports this.
import { projectPublicConfirmedTurns } from "../../lib/public-confirmed-turn-projection.ts";

export async function changeConfirmedTurnPublication(authority, actor, key, expectedVersion, command) {
  if (!actor || actor.role !== "OWNER_REVIEWER" || !actor.issuer || !actor.subject ||
      !Number.isSafeInteger(expectedVersion) || expectedVersion < 0 ||
      !/^[\w-]{1,64}$/.test(key.routeId) || (key.direction !== "FORWARD" && key.direction !== "REVERSE") ||
      !await authority.ownerMayReview(actor, key)) return null;
  return authority.write(key, expectedVersion, actual => {
    if (command.action === "WITHDRAW") return null;
    if (!actual || actual.context.routeId !== key.routeId || actual.context.direction !== key.direction ||
        actual.context.revision !== command.publicRevision || actual.staff.contextFingerprint !== command.staffFingerprint) return undefined;
    const receipt = { status: "REVIEWED", ...key, publicRevision: command.publicRevision,
      draftId: actual.staff.draftId, staffFingerprint: command.staffFingerprint, approved: command.approved };
    if (!projectPublicConfirmedTurns(actual.context, actual.staff, receipt)) return undefined;
    // Strip any caller extras and prevent post-review mutation of in-memory inputs.
    return { ...receipt, approved: receipt.approved.map(p => ({ staffStepId: p.staffStepId,
      publicStepId: p.publicStepId, coordinate: [p.coordinate[0], p.coordinate[1]] })) };
  });
}

export async function getCurrentPublishedTurnPayload(authority, key, revision) {
  try {
    const snapshot = await authority.read(key);
    if (!snapshot?.stored.receipt || snapshot.current.context.routeId !== key.routeId ||
        snapshot.current.context.direction !== key.direction || snapshot.current.context.revision !== revision) return null;
    return projectPublicConfirmedTurns(snapshot.current.context, snapshot.current.staff, snapshot.stored.receipt);
  } catch {
    return null;
  }
}
