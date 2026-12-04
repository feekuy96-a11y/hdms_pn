"""Disposable named container + checkout's exact SQL units; no hosted configuration."""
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
    return subprocess.run(PSQL, input=sql, text=True, check=True, capture_output=True).stdout.strip()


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
