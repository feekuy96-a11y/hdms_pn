import { createConfirmedTurnBindingEditor } from "./editor-module.js";
import { mountConfirmedDetourTurns } from "./module.js";

export function mountPrivateEditor(L, map, inputs) {
  for (const id of ["focus", "direct", "close", "missing"]) document.getElementById(id).hidden = true;
  document.querySelector("h1").textContent = "ผูกหมุดคำแนะนำแอดมิน · ข้อมูลสมมุติ";
  const controls = document.createElement("section");
  controls.className = "qa-turn-editor";
  controls.innerHTML = '<h2>ร่างในหน้านี้เท่านั้น</h2><label for="draft">คำแนะนำเดิมทิศนี้</label><select id="draft"></select><p id="instruction"></p><p id="source"></p><button id="bind" type="button">ผูกหมุดกับคำแนะนำ</button><button id="confirm" type="button">ยืนยันในร่าง</button><p id="state" role="status"></p>';
  const section = document.querySelector("main");
  section.classList.add("qa-guidance-layout");
  section.setAttribute("aria-label", "คำแนะนำทางเลี่ยง");
  const heading = document.createElement("h2");
  heading.textContent = "คำแนะนำทางเลี่ยง";
  const mapSelection = document.createElement("p");
  mapSelection.id = "map-selection";
  section.prepend(heading, mapSelection);
  section.querySelector("section").append(controls);
  const line = L.polyline([], { color: "#946200", weight: 6 }).addTo(map);
  const suggestions = L.layerGroup().addTo(map);
  const byId = id => document.getElementById(id);
  let direction = "FORWARD", selected = "ab-missing", picking = null, unmount = () => {};
  const editor = createConfirmedTurnBindingEditor("QA-ONLY", inputs);
  const status = text => { byId("state").textContent = text; };
  function render() {
    const guidance = editor.guidance(direction);
    const step = guidance.find(item => item.id === selected) ?? guidance[0];
    selected = step?.id ?? "";
    line.setLatLngs(inputs[direction].line.map(([lon, lat]) => [lat, lon]));
    suggestions.clearLayers();
    for (const instruction of guidance) {
      const draft = editor.binding(direction, instruction.id);
      if (!draft || draft.confirmed) continue;
      const [lon, lat] = draft.coordinate;
      L.circleMarker([lat, lon], { radius: 6, color: "#9a3412", weight: 2, dashArray: "3 3",
        fillColor: "#fff7ed", fillOpacity: 1, interactive: false }).addTo(suggestions);
    }
    byId("draft").replaceChildren(...guidance.map(item => {
      const binding = editor.binding(direction, item.id);
      return new Option(`${item.number}. ${item.instruction} · ${binding?.confirmed ? "มีหมุดยืนยัน" :
        binding ? "ตำแหน่งร่างยังไม่ยืนยัน" : "ยังไม่มีหมุด"}`, item.id);
    }));
    byId("draft").value = selected;
    const draft = editor.binding(direction, selected);
    byId("instruction").textContent = step ? `${step.number}. ${step.instruction}` : "";
    mapSelection.textContent = step ? `ข้อ ${step.number} · ${step.instruction}` : "";
    mapSelection.dataset.picking = section.dataset.picking = String(Boolean(picking));
    byId("source").textContent = draft
      ? `พิกัด ${draft.coordinate.map(c => c.toFixed(6)).join(", ")} · ${draft.confirmed ? "ยืนยันแล้ว" :
        draft.source === "SAME_TRACE_SUGGESTION" ? "ระบบเสนอ ยังไม่ยืนยัน" : "ตำแหน่งที่เลือก ยังไม่ยืนยัน"}`
      : "ยังไม่มีหมุดสำหรับคำแนะนำข้อนี้";
    byId("bind").textContent = `${draft?.confirmed ? "เปลี่ยนหมุด" : "ผูกหมุด"}กับคำแนะนำข้อ ${step?.number ?? ""}`;
    byId("bind").disabled = !step;
    byId("confirm").disabled = !draft || draft.confirmed;
    byId("fwd").setAttribute("aria-pressed", String(direction === "FORWARD"));
    byId("rev").setAttribute("aria-pressed", String(direction === "REVERSE"));
    const list = byId("turns");
    unmount();
    unmount = mountConfirmedDetourTurns(L, map, list, [editor.confirmed(direction)],
      { mode: "DIRECT", routeId: "QA-ONLY", direction }, guidance);
    byId("empty").hidden = !list.hidden;
  }
  const select = next => { direction = next; selected = ""; picking = null; status(""); render(); };
  byId("fwd").addEventListener("click", () => select("FORWARD"));
  byId("rev").addEventListener("click", () => select("REVERSE"));
  byId("draft").addEventListener("change", e => { selected = e.target.value; picking = null; status(""); render(); });
  byId("confirm").addEventListener("click", () => {
    if (editor.confirm(direction, selected)) status("ยืนยันหมุดในร่างแล้ว ยังไม่ได้บันทึก");
    render();
  });
  byId("bind").addEventListener("click", () => {
    picking = { stepId: selected, replace: Boolean(editor.binding(direction, selected)?.confirmed) };
    status("แตะตำแหน่งเลี้ยวจริงบนแนวเส้น เมื่อเลือกแล้วตรวจพิกัดก่อนยืนยัน");
    mapSelection.dataset.picking = section.dataset.picking = "true";
    mapSelection.scrollIntoView({ block: "start", inline: "nearest" });
  });
  map.on("click", ({ latlng }) => {
    if (!picking) return;
    if (!editor.preview(direction, picking.stepId, [latlng.lng, latlng.lat], picking.replace)) {
      status("พิกัดอยู่นอกแนวเส้นหรือผิดลำดับ หากจุดจริงอยู่นอกเส้นให้แก้แนวเส้นก่อน");
      return;
    }
    picking = null;
    status("ตรวจหมายเลข ข้อความ และพิกัดเดิมก่อนยืนยันหมุด");
    render();
  });
  render();
}
