import { ArrowLeftRight, Camera, Clock3, MapPin, Navigation, Plus, Sparkles } from "lucide-react";
import layout from "./DividedDetourEditor.module.css";
import { startTransition, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { calculateRoadSnappedRoute, extractDirectionalAdviceForEdit, generateAutoDetourAdvice, haversineDistanceKm, isAdviceOnDrawnRoute, selectRouteCornerWaypoints } from "@/lib/gis-utils";
import { matchApprovedNavigationAnchors } from "@/supabase/functions/_shared/google-maps-ordered-anchors";
import type { SplitDetourArea } from "@/lib/split-detour-api";
import { readRouteFile } from "@/lib/route-import";
import { RouteImportControl } from "./RouteImportControl";
import { ActionButton } from "@/components/admin/ui";
import { DetourPointPhotoInput } from "./DetourPointPhotoInput";
import type { DividedDetourDirectionDraft, DividedDetourDirectionPersistence } from "./divided-detour-direction-draft";
import { DividedDraftMapContext, localDraftPickMode, type DraftPick, type DraftVertex } from "./divided-detour-local-map";

type Num = number | string;
type XY = [number, number];
type Mode = "TWO_WAY" | "FORWARD_ONLY" | "REVERSE_ONLY";
type Side = "forward" | "reverse";
type PhysicalSide = "left" | "right";
type Point = "" | string;
type Endpoint = "start" | "end";
const photoCoordinates = (value?: string) => {
  const [lat="",lon=""] = (value ?? "").split(",");
  return [lat.trim(),lon.trim()];
};
export function nearestSplitInsertIndex(line: readonly XY[], target: XY): number | undefined {
  if (line.length < 2 || line.length >= 300) return undefined;
  const xScale = Math.cos(target[1] * Math.PI / 180);
  let winner: number | undefined, distance = Infinity;
  for (let i = 1; i < line.length; i++) {
    const a = line[i-1], b = line[i];
    const ax = (a[0]-target[0])*xScale, ay = a[1]-target[1];
    const dx = (b[0]-a[0])*xScale, dy = b[1]-a[1];
    const size = dx*dx+dy*dy;
    if (!size) continue;
    const scale = Math.max(0,Math.min(1,-(ax*dx+ay*dy)/size));
    const state = (ax+dx*scale)**2 + (ay+dy*scale)**2;
    if (state < distance) { distance=state; winner=i; }
  }
  return winner;
}
type EndpointInfo = { photo?: File; url?: string; note?: string; photoCoord?: string; area?: SplitDetourArea };
export type LocalDividedDetourDraft = { start: Point; end: Point; path: string; endpoints?: Partial<Record<Endpoint, EndpointInfo>>; routeNote?: string; guidance?: string; durationMinutes?: string; surfaceCondition?: string; googleMapsUrl?: string };
type Draft = LocalDividedDetourDraft;
type Geometry = Pick<Draft, "start" | "end" | "path">;
type Active = { session: number; side: Side; value: Draft; original: Geometry; past: Geometry[]; future: Geometry[] };
const geometryOf = ({ start, end, path }: Geometry): Geometry => ({ start, end, path });
const sameGeometry = (a: Geometry, b: Geometry) => a.start === b.start && a.end === b.end && a.path === b.path;
const addGeometryHistory = (active: Active, previous: Geometry, value: Draft): Active =>
  sameGeometry(previous, value) ? { ...active, value } :
    { ...active, value, past: [...active.past.slice(-49), previous], future: [] };
type MapState = {
  detourDirectionMode: Mode;
  startLat: Num; startLon: Num; endLat: Num; endLon: Num;
  revStartLat: Num; revStartLon: Num; revEndLat: Num; revEndLon: Num;
  draftCoordinates: XY[]; draftReverseCoordinates: XY[];
};
const captions = { forward: ["A → B", "ต้นทาง A", "ปลายทาง B"], reverse: ["B → A", "ต้นทาง B", "ปลายทาง A"] };
const coordinates = (text: string): XY | null => {
  const m = text.trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const lat = Number(m[1]), lon = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lon, lat] : null;
};
const anchor = (lat: Num, lon: Num) => coordinates(`${lat}, ${lon}`) ? `${lat}, ${lon}` : "";
const asLines = (line: XY[]) => line.slice(0, 300).map(([lon,lat]) => anchor(lat,lon)).filter(Boolean).join("\n");
const readLine = (text: string) => text.split("\n").map(x => x.trim()).filter(Boolean).map(coordinates);
export const previewEnabled = (flag: string | undefined, mode: string, form: string, id: string) =>
  flag === "1" && mode === "DETOUR" && form === "DIVIDED" && !id;
export const availableSides = (mode: Mode): Side[] =>
  mode === "TWO_WAY" ? ["forward", "reverse"] : mode === "REVERSE_ONLY" ? ["reverse"] : ["forward"];

export function getMapDraft(map: MapState, side: Side): Draft {
  const a = anchor(map.startLat, map.startLon), b = anchor(map.endLat, map.endLon);
  if (side === "forward") return { start: a, end: b, path: asLines(map.draftCoordinates) };
  if (map.detourDirectionMode === "REVERSE_ONLY") return { start: b, end: a, path: asLines(map.draftCoordinates) };
  return {
    start: anchor(map.revStartLat, map.revStartLon),
    end: anchor(map.revEndLat, map.revEndLon),
    path: asLines(map.draftReverseCoordinates),
  };
}

export function draftIsValid(data: Draft) {
  const line = readLine(data.path);
  return (!data.start || !!coordinates(data.start)) && (!data.end || !!coordinates(data.end))
    && (line.length === 0 || (line.length >= 2 && line.length <= 300 && line.every(Boolean)
      && !!coordinates(data.start) && !!coordinates(data.end)));
}

const validLine = (value: Draft): XY[] => {
  const parsed = readLine(value.path);
  const start = coordinates(value.start), end = coordinates(value.end);
  if (parsed.length) return start && end && parsed.length >= 2 && parsed.length <= 300 && parsed.every(Boolean) ? parsed as XY[] : [];
  return start && end ? [start, end] : [];
};
const lineText = (line: XY[]) => line.map(p => anchor(p[1], p[0])).join("\n");

const directionKey = (side: Side) => side === "forward" ? "ab" : "ba";
const samePoint = (a: XY, b: XY) => a[0] === b[0] && a[1] === b[1];

function safeStoredPhotoURL(value?: string): string | undefined {
  if (!value?.trim()) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.username && !url.password) return url.href;
  } catch { /* The authorized host provides normalized stored HTTPS media URLs. */ }
  return undefined;
}

export function importDividedDirectionDraft(input?: DividedDetourDirectionDraft): Draft {
  if (!input) return { start: "", end: "", path: "" };
  const endpoint = (key: Endpoint): EndpointInfo | undefined => {
    const value = input.endpoints[key];
    return value ? { photo: value.file, url: safeStoredPhotoURL(value.url), note: value.caption, photoCoord: value.photoCoord && anchor(value.photoCoord[1], value.photoCoord[0]), area: value.area } : undefined;
  };
  return {
    start: anchor(input.start[1], input.start[0]),
    end: anchor(input.end[1], input.end[0]),
    path: asLines(input.line),
    endpoints: { start: endpoint("start"), end: endpoint("end") },
    routeNote: input.routeNote, guidance: input.guidance,
    durationMinutes: input.durationMinutes?.toString(), surfaceCondition: input.surfaceCondition, googleMapsUrl: input.googleMapsUrl,
  };
}

function readyDirectionGeometry(value: Draft) {
  const start = coordinates(value.start), end = coordinates(value.end);
  const line = validLine(value);
  if (!start || !end || samePoint(start, end) || !value.path.trim() ||
      line.length < 2 || !samePoint(start, line[0]) || !samePoint(end, line.at(-1)!)) return null;
  return { start, end, line };
}

export function exportDividedDirectionDraft(value: Draft): DividedDetourDirectionDraft | null {
  const geometry = readyDirectionGeometry(value);
  if (!geometry) return null;
  const { start, end, line } = geometry;
  const endpoints: DividedDetourDirectionDraft["endpoints"] = {};
  for (const key of ["start", "end"] as const) {
    const stored = value.endpoints?.[key];
    if (!stored) continue;
    const file = stored.photo;
    const url = !file && safeStoredPhotoURL(stored.url) || undefined;
    const caption = stored.note?.trim() || undefined;
    const photoCoord = stored.photoCoord?.trim() ? coordinates(stored.photoCoord) : undefined;
    if (stored.photoCoord?.trim() && !photoCoord) return null;
    const area = stored.area && Object.fromEntries(Object.entries(stored.area).filter(([, value]) => value?.trim())
      .map(([name, value]) => [name, value.trim()]));
    const validArea = area && Object.keys(area).length ? area : undefined;
    if (file || url || caption || photoCoord || validArea) endpoints[key] = { file, url, caption, photoCoord: photoCoord || undefined, area: validArea };
  }
  const duration = value.durationMinutes?.trim();
  const durationMinutes = duration ? Number(duration) : undefined;
  const googleMapsUrl = value.googleMapsUrl?.trim() || undefined;
  if (durationMinutes !== undefined && (!/^\d+$/u.test(duration!) || !Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 1440)) return null;
  if (googleMapsUrl && (googleMapsUrl.length > 4096 || !matchApprovedNavigationAnchors(
    googleMapsUrl, [start[1], start[0]], [end[1], end[0]]))) return null;
  return { start, end, line, endpoints, routeNote: value.routeNote?.trim() || undefined,
    guidance: value.guidance?.trim() || undefined, durationMinutes, surfaceCondition: value.surfaceCondition?.trim() || undefined, googleMapsUrl };
}

export function updateLocalDraftVertex(value: Draft, event: DraftVertex): Draft {
  const path = validLine(value);
  const i = event.index;
  if (!Number.isInteger(i) || path.length < 2 ||
     (event.kind === "insert" ? i <= 0 || i >= path.length : i < 0 || i >= path.length)) return value;
  const next = [...path];
  if (event.kind === "delete") {
    if (i === 0 || i === path.length - 1) return value;
    next.splice(i, 1);
  } else {
    if (!anchor(event.coord[1], event.coord[0])) return value;
    if (event.kind === "insert") {
      if (path.length >= 300) return value;
      next.splice(i, 0, event.coord);
    } else {
      next[i] = event.coord;
      if (i === 0) value = { ...value, start: anchor(event.coord[1], event.coord[0]) };
      if (i === path.length - 1) value = { ...value, end: anchor(event.coord[1], event.coord[0]) };
    }
  }
  return { ...value, path: lineText(next) };
}

export function updateLocalDraftPin(value: Draft, key: "start" | "end", lat: number, lon: number): Draft {
  const picked = anchor(lat, lon);
  if (!picked) return value;
  const path = validLine(value);
  if (path.length >= 2) path[key === "start" ? 0 : path.length - 1] = [lon, lat];
  return { ...value, [key]: picked, ...(path.length >= 2 ? { path: lineText(path) } : {}) };
}

const inputStyle = "w-full min-h-11 min-w-0 rounded-md border border-surface bg-surface-card px-2 py-1.5 text-sm text-slate-100";
const buttonStyle = "min-h-11 rounded-md border border-surface px-2.5 py-1.5 text-left text-sm font-bold text-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400";

function LocalEndpointPhoto({ file, label, practice }: { file: File; label: string; practice: boolean }) {
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const img = ref.current;
    if (!img) return;
    const url = URL.createObjectURL(file);
    img.src = url;
    return () => { img.removeAttribute("src"); URL.revokeObjectURL(url); };
  }, [file]);
  // A local Blob is never sent to a server optimizer.
  return <img ref={ref} alt={`${practice ? "พรีวิวรูป" : "รูปที่เลือก"} ${label}`} className="max-h-24 max-w-full rounded object-contain" />;
}

function LocalEndpointInfo({ label, value, update, controlled, onPickPhoto, pickFrom, showMetadata }: {
  onPickPhoto?: () => void; pickFrom?: string; showMetadata?: boolean;
  label: string; value: EndpointInfo; update: (patch: EndpointInfo) => void; controlled: boolean;
}) {
  const [error, setError] = useState(false);
  const [lat,lon] = photoCoordinates(value.photoCoord);
  const writePhoto = (a: string,b: string) => update({photoCoord:a || b ? `${a}, ${b}` : undefined});
  const pickPhoto: React.ChangeEventHandler<HTMLInputElement> = e => {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = "";
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size <= 0 || file.size > (controlled ? 2 * 1024 * 1024 : 5_000_000)) {
      setError(true);
      return;
    }
    setError(false);
    update({ photo: file, url: undefined });
  };
  return <div className="min-w-0 space-y-3">
    {showMetadata && <fieldset className={layout.card}>
      <legend className={layout.legend}>พิกัดและพื้นที่{label}</legend>
      <div className="flex flex-wrap gap-2">
        <ActionButton className="min-h-11" disabled={!pickFrom || !coordinates(pickFrom)} onClick={() => update({ photoCoord: pickFrom })}>ดึงพิกัดจากหมุด{label}</ActionButton>
        {onPickPhoto && <ActionButton className="min-h-11" onClick={onPickPhoto}>ปักหมุดภาพบนแผนที่</ActionButton>}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label>ละติจูด (Lat)<input aria-label={`ละติจูดรูป${label}`} className={inputStyle} inputMode="decimal" maxLength={32} value={lat} onChange={e => writePhoto(e.currentTarget.value,lon)} /></label>
        <label>ลองจิจูด (Lon)<input aria-label={`ลองจิจูดรูป${label}`} className={inputStyle} inputMode="decimal" maxLength={32} value={lon} onChange={e => writePhoto(lat,e.currentTarget.value)} /></label>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {([["subdistrict", "ตำบล"], ["district", "อำเภอ"], ["province", "จังหวัด"]] as const).map(([key, name]) => (
          <label key={key}>{name}<input className={inputStyle} maxLength={120} value={value.area?.[key] ?? ""}
            onChange={e => update({ area: {...value.area,[key]:e.currentTarget.value} })} /></label>
        ))}
      </div>
    </fieldset>}
    <fieldset className={layout.card}>
      <legend className={layout.legend}>ภาพถ่ายประกอบและคำอธิบาย · {label}</legend>
      {controlled ? <DetourPointPhotoInput label={value.photo || value.url ? "เปลี่ยนรูป" : `แนบภาพ${label}`} ariaLabel={`รูป${label}`}
          compact onChange={pickPhoto} />
        : <label>รูป{label}<input type="file" accept="image/png,image/jpeg,image/webp" className={inputStyle} onChange={pickPhoto} /></label>}
      {error && <p role="alert" className="text-xs text-amber-600">เลือกไฟล์ PNG, JPEG หรือ WebP ขนาดไม่เกิน {controlled ? 2 : 5} MB</p>}
      {(value.photo || value.url) && <div className="space-y-1">
        {value.photo ? <>
          <LocalEndpointPhoto file={value.photo} label={label} practice={!controlled} />
          <p className="break-all text-xs">{value.photo.name}</p>
        </>
          : <img src={value.url} referrerPolicy="no-referrer" alt={`รูปที่บันทึกไว้ ${label}`} className="max-h-24 max-w-full rounded object-contain" />}
        <button type="button" className={buttonStyle} onClick={() => { update({ photo: undefined, url: undefined }); setError(false); }}>ลบรูป{label}</button>
      </div>}
      <label className="block">จุดสังเกตหรือคำอธิบาย
        <input aria-label={`คำบรรยาย${label}`} className={inputStyle} maxLength={160} value={value.note ?? ""} onChange={e => update({note:e.currentTarget.value})} />
      </label>
    </fieldset>
  </div>;
}

export type SplitRouteServices = {
  snap: typeof calculateRoadSnappedRoute;
  advice: typeof generateAutoDetourAdvice;
};

const legacyRouteServices: SplitRouteServices = { snap: calculateRoadSnappedRoute, advice: generateAutoDetourAdvice };

async function snapActivePath(services: SplitRouteServices, start: XY, end: XY, via: XY[]) {
  const line = await services.snap(start, end, via);
  if (line.length < 2 || line.length > 300 || !isAdviceOnDrawnRoute([start, end], [line[0], line.at(-1)!]))
    throw new Error("แนวที่คำนวณไม่ตรงกับหมุดหรือมีจุดเกินกำหนด ไม่ได้แทนแนวเดิม");
  // Same 12 m matching tolerance as the existing route alignment helper.
  if (via.some(point => !line.some(vertex => haversineDistanceKm(point, vertex) <= 0.012)))
    throw new Error("แนวที่คำนวณไม่ผ่านจุดดัดที่เลือก ไม่ได้แทนแนวเดิม");
  const path = lineText([start, ...line.slice(1, -1), end]);
  if (!readyDirectionGeometry({ start: anchor(start[1], start[0]), end: anchor(end[1], end[0]), path }))
    throw new Error("แนวเส้นไม่สมบูรณ์");
  return { path };
}
function roadVertexVia(line: XY[], event: DraftVertex): XY[] {
  const interior = line.slice(1,-1);
  if (interior.length <= 20) return interior;
  if (event.kind === "delete") return selectRouteCornerWaypoints(line, 12);
  const pivot = event.index;
  return [...selectRouteCornerWaypoints(line.slice(0,pivot+1), 8), line[pivot],
    ...selectRouteCornerWaypoints(line.slice(pivot), 8)];
}

export function DividedDetourLocalEditor({ map, persistence, onEditingChange, routeServices = legacyRouteServices }: {
  map: MapState;
  persistence?: DividedDetourDirectionPersistence;
  routeServices?: SplitRouteServices | null;
  onEditingChange?: (editing: boolean) => void;
}) {
  const editorId = useId();
  const [active, setActive] = useState<Active | null>(null);
  const [photoTab,setPhotoTab] = useState<Endpoint>("start");
  const [saved, setSaved] = useState<Partial<Record<Side, Draft>>>({});
  const [saveState, setSaveState] = useState<{ busy: boolean; error?: string }>({ busy: false });
  const editing = active !== null;
  useEffect(() => {
    onEditingChange?.(editing);
    return () => onEditingChange?.(false);
  }, [editing, onEditingChange]);
  const requestInFlight = useRef(false);
  const editorSession = useRef(0);
  const toolPending = useRef(false);
  const [tool, setTool] = useState<{ busy: boolean; message?: string }>({ busy: false });
  const [lastConfirmed, setLastConfirmed] = useState<Side | null>(null);
  const [chosenSide, setChosenSide] = useState<PhysicalSide | "">("");
  const directions = availableSides(map.detourDirectionMode);
  const opposite = (side: PhysicalSide): PhysicalSide => side === "left" ? "right" : "left";
  const savedSide = directions[0] === "reverse" ? persistence?.drafts.ba?.roadSide :
    persistence?.drafts.ab?.roadSide ?? (persistence?.drafts.ba?.roadSide ? opposite(persistence.drafts.ba.roadSide) : undefined);
  const effectiveSide = savedSide ?? (chosenSide || (persistence ? directions[0] === "reverse" ? "right" : "left" : ""));
  const physicalSide = (side: Side) => effectiveSide
    ? (directions.length === 2 && side === "reverse" ? opposite(effectiveSide) : effectiveSide) : undefined;
  const sideLabel = (side: Side) => physicalSide(side) === "left" ? "ซ้ายทาง" : physicalSide(side) === "right" ? "ขวาทาง" : "ยังไม่ระบุฝั่ง";
  const [deletingVertices, setDeletingVertices] = useState(false);
  const bridge = useContext(DividedDraftMapContext);
  const setOverlay = bridge?.setOverlay, setMode = bridge?.setMode;
  const mapMode = bridge?.mode, picked = bridge?.picked;
  const pending = useRef<{ endpoint: Endpoint | "vertex"; before?: DraftPick | null; photo?: boolean } | null>(null);
  const beginPick = (endpoint: "start" | "end", photo = false) => {
    pending.current = { endpoint, before: picked, photo };
    setMode?.(localDraftPickMode);
  };
  const close = () => {
    if (requestInFlight.current) return;
    editorSession.current++;
    toolPending.current = false;
    setTool({ busy: false });
    setSaveState({ busy: false });
    if (pending.current && mapMode === localDraftPickMode) setMode?.(null);
    pending.current = null;
    setDeletingVertices(false);
    setSwapPending(false);
    setActive(null);
  };
  const fieldBefore = useRef<Geometry | null>(null);
  const editGeometry = useCallback((update: (value: Draft) => Draft) => {
    setActive(current => current ? addGeometryHistory(current, geometryOf(current.value), update(current.value)) : current);
  }, []);
  const persisted = Boolean(persistence);
  const [useRoadMode, setRoadMode] = useState(persisted);
  const roadMode = useRoadMode && Boolean(routeServices);
  const [swapPending, setSwapPending] = useState(false);
  const runDirectionalTool = useCallback(async (
    run: (value: Draft, side: Side) => Promise<Partial<Draft>>,
    success: string,
  ) => {
    if (!active || !persisted || toolPending.current || requestInFlight.current) return;
    const { session, side, value } = active;
    toolPending.current = true;
    if (pending.current && mapMode === localDraftPickMode) setMode?.(null);
    pending.current = null;
    setTool({ busy: true });
    try {
      const patch = await run(value, side);
      if (editorSession.current !== session) return;
      setActive(current => current?.session === session
        && sameGeometry(current.value, value)
        && (patch.guidance === undefined || current.value.guidance === value.guidance)
        ? addGeometryHistory(current, geometryOf(current.value), { ...current.value, ...patch }) : current);
      setTool({ busy: false, message: success });
    } catch (error) {
      if (editorSession.current === session) {
        // Leaflet moves its handle immediately during a drag. Repaint from
        // the unchanged active draft when the provider rejects the movement.
        setActive(current => current?.session === session ? { ...current } : current);
        setTool({ busy: false, message: error instanceof Error ? error.message : "ดำเนินการไม่สำเร็จ กรุณาลองใหม่" });
      }
    } finally {
      if (editorSession.current === session) toolPending.current = false;
    }
  }, [active, mapMode, persisted, setMode]);
  const onVertex = useCallback((event: DraftVertex) => {
    if (requestInFlight.current || toolPending.current) return;
    if (!persisted || !roadMode) {
      editGeometry(value => updateLocalDraftVertex(value, event));
      return;
    }
    void runDirectionalTool(async value => {
      const draft = readyDirectionGeometry(value);
      if (!draft) throw new Error("ยืนยันแนวเส้นของทิศนี้ก่อนดัดตามถนน");
      if (event.index < 1 || event.index >= draft.line.length - (event.kind === "insert" ? 0 : 1))
        throw new Error("ใช้เครื่องมือเลือกหมุดหากต้องการย้ายต้นทางหรือปลายทาง");
      const updated = updateLocalDraftVertex(value,event);
      if (updated.path === value.path) return {};
      if (!routeServices) throw new Error("ยังไม่ได้เปิดบริการคำนวณตามถนน");
      return snapActivePath(routeServices, draft.start,draft.end,roadVertexVia(validLine(updated),event));
    }, "คำนวณจุดดัดตามถนนให้ทิศนี้แล้ว ตรวจแนวเส้นก่อนบันทึก");
  }, [editGeometry, roadMode, persisted, routeServices, runDirectionalTool]);
  const savedPhoto = Boolean(active?.value.endpoints?.start?.url || active?.value.endpoints?.end?.url);
  const canSwap = Boolean(active && readyDirectionGeometry(active.value) && !savedPhoto);
  const swap = () => {
    if (!canSwap || requestInFlight.current || toolPending.current) return;
    if (pending.current && mapMode === localDraftPickMode) setMode?.(null);
    pending.current = null;
    setSwapPending(false);
    setActive(current => {
      if (!current || current.value.endpoints?.start?.url || current.value.endpoints?.end?.url) return current;
      const draft = readyDirectionGeometry(current.value);
      if (!draft) return current;
      const value = { ...current.value, start: current.value.end, end: current.value.start,
        path: lineText([...draft.line].reverse()),
        endpoints: { start: current.value.endpoints?.end, end: current.value.endpoints?.start },
        guidance: undefined, durationMinutes: undefined, googleMapsUrl: undefined };
      return { ...current, value, original: geometryOf(value), past: [], future: [] };
    });
    setTool({busy:false,message:"สลับหมุดเฉพาะทิศนี้แล้ว ตรวจเส้นและกรอกคำแนะนำ เวลา และลิงก์ใหม่ก่อนบันทึก"});
  };

  const restoreOrHistory = (direction: "undo" | "redo" | "restore") => {
    setDeletingVertices(false);
    setActive(current => {
      if (!current) return current;
      if (direction === "restore") return addGeometryHistory(current, geometryOf(current.value),
        { ...current.value, ...current.original });
      const source = direction === "undo" ? current.past : current.future;
      const target = source.at(-1);
      if (!target) return current;
      const opposite = [...(direction === "undo" ? current.future : current.past), geometryOf(current.value)];
      return { ...current, value: { ...current.value, ...target },
        past: direction === "undo" ? source.slice(0, -1) : opposite,
        future: direction === "undo" ? opposite : source.slice(0, -1) };
    });
  };

  useEffect(() => {
    const request = pending.current;
    if (!request) return;
    if (picked && picked !== request.before && picked.mode === localDraftPickMode) {
      pending.current = null;
      if (request.endpoint === "vertex") {
        const coord: XY = [picked.lon,picked.lat];
        const index = active ? nearestSplitInsertIndex(validLine(active.value),coord) : undefined;
        if (index !== undefined) onVertex({kind:"insert",index,coord});
        setMode?.(null);
        return;
      }
      const endpoint = request.endpoint;
      if (request.photo) startTransition(() => setActive(current => current && ({
        ...current, value: { ...current.value, endpoints: { ...current.value.endpoints,
          [endpoint]: { ...current.value.endpoints?.[endpoint], photoCoord: anchor(picked.lat, picked.lon) } } },
      })));
      else startTransition(() => editGeometry(value => updateLocalDraftPin(value, endpoint, picked.lat, picked.lon)));
    } else if (mapMode !== localDraftPickMode) pending.current = null;
  }, [picked,mapMode,editGeometry,active,onVertex,setMode]);

  useEffect(() => {
    if (!active || !setOverlay || saveState.busy) return;
    const marks = (["start", "end"] as const).flatMap((end, index) => {
      const point = coordinates(active.value[end]);
      return point ? [{ lat: point[1], lon: point[0], label: active.side === "forward" ? (index === 0 ? "A" : "B") : (index === 0 ? "B" : "A"), mode: localDraftPickMode }] : [];
    });
    setOverlay({
      channel: active.side === "reverse" && map.detourDirectionMode === "TWO_WAY" ? "reverse" : "primary",
      line: validLine(active.value), markers: marks, vertex: onVertex, clickDeletes: deletingVertices,
      holdTouchVertexRedraw: persisted,
    });
    return () => setOverlay(null);
  }, [active, deletingVertices, map.detourDirectionMode, onVertex, persisted, saveState.busy, setOverlay]);

  useEffect(() => () => {
    if (pending.current) { pending.current = null; setMode?.(null); }
  }, [setMode]);
  const open = (side: Side) => {
    setPhotoTab("start");
    setLastConfirmed(null);
    setSwapPending(false);
    setRoadMode(Boolean(persistence));
    const value = persistence ? importDividedDirectionDraft(persistence.drafts[directionKey(side)])
      : saved[side] ?? getMapDraft(map, side);
    fieldBefore.current = null;
    toolPending.current = false;
    setTool({ busy: false });
    setActive({ session: ++editorSession.current, side, value, original: geometryOf(value), past: [], future: [] });
  };
  const write = (key: "start" | "end" | "path" | "routeNote" | "guidance" | "durationMinutes" | "surfaceCondition" | "googleMapsUrl", input: string) =>
    setActive(current => {
      if (!current) return current;
      const currentValue = current.value;
      let value = { ...currentValue, [key]: input };
      if (key === "start" || key === "end") {
        const chosen = coordinates(input);
        const parsed = readLine(currentValue.path);
        if (chosen && parsed.length >= 2 && parsed.length <= 300 && parsed.every(Boolean)) {
          parsed[key === "start" ? 0 : parsed.length - 1] = chosen;
          value = { ...value, path: lineText(parsed as XY[]) };
        }
      }
      return { ...current, value };
    });
  const startFieldChange = () => { if (active) fieldBefore.current = geometryOf(active.value); };
  const finishFieldChange = () => {
    const before = fieldBefore.current;
    fieldBefore.current = null;
    if (before) setActive(current => current ? addGeometryHistory(current, before, current.value) : current);
  };
  const addMidpoint = () => {
    if (!active) return;
    const line = validLine(active.value);
    if (line.length < 2) return;
    const index = Math.floor(line.length / 2);
    const [a,b] = [line[index-1],line[index]];
    if (samePoint(a,b)) return;
    onVertex({kind:"insert",index,coord:[(a[0]+b[0])/2,(a[1]+b[1])/2]});
  };
  const updateInfo = (end: Endpoint, patch: EndpointInfo) => setActive(current => current ? {
    ...current, value: { ...current.value, endpoints: { ...current.value.endpoints,
      [end]: { ...current.value.endpoints?.[end], ...patch } } },
  } : current);
  const completeDraft = persistence && active ? exportDividedDirectionDraft(active.value) : null;
  const analyzeDirection = () => runDirectionalTool(async (value, side) => {
    const draft = readyDirectionGeometry(value);
    if (!draft) throw new Error("กรุณาตรวจหมุดและยืนยันแนวเส้นของทิศนี้ก่อนวิเคราะห์คำแนะนำ");
    const reverse = side === "reverse";
    if (!routeServices) throw new Error("ยังไม่ได้เปิดบริการวิเคราะห์คำแนะนำ");
    const description = await routeServices.advice(
      reverse ? draft.end : draft.start, reverse ? draft.start : draft.end,
      reverse ? [] : draft.line, undefined, [], reverse ? draft.line : undefined,
      reverse ? "REVERSE_ONLY" : "FORWARD_ONLY",
    );
    const result = extractDirectionalAdviceForEdit(description);
    const guidance = (reverse ? result.reverse : result.forward).trim();
    if (!guidance || !result.hasBoth || guidance.length > 2000) {
      throw new Error("คำแนะนำเกินขนาดหรือไม่สมบูรณ์ ไม่ได้แทนข้อความเดิม");
    }
    return { guidance };
  }, "ตรวจและแก้คำแนะนำของทิศนี้ก่อนบันทึก");

  const calculateDirection = () => runDirectionalTool(async value => {
    const start = coordinates(value.start), end = coordinates(value.end);
    if (!start || !end || samePoint(start, end)) throw new Error("ต้องกำหนดหมุดต้นทางและปลายทางคนละจุด");
    const draft = readyDirectionGeometry(value);
    const via = draft ? draft.line.slice(1, -1) : [];
    if (via.length > 20) throw new Error("แนวเส้นมีจุดมากเกินกว่าที่ส่งคำนวณตามถนนได้โดยไม่ทิ้งจุด");
    if (!routeServices) throw new Error("ยังไม่ได้เปิดบริการคำนวณตามถนน");
    return snapActivePath(routeServices, start, end, via);
  }, "คำนวณแนวเส้นของทิศนี้แล้ว ตรวจบนแผนที่ก่อนบันทึก");

  const importDirection: React.ChangeEventHandler<HTMLInputElement> = event => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    void runDirectionalTool(async value => {
      const features = await readRouteFile(file);
      const line = features.length === 1 ? features[0].coords : [];
      if (line.length < 2 || line.length > 300) throw new Error("เลือกไฟล์ที่มีแนวเดียวและมีจุด 2–300 จุด");
      const first = line[0], last = line.at(-1)!;
      const start = coordinates(value.start), end = coordinates(value.end);
      if ((value.start && (!start || !samePoint(start, first))) || (value.end && (!end || !samePoint(end, last)))) {
        throw new Error("แนวไฟล์ไม่เริ่มและจบตามหมุดของทิศนี้ ไม่กลับทิศหรือย้ายหมุดอัตโนมัติ");
      }
      const patch = { start: anchor(first[1], first[0]), end: anchor(last[1], last[0]), path: lineText(line) };
      if (!readyDirectionGeometry({ ...value, ...patch })) throw new Error("แนวเส้นไม่สมบูรณ์");
      return patch;
    }, "นำเข้าเฉพาะแนวเส้นทิศนี้แล้ว ตรวจบนแผนที่ก่อนบันทึก");
  };

  const saveCurrent = async () => {
    if (!active || requestInFlight.current || toolPending.current) return;
    if (!persistence) {
      if (!draftIsValid(active.value)) return;
      setSaved(previous => ({ ...previous, [active.side]: active.value }));
      close();
      return;
    }
    if (!completeDraft) return;
    if (pending.current && mapMode === localDraftPickMode) setMode?.(null);
    pending.current = null;
    requestInFlight.current = true;
    setSaveState({ busy: true });
    try {
      const result = await persistence.saveDirection(directionKey(active.side), { ...completeDraft, roadSide: physicalSide(active.side) });
      requestInFlight.current = false;
      if (result.ok === true) {
        setLastConfirmed(active.side);
        close();
      } else setSaveState({ busy: false, error: result.message || "ยังยืนยันการบันทึกทิศนี้ไม่ได้" });
    } catch {
      requestInFlight.current = false;
      setSaveState({ busy: false, error: "ยังยืนยันการบันทึกทิศนี้ไม่ได้ โปรดตรวจสถานะก่อนลองใหม่" });
    }
  };
  const desc = active ? captions[active.side] : null;
  const pointLetters = active?.side === "reverse" ? ["B","A"] : ["A","B"];
  const photoIndex = photoTab === "start" ? 0 : 1;
  const pickVertex = () => {
    pending.current={endpoint:"vertex",before:picked};
    setMode?.(localDraftPickMode);
  };
  const lineSize = active ? validLine(active.value).length : 0;
  const editorHeading = persistence ? "จัดการทางเลี่ยงแยกฝั่ง" : "แก้ร่างทางเลี่ยงแยกฝั่ง";
  return (
    <section aria-label={editorHeading} className="space-y-2 rounded-xl border border-surface bg-surface-panel p-3">
      <h3 className="text-sm font-bold text-slate-100">{editorHeading}</h3>
      <p className="text-xs text-slate-300">{persistence
        ? "เลือกและตรวจหมุด รูป และแนวเส้นทีละทิศ การบันทึกทิศหนึ่งไม่เปลี่ยนอีกทิศ"
        : "พรีวิวสำหรับฝึกแก้แยกทิศ ร่างอยู่ในหน้านี้เท่านั้น ไม่เผยแพร่หรือบันทึกขึ้นระบบ และหายเมื่อออกจากโหมดนี้"}</p>
      <label className="block text-sm text-slate-200">ฝั่งถนนจริงของทิศ {captions[directions[0]][0]}
        <select className={inputStyle} value={effectiveSide} disabled={active !== null || Boolean(savedSide)}
          onChange={e => setChosenSide(e.currentTarget.value as PhysicalSide | "")}>
          <option value="">ระบุฝั่งตามสภาพถนนจริง</option>
          <option value="left">ซ้ายทาง</option><option value="right">ขวาทาง</option>
        </select>
      </label>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {directions.map(side => {
          const current = persistence ? importDividedDirectionDraft(persistence.drafts[directionKey(side)]) : saved[side];
          return <div key={side} className="min-w-0 rounded-lg border border-surface p-2">
            <button type="button" className={buttonStyle} disabled={active !== null || !effectiveSide}
              aria-controls={active?.side === side ? editorId : undefined} aria-expanded={active?.side === side}
              onClick={() => open(side)}>
              {sideLabel(side)} · {captions[side][0]}
            </button>
            <p className="mt-1 text-xs text-slate-300">
              {[current?.start, current?.end].filter(Boolean).length}/2 หมุด · {Object.values(current?.endpoints ?? {}).filter(entry => entry.photo || entry.url).length}/2 รูป
            </p>
            {!persistence && saved[side] && <p className="mt-1 text-xs text-slate-300">เก็บร่างในหน้านี้แล้ว</p>}
          </div>;
        })}
      </div>
      {persistence && lastConfirmed && <p role="status" className="text-xs text-slate-100">
        บันทึกทิศ {captions[lastConfirmed][0]} แล้ว
      </p>}
      {active && desc && (
        <section id={editorId} data-split-detour-editor aria-label={`${persistence ? "แผงแก้ไขทิศ" : "แผงแก้ร่างทิศ"} ${desc[0]}`} onKeyDown={e => {
          if (e.key === "Escape") { e.preventDefault(); close(); }
        }} className="space-y-2 rounded-lg border border-amber-400/60 bg-surface-card p-3">
          <h4 className="text-sm font-bold text-slate-100">{sideLabel(active.side)} · {desc[0]}</h4>
          <fieldset disabled={saveState.busy || tool.busy} className="min-w-0 space-y-2">
          {persistence && <div className="space-y-2">
            <ActionButton className="min-h-11" disabled={!canSwap} onClick={() => setSwapPending(true)}><ArrowLeftRight size={16} aria-hidden="true" /> สลับ A ↔ B</ActionButton>
            {savedPhoto && <p className="text-xs text-slate-300">สลับไม่ได้เมื่อมีรูปที่บันทึกไว้ รูปและข้อมูลเดิมยังอยู่ครบ</p>}
            {swapPending && canSwap && <fieldset className="space-y-2 rounded-lg border border-amber-600 p-2">
              <legend className="text-sm font-semibold">ยืนยันสลับเฉพาะทิศ {desc[0]}</legend>
              <p className="text-xs">ย้ายรายละเอียดและรูปที่ยังไม่บันทึกไปกับหมุด ล้างคำแนะนำ เวลาเดินทาง และลิงก์ที่อนุมัติไว้ ทิศที่เลือกและอีกฝั่งจะไม่เปลี่ยน</p>
              <ActionButton className="min-h-11" onClick={swap}>ยืนยันการสลับหมุด</ActionButton>
              <ActionButton className="min-h-11" onClick={() => setSwapPending(false)}>ไม่สลับ</ActionButton>
            </fieldset>}
          </div>}
          <div className="grid gap-3" aria-label="หมุดต้นทางและปลายทางของฝั่งนี้">
            {(["start","end"] as const).map((point,i)=><div className={layout.card} key={point}>
              <div className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2 font-bold">
                  <span className={i===0 ? layout.start : layout.end}>{pointLetters[i]}</span>
                  {i===0 ? "จุดเริ่มต้น" : "จุดสิ้นสุด"}
                </span>
                {bridge && <button type="button" className={buttonStyle} onClick={()=>beginPick(point)}>เลือกจุด {pointLetters[i]}</button>}
              </div>
              <input aria-label={`${desc[i+1]} (ละติจูด, ลองจิจูด)`} placeholder="วางพิกัดจาก Google Maps" className={inputStyle}
                value={active.value[point]} onFocus={startFieldChange} onBlur={finishFieldChange} onChange={e=>write(point,e.currentTarget.value)} />
            </div>)}
          </div>
          <section className={layout.card} aria-label="พิกัด พื้นที่ จุดสังเกต และภาพแยกตามจุด">
            <h5 className={layout.heading}><Camera size={17} aria-hidden="true" /> พิกัด พื้นที่ จุดสังเกต และภาพแยกตามจุด A / B</h5>
            <div className={layout.pointPicker} role="group" aria-label="เลือกจุดเพื่อกรอกข้อมูลภาพ">
              {(["start","end"] as const).map((point,i)=><button type="button" key={point} aria-pressed={photoTab===point}
                className={buttonStyle} onClick={()=>setPhotoTab(point)}>จุด {pointLetters[i]} ({i===0 ? "ต้นทาง" : "ปลายทาง"})</button>)}
            </div>
            <LocalEndpointInfo key={photoTab} controlled={!!persistence} showMetadata={persistence?.metadataFields}
              pickFrom={active.value[photoTab]} onPickPhoto={bridge?()=>beginPick(photoTab,true):undefined}
              label={desc[photoIndex+1]} value={active.value.endpoints?.[photoTab]??{}} update={patch=>updateInfo(photoTab,patch)} />
          </section>
          <fieldset className={layout.routeTools}>
            <legend className={layout.legend}>จัดการเส้นบนแผนที่</legend>
            {persistence && !routeServices && <p className="text-xs">ยังไม่เปิดคำนวณตามถนนและวิเคราะห์คำแนะนำอัตโนมัติ ใช้การดัดเส้นอิสระและกรอกคำแนะนำเองได้</p>}
            {persistence && <fieldset className={layout.card}>
              <legend className={layout.legend}>หาแนวเส้นทางอัตโนมัติ</legend>
              <ActionButton variant="primary" className="min-h-11 w-full" disabled={!routeServices || lineSize < 2} onClick={()=>void calculateDirection()}>
                <Navigation size={15} aria-hidden="true" /> คำนวณตามถนน
              </ActionButton>
            </fieldset>}
            {persistence && <fieldset className={layout.card}>
              <legend className={layout.legend}>แนวเส้นบนแผนที่</legend>
              <div className="flex flex-wrap gap-2" role="group" aria-label="โหมดแก้แนวเส้นทิศนี้">
                <ActionButton className="min-h-11" active={roadMode} aria-pressed={roadMode} disabled={!routeServices}
                  onClick={()=>{setRoadMode(true);setDeletingVertices(false);}}>โหมดตามถนน</ActionButton>
                <ActionButton className="min-h-11" active={!roadMode} aria-pressed={!roadMode}
                  onClick={()=>{setRoadMode(false);setDeletingVertices(false);}}>ดัดเส้นอิสระ</ActionButton>
              </div>
            </fieldset>}
            <fieldset className={layout.card}>
              <legend className={layout.legend}>เครื่องมือปรับจุดดัดเส้น</legend>
              <div className="flex flex-wrap gap-2">
                <ActionButton className="min-h-11" disabled={lineSize<2 || lineSize>=300} onClick={addMidpoint}>เพิ่มจุดกึ่งกลางอัตโนมัติ</ActionButton>
                {bridge && <ActionButton className="min-h-11" disabled={lineSize<2 || lineSize>=300} onClick={pickVertex}>
                  <Plus size={15} aria-hidden="true" /> เพิ่มจุดดัดเส้น
                </ActionButton>}
                {bridge && <ActionButton className="min-h-11" variant="danger" aria-pressed={deletingVertices} active={deletingVertices}
                  disabled={lineSize<3} onClick={()=>setDeletingVertices(!deletingVertices)}>ลบจุดดัด</ActionButton>}
                {persistence && lineSize===2 && !active.value.path.trim() && <ActionButton className="min-h-11"
                  onClick={()=>editGeometry(value=>({...value,path:lineText(validLine(value))}))}>ใช้เส้นตรงระหว่างหมุด</ActionButton>}
              </div>
              {deletingVertices && <p role="status" className="text-xs">แตะจุดดัดที่ต้องการลบบนแผนที่ โดยไม่ลบหมุดต้นทางหรือปลายทาง</p>}
            </fieldset>
            <fieldset className={layout.card}>
              <legend className={layout.legend}>ย้อนกลับและคืนแนวเส้น</legend>
              <div className="flex flex-wrap gap-2">
                <ActionButton className="min-h-11" disabled={!active.past.length} onClick={()=>restoreOrHistory("undo")}>ย้อนกลับ</ActionButton>
                <ActionButton className="min-h-11" disabled={!active.future.length} onClick={()=>restoreOrHistory("redo")}>ทำซ้ำ</ActionButton>
                <ActionButton className="min-h-11" disabled={sameGeometry(active.original,active.value)} onClick={()=>restoreOrHistory("restore")}>คืนค่าแนวเดิม</ActionButton>
              </div>
            </fieldset>
          </fieldset>
          {persistence && <RouteImportControl onImportFile={importDirection} />}
          <details className="space-y-2 rounded-lg border border-surface p-2">
            <summary className="min-h-11 cursor-pointer py-2 text-sm font-bold text-slate-100">กรอกพิกัดแนวเส้นเพิ่มเติม</summary>
            <button type="button" className={buttonStyle} onClick={() => editGeometry(value => ({ ...value, ...getMapDraft(map, active.side) }))}>
              คัดลอกหมุดและแนวเส้นทิศนี้จากเครื่องมือแผนที่
            </button>
            <label className="block text-sm text-slate-200">{persistence ? "พิกัดแนวเส้น" : "แนวเส้นร่าง"} (ละติจูด, ลองจิจูด แยกบรรทัด)
              <textarea className={inputStyle} rows={4} maxLength={14000} value={active.value.path}
                onFocus={startFieldChange} onBlur={finishFieldChange}
                onChange={e => write("path", e.currentTarget.value)} />
            </label>
          </details>
          <label className="block text-sm text-slate-200">หมายเหตุสำหรับทิศนี้
            <textarea className={inputStyle} rows={2} maxLength={300} value={active.value.routeNote ?? ""}
              onChange={e => write("routeNote", e.currentTarget.value)} />
          </label>
          <fieldset className={layout.guidance}>
            <legend className={layout.legend}>คำแนะนำสำหรับประชาชน · {desc[0]}</legend>
            {persistence && <ActionButton className={`min-h-11 ${layout.analyze}`} disabled={!routeServices || !readyDirectionGeometry(active.value)} variant="primary" onClick={() => void analyzeDirection()}>
              <Sparkles size={16} aria-hidden="true" /> วิเคราะห์คำแนะนำ
            </ActionButton>}
            <label className="block">
              <span className="sr-only">{persistence ? "คำแนะนำการเดินทางทิศนี้" : "คำแนะนำการเดินทางทิศนี้ (ร่าง)"}</span>
              <textarea className={inputStyle} rows={6} maxLength={2000} value={active.value.guidance ?? ""}
                onChange={e => write("guidance", e.currentTarget.value)} />
            </label>
          </fieldset>
          {persistence?.metadataFields && <fieldset className={layout.guidance}>
            <legend className={layout.legend}>เวลา สภาพทาง และลิงก์นำทาง · {desc[0]}</legend>
            <div className={layout.card}><label className={layout.heading}><Clock3 size={16} aria-hidden="true" /> เวลาเดินทาง (นาที)
              <input className={inputStyle} inputMode="numeric" maxLength={4} value={active.value.durationMinutes ?? ""}
                onChange={e => write("durationMinutes", e.currentTarget.value)} />
            </label></div>
            <label className="block">สภาพผิวทาง
              <input className={inputStyle} maxLength={500} value={active.value.surfaceCondition ?? ""}
                onChange={e => write("surfaceCondition", e.currentTarget.value)} />
            </label>
            <div className={layout.card}><label className={layout.heading}><MapPin size={16} aria-hidden="true" /> Google Maps URL ที่เจ้าหน้าที่อนุมัติ
              <input className={inputStyle} type="url" maxLength={4096} value={active.value.googleMapsUrl ?? ""}
                onChange={e => write("googleMapsUrl", e.currentTarget.value)} />
            </label><p className="text-xs">ไม่บังคับกรอก ใช้ลิงก์แบบเต็มที่ใส่พิกัดต้นทาง–ปลายทางของทิศนี้</p></div>
          </fieldset>}

          {!draftIsValid(active.value) && <p role="status" className="text-xs text-amber-200">ตรวจพิกัดและใช้จุดแนวเส้นอย่างน้อย 2 จุด</p>}
          {persistence && !completeDraft && <p className="text-xs text-slate-300">
            ก่อนบันทึกต้องมีหมุดต้นทางและปลายทางคนละจุด มีแนวเส้นที่ยืนยัน และปลายแนวเส้นตรงกับหมุดทั้งสอง{persistence.metadataFields ? " หากกรอกข้อมูลเสริม ให้ตรวจพิกัดรูป เวลา 1–1440 นาที และลิงก์ตามทิศนี้ด้วย" : ""}
          </p>}
          {saveState.error && <p role="alert" className="text-xs text-amber-200">{saveState.error}</p>}
          {saveState.busy && <p role="status" className="text-xs text-slate-300">กำลังบันทึกเฉพาะทิศนี้…</p>}
          <div className={layout.actions} role="group" aria-label="บันทึกและยกเลิกฝั่งนี้">
            <button type="button" className={`${buttonStyle} ${layout.save}`}
              disabled={persistence ? !completeDraft : !draftIsValid(active.value)}
              onClick={saveCurrent}>{persistence ? `บันทึกข้อมูลทิศ ${desc[0]}` : "เก็บร่างทิศนี้ในหน้านี้"}</button>
            <button type="button" className={buttonStyle} onClick={close}>ยกเลิกการแก้ฝั่งนี้</button>
          </div>
          </fieldset>
          {tool.busy && <ActionButton className="min-h-11" onClick={close}>
            ปิดแผงและยกเลิกการแก้ที่ยังไม่บันทึก
          </ActionButton>}
          {(tool.busy || tool.message) && <p role="status" className="text-xs text-slate-200">
            {tool.busy ? "กำลังประมวลผลเฉพาะทิศนี้…" : tool.message}
          </p>}
        </section>
      )}
    </section>
  );
}
