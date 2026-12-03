import type { Map as LeafletMap } from "leaflet";
import type { readPublicConfirmedTurns } from "../../lib/public-confirmed-turn-projection";

type Batch = NonNullable<ReturnType<typeof readPublicConfirmedTurns>>;
const PANE = "hdms-public-confirmed-turns";

/** Render only the independently verified batch for this exact mounted Focus scope. */
export function mountPublicFocusTurns(L: typeof import("leaflet"), map: LeafletMap, batch: Batch): () => void {
  const pane = map.getPane(PANE) ?? map.createPane(PANE);
  pane.style.zIndex = "590";
  pane.style.pointerEvents = "none";
  const group = L.layerGroup().addTo(map);
  let popup: ReturnType<typeof L.popup> | undefined;
  const document = map.getContainer().ownerDocument;
  // The mobile Focus bar and automatic A/B popup can cover an accurate map anchor.
  // Provide the same point action as a control; never move the real marker to avoid overlap.
  const choices = document.createElement("details");
  choices.className = "rounded-lg border border-slate-600 bg-slate-950 text-white shadow sm:hidden";
  choices.style.marginTop = "7rem";
  const label = document.createElement("summary");
  label.className = "min-h-11 cursor-pointer px-2 py-3 text-xs font-bold";
  label.textContent = "จุดเลี้ยวที่ยืนยัน";
  const list = document.createElement("ul");
  list.className = "m-0 max-h-[30vh] max-w-[min(16rem,75vw)] list-none overflow-y-auto px-1 pb-1";
  choices.append(label, list);
  L.DomEvent.disableClickPropagation(choices);
  L.DomEvent.disableScrollPropagation(choices);
  const control = new L.Control({ position: "topleft" });
  control.onAdd = () => choices;
  control.addTo(map);
  for (const turn of batch.turns) {
    const [lon, lat] = turn.coordinate;
    const button = map.getContainer().ownerDocument.createElement("button");
    button.type = "button";
    button.className = "hdms-public-confirmed-turn pointer-events-auto grid size-11 place-items-center rounded-full focus-visible:outline focus-visible:outline-2";
    button.setAttribute("aria-label", `จุดเลี้ยว ${turn.number}: ${turn.instruction}`);
    const badge = button.ownerDocument.createElement("span");
    badge.className = "grid size-5 place-items-center rounded-full border border-white bg-slate-800 text-xs font-bold text-white";
    badge.textContent = String(turn.number);
    button.append(badge);
    L.marker([lat, lon], { pane: PANE, keyboard: false, draggable: false,
      icon: L.divIcon({ className: "hdms-public-confirmed-turn-icon pointer-events-none", iconSize: [44, 44], iconAnchor: [22, 22], html: button }),
    }).addTo(group);
    L.DomEvent.disableClickPropagation(button);
    const openTurn = () => {
      choices.open = false;
      popup?.remove();
      map.panTo([lat, lon], { animate: false });
      const content = button.ownerDocument.createElement("section");
      content.setAttribute("aria-label", `ตำแหน่งจุดเลี้ยว ${turn.number}`);
      const instruction = button.ownerDocument.createElement("strong");
      instruction.textContent = `${turn.number}. ${turn.instruction}`;
      const coords = button.ownerDocument.createElement("p");
      coords.textContent = `${lat.toFixed(6)}, ${lon.toFixed(6)}`;
      content.append(instruction, coords);
      popup = L.popup({ autoPan: false, className: "hdms-public-confirmed-turn-popup" }).setLatLng([lat, lon]).setContent(content).openOn(map);
    };
    button.addEventListener("click", openTurn);
    const item = document.createElement("li");
    const action = document.createElement("button");
    action.type = "button";
    action.className = "min-h-11 w-full rounded px-2 text-left text-xs hover:bg-slate-800 focus-visible:outline";
    action.textContent = `ดูจุดเลี้ยว ${turn.number}: ${turn.instruction}`;
    action.addEventListener("click", openTurn);
    item.append(action);
    list.append(item);
  }
  return () => { popup?.remove(); control.remove(); group.remove(); };
}
