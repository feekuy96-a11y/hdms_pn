import { expect, test } from "@playwright/test";

const base = process.env.BASE_PATH || "";
const enabled = Boolean(process.env.NEXT_PUBLIC_HDMS_LONGDO_PLACES_KEY?.trim());
const weatherName = "สภาพอากาศย้อนหลัง";
const lookupName = "ค้นหาสถานที่ Longdo";
const cors = { "access-control-allow-origin": "*" };

for (const admin of [false, true]) {
  test(`${admin ? "admin" : "public"} shared weather and place tools are read-only and opt-in`, async ({ page, baseURL, isMobile }) => {
    const origin = new URL(baseURL!).origin;
    let archive = 0, places = 0, area = 0;
    const writes: string[] = [];
    await page.addInitScript(() => {
      const method = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
      navigator.geolocation.getCurrentPosition = (...args) => {
        document.documentElement.dataset.geoCalled = "true";
        method(...args);
      };
    });
    if (isMobile) await page.setViewportSize({ width: 360, height: 640 });
    await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.route("**/functions/v1/hdms-api", route => {
      const action = route.request().postDataJSON()?.action;
      if (typeof action === "string" && /create|save|upload|delete|upsert|update/i.test(action)) writes.push(action);
      return route.fulfill({ json: { floodRoutes: [], detourRoutes: [], highwayLayers: [], offices: [], mapStyles: null } });
    });
    await page.route("https://archive-api.open-meteo.com/v1/archive?**", route => {
      archive++;
      const date = new URL(route.request().url()).searchParams.get("end_date");
      return route.fulfill({ headers: cors, json: { daily_units: { precipitation_sum: "mm" }, daily: { time: [date], precipitation_sum: [12] } } });
    });
    await page.route("https://search.longdo.com/mapsearch/json/search?**", route => {
      places++;
      return route.fulfill({ headers: cors, json: { data: [{ id: "p", name: "สถานที่ทดสอบ", lon: 101.249, lat: 6.869 }] } });
    });
    await page.route("https://api.longdo.com/map/services/address?**", route => {
      area++;
      return route.fulfill({ headers: cors, json: { province: "จ.ปัตตานี", district: "อ.เมืองปัตตานี", subdistrict: "ต.สะบารัง" } });
    });

    await page.goto(`${base}/${admin ? "admin/" : ""}`);
    const mapPane = page.getByRole("button", { name: "แผนที่ GIS", exact: true });
    const formPane = page.getByRole("button", { name: "ฟอร์มข้อมูล", exact: true });
    if (isMobile && admin) await mapPane.tap();
    const map = page.locator("[data-hdms-map]");
    const weather = map.getByRole("button", { name: weatherName });
    const lookup = map.getByRole("button", { name: lookupName });
    await expect(weather).toBeVisible();
    await expect(map.getByRole("button", { name: "ตำแหน่งของฉัน", exact: true })).toBeVisible();
    await expect(page.locator("html")).not.toHaveAttribute("data-geo-called");
    expect([archive, places, area]).toEqual([0, 0, 0]);
    await weather.click();
    const forecast = page.getByRole("dialog", { name: weatherName });
    await expect(forecast.getByRole("table")).toHaveAccessibleName(/ปัตตานี/);
    await expect(forecast.getByRole("button", { name: "ใช้ตำแหน่งของฉัน" })).toBeVisible();
    await expect(page.locator("html")).not.toHaveAttribute("data-geo-called");
    await forecast.getByRole("button", { name: "ปิดสภาพอากาศย้อนหลัง" }).click();
    await expect(weather).toBeFocused();
    expect(archive).toBe(1);

    if (!enabled) {
      await expect(lookup).toHaveCount(0);
      expect(writes).toEqual([]);
      return;
    }

    await lookup.click();
    const dialog = page.getByRole("dialog", { name: "ค้นหาสถานที่และดูชื่อพื้นที่" });
    await dialog.getByRole("searchbox", { name: "ชื่อสถานที่" }).fill("สถานที่ทดสอบ");
    expect(places).toBe(0);
    await dialog.getByRole("button", { name: "ค้นหา", exact: true }).click();
    await dialog.getByRole("button", { name: /สถานที่ทดสอบ/ }).click();
    await expect(map.locator(".hdms-longdo-selected-point")).toHaveCount(1);
    await lookup.click();
    await dialog.getByRole("button", { name: "ใช้กึ่งกลางแผนที่" }).click();
    await expect(dialog.getByText(/ต\.สะบารัง.*จ\.ปัตตานี/)).toBeVisible();
    await dialog.getByRole("button", { name: "ปิดค้นหาสถานที่" }).click();
    expect([places, area]).toEqual([1, 1]);

    if (admin) {
      await lookup.click();
      await dialog.getByRole("button", { name: "เลือกจุดบนแผนที่" }).click();
      await expect(map.getByText("แตะพื้นที่ว่างบนแผนที่เพื่อดูชื่อพื้นที่")).toBeVisible();
      if (isMobile) await formPane.tap();
      const input = page.getByLabel("พิกัดจุด A", { exact: true });
      const before = await input.inputValue();
      await page.getByRole("button", { name: "เลือกจุด A", exact: true }).click();
      if (isMobile) await mapPane.tap();
      await expect(lookup).toHaveCount(0);
      await expect(weather).toHaveCount(0);
      const canvas = map.locator(".hdms-map-canvas");
      await expect(canvas).toHaveCSS("cursor", "crosshair");
      const box = (await canvas.boundingBox())!;
      await canvas.click({ position: { x: box.width * .42, y: box.height * .55 } });
      if (isMobile) await formPane.tap();
      await expect(input).not.toHaveValue(before);
      if (isMobile) await mapPane.tap();
      // The new draft endpoint remains draggable, so lookup stays out of the
      // way until the existing clear-draft action releases the edit surface.
      await expect(map.locator(".doh-draft-endpoint")).toHaveCount(1);
      await expect(lookup).toHaveCount(0);
      if (isMobile) await formPane.tap();
      await page.getByRole("button", { name: "ล้างข้อมูลทั้งหมด" }).click();
      const confirm = page.getByRole("dialog", { name: "ล้างข้อมูลทั้งหมด?" });
      if (await confirm.isVisible()) await confirm.getByRole("button", { name: "ตกลง" }).click();
      if (isMobile) await mapPane.tap();
      await expect(lookup).toBeVisible();
      await expect(weather).toBeVisible();
      expect(area).toBe(1);
    }
    expect(writes).toEqual([]);
  });
}
