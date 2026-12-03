import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { createOwnerBrokerRequest, ownerBrokerDraftPath, ownerBrokerSessionPath, readOwnerBrokerSession, safeOwnerPlatformSignOut } from "../../lib/split-owner-broker";
import { SplitDetourApiError } from "../../lib/split-detour-api";

test("broker session is same-origin, paused, and not an identity carrier", async () => {
  const calls:{input:RequestInfo|URL;init?:RequestInit}[]=[];
  const send:typeof fetch=async(input,init)=>{
    calls.push({input,init});
    return Response.json({authenticated:true,canWrite:false});
  };
  const session=await readOwnerBrokerSession(send);
  expect(session).toEqual({authenticated:true,canWrite:false});
  expect(calls).toHaveLength(1);
  expect(calls[0].input).toBe(ownerBrokerSessionPath);
  expect(calls[0].init).toMatchObject({method:"GET",credentials:"same-origin",cache:"no-store",redirect:"error"});
  expect(calls[0].init?.headers).toBeUndefined();
  for(const status of [401,403,503]){
    await expect(readOwnerBrokerSession(async()=>new Response(null,{status}))).rejects.toMatchObject({status});
  }
  await expect(readOwnerBrokerSession(async()=>Response.json({authenticated:true,canWrite:"true"}))).rejects.toMatchObject({status:502});
});

test("draft transport never falls back, stops before a paused write, and revokes on denial", async () => {
  let allowed=false;
  const calls:{input:RequestInfo|URL;init?:RequestInit}[]=[];
  const send:typeof fetch=async(input,init)=>{
    calls.push({input,init});
    return calls.length===1 ? Response.json({items:[]}) : new Response(null,{status:401});
  };
  const request=createOwnerBrokerRequest(()=>allowed,()=>{allowed=false;},send);
  await expect(request({action:"listDrafts",limit:1})).rejects.toBeInstanceOf(SplitDetourApiError);
  expect(calls).toHaveLength(0);
  allowed=true;
  await expect(request({action:"listDrafts",limit:1})).resolves.toEqual({items:[]});
  expect(calls[0]).toMatchObject({input:ownerBrokerDraftPath,init:{
    method:"POST",credentials:"same-origin",cache:"no-store",redirect:"error",
    headers:{"Content-Type":"application/json","x-hdms-owner-request":"1"},
    body:'{"action":"listDrafts","limit":1}',
  }});
  await expect(request({action:"listDrafts",limit:1})).rejects.toMatchObject({status:401});
  await expect(request({action:"listDrafts",limit:1})).rejects.toMatchObject({status:403});
  expect(calls).toHaveLength(2);
});

test("a provider-signed endpoint photo is rejected; only broker-protected same-origin references are accepted", async () => {
  const detourId="D2-6caf7d42-d539-4ad6-a98a-f8d858a96b68";
  const body=(url:string)=>({
    detourId,revision:1,shared:{name:"สมมุติ",mode:"TWO_WAY",status:"DRAFT"},
    details:{ab:{start:{coord:[101.30,6.90],url},end:{coord:[101.35,6.92]},line:[[101.30,6.90],[101.35,6.92]],roadSide:"left"}},
  });
  for(const url of ["https://storage.example.invalid/secret","/api/owner/split-media/too-short?token=x","//site.invalid/x"]){
    const request=createOwnerBrokerRequest(()=>true,()=>{},async()=>Response.json(body(url)));
    await expect(request({action:"readDraft",detourId})).rejects.toMatchObject({status:502});
  }
  const url="/api/owner/split-media/opaque-ref-test-identifier";
  const request=createOwnerBrokerRequest(()=>true,()=>{},async()=>Response.json(body(url)));
  await expect(request({action:"readDraft",detourId})).resolves.toMatchObject(body(url));
});

test("only a constrained official top-level sign-out target can be displayed", () => {
  const owner="https://dedicated-owner.example.invalid";
  expect(safeOwnerPlatformSignOut("/signout-with-chatgpt?return_to=%2F",owner)).toBe("/signout-with-chatgpt?return_to=%2F");
  for(const value of ["//elsewhere.invalid/signout-with-chatgpt","/signout-with-chatgpt?return_to=https://elsewhere.invalid/","/signout-with-chatgpt/next","/signout-with-chatgpt?surprise=1","/signout-with-chatgpt#next"]){
    expect(safeOwnerPlatformSignOut(value,owner)).toBeUndefined();
  }
});

test("Thai synthetic preview is read-only and isolates the four photos in travel order", async ({page}) => {
  const html=await readFile(resolve(process.cwd(),"tests/fixtures/owner-split-trusted/prototype.html"),"utf8");
  const requested:string[]=[];
  await page.route("**/*",r=>{requested.push(r.request().url());return r.abort();});
  await page.setContent(html);
  await expect(page.getByRole("heading",{name:"ทางเลี่ยงแยกฝั่ง",exact:true})).toBeVisible();
  await expect(page.getByText("ตัวอย่างแบบอ่านอย่างเดียว",{exact:true})).toBeVisible();
  await expect(page.getByText("ต้นทาง A → ปลายทาง B",{exact:true})).toBeVisible();
  const first=await page.locator("figure img").evaluateAll(images=>images.map(i=>(i as HTMLImageElement).src));
  await page.getByRole("button",{name:"ขวาทาง · B → A",exact:true}).click();
  await expect(page.getByText("ต้นทาง B → ปลายทาง A",{exact:true})).toBeVisible();
  const reverse=await page.locator("figure img").evaluateAll(images=>images.map(i=>(i as HTMLImageElement).src));
  expect(new Set([...first,...reverse]).size).toBe(4);
  await expect(page.getByRole("button",{name:/บันทึก|เผยแพร่|ลงชื่อเข้าใช้/})).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(requested).toEqual([]);
});
