import assert from "node:assert/strict";
import test from "node:test";
import { createOperatorInviteConnection } from "./operator-invite-connection.candidate.mjs";

const ref = "abcdefghijklmnopqrst"; // synthetic; no network in these tests
const role = "hdms_focus_operator_invite_runtime";
const projectUrl = "https://"+ref+".supabase.co";
const dsn = "postgresql://"+role+":fixture%3Aonly@db."+ref+".supabase.co:5432/postgres";
const ro={isolation:"REPEATABLE READ",readOnly:true}, rw={isolation:"SERIALIZABLE",readOnly:false};
const actor={actual_role:role,actual_login:role,restricted:true};
function fixture(identity) {
  const observed=[];
  const postgres=options=>{
    observed.push(options);
    return {begin: (mode,fn)=>{
      observed.push(mode);
      const tx = async q=>{
        const query = q.join("");
        observed.push(query);
        return query.includes("current_user") ? [identity] : [];
      };
      tx.unsafe = async (sql,args)=>{
        observed.push([sql,args]);
        return [{ok:true}];
      };
      return fn(tx);
    }};
  };
  return {observed,postgres};
}
test("only exact project and dedicated runtime DSN shape is accepted by the staged connector", () => {
  const {postgres,observed}=fixture(actor);
  for(const bad of [
    dsn.replace(role,"postgres"), dsn.replace(ref,"different-project"), dsn+"?sslmode=disable",
    dsn.replace("5432","6543"), dsn.replace(":fixture%3Aonly",""), dsn.replace("db.","pooler."),
  ]) assert.equal(createOperatorInviteConnection({projectUrl,dsn:bad,postgres}),null);
  assert.equal(createOperatorInviteConnection({projectUrl:projectUrl+"/auth",dsn,postgres}),null);
  assert.deepEqual(observed,[]);
  assert.ok(createOperatorInviteConnection({projectUrl,dsn,postgres}));
  assert.equal(observed[0].ssl,"verify-full");
  assert.equal(observed[0].user,role);
});
test("transactions verify both identities and restricted privileges before application queries", async () => {
  for(const identity of [{...actor,actual_login:"postgres"},{...actor,actual_role:"postgres"},{...actor,restricted:false}]){
    const {postgres,observed}=fixture(identity), db=createOperatorInviteConnection({projectUrl,dsn,postgres});
    let called=false;
    await assert.rejects(()=>db.transaction(rw,()=>{called=true}),/operator_invite_role/);
    assert.equal(called,false);
    assert.equal(observed.length,5);
  }
  const {postgres,observed}=fixture(actor), db=createOperatorInviteConnection({projectUrl,dsn,postgres});
  assert.deepEqual(await db.transaction(ro,tx=>tx.query("select $1",["safe"])),{rows:[{ok:true}]});
  assert.deepEqual(await db.transaction(rw,tx=>tx.query("select $1",["safe"])),{rows:[{ok:true}]});
  assert.ok(observed.includes("isolation level repeatable read read only"));
  assert.ok(observed.includes("isolation level serializable"));
  await assert.rejects(()=>db.transaction({isolation:"READ COMMITTED",readOnly:false},()=>{}),/operator_invite_mode/);
});
