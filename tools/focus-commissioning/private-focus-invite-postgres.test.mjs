import assert from "node:assert/strict";
import { test } from "node:test";
import { createPrivateFocusInvitePostgres } from "../../supabase/functions/_shared/private-focus-invite-postgres.mjs";

test("one transaction binds scoped SQL calls; decoding canonical values", async () => {
  const scope = {routeId:"fixture-b", direction:"FORWARD"};
  const digest = "a".repeat(64);
  const values = {access:{allowed:true},route:{geometry_revision:"4"},slot:{version:"0"},save:{version:"1"}};
  const history = [];
  const db = {transaction: (_mode, work) => work({query: async (sql, params) => {
    assert.match(sql,/^select hdms_focus_invite\.checkpoint\(/);
    assert.deepEqual(params.slice(1,4),[digest,scope.routeId,scope.direction]);
    history.push(params);
    return {rows:[{value:values[params[0]]}]};
  }})};
  const store = createPrivateFocusInvitePostgres({db});
  await store.transaction({readOnly:false,isolation:"SERIALIZABLE"}, async tx => {
    await assert.rejects(tx.readEligibleRoute(scope));
    assert.equal(await tx.authorizeOwnerScope({inviteHash:digest},scope),true);
    await assert.rejects(tx.readEligibleRoute({...scope,direction:"REVERSE"}));
    assert.equal((await tx.readEligibleRoute(scope)).geometry_revision,4);
    assert.equal((await tx.readPrivateSlot(scope)).version,0);
    assert.equal(await tx.compareAndSavePrivateSlot(scope,0,{fixture:true}),1);
  });
  assert.deepEqual(history.map(p=>p[0]),["access","route","slot","save"]);
  assert.deepEqual(history.at(-1).slice(4),[0,'{"fixture":true}']);
});
