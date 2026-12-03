import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { chromium, devices, expect } from "@playwright/test";
import ts from "typescript";
import { createFocusTurnsQaServer } from "./focus-turns/serve.cjs";

const ref = process.env.QA_PUBLIC_PROJECTION_PATH;
if (!ref?.startsWith("/")) throw new Error("Set QA_PUBLIC_PROJECTION_PATH to exact #234 TypeScript");
const { projectPublicConfirmedTurns } = await import(pathToFileURL(ref).href);
const projection = ts.transpileModule(await readFile(ref, "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText;
const contexts = Object.fromEntries(["FORWARD","REVERSE"].map((direction, i) => [direction, {
  routeId: "DT-test-only", state: "PUBLISHED", direction, revision: String(i + 1).repeat(64),
  guidance: [1, 2, 3].map(number => ({
    id: `public-${i}-${number}`, number, maneuver: i ? "RIGHT" : "LEFT", instruction: `${i ? "ขากลับ" : "ขาไป"} สมมุติข้อ ${number}`,
  })),
}]));
const x = ctx => ctx.direction === "FORWARD" ? 0 : 1;
function published(ctx, indices) {
  const i = x(ctx);
  const staff = {
    status: "CURRENT", confirmation: "VERIFIED", draftId: "D2-private-fixture", direction: ctx.direction, contextFingerprint: "c".repeat(64),
    guidance: ctx.guidance.map(step => ({ ...step, id: `priv-${step.id}` })),
    turns: ctx.guidance.map(step => ({ id: `priv-${step.id}`, number: step.number,
      coordinate: [101.244 + (i ? (4 - step.number) : step.number) * .003, 6.85 + i * .003] })),
  };
  const review = { status: "REVIEWED", routeId: ctx.routeId, direction: ctx.direction, publicRevision: ctx.revision,
    draftId: staff.draftId, staffFingerprint: staff.contextFingerprint,
    approved: staff.turns.filter(t => indices.includes(t.number)).map(t =>
      ({ staffStepId: t.id, publicStepId: t.id.slice(5), coordinate: t.coordinate })),
  };
  return projectPublicConfirmedTurns(ctx, staff, review);
}

const server = await createFocusTurnsQaServer();
const browser = await chromium.launch();
try {
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const { port } = server.address();
  const origin = `http://127.0.0.1:${port}`;
  const base = "/qa/focus-turns/";
  const demo = `
import { mountConfirmedDetourTurns } from "./module.js";
import { readPublicConfirmedTurns } from "./projection.js";
const contexts = ${JSON.stringify(contexts)};
let direction = "FORWARD", mode = "OVERVIEW", unmount = () => {}, serial = 0;
const L = window.L;
const map = L.map("map", { attributionControl: false }).setView([6.8515,101.25],15);
L.marker([6.85,101.244],{icon:L.divIcon({className:"qa-ab",html:"A",iconSize:[24,24]})}).addTo(map);
L.marker([6.85,101.256],{icon:L.divIcon({className:"qa-ab",html:"B",iconSize:[24,24]})}).addTo(map);
const line = L.polyline([]).addTo(map);
const list = document.getElementById("turns");
const empty = document.getElementById("empty");
document.getElementById("missing").textContent = "ตรวจซ้ำ";
function draw(batch) {
  const ctx = contexts[direction], offset = direction === "FORWARD" ? 0 : .003;
  line.setLatLngs([[6.85 + offset,101.244],[6.85 + offset,101.256]]);
  unmount();
  unmount = mountConfirmedDetourTurns(L,map,list,batch?[batch]:[],{ mode,routeId:ctx.routeId,direction },ctx.guidance);
  empty.hidden = !!batch?.turns.length;
  document.body.dataset.settled = "yes";
}
async function check() {
  const id = ++serial, ctx = contexts[direction];
  draw(null);
  if (mode === "OVERVIEW" || !navigator.onLine) return;
  document.body.dataset.settled = "no";
  try {
    const response = await fetch("./reviewed.json?direction="+direction,{cache:"no-store"});
    const payload = response.ok && response.headers.get("cache-control")==="no-store" ? await response.json() : null;
    if (id === serial && navigator.onLine) draw(readPublicConfirmedTurns(payload,ctx,mode));
  } catch { if(id === serial) draw(null); }
}
for (const [id, action] of Object.entries({focus:()=>mode="FOCUS", direct:()=>mode="DIRECT", close:()=>mode="OVERVIEW",
  missing:()=>{}, fwd:()=>direction="FORWARD", rev:()=>direction="REVERSE"})) {
  document.getElementById(id).addEventListener("click",()=>{action();void check()});
}
window.addEventListener("offline",()=>{++serial;draw(null)});
draw(null);
`;
  for (const profile of ["desktop","mobile"]) {
    const mobile = profile === "mobile";
    const context = await browser.newContext(mobile ? { ...devices["Pixel 7"], serviceWorkers: "block" } :
      { viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
    try {
      const page = await context.newPage();
      const browserErrors = [];
      page.on("pageerror", e => browserErrors.push(e.message));
      let state = "partial";
      let requests = 0;
      await page.route("**/*", async route => {
        const req = route.request();
        const url = new URL(req.url());
        assert.equal(url.origin, origin);
        assert.equal(req.method(), "GET");
        if (url.pathname === base) return route.fulfill({ response: await route.fetch(), headers: {
          "content-type": "text/html; charset=utf-8", "x-robots-tag": "noindex, nofollow", "cache-control": "no-store",
          "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'",
        }});
        if (url.pathname === base+"demo.js") return route.fulfill({ contentType: "application/javascript", body: demo });
        if (url.pathname === base+"projection.js") return route.fulfill({ contentType: "application/javascript", body: projection });
        if (url.pathname !== base+"reviewed.json") return route.continue();
        requests++;
        const ctx = contexts[url.searchParams.get("direction")];
        const approved = ctx.direction === "FORWARD" ? (state === "partial" ? [1,3] : [1,2,3]) : [1];
        let data = published(ctx, approved);
        assert.ok(data);
        if (state === "stale") data = { ...data, revision: "0".repeat(64) };
        if (state === "wrong-record") data = { ...data, routeId: "DT-wrong" };
        if (state === "wrong-direction") data = { ...data, direction: "REVERSE" };
        if (state === "withdrawn") data = null;
        return route.fulfill({ json: data, headers: { "cache-control": "no-store" } });
      });
      const response = await page.goto(origin+base);
      assert.equal(response.headers()["x-robots-tag"],"noindex, nofollow");
      await expect(page.getByText("ข้อมูลและแนวเส้นสมมุติเท่านั้น", {exact:false})).toBeVisible();
      const pins = page.locator(".hdms-confirmed-turn-pin");
      const button = name => page.getByRole("button", {name,exact:true});
      const tap = locator => mobile ? locator.tap() : locator.click();
      const expectTurns = async numbers => {
        await expect(page.locator("body")).toHaveAttribute("data-settled","yes");
        await expect(pins).toHaveCount(numbers.length);
        expect((await pins.allTextContents()).sort()).toEqual(numbers.map(String).sort());
      };
      await expectTurns([]);
      assert.equal(requests,0);
      await tap(button("เปิดโฟกัส"));
      await expectTurns([1,3]);
      await expect(page.getByText(/2\. ขาไป สมมุติข้อ 2/)).toBeVisible();
      const before = await pins.locator("..").evaluateAll(nodes => nodes.map(n=>n.style.transform).sort());
      state = "reviewed";
      await tap(button("ตรวจซ้ำ"));
      await expectTurns([1,2,3]);
      const ends = page.locator('.hdms-confirmed-turn-pin[data-turn-id="public-0-1"],.hdms-confirmed-turn-pin[data-turn-id="public-0-3"]');
      assert.deepEqual(await ends.locator("..").evaluateAll(nodes => nodes.map(n=>n.style.transform).sort()),before);
      await tap(button("B → A"));
      await expectTurns([1]);
      await expect(pins.first()).toHaveAttribute("data-turn-id","public-1-1");
      await tap(button("A → B"));
      await expectTurns([1,2,3]);
      for (const negative of ["stale","wrong-record","wrong-direction","withdrawn"]) {
        state = negative;
        await tap(button("ตรวจซ้ำ"));
        await expectTurns([]);
        state = "reviewed";
        await tap(button("ตรวจซ้ำ"));
        await expectTurns([1,2,3]);
      }
      await page.evaluate(()=>{}); // Ensure the warm tab remains open.
      await context.setOffline(true);
      await expectTurns([]);
      const beforeOfflineTap = requests;
      await tap(button("ตรวจซ้ำ"));
      await expectTurns([]);
      assert.equal(requests,beforeOfflineTap);
      await context.setOffline(false);
      await tap(button("ดูเส้นทางโดยตรง"));
      await expectTurns([1,2,3]);
      assert.equal(await page.locator(".leaflet-marker-draggable").count(),0);
      await expect(page.locator(".qa-ab")).toHaveCount(2);
      await tap(button("ออกจากโฟกัส"));
      await expectTurns([]);
      assert.deepEqual(browserErrors,[]);
      console.log(profile+": approved #2, same #1/#3 positions, reverse isolation, stale/wrong route/revoked, actual Chromium offline warm tab, read-only A/B and Focus lifecycle passed");
    } finally { await context.close(); }
  }
} finally {
  await browser.close();
  await new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()));
}
