import { expect, test } from "@playwright/test";
import { selectValue } from "./helpers/select-value";

test("split guidance exposes one focused, editable field for the selected direction", async ({ page, baseURL, isMobile }) => {
  test.skip(process.env.NEXT_PUBLIC_HDMS_DIVIDED_DETOUR_AGGREGATE !== "1");
  const origin = new URL(baseURL!).origin;
  const writeCalls: string[] = [];
  const routing: string[] = [];
  await page.route("**/*", r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
  await page.route("**/api/local-split-detour-drafts/", r => {
    writeCalls.push(r.request().postDataJSON().action);
    return r.abort();
  });
  await page.route(/\/functions\/v1\/hdms-api\/?$/, r => r.fulfill({ json: {
    updatedAt: "2026-11-26T07:00:00.000Z", floodRoutes: [], detourRoutes: [], highwayLayers: [], offices: [],
    timelineUpdates: [], mitigationProjects: [], systemSettings: { name: "ทดสอบแผนที่", org: "ทดสอบ", phone: "1586" },
  } }));
  await page.route(/\/route\/v1\/driving\//, r => {
    const path = decodeURIComponent(new URL(r.request().url()).pathname.split("/").at(-1)!);
    routing.push(path);
    const coordinates = path.split(";").map(pair => pair.split(",").map(Number));
    return r.fulfill({ json: { code: "Ok", routes: [{ distance: 1500, duration: 120,
      geometry: { type: "LineString", coordinates }, legs: [] }] } });
  });
  await page.goto(`${process.env.BASE_PATH ?? ""}/admin/`);
  await page.getByRole("button", { name: "ทางเลี่ยง", exact: true }).click();
  await selectValue(page, { name: "รูปแบบเส้นทางเลี่ยง", exact: true }).selectOption("DIVIDED");
  const form=page.getByRole("region",{name:"ทางเลี่ยงแยกฝั่งสำหรับเจ้าหน้าที่",exact:true});
  await expect(form.getByRole("heading",{name:"ทางเลี่ยงแยกฝั่ง",exact:true})).toBeVisible();
  await expect(form.getByRole("heading",{name:"จัดการทางเลี่ยงแยกฝั่ง",exact:true})).toBeVisible();
  await expect(form.getByRole("heading",{name:/ร่าง|พรีวิว|ทดลอง/})).toHaveCount(0);
  await expect(form.getByRole("button",{name:"เปิดรายการร่างแยกฝั่ง",exact:true})).toBeVisible();
  const entry=page.getByRole("button",{name:"ขวาทาง · B → A",exact:true});
  if (isMobile) await entry.tap(); else await entry.click();
  const panel=page.getByRole("region",{name:"แผงแก้ไขทิศ B → A",exact:true});
  const active=panel.getByRole("group",{name:"คำแนะนำสำหรับประชาชน · B → A",exact:true});
  await expect(panel.getByRole("group",{name:"คำแนะนำสำหรับประชาชน · A → B",exact:true})).toHaveCount(0);
  await expect(active.getByRole("textbox")).toHaveCount(1);
  await expect(active.getByRole("button")).toHaveCount(1);
  const generate=active.getByRole("button",{name:"วิเคราะห์คำแนะนำ",exact:true});
  await expect(generate).toBeDisabled();
  await panel.getByRole("textbox",{name:/^ต้นทาง B/}).fill("6.9, 101.3");
  await panel.getByRole("textbox",{name:/^ปลายทาง A/}).fill("6.91, 101.31");
  await panel.getByRole("button",{name:"ใช้เส้นตรงระหว่างหมุด",exact:true}).click();
  await generate.click();
  const advice=active.getByRole("textbox",{name:"คำแนะนำการเดินทางทิศนี้"});
  await expect(advice).toHaveValue(/ขับไปตามทางเลี่ยง/);
  await advice.fill("เจ้าหน้าที่ทดสอบแก้คำแนะนำเฉพาะขากลับ");
  await expect(advice).toHaveValue("เจ้าหน้าที่ทดสอบแก้คำแนะนำเฉพาะขากลับ");
  expect(routing).toContain("101.3,6.9;101.31,6.91");
  expect(writeCalls).toEqual([]);
});
