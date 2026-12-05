import { devices, expect, test } from "@playwright/test";
test.skip(process.env.NEXT_PUBLIC_HDMS_CLOSURE_SANDBOX !== "1", "test-only server");
test("empty closure workspace lets two unauthenticated sessions save edit and delete the same test entry", async ({ browser, baseURL, isMobile }) => {
  const route = "/hdms_pn/admin/test-closures/";
  const options = { ...(isMobile ? devices["Pixel 7"] : devices["Desktop Chrome"]), baseURL };
  const ctx1 = await browser.newContext(options), ctx2 = await browser.newContext(options);
  try {
    const one = await ctx1.newPage(), two = await ctx2.newPage();
    await one.goto(route);
    await two.goto(route);
    await expect(one.getByTestId("closure-test-map").locator("line,g")).toHaveCount(0);
    await expect(one.getByRole("button",{name:"แก้ไข",exact:true})).toHaveCount(0);
    await one.getByRole("button",{name:"แจ้งปิดการจราจร",exact:true}).click();
    const map=one.getByTestId("closure-test-map");
    for(const [side,x,y] of [["A",50,80],["B",145,130]] as const) {
      await one.getByRole("button",{name:"ปักจุด "+side}).click();
      await map.click({position:{x,y}});
    }
    await one.getByLabel("ชื่อรายการทดสอบ").fill("รายการจำลอง 1");
    await one.getByRole("button",{name:"บันทึก"}).click();
    await expect(one.getByRole("status")).toHaveText("ส่งข้อมูลแล้ว");
    await expect(map.locator("line")).toHaveAttribute("stroke","#c2410c");
    await expect(two.getByText("รายการจำลอง 1",{exact:true})).toBeVisible({timeout:7000});
    await one.getByRole("button",{name:"แก้ไข",exact:true}).click();
    await two.getByRole("button",{name:"แก้ไข",exact:true}).click();
    await two.getByLabel("ชื่อรายการทดสอบ").fill("แก้โดยอีกหน้าต่าง");
    await two.getByRole("button",{name:"บันทึก"}).click();
    await expect(two.getByText("แก้โดยอีกหน้าต่าง",{exact:true})).toBeVisible();
    await one.getByLabel("ชื่อรายการทดสอบ").fill("ข้อมูลเก่า");
    await one.getByRole("button",{name:"บันทึก"}).click();
    await expect(one.locator("main").getByRole("alert")).toContainText("บันทึกไม่สำเร็จ");
    await one.getByRole("button",{name:"ยกเลิก"}).click();
    await expect(one.getByText("แก้โดยอีกหน้าต่าง",{exact:true})).toBeVisible({timeout:7000});
    await one.getByRole("button",{name:"ลบ",exact:true}).click();
    await expect(two.getByTestId("closure-test-map").locator("line")).toHaveCount(0,{timeout:7000});
    await two.getByRole("button",{name:"คืนข้อมูล",exact:true}).click();
    await expect(one.getByTestId("closure-test-map").locator("line")).toHaveCount(1,{timeout:7000});
    const stored = await two.request.get(route+"api/").then(response=>response.json());
    await expect(one.getByTestId("closure-test-map").locator("line")).toHaveAttribute("x1",String(stored[0].a.position[0]));
    await expect(one.getByTestId("closure-test-map").locator("line")).toHaveAttribute("y2",String(stored[0].b.position[1]));
    await two.getByRole("button",{name:"ลบ",exact:true}).click();
    const denied=await two.request.get("/hdms_pn/admin/");
    expect(denied.status()).toBe(404);
  } finally { await ctx1.close(); await ctx2.close(); }
});
