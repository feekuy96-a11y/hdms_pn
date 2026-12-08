import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import test from "node:test";
import { ROADNET_CSV_HEADERS } from "../roadnet-csv.mjs";
import { stageRoadnetCsv } from "./stage-roadnet-csv.mjs";
import { receiveRoadnetCsv } from "./stage-roadnet-csv-http.mjs";

const pieceId = "11111111-1111-4111-8111-111111111111";
const otherPiece = "22222222-2222-4222-8222-222222222222";
const operationId = "bb333333-3333-4333-8333-333333333333";
const bearer = "rni1_" + Buffer.alloc(32, 17).toString("base64url");
const expired = "rni1_" + Buffer.alloc(32, 18).toString("base64url");
const fixtureSection = { districtCode: "001", roadNo: "0007", csNo: "0081", startMm: 0, endMm: 400_000 };
const bytes = (row = "0+100,0+200,40,20,20,synthetic-evidence,synthetic-status,synthetic-note", bom = false) =>
  Buffer.from((bom ? "\uFEFF" : "") + ROADNET_CSV_HEADERS.row.join(",") + "\n" + row + "\n");
const request = (change = {}) => ({ bearer, pieceId, kind: "row", operationId, bytes: bytes(), ...change });
const scope = () => ({ pieceId, kind: "row", section: fixtureSection });
const sha = (data) => createHash("sha256").update(data).digest("hex");
const neverStage = () => assert.fail("unexpected staging");
const statuses = (s) => ({ status: s });

test("auth precedes touching input, and denied/expired/wrong scope never reach preview or stage", async () => {
  const query = request();
  Object.defineProperty(query, "bytes", { get() { return assert.fail("unauthorized bytes read"); } });
  for (const authorize of [
    () => null, // caller reports missing/expired/revoked
    () => ({ ...scope(), pieceId: otherPiece }),
    () => ({ ...scope(), kind: "pavement" }),
    () => ({ ...scope(), section: { ...fixtureSection, csNo: "not-verified" } }),
  ]) {
    assert.deepEqual(await stageRoadnetCsv(query, { authorize, stage: neverStage }), statuses("denied"));
  }
  assert.deepEqual(await stageRoadnetCsv(request({ bearer: bearer.replace("rni1_", "hfi1_") }), {
    authorize: neverStage, stage: neverStage,
  }), statuses("denied"));
  assert.deepEqual(await stageRoadnetCsv(request({ kind: "registry" }), {
    authorize: neverStage, stage: neverStage,
  }), statuses("denied"));
});

test("only normalized allowed private fields reach staging; digest binds exact source bytes, including BOM", async () => {
  let first;
  for (const bom of [false, true]) {
    const blob = bytes(undefined, bom);
    const reply = await stageRoadnetCsv(request({ bytes: blob }), {
      authorize: (q) => {
        assert.deepEqual(q, { inviteHash: sha(bearer), pieceId, kind: "row" });
        return scope();
      },
      stage: (batch) => {
        assert.equal(batch.fileSha256, sha(blob));
        assert.equal(batch.pieceId, pieceId);
        assert.equal(batch.operationId, operationId);
        const row = batch.rows[0];
        assert.deepEqual([row.startMm, row.endMm, row.data.leftWidthMm, row.data.evidence],
          [100000, 200000, 20000, "synthetic-evidence"]);
        assert.equal(Object.hasOwn(row, "section"), false);
        assert.equal(Object.hasOwn(batch, "bearer"), false);
        assert.equal(Object.hasOwn(batch, "bytes"), false);
        if (!first) first = batch;
        else {
          assert.deepEqual(batch.rows, first.rows);
          assert.notEqual(batch.fileSha256, first.fileSha256);
        }
        return "staged";
      },
    });
    assert.deepEqual(reply, statuses("staged"));
  }
});

test("malformed, crossing exact piece bounds, or unresolved preview warnings never stage", async () => {
  const deps = { authorize: scope, stage: neverStage };
  assert.deepEqual(await stageRoadnetCsv(request({ bytes: Buffer.from("bad csv") }), deps), statuses("invalid"));
  assert.deepEqual(await stageRoadnetCsv(request({ bytes: bytes("0+100,0+600,40,20,20,_,_,_") }), deps), statuses("invalid"));
  assert.deepEqual(await stageRoadnetCsv(request({ bytes: bytes("0+100,0+200,41,20,20,_,_,_") }), deps), statuses("review_required"));
});

test("null or unexpected stages, endpoint errors and revoked races are normalized and never echoed", async () => {
  for (const stage of [() => null, () => ({ note: "private" }), () => { throw Error(bearer); }]) {
    assert.deepEqual(await stageRoadnetCsv(request(), { authorize: scope, stage }), statuses("unavailable"));
  }
  assert.deepEqual(await stageRoadnetCsv(request(), {
    authorize: () => { throw Error("private"); }, stage: neverStage,
  }), statuses("unavailable"));
  for (const code of ["replayed", "denied", "conflict"]) {
    assert.deepEqual(await stageRoadnetCsv(request(), { authorize: scope, stage: () => code }), statuses(code));
  }
});


const httpRequest = (body, override = {}, method = "POST") => new Request("https://example.invalid/roadnet", {
  method, ...(method === "POST" ? { body, duplex: "half" } : {}),
  headers: { "content-type":"text/csv", authorization:"Bearer "+bearer,
    "x-roadnet-piece":pieceId, "x-roadnet-kind":"row", "x-roadnet-operation":operationId, ...override },
});
test("HTTP receiver reads only an authorized bounded CSV and returns no private result fields", async () => {
  const raw = bytes(undefined, true);
  const done = await receiveRoadnetCsv(httpRequest(raw), {
    authorize: scope,
    stage: q => { assert.equal(q.fileSha256, sha(raw)); return "staged"; },
  });
  assert.equal(done.status, 201);
  assert.equal(done.headers.get("cache-control"), "no-store");
  assert.deepEqual(await done.json(), statuses("staged"));
  let reads = 0;
  const stream = new ReadableStream({ pull(c) { reads++; c.enqueue(raw); c.close(); } }, { highWaterMark: 0 });
  assert.equal((await receiveRoadnetCsv(httpRequest(stream), {authorize:()=>null,stage:neverStage})).status,403);
  assert.equal(reads,0,"unauthorized request body not read");
  for(const headers of [{"content-length":"10000000"},{"content-length":"1"}]){
    assert.equal((await receiveRoadnetCsv(httpRequest(raw,headers),{authorize:scope,stage:neverStage})).status,400);
  }
  const oversized = new ReadableStream({start(c){c.enqueue(new Uint8Array(8*1024*1024+1));c.close();}});
  assert.equal((await receiveRoadnetCsv(httpRequest(oversized),{authorize:scope,stage:neverStage})).status,400);
  assert.equal((await receiveRoadnetCsv(httpRequest(raw,{"content-type":"text/plain"}),{authorize:neverStage,stage:neverStage})).status,415);
  assert.equal((await receiveRoadnetCsv(httpRequest(null,{},"GET"),{authorize:neverStage,stage:neverStage})).status,405);
});

const db = process.env.ROADNET_TRANSPORT_FIXTURE_DB;
function psql(sql, variables = {}) {
  const args = ["exec", "-i", db, "psql", "-XqAt", "-U", "postgres", "-v", "ON_ERROR_STOP=1"];
  for (const [k, v] of Object.entries(variables)) args.push("-v", k + "=" + v);
  const r = spawnSync("docker", args, { input: sql, encoding: "utf8", timeout: 5000 });
  assert.equal(r.status, 0, "isolated DB fixture call failed");
  return r.stdout.trim();
}

test("isolated exact Phase A PG17 scopes and stages the adapter contract atomically", { skip: !db }, async () => {
  assert.match(db, /^roadnet-transport-\d+$/);
  psql("insert into hdms_roadnet.ingest_invite(digest,piece_id,kind,issued_at,expires_at) values " +
    "(:'good', :'piece', 'row', clock_timestamp()-interval '2 hours', clock_timestamp()+interval '1 hour')," +
    "(:'old', :'piece', 'row', clock_timestamp()-interval '2 hours', clock_timestamp()-interval '1 hour');",
  { good: sha(bearer), old: sha(expired), piece: pieceId });
  let stages = 0;
  const authorize = ({ inviteHash, pieceId: id, kind }) => {
    const payload = psql("set role hdms_roadnet_ingest_runtime; " +
      "select hdms_roadnet.preflight_account(:'hash',:'piece',:'kind');", {hash:inviteHash,piece:id,kind});
    return payload ? JSON.parse(payload) : null;
  };
  const stage = (q) => {
    stages += 1;
    return psql("set role hdms_roadnet_ingest_runtime; " +
      "select hdms_roadnet.stage_account(:'digest',:'piece',:'kind',:'operation',:'file',:'rows'::jsonb);",
    { digest: q.inviteHash, piece: q.pieceId, kind: q.kind, operation: q.operationId,
      file: q.fileSha256, rows: JSON.stringify(q.rows) }) || null;
  };
  const deps = { authorize, stage };
  assert.deepEqual(await stageRoadnetCsv(request({ bearer: expired }), deps), statuses("denied"));
  assert.deepEqual(await stageRoadnetCsv(request({ pieceId: otherPiece }), deps), statuses("denied"));
  assert.deepEqual(await stageRoadnetCsv(request({ kind: "pavement" }), deps), statuses("denied"));
  assert.equal(stages, 0);
  const received = await receiveRoadnetCsv(httpRequest(bytes()), deps);
  assert.equal(received.status,201);
  assert.deepEqual(await received.json(),statuses("staged"));
  assert.deepEqual(await stageRoadnetCsv(request(), deps), statuses("replayed"));
  // Same parsed data but altered exact source digest is an operation collision.
  assert.deepEqual(await stageRoadnetCsv(request({ bytes: bytes(undefined, true) }), deps), statuses("conflict"));
  assert.equal(psql("select count(*) from hdms_roadnet.import_batch where operation_id=:'op' " +
    "and file_sha256=:'file' and payload->0->'data'->>'evidence'='synthetic-evidence';",
  { op: operationId, file: sha(bytes()) }), "1");

  // A grant can be revoked after preflight but before the stage transaction.
  const revokeThenStage = (q) => {
    psql("update hdms_roadnet.ingest_invite set revoked_at=clock_timestamp() where digest=:'hash';", { hash: q.inviteHash });
    return stage(q);
  };
  const second = "bb444444-4444-4444-8444-444444444444";
  assert.deepEqual(await stageRoadnetCsv(request({ operationId: second }), { authorize, stage: revokeThenStage }),
    statuses("denied"));
  assert.equal(psql("select count(*) from hdms_roadnet.import_batch where operation_id=:'op';", { op: second }), "0");
});
