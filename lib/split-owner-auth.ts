import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { draftRequestFromResponse, type DraftRequestInput, type DraftRequester } from "./aggregate-detour-draft-api";
import { SplitDetourApiError } from "./split-detour-api";

const storageKey = "hdms-split-owner-auth-v1";
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

function validProject(): string | null {
  try {
    const url = new URL(supabaseUrl || "");
    return url.protocol === "https:" && url.pathname === "/" && !url.username && !url.password && !url.search && !url.hash
      ? url.origin : null;
  } catch { return null; }
}

/** A separately configured email-code flow; do not enable with a magic-link template. */
export function splitOwnerAuthConfigured(): boolean {
  return process.env.NEXT_PUBLIC_HDMS_SPLIT_OWNER_AUTH === "EMAIL_OTP" && !!validProject() && !!publishableKey;
}

export function createSplitOwnerClient(): SupabaseClient {
  if (!splitOwnerAuthConfigured()) throw new Error("ยังไม่ได้เปิดการยืนยันบัญชีเจ้าของ");
  return createClient(validProject()!, publishableKey!, {
    auth: { storageKey, persistSession: true, detectSessionInUrl: false, autoRefreshToken: true },
  });
}

/** Clear only this feature's remembered local session, including after a failed logout request. */
export function forgetSplitOwnerBrowserSession() {
  try { globalThis.localStorage?.removeItem(storageKey); } catch { /* browser storage unavailable */ }
}

export function createOwnerDraftRequester(getToken: () => Promise<string | null>, onDenied: () => void): DraftRequester {
  return (async (input: DraftRequestInput) => {
    const root = validProject();
    const token = splitOwnerAuthConfigured() ? await getToken() : null;
    if (!root || !publishableKey || !token) {
      onDenied();
      throw new SplitDetourApiError(401, "กรุณายืนยันบัญชีเจ้าของก่อนเปิดหรือบันทึกร่าง");
    }
    return draftRequestFromResponse(input, () => fetch(`${root}/functions/v1/hdms-split-detour-drafts`, {
      method: "POST", credentials: "omit", cache: "no-store", redirect: "error",
      headers: { "Content-Type": "application/json", apikey: publishableKey, Authorization: `Bearer ${token}` },
      body: JSON.stringify(input), signal: AbortSignal.timeout("operationId" in input ? 60_000 : 20_000),
    }), onDenied);
  }) as DraftRequester;
}
