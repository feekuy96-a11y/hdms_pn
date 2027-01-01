import { expect, test } from "@playwright/test";
import { createHandler } from "../../supabase/functions/hdms-split-test-workspace/handler.mjs";

test("shared split edit refreshes an already-open read-only map without overwriting the sibling", async ({ page, context, browser, baseURL }) => {
  test.skip(process.env.NEXT_PUBLIC_HDMS_SPLIT_TEST_HOSTED !== "1", "Isolated split workspace build only");
  if (!baseURL) throw new Error("test base URL required");
  const origin = new URL(baseURL).origin;
  const rows: Record<string, {revision:number; value:{start:string;end:string;path:string;turns?:Array<{point:string;kind:string}>}}> = {};
  const handler = createHandler(origin, (input: Record<string, string | number | object>) => {
    const direction = input.p_direction as string;
    if (input.p_op === "save") {
      const revision = (rows[direction]?.revision ?? 0) + 1;
      if (input.p_expected !== revision - 1) return Response.json({}, {status:409});
      rows[direction] = {revision,value:input.p_value as typeof rows[string]["value"]};
      return Response.json({direction,revision});
    }
    return Response.json(input.p_op === "display"
      ? Object.fromEntries(Object.entries(rows).map(([side,{value:{start,end,path,turns}}]) => [side,{start,end,path,turns}]))
      : rows);
  });
  const intercept = async (ctx: typeof context) => {
    await ctx.route("**/functions/v1/hdms-split-test-workspace*", async route => {
      const req = route.request();
      const response = await handler(new Request(req.url(), {
        method:req.method(),headers:{...req.headers(),origin},
        body:req.postData() ?? undefined,
      }));
      await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
    });
  };
  await intercept(context);
  const snapped = ["6.85, 101.49", "6.852, 101.497", "6.86, 101.5"];
  let snapCalls = 0;
  await page.route("**/rest/v1/rpc/doh_snap_line_rpc", async route => {
    snapCalls += 1;
    expect(route.request().postDataJSON()).toEqual({
      p_a_lng: 101.49, p_a_lat: 6.85, p_b_lng: 101.5, p_b_lat: 6.86, p_max_m: 250,
    });
    await route.fulfill({ json: { found: true, geojson: {
      type: "LineString", coordinates: [[101.49, 6.85], [101.497, 6.852], [101.5, 6.86]],
    } } });
  });
  const edit = new URL(`${process.env.BASE_PATH ?? ""}/admin/?workspace=test&tool=split`, baseURL);
  const other = await browser.newContext();
  try {
    await intercept(other);
    const display = await other.newPage();
    // Model a second device with a visible map while the editor is active.
    await display.addInitScript(() => Object.defineProperty(document, "hidden", { configurable: true, value: false }));
    const displayUrl = new URL(`${process.env.BASE_PATH ?? ""}/detour-map/`, baseURL);
    await display.goto(displayUrl.href);
    await expect(display.getByRole("heading", { name: "แผนที่ทางเลี่ยงแยกทิศ" })).toBeVisible();
    await expect(display.getByRole("main")).not.toContainText(/จำลอง|ตัวอย่าง|ทดสอบ|ร่าง|ทดลอง|พรีวิว/);
    await expect(display.getByRole("button",{name:"ซูมเข้า"})).toBeVisible();
    const forward = display.locator(".doh-draft-endpoint");
    const reverse = display.locator(".doh-draft-rev-endpoint");
    await expect(forward).toHaveCount(0);
    await expect(reverse).toHaveCount(0);
    await page.goto(edit.href);
    await page.getByText("แก้ทางเลี่ยงแยกฝั่ง", {exact:true}).waitFor();
    await expect(page.getByRole("main")).not.toContainText(/จำลอง|ตัวอย่าง|ทดสอบ|ร่าง|ทดลอง|พรีวิว/);
    await page.getByRole("combobox").selectOption("left");
    await page.getByRole("button",{name:/ซ้ายทาง.*A → B/}).click();
    await expect(page.getByRole("main")).not.toContainText(/จำลอง|ตัวอย่าง|ทดสอบ|ร่าง|ทดลอง|พรีวิว/);
    await page.getByRole("textbox",{name:/^ต้นทาง A /}).fill("6.85, 101.49");
    await page.getByRole("textbox",{name:/^ปลายทาง B /}).fill("6.86, 101.50");
    const tools = page.getByRole("group", { name: "เครื่องมือปรับจุดดัดเส้น" });
    const history = page.getByRole("group", { name: "ย้อนกลับและคืนแนวเส้น" });
    await tools.getByRole("button", { name: "เพิ่มจุดกึ่งกลางอัตโนมัติ", exact: true }).click();
    await history.getByRole("button", { name: "ย้อนกลับ", exact: true }).click();
    await history.getByRole("button", { name: "ทำซ้ำ", exact: true }).click();
    await page.locator("summary").filter({ hasText: /^กรอกพิกัดแนวเส้นเพิ่มเติม$/ }).click();
    await expect(page.getByRole("textbox", { name: /^แนวเส้น / })).toHaveValue(/\n[^\n]+\n/);
    expect(snapCalls).toBe(0);
    await page.getByRole("button", { name: "คำนวณตามถนน", exact: true }).click();
    await expect(page.getByRole("textbox", { name: /^แนวเส้น / })).toHaveValue(snapped.join("\n"));
    expect(snapCalls).toBe(1);
    expect(Object.keys(rows)).toEqual([]);
    await expect(forward).toHaveCount(0);
    await page.getByRole("button",{name:"เพิ่มจุดเลี้ยว"}).click();
    await page.getByRole("textbox",{name:"พิกัดจุดเลี้ยวที่ 1"}).fill("6.855, 101.495");
    await page.getByRole("button",{name:"บันทึกทิศนี้",exact:true}).click();
    await expect(page.getByText("บันทึกทิศนี้แล้ว",{exact:true})).toHaveCount(1);
    expect(rows.forward.value.path).toBe(snapped.join("\n"));
    await expect(forward).toHaveCount(2, { timeout: 10000 });
    await expect(reverse).toHaveCount(0);
    await page.getByRole("button",{name:/ขวาทาง.*B → A/}).click();
    await expect(page.getByRole("main")).not.toContainText(/จำลอง|ตัวอย่าง|ทดสอบ|ร่าง|ทดลอง|พรีวิว/);
    await page.getByRole("textbox",{name:/^ต้นทาง B /}).fill("6.87, 101.51");
    await page.getByRole("textbox",{name:/^ปลายทาง A /}).fill("6.83, 101.47");
    await page.getByRole("button",{name:"เพิ่มจุดเลี้ยว"}).click();
    await page.getByRole("combobox",{name:"ชนิดจุดที่ 1"}).selectOption("uturn");
    await page.getByRole("textbox",{name:"พิกัดจุดเลี้ยวที่ 1"}).fill("6.84, 101.48");
    await page.getByRole("button",{name:"บันทึกทิศนี้",exact:true}).click();
    await expect(page.getByText("บันทึกทิศนี้แล้ว",{exact:true})).toHaveCount(2);
    await expect(reverse).toHaveCount(2, { timeout: 10000 });
    await expect(forward).toHaveCount(2);
    await display.getByRole("button", { name: "โฟกัส A → B" }).click();
    await expect(display.locator(".hdms-draft-detour-turn")).toHaveCount(1);
    await expect(display.getByRole("list",{name:"รายการจุดเลี้ยว"})).toHaveText("เลี้ยวซ้าย");
    await expect(reverse).toHaveCount(0);
    await display.getByRole("button", { name: "โฟกัส B → A" }).click();
    await expect(display.locator(".hdms-draft-detour-turn")).toHaveCount(1);
    await expect(display.getByRole("list",{name:"รายการจุดเลี้ยว"})).toHaveText("กลับรถ");
    await expect(forward).toHaveCount(0);
    await expect(display.locator(".leaflet-marker-draggable")).toHaveCount(0);
    await expect(display.getByText("แก้ทางเลี่ยงแยกฝั่ง", { exact: true })).toHaveCount(0);
    // Another editor has saved this direction since the current tab loaded it.
    rows.forward = { ...rows.forward, revision: 2 };
    const reverseBeforeConflict = structuredClone(rows.reverse);
    await page.getByRole("button", { name: /ซ้ายทาง.*A → B/ }).click();
    await page.getByRole("textbox", { name: /^ต้นทาง A / }).fill("6.851, 101.491");
    await page.getByRole("button", { name: "บันทึกทิศนี้", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "มีการบันทึกทิศนี้จากอีกหน้าหนึ่งแล้ว" })).toBeVisible();
    await expect(page.getByRole("textbox", { name: /^ต้นทาง A / })).toHaveValue("6.851, 101.491");
    expect(rows.forward.revision).toBe(2);
    expect(rows.reverse).toEqual(reverseBeforeConflict);
    const reader = await other.newPage();
    await reader.goto(edit.href);
    await reader.getByText("แก้ทางเลี่ยงแยกฝั่ง", {exact:true}).waitFor();
    await reader.getByRole("combobox").selectOption("left");
    await reader.getByRole("button",{name:/ซ้ายทาง.*A → B/}).click();
    await expect(reader.getByRole("textbox",{name:/^ต้นทาง A /})).toHaveValue("6.85, 101.49");
    await reader.locator("summary").filter({ hasText: /^กรอกพิกัดแนวเส้นเพิ่มเติม$/ }).click();
    await expect(reader.getByRole("textbox", { name: /^แนวเส้น / })).toHaveValue(snapped.join("\n"));
    await reader.getByRole("button",{name:"ยกเลิกการแก้ฝั่งนี้",exact:true}).click();
    await reader.getByRole("button",{name:/ขวาทาง.*B → A/}).click();
    await expect(reader.getByRole("textbox",{name:/^ต้นทาง B /})).toHaveValue("6.87, 101.51");
    await expect(reader.getByRole("combobox",{name:"ชนิดจุดที่ 1"})).toHaveValue("uturn");
    await expect(reader.getByRole("textbox",{name:"พิกัดจุดเลี้ยวที่ 1"})).toHaveValue("6.84, 101.48");
  } finally { await other.close(); }
});

test("invite opens saved endpoint photos only in invited browser", async ({page,context,browser,baseURL}) => {
  test.skip(process.env.NEXT_PUBLIC_HDMS_SPLIT_TEST_HOSTED !== "1", "Isolated split workspace build only");
  if (!baseURL) throw new Error("test base URL required");
  const invite="a".repeat(43), path=`${process.env.BASE_PATH ?? ""}/admin/?workspace=test&tool=split`;
  const row={forward:{revision:1,value:{start:"6.85, 101.49",end:"6.86, 101.5",path:"6.85, 101.49\n6.86, 101.5"}}};
  let reads=0;
  const saved=Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAACAAIDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDzKiiivFP0w//Z","base64");
  const intercept=async(ctx: typeof context) => ctx.route("**/functions/v1/hdms-split-test-workspace*",async route=>{
    const req=route.request(), isMedia=new URL(req.url()).search==="?media=1";
    const cors={"Access-Control-Allow-Origin":new URL(baseURL).origin,"Access-Control-Allow-Headers":"content-type,authorization",
      "Access-Control-Allow-Methods":"GET,POST,OPTIONS"};
    if(req.method()==="OPTIONS"){await route.fulfill({status:204,headers:cors});return;}
    if (!isMedia) {await route.fulfill({headers:cors,json:row});return;}
    expect(req.headers().authorization).toBe("Bearer "+invite);
    const input=req.postDataJSON();
    if (input.action==="read") {
      reads++;
      expect(input.direction).toBe("forward");
      await route.fulfill({headers:cors,contentType:"image/jpeg",body:saved});return;
    }
    if (input.action==="save") {
      expect(input.photos).toEqual({start:null,end:"keep"});
      expect(input.revision).toBe(1);
      await route.fulfill({headers:cors,json:{direction:"forward",revision:2}});return;
    }
    await route.fulfill({headers:cors,json:{allowed:true}});
  });
  const openDirection=async(p: typeof page,url: string) => {
    await p.goto(url);
    await p.getByRole("combobox").selectOption("left");
    await p.getByRole("button",{name:/ซ้ายทาง.*A → B/}).click();
  };
  await intercept(context);
  const second=await browser.newContext();
  try {
    await intercept(second);
    const reader=await second.newPage();
    await openDirection(reader,new URL(path,baseURL).href);
    await expect(reader.locator("input[type=file]")).toHaveCount(0);
    expect(reads).toBe(0);
    await openDirection(page,new URL(path+"#invite="+invite,baseURL).href);
    await expect(page).not.toHaveURL(/#invite=/);
    await expect(page.locator("input[type=file]")).toHaveCount(2);
    await expect(page.getByText("รูปที่บันทึกไว้",{exact:true})).toHaveCount(2);
    await expect.poll(() => page.getByRole("img", {name:/พรีวิวรูป/}).first().evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(2);
    await page.getByRole("button",{name:/ลบรูปต้นทาง/}).click();
    await page.getByRole("button",{name:"บันทึกทิศนี้",exact:true}).click();
    await expect(page.getByRole("button",{name:"บันทึกทิศนี้",exact:true})).toHaveCount(0);
  } finally { await second.close(); }
});
