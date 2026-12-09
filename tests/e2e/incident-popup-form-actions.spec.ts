import { expect, test } from "@playwright/test";

const base = process.env.BASE_PATH || "";

test("flood detail actions close, edit, and confirm only the chosen segment", async ({ page, isMobile }) => {
  const updatedAt = new Date().toISOString();
  const segment = {
    route_no: "4061", section_name: "ตอนทดสอบปุ่มฟอร์ม",
    lat_start: 6.75, lon_start: 101.45, lat_end: 6.76, lon_end: 101.46,
    coordinates_json: [[101.45, 6.75], [101.46, 6.76]],
    traffic_status: "WARNING", reporter_name: "ชุดข้อมูลทดสอบ", is_active: true,
    updated_at: updatedAt,
  };
  const meta = {
    schemaVersion: 2, eventId: "EV-DETAIL-ACTION-TEST", eventCode: "FL-FORM-TEST", eventTitle: "ทล.4061 ตอนทดสอบปุ่มฟอร์ม",
    affectedParts: ["ALL_LANES"], trafficStatusDetail: "CAUTION", waterLevelKnown: true, photos: [], updatedAt,
  };
  const floods = [
    { ...segment, id: "F-DETAIL-TEST-A", km_start: "26+790", km_end: "27+100", water_level_cm: 19, road_side: "LEFT",
      direction_meta: { ...meta, directionCode: "A_TO_B", roadSide: "LEFT" } },
    { ...segment, id: "F-DETAIL-TEST-B", km_start: "27+100", km_end: "27+500", water_level_cm: 45, road_side: "RIGHT",
      direction_meta: { ...meta, directionCode: "B_TO_A", roadSide: "RIGHT" } },
  ];
  const systemData = {
    updatedAt, floodRoutes: floods, detourRoutes: [], timelineUpdates: [], mitigationProjects: [], highwayLayers: [], offices: [],
    mapStyles: { flood: { color: "#dc2626", weight: 7, opacity: 0.9 } },
    systemSettings: { name: "ระบบทดสอบ", org: "ชุดข้อมูลทดสอบ", phone: "1586" },
  };
  const deleteCalls: unknown[][] = [];
  const archivedIds = new Set<string>();
  const currentSnapshot = () => ({ ...systemData, floodRoutes: floods.filter(({ id }) => !archivedIds.has(id)) });
  await page.route("**/functions/v1/hdms-api*", async (route) => {
    const payload = route.request().postDataJSON() as { action?: string; args?: unknown[] } | null;
    switch (payload?.action) {
      case "getSystemDataAction":
      case "getAdminOperationalDataAction":
        return route.fulfill({ json: currentSnapshot() });
      case "deleteRouteAction": {
        const args = payload.args ?? [];
        deleteCalls.push(args);
        const selected = floods.find((row) => row.id === args[1]);
        if (args[0] !== "FLOOD" || !selected) return route.fulfill({ status: 400, json: { error: "Unexpected test record" } });
        // Match the existing Edge: soft-delete the ID, then exclude it from active snapshots.
        archivedIds.add(selected.id);
        return route.fulfill({ json: { success: true, systemData: currentSnapshot() } });
      }
      default:
        return route.fulfill({ status: 400, json: { error: "Unexpected test action" } });
    }
  });
  const openRegistry = async () => {
    const navigation = isMobile
      ? page.getByRole("navigation", { name: "เมนูจัดการแอดมินมือถือ" })
      : page.getByRole("complementary");
    await navigation.getByRole("button", { name: "รายการเหตุการณ์", exact: true }).click();
    await page.getByRole("button", { name: /กางดูช่วงย่อยทั้งหมด/ }).first().click();
  };
  const segmentCard = (end: string) => page.locator(".doh-incident-segment").filter({ hasText: end }).first();
  const reverseCard = segmentCard("27+500");
  const forwardCard = segmentCard("26+790");
  const openDetail = (card: ReturnType<typeof segmentCard>) => card.getByRole("button", { name: "รายละเอียด", exact: true }).click();
  const details = page.getByRole("dialog", { name: "รายละเอียดเหตุการณ์", exact: true });
  const confirmation = page.getByRole("dialog", { name: "ยืนยันการลบจุดน้ำท่วม?" });

  await page.goto(`${base}/admin/`);
  await openRegistry();
  await openDetail(reverseCard);
  const actions = details.getByRole("group", { name: "คำสั่งรายละเอียดเหตุการณ์" });
  // A browser can serialize end alignment differently; verify the physical position.
  const groupBox = await actions.boundingBox();
  const lastButtonBox = await actions.getByRole("button", { name: "ลบ", exact: true }).boundingBox();
  expect(groupBox).not.toBeNull();
  expect(lastButtonBox).not.toBeNull();
  const rightGap = groupBox!.x + groupBox!.width - (lastButtonBox!.x + lastButtonBox!.width);
  expect(Math.abs(rightGap)).toBeLessThanOrEqual(2);
  await actions.getByRole("button", { name: "ปิด", exact: true }).click();
  await expect(details).toBeHidden();

  await openDetail(reverseCard);
  await actions.getByRole("button", { name: "แก้ไขข้อมูลบนแผนที่" }).click();
  await expect(details).toBeHidden();
  await expect(page.getByLabel("กม. สิ้นสุด", { exact: true })).toHaveValue("27+500");
  expect(deleteCalls).toEqual([]);

  await page.reload();
  await openRegistry();
  await openDetail(reverseCard);
  await actions.getByRole("button", { name: "ลบ", exact: true }).click();
  await expect(confirmation).toContainText("ทล.4061 ตอนทดสอบปุ่มฟอร์ม · กม. 27+100–27+500 · ขากลับ (B → A)");
  await expect(confirmation).not.toContainText("26+790");
  expect(deleteCalls).toEqual([]);
  await confirmation.getByRole("button", { name: "ยกเลิก", exact: true }).click();
  await expect(confirmation).toBeHidden();
  await expect(reverseCard).toBeVisible();
  expect(deleteCalls).toEqual([]);

  await openDetail(reverseCard);
  await actions.getByRole("button", { name: "ลบ", exact: true }).click();
  await confirmation.getByRole("button", { name: "ตกลง", exact: true }).click();
  await expect.poll(() => deleteCalls).toEqual([["FLOOD", "F-DETAIL-TEST-B"]]);
  await expect(page.getByRole("dialog", { name: "ลบข้อมูลสำเร็จ" })).toBeVisible();
  await expect(forwardCard).toBeVisible();
  await expect(reverseCard).toBeHidden();
});
