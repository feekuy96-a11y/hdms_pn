import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const fixtureRoot=resolve(process.env.SPLIT_PROOF_FIXTURE);
const load=path=>import(pathToFileURL(resolve(fixtureRoot,path)).href);
const {createManagedOwnerSigner,opaqueOwnerActor}=await load("supabase/functions/_shared/hdms-private-owner-proof.mjs");
const {createProtectedSplitReceiver,actorRpc,splitPath,splitIssuer,splitAudience}=await load("supabase/functions/hdms-owner-split-drafts/receiver.ts");
function sql(statement) {
  return execFileSync("docker",["exec","-i","hdms-split-protected","psql","-XAtq","-h","127.0.0.1","-U","postgres","-v","ON_ERROR_STOP=1"],{input:statement,encoding:"utf8"}).trim();
}
const data=a=>Buffer.from(JSON.stringify(a)).toString("base64");
const wireRpc=args=>{
  const encoded=data(args);
  return JSON.parse(sql(`set role service_role;
with x as (select convert_from(decode('${encoded}','base64'),'UTF8')::jsonb as p)
select public.doh_staff_actor_split_detour_draft(p->>'p_actor_hash',p->>'p_action',p->>'p_id',
(p->>'p_expected')::integer,(p->>'p_operation')::uuid,p->>'p_fingerprint',p->'p_payload',p->>'p_direction',coalesce((p->>'p_limit')::integer,25))::text from x;`));
};
test("exact signed receiver + disposable PostgreSQL: opposite saves, retained private slots, stale/actorless denied, attribution atomic",async()=>{
  const ownerId="opaque-side-cas-fixture-owner", siteOrigin="https://owner-fixture.invalid", edgeOrigin="https://edge-fixture.invalid";
  const identity={ownerId,siteOrigin,issuer:splitIssuer};
  const key=await crypto.subtle.generateKey("Ed25519",false,["sign","verify"]);
  const now=()=>1820000000;
  const expectedActor=await opaqueOwnerActor(identity);
  const expectedActorHash=Buffer.from(expectedActor,"base64url").toString("hex");
  const signer=createManagedOwnerSigner({...identity,enabled:true,nativeDispatchVerified:true,
    audience:splitAudience,path:splitPath,getChatGPTUser:async()=>({userId:ownerId}),privateKey:key.privateKey,now});
  const nonces=new Set(), photos=new Set(); let calls=0;
  const receiver=createProtectedSplitReceiver({enabled:true,edgeOrigin,siteOrigin,publicKey:key.publicKey,expectedActor,now,
    async consumeNonce({nonce}) { if(nonces.has(nonce))return false; nonces.add(nonce); return true; },
    async serverRpc(name,args) { assert.equal(name,actorRpc); assert.equal(args.p_actor_hash,expectedActorHash); calls++; return {data:wireRpc(args)}; },
    createStorage:()=>({
      async upload(path){photos.add(path);}, async remove(paths){for(const path of paths)photos.delete(path);},
      async sign(){throw Error("provider URL exposed");}, async download(){throw Error("unneeded");},
    }),
  });
  const edge=(body,proof)=>new Request(edgeOrigin+splitPath,{method:"POST",headers:{"Content-Type":"application/json",...(proof?{"X-HDMS-Owner-Assertion":proof}:{})},body});
  async function proof(body) {
    const req=new Request(siteOrigin+"/api/owner/split-drafts",{method:"POST",headers:{Origin:siteOrigin,"Sec-Fetch-Site":"same-origin"},body});
    const value=await signer(req,body); assert.ok(value); return value;
  }
  async function send(body) { const raw=JSON.stringify(body); return receiver(edge(raw,await proof(raw))); }
  const detourId="D2-0ab3e928-882a-4fc7-974c-083889c26bd6";
  const read={action:"readDraft",detourId}, raw=JSON.stringify(read);
  assert.equal((await receiver(edge(raw))).status,403);
  assert.equal((await receiver(edge(raw+" ",await proof(raw)))).status,403);
  assert.equal(calls,0);
  const init=await (await send(read)).json();
  assert.deepEqual(init.directionRevisions,{ab:0,ba:0});
  const pic="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO8Z6RYAAAAASUVORK5CYII=";
  const make=(direction,operationId)=> {
    const left=direction==="ab",start=left?[101.3,6.9]:[101.42,6.92],end=left?[101.4,6.91]:[101.31,6.91];
    const newPhoto={mimeType:"image/png",dataBase64:pic};
    return {action:"saveDraftDirection",detourId,direction,operationId,expectedDirectionRevision:init.directionRevisions[direction],
      details:{roadSide:left?"left":"right",start:{coord:start,...(left?{newPhoto}:{})},end:{coord:end,...(!left?{newPhoto}:{})},line:[start,end]}};
  };
  const a=make("ab",crypto.randomUUID()), b=make("ba",crypto.randomUUID());
  for(const body of [a,b, a]) {
    const saved=await send(body);
    assert.equal(saved.status,200,await saved.clone().text());
  }
  const stale=await send(make("ab",crypto.randomUUID()));
  assert.equal(stale.status,409);
  const sameProof=await proof(raw);
  assert.equal((await receiver(edge(raw,sameProof))).status,200);
  const after=calls;
  assert.equal((await receiver(edge(raw,sameProof))).status,403);
  assert.equal(calls,after);
  const text=await (await send(read)).text(), reopened=JSON.parse(text);
  assert.deepEqual(reopened.directionRevisions,{ab:1,ba:1});
  assert.equal(reopened.revision,3);
  assert.deepEqual(reopened.details.ab.line,a.details.line);
  assert.deepEqual(reopened.details.ba.line,b.details.line);
  assert.equal(reopened.details.ab.start.hasPhoto,true);
  assert.equal(reopened.details.ba.end.hasPhoto,true);
  assert.equal(reopened.details.ba.start.hasPhoto,undefined);
  assert.doesNotMatch(text,/photoPath|https:/);
  assert.equal(photos.size,2);
  assert.equal(sql("select count(*) from hdms_private.split_detour_operations where actor_hash = '"+expectedActorHash+"' and operation_action='saveDraftDirection';"),"2");
  assert.equal(sql("select has_function_privilege('service_role', 'public.doh_staff_split_detour_draft(text,text,integer,uuid,text,jsonb,text,integer)','EXECUTE');"),"f");
  assert.equal(sql("select has_function_privilege('anon', 'public.doh_staff_actor_split_detour_draft(text,text,text,integer,uuid,text,jsonb,text,integer)','EXECUTE');"),"f");
  // Force an attribution write failure inside the actor wrapper. If save and
  // receipt were not one transaction, AB would incorrectly advance to revision 2.
  sql("create function hdms_private.fail_fixture_attribution() returns trigger language plpgsql as $$begin raise exception 'fixture attribution failed'; end$$; create trigger fail_fixture_attribution before update on hdms_private.split_detour_operations for each row execute function hdms_private.fail_fixture_attribution();");
  const fail=make("ab",crypto.randomUUID()); fail.expectedDirectionRevision=1;
  fail.details.start={coord:fail.details.start.coord,keepPhoto:true};
  const failed=await send(fail);
  assert.equal(failed.status,503);
  assert.equal(sql("select direction_revision from hdms_private.split_detour_directions where direction='ab';"),"1");
  assert.equal(sql("select count(*) from hdms_private.split_detour_operations;"),"2");
});
