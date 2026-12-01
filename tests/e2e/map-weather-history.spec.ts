import { expect, test } from "@playwright/test";

const root = `${process.env.BASE_PATH || ""}/`;
const endpoint = "https://archive-api.open-meteo.com/v1/archive?**";
const title = "สภาพอากาศย้อนหลัง";
const cors = { "access-control-allow-origin": "*" };

test("weather history is lazy, stays clear of smaller map controls, and shows Thai finished dates", async ({ page, isMobile }) => {
  // UTC Dec 1, but Dec 2 in Thailand. Yesterday must be Dec 1 and today must never be sent.
  await page.clock.setFixedTime(new Date("2026-12-01T18:15:00Z"));
  const requests: URL[] = [];
  await page.route(endpoint, route => {
    requests.push(new URL(route.request().url()));
    return route.fulfill({ headers: cors, json: {
      daily_units: { precipitation_sum: "mm", temperature_2m_min: "°C", temperature_2m_max: "°C" },
      daily: { time: ["2026-12-01", "2026-11-30", "2026-12-02"], precipitation_sum: [0, 5.3, 10],
        temperature_2m_min: [24.3, 28, 10], temperature_2m_max: [29.5, 25, 20] },
    } });
  });
  await page.goto(root);
  const button = page.getByRole("button", { name: title, exact: true });
  const controls = page.getByRole("group", { name: "เครื่องมือแผนที่" });
  const map = page.locator("[data-hdms-map]").filter({ visible: true });
  await expect(button).toHaveText("สภาพอากาศ");
  await expect(button.locator("svg")).toHaveCount(1);
  await expect(controls).toBeVisible();
  for (const [width, height] of isMobile ? [[320, 568], [390, 568], [568, 320]] : [[1440, 900], [568, 320]]) {
    await page.setViewportSize({ width, height });
    const [b, m, c] = await Promise.all([button.boundingBox(), map.boundingBox(), controls.boundingBox()]);
    if (!b || !m || !c) throw new Error("Expected visible history button and map controls");
    expect(b.height).toBeGreaterThanOrEqual(44);
    expect(b.width).toBeLessThan(135);
    const distanceFromRight = m.x + m.width - b.x - b.width;
    if (height === 320) {
      expect(distanceFromRight).toBeGreaterThanOrEqual(60);
      expect(b.x + b.width).toBeLessThanOrEqual(c.x);
    } else {
      expect(distanceFromRight).toBeLessThanOrEqual(12);
      expect(b.y).toBeGreaterThan(m.y + m.height * .65);
      expect(b.y).toBeGreaterThanOrEqual(c.y + c.height);
    }
    if (isMobile || width === 568) {
      const nav = await page.getByRole("navigation", { name: "เมนูประชาชน" }).boundingBox();
      if (!nav) throw new Error("Expected visible mobile navigation");
      expect(b.y + b.height).toBeLessThanOrEqual(nav.y);
    }
  }
  expect(requests).toHaveLength(0);
  await button.click();
  const dialog = page.getByRole("dialog", { name: title });
  await expect(dialog.getByRole("table")).toBeVisible();
  await expect(dialog.getByText(/ไม่ใช่ค่าจากสถานีหรือประกาศเตือนภัย/)).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Open-Meteo" })).toBeVisible();
  await expect(dialog.getByRole("row")).toHaveCount(8);
  await expect(dialog.locator('time[datetime="2026-12-02"]')).toHaveCount(0);
  await expect(dialog.getByRole("row").nth(1)).toContainText("0");
  await expect(dialog.getByRole("row").nth(2)).toContainText("— / —");
  await expect(dialog.getByText("ไม่มีข้อมูล", { exact: true })).toHaveCount(5);
  expect(requests).toHaveLength(1);
  expect(Object.fromEntries(requests[0].searchParams)).toEqual({
    latitude: "6.87", longitude: "101.25", start_date: "2026-11-25", end_date: "2026-12-01",
    daily: "precipitation_sum,temperature_2m_min,temperature_2m_max", timezone: "Asia/Bangkok", models: "ecmwf_ifs",
  });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(button).toBeFocused();
  await button.click();
  await expect(dialog.getByRole("table")).toBeVisible();
  expect(requests).toHaveLength(1);
  await dialog.getByRole("button", { name: "ปิดสภาพอากาศย้อนหลัง" }).click();
  await controls.getByRole("button", { name: "เลเยอร์", exact: true }).click();
  await expect(button).toHaveCount(0);
});

for (const kind of ["empty", "network error"] as const) {
  test(`weather history reports ${kind} rather than showing zero rain`, async ({ page }) => {
    await page.route(endpoint, route => route.fulfill(kind === "empty"
      ? { headers: cors, json: { daily_units: {}, daily: {} } }
      : { headers: cors, status: 503, json: { error: true } }));
    await page.goto(root);
    await page.getByRole("button", { name: title, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: title });
    await expect(dialog.getByRole("status")).toContainText(kind === "empty" ? "ยังไม่มีข้อมูลย้อนหลัง" : "โหลดข้อมูลย้อนหลังไม่ได้");
    await expect(dialog.getByRole("table")).toHaveCount(0);
  });
}

test("weather history keeps showing progress through a slow first provider response", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-01T18:15:00Z") });
  let requests = 0;
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  await page.route(endpoint, async route => {
    requests += 1;
    await delayed;
    await route.fulfill({ headers: cors, json: {
      daily_units: { precipitation_sum: "mm" },
      daily: { time: ["2026-12-01"], precipitation_sum: [7.5] },
    } }).catch(() => {});
  });
  await page.goto(root);
  await page.getByRole("button", { name: title, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: title });
  try {
    await expect.poll(() => requests).toBe(1);
    await expect(dialog.getByRole("status")).toHaveText("กำลังโหลดข้อมูลย้อนหลัง…");
    // The real endpoint took about 18 seconds on a cold test connection.
    await page.clock.fastForward(18_000);
    await expect(dialog.getByRole("status")).toHaveText("กำลังโหลดข้อมูลย้อนหลัง…");
  } finally {
    release();
  }
  await expect(dialog.getByRole("table")).toBeVisible();
  await expect(dialog.getByRole("row").nth(1)).toContainText("7.5");
  expect(requests).toBe(1);
});

test("weather history stays readable without horizontal scrolling and keeps close reachable across themes", async ({ page, isMobile }) => {
  await page.clock.setFixedTime(new Date("2026-12-01T18:15:00Z"));
  await page.route(endpoint, route => route.fulfill({ headers: cors, json: {
    daily_units: { precipitation_sum: "mm", temperature_2m_min: "°C", temperature_2m_max: "°C" },
    daily: { time: ["2026-12-01", "2026-11-30"], precipitation_sum: [129.9, 0],
      temperature_2m_min: [23.1, 24], temperature_2m_max: [33.9, 31.2] },
  } }));
  await page.goto(root);
  const trigger = page.getByRole("button", { name: title, exact: true });
  const dialog = page.getByRole("dialog", { name: title });
  const close = dialog.getByRole("button", { name: "ปิดสภาพอากาศย้อนหลัง" });
  const shell = page.locator(".citizen-ui");
  const widths = isMobile ? [[320, 568], [390, 844], [568, 320]] : [[1440, 900], [1024, 650]];
  for (const theme of ["light", "dark"]) {
    if (theme === "dark") await page.getByRole("button", { name: "เปิดธีมมืด" }).click();
    await expect(shell).toHaveAttribute("data-citizen-theme", theme);
    for (const [width, height] of widths) {
      await page.setViewportSize({ width, height });
      await trigger.click();
      await expect(close).toBeFocused();
      const table = dialog.getByRole("table");
      await expect(table.getByRole("columnheader", { name: /หยาดน้ำฟ้ารวม.*มม/ })).toBeVisible();
      await expect(table.getByRole("columnheader", { name: /ต่ำสุด.*สูงสุด.*°C/ })).toBeVisible();
      await expect(table.getByRole("row").nth(1)).toContainText("129.9");
      await expect(dialog).toHaveAccessibleDescription(/แบบจำลอง ECMWF IFS/);
      await page.keyboard.press("Tab");
      const location = dialog.getByRole("button", { name: "ใช้ตำแหน่งของฉัน" });
      await expect(location).toBeFocused();
      await expect(location).toBeInViewport({ ratio: 1 });
      await expect(location).toHaveAccessibleDescription(/Open-Meteo/);
      expect(await location.evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
      const fits = await dialog.evaluate(el => {
        const area = el.getBoundingClientRect();
        const border = el.querySelector("table")?.getBoundingClientRect();
        return !!border && el.scrollWidth <= el.clientWidth + 1
          && area.x >= 0 && area.right <= innerWidth && area.bottom <= innerHeight
          && border.x >= area.x && border.right <= area.right;
      });
      expect(fits, `${theme} ${width}×${height}`).toBe(true);
      await dialog.getByRole("link", { name: "CC BY 4.0" }).scrollIntoViewIfNeeded();
      await expect(close).toBeInViewport({ ratio: 1 });
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
    }
  }
});
