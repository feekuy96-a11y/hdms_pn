import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createInitialLongdoReservation } from "./owner-native-capability.mjs";

test("private Worker overlay preserves legacy entry and claims approved capability once with no credential data", async t=>{
  const work=mkdtempSync(join(tmpdir(),"owner-capability-qa-"));
  t.after(()=>rmSync(work,{recursive:true,force:true}));
  const source=join(work,"input"), stage=join(work,"stage");
  mkdirSync(join(source,".openai"),{recursive:true});
  mkdirSync(join(source,"dist/server"),{recursive:true});
  const project_id="local-only-fixture";
  const kept={project_id,d1:null,r2:null,capabilities:[]};
  writeFileSync(join(source,".openai/hosting.json"),JSON.stringify(kept));
  const legacy='export default {fetch:()=>new Response("unchanged fixture root")};';
  writeFileSync(join(source,"dist/server/index.js"),legacy);
  const here=fileURLToPath(new URL(".",import.meta.url));
  execFileSync(process.execPath,[join(here,"stage-native-owner-capability.mjs"),source,stage,project_id]);
  assert.equal(readFileSync(join(stage,"dist/server/index.js"),"utf8"),legacy);
  const manifest=JSON.parse(readFileSync(join(stage,".openai/hosting.json"),"utf8"));
  assert.deepEqual(manifest,{...kept,d1:"DB"});
  const ddl=readFileSync(join(stage,"drizzle/0000_owner_native_capability.sql"),"utf8");
  const db1=new DatabaseSync(join(work,"sqlite"));
  db1.exec(ddl);
  const db2=new DatabaseSync(join(work,"sqlite"));
  t.after(()=>{db1.close();db2.close();});
  const native=db=>({withSession(constraint){
    assert.equal(constraint,"first-primary");
    return {prepare(sql){return {bind(...args){return {first:async()=>db.prepare(sql).get(...args)??null}}}}};
  }});
  const scope="hdms-owner-longdo-pattani-doh-hospital-ab-initial";
  const until=String(Math.floor(Date.now()/1000)+80);
  const first={HDMS_OWNER_LONGDO_ONE_USE_ENABLED:"1",HDMS_OWNER_LONGDO_ONE_USE_ENDS_AT:until,DB:native(db1)};
  const second={...first,DB:native(db2)};
  assert.equal(await createInitialLongdoReservation({...first,HDMS_OWNER_LONGDO_ONE_USE_ENABLED:"0"},"fixture")("fixture",scope),false);
  assert.equal(await createInitialLongdoReservation(first,"fixture")("other",scope),false);
  assert.equal(await createInitialLongdoReservation(first,"fixture")("fixture","unapproved"),false);
  assert.equal(db1.prepare("select count(*) as count from hdms_owner_native_capability").get().count,0);
  const both=await Promise.all([first,second].map(env=>createInitialLongdoReservation(env,"fixture")("fixture",scope)));
  assert.equal(both.filter(Boolean).length,1);
  const values=db2.prepare("select * from hdms_owner_native_capability").all();
  assert.equal(values.length,1);
  assert.deepEqual(Object.keys(values[0]),["scope_hash","used","deadline"]);
  assert.match(values[0].scope_hash,/^[a-f0-9]{64}$/);
  assert.equal(await createInitialLongdoReservation({...second,HDMS_OWNER_LONGDO_ONE_USE_ENDS_AT:String(Number(until)+60)},"fixture")("fixture",scope),false);
  if (process.env.HDMS_SITES_PACKAGE_HELPER) {
    const archive=join(work,"site.tar.gz");
    execFileSync(process.execPath,[process.env.HDMS_SITES_PACKAGE_HELPER,stage,archive]);
    const archived=execFileSync("tar",["-tzf",archive],{encoding:"utf8"});
    for (const path of ["dist/.openai/hosting.json","dist/.openai/drizzle/0000_owner_native_capability.sql",
      "dist/.openai/drizzle/meta/_journal.json","dist/server/index.js","dist/server/owner-native-capability.mjs"])
      assert.ok(archived.split("\n").some(line=>line===path || line==="./"+path),path);
    console.log("Official Sites package helper verified expected archive paths.");
  }
});
