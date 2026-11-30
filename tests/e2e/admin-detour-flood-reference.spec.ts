import { expect, test } from "@playwright/test";

const base = process.env.BASE_PATH || "";
const name = "ทางเลี่ยงอ้างอิงทดสอบ";
const expected = "ทล.4061 - สะกำ - ปะนาเระ ระหว่าง กม.31+300 ถึง กม.32+100";
const longSection = "สะกำ - ปะนาเระ ช่วงทางเชื่อมพื้นที่รับผิดชอบหลายตำบลที่มีชื่อยาวสำหรับตรวจสอบการขึ้นบรรทัดใหม่";
const updatedAt = "2026-11-28T08:00:00.000Z";

test("detour flood reference shows each saved kilometer range and keeps long options within the picker", async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 360, height: 780 });
  let writes = 0;
  await page.route("**/functions/v1/hdms-api", (route) => {
    const action = route.request().postDataJSON()?.action;
    if (typeof action !== "string" || !action.startsWith("get")) {
      writes++;
      return route.abort();
    }
    return route.fulfill({ json: {
      updatedAt, timelineUpdates: [], mitigationProjects: [], highwayLayers: [], offices: [],
      mapStyles: null, systemSettings: { name: "ระบบทดสอบ", org: "แขวงทางหลวงปัตตานี" },
      floodRoutes: [
        { id: "F-A", route_no: "4061", section_name: "สะกำ - ปะนาเระ", km_start: "31+300", km_end: "32+100" },
        { id: "F-B", route_no: "4061", section_name: "สะกำ - ปะนาเระ", km_start: "30+200", km_end: "30+600" },
        { id: "F-LONG", route_no: "4061", section_name: longSection, km_start: "31+300", km_end: "32+100" },
        { id: "F-MISSING", route_no: "42", section_name: "ช่วงไม่มี กม.", km_start: "-", km_end: "" },
      ].map((record) => ({
        ...record, traffic_status: "WARNING", is_active: true, updated_at: updatedAt,
        water_level_cm: 15, lat_start: 6.86, lon_start: 101.19, lat_end: 6.86, lon_end: 101.21,
        coordinates_json: [[101.19, 6.86], [101.21, 6.86]],
      })),
      detourRoutes: [{
        id: "D-EDIT", route_name: name, flood_id_ref: "F-A", direction_mode: "FORWARD_ONLY",
        description: "ทางเลี่ยงทดสอบ", is_active: true, updated_at: updatedAt,
        lat_start: 6.86, lon_start: 101.19, lat_end: 6.86, lon_end: 101.21, coordinates_json: [[101.19, 6.86], [101.21, 6.86]],
      }],
    } });
  });

  await page.goto(`${base}/admin/`);
  await page.getByRole("button", { name: "รายการทางเลี่ยง", exact: true }).filter({ visible: true }).first().click();
  await page.getByRole("button", { name: "แก้ไข", exact: true }).filter({ visible: true }).first().click();
  const edit = page.getByRole("dialog", { name: "แก้ไขข้อมูลเส้นทางเลี่ยง" });
  const field = edit.getByRole("combobox", { name: "ผูกกับจุดน้ำท่วมอ้างอิง" });
  await expect(field).toHaveValue("F-A");
  await expect(field.getByRole("option", { name: expected, exact: true })).toHaveAttribute("value", "F-A");
  await expect(field.getByRole("option", { name: "ทล.4061 - สะกำ - ปะนาเระ ระหว่าง กม.30+200 ถึง กม.30+600", exact: true })).toHaveAttribute("value", "F-B");
  await expect(field.getByRole("option", { name: "ทล.42 - ช่วงไม่มี กม.", exact: true })).toHaveAttribute("value", "F-MISSING");

  const styledPicker = await field.evaluate(select => CSS.supports("appearance: base-select") && getComputedStyle(select).appearance === "base-select");
  if (styledPicker) {
    await field.click();
    await expect.poll(() => field.evaluate(select => select.matches(":open"))).toBe(true);
    const menu = await field.evaluate(select => {
      const longest = select.querySelector('option[value="F-LONG"]')!;
      const optionBox = longest.getBoundingClientRect();
      const fieldBox = select.getBoundingClientRect();
      const picker = getComputedStyle(select, "::picker(select)");
      return {
        pickerWidth: parseFloat(picker.width), fieldWidth: fieldBox.width,
        withinViewport: optionBox.left >= 0 && optionBox.right <= window.innerWidth + 1,
        wraps: getComputedStyle(longest).whiteSpace === "normal" && optionBox.height >= 40,
        scroll: picker.overflowY,
      };
    });
    expect(menu.withinViewport).toBe(true);
    expect(Math.abs(menu.pickerWidth - menu.fieldWidth)).toBeLessThan(2);
    expect(menu.wraps).toBe(true);
    expect(menu.scroll).toBe("auto");
    if (!isMobile) {
      await page.keyboard.press("Escape");
      await expect(edit).toBeVisible();
      await expect.poll(() => field.evaluate(select => select.matches(":open"))).toBe(false);
      await expect(field).toBeFocused();
      await field.click();
    }
    await field.getByRole("option", { name: /ทดสอบการขึ้นบรรทัดใหม่|สำหรับตรวจสอบการขึ้นบรรทัดใหม่/ }).click();
  } else {
    await field.selectOption("F-LONG");
  }
  await expect(field).toHaveValue("F-LONG");
  await edit.getByRole("button", { name: "ปิดหน้าต่างแก้ไขเส้นทางเลี่ยง", exact: true }).click();
  await expect(edit).toHaveCount(0);
  expect(writes).toBe(0);
});
