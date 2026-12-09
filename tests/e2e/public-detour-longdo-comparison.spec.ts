import { expect, test } from "@playwright/test";
import type { DetourRoute } from "../../db/default-data";
import { compareDetourLongdoGeometry, createDetourComparisonLimiter, isConfiguredDetourComparisonKey, readSavedDetourReviewLine, requestDetourLongdoReview } from "../../lib/detour-longdo-review";

const a: [number, number] = [101.237, 6.86];
const b: [number, number] = [101.279, 6.86];
const reverse: [number, number][] = [b, [101.258, 6.825], a];
const detour: DetourRoute = {
  id: "fixture", flood_id_ref: null, route_name: "ทางเลี่ยงตรวจเทียบจำลอง", description: "=== ทิศทางขาไป: จุด A → จุด B ===\n1. ขับตามแนวเส้นทางที่ประกาศ\n=== ทิศทางขากลับ: จุด B → จุด A ===\n1. ขับตามแนวเส้นทางที่ประกาศ", updated_at: "",
  lat_start: a[1], lon_start: a[0], lat_end: b[1], lon_end: b[0],
  coordinates_json: JSON.stringify([a, b]), reverse_coordinates_json: reverse,
  direction_mode: "TWO_WAY", is_active: true,
};
const keys = "mock-public-longdo";
const inside: [number, number] = [101.250, 6.86];
const off: [number, number] = [101.26, 6.88];
const result = [{ type: "FeatureCollection", features: [
  { type: "Feature", properties: { turn: 5 }, geometry: { type: "LineString", coordinates: [a, inside] } },
  { type: "Feature", properties: { turn: 4, name: "จุดกลับรถใต้สะพาน" }, geometry: { type: "LineString", coordinates: [inside, off] } },
  { type: "Feature", properties: { turn: 0, name: "จุดกลับรถใต้สะพาน" }, geometry: { type: "LineString", coordinates: [off, b] } },
] }];

test("configuration and in-page request limits fail closed", () => {
  expect(isConfiguredDetourComparisonKey(undefined)).toBe(false);
  expect(isConfiguredDetourComparisonKey("invalid key with spaces")).toBe(false);
  expect(isConfiguredDetourComparisonKey(keys)).toBe(true);
  const begin = createDetourComparisonLimiter();
  expect(begin(1000)).toBeNull();
  expect(begin(1001)).toBe("cooldown");
  for (const time of [6000, 11000, 16000, 21000, 26000]) expect(begin(time)).toBeNull();
  expect(begin(32000)).toBe("limit");
});

test("use only active allowed recorded geometry without synthesizing B→A", () => {
  expect(readSavedDetourReviewLine(detour, "FORWARD")).toEqual([a, b]);
  expect(readSavedDetourReviewLine(detour, "REVERSE")).toEqual(reverse);
  expect(readSavedDetourReviewLine({ ...detour, reverse_coordinates_json: undefined }, "REVERSE")).toBeNull();
  expect(readSavedDetourReviewLine({ ...detour, is_active: false }, "FORWARD")).toBeNull();
  expect(readSavedDetourReviewLine({ ...detour, direction_mode: "FORWARD_ONLY" }, "REVERSE")).toBeNull();
  expect(readSavedDetourReviewLine({ ...detour, direction_mode: undefined }, "FORWARD")).toBeNull();
  expect(readSavedDetourReviewLine({ ...detour, coordinates_json: JSON.stringify([a, [999, 0], b]) }, "FORWARD")).toBeNull();
});

test("preserve candidate positions and raw codes without treating names as maneuver truth", () => {
  const review = compareDetourLongdoGeometry([a, b], result);
  expect(review.providerOffsetMeters).toBeGreaterThan(2000);
  expect(review.savedOffsetMeters).toBe(0);
  expect(review.steps.map(({ segment, turn, point }) => [segment, turn, point])).toEqual([
    [1, 5, a], [2, 4, inside], [3, 0, off],
  ]);
  expect(review.candidates.map(({ segment, turn, point }) => [segment, turn, point])).toEqual([
    [2, 4, inside], [3, 0, off],
  ]);
  expect(() => compareDetourLongdoGeometry([a, b], { error: "quota" })).toThrow();
});

test("request is GET, sends only reversed-direction endpoints plus provider parameters", async () => {
  const signal = new AbortController().signal;
  await requestDetourLongdoReview(reverse, keys, signal, async (input, init) => {
    const url = new URL(String(input));
    expect(url.origin + url.pathname).toBe("https://api.longdo.com/RouteService/geojson/route");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ flon: String(b[0]), flat: String(b[1]), tlon: String(a[0]), tlat: String(a[1]), key: keys });
    expect(String(input)).not.toContain("6.825");
    expect(init).toMatchObject({ signal, credentials: "omit", redirect: "error" });
    expect(init?.method).toBeUndefined();
    return Response.json(result);
  });
  await expect(requestDetourLongdoReview(reverse, keys, signal, async () =>
    new Response(null, { status: 429 })
  )).rejects.toThrow();
});

test("public comparison waits beyond 12s, times out once, and retries only on request", async ({ page }) => {
  test.skip(process.env.NEXT_PUBLIC_HDMS_LONGDO_DETOUR_COMPARE_KEY !== keys, "mock-enabled build only");
  const endpointPairs: string[] = [];
  const actions: string[] = [];
  let denyTiles = false;
  let comparisonTiles = 0;
  const time = new Date("2026-12-01T08:00:00Z");
  await page.clock.install({ time });
  let releaseForward!: () => void;
  const pendingForward = new Promise<void>((resolve) => { releaseForward = resolve; });
  let releaseTimedOut!: () => void;
  const pendingTimedOut = new Promise<void>((resolve) => { releaseTimedOut = resolve; });
  await page.route("**/functions/v1/hdms-api", async (route) => {
    actions.push((route.request().postDataJSON() as { action: string }).action);
    await route.fulfill({ json: {
      updatedAt: "2026-11-28T12:00:00.000Z", floodRoutes: [], timelineUpdates: [], mitigationProjects: [],
      highwayLayers: [], offices: [], mapStyles: null, detourRoutes: [detour],
      systemSettings: { name: "ระบบทดสอบ", org: "แขวงทางหลวงปัตตานี", phone: "1586" },
    } });
  });
  await page.route(/https:\/\/(?:ms\.longdo\.com|(?:[a-z]+\.)?tile\.openstreetmap\.org)\//, (route) => {
    const isComparison = new URL(route.request().url()).searchParams.get("key") === keys;
    if (isComparison) comparisonTiles++;
    return isComparison && denyTiles
      ? route.abort()
      : route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#e4e9df"/></svg>' });
  });
  await page.route(/^https:\/\/api\.longdo\.com\/RouteService\/geojson\/route\?/, async (route) => {
    expect(route.request().method()).toBe("GET");
    const params = new URL(route.request().url()).searchParams;
    endpointPairs.push(`${params.get("flon")}/${params.get("tlon")}`);
    if (endpointPairs.length === 1) await pendingForward;
    if (endpointPairs.length === 2) {
      await pendingTimedOut;
      await route.abort().catch(() => { /* The page may have already aborted at its timeout. */ });
      return;
    }
    await route.fulfill({ headers: { "Access-Control-Allow-Origin": "*" }, json: result });
  });
  await page.goto(`${process.env.BASE_PATH || ""}/`);
  const mobile = (page.viewportSize()?.width ?? 1280) < 1024;
  if (mobile) {
    await page.getByRole("navigation", { name: "เมนูประชาชน" }).getByRole("button", { name: "เหตุการณ์น้ำท่วม", exact: true }).click();
  }
  await page.locator(".citizen-section-tabs").filter({ visible: true }).getByRole("button", { name: /^ทางเลี่ยง/ }).click();
  const routeList = mobile ? page.getByRole("region", { name: "รายการทางเลี่ยง" }) : page;
  await routeList.getByRole("button", { name: new RegExp(detour.route_name + ".*ดูเส้นทาง") }).filter({ visible: true }).first().click();
  const dialog = page.getByRole("dialog", { name: /คำแนะนำเส้นทางเลี่ยง/ });
  const review = dialog.getByRole("region", { name: "เปรียบเทียบแนวเส้นจาก Longdo" });
  await expect(review).toHaveCount(0);
  const directions = dialog.getByRole("group", { name: "เลือกทิศทางการเดินทาง" });
  await directions.getByRole("button").first().click();
  await expect(review.getByRole("heading")).toContainText("A → B");
  expect(endpointPairs).toEqual([]);
  expect(comparisonTiles).toBe(0);
  const guidance = dialog.getByRole("region", { name: "คำแนะนำเส้นทาง", exact: true });
  const forwardAdvice = await guidance.innerText();
  await review.getByRole("button", { name: "เปรียบเทียบแนวเส้น" }).click();
  await expect.poll(() => endpointPairs).toEqual(["101.237/101.279"]);
  await page.clock.fastForward(13_000);
  await expect(review.getByRole("status")).toContainText("ระบบยังรอผลจาก Longdo");
  await expect(review.getByRole("button", { name: "กำลังเปรียบเทียบ…" })).toBeDisabled();
  expect(await guidance.innerText()).toBe(forwardAdvice);
  expect(endpointPairs).toEqual(["101.237/101.279"]);
  releaseForward();
  const candidate = review.getByRole("button", { name: /^2\. ช่วง 3/ });
  await expect(review.getByRole("region", { name: "แผนที่เทียบแนวเส้น HDMS และ Longdo" })).toBeVisible();
  await candidate.click();
  await expect(candidate).toHaveAttribute("aria-pressed", "true");
  await expect(candidate).toContainText("เลี้ยวซ้าย");
  await expect(review.getByRole("button", { name: /^1\. ช่วง 2/ })).toContainText("ไม่ยืนยันรูปแบบการเลี้ยว");
  await expect(review.locator(".longdo-comparison-turn-number")).toHaveText("2");
  await expect(review.locator(".leaflet-overlay-pane path")).toHaveCount(5);
  expect(comparisonTiles).toBeGreaterThan(0);
  await expect(review.getByRole("link", { name: /นำทาง|Google/ })).toHaveCount(0);
  expect(await guidance.innerText()).toBe(forwardAdvice);
  await directions.getByRole("button").last().click();
  await expect(review.getByRole("heading")).toContainText("B → A");
  await expect(candidate).toHaveCount(0);
  const reverseAdvice = await guidance.innerText();
  expect(endpointPairs).toEqual(["101.237/101.279"]);
  await review.getByRole("button", { name: "เปรียบเทียบแนวเส้น" }).click();
  await expect.poll(() => endpointPairs).toEqual(["101.237/101.279", "101.279/101.237"]);
  await page.clock.fastForward(23_000);
  await expect(review.getByRole("status")).toContainText("Longdo ใช้เวลาตอบนานเกินกำหนด");
  expect(await guidance.innerText()).toBe(reverseAdvice);
  const retry = review.getByRole("button", { name: "ลองเปรียบเทียบอีกครั้ง" });
  await expect(retry).toBeEnabled();
  await page.clock.fastForward(6_000);
  expect(endpointPairs).toEqual(["101.237/101.279", "101.279/101.237"]);
  releaseTimedOut();
  denyTiles = true;
  await retry.click();
  await expect(review.getByText(/โหลดแผนที่ Longdo ไม่สำเร็จ/)).toBeVisible();
  await expect(candidate).toHaveCount(0);
  expect(await guidance.innerText()).toBe(reverseAdvice);
  expect(endpointPairs).toEqual(["101.237/101.279", "101.279/101.237", "101.279/101.237"]);
  expect(actions.length).toBeGreaterThan(0);
  expect(actions.every((action) => action === "getPublicSystemDataAction")).toBe(true);
});
