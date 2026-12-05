import { expect, test } from "@playwright/test";
test.skip(process.env.NEXT_PUBLIC_HDMS_CLOSURE_SANDBOX_HOSTED !== "1", "isolated hosted sandbox UI only");

test("test link bypasses the legacy shell and shares only synthetic sandbox data", async ({ browser, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  type Stored = { id: string; revision: number; hidden: boolean; label: string; a: { position: number[]; photo?: string }; b: { position: number[]; photo?: string } };
  let stored: Stored | undefined;
  const contexts = await Promise.all([browser.newContext({baseURL}),browser.newContext({baseURL})]);
  try {
    for (const context of contexts) await context.route("**/*", async route => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname !== "/functions/v1/hdms-closure-test-workspace" || url.searchParams.get("media") !== "1") throw Error("Unexpected legacy or external request");
      const headers = { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "content-type",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
      if (request.method() === "OPTIONS") return route.fulfill({status:204,headers});
      if (request.method() === "POST") {
        const x = request.postDataJSON();
        if (x.id && x.revision !== stored?.revision) return route.fulfill({status:409,headers});
        if (x.action === "save") {
          stored = { ...x.draft, id:"synthetic", revision: (stored?.revision ?? 0)+1, hidden:false,
            a: { ...x.draft.a, photo: x.draft.a.photo ?? stored?.a.photo },
            b: { ...x.draft.b, photo: x.draft.b.photo ?? stored?.b.photo } };
        } else if (stored) {
          stored = { ...stored, hidden:x.action==="delete",revision:stored.revision+1 };
        }
      }
      const side = url.searchParams.get("side");
      if (url.searchParams.has("photo")) {
        const data = side === "a" || side === "b" ? stored?.[side].photo : undefined;
        return data && !stored?.hidden
          ? route.fulfill({ contentType:"image/jpeg", body:Buffer.from(data.split(",")[1], "base64"), headers })
          : route.fulfill({status:404,headers});
      }
      const photo = (key: "a" | "b") => stored?.[key].photo
        ? `?media=1&photo=synthetic&side=${key}&revision=${stored.revision}` : "";
      const mapOnly = url.searchParams.get("view") === "map";
      if (!stored || mapOnly && stored.hidden) return route.fulfill({json:[],headers});
      const sliced = { id:stored.id, label:stored.label,
        a: { position:stored.a.position, photo:photo("a") },
        b: { position:stored.b.position, photo:photo("b") } };
      return route.fulfill({json:[mapOnly ? sliced : {...stored,...sliced}],headers});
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
    const testPhotos = await one.evaluate(() => ["#ff8000", "#8055ff"].map(color => {
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d")!;
      context.fillStyle = color;
      context.fillRect(0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/png").split(",")[1];
    }));
    for (const [i, side] of ["A","B"].entries()) {
      await one.getByLabel(`แนบรูปจุด ${side}`).setInputFiles({
        name:`point-${side}.png`, mimeType:"image/png", buffer:Buffer.from(testPhotos[i], "base64"),
      });
      await expect(one.getByRole("img", { name:`รูปจุดปิด ${side}` })).toBeVisible();
    }
    await one.getByRole("button",{name:"บันทึก",exact:true}).click();
    await expect(one.getByRole("status")).toHaveText("ส่งข้อมูลแล้ว");
    await expect(two.getByText("รายการทดสอบ",{exact:true})).toBeVisible({timeout:7000});
    const twoLine=two.getByTestId("closure-test-map").locator("line");
    await expect(twoLine).toHaveAttribute("x1",String(stored!.a.position[0]));
    await expect(twoLine).toHaveAttribute("y2",String(stored!.b.position[1]));
    expect(stored?.a.photo).toMatch(/^data:image\/jpeg;base64,/);
    expect(stored?.b.photo).not.toEqual(stored?.a.photo);
    const publicMap = await contexts[1].newPage();
    await publicMap.goto(route + "&view=map");
    await expect(publicMap.getByRole("heading",{name:"แผนที่การปิดจราจร"})).toBeVisible();
    await expect(publicMap.getByRole("button",{name:/แก้ไข|ลบ|แจ้งปิดการจราจร/})).toHaveCount(0);
    await expect(publicMap.getByTestId("closure-test-map").locator("line")).toHaveAttribute("y2", String(stored!.b.position[1]));
    for (const page of [one, publicMap]) {
      for (const side of ["A", "B"]) {
        await page.getByRole("button",{name:`จุด ${side} รายการทดสอบ`}).click();
        const image = page.getByRole("img",{name:`รูปจุดปิด ${side}`});
        await expect(image).toHaveAttribute("src", new RegExp(`[&]side=${side.toLowerCase()}[&]`));
        await expect.poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBeGreaterThan(0);
      }
    }
    await two.getByRole("button",{name:"ลบ",exact:true}).click();
    await expect(map.locator("line")).toHaveCount(0,{timeout:7000});
    await expect(publicMap.getByRole("img",{name:"รูปจุดปิด B"})).toHaveCount(0,{timeout:7000});
    await one.getByRole("button",{name:"คืนข้อมูล",exact:true}).click();
    await expect(map.locator("line")).toHaveAttribute("x2",String(stored!.b.position[0]));
  } finally { await Promise.all(contexts.map(c=>c.close())); }
});
