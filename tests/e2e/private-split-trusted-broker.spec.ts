import { importDividedDirectionDraft, exportDividedDirectionDraft } from "../../components/admin/tabs/DividedDetourLocalEditor";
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

test("all four same-origin broker photos survive directional reopen and caption resave", async () => {
  const owner = "https://dedicated-owner.example.invalid";
  const detourId = "D2-6caf7d42-d539-4ad6-a98a-f8d858a96b68";
  const ref = (n: number) => `/api/owner/split-media/fixture-opaque-slot-${n}`;
  const side = (from: [number, number], to: [number, number], roadSide: "left" | "right", n: number) => ({
    start: { coord: from, url: ref(n) }, end: { coord: to, url: ref(n + 1) }, line: [from, to], roadSide,
  });
  const record = {
    detourId, revision: 9, directionRevisions: { ab: 1, ba: 3 }, shared: { name: "สมมุติ", mode: "TWO_WAY", status: "DRAFT" },
    details: { ab: side([101.30, 6.90], [101.35, 6.92], "left", 0), ba: side([101.351, 6.921], [101.301, 6.901], "right", 2) },
  };
  const request = createOwnerBrokerRequest(() => true, () => {}, async () => Response.json(record), () => owner);
  const saved = await request({ action: "readDraft", detourId });
  expect(saved.directionRevisions).toEqual({ ab: 1, ba: 3 });
  for (const directionRevisions of [undefined, { ab: 1 }, { ab: -1, ba: 3 }, { ab: 1, ba: "3" }]) {
    const old = createOwnerBrokerRequest(() => true, () => {}, async () => Response.json({ ...record, directionRevisions }), () => owner);
    await expect(old({ action: "readDraft", detourId })).rejects.toMatchObject({ status: 502 });
  }
  const refs = (["ab", "ba"] as const).flatMap(direction => {
    const entry = saved.details[direction]!;
    const draft = importDividedDirectionDraft({
      start: entry.start.coord, end: entry.end.coord, line: entry.line,
      endpoints: { start: { url: entry.start.url, caption: "ทดสอบแก้คำบรรยาย" }, end: { url: entry.end.url } },
    });
    const resave = exportDividedDirectionDraft(draft)!;
    expect([resave.start, resave.end]).toEqual([entry.start.coord, entry.end.coord]);
    expect(resave.endpoints.start?.caption).toBe("ทดสอบแก้คำบรรยาย");
    return [resave.endpoints.start?.url, resave.endpoints.end?.url];
  });
  expect(refs).toEqual([0, 1, 2, 3].map(n => owner + ref(n)));
  for (const url of ["https://cdn.example.invalid/signed", owner + ref(0), "//site.invalid/x", ref(0) + "?token=x",
    ref(0) + "#x", "/api/owner/split-media/../../fixture-opaque-slot-0", "/api/owner/split-media/%2e%2e", ref(0) + "\n"]) {
    const invalid = { ...record, details: { ...record.details, ab: { ...record.details.ab, start: { coord: record.details.ab.start.coord, url } } } };
    const denied = createOwnerBrokerRequest(() => true, () => {}, async () => Response.json(invalid), () => owner);
    await expect(denied({ action: "readDraft", detourId })).rejects.toMatchObject({ status: 502 });
  }
  const insecure = createOwnerBrokerRequest(() => true, () => {}, async () => Response.json(record), () => "http://site.invalid");
  await expect(insecure({ action: "readDraft", detourId })).rejects.toMatchObject({ status: 502 });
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
