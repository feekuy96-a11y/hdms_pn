import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createOwnerD1SessionStore } from "./owner-d1-session-store.mjs";
import { b64, digest } from "./owner-private-web-crypto.mjs";
import worker from "./private-owner-host-worker.mjs";

const migration = new URL("./d1/0001_owner_technical.sql",import.meta.url);
test("one native-style D1 adapter on real SQLite: primary-only commands, durable ciphertext, exact revoke, atomic budget", async t => {
  const dir=mkdtempSync(join(tmpdir(),"owner-d1-qa-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,"disposable.sqlite");
  const sqlite1=new DatabaseSync(path);
  sqlite1.exec(readFileSync(migration,"utf8"));
  const sqlite2=new DatabaseSync(path);
  t.after(()=>{sqlite1.close();sqlite2.close()});
  const clock=()=>Math.floor(Date.now()/1000);
  const binding=sqlite=>({withSession(constraint){
    assert.equal(constraint,"first-primary");
    return {prepare(sql){ const stmt=sqlite.prepare(sql); return {bind(...args){
      return {first:async()=>stmt.get(...args)??null};
    }} }};
  }});
  const scope="hdms-owner-longdo-pattani-doh-hospital-ab-initial", enabledUntil=clock()+240;
  const key=new Uint8Array(32).fill(7);
  const params={encryptionKey:key,expectedNonceIssuer:"fixture",ownerSubject:"only-owner",
    singleUse:{[scope]:enabledUntil}};
  const one=createOwnerD1SessionStore({...params,db:binding(sqlite1)});
  const two=createOwnerD1SessionStore({...params,db:binding(sqlite2)});
  const id=await digest("session A"), other=await digest("session B");
  const accessToken="fixture-encrypted-credential-never-in-db", expiresAt=clock()+180;
  const results=await Promise.all([one.reserveSend("only-owner"),two.reserveSend("only-owner")]);
  assert.equal(results.filter(Boolean).length,1);
  await one.issueChallenge(id,clock()+200);
  assert.equal((await Promise.all([one.consumeChallenge(id),two.consumeChallenge(id)])).filter(Boolean).length,1);
  assert.equal(await two.consumeChallenge(id),false);
  const nonce={issuer:"fixture",nonce:"10000000-0000-0000-0000-000000000001",expiresAt:clock()+20};
  assert.equal((await Promise.all([one.reserveNonce(nonce),two.reserveNonce(nonce)])).filter(Boolean).length,1);
  assert.equal(await two.reserveNonce(nonce),false);
  assert.equal(await one.reserveSingleNativeRequest("another",scope),false);
  assert.equal(await one.reserveSingleNativeRequest("only-owner","unconfigured"),false);
  assert.equal((await Promise.all([one.reserveSingleNativeRequest("only-owner",scope),two.reserveSingleNativeRequest("only-owner",scope)])).filter(Boolean).length,1);
  assert.equal(await two.reserveSingleNativeRequest("only-owner",scope),false);
  // Simulate later post-deadline cleanup without changing production TTL or clock SQL.
  sqlite1.exec("delete from hdms_owner_technical where namespace='one_use'");
  const closed=createOwnerD1SessionStore({...params,db:binding(sqlite2),singleUse:{[scope]:clock()-1}});
  assert.equal(await closed.reserveSingleNativeRequest("only-owner",scope),false);
  await one.issueSession(id,{accessToken,expiresAt});
  await two.issueSession(other,{accessToken,expiresAt});
  const safeRows=sqlite1.prepare("select sealed from hdms_owner_technical where namespace='session'").all().map(x=>x.sealed);
  assert.equal(safeRows.length,2);
  assert.notEqual(safeRows[0],safeRows[1]);
  assert.ok(safeRows.every(row=>!row.includes(accessToken)));
  assert.deepEqual(await two.readSession(id),{accessToken,expiresAt});
  await two.deleteSession(id);
  assert.equal(await one.readSession(id),null);
  assert.deepEqual(await one.readSession(other),{accessToken,expiresAt});
  const different=createOwnerD1SessionStore({...params,db:binding(sqlite2),encryptionKey:new Uint8Array(32).fill(8)});
  await assert.rejects(different.readSession(other),/owner_store_invalid_record/);
  const site="https://owner-host.invalid";
  const configuration={HDMS_OWNER_PRIVATE_SESSION_ENABLED:"1",HDMS_OWNER_PRIVATE_SITE_ORIGIN:site,
    HDMS_OWNER_AUTH_ORIGIN:"https://independent-auth.invalid",HDMS_OWNER_AUTH_UID:"10000000-0000-0000-0000-000000000000",
    HDMS_OWNER_AUTH_EMAIL:"fixture@example.invalid",HDMS_OWNER_AUTH_PUBLIC_KEY:"fixture",
    HDMS_OWNER_STORE_TRANSPORT:"D1_NATIVE",HDMS_OWNER_STORE_ISSUER:"fixture",
    HDMS_OWNER_SESSION_COOKIE_KEY:b64(new Uint8Array(32).fill(3)),HDMS_OWNER_STORE_ENCRYPTION_KEY:b64(key)};
  const request=new Request(site+"/api/owner/session/status");
  assert.equal((await worker.fetch(request,configuration)).status,503);
  assert.deepEqual(await (await worker.fetch(request,{...configuration,DB:binding(sqlite2)})).json(),{authenticated:false});
});
