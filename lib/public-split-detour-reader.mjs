import { readPublicSplitDetourProjection } from "./public-split-detour-projection.mjs";

const unready = () => ({ kind: "unavailable" });
const stableId = value => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value);

/**
 * Additive citizen-read integration. Supply only a single server-issued
 * snapshot of the canonical public RPC plus explicit publication states,
 * never client IDs/revisions, private drafts, or independent read results.
 */
export function composePublicSplitDetours(snapshot, { enabled = false } = {}) {
  const payload = snapshot?.publicPayload;
  if (!payload || !Array.isArray(payload.detourRoutes)) return unready();
  if (enabled !== true) return { kind: "available", payload }; // preserve exact legacy shape and reference

  const routes = new Map();
  for (const route of payload.detourRoutes) {
    if (!stableId(route?.id) || routes.has(route.id)) return unready();
    routes.set(route.id, route);
  }

  const recordRows = snapshot.splitPublications;
  if (!Array.isArray(recordRows) || recordRows.length !== routes.size) return unready();
  const states = new Map();
  for (const item of recordRows) {
    if (!routes.has(item?.routeId) || states.has(item.routeId)) return unready();
    if (item.kind !== "legacy" && item.kind !== "managed") return unready();
    states.set(item.routeId, item);
  }

  const detourRoutes = [];
  const publicSplitDetours = [];
  for (const [routeId, route] of routes) {
    const state = states.get(routeId);
    if (!state) return unready();
    if (state.kind === "legacy") {
      if (state.publication !== null) return unready();
      detourRoutes.push(route);
      continue;
    }
    // Managed state is authoritative even if a publication row is missing:
    // never render its old directions, photos or geometry from the legacy route.
    const result = readPublicSplitDetourProjection(state.publication, { routeId, revision: state.revision });
    if (result.kind === "published") publicSplitDetours.push({ routeId, directions: result.directions });
  }
  const legacyIds = new Set(detourRoutes.map(route => route.id));
  const eventDetourLinks = Array.isArray(payload.eventDetourLinks)
    ? payload.eventDetourLinks.filter(link => legacyIds.has(link.detourId))
    : undefined;
  return { kind: "available", payload: {
    ...payload, detourRoutes, publicSplitDetours,
    ...(eventDetourLinks ? { eventDetourLinks } : {}),
  } };
}
