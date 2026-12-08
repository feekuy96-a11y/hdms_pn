import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { chromium, webkit } from "playwright";

const ui = "https://hdms-invite.example";
// Synthetic browser fixture: the API route is intercepted, never the live project.
const api = "https://supabase-invite.example";
const token = "hfi1_" + randomBytes(32).toString("base64url");
const bundle = readFileSync(process.argv[2], "utf8");
const url = ui + "/admin/focus/";
const scope = {routeId:"fixture-b",direction:"FORWARD"};
const state = {status:"ready",scope,slotVersion:0,stale:false,
  contextFingerprint:"a".repeat(64),steps:[{number:1,instruction:"เลี้ยวซ้าย"}],turns:[]};
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch({headless:true});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844}});
    let apiCalls = 0, saved = 0, expired = false;
    await page.route(ui + "/**", async route => {
      assert.ok(!route.request().url().includes(token));
      await route.fulfill(route.request().url().endsWith("fixture.js")
        ? {contentType:"application/javascript",body:bundle}
        : {contentType:"text/html",body:'<meta charset="utf-8"><div id="focus-invite-fixture"></div><script src="/fixture.js"></script>'});
    });
    await page.route(api + "/**", async route => {
      const headers = {"Access-Control-Allow-Origin":ui,"Access-Control-Allow-Methods":"POST, OPTIONS",
        "Access-Control-Allow-Headers":"authorization, content-type","Cache-Control":"private, no-store"};
      if(route.request().method()==="OPTIONS") return route.fulfill({status:204,headers});
      apiCalls++;
      assert.equal(new URL(route.request().url()).search,"");
      assert.equal(route.request().headers().referer,undefined);
      assert.equal(route.request().headers().authorization,"Bearer "+token);
      const body = route.request().postDataJSON();
      if(expired) return route.fulfill({status:403,headers,json:{status:"denied"}});
      assert.deepEqual(body.scope??body.command.scope,scope);
      if(body.action==="SAVE"){
        saved++; assert.equal(body.command.change.slotVersion,state.slotVersion);
        state.slotVersion++;state.turns=[{number:1,coordinate:body.command.change.coordinate}];
        return route.fulfill({status:200,headers,json:{status:"saved",slotVersion:state.slotVersion}});
      }
      return route.fulfill({status:200,headers,json:state});
    });
    const withInvite = url + "#rid=fixture-b&d=FORWARD&invite=" + token;
    await page.goto("about:blank");
    await page.goto(withInvite);
    await page.getByText("บันทึกจุดเลี้ยวหรือกลับรถ · A → B").click();
    assert.equal(page.url(),url);
    assert.deepEqual(await page.evaluate(()=>[localStorage.length,sessionStorage.length]),[0,0]);
    await page.getByLabel("คำแนะนำปัจจุบัน").selectOption("1");
    await page.getByLabel("ละติจูด").fill("6");
    await page.getByLabel("ลองจิจูด").fill("101.001");
    await page.getByRole("button",{name:"บันทึกจุดนี้"}).click();
    await page.getByText("บันทึกจุดนี้แล้ว",{exact:true}).waitFor();
    assert.equal(saved,1);
    await page.goto("about:blank");
    await page.goto(withInvite);
    await page.getByText("บันทึกจุดเลี้ยวหรือกลับรถ · A → B").click();
    await page.getByLabel("คำแนะนำปัจจุบัน").selectOption("1");
    assert.equal(await page.getByLabel("ลองจิจูด").inputValue(),"101.001");
    expired=true;
    await page.goto("about:blank");
    await page.goto(withInvite);
    await page.getByText("ลิงก์นี้หมดอายุ ถูกเพิกถอน หรือใช้ไม่ได้กับทิศนี้").waitFor();
    const before=apiCalls;
    await page.goto("about:blank");
    await page.goto(url);
    await page.getByText("ลิงก์นี้ใช้ไม่ได้ กรุณาเปิดจากข้อความที่ได้รับ").waitFor();
    assert.equal(apiCalls,before);
    assert.equal(saved,1);
    console.log(engine.name()+": fragment scrub, save/reopen, expiry UI and no-login PASS");
  } finally { await browser.close(); }
}
