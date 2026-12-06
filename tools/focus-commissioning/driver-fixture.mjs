// This fixture only connects to a disposable loopback database.
import assert from "node:assert/strict";
import postgres from "npm:postgres@3.4.7";
import { createDirectFocusPostgres } from "../../supabase/functions/_shared/direct-focus-postgres.mjs";
import { readHostedEligibilityWitness } from "../../supabase/functions/_shared/hosted-focus-witness.mjs";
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
const ro = { isolation: "REPEATABLE READ", readOnly: true };
const rw = { isolation: "SERIALIZABLE", readOnly: false };
const identify = (tx) =>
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
    // Exercise concurrent legacy write and Focus save on the disposable TLS database only.
    const legacy = postgres(`postgres://postgres:fixture_admin@localhost:${port}/postgres`, {
      max: 1, ssl: "verify-full", connect_timeout: 5,
    });
    const focus = createDirectFocusPostgres({ db: writeDb, readEligibilityWitness: readHostedEligibilityWitness });
    const forward = { routeId: "fixture-a", direction: "FORWARD" };
    const reverse = { ...forward, direction: "REVERSE" };
    try {
      const saved = await focus.transaction(rw, async tx => {
        const stamped = await tx.readEligibilityWitness(forward);
        assert.match(stamped, /^[a-f0-9]{64}$/);
        const result = await tx.commitDirectBoth({
          scope: forward, slot: { id: "FT-00000000-0000-0000-0000-000000000001", batch: { fixture: true } },
          receipt: { witness: stamped }, expectedSlotVersion: 0, expectedReceiptVersion: 0,
        });
        assert.deepEqual(result, { draftVersion: 1, receiptVersion: 1 });
        // The Focus transaction is still open here; do not let the ordinary save wait on it.
        await legacy.begin(async sql => {
          await sql`set local lock_timeout = '750ms'`;
          await sql`set local statement_timeout = '2000ms'`;
          const rows = await sql`update public.doh_detour_routes
            set geometry_revision = geometry_revision + 1 where id = 'fixture-a'
            returning geometry_revision::integer as revision`;
          assert.deepEqual(Array.from(rows), [{ revision: 2 }]);
        });
        return stamped;
      });
      await focus.transaction(ro, async tx => {
        const next = await tx.readEligibilityWitness(forward);
        assert.match(next, /^[a-f0-9]{64}$/);
        assert.notEqual(next, saved, "A receipt from before the legacy edit must no longer match the current witness");
        assert.equal((await tx.readDirectSlotAndReceipt(forward))?.receipt?.witness, saved);
        assert.equal((await tx.readDirectSlotAndReceipt(reverse))?.receipt, null, "forward never writes reverse");
      });
      await focus.transaction(rw, async tx => {
        const stamp = await tx.readEligibilityWitness(forward);
        const prior = await tx.readDirectSlotAndReceipt(forward);
        assert.deepEqual(prior.slot?.batch, { fixture: true });
        const updated = await tx.commitDirectBoth({
          scope: forward, slot: { ...prior.slot, batch: { fixture: "updated" } },
          receipt: { witness: stamp }, expectedSlotVersion: 1, expectedReceiptVersion: 1,
        });
        assert.deepEqual(updated, { draftVersion: 2, receiptVersion: 2 });
      });
      await focus.transaction(ro, async tx => {
        const current = await tx.readDirectSlotAndReceipt(forward);
        assert.deepEqual(current.slot?.batch, { fixture: "updated" });
        assert.equal(current.receipt?.witness, await tx.readEligibilityWitness(forward));
        assert.equal((await tx.readDirectSlotAndReceipt(reverse))?.receipt, null);
      });
      console.log("Focus concurrency fixture passed: insert and update decode JSON objects, legacy update returned while Focus was open, no reverse write.");
    } finally {
      await legacy.end({ timeout: 1 });
    }
    break;
  }
  default:
    throw new Error("Unexpected fixture phase");
}

console.log(`Focus driver fixture passed: ${Deno.env.get("FOCUS_FIXTURE_PHASE")}`);
Deno.exit(0);
