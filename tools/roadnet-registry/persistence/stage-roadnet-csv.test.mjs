import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import test from "node:test";
import { ROADNET_CSV_HEADERS } from "../roadnet-csv.mjs";
import { stageRoadnetCsv } from "./stage-roadnet-csv.mjs";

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
    // Synthetic fixture only. There is deliberately no real grant-reader here.
    const payload = psql("select jsonb_build_object('pieceId', p.id, 'kind', g.kind, 'section', " +
      "jsonb_build_object('districtCode',p.district_code,'roadNo',p.road_no,'csNo',p.cs_no,'startMm',p.start_mm,'endMm',p.end_mm)) " +
      "from hdms_roadnet.registry_piece p join hdms_roadnet.ingest_invite g on g.piece_id=p.id " +
      "where g.digest=:'hash' and g.piece_id=:'piece' and g.kind=:'kind' and g.revoked_at is null and g.expires_at>clock_timestamp();",
    { hash: inviteHash, piece: id, kind });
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
  assert.deepEqual(await stageRoadnetCsv(request(), deps), statuses("staged"));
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
