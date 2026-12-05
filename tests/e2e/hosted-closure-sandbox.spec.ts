import { expect, test } from "@playwright/test";
test.skip(process.env.NEXT_PUBLIC_HDMS_CLOSURE_SANDBOX_HOSTED !== "1", "isolated hosted sandbox UI only");

test("test link bypasses the legacy shell and shares only synthetic sandbox data", async ({ browser, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  type Stored = { id: string; revision: number; hidden: boolean; label: string; a: { position: number[] }; b: { position: number[] } };
  let stored: Stored | undefined;
  const contexts = await Promise.all([browser.newContext({baseURL}),browser.newContext({baseURL})]);
  try {
    for (const context of contexts) await context.route("**/*", async route => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      const request = route.request();
      if (!request.url().endsWith("/functions/v1/hdms-closure-test-workspace")) throw Error("Unexpected legacy or external request");
      const headers = { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "content-type",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
      if (request.method() === "OPTIONS") return route.fulfill({status:204,headers});
      if (request.method() === "POST") {
        const x = request.postDataJSON();
        if (x.id && x.revision !== stored?.revision) return route.fulfill({status:409,headers});
        if (x.action === "save") {
          stored = { ...x.draft, id:"synthetic", revision: (stored?.revision ?? 0)+1, hidden:false };
        } else if (stored) {
          stored = { ...stored, hidden:x.action==="delete",revision:stored.revision+1 };
        }
      }
      return route.fulfill({json:stored?[stored]:[],headers});
    });
    const [one,two] = await Promise.all(contexts.map(context=>context.newPage()));
    const route=(process.env.BASE_PATH||"")+"/admin/?workspace=test";
    await Promise.all([one.goto(route),two.goto(route)]);
    await expect(one.getByRole("heading",{name:"บันทึกการปิดจราจร",exact:true})).toBeVisible();
    await expect(one.getByRole("button",{name:"รายการเหตุการณ์",exact:true})).toHaveCount(0);
    await expect(one.locator("main").getByText(/โหมดทดลอง|ข้อมูลตัวอย่าง|ร่าง|ทดสอบ/)).toHaveCount(0);
    const map=one.getByTestId("closure-test-map");
    await expect(map.locator("line,g")).toHaveCount(0);
    await one.getByRole("button",{name:"แจ้งปิดการจราจร",exact:true}).click();
    await one.getByLabel("ชื่อรายการ").fill("รายการทดสอบ");
    for(const [side,x,y] of [["A",60,95],["B",160,130]] as const){
      await one.getByRole("button",{name:`ปักจุด ${side}`}).click();
      await map.click({position:{x,y}});
    }
    await one.getByRole("button",{name:"บันทึก",exact:true}).click();
    await expect(one.getByRole("status")).toHaveText("ส่งข้อมูลแล้ว");
    await expect(two.getByText("รายการทดสอบ",{exact:true})).toBeVisible({timeout:7000});
    const twoLine=two.getByTestId("closure-test-map").locator("line");
    await expect(twoLine).toHaveAttribute("x1",String(stored!.a.position[0]));
    await expect(twoLine).toHaveAttribute("y2",String(stored!.b.position[1]));
    await two.getByRole("button",{name:"ลบ",exact:true}).click();
    await expect(map.locator("line")).toHaveCount(0,{timeout:7000});
    await one.getByRole("button",{name:"คืนข้อมูล",exact:true}).click();
    await expect(map.locator("line")).toHaveAttribute("x2",String(stored!.b.position[0]));
  } finally { await Promise.all(contexts.map(c=>c.close())); }
});
