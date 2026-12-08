import { createRoot } from "react-dom/client";
import { useState } from "react";
import { formatRegistryKmPost, searchRegistryRoutes, selectRegistrySection, type RegistryRoute } from "../../lib/roadnet-registry";

const routes: readonly RegistryRoute[] = [
  { ownerCode: "fixture-doh", routeCode: "0043", officialName: "สายทดสอบ ก", sections: [
    {sectionCode: "0302", sectionName: "ช่วงสมมติหนึ่ง", kmStartM: 0, kmEndM: 400},
    {sectionCode: "0303", sectionName: "ช่วงสมมติสอง", kmStartM: 400, kmEndM: 1400},
  ] },
  { ownerCode: "fixture-rural", routeCode: "0043", officialName: "สายทดสอบ ข", sections: [
    {sectionCode: "0302", sectionName: "ช่วงสมมติอีกโครงข่าย", kmStartM: 1500, kmEndM: 1900},
  ] },
];

function RoadnetRegistryFixture() {
  const [owner, setOwner] = useState("fixture-doh");
  const [query, setQuery] = useState("");
  const [sectionQuery, setSectionQuery] = useState("");
  const [selection, setSelection] = useState<Readonly<{ routeCode: string; sectionCode: string }> | null>(null);
  const visible = searchRegistryRoutes(routes, owner, query).flatMap(route =>
    route.sections.filter(section => !sectionQuery.trim() || section.sectionCode === sectionQuery.trim())
      .map(section => ({ route, section })));
  const selected = selection && selectRegistrySection(routes, owner, selection.routeCode, selection.sectionCode);
  return <main>
    <h1>ทะเบียนทางหลวง</h1>
    <p>ข้อมูลสังเคราะห์สำหรับตรวจพฤติกรรมเท่านั้น</p>
    <div className="filters">
      <label>เจ้าของโครงข่าย<select value={owner} onChange={event => { setOwner(event.target.value); setSelection(null); }}>
        <option value="fixture-doh">โครงข่ายสมมติ ก</option>
        <option value="fixture-rural">โครงข่ายสมมติ ข</option>
      </select></label>
      <label>รหัสหรือชื่อสายทาง<input value={query} onChange={event => {setQuery(event.target.value);setSelection(null);}} /></label>
      <label>รหัสตอนควบคุม<input value={sectionQuery} onChange={event => {setSectionQuery(event.target.value);setSelection(null);}} /></label>
    </div>
    <div className="table-wrap" role="region" aria-label="รายการตอนควบคุม" tabIndex={0}>
      <table aria-label="ตอนควบคุม"><thead><tr><th scope="col">สายทาง</th><th scope="col">ตอนควบคุม</th><th scope="col">ชื่อ</th><th scope="col">กม. เริ่ม</th><th scope="col">กม. สิ้นสุด</th></tr></thead>
        <tbody>{visible.map(({route,section}) => <tr key={JSON.stringify([route.routeCode, section.sectionCode])}>
          <td>{route.routeCode}</td>
          <td><button type="button" aria-pressed={selected === section} onClick={() =>
            setSelection({routeCode:route.routeCode,sectionCode:section.sectionCode})}>{section.sectionCode}</button></td>
          <td>{section.sectionName}</td><td>{formatRegistryKmPost(section.kmStartM)}</td><td>{formatRegistryKmPost(section.kmEndM)}</td>
        </tr>)}</tbody>
      </table>
    </div>
    {!visible.length && <p>ไม่พบตอนควบคุมตามตัวกรอง</p>}
    <output aria-live="polite">{selected ? `ตอนที่เลือก: ${selection?.routeCode} / ${selected.sectionCode} · ${selected.sectionName}` : "ยังไม่ได้เลือกตอน"}</output>
  </main>;
}

const node = document.getElementById("roadnet-fixture");
if (!node) throw new Error("Missing Roadnet test fixture root");
createRoot(node).render(<RoadnetRegistryFixture />);
