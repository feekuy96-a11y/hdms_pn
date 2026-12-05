import { draftRequestFromResponse, type DraftRequestInput, type DraftRequester, type DraftRecord } from "./aggregate-detour-draft-api";
import { SplitDetourApiError } from "./split-detour-api";

export const ownerBrokerSessionPath = "/api/owner/split-session";
export const ownerBrokerDraftPath = "/api/owner/split-drafts";
export type BrokerSession = { authenticated: true; canWrite: boolean };

export function safeOwnerPlatformSignOut(value: unknown, origin: string) {
  if (typeof value !== "string" || !value.startsWith("/signout-with-chatgpt") || value.includes("#")) return undefined;
  try {
    const parsed = new URL(value, origin);
    if (parsed.origin !== origin || parsed.pathname !== "/signout-with-chatgpt" || parsed.searchParams.size > 1) return undefined;
    if (parsed.searchParams.size === 1) {
      const back = parsed.searchParams.get("return_to");
      if (!back || new URL(back, origin).origin !== origin) return undefined;
    }
    return parsed.pathname + parsed.search;
  } catch { return undefined; }
}

// The dedicated origin's server owns identity and its HttpOnly cookie. The URL
// and JSON contain no token, UID, account picker or provider configuration.
export async function readOwnerBrokerSession(
  call: typeof fetch = fetch, signal?: AbortSignal,
): Promise<BrokerSession> {
  const deadline = AbortSignal.timeout(8_000);
  const response = await call(ownerBrokerSessionPath, {
    method: "GET", credentials: "same-origin", cache: "no-store", redirect: "error",
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
  });
  if (!response.ok) throw new SplitDetourApiError(response.status, "ยังยืนยันเซสชันเจ้าของไม่ได้");
  const body: unknown = await response.json().catch(() => null);
  if (!body || typeof body !== "object" || !("authenticated" in body) || body.authenticated !== true ||
      !("canWrite" in body) || typeof body.canWrite !== "boolean")
    throw new SplitDetourApiError(502, "ยังยืนยันสิทธิ์ของแบบฟอร์มไม่ได้");
  return {
    authenticated: true, canWrite: body.canWrite,
  };
}

export function createOwnerBrokerRequest(
  allow: () => boolean, onDenied: () => void, call: typeof fetch = fetch,
  readOrigin: () => string | undefined = () => globalThis.location?.origin,
): DraftRequester {
  return (async (input: DraftRequestInput) => {
    // Don't transmit even read/metadata payloads before the dedicated broker
    // actually enables its private draft service. No legacy/loopback fallback.
    if (!allow()) throw new SplitDetourApiError(403, "สิทธิ์เปิดหรือบันทึกข้อมูลยังไม่พร้อม");
    const result = await draftRequestFromResponse(input, () => call(ownerBrokerDraftPath, {
      method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error",
      headers: { "Content-Type": "application/json", "x-hdms-owner-request": "1" },
      body: JSON.stringify(input), signal: AbortSignal.timeout("operationId" in input ? 60_000 : 20_000),
    }), onDenied);
    if ("details" in result) {
      const revisions = result.directionRevisions;
      if (!revisions || ![revisions.ab, revisions.ba].every(value => Number.isInteger(value) && value >= 0 && value < 2147483647))
        throw new SplitDetourApiError(502, "ไม่ได้รับรุ่นข้อมูลแยกฝั่งที่รองรับ");
      resolveSameOriginMedia(result, readOrigin());
    }
    return result;
  }) as DraftRequester;
}

/** Never expose a provider-signed storage URL to the dedicated browser. */
function resolveSameOriginMedia(record: DraftRecord, origin?: string) {
  for (const details of Object.values(record.details)) {
    if (!details) continue;
    for (const endpoint of [details.start, details.end]) {
      if (endpoint.url === undefined) continue;
      // The exact opaque path is the wire contract. Only after validating it
      // resolve against the current trusted HTTPS origin for the existing editor.
      if (!origin || !/^https:\/\/[^\/?#]+$/.test(origin) ||
          typeof endpoint.url !== "string" || !/^\/api\/owner\/split-media\/[A-Za-z0-9_-]{12,256}$/.test(endpoint.url))
        throw new SplitDetourApiError(502, "เปิดรูปส่วนตัวจากต้นทางที่ระบบไม่รองรับ");
      try {
        const media = new URL(endpoint.url, origin);
        if (media.origin !== origin) throw new Error("invalid owner origin");
        endpoint.url = media.href;
      } catch {
        throw new SplitDetourApiError(502, "เปิดรูปส่วนตัวจากต้นทางที่ระบบไม่รองรับ");
      }
    }
  }
}
