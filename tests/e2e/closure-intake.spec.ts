import { expect, test } from "@playwright/test";

test.skip(process.env.NEXT_PUBLIC_HDMS_CLOSURE_INTAKE_ENABLED !== "1", "isolated intake build only");

test("login-free intake saves, restores, edits and hides only its local report", async ({ page, baseURL }) => {
  const base = process.env.BASE_PATH || "";
  const url = new URL(baseURL!);
  let saved: { capability: string; revision: number } | null = null;
  let writes = 0;
  const system = { updatedAt: "", floodRoutes: [], detourRoutes: [], highwayLayers: [], offices: [],
    timelineUpdates: [], mitigationProjects: [], systemSettings: { name: "ชุดทดสอบ", org: "ปัตตานี", phone: "1586" } };
  await page.route("**/*", async route => {
    const request = route.request(), target = new URL(request.url());
    if (target.origin === url.origin) return route.continue();
    if (target.pathname.endsWith("/functions/v1/hdms-closure-intake")) {
      const headers = { "Access-Control-Allow-Origin": url.origin, "Access-Control-Allow-Headers": "content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      expect(request.method()).toBe("POST");
      expect(request.headers().authorization).toBeUndefined();
      const body = request.postDataJSON();
      expect(body.capability).toMatch(/^[a-f0-9]{64}$/);
      if (!saved) {
        expect(body).toMatchObject({ operation: "create", revision: 0, report: { highway: "43", kmA: "1+000", kmB: "2+000", areaA: "พื้นที่ทดสอบ A", landmarkB: "จุดทดสอบ B", note: "ข้อมูลสมมุติ" } });
        expect(body.report.line).toHaveLength(2);
        expect(body.report.photo).toBeUndefined();
        saved = { capability: body.capability, revision: 1 };
      } else {
        expect(body.capability).toBe(saved.capability);
        expect(body.revision).toBe(saved.revision);
        if (body.operation === "update") {
          expect(body.report.detail).toBe("ปรับเหตุผลทดสอบ");
          saved.revision++;
        } else {
          expect(body.operation).toBe(writes === 2 ? "delete" : "restore");
          expect(body.report).toBeUndefined();
          saved.revision++;
        }
      }
      writes++;
      return route.fulfill({ status: 204, headers });
    }
    if (target.pathname.endsWith("/functions/v1/hdms-api")) return route.fulfill({ json: system });
    if (target.pathname.endsWith("/doh_public_road_closure_notices")) return route.fulfill({ json: [] });
    if (target.pathname.includes("/auth/v1/")) throw Error("intake must not require sign-in");
    return route.abort();
  });
  await page.goto(base + "/admin/");
  const entry = page.getByRole("button", { name: "แจ้งปิดการจราจร", exact: true });
  await entry.click();
  const dialog = page.getByRole("dialog", { name: "แจ้งปิดการจราจร" });
  await dialog.getByLabel("หมายเลขทางหลวง").fill("43");
  await dialog.getByLabel("หลัก กม. A").fill("1+000");
  await dialog.getByLabel("หลัก กม. B").fill("2+000");
  await dialog.getByLabel("เหตุผลที่ปิด").fill("เหตุผลทดสอบ");
  await dialog.getByLabel("พื้นที่ A").fill("พื้นที่ทดสอบ A");
  await dialog.getByLabel("จุดสังเกต B").fill("จุดทดสอบ B");
  await dialog.getByLabel("เริ่มปิด (วันและเวลาไทย)").fill("2026-12-05T08:00");
  await dialog.getByLabel("สิ้นสุดการปิดทาง (วันและเวลาไทย)").fill("2026-12-05T17:00");
  await dialog.getByLabel("รายละเอียดเพิ่มเติม").fill("ข้อมูลสมมุติ");
  const image = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==","base64");
  await dialog.getByLabel("แนบรูปจุด A").setInputFiles({name:"local.png",mimeType:"image/png",buffer:image});
  await expect(dialog.getByRole("img",{name:"รูปจุดปิด A"})).toBeVisible();
  await expect(dialog.getByRole("img",{name:"รูปจุดปิด B"})).toHaveCount(0);
  const map = dialog.getByTestId("closure-intake-map").locator(".leaflet-container");
  for (const [side, x, y] of [["A", 55, 95], ["B", 145, 135]] as const) {
    await dialog.getByRole("button", { name: "ปักจุด " + side }).click();
    await map.click({ position: { x, y } });
  }
  await dialog.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(dialog.getByRole("status")).toHaveText("ส่งข้อมูลแล้ว");
  await expect(map.locator(".hdms-published-closure-line")).toHaveAttribute("stroke", "#c2410c");
  await expect(map.locator(".hdms-published-closure-endpoint")).toHaveCount(2);
  await expect(dialog.getByText(/เลขรับ|ติดตามสถานะ/)).toHaveCount(0);
  expect(writes).toBe(1);
  await page.reload();
  await entry.click();
  await expect(dialog.getByRole("status")).toHaveText("ส่งข้อมูลแล้ว");
  expect(writes).toBe(1);
  await dialog.getByRole("button", { name: "แก้ไข", exact: true }).click();
  await dialog.getByLabel("เหตุผลที่ปิด").fill("ปรับเหตุผลทดสอบ");
  await dialog.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(dialog.getByRole("status")).toHaveText("ส่งข้อมูลแล้ว");
  expect(writes).toBe(2);
  await dialog.getByRole("button", { name: "ลบ", exact: true }).click();
  await expect(map.locator(".hdms-published-closure-line")).toHaveCount(0);
  await expect(dialog.getByText("ส่งข้อมูลแล้ว", { exact: true })).toHaveCount(0);
  expect(writes).toBe(3);
  await page.reload();
  await entry.click();
  await expect(dialog.getByRole("status")).toHaveText("ซ่อนข้อมูลแล้ว");
  await expect(map.locator(".hdms-published-closure-line")).toHaveCount(0);
  await dialog.getByRole("button", { name: "คืนข้อมูล", exact: true }).click();
  await expect(dialog.getByRole("status")).toHaveText("ส่งข้อมูลแล้ว");
  await expect(map.locator(".hdms-published-closure-endpoint")).toHaveCount(2);
  expect(writes).toBe(4);
  await page.goto(base + "/");
  await expect(page.getByRole("button", { name: "แจ้งปิดการจราจร" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "ประกาศปิดการจราจร" })).toHaveCount(0);
});
