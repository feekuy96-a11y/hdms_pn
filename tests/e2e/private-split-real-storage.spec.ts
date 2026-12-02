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
  const approved=(start:string,end:string)=>"https://www.google.com/maps/dir/?"+new URLSearchParams({api:"1",origin:start,destination:end}).toString();
  const routeCalls:string[]=[];
  await page.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await page.route(/\/route\/v1\/driving\//,route=>{
    const places=decodeURIComponent(new URL(route.request().url()).pathname.split("/").at(-1)!);
    routeCalls.push(places);
    const coordinates=places.split(";").map(p=>p.split(",").map(Number));
    return route.fulfill({json:{code:"Ok",routes:[{distance:1500,duration:120,geometry:{type:"LineString",coordinates},legs:[]}]}});
  });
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
    await panel.getByRole("button",{name:"วิเคราะห์คำแนะนำ",exact:true}).click();
    const guidance=panel.getByRole("textbox",{name:"คำแนะนำการเดินทางทิศนี้ (ร่าง)"});
    await expect(guidance).toHaveValue(/ขับไปตามทางเลี่ยง/);
    await guidance.fill((await guidance.inputValue())+"\nตรวจทิศ "+side);
    await panel.getByLabel("สภาพผิวทาง").fill(side==="B → A"?"คอนกรีต":"ลาดยาง");
    await panel.getByLabel("เวลาเดินทาง (นาที)").fill(side==="B → A"?"9":"12");
    await panel.getByLabel("Google Maps URL ที่เจ้าหน้าที่อนุมัติ").fill(approved(start,end));
    await panel.getByText(/พิกัดรูปและพื้นที่ต้นทาง/).click();
    const startInfo=panel.getByRole("group",{name:/ข้อมูลต้นทาง/});
    await startInfo.getByRole("button",{name:/ใช้พิกัดหมุดต้นทาง/}).click();
    await startInfo.getByLabel("ตำบล").fill("ตำบล "+side);
    await startInfo.getByLabel("อำเภอ").fill("อำเภอทดสอบ");
    await startInfo.getByLabel("จังหวัด").fill("ปัตตานี");
    const photos=panel.locator('input[type="file"][aria-label^="รูป"]');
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
    const reverse=side==="B → A";
    await expect(panel.getByLabel("สภาพผิวทาง")).toHaveValue(reverse?"คอนกรีต":"ลาดยาง");
    await expect(panel.getByLabel("เวลาเดินทาง (นาที)")).toHaveValue(reverse?"9":"12");
    await expect(panel.getByLabel("Google Maps URL ที่เจ้าหน้าที่อนุมัติ")).toHaveValue(reverse
      ?approved("6.9000, 101.3000","6.9100, 101.3100"):approved("6.9200, 101.3200","6.9300, 101.3300"));
    await expect(panel.getByRole("textbox",{name:"คำแนะนำการเดินทางทิศนี้ (ร่าง)"})).toHaveValue(new RegExp("ตรวจทิศ "+side));
    await panel.getByText(/พิกัดรูปและพื้นที่ต้นทาง/).click();
    const startInfo=panel.getByRole("group",{name:/ข้อมูลต้นทาง/});
    await expect(startInfo.getByLabel("ตำบล")).toHaveValue("ตำบล "+side);
    await expect(startInfo.getByLabel("อำเภอ")).toHaveValue("อำเภอทดสอบ");
    await expect(startInfo.getByLabel("จังหวัด")).toHaveValue("ปัตตานี");
    await expect(startInfo.getByLabel(/พิกัดรูปต้นทาง/)).toHaveValue(reverse?"6.9, 101.3":"6.92, 101.32");
    await panel.getByRole("button",{name:"ยกเลิกการแก้ฝั่งนี้",exact:true}).click();
  }
  await expect.poll(()=>hashes.size).toBe(4);
  // Clearing optional fields must not delete signed photos or touch the other direction.
  await editor.getByRole("button",{name:sideName["B → A"],exact:true}).click();
  const reversePanel=editor.getByRole("region",{name:"แผงแก้ร่างทิศ B → A",exact:true});
  for(const name of ["เวลาเดินทาง (นาที)","สภาพผิวทาง","Google Maps URL ที่เจ้าหน้าที่อนุมัติ"])
    await reversePanel.getByLabel(name,{exact:true}).fill("");
  await reversePanel.getByText(/พิกัดรูปและพื้นที่ต้นทาง/).click();
  const reverseStart=reversePanel.getByRole("group",{name:/ข้อมูลต้นทาง/});
  for(const name of ["ตำบล","อำเภอ","จังหวัด","พิกัดรูปต้นทาง B (ละติจูด, ลองจิจูด)"])
    await reverseStart.getByLabel(name,{exact:true}).fill("");
  await reversePanel.getByRole("button",{name:"บันทึกทิศ B → A",exact:true}).click();
  await expect(reversePanel).toHaveCount(0);
  await enter();
  await form.getByRole("button",{name:"เปิดรายการร่างแยกฝั่ง"}).click();
  await form.getByRole("button",{name:title,exact:true}).click();
  await editor.getByRole("button",{name:sideName["B → A"],exact:true}).click();
  await expect(reversePanel.getByRole("img",{name:/รูปที่บันทึกไว้/})).toHaveCount(2);
  await expect(reversePanel.getByLabel("เวลาเดินทาง (นาที)",{exact:true})).toHaveValue("");
  await reversePanel.getByText(/พิกัดรูปและพื้นที่ต้นทาง/).click();
  await expect(reversePanel.getByRole("group",{name:/ข้อมูลต้นทาง/}).getByLabel("ตำบล",{exact:true})).toHaveValue("");
  await reversePanel.getByRole("button",{name:"ยกเลิกการแก้ฝั่งนี้",exact:true}).click();
  await editor.getByRole("button",{name:sideName["A → B"],exact:true}).click();
  const forwardPanel=editor.getByRole("region",{name:"แผงแก้ร่างทิศ A → B",exact:true});
  await expect(forwardPanel.getByLabel("เวลาเดินทาง (นาที)",{exact:true})).toHaveValue("12");
  await expect(forwardPanel.getByRole("img",{name:/รูปที่บันทึกไว้/})).toHaveCount(2);
  expect(routeCalls).toEqual(expect.arrayContaining(["101.3,6.9;101.31,6.91","101.32,6.92;101.33,6.93"]));
});
