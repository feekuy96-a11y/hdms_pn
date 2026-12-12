import assert from "node:assert/strict";
import test from "node:test";
import { createPn2065SessionPreview } from "../../supabase/functions/_shared/pn2065-session-preview.mjs";
import { pilot } from "../../supabase/functions/_shared/pn2065-signed-preview.mjs";

const siteOrigin="https://feekuy96-a11y.github.io";
const ownerId="c51a8455-d583-4c82-8bc8-6c2c479035dc";
const operationId="d51a8455-d583-4c82-8bc8-6c2c479035dc";
const key="fixture-rest-key-only";
const session="abc.def.ghi";
const url="https://mock.invalid/functions/v1/pn2065-longdo-session-preview";
const req=({origin=siteOrigin,method="POST",body,auth=session,requestUrl=url}={}) =>
  new Request(requestUrl,{method,body,headers:{Origin:origin,...auth?{Authorization:"Bearer "+auth}:{}}});
function fixture(overrides={}) {
  let gates=0, calls=0;const order=[];
  const post=createPn2065SessionPreview({
    enabled:true,entitlementConfirmed:true,displayApproved:true,siteOrigin,ownerId,operationId,
    verifySession:async token=>token===session?{id:ownerId,is_anonymous:false}:null,
    rpc:async (name,args)=>{
      order.push("gate");gates++;
      assert.equal(name,"hdms_consume_pn2065_longdo_preview");
      assert.equal(args.p_owner,"supabase-v1:"+ownerId);assert.equal(args.p_operation,operationId);
      assert.equal(args.p_route,pilot.routeId);assert.equal(args.p_revision,3);assert.equal(args.p_direction,"FORWARD");
      assert.deepEqual([args.p_from_lon,args.p_from_lat],pilot.forwardPins[0]);
      assert.deepEqual([args.p_to_lon,args.p_to_lat],pilot.forwardPins[1]);
      return {data:gates===1};
    },
    getServerCredential:()=>key,
    fetchProvider:async requested=>{
      order.push("provider");calls++;
      assert.equal(requested.origin,"https://api.longdo.com");
      assert.equal(requested.pathname,"/RouteService/geojson/route");
      assert.equal(requested.searchParams.get("mode"),"d");assert.equal(requested.searchParams.get("maxresult"),"1");
      return Response.json({type:"FeatureCollection",properties:{distance:11400,interval:840,privateEcho:key},
        features:[{type:"Feature",geometry:{type:"LineString",coordinates:pilot.forwardPins},properties:{name:"ถนน",turn:5}}]});
    },...overrides});
  return {post,counts:()=>[gates,calls],order};
}
test("verified exact owner consumes before one provider request; expires on replay; response is minimized",async()=>{
  const f=fixture();
  const res=await f.post(req());assert.equal(res.status,200);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"),siteOrigin);
  assert.match(res.headers.get("Cache-Control"),/no-store/);
  const raw=await res.text();assert.ok(!raw.includes(key));
  const out=JSON.parse(raw);
  assert.equal(out.direction,"FORWARD");assert.equal(out.providerStatus,200);
  assert.equal(out.alternatives[0].distanceMeters,11400);assert.equal(out.alternatives[0].timeSeconds,840);
  assert.deepEqual(f.order,["gate","provider"]);
  assert.equal((await f.post(req())).status,409);assert.deepEqual(f.counts(),[2,1]);
});
test("missing/invalid/anonymous/non-owner, wrong origin, reverse/pin override and disabled never consume",async()=>{
  const f=fixture();
  for(const r of [req({auth:""}),req({auth:"x.y.z"}),req({origin:"https://other.invalid"}),
      req({body:'{"direction":"REVERSE"}'}),req({requestUrl:url+"?direction=REVERSE"}),
      req({body:'{"a":[0,0],"b":[1,1]}'}),req({body:"{}"})]) assert.ok((await f.post(r)).status >= 400);
  assert.deepEqual(f.counts(),[0,0]);
  for(const x of [{enabled:false},{displayApproved:false},{entitlementConfirmed:false},
    {verifySession:async()=>({id:operationId,is_anonymous:false})},
    {verifySession:async()=>({id:ownerId,is_anonymous:true})},
    {verifySession:async()=>({id:ownerId})}]) {
      const y=fixture(x);assert.ok((await y.post(req())).status>=400);assert.deepEqual(y.counts(),[0,0]);
  }
});
test("provider failure consumes the approval without retry and exposes only safe status",async()=>{
  let count=0;
  const f=fixture({fetchProvider:async()=>{count++;return new Response(key,{status:403});}});
  const res=await f.post(req());assert.equal(res.status,502);
  assert.deepEqual(await res.json(),{error:"provider_result_unavailable",providerAttempted:true,providerStatus:403});
  assert.equal((await f.post(req())).status,409);assert.equal(count,1);
});
