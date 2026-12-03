// Unmounted wiring for the approved, private Sites ingress only.
export const OWNER_LONGDO_PREVIEW_PATH = "/api/owner/longdo-route-preview";
type RouteHandler = (request: Request) => Promise<Response>;
type RouteOptions = {
  enabled: string; entitlementConfirmed: boolean; display: "authorized-longdo";
  verifyOwner: () => Promise<{ ok: true; ownerUid: string } | { ok: false }>;
  getServerCredential: () => string | undefined;
  fetchProvider: typeof fetch;
};
type Dependencies = {
  composePrivateRoute: (options: { approvedOrigin: string; executeAuthorizedContract: RouteHandler }) => RouteHandler;
  composeRouteContract: (options: RouteOptions) => RouteHandler;
  // The approved platform must independently verify the request ingress and
  // subject. A caller's header/body/Origin alone can never implement this.
  verifyOwnerSession: (request: Request) => Promise<{ subject: string } | null>;
  takeUsagePermit: (subject: string) => Promise<boolean>;
  getServerCredential: () => string | undefined;
  sendProviderRequest: typeof fetch;
};
type Settings = {
  enabled?: string; platformVerified?: string; exactOrigin?: string; ownerSubject?: string;
  routingEntitlementConfirmed?: boolean; longdoImageryApproved?: boolean;
};

const answer = (status: number, error: string) => Response.json({ error }, { status, headers: {
  "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
} });
function siteOrigin(origin: string | undefined): string | null {
  try {
    const parsed = new URL(origin ?? "");
    if (parsed.origin === origin && parsed.protocol === "https:" &&
        !["localhost", "[::1]", "127.0.0.1"].includes(parsed.hostname)) return origin;
  } catch { /* deliberately disabled */ }
  return null;
}

export function prepareSitesOwnerLongdoPreview(settings: Settings, deps: Dependencies) {
  const origin = siteOrigin(settings.exactOrigin);
  const enabled = settings.enabled === "1" && settings.platformVerified === "1" && !!origin &&
    !!settings.ownerSubject && settings.routingEntitlementConfirmed === true && settings.longdoImageryApproved === true;

  return async (request: Request) => {
    if (!enabled || !origin) return answer(404, "unavailable");
    const url = new URL(request.url);
    if (url.origin !== origin || url.pathname !== OWNER_LONGDO_PREVIEW_PATH || url.search) return answer(404, "unavailable");
    if (request.method !== "POST") return answer(405, "method");
    if (request.headers.get("Origin") !== origin || request.headers.get("Sec-Fetch-Site") !== "same-origin" ||
        request.headers.get("x-hdms-owner-request") !== "1" || request.headers.has("x-hdms-staff-code") ||
          request.headers.get("Content-Type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json")
      return answer(403, "request_denied");

    let owner: string | undefined;
    const route = deps.composeRouteContract({
      enabled: "1", entitlementConfirmed: true, display: "authorized-longdo",
      verifyOwner: async () => {
        const identity = await deps.verifyOwnerSession(request);
        if (!identity || identity.subject !== settings.ownerSubject)
          return { ok: false };
        owner = identity.subject;
        return { ok: true, ownerUid: owner };
      },
      getServerCredential: deps.getServerCredential,
      fetchProvider: async (input, init) => {
        if (!owner || init?.signal?.aborted || !await deps.takeUsagePermit(owner) || init?.signal?.aborted)
          throw Error("usage unavailable");
        return deps.sendProviderRequest(input, init);
      },
    });
    return deps.composePrivateRoute({ approvedOrigin: origin, executeAuthorizedContract: route })(request);
  };
}
