// Server-only integration. Never import this file into the web bundle.
// The adapter is deliberately not mounted: its caller must supply proven owner
// authentication, a DB-backed route snapshot, and an atomic per-direction approval.
import { collectLongdoDetourPreviews } from "../../../lib/longdo-detour-preview-plan.mjs";
import { createLongdoStaffRouteContract, isLongdoStaffCredential } from "./longdo-staff-route-contract.mts";

export function createApprovedDetourLongdoCaller(options) {
  return async function preview({ request, operationId, direction: selectedDirection }) {
    if (options.enabled !== "1" || options.entitlementConfirmed !== true ||
        options.display !== "authorized-longdo" || (selectedDirection !== "FORWARD" && selectedDirection !== "REVERSE") ||
        typeof operationId !== "string" || !/^[a-f0-9-]{36}$/i.test(operationId)) return [];
    try {
      const actor = await options.verifyOwner(request);
      if (typeof actor?.ownerUid !== "string" || !actor.ownerUid) return [];
      // The signed selection cannot set route ID, revision, pins, mode, or provider URL.
      const input = await options.loadApprovedRoute({ ownerUid: actor.ownerUid, operationId });
      if (!input) return [];
      const key = options.getServerCredential();
      if (!isLongdoStaffCredential(key)) return [];
      const contract = createLongdoStaffRouteContract({
        enabled: "1", entitlementConfirmed: true, display: "authorized-longdo",
        verifyOwner: async () => ({ ok: true, ownerUid: actor.ownerUid }),
        getServerCredential: () => key, fetchProvider: options.fetchProvider, includeStepMetadata: true,
        forwardShortestTrial: options.forwardShortestTrial,
      });
      return collectLongdoDetourPreviews(input, async (job) => {
        if (job.direction !== selectedDirection || (options.forwardShortestTrial && job.direction !== "FORWARD")) return null;
        // This must atomically consume a matching, non-expired, unused server approval.
        // A boolean supplied by a client is never sufficient.
        const consumed = await options.consumeApproval({ ownerUid: actor.ownerUid, operationId, ...job });
        if (consumed !== true) return null;
        const reverse = job.direction === "REVERSE";
        const direction = reverse ? "ba" : "ab";
        const inner = new Request("https://longdo-owner-preview.invalid/", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ a: reverse ? job.to : job.from, b: reverse ? job.from : job.to, direction }),
        });
        const response = await contract(inner);
        if (!response.ok) return null;
        const result = await response.json();
        if (result.direction !== direction || !Array.isArray(result.alternatives) ||
            result.alternatives.length === 0) return null;
        return { source: "LONGDO", ...job, alternatives: result.alternatives };
      });
    } catch {
      // Do not return inputs, identity, credential, upstream URLs or exception details.
      return [];
    }
  };
}
