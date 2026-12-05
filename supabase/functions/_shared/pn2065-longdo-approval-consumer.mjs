// Only the authenticated Edge worker may supply this server-side RPC client.
export function createPn2065ApprovalConsumer(rpc) {
  return async function consumeApproval({ ownerUid, operationId, direction, routeId, geometryRevision, from, to }) {
    if (!Array.isArray(from) || !Array.isArray(to) || from.length !== 2 || to.length !== 2 ||
        ![...from,...to].every(Number.isFinite)) return false;
    try {
      const { data, error } = await rpc("hdms_consume_pn2065_longdo_preview", {
        p_owner: ownerUid, p_operation: operationId, p_direction: direction, p_route: routeId,
        p_revision: geometryRevision, p_from_lon: from[0], p_from_lat: from[1],
        p_to_lon: to[0], p_to_lat: to[1],
      });
      return !error && data === true;
    } catch { return false; }
  };
}
