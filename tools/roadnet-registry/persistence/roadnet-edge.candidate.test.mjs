import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { ROADNET_CSV_HEADERS } from "../roadnet-csv.mjs";
import { createRoadnetEdgeCandidate } from "./roadnet-edge.candidate.mjs";

const role = "hdms_roadnet_ingest_runtime";
const projectRef = "abcdefghijklmnopqrst";
const origin = "https://fixture.example";
const dsn = `postgresql://${role}:fixture-only@db.${projectRef}.supabase.co/postgres`;
const config = { origin, dsn, projectRef, enabled: "1" };
const pieceId = "11111111-1111-4111-8111-111111111111";
const operation = "22222222-2222-4222-8222-222222222222";
const bearer = "rni1_" + Buffer.alloc(32, 17).toString("base64url");
const csv = ROADNET_CSV_HEADERS.row.join(",") + "\n0+100,0+200,40,20,20,_,_,_\n";
const scope = { pieceId, kind: "row", section: {
  districtCode: "001", roadNo: "0007", csNo: "0081", startMm: 0, endMm: 400_000,
} };
const post = (at = origin) => new Request("https://receiver.example", {
  method: "POST", headers: {
    Origin: at, authorization: `Bearer ${bearer}`, "content-type": "text/csv",
    "x-roadnet-piece": pieceId, "x-roadnet-kind": "row", "x-roadnet-operation": operation,
  }, body: csv,
});
const limited = { role, login: role, restricted: true };
const hash = x => createHash("sha256").update(x).digest("hex");

function fixture(identities = [limited, limited]) {
  const modes = [], domain = [], options = [];
  const postgres = opts => {
    options.push(opts);
    return { begin: async (mode, run) => {
      const position = modes.push(mode) - 1;
      return run(async (parts, ...params) => {
        const statement = parts.join("?");
        if (statement.includes("pg_roles")) return [identities[position]];
        if (statement.includes("preflight_account")) {
          domain.push(["preflight", ...params]);
          return [{ result: scope }];
        }
        if (statement.includes("stage_account")) {
          domain.push(["stage", ...params.slice(0, -1), JSON.parse(params.at(-1)).length]);
          return [{ result: "staged" }];
        }
        assert.match(statement, /^set local (?:statement_timeout|lock_timeout)/);
        return [];
      });
    } };
  };
  return { options, modes, domain, handle: createRoadnetEdgeCandidate({ ...config, postgres }) };
}

test("disabled or invalid bindings never construct a connection", async () => {
  let attempts = 0;
  const postgres = () => { attempts += 1; };
  for (const change of [{ enabled: "0" }, { enabled: true }, { dsn: "" }, { dsn: dsn + "?sslmode=disable" },
    { dsn: dsn.replace(role, "postgres") }, { projectRef: "zyxwvutsrqponmlkjihg" }, { origin: "http://fixture.example" }]) {
    const res = await createRoadnetEdgeCandidate({ ...config, ...change, postgres })(post());
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { status: "unavailable" });
  }
  assert.equal(attempts, 0);
});
test("unapproved origin never starts a transaction; approved preflight only allows POST", async () => {
  const f = fixture();
  const res = await f.handle(post("https://other.example"));
  assert.equal(res.status, 403);
  assert.equal(res.headers.has("access-control-allow-origin"), false);
  const preflight = method => f.handle(new Request("https://receiver.example", { method: "OPTIONS",
    headers: { Origin: origin, "access-control-request-method": method },
  }));
  assert.equal((await preflight("POST")).status, 204);
  assert.equal((await preflight("DELETE")).status, 405);
  assert.deepEqual(f.modes, []);
});
test("incorrect, elevated, or changed SQL identity never reaches the corresponding RPC", async () => {
  for (const identity of [{ ...limited, login: "postgres" }, { ...limited, role: "wrong" }, { ...limited, restricted: false }, undefined]) {
    const f = fixture([identity]);
    const res = await f.handle(post());
    assert.equal(res.status, 503);
    assert.deepEqual(f.domain, []);
  }
  const f = fixture([limited, { ...limited, restricted: false }]);
  const res = await f.handle(post());
  assert.equal(res.status, 503);
  assert.deepEqual(f.domain, [["preflight", hash(bearer), pieceId, "row"]]);
});
test("approved scope calls the two narrow SQL functions and returns only status", async () => {
  const f = fixture();
  const res = await f.handle(post());
  assert.equal(res.status, 201);
  assert.deepEqual(await res.json(), { status: "staged" });
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(res.headers.get("access-control-allow-origin"), origin);
  assert.deepEqual(f.modes, ["read only", "read write"]);
  assert.deepEqual(f.domain, [
    ["preflight", hash(bearer), pieceId, "row"],
    ["stage", hash(bearer), pieceId, "row", operation, hash(csv), 1],
  ]);
  assert.deepEqual(f.options[0].ssl, { rejectUnauthorized: true });
  assert.equal(f.options[0].host, `db.${projectRef}.supabase.co`);
});
