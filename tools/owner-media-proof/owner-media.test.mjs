import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createOwnerProofEdgeGuard,opaqueOwnerActor } from "../../supabase/functions/_shared/hdms-private-owner-proof.mjs";
import { createManagedOwnerMediaRelay } from "../../supabase/functions/_shared/hdms-private-owner-media.mjs";

const issuer="hdms-owner-private-site", audience="hdms-owner-split-media", path="/functions/v1/hdms-owner-split-media";
const ownerId="fixture-site-owner", edgeOrigin="https://edge.example.invalid";
const opaqueRef="R".repeat(43), photoPath="/api/owner/split-media/"+opaqueRef;
const image=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==","base64");
const detourId="D2-00000000-0000-0000-0000-000000000011";

async function fixture(siteOrigin) {
  const pair=await crypto.subtle.generateKey("Ed25519",false,["sign","verify"]);
  const actor=await opaqueOwnerActor({siteOrigin,issuer,ownerId});
  let revision=7, storage=0, sent=0, reads=0, identity=0;
  const nonces=new Set();
  const edge=createOwnerProofEdgeGuard({siteOrigin,issuer,audience,path,expectedActor:actor,
    publicKey:pair.publicKey,enabled:true,consumeNonce:({nonce})=>{
      if(nonces.has(nonce)) return false;
      nonces.add(nonce);return true;
    },invoke:({rawBody})=>{
      const value=JSON.parse(rawBody);
      // Models the separate receiver's exact current revision/slot check; no actual storage.
      if (value.action!=="readDraft" || value.detourId!==detourId ||
        value.media.revision!==revision || value.media.direction!=="ab" || value.media.slot!=="start")
        return new Response(null,{status:404});
      storage++;
      return new Response(image,{headers:{"Content-Type":"image/png"}});
    }});
  const make = (subject=ownerId, extras={}) => createManagedOwnerMediaRelay({siteOrigin,edgeOrigin,ownerId,enabled:true,nativeDispatchVerified:true,
    privateKey:pair.privateKey,getChatGPTUser:()=>{identity++;return subject?{userId:subject}:null;},
    readOpaqueBinding:ref=>{
      reads++; if(ref!==opaqueRef)return null;
      return {subject:actor,detourId,revision:7,direction:"ab",slot:"start",expires:Date.now()+60000};
    },
    fetchEdge:(url,init)=>{
      assert.equal(url,edgeOrigin+path);assert.equal(init.redirect,"error");assert.equal(init.method,"POST");
      assert.deepEqual(Object.keys(init.headers).sort(),["Content-Type","X-HDMS-Owner-Assertion"]);
      sent++;return edge(new Request(url,init));
    },...extras});
  return {make,counts:()=>({identity,reads,sent,storage}),stale:()=>{revision++;}};
}

test("GET media signs after session/binding; isolated edge refuses stale revision before storage",async()=>{
  const site="https://private.example.invalid", f=await fixture(site);
  const parsed=(headers={})=>new Request(site+photoPath,{headers:{"Sec-Fetch-Site":"same-origin",
    "Sec-Fetch-Mode":"no-cors","Sec-Fetch-Dest":"image",...headers}});
  assert.equal((await f.make(null)(parsed())).status,404);
  assert.equal((await f.make("wrong")(parsed())).status,404);
  assert.equal((await f.make()(parsed({"Sec-Fetch-Site":"same-site"}))).status,404);
  assert.equal((await f.make()(parsed({"Sec-Fetch-Mode":"cors"}))).status,404);
  assert.equal((await f.make()(parsed({"Sec-Fetch-Dest":"empty"}))).status,404);
  assert.equal((await f.make(ownerId,{nativeDispatchVerified:false})(parsed())).status,404);
  assert.deepEqual(f.counts(),{identity:2,reads:0,sent:0,storage:0});
  const first=await f.make()(parsed());
  assert.equal(first.status,200);
  assert.equal(first.headers.get("cache-control"),"private, no-store");
  assert.equal(first.headers.get("cross-origin-resource-policy"),"same-origin");
  assert.deepEqual(Buffer.from(await first.arrayBuffer()),image);
  f.stale();
  assert.equal((await f.make()(parsed())).status,404);
  assert.equal(f.counts().storage,1);
  const tooBig=()=>new Response(new Uint8Array(6*1024*1024+1),{headers:{"Content-Type":"image/png"}});
  assert.equal((await f.make(ownerId,{fetchEdge:tooBig})(parsed())).status,404);
});

test("real desktop Chromium and WebKit image GETs provide the required same-origin metadata",{
  skip:process.env.HDMS_QA_MEDIA_BROWSERS!=="1",
},async t=>{
  const { chromium,webkit,devices }=await import("@playwright/test");
  const dir=mkdtempSync(join(tmpdir(),"hdms-owner-media-browser-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const cert=join(dir,"test.pem"), key=join(dir,"test.key");
  execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj","/CN=fixture",
    "-addext","subjectAltName=IP:127.0.0.1,DNS:localhost","-keyout",key,"-out",cert],{stdio:"ignore"});
  const options={cert:readFileSync(cert),key:readFileSync(key)};
  async function listen(callback){
    const server=createServer(options, (req,res)=>void callback(req,res).catch(()=>{res.writeHead(500);res.end();}));
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    t.after(()=>new Promise(resolve=>server.close(resolve)));
    return server.address().port;
  }
  let site,f;
  const seen=[];
  const port=await listen(async (req,res)=>{
    if(req.url===photoPath){
      const subject=(req.headers.cookie??"").split(";").some(value=>value.trim()==="fixture-owner-session=1")?ownerId:null;
      seen.push({site:req.headers["sec-fetch-site"]??null,mode:req.headers["sec-fetch-mode"]??null,
        dest:req.headers["sec-fetch-dest"]??null});
      const media=await f.make(subject)(new Request(site+photoPath,{method:req.method,headers:req.headers}));
      res.writeHead(media.status,Object.fromEntries(media.headers));
      res.end(Buffer.from(await media.arrayBuffer()));return;
    }
    res.writeHead(200,{"Content-Type":"text/html","Cache-Control":"no-store"});
    res.end('<img id="photo" src="'+photoPath+'">');
  });
  site="https://127.0.0.1:"+port;
  f=await fixture(site);
  const sibling=await listen(async (_req,res)=>{
    res.writeHead(200,{"Content-Type":"text/html","Cache-Control":"no-store"});
    res.end('<img id="photo" src="'+site+photoPath+'">');
  });
  const failed=[];
  for(const [name,engine,settings] of [["Chromium desktop",chromium,{}],["WebKit desktop",webkit,{}],["WebKit mobile",webkit,devices["iPhone 13"]]]){
    const browser=await engine.launch();
    try {
      const ctx=await browser.newContext({...settings,ignoreHTTPSErrors:true});
      const page=await ctx.newPage();
      await ctx.addCookies([{name:"fixture-owner-session",value:"1",url:site,httpOnly:true,secure:true,sameSite:"Strict"}]);
      const before=seen.length, sentBefore=f.counts().sent;
      await page.goto(site+"/",{waitUntil:"load"});
      const metadata=seen[before];
      const width=await page.locator("#photo").evaluate(el=>el.naturalWidth);
      console.log(name+" ordinary image metadata "+JSON.stringify({...metadata,decoded:width===1}));
      if (!metadata || metadata.site!=="same-origin" || metadata.mode!=="no-cors" || metadata.dest!=="image" ||
          width!==1 || f.counts().sent!==(sentBefore+1)) failed.push(name);
      const otherBefore=seen.length, noSigned=f.counts().sent;
      await page.goto("https://127.0.0.1:"+sibling+"/",{waitUntil:"load"});
      assert.equal(await page.locator("#photo").evaluate(el=>el.naturalWidth),0);
      assert.equal(f.counts().sent,noSigned);
      assert.notEqual(seen[otherBefore]?.site,"same-origin");
    } finally{await browser.close();}
  }
  assert.deepEqual(failed,[],"Use authenticated POST/Blob for a browser lacking required image metadata; do not weaken GET policy");
});
