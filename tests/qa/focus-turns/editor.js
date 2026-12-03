import { createConfirmedTurnBindingEditor } from "./editor-module.js";
import { attachTurnMarkerDrag, mountConfirmedDetourTurns } from "./module.js";

export function mountPrivateEditor(L, map, inputs) {
  for (const id of ["focus", "direct", "close", "missing"]) document.getElementById(id).hidden = true;
  document.querySelector("h1").textContent = "ผูกหมุดคำแนะนำแอดมิน · ข้อมูลสมมุติ";
  const controls = document.createElement("section");
  controls.className = "qa-turn-editor";
  controls.innerHTML = '<h2>ร่างในหน้านี้เท่านั้น</h2><label for="draft">คำแนะนำเดิมทิศนี้</label><select id="draft"></select><p id="instruction"></p><p id="source"></p><button id="bind" type="button">ผูกหมุดกับคำแนะนำ</button><button id="confirm" type="button">ยืนยันในร่าง</button><button id="cancel-turn" type="button">ยกเลิกการย้ายหมุด</button><p id="state" role="status"></p>';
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
  const invalid = "พิกัดอยู่นอกแนวเส้นหรือผิดลำดับ หากจุดจริงอยู่นอกเส้นให้แก้แนวเส้นก่อน";
  const drag = {
    start(stepId) {
      const step = editor.guidance(direction).find(item => item.id === stepId);
      if (!step) return;
      selected = stepId;
      picking = null;
      byId("draft").value = selected;
      byId("instruction").textContent = `${step.number}. ${step.instruction}`;
      mapSelection.textContent = `ข้อ ${step.number} · ${step.instruction}`;
      mapSelection.dataset.picking = "true";
      status("กำลังย้ายหมุดเดิม ลากไปตำแหน่งแล้วตรวจพิกัด");
    },
    preview(stepId, coordinate) {
      status(editor.preview(direction, stepId, coordinate, true)
        ? "ตรวจหมายเลข ข้อความ และพิกัดเดิมก่อนยืนยันหมุด" : invalid);
      render();
    },
  };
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
      const button = document.createElement("button");
      button.type = "button";
      button.className = "hdms-confirmed-turn-pin qa-tentative-turn";
      button.dataset.turnId = instruction.id;
      button.setAttribute("aria-label", `หมุดร่างข้อ ${instruction.number}: ${instruction.instruction}`);
      const badge = document.createElement("span");
      badge.textContent = String(instruction.number);
      button.append(badge);
      const marker = L.marker([lat, lon], { draggable: true, keyboard: false, zIndexOffset: -800,
        icon: L.divIcon({ className: "hdms-confirmed-turn-icon", html: button, iconSize: [44,44], iconAnchor: [22,22] }),
      }).addTo(suggestions);
      attachTurnMarkerDrag(marker, instruction.id, drag);
      L.DomEvent.on(button, "click dblclick", L.DomEvent.stopPropagation);
      button.addEventListener("click", () => {
        if (marker.dragging.moved()) return;
        selected = instruction.id;
        render();
        byId("draft").focus({ preventScroll: true });
      });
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
    byId("bind").textContent = `${draft ? "ย้ายหมุด" : "ผูกหมุด"}กับคำแนะนำข้อ ${step?.number ?? ""}`;
    byId("bind").disabled = !step;
    byId("confirm").disabled = !draft || draft.confirmed;
    byId("cancel-turn").hidden = !editor.hasTentative(direction, selected) && !picking;
    byId("fwd").setAttribute("aria-pressed", String(direction === "FORWARD"));
    byId("rev").setAttribute("aria-pressed", String(direction === "REVERSE"));
    const list = byId("turns");
    unmount();
    unmount = mountConfirmedDetourTurns(L, map, list, [editor.confirmed(direction)],
      { mode: "DIRECT", routeId: "QA-ONLY", direction }, guidance, drag);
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
  byId("cancel-turn").addEventListener("click", () => {
    const restored = editor.cancel(direction, selected);
    picking = null;
    status(restored ? "ยกเลิกแล้ว คืนตำแหน่งหมุดก่อนย้าย" : "ยกเลิกการเลือกตำแหน่ง");
    render();
  });
  byId("bind").addEventListener("click", () => {
    picking = { stepId: selected, replace: Boolean(editor.binding(direction, selected)?.confirmed) };
    status("แตะตำแหน่งเลี้ยวจริงบนแนวเส้น เมื่อเลือกแล้วตรวจพิกัดก่อนยืนยัน");
    mapSelection.dataset.picking = section.dataset.picking = "true";
    byId("cancel-turn").hidden = false;
    mapSelection.scrollIntoView({ block: "start", inline: "nearest" });
  });
  map.on("click", ({ latlng }) => {
    if (!picking) return;
    if (!editor.preview(direction, picking.stepId, [latlng.lng, latlng.lat], picking.replace)) {
      status(invalid);
      return;
    }
    picking = null;
    status("ตรวจหมายเลข ข้อความ และพิกัดเดิมก่อนยืนยันหมุด");
    render();
  });
  render();
}
