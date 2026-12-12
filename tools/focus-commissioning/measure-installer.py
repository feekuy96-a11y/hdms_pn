"""Measure the unchanged Focus installer on disposable, offline PostgreSQL only."""
import json
from pathlib import Path
import re
from statistics import median
import subprocess
import time
import uuid

root = Path(__file__).resolve().parent
lock_sql = """lock table public.doh_detour_routes, public.doh_event_detour_links,
 public.doh_event_segments, public.doh_flood_routes in share row exclusive mode;
"""
installer = (root / "install.sql").read_text()
assert installer.count(lock_sql) == installer.count("\ncommit;\n") == 1
fixture = (root / "fixture-before.sql").read_text() + """
insert into public.doh_detour_routes(id,direction_mode,geometry_revision,is_active,coordinates_json)
select 'lab-d-'||i, 'TWO_WAY',1,true,
 (select jsonb_agg(jsonb_build_array(100+i/1000.0+j/1000000.0,6+j/1000000.0))
  from generate_series(1,512) j) from generate_series(1,32) i;
insert into public.doh_flood_routes select 'lab-f-'||i,true,null from generate_series(1,28) i;
insert into public.doh_event_segments select md5('lab-e-'||i)::uuid,'lab-f-'||i from generate_series(1,22) i;
insert into public.doh_event_detour_links
select md5('lab-e-'||(1+(i-1)%22))::uuid,'lab-d-'||i,'FORWARD','PENDING' from generate_series(1,23) i;
analyze;
"""
clock = "(extract(epoch from clock_timestamp())*1000000)::bigint"
update = """
do $$
declare started timestamptz := clock_timestamp();
begin
  update public.doh_detour_routes set geometry_revision=geometry_revision+1 where id='fixture-a';
  if not found then raise exception 'legacy write missed fixture'; end if;
  raise notice 'LAB_UPDATE:%:%', (extract(epoch from started)*1000000)::bigint,
    (extract(epoch from clock_timestamp())*1000000)::bigint;
end $$;
select 'LAB_WRITER_COMMITTED';
"""


def docker(*args, **options):
    return subprocess.run(("docker", *args), check=True, capture_output=True, text=True, timeout=30, **options).stdout


def marker(name):
    return f"select 'LAB_{name}:'||{clock};\n"


def query(process, sql):
    process.stdin.write(sql)
    process.stdin.flush()


def observe(process, token):
    for line in process.stdout:
        if "ERROR:" in line or "FATAL:" in line:
            raise RuntimeError(line.strip())
        if token in line:
            return line.split(token, 1)[1].strip()
    raise RuntimeError(f"Missing lab output: {token}")


def write_result(process):
    start, end = map(int, observe(process, "LAB_UPDATE:").split(":"))
    observe(process, "LAB_WRITER_COMMITTED")
    return start, end


def sample():
    name = "focus-installer-lab-" + uuid.uuid4().hex[:12]
    docker("run", "-d", "--name", name, "--network", "none", "-e", "POSTGRES_HOST_AUTH_METHOD=trust", "postgres:16")
    psql = ("exec", "-i", name, "psql", "-XAtq", "-h", "127.0.0.1", "-U", "postgres", "-v", "ON_ERROR_STOP=1")
    sessions = []
    try:
        for _ in range(30):
            try:
                docker("exec", name, "pg_isready", "-h", "127.0.0.1", "-U", "postgres")
                break
            except subprocess.CalledProcessError:
                time.sleep(1)
        else:
            raise RuntimeError("Lab database did not start")
        docker(*psql, input=fixture)
        assert docker(*psql, "-c", """select
 (select count(*) from doh_detour_routes), (select count(*) from doh_event_detour_links),
 (select count(*) from doh_event_segments), (select count(*) from doh_flood_routes)""").strip() == "34|23|22|28"
        sql = installer.replace(lock_sql, lock_sql + marker("LOCK")).replace(
            "\ncommit;\n", "\n" + marker("BEFORE") + "commit;\n" + marker("AFTER"))
        for _ in range(2):
            sessions.append(subprocess.Popen(("docker", *psql), stdin=subprocess.PIPE,
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True))
        writer, install = sessions
        query(writer, "set statement_timeout='15s'; set log_lock_waits=on; set deadlock_timeout='1ms';\n"
              "select 'LAB_PID:'||pg_backend_pid();\n")
        pid = int(observe(writer, "LAB_PID:"))
        query(install, "set statement_timeout='15s'; select 'LAB_READY';\n")
        observe(install, "LAB_READY")
        query(writer, update)
        baseline_start, baseline_end = write_result(writer)
        query(install, sql)
        acquired = int(observe(install, "LAB_LOCK:"))
        query(writer, update)
        before = int(observe(install, "LAB_BEFORE:"))
        after = int(observe(install, "LAB_AFTER:"))
        started, finished = write_result(writer)
        assert acquired <= before <= after and started <= finished
        assert docker(*psql, "-c", "select geometry_revision from doh_detour_routes where id='fixture-a'").strip() == "3"
        logs = subprocess.run(("docker", "logs", name), text=True, check=True, capture_output=True, timeout=15)
        waits = re.findall(rf"process {pid} acquired RowExclusiveLock on relation .*? after ([\d.]+) ms", logs.stdout + logs.stderr)
        return {"hold_to_precommit_ms": (before-acquired)/1000, "hold_to_postcommit_ms": (after-acquired)/1000,
                "legacy_baseline_ms": (baseline_end-baseline_start)/1000, "legacy_duration_ms": (finished-started)/1000,
                "writer_started_before_precommit": started <= before,
                "confirmed_wait_ms": max(map(float, waits), default=None)}
    finally:
        for session in sessions:
            if session.poll() is None:
                session.stdin.close()
                try:
                    session.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    session.kill()
        docker("rm", "-f", name)


if __name__ == "__main__":
    samples = [sample() for _ in range(5)]
    timings = {}
    for metric in ("hold_to_precommit_ms", "hold_to_postcommit_ms", "legacy_baseline_ms", "legacy_duration_ms", "confirmed_wait_ms"):
        values = [sample[metric] for sample in samples if sample[metric] is not None]
        timings[metric] = {"n": len(values), "median": median(values) if values else None, "max": max(values, default=None)}
    print(json.dumps({"scope": "isolated lab; null wait is unobserved, not zero", "samples": samples, "summary": timings}, indent=2))
