import { mockHdmsRead } from "./hdms-read-fixture";
import { expect, test } from "@playwright/test";

const root = `${process.env.BASE_PATH ?? ""}/`;
const enabled = Boolean(process.env.NEXT_PUBLIC_HDMS_LONGDO_PLACES_KEY?.trim());
const popupName = "ค้นหาสถานที่และดูชื่อพื้นที่";
const region = "ต.บาราเฮาะ อ.เมืองปัตตานี จ.ปัตตานี";

test.beforeEach(async ({ page }) => { await mockHdmsRead(page); });

test("public map keeps Longdo place lookup opt-in at build time",async ({page})=>{
  test.skip(enabled,"Build without the browser key");
  await page.goto(root);
  await expect(page.getByRole("group",{name:"เครื่องมือแผนที่"})).toBeVisible();
  await expect(page.getByRole("button",{name:"ค้นหาสถานที่ Longdo",exact:true})).toHaveCount(0);
});

test("Longdo search and explicit reverse lookup preserve the operational map",async ({page,isMobile})=>{
  test.skip(!enabled,"Build with a fixture key");
  test.setTimeout(55_000);
  if (isMobile) await page.setViewportSize({width:320,height:568});
  let searches=0, reverse=0, fail=false;
  const reversePoints:string[] = [];
  let releaseSecondLookup!: () => void;
  const secondLookup = new Promise<void>(resolve => { releaseSecondLookup = resolve; });
  await page.route(/https:\/\/(?:ms\.longdo\.com|(?:[a-z]+\.)?tile\.openstreetmap\.org)\//,r=>
    r.fulfill({contentType:"image/svg+xml",body:'<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#e4e9df"/></svg>'}));
  const longName = "โรงพยาบาลปัตตานี (ทดสอบ) อาคารบริการการแพทย์เฉพาะทางและศูนย์ประสานงานผู้ป่วยนอกเมืองปัตตานี";
  const cors={"access-control-allow-origin":"*"};
  await page.route("https://search.longdo.com/mapsearch/json/search?**",r=>{
    searches++;
    return r.fulfill({json:{data:[{id:"pattani",name:longName,address:"ถนนหนองจิก ตำบลสะบารัง อำเภอเมืองปัตตานี จังหวัดปัตตานี",lon:101.249,lat:6.869},{id:"second",name:"สถานพยาบาลอีกแห่ง",lon:101.25,lat:6.86}]},headers:cors});
  });
  await page.route("https://api.longdo.com/map/services/address?**",async r=>{
    const requestNumber = ++reverse;
    const params = new URL(r.request().url()).searchParams;
    reversePoints.push(`${params.get("lon")},${params.get("lat")}`);
    if (requestNumber === 1) await new Promise(resolve => setTimeout(resolve, 4_500));
    if (requestNumber === 2) await secondLookup;
    return r.fulfill({status:fail?429:200,json:{province:"จ.ปัตตานี",district:"อ.เมืองปัตตานี",subdistrict:"ต.บาราเฮาะ"},headers:cors});
  });
  await page.goto(root);
  const trigger=page.getByRole("button",{name:"ค้นหาสถานที่ Longdo",exact:true});
  await trigger.click();
  const dialog=page.getByRole("dialog",{name:popupName});
  const form=dialog.getByRole("searchbox",{name:"ชื่อสถานที่"});
  await form.fill("โรงพยาบาลปัตตานี");
  expect(searches).toBe(0);
  await dialog.getByRole("button",{name:"ค้นหา",exact:true}).click();
  const result=dialog.getByRole("button",{name:/โรงพยาบาลปัตตานี \(ทดสอบ\)/});
  await expect(result).toBeVisible();
  expect(searches).toBe(1);
  const checkRows = async ()=>{
    const row = await result.boundingBox();
    const sub = await dialog.getByRole("button",{name:/สถานพยาบาลอีกแห่ง/}).boundingBox();
    expect(row?.width).toBeGreaterThan(220);
    expect(sub?.y).toBeGreaterThanOrEqual((row?.y??0)+(row?.height??0));
    const overflow = await dialog.evaluate(el=>el.scrollWidth>el.clientWidth);
    expect(overflow).toBe(false);
  };
  await checkRows();
  if(isMobile){
    await page.setViewportSize({width:390,height:740});
    await checkRows();
    await page.setViewportSize({width:320,height:568});
  }
  await result.click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".hdms-longdo-selected-point")).toHaveCount(1);
  await trigger.click();
  expect(reverse).toBe(0);
  if (isMobile) await dialog.getByRole("button",{name:"ใช้กึ่งกลางแผนที่",exact:true}).click();
  else {
    await dialog.getByRole("button",{name:"เลือกจุดบนแผนที่",exact:true}).click();
    await expect(page.getByText("แตะพื้นที่ว่างบนแผนที่เพื่อดูชื่อพื้นที่")).toBeVisible();
    expect(reverse).toBe(0);
    const canvas = page.locator(".hdms-map-canvas");
    const box = await canvas.boundingBox();
    if (!box) throw new Error("map canvas missing");
    const x = box.x+350, y = box.y+270;
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(x+42,y+16,{steps:6});
    await page.mouse.up();
    // Some browsers suppress this click; force the follow-up to cover those that emit it.
    await canvas.dispatchEvent("click",{clientX:x+42,clientY:y+16,button:0});
    await expect(dialog).toBeHidden();
    expect(reverse).toBe(0);
    await expect(page.getByText("แตะพื้นที่ว่างบนแผนที่เพื่อดูชื่อพื้นที่")).toBeVisible();
    await canvas.click({position:{x:350,y:270}});
  }
  await expect(dialog.getByText(/^พิกัด /)).toBeVisible();
  await expect(dialog.getByText(/กำลังดึงชื่อพื้นที่/)).toBeVisible();
  await expect(dialog.getByText(region,{exact:true})).toBeVisible({timeout:9_000});
  await expect(page.locator(".hdms-longdo-selected-point")).toHaveCount(1);
  expect(reverse).toBe(1);
  fail=true;
  const useCenter = dialog.getByRole("button",{name:"ใช้กึ่งกลางแผนที่",exact:true});
  try {
    await useCenter.click();
    await expect.poll(() => reverse).toBe(2);
    await useCenter.click();
  } finally {
    releaseSecondLookup();
  }
  await expect(dialog.getByText(/Longdo Map ยังไม่ส่งชื่อพื้นที่/)).toBeVisible();
  expect(reverse).toBe(2);
  const pointLabel = await dialog.getByText(/^พิกัด /).innerText();
  fail=false;
  await dialog.getByRole("button",{name:"ลองดึงชื่อพื้นที่อีกครั้ง",exact:true}).click();
  await expect(dialog.getByText(pointLabel,{exact:true})).toBeVisible();
  await expect(dialog.getByText(region,{exact:true})).toBeVisible();
  expect(reversePoints[2]).toBe(reversePoints[1]);
  await dialog.getByRole("button",{name:"ปิดค้นหาสถานที่"}).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".hdms-longdo-selected-point")).toHaveCount(0);
  await expect(trigger).toBeFocused();

  await trigger.click();
  await dialog.getByRole("button",{name:"ใช้กึ่งกลางแผนที่",exact:true}).click();
  await expect(page.locator(".hdms-longdo-selected-point")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.locator(".hdms-longdo-selected-point")).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await page.getByRole("button",{name:"เลเยอร์",exact:true}).click();
  const layers=page.getByRole("region",{name:"เลเยอร์และสัญลักษณ์แผนที่"});
  await expect(layers).toBeVisible();
  await layers.getByRole("combobox",{name:"เลือกแผนที่ฐาน",exact:true}).selectOption("road");
  await expect(trigger).toHaveCount(0);
  await expect(page.locator(".hdms-longdo-selected-point")).toHaveCount(0);
  if(!await layers.isVisible()) await page.getByRole("button",{name:"เลเยอร์",exact:true}).click();
  await layers.getByRole("combobox",{name:"เลือกแผนที่ฐาน",exact:true}).selectOption("longdo");
  await expect(trigger).toBeVisible();
});


test("a delayed Longdo keyword result can still arrive with one request",async ({page})=>{
  test.skip(!enabled,"Build with a fixture key");
  test.setTimeout(45_000);
  let calls=0;
  await page.route("https://search.longdo.com/mapsearch/json/search?**",async route=>{
    calls++;
    await new Promise(resolve=>setTimeout(resolve,13_000));
    await route.fulfill({headers:{"access-control-allow-origin":"*"},json:{data:[{
      id:"slow",name:"โรงพยาบาลปัตตานี ตอบช้า",lon:101.249,lat:6.869,
    }]}});
  });
  await page.goto(root);
  await page.getByRole("button",{name:"ค้นหาสถานที่ Longdo",exact:true}).click();
  const dialog=page.getByRole("dialog",{name:popupName});
  await dialog.getByRole("searchbox",{name:"ชื่อสถานที่"}).fill("โรงพยาบาลปัตตานี");
  const submit=dialog.getByRole("button",{name:"ค้นหา",exact:true});
  await submit.click();
  await expect(submit).toBeDisabled();
  await expect(dialog.getByRole("status")).toContainText("กำลังรอผลจากคำค้นเดิม",{timeout:11_000});
  await expect(dialog.getByRole("button",{name:/โรงพยาบาลปัตตานี ตอบช้า/})).toBeVisible({timeout:10_000});
  expect(calls).toBe(1);
});
