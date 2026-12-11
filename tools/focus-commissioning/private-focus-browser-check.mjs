import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";

const browser=await chromium.launch();
const origin="https://localhost:41958";
const context=await browser.newContext({ignoreHTTPSErrors:true});
const select=(page)=>page.getByLabel("คำแนะนำปัจจุบัน");
const lat=(page)=>page.getByLabel("ละติจูด");
const lon=(page)=>page.getByLabel("ลองจิจูด");
const open=async (page,query="") => {
  await page.goto(origin+"/admin"+query);
  await page.locator("summary").click();
  await select(page).selectOption("1");
};
try {
  const unauth=await context.newPage();
  await unauth.goto(origin+"/admin?unauthorized=1");
  const denied=await unauth.evaluate(async () => (await fetch("/functions/v1/hdms-owner-private-focus",{
    method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer unscoped-fixture"},
    body:JSON.stringify({action:"SAVE",command:{scope:{routeId:"fixture-browser",direction:"FORWARD"},
      change:{number:1,coordinate:[101.001,6],slotVersion:0,contextFingerprint:"0".repeat(64)}}})
  })).status);
  assert.equal(denied,403);
  await expect(unauth.locator("summary")).toHaveCount(0);

  const forward=await context.newPage(), reverse=await context.newPage(), stale=await context.newPage();
  await Promise.all([open(forward),open(reverse,"?direction=REVERSE"),open(stale)]);
  await expect(lon(forward)).toHaveValue("");
  await lat(forward).fill("6"); await lon(forward).fill("101.001");
  await forward.getByRole("button",{name:"บันทึกจุดนี้"}).click();
  await expect(forward.getByRole("status")).toHaveText("บันทึกจุดนี้แล้ว");

  await lat(stale).fill("6"); await lon(stale).fill("101.0012");
  await stale.getByRole("button",{name:"บันทึกจุดนี้"}).click();
  await expect(stale.getByRole("status")).toHaveText("ข้อมูลเปลี่ยน กรุณาเลือกจุดจากข้อมูลล่าสุด");

  await expect(lon(reverse)).toHaveValue("");
  await lat(reverse).fill("6"); await lon(reverse).fill("101.0012");
  await reverse.getByRole("button",{name:"บันทึกจุดนี้"}).click();
  await expect(reverse.getByRole("status")).toHaveText("บันทึกจุดนี้แล้ว");

  const independent=await browser.newContext({ignoreHTTPSErrors:true});
  const read=await independent.newPage();
  await open(read);
  await expect(lon(read)).toHaveValue("101.001");
  await open(read,"?direction=REVERSE");
  await expect(lon(read)).toHaveValue("101.0012");
  await independent.close();
  console.log("Focus Chromium -> authorized HTTPS fixture -> PostgreSQL save/reopen: PASS");
} finally { await browser.close(); }
