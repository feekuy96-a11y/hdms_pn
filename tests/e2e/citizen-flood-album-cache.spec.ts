import { expect, test } from "@playwright/test";

test("flood details retain the active inline album without accumulating old images", async ({ page, isMobile, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const hosted = "https://fixture.invalid/flood-photo.svg";
  const image = (color: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="16"><rect width="32" height="16" fill="${color}"/></svg>`;
  const inline = (color: string) => "data:image/svg+xml," + encodeURIComponent(image(color));
  const urls: Record<string, string> = { A: inline("red"), B: inline("blue"), C: hosted, D: inline("green") };
  const checkedAt = "2026-12-06T13:00:00.000Z";
  const floodRoutes = Object.keys(urls).map((id, i) => ({
    id, route_no: String(4301 + i), section_name: `หนองจิก จุดน้ำท่วมแยก ${id}`,
    subdistrict: "ปุโละปุโย", district: "หนองจิก", province: "ปัตตานี",
    km_start: "97+127", km_end: "97+252", lat_start: 6.881, lon_start: 101.186, lat_end: 6.892, lon_end: 101.205,
    coordinates_json: [[101.186, 6.881], [101.205, 6.892]], water_level_cm: 30, traffic_status: "CLOSED",
    direction_meta: {}, is_active: true, updated_at: checkedAt,
  }));
  const reads: Record<string, number> = {};
  const first = Promise.withResolvers<void>();
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (/\/functions\/v1\/hdms-api\/?$/.test(url.pathname)) return route.fulfill({ json: {
      updatedAt: checkedAt, floodRoutes, detourRoutes: [], highwayLayers: [], timelineUpdates: [],
      mitigationProjects: [], offices: [], mapStyles: null,
      systemSettings: { name: "แผนที่ประชาชน", org: "แขวงทางหลวง", phone: "1586" },
    } });
    if (/\/rest\/v1\/doh_flood_routes\/?$/.test(url.pathname)) {
      const id = url.searchParams.get("id")?.slice(3) ?? "";
      if (!(id in urls)) return route.abort();
      reads[id] = (reads[id] ?? 0) + 1;
      if (id === "A" && reads[id] === 1) await first.promise;
      if (id === "D" && reads[id] === 1) return route.fulfill({ status: 500, json: {} });
      return route.fulfill({ json: { direction_meta: { photos: [{ dataUrl: urls[id] }] } } });
    }
    if (url.href === hosted || url.hostname.endsWith("tile.openstreetmap.org") || url.hostname === "ms.longdo.com") {
      return route.fulfill({ contentType: "image/svg+xml", body: image("gray") });
    }
    if (url.origin === origin) return route.continue();
    return route.abort();
  });

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto((process.env.BASE_PATH || "") + "/");
  if (isMobile) await page.getByRole("navigation", { name: "เมนูประชาชน" }).getByRole("button", { name: "เหตุการณ์น้ำท่วม", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: /รายละเอียดจุดน้ำท่วม/ });
  const open = (id: string) => page.locator(".citizen-card").filter({ hasText: `หนองจิก จุดน้ำท่วมแยก ${id}` })
    .getByRole("button", { name: "ดูรายละเอียด", exact: true }).click();
  const close = () => dialog.getByRole("button", { name: "ปิดรายละเอียด", exact: true }).click();
  const show = async (id: string) => {
    const photo = dialog.locator(".citizen-incident-photo img");
    await expect(photo).toHaveAttribute("src", urls[id]);
    await expect.poll(() => photo.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  };

  try {
    await open("A");
    await expect.poll(() => reads.A).toBe(1);
    await close();
    await open("A");
    await expect(dialog.getByText("กำลังโหลดภาพแนบ")).toBeVisible();
    await close();
    await open("B");
    await show("B");
    const late = page.waitForResponse((response) => response.url().includes("id=eq.A"));
    first.resolve();
    await (await late).finished();
    await show("B");
    await close();
    await open("B");
    await show("B");
    expect(reads.B).toBe(1);
    await close();
    await open("A");
    await show("A");
    expect(reads.A).toBe(2);
    await close();
    await open("C");
    await show("C");
    await close();
    await open("B");
    await show("B");
    expect(reads.B).toBe(2);
    await close();
    await open("C");
    await show("C");
    expect(reads.C).toBe(1);
    await close();
    await open("D");
    await expect(dialog.getByText("โหลดภาพแนบไม่สำเร็จ")).toBeVisible();
    await close();
    await open("D");
    await show("D");
    expect(reads.D).toBe(2);
  } finally {
    first.resolve();
  }
});
