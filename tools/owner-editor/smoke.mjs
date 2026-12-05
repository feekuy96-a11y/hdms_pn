import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium } from "playwright";

const root = process.argv[2];
const contract = JSON.parse(readFileSync(join(root, "host-contract.json"), "utf8"));
let allowed = false;
let draftCalls = 0;
const failures = [];
const contentTypes = { js: "text/javascript", css: "text/css", png: "image/png", woff2: "font/woff2" };
const server = createServer((request, response) => {
  if (request.url === "/api/owner/split-session") {
    response.writeHead(allowed ? 200 : 403, { "Content-Type": "application/json" });
    return response.end(JSON.stringify(allowed ? { authenticated: true, canWrite: true } : {}));
  }
  if (request.url === "/api/owner/split-drafts") {
    draftCalls++;
    return response.writeHead(405).end();
  }
  if (request.url === contract.route) {
    return response.writeHead(200, { ...contract.htmlHeaders, "Content-Type": "text/html; charset=utf-8" })
      .end(readFileSync(join(root, contract.file)));
  }
  const path = new URL(request.url, "http://localhost").pathname;
  if (path.startsWith("/_next/static/") && !path.includes("..")) {
    const suffix = path.split(".").at(-1);
    try {
      const body = readFileSync(join(root, "static", path));
      return response.writeHead(200, { "Content-Type": contentTypes[suffix] ?? "application/octet-stream" }).end(body);
    } catch {
      failures.push(path);
    }
  }
  response.writeHead(404).end();
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
let browser;
try {
  browser = await chromium.launch();
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    allowed = false;
    const page = await browser.newPage({ viewport });
    page.on("console", msg => {
      if (/Content Security Policy|Refused to execute/i.test(msg.text())) failures.push(msg.text());
    });
    page.on("pageerror", error => failures.push(error.message));
    const url = "http://127.0.0.1:" + server.address().port + contract.route;
    await page.goto(url);
    await page.getByRole("alert").filter({ hasText: "ยังไม่พบสิทธิ์เจ้าของ" }).waitFor();
    assert.equal(await page.getByRole("textbox", { name: "ชื่อทางเลี่ยง" }).count(), 0);
    allowed = true;
    await page.reload();
    await page.getByRole("status").filter({ hasText: "ยืนยันเซสชันเจ้าของแล้ว" }).waitFor();
    await page.getByRole("textbox", { name: "ชื่อทางเลี่ยง" }).fill("ตัวอย่างในเครื่อง");
    assert.ok(await page.getByRole("region", { name: "จัดการทางเลี่ยงแยกฝั่ง" }).isVisible());
    await page.close();
    console.log("Packaged owner route verified at", viewport.width);
  }
  assert.deepEqual(failures, []);
  assert.equal(draftCalls, 0);
} finally {
  await browser?.close();
  server.close();
}
