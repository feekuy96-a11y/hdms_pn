import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import test from "node:test";
import { createFirstLongdoEdgeBridge, verifyFirstRouteConfiguration, path, audience, action } from "../../supabase/functions/hdms-owner-longdo-first-route/handler.mjs";

const container=process.env.QA_LONGDO_PG_CONTAINER;
if(process.env.CI!=="true"||!/^[a-f0-9]{64}$/.test(container??""))throw new Error("Use disposable QA only");
const run=promisify(execFile);
const psql=async command=>(await run("docker",["exec",container,"psql","-X","-Atq","-v","ON_ERROR_STOP=1","-U","postgres","-d","hdms_longdo_qa","-c",command],{timeout:12000})).stdout.trim();
const siteOrigin="https://trusted-fixture.invalid", issuer="hdms-longdo-fixture", actor="a".repeat(43);
const operationId=crypto.randomUUID(),approvalId=crypto.randomUUID();
const now=()=>Math.floor(Date.now()/1000);
const pins=await verifyFirstRouteConfiguration(JSON.stringify({
  a:[101.2,6.8],b:[101.205,6.801],evidenceA:"qa-a.synthetic",evidenceB:"qa-b.synthetic",
}));
const raw=JSON.stringify({action,operationId,approvalId,coordinateVersion:pins.version});
const utf8=s=>new TextEncoder().encode(s);
const b64=b=>Buffer.from(b).toString("base64url");

test("dedicated Longdo Edge uses exact one-use signed owner intent; no preview/provider on any other path",async()=>{
  const kp=await crypto.subtle.generateKey("Ed25519",false,["sign","verify"]);
  const foreign=await crypto.subtle.generateKey("Ed25519",false,["sign","verify"]);
  const sign=async ({body=raw,key=kp.privateKey,flags={}}={})=>{
    const iat=now(),header=b64(utf8(JSON.stringify({alg:"EdDSA",typ:"HDMS-OWNER-LONGDO-PROOF",v:1})));
    const payload=b64(utf8(JSON.stringify({iss:issuer,origin:siteOrigin,aud:audience,path,action,actor,operationId,
      bodyHash:b64(await crypto.subtle.digest("SHA-256",utf8(body))),nonce:crypto.randomUUID(),iat,exp:iat+20,...flags})));
    const value=header+"."+payload;
    return value+"."+b64(await crypto.subtle.sign("Ed25519",key,utf8(value)));
  };
  const req=(token,body=raw,extra={})=>new Request("https://isolated-edge.invalid"+path,{method:"POST",body,
    headers:{"Content-Type":"application/json","X-HDMS-Owner-Assertion":token,...extra}});
  await psql(`insert into hdms_longdo_gate.approval(approval_id,rollout,issuer,actor,operation_id,coordinate_version,expires_at)
    values('${approvalId}','PATTANI_DOH_TO_PATTANI_HOSPITAL_V1','${issuer}','${actor}','${operationId}','${pins.version}',${now()+120});`);
  let calls=0,claims=0;
  const config={enabled:true,entitlementConfirmed:true,imageryConfirmed:true,pinsConfirmed:true,siteOrigin,issuer,actor,
    publicKey:kp.publicKey,getVerifiedRoute:async()=>pins,getServerCredential:()=>"syntheticTestOnlyKey",
    consumeApproval:async c=>{
      assert.equal(c.issuer,issuer);assert.equal(c.audience,audience);assert.equal(c.actor,actor);
      assert.equal(c.approvalId,approvalId);assert.equal(c.operationId,operationId);assert.equal(c.coordinateVersion,pins.version);
      assert.match(c.nonce,/^[a-f0-9-]{36}$/);
      assert.ok(Number.isSafeInteger(c.expiresAt));
      claims++;
      return await psql(`select hdms_longdo_gate.consume_first_route_approval(
        '${issuer}','${audience}','${actor}','${approvalId}','${operationId}','${c.nonce}','${pins.version}',${c.expiresAt});`)==="t";
    },
    fetchProvider:async input=>{
      calls++;
      const url=new URL(input);
      assert.equal(url.origin,"https://api.longdo.com");
      assert.equal(url.pathname,"/RouteService/geojson/route");
      assert.equal(+url.searchParams.get("flon"),pins.a[0]);
      assert.equal(+url.searchParams.get("tlat"),pins.b[1]);
      return Response.json({type:"FeatureCollection",features:[
        {type:"Feature",geometry:{type:"LineString",coordinates:[pins.a,pins.b]},properties:{secret:"not_public"}},
      ]});
    },
  };
  const bridge=createFirstLongdoEdgeBridge(config);
  const good=await sign();
  for(const change of [{enabled:false},{imageryConfirmed:false},{entitlementConfirmed:false},{pinsConfirmed:false}]) {
    assert.equal((await createFirstLongdoEdgeBridge({...config,...change})(req(good))).status,503);
  }
  for(const bad of [req("missing"),req(await sign({key:foreign.privateKey})),req(good,raw+" "),
    req(await sign({flags:{aud:"hdms.split"}})),req(await sign({flags:{path:"/functions/v1/hdms-split-detour"}})),
    req(good,raw,{Origin:siteOrigin}),req(await sign({flags:{exp:now()-1}})),
    req(await sign({body:JSON.stringify({...JSON.parse(raw),a:pins.a})}),JSON.stringify({...JSON.parse(raw),a:pins.a}))]) {
    assert.equal((await bridge(bad)).status,403);
  }
  assert.equal(calls,0);
  assert.equal(claims,0);
  const two=await sign();
  const results=await Promise.all([bridge(req(good)),bridge(req(two))]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,403]);
  assert.equal(calls,1);
  const accepted=results.find(r=>r.ok);
  assert.equal(accepted.headers.get("cache-control"),"private, no-store");
  const result=await accepted.json();
  assert.equal(result.direction,"ab");
  assert.equal(result.alternatives.length,1);
  assert.doesNotMatch(JSON.stringify(result),/secret|syntheticTestOnlyKey|approvalId/);
  assert.equal((await bridge(req(good))).status,403);
  assert.equal(calls,1);
});
