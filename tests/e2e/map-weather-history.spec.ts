import { mockHdmsRead } from "./hdms-read-fixture";
import { expect, test } from "@playwright/test";

const root = `${process.env.BASE_PATH || ""}/`;
const endpoint = "https://archive-api.open-meteo.com/v1/archive?**";
const title = "สภาพอากาศย้อนหลัง";
const cors = { "access-control-allow-origin": "*" };

test.beforeEach(async ({ page }) => { await mockHdmsRead(page); });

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

const backupEndpoint = "https://api.open-meteo.com/v1/forecast?**";
const backupName = "ดูข้อมูลย้อนหลังสำรอง";
const backupFixture = {
  daily_units: { precipitation_sum: "mm", temperature_2m_min: "°C", temperature_2m_max: "°C" },
  daily: {
    time: ["2026-11-25", "2026-12-01", "2026-12-02"],
    precipitation_sum: [11.3, 19.1, 88.8],
    temperature_2m_min: [23.5, 24.1, 22],
    temperature_2m_max: [31.2, 31.5, 35],
  },
};

test("archive 500 offers an explicit same-location backup with exact dates and its own source", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-01T18:15:00Z"));
  let archives = 0;
  const backups: URL[] = [];
  await page.route(endpoint, route => { archives++; return route.fulfill({ headers: cors, status: 500, json: { error: true } }); });
  await page.route(backupEndpoint, route => {
    backups.push(new URL(route.request().url()));
    return route.fulfill({ headers: cors, json: backupFixture });
  });
  await page.goto(root);
  const trigger = page.getByRole("button", { name: title, exact: true });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: title });
  const backup = dialog.getByRole("button", { name: backupName, exact: true });
  await expect(backup).toBeVisible();
  expect(archives).toBe(1);
  expect(backups).toHaveLength(0);
  await backup.click();
  await expect(dialog).toHaveAccessibleDescription(/ค่าพยากรณ์ที่เก็บย้อนหลัง/);
  await expect(dialog.getByRole("row")).toHaveCount(8);
  await expect(dialog.getByRole("row").nth(1)).toContainText("19.1");
  await expect(dialog.getByRole("row").last()).toContainText("11.3");
  await expect(dialog.locator('time[datetime="2026-12-02"]')).toHaveCount(0);
  await expect(dialog.getByText("ไม่มีข้อมูล", { exact: true })).toHaveCount(5);
  await expect(dialog.getByRole("link", { name: "Open-Meteo" })).toHaveAttribute("href", "https://open-meteo.com/en/docs");
  expect(Object.fromEntries(backups[0].searchParams)).toEqual({
    latitude: "6.87", longitude: "101.25", start_date: "2026-11-25", end_date: "2026-12-01",
    daily: "precipitation_sum,temperature_2m_min,temperature_2m_max", timezone: "Asia/Bangkok",
  });
  expect(backups).toHaveLength(1);
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(backup).toBeVisible();
  await expect(dialog.getByRole("table")).toHaveCount(0);
  expect(backups).toHaveLength(1);
});

test("archive 429 cannot direct requests to the backup endpoint", async ({ page }) => {
  let backups = 0;
  await page.route(endpoint, route => route.fulfill({ headers: cors, status: 429, json: { error: true } }));
  await page.route(backupEndpoint, route => { backups++; return route.abort(); });
  await page.goto(root);
  await page.getByRole("button", { name: title, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: title });
  await expect(dialog.getByRole("status")).toContainText("โหลดข้อมูลย้อนหลังไม่ได้");
  await expect(dialog.getByRole("button", { name: backupName })).toHaveCount(0);
  expect(backups).toBe(0);
});

test("archive timeout does not auto-fetch backup and closing cancels its pending result", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-01T18:15:00Z") });
  let archives = 0;
  let backups = 0;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(endpoint, async route => {
    archives++;
    await gate;
    await route.fulfill({ headers: cors, json: backupFixture }).catch(() => {});
  });
  await page.route(backupEndpoint, async route => {
    backups++;
    await gate;
    await route.fulfill({ headers: cors, json: backupFixture }).catch(() => {});
  });
  await page.goto(root);
  const trigger = page.getByRole("button", { name: title, exact: true });
  const dialog = page.getByRole("dialog", { name: title });
  try {
    await trigger.click();
    await expect.poll(() => archives).toBe(1);
    await page.clock.fastForward(23_000);
    const backup = dialog.getByRole("button", { name: backupName, exact: true });
    await expect(backup).toBeVisible();
    expect(backups).toBe(0);
    await backup.click();
    await expect.poll(() => backups).toBe(1);
    await expect(dialog.getByRole("status")).toContainText("กำลังโหลดข้อมูลย้อนหลัง");
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
  } finally {
    release();
  }
  await trigger.click();
  await expect(dialog.getByRole("button", { name: backupName, exact: true })).toBeVisible();
  await expect(dialog.getByRole("table")).toHaveCount(0);
  expect(backups).toBe(1);
});

test("archive body timeout after 200 headers offers only the manual backup", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-01T18:15:00Z") });
  await page.addInitScript(() => {
    const realFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      if (typeof input !== "string" || !input.startsWith("https://archive-api.open-meteo.com/v1/archive?")) {
        return realFetch(input, init);
      }
      const body = new ReadableStream<Uint8Array>({
        start(stream) {
          stream.enqueue(new TextEncoder().encode('{"daily":'));
          init?.signal?.addEventListener("abort", () => stream.error(init.signal?.reason), { once: true });
          document.documentElement.dataset.weatherTestHeadersReceived = "yes";
        },
      });
      return Promise.resolve(new Response(body, { status: 200, headers: { "Content-Type": "application/json" } }));
    };
  });
  let backups = 0;
  await page.route(backupEndpoint, async route => {
    backups++;
    await route.fulfill({ headers: cors, json: backupFixture });
  });
  await page.goto(root);
  await page.getByRole("button", { name: title, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: title });
  const backup = dialog.getByRole("button", { name: backupName, exact: true });
  await expect(page.locator("html")).toHaveAttribute("data-weather-test-headers-received", "yes");
  await expect(dialog.getByRole("status")).toContainText("กำลังโหลดข้อมูลย้อนหลัง");
  await page.clock.fastForward(23_000);
  await expect(backup).toBeVisible();
  expect(backups).toBe(0);
  await expect(dialog.getByRole("table")).toHaveCount(0);
  await backup.click();
  await expect(dialog.getByRole("table")).toBeVisible();
  await expect(dialog.getByText(/ข้อมูลสำรองจากค่าพยากรณ์ที่เก็บย้อนหลัง/)).toBeVisible();
  expect(backups).toBe(1);
});

test("backup reuses only the rounded coordinates after explicit location permission", async ({ page, context }) => {
  await page.clock.setFixedTime(new Date("2026-12-01T18:15:00Z"));
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 6.89657, longitude: 101.21134 });
  const archiveCoords: string[][] = [];
  const backupCoords: string[][] = [];
  function coords(url: string) {
    const p = new URL(url).searchParams;
    return [p.get("latitude") ?? "", p.get("longitude") ?? ""];
  }
  await page.route(endpoint, route => {
    archiveCoords.push(coords(route.request().url()));
    return route.fulfill({ headers: cors, status: archiveCoords.length === 1 ? 200 : 503, json: backupFixture });
  });
  await page.route(backupEndpoint, route => {
    backupCoords.push(coords(route.request().url()));
    return route.fulfill({ headers: cors, json: backupFixture });
  });
  await page.goto(root);
  await page.getByRole("button", { name: title, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: title });
  await expect(dialog.getByRole("table")).toBeVisible();
  expect(archiveCoords).toEqual([["6.87", "101.25"]]);
  expect(backupCoords).toEqual([]);
  await dialog.getByRole("button", { name: "ใช้ตำแหน่งของฉัน", exact: true }).click();
  await expect(dialog.getByText("ใกล้ตำแหน่งของคุณ", { exact: true })).toBeVisible();
  const backup = dialog.getByRole("button", { name: backupName, exact: true });
  await expect(backup).toBeVisible();
  expect(archiveCoords).toEqual([["6.87", "101.25"], ["6.9", "101.21"]]);
  expect(backupCoords).toEqual([]);
  await backup.click();
  await expect(dialog.getByRole("table")).toBeVisible();
  await expect(dialog).toHaveAccessibleDescription(/ค่าพยากรณ์ที่เก็บย้อนหลัง/);
  expect(backupCoords).toEqual([["6.9", "101.21"]]);
});
