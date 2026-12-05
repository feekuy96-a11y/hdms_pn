import { buildExactPublishedTurnContext } from "./confirmed-turn-public-context.mjs";

function currentPublicRow(detour,direction) {
  if (!detour || detour.is_active!==true || detour.deleted_at ||
      (direction!=="FORWARD"&&direction!=="REVERSE"))return null;
  return {id:detour.id,direction_mode:detour.direction_mode,description:detour.description,
    geometry_revision:detour.geometry_revision,
    explicit_line:direction==="FORWARD"?detour.coordinates_json:detour.reverse_coordinates_json};
}

/** Produces the two functions expected by #265. No configured endpoint means no network. */
export async function preparePublicFocusTurnReadSource({enabled,approvedOrigin,endpoint,detour,direction,transport=fetch}) {
  if (enabled!==true) return null;
  try {
    const url=new URL(endpoint);
    if(url.protocol!=="https:"||url.origin!==approvedOrigin||url.search||url.hash||url.username||url.password||
       url.pathname!=="/functions/v1/hdms-public-confirmed-turns")return null;
    const original=currentPublicRow(detour,direction);
    if(!original)return null;
    const signature=JSON.stringify(original);
    const current=await buildExactPublishedTurnContext(original,{routeId:original.id,direction});
    if(!current)return null;
    return {
      scopeFor: (next,nextDirection) => nextDirection===direction&&
        JSON.stringify(currentPublicRow(next,nextDirection))===signature ? current : null,
      async readFresh(scope,signal) {
        if(signal.aborted||scope.routeId!==current.routeId||scope.direction!==current.direction||scope.revision!==current.revision)
          return null;
        const requested=new URL(url);
        requested.search=new URLSearchParams({routeId:scope.routeId,direction:scope.direction,revision:scope.revision}).toString();
        const response=await transport(requested,{method:"GET",signal,cache:"no-store",credentials:"omit",redirect:"error",
          headers:{Accept:"application/json"}});
        if(signal.aborted||!response.ok||!/(?:^|,)\s*no-store\s*(?:,|$)/i.test(response.headers.get("Cache-Control")??""))return null;
        const payload=await response.json();
        return signal.aborted?null:payload;
      },
    };
  } catch { return null; }
}
