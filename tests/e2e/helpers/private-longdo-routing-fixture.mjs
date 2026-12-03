import { createServer } from "node:http";
import { once } from "node:events";
import { Readable } from "node:stream";
import { createLongdoStaffRouteContract } from "../../../supabase/functions/_shared/longdo-staff-route-contract.mts";
import { createPrivateLongdoRouteAdapter } from "../../../supabase/functions/_shared/longdo-private-routing-adapter.mts";

function isLocal(url) { return url.protocol === "http:" && url.hostname === "127.0.0.1"; }

// Test-only hosting: share one loopback origin across the real static admin
// export and a real HTTP endpoint. No application route or external auth calls.
export async function startPrivateRoutingFixture(staticUrl, routePath, stats) {
  const upstream = new URL(staticUrl);
  if (upstream.hostname === "localhost") upstream.hostname = "127.0.0.1";
  if (!isLocal(upstream)) throw Error("test static server must be loopback");
  let enabled = true;
  let origin = "";
  const server = createServer(async (incoming, outgoing) => {
    let response;
    try {
      const url = new URL(incoming.url ?? "/", origin);
      if (url.origin !== origin) throw Error("invalid host target");
      if (url.pathname === routePath && !url.search) {
        const config = {
          enabled: enabled ? "1" : undefined,
          entitlementConfirmed: true,
          display: "authorized-longdo",
          verifyOwner: async headers => {
            stats.verifications++;
            return (headers.get("cookie") ?? "").split(";").map(s => s.trim()).includes("fixtureOwner=owner-valid")
              ? { ok: true, ownerUid: "synthetic-owner" } : { ok: false };
          },
          getServerCredential: () => { stats.credentials++; return "fixture-placeholder-not-provider-credential"; },
          fetchProvider: async target => {
            const url = new URL(String(target));
            const from = ["flon", "flat"].map(k => Number(url.searchParams.get(k)));
            const to = ["tlon", "tlat"].map(k => Number(url.searchParams.get(k)));
            stats.calls.push({ from, to, endpoint: url.origin + url.pathname,
              mode: url.searchParams.get("mode"), type: url.searchParams.get("type"), locale: url.searchParams.get("locale") });
            const route = offset => ({
              type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "LineString",
                coordinates: [from, [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2 + offset], to] } }],
            });
            return Response.json([route(0.0001), route(0.0002)]);
          },
        };
        const body = incoming.method === "POST" ? Readable.toWeb(incoming) : undefined;
        const input = new Request(url, {
          method: incoming.method, headers: incoming.headers, body, ...(body ? { duplex: "half" } : {}),
        });
        response = await createPrivateLongdoRouteAdapter({
          approvedOrigin: origin, transport: "isolated-loopback-fixture",
          executeAuthorizedContract: createLongdoStaffRouteContract(config),
        })(input);
        stats.responses.push({ status: response.status, cache: response.headers.get("cache-control") });
      } else if (incoming.method === "GET" || incoming.method === "HEAD") {
        // Never forward browser cookies, authorization, or arbitrary headers.
        response = await fetch(new URL(url.pathname + url.search, upstream), { method: incoming.method, redirect: "manual" });
      } else response = new Response(null, { status: 404 });
    } catch {
      response = Response.json({ error: "fixture unavailable" }, { status: 500, headers: { "Cache-Control": "no-store" } });
    }
    outgoing.writeHead(response.status, Object.fromEntries([...response.headers].filter(([key]) =>
      key !== "content-length" && key !== "content-encoding" && key !== "connection" && key !== "transfer-encoding")));
    if (response.body) Readable.fromWeb(response.body).pipe(outgoing);
    else outgoing.end();
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  origin = `http://127.0.0.1:${server.address().port}`;
  return { origin, setEnabled: value => { enabled = value; },
    close: () => new Promise(resolve => { server.closeAllConnections(); server.close(() => resolve()); }) };
}
