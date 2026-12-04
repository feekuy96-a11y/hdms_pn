import assert from "node:assert/strict";
import test from "node:test";
import { preparePublicFocusTurnReadSource } from "../../lib/public-focus-turn-read-source.mjs";
import { buildExactPublishedTurnContext } from "../../lib/confirmed-turn-public-context.mjs";
import { createConfirmedTurnPublicationRoutes } from "../../supabase/functions/_shared/confirmed-turn-publication-routes.mjs";
const route={id:"DT-one",direction_mode:"TWO_WAY",description:"1. จุด A\n2. เลี้ยวซ้ายที่แยก\n3. จุด B",
  geometry_revision:5,is_active:true,coordinates_json:[[101.2,6.8],[101.21,6.8]],reverse_coordinates_json:[]};
const origin="https://fixture.invalid";
const endpoint=origin+"/functions/v1/hdms-public-confirmed-turns";
const scope={routeId:route.id,direction:"FORWARD"};
const label="เลี้ยวซ้ายที่แยก";

test("citizen source uses exact backend digest and refuses changed snapshot, unsafe endpoints and caches",async()=>{
  let calls=0,cache="no-store";
  const cfg={enabled:true,approvedOrigin:origin,endpoint,detour:route,direction:scope.direction,transport:async(url,options)=>{
    calls++;
    assert.equal(url.origin,origin);
    assert.equal(url.searchParams.get("routeId"),scope.routeId);
    assert.equal(url.searchParams.get("direction"),scope.direction);
    assert.equal(options.credentials,"omit");
    assert.equal(options.redirect,"error");
    return Response.json({present:true},{headers:{"cache-control":cache}});
  }};
  assert.equal(await preparePublicFocusTurnReadSource({...cfg,enabled:false}),null);
  assert.equal(await preparePublicFocusTurnReadSource({...cfg,endpoint:"https://foreign.invalid/functions/v1/hdms-public-confirmed-turns"}),null);
  assert.equal(await preparePublicFocusTurnReadSource({...cfg,direction:"REVERSE"}),null);
  const source=await preparePublicFocusTurnReadSource(cfg);
  const expected=await buildExactPublishedTurnContext({...route,explicit_line:route.coordinates_json},scope);
  const current=source.scopeFor(route,scope.direction);
  assert.deepEqual(current,expected);
  assert.equal(source.scopeFor({...route,description:route.description+"\nผ่านสะพาน"},"FORWARD"),null);
  assert.equal(source.scopeFor(route,"REVERSE"),null);
  assert.equal(await source.readFresh({...current,revision:"a".repeat(64)},new AbortController().signal),null);
  assert.equal(calls,0);
  assert.deepEqual(await source.readFresh(current,new AbortController().signal),{present:true});
  cache="max-age=15";
  assert.equal(await source.readFresh(current,new AbortController().signal),null);
});

test("missing or invalid geometry revisions cannot establish a public reader or contact its transport",async()=>{
  let calls=0;
  const cfg={enabled:true,approvedOrigin:origin,endpoint,direction:scope.direction,transport:async()=>{
    calls++;
    return Response.json(null,{headers:{"cache-control":"no-store"}});
  }};
  const {geometry_revision:geometryRevision,...unversioned}=route;
  assert.equal(geometryRevision,5);
  const invalid=[unversioned,...[undefined,null,"5",true,0,-1,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1]
    .map(geometry_revision=>({...route,geometry_revision}))];
  for (const detour of invalid) {
    assert.equal(await buildExactPublishedTurnContext({...detour,explicit_line:route.coordinates_json},scope),null);
    assert.equal(await preparePublicFocusTurnReadSource({...cfg,detour}),null);
  }
  for (const geometry_revision of [1,Number.MAX_SAFE_INTEGER]) {
    const detour={...route,geometry_revision};
    assert.ok(await buildExactPublishedTurnContext({...detour,explicit_line:route.coordinates_json},scope));
    assert.ok(await preparePublicFocusTurnReadSource({...cfg,detour}));
  }
  assert.equal(calls,0);
});

test("owner preview alone exposes selected known coordinates; public path does not reveal draft identity",async()=>{
  const publicContext=await buildExactPublishedTurnContext({...route,explicit_line:route.coordinates_json},scope);
  const step=publicContext.guidance[0];
  const staff={status:"CURRENT",confirmation:"VERIFIED",draftId:"D2-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",direction:"FORWARD",
    contextFingerprint:"b".repeat(64),guidance:[{id:"priv-two",number:2,instruction:label,maneuver:"LEFT"}],
    turns:[{id:"priv-two",number:2,coordinate:[101.205,6.8]}]};
  let previewCalls=0;
  const store={reviewPreview:async()=>{previewCalls++;return {snapshot:{context:publicContext,staff},version:0,receipt:null};}};
  const args={ownerEnabled:true,publicEnabled:false,ownerOrigin:origin,store};
  const request=()=>new Request(origin+"/review",{method:"POST",headers:{Origin:origin,"Sec-Fetch-Site":"same-origin",
    "x-hdms-owner-request":"1","Content-Type":"application/json"},body:JSON.stringify({action:"PREVIEW",...scope,draftId:staff.draftId})});
  const guest=createConfirmedTurnPublicationRoutes({...args,verifyReviewer:async()=>null});
  assert.equal((await guest.owner(request())).status,403);
  assert.equal(previewCalls,0);
  const owner=createConfirmedTurnPublicationRoutes({...args,verifyReviewer:async()=>"verified-editor"});
  const response=await owner.owner(request());
  assert.equal(response.status,200);
  const data=await response.json();
  assert.deepEqual(data.steps,[{id:step.id,number:2,instruction:label,selectable:true,coordinate:[101.205,6.8],selected:false}]);
  assert.doesNotMatch(JSON.stringify(data),/D2-|priv-two/);
  assert.equal(await (await owner.publicRead(new Request(endpoint))).json(),null);
});


test("only the exact approved citizen origin can receive the public no-store response",async()=>{
  let reads=0;
  const routes=createConfirmedTurnPublicationRoutes({publicEnabled:true,approvedPublicOrigin:"https://approved-public.invalid",
    store:{currentRead:async()=>{reads++;return null;}}});
  const url=endpoint+"?"+new URLSearchParams({...scope,revision:"a".repeat(64)});
  const foreign=await routes.publicRead(new Request(url,{headers:{Origin:"https://foreign.invalid"}}));
  assert.equal(foreign.status,403);assert.equal(reads,0);
  assert.equal(foreign.headers.get("Access-Control-Allow-Origin"),null);
  const allowed=await routes.publicRead(new Request(url,{headers:{Origin:"https://approved-public.invalid"}}));
  assert.equal(allowed.status,200);assert.equal(reads,1);
  assert.equal(allowed.headers.get("Access-Control-Allow-Origin"),"https://approved-public.invalid");
  assert.match(allowed.headers.get("Cache-Control"),/^no-store/);
});
