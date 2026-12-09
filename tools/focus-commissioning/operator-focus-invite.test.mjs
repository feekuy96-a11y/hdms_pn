import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { createOperatorFocusInviteHandler } from "./operator-focus-invite.mjs";
import { createOperatorFocusInvitePostgres } from "./operator-focus-invite-postgres.mjs";
import { issueOperatorFocusInvite, revokeOperatorFocusInvite } from "./operator-focus-invite-admin.mjs";

// Supply the local package entry. There is no DB URL or network path.
test("administrator grants persist and reopen exact private routes, without affecting the pilot", async () => {
  const modulePath = process.env.HDMS_FOCUS_LOCAL_PGLITE;
  assert.ok(modulePath, "set HDMS_FOCUS_LOCAL_PGLITE to a local PGlite module file");
  const { PGlite } = await import(modulePath);
  const db = new PGlite();
  try {
    for (const file of ["fixture-before.sql", "private-slot.staged.sql", "private-slot-fixture.sql", "operator-invite.staged.sql"])
      await db.exec(await readFile(new URL(file, import.meta.url), "utf8"));
    // Match the deployed helper's existing SECURITY DEFINER mode in this disposable fixture.
    await db.exec("alter function public.doh_detour_has_active_event_link(text,boolean) security definer");
    const runtime = "hdms_focus_operator_invite_runtime";
    const store = createOperatorFocusInvitePostgres({ db: {
      transaction: (mode, work) => db.transaction(async tx => {
        await tx.exec(mode.readOnly ? "set transaction isolation level repeatable read read only" :
          "set transaction isolation level serializable read write");
        await tx.exec("set local role " + runtime);
        return work(tx);
      }),
    }});
    const origin = "https://fixture.invalid";
    const send = async (token, body) => {
      const handler = createOperatorFocusInviteHandler({ enabled: true, origin, store });
      const res = await handler(new Request(origin, {
        method: "POST", headers: { Authorization: "Bearer " + token, Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }));
      return [res.status, await res.json()];
    };
    const active = { routeId: "fixture-b", direction: "FORWARD" };
    const other = { routeId: "fixture-second", direction: "REVERSE" };
    const wrongDirection = { routeId: active.routeId, direction: "REVERSE" };
    const pilot = { routeId: "D-aa337c1d-536d-47ba-867a-292151263d2e", direction: "FORWARD" };
    const issue = (scope, ttl) => issueOperatorFocusInvite(db, scope, ttl);
    assert.equal(await issue({routeId:"missing",direction:"FORWARD"}), null);
    assert.equal(await issue(pilot), null);
    assert.equal(await issue(active,7201), null);
    const first = await issue(active);
    const second = await issue(other);
    assert.ok(first && second);
    assert.equal(await issue(active), null, "an existing live grant is not silently replaced");
    const preview = (token, scope) => send(token, { action:"PREVIEW", scope });
    assert.equal((await preview(first.token, wrongDirection))[0],403);
    assert.equal((await preview(first.token, other))[0],403);
    assert.equal((await preview(first.token.replace("hfo1_","hfi1_"),active))[0],403);
    for (const [grant,scope] of [[first,active],[second,other]]) {
      const [code,initial] = await preview(grant.token,scope);
      assert.equal(code,200);
      const save = {action:"SAVE",command:{scope,change:{number:1,coordinate:[101.001,6],
          slotVersion:initial.slotVersion,contextFingerprint:initial.contextFingerprint}}};
      assert.deepEqual(await send(grant.token,save),[200,{status:"saved",slotVersion:1}]);
      assert.equal((await send(grant.token,save))[0],409);
      const [opened,saved] = await preview(grant.token,scope);
      assert.equal(opened,200);
      assert.equal(saved.slotVersion,1);
      assert.deepEqual(saved.turns[0].coordinate,[101.001,6]);
    }
    assert.equal(await revokeOperatorFocusInvite(db,other,first.digest), false);
    assert.equal(await revokeOperatorFocusInvite(db,active,first.digest), true);
    assert.equal((await preview(first.token,active))[0],403);
    assert.equal((await preview(second.token,other))[0],200);
    const expire = await issue(wrongDirection, 1);
    assert.ok(expire);
    await new Promise(resolve => setTimeout(resolve,1100));
    assert.equal((await preview(expire.token,wrongDirection))[0],403);
    const faq = (await db.query("select to_regnamespace('hdms_focus_direct') is null as no_publication, not has_schema_privilege($1,'hdms_focus_private','USAGE') as no_pilot, not has_function_privilege($1,'hdms_focus_operator_invite.admin_grant(text,text,text,text,integer)','EXECUTE') as no_issue", [runtime])).rows[0];
    assert.deepEqual(faq,{no_publication:true,no_pilot:true,no_issue:true});
    assert.deepEqual((await db.query("select slot_version::int as version,saved from hdms_focus_private.slot")).rows,
      [{version:1,saved:{fixture:"invite-pilot-unchanged"}}]);
    const persisted = await db.query("select count(*)::int as n from hdms_focus_operator.slot");
    assert.equal(persisted.rows[0].n,2);
    assert.equal((await db.query("select count(*)::int as n from hdms_focus_operator_invite.grant_entry where secret_hash in ($1,$2,$3)",[first.digest,second.digest,expire.digest])).rows[0].n,3);
    await db.query("delete from hdms_focus_operator_invite.grant_entry where secret_hash in ($1,$2,$3)",[first.digest,second.digest,expire.digest]);
    await db.query("delete from hdms_focus_operator.slot where (route_id=$1 and direction=$2) or (route_id=$3 and direction=$4)",[active.routeId,active.direction,other.routeId,other.direction]);
    assert.equal((await db.query("select count(*)::int as n from hdms_focus_operator.slot")).rows[0].n,0);
    assert.equal((await db.query("select count(*)::int as n from hdms_focus_operator_invite.grant_entry")).rows[0].n,0);
  } finally { await db.close(); }
});
