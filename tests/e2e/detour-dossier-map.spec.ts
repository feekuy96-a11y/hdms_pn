import { expect, test, type Locator, type Page } from "@playwright/test";

const base = process.env.BASE_PATH || "";
const name = "ทางเลี่ยงแผนที่ทดสอบ";
const forward = [[101.237, 6.86], [101.258, 6.895], [101.279, 6.86]];
const reverse = [[101.279, 6.86], [101.258, 6.825], [101.237, 6.86]];
const updatedAt = "2026-11-28T12:00:00.000Z";

async function mockRoutes(page: Page, { separateReverse = true, tiles = true, advice, revision, endpointAreas }: {
  separateReverse?: boolean; tiles?: boolean; advice?: string; revision?: { value: number; calls: number }; endpointAreas?: "shared" | "distinct";
} = {}) {
  await page.route(/https:\/\/(?:ms\.longdo\.com|(?:[a-z]+\.)?tile\.openstreetmap\.org)\//, (route) => tiles
    ? route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#e4e9df"/><path d="M 0 200 L 256 50" stroke="#c9ad83" stroke-width="6"/></svg>' })
    : route.abort());
  await page.route("**/functions/v1/hdms-api", (route) => {
    if (revision) revision.calls += 1;
    const updated = Boolean(revision && revision.value >= 2);
    const withdrawn = revision?.value === 3;
    return route.fulfill({ json: {
      updatedAt,
      floodRoutes: [], timelineUpdates: [], mitigationProjects: [], highwayLayers: [], offices: [],
      mapStyles: null, systemSettings: { name: "ระบบทดสอบ", org: "แขวงทางหลวงปัตตานี", phone: "1586" },
      detourRoutes: [{
        id: "D-MAP", flood_id_ref: null, route_name: revision?.value === 4 ? "ทางเลี่ยงชื่อฉบับถัดไป" : updated ? "ทางเลี่ยงชื่อฉบับล่าสุด" : name, description: advice ?? "=== ทิศทางขาไป: จุด A → จุด B ===\n1. จุดเริ่มต้น: บริเวณ บริเวณ ทล.42 (กม.103+200)\n2. ตรงไป ทางหลวงชนบท ปน.2016 (ระยะทาง 1 ม.)\n3. จุดสิ้นสุด: บรรจบ ทล.4061 ที่ กม.104+850\n=== ทิศทางขากลับ: จุด B → จุด A ===\n1. จุดเริ่มต้น: บริเวณ ทล.4061\n2. ตรงไป ทางหลวงชนบท ปน.2016 (ระยะทาง 1 ม.)\n3. จุดสิ้นสุด: บรรจบ ทล.42",
        direction_mode: "TWO_WAY", is_active: !withdrawn, updated_at: updated ? "2026-11-28T12:05:00.000Z" : updatedAt,
        detour_meta: revision ? {
          start_point_photo: { lat: 6.861001, lon: 101.238001, caption: updated ? "รูปและคำอธิบาย A ฉบับใหม่" : "รูปและคำอธิบาย A เดิม" },
          end_point_photo: { lat: 6.861002, lon: 101.280002, caption: updated ? "รูปและคำอธิบาย B ฉบับใหม่" : "รูปและคำอธิบาย B เดิม" },
        } : endpointAreas ? {
          start_point_photo: { subdistrict: "บานา", district: "เมืองปัตตานี", province: "ปัตตานี" },
          end_point_photo: { subdistrict: "ตะลุบัน", district: "สายบุรี", province: "ปัตตานี" },
        } : undefined,
        // Legacy records may only have saved photo pins and line geometry, not separate route endpoint columns.
        lat_start: revision ? 0 : 6.86, lon_start: revision ? 0 : 101.237,
        lat_end: revision ? 0 : 6.86, lon_end: revision ? 0 : 101.279,
        coordinates_json: JSON.stringify(forward),
        reverse_coordinates_json: separateReverse ? JSON.stringify(endpointAreas === "distinct" ? [[101.282, 6.87], reverse[1], [101.236, 6.87]] : reverse) : undefined,
      }],
    }});
  });
}

async function openDetails(page: Page, admin: boolean) {
  const width = page.viewportSize()?.width ?? 1280;
  await page.goto(`${base}/${admin ? "admin/" : ""}`);
  if (admin) {
    await page.getByRole("button", { name: "รายงานทางเลี่ยง", exact: true }).filter({ visible: true }).first().click();
    if (width < 768) await page.getByRole("button", { name: "รายละเอียด", exact: true }).first().click();
    else await page.getByText(name, { exact: true }).filter({ visible: true }).first().click();
  } else {
    if (width < 1024) {
      await page.getByRole("navigation", { name: "เมนูประชาชน" }).getByRole("button", { name: "เหตุการณ์น้ำท่วม", exact: true }).click();
    }
    await page.locator(".citizen-section-tabs").filter({ visible: true }).getByRole("button", { name: /^ทางเลี่ยง/ }).click();
    const routeList = width < 1024 ? page.getByRole("region", { name: "รายการทางเลี่ยง" }) : page;
    await routeList.getByRole("button", { name: new RegExp(name + ".*ดูเส้นทาง") }).filter({ visible: true }).first().click();
  }
  return admin ? page.getByRole("region", { name: "รายละเอียดเส้นทางเลี่ยง" }) : page.getByRole("dialog", { name: /คำแนะนำเส้นทางเลี่ยง/ });
}

for (const endpointAreas of ["shared", "distinct"] as const) {
  test(`citizen guidance shows both endpoint areas without borrowing distinct reverse locations (${endpointAreas})`, async ({ page }) => {
    await mockRoutes(page, { endpointAreas });
    const dialog = await openDetails(page, false);
    const a = dialog.getByRole("region", { name: "ข้อมูลจุด A" });
    const b = dialog.getByRole("region", { name: "ข้อมูลจุด B" });
    await expect(a).toContainText("จุดเริ่มต้นขาไป (A → B)");
    await expect(b).toContainText("จุดสิ้นสุดขาไป (A → B)");
    await expect(a).toContainText("ต.บานา อ.เมืองปัตตานี จ.ปัตตานี");
    await expect(b).toContainText("ต.ตะลุบัน อ.สายบุรี จ.ปัตตานี");
    await dialog.getByRole("button", { name: "จาก ทล.4061 ไป ทล.42", exact: true }).click();
    await expect(b).toContainText("จุดเริ่มต้นขากลับ (B → A)");
    await expect(a).toContainText("จุดสิ้นสุดขากลับ (B → A)");
    if (endpointAreas === "shared") {
      await expect(a).toContainText("ต.บานา อ.เมืองปัตตานี จ.ปัตตานี");
      await expect(b).toContainText("ต.ตะลุบัน อ.สายบุรี จ.ปัตตานี");
    } else {
      await expect(a).toContainText("พิกัด: 6.870000, 101.236000");
      await expect(b).toContainText("พิกัด: 6.870000, 101.282000");
      await expect(a).toContainText("ยังไม่มีข้อมูลพื้นที่จุดนี้");
      await expect(b).toContainText("ยังไม่มีข้อมูลพื้นที่จุดนี้");
      await expect(a).not.toContainText("ต.บานา");
      await expect(b).not.toContainText("ต.ตะลุบัน");
    }
  });
}

for (const admin of [true, false]) {
  test(`${admin ? "admin" : "citizen"} detour mini-map uses saved map geometry in both directions`, async ({ page }) => {
    await mockRoutes(page);
    const dialog = await openDetails(page, admin);
    for (const [direction, start, end] of [["A→B", "A", "B"], ["B→A", "B", "A"]] as const) {
      if (start === "B") await dialog.getByRole("button", { name: admin ? "ขากลับ B → A" : "จาก ทล.4061 ไป ทล.42", exact: true }).click();
      const panel = dialog.getByRole("region", { name: `ตำแหน่งบนแผนที่ ${direction}` });
      await expect(panel.getByRole("heading")).toHaveText(`ตำแหน่งบนแผนที่ ${direction}`);
      const map = panel.locator('[data-detour-map-state="map"]');
      await expect(map).toBeVisible();
      await expect(map.locator(".leaflet-tile-loaded").filter({ visible: true }).first()).toBeVisible();
      await expect(map.locator(".doh-position-minimap-pin")).toHaveText([start, end]);

      // B still denotes the east endpoint. The reverse route bends south while
      // the outward route bends north; a reversed copy of the outward path fails.
      await expect.poll(() => map.evaluate((node, label) => {
        const [a, b] = Array.from(node.querySelectorAll(".doh-position-minimap-pin"), (marker) => marker.getBoundingClientRect());
        const path = node.querySelector(".leaflet-overlay-pane path")?.getBoundingClientRect();
        if (!a || !b || !path) return false;
        const pinY = (a.top + b.top + a.height) / 2;
        const leftToRight = label === "A" ? a.left < b.left : a.left > b.left;
        return leftToRight && (label === "A" ? pinY - path.top > 20 : path.bottom - pinY > 20);
      }, start)).toBe(true);
    }
    await dialog.getByRole("button", { name: admin ? "ขาไป A → B" : "จาก ทล.42 ไป ทล.4061", exact: true }).click();
    await expect(dialog.getByRole("region", { name: "ตำแหน่งบนแผนที่ A→B" }).locator('[data-detour-map-state="map"]')).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });
}

for (const admin of [true, false]) {
  test(`${admin ? "admin" : "citizen"} open detour resolves the same ID after a read-only revision refresh`, async ({ page }) => {
    const revision = { value: 1, calls: 0 };
    await mockRoutes(page, { revision });
    const dialog = await openDetails(page, admin);
    await expect(dialog.getByText(name, { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: admin ? "ขากลับ B → A" : "จาก ทล.4061 ไป ทล.42", exact: true }).click();
    const reverseMiniMap = dialog.getByRole("region", { name: "ตำแหน่งบนแผนที่ B→A" });
    await expect(reverseMiniMap.getByRole("heading")).toBeVisible();
    await expect(dialog.getByText("รูปและคำอธิบาย B เดิม", { exact: true })).toBeVisible();
    await expect(dialog.getByText(/6\.861002, 101\.280002/)).toBeVisible();
    const refresh = async () => {
      const before = revision.calls;
      await page.evaluate(() => {
        window.dispatchEvent(new Event("offline"));
        window.dispatchEvent(new Event("online"));
      });
      await expect.poll(() => revision.calls).toBeGreaterThan(before);
    };
    revision.value = 2;
    await refresh();
    await expect(dialog.getByText("ทางเลี่ยงชื่อฉบับล่าสุด", { exact: true })).toBeVisible();
    await expect(reverseMiniMap.getByRole("heading")).toBeVisible();
    await expect(dialog.getByText("รูปและคำอธิบาย B ฉบับใหม่", { exact: true })).toBeVisible();
    await expect(dialog.getByText("รูปและคำอธิบาย B เดิม", { exact: true })).toHaveCount(0);
    await expect(dialog.getByText(/6\.861002, 101\.280002/)).toBeVisible();
    if (!admin) {
      revision.value = 3;
      await refresh();
      await expect(dialog).toHaveCount(0);
    } else {
      await dialog.getByRole("button", { name: "แก้ไขข้อมูล", exact: true }).click();
      const quick = page.getByRole("dialog", { name: "แก้ไขข้อมูลเส้นทางเลี่ยง", exact: true });
      await expect(quick.getByLabel(/ชื่อเส้นทางเลี่ยง/)).toHaveValue("ทางเลี่ยงชื่อฉบับล่าสุด");
      await quick.getByRole("button", { name: "เปิดเครื่องมือวาดแผนที่", exact: true }).click();
      const fullName = page.getByLabel(/ชื่อเส้นทางเลี่ยง/);
      await expect(fullName).toHaveValue("ทางเลี่ยงชื่อฉบับล่าสุด");
      await fullName.fill("ชื่อร่างที่ยังไม่บันทึก");
      revision.value = 4;
      await refresh();
      await expect(fullName).toHaveValue("ชื่อร่างที่ยังไม่บันทึก");
    }
  });
}

test("detour outline stays readable when background tiles fail and reverse path is shared", async ({ page }) => {
  await mockRoutes(page, { separateReverse: false, tiles: false });
  if ((page.viewportSize()?.width ?? 1280) < 768) await page.setViewportSize({ width: 360, height: 720 });
  const dialog = await openDetails(page, true);
  await dialog.getByRole("button", { name: "ขากลับ B → A", exact: true }).click();
  const panel = dialog.getByRole("region", { name: "ตำแหน่งบนแผนที่ B→A" });
  await expect(panel.getByText("ไม่มีแนวขากลับแยก แสดงแนวเดียวกับขาไปในทิศย้อนกลับ")).toBeVisible();
  await expect(panel.getByText(/แสดงเฉพาะแนวเส้น/)).toBeVisible();
  await expect(panel.locator('[data-detour-map-state="outline"] svg text')).toHaveText(["B", "A"]);
  await expect(panel.locator('[data-detour-map-state="map"]')).toHaveCount(0);
});

test("admin detour details show recorded endpoint stations only in badges", async ({ page }) => {
  await mockRoutes(page);
  const dialog = await openDetails(page, true);
  const first = dialog.locator('[data-advice-step="1"]');
  const last = dialog.locator('[data-advice-step="3"]');
  await expect(first.locator(".doh-detour-step-badge")).toHaveText("กม. 103+200");
  await expect(last.locator(".doh-detour-step-badge")).toHaveText("กม. 104+850");
  await expect(first.locator("[data-advice-step-detail]")).not.toContainText("103+200");
  await expect(last.locator("[data-advice-step-detail]")).not.toContainText("104+850");
  await dialog.getByRole("button", { name: "ขากลับ B → A", exact: true }).click();
  await expect(dialog.locator(".doh-detour-step-badge")).toHaveCount(0);
});

test("citizen requires a named direction before navigation and omits unsupported step lengths", async ({ page }) => {
  await mockRoutes(page);
  const dialog = await openDetails(page, false);
  const maps = dialog.getByRole("link", { name: /^ดูบน Google Map(?: |$)/ });
  const forward = dialog.getByRole("button", { name: "จาก ทล.42 ไป ทล.4061", exact: true });
  const reverse = dialog.getByRole("button", { name: "จาก ทล.4061 ไป ทล.42", exact: true });
  await expect(forward).toHaveAttribute("aria-pressed", "false");
  await expect(maps).toHaveCount(0);
  const instructions = dialog.getByRole("region", { name: "คำแนะนำเส้นทาง", exact: true });
  await expect(instructions.locator(".doh-detour-step-badge")).toHaveText(["กม. 103+200", "กม. 104+850"]);
  await expect(instructions.locator(".doh-detour-step-detail").first()).not.toContainText("103+200");
  await expect(instructions.locator(".doh-detour-step-detail").last()).not.toContainText("104+850");
  await expect(instructions).toContainText("ตรงไป");
  await expect(instructions.getByText("เวลาเดินทาง", { exact: true })).toBeVisible();
  await expect(instructions).not.toContainText(/===|บริเวณ บริเวณ|ระยะทาง 1 ม\./);
  await expect(instructions).toContainText(/ระยะทางรวม\s*\d+[.]\d+ กม\./);
  for (const [button, origin, destination] of [
    [forward, "6.86,101.237", "6.86,101.279"],
    [reverse, "6.86,101.279", "6.86,101.237"],
  ] as const) {
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(maps).toHaveCount(1);
    const url = new URL((await maps.getAttribute("href"))!);
    expect(url.searchParams.get("origin")).toBe(origin);
    expect(url.searchParams.get("destination")).toBe(destination);
  }
});

test("citizen generic detour marker and line both start with active A to B navigation", async ({ page, isMobile }) => {
  await mockRoutes(page);
  await page.context().route("https://www.google.com/maps/dir/**", route => route.fulfill({ body: "Maps navigation test" }));
  await page.goto(`${base}/`);
  const marker = page.locator(".doh-detour-symbol").first();
  await expect(marker).toBeVisible();
  const popup = page.locator(".doh-detour-popup");
  const maps = popup.getByRole("link", { name: /^ดูบน Google Map(?: |$)/ });
  const forwardLabel = "จาก ทล.42 ไป ทล.4061";
  const reverseLabel = "จาก ทล.4061 ไป ทล.42";
  const checkNavigation = async (title: string, origin: string, destination: string) => {
    await expect(popup.getByRole("button", { name: title, exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(maps).toBeEnabled();
    await expect(maps).toHaveAccessibleName(new RegExp(title.replaceAll(".", "\\.")));
    const [openedPage] = await Promise.all([page.waitForEvent("popup"), maps.click()]);
    await openedPage.waitForURL("https://www.google.com/maps/dir/**");
    const url = new URL(openedPage.url());
    await openedPage.close();
    expect(url.searchParams.get("origin")).toBe(origin);
    expect(url.searchParams.get("destination")).toBe(destination);
  };

  await marker.press("Enter");
  const forwardToggle = popup.getByRole("button", { name: forwardLabel, exact: true });
  const reverseToggle = popup.getByRole("button", { name: reverseLabel, exact: true });
  await expect(forwardToggle.locator("small")).toHaveText("จาก ทล. 42 ไป ทล. 4061");
  await expect(forwardToggle).toContainText("A ไป B");
  await expect(reverseToggle.locator("small")).toHaveText("จาก ทล. 4061 ไป ทล. 42");
  await expect(reverseToggle).toContainText("B ไป A");
  await checkNavigation(forwardLabel, "6.86,101.237", "6.86,101.279");
  await popup.getByRole("button", { name: reverseLabel, exact: true }).click();
  await checkNavigation(reverseLabel, "6.86,101.279", "6.86,101.237");
  await page.locator(".leaflet-popup-close-button").click();
  await expect(popup).toHaveCount(0);

  // Leaflet renders detour polylines on Canvas. Target a point on the real
  // line away from its marker, using the public map's initial zoom projection.
  // Near the common endpoint both strokes are inside Leaflet's hit tolerance.
  // The last-drawn reverse stroke must not decide navigation for this common hit.
  if (!isMobile) {
    const mapBounds = (await page.locator("[data-hdms-map]").first().boundingBox())!;
    await page.mouse.move(mapBounds.x + mapBounds.width / 2, mapBounds.y + mapBounds.height / 2);
    await page.mouse.down();
    await page.mouse.move(mapBounds.x + mapBounds.width / 2, mapBounds.y + mapBounds.height / 2 - 170, { steps: 10 });
    await page.mouse.up();
  }
  const midpointMarker = (await marker.boundingBox())!;
  const [x, y] = [
    midpointMarker.x + midpointMarker.width / 2 - 25,
    midpointMarker.y + midpointMarker.height / 2 + 42,
  ];
  if (isMobile) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
  await checkNavigation(forwardLabel, "6.86,101.237", "6.86,101.279");
  await expect(popup).not.toContainText(/===|บริเวณ บริเวณ|ระยะทาง 1 ม\./);
});


test("both portals use one detour map popup layout and keep directions and actions reachable", async ({ page, isMobile }, testInfo) => {
  await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1366, height: 900 });
  for (const portal of ["public", "admin"]) {
    await mockRoutes(page);
    await page.goto(`${base}/${portal === "admin" ? "admin/" : ""}`);
    if (portal === "admin" && isMobile) await page.getByRole("button", { name: "แผนที่ GIS", exact: true }).click();
    await page.locator(".doh-detour-symbol").first().press("Enter");
    const popup = page.locator("[data-detour-map-popup]");
    await expect(popup.locator(".doh-detour-heading")).toHaveText("เส้นทางเลี่ยง");
    await expect.poll(() => popup.locator(".doh-detour-heading").evaluate(heading => {
      const box = heading.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return heading.contains(hit);
    })).toBe(true);
    await expect(popup.locator(".doh-detour-route-name")).toHaveText(name);
    const directions = popup.getByRole("group", { name: "เลือกทิศทางการเดินทาง" });
    await expect(directions.locator("button").first()).toContainText("A ไป B");
    await expect(directions.locator("button").last()).toContainText("B ไป A");
    const guidance = popup.getByRole("region", { name: "คำแนะนำขา A ไป B" });
    await expect(guidance.locator(".doh-detour-step-badge")).toHaveText(["กม. 103+200", "กม. 104+850"]);
    const maps = popup.getByRole("link", { name: /^ดูบน Google Map/ });
    const focus = popup.getByRole("button", { name: "ดูตำแหน่งบนแผนที่" });
    await expect(maps).toBeInViewport();
    await expect(focus).toBeInViewport();
    await expect.poll(async () => {
      const [a, b] = await Promise.all([maps.boundingBox(), focus.boundingBox()]);
      return a && b ? Math.abs(a.y - b.y) : Number.POSITIVE_INFINITY;
    }).toBeLessThan(1);
    for (const action of [maps, focus]) {
      await expect.poll(() => action.evaluate(element => {
        const box = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      })).toBe(true);
    }
    await popup.screenshot({ path: testInfo.outputPath(`detour-map-popup-${portal}.png`), animations: "disabled" });
    await directions.locator("button").last().click();
    await expect(guidance).not.toBeVisible();
    await expect(popup.getByRole("region", { name: "คำแนะนำขา B ไป A" })).toBeVisible();
    await expect(maps).toHaveAttribute("href", /origin=6\.86,101\.279/);
  }
});


const styledAdvice = [
  "=== ทิศทางขาไป: จุด A → จุด B ===",
  "1. จุดเริ่มต้น: บริเวณ ทล.42",
  "2. เลี้ยวซ้ายเข้าสู่ถนนหน้าโรงเรียน <b>ชื่อเดิม</b> (ระยะทาง 420.00 ม.)",
  "3. เบี่ยงขวาสู่ทางเชื่อมปัตตานี (1.25 กม.)",
  "4. เข้าสู่วงเวียนหอนาฬิกา ใช้ทางออกที่ 2",
  "5. ตรวจป้ายหน้าตลาด",
  "6. จุดสิ้นสุด: บรรจบ ทล.4061",
  "=== ทิศทางขากลับ: จุด B → จุด A ===",
  "1. จุดเริ่มต้น: บริเวณ ทล.4061",
  "2. เลี้ยวขวาเข้าสู่ถนนสายเดิม",
  "3. เบี่ยงซ้ายสู่ทางเชื่อมตลาด",
  "4. จุดสิ้นสุด: บรรจบ ทล.42",
].join("\n");

for (const theme of ["light", "dark"]) {
  test(`both portals share local turn glyphs and emphasize only the saved action in ${theme}`, async ({ page, isMobile }) => {
    await page.addInitScript(activeTheme => {
      if (!location.hostname) return;
      localStorage.setItem("hdms.citizen.theme", activeTheme);
      localStorage.setItem("hdms-admin-workspace-theme", activeTheme);
    }, theme);
    const hit = (button: Locator) => isMobile ? button.tap() : button.click();
    const assertForward = async (surface: Locator) => {
      const turn = surface.locator('[data-guidance-maneuver="turn_left"]');
      const bear = surface.locator('[data-guidance-maneuver="slight_right"]');
      const roundabout = surface.locator('[data-guidance-maneuver="roundabout"]');
      await expect(turn.locator("strong.hdms-guide-action")).toHaveText("เลี้ยวซ้ายเข้าสู่");
      await expect(turn.locator("[data-guide-body]")).toHaveText("ถนนหน้าโรงเรียน <b>ชื่อเดิม</b>");
      await expect(turn.locator("[data-guide-body] b")).toHaveCount(0);
      await expect(turn.locator(".hdms-guide-badge")).toHaveText("420.00 ม.");
      await expect(bear.locator("strong.hdms-guide-action")).toHaveText("เบี่ยงขวาสู่");
      await expect(bear.locator(".hdms-guide-badge")).toHaveText("1.25 กม.");
      await expect(roundabout.locator("strong.hdms-guide-action")).toHaveText("เข้าสู่วงเวียน");
      await expect(roundabout.locator("[data-guide-body]")).toHaveText("หอนาฬิกา ใช้ทางออกที่ 2");
      await expect(roundabout.locator('[data-guide-glyph="roundabout"] path').last()).toHaveAttribute("d", "M21 3v5h-5");
      const turnPath = await turn.locator('[data-guide-glyph="turn_left"] path').getAttribute("d");
      const bearPath = await bear.locator('[data-guide-glyph="slight_right"] path').getAttribute("d");
      expect(turnPath).not.toBe(bearPath);
      await expect(turn.locator('[data-guide-glyph]')).toHaveAttribute("aria-hidden", "true");
      const fallback = surface.locator('[data-guidance-maneuver="instruction"]').filter({ hasText: "ตรวจป้ายหน้าตลาด" });
      await expect(fallback.locator("strong")).toHaveCount(0);
      const presentation = await turn.evaluate(row => {
        const title = row.querySelector("strong")!;
        const body = row.querySelector("[data-guide-body]")!;
        const [emphasis, normal] = [getComputedStyle(title), getComputedStyle(body)];
        return { weight: Number(emphasis.fontWeight), normal: Number(normal.fontWeight), distinguish: emphasis.color !== normal.color, fits: row.scrollWidth <= row.clientWidth + 1 };
      });
      expect(presentation.weight).toBeGreaterThan(presentation.normal);
      expect(presentation.distinguish).toBe(true);
      expect(presentation.fits).toBe(true);
    };

    for (const admin of [false, true]) {
      await mockRoutes(page, { advice: styledAdvice });
      const dialog = await openDetails(page, admin);
      await expect(page.locator(admin ? "[data-admin-theme]" : "[data-citizen-theme]")).toHaveAttribute(admin ? "data-admin-theme" : "data-citizen-theme", theme);
      await assertForward(dialog);
      const reverse = dialog.getByRole("button", { name: admin ? "ขากลับ B → A" : "จาก ทล.4061 ไป ทล.42", exact: true });
      await reverse.press("Enter");
      await expect(dialog.locator('[data-guidance-maneuver="turn_right"] strong')).toHaveText("เลี้ยวขวาเข้าสู่");
      await expect(dialog.locator('[data-guidance-maneuver="slight_left"] strong')).toHaveText("เบี่ยงซ้ายสู่");
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await page.goto(`${base}/${admin ? "admin/" : ""}`);
      if (admin && isMobile) await hit(page.getByRole("button", { name: "แผนที่ GIS", exact: true }));
      await page.locator(".doh-detour-symbol").first().press("Enter");
      const popup = page.locator("[data-detour-map-popup]");
      await assertForward(popup.getByRole("region", { name: "คำแนะนำขา A ไป B" }));
      await hit(popup.getByRole("button", { name: "จาก ทล.4061 ไป ทล.42", exact: true }));
      await expect(popup.getByRole("region", { name: "คำแนะนำขา B ไป A" }).locator('[data-guidance-maneuver="turn_right"] strong')).toHaveText("เลี้ยวขวาเข้าสู่");
      await expect(popup.getByRole("link", { name: /^ดูบน Google Map/ })).toHaveAttribute("href", /origin=6\.86,101\.279/);
    }
  });
}
