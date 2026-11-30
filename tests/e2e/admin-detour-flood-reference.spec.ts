import { expect, test } from "@playwright/test";

const base = process.env.BASE_PATH || "";
const name = "ทางเลี่ยงอ้างอิงทดสอบ";
const expected = "ทล.4061 - สะกำ - ปะนาเระ ระหว่าง กม.31+300 ถึง กม.32+100";
const longSection = "สะกำ - ปะนาเระ ช่วงทางเชื่อมพื้นที่รับผิดชอบหลายตำบลที่มีชื่อยาวสำหรับตรวจสอบการขึ้นบรรทัดใหม่";
const updatedAt = "2026-11-28T08:00:00.000Z";

test("detour flood reference orders by highway, section and kilometer and keeps long options within the picker", async ({ page, isMobile }) => {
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
        { id: "F-410", route_no: "410", section_name: "ปัตตานี - ยะลา", km_start: "2+560", km_end: "4+900" },
        { id: "F-LATE", route_no: "4061", section_name: "สะกำ - ปะนาเระ", km_start: "100+000", km_end: "101+000" },
        { id: "F-EARLY", route_no: "4061", section_name: "สะกำ - ปะนาเระ", km_start: "9+850", km_end: "10+000" },
        { id: "F-SECTION", route_no: "4061", section_name: "กอแล - ตะโละ", km_start: "99+900", km_end: "100+000" },
        { id: "F-TIE", route_no: "4061", section_name: "สะกำ - ปะนาเระ", km_start: "31+300", km_end: "31+900" },
        { id: "F-NOKM", route_no: "4061", section_name: "สะกำ - ปะนาเระ", km_start: "", km_end: "" },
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
  await expect.poll(() => field.evaluate((select: HTMLSelectElement) =>
    Array.from(select.options, (option) => option.value))).toEqual([
    "", "F-MISSING", "F-410", "F-SECTION", "F-EARLY", "F-B", "F-TIE", "F-A", "F-LATE", "F-NOKM", "F-LONG",
  ]);
  await expect(field.getByRole("option", { name: expected, exact: true })).toHaveAttribute("value", "F-A");
  await expect(field.getByRole("option", { name: "ทล.4061 - สะกำ - ปะนาเระ ระหว่าง กม.30+200 ถึง กม.30+600", exact: true })).toHaveAttribute("value", "F-B");
  await expect(field.getByRole("option", { name: "ทล.42 - ช่วงไม่มี กม.", exact: true })).toHaveAttribute("value", "F-MISSING");

  const searchButton = edit.getByRole("button", { name: "ค้นหาตัวเลือก: จุดน้ำท่วมอ้างอิง", exact: true });
  await searchButton.click();
  const search = edit.getByRole("searchbox", { name: "ค้นหาตัวเลือก: จุดน้ำท่วมอ้างอิง" });
  await expect(search).toBeFocused();
  await search.fill("ทล. ๔๐๖๑ สะกำ กม. ๓๐ + ๒๐๐");
  await expect(edit.getByRole("status").filter({ hasText: "พบ 1 ตัวเลือก" })).toBeVisible();
  await expect(field.getByRole("option", { name: /30\+200/ })).toHaveCount(1);
  await expect(field).toHaveValue("F-A");
  await search.fill("ไม่ตรงกับรายการใด");
  await expect(edit.getByRole("status").filter({ hasText: "ไม่พบตัวเลือกที่ตรงกับคำค้นหา" })).toBeVisible();
  await expect(field).toHaveValue("F-A");
  await search.press("Escape");
  await expect(search).toHaveCount(0);
  await expect(searchButton).toBeFocused();
  await expect(edit).toBeVisible();
  await expect(field.getByRole("option", { name: expected, exact: true })).toHaveCount(1);

  await searchButton.click();
  await search.fill("30+200");
  await search.press("ArrowDown");
  await expect(field).toBeFocused();
  await field.selectOption("F-B");
  await expect(field).toHaveValue("F-B");
  await expect(search).toHaveCount(0);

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
