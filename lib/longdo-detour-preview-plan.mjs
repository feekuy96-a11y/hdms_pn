// Pure plan for an authenticated Longdo preview. Does not perform routing or approve publication.
const modes = new Set(["TWO_WAY", "FORWARD_ONLY", "REVERSE_ONLY"]);
const point = (value) => Array.isArray(value) && value.length === 2
  && Number.isFinite(value[0]) && Number.isFinite(value[1])
  && Math.abs(value[0]) <= 180 && Math.abs(value[1]) <= 90
  && (value[0] !== 0 || value[1] !== 0);
const same = (a, b) => point(a) && point(b) && a[0] === b[0] && a[1] === b[1];

function readPins(pins) {
  return Array.isArray(pins) && pins.length === 2 && pins.every(point) && !same(...pins) ? pins : null;
}

/**
 * A/B are in forward order; B/A, when saved separately, are in reverse order.
 * A shared two-way road can request a new B→A calculation with its same two pins.
 * Its reverse line and steps must never be made by reversing the forward result.
 */
export function planLongdoDetourPreview({ routeId, geometryRevision, directionMode, layout, forwardPins, reversePins }) {
  if (typeof routeId !== "string" || !routeId.trim() || routeId.length > 128 ||
      !Number.isSafeInteger(geometryRevision) || geometryRevision < 1 ||
      !modes.has(directionMode) || !["SHARED", "DIVIDED"].includes(layout)) return [];
  const out = [];
  const add = (direction, pins) => {
    if (pins) out.push({ routeId, geometryRevision, direction, from: [...pins[0]], to: [...pins[1]] });
  };
  const forward = readPins(forwardPins);
  if (directionMode !== "REVERSE_ONLY") add("FORWARD", forward);
  if (directionMode !== "FORWARD_ONLY") {
    // An explicit invalid reverse pair is not an invitation to guess.
    const reverse = reversePins == null
      ? layout === "SHARED" && forward && [forward[1], forward[0]]
      : readPins(reversePins);
    add("REVERSE", reverse);
  }
  return out;
}

/** Match trusted backend preview scope to the still-current request. Not a safety verdict. */
export function matchesLongdoDetourPreview(job, response) {
  return Boolean(job && response && response.source === "LONGDO"
    && job.routeId === response.routeId && job.geometryRevision === response.geometryRevision
    && job.direction === response.direction && same(job.from, response.from) && same(job.to, response.to));
}

/** Fetch isolated comparison results through the caller's existing authorized transport. */
export async function collectLongdoDetourPreviews(input, requestApprovedPreview) {
  const jobs = planLongdoDetourPreview(input);
  const results = await Promise.allSettled(jobs.map(async (job) => requestApprovedPreview(job)));
  return results.flatMap((result, index) =>
    result.status === "fulfilled" && matchesLongdoDetourPreview(jobs[index], result.value) ? [result.value] : []);
}
