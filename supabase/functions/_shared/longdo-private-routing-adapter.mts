import { createLongdoStaffRouteContract } from "./longdo-staff-route-contract.mts";

type RouteContractOptions = Parameters<typeof createLongdoStaffRouteContract>[0];
type Settings = RouteContractOptions & {
  approvedOrigin?: string;
  transport?: "production-https" | "isolated-loopback-fixture";
};

function trustedOrigin(settings: Settings): string | null {
  if (!settings.approvedOrigin) return null;
  try {
    const url = new URL(settings.approvedOrigin);
    if (url.origin !== settings.approvedOrigin) return null;
    if (settings.transport === "isolated-loopback-fixture")
      return url.protocol === "http:" && url.hostname === "127.0.0.1" ? url.origin : null;
    return url.protocol === "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ? url.origin : null;
  } catch { return null; }
}

// Unmounted adapter for an explicitly approved private app host. The caller
// supplies its verified session checker; request Origin is never an identity.
export function createPrivateLongdoRouteAdapter(settings: Settings) {
  const approvedOrigin = trustedOrigin(settings);
  const execute = createLongdoStaffRouteContract(settings);
  const deny = () => Response.json({ error: "unavailable" }, { status: 404, headers: {
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
  } });
  return (request: Request) => {
    if (!approvedOrigin || new URL(request.url).origin !== approvedOrigin ||
        request.headers.get("origin") !== approvedOrigin) return Promise.resolve(deny());
    // No CORS, query proxy, write action, or alternate-key fallbacks.
    return execute(request);
  };
}
