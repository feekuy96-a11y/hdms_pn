import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { selectValue } from "./helpers/select-value";

const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO8Z6RYAAAAASUVORK5CYII=","base64");
const feed={updatedAt:"2026-11-26T07:00:00.000Z",floodRoutes:[],detourRoutes:[],highwayLayers:[],
  offices:[],timelineUpdates:[],mitigationProjects:[],systemSettings:{name:"แผนที่ทดสอบ",org:"ทดสอบ",phone:"1586"}};
test("isolated Supabase Storage signs and reopens four real synthetic images through the owner UI",async({page,baseURL,isMobile},info)=>{
  test.skip(process.env.HDMS_TEST_ACTUAL_SPLIT_STORAGE!=="1","requires disposable Supabase");
  test.setTimeout(90_000);
  const origin=new URL(baseURL!).origin;
  expect(origin).toBe("http://127.0.0.1:31903");
  await page.addInitScript(()=>{
    const nativeFetch=window.fetch.bind(window);
    window.fetch=async (input,init)=>{
      const response=await nativeFetch(input,init);
      const url=new URL(typeof input==="string"?input:input instanceof URL?input.href:input.url,location.href);
      if(url.origin===location.origin && url.pathname==="/hdms_pn/api/local-split-detour-drafts/" && response.status===502) {
        // Read a clone in the actual browser, not through CDP after the request ends.
        void response.clone().json().then(body=>{
          if(body?.error==="save_status_unknown_reopen")
            document.documentElement.dataset.hdmsQaLostCreateResult="save_status_unknown_reopen";
        }).catch(()=>{});
      }
      return response;
    };
  });
  const title="ร่างสมมุติแยกฝั่ง "+info.project.name;
  const hashes=new Set<string>();
  const approved=(start:string,end:string)=>"https://www.google.com/maps/dir/?"+new URLSearchParams({api:"1",origin:start,destination:end}).toString();
  const routeCalls:string[]=[];
  const writes:{action:string;direction?:string}[]=[];
  const creates:unknown[]=[];
  await page.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await page.route(/\/route\/v1\/driving\//,route=>{
    const places=decodeURIComponent(new URL(route.request().url()).pathname.split("/").at(-1)!);
    routeCalls.push(places);
    const coordinates=places.split(";").map(p=>p.split(",").map(Number));
    return route.fulfill({json:{code:"Ok",routes:[{distance:1500,duration:120,geometry:{type:"LineString",coordinates},legs:[]}]}});
  });
  await page.route(/\/functions\/v1\/hdms-api\/?$/,route=>route.fulfill({json:feed}));
  await page.route("**/api/local-split-detour-drafts/", route=>{
    expect(new URL(route.request().url()).origin).toBe(origin);
    const body=route.request().postDataJSON();
    if(typeof body.operationId==="string") writes.push({action:body.action,direction:body.direction});
    if(body.action==="createDraft") creates.push(body);
    return route.continue();
  });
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
  async function enter(withStalePreview=false){
    await page.goto("/hdms_pn/admin/"+(withStalePreview?"?preview=divided-detour":""));
    await page.getByRole("button",{name:"ทางเลี่ยง",exact:true}).click();
  }
  await enter(true);
  await selectValue(page,{name:"รูปแบบเส้นทางเลี่ยง",exact:true}).selectOption("DIVIDED");
  await page.locator("#detour-route-name-input").fill(title);
  const form=page.getByRole("region",{name:"ทางเลี่ยงแยกฝั่งสำหรับเจ้าหน้าที่"});
  const editor=form.getByRole("region",{name:"จัดการทางเลี่ยงแยกฝั่ง",exact:true});
  const sideName={"A → B":"ซ้ายทาง · A → B","B → A":"ขวาทาง · B → A"};
  await expect(editor.getByRole("button",{name:sideName["A → B"],exact:true})).toBeEnabled();
  await expect(editor.getByRole("button",{name:sideName["B → A"],exact:true})).toBeEnabled();
  await expect(page.getByRole("complementary",{name:"พรีวิวร่างทางเลี่ยง"})).toHaveCount(0);
  await expect(form.getByRole("button",{name:"สร้างร่างทางเลี่ยงแยกฝั่ง",exact:true})).toHaveCount(0);
  await expect(page.getByRole("button",{name:/บันทึกทางเลี่ยงเข้าสู่ระบบสารสนเทศ/})).toHaveCount(0);
  await expect(page.getByRole("textbox",{name:"พิกัดจุด A",exact:true})).toHaveCount(0);
  await expect(form.getByRole("heading",{name:"ทางเลี่ยงแยกฝั่ง",exact:true})).toBeVisible();
  await expect(editor.getByRole("heading",{name:"จัดการทางเลี่ยงแยกฝั่ง",exact:true})).toBeVisible();
  await expect(form.getByRole("heading",{name:/ร่าง|พรีวิว|ทดลอง/})).toHaveCount(0);
  await expect(form.getByRole("button",{name:"เปิดรายการร่างแยกฝั่ง",exact:true})).toBeVisible();
  expect(writes).toHaveLength(0);
  let movedReversePath: string | undefined;
  async function moveExistingVertex(panel: ReturnType<typeof editor.getByRole>, start:string, end:string) {
    // Keep a real native mouse/touch check in front of the disposable API/Storage Save.
    await panel.getByRole("button",{name:"คำนวณตามถนน",exact:true}).click();
    await expect(panel.getByRole("status")).toHaveText(/คำนวณแนวเส้นของทิศนี้แล้ว/);
    const beforeMidpointRoutes=routeCalls.length;
    await panel.getByRole("button",{name:"เพิ่มจุดกึ่งกลางอัตโนมัติ",exact:true}).click();
    await panel.getByText("กรอกพิกัดแนวเส้นเพิ่มเติม",{exact:true}).click();
    const path=panel.getByRole("textbox",{name:/^พิกัดแนวเส้น/});
    // Road mode seeds a verified interior point asynchronously, not on click.
    await expect.poll(()=>routeCalls.length).toBe(beforeMidpointRoutes+1);
    await expect.poll(async()=>(await path.inputValue()).trim().split("\n").length).toBe(3);
    const before=await path.inputValue();
    const beforeRoutes=routeCalls.length;
    const mapTab=page.getByRole("button",{name:"แผนที่ GIS",exact:true});
    if(isMobile) await mapTab.tap();
    const map=page.locator("[data-hdms-map]").first();
    const vertex=map.locator(".doh-vertex-handle",{has:page.locator('[style*="#0284c7"]')}).last();
    await expect(vertex).toBeVisible();
    const box=(await vertex.boundingBox())!;
    await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
    await page.mouse.wheel(0,-900);
    let point:{x:number;y:number}|null=null;
    await expect.poll(async()=>{
      point=await vertex.evaluate((node)=>{
        const r=node.getBoundingClientRect();
        const x=Math.round(r.x+r.width/2),y=Math.round(r.y+r.height/2);
        return r.width&&r.height&&node.contains(document.elementFromPoint(x,y)) ? {x,y} : null;
      });
      return point!==null;
    }).toBe(true);
    const {x,y}=point!;
    if(isMobile){
      const touch=await page.context().newCDPSession(page);
      try{
        await touch.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y,id:1}]});
        for(const scale of [0.3,0.65,1]){
          await touch.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:Math.round(x+24*scale),y:Math.round(y-30*scale),id:1}]});
        }
        await touch.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
      }finally{await touch.detach();}
    }else{
      await page.mouse.move(x,y);
      await page.mouse.down();
      await page.mouse.move(x+24,y-30,{steps:6});
      await page.mouse.up();
    }
    await expect.poll(()=>routeCalls.length).toBe(beforeRoutes+1);
    if(isMobile) await page.getByRole("button",{name:"ฟอร์มข้อมูล",exact:true}).tap();
    await expect(path).not.toHaveValue(before);
    const after=await path.inputValue();
    const points=after.trim().split("\n");
    expect(points).toHaveLength(3);
    const coord=(str:string)=>str.split(",").map(Number);
    expect(coord(points[0])).toEqual(coord(start));
    expect(coord(points[2])).toEqual(coord(end));
    expect(coord(points[1])).not.toEqual(coord(before.trim().split("\n")[1]));
    movedReversePath=after;
  }
  async function save(side:"A → B"|"B → A",start:string,end:string){
    await editor.getByRole("button",{name:sideName[side],exact:true}).click();
    const panel=editor.getByRole("region",{name:"แผงแก้ไขทิศ "+side,exact:true});
    await panel.getByRole("textbox",{name:/^ต้นทาง/}).fill(start);
    await panel.getByRole("textbox",{name:/^ปลายทาง/}).fill(end);
    await panel.getByRole("button",{name:"ใช้เส้นตรงระหว่างหมุด"}).click();
    if(side==="B → A") await moveExistingVertex(panel,start,end);
    const adviceGroup=panel.getByRole("group",{name:"คำแนะนำสำหรับประชาชน · "+side,exact:true});
    await expect(adviceGroup.getByRole("textbox")).toHaveCount(1);
    await adviceGroup.getByRole("button",{name:"วิเคราะห์คำแนะนำ",exact:true}).click();
    const guidance=panel.getByRole("textbox",{name:"คำแนะนำการเดินทางทิศนี้"});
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
    const saveSide=panel.getByRole("button",{name:"บันทึกทิศ "+side,exact:true});
    if (side==="B → A") {
      expect(writes).toHaveLength(0);
      const firstResponse=page.waitForResponse(res=>res.url()===origin+"/hdms_pn/api/local-split-detour-drafts/" &&
        res.request().postDataJSON()?.action==="createDraft");
      await saveSide.click();
      const rejected=await firstResponse;
      expect(rejected.status(),"QA-local post-commit lost result status").toBe(502);
      await expect(page.locator("html")).toHaveAttribute("data-hdms-qa-lost-create-result","save_status_unknown_reopen");
      await expect(panel.getByRole("alert")).toBeVisible();
      expect(writes.map(x=>x.action)).toEqual(["createDraft"]);
    }
    await saveSide.click();
    await expect(panel).toHaveCount(0);
    if (side==="B → A") {
      expect(creates).toHaveLength(2);
      expect(creates[0]).toEqual(creates[1]);
      expect(writes).toEqual([{action:"createDraft",direction:undefined},{action:"createDraft",direction:undefined},
        {action:"saveDraftDirection",direction:"ba"}]);
      await expect(form.getByText("เปิดร่าง: "+title,{exact:true})).toBeVisible();
    }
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
    const panel=editor.getByRole("region",{name:"แผงแก้ไขทิศ "+side,exact:true});
    await expect(panel.getByRole("img",{name:/รูปที่บันทึกไว้/})).toHaveCount(2);
    const reverse=side==="B → A";
    if(reverse){
      expect(movedReversePath).toBeDefined();
      await panel.getByText("กรอกพิกัดแนวเส้นเพิ่มเติม",{exact:true}).click();
      await expect(panel.getByRole("textbox",{name:/^พิกัดแนวเส้น/})).toHaveValue(movedReversePath!);
    }
    await expect(panel.getByLabel("สภาพผิวทาง")).toHaveValue(reverse?"คอนกรีต":"ลาดยาง");
    await expect(panel.getByLabel("เวลาเดินทาง (นาที)")).toHaveValue(reverse?"9":"12");
    await expect(panel.getByLabel("Google Maps URL ที่เจ้าหน้าที่อนุมัติ")).toHaveValue(reverse
      ?approved("6.9000, 101.3000","6.9100, 101.3100"):approved("6.9200, 101.3200","6.9300, 101.3300"));
    await expect(panel.getByRole("textbox",{name:"คำแนะนำการเดินทางทิศนี้"})).toHaveValue(new RegExp("ตรวจทิศ "+side));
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
  const reversePanel=editor.getByRole("region",{name:"แผงแก้ไขทิศ B → A",exact:true});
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
  const forwardPanel=editor.getByRole("region",{name:"แผงแก้ไขทิศ A → B",exact:true});
  await expect(forwardPanel.getByLabel("เวลาเดินทาง (นาที)",{exact:true})).toHaveValue("12");
  await expect(forwardPanel.getByRole("img",{name:/รูปที่บันทึกไว้/})).toHaveCount(2);
  expect(routeCalls).toEqual(expect.arrayContaining(["101.3,6.9;101.31,6.91","101.32,6.92;101.33,6.93"]));
});
