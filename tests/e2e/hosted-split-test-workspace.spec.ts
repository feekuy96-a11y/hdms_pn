import { expect, test } from "@playwright/test";
import { createHandler } from "../../supabase/functions/hdms-split-test-workspace/handler.mjs";

test("shared split edit survives opening another browser; sibling and display remain independent", async ({ page, context, browser, baseURL }) => {
  test.skip(process.env.NEXT_PUBLIC_HDMS_SPLIT_TEST_HOSTED !== "1", "Isolated split workspace build only");
  if (!baseURL) throw new Error("test base URL required");
  const origin = new URL(baseURL).origin;
  const rows: Record<string, {revision:number; value:{start:string;end:string;path:string;text?:string}}> = {};
  const handler = createHandler(origin, (input: Record<string, string | number | object>) => {
    const direction = input.p_direction as string;
    if (input.p_op === "save") {
      const revision = (rows[direction]?.revision ?? 0) + 1;
      if (input.p_expected !== revision - 1) return Response.json({}, {status:409});
      rows[direction] = {revision,value:input.p_value as typeof rows[string]["value"]};
      return Response.json({direction,revision});
    }
    return Response.json(input.p_op === "display"
      ? Object.fromEntries(Object.entries(rows).map(([side,{value:{start,end,path}}]) => [side,{start,end,path}]))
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
  const edit = new URL(`${process.env.BASE_PATH ?? ""}/admin/?workspace=test&tool=split`, baseURL);
  await page.goto(edit.href);
  await page.getByText("แก้ทางเลี่ยงแยกฝั่ง", {exact:true}).waitFor();
  await page.getByRole("combobox").selectOption("left");
  await page.getByRole("button",{name:/ซ้ายทาง.*A → B/}).click();
  await page.getByRole("textbox",{name:/^ต้นทาง A /}).fill("6.85, 101.49");
  await page.getByRole("textbox",{name:/^ปลายทาง B /}).fill("6.86, 101.50");
  await page.getByRole("button",{name:"บันทึกทิศนี้",exact:true}).click();
  await expect(page.getByText("บันทึกทิศนี้แล้ว",{exact:true})).toHaveCount(1);
  await page.getByRole("button",{name:/ขวาทาง.*B → A/}).click();
  await page.getByRole("textbox",{name:/^ต้นทาง B /}).fill("6.87, 101.51");
  await page.getByRole("textbox",{name:/^ปลายทาง A /}).fill("6.83, 101.47");
  await page.getByRole("button",{name:"บันทึกทิศนี้",exact:true}).click();
  await expect(page.getByText("บันทึกทิศนี้แล้ว",{exact:true})).toHaveCount(2);
  const other = await browser.newContext();
  try {
    await intercept(other);
    const reader = await other.newPage();
    await reader.goto(edit.href);
    await reader.getByText("แก้ทางเลี่ยงแยกฝั่ง", {exact:true}).waitFor();
    await reader.getByRole("combobox").selectOption("left");
    await reader.getByRole("button",{name:/ซ้ายทาง.*A → B/}).click();
    await expect(reader.getByRole("textbox",{name:/^ต้นทาง A /})).toHaveValue("6.85, 101.49");
    await reader.getByRole("button",{name:"ยกเลิกการแก้ฝั่งนี้",exact:true}).click();
    await reader.getByRole("button",{name:/ขวาทาง.*B → A/}).click();
    await expect(reader.getByRole("textbox",{name:/^ต้นทาง B /})).toHaveValue("6.87, 101.51");
    await reader.getByRole("link",{name:"ดูแผนที่ฝั่งแสดงผล"}).click();
    await expect(reader.getByRole("heading",{name:"แผนที่ทางเลี่ยงแยกทิศ"})).toBeVisible();
    await expect(reader.getByText("แก้ทางเลี่ยงแยกฝั่ง",{exact:true})).toHaveCount(0);
  } finally { await other.close(); }
});
