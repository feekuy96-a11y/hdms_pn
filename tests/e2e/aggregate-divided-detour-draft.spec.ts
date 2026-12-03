import { expect, test } from "@playwright/test";
import { selectValue } from "./helpers/select-value";
import type { DraftRecord, PendingDraftWrite } from "../../lib/aggregate-detour-draft-api";

const feed = { updatedAt: "2026-11-26T07:00:00.000Z", floodRoutes: [], detourRoutes: [], highwayLayers: [],
  offices: [], timelineUpdates: [], mitigationProjects: [], systemSettings: { name: "แผนที่ทดสอบ", org: "ทดสอบ", phone: "1586" } };
const id = "D2-11111111-1111-4111-8111-111111111111";
test("private split Add creates one header and independently saves and reopens both sides", async ({ page, baseURL, isMobile }) => {
  test.skip(process.env.NEXT_PUBLIC_HDMS_DIVIDED_DETOUR_AGGREGATE !== "1");
  const origin = new URL(baseURL!).origin;
  let record: DraftRecord | undefined;
  const writes: PendingDraftWrite[] = [];
  let lostCreate = true;
  const routed: string[] = [];
  let badRoad = false;
  let holdRoute: Promise<void> | undefined;
  const metadata = process.env.NEXT_PUBLIC_HDMS_SPLIT_DETOUR_METADATA === "1";
  const approvedUrl = (origin: string, destination: string) => 'https://www.google.com/maps/dir/?' +
    new URLSearchParams({api: "1", origin, destination}).toString();
  await page.route("**/*", r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
  await page.route(/\/route\/v1\/driving\//, async route => {
    const path = new URL(route.request().url()).pathname.split("/").at(-1)!;
    routed.push(decodeURIComponent(path));
    const coordinates = decodeURIComponent(path).split(";").map(pair => pair.split(",").map(Number));
    if (badRoad) coordinates[0] = [102,7];
    if (holdRoute) await holdRoute;
    return route.fulfill({ json: { code: "Ok", routes: [{
      distance: 1500, duration: 120, geometry: { type: "LineString", coordinates }, legs: [],
    }] } });
  });
  await page.route(/\/functions\/v1\/hdms-api\/?$/, r => r.fulfill({ json: feed }));
  await page.route("**/api/local-split-detour-drafts/", async r => {
    const data = r.request().postDataJSON();
    if (typeof data.operationId === "string") writes.push(data);
    if (data.action === "createDraft") {
      record ??= { detourId: id, revision: 1, shared: { ...data.shared, status: "DRAFT" }, details: {} };
      if (lostCreate) { lostCreate = false; return r.abort(); }
    }
    if (data.action === "listDrafts") {
      const items = record ? [{ detourId: id, revision: record.revision, shared: record.shared }] : [];
      return r.fulfill({ json: { items } });
    }
    if (data.action === "saveDraftDirection" && record) {
      expect(data.expectedRevision).toBe(record.revision);
      record = { ...record, revision: record.revision + 1, details: { ...record.details, [data.direction]: data.details } };
    }
    return r.fulfill({ json: record || {}, status: record ? 200 : 404 });
  });
  const enter = async (preview=false) => {
    await page.goto(`${process.env.BASE_PATH ?? ""}/admin/${preview?"?preview=divided-detour":""}`);
    await page.getByRole("button", { name: "ทางเลี่ยง", exact: true }).click();
  };
  await enter(true);
  await expect(page.getByRole("button", { name: /บันทึกทางเลี่ยงเข้าสู่ระบบสารสนเทศ/ })).toBeVisible();
  await page.locator("#detour-route-name-input").fill("ข้อมูลเส้นเดียวที่ยังไม่บันทึก");
  await expect(page.getByRole("button", { name: "เปิดรายการร่างแยกฝั่ง" })).toBeDisabled();
  expect(writes).toHaveLength(0);
  const shape=selectValue(page, { name: "รูปแบบเส้นทางเลี่ยง", exact: true });
  await shape.selectOption("SHARED");
  const singleA=page.getByRole("textbox",{name:"พิกัดจุด A",exact:true});
  await singleA.fill("6.88, 101.3");
  await singleA.blur();
  await expect(singleA).toHaveValue("6.88, 101.3");
  await shape.selectOption("DIVIDED");
  const form = page.getByRole("region", { name: "ทางเลี่ยงแยกฝั่งสำหรับเจ้าหน้าที่" });
  const editor = form.getByRole("region", { name: "จัดการทางเลี่ยงแยกฝั่ง", exact: true });
  const left=editor.getByRole("button",{name:"ซ้ายทาง · A → B",exact:true});
  const right=editor.getByRole("button",{name:"ขวาทาง · B → A",exact:true});
  for(const button of [left,right]) await expect(button).toBeEnabled();
  await expect(form.getByRole("heading",{name:"ทางเลี่ยงแยกฝั่ง",exact:true})).toBeVisible();
  await expect(editor.getByRole("heading",{name:"จัดการทางเลี่ยงแยกฝั่ง",exact:true})).toBeVisible();
  await expect(form.getByRole("heading",{name:/ร่าง|พรีวิว|ทดลอง/})).toHaveCount(0);
  await expect(page.getByRole("complementary",{name:"พรีวิวร่างทางเลี่ยง"})).toHaveCount(0);
  await expect(page.getByRole("button",{name:"ทดลองแบบฟอร์มแยกฝั่ง"})).toHaveCount(0);
  await expect(page.getByRole("button",{name:"สร้างร่างทางเลี่ยงแยกฝั่ง"})).toHaveCount(0);
  await expect(form.getByRole("button",{name:"เปิดรายการร่างแยกฝั่ง",exact:true})).toBeVisible();
  await expect(page.getByText("บันทึกข้อมูลแยกตามทิศ ข้อมูลที่บันทึกจะไม่เผยแพร่หน้าประชาชน",{exact:true})).toBeVisible();
  await expect(page.getByRole("button",{name:/บันทึกทางเลี่ยงเข้าสู่ระบบสารสนเทศ/})).toHaveCount(0);
  await expect(page.getByRole("textbox",{name:"พิกัดจุด A",exact:true})).toHaveCount(0);
  await expect(page.getByRole("region",{name:"คำแนะนำเส้นทางเลี่ยง",exact:true})).toHaveCount(0);
  const mode=page.getByRole("group",{name:"ทิศทางการเดินรถของทางเลี่ยง (A-B / B-A)"});
  await mode.getByRole("button",{name:/เฉพาะขากลับ/}).click();
  await expect(left).toHaveCount(0);
  await expect(right).toBeEnabled();
  await mode.getByRole("button",{name:/ไป-กลับ/}).click();
  await expect(left).toBeEnabled();
  await right.click();
  await expect(page.getByRole("button",{name:"กลับไปฟอร์มเส้นเดียว",exact:true})).toBeDisabled();
  await editor.getByRole("button",{name:"ยกเลิกการแก้ฝั่งนี้",exact:true}).click();
  await page.getByRole("button",{name:"กลับไปฟอร์มเส้นเดียว",exact:true}).click();
  await expect(page.locator("#detour-route-name-input")).toHaveValue("ข้อมูลเส้นเดียวที่ยังไม่บันทึก");
  await expect(singleA).toHaveValue("6.88, 101.3");
  await shape.selectOption("DIVIDED");
  await page.locator("#detour-route-name-input").fill("ร่างสมมุติแยกฝั่ง");
  expect(writes).toHaveLength(0);
  const mapTab = page.getByRole("button",{name:"แผนที่ GIS",exact:true});
  const formTab = page.getByRole("button",{name:"ฟอร์มข้อมูล",exact:true});
  const map = page.locator("[data-hdms-map] .leaflet-container, .leaflet-container[data-hdms-map]").first();
  const existingHandle=()=>map.locator(".doh-vertex-handle", {has:page.locator('[style*="#0284c7"]')}).last();
  const positionOf=async(hit=false):Promise<{x:number;y:number}>=> {
    let target:{x:number;y:number}|null=null;
    await expect.poll(async()=>{
      target=await existingHandle().evaluate((node, requireHit)=>{
        const b=node.getBoundingClientRect();
        const x=Math.round(b.x+b.width/2),y=Math.round(b.y+b.height/2);
        return b.width>0&&b.height>0&&(!requireHit||node.contains(document.elementFromPoint(x,y))) ? {x,y} : null;
      },hit);
      return target!==null;
    }).toBe(true);
    return target!;
  };
  let touchId=1;
  async function dragExisting(dx:number,dy:number,zoom=false,expectProvider=false) {
    const before=routed.length;
    if (isMobile) await mapTab.tap();
    const handle=existingHandle();
    await expect(handle).toBeVisible();
    if (zoom) {
      const start=await positionOf();
      await page.mouse.move(start.x,start.y);
      await page.mouse.wheel(0,-900);
    }
    const start=await positionOf(true);
    if (isMobile) {
      const input=await page.context().newCDPSession(page);
      const id=touchId++;
      try {
        await input.send("Input.dispatchTouchEvent",{type:"touchStart", touchPoints:[{...start,id}]});
        for(const scale of [0.3,0.65,1]) await input.send("Input.dispatchTouchEvent",{
          type:"touchMove",touchPoints:[{x:Math.round(start.x+dx*scale),y:Math.round(start.y+dy*scale),id}],
        });
        await input.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
      } finally { await input.detach(); }
      if (expectProvider) await expect.poll(()=>routed.length).toBe(before+1);
      await formTab.press("Enter");
      await expect(formTab).toHaveAttribute("aria-pressed","true");
    } else {
      await page.mouse.move(start.x,start.y);
      await page.mouse.down();
      await page.mouse.move(start.x+dx,start.y+dy,{steps:6});
      await page.mouse.up();
    }
    return start;
  }
  async function save(side: "A → B" | "B → A", start: string, end: string) {
    await editor.getByRole("button", { name: side === "A → B" ? "ซ้ายทาง · A → B" : "ขวาทาง · B → A", exact: true }).click();
    const sideForm = editor.getByRole("region", { name: `แผงแก้ไขทิศ ${side}`, exact: true });
    await sideForm.getByRole("textbox", { name: /^ต้นทาง/ }).fill(start);
    await sideForm.getByRole("textbox", { name: /^ปลายทาง/ }).fill(end);
    if (side === "B → A") {
      await sideForm.getByRole("button", { name: "คำนวณตามถนน", exact: true }).click();
      await expect(sideForm.getByRole("status")).toHaveText("คำนวณแนวเส้นของทิศนี้แล้ว ตรวจบนแผนที่ก่อนบันทึก");
      const modes=sideForm.getByRole("group",{name:"โหมดแก้แนวเส้นทิศนี้"});
      const road=modes.getByRole("button",{name:"โหมดตามถนน",exact:true});
      await expect(road).toHaveAttribute("aria-pressed","true");
      const midpoint=sideForm.getByRole("button",{name:"เพิ่มจุดกึ่งกลางอัตโนมัติ",exact:true});
      const before=routed.length;
      await modes.getByRole("button",{name:"ดัดเส้นอิสระ",exact:true}).click();
      await midpoint.click();
      expect(routed).toHaveLength(before);
      await sideForm.getByRole("button",{name:"ย้อนกลับ",exact:true}).click();
      await road.click();
      await sideForm.getByText("กรอกพิกัดแนวเส้นเพิ่มเติม",{exact:true}).click();
      const path=sideForm.getByRole("textbox",{name:/^พิกัดแนวเส้น/});
      const existing=await path.inputValue();
      badRoad=true;
      await midpoint.click();
      await expect(sideForm.getByRole("status")).toHaveText(/ไม่ได้แทนแนวเดิม/);
      await expect(path).toHaveValue(existing);
      badRoad=false;
      await modes.getByRole("button",{name:"ดัดเส้นอิสระ",exact:true}).click();
      await midpoint.click();
      await road.click();
      const map=page.locator("[data-hdms-map] .leaflet-container, .leaflet-container[data-hdms-map]").first();
      const mid=map.locator(".doh-vertex-mid").first();
      if (isMobile) await page.getByRole("button",{name:"แผนที่ GIS",exact:true}).tap();
      await expect(mid).toBeVisible();
      // The test road is short; approach the midpoint before selecting it so an
      // adjacent endpoint's larger tap target is not covering it at overview zoom.
      const marker=(await mid.boundingBox())!;
      await page.mouse.move(marker.x+marker.width/2,marker.y+marker.height/2);
      await page.mouse.wheel(0,-900);
      await expect.poll(async()=>mid.evaluate(node=>{
        const r=node.getBoundingClientRect();
        return node.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      })).toBe(true);
      if (isMobile) {
        await mid.tap();
        await page.getByRole("button",{name:"ฟอร์มข้อมูล",exact:true}).tap();
      } else await mid.click();
      await expect(sideForm.getByRole("status")).toHaveText(/คำนวณจุดดัดตามถนนให้ทิศนี้แล้ว/);
      expect(routed.at(-1)?.startsWith("101.3,6.9;")).toBe(true);
      expect(routed.at(-1)?.endsWith(";101.31,6.91")).toBe(true);
      const beforeDrag=await path.inputValue();
      const requestCount=routed.length;
      await modes.getByRole("button",{name:"ดัดเส้นอิสระ",exact:true}).click();
      await dragExisting(18,-24);
      await expect(path).not.toHaveValue(beforeDrag);
      const freePath=await path.inputValue();
      expect(freePath.split("\n")).toHaveLength(beforeDrag.split("\n").length);
      expect(freePath.split("\n").at(0)).toBe(beforeDrag.split("\n").at(0));
      expect(freePath.split("\n").at(-1)).toBe(beforeDrag.split("\n").at(-1));
      expect(routed).toHaveLength(requestCount);
      await road.click();
      await dragExisting(-26,17,false,true);
      await expect(path).not.toHaveValue(freePath);
      expect(routed).toHaveLength(requestCount+1);
      expect(routed.at(-1)?.startsWith("101.3,6.9;")).toBe(true);
      expect(routed.at(-1)?.endsWith(";101.31,6.91")).toBe(true);
      const roadPath=await path.inputValue();
      badRoad=true;
      const rejectedPosition=await dragExisting(36,31,false,true);
      await expect(sideForm.getByRole("status")).toHaveText(/ไม่ได้แทนแนวเดิม/);
      await expect(path).toHaveValue(roadPath);
      if (isMobile) await mapTab.tap();
      await expect.poll(async()=>{
        const actual=await positionOf();
        return Math.hypot(actual.x-rejectedPosition.x,actual.y-rejectedPosition.y);
      }).toBeLessThanOrEqual(2);
      if (isMobile) await formTab.tap();
      badRoad=false;


    } else {
      await sideForm.getByLabel("นำเข้าแนวเส้นเพื่อแก้รายละเอียดภายหลัง").setInputFiles({
        name: "test.geojson", mimeType: "application/geo+json",
        buffer: Buffer.from(JSON.stringify({ type: "Feature", properties: {}, geometry: {
          type: "LineString", coordinates: [[101.32, 6.92], [101.33, 6.93]],
        } })),
      });
      await expect(sideForm.getByRole("status")).toHaveText("นำเข้าเฉพาะแนวเส้นทิศนี้แล้ว ตรวจบนแผนที่ก่อนบันทึก");
    }
    await sideForm.getByRole("button", { name: "วิเคราะห์คำแนะนำ", exact: true }).click();
    const advice = sideForm.getByRole("textbox", { name: "คำแนะนำการเดินทางทิศนี้" });
    await expect(advice).toHaveValue(/ขับไปตามทางเลี่ยง/);
    expect(await advice.inputValue()).not.toContain("เปิดใช้งานเฉพาะ");
    await advice.fill((await advice.inputValue()) + "\nตรวจทิศ " + side);
    if (metadata) {
      const url = sideForm.getByRole("textbox", { name: "Google Maps URL ที่เจ้าหน้าที่อนุมัติ" });
      await sideForm.getByLabel("เวลาเดินทาง (นาที)").fill(side === "B → A" ? "9" : "12");
      await sideForm.getByLabel("สภาพผิวทาง").fill(side === "B → A" ? "คอนกรีต" : "ลาดยาง");
      await url.fill(approvedUrl(end, start));
      await expect(sideForm.getByRole("button", { name: `บันทึกทิศ ${side}`, exact: true })).toBeDisabled();
      await url.fill(approvedUrl(start, end));
      await sideForm.getByText(/พิกัดรูปและพื้นที่ต้นทาง/).click();
      await sideForm.getByRole("button", {name: /ใช้พิกัดหมุดต้นทาง/}).click();
      const startDetails = sideForm.getByRole("group", {name: /ข้อมูลต้นทาง/});
      await startDetails.getByLabel("ตำบล").fill(side === "B → A" ? "ตำบลทดสอบกลับ" : "ตำบลทดสอบไป");
      await startDetails.getByLabel("อำเภอ").fill("อำเภอทดสอบ");
      await startDetails.getByLabel("จังหวัด").fill("ปัตตานี");
    }
    if (metadata && side==="B → A") {
      const swap=sideForm.getByRole("button",{name:"สลับหมุด A ↔ B เฉพาะทิศนี้",exact:true});
      const startBox=sideForm.getByRole("textbox",{name:/^ต้นทาง B/});
      const endBox=sideForm.getByRole("textbox",{name:/^ปลายทาง A/});
      await swap.click();
      await sideForm.getByRole("button",{name:"ไม่สลับ",exact:true}).click();
      await expect(startBox).toHaveValue(start);
      await swap.click();
      await sideForm.getByRole("button",{name:"ยืนยันการสลับหมุด",exact:true}).click();
      await expect(startBox).toHaveValue(end);
      await expect(endBox).toHaveValue(start);
      await expect(advice).toHaveValue("");
      await expect(sideForm.getByLabel("เวลาเดินทาง (นาที)")).toHaveValue("");
      const url=sideForm.getByLabel("Google Maps URL ที่เจ้าหน้าที่อนุมัติ");
      await expect(url).toHaveValue("");
      const endDetails=sideForm.getByRole("group",{name:/ข้อมูลปลายทาง/});
      await endDetails.getByText(/พิกัดรูปและพื้นที่ปลายทาง/).click();
      await expect(endDetails.getByLabel("ตำบล")).toHaveValue("ตำบลทดสอบกลับ");
      await swap.click();
      await sideForm.getByRole("button",{name:"ยืนยันการสลับหมุด",exact:true}).click();
      await expect(startBox).toHaveValue(start);
      await expect(endBox).toHaveValue(end);
      await advice.fill("ตรวจทิศ "+side);
      await url.fill(approvedUrl(start,end));
      await sideForm.getByLabel("เวลาเดินทาง (นาที)").fill("9");
    }
    const saveButton=sideForm.getByRole("button", { name: `บันทึกทิศ ${side}`, exact: true });
    if (side==="B → A") {
      expect(writes).toHaveLength(0);
      await saveButton.click();
      await expect(sideForm.getByRole("alert")).toBeVisible();
      expect(writes).toHaveLength(1);
      expect(writes[0].action).toBe("createDraft");
    }
    await saveButton.click();
    await expect(sideForm).toHaveCount(0);
    if (side==="B → A") {
      expect(writes[0]).toEqual(writes[1]);
      await expect(form.getByText("เปิดร่าง: ร่างสมมุติแยกฝั่ง",{exact:true})).toBeVisible();
    }
  }
  await save("B → A", "6.9000, 101.3000", "6.9100, 101.3100");
  if (metadata && record?.details.ba) record.details.ba.start.url="https://fixture.invalid/private-signed-photo.png";
  const reverse = structuredClone(record?.details.ba);
  await enter();
  await form.getByRole("button", { name: "เปิดรายการร่างแยกฝั่ง" }).click();
  await form.getByRole("button", { name: "ร่างสมมุติแยกฝั่ง", exact: true }).click();
  await expect(page.locator("#detour-route-name-input")).toHaveValue("ร่างสมมุติแยกฝั่ง");
  await save("A → B", "6.9200, 101.3200", "6.9300, 101.3300");
  expect(record?.details.ba).toEqual(reverse);
  expect(routed).toEqual(expect.arrayContaining(["101.3,6.9;101.31,6.91", "101.32,6.92;101.33,6.93"]));
  expect(record?.details.ba?.guidance).toContain("ตรวจทิศ B → A");
  expect(record?.details.ab?.guidance).toContain("ตรวจทิศ A → B");
  expect(record?.details.ab?.start.coord).toEqual([101.32, 6.92]);
  expect(writes.map(x => x.action)).toEqual(["createDraft", "createDraft", "saveDraftDirection", "saveDraftDirection"]);
  const sisterBefore=structuredClone(record?.details.ab);
  await editor.getByRole("button",{name:"ขวาทาง · B → A",exact:true}).click();
  const pendingPanel=editor.getByRole("region",{name:"แผงแก้ไขทิศ B → A",exact:true});
  const beforeLate=routed.length;
  const postponed=Promise.withResolvers<void>();
  holdRoute=postponed.promise;
  try {
    await dragExisting(21,-23,true,true);
    await expect.poll(()=>routed.length).toBe(beforeLate+1);
    const lateUrl=routed.at(-1)!;
    await pendingPanel.getByRole("button",{name:"ปิดแผงและยกเลิกการแก้ที่ยังไม่บันทึก",exact:true}).click();
    await expect(pendingPanel).toHaveCount(0);
    await editor.getByRole("button",{name:"ซ้ายทาง · A → B",exact:true}).click();
    const other=editor.getByRole("region",{name:"แผงแก้ไขทิศ A → B",exact:true});
    const late=page.waitForResponse(r=>decodeURIComponent(new URL(r.url()).pathname).endsWith(lateUrl));
    postponed.resolve();
    await (await late).finished();
    await expect(other.getByRole("textbox",{name:/^ต้นทาง A/})).toHaveValue("6.92, 101.32");
    await expect(other.getByRole("textbox",{name:/^ปลายทาง B/})).toHaveValue("6.93, 101.33");
    await expect(other.getByText(/คำนวณจุดดัดตามถนนให้ทิศนี้แล้ว/)).toHaveCount(0);
    await other.getByRole("button",{name:"ยกเลิกการแก้ฝั่งนี้",exact:true}).click();
    expect(record?.details.ab).toEqual(sisterBefore);
    expect(record?.details.ba).toEqual(reverse);
  } finally { postponed.resolve(); holdRoute=undefined; }

  if (metadata) {
    expect(reverse?.start.photoCoord).toEqual([101.3, 6.9]);
    expect(reverse?.start.area).toEqual({ subdistrict: "ตำบลทดสอบกลับ", district: "อำเภอทดสอบ", province: "ปัตตานี" });
    expect(record?.details.ab).toMatchObject({ durationMinutes: 12, surfaceCondition: "ลาดยาง", googleMapsUrl: approvedUrl("6.9200, 101.3200","6.9300, 101.3300") });
    await editor.getByRole("button", { name: "ขวาทาง · B → A", exact: true }).click();
    const reverseForm = editor.getByRole("region", { name: "แผงแก้ไขทิศ B → A", exact: true });
    await expect(reverseForm.getByRole("button",{name:"สลับหมุด A ↔ B เฉพาะทิศนี้",exact:true})).toBeDisabled();
    await expect(reverseForm.getByText("สลับไม่ได้เมื่อมีรูปที่บันทึกไว้ รูปและข้อมูลเดิมยังอยู่ครบ",{exact:true})).toBeVisible();
    await expect(reverseForm.getByLabel("เวลาเดินทาง (นาที)")).toHaveValue("9");
    await expect(reverseForm.getByLabel("สภาพผิวทาง")).toHaveValue("คอนกรีต");
    await expect(reverseForm.getByLabel("Google Maps URL ที่เจ้าหน้าที่อนุมัติ")).toHaveValue(approvedUrl("6.9000, 101.3000","6.9100, 101.3100"));
    await reverseForm.getByLabel("เวลาเดินทาง (นาที)").fill("");
    await reverseForm.getByLabel("สภาพผิวทาง").fill("");
    await reverseForm.getByLabel("Google Maps URL ที่เจ้าหน้าที่อนุมัติ").fill("");
    await reverseForm.getByText(/พิกัดรูปและพื้นที่ต้นทาง/).click();
    const reverseStart = reverseForm.getByRole("group", {name: /ข้อมูลต้นทาง/});
    const photoCoordinate = reverseStart.getByLabel(/พิกัดรูปต้นทาง/);
    await expect(photoCoordinate).toHaveValue("6.9, 101.3");
    await reverseStart.getByRole("button", { name: "ปักพิกัดรูปบนแผนที่", exact: true }).click();
    const map = page.locator("[data-hdms-map] .leaflet-container, .leaflet-container[data-hdms-map]").first();
    await expect(map).toBeVisible();
    await expect(map).toHaveCSS("cursor", "crosshair");
    const size = (await map.boundingBox())!;
    const position = { x: Math.round(size.width * 0.55), y: Math.round(size.height * 0.52) };
    if (isMobile) {
      await map.tap({ position });
      if (!await reverseStart.isVisible()) await page.getByRole("button", {name:"ฟอร์มข้อมูล",exact:true}).tap();
    } else await map.click({ position });
    await expect(photoCoordinate).not.toHaveValue("6.9, 101.3");
    await expect(photoCoordinate).not.toHaveValue("");
    await expect(reverseForm.getByRole("textbox", { name: /^ต้นทาง B/ })).toHaveValue("6.9, 101.3");
    for (const label of ["ตำบล", "อำเภอ", "จังหวัด", "พิกัดรูปต้นทาง B (ละติจูด, ลองจิจูด)"]) await reverseStart.getByLabel(label, {exact:true}).fill("");
    const before = structuredClone(record?.details.ab);
    await reverseForm.getByRole("button", { name: "บันทึกทิศ B → A", exact: true }).click();
    await expect(reverseForm).toHaveCount(0);
    expect(writes.at(-1)).toMatchObject({direction: "ba", details: {
      start: {photoCoord: null, area: null}, durationMinutes: null, surfaceCondition: null, googleMapsUrl: null,
    }});
    expect(record?.details.ab).toEqual(before);
  } else {
    const oldWrite = writes.at(-1)!;
    expect(oldWrite).not.toHaveProperty("details.durationMinutes");
    expect(oldWrite).not.toHaveProperty("details.start.photoCoord");
  }
});
