import { expect, test } from "@playwright/test";
import { selectValue } from "./helpers/select-value";

const feed = { updatedAt: "2026-11-27T00:00:00.000Z", floodRoutes: [], detourRoutes: [], highwayLayers: [],
  offices: [], timelineUpdates: [], mitigationProjects: [], systemSettings: { name: "ทดสอบ", org: "ทดสอบ", phone: "1586" } };
const owner = process.env.NEXT_PUBLIC_HDMS_SPLIT_OWNER_AUTH === "EMAIL_OTP";
const fakeEmail = "split-owner-existing@example.invalid";
const namespace = "hdms-split-owner-auth-v1";

function fakeSession() {
  const now = Math.floor(Date.now() / 1000);
  const expiry = now + 3600;
  const base64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const uid = "29130f9a-358a-497f-8d42-5d8b719a5e38";
  return {
    access_token: `${base64({alg:"HS256",typ:"JWT"})}.${base64({sub:uid,exp:expiry,iat:now,role:"authenticated"})}.${base64("synthetic")}`,
    token_type:"bearer", expires_in:3600, expires_at:expiry, refresh_token:"example-invalid-test-refresh",
    user:{id:uid,aud:"authenticated",role:"authenticated",email:fakeEmail,app_metadata:{},user_metadata:{},created_at:new Date(now*1000).toISOString()},
  };
}

test("owner access is default off and the normal one-line Form still works", async ({ page, baseURL }) => {
  test.skip(owner);
  const origin = new URL(baseURL!).origin;
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/functions/v1/hdms-api")) return route.fulfill({json:feed});
    return url.origin === origin ? route.continue() : route.abort();
  });
  await page.goto(`${process.env.BASE_PATH || ""}/admin/`);
  await page.getByRole("button",{name:"ทางเลี่ยง",exact:true}).click();
  await selectValue(page,{name:"รูปแบบเส้นทางเลี่ยง",exact:true}).selectOption("SHARED");
  await expect(page.locator("#detour-advice-textarea")).toBeVisible();
  await selectValue(page,{name:"รูปแบบเส้นทางเลี่ยง",exact:true}).selectOption("DIVIDED");
  await expect(page.getByRole("region",{name:"ยืนยันบัญชีสำหรับทางเลี่ยงแยกฝั่ง",exact:true})).toHaveCount(0);
});

for (const mode of ["logout", "expired", "not owner"] as const) {
  test(`split owner session is checked and isolates normal form (${mode})`, async({page,baseURL})=>{
    test.skip(!owner);
    const origin = new URL(baseURL!).origin;
    const session=fakeSession();
    let asks=0, proofs=0, writes=0;
    let ownerAllowed = mode !== "not owner";
    await page.route("**/*", async route => {
      const req=route.request(), url=new URL(req.url());
      if(url.pathname.endsWith("/functions/v1/hdms-api")) {
        expect(await req.headerValue("authorization")).not.toBe(`Bearer ${session.access_token}`);
        return route.fulfill({json:feed});
      }
      if(url.pathname.endsWith("/auth/v1/otp")) {
        asks++;
        const body=req.postDataJSON();
        expect(body.email).toBe(fakeEmail);
        expect(body.create_user).toBe(false);
        return route.fulfill({json:{}});
      }
      if(url.pathname.endsWith("/auth/v1/verify")) {
        const body=req.postDataJSON();
        expect(body.email).toBe(fakeEmail); expect(body.type).toBe("email");
        return route.fulfill({json:session});
      }
      if(url.pathname.endsWith("/auth/v1/logout")) return route.fulfill({status:204});
      if(url.pathname.endsWith("/auth/v1/token")) return route.fulfill({status:400,json:{error_code:"refresh_token_not_found"}});
      if(url.pathname.endsWith("/functions/v1/hdms-split-detour-drafts")) {
        expect(await req.headerValue("authorization")).toBe(`Bearer ${session.access_token}`);
        expect(await req.headerValue("x-hdms-local")).toBeNull();
        const body=req.postDataJSON();
        expect(body.action).toBe("listDrafts");
        if(body.operationId) writes++;
        proofs++;
        return ownerAllowed ? route.fulfill({json:{items:[]}}) : route.fulfill({status:401,json:{error:"unauthorized"}});
      }
      return url.origin===origin?route.continue():route.abort();
    });
    const shape = () => selectValue(page,{name:"รูปแบบเส้นทางเลี่ยง",exact:true});
    const signIn=page.getByRole("region",{name:"ยืนยันบัญชีสำหรับทางเลี่ยงแยกฝั่ง",exact:true});
    const side=page.getByRole("button",{name:"ขวาทาง · B → A",exact:true});
    async function chooseSplit() {
      await page.goto(`${process.env.BASE_PATH || ""}/admin/`);
      await page.getByRole("button",{name:"ทางเลี่ยง",exact:true}).click();
      await shape().selectOption("DIVIDED");
      await expect(signIn).toBeVisible();
    }
    await chooseSplit();
    await expect(side).toHaveCount(0);
    await expect(page.locator("#detour-advice-textarea")).toHaveCount(0);
    expect(proofs).toBe(0);
    await signIn.getByLabel("อีเมลบัญชีเจ้าของ").fill(fakeEmail);
    await signIn.getByRole("button",{name:"ขอรหัสยืนยัน",exact:true}).click();
    const code = signIn.getByLabel("รหัสจากอีเมล",{exact:true});
    await expect(code).toHaveValue("");
    await code.fill("123456");
    await signIn.getByRole("button",{name:"ยืนยันรหัส",exact:true}).click();
    if(mode==="not owner"){
      await expect(signIn.getByRole("alert")).toBeVisible();
      await expect(side).toHaveCount(0);
      await expect(page.locator("#detour-advice-textarea")).toHaveCount(0);
      expect(proofs).toBeGreaterThan(0);
      expect(writes).toBe(0);
      return;
    }
    await expect(side).toBeVisible();
    const previous=proofs;
    await chooseSplit();
    await expect(side).toBeVisible();
    expect(proofs).toBeGreaterThan(previous);
    expect(asks).toBe(1);
    expect(await page.evaluate(key => Boolean(localStorage.getItem(key)), namespace)).toBe(true);
    if(mode==="logout"){
      await signIn.getByRole("button",{name:"ออกจากบัญชีทางเลี่ยง",exact:true}).click();
      await expect(signIn.getByLabel("อีเมลบัญชีเจ้าของ")).toBeVisible();
      expect(await page.evaluate(key => Boolean(localStorage.getItem(key)), namespace)).toBe(false);
      await chooseSplit();
      await expect(signIn.getByLabel("อีเมลบัญชีเจ้าของ")).toBeVisible();
    } else {
      ownerAllowed=false;
      await page.clock.setFixedTime(new Date((session.expires_at + 5) * 1000));
      await expect(side).toHaveCount(0);
      await expect(signIn.getByRole("alert")).toBeVisible();
    }
    await expect(side).toHaveCount(0);
    await expect(page.locator("#detour-advice-textarea")).toHaveCount(0);
    expect(writes).toBe(0);
    await page.getByRole("button",{name:"กลับไปฟอร์มเส้นเดียว",exact:true}).click();
    await expect(page.locator("#detour-advice-textarea")).toBeVisible();
  });
}
