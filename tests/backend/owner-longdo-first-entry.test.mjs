import assert from "node:assert/strict";
import { test } from "node:test";
import { verifyFirstRouteConfiguration, path, audience, action } from "../../supabase/functions/hdms-owner-longdo-first-route/handler.mjs";
const entry = new URL("../../supabase/functions/hdms-owner-longdo-first-route/index.ts", import.meta.url);
const utf8 = (x) => new TextEncoder().encode(x);
const enc = (x) => Buffer.from(x).toString("base64url");
const sha = async (x) => enc(await crypto.subtle.digest("SHA-256", utf8(x)));
const json = (x) => Response.json(x);
test("actual dedicated entry stays inert by default, then verifies one signed approval before any provider call", async () => {
  const env = new Map(), reads = [], prevDeno = globalThis.Deno, prevFetch = globalThis.fetch;
  let handler, approvalCalls = 0, providerCalls = 0, spent = false;
  const a = [101.25, 6.86], b = [101.251, 6.861], siteOrigin = "https://owner-fixture.invalid";
  const issuer = "hdms-longdo-fixture", actor = "a".repeat(43);
  const bridge = "https://fixtureprojectrefer.supabase.co";
  const approvalId = crypto.randomUUID(), operationId = crypto.randomUUID();
  const pins = JSON.stringify({a,b,evidenceA:"synthetic:A",evidenceB:"synthetic:B"});
  const {version} = await verifyFirstRouteConfiguration(pins);
  const {publicKey, privateKey} = await crypto.subtle.generateKey("Ed25519", true, ["sign","verify"]);
  const header = enc(JSON.stringify({alg:"EdDSA",typ:"HDMS-OWNER-LONGDO-PROOF",v:1}));
  const body = JSON.stringify({action,operationId,approvalId,coordinateVersion:version});
  const clock = () => Math.floor(Date.now()/1000);
  async function request({invalid=false, wrongActor=false, changedBody=false}={}) {
    const iat=clock(), claims={iss:issuer,origin:siteOrigin,aud:audience,path,action,actor:wrongActor?"b".repeat(43):actor,
      operationId,bodyHash:await sha(body),nonce:crypto.randomUUID(),iat,exp:iat+20};
    const sign=header+"."+enc(JSON.stringify(claims));
    const sig=await crypto.subtle.sign("Ed25519",privateKey,utf8(sign));
    const assertion=sign+"."+enc(sig);
    return new Request(bridge+path,{method:"POST",headers:{"Content-Type":"application/json","X-HDMS-Owner-Assertion":invalid?"bad":assertion},
      body:changedBody?"{}":body});
  }
  globalThis.Deno={env:{get(k){reads.push(k);return env.get(k);}},serve(fn){handler=fn;}};
  globalThis.fetch=async (input,init)=>{
    const url=input instanceof URL?input:new URL(input);
    if (url.origin===bridge) {
      assert.equal(url.pathname,"/rest/v1/rpc/hdms_consume_longdo_first_route_approval");
      const proposed=JSON.parse(init.body); assert.equal(proposed.p_actor,actor); assert.equal(proposed.p_approval,approvalId);
      assert.equal(proposed.p_operation,operationId); assert.equal(proposed.p_version,version); assert.equal(proposed.p_audience,audience);
      assert.equal(init.cache,"no-store"); approvalCalls++; if(spent)return json(false); spent=true;return json(true);
    }
    assert.equal(url.origin,"https://api.longdo.com");
    assert.equal(url.pathname,"/RouteService/geojson/route");
    assert.equal(init.method,"GET"); assert.equal(init.redirect,"error");
    assert.deepEqual(Object.fromEntries(url.searchParams),{flon:String(a[0]),flat:String(a[1]),tlon:String(b[0]),tlat:String(b[1]),mode:"t",type:"1",locale:"th",maxresult:"3",key:"mock-router-key"});
    assert.equal(url.searchParams.get("flon"),String(a[0])); assert.equal(url.searchParams.get("tlon"),String(b[0]));
    assert.equal(init.cache,"no-store"); providerCalls++;
    return json({type:"FeatureCollection",features:[{type:"Feature",geometry:{type:"LineString",coordinates:[a,b]}}]});
  };
  try {
    await import(entry.href+"?off");
    const off=await handler(await request());
    assert.equal(off.status,503); assert.equal(off.headers.get("cache-control"),"private, no-store");
    assert.deepEqual(reads,["HDMS_OWNER_LONGDO_FIRST_ENABLED"]); assert.deepEqual([approvalCalls,providerCalls],[0,0]);
    Object.entries({HDMS_OWNER_LONGDO_FIRST_ENABLED:"1",HDMS_OWNER_LONGDO_SIGNER_PUBLIC_KEY:enc(await crypto.subtle.exportKey("raw",publicKey)),
      HDMS_OWNER_LONGDO_VERIFIED_PINS:pins,HDMS_OWNER_LONGDO_ENTITLEMENT_OK:"1",HDMS_OWNER_LONGDO_IMAGERY_OK:"1",
      HDMS_OWNER_LONGDO_PINS_VERIFIED:"1",HDMS_OWNER_LONGDO_SITE_ORIGIN:siteOrigin,HDMS_OWNER_LONGDO_ISSUER:issuer,
      HDMS_OWNER_LONGDO_ACTOR:actor,SUPABASE_URL:bridge,SUPABASE_SERVICE_ROLE_KEY:"mock-service-only",HDMS_LONGDO_FIRST_ROUTE_KEY:"mock-router-key"
    }).forEach(([k,v])=>env.set(k,v));
    await import(entry.href+"?mock");
    assert.equal((await handler(await request({invalid:true}))).status,403);
    assert.equal((await handler(await request({wrongActor:true}))).status,403);
    assert.equal((await handler(await request({changedBody:true}))).status,403);
    assert.deepEqual([approvalCalls,providerCalls],[0,0]);
    assert.equal(reads.includes("SUPABASE_SERVICE_ROLE_KEY"),false);
    assert.equal(reads.includes("HDMS_LONGDO_FIRST_ROUTE_KEY"),false);
    env.delete("HDMS_LONGDO_FIRST_ROUTE_KEY");
    assert.equal((await handler(await request())).status,503);
    env.set("HDMS_LONGDO_FIRST_ROUTE_KEY","invalid?");
    assert.equal((await handler(await request())).status,503);
    assert.deepEqual([approvalCalls,providerCalls],[0,0]);
    assert.equal(reads.includes("SUPABASE_SERVICE_ROLE_KEY"),false);
    env.set("HDMS_LONGDO_FIRST_ROUTE_KEY","mock-router-key");
    const result=await handler(await request());
    assert.equal(result.status,200);
    assert.equal(result.headers.get("cache-control"),"private, no-store");
    const preview=await result.json();
    assert.equal(preview.direction,"ab");
    assert.deepEqual(preview.alternatives[0].steps,[[a,b]]);
    assert.equal((await handler(await request())).status,403);
    assert.deepEqual([approvalCalls,providerCalls],[2,1]);
  } finally {
    if(prevDeno===undefined)delete globalThis.Deno;else globalThis.Deno=prevDeno;
    globalThis.fetch=prevFetch;
  }
});
