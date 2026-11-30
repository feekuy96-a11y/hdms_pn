import { expect,test } from "@playwright/test";

const base=process.env.BASE_PATH||"";
const system={updatedAt:"2026-11-30T00:00:00.000Z",floodRoutes:[],detourRoutes:[],highwayLayers:[],offices:[],
  timelineUpdates:[],mitigationProjects:[],systemSettings:{name:"ระบบทดสอบ",org:"ปัตตานี",phone:"1586"}};
const endpoint="**/rest/v1/doh_public_road_closure_notices?**";
const active={id:"a09e8612-a66c-46bc-aaf6-a006af98875d",route_label:"ทล. 43 ประกาศทดสอบ",start_label:"กม. 0+000",end_label:"กม. 1+000",direction:"BOTH",
  notice:"โปรดใช้เส้นทางอื่น",line:[[101.233,6.811],[101.244,6.815]],
  published_at:new Date(Date.now()-3600_000).toISOString(),expires_at:new Date(Date.now()+3600_000).toISOString()};
const hidden=(route_label:string,extra:Record<string,unknown>)=>({...active,route_label,...extra});

test("citizen lists only live public closures and opens their read-only map",async({page,baseURL,isMobile})=>{
  const traffic:string[]=[];
  const origin=new URL(baseURL!).origin;
  await page.route("**/*",async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin===origin)return route.continue();
    if(url.pathname.endsWith("/functions/v1/hdms-api"))return route.fulfill({json:system});
    if(url.pathname.endsWith("/doh_public_road_closure_notices")){
      traffic.push(req.method());
      expect(req.method()).toBe("GET");
      expect(req.headers().authorization).toBeUndefined();
      expect(url.searchParams.get("select")).toBe("id,route_label,start_label,end_label,direction,notice,line,published_at,expires_at");
      return route.fulfill({json:[
        {...active,private_note:"ห้ามเผยแพร่",photo:"https://example.invalid/private.jpg"},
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
  expect(traffic).toEqual([]);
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
  const map=dialog.getByTestId("local-closure-map");
  await expect(map).toBeVisible();
  await expect(map.locator(".doh-draft-endpoint")).toHaveCount(2);
  await expect(map.locator(".leaflet-marker-draggable")).toHaveCount(0);
  await expect(dialog.getByRole("button",{name:"ซ่อนแผนที่"})).toHaveAttribute("aria-expanded","true");
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(trigger).toBeFocused();
  expect(traffic).toEqual(["GET"]);
});

test("citizen distinguishes an unavailable feed from an empty published list",async({page})=>{
  await page.route("**/functions/v1/hdms-api",route=>route.fulfill({json:system}));
  let attempts=0;
  await page.route(endpoint,route=>++attempts===1?route.fulfill({status:503,json:{}}):route.fulfill({json:[]}));
  await page.goto(base+"/");
  await page.getByRole("button",{name:"ประกาศปิดการจราจร",exact:true}).click();
  const dialog=page.getByRole("dialog",{name:"ประกาศปิดการจราจร"});
  await expect(dialog.getByRole("alert")).toContainText("ตรวจสอบประกาศล่าสุดไม่ได้");
  await dialog.getByRole("button",{name:"ลองอีกครั้ง"}).click();
  await expect(dialog.getByRole("status")).toContainText("ไม่พบประกาศปิดการจราจรที่กำลังมีผล");
  await expect(dialog.getByTestId("local-closure-map")).toHaveCount(0);
});
