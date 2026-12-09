// Server-only, unmounted contract. The credential supplier must never enter a client build.
const endpoint = "https://api.longdo.com/RouteService/geojson/route";
const maxAlternatives = 3;
const maxFeatures = 128;
const maxVertices = 12_000;
const maxBytes = 1_048_576;
const devDefaultMs = 10_000;
const requestLimitBytes = 512;

type Point = readonly [number, number];
type VerifiedOwner = (headers: Headers) => Promise<{ ok: true; ownerUid: string } | { ok: false }>;
type StepMetadata = { turn?: number; name?: string };
type Candidate = { id: number; steps: Point[][]; stepMetadata?: StepMetadata[]; distanceMeters?: number; timeSeconds?: number };
const knownTurnCodes = new Set([0, 1, 2, 3, 4, 5, 6, 9, 11]);

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function point(value: unknown): value is Point {
  return Array.isArray(value) && value.length === 2 &&
    typeof value[0] === "number" && Number.isFinite(value[0]) && Math.abs(value[0]) <= 180 &&
    typeof value[1] === "number" && Number.isFinite(value[1]) && Math.abs(value[1]) <= 90;
}
function distance(a: Point, b: Point) {
  const r = Math.PI / 180;
  const hav = Math.sin((b[1] - a[1]) * r / 2) ** 2 +
    Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin((b[0] - a[0]) * r / 2) ** 2;
  return 12_742_000 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, hav))));
}
async function boundedJson(response: Request | Response, max: number) {
  const advertised = response.headers.get("content-length");
  if (advertised !== null && (!/^\d+$/.test(advertised) || Number(advertised) > max)) throw Error("bad-size");
  if (!/^application\/(?:json|geo\+json)(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) throw Error("bad-type");
  const reader = response.body?.getReader();
  if (!reader) throw Error("missing-body");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let result = "";
  try {
    for (;;) {
      const entry = await reader.read();
      if (entry.done) break;
      size += entry.value.byteLength;
      if (size > max) throw Error("body-limit");
      result += decoder.decode(entry.value, { stream: true });
    }
    return JSON.parse(result + decoder.decode()) as unknown;
  } catch {
    void reader.cancel().catch(() => {});
    throw Error("bad-body");
  } finally { reader.releaseLock(); }
}

function candidates(data: unknown, from: Point, to: Point, includeStepMetadata?: boolean, showProviderTotals?: boolean): Candidate[] {
  const source = Array.isArray(data) ? data.slice(0, maxAlternatives) : [data];
  const accepted: Candidate[] = [];
  const seen = new Set<string>();
  source.forEach((item, i) => {
    const option = record(item);
    if (option?.type !== "FeatureCollection" || !Array.isArray(option.features) ||
      !option.features.length || option.features.length > maxFeatures) return;
    const steps: Point[][] = [];
    const stepMetadata = includeStepMetadata ? [] as StepMetadata[] : undefined;
    let vertices = 0;
    for (const raw of option.features) {
      const feature = record(raw);
      const geometry = record(feature?.geometry);
      const line = geometry?.coordinates;
      if (feature?.type !== "Feature" || geometry?.type !== "LineString" ||
          !Array.isArray(line) || line.length < 2 || (vertices += line.length) > maxVertices ||
          !line.every(point) || !line.some(p => distance(p, line[0]) > 0)) return;
      const previous = steps.at(-1)?.at(-1);
      if (previous && distance(previous, line[0]) > 2) return;
      steps.push(line);
      if (stepMetadata) {
        const properties = record(feature.properties);
        const turn = properties?.turn;
        const name = typeof properties?.name === "string" ? properties.name.trim() : "";
        stepMetadata.push({
          ...(typeof turn === "number" && knownTurnCodes.has(turn) ? { turn } : {}),
          ...(name && name.length <= 160 && !/[<>\p{Cc}\p{Cf}]/u.test(name) ? { name } : {}),
        });
      }
    }
    // Validate direction; never reverse, splice, or move approved A/B pins.
    const start = steps[0][0], end = steps.at(-1)!.at(-1)!;
    const startError = distance(from, start), endError = distance(to, end);
    if (startError > 35 || endError > 35 ||
        startError + endError >= distance(from, end) + distance(to, start)) return;
    const signature = JSON.stringify(steps);
    const asMetric = (value: unknown) =>
      typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
    const summary = showProviderTotals ? (record(option?.properties) ?? record(option?.meta) ?? option) : null;
    const distanceMeters = asMetric(summary?.distance);
    const timeSeconds = asMetric(summary?.interval);
    if (!seen.has(signature)) {
      seen.add(signature);
      accepted.push({ id: i + 1, steps, ...(stepMetadata ? { stepMetadata } : {}),
        ...(distanceMeters !== undefined ? { distanceMeters } : {}),
        ...(timeSeconds !== undefined ? { timeSeconds } : {}) });
    }
  });
  return accepted;
}

const reply = (status: number, value: unknown) => Response.json(value, { status, headers: {
  "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
} });

export function isLongdoStaffCredential(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{12,128}$/.test(value);
}

export function createLongdoStaffRouteContract(options: {
  enabled?: string;
  entitlementConfirmed?: boolean;
  display?: "authorized-longdo";
  verifyOwner: VerifiedOwner;
  getServerCredential: () => string | undefined;
  fetchProvider?: typeof fetch;
  timeoutMs?: number;
  includeStepMetadata?: boolean;
  forwardShortestTrial?: boolean;
}) {
  return async (request: Request) => {
    if (options.enabled !== "1" || options.entitlementConfirmed !== true || options.display !== "authorized-longdo")
      return reply(404, { error: "unavailable" });
    if (request.method !== "POST") return reply(405, { error: "method" });
    try {
      if (!(await options.verifyOwner(request.headers)).ok) return reply(401, { error: "unauthorized" });
    } catch { return reply(401, { error: "unauthorized" }); }

    let input: Record<string, unknown> | null;
    try { input = record(await boundedJson(request, requestLimitBytes)); }
    catch { return reply(400, { error: "invalid" }); }
    if (!input || Object.keys(input).length !== 3 || !point(input.a) || !point(input.b) ||
        (input.direction !== "ab" && input.direction !== "ba") || distance(input.a, input.b) < 1)
      return reply(400, { error: "invalid" });

    if (options.forwardShortestTrial && input.direction !== "ab") return reply(403, { error: "direction" });
    const [from, to] = input.direction === "ab" ? [input.a, input.b] : [input.b, input.a];
    const controller = new AbortController();
    const timeout = Math.min(devDefaultMs, Math.max(10, options.timeoutMs || devDefaultMs));
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const key = options.getServerCredential();
      if (!isLongdoStaffCredential(key)) return reply(503, { error: "unavailable" });
      const url = new URL(endpoint);
      url.search = new URLSearchParams({
        flon: String(from[0]), flat: String(from[1]), tlon: String(to[0]), tlat: String(to[1]),
        mode: options.forwardShortestTrial ? "d" : "t", type: "1", locale: "th",
        maxresult: options.forwardShortestTrial ? "1" : String(maxAlternatives), key,
      }).toString();
      const work = async () => {
        const response = await (options.fetchProvider ?? fetch)(url, {
          method: "GET", credentials: "omit", cache: "no-store", redirect: "error", signal: controller.signal,
          headers: { Accept: "application/geo+json, application/json" },
        });
        if (!response.ok) throw Error("upstream");
        const payload = await boundedJson(response, maxBytes);
        if (options.forwardShortestTrial && Array.isArray(payload) && payload.length !== 1) throw Error("route-count");
        return candidates(payload, from, to, options.includeStepMetadata, options.forwardShortestTrial);
      };
      const guard = new Promise<never>((_, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(Error("timeout")); }, timeout);
      });
      const alternatives = await Promise.race([work(), guard]);
      return alternatives.length ? reply(200, { direction: input.direction, alternatives }) : reply(502, { error: "unverified_route" });
    } catch {
      // Never return/log the request URL, upstream error, credential or provider payload.
      return reply(502, { error: "unavailable" });
    } finally {
      clearTimeout(timer);
    }
  };
}
