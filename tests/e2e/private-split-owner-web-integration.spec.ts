import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { selectValue } from "./helpers/select-value";

const site="https://127.0.0.1:54391";
const project="https://127.0.0.1:54390";
const isolated="http://127.0.0.1:54321";
const edge=project+"/functions/v1/hdms-split-detour-drafts";
const feed={updatedAt:"2026-11-27T00:00:00Z",floodRoutes:[],detourRoutes:[],highwayLayers:[],offices:[],
  timelineUpdates:[],mitigationProjects:[],systemSettings:{name:"ทดสอบ",org:"ทดสอบ",phone:"1586"}};
const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO8Z6RYAAAAASUVORK5CYII=","base64");

test("actual disposable owner Auth and private Storage across two devices", async({page,browser})=>{
  test.skip(process.env.HDMS_QA_INTEGRATED_OWNER!=="1");
  test.setTimeout(150_000);
  const {owner,other}=JSON.parse(readFileSync(process.env.HDMS_QA_IDENTITIES!,"utf8"));
  const audit=()=>readFileSync(process.env.HDMS_QA_AUDIT_FILE!,"utf8");
  const identities=Object.values({owner,other}).map(v=>v.email);
  expect(identities).toEqual(["split-owner@sample.test","split-other@sample.test"]);
  const links:string[]=[];
  async function newDevice() {
    return browser.newContext({baseURL:site,ignoreHTTPSErrors:true,viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:"block"});
  }
  async function configure(p:Page){
    await p.route("**/*", r=>{
      const u=new URL(r.request().url());
      if(u.origin===project && u.pathname.endsWith("/functions/v1/hdms-api")) return r.fulfill({json:feed});
      if(u.origin===site || u.origin===project) return r.continue();
      return r.abort();
    });
  }
  async function chooseSplit(p:Page){
    await p.goto(site+"/hdms_pn/admin/");
    await p.getByRole("button",{name:"ทางเลี่ยง",exact:true}).click();
    await selectValue(p,{name:"รูปแบบเส้นทางเลี่ยง",exact:true}).selectOption("DIVIDED");
    const signin=p.getByRole("region",{name:"ยืนยันบัญชีสำหรับทางเลี่ยงแยกฝั่ง",exact:true});
    await expect(signin).toBeVisible();
    return signin;
  }
  async function signIn(p:Page,email:string, expectOwner:boolean){
    await configure(p);
    const signin=await chooseSplit(p);
    let id:string|undefined;
    const mailbox="http://127.0.0.1:54324";
    const newest=async()=>{
      const response=await fetch(mailbox+"/api/v1/search?query="+encodeURIComponent("to:"+email),{signal:AbortSignal.timeout(2_000)});
      if(!response.ok)return;
      const contents=await response.json();
      return (contents.messages as Array<{ID:string}>|undefined)?.[0]?.ID;
    };
    const previous=await newest();
    await signin.getByLabel("อีเมลบัญชีเจ้าของ").fill(email);
    await signin.getByRole("button",{name:"ขอรหัสยืนยัน",exact:true}).click();
    await expect.poll(async()=>{
      const candidate=await newest();
      if(candidate && candidate!==previous){id=candidate;return true;}
      return false;
    },{timeout:20_000}).toBe(true);
    const mail=await fetch(mailbox+"/api/v1/message/"+encodeURIComponent(id!));
    expect(mail.ok).toBe(true);
    const message=await mail.json();
    const variants=[message.Text,message.HTML,message.text,message.html].filter(v=>typeof v==="string");
    const normalize=(value:string) => value.replace(/=\r?\n/g,"").replace(/=([0-9a-f]{2})/gi,(_,hex)=>String.fromCharCode(parseInt(hex,16)))
      .replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi," ").replace(/&#x([0-9a-f]+);/gi,(_,hex)=>String.fromCodePoint(parseInt(hex,16)));
    const parseCode=(value:string) => normalize(value).match(/HDMS[_ ]OWNER[_ ]TEST[_ ]CODE\s*[:=]?\s*(\d{6,10})|verification code\s*:\s*(\d{6,10})/i)?.slice(1).find(Boolean);
    let code=variants.map(parseCode).find(Boolean);
    if(!code){
      const raw=await fetch(mailbox+"/api/v1/message/"+encodeURIComponent(id!)+"/raw");
      if(raw.ok)code=parseCode(await raw.text());
    }
    if(!code) {
      const joined=variants.join("\n");
      const diagnostic={customSubject:(message.Subject??message.subject)==="HDMS disposable OTP",
        parts:variants.length,hasMarker:/HDMS[_ ]OWNER|HDMS disposable verification code/i.test(joined),
        hasEmailLink:/\/verify\?|confirm your|log in/i.test(joined)};
      throw new Error("No numeric code in disposable Mailpit message: "+JSON.stringify(diagnostic));
    }
    await signin.getByLabel("รหัสจากอีเมล",{exact:true}).fill(code);
    await signin.getByRole("button",{name:"ยืนยันรหัส",exact:true}).click();
    const side=p.getByRole("button",{name:"ขวาทาง · B → A",exact:true});
    if(expectOwner) await expect(side).toBeVisible();
    else {
      await expect(signin.getByRole("alert")).toBeVisible();
      await expect(side).toHaveCount(0);
      await expect(p.locator("#detour-advice-textarea")).toHaveCount(0);
    }
  }
  async function bearer(p:Page){
    const token=await p.evaluate(()=>{
      const raw=localStorage.getItem("hdms-split-owner-auth-v1");
      return raw ? JSON.parse(raw).access_token : null;
    });
    if(typeof token!=="string")throw new Error("No test session token found");
    return token;
  }
  async function draftRead(ctx:BrowserContext,id:string,token?:string) {
    return ctx.request.post(edge,{headers:{origin:site,"content-type":"application/json",
      apikey:process.env.QA_LOCAL_ANON_KEY!,...(token?{authorization:"Bearer "+token}:{})},data:{action:"readDraft",detourId:id}});
  }

  await signIn(page,owner.email,true);
  const ownerToken=await bearer(page);
  const title="ร่างสมมุติทดสอบเจ้าของ";
  await page.locator("#detour-route-name-input").fill(title);
  let draftId="";
  for(const side of ["B → A","A → B"]){
    const reverse=side==="B → A";
    await page.getByRole("button",{name:reverse?"ขวาทาง · B → A":"ซ้ายทาง · A → B",exact:true}).click();
    const panel=page.getByRole("region",{name:"แผงแก้ไขทิศ "+side,exact:true});
    await panel.getByRole("textbox",{name:/^ต้นทาง/}).fill(reverse?"6.9000, 101.3000":"6.9200, 101.3200");
    await panel.getByRole("textbox",{name:/^ปลายทาง/}).fill(reverse?"6.9100, 101.3100":"6.9300, 101.3300");
    await panel.getByRole("button",{name:"ใช้เส้นตรงระหว่างหมุด",exact:true}).click();
    const photos=panel.locator('input[type="file"][accept^="image/"]');
    await expect(photos).toHaveCount(2);
    for(let i=0;i<2;i++) await photos.nth(i).setInputFiles({name:"synthetic.png",mimeType:"image/png",buffer:png});
    const saved=page.waitForResponse(r=>r.url()===edge && r.request().method()==="POST" &&
      r.request().postDataJSON().action==="saveDraftDirection" && r.ok());
    await panel.getByRole("button",{name:"บันทึกทิศ "+side,exact:true}).click();
    const response=await saved;
    const data=await response.json();
    if (!/^D2-[0-9a-f-]{36}$/i.test(data.detourId)) throw new Error("Missing synthetic draft ID");
    if (draftId) expect(data.detourId).toBe(draftId);
    draftId=data.detourId;
    await expect(panel).toHaveCount(0);
  }

  const second=await newDevice();
  const secondPage=await second.newPage();
  await signIn(secondPage,owner.email,true);
  const secondToken=await bearer(secondPage);
  expect(secondToken===ownerToken).toBe(false);
  await chooseSplit(secondPage);
  await expect(secondPage.getByRole("button",{name:"ขวาทาง · B → A",exact:true})).toBeVisible();
  const secondView=await draftRead(second,draftId,secondToken);
  expect(secondView.status()).toBe(200);
  const response=await secondView.json();
  expect(response.shared.status).toBe("DRAFT");
  for(const dir of ["ab","ba"]){
    const saved=response.details[dir];
    for(const slot of ["start","end"]){
      const url=new URL(saved[slot].url);
      expect(url.origin).toBe(project);
      expect(url.pathname.startsWith("/storage/v1/object/sign/hdms-split-detour-drafts-private/")).toBe(true);
      expect(!!url.searchParams.get("token")).toBe(true);
      links.push(url.pathname);
      const photo=await second.request.get(url.toString());
      expect(photo.status()).toBe(200);
      expect((await photo.body()).subarray(0,8)).toEqual(png.subarray(0,8));
      const unsigned=await second.request.get(project+url.pathname.replace("/object/sign/","/object/"),{
        headers:{apikey:process.env.QA_LOCAL_ANON_KEY!},
      });
      expect(unsigned.ok()).toBe(false);
    }
  }
  expect(new Set(links).size).toBe(4);

  const outsider=await newDevice();
  const outsiderPage=await outsider.newPage();
  const beforeDenied=audit();
  await signIn(outsiderPage,other.email,false);
  const otherToken=await bearer(outsiderPage);
  for(const token of [otherToken,undefined,"eyJhbGciOiJIUzI1NiJ9.eyJpc3MiOiJmb3JlaWduIn0.c3ludGhldGlj"]){
    const denied=await draftRead(outsider,draftId,token);
    expect(denied.status()).toBe(401);
    expect(await denied.json()).toEqual({error:"unauthorized"});
  }
  expect(audit()===beforeDenied).toBe(true);

  // Suspension is tested against the unchanged already-issued valid-profile
  // credential, not merely whether a new code can be requested.
  const localKey=process.env.QA_LOCAL_SERVICE_ROLE_KEY!;
  const suspended=await fetch(isolated+"/auth/v1/admin/users/"+encodeURIComponent(owner.id),{
    method:"PUT",headers:{apikey:localKey,authorization:"Bearer "+localKey,"content-type":"application/json"},
    body:JSON.stringify({ban_duration:"1h"}),
  });
  expect(suspended.ok).toBe(true);
  const afterBan=audit();
  const suspendedRead=await draftRead(second,draftId,secondToken);
  expect(suspendedRead.status()).toBe(401);
  expect(await suspendedRead.json()).toEqual({error:"unauthorized"});
  expect(audit()===afterBan).toBe(true);
  await second.close(); await outsider.close();
});
