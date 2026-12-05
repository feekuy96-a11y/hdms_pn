// This fixture only connects to a disposable loopback database.
import assert from "node:assert/strict";
import { createFocusConnection } from "../../supabase/functions/_shared/hosted-focus-connection.ts";

const port = Number(Deno.env.get("FOCUS_FIXTURE_PORT"));
assert.ok(Number.isInteger(port) && port > 1024 && port <= 65535);
const writer = "hdms_focus_runtime";
const reader = "hdms_focus_reader";
const writerKey = "HDMS_FOCUS_WRITER_DATABASE_URL";
const readerKey = "HDMS_FOCUS_READER_DATABASE_URL";
Deno.env.set(writerKey, `postgres://${writer}:fixture_writer@localhost:${port}/postgres`);
Deno.env.set(readerKey, `postgres://${reader}:fixture_reader@localhost:${port}/postgres`);
const writeDb = createFocusConnection(writer, writerKey);
const readDb = createFocusConnection(reader, readerKey);
assert.ok(writeDb && readDb);
const ro = { isolation: "REPEATABLE READ", readOnly: true } as const;
const rw = { isolation: "SERIALIZABLE", readOnly: false } as const;
const identify = (tx: { query: (sql: string, values: []) => Promise<{ rows: Record<string, unknown>[] }> }) =>
  tx.query(`select current_user::text as role, ssl,
      has_table_privilege(current_user, 'hdms_focus_direct.slot', 'INSERT') as can_insert,
      has_any_column_privilege(current_user, 'public.doh_detour_routes', 'UPDATE') as can_update_graph
    from pg_catalog.pg_stat_ssl where pid = pg_backend_pid()`, []);

switch (Deno.env.get("FOCUS_FIXTURE_PHASE")) {
  case "untrusted":
    await assert.rejects(writeDb.transaction(ro, identify), /certificate|issuer|self.signed|certification/i);
    break;
  case "nologin":
    await assert.rejects(writeDb.transaction(ro, identify), { code: "28000" });
    await assert.rejects(readDb.transaction(ro, identify), { code: "28000" });
    break;
  case "qualified": {
    assert.deepEqual(Array.from((await writeDb.transaction(rw, identify)).rows), [
      { role: writer, ssl: true, can_insert: true, can_update_graph: false },
    ]);
    assert.deepEqual(Array.from((await readDb.transaction(ro, identify)).rows), [
      { role: reader, ssl: true, can_insert: false, can_update_graph: false },
    ]);
    assert.throws(() => readDb.transaction(rw, identify), /invalid_focus_transaction/);
    const wrongDb = createFocusConnection(writer, readerKey);
    assert.ok(wrongDb);
    await assert.rejects(wrongDb.transaction(ro, identify), /unexpected_focus_role/);
    break;
  }
  default:
    throw new Error("Unexpected fixture phase");
}

console.log(`Focus driver fixture passed: ${Deno.env.get("FOCUS_FIXTURE_PHASE")}`);
Deno.exit(0);
