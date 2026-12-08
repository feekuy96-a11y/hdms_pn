import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium, webkit } from "playwright";

const origin = "https://roadnet-fixture.invalid";
const script = readFileSync(process.argv[2], "utf8");
const html = `<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ทะเบียนทางหลวง · Fixture</title><style>
body{margin:0;font:16px system-ui;color:#142438;background:#f8fafc}
main{max-width:960px;margin:auto;padding:16px}
.filters{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,12rem),1fr));gap:12px}
label{display:grid;gap:4px}select,input,button{font:inherit;min-height:44px}
.table-wrap{overflow-x:auto;margin:1rem 0}table{width:100%;border-collapse:collapse;background:#fff}
th,td{text-align:start;white-space:nowrap;padding:6px 8px;border-bottom:1px solid #d0d8e0}
button[aria-pressed=true]{background:#dbeafe;border-color:#1d4ed8}
</style></head><body><div id="roadnet-fixture"></div><script src="/fixture.js"></script></body></html>`;

for (const engine of [chromium, webkit]) {
  const browser = await engine.launch({ headless: true });
  try {
    for (const viewport of [{width: 1150, height: 800}, {width: 390, height: 844}]) {
      const page = await browser.newPage({ viewport });
      const unexpected = [];
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.route("**/*", route => {
        const request = route.request();
        if (request.method() === "GET" && request.url() === origin + "/") {
          return route.fulfill({ contentType: "text/html; charset=utf-8", body: html });
        }
        if (request.method() === "GET" && request.url() === origin + "/fixture.js") {
          return route.fulfill({ contentType: "application/javascript; charset=utf-8", body: script });
        }
        unexpected.push(request.method() + " " + request.url());
        return route.abort();
      });
      await page.goto(origin);
      await page.getByText("ข้อมูลสังเคราะห์สำหรับตรวจพฤติกรรมเท่านั้น").waitFor();
      const route = page.getByLabel("รหัสหรือชื่อสายทาง");
      const section = page.getByLabel("รหัสตอนควบคุม");
      const owner = page.getByLabel("เจ้าของโครงข่าย");
      const table = page.getByRole("table", {name: "ตอนควบคุม"});
      const selection = page.getByRole("status");
      await route.fill("43");
      await table.getByRole("cell", {name:"0043",exact:true}).first().waitFor();
      assert.equal(await table.getByRole("row").count(), 3);
      await section.fill("302");
      await page.getByText("ไม่พบตอนควบคุมตามตัวกรอง").waitFor();
      await section.fill("0302");
      const first = table.getByRole("button", {name:"0302",exact:true});
      await first.focus();
      await first.press("Enter");
      await page.getByText("ตอนที่เลือก: 0043 / 0302 · ช่วงสมมติหนึ่ง").waitFor();
      assert.equal(await first.getAttribute("aria-pressed"), "true");
      assert.equal(await table.getByRole("cell", {name:"0+000",exact:true}).count(), 1);
      await owner.selectOption("fixture-rural");
      await page.getByText("ยังไม่ได้เลือกตอน").waitFor();
      assert.equal(await selection.innerText(), "ยังไม่ได้เลือกตอน");
      await table.getByRole("cell", {name:"ช่วงสมมติอีกโครงข่าย"}).waitFor();
      assert.equal(await table.getByRole("cell", {name:"ช่วงสมมติหนึ่ง",exact:true}).count(), 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.deepEqual(unexpected, []);
      assert.deepEqual(errors, []);
      await page.close();
      console.log(`${engine.name()} ${viewport.width}px: scoped lookup, exact section, selection reset, no writes PASS`);
    }
  } finally {
    await browser.close();
  }
}
