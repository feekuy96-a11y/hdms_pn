"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { makeClosurePreview } from "@/components/closure/closure-sandbox-photo";
import { INITIAL_SYSTEM_DATA } from "@/db/default-data";
import { SharedOperationalMap } from "@/components/map/SharedOperationalMap";
import { DividedDetourLocalEditor, SplitSaveConflict, testTurnLabels, type SharedSplitWorkspace, type TestTurn } from "./DividedDetourLocalEditor";
import { DividedDraftMapContext, type DraftMapOverlay, type DraftPick } from "./divided-detour-local-map";

const directions = ["forward", "reverse"] as const;
type Direction = (typeof directions)[number];
type Geometry = { start: string; end: string; path: string; turns?: TestTurn[] };
type Display = Partial<Record<Direction, Geometry>>;
type Loaded = { initial: SharedSplitWorkspace["initial"]; display: Display };
const emptyMap = { detourDirectionMode: "TWO_WAY" as const, startLat: "", startLon: "",
  endLat: "", endLon: "", revStartLat: "", revStartLon: "", revEndLat: "", revEndLon: "",
  draftCoordinates: [], draftReverseCoordinates: [] };
function point(text: string): [number, number] {
  const [lat, lon] = text.split(",").map(Number);
  return [lon, lat];
}
function line(geometry?: Geometry) {
  return geometry ? geometry.path.split("\n").map(point) : [];
}

export function SharedSplitTestWorkspace({ endpoint, viewOnly }: { endpoint: string; viewOnly: boolean }) {
  const [invite, setInvite] = useState("");
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    if (viewOnly) return;
    const match = /^#invite=([A-Za-z0-9_-]{43})$/.exec(window.location.hash);
    if (!match) return;
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    setInvite(match[1]);
  }, [viewOnly]);
  const requestMedia = useCallback((body: object, signal: AbortSignal) => {
    const url = new URL(endpoint, window.location.href);
    url.search = "?media=1";
    url.hash = "";
    return fetch(url, {method:"POST",signal,cache:"no-store",
      headers:{"Content-Type":"application/json",Authorization:"Bearer " + invite},
      body:JSON.stringify(body)});
  }, [endpoint, invite]);
  useEffect(() => {
    if (!invite) return;
    const controller = new AbortController();
    void requestMedia({action:"access"},controller.signal).then(response => {
      if (!controller.signal.aborted) setAllowed(response.ok);
    }).catch(() => {});
    return () => controller.abort();
  }, [invite, requestMedia]);
  const readMedia = useCallback<NonNullable<SharedSplitWorkspace["media"]>["read"]>(
    async (direction, revision, slot, signal) => {
      const response = await requestMedia({action:"read",direction,revision,slot},signal);
      if (!response.ok || response.headers.get("Content-Type") !== "image/jpeg") return null;
      return response.blob();
    }, [requestMedia]);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [mode, setMode] = useState<string | null>(null);
  const [picked, setPicked] = useState<DraftPick | null>(null);
  const [focus, setFocus] = useState<Direction | null>(null);
  const [overlay, setOverlay] = useState<DraftMapOverlay | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let pending = false, received = false;
    const reload = async () => {
      if (pending || (viewOnly && document.hidden)) return;
      pending = true;
      try {
        const signal = viewOnly ? AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]) : controller.signal;
        const response = await fetch(endpoint, { signal });
        if (!response.ok) throw new Error("Unavailable");
        const rows = await response.json();
        if (signal.aborted) return;
        if (!received) setFailed(false);
        received = true;
        setLoaded(previous => {
          if (!viewOnly) return { initial: rows,
            display: Object.fromEntries(directions.flatMap(d => rows[d] ? [[d, rows[d].value]] : [])),
          };
          if (previous && directions.every(direction => {
            const before = previous.display[direction], after = rows[direction];
            return before?.start === after?.start && before?.end === after?.end && before?.path === after?.path &&
              (before?.turns?.length ?? 0) === (after?.turns?.length ?? 0) &&
              (before?.turns ?? []).every((mark, i) => mark.kind === after?.turns?.[i]?.kind && mark.point === after?.turns?.[i]?.point);
          })) return previous;
          return { initial: {}, display: rows };
        });
      } catch {
        if (!controller.signal.aborted && !received) setFailed(true);
      } finally {
        pending = false;
      }
    };
    void reload();
    const timer = viewOnly ? window.setInterval(reload, 4000) : undefined;
    if (viewOnly) document.addEventListener("visibilitychange", reload);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", reload);
    };
  }, [endpoint, viewOnly]);
  if (!loaded) return failed ? <p role="alert">เปิดข้อมูลไม่ได้ กรุณาลองโหลดหน้าใหม่</p> : <p role="status">กำลังโหลดทางเลี่ยง</p>;
  const save: SharedSplitWorkspace["save"] = async ({ direction, expectedRevision, value }) => {
    const { start, end, path, routeNote, guidance, turns } = value;
    const photoSlot = async (slot: "start" | "end") => {
      const file = value.endpoints?.[slot]?.photo;
      return file === undefined ? "keep" : file === null ? null : makeClosurePreview(file);
    };
    const geometry = { start, end, path, routeNote, guidance, turns };
    const response = allowed && !viewOnly ? await requestMedia({
      action:"save",direction,revision:expectedRevision,value:geometry,
      photos:{start:await photoSlot("start"),end:await photoSlot("end")},
    },AbortSignal.timeout(10000)) : await fetch(endpoint, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ direction, expectedRevision, value: geometry }),
      signal: AbortSignal.timeout(10000),
    });
    if (response.status === 409) throw new SplitSaveConflict();
    if (!response.ok) throw new Error("Save failed");
    const receipt = await response.json();
    if (receipt.direction === direction && receipt.revision === expectedRevision + 1) {
      setLoaded(prev => prev && ({ ...prev, display: { ...prev.display, [direction]: {
        start, end, turns, path: path.trim() ? path.split("\n").filter(row => row.trim()).join("\n") : `${start}\n${end}`,
      } } }));
    }
    return receipt;
  };
  const { display } = loaded;
  const selected = !overlay && focus && display[focus] ? focus : null;
  const visible = selected ? [selected] : directions;
  const turnList = selected ? display[selected]?.turns ?? [] : [];
  const turnDirection = selected === "reverse" ? "REVERSE" as const : "FORWARD" as const;
  const turnMarkers = turnList.map((turn, index) => ({
    number: index + 1, coordinate: point(turn.point), direction: turnDirection,
  }));
  const markerData = visible.flatMap(direction => {
    const value = display[direction];
    if (!value) return [];
    return [value.start, value.end].map((text, i) => {
      const [lon, lat] = point(text);
      return { lat, lon, draggable: !viewOnly, mode: direction === "reverse" ? (i ? "PICK_REV_END" : "PICK_REV_START") : (i ? "PICK_END" : "PICK_START"), label: direction === "forward" ? (i ? "B" : "A") : (i ? "A" : "B") };
    });
  });
  const forward = line(selected === "reverse" ? undefined : display.forward);
  const reverse = line(selected === "forward" ? undefined : display.reverse);
  return <main className="mx-auto max-w-screen-xl space-y-3 p-3 text-slate-100">
    <h1 className="text-xl font-bold">{viewOnly ? "แผนที่ทางเลี่ยงแยกทิศ" : "บันทึกทางเลี่ยงแยกทิศ"}</h1>
    {!viewOnly && <Link href="/detour-map/" className="inline-block min-h-11 underline">ดูแผนที่ฝั่งแสดงผล</Link>}
    <nav aria-label="เลือกทิศทางบนแผนที่" className="flex flex-wrap gap-2">
      <button type="button" className="min-h-11 rounded border px-2" aria-pressed={!selected} disabled={!!overlay}
        onClick={() => setFocus(null)}>แสดงทุกทิศ</button>
      {directions.map(direction => <button type="button" key={direction} className="min-h-11 rounded border px-2"
        aria-pressed={selected === direction} disabled={!!overlay || !display[direction]}
        onClick={() => setFocus(direction)}>โฟกัส {direction === "forward" ? "A → B" : "B → A"}</button>)}
    </nav>
    {selected && <ol aria-label="รายการจุดเลี้ยว" className="list-decimal pl-7 text-sm">
      {turnList.map((turn, i) => <li key={i}>{testTurnLabels[turn.kind]}</li>)}
    </ol>}
    <div className="grid gap-3 lg:grid-cols-2">
      <div className={viewOnly ? "h-[65dvh] lg:col-span-2" : "h-[48dvh] min-h-[350px] lg:sticky lg:top-2"}>
        <SharedOperationalMap systemData={INITIAL_SYSTEM_DATA} initialBasemap="road" selectedFloodId="" onSelectFlood={() => {}} draftMode="DETOUR"
          isolateRouteDraft showMapExtras={false} draftCoordinates={overlay?.channel === "primary" ? overlay.line : forward}
          draftReverseCoordinates={overlay?.channel === "reverse" ? overlay.line : reverse}
          draftPickMarkers={overlay?.markers ?? markerData}
          detourTurnMarkers={turnMarkers} detourTurnDirection={selected ? turnDirection : undefined}
          draftDirectionMeta={forward.length && reverse.length ? "TWO_WAY" : reverse.length ? "REVERSE" : "FORWARD"}
          fitPreviewCoordinates={viewOnly || selected ? [...forward, ...reverse] : undefined}
          adminPickMode={viewOnly ? null : mode}
          onCoordinatePicked={viewOnly ? undefined : (lat, lon, pickMode) => {
            setPicked({ lat, lon, mode: pickMode, ts: Date.now() }); setMode(null);
          }}
          vertexEditable={!!overlay && overlay.line.length > 1} vertexEditCoordinates={overlay?.line}
          onVertexMoved={(index, coord) => overlay?.vertex({ kind: "move", index, coord })}
          onVertexInserted={(index, coord) => overlay?.vertex({ kind: "insert", index, coord })}
          onVertexClicked={(index, via) => {
            if (via === "contextmenu" || overlay?.clickDeletes) overlay?.vertex({ kind: "delete", index });
          }}
        />
      </div>
      {!viewOnly && <DividedDraftMapContext.Provider value={{ picked, mode, setMode, setOverlay }}>
        <DividedDetourLocalEditor map={emptyMap} shared={{ initial: loaded.initial, save, ...(allowed ? {media:{read:readMedia}} : {}) }} />
      </DividedDraftMapContext.Provider>}
    </div>
  </main>;
}