import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { selectValue } from "./helpers/select-value";

const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO8Z6RYAAAAASUVORK5CYII=","base64");
const feed={updatedAt:"2026-11-26T07:00:00.000Z",floodRoutes:[],detourRoutes:[],highwayLayers:[],
  offices:[],timelineUpdates:[],mitigationProjects:[],systemSettings:{name:"แผนที่ทดสอบ",org:"ทดสอบ",phone:"1586"}};
test("isolated Supabase Storage signs and reopens four real synthetic images through the owner UI",async({page,baseURL},info)=>{
  test.skip(process.env.HDMS_TEST_ACTUAL_SPLIT_STORAGE!=="1","requires disposable Supabase");
  test.setTimeout(90_000);
  const origin=new URL(baseURL!).origin;
  const title="ร่างสมมุติแยกฝั่ง "+info.project.name;
  const hashes=new Set<string>();
  await page.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await page.route(/\/functions\/v1\/hdms-api\/?$/,route=>route.fulfill({json:feed}));
  await page.route("**/storage/v1/object/sign/hdms-split-detour-drafts-private/**",async route=>{
    const signed=new URL(route.request().url());
    expect(signed.origin).toBe("https://split-storage-fixture.supabase.co");
    const real=await route.fetch({url:"http://127.0.0.1:54321"+signed.pathname+signed.search,maxRedirects:0});
    expect(real.ok()).toBe(true);
    const bytes=await real.body();
    expect(bytes.subarray(0,8)).toEqual(png.subarray(0,8));
    hashes.add(createHash("sha256").update(bytes).digest("hex"));
    return route.fulfill({response:real});
  });
  async function enter(){
    await page.goto("/hdms_pn/admin/");
    await page.getByRole("button",{name:"ทางเลี่ยง",exact:true}).click();
  }
  await enter();
  await selectValue(page,{name:"รูปแบบเส้นทางเลี่ยง",exact:true}).selectOption("DIVIDED");
  await page.locator("#detour-route-name-input").fill(title);
  const form=page.getByRole("region",{name:"ร่างทางเลี่ยงแยกฝั่งสำหรับเจ้าหน้าที่"});
  await form.getByRole("button",{name:"สร้างร่างทางเลี่ยงแยกฝั่ง"}).click();
  await expect(form.getByText("เปิดร่าง: "+title,{exact:true})).toBeVisible();
  const editor=form.getByRole("region",{name:"แก้ร่างทางเลี่ยงแยกฝั่ง",exact:true});
  await editor.getByLabel(/ฝั่งถนนจริงของทิศ/).selectOption("left");
  const sideName={"A → B":"ซ้ายทาง · A → B","B → A":"ขวาทาง · B → A"};
  async function save(side:"A → B"|"B → A",start:string,end:string){
    await editor.getByRole("button",{name:sideName[side],exact:true}).click();
    const panel=editor.getByRole("region",{name:"แผงแก้ร่างทิศ "+side,exact:true});
    await panel.getByRole("textbox",{name:/^ต้นทาง/}).fill(start);
    await panel.getByRole("textbox",{name:/^ปลายทาง/}).fill(end);
    await panel.getByRole("button",{name:"ใช้เส้นตรงระหว่างหมุดเป็นแนวร่าง"}).click();
    const photos=panel.locator('input[type="file"]');
    await expect(photos).toHaveCount(2);
    for(let i=0;i<2;i++)await photos.nth(i).setInputFiles({name:"fixture-"+i+".png",mimeType:"image/png",
      buffer:Buffer.concat([png,Buffer.from("synthetic "+side+" "+i)])});
    await panel.getByRole("button",{name:"บันทึกทิศ "+side,exact:true}).click();
    await expect(panel).toHaveCount(0);
  }
  await save("B → A","6.9000, 101.3000","6.9100, 101.3100");
  await enter();
  await form.getByRole("button",{name:"เปิดรายการร่างแยกฝั่ง"}).click();
  await form.getByRole("button",{name:title,exact:true}).click();
  await expect(page.locator("#detour-route-name-input")).toHaveValue(title);
  await save("A → B","6.9200, 101.3200","6.9300, 101.3300");
  // Both signed pairs must download from Storage after reopen, not from file previews.
  for(const side of ["B → A","A → B"] as const){
    await editor.getByRole("button",{name:sideName[side],exact:true}).click();
    const panel=editor.getByRole("region",{name:"แผงแก้ร่างทิศ "+side,exact:true});
    await expect(panel.getByRole("img",{name:/รูปที่บันทึกไว้/})).toHaveCount(2);
    await panel.getByRole("button",{name:"ยกเลิกการแก้ฝั่งนี้",exact:true}).click();
  }
  await expect.poll(()=>hashes.size).toBe(4);
});
