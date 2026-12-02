import { expect, test } from "@playwright/test";
import { selectValue } from "./helpers/select-value";
import type { DraftRecord, PendingDraftWrite } from "../../lib/aggregate-detour-draft-api";

const feed = { updatedAt: "2026-11-26T07:00:00.000Z", floodRoutes: [], detourRoutes: [], highwayLayers: [],
  offices: [], timelineUpdates: [], mitigationProjects: [], systemSettings: { name: "แผนที่ทดสอบ", org: "ทดสอบ", phone: "1586" } };
const id = "D2-11111111-1111-4111-8111-111111111111";
test("private split Add creates one header and independently saves and reopens both sides", async ({ page, baseURL }) => {
  test.skip(process.env.NEXT_PUBLIC_HDMS_DIVIDED_DETOUR_AGGREGATE !== "1");
  const origin = new URL(baseURL!).origin;
  let record: DraftRecord | undefined;
  const writes: PendingDraftWrite[] = [];
  let lostCreate = true;
  const routed: string[] = [];
  await page.route("**/*", r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
  await page.route(/\/route\/v1\/driving\//, route => {
    const path = new URL(route.request().url()).pathname.split("/").at(-1)!;
    routed.push(decodeURIComponent(path));
    const coordinates = decodeURIComponent(path).split(";").map(pair => pair.split(",").map(Number));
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
  const enter = async () => {
    await page.goto(`${process.env.BASE_PATH ?? ""}/admin/`);
    await page.getByRole("button", { name: "ทางเลี่ยง", exact: true }).click();
  };
  await enter();
  await expect(page.getByRole("button", { name: /บันทึกทางเลี่ยงเข้าสู่ระบบสารสนเทศ/ })).toBeVisible();
  await page.locator("#detour-route-name-input").fill("ข้อมูลเส้นเดียวที่ยังไม่บันทึก");
  await expect(page.getByRole("button", { name: "เปิดรายการร่างแยกฝั่ง" })).toBeDisabled();
  expect(writes).toHaveLength(0);
  await selectValue(page, { name: "รูปแบบเส้นทางเลี่ยง", exact: true }).selectOption("DIVIDED");
  await page.locator("#detour-route-name-input").fill("ร่างสมมุติแยกฝั่ง");
  const form = page.getByRole("region", { name: "ร่างทางเลี่ยงแยกฝั่งสำหรับเจ้าหน้าที่" });
  await expect(page.getByRole("button", { name: /บันทึกทางเลี่ยงเข้าสู่ระบบสารสนเทศ/ })).toHaveCount(0);
  await form.getByRole("button", { name: "สร้างร่างทางเลี่ยงแยกฝั่ง" }).click();
  await expect(form.getByRole("alert")).toBeVisible();
  await form.getByRole("button", { name: "สร้างร่างทางเลี่ยงแยกฝั่ง" }).click();
  await expect(form.getByText("เปิดร่าง: ร่างสมมุติแยกฝั่ง", { exact: true })).toBeVisible();
  expect(writes[0]).toEqual(writes[1]);
  const editor = form.getByRole("region", { name: "แก้ร่างทางเลี่ยงแยกฝั่ง", exact: true });
  await editor.getByLabel(/ฝั่งถนนจริงของทิศ/).selectOption("left");
  async function save(side: "A → B" | "B → A", start: string, end: string) {
    await editor.getByRole("button", { name: side === "A → B" ? "ซ้ายทาง · A → B" : "ขวาทาง · B → A", exact: true }).click();
    const sideForm = editor.getByRole("region", { name: `แผงแก้ร่างทิศ ${side}`, exact: true });
    await sideForm.getByRole("textbox", { name: /^ต้นทาง/ }).fill(start);
    await sideForm.getByRole("textbox", { name: /^ปลายทาง/ }).fill(end);
    if (side === "B → A") {
      await sideForm.getByRole("button", { name: "คำนวณตามถนน", exact: true }).click();
      await expect(sideForm.getByRole("status")).toHaveText("คำนวณแนวร่างของทิศนี้แล้ว ตรวจบนแผนที่ก่อนบันทึก");
    } else {
      await sideForm.getByLabel("นำเข้าแนวเส้นเพื่อแก้รายละเอียดภายหลัง").setInputFiles({
        name: "test.geojson", mimeType: "application/geo+json",
        buffer: Buffer.from(JSON.stringify({ type: "Feature", properties: {}, geometry: {
          type: "LineString", coordinates: [[101.32, 6.92], [101.33, 6.93]],
        } })),
      });
      await expect(sideForm.getByRole("status")).toHaveText("นำเข้าเฉพาะแนวร่างทิศนี้แล้ว ตรวจบนแผนที่ก่อนบันทึก");
    }
    await sideForm.getByRole("button", { name: "วิเคราะห์คำแนะนำ", exact: true }).click();
    const advice = sideForm.getByRole("textbox", { name: "คำแนะนำการเดินทางทิศนี้ (ร่าง)" });
    await expect(advice).toHaveValue(/ขับไปตามทางเลี่ยง/);
    expect(await advice.inputValue()).not.toContain("เปิดใช้งานเฉพาะ");
    await advice.fill((await advice.inputValue()) + "\nตรวจทิศ " + side);
    await sideForm.getByRole("button", { name: `บันทึกทิศ ${side}`, exact: true }).click();
    await expect(sideForm).toHaveCount(0);
  }
  await save("B → A", "6.9000, 101.3000", "6.9100, 101.3100");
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
});
