import { expect, test } from "@playwright/test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createConfirmedTurnBindingEditor } from "../../components/map/confirmed-detour-turn-editor";
import { selectConfirmedDetourTurns } from "../../components/map/confirmed-detour-turns";
import { createFocusTurnsQaServer } from "../qa/focus-turns/serve.cjs";

test("confirmed turns require the exact route, direction and a verified position", () => {
  const context = { mode: "FOCUS", routeId: "route-qa", direction: "FORWARD" } as const;
  const turn = { id: "point-1", number: 1, coordinate: [101.25, 6.85], maneuver: "LEFT", instruction: "เลี้ยวซ้าย" };
  const batch = { version: 1, routeId: context.routeId, direction: context.direction, confirmation: "VERIFIED", turns: [turn] };
  expect(selectConfirmedDetourTurns([batch], context)).toEqual([turn]);
  expect(selectConfirmedDetourTurns([batch], { ...context, mode: "DIRECT" })).toEqual([turn]);
  for (const input of [null, {}, [], [batch, batch], [{ ...batch, confirmation: "DRAFT" }], [{ ...batch, version: 2 }],
    [{ ...batch, routeId: "another" }], [{ ...batch, direction: "REVERSE" }],
    [{ ...batch, turns: [turn, turn] }], [{ ...batch, turns: [{ ...turn, maneuver: "STRAIGHT" }] }],
    [{ ...batch, turns: [{ ...turn, coordinate: [6.85, 101.25] }] }],
    [{ ...batch, turns: [{ ...turn, coordinate: [0, 0] }] }]]) {
    expect(selectConfirmedDetourTurns(input, context)).toEqual([]);
  }
  for (const mode of ["OVERVIEW", "CLOSED"] as const) {
    expect(selectConfirmedDetourTurns([batch], { ...context, mode })).toEqual([]);
  }
});

test("existing IDs and numbers cannot be duplicated or replaced silently", () => {
  const input = {
    line: [[101.22, 6.85], [101.26, 6.85]] as [number, number][],
    guidance: [
      { id: "one", number: 1, maneuver: "LEFT", instruction: "หนึ่ง" },
      { id: "two", number: 2, maneuver: "BEAR_LEFT", instruction: "สอง" },
      { id: "three", number: 3, maneuver: "RIGHT", instruction: "สาม" },
    ] as const,
    bindings: [
      { stepId: "one", source: "CONFIRMED", coordinate: [101.23, 6.85] },
      { stepId: "three", source: "CONFIRMED", coordinate: [101.25, 6.85] },
    ] as { stepId: string; source: "CONFIRMED"; coordinate: [number, number] }[],
  };
  const editor = createConfirmedTurnBindingEditor("fixture", { FORWARD: input, REVERSE: { ...input, bindings: [] } });
  expect(editor.confirmed("FORWARD").turns.map(t => t.number)).toEqual([1, 3]);
  expect(editor.preview("FORWARD", "invented", [101.24, 6.85])).toBe(false);
  expect(editor.preview("FORWARD", "three", [101.246, 6.85])).toBe(false);
  expect(editor.preview("FORWARD", "two", [101.254, 6.85])).toBe(false);
  expect(editor.preview("FORWARD", "two", [101.24, 6.85])).toBe(true);
  expect(editor.confirmed("FORWARD").turns.map(t => t.number)).toEqual([1, 3]);
  expect(editor.confirm("FORWARD", "two")).toBe(true);
  expect(editor.confirmed("FORWARD").turns.map(t => [t.id, t.number])).toEqual([["one", 1], ["two", 2], ["three", 3]]);
  expect(editor.confirmed("REVERSE").turns).toEqual([]);
});

let server: Server;
let pageUrl: string;
test.beforeAll(async () => {
  server = await createFocusTurnsQaServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  pageUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/qa/focus-turns/`;
});
test.afterAll(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
});

test("isolated focus QA matches live map markers and direction-specific rows without altering A/B", async ({ page, isMobile }, info) => {
  const external: string[] = [];
  const localOrigin = new URL(pageUrl).origin;
  await page.route("**/*", route => {
    const req = route.request();
    if (new URL(req.url()).origin === localOrigin && req.method() === "GET") return route.continue();
    external.push(req.method());
    return route.abort();
  });
  const response = await page.goto(pageUrl);
  expect(response?.headers()["x-robots-tag"]).toBe("noindex, nofollow");
  await expect(page.getByText("ข้อมูลและแนวเส้นสมมุติเท่านั้น", { exact: false })).toBeVisible();
  const map = page.locator("#map");
  const pane = map.locator(".leaflet-hdms-confirmed-turns-pane");
  const pins = map.locator(".hdms-confirmed-turn-pin");
  const list = page.getByRole("list", { name: "รายการจุดเลี้ยว" });
  const a = map.locator(".qa-ab").filter({ hasText: /^A$/ });
  const b = map.locator(".qa-ab").filter({ hasText: /^B$/ });
  const tap = (locator: ReturnType<typeof page.locator>) => isMobile ? locator.tap() : locator.click();
  const aBefore = await a.getAttribute("style");
  const bBefore = await b.getAttribute("style");
  await expect(pins).toHaveCount(0);
  await expect(list).toHaveCount(0);

  await tap(page.getByRole("button", { name: "เปิดโฟกัส", exact: true }));
  await expect(pins).toHaveCount(2);
  await expect(pane).toHaveCSS("z-index", "590");
  await expect(map.locator(".leaflet-marker-pane")).toHaveCSS("z-index", "600");
  await expect(map.locator(".leaflet-overlay-pane")).toHaveCSS("z-index", "400");
  await expect(pins.first()).toHaveCSS("width", "44px");
  await expect(pins.first().locator("span")).toHaveCSS("width", "20px");
  expect(await a.getAttribute("style")).toBe(aBefore);
  expect(await b.getAttribute("style")).toBe(bBefore);

  await expect(list.getByText("2. เบี่ยงซ้ายหลังป้ายสมมุติ · ยังไม่มีหมุดที่ยืนยัน")).toBeVisible();
  await expect(map.getByRole("button", { name: /จุดเลี้ยว 2:/ })).toHaveCount(0);
  const firstPin = map.getByRole("button", { name: "จุดเลี้ยว 1: เลี้ยวซ้ายเข้าสู่ถนนสมมุติ" });
  const firstRow = list.getByRole("button", { name: "1. เลี้ยวซ้ายเข้าสู่ถนนสมมุติ" });
  await tap(firstPin);
  await expect(firstRow).toBeFocused();
  await expect(firstRow).toHaveAttribute("aria-pressed", "true");
  const secondRow = list.getByRole("button", { name: "3. เลี้ยวขวาที่แยกสมมุติ" });
  if (isMobile) await secondRow.tap(); else await secondRow.press("Enter");
  await expect(map.getByRole("button", { name: "จุดเลี้ยว 3: เลี้ยวขวาที่แยกสมมุติ" })).toHaveAttribute("aria-pressed", "true");
  await expect(firstPin).toHaveAttribute("aria-pressed", "false");
  await page.screenshot({ path: info.outputPath("focus-turns-forward.png") });

  await tap(page.getByRole("button", { name: "B → A", exact: true }));
  await expect(pins).toHaveCount(1);
  await expect(firstPin).toHaveCount(0);
  await expect(firstRow).toHaveCount(0);
  const backPin = map.getByRole("button", { name: "จุดเลี้ยว 1: เบี่ยงซ้ายขากลับ" });
  const backRow = list.getByRole("button", { name: "1. เบี่ยงซ้ายขากลับ" });
  await expect(backRow).toHaveAttribute("aria-pressed", "false");
  if (isMobile) await backPin.tap(); else await backPin.press("Space");
  await expect(backRow).toBeFocused();
  await expect(backRow).toHaveAttribute("aria-pressed", "true");

  await tap(a);
  await expect(map.locator(".leaflet-popup")).toContainText("หมุด A สมมุติ");
  await map.locator(".leaflet-popup-close-button").click();
  await tap(page.getByRole("button", { name: "ออกจากโฟกัส" }));
  await expect(pins).toHaveCount(0);
  await expect(list).toHaveCount(0);
  await expect(a).toBeVisible();
  await expect(b).toBeVisible();

  await tap(page.getByRole("button", { name: "ดูเส้นทางโดยตรง" }));
  await expect(backPin).toBeVisible();
  await tap(page.getByRole("button", { name: "ทดสอบไม่มีข้อมูลยืนยัน" }));
  await expect(pins).toHaveCount(0);
  await expect(page.getByText("ยังไม่มีจุดเลี้ยวที่ยืนยันแล้วในมุมมองนี้")).toBeVisible();
  await expect(map.locator(".leaflet-overlay-pane canvas")).toHaveCount(1);
  expect(external).toEqual([]);
});

test("private editor binds missing #2 without changing step text, #1/#3 or the reverse direction", async ({ page, isMobile }, info) => {
  const requests: string[] = [];
  await page.route("**/*", route => {
    const req = route.request();
    if (new URL(req.url()).origin === new URL(pageUrl).origin && req.method() === "GET") return route.continue();
    requests.push(req.method());
    return route.abort();
  });
  await page.goto(pageUrl + "editor/");
  const guidance = page.getByRole("main", { name: "คำแนะนำทางเลี่ยง" });
  const pin = guidance.locator(".hdms-confirmed-turn-pin:not(.qa-tentative-turn)");
  const draft = page.getByLabel("คำแนะนำเดิมทิศนี้");
  const status = page.getByRole("status");
  const apply = page.getByRole("button", { name: "ยืนยันในร่าง", exact: true });
  const map = page.locator("#map");
  const click = (el: ReturnType<typeof page.locator>) => isMobile ? el.tap() : el.click();
  const place = async (lat: number, lon: number) => {
    const box = (await map.boundingBox())!;
    const scale = 256 * (2 ** 13);
    const x = (lon - 101.245) / 360 * scale;
    const mercator = (v: number) => Math.log(Math.tan(Math.PI / 4 + v * Math.PI / 360));
    const y = -(mercator(lat) - mercator(6.85)) / (2 * Math.PI) * scale;
    const position = { x: box.width / 2 + x, y: box.height / 2 + y };
    if (isMobile) await map.tap({ position }); else await map.click({ position });
  };
  const forwardPins = [
    map.getByRole("button", { name: "จุดเลี้ยว 1: เลี้ยวซ้ายเข้าสู่ถนนสมมุติ" }),
    map.getByRole("button", { name: "จุดเลี้ยว 2: เบี่ยงซ้ายหลังป้ายสมมุติ" }),
    map.getByRole("button", { name: "จุดเลี้ยว 3: เลี้ยวขวาที่แยกสมมุติ" }),
  ];
  await expect(draft.getByRole("option")).toHaveCount(3);
  await expect(draft).toHaveValue("ab-missing");
  await expect(pin).toHaveCount(2);
  await expect(apply).toBeDisabled();
  await expect(forwardPins[1]).toHaveCount(0);
  await click(guidance.getByRole("button", { name: "ผูกหมุดกับคำแนะนำข้อ 2", exact: true }));
  await expect(guidance.locator("#map-selection")).toHaveText("ข้อ 2 · เบี่ยงซ้ายหลังป้ายสมมุติ");
  await expect(guidance.locator("#map-selection")).toBeInViewport();
  await place(6.875, 101.233);
  await expect(status).toContainText("หากจุดจริงอยู่นอกเส้นให้แก้แนวเส้นก่อน");
  await expect(pin).toHaveCount(2);
  await place(6.8545, 101.239);
  await expect(status).toContainText("ตรวจหมายเลข ข้อความ และพิกัด");
  await expect(forwardPins[1]).toHaveCount(0);
  await click(apply);
  await expect(pin).toHaveCount(3);
  await expect(forwardPins[0]).toHaveAttribute("data-turn-id", "ab-left");
  await expect(forwardPins[1]).toHaveAttribute("data-turn-id", "ab-missing");
  await expect(forwardPins[2]).toHaveAttribute("data-turn-id", "ab-right");
  await click(forwardPins[1]);
  await expect(page.getByRole("list", { name: "รายการจุดเลี้ยว" }).getByRole("button", { name: "2. เบี่ยงซ้ายหลังป้ายสมมุติ" })).toBeFocused();
  await page.screenshot({ path: info.outputPath("bind-existing-step-2.png"), fullPage: true });

  await click(page.getByRole("button", { name: "ย้ายหมุดกับคำแนะนำข้อ 2", exact: true }));
  await place(6.85533, 101.244);
  await expect(pin).toHaveCount(2);
  await expect(forwardPins[1]).toHaveCount(0);
  await click(apply);
  await expect(pin).toHaveCount(3);

  await click(page.getByRole("button", { name: "B → A", exact: true }));
  await expect(draft.getByRole("option")).toHaveCount(2);
  await expect(pin).toHaveCount(1);
  await draft.selectOption("ba-rotary");
  await expect(page.getByText(/ระบบเสนอ ยังไม่ยืนยัน/)).toBeVisible();
  await click(apply);
  await expect(pin).toHaveCount(2);
  await expect(forwardPins[1]).toHaveCount(0);
  await click(page.getByRole("button", { name: "A → B", exact: true }));
  await expect(draft.getByRole("option")).toHaveCount(3);
  await expect(pin).toHaveCount(3);
  await page.reload();
  await expect(draft.getByRole("option")).toHaveCount(3);
  await expect(pin).toHaveCount(2);
  await expect(forwardPins[1]).toHaveCount(0);
  expect(requests).toEqual([]);
});

test("confirmed and tentative turn positions support native mouse/touch drag, cancel and reconfirm", async ({ page, isMobile }, info) => {
  await page.goto(pageUrl + "editor/");
  const map = page.locator("#map");
  const source = page.locator("#source");
  const status = page.getByRole("status");
  const selected = page.getByLabel("คำแนะนำเดิมทิศนี้");
  const confirmed = map.getByRole("button", { name: /^จุดเลี้ยว 2:/ });
  const tentative = map.getByRole("button", { name: /^หมุดร่างข้อ 2:/ });
  const pin3 = map.getByRole("button", { name: /^จุดเลี้ยว 3:/ });
  const apply = page.getByRole("button", { name: "ยืนยันในร่าง", exact: true });
  const cancel = page.getByRole("button", { name: "ยกเลิกการย้ายหมุด" });
  const press = (locator: ReturnType<typeof page.locator>) => isMobile ? locator.tap() : locator.click();
  const clickMapAtCenter = async () => {
    const b = (await map.boundingBox())!;
    const position = { x: b.width / 2 - 35, y: b.height / 2 - 26 };
    if (isMobile) await map.tap({ position }); else await map.click({ position });
  };
  const drag = async (marker: ReturnType<typeof page.locator>, dx: number, dy: number) => {
    await marker.scrollIntoViewIfNeeded();
    const box = (await marker.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    if (isMobile) {
      const cdp = await page.context().newCDPSession(page);
      try {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
        for (let i = 1; i <= 8; i++) {
          await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + dx * i / 8, y: y + dy * i / 8 }] });
        }
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      } finally { await cdp.detach(); }
    } else {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y + dy, { steps: 8 });
      await page.mouse.up();
    }
  };
  await press(page.getByRole("button", { name: "ผูกหมุดกับคำแนะนำข้อ 2", exact: true }));
  await clickMapAtCenter();
  await expect(tentative).toBeVisible();
  const initialDraft = await source.textContent();
  await drag(tentative, 18, -3);
  await expect(status).toContainText("ก่อนยืนยันหมุด");
  await expect(source).not.toHaveText(initialDraft!);
  await expect(selected).toHaveValue("ab-missing");
  await expect(confirmed).toHaveCount(0);
  await press(apply);
  await expect(confirmed).toHaveAttribute("data-turn-id", "ab-missing");
  const confirmedText = await source.textContent();
  const oldTransform = await confirmed.locator("..").getAttribute("style");
  const sibling = await pin3.locator("..").getAttribute("style");

  await drag(confirmed, 0, 45);
  await expect(status).toContainText("หากจุดจริงอยู่นอกเส้นให้แก้แนวเส้นก่อน");
  await expect(confirmed.locator("..")).toHaveAttribute("style", oldTransform!);
  await expect(source).toHaveText(confirmedText!);
  await expect(tentative).toHaveCount(0);

  await drag(confirmed, 57, -9);
  await expect(status).toContainText("ผิดลำดับ");
  await expect(confirmed.locator("..")).toHaveAttribute("style", oldTransform!);
  await expect(source).toHaveText(confirmedText!);

  await drag(confirmed, -18, 3);
  await expect(status).toContainText("ก่อนยืนยันหมุด");
  await expect(page.locator("#map-selection")).toHaveText("ข้อ 2 · เบี่ยงซ้ายหลังป้ายสมมุติ");
  await expect(tentative).toHaveAttribute("data-turn-id", "ab-missing");
  await expect(confirmed).toHaveCount(0);
  await expect(source).not.toHaveText(confirmedText!);
  await press(cancel);
  await expect(status).toContainText("คืนตำแหน่งหมุดก่อนย้าย");
  await expect(confirmed.locator("..")).toHaveAttribute("style", oldTransform!);
  await expect(source).toHaveText(confirmedText!);

  await drag(confirmed, -18, 3);
  await expect(tentative).toBeVisible();
  await press(apply);
  await expect(confirmed).toHaveAttribute("data-turn-id", "ab-missing");
  await expect(confirmed.locator("..")).not.toHaveAttribute("style", oldTransform!);
  await expect(pin3.locator("..")).toHaveAttribute("style", sibling!);
  await page.screenshot({ path: info.outputPath("drag-review-confirmed.png"), fullPage: true });
  await press(page.getByRole("button", { name: "B → A", exact: true }));
  await expect(confirmed).toHaveCount(0);
  await expect(map.getByRole("button", { name: /^จุดเลี้ยว 1: เบี่ยงซ้ายขากลับ/ })).toBeVisible();
});
