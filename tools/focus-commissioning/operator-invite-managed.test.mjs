import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { issueOperatorFocusInvite, revokeOperatorFocusInvite } from "./operator-focus-invite-admin.mjs";

// Disposable memory-only database. Model the verified managed role shape:
// CREATEROLE+BYPASSRLS, owner of canonical relations, not SUPERUSER.
test("managed admin can issue/revoke without retaining the definer's SET role", async()=>{
  const {PGlite}=await import(process.env.HDMS_FOCUS_LOCAL_PGLITE);
  const db=new PGlite();
  const scope={routeId:"fixture-b",direction:"FORWARD"};
  try {
    await db.exec("create role focus_fixture_admin nologin createrole bypassrls");
    await db.exec("grant usage,create on schema public to focus_fixture_admin");
    // PGlite's template catalog is not a managed PostgreSQL database owner;
    // bootstrap empty schemas here, then have the managed-style admin install all objects.
    for (const name of ["hdms_focus_operator", "hdms_focus_private", "hdms_focus_operator_invite"])
      await db.exec("create schema "+name+" authorization focus_fixture_admin");
    await db.exec("set role focus_fixture_admin");
    for (const f of ["fixture-before.sql","private-slot.staged.sql","private-slot-fixture.sql","operator-invite.staged.sql"])
      await db.exec((await readFile(new URL(f,import.meta.url),"utf8"))
        .replace(/^create schema (?:hdms_focus_operator|hdms_focus_private|hdms_focus_operator_invite);$/gm,""));
    const [admin]=(await db.query("select rolsuper,rolcreaterole,rolbypassrls,pg_has_role(current_user,'hdms_focus_operator_invite_definer','SET') as retains_set from pg_roles where rolname=current_user")).rows;
    assert.deepEqual(admin,{rolsuper:false,rolcreaterole:true,rolbypassrls:true,retains_set:false});
    const i=await issueOperatorFocusInvite(db,scope);
    assert.ok(i);
    assert.equal(await revokeOperatorFocusInvite(db,scope,i.digest),true);
    await db.query("delete from hdms_focus_operator_invite.grant_entry where secret_hash=$1 and route_id=$2 and direction=$3",[i.digest,scope.routeId,scope.direction]);
    assert.equal((await db.query("select count(*)::int as n from hdms_focus_operator_invite.grant_entry")).rows[0].n,0);
  } finally { await db.close(); }
});
