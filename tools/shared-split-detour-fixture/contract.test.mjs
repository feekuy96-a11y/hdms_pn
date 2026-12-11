import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

// Disposable contract fixture: never import this from the application or use real records.
const routeId = "fixture-detour";
const data = (label) => ({
  line: [[101, 6], [101.01, 6.01]],
  a: { point: [101, 6], photo: "fixture-a-" + label },
  b: { point: [101.01, 6.01], photo: "fixture-b-" + label },
});
const B = {
  line: [[101.02, 6.02], [101.03, 6.03]],
  a: { point: [101.03, 6.03], photo: "fixture-a-return" },
  b: { point: [101.02, 6.02], photo: "fixture-b-return" },
};

function openFixture(filename) {
  const db = new DatabaseSync(filename);
  db.exec(`
    CREATE TABLE IF NOT EXISTS canonical (id TEXT PRIMARY KEY, marker TEXT NOT NULL);
    INSERT OR IGNORE INTO canonical VALUES ('fixture-detour', 'original');
    CREATE TABLE IF NOT EXISTS directions (
      id TEXT NOT NULL, direction TEXT NOT NULL CHECK (direction IN ('ab','ba')),
      revision INTEGER NOT NULL, body TEXT NOT NULL, internal_note TEXT NOT NULL,
      PRIMARY KEY (id, direction)
    );`);
  const rows = db.prepare("SELECT direction, revision, body, internal_note FROM directions WHERE id=? ORDER BY direction");
  const insert = db.prepare("INSERT OR IGNORE INTO directions VALUES (?, ?, 1, ?, 'internal fixture')");
  const update = db.prepare("UPDATE directions SET body=?, revision=revision+1 WHERE id=? AND direction=? AND revision=?");
  const result = (status, payload) => Response.json(payload, { status, headers: { "Cache-Control": "no-store" } });
  return {
    db,
    async request(req) {
      const path = new URL(req.url).pathname;
      const display = path === "/fixture/read";
      if (!display && path !== "/fixture/edit") return result(404, {});
      if (req.method === "GET") {
        return result(200, rows.all(routeId).map(row => ({
          direction: row.direction, ...JSON.parse(row.body),
          ...(!display ? { revision: row.revision, internalNote: row.internal_note } : {}),
        })));
      }
      if (display || req.method !== "POST") return result(405, {});
      const input = await req.json().catch(() => null);
      if (!input || input.id !== routeId || !["ab", "ba"].includes(input.direction) ||
          !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) return result(400, {});
      // Test data only. Pick the projection fields, never spread caller data into the read view.
      const { line, a, b } = input.data ?? {};
      const validPoint = (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
      const validStop = (p) => validPoint(p?.point) && /^fixture-[a-z0-9-]+$/.test(p.photo ?? "");
      if (!Array.isArray(line) || line.length < 2 || !line.every(validPoint) || !validStop(a) || !validStop(b))
        return result(400, {});
      const body = JSON.stringify({ line, a: { point: a.point, photo: a.photo }, b: { point: b.point, photo: b.photo } });
      const revision = input.expectedRevision;
      const written = revision === 0 ? insert.run(routeId, input.direction, body) : update.run(body, routeId, input.direction, revision);
      return written.changes === 1 ? result(200, { revision: revision + 1 }) : result(409, {});
    },
  };
}

test("shared split fixture: durable reopen, independent directions, stale rejection, no display writes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hdms-split-fixture-"));
  const filename = join(dir, "shared-demo.sqlite");
  let app = openFixture(filename);
  const call = (path, input) => app.request(new Request("https://fixture.invalid" + path, input === undefined ? {} : {
    method: "POST", body: JSON.stringify(input),
  }));
  const save = (direction, expectedRevision, body, path = "/fixture/edit", id = routeId) =>
    call(path, { id, direction, expectedRevision, data: body });
  const read = async (path) => (await call(path)).json();
  try {
    assert.equal((await save("ab", 0, data("go"))).status, 200);
    assert.equal((await save("ba", 0, B)).status, 200);
    assert.equal((await save("ab", 1, data("updated"))).status, 200);
    assert.equal((await save("ab", 1, data("stale"))).status, 409);
    assert.equal((await save("ba", 1, data("blocked"), "/fixture/read")).status, 405);
    assert.equal((await save("ba", 1, data("blocked"), "/fixture/edit", "other-id")).status, 400);
    assert.equal((await save("bad-direction", 1, data("blocked"))).status, 400);
    app.db.close();
    app = openFixture(filename);
    assert.deepEqual(await read("/fixture/edit"), [
      { direction: "ab", ...data("updated"), revision: 2, internalNote: "internal fixture" },
      { direction: "ba", ...B, revision: 1, internalNote: "internal fixture" },
    ]);
    assert.deepEqual(await read("/fixture/read"), [
      { direction: "ab", ...data("updated") }, { direction: "ba", ...B },
    ]);
    assert.equal(app.db.prepare("SELECT marker FROM canonical WHERE id=?").get(routeId).marker, "original");
  } finally {
    app.db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
