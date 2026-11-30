import { expect, test } from "@playwright/test";

const base = process.env.BASE_PATH || "";
const updatedAt = "2026-11-28T12:00:00.000Z";
const picture = "data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=";
const badPicture = "https://photos.example.test/flood-missing.png";
const fixtures = [
  { road: "42", photo: "", expectedMap: true },
  { road: "43", photo: picture, expectedMap: false },
  { road: "418", photo: badPicture, expectedMap: true },
];

for (const portal of ["admin", "citizen"] as const) {
  test(`${portal} flood popup shows the reported photo or map position`, async ({ page, isMobile }) => {
    await page.route(badPicture, route => route.abort());
    await page.route(/https:\/\/(?:ms\.longdo\.com|(?:[a-z]+\.)?tile\.openstreetmap\.org)\//, route =>
      route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#e4e9df"/></svg>' }));
    await page.route("**/functions/v1/hdms-api", route => route.fulfill({
      json: {
        updatedAt, detourRoutes: [], timelineUpdates: [], mitigationProjects: [], highwayLayers: [], offices: [],
        mapStyles: null, systemSettings: { name: "ระบบทดสอบ", org: "แขวงทางหลวงปัตตานี" },
        floodRoutes: fixtures.map(({ road, photo }, i) => ({
          id: `F-${road}`, route_no: road, section_name: `ทดสอบจุด ${road}`, km_start: "1+000", km_end: "2+000",
          lat_start: 6.86 + i * 0.035, lon_start: 101.19, lat_end: 6.86 + i * 0.035, lon_end: 101.21,
          coordinates_json: [[101.19, 6.86 + i * 0.035], [101.21, 6.86 + i * 0.035]],
          affected_lanes: road === "42" ? "น้ำท่วมบริเวณทุกช่องจราจร" : "น้ำท่วมบริเวณไหล่ทางซ้ายทาง",
          water_level_cm: 28, traffic_status: "WARNING", latest_photo_url: photo, is_active: true, updated_at: updatedAt,
        })),
      },
    }));
    await page.goto(`${base}/${portal === "admin" ? "admin/" : ""}`);
    if (portal === "admin" && isMobile) await page.getByRole("button", { name: "แผนที่ GIS", exact: true }).click();
    const outer = page.locator("[data-hdms-map]");
    await expect(outer.locator('.leaflet-marker-icon[aria-label^="ทล.42"]').first()).toBeVisible();
    const before = await outer.locator(".leaflet-overlay-pane canvas").count();
    for (const { road, photo, expectedMap } of fixtures) {
      const marker = outer.locator(`.leaflet-marker-icon[aria-label^="ทล.${road}"]`).first();
      await expect(marker).toBeVisible();
      await marker.dispatchEvent("click");
      const popup = outer.locator(".doh-flood-popup-card");
      await expect(popup).toBeVisible();
      await expect(popup.getByText(road === "42" ? "น้ำท่วมทุกช่องจราจร" : "น้ำท่วมบริเวณไหล่ทางซ้ายทาง", { exact: true })).toBeVisible();
      const location = popup.getByRole("group", { name: "ตำแหน่งเหตุการณ์บนแผนที่" });
      if (expectedMap) {
        await expect(location).toHaveAttribute("data-flood-position-preview", "map");
        await expect(location.locator(".leaflet-tile-loaded").filter({ visible: true }).first()).toBeVisible();
        await expect(location.locator(".doh-position-minimap-pin")).toBeVisible();
        await expect(location.locator(".leaflet-overlay-pane path")).toHaveCount(2);
        if (photo) await expect(popup.getByRole("button", { name: "ลองเปิดภาพสถานการณ์อีกครั้ง" })).toBeVisible();
      } else {
        await expect(popup.getByRole("img", { name: /ภาพสถานการณ์น้ำท่วม/ })).toBeVisible();
        await expect(location).toHaveCount(0);
        await expect(popup.locator("[data-flood-position-map].leaflet-container")).toHaveCount(0);
      }
      await outer.getByRole("button", { name: "Close popup" }).press("Enter");
      await expect(popup).toHaveCount(0);
      await expect(outer.locator("[data-flood-position-map]")).toHaveCount(0);
      await expect(outer.locator(".leaflet-overlay-pane canvas")).toHaveCount(before);
    }
  });
}
