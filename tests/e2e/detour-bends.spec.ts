import { expect, test } from "@playwright/test";

test("detour bends only use public geometry in its recorded direction", async ({ page }) => {
  const line = [[101, 6.8005], [101, 6.801], [100.9995, 6.801]];
  const straight = [[101, 6.8], [101, 6.801], [101, 6.802]];
  const saved = { id: "public", route_name: "ทางเลี่ยงสาธารณะ", direction_mode: "TWO_WAY", is_active: true, coordinates_json: line };
  const calls: string[] = [];
  let available = true;
  await page.route("**/functions/v1/hdms-api", async route => {
    calls.push(route.request().postDataJSON().action);
    await route.fulfill({ json: { detourRoutes: available ? [
      saved,
      { ...saved, id: "reverse", route_name: "เฉพาะขากลับ", direction_mode: "REVERSE_ONLY", reverse_coordinates_json: straight },
      { ...saved, id: "deleted", route_name: "เส้นที่ถูกลบ", deleted_at: "2026-12-01T00:00:00Z" },
      { ...saved, id: "inactive", route_name: "เส้นที่ปิด", is_active: false },
    ] : [] } });
  });
  await page.goto(`${process.env.BASE_PATH || ""}/detour-bends/`);
  await expect(page.getByText("ทางเลี่ยงสาธารณะ · A→B · 1 จุด")).toBeVisible();
  await expect(page.getByText(/ทางเลี่ยงสาธารณะ · B→A|เฉพาะขากลับ · A→B|เส้นที่ปิด|เส้นที่ถูกลบ/)).toHaveCount(0);
  await page.getByText("ทางเลี่ยงสาธารณะ · A→B · 1 จุด").click();
  await expect(page.getByText(/มุมซ้าย 90°/)).toBeVisible();
  await page.getByText("เฉพาะขากลับ · B→A · 0 จุด").click();
  await expect(page.getByText("ไม่พบจุดหักมุมตามเกณฑ์")).toBeVisible();
  await expect(page.getByRole("link", { name: /นำทาง/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /บันทึก|แก้ไข/ })).toHaveCount(0);
  available = false;
  await page.getByRole("button", { name: "โหลดข้อมูลล่าสุด" }).click();
  await expect(page.getByText("ไม่มีแนวเส้นทางเลี่ยงที่เผยแพร่")).toBeVisible();
  await expect(page.getByText("ทางเลี่ยงสาธารณะ · A→B · 1 จุด")).toHaveCount(0);
  expect(calls).toEqual(["getPublicSystemDataAction", "getPublicSystemDataAction"]);
});
