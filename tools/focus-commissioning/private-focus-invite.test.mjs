import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { test } from "node:test";
import { createPrivateFocusInviteHandler } from "../../supabase/functions/_shared/private-focus-invite.mjs";

function fixture() {
  const token = 'hfi1_' + randomBytes(32).toString('base64url');
  const scope = {routeId:"synthetic-route", direction:"FORWARD"};
  const origin = "https://hdms.example";
  const expires = 100;
  const grant = { hash: createHash("sha256").update(token).digest("hex"), expires, revoked: false };
  let now = 0, reads = 0, writes = 0, slot = { version: 0 };
  const row = {id:scope.routeId, direction_mode:"TWO_WAY", is_active:true, geometry_revision:1,
    description:"=== ทิศทางขาไป ===\n1. เลี้ยวซ้าย\n=== ทิศทางขากลับ ===\n1. กลับรถ",
    explicit_line:[[101,6],[101.001,6],[101.002,6]]};
  const store = { transaction: (mode, work) => work({
    authorizeOwnerScope: ({inviteHash}, key) => inviteHash === grant.hash && key.routeId === scope.routeId &&
      key.direction === scope.direction && now < grant.expires && !grant.revoked,
    readEligibleRoute: () => { reads++; return row; },
    readPrivateSlot: () => slot,
    compareAndSavePrivateSlot: (_scope, version, saved) => {
      assert.equal(mode.isolation, "SERIALIZABLE");
      assert.equal(mode.readOnly, false);
      assert.equal(version, slot.version);
      writes++;
      slot = {version:version+1,saved};
      return slot.version;
    }
  }) };
  const handle = createPrivateFocusInviteHandler({enabled:true, origin, store});
  const preview = (key=scope) => ({action:"PREVIEW", scope:key});
  const save = (state, key=scope) => ({action:"SAVE", command:{scope:key,change:{
    slotVersion:state.slotVersion, contextFingerprint:state.contextFingerprint, number:1, coordinate:[101.001,6]
  }}});
  return { scope, token, grant, expire:()=>{now=expires;}, count:()=>[reads,writes], preview, save,
    request: (body, options={}) => handle(new Request("https://edge.example/invite"+(options.query??""),{
      method:"POST", headers:{origin:options.origin??origin, "content-type":"application/json",
        authorization:"Bearer "+(options.token??token)}, body:JSON.stringify(body)
    })) };
}

test("invited direction can save and reopen; stale submission cannot overwrite", async()=>{
  const f=fixture(), opened=await f.request(f.preview());
  assert.equal(opened.status,200);
  assert.equal(opened.headers.get("cache-control"),"private, no-store");
  const state=await opened.json();
  assert.equal((await f.request(f.save(state))).status,200);
  const reopened=await (await f.request(f.preview())).json();
  assert.deepEqual(reopened.turns[0].coordinate,[101.001,6]);
  assert.equal((await f.request(f.save(state))).status,409);
  assert.equal(f.count()[1],1);
});
test("grant denies other route or direction without reading records or saving", async()=>{
  const f=fixture(), invalid = [{...f.scope,direction:"REVERSE"},{...f.scope,routeId:"other-route"}];
  for (const key of invalid) {
    assert.equal((await f.request(f.preview(key))).status,403);
    assert.equal((await f.request(f.save({slotVersion:0,contextFingerprint:"a".repeat(64)},key))).status,403);
  }
  assert.deepEqual(f.count(),[0,0]);
});
test("expiry at the boundary and revocation after preview deny saving", async()=>{
  for (const operation of [f=>f.expire(),f=>{f.grant.revoked=true;}]) {
    const f=fixture(), state=await (await f.request(f.preview())).json();
    operation(f);
    assert.equal((await f.request(f.save(state))).status,403);
    assert.equal((await f.request(f.preview())).status,403);
    assert.deepEqual(f.count(),[1,0]);
  }
});
test("rejects wrong origin, photo invite, credentials in query and oversize",async()=>{
  const f=fixture();
  assert.equal((await f.request(f.preview(),{origin:"https://not-hdms.example"})).status,403);
  assert.equal((await f.request(f.preview(),{token:f.token.slice(5)})).status,403);
  assert.equal((await f.request(f.preview(),{query:"?invite=invalid"})).status,415);
  assert.equal((await f.request(f.preview({routeId:"x".repeat(9000),direction:"FORWARD"}))).status,422);
  assert.deepEqual(f.count(),[0,0]);
});
