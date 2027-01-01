import { expect, test, type Page } from "@playwright/test";

const base = process.env.BASE_PATH || "";
const date = "2026-11-25T07:20:00.000Z";
const geometry = (i: number) => [[101.23 + i * .02, 6.85 + i * .007], [101.236 + i * .02, 6.854 + i * .007]];
const flood = (id: string, route: string, i: number, traffic: string, water = 30, waterLevelKnown?: boolean) => {
  const coords = geometry(i);
  return { id, route_no: route, section_name: "ช่วงทดสอบ " + id, km_start: "10+000", km_end: "11+000",
    lon_start: coords[0][0], lat_start: coords[0][1], lon_end: coords[1][0], lat_end: coords[1][1],
    coordinates_json: coords, water_level_cm: water, traffic_status: traffic, direction_meta: { eventId: id, waterLevelKnown },
    is_active: true, updated_at: date };
};
const detour = (id: string, route: string, linked: string, i: number) => {
  const coords = geometry(i);
  return { id, flood_id_ref: linked, route_name: "ทางเลี่ยง ทล." + route, is_active: true, direction_mode: "FORWARD_ONLY",
    lon_start: coords[0][0], lat_start: coords[0][1], lon_end: coords[1][0], lat_end: coords[1][1],
    coordinates_json: coords, updated_at: date };
};
const data = {
  updatedAt: date,
  floodRoutes: [flood("A", "42", 0, "CLOSED"), flood("B", "42", 1, "PASSABLE"),
    flood("C", "43", 2, "CLOSED"), flood("D", "43", 3, "PASSABLE", 0)],
  detourRoutes: [detour("L42", "42", "A", 0), detour("L43", "43", "C", 2)],
  highwayLayers: [], timelineUpdates: [], mitigationProjects: [], offices: [], mapStyles: null,
  systemSettings: { name: "ระบบทดสอบ", org: "หน่วยงานทดสอบ", phone: "1586" },
};
const mockTile = '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#bdcbe0"/></svg>';

async function open(page: Page, baseURL: string, width: number, payload = data) {
  const origin = new URL(baseURL).origin;
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.route(/https:\/\/ms\.longdo\.com\//, route => route.fulfill({ contentType: "image/svg+xml", body: mockTile }));
  await page.route("**/functions/v1/hdms-api", route => route.fulfill({ json: payload }));
  await page.setViewportSize({ width, height: width < 768 ? 720 : 900 });
  await page.goto(base + "/");
}

test("citizen map totals and sidebar report summaries follow query, status and reset", async ({ page, baseURL, isMobile }) => {
  await open(page, baseURL!, isMobile ? 320 : 1440);
  const map = page.locator("[data-hdms-map]");
  const bar = map.locator("[data-citizen-status-actions]");
  const pin = map.locator('.leaflet-marker-icon[aria-label^="ทล.42"][aria-label$="ผ่านไม่ได้"]').first();
  await expect(bar.getByRole("button", { name: "น้ำท่วม 3 จุด", exact: true })).toBeVisible();
  await expect(bar.getByRole("button", { name: "ทางเลี่ยง 2 เส้นทาง", exact: true })).toBeVisible();
  await expect(pin).toBeVisible();
  const originalAnchor = await pin.evaluate(node => (node as HTMLElement).style.transform);

  const drawer = page.getByRole("dialog", { name: "รายการสายทางและจุดเฝ้าระวัง" });
  const input = page.getByRole(isMobile ? "searchbox" : "textbox", { name: /ค้นหาหมายเลขทางหลวงหรือพื้นที่/ });
  const openSearch = () => bar.getByRole("button", { name: "ค้นหาถนน", exact: true }).click();
  const closeSearch = async () => { if (isMobile) await drawer.getByRole("button", { name: "ปิดรายการสายทาง" }).click(); };
  await openSearch();
  await expect(input).toBeFocused();
  await input.fill("42");
  const summary = page.getByRole("list", { name: "สรุปสถานการณ์ตามตัวกรอง" });
  await expect(summary.getByRole("button")).toHaveCount(2);
  for (const item of await summary.getByRole("button").all()) await expect(item).toHaveAccessibleName(/^1 /);
  await closeSearch();
  await expect(bar.getByRole("button", { name: "น้ำท่วม 2 จุด", exact: true })).toBeVisible();
  await expect(bar.getByRole("button", { name: "ทางเลี่ยง 1 เส้นทาง", exact: true })).toBeVisible();
  await expect(pin).toBeVisible();
  expect(await pin.evaluate(node => (node as HTMLElement).style.transform)).toBe(originalAnchor);
  await bar.getByRole("button", { name: "น้ำท่วม 2 จุด", exact: true }).click();
  await map.locator('[data-map-flood-status="CLOSED"]').click();
  await expect(bar.getByRole("button", { name: "น้ำท่วม 1 จุด", exact: true })).toBeVisible();
  await map.getByRole("button", { name: "ล้างตัวกรองสถานะ", exact: true }).click();
  await expect(bar.getByRole("button", { name: "น้ำท่วม 2 จุด", exact: true })).toBeVisible();

  await openSearch();
  const list = isMobile ? drawer : page.locator(".citizen-sidebar");
  const selectRoad = async (label: string) => {
    if (isMobile) {
      await list.getByRole("combobox", { name: "สายทาง", exact: true }).click();
      await list.getByRole("option", { name: label, exact: true }).click();
    } else {
      const road = list.getByRole("button", { name: label, exact: true });
      await road.click();
      await expect(road).toHaveAttribute("aria-pressed", "true");
    }
  };
  await selectRoad("ทล.43");
  await expect(list.getByText("ไม่พบรายงานที่ตรงกับตัวกรอง")).toBeVisible();
  await selectRoad("ทุกสายทาง");
  await expect(input).toHaveValue("42");

  await input.fill("ไม่พบข้อมูลทดสอบนี้");
  await expect(list.getByText("ไม่พบรายงานที่ตรงกับตัวกรอง")).toBeVisible();
  await closeSearch();
  await expect(bar.getByRole("button", { name: "น้ำท่วม 0 จุด", exact: true })).toBeVisible();
  await expect(bar.getByRole("button", { name: "ทางเลี่ยง 0 เส้นทาง", exact: true })).toBeVisible();
  await openSearch();
  await input.fill("");
  await closeSearch();
  await expect(bar.getByRole("button", { name: "น้ำท่วม 3 จุด", exact: true })).toBeVisible();
  await expect(bar.getByRole("button", { name: "ทางเลี่ยง 2 เส้นทาง", exact: true })).toBeVisible();
});

test("the map status filter excludes confirmed zero without hiding it from road reports", async ({ page, baseURL, isMobile }) => {
  await open(page, baseURL!, isMobile ? 390 : 1440, {
    ...data,
    detourRoutes: [],
    floodRoutes: [
      flood("positive", "42", 1, "PASSABLE", 20),
      flood("unknown", "42", 0, "PASSABLE", 0, false),
      flood("confirmed-zero", "43", 2, "PASSABLE", 0, true),
      { ...flood("inactive", "44", 3, "PASSABLE", 20), is_active: false },
    ],
  });
  const map = page.locator("[data-hdms-map]");
  const actions = map.locator("[data-citizen-status-actions]");
  await expect(actions.getByRole("button", { name: "น้ำท่วม 2 จุด", exact: true })).toBeVisible();
  const openReports = () => actions.getByRole("button", { name: "ค้นหาถนน", exact: true }).click();
  const list = isMobile ? page.getByRole("dialog", { name: "รายการสายทางและจุดเฝ้าระวัง" }) : page.locator(".citizen-sidebar");
  const closeReports = async () => { if (isMobile) await list.getByRole("button", { name: "ปิดรายการสายทาง" }).click(); };

  await openReports();
  await expect(list.getByText(/ตอน ช่วงทดสอบ confirmed-zero$/)).toBeVisible();
  await expect(list.getByText(/ตอน ช่วงทดสอบ inactive$/)).toHaveCount(0);
  await closeReports();

  await actions.getByRole("button", { name: "น้ำท่วม 2 จุด", exact: true }).click();
  await map.locator('[data-map-flood-status="PASSABLE"]').click();
  if (isMobile) await openReports();
  await expect(list.getByText(/ตอน ช่วงทดสอบ positive$/)).toBeVisible();
  await expect(list.getByText(/ตอน ช่วงทดสอบ unknown$/)).toBeVisible();
  await expect(list.getByText(/ช่วงทดสอบ (?:confirmed-zero|inactive)/)).toHaveCount(0);
  await closeReports();

  await map.getByRole("button", { name: "ล้างตัวกรองสถานะ", exact: true }).click();
  if (isMobile) await openReports();
  await expect(list.getByText(/ตอน ช่วงทดสอบ confirmed-zero$/)).toBeVisible();
});

test("three map shortcuts remain in one reachable row with three-digit counts", async ({ page, baseURL, isMobile }) => {
  const many = {
    ...data,
    floodRoutes: Array.from({ length: 101 }, (_, i) => flood("F" + i, "42", i / 100, "PASSABLE")),
    detourRoutes: Array.from({ length: 103 }, (_, i) => detour("D" + i, "42", "F" + (i % 101), i / 103)),
  };
  await open(page, baseURL!, isMobile ? 320 : 1440, many);
  const map = page.locator("[data-hdms-map]");
  const row = map.locator("[data-citizen-status-actions]");
  await expect(row.getByRole("button", { name: "น้ำท่วม 101 จุด", exact: true })).toBeVisible();
  await expect(row.getByRole("button", { name: "ทางเลี่ยง 103 เส้นทาง", exact: true })).toBeVisible();
  const widths = isMobile ? [320, 390, 768, 1023] : [1024, 1280, 1440];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => row.getByRole("button").evaluateAll((buttons) => {
      const bounds = buttons.map(button => button.getBoundingClientRect());
      const rail = buttons[0]?.closest("[data-hdms-map]")?.querySelector(".citizen-map-tools")?.getBoundingClientRect();
      return bounds.length === 3 && bounds.every((rect, index) => {
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        const content = buttons[index].querySelector("span")!;
        const range = document.createRange();
        range.selectNodeContents(content);
        return rect.width >= 44 && rect.height >= 44 && rect.left >= 0 && rect.right <= (rail?.left ?? innerWidth) + .5
          && Math.abs(rect.top - bounds[0].top) < 1 && !!hit && buttons[index].contains(hit)
          && Array.from(range.getClientRects()).every(label => label.left >= rect.left && label.right <= rect.right);
      });
    })).toBe(true);
  }
});
