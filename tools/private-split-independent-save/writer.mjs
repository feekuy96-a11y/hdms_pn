// Review-only orchestration. Existing #285 receiver must authenticate the exact
// request/actor first and reuse its direction parser; there is no browser grant.
const side = { ab: "left", ba: "right" };
const unavailable = () => ({ kind: "unavailable" });
const conflict = () => ({ kind: "conflict" });
const invalid = () => ({ kind: "invalid" });

// authorize verifies the exact request and returns the existing server actor.
// parseDirection reuses the existing directional model; adapt only revision and
// opaque photo refs (never pass through private object paths or provider URLs).
export function createIndependentSplitDraftWriter({ enabled = false, authorize, parseDirection, fingerprint, store } = {}) {
  const ready = enabled === true && typeof authorize === "function" && typeof parseDirection === "function" &&
    typeof fingerprint === "function" && typeof store?.transact === "function" &&
    typeof store?.readAuthorizedDraft === "function";
  return {
    async save(request, input) {
      const actorId = ready && await authorize(request, input);
      if (!actorId) return unavailable();
      const expected = input?.expectedDirectionRevision;
      if (!Object.hasOwn(side, input?.direction) || !Number.isSafeInteger(expected) ||
          expected < 0 || expected >= 2147483647) return invalid();
      let command;
      try { command = parseDirection(input); } catch { return invalid(); }
      if (!command) return invalid();
      const { direction, detourId, operationId, details } = command;
      if (direction !== input.direction) return invalid();
      const signature = await fingerprint({ detourId, direction, operationId, expected, details });
      const scope = { actorId, detourId, direction };
      return store.transact(async tx => {
        if (!await tx.canEditDraft(actorId, detourId)) return unavailable();
        // Lock operation key even when absent; keep receipt/write in one transaction.
        const prior = await tx.lockReceipt(operationId);
        if (prior) return prior.actorId === actorId && prior.signature === signature
          ? { kind: "saved", direction, directionRevision: prior.directionRevision } : conflict();
        if (!await tx.eligiblePrivatePhotoRefs(scope, details)) return invalid();
        const directionRevision = expected + 1;
        if (!await tx.compareAndWriteDirection({ ...scope, roadSide: side[direction],
          expectedDirectionRevision: expected, directionRevision, details })) return conflict();
        await tx.insertReceipt({ operationId, actorId, signature, directionRevision });
        return { kind: "saved", direction, directionRevision };
      });
    },
    async reopen(request, detourId) {
      const actorId = ready && await authorize(request, { detourId });
      if (!actorId) return unavailable();
      const data = await store.readAuthorizedDraft({ actorId, detourId });
      if (!data) return unavailable();
      const directions = {};
      for (const direction of ["ab", "ba"]) {
        const row = data.directions?.[direction];
        if (!row) continue;
        if (row.roadSide !== side[direction] || !Number.isSafeInteger(row.directionRevision) ||
            row.directionRevision < 1) return unavailable();
        directions[direction] = { roadSide: row.roadSide,
          directionRevision: row.directionRevision, details: row.details };
      }
      return { kind: "available", detourId, directions };
    },
  };
}
