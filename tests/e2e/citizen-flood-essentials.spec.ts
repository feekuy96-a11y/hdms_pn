import { expect, test } from "@playwright/test";
import { expectDetailPopupLayout } from "./hdms-detail-popup-layout";

const base = process.env.BASE_PATH || "";
const checkedAt = "2026-11-25T07:20:00.000Z";
const section = "หนองจิก ช่วงสายทางมะพร้าวต้นเดียวถึงปูยุดบารู";
const photo = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="150"><rect width="300" height="150" fill="#adc0c4"/></svg>');
const fakeFlood = {
  id: "F-E44", route_no: "43", section_name: section, subdistrict: "ปุโละปุโย", district: "หนองจิก", province: "ปัตตานี",
  km_start: "97+127", km_end: "97+252", lat_start: 6.881, lon_start: 101.186, lat_end: 6.892, lon_end: 101.205,
  coordinates_json: [[101.186, 6.881], [101.205, 6.892]], water_level_cm: 30, traffic_status: "CLOSED",
  direction_meta: {}, is_active: true, updated_at: checkedAt,
};

test("mobile flood essentials remain above scroll with compact loaded photo or no-photo fallback", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Public narrow viewport flood panel");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/rest/v1/doh_flood_routes?*", route => route.fulfill({ json: [] }));
  const cases = [[320, 568, 100, true], [390, 844, 100, true], [568, 320, 100, true], [320, 568, 150, true], [320, 568, 150, false], [320, 568, 100, "broken"]] as const;
  for (const [width, height, scale, hasPhoto] of cases) {
    await page.setViewportSize({ width, height });
    const endpoint = /\/functions\/v1\/hdms-api\/?$/;
    await page.route(endpoint, route => route.fulfill({ json: {
      updatedAt: checkedAt,
      floodRoutes: [{ ...fakeFlood, latest_photo_url: hasPhoto === "broken" ? "data:image/png;base64,bm90LXBuZw==" : hasPhoto ? photo : null }],
      detourRoutes: [], highwayLayers: [], timelineUpdates: [], mitigationProjects: [], offices: [], mapStyles: null,
      systemSettings: { name: "แผนที่ประชาชน", org: "แขวงทางหลวง", phone: "1586" },
    } }));
    await page.goto(base + "/");
    await page.evaluate(size => { document.documentElement.style.fontSize = `${size}%`; }, scale);
    const nav = page.getByRole("navigation", { name: "เมนูประชาชน" });
    await nav.getByRole("button", { name: "เหตุการณ์น้ำท่วม", exact: true }).click();
    await page.locator(".citizen-card").filter({ hasText: section }).getByRole("button", { name: "ดูรายละเอียด", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: /รายละเอียดจุดน้ำท่วม/ });
    await expectDetailPopupLayout(dialog, "public-flood");
    const body = dialog.locator(".citizen-incident-grid");
    const capture = body.locator(".citizen-incident-photo");
    const area = dialog.locator(".citizen-incident-area");
    const status = capture.locator(".citizen-photo-status").getByText("ผ่านไม่ได้", { exact: true });
    const source = dialog.locator(".citizen-incident-update time");
    await expect(area).toContainText(/ปุโละปุโย.*หนองจิก.*ปัตตานี/);
    await expect(status).toBeVisible();
    await expect(source).toHaveAttribute("datetime", checkedAt);
    await expect(dialog.locator(".citizen-route-id")).toContainText("ทล.43");
    await expect(dialog.getByRole("heading", { name: "รายละเอียดน้ำท่วม", exact: true })).toBeVisible();
    await expect(body.locator(":scope > *").nth(0)).toHaveClass(/citizen-incident-photo/);
    await expect(body.locator(":scope > *").nth(1)).toHaveClass(/citizen-incident-details/);
    await expect(body.locator(":scope > *").nth(2)).toHaveClass(/citizen-incident-facts/);
    const facts = body.getByRole("group", { name: "ระดับน้ำและส่วนถนนที่ได้รับผลกระทบ" });
    await expect(facts.locator(".citizen-water-value")).toHaveText("30");
    await expect(facts.getByText(/แนวโน้ม/)).toHaveCount(0);
    await expect(dialog.locator("time")).toHaveCount(1);
    if (hasPhoto === true) {
      await expect.poll(() => capture.locator("img").evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      await expect(capture.locator(".citizen-photo-placeholder")).toHaveCount(0);
      await expect(capture.getByRole("button", { name: "ขยายภาพสถานการณ์เต็มจอ", exact: true })).toBeVisible();
    } else {
      await expect(capture).toContainText(hasPhoto === "broken" ? "โหลดภาพแนบไม่สำเร็จ" : "ยังไม่มีภาพแนบ");
      await expect(capture.locator(".citizen-photo-placeholder svg")).toBeVisible();
      await expect(capture.locator("img")).toHaveCount(0);
    }
    await expect(dialog.getByText("ผ่านไม่ได้", { exact: true })).toHaveCount(1);
    expect(await capture.evaluate(node => {
      const r = node.getBoundingClientRect();
      const b = node.querySelector(".citizen-photo-status")!.getBoundingClientRect();
      const conflicts = Array.from(node.querySelectorAll("button:not(.citizen-photo-open), .citizen-photo-caption, .citizen-photo-placeholder > p"))
        .filter(el => el.getBoundingClientRect().width > 0)
        .some(el => {const x=el.getBoundingClientRect();return x.left < b.right && x.right > b.left && x.top < b.bottom && x.bottom > b.top;});
      return b.top >= r.top && b.right <= r.right && b.right > r.left + r.width * .75 && !conflicts;
    })).toBe(true);
    await expect.poll(async () => {
      const positions = await Promise.all([status.boundingBox(), capture.boundingBox(), ...(height >= 568 && scale === 100 ? [area.boundingBox(), source.boundingBox()] : [])]);
      return positions.every(rect => rect !== null && rect.y >= 0 && rect.y + rect.height <= height + 1 && rect.x >= 0 && rect.x + rect.width <= width + 1);
    }, { message: `All essentials initially in view at ${width}×${height}/${scale}%` }).toBe(true);
    await source.scrollIntoViewIfNeeded();
    await expect(source).toBeInViewport();
    if (width === 390) {
      const frame = dialog.locator("[data-flood-dossier-map-frame]");
      const map = frame.getByLabel(/แผนที่แสดงตำแหน่งเหตุการณ์/);
      await map.scrollIntoViewIfNeeded();
      await expect(map.locator(".doh-flood-minimap-pin > div > div")).toBeVisible();
      await expect.poll(async () => {
        const [frameBox, mapBox] = await Promise.all([frame.boundingBox(), map.boundingBox()]);
        return !!frameBox && !!mapBox && frameBox.height >= 128 &&
          Math.abs(frameBox.height - mapBox.height) <= 1 && Math.abs(frameBox.width - mapBox.width) <= 1;
      }).toBe(true);
    }
    const close = dialog.getByRole("button", { name: "ปิดรายละเอียด", exact: true });
    const closeBox = (await close.boundingBox())!;
    expect(closeBox.height).toBeGreaterThanOrEqual(43.99);
    await close.click();
    await expect(dialog).toHaveCount(0);
    await page.unroute(endpoint);
  }
});

test("long Thai detour dossier title reflows at enlarged text while real close stays tappable", async ({ page, isMobile }) => {
  const longRoad = "ทางเลี่ยงถนนสายรองช่วงโรงเรียนบ้านมะพร้าวต้นเดียวไปยังแยกหนองจิก";
  await page.route(/\/functions\/v1\/hdms-api\/?$/, route => route.fulfill({ json: {
    updatedAt: checkedAt, floodRoutes: [{ ...fakeFlood, latest_photo_url: photo }],
    detourRoutes: [{ id: "D-LONG", flood_id_ref: fakeFlood.id, route_name: longRoad, description: "1. เลี้ยวซ้าย: ที่แยกหน้าโรงเรียนเข้าถนนสายรอง\n2. ตรงไป\n3. จุดสิ้นสุด: กลับสู่ถนนหลัก",
      direction_mode: "TWO_WAY", is_active: true, updated_at: checkedAt,
      detour_meta: {
        start_point_photo: { url: photo, caption: "ภาพแนวกว้างสำหรับหน้ารายละเอียดจากเส้น" },
        end_point_photo: { subdistrict: "ตาเซะ", district: "เมืองยะลา", province: "ยะลา", caption: "คำอธิบายจุด B ที่ไม่มีภาพ" },
      },
      lat_start: 6.89, lon_start: 101.183, lat_end: 6.895, lon_end: 101.21,
      coordinates_json: [[101.183, 6.89], [101.21, 6.895]] }],
    highwayLayers: [], timelineUpdates: [], mitigationProjects: [], offices: [], mapStyles: null,
    systemSettings: { name: "แผนที่ประชาชน", org: "แขวงทางหลวง", phone: "1586" },
  } }));
  const viewports = isMobile ? [{ width: 320, height: 568 }, { width: 568, height: 320 }] : [{ width: 1440, height: 900 }];
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await page.goto(base + "/");
    await page.evaluate(() => { document.documentElement.style.fontSize = "150%"; });
    await page.getByRole("button", { name: "ทางเลี่ยง 1 เส้นทาง", exact: true }).click();
    const detail = page.getByRole("region", { name: "รายการทางเลี่ยง", exact: true }).getByRole("button", { name: new RegExp(longRoad) });
    await detail.click();
    const dialog = page.getByRole("dialog", { name: /คำแนะนำเส้นทางเลี่ยง/ });
    await expectDetailPopupLayout(dialog, "public-detour");
    const title = dialog.getByRole("heading", { name: longRoad, exact: true });
    const close = dialog.getByRole("button", { name: "ปิดหน้าต่างคำแนะนำทางเลี่ยง", exact: true });
    await expect(title).toBeVisible();
    await expect(close).toBeVisible();
    const bounds = (await close.boundingBox())!;
    expect(bounds.height).toBeGreaterThanOrEqual(43.99);
    expect(bounds.width).toBeGreaterThanOrEqual(43.99);
    expect(await title.evaluate(el => {
      const panel = el.closest('[role="dialog"]')!.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(el);
      return Array.from(range.getClientRects()).every(r => r.left >= panel.left && r.right <= panel.right && r.bottom <= panel.bottom);
    })).toBe(true);
    const routePhoto = dialog.getByRole("img", { name: "ภาพแนวกว้างสำหรับหน้ารายละเอียดจากเส้น", exact: true });
    await expect.poll(() => routePhoto.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    const routePhotoBox = (await routePhoto.boundingBox())!;
    expect(routePhotoBox.width).toBeGreaterThan(routePhotoBox.height);
    await expect(dialog.locator("[data-endpoint-photo]")).toHaveCount(0);
    const pointA = dialog.getByRole("region", { name: "ข้อมูลA · จุดเริ่มต้น", exact: true });
    await expect(pointA).toContainText("พิกัด: 6.890000, 101.183000");
    await expect(pointA).toContainText("ยังไม่มีข้อมูลพื้นที่จุดนี้");
    await expect(pointA).toContainText("ต้นทางของขาไป A → B");
    await dialog.getByRole("button", { name: "ขากลับ B → A", exact: true }).click();
    const pointB = dialog.getByRole("region", { name: "ข้อมูลB · จุดสิ้นสุด", exact: true });
    await expect(pointB).toContainText("พิกัด: 6.895000, 101.210000");
    await expect(pointB).toContainText("ต.ตาเซะ อ.เมืองยะลา จ.ยะลา");
    await expect(pointB).toContainText("คำอธิบายจุด B ที่ไม่มีภาพ");
    await expect(pointB).toContainText("ต้นทางของขากลับ B → A");
    await expect(pointB.getByRole("img")).toHaveCount(0);
    await dialog.getByRole("button", { name: "ขาไป A → B", exact: true }).click();

    const timelineStep = dialog.locator(".citizen-detour-step").first();
    await expect(timelineStep).toHaveCSS("background-color", "rgb(230, 238, 241)");
    await expect(timelineStep.locator(".doh-detour-step-title")).toHaveText("เลี้ยวซ้าย");
    const detailText = timelineStep.locator(".doh-detour-step-detail");
    await expect(detailText).toHaveText("ที่แยกหน้าโรงเรียนเข้าถนนสายรอง");
    await expect(detailText).toHaveCSS("color", "rgb(60, 84, 102)");
    const plainStep = dialog.locator('.citizen-detour-step').filter({ hasText: "ตรงไป" });
    await expect(plainStep.locator(".doh-detour-step-detail")).toHaveCount(0);
    const scroller = dialog.locator(".overflow-y-auto").first();
    expect(await scroller.evaluate(el => el.clientHeight)).toBeGreaterThanOrEqual(viewport.height * 0.35);
    const focusMap = dialog.getByRole("button", { name: "ดูตำแหน่งบนแผนที่", exact: true });
    await focusMap.scrollIntoViewIfNeeded();
    await expect(focusMap).toBeInViewport();
    await expect(close).toBeInViewport();
    await close.click();
    await expect(dialog).toHaveCount(0);
  }
});

test("public photo album shows loading, preserves known photos, and retries a failed read only on reopen", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Public mobile dossier album states");
  let knownPhoto = "";
  await page.route(/\/functions\/v1\/hdms-api\/?$/, route => route.fulfill({ json: {
    updatedAt: checkedAt, floodRoutes: [{ ...fakeFlood, latest_photo_url: knownPhoto }],
    detourRoutes: [], highwayLayers: [], timelineUpdates: [], mitigationProjects: [], offices: [], mapStyles: null,
    systemSettings: { name: "แผนที่ประชาชน", org: "แขวงทางหลวง", phone: "1586" },
  } }));
  let reads = 0;
  let release!: () => void;
  const waitForRelease = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/rest/v1/doh_flood_routes?*", async route => {
    reads++;
    if (reads === 1) {
      await waitForRelease;
      await route.fulfill({ status: 500, json: { message: "synthetic album read failure" } });
    } else if (reads === 2) {
      await route.fulfill({ json: [] });
    } else {
      await route.fulfill({ json: [{ direction_meta: { photos: [{ dataUrl: reads === 3 ? "invalid-album-photo-url" : photo }] } }] });
    }
  });
  const open = async () => {
    const nav = page.getByRole("navigation", { name: "เมนูประชาชน" });
    if (await nav.isVisible()) await nav.getByRole("button", { name: "เหตุการณ์น้ำท่วม", exact: true }).click();
    await page.locator(".citizen-card").filter({ hasText: section }).getByRole("button", { name: "ดูรายละเอียด", exact: true }).click();
  };
  const dialog = page.getByRole("dialog", { name: /รายละเอียดจุดน้ำท่วม/ });
  const close = dialog.getByRole("button", { name: "ปิดรายละเอียด", exact: true });
  await page.goto(base + "/");
  await open();
  try {
    await expect(dialog.getByText("กำลังโหลดภาพแนบ", { exact: true })).toBeVisible();
    await expect(dialog.getByText("ยังไม่มีภาพแนบ", { exact: true })).toHaveCount(0);
    await expect.poll(() => reads).toBe(1);
  } finally {
    release();
  }
  await expect(dialog.getByText("โหลดภาพแนบไม่สำเร็จ", { exact: true })).toBeVisible();
  expect(reads).toBe(1);
  await close.click();
  await open();
  await expect(dialog.getByText("ยังไม่มีภาพแนบ", { exact: true })).toBeVisible();
  expect(reads).toBe(2);
  await close.click();
  await open();
  await expect(dialog.getByText("ยังไม่มีภาพแนบ", { exact: true })).toBeVisible();
  expect(reads).toBe(2);

  knownPhoto = photo;
  await page.reload();
  await open();
  await expect.poll(() => reads).toBe(3);
  await expect.poll(() => dialog.locator(".citizen-incident-photo img").evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await expect(dialog.getByText("โหลดภาพแนบไม่สำเร็จ", { exact: true })).toHaveCount(0);

  knownPhoto = "";
  await page.reload();
  await open();
  await expect.poll(() => reads).toBe(4);
  await expect.poll(() => dialog.locator(".citizen-incident-photo img").evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await expect(dialog.getByText("ยังไม่มีภาพแนบ", { exact: true })).toHaveCount(0);
});


test("public flood map and dossier photos open a single accessible viewer and leave the parent open", async ({ page, isMobile }) => {
  const photoPng = "data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=";
  await page.route("**/functions/v1/hdms-api", route => route.fulfill({ json: {
    updatedAt: checkedAt, floodRoutes: [{ ...fakeFlood, latest_photo_url: photoPng }],
    detourRoutes: [], highwayLayers: [], timelineUpdates: [], mitigationProjects: [], offices: [], mapStyles: null,
    systemSettings: { name: "แผนที่ประชาชน", org: "แขวงทางหลวง", phone: "1586" },
  } }));
  await page.setViewportSize(isMobile ? { width: 320, height: 568 } : { width: 1280, height: 850 });
  await page.goto(base + "/");
  await page.locator(".doh-map-capsule-pin").first().press("Enter");
  const popup = page.locator(".doh-flood-leaflet-popup");
  await expect(popup).toBeVisible();
  await expect(popup.getByText("ผ่านไม่ได้", { exact: true })).toBeVisible();
  const contents = await popup.innerText();
  expect(contents.indexOf(section)).toBeLessThan(contents.indexOf("ผ่านไม่ได้"));
  expect(contents.indexOf("ผ่านไม่ได้")).toBeLessThan(contents.indexOf("ระดับน้ำล่าสุด"));
  expect(contents.indexOf("ระดับน้ำล่าสุด")).toBeLessThan(contents.indexOf("กม."));
  const viewer = page.getByRole("dialog", { name: "ภาพถ่ายสถานการณ์ขนาดเต็ม" });
  const popupPhoto = popup.getByRole("button", { name: "ขยายภาพสถานการณ์เต็มจอ" });
  await popupPhoto.locator("img").click();
  await expect(viewer.getByRole("img")).toBeVisible();
  await expect(viewer.getByRole("button", { name: "ปิดภาพขนาดเต็ม" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(viewer.getByRole("button", { name: "ปิดภาพขนาดเต็ม" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  await expect(popupPhoto).toBeFocused();
  await popup.getByRole("button", { name: "ดูรายละเอียด", exact: true }).click();
  const dossier = page.getByRole("dialog", { name: /รายละเอียดจุดน้ำท่วม/ });
  const close = dossier.getByRole("button", { name: "ปิดรายละเอียด", exact: true });
  await expect(close).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  expect(await dossier.evaluate(el => el.contains(document.activeElement))).toBe(true);
  const dossierPhoto = dossier.getByRole("button", { name: "ขยายภาพสถานการณ์เต็มจอ", exact: true });
  await dossierPhoto.locator("img").click();
  await expect(viewer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  await expect(dossier).toBeVisible();
  await expect(dossierPhoto).toBeFocused();
});

for (const initialResult of ["slow success", "retry while waiting", "failure and retry"] as const) {
  test(`public fullscreen flood photo handles ${initialResult} without closing its popup`, async ({ page }) => {
    const imageUrl = "https://images.example.test/flood-fullscreen.gif";
    const image = Buffer.from("R0lGODlhAQABAAAAACwAAAAAAQABAAA=", "base64");
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    let recovering = false;
    let retryRequests = 0;
    await page.route(imageUrl, async route => {
      if (!recovering) {
        await pending;
        if (initialResult === "failure and retry") return route.abort("failed");
      } else {
        retryRequests++;
      }
      await route.fulfill({ contentType: "image/gif", body: image });
    });
    await page.route("**/functions/v1/hdms-api", route => route.fulfill({ json: {
      updatedAt: checkedAt, floodRoutes: [{ ...fakeFlood, latest_photo_url: imageUrl }],
      detourRoutes: [], highwayLayers: [], timelineUpdates: [], mitigationProjects: [], offices: [], mapStyles: null,
      systemSettings: { name: "แผนที่ประชาชน", org: "แขวงทางหลวง", phone: "1586" },
    } }));
    try {
      await page.goto(base + "/");
      await page.locator(".doh-map-capsule-pin").first().press("Enter");
      const popup = page.locator(".doh-flood-leaflet-popup");
      const trigger = popup.getByRole("button", { name: "ขยายภาพสถานการณ์เต็มจอ" });
      const viewer = page.getByRole("dialog", { name: "ภาพถ่ายสถานการณ์ขนาดเต็ม" });
      const close = viewer.getByRole("button", { name: "ปิดภาพขนาดเต็ม" });
      const retry = viewer.getByRole("button", { name: "ลองโหลดภาพอีกครั้ง" });
      // The image has not loaded, so activate the accessible button rather than the image box.
      await trigger.press("Enter");
      await expect(viewer.getByRole("status")).toHaveText("กำลังโหลดภาพขนาดเต็ม…");
      await expect(close).toBeFocused();
      if (initialResult === "failure and retry") {
        release();
        await expect(viewer.getByRole("alert")).toHaveText("โหลดภาพไม่สำเร็จ");
        await page.keyboard.press("Tab");
        await expect(retry).toBeFocused();
        await page.keyboard.press("Tab");
        await expect(close).toBeFocused();
        await page.keyboard.press("Shift+Tab");
        await expect(retry).toBeFocused();
        recovering = true;
        await page.keyboard.press("Enter");
        await expect.poll(() => retryRequests).toBe(1);
      } else {
        await expect(viewer.getByRole("status")).toHaveText("ภาพใช้เวลาโหลดนานกว่าปกติ", { timeout: 10_000 });
        await expect(viewer.getByRole("alert")).toHaveCount(0);
        await page.keyboard.press("Tab");
        await expect(retry).toBeFocused();
        if (initialResult === "retry while waiting") {
          await page.keyboard.press("Enter");
          await expect(viewer.getByRole("status")).toHaveText("กำลังโหลดภาพขนาดเต็ม…");
          await expect(viewer).toBeVisible();
          await expect(close).toBeFocused();
        }
        release();
      }
      await expect.poll(() => viewer.getByRole("img").evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      await expect(retry).toHaveCount(0);
      await expect(close).toBeFocused();
      await close.click();
      await expect(viewer).toHaveCount(0);
      await expect(popup).toBeVisible();
      const returnTrigger = initialResult === "failure and retry"
        ? popup.getByRole("button", { name: "ลองเปิดภาพสถานการณ์อีกครั้ง" })
        : trigger;
      await expect(returnTrigger).toBeFocused();
    } finally {
      release();
    }
  });
}
