import { expect, test } from "@playwright/test";
import { selectValue } from "./helpers/select-value";
import JSZip from "jszip";
import { buildDetourRoutingParams } from "../../components/admin/tabs/map-management-helpers";
import { restoreDraftLocation } from "../../components/admin/tabs/map-draft-storage";

const menus = [
  ["จัดการระบบ", "ข้อมูลทั่วไปและเบอร์โทรฉุกเฉิน"],
  ["รายงานสถานการณ์น้ำท่วม", "รายงานสถานการณ์น้ำท่วม"],
  ["รายการเหตุการณ์", "ทะเบียนเหตุการณ์น้ำท่วม"],
  ["รายการทางเลี่ยง", "เส้นทางเลี่ยงทั้งหมด"],
  ["โครงข่ายสายทาง", "โครงข่ายสายทาง"],
  ["สไตล์เส้นทาง", "สตูดิโอปรับแต่งสไตล์เส้น"],
  ["งานเบื้องหลัง", "งานส่งข้อมูลเบื้องหลัง"],
] as const;
const base = process.env.BASE_PATH || "";
const mockHighwayAndOffice = async (page: import("@playwright/test").Page) => {
  await page.route("**/functions/v1/hdms-api*", (route) => {
    const request = route.request();
    if (request.method() === "POST" && request.postDataJSON()?.action === "getExternalJobsAction") {
      return route.fulfill({ json: { jobs: [], counts: { pending: 0, processing: 0, failed: 0, done: 0 } } });
    }
    return route.fulfill({ json: {
      updatedAt: "2026-11-25T00:00:00.000Z",
      floodRoutes: [], detourRoutes: [], timelineUpdates: [], mitigationProjects: [], mapStyles: null,
      systemSettings: { name: "ระบบทดสอบ", org: "แขวงทางหลวงปัตตานี", phone: "1586" },
      offices: [{
        id: "OFFICE-QA-1", name: "สำนักงานทดสอบ", type: "HEADQUARTERS", address: "ปัตตานี",
        phone: "1586", lat: 6.84, lon: 101.20, is_active: true,
      }],
      highwayLayers: [{
        layer_id: "MAIN_HIGHWAY", layer_name: "ทางหลวงสายหลัก", is_visible: true, metadata: {},
        geojson_data: { type: "FeatureCollection", features: [{
          type: "Feature",
          properties: { route_no: "42", section_name: "ตอนทดสอบแก้แนว", km_start: "0+000", km_end: "1+000", lanes: "4" },
          geometry: { type: "LineString", coordinates: [[101.20, 6.84], [101.26, 6.88], [101.32, 6.92]] },
        }] },
      }],
    } });
  });
};
const openMenu = async (page: import("@playwright/test").Page, menu: string) => {
  await page.getByRole("complementary").getByRole("button", { name: new RegExp(menu) }).click();
};

test("admin menus open real workspaces without UI errors", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 800, "Full menu audit is desktop-first; mobile smoke is covered separately");
  await page.goto(`${base}/admin/`);
  await expect(page).toHaveURL(/\/admin\/?$/);

  for (const [menu, landmark] of menus) {
    await openMenu(page, menu);
    await expect(page.locator(".doh-form").getByText(landmark, { exact: false }).first()).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("body")).not.toContainText("Application error");
    await expect(page.locator("body")).not.toContainText("Unhandled Runtime Error");
  }
});

test("mobile Admin exposes daily work first and all secondary destinations in Tools", async ({ page, isMobile }, testInfo) => {
  test.skip(!isMobile, "Mobile navigation is covered by the touch project");
  await mockHighwayAndOffice(page);
  await page.goto(`${base}/admin/`);
  const nav = page.getByRole("navigation", { name: "เมนูจัดการแอดมินมือถือ" });
  const daily = nav.getByRole("group", { name: "งานภาคสนาม" });
  await expect(daily.getByRole("button")).toHaveCount(3);
  await expect(daily.getByRole("button", { name: "รายงานสถานการณ์น้ำท่วม" })).toHaveAttribute("aria-current", "page");
  const tools = nav.locator("details");
  await expect(tools).not.toHaveAttribute("open", "");
  await tools.locator("summary").tap();
  for (const [menu, landmark] of menus.filter(([menu]) => ["โครงข่ายสายทาง", "สไตล์เส้นทาง", "งานเบื้องหลัง", "จัดการระบบ"].includes(menu))) {
    await tools.getByRole("button", { name: menu, exact: true }).tap();
    await expect(tools.getByRole("button", { name: menu, exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.locator(".doh-form").getByText(landmark, { exact: false }).first()).toBeVisible();
    if (menu === "จัดการระบบ" || menu === "สไตล์เส้นทาง") {
      await tools.locator("summary").tap();
      await page.screenshot({ path: testInfo.outputPath(menu === "จัดการระบบ" ? "utilities-system.png" : "utilities-style.png"), animations: "disabled" });
      if (menu === "จัดการระบบ") {
        const jump = page.getByRole("navigation", { name: "ส่วนงานข้อมูลระบบ" });
        await jump.getByRole("button", { name: "หมุดสำนักงานและจุดบริการ" }).click();
        await expect(page.locator("#office-points")).toBeFocused();
      } else {
        await expect(page.getByRole("group", { name: "เลือกชั้นข้อมูลที่จะปรับ" })).toBeVisible();
      }
      await tools.locator("summary").tap();
    }
  }
  await expect(tools.getByRole("button", { name: /โครงการผู้ว่า/ })).toHaveCount(0);
  await daily.getByRole("button", { name: "รายงานสถานการณ์น้ำท่วม" }).tap();
  await expect(page.getByRole("heading", { name: "รายงานสถานการณ์น้ำท่วม" })).toBeVisible();
});

test("highway specifications use kilometer posts, office data, and calculated distance", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 800, "Specification modal is covered in desktop layout");
  await page.goto(`${base}/admin/`);
  await openMenu(page, "โครงข่ายสายทาง");
  await page.getByRole("button", { name: /เพิ่มสายทางใหม่/ }).click();
  await expect(page.getByText("กม.เริ่มต้น", { exact: true })).toBeVisible();
  await expect(page.getByText("กม.สิ้นสุด", { exact: true })).toBeVisible();
  await expect(page.getByLabel("ระยะทางคำนวณอัตโนมัติ")).toHaveAttribute("readonly", "");

  await page.getByLabel("กม.เริ่มต้น").fill("1+020");
  await page.getByLabel("กม.สิ้นสุด").fill("69+759");
  await expect(page.getByLabel("ระยะทางคำนวณอัตโนมัติ")).toHaveValue("68.739");
  for (const lanes of ["2 ช่องจราจร", "3 ช่องจราจร", "4 ช่องจราจร", "6 ช่องจราจร", "8 ช่องจราจร"]) {
    await expect(page.locator("select").filter({ has: page.locator(`option[value="${lanes}"]`) })).toHaveCount(1);
  }
  for (const surface of ["AC.", "Conc.", "DST."]) await expect(page.locator(`option[value="${surface}"]`)).toHaveCount(1);
  await expect(page.getByRole("button", { name: "บันทึกคุณสมบัติทางวิศวกรรม" })).toBeVisible();
});

test("highway table header and sticky cells use readable surfaces in both themes", async ({ page, isMobile }) => {
  test.skip(isMobile, "The full highway table is validated in the desktop administration workspace.");
  await mockHighwayAndOffice(page);
  await page.goto(`${base}/admin/`);
  await openMenu(page, "โครงข่ายสายทาง");
  const headingCells = page.getByRole("columnheader");
  await expect(headingCells.first()).toBeVisible();
  const row = page.getByRole("row").filter({ hasText: "ตอนทดสอบแก้แนว" }).first();
  const sticky = row.locator("td.sticky").first();
  for (const [colorScheme, titleColor, headerBg, stickyBg] of [
    ["light", "rgb(23, 53, 74)", "rgb(230, 238, 241)", "rgb(255, 255, 255)"],
    ["dark", "rgb(244, 248, 250)", "rgb(34, 53, 72)", "rgb(26, 45, 62)"],
  ] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(headingCells.first()).toHaveCSS("color", titleColor);
    await expect(headingCells.first()).toHaveCSS("background-color", headerBg);
    await expect(sticky).toHaveCSS("background-color", stickyBg);
  }
});

test("route geometry editor opens with coordinate selection and export controls", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 800, "Geometry editor is covered in desktop layout");
  await mockHighwayAndOffice(page);
  await page.goto(`${base}/admin/`);
  await openMenu(page, "โครงข่ายสายทาง");
  const routeRow = page.getByRole("row").filter({ hasText: "ตอนทดสอบแก้แนว" }).first();
  await expect(routeRow).toBeVisible();
  const editRoute = routeRow.getByRole("button", { name: "แนวถนน", exact: true });
  await editRoute.click();
  await expect(page.getByRole("heading", { name: "ปรับแนวถนนทางหลวง" })).toBeVisible();
  await expect(page.getByRole("button", { name: "เกาะแนวถนน" })).toBeVisible();
  await expect(page.getByRole("button", { name: "คืนค่าแนวเดิม" })).toBeVisible();
  await expect(page.getByRole("button", { name: "ส่งออก GeoJSON" })).toBeVisible();
  await expect(page.getByRole("button", { name: "ส่งออก KML" })).toBeVisible();
});

test("admin workspaces expose their primary controls", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 800, "Full menu audit is desktop-first; mobile smoke is covered separately");
  await page.goto(`${base}/admin/`);
  const checks = [
    ["จัดการระบบ", "บันทึกข้อมูลระบบ"],
    ["รายการเหตุการณ์", "เพิ่มเหตุการณ์"],
    ["รายการทางเลี่ยง", "วาดทางเลี่ยงใหม่บนแผนที่"],
    ["โครงข่ายสายทาง", "เลือกไฟล์โครงข่ายเส้นทางหลวง"],
  ] as const;

  for (const [menu, control] of checks) {
    await openMenu(page, menu);
    await expect(page.getByText(control, { exact: false }).first()).toBeVisible({ timeout: 10_000 });
  }

  // Hidden Governor & Executive View controls per current UI scope
  await expect(page.getByRole("button", { name: /โครงการผู้ว่า/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /รายงานผู้ว่าฯ ด่วน/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /รายงานผู้ว่าฯ \/ KPI/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /ระบบหลังบ้าน/ })).toHaveCount(0);
});

test("route editor keeps A and B markers visible and permits a map bend point", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 800, "Map editing is verified in the desktop workspace");
  await page.goto(`${base}/admin/`);
  await openMenu(page, "รายงานสถานการณ์น้ำท่วม");
  const pointA = page.getByLabel("พิกัดจุด A");
  const pointB = page.getByLabel("พิกัดจุด B");
  await pointA.fill("6.8340, 101.1860");
  await pointA.blur();
  await pointB.fill("6.8390, 101.1920");
  await pointB.blur();
  await expect(page.locator(".doh-draft-endpoint")).toHaveCount(2);
  await page.getByRole("button", { name: /เพิ่มจุดดัดเส้น/ }).click();
  await expect(page.getByRole("button", { name: /คลิกถนนเพื่อดัด/ })).toBeVisible();
});

async function dragFirstInteriorVertex(page: import("@playwright/test").Page, touch = false) {
  const handle = page.locator(".doh-vertex-handle").nth(1);
  await expect(handle).toBeVisible();
  const box = await handle.boundingBox();
  if (!box) throw new Error("ไม่พบตำแหน่งจุดดัด");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  if (touch) {
    const session = await page.context().newCDPSession(page);
    try {
      await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      for (const distance of [6, 12, 20]) {
        await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + distance, y: y + distance }] });
      }
      await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } finally {
      await session.detach();
    }
  } else {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 10, y + 8, { steps: 4 });
    await page.mouse.up();
  }
  await expect.poll(async () => (await handle.boundingBox())?.x ?? x).toBeGreaterThan(box.x + 4);
}

test("short flood draft allows adding and dragging an interior vertex at default zoom", { tag: "@vertex-edit" }, async ({ page, isMobile }) => {
  await page.route("**/functions/v1/hdms-api*", (route) => route.fulfill({ json: {
    floodRoutes: [], detourRoutes: [], highwayLayers: [], offices: [], timelineUpdates: [],
    mitigationProjects: [], mapStyles: null,
    systemSettings: { name: "ระบบทดสอบ", org: "แขวงทางหลวง", phone: "1586" },
  } }));
  await page.goto(`${base}/admin/`);
  if (isMobile) {
    await page.getByRole("navigation", { name: "เมนูจัดการแอดมินมือถือ" }).getByRole("button", { name: /รายงานสถานการณ์น้ำท่วม/ }).tap();
  } else {
    await openMenu(page, "รายงานสถานการณ์น้ำท่วม");
  }
  for (const [label, value] of [["พิกัดจุด A", "6.8340, 101.1860"], ["พิกัดจุด B", "6.8390, 101.1920"]]) {
    await page.getByLabel(label).fill(value);
    await page.getByLabel(label).blur();
  }
  await page.getByRole("button", { name: "ดัดเส้นอิสระ", exact: true }).click();
  const midpoint = page.locator(".doh-vertex-mid").first();
  if (isMobile) {
    await page.getByRole("button", { name: "แผนที่ GIS", exact: true }).tap();
    await midpoint.tap({ timeout: 5_000 });
  } else {
    await midpoint.click({ timeout: 5_000 });
  }
  await expect(page.locator(".doh-vertex-handle")).toHaveCount(3);
  await dragFirstInteriorVertex(page, isMobile);
});

test("route editor lists and removes an individual bend point", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 800, "Map editing is verified in the desktop workspace");
  await page.goto(`${base}/admin/`);
  await openMenu(page, "รายงานสถานการณ์น้ำท่วม");
  await page.getByLabel("พิกัดจุด A").fill("6.8340, 101.1860");
  await page.getByLabel("พิกัดจุด A").blur();
  await page.getByLabel("พิกัดจุด B").fill("6.8390, 101.1920");
  await page.getByLabel("พิกัดจุด B").blur();
  await page.getByRole("button", { name: "แตะจุดกลางเส้นเพื่อเพิ่มจุด" }).click();
  await expect(page.getByLabel("รายการจุดดัดเส้น")).toBeVisible();
  await page.getByRole("button", { name: "ลบจุดดัดที่ 1" }).click();
  await expect(page.getByLabel("รายการจุดดัดเส้น")).toHaveCount(0);
});

test("legacy straight-heading parameters remain available for callers with an intersection waypoint", () => {
  const points: [number, number][] = [[101.186, 6.834], [101.189, 6.8365], [101.192, 6.839]];
  const params = new URLSearchParams(buildDetourRoutingParams(points, true));
  expect(params.get("continue_straight")).toBe("true");
  expect(params.get("alternatives")).toBe("false");
  expect(params.get("bearings")).toBe(";50,45;");
});

test("detour routing keeps standard intersection waypoints and closure checks without a force-straight checkbox", async ({ page, isMobile }) => {
  const routingRequests: URL[] = [];
  const savedPayloads: unknown[] = [];
  const points = [[101.186, 6.834], [101.189, 6.8365], [101.192, 6.839]];
  const [start, intersection, end] = points;
  await page.route("**/functions/v1/hdms-api*", (route) => {
    const { action, args } = route.request().postDataJSON() ?? {};
    if (action === "upsertRouteAction") {
      savedPayloads.push(args[0]);
      return route.fulfill({ json: { success: true, savedId: "D-SHARED-QA" } });
    }
    if (action === "proxyOsrmRouteAction" || action === "computeGoogleDetourRouteAction") {
      return route.fulfill({ json: { available: false } });
    }
    return route.fulfill({ json: {
      updatedAt: "2026-11-25T00:00:00.000Z",
      floodRoutes: [{
        id: "CLOSED-INTERSECTION-QA",
        route_no: "42",
        section_name: "ช่วงปิดทดสอบ",
        km_start: "1+000",
        km_end: "1+100",
        is_active: true,
        traffic_status: "CLOSED",
        coordinates_json: [[101.1875, 6.83505], [101.1875, 6.83545]],
      }],
      detourRoutes: [], timelineUpdates: [], mitigationProjects: [], offices: [], highwayLayers: [], mapStyles: null,
      systemSettings: { name: "ระบบทดสอบ", org: "แขวงทางหลวงปัตตานี", phone: "1586" },
    } });
  });
  await page.route("**/route/v1/driving/**", async (route) => {
    const url = new URL(route.request().url());
    routingRequests.push(url);
    const primary = { geometry: { type: "LineString", coordinates: points } };
    const alternate = { geometry: { type: "LineString", coordinates: [start, [101.188, 6.8342], intersection, end] } };
    const requestedPoints = decodeURIComponent(url.pathname.split("/").at(-1) ?? "").split(";");
    await route.fulfill({ json: {
      code: "Ok",
      routes: requestedPoints.length === 3 && url.searchParams.get("alternatives") === "true" ? [primary, alternate] : [primary],
    } });
  });

  await page.goto(`${base}/admin/`);
  if (isMobile) {
    await page.getByRole("navigation", { name: "เมนูจัดการแอดมินมือถือ" }).getByRole("button", { name: /รายงานสถานการณ์น้ำท่วม/ }).tap();
  } else {
    await openMenu(page, "รายงานสถานการณ์น้ำท่วม");
  }
  await page.getByRole("button", { name: "ทางเลี่ยง", exact: true }).click();
  await selectValue(page, { name: "รูปแบบเส้นทางเลี่ยง", exact: true }).selectOption("SHARED");
  await expect(page.getByRole("checkbox", { name: /บังคับตรงผ่านสามแยก\/สี่แยก/ })).toHaveCount(0);
  await expect(page.getByText(/จุดดัดจะเป็นจุดควบคุมทิศทางตรง/)).toHaveCount(0);

  await page.getByLabel("พิกัดจุด A").fill("6.8340, 101.1860");
  await page.getByLabel("พิกัดจุด A").blur();
  await page.getByLabel("พิกัดจุด B").fill("6.8390, 101.1920");
  await page.getByLabel("พิกัดจุด B").blur();
  await page.getByRole("button", { name: "คำนวณตามถนน" }).click();
  await expect(page.getByText(/พบเส้นทางเลี่ยงตัดผ่านจุดที่ปิดการจราจร.*ช่วงปิดทดสอบ/)).toBeVisible();
  await page.getByRole("button", { name: "เพิ่มจุดกึ่งกลางอัตโนมัติ" }).click();
  await expect(page.getByText(/คำนวณทางเลี่ยงตามถนนสำเร็จ \(4 จุด\) — ปลอดจุดปิดจราจร/)).toBeVisible();

  expect(routingRequests.map(({ pathname }) => decodeURIComponent(pathname.split("/").at(-1) ?? ""))).toEqual([
    [start, end].join(";"),
    [start, intersection, end].join(";"),
  ]);
  for (const { searchParams } of routingRequests) {
    expect(searchParams.get("alternatives")).toBe("true");
    expect(searchParams.has("continue_straight")).toBe(false);
    expect(searchParams.has("bearings")).toBe(false);
  }
  await page.getByPlaceholder("เช่น ทางเลี่ยง ทล.4092 สายหนองจิก - โคกโพธิ์").fill("ทางเลี่ยงร่วมทดสอบ");
  const manual = "https://www.google.com/maps/dir/?api=1&origin=6.834,101.186&destination=6.839,101.192";
  await page.getByLabel(/ลิงก์ขาไป/).fill(manual);
  await page.getByRole("button", { name: /บันทึกทางเลี่ยงเข้าสู่ระบบสารสนเทศ/ }).click();
  await expect.poll(() => savedPayloads.length).toBe(1);
  expect(savedPayloads[0]).toMatchObject({
    directionMode: "TWO_WAY",
    reverseCoordinates: [],
    detourMeta: { carriageway_type: "SINGLE_CENTERLINE", google_maps_url_forward: manual },
  });
  expect(savedPayloads[0]).not.toHaveProperty("detourMeta.google_maps_url_reverse");

});

test("office markers unlock only while their record is being edited", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 800, "Office map editing is verified in the desktop workspace");
  await mockHighwayAndOffice(page);
  await page.goto(`${base}/admin/`);
  await openMenu(page, "จัดการระบบ");
  const editOffice = page.getByRole("button", { name: "แก้ไขสำนักงาน สำนักงานทดสอบ" });
  await expect(editOffice).toBeVisible();
  await expect(page.locator(".doh-office-marker.leaflet-marker-draggable")).toHaveCount(0);
  await editOffice.click();
  await expect(page.getByText("หมุดของรายการนี้ปลดล็อกแล้ว", { exact: false })).toBeVisible();
  await expect(page.locator(".doh-office-marker.leaflet-marker-draggable")).toHaveCount(1);
  await page.getByRole("button", { name: "ยกเลิก", exact: true }).click();
  await expect(page.locator(".doh-office-marker.leaflet-marker-draggable")).toHaveCount(0);
});

test("map management exposes all approved traffic choices without color labels", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 800, "Desktop sidebar navigation is covered here; mobile smoke is separate");
  await page.goto(`${base}/admin/`);
  await openMenu(page, "รายงานสถานการณ์น้ำท่วม");
  const traffic = page.getByRole("combobox", { name: "สถานะสภาพการจราจร (๕ สถานะ)", exact: true });
  await traffic.click();
  const options = page.getByRole("listbox", { name: "ตัวเลือก: สถานะจราจร", exact: true });
  for (const label of [
    "ผ่านได้ปกติ",
    "รถทุกชนิดผ่านได้แต่ไม่สะดวก",
    "รถเล็กผ่านได้ ๑ ช่องทาง",
    "รถเล็กผ่านไม่ได้",
    "ผ่านไม่ได้",
  ]) {
    await expect(options.getByRole("option", { name: label, exact: true })).toHaveCount(1);
  }
  await traffic.press("Escape");
  await expect(page.getByRole("button", { name: "เส้นน้ำท่วม", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "ทางเลี่ยง", exact: true })).toBeVisible();
});

test("map workflows expose import, safe reset, and multi-format exports", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 800, "Desktop administration workflow");
  await page.goto(`${base}/admin/`);
  await openMenu(page, "รายงานสถานการณ์น้ำท่วม");
  await expect(page.getByText("นำเข้าแนวเส้นเพื่อแก้รายละเอียดภายหลัง", { exact: false })).toBeVisible();
  await expect(page.getByText("บันทึกเป็นฉบับร่าง (ยังไม่แสดงบนแผนที่ประชาชน)", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "ล้างข้อมูลทั้งหมด" })).toBeVisible();

  await openMenu(page, "รายการเหตุการณ์");
  await expect(selectValue(page, { name: "ขอบเขตส่งออกเหตุการณ์", exact: true })).toHaveValue("FILTERED");
  const incidentExport = selectValue(page, { name: "รูปแบบส่งออกเหตุการณ์", exact: true });
  for (const value of ["csv", "geojson", "kml", "kmz", "shapefile"]) await expect(incidentExport.locator(`option[value="${value}"]`)).toHaveCount(1);

  await openMenu(page, "รายการทางเลี่ยง");
  await expect(selectValue(page, { name: "ขอบเขตส่งออกทางเลี่ยง", exact: true })).toHaveValue("FILTERED");
  const detourExport = selectValue(page, { name: "รูปแบบส่งออกทางเลี่ยง", exact: true });
  for (const value of ["csv", "geojson", "kml", "kmz", "shapefile"]) await expect(detourExport.locator(`option[value="${value}"]`)).toHaveCount(1);
});

test("GIS import parses GeoJSON, KML, and GPX into a review-only preview", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 800, "GIS import review is desktop-first");
  const kmz = new JSZip();
  kmz.file("doc.kml", '<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><name>KMZ QA</name><LineString><coordinates>101.18,6.83,0 101.19,6.84,0</coordinates></LineString></Placemark></Document></kml>');
  const shpwrite = await import("@mapbox/shp-write");
  const shapefile = await (shpwrite as any).zip({ type: "FeatureCollection", features: [{ type: "Feature", properties: { route_no: "42", section_name: "Shapefile QA" }, geometry: { type: "LineString", coordinates: [[101.18, 6.83], [101.19, 6.84]] } }] }, { folder: "routes", types: { line: "routes" } });
  const fixtures = [
    {
      name: "routes.geojson",
      mimeType: "application/geo+json",
      buffer: Buffer.from(JSON.stringify({ type: "FeatureCollection", features: [{ type: "Feature", properties: { route_no: "42", section_name: "GeoJSON QA" }, geometry: { type: "LineString", coordinates: [[101.18, 6.83], [101.19, 6.84]] } }] })),
    },
    {
      name: "routes.kml",
      mimeType: "application/vnd.google-earth.kml+xml",
      buffer: Buffer.from('<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><name>KML QA</name><LineString><coordinates>101.18,6.83,0 101.19,6.84,0</coordinates></LineString></Placemark></Document></kml>'),
    },
    {
      name: "routes.gpx",
      mimeType: "application/gpx+xml",
      buffer: Buffer.from('<?xml version="1.0"?><gpx version="1.1" creator="HDMS QA"><trk><name>GPX QA</name><trkseg><trkpt lat="6.83" lon="101.18"/><trkpt lat="6.84" lon="101.19"/></trkseg></trk></gpx>'),
    },
    {
      name: "routes.kmz",
      mimeType: "application/vnd.google-earth.kmz",
      buffer: await kmz.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }),
    },
    {
      name: "routes.zip",
      mimeType: "application/zip",
      // @mapbox/shp-write returns a base64 ZIP string in Node test runtime.
      buffer: Buffer.from(shapefile as string, "base64"),
    },
  ];

  await page.goto(`${base}/admin/`);
  await openMenu(page, "โครงข่ายสายทาง");
  const upload = page.locator('input[type="file"]').first();
  for (const fixture of fixtures) {
    await upload.setInputFiles(fixture);
    await expect(page.getByText("พรีวิวตรวจสอบโครงข่าย: พบ 1 เส้นทาง", { exact: false })).toBeVisible();
    await expect(page.getByText("ไฟล์ข้อมูลไม่ถูกต้อง", { exact: true })).toHaveCount(0);
  }
});

test("line styling accepts precise low-resource line widths and casing", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 800, "Desktop style studio");
  await page.goto(`${base}/admin/`);
  await openMenu(page, "สไตล์เส้นทาง");
  const weight = page.getByLabel("ความหนาเส้นเป็นพิกเซล");
  await weight.fill("0.1");
  await expect(weight).toHaveValue("0.1");
  await expect(page.getByText("เปิดเส้นขอบ (Stroke/Casing)", { exact: true })).toBeVisible();
});

test("incident and detour records use consistent symbols and detail controls", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 800, "Desktop record layout");
  await page.goto(`${base}/admin/`);
  await openMenu(page, "รายการเหตุการณ์");
  await expect(page.getByRole("heading", { name: "ทะเบียนเหตุการณ์น้ำท่วม" })).toBeVisible();
  const expandFirst = page.getByRole("button", { name: /กางดูช่วงย่อยทั้งหมด/ }).first();
  const emptyIncident = page.getByText("ไม่พบรายการเหตุการณ์", { exact: false });
  await expect(expandFirst.or(emptyIncident)).toBeVisible();
  if (await expandFirst.isVisible()) {
    await expandFirst.click();
  }
  const floodSymbol = page.locator('[title="จุดน้ำท่วม"]').first();
  await expect(floodSymbol.or(emptyIncident)).toBeVisible();

  await openMenu(page, "รายการทางเลี่ยง");
  const detourSymbol = page.locator('[title="เส้นทางเลี่ยง"]').first();
  const emptyDetour = page.getByText("ไม่พบรายการเส้นทางเลี่ยง", { exact: false });
  await expect(detourSymbol.or(emptyDetour)).toBeVisible();
  await expect(page.getByRole("button", { name: /วาดทางเลี่ยงใหม่/ })).toBeVisible();
});

test("admin detour console fetches full system data and keeps deactivated detours restorable", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 800, "Desktop detour table layout");
  const updated_at = "2026-11-17T03:00:00.000Z";
  const actionsSeen: string[] = [];
  const detours = [
    {
      id: "D-ACTIVE",
      route_name: "ทางเลี่ยงทดสอบเปิดใช้งาน",
      flood_id_ref: null,
      lat_start: 6.87,
      lon_start: 101.25,
      lat_end: 6.88,
      lon_end: 101.26,
      coordinates_json: [[101.25, 6.87], [101.26, 6.88]],
      description: "เส้นทางเปิดอยู่",
      direction_mode: "TWO_WAY",
      is_active: true,
      updated_at,
    },
    {
      id: "D-INACTIVE",
      route_name: "ทางเลี่ยงทดสอบซ่อนชั่วคราว",
      flood_id_ref: null,
      lat_start: 6.89,
      lon_start: 101.27,
      lat_end: 6.9,
      lon_end: 101.28,
      coordinates_json: [[101.27, 6.89], [101.28, 6.9]],
      description: "ซ่อนไว้ก่อนหน้า",
      direction_mode: "FORWARD_ONLY",
      is_active: false,
      updated_at,
    },
  ];

  await page.route("**/functions/v1/hdms-api", async (route) => {
    const payload = route.request().postDataJSON() as { action?: string; args?: unknown[] };
    const action = payload?.action || "";
    actionsSeen.push(action);

    if (action === "getSystemDataAction") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          updatedAt: updated_at,
          floodRoutes: [],
          detourRoutes: detours,
          timelineUpdates: [],
          mitigationProjects: [],
          highwayLayers: [],
          offices: [],
          mapStyles: null,
          systemSettings: { name: "ระบบทดสอบ", org: "แขวงทางหลวงปัตตานี", phone: "1586" },
        }),
      });
      return;
    }

    if (action === "toggleDetourStatusAction") {
      const [id, nextActive] = (payload.args || []) as [string, boolean];
      const target = detours.find((item) => item.id === id);
      if (target) target.is_active = nextActive;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true }) });
      return;
    }

    await route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: `Unexpected action: ${action}` }) });
  });

  await page.goto(`${base}/admin/`);
  await openMenu(page, "รายการทางเลี่ยง");

  await expect(page.getByText("ทางเลี่ยงทดสอบเปิดใช้งาน").filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText("ทางเลี่ยงทดสอบซ่อนชั่วคราว").filter({ visible: true }).first()).toBeVisible();
  expect(actionsSeen).toContain("getSystemDataAction");
  expect(actionsSeen).not.toContain("getPublicSystemDataAction");

  // Deactivate the active detour and verify both rows appear under ปิดชั่วคราว.
  const visibleItems = page.locator(".doh-auto-table-cards > div, tbody tr").filter({ visible: true });
  await visibleItems.filter({ hasText: "ทางเลี่ยงทดสอบเปิดใช้งาน" }).getByRole("button", { name: "เปิดใช้งาน", exact: true }).click();
  const statusModal = page.locator(".fixed.z-\\[9999\\]");
  await expect(statusModal).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(statusModal).toHaveCount(0);

  const statusSelect = page.locator("select").filter({ hasText: "สถานะทั้งหมด" });
  await expect(statusSelect).toContainText("ปิดชั่วคราว (2)");
  await statusSelect.selectOption("INACTIVE");
  await expect(page.getByText("ทางเลี่ยงทดสอบเปิดใช้งาน").filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText("ทางเลี่ยงทดสอบซ่อนชั่วคราว").filter({ visible: true }).first()).toBeVisible();

  // Re-activate one of the hidden detours directly from the ปิดชั่วคราว filter view.
  await visibleItems.filter({ hasText: "ทางเลี่ยงทดสอบซ่อนชั่วคราว" }).getByRole("button", { name: "ปิดชั่วคราว", exact: true }).click();
  await expect(statusModal).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(statusModal).toHaveCount(0);
  await expect(statusSelect).toContainText("เปิดใช้งาน (1)");
  await expect(statusSelect).toContainText("ปิดชั่วคราว (1)");
});

test("incident registry hides event codes, verifies complete saves, uses map flood icon, and avoids button overlap on narrow panes", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 800, "Desktop admin console layout test");
  const updated_at = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const savedPayloads: any[] = [];

  const floods = [
    {
      id: "F-COMPLETE",
      route_no: "4061",
      section_name: "สะกอม - ปานาเระ",
      km_start: "26+790",
      km_end: "32+200",
      lat_start: 6.75,
      lon_start: 101.45,
      lat_end: 6.76,
      lon_end: 101.46,
      coordinates_json: [[101.45, 6.75], [101.46, 6.76]],
      water_level_cm: 45,
      traffic_status: "WARNING",
      road_side: "BOTH",
      reporter_name: "หมวดทางหลวงปะนาเระ",
      is_active: true,
      updated_at,
      direction_meta: {
        schemaVersion: 2,
        eventId: "EV-4061-COMPLETE",
        eventCode: "FL-4061-ce5",
        eventTitle: "ทล.4061 ตอนสะกอม - ปานาเระ",
        directionCode: "BOTH",
        roadSide: "BOTH",
        affectedParts: ["ALL_LANES"],
        trafficStatusDetail: "CAUTION",
        waterLevelKnown: true,
        status_verified: true,
        villageOrLandmark: "บ้านคลอง ต.พ่อมิ่ง อ.ปะนาเระ",
        photos: [{ id: "ph-1", dataUrl: "https://lh3.googleusercontent.com/d/mock1", sizeBytes: 120000 }],
        updatedAt: updated_at,
      },
    },
    {
      id: "F-INCOMPLETE",
      route_no: "42",
      section_name: "ดอนยาง",
      km_start: "100+000",
      km_end: "101+000",
      lat_start: 6.86,
      lon_start: 101.24,
      lat_end: 6.87,
      lon_end: 101.25,
      coordinates_json: [[101.24, 6.86], [101.25, 6.87]],
      water_level_cm: 0,
      traffic_status: "ONE_LANE",
      road_side: "UNKNOWN",
      is_active: true,
      updated_at,
      direction_meta: {
        schemaVersion: 2,
        eventId: "EV-42-INCOMPLETE",
        eventCode: "FL-42-99",
        eventTitle: "ทล.42 ตอนดอนยาง",
        directionCode: "UNKNOWN",
        roadSide: "UNKNOWN",
        affectedParts: ["UNSPECIFIED"],
        trafficStatusDetail: "PENDING_VERIFICATION",
        waterLevelKnown: false,
        photos: [],
        updatedAt: updated_at,
      },
    },
  ];

  await page.route("**/functions/v1/hdms-api", async (route) => {
    const payload = route.request().postDataJSON() as { action?: string; args?: unknown[] };
    const action = payload?.action || "";

    if (action === "getSystemDataAction") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          updatedAt: updated_at,
          floodRoutes: floods,
          detourRoutes: [],
          timelineUpdates: [],
          mitigationProjects: [],
          highwayLayers: [],
          offices: [],
          mapStyles: { flood: { color: "#dc2626", weight: 7, opacity: 0.9 } },
          systemSettings: { name: "ระบบทดสอบ", org: "แขวงทางหลวงปัตตานี", phone: "1586" },
        }),
      });
      return;
    }

    if (action === "saveTimelineUpdateAction") {
      const arg = (payload.args?.[0] || {}) as any;
      savedPayloads.push(arg);
      const target = floods.find((f) => f.id === arg.floodId);
      if (target) {
        target.water_level_cm = arg.waterLevelCm;
        target.traffic_status = arg.trafficStatus;
        target.direction_meta = {
          ...(target.direction_meta as any),
          ...(arg.directionMeta || {}),
        };
      }
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true }) });
      return;
    }

    await route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: `Unexpected action: ${action}` }) });
  });

  // CityPulse's icon rail can make a 1050px viewport wide enough for the
  // horizontal card variant. Expand the rail to exercise the actual narrow container.
  await page.setViewportSize({ width: 1050, height: 820 });
  await page.goto(`${base}/admin/`);
  await openMenu(page, "รายการเหตุการณ์");
  await page.getByRole("button", { name: "ขยายเมนู", exact: true }).click();
  await expect.poll(() => page.locator(".doh-incident-container").first().evaluate(el => el.clientWidth)).toBeLessThan(860);

  // Default collapsed: child segments start hidden until user expands the event
  await expect(page.locator(".doh-incident-segment")).toHaveCount(0);
  const expandBtns = page.getByRole("button", { name: /กางดูช่วงย่อยทั้งหมด/ });
  const expandCount = await expandBtns.count();
  for (let i = 0; i < expandCount; i++) {
    await expandBtns.first().click();
  }

  const completeCard = page.locator(".doh-incident-segment").filter({ hasText: "26+790" }).first();
  await expect(completeCard).toBeVisible();

  // 1. Event codes hidden, no 300KB text, no ส่วนผิวทาง text
  await expect(page.getByText("FL-4061-ce5")).toHaveCount(0);
  await expect(completeCard).not.toContainText("300KB");
  await expect(completeCard).not.toContainText("ส่วนผิวทาง");

  // 2. Complete record displays real unified status, NOT รอตรวจสอบสถานะ, with updated time and เส้นทางที่ได้รับผลกระทบ
  await expect(completeCard).toContainText("รถเล็กผ่านไม่ได้");
  await expect(completeCard).not.toContainText("รอตรวจสอบสถานะ");
  await expect(completeCard).not.toContainText("ข้อมูลไม่ครบ");
  await expect(completeCard).toContainText("เส้นทางที่ได้รับผลกระทบ:");
  await expect(completeCard).toContainText("ทุกช่องจราจร");
  await expect(completeCard).toContainText("1 ภาพ");
  await expect(completeCard).toContainText(/อัปเดต/);

  // 3. Flood badge matches map flood color (#dc2626 -> rgb(220, 38, 38))
  const iconBadge = completeCard.locator('[title="จุดน้ำท่วม"]');
  await expect(iconBadge).toHaveCSS("background-color", "rgb(220, 38, 38)");

  // 4. Incomplete record shows specific incomplete warning instead of stale verified status
  const incompleteCard = page.locator(".doh-incident-segment").filter({ hasText: "100+000" }).first();
  await expect(incompleteCard).toContainText("ข้อมูลไม่ครบ");
  await expect(incompleteCard).toContainText("ยังไม่ระบุระดับน้ำ");
  await expect(incompleteCard).toContainText("ยังไม่ระบุเส้นทางที่ได้รับผลกระทบ");

  // 5. Action buttons do not overlap info text and do not clip off-screen in narrow container
  const deleteBtn = completeCard.locator('[title="ลบช่วงนี้ (กู้คืนได้)"]');
  const cardBox = await completeCard.boundingBox();
  const infoBox = await completeCard.locator("> div").first().boundingBox();
  const actionsBox = await completeCard.locator(".doh-incident-actions").boundingBox();
  const deleteBox = await deleteBtn.boundingBox();
  expect(cardBox).not.toBeNull();
  expect(infoBox).not.toBeNull();
  expect(actionsBox).not.toBeNull();
  expect(deleteBox).not.toBeNull();
  expect(actionsBox!.y).toBeGreaterThanOrEqual(infoBox!.y + infoBox!.height - 2);
  expect(deleteBox!.x + deleteBox!.width).toBeLessThanOrEqual(cardBox!.x + cardBox!.width + 1);

  // 6. Quick update updates directionMeta.trafficStatusDetail and verifies status without รอตรวจสอบสถานะ option
  await completeCard.getByRole("button", { name: /อัปเดตด่วน/ }).click();
  const quickDialog = page.getByRole("dialog", { name: "อัปเดตระดับน้ำ" });
  await quickDialog.getByRole("combobox", { name: /สถานะการจราจร.*เจ้าหน้าที่ยืนยัน/ }).click();
  const confirmedChoices = quickDialog.getByRole("listbox");
  await expect(confirmedChoices.getByRole("option")).toHaveText([
    "ผ่านได้ปกติ", "รถทุกชนิดผ่านได้แต่ไม่สะดวก", "รถเล็กผ่านได้ ๑ ช่องทาง", "รถเล็กผ่านไม่ได้", "ผ่านไม่ได้",
  ]);
  await confirmedChoices.getByRole("option", { name: "ผ่านได้ปกติ", exact: true }).click();
  await quickDialog.getByRole("button", { name: "บันทึกการอัปเดต" }).click();
  await page.keyboard.press("Escape");
  expect(savedPayloads[0]?.directionMeta?.trafficStatusDetail).toBe("PASSABLE");
  expect(savedPayloads[0]?.directionMeta?.status_verified).toBe(true);
});

test("two-way detour uses configured line style color for both directions and arrow badges", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 800, "Map style rendering test runs on desktop viewport");

  const styledPayload = {
    updatedAt: "2026-11-19T00:00:00.000Z",
    floodRoutes: [],
    detourRoutes: [
      {
        id: "DET-STYLE-2WAY",
        route_name: "ทางเลี่ยงทดสอบสีสองทิศทาง",
        description: "ทดสอบสีสไตล์เส้นทาง",
        is_active: true,
        direction_mode: "TWO_WAY",
        lat_start: 6.86,
        lon_start: 101.24,
        lat_end: 6.88,
        lon_end: 101.27,
        coordinates_json: [
          [101.24, 6.86],
          [101.255, 6.87],
          [101.27, 6.88],
        ],
        reverse_coordinates_json: [
          [101.271, 6.879],
          [101.256, 6.869],
          [101.241, 6.859],
        ],
        detour_meta: { show_arrows: true },
      },
    ],
    timelineUpdates: [],
    mitigationProjects: [],
    offices: [],
    highwayLayers: [],
    mapStyles: {
      flood: { color: "#D32F2F", weight: 6, opacity: 0.95, borderActive: true, borderColor: "#ffffff", borderWidth: 1.5, pattern: "solid", animation: "none" },
      detour: { color: "#10B981", weight: 4.5, opacity: 0.95, borderActive: true, borderColor: "#000000", borderWidth: 1, pattern: "long-dash-dot", animation: "arrows", showArrows: true, arrowColor: "#0f172a", arrowSize: 12, arrowSpacingPx: 80, arrowMinZoom: 10 },
      primary: { color: "#1B5E20", weight: 5, opacity: 0.9, pattern: "solid", animation: "none" },
      secondary: { color: "#0284c7", weight: 3.5, opacity: 0.85, pattern: "solid", animation: "none" },
    },
    systemSettings: { name: "ระบบทดสอบ", org: "แขวงทางหลวงปัตตานี", phone: "1586" },
  };

  await page.route("**/functions/v1/hdms-api*", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(styledPayload) });
  });

  await page.goto(`${base}/`);
  const symbols = page.locator(".doh-detour-symbol");
  await expect(symbols).toHaveCount(1);
  const layerButton = page.getByRole("group", { name: "เครื่องมือแผนที่" }).getByRole("button", { name: "เลเยอร์", exact: true });
  await layerButton.click();
  const legend = page.getByRole("region", { name: "เลเยอร์และสัญลักษณ์แผนที่" });
  await legend.getByText("ตั้งค่าเพิ่มเติม", { exact: true }).click();
  await legend.getByRole("button", { name: "แยกตามทิศทาง", exact: true }).click();
  await layerButton.click();
  await expect(symbols).toHaveCount(2);
  const arrowBadges = page.locator(".doh-dir-arrow-icon > div");
  await expect.poll(async () => await arrowBadges.count(), { timeout: 10_000 }).toBeGreaterThanOrEqual(2);

  const badgeColors = await arrowBadges.evaluateAll((els) =>
    els.map((el) => getComputedStyle(el).backgroundColor)
  );
  expect(badgeColors.length).toBeGreaterThanOrEqual(2);
  for (const bg of badgeColors) {
    expect(bg).toBe("rgb(16, 185, 129)");
  }
  expect(badgeColors).not.toContain("rgb(56, 189, 248)");
});

test("two-way detour supports separate B->A pins and freeform endpoint/vertex customization", { tag: "@vertex-edit" }, async ({ page, isMobile }) => {
  await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  const savedPayloads: any[] = [];
  const requestedRoutes: string[] = [];
  let releaseForward!: () => void;
  const forwardGate = new Promise<void>(resolve => { releaseForward = resolve; });
  let rejectReverse = true;

  await page.route("**/functions/v1/hdms-api*", async (route) => {
    const body = JSON.parse(route.request().postData() || "{}");
    if (body.action === "upsertRouteAction") {
      savedPayloads.push(body.args[0]);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ success: true, savedId: "DET-NEW-1", systemData: { updatedAt: "2026-11-19T00:00:00.000Z", floodRoutes: [], detourRoutes: [], timelineUpdates: [], mitigationProjects: [], offices: [], highwayLayers: [], mapStyles: null, systemSettings: { name: "ทดสอบ", org: "แขวงทางหลวงปัตตานี", phone: "1586" } } }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ updatedAt: "2026-11-19T00:00:00.000Z", floodRoutes: [], detourRoutes: [], timelineUpdates: [], mitigationProjects: [], offices: [], highwayLayers: [], mapStyles: null, systemSettings: { name: "ทดสอบ", org: "แขวงทางหลวงปัตตานี", phone: "1586" } }),
    });
  });

  await page.route("**/route/v1/driving/**", async (route) => {
    const url = route.request().url();
    requestedRoutes.push(url);
    const isReverse = url.includes("101.31,6.88;101.2,6.81");
    if (isReverse && rejectReverse) {
      await route.fulfill({ json: { code: "NoRoute", routes: [] } });
      return;
    }
    if (!isReverse) await forwardGate;
    const coords = isReverse
      ? [[101.31, 6.88], [101.255, 6.845], [101.20, 6.81]]
      : [[101.2108, 6.8208], [101.26, 6.85], [101.3009, 6.8709]];
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        code: "Ok",
        routes: [{ distance: 1200, duration: 90, geometry: { type: "LineString", coordinates: coords } }],
      }),
    });
  });

  await page.goto(`${base}/admin/`);
  if (isMobile) {
    await page.getByRole("navigation", { name: "เมนูจัดการแอดมินมือถือ" }).getByRole("button", { name: /รายงานสถานการณ์น้ำท่วม/ }).tap();
  } else {
    await openMenu(page, "รายงานสถานการณ์น้ำท่วม");
  }
  await page.getByRole("button", { name: "ทางเลี่ยง", exact: true }).click();
  await page.getByPlaceholder("เช่น ทางเลี่ยง ทล.4092 สายหนองจิก - โคกโพธิ์").fill("ทางเลี่ยงทดสอบแยกหมุดสองทิศทาง");

  await page.getByLabel("พิกัดจุด A").fill("6.8200, 101.2100");
  await page.getByLabel("พิกัดจุด A").blur();
  await page.getByLabel("พิกัดจุด B").fill("6.8700, 101.3000");
  await page.getByLabel("พิกัดจุด B").blur();

  await selectValue(page, { name: "รูปแบบเส้นทางเลี่ยง", exact: true }).selectOption("DIVIDED");
  const revGroup = page.getByRole("group", { name: "หมุดเส้นทางขากลับ (B → A)" });
  await expect(revGroup).toBeVisible();
  await revGroup.getByLabel("พิกัดจุดเริ่มต้นขากลับ (B → A)").fill("6.8800, 101.3100");
  await revGroup.getByLabel("พิกัดจุดเริ่มต้นขากลับ (B → A)").blur();
  await revGroup.getByLabel("พิกัดจุดสิ้นสุดขากลับ (B → A)").fill("6.8100, 101.2000");
  await revGroup.getByLabel("พิกัดจุดสิ้นสุดขากลับ (B → A)").blur();

  await expect(page.locator(".doh-draft-endpoint")).toHaveCount(2);
  await expect(page.locator(".doh-draft-rev-endpoint")).toHaveCount(2);

  await page.getByRole("button", { name: "คำนวณตามถนน" }).click();
  try {
    await expect.poll(() => requestedRoutes.length).toBe(1);
    await expect(page.getByText("กำลังคำนวณทางเลี่ยง A→B…")).toBeVisible();
    expect(requestedRoutes[0]).toContain("101.21,6.82;101.3,6.87");
  } finally {
    releaseForward();
  }
  await expect(page.getByText(/คำนวณทางเลี่ยง B→A ไม่สำเร็จ/)).toBeVisible();
  await page.getByRole("button", { name: /บันทึกทางเลี่ยงเข้าสู่ระบบสารสนเทศ/ }).click();
  await expect(page.getByText("กรุณาตรวจแนวเส้น A→B และ B→A ให้ครบทั้งสองทิศก่อนบันทึก")).toBeVisible();
  expect(savedPayloads).toHaveLength(0);
  rejectReverse = false;
  await page.getByRole("button", { name: "คำนวณตามถนน" }).click();
  await expect(page.getByText(/คำนวณทางเลี่ยงตามถนนสำเร็จ: A→B \(3 จุด\) และ B→A \(3 จุด\)/)).toBeVisible();
  expect(requestedRoutes.some((u) => u.includes("101.21,6.82;101.3,6.87"))).toBe(true);
  expect(requestedRoutes.some((u) => u.includes("101.31,6.88;101.2,6.81"))).toBe(true);

  // Enter free edit mode and verify both directions switch cleanly without endpoint lock errors
  await page.getByRole("button", { name: "ดัดเส้นอิสระ", exact: true }).click();
  const mapPane = page.getByRole("button", { name: "แผนที่ GIS", exact: true });
  const formPane = page.getByRole("button", { name: "ฟอร์มข้อมูล", exact: true });
  if (isMobile) await mapPane.tap();
  await expect(page.locator(".doh-vertex-handle")).toHaveCount(3);
  await dragFirstInteriorVertex(page, isMobile);
  if (isMobile) await formPane.tap();

  const dirSwitch = page.getByLabel("เลือกทิศทางสำหรับดัดเส้น");
  await dirSwitch.getByRole("button", { name: "ขากลับ B → A" }).click();
  await expect(page.getByText(/กำลังดัดเส้น:.*ขากลับ \(B → A\)/)).toBeVisible();
  if (isMobile) await mapPane.tap();
  await expect(page.locator(".doh-vertex-handle")).toHaveCount(3);

  // Insert a midpoint vertex on reverse B -> A line via midpoint handle click
  const midpoint = page.locator(".doh-vertex-mid").first();
  if (isMobile) await midpoint.tap({ timeout: 5000 });
  else await midpoint.click({ timeout: 5000 });
  await expect(page.locator(".doh-vertex-handle")).toHaveCount(4);
  await dragFirstInteriorVertex(page, isMobile);
  if (isMobile) await formPane.tap();

  // Save and verify both forward and reverse geometries are preserved
  await page.getByRole("button", { name: /บันทึกทางเลี่ยงเข้าสู่ระบบสารสนเทศ/ }).click();
  await expect.poll(() => savedPayloads.length).toBe(1);
  expect(savedPayloads[0].directionMode).toBe("TWO_WAY");
  expect(savedPayloads[0].coordinates).toHaveLength(3);
  expect(savedPayloads[0].coordinates[0]).toEqual([101.2108, 6.8208]);
  expect(savedPayloads[0]).toMatchObject({ latStart: 6.82, lonStart: 101.21, latEnd: 6.87, lonEnd: 101.3 });
  expect(savedPayloads[0].coordinates[1][0]).toBeGreaterThan(101.26);
  expect(savedPayloads[0].reverseCoordinates).toHaveLength(4);
  expect(savedPayloads[0].reverseCoordinates[0][0]).toBeCloseTo(101.31, 3);
  expect(savedPayloads[0].reverseCoordinates[3][0]).toBeCloseTo(101.20, 3);
});


test("incident registry supports quick inline water level edit without modal", async ({ page }) => {
  test.skip((page.viewportSize()?.width || 1280) < 1024, "Admin console is desktop-first");

  let currentLevel = 25;
  let currentStatus = "LIGHT_VEHICLES_ONLY";
  const savedUpdates: any[] = [];

  const buildSystemData = () => ({
    updatedAt: "2026-11-19T09:00:00.000Z",
    floodRoutes: [
      {
        id: "F-INLINE-1",
        route_no: "42",
        section_name: "ดอนยาง - บ้านดี",
        km_start: "103+200",
        km_end: "104+000",
        lat_start: 6.86,
        lon_start: 101.24,
        lat_end: 6.865,
        lon_end: 101.25,
        coordinates_json: [[101.24, 6.86], [101.25, 6.865]],
        water_level_cm: currentLevel,
        traffic_status: currentStatus,
        latest_photo_url: "",
        is_active: true,
        updated_at: "2026-11-19T09:00:00.000Z",
        direction_meta: { waterLevelKnown: true, water_level_known: true },
      },
    ],
    detourRoutes: [],
    timelineUpdates: [],
    mitigationProjects: [],
    highwayLayers: [],
    offices: [],
    mapStyles: null,
    systemSettings: { name: "ระบบทดสอบ", org: "ขท.ปัตตานี", desc: "", phone: "073-336051" },
  });

  await page.route("**/functions/v1/hdms-api", async (route) => {
    const req = route.request();
    const postData = req.postDataJSON?.() || {};
    if (postData.action === "saveTimelineUpdateAction") {
      const arg = postData.args?.[0] || {};
      savedUpdates.push(arg);
      currentLevel = arg.waterLevelCm;
      currentStatus = arg.trafficStatus;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ success: true, systemData: buildSystemData() }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(buildSystemData()),
    });
  });

  await page.goto(`${base}/admin/`);
  await openMenu(page, "รายการเหตุการณ์");

  await page.getByRole("button", { name: /กางดูช่วงย่อยทั้งหมด/ }).first().click();

  await expect(page.getByRole("combobox", { name: "กรองตามสายทางหลวง", exact: true })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "กรองตามสถานะจราจร", exact: true })).toBeVisible();

  await page.getByRole("button", { name: /แก้ไขระดับน้ำด่วน ทล\.42 กม\.103\+200/ }).click();
  const input = page.getByLabel("ระดับน้ำใหม่ (ซม.)");
  await expect(input).toBeVisible();
  await input.fill("55");
  const statusSelect = selectValue(page, { name: "สถานะจราจรใหม่", exact: true });
  await expect(statusSelect).toHaveValue("CLOSED");

  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect.poll(() => savedUpdates.length).toBe(1);
  expect(savedUpdates[0].waterLevelCm).toBe(55);
  expect(savedUpdates[0].trafficStatus).toBe("CLOSED");
  await expect(page.getByText("55 ซม.", { exact: true })).toBeVisible();
});

const offlineFormFixture = {
  updatedAt: "2026-11-25T00:00:00.000Z",
  floodRoutes: [{
    id: "F-OFFLINE-FIXTURE", route_no: "42", section_name: "ตอนทดสอบออฟไลน์",
    km_start: "76+000", km_end: "77+100", water_level_cm: 15, traffic_status: "PASSABLE",
    lat_start: 6.79, lon_start: 101.14, lat_end: 6.8, lon_end: 101.15,
    coordinates_json: [[101.14, 6.79], [101.15, 6.8]],
    direction_meta: { sideCode: "LT", impactMode: "ONE_SIDE" },
    updated_at: "2026-11-25T00:00:00.000Z", is_active: true,
  }],
  detourRoutes: [{
    id: "D-OFFLINE-FIXTURE",
    route_name: "ทางเลี่ยงเดิมสำหรับทดสอบออฟไลน์",
    direction_mode: "FORWARD_ONLY",
    lat_start: 6.81, lon_start: 101.20, lat_end: 6.84, lon_end: 101.26,
    coordinates_json: [[101.20, 6.81], [101.26, 6.84]],
    is_active: true,
  }],
  timelineUpdates: [], mitigationProjects: [], offices: [], highwayLayers: [], mapStyles: null,
  systemSettings: { name: "ระบบทดสอบออฟไลน์", org: "แขวงทางหลวงปัตตานี", phone: "1586" },
};
const keepOfflineLabel = "เก็บไว้ในฟอร์มนี้ (ยังไม่ส่ง)";
const legacyDraftKey = "hdms_admin_map_draft_v1";

// Area lookups use POST through hdms-api but are read-only. Stub the geocoders
// explicitly so edits without a save still fail on any recorded write.
function offlineGeocoderResponse(action: string) {
  return action === "reverseGeocodeGoogleAction" || action === "reverseGeocodeLongdoAction"
    ? { configured: false, available: false }
    : null;
}

async function setupOfflineAdmin(page: import("@playwright/test").Page, origin: string) {
  const writes: string[] = [];
  await page.route("**/*", async request => {
    const u = new URL(request.request().url());
    if (u.pathname === "/functions/v1/hdms-api") {
      const action: string = request.request().postDataJSON()?.action ?? "";
      const geocoder = offlineGeocoderResponse(action);
      if (geocoder) return request.fulfill({ json: geocoder });
      if (!action.startsWith("get") && !action.startsWith("proxy")) writes.push(action);
      return request.fulfill({ json: action === "upsertRouteAction"
        ? { success: true, savedId: "D-OFFLINE-FIXTURE", systemData: offlineFormFixture }
        : offlineFormFixture });
    }
    return u.origin === origin ? request.continue() : request.abort();
  });
  return writes;
}

async function openOfflineAdminMenu(page: import("@playwright/test").Page, isMobile: boolean, menu: string) {
  if (isMobile) {
    await page.getByRole("navigation", { name: "เมนูจัดการแอดมินมือถือ" }).getByRole("button", { name: menu, exact: true }).tap();
  } else await openMenu(page, menu);
}

for (const kind of ["น้ำท่วม", "ทางเลี่ยง"] as const) {
  test(`new ${kind} offline entry stays in the current form without writing or overwriting a legacy draft`, async ({ page, context, isMobile, baseURL }) => {
    const writes = await setupOfflineAdmin(page, new URL(baseURL!).origin);
    const legacy = JSON.stringify({ savedAt: Date.now(), routeMode: "FLOOD", routeNo: "42" });
    await page.addInitScript(([key, value]) => {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
    }, [legacyDraftKey, legacy]);
    await page.goto(base + "/admin/");
    await openOfflineAdminMenu(page, isMobile, "รายงานสถานการณ์น้ำท่วม");
    await context.setOffline(true);
    if (kind === "ทางเลี่ยง") await page.getByRole("button", { name: "ทางเลี่ยง", exact: true }).click();
    const field = kind === "น้ำท่วม"
      ? page.getByPlaceholder("เช่น หน้า รร.บ้านดอนยาง ม.2 ต.ดอนยาง อ.หนองจิก")
      : page.getByPlaceholder("เช่น ทางเลี่ยง ทล.4092 สายหนองจิก - โคกโพธิ์");
    const typed = `ทดสอบร่างเฉพาะหน้าจอ ${kind}`;
    await field.fill(typed);
    const action = page.getByRole("region", { name: "การบันทึกแบบฟอร์ม" });
    await action.getByRole("button", { name: keepOfflineLabel, exact: true }).click();
    await expect(action.getByRole("status")).toContainText("อย่าปิดหรือรีเฟรช");
    expect(writes).toEqual([]);
    await context.setOffline(false);
    await expect(action.getByRole("status")).toContainText("กดบันทึกเอง");
    await expect(field).toHaveValue(typed);
    await page.waitForTimeout(750); // Longer than the legacy debounce; must not write on reconnect.
    expect(await page.evaluate(key => localStorage.getItem(key), legacyDraftKey)).toBe(legacy);
    expect(writes).toEqual([]);
    await page.reload();
    await openOfflineAdminMenu(page, isMobile, "รายงานสถานการณ์น้ำท่วม");
    expect(await page.evaluate(key => localStorage.getItem(key), legacyDraftKey)).toBe(legacy);
    if (kind === "ทางเลี่ยง") await page.getByRole("button", { name: "ทางเลี่ยง", exact: true }).click();
    await expect(field).not.toHaveValue(typed);
    expect(await page.evaluate(key => localStorage.getItem(key) ?? "", legacyDraftKey)).not.toContain(typed);
    expect(writes).toEqual([]);
  });
}

test("restoring a map draft normalizes pending endpoint lookups", () => {
  const pending = { lat: "6.82", lon: "101.2", subdistrict: "", district: "", province: "", areaStatus: "resolving" as const };
  expect(restoreDraftLocation(pending)).toEqual({ ...pending, areaStatus: "not_found" });
  expect(restoreDraftLocation({ ...pending, district: "หนองจิก" }).areaStatus).toBe("resolved");
  expect(restoreDraftLocation({ ...pending, lat: "", lon: "" }).areaStatus).toBe("idle");
  expect(pending.areaStatus).toBe("resolving");
});

test("unsaved online map work stays in the open tab and never changes the previous browser draft", async ({
  page, isMobile, baseURL,
}) => {
  const writes = await setupOfflineAdmin(page, new URL(baseURL!).origin);
  const legacy = JSON.stringify({ savedAt: Date.now(), routeMode: "FLOOD", routeNo: "42" });
  await page.addInitScript(([key, value]) => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
  }, [legacyDraftKey, legacy]);
  await page.goto(base + "/admin/");
  await openOfflineAdminMenu(page, isMobile, "รายงานสถานการณ์น้ำท่วม");
  await expect(page.getByText(/อยู่ในแท็บนี้เท่านั้น/)).toBeVisible();
  await expect(page.getByRole("button", { name: "กู้คืนร่างที่ค้างไว้" })).toHaveCount(0);

  const field = page.getByPlaceholder("เช่น หน้า รร.บ้านดอนยาง ม.2 ต.ดอนยาง อ.หนองจิก");
  const draft = "ร่างออนไลน์ทดสอบ ไม่ลงเบราว์เซอร์";
  await field.fill(draft);
  await page.waitForTimeout(750); // Pass the draft debounce deadline.
  expect(await page.evaluate(key => localStorage.getItem(key), legacyDraftKey)).toBe(legacy);
  await expect(field).toHaveValue(draft);
  await page.reload();
  await openOfflineAdminMenu(page, isMobile, "รายงานสถานการณ์น้ำท่วม");
  await expect(field).not.toHaveValue(draft);
  expect(await page.evaluate(key => localStorage.getItem(key), legacyDraftKey)).toBe(legacy);
  expect(writes).toEqual([]);
});

test("offline detour editor cancels cleanly and only explicit online save submits once", async ({ page, context, isMobile, baseURL }) => {
  const writes = await setupOfflineAdmin(page, new URL(baseURL!).origin);
  await page.goto(base + "/admin/");
  await openOfflineAdminMenu(page, isMobile, "รายการทางเลี่ยง");
  const edit = page.getByRole("button", { name: "แก้ไข", exact: true }).first();
  await edit.click();
  const name = page.getByPlaceholder("เช่น ทางเลี่ยง ทล.4092 สายหนองจิก - โคกโพธิ์");
  await context.setOffline(true);
  await name.fill("แก้ไขที่ยกเลิกทิ้ง");
  await page.getByRole("button", { name: keepOfflineLabel, exact: true }).click();
  await page.getByRole("button", { name: "ยกเลิก", exact: true }).click();
  await edit.click();
  await expect(name).toHaveValue(offlineFormFixture.detourRoutes[0].route_name);
  await name.fill("แก้ไขรอเชื่อมต่อ");
  await page.getByRole("button", { name: keepOfflineLabel, exact: true }).click();
  expect(writes).toEqual([]);
  await context.setOffline(false);
  await expect(page.getByText(/เชื่อมต่อแล้ว แต่ยังไม่ได้ส่งข้อมูล/)).toBeVisible();
  await expect(name).toHaveValue("แก้ไขรอเชื่อมต่อ");
  expect(writes).toEqual([]);
  await page.getByRole("button", { name: "บันทึกข้อมูล", exact: true }).click();
  await expect.poll(() => writes.filter(action => action === "upsertRouteAction").length).toBe(1);
  await expect(name).toHaveCount(0);
  expect(writes.filter(action => action === "upsertRouteAction")).toEqual(["upsertRouteAction"]);
});

test("existing flood can be edited offline in the open form without submitting on reconnect", async ({ page, context, isMobile, baseURL }) => {
  const writes = await setupOfflineAdmin(page, new URL(baseURL!).origin);
  await page.goto(base + "/admin/");
  await openOfflineAdminMenu(page, isMobile, "รายการเหตุการณ์");
  await page.getByRole("button", { name: /กางดูช่วงย่อยทั้งหมด/ }).first().click();
  await page.getByRole("button", { name: "แก้ไข", exact: true }).first().click();
  const field = page.getByPlaceholder("เช่น หน้า รร.บ้านดอนยาง ม.2 ต.ดอนยาง อ.หนองจิก");
  await expect(field).toBeVisible();
  await context.setOffline(true);
  await field.fill("แก้ไขน้ำท่วมขณะออฟไลน์");
  const action = page.getByRole("region", { name: "การบันทึกแบบฟอร์ม" });
  await action.getByRole("button", { name: keepOfflineLabel, exact: true }).click();
  await expect(action.getByRole("status")).toContainText("อย่าปิดหรือรีเฟรช");
  expect(writes).toEqual([]);
  await context.setOffline(false);
  await expect(action.getByRole("status")).toContainText("กดบันทึกเอง");
  await expect(field).toHaveValue("แก้ไขน้ำท่วมขณะออฟไลน์");
  expect(writes).toEqual([]);
});

for (const type of ["flood", "detour"] as const) {
  test(`saved ${type} geometry remains a reference during endpoint editing and is removed on exit`, async ({ page, isMobile, baseURL }, testInfo) => {
    if (type === "detour") test.setTimeout(60_000); // Both histories, reset/re-entry, and 20 real zoom clicks.
    await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
    const baseFlood = offlineFormFixture.floodRoutes[0];
    const forward = [[101.171, 6.824], [101.188, 6.850], [101.205, 6.839]];
    const reverse = [[101.205, 6.843], [101.188, 6.854], [101.171, 6.828]];
    const startEnd = { lon_start: 101.171, lat_start: 6.824, lon_end: 101.205, lat_end: 6.839 };
    const fixture = {
      ...offlineFormFixture,
      floodRoutes: type === "flood" ? [
        { ...baseFlood, ...startEnd, road_side: "BOTH", coordinates_json: forward,
          direction_meta: { eventId: "compare-flood", roadSide: "BOTH", directionCode: "BOTH", carriageway_type: "DUAL_CARRIAGEWAY" } },
        { ...baseFlood, id: "F-COMPARE-REVERSE", road_side: "RIGHT", coordinates_json: reverse,
          lon_start: 101.205, lat_start: 6.843, lon_end: 101.171, lat_end: 6.828,
          direction_meta: { eventId: "compare-flood", roadSide: "RIGHT", directionCode: "B_TO_A" } },
      ] : [baseFlood],
      detourRoutes: type === "detour" ? [{ ...offlineFormFixture.detourRoutes[0], ...startEnd, direction_mode: "TWO_WAY",
        coordinates_json: forward, reverse_coordinates_json: reverse }] : offlineFormFixture.detourRoutes,
      highwayLayers: [{
        layer_id: "MAIN_HIGHWAY", layer_name: "ทางหลวงทดสอบ", is_visible: true,
        geojson_data: { type: "FeatureCollection", features: [{
          type: "Feature", properties: { route_no: "42", section_name: "ทดสอบเส้นพื้นฐาน" },
          geometry: { type: "LineString", coordinates: [[101.13, 6.81], [101.21, 6.86]] },
        }] },
      }],
    };
    const writes: string[] = [];
    const vectorRenderer = "https://hdms-pattani-longdo-renderer.gentlesparrow16.chatgpt.site/";
    if (type === "detour") await page.route(vectorRenderer, (route) => route.fulfill({
      contentType: "text/html",
      body: '<style>body{background:#85bf85}</style><script>const c="hdms-longdo-osm-v3";parent.postMessage({channel:c,type:"listen"},"*");addEventListener("message",e=>{if(e.data.channel===c&&e.data.type==="init")parent.postMessage({channel:c,type:"painted"},"*")});</script>',
    }));
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.href === vectorRenderer) return route.fallback();
      if (url.hostname.endsWith("arcgisonline.com")) return route.fulfill({ status: 503 });
      if (url.hostname === "ms.longdo.com" || url.hostname.endsWith("tile.openstreetmap.org")) {
        return route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#ebeff0"/></svg>' });
      }
      if (url.pathname === "/functions/v1/hdms-api") {
        const request = route.request().postDataJSON();
        const action: string = request?.action ?? "";
        if (action === "snapRouteAction") return route.fulfill({ json: request.args });
        if (action === "computeGoogleDetourRouteAction") return route.fulfill({ json: { configured: false } });
        const geocoder = offlineGeocoderResponse(action);
        if (geocoder) return route.fulfill({ json: geocoder });
        if (action && !/^(get|proxy)/.test(action)) writes.push(action);
        return route.fulfill({ json: fixture });
      }
      if (url.pathname.includes("/route/v1/driving/")) {
        const coords = url.pathname.split("/").at(-1)!.split(";").map((pair) => pair.split(",").map(Number));
        return route.fulfill({ json: { code: "Ok", routes: [{
          distance: 1200, duration: 90, geometry: { type: "LineString", coordinates: coords },
        }] } });
      }
      return url.origin === new URL(baseURL!).origin ? route.continue() : route.abort();
    });
    await page.goto(base + "/admin/" + (type === "detour" ? "?preview=longdo-osm" : ""));
    const reference = page.locator(".doh-saved-edit-line");
    const mapSurface = page.locator("[data-hdms-map]").first();
    const hasOverview = () => mapSurface.evaluate(node => {
      const data = JSON.parse(node.querySelector<HTMLElement>("[data-public-layer-opacities]")?.dataset.publicLayerOpacities ?? "{}");
      return ["highways", "floods", "detours"].map(key => Object.values(data[key] ?? {}).some(value => Number(value) > 0));
    });
    await expect.poll(hasOverview).toEqual([true, true, true]);
    const legend = page.getByRole("group", { name: "เปรียบเทียบแนวเส้น" });
    await expect(reference).toHaveCount(0);
    const menu = type === "flood" ? "รายการเหตุการณ์" : "รายการทางเลี่ยง";
    await openOfflineAdminMenu(page, isMobile, menu);
    if (type === "flood") await page.getByRole("button", { name: /กางดูช่วงย่อยทั้งหมด/ }).first().click();
    await page.getByRole("button", { name: "แก้ไข", exact: true }).first().click();
    if (type === "detour") await page.getByRole("button", { name: "เปิดเครื่องมือวาดแผนที่" }).click();

    const mapPane = page.getByRole("button", { name: "แผนที่ GIS", exact: true });
    const formPane = page.getByRole("button", { name: "ฟอร์มข้อมูล", exact: true });
    if (isMobile) await mapPane.tap();
    await expect(reference).toHaveCount(2);
    await expect.poll(hasOverview).toEqual([false, false, false]);
    await expect(mapSurface.locator(".leaflet-tile-loaded").first()).toBeVisible();
    const draftCanvases = mapSurface.locator(".leaflet-overlay-pane canvas");
    const canvasCount = await draftCanvases.count();
    expect(canvasCount).toBe(1);
    await expect.poll(() => draftCanvases.first().evaluate((el) => {
      const canvas = el as HTMLCanvasElement;
      const pixels = canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data;
      return pixels ? pixels.some((red, i) => i % 4 === 0 && Math.abs(red - 234) <= 3 &&
        Math.abs(pixels[i + 1] - 88) <= 3 && Math.abs(pixels[i + 2] - 12) <= 3 && pixels[i + 3] >= 180) : false;
    })).toBe(true);
    await expect(legend.getByText("แนวเดิม", { exact: true })).toBeVisible();
    await expect(legend.getByText("แนวที่กำลังแก้", { exact: true })).toBeVisible();
    for (const line of await reference.all()) {
      await expect(line).toHaveAttribute("stroke-dasharray", "8 8");
      await expect(line).toHaveAttribute("stroke-linecap", "butt");
      await expect(line).toHaveAttribute("stroke", "var(--hdms-slate-500)");
      await expect(line).not.toHaveClass(/leaflet-interactive/);
    }

    const savedPathLengths = () => reference.evaluateAll((lines) => lines.map((line) => (line as SVGPathElement).getTotalLength()));
    const originalLengths = await savedPathLengths();
    expect(originalLengths.every((length) => length > 0)).toBe(true);
    const edits = [
      { button: "เลือกจุด A", field: "พิกัดจุด A", x: .45 },
      { button: "เลือกจุด B", field: "พิกัดจุด B", x: .6 },
      { button: "เลือกจุดเริ่ม B→A", field: "พิกัดจุดเริ่มต้นขากลับ (B → A)", x: .65 },
      { button: "เลือกจุดปลาย B→A", field: "พิกัดจุดสิ้นสุดขากลับ (B → A)", x: .4 },
    ];
    for (const { button, field, x } of edits) {
      if (isMobile) await formPane.tap();
      const input = page.getByLabel(field, { exact: true });
      const previous = await input.inputValue();
      await page.getByRole("button", { name: button, exact: true }).click();
      if (isMobile) await mapPane.tap();
      const map = page.locator(".hdms-map-canvas").first();
      const bounds = (await map.boundingBox())!;
      await map.click({ position: { x: bounds.width * x, y: bounds.height * .55 } });
      await expect(reference).toHaveCount(2);
      if (isMobile) await formPane.tap();
      await expect(input).not.toHaveValue(previous);
      if (isMobile) await mapPane.tap();
      await expect(legend.getByText("แนวที่กำลังแก้", { exact: true })).toBeVisible();
      expect(await savedPathLengths()).toEqual(originalLengths);
    }

    await expect(legend.getByText("แนวที่กำลังแก้", { exact: true })).toBeVisible();
    if (type === "detour") {
      const showForm = () => isMobile ? formPane.tap() : Promise.resolve();
      const showMap = () => isMobile ? mapPane.tap() : Promise.resolve();
      const selectDir = (direction: string) => page.getByRole("group", { name: "เลือกทิศทางสำหรับดัดเส้น" }).getByRole("button", { name: direction, exact: true }).click();
      const handles = mapSurface.locator(".doh-vertex-handle");
      const midpoint = mapSurface.locator(".doh-vertex-mid").first();
      await showForm();
      await page.getByRole("button", { name: "ดัดเส้นอิสระ", exact: true }).click();
      await showMap();
      await expect(midpoint).toBeVisible();
      const countAB = await handles.count();
      if (isMobile) await midpoint.tap(); else await midpoint.click();
      await expect(handles).toHaveCount(countAB + 1);

      // A rejected raster must not remount the active drawing or lose its history.
      const toolbar = mapSurface.getByRole("group", { name: "เครื่องมือแผนที่" });
      const layerButton = toolbar.getByRole("button", { name: "เลเยอร์", exact: true });
      const panel = mapSurface.getByRole("region", { name: "เลเยอร์และสัญลักษณ์แผนที่" });
      const layerSelector = panel.getByRole("combobox", { name: "เลือกแผนที่ฐาน" });
      const canvasBefore = await draftCanvases.first().elementHandle();
      const readZoom = () => mapSurface.evaluate((node) => JSON.parse(
        node.querySelector<HTMLElement>("[data-public-layer-opacities]")?.dataset.publicLayerOpacities ?? "{}"
      ).zoom as number);
      const zoomBefore = await readZoom();
      expect(zoomBefore).toEqual(expect.any(Number));
      if (isMobile) await layerButton.tap(); else await layerButton.click();
      await layerSelector.selectOption("sat");
      await expect(panel.getByRole("status")).toHaveText("โหลด ดาวเทียม ไม่สำเร็จ ยังแสดง Longdo");
      await expect(mapSurface).toHaveAttribute("data-active-base-map", "longdo");
      if (isMobile) await layerButton.tap(); else await layerButton.click();
      expect(await readZoom()).toBe(zoomBefore);
      expect(await draftCanvases.first().evaluate((current, previous) => current === previous, canvasBefore)).toBe(true);
      expect(await savedPathLengths()).toEqual(originalLengths);
      await expect(handles).toHaveCount(countAB + 1);
      await expect.poll(hasOverview).toEqual([false, false, false]);

      // Optional fixture-key build also checks the actual vector iframe versus
      // the working canvas and an edit gesture while the frame is active.
      if (isMobile) await layerButton.tap(); else await layerButton.click();
      const acceptsVector = await layerSelector.getByRole("option").filter({ hasText: "Longdo OSM Vector" }).count() > 0;
      if (acceptsVector) {
        await layerSelector.selectOption("longdo-osm");
        const frame = mapSurface.locator('iframe[data-hdms-longdo-vector="active"]');
        await expect(frame).toBeVisible();
        await expect(frame).toHaveCSS("pointer-events", "none");
        await expect(frame).toHaveCSS("z-index", "-1");
      }
      if (isMobile) await layerButton.tap(); else await layerButton.click();
      if (acceptsVector) {
        if (isMobile) await midpoint.tap(); else await midpoint.click();
        await expect(handles).toHaveCount(countAB + 2);
        await showForm();
        await page.getByRole("button", { name: "ย้อนกลับ", exact: true }).click();
        await showMap();
        await expect(handles).toHaveCount(countAB + 1);
        expect(await savedPathLengths()).toEqual(originalLengths);
      }

      await showForm();
      await selectDir("ขากลับ B → A");
      await showMap();
      await expect(midpoint).toBeVisible();
      const countBA = await handles.count();
      if (isMobile) await midpoint.tap(); else await midpoint.click();
      await expect(handles).toHaveCount(countBA + 1);
      await showForm();
      await page.getByRole("button", { name: "ย้อนกลับ", exact: true }).click();
      await showMap();
      await expect(handles).toHaveCount(countBA);
      await showForm();
      await selectDir("ขาไป A → B");
      await showMap();
      await expect(handles).toHaveCount(countAB + 1);
      await showForm();
      await page.getByRole("button", { name: "ย้อนกลับ", exact: true }).click();
      await showMap();
      await expect(handles).toHaveCount(countAB);
      await showForm();
      await page.getByRole("button", { name: "ทำซ้ำ", exact: true }).click();
      await showMap();
      await expect(handles).toHaveCount(countAB + 1);
      await showForm();
      await selectDir("ขากลับ B → A");
      await showMap();
      await expect(handles).toHaveCount(countBA);
      expect(await savedPathLengths()).toEqual(originalLengths);
    }
    const zoom = page.getByRole("button", { name: "Zoom in", exact: true });
    expect((await legend.boundingBox())!.y + (await legend.boundingBox())!.height).toBeLessThan((await zoom.boundingBox())!.y);
    await zoom.click();
    if (type === "detour") {
      const zoomOut = page.getByRole("button", { name: "Zoom out", exact: true });
      for (let i = 0; i < 10; i++) { await zoom.click(); await zoomOut.click(); }
    }
    await expect(reference.first()).toBeVisible();
    await expect(draftCanvases).toHaveCount(canvasCount);
    await page.locator(".hdms-admin-map-pane").screenshot({
      path: testInfo.outputPath(`saved-${type}-reference.png`), animations: "disabled",
    });
    if (isMobile) await formPane.tap();
    if (type === "detour") {
      await page.getByRole("button", { name: "ล้างข้อมูลทั้งหมด", exact: true }).click();
      await page.getByRole("dialog", { name: "ล้างข้อมูลทั้งหมด?" }).getByRole("button", { name: "ตกลง", exact: true }).click();
      await expect(reference).toHaveCount(0);
      await expect.poll(hasOverview).toEqual([true, true, true]);
      await page.getByRole("button", { name: "เลือกจุด A", exact: true }).click();
      await expect(reference).toHaveCount(2);
      await expect.poll(hasOverview).toEqual([false, false, false]);
      if (isMobile) await formPane.tap();
    }
    await openOfflineAdminMenu(page, isMobile, menu);
    const discard = page.getByRole("button", { name: "ละทิ้งการเปลี่ยนแปลง", exact: true });
    if (type === "flood") await discard.click();
    await expect(reference).toHaveCount(0);
    await expect(legend).toHaveCount(0);
    await expect.poll(hasOverview).toEqual([true, true, true]);
    await expect(mapSurface.locator(".doh-draft-endpoint, .doh-draft-rev-endpoint, .doh-vertex-handle")).toHaveCount(0);
    expect(writes).toEqual([]);
    await page.goto(base + "/");
    await expect(page.locator(".leaflet-container").first()).toBeVisible();
    await expect(reference).toHaveCount(0);
    await expect(legend).toHaveCount(0);
  });
}

test("new admin route temporarily isolates the draft when picking and restores layers on clear", async ({ page, isMobile, baseURL }) => {
  const writes = await setupOfflineAdmin(page, new URL(baseURL!).origin);
  await page.goto(base + "/admin/");
  const canvas = page.locator("[data-hdms-map]").first();
  const hasOperationalLines = () => canvas.evaluate((node) => {
    const data = JSON.parse(node.querySelector<HTMLElement>("[data-public-layer-opacities]")?.dataset.publicLayerOpacities ?? "{}");
    return [...Object.values(data.floods ?? {}), ...Object.values(data.detours ?? {})].some(value => Number(value) > 0);
  });
  await expect.poll(hasOperationalLines).toBe(true);
  await openOfflineAdminMenu(page, isMobile, "รายงานสถานการณ์น้ำท่วม");
  const legend = page.getByRole("group", { name: "เปรียบเทียบแนวเส้น" });
  await expect(legend).toHaveCount(0);
  await page.getByRole("button", { name: "เลือกจุด A", exact: true }).click();
  const mapPane = page.getByRole("button", { name: "แผนที่ GIS", exact: true });
  const formPane = page.getByRole("button", { name: "ฟอร์มข้อมูล", exact: true });
  if (isMobile && await mapPane.isVisible()) await mapPane.tap();
  await expect(legend.getByText("ซ่อนแนวเส้นอื่นชั่วคราว")).toBeVisible();
  await expect(legend.getByText("แนวเดิม", { exact: true })).toHaveCount(0);
  await expect.poll(hasOperationalLines).toBe(false);
  const size = (await canvas.boundingBox())!;
  if (isMobile) await canvas.tap({ position: { x: size.width * 0.58, y: size.height * 0.60 } });
  else await canvas.click({ position: { x: size.width * 0.58, y: size.height * 0.60 } });
  await expect(canvas.locator(".doh-draft-endpoint")).toHaveText("A");
  await expect.poll(hasOperationalLines).toBe(false);
  if (isMobile) await formPane.tap();
  await page.getByRole("button", { name: "ล้างข้อมูลทั้งหมด", exact: true }).click();
  await page.getByRole("dialog", { name: "ล้างข้อมูลทั้งหมด?" }).getByRole("button", { name: "ตกลง", exact: true }).click();
  await expect(legend).toHaveCount(0);
  await expect(canvas.locator(".doh-draft-endpoint")).toHaveCount(0);
  await expect.poll(hasOperationalLines).toBe(true);
  expect(writes).toEqual([]);
});
