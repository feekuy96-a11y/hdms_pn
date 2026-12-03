import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile } from "node:fs/promises";
import { changeConfirmedTurnPublication, getCurrentPublishedTurnPayload } from "./producer.mjs";
const run = promisify(execFile);
const container = "supabase_db_project";
const role = "set role hdms_turn_review_fixture;";
const psql = async (query) => {
  try {
    return (await run("docker", ["exec",container,"psql","-X","-Atq","-U","postgres","-d","postgres",
      "-v","ON_ERROR_STOP=1","-c",query], {timeout:12000})).stdout.trim();
  } catch (error) {
    // Never include command text/raw receipts in published QA logs.
    throw new Error(/permission denied/i.test(error.stderr ?? "") ? "fixture permission denied" : "fixture PostgreSQL command failed");
  }
};
const literal = value => "'" + String(value).replaceAll("'","''") + "'";

export async function checkDurableReview({ before, after, reverse, view, stale }) {
  if (process.env.CI !== "true" || process.env.QA_TURN_DURABLE_REVIEW !== "1") throw new Error("Disposable runner only.");
  await psql(await readFile(new URL("./receipts-fixture.sql",import.meta.url),"utf8"));
  const actor = {role:"OWNER_REVIEWER",issuer:"synthetic-reviewed-owner",subject:"fixture-editor"};
  const key = {routeId:"DT-synthetic-public",direction:"FORWARD"};
  const published = { ...key, state:"PUBLISHED", revision:"a".repeat(64),
    guidance:after.steps.map(({number,maneuver,instruction})=>({id:`pub-${number}`,number,maneuver,instruction})) };
  let stillPublic = true;
  const current = async ({routeId,direction}) => {
    if (!stillPublic || routeId!==key.routeId || direction!==key.direction) return null;
    const read = await view("ab");
    return {context:published,staff:{status:"CURRENT",confirmation:"VERIFIED",draftId:read.detourId,
      direction:"FORWARD",contextFingerprint:read.contextFingerprint,guidance:read.steps,turns:read.turns}};
  };
  const authority = {
    ownerMayReview: async (candidate, target) => candidate.issuer===actor.issuer && candidate.subject===actor.subject &&
      target.routeId===key.routeId && target.direction===key.direction,
    write: async (target,version,decide) => {
      const next = decide(await current(target));
      if (next===undefined) return null;
      const raw = await psql(`${role} select reviewed_turns_qa.compare_save(${literal(target.routeId)},${literal(target.direction)},${version},${next === null ? 'null::jsonb' : literal(JSON.stringify(next))+'::jsonb'});`);
      return raw ? JSON.parse(raw) : null;
    },
    read: async target => {
      const live = await current(target);
      if (!live) return null;
      const raw = await psql(`${role} select jsonb_build_object('version', version, 'receipt', receipt)
        from reviewed_turns_qa.receipts where route_id=${literal(target.routeId)} and direction=${literal(target.direction)};`);
      return raw ? {current:live,stored:JSON.parse(raw)} : null;
    },
  };
  // Use SQL NULL on revoke, not JSONB null, to keep private payload unrecoverable through reads.
  const supported = (read, ids) => ({action:"REVIEW",publicRevision:published.revision,staffFingerprint:read.contextFingerprint,
    approved:read.turns.filter(t=>ids.includes(t.number)).map(t=>({staffStepId:t.id,publicStepId:`pub-${t.number}`,coordinate:t.coordinate}))});
  const payload = () => getCurrentPublishedTurnPayload(authority,key,published.revision);
  const change = (who, version, what) => changeConfirmedTurnPublication(authority,who,key,version,what);
  const numbers = p => p?.turns.map(t=>t.number);
  assert.equal(await payload(),null);
  assert.equal(await change(null,0,supported(after,[2])),null);
  assert.equal(await change({...actor,subject:"not-owner"},0,supported(after,[2])),null);
  assert.equal(await change(actor,0,{...supported(after,[2]),staffFingerprint:"f".repeat(64)}),null);
  const first = await change(actor,0,supported(before,[1,3]));
  assert.equal(first.version,1);
  assert.deepEqual(numbers(await payload()),[1,3],"confirmed #2 is not yet reviewed");
  const race = await Promise.all([change(actor,1,supported(after,[1,2,3])),change(actor,1,supported(after,[1,2,3]))]);
  assert.equal(race.filter(Boolean).length,1);
  const warm = await payload();
  assert.deepEqual(numbers(warm),[1,2,3]);
  assert.deepEqual(Object.keys(warm),["version","routeId","direction","revision","turns"]);
  for (const t of warm.turns) assert.deepEqual(Object.keys(t),["id","number","coordinate"]);
  assert.equal(JSON.stringify(warm).includes(after.detourId),false);
  assert.equal(await getCurrentPublishedTurnPayload(authority,{...key,direction:"REVERSE"},published.revision),null);
  assert.equal(await getCurrentPublishedTurnPayload(authority,key,"z".repeat(64)),null);
  assert.equal(await change(actor,1,{action:"WITHDRAW"}),null);
  const withdrawn = await change(actor,2,{action:"WITHDRAW"});
  assert.equal(withdrawn.version,3);assert.equal(withdrawn.receipt,null);assert.equal(await payload(),null);
  assert.deepEqual(numbers(warm),[1,2,3],"warm history exists; endpoint supplies no stale substitute");
  const reopened = await change(actor,3,supported(after,[2]));
  assert.equal(reopened.version,4);
  assert.deepEqual(numbers(await payload()),[2]);
  stillPublic=false;assert.equal(await payload(),null);stillPublic=true;
  await stale();assert.equal(await payload(),null);assert.deepEqual((await view("ba")).turns,reverse.turns);
  await assert.rejects(psql("set role anon; select receipt from reviewed_turns_qa.receipts;"),/permission denied/);
  await assert.rejects(psql("set role authenticated; select receipt from reviewed_turns_qa.receipts;"),/permission denied/);
  console.log("Actual private #232 → durable explicit review/revocation CAS → exact public projection: one concurrent winner; stale/unlisted/revoked fail closed; anonymous/private isolation passed.");
}
