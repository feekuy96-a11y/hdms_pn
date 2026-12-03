#!/usr/bin/env python3
"""Isolated native PostgreSQL only. Starts a disposable authenticated loopback cluster; accepts no DB URL."""
import json, os, queue, secrets, socket, subprocess, sys, tempfile, threading, time
from pathlib import Path

if len(sys.argv) not in (3,4) or (len(sys.argv)==4 and sys.argv[3]!="--historical"):
    raise SystemExit("Usage: run.py /path/to/postgresql/bin ./fixtures [--historical]")
HISTORICAL=len(sys.argv)==4
GUARD="guard-historical.sql.example" if HISTORICAL else "guard-review.sql.example"
BIN=Path(sys.argv[1]).resolve()
INPUT=Path(sys.argv[2]).resolve()
with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as server_port:
    server_port.bind(("127.0.0.1",0))
    SERVER_PORT=server_port.getsockname()[1]
for exe in ("initdb","postgres","pg_ctl","psql"):
    if not (BIN/exe).is_file(): raise SystemExit("Required official PostgreSQL binary absent: "+exe)
for file in ("old.sql.example","private.sql.example",GUARD,"public.sql.example"):
    if not (INPUT/file).is_file(): raise SystemExit("Missing portable fixture: "+file)
ENV={k:v for k,v in os.environ.items() if not k.startswith("PG")}
ENV.update({"LC_ALL":"C","LANG":"C"})
EXPECTED_BASELINE="04086daf460bfae746a9aff3d61512c8"
EXPECTED_GUARDED="6a936aa7c0038ee5f240eeb06521104c"
active=[]

def passed(test,**kwargs):
    print(json.dumps({"test":test,"pass":True,**kwargs}),flush=True)

class Session:
    def __init__(self, cli):
        self.n=0
        self.p=subprocess.Popen(cli+["-v","ON_ERROR_STOP=off"],env=ENV,text=True,bufsize=1,
                                stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
        self.lines=queue.Queue()
        threading.Thread(target=self.reader,daemon=True).start()
        active.append(self)
    def reader(self):
        for l in self.p.stdout: self.lines.put(l.rstrip("\n"))
        self.lines.put(None)
    def send(self,statement):
        self.n+=1
        mark=f"__QA_SYNC_{self.n}__"
        self.p.stdin.write(statement.rstrip().rstrip(";")+";\n"+f"\\echo {mark} :SQLSTATE\n")
        self.p.stdin.flush()
        return mark
    def receive(self,mark,expected=("00000",)):
        lines=[]
        until=time.monotonic()+15
        while time.monotonic()<until:
            line=self.lines.get(timeout=max(0.01,until-time.monotonic()))
            if line is None: raise AssertionError(f"Session exited before {mark}: {lines}")
            if line.startswith(mark+" "):
                status=line.split()[-1]
                if status not in expected: raise AssertionError(f"{status} not in {expected}: {lines}")
                return status,lines
            lines.append(line)
        raise AssertionError(f"Timed out waiting for {mark}: {lines}")
    def run(self,sql,expected=("00000",)):
        return self.receive(self.send(sql),expected)
    def scalar(self,sql):
        _,rows=self.run(sql)
        if len(rows)!=1: raise AssertionError(f"Expected 1 row: {rows}")
        return rows[0]
    def close(self):
        if self.p.poll() is None:
            self.p.stdin.close()
            try: self.p.wait(2)
            except subprocess.TimeoutExpired: self.p.kill();self.p.wait()

def require(x,condition):
    if not x: raise AssertionError(condition)

def initial_sql():
    return """
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $x$ SELECT '{}'::jsonb $x$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $x$ SELECT NULL::uuid $x$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
CREATE TABLE public.doh_flood_events (id text primary key);
CREATE TABLE public.doh_flood_routes (id varchar(50) primary key,direction_meta jsonb,deleted_at timestamptz);
CREATE TABLE public.doh_detour_routes (id varchar(50) primary key,flood_id_ref text,updated_at timestamptz);
CREATE TABLE public.doh_event_segments (flood_id varchar(50) primary key,event_id text REFERENCES public.doh_flood_events(id), event_direction text, segment_position int);
CREATE TABLE public.doh_event_detour_links (event_id text REFERENCES public.doh_flood_events(id), detour_id varchar(50));
CREATE TABLE public.doh_event_detour_operations (event_id text REFERENCES public.doh_flood_events(id));
ALTER TABLE public.doh_flood_events ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.doh_flood_events TO anon, authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO service_role;
"""
def quote(s):
    return "'"+s.replace("'","''")+"'"
def seed(observer, ident):
    event, flood, detour=f"EV-{ident}",f"F-{ident}",f"D-{ident}"
    observer.run(f"""
INSERT INTO public.doh_flood_routes(id,direction_meta) VALUES('{flood}','{{"eventId":"{event}"}}');
INSERT INTO public.doh_detour_routes(id,flood_id_ref) VALUES('{detour}','{flood}');
INSERT INTO public.doh_event_detour_links VALUES('{event}','{detour}');
""")
    return event,flood,detour
def insert(event,note):
    fixture={"version":1,"eventId":event,"route":"ถนนทดสอบ","section":"","roadMode":"MAP_AB",
             "begins":"","reason":"ทดสอบ","note":note,"savedAt":"2026-11-27T00:00:00.000Z","detourIds":[],
             "a":{"position":[101,6],"km":"","area":"A","landmark":"AAA","photo":""},
             "b":{"position":[101.1,6],"km":"","area":"B","landmark":"BBB","photo":""},
             "line":[[101,6],[101.1,6]]}
    return f"INSERT INTO public.doh_road_closure_records(event_id,payload) VALUES ({quote(event)},{quote(json.dumps(fixture,ensure_ascii=False))}::jsonb) ON CONFLICT (event_id) DO NOTHING RETURNING event_id"
def cleanup(flood):
    return f"UPDATE public.doh_flood_routes SET deleted_at=now() WHERE id={quote(flood)}"
def update(event,note,revision):
    return f"UPDATE public.doh_road_closure_records SET payload=jsonb_set(payload,'{{note}}',to_jsonb({quote(note)}::text)) WHERE event_id={quote(event)} AND revision={quote(revision)}::uuid RETURNING revision"
def snapshot(s,event,flood,detour):
    return json.loads(s.scalar(f"""SELECT json_build_object(
      'event',EXISTS(SELECT FROM public.doh_flood_events WHERE id={quote(event)}),
      'active',EXISTS(SELECT FROM public.doh_event_segments WHERE flood_id={quote(flood)}),
      'linked',EXISTS(SELECT FROM public.doh_event_detour_links WHERE event_id={quote(event)}),
      'legacy',(SELECT flood_id_ref FROM public.doh_detour_routes WHERE id={quote(detour)}),
      'note',(SELECT payload->>'note' FROM public.doh_road_closure_records WHERE event_id={quote(event)}));"""))
def lock(s,waiter,blocker):
    until=time.monotonic()+4
    while time.monotonic()<until:
        if s.scalar(f"SELECT {blocker} = ANY(pg_blocking_pids({waiter}))")=="t": return
        time.sleep(.035)
    raise AssertionError("No actual lock dependency observed")
def cleared(d,retained,note):
    require(d=={"event":retained,"active":False,"linked":False,"legacy":None,"note":note},str(d))

with tempfile.TemporaryDirectory(prefix="hdms-pg133-",dir="/tmp") as root:
    root=Path(root)
    dat=root/"db"
    password=secrets.token_urlsafe(36)
    pwfile=root/"password"
    pwfile.touch(mode=0o600); pwfile.write_text(password+"\n")
    subprocess.run([str(BIN/"initdb"),"-D",str(dat),"-A","scram-sha-256","--pwfile",str(pwfile),"--no-locale","-E","UTF8"],
                   env=ENV,check=True,capture_output=True,text=True)
    pwfile.unlink()
    ENV["PGPASSWORD"]=password
    with (root/"server.log").open("w") as log:
        postgres=subprocess.Popen([str(BIN/"postgres"),"-D",str(dat),"-p",str(SERVER_PORT),
                                   "-c","listen_addresses=127.0.0.1","-c","unix_socket_directories=","-c","jit=off"],
                                  stdout=log,stderr=subprocess.STDOUT,env=ENV)
        cli=[str(BIN/"psql"),"-X","-qAt","-h","127.0.0.1","-p",str(SERVER_PORT),"-d","postgres"]
        try:
            until=time.monotonic()+8
            while True:
                probe=subprocess.run(cli+["-c","SELECT 1"],env=ENV,capture_output=True,text=True,timeout=1)
                if probe.returncode == 0: break
                if postgres.poll() is not None or time.monotonic()>until: raise AssertionError((root/"server.log").read_text())
                time.sleep(.04)
            def setup(sql, expected_error=None):
                p=subprocess.run(cli+["-v","ON_ERROR_STOP=on"],input=sql,env=ENV,text=True,capture_output=True)
                if expected_error is not None:
                    require(p.returncode!=0 and expected_error in p.stderr, p.stdout+p.stderr)
                elif p.returncode!=0: raise AssertionError(p.stdout+p.stderr)
            setup(initial_sql())
            setup((INPUT/"old.sql.example").read_text())
            setup((INPUT/"private.sql.example").read_text())
            setup((INPUT/"public.sql.example").read_text())
            obs=Session(cli)
            def checksum():
                return obs.scalar("SELECT md5(prosrc) FROM pg_proc WHERE oid='public.doh_sync_flood_event_segment()'::regprocedure")
            require(checksum()==EXPECTED_BASELINE,"Baseline trigger fingerprint differs")
            s1,s2=Session(cli),Session(cli)
            for s in (s1,s2):
                s.run("SET ROLE service_role")
                s.run("SET statement_timeout='12s'")
                s.run("SET idle_in_transaction_session_timeout='18s'")
            pid1,pid2=int(s1.scalar("SELECT pg_backend_pid()")),int(s2.scalar("SELECT pg_backend_pid()"))
            require(pid1!=pid2,"Not separate connections")
            isolation=obs.scalar("SHOW default_transaction_isolation")
            require(isolation=="read committed","Unexpected test transaction isolation")

            old=seed(obs,"OLD-INSERT-WINS")
            s1.run("BEGIN");s1.run(insert(old[0],"old behavior retains insert"))
            s2.run("BEGIN");pending=s2.send(cleanup(old[1]))
            lock(obs,pid2,pid1)
            s1.run("COMMIT")
            code,lines=s2.receive(pending,("23503","23001"))
            require(any("doh_road_closure_records_event_id_fkey" in row for row in lines),"Unexpected original trigger failure")
            s2.run("ROLLBACK")
            require(snapshot(obs,*old)=={"event":True,"active":True,"linked":True,"legacy":old[1],"note":"old behavior retains insert"},
                    "Old-guard rollback allowed partial cleanup")
            passed("old live-equivalent trigger reproduces FK failure during genuine contention",sqlstate=code)

            guard=(INPUT/GUARD).read_text()
            if not HISTORICAL:
                baseline=(INPUT/"old.sql.example").read_text()
                probe=("SELECT (to_jsonb(p)-'prosrc')::text FROM pg_proc p WHERE "
                       "p.oid='public.doh_sync_flood_event_segment()'::regprocedure")
                setup("REVOKE EXECUTE ON FUNCTION public.doh_sync_flood_event_segment() FROM PUBLIC; "
                      "GRANT EXECUTE ON FUNCTION public.doh_sync_flood_event_segment() TO service_role;")
                metadata=obs.scalar(probe)
                setup(baseline.replace("$function$\nDECLARE", "$function$\n-- native test drift\nDECLARE",1))
                drift=checksum()
                require(drift!=EXPECTED_BASELINE,"Drift fixture did not change the body")
                setup(guard,"Unknown trigger body fingerprint")
                require(checksum()==drift and obs.scalar(probe)==metadata,"Drift rejection changed function")
                setup(baseline)
                setup("ALTER TABLE public.doh_road_closure_records RENAME TO test_hidden_closures;")
                setup(guard,"The private road closure table must exist")
                require(checksum()==EXPECTED_BASELINE and obs.scalar(probe)==metadata,"Missing-table rejection changed function")
                setup("ALTER TABLE public.test_hidden_closures RENAME TO doh_road_closure_records;")
                setup("ALTER FUNCTION public.doh_sync_flood_event_segment() SECURITY DEFINER;")
                changed=obs.scalar(probe)
                setup(guard,"Unexpected trigger signature")
                require(checksum()==EXPECTED_BASELINE and obs.scalar(probe)==changed,"Invoker rejection changed function")
                setup("ALTER FUNCTION public.doh_sync_flood_event_segment() SECURITY INVOKER;")
                binding_probe=("SELECT jsonb_agg(to_jsonb(t) ORDER BY t.oid)::text FROM pg_trigger t WHERE "
                               "t.tgfoid='public.doh_sync_flood_event_segment()'::regprocedure")
                bindings=obs.scalar(binding_probe)
                setup("ALTER TABLE public.doh_flood_routes DISABLE TRIGGER trg_doh_sync_flood_event_segment;")
                disabled=obs.scalar(binding_probe)
                setup(guard,"Unexpected flood event cleanup trigger binding")
                require(obs.scalar(binding_probe)==disabled and checksum()==EXPECTED_BASELINE,"Disabled binding was modified")
                setup("ALTER TABLE public.doh_flood_routes ENABLE TRIGGER trg_doh_sync_flood_event_segment;")
                setup("CREATE TRIGGER unexpected_guard_binding AFTER UPDATE ON public.doh_flood_routes "
                      "FOR EACH ROW EXECUTE FUNCTION public.doh_sync_flood_event_segment();")
                duplicate=obs.scalar(binding_probe)
                setup(guard,"Unexpected flood event cleanup trigger binding")
                require(obs.scalar(binding_probe)==duplicate and checksum()==EXPECTED_BASELINE,"Extra binding was modified")
                setup("DROP TRIGGER unexpected_guard_binding ON public.doh_flood_routes;")
                require(obs.scalar(binding_probe)==bindings,"Synthetic trigger binding not restored")
                setup("ALTER TABLE public.doh_road_closure_records DISABLE ROW LEVEL SECURITY;")
                setup(guard,"Unexpected private closure RLS, restricted foreign key or revision trigger")
                require(checksum()==EXPECTED_BASELINE,"Prerequisite drift changed the trigger body")
                setup("ALTER TABLE public.doh_road_closure_records ENABLE ROW LEVEL SECURITY;")
                s1.run("BEGIN")
                s1.run("SELECT pg_advisory_xact_lock(hashtextextended('HDMS:doh_sync_flood_event_segment:private-closure-guard', 0))")
                setup(guard,"Another private-closure guard review is active")
                s1.run("ROLLBACK")
                require(checksum()==EXPECTED_BASELINE and obs.scalar(binding_probe)==bindings,"Lease refusal changed catalog")
                passed("disabled and extra bindings, RLS drift and a held guard lease fail closed")
                require(obs.scalar(probe)==metadata,"Synthetic metadata was not restored")
                rollback_guard=guard.replace("07033600563eed93c3c28e9864861065df417b46be0398f8f6dd5eab8cf93be0","0"*64)
                setup(rollback_guard,"Unexpected guarded fingerprint or catalog change; rolling back")
                require(checksum()==EXPECTED_BASELINE and obs.scalar(probe)==metadata,"Post-change abort did not restore function")
                passed("unknown body, table and invoker rejection; post-change rollback")
            setup(guard)
            if not HISTORICAL:
                require(obs.scalar(probe)==metadata and obs.scalar(binding_probe)==bindings,
                        "Guard altered owner, ACL, signature, mode, bindings or other metadata")
            require(checksum()==EXPECTED_GUARDED,"Compatibility trigger fingerprint differs")
            setup(guard)
            require(checksum()==EXPECTED_GUARDED,"Compatibility migration not idempotent")
            passed("baseline and guarded exact fingerprints",server=obs.scalar("SHOW server_version"),
                   isolation=isolation,baseline=EXPECTED_BASELINE,guarded=EXPECTED_GUARDED)

            sentinel=seed(obs,"UNRELATED")
            obs.run(insert(sentinel[0],"keep"))
            unrelated_before=snapshot(obs,*sentinel)

            x=seed(obs,"INSERT-WINS")
            s1.run("BEGIN");s1.run(insert(x[0],"committed private closure"))
            s2.run("BEGIN");pending=s2.send(cleanup(x[1]))
            lock(obs,pid2,pid1)
            s1.run("COMMIT");s2.receive(pending);s2.run("COMMIT")
            cleared(snapshot(obs,*x),True,"committed private closure")
            passed("insert wins, cleanup waits then keeps private history",waits_on_verified_backend=True)

            x=seed(obs,"CLEANUP-WINS")
            s1.run("BEGIN");s1.run(cleanup(x[1]))
            s2.run("BEGIN");pending=s2.send(insert(x[0],"reject"))
            lock(obs,pid2,pid1)
            s1.run("COMMIT")
            code,lines=s2.receive(pending,("23503","23001"))
            require(any("doh_road_closure_records_event_id_fkey" in row for row in lines),"Unexpected error")
            s2.run("ROLLBACK")
            s2.run(insert(x[0],"retry must not recreate parent"),("23503","23001"))
            cleared(snapshot(obs,*x),False,None)
            passed("cleanup wins, insert fails closed and stale retry still fails",sqlstate=code)

            x=seed(obs,"CLEANUP-ROLLBACK")
            s1.run("BEGIN");s1.run(cleanup(x[1]))
            s2.run("BEGIN");pending=s2.send(insert(x[0],"after rollback"))
            lock(obs,pid2,pid1)
            s1.run("ROLLBACK");s2.receive(pending);s2.run("COMMIT")
            require(snapshot(obs,*x)=={"event":True,"active":True,"linked":True,"legacy":x[1],"note":"after rollback"},"Rollback lost a row")
            passed("cleanup rollback releases insert without partial cleanup")

            x=seed(obs,"UPDATE-WINS")
            obs.run(insert(x[0],"old"))
            old_rev=obs.scalar(f"SELECT revision FROM public.doh_road_closure_records WHERE event_id={quote(x[0])}")
            s1.run("BEGIN")
            _,new_rev=s1.run(update(x[0],"retained edit",old_rev))
            require(len(new_rev)==1 and new_rev[0]!=old_rev,"Revision did not change")
            s2.run("BEGIN");s2.run(cleanup(x[1]));s2.run("COMMIT")
            cleared(snapshot(obs,*x),True,"old")
            s1.run("COMMIT");cleared(snapshot(obs,*x),True,"retained edit")
            _,rows=s2.run(update(x[0],"stale must not overwrite",old_rev))
            require(not rows,"Stale compare-and-swap overwrote newer revision")
            passed("concurrent revision update survives final cleanup; stale revision returns no row")

            x=seed(obs,"LOCK-RETRY")
            s1.run("BEGIN");s1.run(insert(x[0],"timeout holder"))
            s2.run("BEGIN");s2.run("SET LOCAL lock_timeout='320ms'")
            code,_=s2.run(cleanup(x[1]),("55P03",))
            s2.run("ROLLBACK")
            pre=snapshot(obs,*x)
            require(pre["active"] and pre["linked"] and pre["legacy"]==x[1] and pre["note"] is None,"Timeout partially cleaned event")
            s1.run("COMMIT")
            s2.run("BEGIN");s2.run(cleanup(x[1]));s2.run("COMMIT")
            cleared(snapshot(obs,*x),True,"timeout holder")
            passed("lock timeout rolls back; bounded transaction retry sees winner",sqlstate=code)

            require(snapshot(obs,*sentinel)==unrelated_before,"Unrelated row changed")
            require(obs.scalar("SELECT count(*) FROM public.doh_public_road_closure_notices")=="0","Created public notice")
            obs.run("SET ROLE anon")
            require(obs.scalar("SELECT count(*) FROM public.doh_flood_events")=="0","Browser saw private parent")
            obs.run("SELECT 1 FROM public.doh_road_closure_records",("42501",))
            obs.run("RESET ROLE")
            passed("unrelated sentinel unchanged; no public notices or private anonymous reads",distinct_backend_pids=True)
        finally:
            for s in active: s.close()
            subprocess.run([str(BIN/"pg_ctl"),"-D",str(dat),"-m","immediate","-w","stop"],
                           env=ENV,capture_output=True,text=True,timeout=8)
            if postgres.poll() is None: postgres.kill();postgres.wait()
