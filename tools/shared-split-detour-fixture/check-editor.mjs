import { chromium } from "playwright";
import assert from "node:assert/strict";
const url = new URL(process.env.HDMS_SPLIT_FIXTURE_URL ?? "http://127.0.0.1:39188/shared-split-fixture/");
if (url.origin !== "http://127.0.0.1:39188" || url.pathname !== "/shared-split-fixture/") throw new Error("Local split fixture only");
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE,
    args:["--no-sandbox","--no-proxy-server","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1"],
  });
  try {
    for (const viewport of [{width:1024,height:768},{width:390,height:844}]) {
      const page = await browser.newPage({viewport});
      const saves = [];
      await page.route("**/shared-split-fixture-response", async r => {
        const body = r.request().postDataJSON(); saves.push(body);
        if(saves.length===1) return r.fulfill({status:409,body:"{}"});
        if(saves.length===2) return r.fulfill({status:200,json:{direction:"reverse",revision:1}});
        await r.fulfill({status:200,json:{direction:body.direction,revision:body.expectedRevision+1}});
      });
      await page.goto(url.href,{timeout:60000});
      await page.getByRole("combobox").selectOption("left");
      await page.getByRole("button",{name:/ซ้ายทาง.*A → B/}).click();
      await page.getByRole("button",{name:"บันทึกทิศนี้",exact:true}).click();
      await page.getByText(/ยังไม่บันทึกการแก้ไขของคุณ/).waitFor();
      assert.equal(await page.getByRole("textbox",{name:/^ต้นทาง A /}).inputValue(),"6, 101");
      await page.getByRole("button",{name:"บันทึกทิศนี้",exact:true}).click();
      await page.getByText(/ยังไม่บันทึกการแก้ไขของคุณ/).waitFor();
      assert.equal(await page.getByRole("button",{name:"บันทึกทิศนี้",exact:true}).count(),1);
      await page.getByRole("button",{name:"บันทึกทิศนี้",exact:true}).click();
      await page.getByRole("button",{name:"บันทึกทิศนี้",exact:true}).waitFor({state:"detached"});
      await page.getByRole("button",{name:/ขวาทาง.*B → A/}).click();
      assert.equal(await page.getByRole("textbox",{name:/^ต้นทาง B /}).inputValue(),"6.03, 101.03");
      await page.getByRole("button",{name:"บันทึกทิศนี้",exact:true}).click();
      await page.getByRole("button",{name:"บันทึกทิศนี้",exact:true}).waitFor({state:"detached"});
      assert.deepEqual(saves.map(s=>[s.direction,s.expectedRevision]),[["forward",0],["forward",0],["forward",0],["reverse",4]]);
      console.log(viewport.width+"px: rejects 409 and wrong-direction receipt; saves correct independent revisions");
      await page.close();
    }
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
