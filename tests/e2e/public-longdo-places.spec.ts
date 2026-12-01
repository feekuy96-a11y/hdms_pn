import { expect, test } from "@playwright/test";

const root = `${process.env.BASE_PATH ?? ""}/`;
const enabled = Boolean(process.env.NEXT_PUBLIC_HDMS_LONGDO_PLACES_KEY?.trim());
const popupName = "ค้นหาสถานที่และดูชื่อพื้นที่";
const region = "ต.บาราเฮาะ อ.เมืองปัตตานี จ.ปัตตานี";

test("public map keeps Longdo place lookup opt-in at build time",async ({page})=>{
  test.skip(enabled,"Build without the browser key");
  await page.goto(root);
  await expect(page.getByRole("group",{name:"เครื่องมือแผนที่"})).toBeVisible();
  await expect(page.getByRole("button",{name:"ค้นหาสถานที่ Longdo",exact:true})).toHaveCount(0);
});

test("Longdo search and explicit reverse lookup preserve the operational map",async ({page,isMobile})=>{
  test.skip(!enabled,"Build with a fixture key");
  if (isMobile) await page.setViewportSize({width:320,height:568});
  let searches=0, reverse=0, fail=false;
  const cors={"access-control-allow-origin":"*"};
  await page.route("https://search.longdo.com/mapsearch/json/search?**",r=>{
    searches++;
    return r.fulfill({json:{data:[{id:"pattani",name:"โรงพยาบาลปัตตานี (ทดสอบ)",lon:101.249,lat:6.869}]},headers:cors});
  });
  await page.route("https://api.longdo.com/map/services/address?**",r=>{
    reverse++;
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
  await result.click();
  await expect(dialog).toBeHidden();
  await trigger.click();
  expect(reverse).toBe(0);
  if (isMobile) await dialog.getByRole("button",{name:"ใช้กึ่งกลางแผนที่",exact:true}).click();
  else {
    await dialog.getByRole("button",{name:"เลือกจุดบนแผนที่",exact:true}).click();
    await expect(page.getByText("แตะพื้นที่ว่างบนแผนที่เพื่อดูชื่อพื้นที่")).toBeVisible();
    expect(reverse).toBe(0);
    await page.locator(".hdms-map-canvas").click({position:{x:350,y:270}});
  }
  await expect(dialog.getByText(region,{exact:true})).toBeVisible();
  expect(reverse).toBe(1);
  fail=true;
  await dialog.getByRole("button",{name:"ใช้กึ่งกลางแผนที่",exact:true}).click();
  await expect(dialog.getByText(/ติดต่อ Longdo Map ไม่ได้/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await page.getByRole("button",{name:"เลเยอร์",exact:true}).click();
  await expect(page.getByRole("region",{name:"เลเยอร์และสัญลักษณ์แผนที่"})).toBeVisible();
});
