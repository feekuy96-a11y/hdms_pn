import { createClient } from "@/lib/supabase/client";
import { hdmsDeviceToken } from "@/lib/hdms-device";

async function readPublicFallback(client: ReturnType<typeof createClient>) {
  const { data, error } = await client.rpc("doh_get_public_system_data_display_rpc")
    .abortSignal(AbortSignal.timeout(DEFAULT_ACTION_TIMEOUT_MS));
  if (!error && data && Array.isArray(data.floodRoutes)) {
    data.systemSettings = data.systemSettings?.main || data.systemSettings;
    return data;
  }
  throw new Error("ไม่สามารถโหลดข้อมูลสาธารณะได้ในขณะนี้");
}

// Existing read-only helper for isolated previews, not a fallback for the admin Edge dispatcher.
export async function readStoredRoad(start: [number, number], end: [number, number]) {
  const { data } = await createClient().rpc("doh_snap_line_rpc", {
    p_a_lng: start[0], p_a_lat: start[1], p_b_lng: end[0], p_b_lat: end[1], p_max_m: 250,
  });
  return (data?.found && data.geojson?.type === "LineString" ? data.geojson.coordinates : null) as [number, number][] | null;
}

// Saving or re-importing a highway layer sends a whole GeoJSON FeatureCollection and the server then
// rebuilds the system payload, so it needs far longer than a small edit. Aborting it early would also
// leave the admin unsure whether the save went through.
const HEAVY_ACTION_TIMEOUT_MS = 90_000;
const DEFAULT_ACTION_TIMEOUT_MS = 20_000;
const MEDIA_ACTION_TIMEOUT_MS = 35_000;
// Actions that only read. Every other action is a write: for those the app reloads the data itself
// afterwards, so it asks the server not to send the whole system payload back a second time.
const READ_ONLY_ACTIONS = new Set([
  "getSystemDataAction",
  "getPublicSystemDataAction",
  "getDeletedRoutesAction",
  "snapRouteAction",
  "reverseGeocodeGoogleAction",
  "reverseGeocodeLongdoAction",
  "computeGoogleDetourRouteAction",
  "proxyOsrmRouteAction",
  "proxyReverseGeocodeAction",
]);

/** An HTTP error answered by the Edge Function (so callers can tell it apart from a network failure). */
export class HdmsHttpError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "HdmsHttpError";
    this.status = status;
  }
}

export async function invokeHdms<T = any>(action: string, args: unknown[]): Promise<T> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("ยังไม่ได้ตั้งค่าการเชื่อมต่อ Supabase");
  const client = createClient();
  const { data: { session } } = await client.auth.getSession();

  const deviceToken = action !== "getPublicSystemDataAction" ? await hdmsDeviceToken() : undefined;
  const deadline = AbortSignal.timeout(
    action === "updateHighwayLayerAction"
      ? HEAVY_ACTION_TIMEOUT_MS
      : action === "uploadExternalMediaAction"
        ? MEDIA_ACTION_TIMEOUT_MS
        : DEFAULT_ACTION_TIMEOUT_MS
  );
  let response: Response;
  try {
    response = await fetch(`${url}/functions/v1/hdms-api`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: key,
        ...(deviceToken ? { "x-hdms-device-token": deviceToken } : {}),
        ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}),
      },
      body: JSON.stringify(READ_ONLY_ACTIONS.has(action) ? { action, args } : { action, args, light: true }),
      signal: deadline,
    });

  } catch {
    if (action === "getPublicSystemDataAction" && deadline.aborted) {
      // Edge may still be executing this exact RPC. Never launch a second copy on our deadline.
      throw new Error("ตรวจสอบข้อมูลล่าสุดไม่สำเร็จ โปรดลองอีกครั้ง");
    }
    // Reads can fall back to the public RPC when the Edge endpoint is briefly
    // unavailable. Mutations must not be retried through a second transport:
    // a timeout can otherwise create a duplicate route while reporting an
    // ambiguous result to the administrator.
    if (action === "getPublicSystemDataAction") {
      return (await readPublicFallback(client)) as T;
    }
    throw new Error("ไม่สามารถเชื่อมต่อบริการบันทึกข้อมูลได้ โปรดลองอีกครั้ง");
  }
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new HdmsHttpError(result.error || `ไม่สามารถดำเนินการได้ (${response.status})`, response.status);
  }
  return (await response.json()) as T;
}
