"""Disposable named container + checkout's exact SQL units; no hosted configuration."""
import hashlib
import pathlib
import re
import subprocess

ROOT = pathlib.Path(__file__).resolve().parents[2]
MIG = ROOT / "supabase/migrations"
GRAPH = (MIG / "20261117135032_event_detour_relationships.sql").read_text()
VIS = (MIG / "20261118000200_sync_deleted_events_and_detour_visibility.sql").read_text()
HERE = pathlib.Path(__file__).resolve().parent
PSQL = ["docker", "exec", "-i", "hdms-focus-graph", "psql", "-XAtq", "-h", "127.0.0.1", "-U", "postgres", "-v", "ON_ERROR_STOP=1"]


def unit(source, pattern):
    result = re.findall(pattern, source, re.S | re.M)
    if len(result) != 1:
        raise ValueError(f"Expected exactly one checked-in SQL definition: {pattern!r}")
    return result[0]


def run(sql):
    result = subprocess.run(PSQL, input=sql, text=True, capture_output=True)
    if result.returncode:
        raise SystemExit(result.stderr.strip() or f"Disposable psql exited with {result.returncode}")
    return result.stdout.strip()


setup, proof = (HERE / "fixture.sql").read_text().split("-- EXACT MIGRATION DEFINITIONS INSTALLED HERE\n", 1)
units = []
for table in ("doh_flood_events", "doh_event_segments", "doh_event_detour_links", "doh_event_detour_operations"):
    units.append(unit(GRAPH, rf"^CREATE TABLE IF NOT EXISTS public\.{table} \(.*?^\);"))
for function, tag in (
    ("doh_sync_flood_event_segment", "$function$"),
    ("doh_sync_detour_delete", "$function$"),
    ("doh_detour_has_active_event_link", "$$"),
    ("doh_get_public_system_data_display_rpc", "$function$"),
):
    units.append(unit(VIS, rf"^CREATE OR REPLACE FUNCTION public\.{function}\(.*?^{re.escape(tag)};"))
for trigger in ("trg_doh_sync_flood_event_segment", "trg_doh_sync_detour_delete"):
    units.append(unit(VIS, rf"^CREATE TRIGGER {trigger}\s.*?EXECUTE FUNCTION [^\n]+;"))
try:
    print(run(setup + "\n".join(units) + "\n" + proof), flush=True)
except subprocess.CalledProcessError as ex:
    raise SystemExit(ex.stderr) from ex

# Real independent sessions. A establishes a read-only repeatable snapshot;
# B alters and restores the actual M2M flood's state, then commits. A's
# in-flight old snapshot is consistent, but *a fresh read* must fail closed.
with subprocess.Popen(PSQL, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as a:
    def send(sql):
        a.stdin.write(sql + "\n")
        a.stdin.flush()

    def expect(value):
        got = a.stdout.readline().strip()
        if got != value:
            raise SystemExit(f"Session A expected {value!r}, got {got!r}")

    send("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SELECT focus_fixture.visible('M');")
    expect("t")
    run("BEGIN; UPDATE doh_flood_routes SET is_active=false WHERE id='MF'; UPDATE doh_flood_routes SET is_active=true WHERE id='MF'; COMMIT;")
    send("SELECT focus_fixture.visible('M');")
    expect("t")
    send("COMMIT; SELECT focus_fixture.visible('M'); SELECT focus_fixture.eligible('M');")
    expect("f")
    expect("t")
    send(r"\q")
    a.wait(timeout=5)
    if a.returncode != 0:
        raise SystemExit("Reader session failed")
print("Actual two-session PostgreSQL ordering passed (A old snapshot; B commits ABA; next A read hides receipt).")

# Feed the exact JS adapter query to PostgreSQL, without a network or database config.
module_uri = (HERE / "read-witness-reference.mjs").as_uri()
extract = "import {READ_REFERENCE_WITNESS_SQL} from " + repr(module_uri) + "; console.log(READ_REFERENCE_WITNESS_SQL);"
query = subprocess.run(["node", "--input-type=module", "-e", extract], check=True, text=True, capture_output=True).stdout.strip()
prepare = "PREPARE witness(text,text) AS " + query + ";"

def witness(target, direction="FORWARD"):
    # Values are from these hardcoded disposable records, not supplied by an endpoint.
    return run(prepare + f" EXECUTE witness('{target}','{direction}');")

def check(label, condition):
    if not condition:
        raise SystemExit(label)

m = witness("M")
check("trusted stamps enable witness on actual managed path", bool(m) and run("SELECT focus_fixture.eligible('M');") == "t")
check("exact selected direction changes the reference identity", bool(witness("M","REVERSE")) and m != witness("M","REVERSE"))
check("unrecognized direction or missing route is denied", not witness("M","bogus") and not witness("Missing"))

run("UPDATE doh_detour_routes SET direction_mode='FORWARD_ONLY' WHERE id='L';")
check("forbidden reverse direction is denied", bool(witness("L")) and not witness("L","REVERSE"))
run("DELETE FROM focus_fixture.coverage WHERE detour_id='L';")
check("missing recorded history coverage is denied", not witness("L"))

before = witness("Independent")
check("independent route has a recorded empty-parent stamp", bool(before))
run("""INSERT INTO doh_event_detour_links(event_id,detour_id,event_direction,detour_direction,position,recommendation)
 VALUES('EM','Independent','A_TO_B','FORWARD',2,'PENDING');
 DELETE FROM doh_event_detour_links WHERE detour_id='Independent';""")
after = witness("Independent")
check("empty -> association -> empty cannot reuse the old witness", bool(after) and after != before)
run("DELETE FROM focus_fixture.membership WHERE kind='event_id' AND id='EM';")
check("managed association with missing membership evidence is denied", not witness("M"))
run("INSERT INTO focus_fixture.membership VALUES('event_id','EM',nextval('focus_fixture.epoch'));")

# A single event exceeding the reference scope must never return a truncated digest.
run("""INSERT INTO doh_flood_routes(id,is_active,direction_meta)
 SELECT 'Fanout'||i,true,'{"eventId":"EM"}'::jsonb FROM generate_series(1,32) i;""")
check("managed graph fanout beyond per-event cap is denied", not witness("M"))
run("DELETE FROM doh_event_segments WHERE flood_id LIKE 'Fanout%';")
check("source still yields a witness when safely bounded again", bool(witness("M")))

# A and B are real independent connections. The same REPEATABLE READ transaction
# keeps its digest stable; the next fresh transaction sees the restored-state ABA.
with subprocess.Popen(PSQL, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as a:
    def ask(sql):
        a.stdin.write(sql + "\n")
        a.stdin.flush()
        return a.stdout.readline().strip()
    old = ask("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; " + prepare + " EXECUTE witness('M','FORWARD');")
    check("old snapshot has complete witness", bool(old))
    run("BEGIN; UPDATE doh_flood_routes SET is_active=false WHERE id='MF'; UPDATE doh_flood_routes SET is_active=true WHERE id='MF'; COMMIT;")
    check("unchanged witness inside A snapshot", ask("EXECUTE witness('M','FORWARD');")==old)
    fresh = ask("COMMIT; EXECUTE witness('M','FORWARD');")
    check("fresh snapshot must produce a distinct full digest",
        bool(fresh) and hashlib.sha256(fresh.encode()).digest()!=hashlib.sha256(old.encode()).digest())
    a.stdin.write(r"\q" + "\n")
    a.stdin.flush()
    a.wait(timeout=5)
    check("reader stopped successfully", a.returncode == 0)
print("Reference witness: bounded completeness and two-session snapshot checks passed.")
