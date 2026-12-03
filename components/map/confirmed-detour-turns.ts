import type * as Leaflet from "leaflet";

export type DetourTurnDirection = "FORWARD" | "REVERSE";
export type ConfirmedTurnManeuver = "LEFT" | "RIGHT" | "BEAR_LEFT" | "BEAR_RIGHT" | "U_TURN" | "ROUNDABOUT";
export type DetourGuidanceStep = {
  id: string;
  /** The existing guidance number; absence of a pin must never renumber it. */
  number: number;
  maneuver: ConfirmedTurnManeuver;
  instruction: string;
};
export type ConfirmedDetourTurnBatch = {
  version: 1;
  routeId: string;
  direction: DetourTurnDirection;
  confirmation: "VERIFIED";
  /** Ordered actionable turns only, not A/B or straight instructions. */
  turns: readonly (DetourGuidanceStep & { coordinate: readonly [longitude: number, latitude: number] })[];
};

type TurnContext = { mode: "FOCUS" | "DIRECT" | "OVERVIEW" | "CLOSED"; routeId: string; direction: DetourTurnDirection };
const maneuvers = new Set(["LEFT", "RIGHT", "BEAR_LEFT", "BEAR_RIGHT", "U_TURN", "ROUNDABOUT"]);
const paneName = "hdms-confirmed-turns";

/** Missing or ambiguous saved evidence is intentional absence; never infer from text/line geometry. */
export function selectConfirmedDetourTurns(data: unknown, context: TurnContext): ConfirmedDetourTurnBatch["turns"] {
  if ((context.mode !== "FOCUS" && context.mode !== "DIRECT") || !context.routeId || !Array.isArray(data)) return [];
  const matches = data.filter(batch => batch && batch.routeId === context.routeId && batch.direction === context.direction);
  if (matches.length !== 1) return [];
  const batch = matches[0];
  if (batch.version !== 1 || batch.confirmation !== "VERIFIED" || !Array.isArray(batch.turns) || batch.turns.length > 60) return [];
  const ids = new Set<string>();
  const numbers = new Set<number>();
  for (const point of batch.turns) {
    if (!point || typeof point.id !== "string" || !/^[\w-]{1,64}$/.test(point.id) || ids.has(point.id) ||
        !Number.isSafeInteger(point.number) || point.number < 1 || numbers.has(point.number) ||
        !maneuvers.has(point.maneuver) || typeof point.instruction !== "string" || !point.instruction.trim() ||
        point.instruction.length > 500 || !Array.isArray(point.coordinate) || point.coordinate.length !== 2) return [];
    const [lon, lat] = point.coordinate;
    if (typeof lon !== "number" || typeof lat !== "number" || !Number.isFinite(lon) || !Number.isFinite(lat) ||
        Math.abs(lon) > 180 || Math.abs(lat) > 90 || (lon === 0 && lat === 0)) return [];
    ids.add(point.id);
    numbers.add(point.number);
  }
  return [...batch.turns].sort((a, b) => a.number - b.number);
}

export type TurnMarkerDrag = {
  start: (id: string) => void;
  preview: (id: string, coordinate: [number, number]) => void;
};

/** Leaflet handles both mouse and native touch. Return to the previous point
 * before review; only the caller can create a validated tentative preview. */
export function attachTurnMarkerDrag(marker: Leaflet.Marker, id: string, drag: TurnMarkerDrag) {
  let original = marker.getLatLng();
  marker.on("dragstart", () => { original = marker.getLatLng(); drag.start(id); });
  marker.on("dragend", () => {
    const { lng, lat } = marker.getLatLng();
    marker.setLatLng(original);
    drag.preview(id, [lng, lat]);
  });
}

/** Shared Leaflet presentation; its caller owns context, list container and lifecycle. */
export function mountConfirmedDetourTurns(
  L: typeof Leaflet,
  map: Leaflet.Map,
  list: HTMLOListElement,
  data: unknown,
  context: TurnContext,
  guidance?: readonly DetourGuidanceStep[],
  drag?: TurnMarkerDrag,
): () => void {
  const turns = selectConfirmedDetourTurns(data, context);
  const open = context.mode === "FOCUS" || context.mode === "DIRECT";
  const rows = open ? guidance ?? turns : [];
  list.replaceChildren();
  list.hidden = rows.length === 0;
  if (!rows.length) return () => {};

  const document = list.ownerDocument;
  const pane = map.getPane(paneName) ?? map.createPane(paneName);
  pane.style.zIndex = "590"; // above operational paths (400), below plain A/B markers (600)
  pane.style.pointerEvents = "none";
  const group = L.layerGroup().addTo(map);
  const entries: { row: HTMLButtonElement; pin: HTMLButtonElement }[] = [];

  rows.forEach(step => {
    const { number } = step;
    const turn = turns.find(point => point.id === step.id && point.number === number &&
      point.maneuver === step.maneuver && point.instruction === step.instruction);
    if (!turn) {
      const item = document.createElement("li");
      item.className = "hdms-confirmed-turn-unbound";
      item.textContent = `${number}. ${step.instruction} · ยังไม่มีหมุดที่ยืนยัน`;
      list.append(item);
      return;
    }
    const [lon, lat] = turn.coordinate;
    const pin = document.createElement("button");
    pin.type = "button";
    pin.className = "hdms-confirmed-turn-pin";
    pin.dataset.turnId = turn.id;
    pin.setAttribute("aria-label", `จุดเลี้ยว ${number}: ${turn.instruction}`);
    const circle = document.createElement("span");
    circle.textContent = String(number);
    pin.append(circle);

    const row = document.createElement("button");
    row.type = "button";
    row.className = "hdms-confirmed-turn-row";
    row.dataset.turnId = turn.id;
    row.textContent = `${number}. ${turn.instruction}`;
    const item = document.createElement("li");
    item.append(row);
    list.append(item);
    entries.push({ row, pin });
    row.setAttribute("aria-pressed", "false");
    pin.setAttribute("aria-pressed", "false");

    const marker = L.marker([lat, lon], {
      pane: paneName,
      keyboard: false,
      draggable: Boolean(drag),
      icon: L.divIcon({ className: "hdms-confirmed-turn-icon", iconSize: [44, 44], iconAnchor: [22, 22], html: pin }),
    }).addTo(group);
    const select = () => entries.forEach(({ row: entry, pin: marker }) => {
      entry.setAttribute("aria-pressed", String(entry === row));
      marker.setAttribute("aria-pressed", String(marker === pin));
    });
    if (drag) {
      attachTurnMarkerDrag(marker, step.id, drag);
      L.DomEvent.on(pin, "click dblclick", L.DomEvent.stopPropagation);
    } else L.DomEvent.disableClickPropagation(pin);
    pin.addEventListener("click", () => {
      const dragHandler = marker.dragging as (Leaflet.Handler & { moved?: () => boolean }) | undefined;
      if (dragHandler?.moved?.()) return;
      select();
      row.scrollIntoView({ block: "nearest", inline: "nearest" });
      row.focus({ preventScroll: true });
    });
    row.addEventListener("click", () => {
      select();
      map.panInside([lat, lon], { padding: [30, 30], animate: false });
    });
  });

  return () => {
    group.remove();
    list.replaceChildren();
    list.hidden = true;
  };
}
