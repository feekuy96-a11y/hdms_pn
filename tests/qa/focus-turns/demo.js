import { mountConfirmedDetourTurns } from "./module.js";

const L = window.L;
const map = L.map("map", { center: [6.85, 101.245], zoom: 13, preferCanvas: true, attributionControl: false });
const fixtures = {
  FORWARD: {
    line: [[101.220, 6.850], [101.230, 6.853], [101.239, 6.8545], [101.248, 6.856], [101.266, 6.850]],
    guidance: [
      { id: "ab-left", number: 1, maneuver: "LEFT", instruction: "เลี้ยวซ้ายเข้าสู่ถนนสมมุติ" },
      { id: "ab-missing", number: 2, maneuver: "BEAR_LEFT", instruction: "เบี่ยงซ้ายหลังป้ายสมมุติ" },
      { id: "ab-right", number: 3, maneuver: "RIGHT", instruction: "เลี้ยวขวาที่แยกสมมุติ" },
    ],
    bindings: [
      { stepId: "ab-left", coordinate: [101.230, 6.853], source: "CONFIRMED" },
      { stepId: "ab-right", coordinate: [101.248, 6.856], source: "CONFIRMED" },
    ],
  },
  REVERSE: {
    line: [[101.266, 6.850], [101.249, 6.847], [101.233, 6.848], [101.220, 6.850]],
    guidance: [
      { id: "ba-bear", number: 1, maneuver: "BEAR_LEFT", instruction: "เบี่ยงซ้ายขากลับ" },
      { id: "ba-rotary", number: 2, maneuver: "ROUNDABOUT", instruction: "เข้าวงเวียนขากลับ" },
    ],
    bindings: [
      { stepId: "ba-bear", coordinate: [101.249, 6.847], source: "CONFIRMED" },
      { stepId: "ba-rotary", coordinate: [101.233, 6.848], source: "SAME_TRACE_SUGGESTION" },
    ],
  },
};
const endpoints = [[6.850, 101.220], [6.850, 101.266]];
endpoints.forEach((coordinate, i) => {
  const label = i ? "B" : "A";
  L.marker(coordinate, { icon: L.divIcon({ className: "qa-ab", html: label, iconSize: [24,24] }),
    zIndexOffset: 900 }).bindPopup(`หมุด ${label} สมมุติ`).addTo(map);
});
if (window.location.pathname.endsWith("/editor/")) {
  const { mountPrivateEditor } = await import("./editor.js");
  mountPrivateEditor(L, map, fixtures);
} else {
  const line = L.polyline([], { color: "#946200", weight: 5 }).addTo(map);
  const list = document.getElementById("turns");
  const empty = document.getElementById("empty");
  let mode = "OVERVIEW", direction = "FORWARD", unavailable = false, unmount = () => {};
  function render() {
    unmount();
    const route = fixtures[direction];
    line.setLatLngs(route.line.map(([lon, lat]) => [lat, lon]));
    const turns = route.bindings.filter(item => item.source === "CONFIRMED").map(item => ({
      ...route.guidance.find(step => step.id === item.stepId), coordinate: item.coordinate,
    }));
    const data = [{ version: 1, routeId: "QA-ONLY", direction, confirmation: "VERIFIED", turns }];
    unmount = mountConfirmedDetourTurns(L, map, list, unavailable ? null : data,
      { mode, routeId: "QA-ONLY", direction }, unavailable ? [] : route.guidance);
    empty.hidden = !list.hidden;
    document.getElementById("fwd").setAttribute("aria-pressed", String(direction === "FORWARD"));
    document.getElementById("rev").setAttribute("aria-pressed", String(direction === "REVERSE"));
  }
  const bind = (id, mutate) => document.getElementById(id).addEventListener("click", () => { mutate(); render(); });
  bind("focus", () => { mode = "FOCUS"; unavailable = false; });
  bind("direct", () => { mode = "DIRECT"; unavailable = false; });
  bind("close", () => { mode = "CLOSED"; });
  bind("missing", () => { unavailable = true; });
  bind("fwd", () => { direction = "FORWARD"; });
  bind("rev", () => { direction = "REVERSE"; });
  render();
}
