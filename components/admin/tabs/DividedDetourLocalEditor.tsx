import { startTransition, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { insertVertex, moveVertex, removeVertex } from "@/lib/line-edit";
import { RouteCalculateControl, RouteToolGroup, RouteVertexButton } from "./RouteVertexTools";
import { DividedDraftMapContext, localDraftPickMode, type DraftMapOverlay, type DraftPick, type DraftVertex } from "./divided-detour-local-map";

type Num = number | string;
type XY = [number, number];
type Mode = "TWO_WAY" | "FORWARD_ONLY" | "REVERSE_ONLY";
type Side = "forward" | "reverse";
type PhysicalSide = "left" | "right";
type Point = "" | string;
type Endpoint = "start" | "end";
type EndpointInfo = { photo?: File | null; note?: string };
export const testTurnLabels = { left: "เลี้ยวซ้าย", right: "เลี้ยวขวา", uturn: "กลับรถ" } as const;
export type TestTurn = { point: string; kind: keyof typeof testTurnLabels };
type Draft = { turns?: TestTurn[]; start: Point; end: Point; path: string; endpoints?: Partial<Record<Endpoint, EndpointInfo>>; routeNote?: string; guidance?: string };
type Geometry = Pick<Draft, "start" | "end" | "path">;
type SharedSplitSide = { value: Draft; revision: number };
export class SplitSaveConflict extends Error {}

export type SharedSplitWorkspace = {
  initial: Partial<Record<Side, SharedSplitSide>>;
  media?: { read(side: Side, revision: number, slot: Endpoint, signal: AbortSignal): Promise<Blob | null> };
  save(input: { direction: Side; expectedRevision: number; value: Draft }): Promise<{ direction: Side; revision: number }>;
};
type Active = { side: Side; value: Draft; original: Geometry; past: Geometry[]; future: Geometry[] };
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

const validLine = (value: Draft): XY[] => {
  const parsed = readLine(value.path);
  const start = coordinates(value.start), end = coordinates(value.end);
  if (parsed.length) return start && end && parsed.length >= 2 && parsed.length <= 300 && parsed.every(Boolean) ? parsed as XY[] : [];
  return start && end ? [start, end] : [];
};
export function draftIsValid(data: Draft) {
  return data.path.trim() ? validLine(data).length >= 2
    : (!data.start || !!coordinates(data.start)) && (!data.end || !!coordinates(data.end));
}
const lineText = (line: XY[]) => line.map(p => anchor(p[1], p[0])).join("\n");

export function updateLocalDraftVertex(value: Draft, event: DraftVertex): Draft {
  const path = validLine(value);
  const i = event.index;
  if (!Number.isInteger(i) || path.length < 2 ||
     (event.kind === "insert" ? i <= 0 || i >= path.length : i < 0 || i >= path.length)) return value;
  if (event.kind === "delete")
    return i === 0 || i === path.length - 1 ? value : { ...value, path: lineText(removeVertex(path, i)) };
  const position = anchor(event.coord[1], event.coord[0]);
  if (!position) return value;
  if (event.kind === "insert")
    return path.length >= 300 ? value : { ...value, path: lineText(insertVertex(path, i, event.coord)) };
  return { ...value, path: lineText(moveVertex(path, i, event.coord)),
    start: i === 0 ? position : value.start, end: i === path.length - 1 ? position : value.end };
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

function LocalEndpointPhoto({ file, label }: { file: Blob; label: string }) {
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const img = ref.current;
    if (!img) return;
    const url = URL.createObjectURL(file);
    img.src = url;
    return () => { img.removeAttribute("src"); URL.revokeObjectURL(url); };
  }, [file]);
  // A local Blob is never sent to a server optimizer.
  return <img ref={ref} alt={`พรีวิวรูป ${label}`} className="max-h-24 max-w-full rounded object-contain" />;
}

function LocalEndpointInfo({ label, value, update, stored, shared = false }: { label: string; value: EndpointInfo; update: (patch: EndpointInfo) => void; stored?: Blob | null; shared?: boolean }) {
  const [error, setError] = useState(false);
  return <fieldset className="min-w-0 space-y-2 rounded-lg border border-surface p-2">
    <legend className="px-1 text-sm font-bold text-slate-100">ข้อมูล{label}</legend>
    <label className="block text-sm text-slate-200">รูป{label}
      <input type="file" accept="image/png,image/jpeg,image/webp" className={inputStyle} onChange={e => {
        const file = e.currentTarget.files?.[0];
        e.currentTarget.value = "";
        if (!file) return;
        if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size <= 0 || file.size > 5_000_000) {
          setError(true);
          return;
        }
        setError(false);
        update({ photo: file });
      }} />
    </label>
    {error && <p role="status" className="text-xs text-amber-200">เลือกไฟล์ PNG, JPEG หรือ WebP ขนาดไม่เกิน 5 MB</p>}
    {(value.photo || value.photo !== null && stored) && <div className="space-y-1">
      <LocalEndpointPhoto file={(value.photo || stored)!} label={label} />
      <p className="break-all text-xs text-slate-300">{value.photo?.name ?? "รูปที่บันทึกไว้"}</p>
      <button type="button" className={buttonStyle} onClick={() => { update({ photo: shared ? null : undefined }); setError(false); }}>ลบรูป{label}</button>
    </div>}
    {!shared && <label className="block text-sm text-slate-200">คำบรรยาย{label}
      <input className={inputStyle} maxLength={160} value={value.note ?? ""} onChange={e => update({ note: e.currentTarget.value })} />
    </label>}
  </fieldset>;
}

function SharedEndpointInfo({ side, revision, slot, field, value, update, read }: {
  side: Side; revision: number; slot: Endpoint; field: string; value: EndpointInfo;
  update: (patch: EndpointInfo) => void; read: NonNullable<SharedSplitWorkspace["media"]>["read"];
}) {
  const [stored, setStored] = useState<Blob | null>(null);
  useEffect(() => {
    if (!revision) return;
    const controller = new AbortController();
    void read(side, revision, slot, controller.signal).then(photo => {
      if (!controller.signal.aborted) setStored(photo);
    }).catch(() => {});
    return () => controller.abort();
  }, [side, revision, slot, read]);
  return <LocalEndpointInfo label={field} value={value} update={update} stored={stored} shared />;
}

export function DividedDetourLocalEditor({ map, shared }: { map: MapState; shared?: SharedSplitWorkspace }) {
  const editorId = useId();
  const title = shared ? "แก้ทางเลี่ยงแยกฝั่ง" : "แก้ร่างทางเลี่ยงแยกฝั่ง";
  const [active, setActive] = useState<Active | null>(null);
  const [saved, setSaved] = useState<Partial<Record<Side, Draft>>>(() => ({
    forward: shared?.initial.forward?.value,
    reverse: shared?.initial.reverse?.value,
  }));
  const revisions = useRef({ forward: shared?.initial.forward?.revision ?? 0, reverse: shared?.initial.reverse?.revision ?? 0 });
  const saveInFlight = useRef(false);
  const calculation = useRef<{ cancelled: boolean } | null>(null);
  const [calculating, setCalculating] = useState(false);
  const [calculationStatus, setCalculationStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<"conflict" | "error" | null>(null);
  const [chosenSide, setChosenSide] = useState<PhysicalSide | "">("");
  const directions = availableSides(map.detourDirectionMode);
  const sideLabel = (side: Side) => {
    if (!chosenSide) return "ยังไม่ระบุฝั่ง";
    const physical = directions.length === 2 && side === "reverse"
      ? chosenSide === "left" ? "right" : "left"
      : chosenSide;
    return physical === "left" ? "ซ้ายทาง" : "ขวาทาง";
  };
  const [deletingVertices, setDeletingVertices] = useState(false);
  const bridge = useContext(DividedDraftMapContext);
  const setOverlay = bridge?.setOverlay, setMode = bridge?.setMode;
  const mapMode = bridge?.mode, picked = bridge?.picked;
  const pending = useRef<{ target: Endpoint | number; before?: DraftPick | null } | null>(null);
  const editTurn = useCallback((index: number, patch: Partial<TestTurn>) => {
    if (saveInFlight.current) return;
    setActive(current => {
      if (!current) return current;
      const turns = (current.value.turns ?? []).map((turn, i) => i === index ? { ...turn, ...patch } : turn);
      return { ...current, value: { ...current.value, turns } };
    });
  }, []);
  const beginPick = (target: Endpoint | number) => {
    pending.current = { target, before: picked };
    setMode?.(localDraftPickMode);
  };
  const cancelCalculation = useCallback(() => {
    if (!calculation.current) return;
    calculation.current.cancelled = true;
    calculation.current = null;
    setCalculating(false);
    setCalculationStatus("");
  }, []);
  const close = () => {
    cancelCalculation();
    setCalculationStatus("");
    if (pending.current && mapMode === localDraftPickMode) setMode?.(null);
    pending.current = null;
    setDeletingVertices(false);
    setActive(null);
  };
  const saveSide = async () => {
    if (!active || !draftIsValid(active.value) || active.value.turns?.some(t => !coordinates(t.point)) || saveInFlight.current || calculation.current) return;
    const { side, value } = active;
    if (shared) {
      // The in-page draft validator also permits partial work; shared saves need a complete route.
      if (validLine(value).length < 2) return;
      const expectedRevision = revisions.current[side];
      saveInFlight.current = true;
      setSaving(true);
      setSaveError(null);
      try {
        const receipt = await shared.save({ direction: side, expectedRevision, value });
        if (receipt.direction !== side || receipt.revision !== expectedRevision + 1) throw new Error("Unexpected save receipt");
        revisions.current[side] = receipt.revision;
      } catch (error) {
        setSaveError(error instanceof SplitSaveConflict ? "conflict" : "error");
        return;
      } finally {
        saveInFlight.current = false;
        setSaving(false);
      }
    }
    setSaved(previous => ({ ...previous, [side]: shared?.media ? { ...value, endpoints: undefined } : value }));
    close();
  };
  const fieldBefore = useRef<Geometry | null>(null);
  const editGeometry = useCallback((update: (value: Draft) => Draft) => {
    if (saveInFlight.current) return;
    cancelCalculation();
    setActive(current => current ? addGeometryHistory(current, geometryOf(current.value), update(current.value)) : current);
  }, [cancelCalculation]);
  const onVertex = useCallback((event: DraftVertex) =>
    editGeometry(value => updateLocalDraftVertex(value, event)), [editGeometry]);
  const restoreOrHistory = (direction: "undo" | "redo" | "restore") => {
    cancelCalculation();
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
      const { target } = request;
      startTransition(() => {
        if (typeof target === "number") editTurn(target, { point: anchor(picked.lat, picked.lon) });
        else editGeometry(value => updateLocalDraftPin(value, target, picked.lat, picked.lon));
      });
    } else if (mapMode !== localDraftPickMode) pending.current = null;
  }, [picked, mapMode, editGeometry, editTurn]);

  useEffect(() => {
    if (!active || !setOverlay) return;
    const marks: DraftMapOverlay["markers"] = (["start", "end"] as const).flatMap((end, index) => {
      const point = coordinates(active.value[end]);
      return point ? [{ lat: point[1], lon: point[0], label: active.side === "forward" ? (index === 0 ? "A" : "B") : (index === 0 ? "B" : "A"), mode: localDraftPickMode }] : [];
    });
    active.value.turns?.forEach((turn, i) => {
      const coordinate = coordinates(turn.point);
      if (coordinate) marks.push({ lat: coordinate[1], lon: coordinate[0], label: String(i + 1),
        mode: localDraftPickMode, draggable: false });
    });
    setOverlay({
      channel: active.side === "reverse" && map.detourDirectionMode === "TWO_WAY" ? "reverse" : "primary",
      line: validLine(active.value), markers: marks, vertex: onVertex, clickDeletes: deletingVertices,
    });
    return () => setOverlay(null);
  }, [active, deletingVertices, map.detourDirectionMode, onVertex, setOverlay]);

  useEffect(() => () => {
    if (pending.current) { pending.current = null; setMode?.(null); }
  }, [setMode]);
  const open = (side: Side) => {
    setSaveError(null);
    const value = saved[side] ?? getMapDraft(map, side);
    fieldBefore.current = null;
    setActive({ side, value, original: geometryOf(value), past: [], future: [] });
  };
  const write = (key: "start" | "end" | "path" | "routeNote" | "guidance", input: string) => {
    if (key === "start" || key === "end" || key === "path") cancelCalculation();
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
  };
  const startFieldChange = () => { if (active) fieldBefore.current = geometryOf(active.value); };
  const finishFieldChange = () => {
    const before = fieldBefore.current;
    fieldBefore.current = null;
    if (before) setActive(current => current ? addGeometryHistory(current, before, current.value) : current);
  };
  const addMidpoint = () => editGeometry(value => {
    const line = validLine(value);
    if (line.length < 2) return value;
    const index = Math.floor(line.length / 2);
    const [a, b] = [line[index - 1], line[index]];
    if (a[0] === b[0] && a[1] === b[1]) return value;
    return updateLocalDraftVertex(value, { kind: "insert", index, coord: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] });
  });
  const updateInfo = (end: Endpoint, patch: EndpointInfo) => setActive(current => current ? {
    ...current, value: { ...current.value, endpoints: { ...current.value.endpoints,
      [end]: { ...current.value.endpoints?.[end], ...patch } } },
  } : current);
  const calculateRoad = async () => {
    if (!active || !shared || calculation.current || saveInFlight.current) return;
    const start = coordinates(active.value.start), end = coordinates(active.value.end);
    if (!start || !end || (start[0] === end[0] && start[1] === end[1])) return;
    const snapshot = geometryOf(active.value), direction = active.side;
    const request = { cancelled: false };
    calculation.current = request;
    setCalculating(true);
    setCalculationStatus("กำลังหาแนวถนนจากฐาน HDMS…");
    try {
      const [{ readStoredRoad }, { buildStoredRoadPreview }] = await Promise.all([
        import("@/lib/hdms-api"), import("./split-road-preview"),
      ]);
      if (request.cancelled) return;
      const preview = buildStoredRoadPreview(start, end, await readStoredRoad(start, end));
      const path = preview.every(([lon, lat]) => anchor(lat, lon)) ? lineText(preview) : "";
      if (request.cancelled) return;
      if (!path || path.length > 11000) {
        setCalculationStatus("ไม่พบแนวถนนที่ใช้กับหมุดคู่นี้ ตรวจหมุดหรือลากเส้นเองได้");
        return;
      }
      setActive(current => current?.side === direction && sameGeometry(snapshot, current.value)
        ? addGeometryHistory(current, snapshot, { ...current.value, path }) : current);
      setCalculationStatus("ตรวจแนวเส้นบนแผนที่ก่อนบันทึก ระบบไม่ได้ยืนยันว่าผ่านได้");
    } catch {
      if (!request.cancelled) setCalculationStatus("หาแนวถนนไม่ได้ แนวเดิมยังอยู่ กรุณาลองใหม่");
    } finally {
      if (!request.cancelled && calculation.current === request) {
        calculation.current = null;
        setCalculating(false);
      }
    }
  };
  const desc = active ? captions[active.side] : null;
  const lineSize = active ? validLine(active.value).length : 0;
  return (
    <section aria-label={title} className="space-y-2 rounded-xl border border-surface bg-surface-panel p-3">
      <h3 className="text-sm font-bold text-slate-100">{title}</h3>
      {!shared && <p className="text-xs text-slate-300">พรีวิวสำหรับฝึกแก้แยกทิศ ร่างอยู่ในหน้านี้เท่านั้น ไม่เผยแพร่หรือบันทึกขึ้นระบบ และหายเมื่อออกจากโหมดนี้</p>}
      <label className="block text-sm text-slate-200">ฝั่งถนนจริงของทิศ {captions[directions[0]][0]}
        <select className={inputStyle} value={chosenSide} disabled={active !== null}
          onChange={e => setChosenSide(e.currentTarget.value as PhysicalSide | "")}>
          <option value="">ระบุฝั่งตามสภาพถนนจริง</option>
          <option value="left">ซ้ายทาง</option><option value="right">ขวาทาง</option>
        </select>
      </label>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {directions.map(side => (
          <div key={side} className="min-w-0 rounded-lg border border-surface p-2">
            <button type="button" className={buttonStyle} disabled={active !== null || !chosenSide}
              aria-controls={active?.side === side ? editorId : undefined} aria-expanded={active?.side === side}
              onClick={() => open(side)}>
              {sideLabel(side)} · {captions[side][0]}
            </button>
            <p className="mt-1 text-xs text-slate-300">
              {[saved[side]?.start, saved[side]?.end].filter(Boolean).length}/2 หมุด{!shared && ` · ${Object.values(saved[side]?.endpoints ?? {}).filter(entry => entry.photo).length}/2 รูป`}
            </p>
            {saved[side] && <p className="mt-1 text-xs text-slate-300">{shared ? "บันทึกทิศนี้แล้ว" : "เก็บร่างในหน้านี้แล้ว"}</p>}
          </div>
        ))}
      </div>
      {active && desc && (
        <section id={editorId} aria-label={`${shared ? "แผงแก้ทิศ" : "แผงแก้ร่างทิศ"} ${desc[0]}`} onKeyDown={e => {
          if (e.key === "Escape" && !saveInFlight.current) { e.preventDefault(); close(); }
        }} className="space-y-2 rounded-lg border border-amber-400/60 bg-surface-card p-3">
          <fieldset disabled={saving} className="min-w-0 space-y-2">
          <h4 className="text-sm font-bold text-slate-100">{sideLabel(active.side)} · {desc[0]}</h4>
          <label className="block text-sm text-slate-200">{desc[1]} (ละติจูด, ลองจิจูด)
            <input className={inputStyle} value={active.value.start} onFocus={startFieldChange} onBlur={finishFieldChange} onChange={e => write("start", e.currentTarget.value)} />
          </label>
          {bridge && <button type="button" className={buttonStyle} onClick={() => beginPick("start")}>เลือก {desc[1]} บนแผนที่</button>}
          <label className="block text-sm text-slate-200">{desc[2]} (ละติจูด, ลองจิจูด)
            <input className={inputStyle} value={active.value.end} onFocus={startFieldChange} onBlur={finishFieldChange} onChange={e => write("end", e.currentTarget.value)} />
          </label>
          {bridge && <>
            <button type="button" className={buttonStyle} onClick={() => beginPick("end")}>เลือก {desc[2]} บนแผนที่</button>
          </>}
          {shared && <RouteToolGroup title="หาแนวเส้นทางอัตโนมัติ">
            <RouteCalculateControl id={`${editorId}-calculate-help`}
              help={calculationStatus || "ใช้แนวถนนในฐาน HDMS ตรวจเส้นก่อนบันทึก"}
              disabled={calculating || !coordinates(active.value.start) || !coordinates(active.value.end)}
              onClick={() => void calculateRoad()} />
          </RouteToolGroup>}
          <RouteToolGroup title="เครื่องมือปรับจุดดัดเส้น">
            <p className="text-xs text-slate-300">ปักหรือกรอกหมุดต้นทางและปลายทางก่อน แล้วลากจุดดัดหรือแตะจุดกึ่งกลางเพื่อเพิ่มจุดบนแผนที่ {shared ? "การแก้ไขมีผลเฉพาะทิศนี้" : "เครื่องมือในพรีวิวแก้เฉพาะทิศนี้และไม่คำนวณตามถนน"}</p>
            <div className="flex flex-wrap gap-2">
              {bridge && <>
                <RouteVertexButton tool="move" aria-pressed={!deletingVertices} active={!deletingVertices} disabled={lineSize < 2}
                  onClick={() => setDeletingVertices(false)} />
                <RouteVertexButton tool="remove" aria-pressed={deletingVertices} active={deletingVertices} disabled={lineSize < 3}
                  onClick={() => setDeletingVertices(!deletingVertices)} />
              </>}
              <RouteVertexButton tool="midpoint" disabled={lineSize < 2 || lineSize >= 300} onClick={addMidpoint} />
            </div>
            {deletingVertices && <p role="status" className="text-xs text-slate-300">แตะจุดดัดที่ต้องการลบบนแผนที่ โดยไม่ลบหมุดต้นทางหรือปลายทาง</p>}
          </RouteToolGroup>
          <RouteToolGroup title="ย้อนกลับและคืนแนวเส้น" buttons={<>
              <RouteVertexButton tool="undo" disabled={!active.past.length} onClick={() => restoreOrHistory("undo")} />
              <RouteVertexButton tool="redo" disabled={!active.future.length} onClick={() => restoreOrHistory("redo")} />
              <RouteVertexButton tool="restore" disabled={sameGeometry(active.original, active.value)} onClick={() => restoreOrHistory("restore")} />
          </>} />
          <details className="space-y-2 rounded-lg border border-surface p-2">
            <summary className="min-h-11 cursor-pointer py-2 text-sm font-bold text-slate-100">กรอกพิกัดแนวเส้นเพิ่มเติม</summary>
            {!shared && <button type="button" className={buttonStyle} onClick={() => editGeometry(value => ({ ...value, ...getMapDraft(map, active.side) }))}>
              คัดลอกหมุดและแนวเส้นทิศนี้จากเครื่องมือแผนที่
            </button>}
            <label className="block text-sm text-slate-200">{shared ? "แนวเส้น" : "แนวเส้นร่าง"} (ละติจูด, ลองจิจูด แยกบรรทัด)
              <textarea className={inputStyle} rows={4} maxLength={14000} value={active.value.path}
                onFocus={startFieldChange} onBlur={finishFieldChange}
                onChange={e => write("path", e.currentTarget.value)} />
            </label>
          </details>
          {!shared && <div className="grid gap-2 sm:grid-cols-2">
            <LocalEndpointInfo label={desc[1]} value={active.value.endpoints?.start ?? {}} update={patch => updateInfo("start", patch)} />
            <LocalEndpointInfo label={desc[2]} value={active.value.endpoints?.end ?? {}} update={patch => updateInfo("end", patch)} />
          </div>}
          {shared?.media && <div className="grid gap-2 sm:grid-cols-2">
            {(["start", "end"] as const).map(slot => <SharedEndpointInfo
              key={active.side + slot + revisions.current[active.side]} side={active.side}
              revision={revisions.current[active.side]} slot={slot} field={slot === "start" ? desc[1] : desc[2]}
              value={active.value.endpoints?.[slot] ?? {}} update={patch => updateInfo(slot, patch)}
              read={shared.media!.read} />)}
          </div>}
          <label className="block text-sm text-slate-200">หมายเหตุสำหรับทิศนี้
            <textarea className={inputStyle} rows={2} maxLength={300} value={active.value.routeNote ?? ""}
              onChange={e => write("routeNote", e.currentTarget.value)} />
          </label>
          <label className="block text-sm text-slate-200">{shared ? "คำแนะนำการเดินทางทิศนี้" : "คำแนะนำการเดินทางทิศนี้ (ร่าง)"}
            <textarea className={inputStyle} rows={2} maxLength={2000} value={active.value.guidance ?? ""}
              onChange={e => write("guidance", e.currentTarget.value)} />
          </label>
          {shared && <fieldset className="space-y-2 rounded-lg border border-surface p-2">
            <legend className="px-1 text-sm font-bold text-slate-100">จุดเลี้ยวและกลับรถ · {desc[0]}</legend>
            {(active.value.turns ?? []).map((turn, i) => (
              <div key={i} className="grid gap-1 rounded-lg border border-surface p-2">
                <label className="text-sm text-slate-200">ชนิดจุดที่ {i + 1}
                  <select className={inputStyle} value={turn.kind}
                    onChange={e => editTurn(i, { kind: e.currentTarget.value as TestTurn["kind"] })}>
                    {Object.entries(testTurnLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                  </select>
                </label>
                <label className="text-sm text-slate-200">พิกัดจุดเลี้ยวที่ {i + 1}
                  <input className={inputStyle} value={turn.point} maxLength={36}
                    onChange={e => editTurn(i, { point: e.currentTarget.value })} placeholder="ละติจูด, ลองจิจูด" />
                </label>
                <div className="flex flex-wrap gap-1">
                  <button type="button" className={buttonStyle} onClick={() => beginPick(i)}>ปักจุดที่ {i + 1} บนแผนที่</button>
                  <button type="button" className={buttonStyle} onClick={() => {
                    if (typeof pending.current?.target === "number") { pending.current = null; setMode?.(null); }
                    setActive(current => current ? { ...current, value: { ...current.value,
                      turns: current.value.turns?.filter((_, index) => index !== i) } } : current);
                  }}>ลบจุดที่ {i + 1}</button>
                </div>
              </div>
            ))}
            <button type="button" className={buttonStyle} disabled={(active.value.turns?.length ?? 0) >= 20}
              onClick={() => setActive(current => current ? { ...current, value: { ...current.value,
                turns: [...(current.value.turns ?? []), { point: "", kind: "left" }] } } : current)}>เพิ่มจุดเลี้ยว</button>
            {active.value.turns?.some(t => !coordinates(t.point)) &&
              <p role="status" className="text-xs text-amber-200">กรอกพิกัดหรือปักหมุดให้ครบก่อนบันทึก</p>}
          </fieldset>}
          {!draftIsValid(active.value) && <p role="status" className="text-xs text-amber-200">ตรวจพิกัดและใช้จุดแนวเส้นอย่างน้อย 2 จุด</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={buttonStyle}
              disabled={!draftIsValid(active.value) || active.value.turns?.some(t => !coordinates(t.point)) || calculating || !!shared && validLine(active.value).length < 2}
              onClick={() => void saveSide()}>{saving ? "กำลังบันทึก" : shared ? "บันทึกทิศนี้" : "เก็บร่างทิศนี้ในหน้านี้"}</button>
            <button type="button" className={buttonStyle} onClick={close}>ยกเลิกการแก้ฝั่งนี้</button>
          </div>
          {saveError && <p role="alert">{saveError === "conflict"
            ? "มีการบันทึกทิศนี้จากอีกหน้าหนึ่งแล้ว การแก้ไขของคุณยังอยู่บนฟอร์มและไม่ได้เขียนทับข้อมูลล่าสุด คัดลอกข้อมูลที่ต้องการเก็บก่อนโหลดหน้าใหม่เพื่อดูข้อมูลล่าสุด"
            : "ยังไม่บันทึกการแก้ไขของคุณ กรุณาตรวจข้อมูลที่ระบบบันทึกล่าสุดก่อนลองใหม่"}</p>}
          </fieldset>
        </section>
      )}
    </section>
  );
}