import { expect,test } from "@playwright/test";

const base=process.env.BASE_PATH||"";
const system={updatedAt:"2026-11-30T00:00:00.000Z",floodRoutes:[],detourRoutes:[],highwayLayers:[],offices:[],
  timelineUpdates:[],mitigationProjects:[],systemSettings:{name:"ระบบทดสอบ",org:"ปัตตานี",phone:"1586"}};
const endpoint="**/rest/v1/doh_public_road_closure_notices?**";
const active={id:"a09e8612-a66c-46bc-aaf6-a006af98875d",route_label:"ทล. 43 ประกาศทดสอบ",start_label:"กม. 0+000",end_label:"กม. 1+000",direction:"BOTH",
  notice:"โปรดใช้เส้นทางอื่น",line:[[101.233,6.811],[101.237,6.817],[101.244,6.815]],
  published_at:new Date(Date.now()-3600_000).toISOString(),expires_at:new Date(Date.now()+3600_000).toISOString()};
const hidden=(route_label:string,extra:Record<string,unknown>)=>({...active,route_label,...extra});

test("citizen lists only live public closures and opens their read-only map",async({page,baseURL,isMobile})=>{
  const traffic:string[]=[];
  const photoRequests:string[]=[];
  const photoA="https://lh3.googleusercontent.com/d/fixture_closure_a";
  const photoB="https://lh3.googleusercontent.com/d/fixture_closure_b";
  const privatePhoto="https://example.invalid/private.jpg";
  const origin=new URL(baseURL!).origin;
  await page.route("**/*",async route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.url()===privatePhoto)photoRequests.push(privatePhoto);
    if(req.url()===photoA||req.url()===photoB){
      photoRequests.push(req.url());
      return route.fulfill({contentType:"image/png",body:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNg+M8AAAICAQB7CYF4AAAAAElFTkSuQmCC","base64")});
    }
    if(url.origin===origin)return route.continue();
    if(url.pathname.endsWith("/functions/v1/hdms-api"))return route.fulfill({json:system});
    if(url.pathname.endsWith("/doh_public_road_closure_notices")){
      traffic.push(req.method());
      expect(req.method()).toBe("GET");
      expect(req.headers().authorization).toBeUndefined();
      expect(url.searchParams.get("select")).toBe("id,route_label,start_label,end_label,direction,notice,line,published_at,expires_at");
      return route.fulfill({json:[
        {...active,private_note:"ห้ามเผยแพร่",photo:privatePhoto,start_photo_url:photoA,end_photo_url:photoB},
        hidden("ฉบับร่าง",{published_at:null}),
        hidden("ประกาศอนาคต",{published_at:new Date(Date.now()+60_000).toISOString()}),
        hidden("ประกาศหมดอายุ",{expires_at:new Date(Date.now()-60_000).toISOString()}),
        hidden("ประกาศถูกถอน",{revoked_at:new Date().toISOString()}),
        hidden("ประกาศพิกัดผิด",{line:[[6,101],[6,102]]}),
      ]});
    }
    if(/auth\/v1|doh_road_closure_records|storage\/v1/.test(url.pathname)) traffic.push(url.pathname);
    return route.abort();
  });
  if(isMobile)await page.setViewportSize({width:320,height:568});
  await page.goto(base+"/?closure-view=EV-LOCAL");
  const trigger=page.getByRole("complementary",{name:"สรุปสถานการณ์บนแผนที่"}).getByRole("button",{name:"ประกาศปิดการจราจร",exact:true});
  await expect(trigger).toBeVisible();
  expect(traffic).toEqual(["GET"]);
  await trigger.click();
  const dialog=page.getByRole("dialog",{name:"ประกาศปิดการจราจร"});
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("heading",{name:active.route_label})).toBeVisible();
  await expect(dialog.getByText("กม. 0+000 ถึง กม. 1+000")).toBeVisible();
  for(const text of ["ฉบับร่าง","ประกาศอนาคต","ประกาศหมดอายุ","ประกาศถูกถอน","ประกาศพิกัดผิด","ห้ามเผยแพร่"]){
    await expect(dialog.getByText(text,{exact:true})).toHaveCount(0);
  }
  await expect(dialog.locator("form, input, textarea, img[src*=private]")).toHaveCount(0);
  await dialog.getByRole("button",{name:"ดูช่วงปิดบนแผนที่"}).click();
  const map=dialog.getByTestId("public-closure-map");
  await expect(map).toBeVisible();
  await expect(map.locator(".hdms-published-closure-line")).toHaveAttribute("stroke","#c2410c");
  await expect(map.locator(".hdms-published-closure-line")).toHaveAttribute("d",/^M[^ML]+L[^ML]+L[^ML]+$/);
  const first=map.getByRole("button",{name:"ต้นทาง กม. 0+000",exact:true});
  const last=map.getByRole("button",{name:"ปลายทาง กม. 1+000",exact:true});
  await expect(first).toBeVisible();
  await expect(last).toBeVisible();
  await expect(map.locator(".hdms-published-closure-endpoint svg")).toHaveCount(2);
  await expect(map.locator(".hdms-published-closure-endpoint small")).toHaveText(["A","B"]);
  await expect(map.locator(".hdms-published-closure-outline")).toHaveAttribute("stroke","#fff");
  await expect(map.locator(".doh-draft-endpoint")).toHaveCount(0);
  // With this published [lon,lat] fixture the start is west of the end.
  expect((await first.boundingBox())!.x).toBeLessThan((await last.boundingBox())!.x);
  expect(photoRequests).toEqual([]);
  if(isMobile) await first.tap(); else await first.click();
  await expect(map.locator(".leaflet-popup-content")).toHaveText("ต้นทาง กม. 0+000");
  await expect(map.getByRole("img",{name:"รูปจุดเริ่มปิดทาง A"})).toHaveAttribute("src",photoA);
  await expect.poll(()=>photoRequests).toEqual([photoA]);
  await map.locator(".leaflet-popup-close-button").click();
  if(isMobile)await last.tap();else await last.press("Enter");
  {
    await expect(map.locator(".leaflet-popup-content")).toHaveText("ปลายทาง กม. 1+000");
    await expect(map.getByRole("img",{name:"รูปจุดสิ้นสุดปิดทาง B"})).toHaveAttribute("src",photoB);
    await expect.poll(()=>photoRequests).toEqual([photoA,photoB]);
    await map.locator(".leaflet-popup-close-button").click();
  }
  await expect(map.locator(".leaflet-marker-draggable")).toHaveCount(0);
  await expect(dialog.getByRole("button",{name:/กรอกข้อมูล|ปักจุด|หาแนวถนน|บันทึกข้อมูล|นำเข้าเป็น Draft|โหลดร่าง|แก้ไข/})).toHaveCount(0);
  await expect(dialog.getByText(/รายละเอียดเพิ่มเติม|จุดสังเกต|แนบรูปจุด|ห้ามเผยแพร่/)).toHaveCount(0);
  await expect(dialog.locator("form, input, textarea, img[src*=private]")).toHaveCount(0);
  await expect(dialog.getByRole("button",{name:"ซ่อนแผนที่"})).toHaveAttribute("aria-expanded","true");
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(trigger).toBeFocused();
  expect(traffic).toEqual(["GET"]);
});

test("closure button appears on publication and disappears after withdrawal without a reload",async({page})=>{
  await page.route("**/functions/v1/hdms-api",route=>route.fulfill({json:system}));
  let notices:unknown[]=[];
  let attempts=0;
  await page.route(endpoint,route=>{ attempts++;return route.fulfill({json:notices}); });
  await page.clock.install({time:new Date()});
  await page.goto(base+"/");
  const trigger=page.getByRole("button",{name:"ประกาศปิดการจราจร",exact:true});
  await expect.poll(()=>attempts).toBe(1);
  await expect(trigger).toHaveCount(0);
  notices=[active];
  await page.clock.fastForward(31_000);
  await expect(trigger).toBeVisible();
  await trigger.click();
  const dialog=page.getByRole("dialog",{name:"ประกาศปิดการจราจร"});
  await expect(dialog.getByRole("heading",{name:active.route_label})).toBeVisible();
  notices=[];
  await page.clock.fastForward(31_000);
  await expect(dialog.getByRole("status")).toContainText("ไม่พบประกาศปิดการจราจรที่กำลังมีผล");
  await dialog.getByRole("button",{name:"ปิดประกาศปิดการจราจร",exact:true}).click();
  await expect(trigger).toHaveCount(0);
});

test("closure button hides when the last notice expires even if the feed is unavailable",async({page})=>{
  await page.route("**/functions/v1/hdms-api",route=>route.fulfill({json:system}));
  let unavailable=false;
  await page.route(endpoint,route=>unavailable
    ?route.fulfill({status:503,json:{}})
    :route.fulfill({json:[{...active,expires_at:new Date(Date.now()+90_000).toISOString()}]}));
  await page.clock.install({time:new Date()});
  await page.goto(base+"/");
  const trigger=page.getByRole("button",{name:"ประกาศปิดการจราจร",exact:true});
  await expect(trigger).toBeVisible();
  await trigger.click();
  unavailable=true;
  await page.clock.fastForward(31_000);
  const dialog=page.getByRole("dialog",{name:"ประกาศปิดการจราจร"});
  await expect(dialog.getByRole("alert")).toContainText("ตรวจสอบประกาศล่าสุดไม่ได้");
  await expect(dialog.getByRole("heading",{name:active.route_label})).toBeVisible();
  await page.clock.fastForward(65_000);
  await expect(dialog.getByRole("heading",{name:active.route_label})).toHaveCount(0);
  await dialog.getByRole("button",{name:"ปิดประกาศปิดการจราจร",exact:true}).click();
  await expect(trigger).toHaveCount(0);
});

test("closure button is not shown until a live notice can be verified",async({page})=>{
  await page.route("**/functions/v1/hdms-api",route=>route.fulfill({json:system}));
  let attempts=0;
  await page.route(endpoint,route=>++attempts===1
    ?route.fulfill({status:503,json:{}})
    :route.fulfill({json:[active]}));
  await page.clock.install({time:new Date()});
  await page.goto(base+"/");
  const trigger=page.getByRole("button",{name:"ประกาศปิดการจราจร",exact:true});
  await expect.poll(()=>attempts).toBe(1);
  await expect(trigger).toHaveCount(0);
  await page.clock.fastForward(31_000);
  await expect(trigger).toBeVisible();
});
