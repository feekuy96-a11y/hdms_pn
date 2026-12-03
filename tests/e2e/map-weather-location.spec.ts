import { mockHdmsRead } from "./hdms-read-fixture";
import { expect, test, type Page } from "@playwright/test";

const root = `${process.env.BASE_PATH || ""}/`;
const endpoint = "https://archive-api.open-meteo.com/v1/archive?**";
const title = "สภาพอากาศย้อนหลัง";
const allowCors = { "access-control-allow-origin": "*" };
const coordFrom = (url: URL) => [url.searchParams.get("latitude"), url.searchParams.get("longitude")];

async function mockArchive(page: Page) {
  const urls: URL[] = [];
  await page.route(endpoint, route => {
    const url = new URL(route.request().url());
    urls.push(url);
    return route.fulfill({ headers: allowCors, json: {
      daily_units: { precipitation_sum: "mm" },
      daily: { time: [url.searchParams.get("end_date")], precipitation_sum: [
        url.searchParams.get("latitude") === "6.87" ? 5 : 17,
      ] },
    } });
  });
  return urls;
}

async function openWeather(page: Page) {
  await page.getByRole("button", { name: title, exact: true }).click();
  return page.getByRole("dialog", { name: title });
}

test.beforeEach(async ({ page }) => { await mockHdmsRead(page); });

test("location is opt-in, coordinates are rounded and session cache is isolated from Pattani", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["geolocation"], { origin: new URL(baseURL!).origin });
  await context.setGeolocation({ latitude: 7.123789, longitude: 101.987123 });
  // Count only browser GPS calls, including calls made despite previous browser permission.
  await page.addInitScript(() => {
    const geo = navigator.geolocation;
    const original = geo.getCurrentPosition.bind(geo);
    geo.getCurrentPosition = (...args) => {
      document.documentElement.dataset.geoCalls = String(Number(document.documentElement.dataset.geoCalls || 0) + 1);
      original(...args);
    };
  });
  const urls = await mockArchive(page);
  await page.goto(root);
  await expect(page.locator("html")).not.toHaveAttribute("data-geo-calls");
  const dialog = await openWeather(page);
  const gps = dialog.getByRole("button", { name: "ใช้ตำแหน่งของฉัน" });
  await expect(dialog.getByRole("table")).toHaveAccessibleName(/ปัตตานี/);
  await expect(page.locator("html")).not.toHaveAttribute("data-geo-calls");
  await expect(gps).toHaveAccessibleDescription(/ทศนิยม 2 ตำแหน่ง.*Open-Meteo/);
  await gps.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("html")).toHaveAttribute("data-geo-calls", "1");
  await expect(dialog.getByRole("table")).toHaveAccessibleName(/ใกล้ตำแหน่งของคุณ/);
  await expect(dialog.getByRole("row").nth(1)).toContainText("17");
  expect(urls.map(coordFrom)).toEqual([["6.87", "101.25"], ["7.12", "101.99"]]);
  const fallback = dialog.getByRole("button", { name: "กลับไปดูปัตตานี" });
  await expect(fallback).toBeFocused();
  await fallback.click();
  await expect(dialog.getByRole("table")).toHaveAccessibleName(/ปัตตานี/);
  await expect(dialog.getByRole("row").nth(1)).toContainText("5");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await openWeather(page);
  await expect(dialog.getByRole("table")).toHaveAccessibleName(/ปัตตานี/);
  await expect(page.locator("html")).toHaveAttribute("data-geo-calls", "1");
  await gps.click();
  await expect(dialog.getByRole("table")).toHaveAccessibleName(/ใกล้ตำแหน่งของคุณ/);
  expect(urls).toHaveLength(2);
});

for (const scenario of ["denied", "blocked", "unavailable", "timed out"] as const) {
  test(`weather uses labeled Pattani fallback when location is ${scenario}`, async ({ page }) => {
    if (scenario === "timed out") await page.clock.install();
    await page.addInitScript(mode => {
      if (mode === "unavailable") {
        Object.defineProperty(navigator, "geolocation", { value: undefined });
      } else {
        Object.defineProperty(navigator, "geolocation", { value: {
          getCurrentPosition: (_success: PositionCallback, error: PositionErrorCallback) => {
            if (mode === "blocked") throw new DOMException("Blocked", "SecurityError");
            if (mode === "denied") error({ code: 1 } as GeolocationPositionError);
          },
        } });
      }
    }, scenario);
    const urls = await mockArchive(page);
    await page.goto(root);
    const dialog = await openWeather(page);
    await expect(dialog.getByRole("table")).toHaveAccessibleName(/ปัตตานี/);
    await dialog.getByRole("button", { name: "ใช้ตำแหน่งของฉัน" }).click();
    if (scenario === "timed out") await page.clock.fastForward(8_001);
    await expect(dialog.getByText("ใช้ตำแหน่งไม่ได้ จึงแสดงข้อมูลปัตตานี")).toBeVisible();
    expect(urls.map(coordFrom)).toEqual([["6.87", "101.25"]]);
  });
}

test("discard stale GPS callbacks after closing and reopening the dialog", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "geolocation", { value: {
      getCurrentPosition: (success: PositionCallback) => {
        document.addEventListener("test:release-location", () => {
          success({ coords: { latitude: 7.123789, longitude: 101.987123 } } as GeolocationPosition);
          document.documentElement.dataset.staleGeo = "released";
        }, { once: true });
      },
    } });
  });
  const urls = await mockArchive(page);
  await page.goto(root);
  const dialog = await openWeather(page);
  await expect(dialog.getByRole("table")).toHaveAccessibleName(/ปัตตานี/);
  await dialog.getByRole("button", { name: "ใช้ตำแหน่งของฉัน" }).click();
  await expect(dialog.getByText(/กำลังขอตำแหน่ง/)).toBeVisible();
  await dialog.getByRole("button", { name: "ปิดสภาพอากาศย้อนหลัง" }).click();
  await expect(dialog).toBeHidden();
  await openWeather(page);
  await page.evaluate(() => document.dispatchEvent(new Event("test:release-location")));
  await expect(page.locator("html")).toHaveAttribute("data-stale-geo", "released");
  await expect(dialog.getByRole("table")).toHaveAccessibleName(/ปัตตานี/);
  expect(urls.map(coordFrom)).toEqual([["6.87", "101.25"]]);
  await expect(dialog.getByRole("button", { name: "ใช้ตำแหน่งของฉัน" })).toBeEnabled();
});

test("closing cancels a slow coordinate request and reopening does not reuse the selected location", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "geolocation", { value: {
      getCurrentPosition: (success: PositionCallback) =>
        success({ coords: { latitude: 7.123789, longitude: 101.987123 } } as GeolocationPosition),
    } });
  });
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  const urls: URL[] = [];
  await page.route(endpoint, async route => {
    const url = new URL(route.request().url());
    urls.push(url);
    const isPattani = coordFrom(url)[0] === "6.87";
    if (!isPattani) await delayed;
    await route.fulfill({ headers: allowCors, json: {
      daily_units: { precipitation_sum: "mm" },
      daily: { time: [url.searchParams.get("end_date")], precipitation_sum: [isPattani ? 5 : 17] },
    } }).catch(() => {});
  });
  try {
    await page.goto(root);
    const dialog = await openWeather(page);
    await expect(dialog.getByRole("table")).toHaveAccessibleName(/ปัตตานี/);
    await dialog.getByRole("button", { name: "ใช้ตำแหน่งของฉัน" }).click();
    await expect.poll(() => urls.map(coordFrom)).toEqual([["6.87", "101.25"], ["7.12", "101.99"]]);
    await expect(dialog.getByRole("status")).toContainText("กำลังโหลดข้อมูลย้อนหลัง");
    const canceled = page.waitForEvent("requestfailed", { predicate: req => req.url().includes("latitude=7.12") });
    await dialog.getByRole("button", { name: "ปิดสภาพอากาศย้อนหลัง" }).click();
    await canceled;
    await openWeather(page);
    await expect(dialog.getByRole("table")).toHaveAccessibleName(/ปัตตานี/);
    await expect(dialog.getByRole("row").nth(1)).toContainText("5");
    expect(urls).toHaveLength(2);
  } finally {
    release();
  }
});

test("a weather provider timeout preserves explicit retry and applies a cooldown", async ({ page }) => {
  await page.clock.install();
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  let calls = 0;
  await page.route(endpoint, async route => {
    calls++;
    const end = new URL(route.request().url()).searchParams.get("end_date");
    if (calls === 1) await pending;
    await route.fulfill({ headers: allowCors, json: {
      daily_units: { precipitation_sum: "mm" },
      daily: { time: [end], precipitation_sum: [17] },
    } }).catch(() => {});
  });
  try {
    await page.goto(root);
    const dialog = await openWeather(page);
    await expect.poll(() => calls).toBe(1);
    await page.clock.fastForward(22_001);
    await expect(dialog.getByRole("status")).toContainText("โหลดข้อมูลย้อนหลังไม่ได้");
    const retry = dialog.getByRole("button", { name: "ลองใหม่", exact: true });
    await retry.click();
    expect(calls).toBe(1);
    await page.clock.fastForward(30_001);
    await retry.click();
    await expect.poll(() => calls).toBe(2);
    await expect(dialog.getByRole("row").nth(1)).toContainText("17");
  } finally {
    release();
  }
});
