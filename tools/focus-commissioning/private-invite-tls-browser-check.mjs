import assert from "node:assert/strict";
import { chromium, webkit, expect } from "@playwright/test";

const origin = "https://localhost:41959";
const pageUrl = origin + "/admin/focus/";
const token = process.env.FOCUS_TEST_TOKEN;
assert.ok(/^hfi1_[A-Za-z0-9_-]{43}$/.test(token ?? ""));
const link = (direction="FORWARD",route="fixture-browser") => pageUrl + "#rid="+route+"&d="+direction+"&invite="+token;
const formStatus = (page,text) => expect(page.getByRole("status").filter({hasText:text})).toBeVisible();
const denied = "ลิงก์นี้หมดอายุ ถูกเพิกถอน หรือใช้ไม่ได้กับทิศนี้";
const lon = (page) => page.getByLabel("ลองจิจูด");
const open = async (page) => {
  await page.goto(link());
  await page.locator("summary").click();
  await page.getByLabel("คำแนะนำปัจจุบัน").selectOption("1");
  assert.equal(page.url(), pageUrl);
  assert.deepEqual(await page.evaluate(()=>[localStorage.length,sessionStorage.length]),[0,0]);
};

if (process.argv[2] === "revoked") {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ignoreHTTPSErrors:true});
    await page.goto(link());
    await formStatus(page,denied);
    await expect(page.locator("summary")).toHaveCount(0);
    console.log("Revoked invite refused by real database after save: PASS");
  } finally { await browser.close(); }
} else {
  const chrome = await chromium.launch();
  try {
    const context = await chrome.newContext({ignoreHTTPSErrors:true});
    const wrongDirection=await context.newPage(), wrongRoute=await context.newPage();
    await wrongDirection.goto(link("REVERSE")); await formStatus(wrongDirection,denied);
    await wrongRoute.goto(link("FORWARD","fixture-b")); await formStatus(wrongRoute,denied);
    const first=await context.newPage(), stale=await context.newPage();
    await Promise.all([open(first),open(stale)]);
    await expect(lon(first)).toHaveValue("");
    await first.getByLabel("ละติจูด").fill("6"); await lon(first).fill("101.001");
    await first.getByRole("button",{name:"บันทึกจุดนี้"}).click();
    await formStatus(first,"บันทึกจุดนี้แล้ว");
    await stale.getByLabel("ละติจูด").fill("6"); await lon(stale).fill("101.0012");
    await stale.getByRole("button",{name:"บันทึกจุดนี้"}).click();
    await formStatus(stale,"ข้อมูลเปลี่ยน กรุณาเลือกจุดจากข้อมูลล่าสุด");
  } finally { await chrome.close(); }

  const safari = await webkit.launch();
  try {
    const page = await safari.newPage({viewport:{width:390,height:844},ignoreHTTPSErrors:true});
    await open(page);
    await expect(lon(page)).toHaveValue("101.001");
    console.log("Chromium save and stale denial; WebKit reopened through HTTPS and PostgreSQL TLS: PASS");
  } finally { await safari.close(); }
}
