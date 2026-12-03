import { expect, test } from "@playwright/test";
import { selectValue } from "./helpers/select-value";

test("split guidance exposes one focused, editable field for the selected direction", async ({ page, baseURL, isMobile }, testInfo) => {
  test.skip(process.env.NEXT_PUBLIC_HDMS_DIVIDED_DETOUR_AGGREGATE !== "1");
  const origin = new URL(baseURL!).origin;
  const writeCalls: string[] = [];
  const routing: string[] = [];
  await page.route("**/*", r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
  await page.route("**/api/local-split-detour-drafts/", r => {
    writeCalls.push(r.request().postDataJSON().action);
    return r.abort();
  });
  await page.route(/\/functions\/v1\/hdms-api\/?$/, r => r.fulfill({ json: {
    updatedAt: "2026-11-26T07:00:00.000Z", floodRoutes: [], detourRoutes: [], highwayLayers: [], offices: [],
    timelineUpdates: [], mitigationProjects: [], systemSettings: { name: "ทดสอบแผนที่", org: "ทดสอบ", phone: "1586" },
  } }));
  await page.route(/\/route\/v1\/driving\//, r => {
    const path = decodeURIComponent(new URL(r.request().url()).pathname.split("/").at(-1)!);
    routing.push(path);
    const coordinates = path.split(";").map(pair => pair.split(",").map(Number));
    return r.fulfill({ json: { code: "Ok", routes: [{ distance: 1500, duration: 120,
      geometry: { type: "LineString", coordinates }, legs: [] }] } });
  });
  await page.goto(`${process.env.BASE_PATH ?? ""}/admin/`);
  await page.getByRole("button", { name: "ทางเลี่ยง", exact: true }).click();
  await selectValue(page, { name: "รูปแบบเส้นทางเลี่ยง", exact: true }).selectOption("DIVIDED");
  const form=page.getByRole("region",{name:"ทางเลี่ยงแยกฝั่งสำหรับเจ้าหน้าที่",exact:true});
  await expect(form.getByRole("heading",{name:"ทางเลี่ยงแยกฝั่ง",exact:true})).toBeVisible();
  await expect(form.getByRole("heading",{name:"จัดการทางเลี่ยงแยกฝั่ง",exact:true})).toBeVisible();
  await expect(form.getByRole("heading",{name:/ร่าง|พรีวิว|ทดลอง/})).toHaveCount(0);
  await expect(form.getByRole("button",{name:"เปิดรายการร่างแยกฝั่ง",exact:true})).toBeVisible();
  await page.emulateMedia({colorScheme:"light"});
  const entry=page.getByRole("button",{name:"ขวาทาง · B → A",exact:true});
  if (isMobile) await entry.tap(); else await entry.click();
  const panel=page.getByRole("region",{name:"แผงแก้ไขทิศ B → A",exact:true});
  const activateControl = async (button:import("@playwright/test").Locator) => isMobile ? button.tap() : button.click();
  const point=panel.getByRole("group",{name:"เลือกจุดเพื่อกรอกข้อมูลภาพ",exact:true});
  await expect(point.getByRole("button",{name:"จุด B (ต้นทาง)",exact:true})).toHaveAttribute("aria-pressed","true");
  await expect(panel.getByRole("textbox",{name:/^ต้นทาง A/})).toHaveCount(0);
  await expect(panel.getByRole("button",{name:"เลือกจุด B",exact:true})).toBeVisible();
  await expect(panel.getByRole("button",{name:"เลือกจุด A",exact:true})).toBeVisible();
  if(isMobile && process.env.HDMS_SPLIT_REFERENCE_SCREENSHOT==="1"){
    await expect(page.getByText("ล้างเส้นทางร่างและแบบฟอร์มแล้ว",{exact:true})).toBeHidden({timeout:8000});
    await panel.getByRole("button",{name:"เลือกจุด B",exact:true}).scrollIntoViewIfNeeded();
    await page.screenshot({path:testInfo.outputPath("split-mobile-ordered-points.png"),animations:"disabled"});
  }
  for(const title of ["จัดการเส้นบนแผนที่","หาแนวเส้นทางอัตโนมัติ","แนวเส้นบนแผนที่","เครื่องมือปรับจุดดัดเส้น","ย้อนกลับและคืนแนวเส้น"]){
    await expect(panel.getByRole("group",{name:title,exact:true})).toBeVisible();
  }
  if(process.env.NEXT_PUBLIC_HDMS_SPLIT_DETOUR_METADATA==="1"){
    const coord = (name:string) => panel.getByRole("textbox",{name,exact:true});
    await expect(coord("ละติจูดรูปปลายทาง A")).toHaveCount(0);
    await coord("ละติจูดรูปต้นทาง B").fill("6.93");
    await coord("ลองจิจูดรูปต้นทาง B").fill("101.33");
    await activateControl(point.getByRole("button",{name:"จุด A (ปลายทาง)",exact:true}));
    await expect(coord("ละติจูดรูปปลายทาง A")).toHaveValue("");
    await expect(coord("ละติจูดรูปต้นทาง B")).toHaveCount(0);
    await coord("ละติจูดรูปปลายทาง A").fill("6.94");
    await coord("ลองจิจูดรูปปลายทาง A").fill("101.34");
    await activateControl(point.getByRole("button",{name:"จุด B (ต้นทาง)",exact:true}));
    await expect(coord("ละติจูดรูปต้นทาง B")).toHaveValue("6.93");
    await expect(coord("ลองจิจูดรูปต้นทาง B")).toHaveValue("101.33");
    const travel=panel.getByRole("group",{name:"เวลา สภาพทาง และลิงก์นำทาง · B → A",exact:true});
    await expect(travel.getByLabel("เวลาเดินทาง (นาที)",{exact:true})).toHaveCount(1);
    await expect(travel.getByLabel("สภาพผิวทาง",{exact:true})).toHaveCount(1);
    await expect(travel.getByLabel("Google Maps URL ที่เจ้าหน้าที่อนุมัติ",{exact:true})).toHaveCount(1);
  }
  await expect(panel.getByRole("button",{name:"บันทึกทิศ B → A",exact:true})).toBeVisible();
  await expect(panel.getByRole("button",{name:"บันทึกทิศ A → B",exact:true})).toHaveCount(0);
  const active=panel.getByRole("group",{name:"คำแนะนำสำหรับประชาชน · B → A",exact:true});
  await expect(panel.getByRole("group",{name:"คำแนะนำสำหรับประชาชน · A → B",exact:true})).toHaveCount(0);
  await expect(active.getByRole("textbox")).toHaveCount(1);
  await expect(active.getByRole("button")).toHaveCount(1);
  const generate=active.getByRole("button",{name:"วิเคราะห์คำแนะนำ",exact:true});
  await expect(generate).toBeDisabled();
  await panel.getByRole("textbox",{name:/^ต้นทาง B/}).fill("6.9, 101.3");
  await panel.getByRole("textbox",{name:/^ปลายทาง A/}).fill("6.91, 101.31");
  await panel.getByRole("button",{name:"ใช้เส้นตรงระหว่างหมุด",exact:true}).click();
  await generate.click();
  const advice=active.getByRole("textbox",{name:"คำแนะนำการเดินทางทิศนี้"});
  await expect(advice).toHaveValue(/ขับไปตามทางเลี่ยง/);
  await advice.fill("เจ้าหน้าที่ทดสอบแก้คำแนะนำเฉพาะขากลับ");
  await expect(advice).toHaveValue("เจ้าหน้าที่ทดสอบแก้คำแนะนำเฉพาะขากลับ");
  expect(routing).toContain("101.3,6.9;101.31,6.91");
  expect(writeCalls).toEqual([]);
  if (isMobile && process.env.NEXT_PUBLIC_HDMS_SPLIT_DETOUR_METADATA==="1") {
    const google=panel.getByLabel("Google Maps URL ที่เจ้าหน้าที่อนุมัติ",{exact:true});
    const footer=panel.getByRole("group",{name:"บันทึกและยกเลิกฝั่งนี้",exact:true});
    await expect(page.getByText("ล้างเส้นทางร่างและแบบฟอร์มแล้ว",{exact:true})).toBeHidden({timeout:8000});
    await google.scrollIntoViewIfNeeded();
    await expect(google).toBeInViewport();
    await google.click();
    const hit=await google.evaluate(el=>{const r=el.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===el;});
    expect(hit).toBe(true);
    await footer.scrollIntoViewIfNeeded();
    await expect(footer).toBeInViewport();
    const f=await footer.boundingBox(),g=await google.boundingBox();
    expect(f&&g&&g.y+g.height<=f.y).toBe(true);
    if(process.env.HDMS_SPLIT_REFERENCE_SCREENSHOT==="1"){
      await google.blur();
      await page.screenshot({path:testInfo.outputPath("split-mobile-travel-footer.png"),animations:"disabled"});
      await panel.getByText("คำแนะนำสำหรับประชาชน · B → A",{exact:true}).scrollIntoViewIfNeeded();
      await page.screenshot({path:testInfo.outputPath("split-mobile-direction-b-a.png"),animations:"disabled"});
    }
  }
  if (isMobile) {
    const footerButton=panel.getByRole("button",{name:"ยกเลิกการแก้ฝั่งนี้",exact:true});
    const selected=point.getByRole("button",{name:"จุด B (ต้นทาง)",exact:true});
    const contrast = (x:import("@playwright/test").Locator) => x.evaluate(el=>{
      const luminance=(v:string)=>v.match(/[0-9.]+/g)!.slice(0,3).map(Number)
        .map(n=>n/255).map(n=>n<=0.04045?n/12.92:((n+.055)/1.055)**2.4)
        .reduce((sum,n,i)=>sum+n*[.2126,.7152,.0722][i],0);
      const style=getComputedStyle(el), a=luminance(style.color), b=luminance(style.backgroundColor);
      return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
    });
    const theming=page.getByTitle("เปลี่ยนธีมพื้นที่จัดการ");
    for(const [label,theme] of [["ธีมสว่าง","light"],["ธีมมืด","dark"]]){
      await activateControl(theming);
      await activateControl(page.getByRole("button",{name:label,exact:true}));
      await expect(page.locator("[data-admin-theme]")).toHaveAttribute("data-admin-theme",theme);
      expect(await contrast(footerButton)).toBeGreaterThanOrEqual(4.5);
      expect(await contrast(selected)).toBeGreaterThanOrEqual(4.5);
    }
  }
  await activateControl(panel.getByRole("button",{name:"ยกเลิกการแก้ฝั่งนี้",exact:true}));
  await activateControl(form.getByRole("button",{name:"ซ้ายทาง · A → B",exact:true}));
  const other=page.getByRole("region",{name:"แผงแก้ไขทิศ A → B",exact:true});
  await expect(other.getByRole("button",{name:"จุด A (ต้นทาง)",exact:true})).toHaveAttribute("aria-pressed","true");
  await expect(other.getByRole("textbox",{name:/^ต้นทาง A/})).toHaveValue("");
  await expect(other.getByRole("textbox",{name:"คำแนะนำการเดินทางทิศนี้",exact:true})).toHaveValue("");
  await expect(panel).toHaveCount(0);
  expect(writeCalls).toEqual([]);
});
