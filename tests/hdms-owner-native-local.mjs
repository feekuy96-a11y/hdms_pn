import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createClient} from '@supabase/supabase-js';
import ts from 'typescript';
import * as stage from '../supabase/functions/_shared/hdms-site-owner-guard.mjs';

if (process.env.HDMS_OWNER_LOCAL_STACK !== '1' || process.argv.length !== 3)
 throw Error('Run only against the disposable local Supabase stack');
const local=JSON.parse(readFileSync(process.argv[2],'utf8'));
const api=new URL(local.API_URL), db=new URL(local.DB_URL);
assert.equal(api.href,'http://127.0.0.1:54321/');
assert.equal(db.protocol,'postgresql:');
assert.equal(db.hostname,'127.0.0.1');
assert.equal(db.port,'54322');
assert.equal(db.pathname,'/postgres');
const anon=local.ANON_KEY, service=local.SERVICE_ROLE_KEY;
assert.ok(typeof anon==='string'&&typeof service==='string'&&anon!==service);
const sql=(input)=>execFileSync('psql',[db.href,'-X','-qAt','-v','ON_ERROR_STOP=1'],{input,encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim();
const localFetch=(input,init)=>{
 const url=new URL(typeof input==='string'||input instanceof URL?input:input.url);
 assert.equal(url.origin,api.origin);
 return fetch(input,{...init,redirect:'error',signal:AbortSignal.timeout(10_000)});
};
const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},global:{fetch:localFetch}};
const privileged=createClient(api.origin,service,options);
const browser=createClient(api.origin,anon,options);
async function account(email, app_metadata={}){
 const password=crypto.randomUUID()+crypto.randomUUID();
 const created=await privileged.auth.admin.createUser({email,password,email_confirm:true,app_metadata});
 assert.equal(created.error,null);
 const signed=await browser.auth.signInWithPassword({email,password});
 assert.equal(signed.error,null);
 return {uid:created.data.user.id,jwt:signed.data.session.access_token};
}
sql(`CREATE TABLE public.doh_offices(
 id text PRIMARY KEY, name text NOT NULL, type text NOT NULL, address text, phone text,
 lat double precision, lon double precision, is_active boolean, updated_at timestamptz);
 ALTER TABLE public.doh_offices ENABLE ROW LEVEL SECURITY;
 REVOKE ALL ON TABLE public.doh_offices FROM PUBLIC, anon, authenticated;
 GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.doh_offices TO service_role;
 INSERT INTO public.doh_offices(id,name,type) VALUES('baseline','Keep','district');
 CREATE TABLE public.doh_flood_routes(
  id text PRIMARY KEY, route_no text, section_name text, km_start text, km_end text,
  water_level_cm numeric, traffic_status text, latest_photo_url text, district text, subdistrict text,
  detour_advice text, road_side text, affected_lanes text, affected_shoulder text, reporter_name text,
  direction_meta jsonb, lat_start numeric, lon_start numeric, lat_end numeric, lon_end numeric,
  coordinates_json jsonb, is_active boolean, updated_at timestamptz, deleted_at timestamptz);
 ALTER TABLE public.doh_flood_routes ENABLE ROW LEVEL SECURITY;
 REVOKE ALL ON TABLE public.doh_flood_routes FROM PUBLIC, anon, authenticated;
 GRANT SELECT, INSERT, UPDATE ON TABLE public.doh_flood_routes TO service_role;
 INSERT INTO public.doh_flood_routes(id,route_no,road_side,water_level_cm,is_active) VALUES('baseline-flood','FIXTURE','LEFT',6,false);
 CREATE TABLE public.doh_flood_events(id text PRIMARY KEY);
 CREATE TABLE public.doh_road_closure_records(event_id text PRIMARY KEY REFERENCES public.doh_flood_events(id),payload jsonb NOT NULL,revision bigint NOT NULL DEFAULT 1);
 ALTER TABLE public.doh_road_closure_records ENABLE ROW LEVEL SECURITY;
 REVOKE ALL ON public.doh_road_closure_records FROM PUBLIC,anon,authenticated;
 GRANT SELECT, INSERT ON public.doh_road_closure_records TO service_role;
 GRANT SELECT ON public.doh_flood_events TO service_role;
 INSERT INTO public.doh_flood_events(id) VALUES ('fixture-private-closure'),('fixture-baseline-closure');
 INSERT INTO public.doh_road_closure_records(event_id,payload) VALUES ('fixture-baseline-closure','{"marker":"Keep"}');
 CREATE TABLE public.doh_detour_routes(id text PRIMARY KEY);
 CREATE TABLE public.doh_mitigation_projects(project_id text PRIMARY KEY);
`);
sql(readFileSync(new URL('../supabase/migrations/20261116090000_async_external_integrations.sql',import.meta.url),'utf8'));
sql("GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.doh_external_jobs TO service_role; NOTIFY pgrst,'reload schema';");
sql(readFileSync(new URL('../supabase/migrations/20261130150000_public_road_closure_notices.sql',import.meta.url),'utf8'));
sql(readFileSync(new URL('./fixtures/hdms-closure-no-photo-local.sql',import.meta.url),'utf8'));
const owner=await account('synthetic-owner@example.invalid');
const other=await account('synthetic-other@example.invalid');
const closureEditor=await account('synthetic-closure-editor@example.invalid',{role:'road_closure_editor'});
const closurePublisher=await account('synthetic-closure-publisher@example.invalid',{role:'road_closure_editor',road_closure_publish:true});
let handle; let serviceCalls=0;
const tasks=[], deliveries=[];
const receiving=api.origin+'/synthetic-apps-script';
const env={HDMS_SITE_OWNER_ROUTE_STAGE:'1',HDMS_SITE_OWNER_USER_ID:owner.uid,
 SUPABASE_URL:api.origin,SUPABASE_ANON_KEY:anon,SUPABASE_SERVICE_ROLE_KEY:service,
 APPS_SCRIPT_WEB_APP_URL:receiving,APPS_SCRIPT_API_SECRET:'test-only'};
const {outputText}=ts.transpileModule(readFileSync(new URL('../supabase/functions/hdms-api/index.ts',import.meta.url),'utf8'),
 {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});
function loadClosureHelper(name){
 const exports={};
 const {outputText}=ts.transpileModule(readFileSync(new URL('../supabase/functions/hdms-api/'+name,import.meta.url),'utf8'),
  {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});
 runInNewContext(outputText,{exports,atob,btoa,require(){throw Error('Unexpected fixture closure image dependency');}});
 return exports;
}
runInNewContext(outputText,{exports:{},Response,URL,console,crypto,atob,AbortSignal,
 EdgeRuntime:{waitUntil(job){tasks.push(job);}},
 fetch(url,init){
  if(url!==receiving)return localFetch(url,init);
  const body=JSON.parse(init.body);
  assert.equal(body.secret,'test-only');
  assert.equal(body.action,'syncReportingRow');
  deliveries.push(body.record);
  return Response.json({ok:true});
 },
 Deno:{env:{get:key=>env[key]},serve:fn=>{handle=fn;}},
 require(name){
  if(name==='../_shared/hdms-site-owner-guard.mjs')return stage;
  if(name==='./closure-import-draft.ts'||name==='./closure-photo-jpeg.ts')return loadClosureHelper(name);
  assert.match(name,/@supabase\/supabase-js/);
  return {createClient(url,key,config){
   assert.equal(url,api.origin);
   if(key===service)serviceCalls++;
   else assert.equal(key,anon);
   return createClient(url,key,{...config,global:{...config?.global,fetch:localFetch}});
  }};
 },
});
const send=async(action,args,token)=>{
 const r=await handle(new Request('http://127.0.0.1/hdms-api',{method:'POST',
  headers:token?{Authorization:'Bearer '+token}:undefined,
  body:JSON.stringify({action,args,light:true})}));
 return {status:r.status,json:await r.json()};
};
const office={id:'sample-office',name:'Before',type:'district',lat:6.8,lon:101.2};
const route={
 recordType:'FLOOD',id:'sample-flood',routeNo:'FIXTURE',sectionName:'Synthetic route',kmStart:'1+000',kmEnd:'1+012',
 latStart:6.8,lonStart:101.2,latEnd:6.8001,lonEnd:101.2001,
 coordinates:[[101.2,6.8],[101.2001,6.8001]],waterLevelCm:18,trafficStatus:'WARNING',
 roadSide:'RIGHT',affectedLanes:'R1',affectedShoulder:'NONE',isActive:false,
};
const read=(id)=>sql(`SELECT name FROM public.doh_offices WHERE id='${id}';`);
for(const jwt of [undefined,other.jwt]){
 assert.equal((await send('saveOfficeAction',[office],jwt)).status,403);
 assert.equal((await send('deleteOfficeAction',['baseline'],jwt)).status,403);
 assert.equal((await send('upsertRouteAction',[route],jwt)).status,403);
 assert.equal((await send('deleteRouteAction',['FLOOD','baseline-flood'],jwt)).status,403);
}
// Existing production closure policy is independent of the staged site owner.
for(const action of ['getClosureDraftAction','saveClosureDraftAction']){
 assert.equal((await send(action,[],undefined)).status,401);
 assert.equal((await send(action,[],owner.jwt)).status,403);
}
for(const action of ['publishClosureNoticeAction','getClosurePublicationAction']){
 assert.equal((await send(action,[],owner.jwt)).status,503);
 env.HDMS_CLOSURE_PUBLICATION_ENABLED='true';
 assert.equal((await send(action,[],undefined)).status,401);
 assert.equal((await send(action,[],owner.jwt)).status,403);
 delete env.HDMS_CLOSURE_PUBLICATION_ENABLED;
}
assert.equal(serviceCalls,0);
assert.equal(read('sample-office'),'');
assert.equal(read('baseline'),'Keep');
assert.equal((await send('saveOfficeAction',[office],owner.jwt)).json.success,true);
assert.equal(read('sample-office'),'Before');
assert.equal((await send('saveOfficeAction',[{...office,name:'After'}],owner.jwt)).json.success,true);
assert.equal(read('sample-office'),'After');
assert.equal((await send('deleteOfficeAction',[office.id],owner.jwt)).json.success,true);
assert.equal(read('sample-office'),'');
assert.equal(read('baseline'),'Keep');

const routeState=id=>sql(`SELECT coalesce(road_side,'')||'|'||coalesce(affected_lanes,'')||'|'||water_level_cm||'|'||is_active||'|'||(deleted_at IS NOT NULL) FROM public.doh_flood_routes WHERE id='${id}';`);
assert.equal(routeState('sample-flood'),'');
assert.equal((await send('upsertRouteAction',[route],owner.jwt)).json.savedId,route.id);
assert.equal(routeState('sample-flood'),'RIGHT|R1|18|false|false');
const edit={recordType:'FLOOD',id:route.id,waterLevelCm:24};
assert.equal((await send('upsertRouteAction',[{...edit,expectedUpdatedAt:'2000-01-01T00:00:00Z'}],owner.jwt)).status,409);
assert.equal(routeState('sample-flood'),'RIGHT|R1|18|false|false');
assert.equal((await send('upsertRouteAction',[edit],owner.jwt)).json.savedId,route.id);
assert.equal(routeState('sample-flood'),'RIGHT|R1|24|false|false');
assert.equal((await send('deleteRouteAction',['FLOOD',route.id],owner.jwt)).json.success,true);
assert.equal(routeState('sample-flood'),'RIGHT|R1|24|false|true');
assert.equal((await send('restoreRouteAction',['FLOOD',route.id],owner.jwt)).json.success,true);
assert.equal(routeState('sample-flood'),'RIGHT|R1|24|false|false');
assert.equal(routeState('baseline-flood'),'LEFT||6|false|false');

const tinyPng='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jqioAAAAASUVORK5CYII=';
const photo={dataUrl:tinyPng,fileName:'fixture.png',ownerType:'FLOOD',ownerId:route.id};
assert.equal((await send('uploadExternalMediaAction',[photo],other.jwt)).status,403);
assert.equal(sql("SELECT count(*) FROM storage.objects WHERE bucket_id='hdms-media-staging'"),'0');
const uploaded=await send('uploadExternalMediaAction',[photo],owner.jwt);
assert.equal(uploaded.status,200,JSON.stringify(uploaded.json));
assert.match(uploaded.json.mediaId,/^[a-f0-9-]{36}\.png$/);
assert.equal(uploaded.json.provider,'supabase-staging');
assert.deepEqual(new URL(uploaded.json.url).origin,api.origin);
assert.equal(sql("SELECT count(*) FROM storage.objects WHERE bucket_id='hdms-media-staging'"),'1');
assert.equal(sql("SELECT payload->>'path' FROM public.doh_external_jobs WHERE kind='MEDIA'"),uploaded.json.mediaId);
assert.equal((await send('deleteExternalMediaAction',[{mediaId:uploaded.json.mediaId}],other.jwt)).status,403);
assert.equal((await send('deleteExternalMediaAction',[{mediaId:uploaded.json.mediaId}],owner.jwt)).json.success,true);
assert.equal(sql("SELECT count(*) FROM storage.objects WHERE bucket_id='hdms-media-staging'"),'0');
assert.equal(sql("SELECT count(*) FROM public.doh_external_jobs WHERE kind='MEDIA'"),'0');
assert.equal(sql("SELECT count(*) FROM public.doh_external_jobs WHERE kind='REPORT' AND status='pending'"),'4');
assert.equal((await send('getExternalJobsAction',[],other.jwt)).status,403);
assert.equal((await send('getExternalJobsAction',[],owner.jwt)).json.counts.pending,4);
// The existing scheduled nudge is not a browser command. Drive/Sheets are
// replaced only in this VM by a loopback response; no provider keys or network.
assert.equal((await send('syncReportingRowAction',[{recordId:'system-worker-heartbeat'}])).json.queued,true);
assert.equal(tasks.length,1);
await Promise.all(tasks);
assert.equal(deliveries.length,4);
assert.ok(deliveries.every(row=>row.recordId===route.id&&row.isActive===false));
assert.equal(sql("SELECT count(*) FROM public.doh_external_jobs WHERE kind='REPORT' AND status='done'"),'4');
const failed=sql("UPDATE public.doh_external_jobs SET status='failed' WHERE id=(SELECT id FROM public.doh_external_jobs LIMIT 1) RETURNING id;");
assert.equal((await send('retryExternalJobAction',[failed],other.jwt)).status,403);
assert.equal((await send('retryExternalJobAction',[failed],owner.jwt)).json.success,true);
await Promise.all(tasks);
assert.equal(deliveries.length,5);
assert.equal(sql("SELECT count(*) FROM public.doh_external_jobs WHERE kind='REPORT' AND status='done'"),'4');
console.log('Native Auth + existing Edge + PostgreSQL: office and draft flood, temporary media cleanup, canonical report queue and retry with a synthetic provider.');

// The closure's synthetic route fires the normal REPORT trigger on insert.
// Seed it only after the independent report-queue scenario is complete.
sql(`INSERT INTO public.doh_flood_routes(id,route_no,road_side,is_active) VALUES ('fixture-closure-link','0042','BOTH',false);
INSERT INTO public.doh_event_segments(event_id,flood_id) VALUES ('fixture-private-closure','fixture-closure-link');`);
const eventId='fixture-private-closure';
const a=[101.25,6.87], b=[101.251,6.87];
const stop=(position,km)=>({position,km,area:'Fixture area',landmark:'Fixture marker',photo:''});
const draft={version:1,eventId,roadMode:'MAP_AB',direction:'BOTH',route:'0042',section:'Fixture section',
 begins:'2026-12-01T08:00',reason:'Fixture draft',note:'First saved note',savedAt:'2026-12-01T01:00:00.000Z',
 a:stop(a,'1+000'),b:stop(b,'1+100'),line:[a,b],detourIds:[]};
const first=await send('saveClosureDraftAction',[{eventId,draft}],closureEditor.jwt);
assert.equal(first.status,200,JSON.stringify(first.json));
assert.equal(first.json.status,'draft');
assert.deepEqual(first.json.payload,draft);
const reopen=await send('getClosureDraftAction',[{eventId}],closureEditor.jwt);
assert.deepEqual(reopen,first);
const overwrite=await send('saveClosureDraftAction',[{eventId,draft:{...draft,note:'Replace existing'}}],closureEditor.jwt);
assert.deepEqual(overwrite,{status:200,json:{status:'exists',eventId}});
assert.equal(sql("SELECT payload->>'note' FROM public.doh_road_closure_records WHERE event_id='fixture-private-closure';"),'First saved note');
assert.equal(sql("SELECT payload->>'marker' FROM public.doh_road_closure_records WHERE event_id='fixture-baseline-closure';"),'Keep');
env.HDMS_CLOSURE_PUBLICATION_ENABLED='true';
assert.equal((await send('publishClosureNoticeAction',[{eventId,draft}],closureEditor.jwt)).status,403);
const expiresAt=new Date(Date.now()+60*60*1000).toISOString();
const publicationArgs=[{eventId,draft,expiresAt}];
const publication=await send('publishClosureNoticeAction',publicationArgs,closurePublisher.jwt);
assert.equal(publication.status,200,JSON.stringify(publication.json));
assert.equal(publication.json.status,'published');
assert.equal(publication.json.replayed,false);
assert.match(publication.json.noticeId,/^[0-9a-f-]{36}$/);
const repeat=await send('publishClosureNoticeAction',publicationArgs,closurePublisher.jwt);
assert.deepEqual(repeat,{status:200,json:{...publication.json,replayed:true}});
const published=await createClient(api.origin,anon,options).from('doh_public_road_closure_notices')
 .select('id,route_label,start_label,end_label,direction,notice,line,published_at,expires_at').eq('id',publication.json.noticeId).single();
assert.equal(published.error,null);
assert.equal(published.data.route_label,'ทล.0042');
assert.equal(published.data.direction,'BOTH');
assert.deepEqual(published.data.line,[a,b]);
assert.equal(JSON.stringify(published.data).includes(draft.note),false);
assert.equal(JSON.stringify(published.data).includes(eventId),false);
assert.equal(sql("SELECT count(*) FROM public.doh_public_road_closure_notices;"),'1');
delete env.HDMS_CLOSURE_PUBLICATION_ENABLED;
console.log('Authorized closure draft, repeatable no-photo publication and redacted public read passed on disposable PostgreSQL.');

/* Separate synthetic projection: this checks Edge and caller identity, not
   equivalence to production RLS or permission to cut over the real database. */
sql(`CREATE TABLE public.owner_read_fixture(id text PRIMARY KEY, is_active boolean NOT NULL);
 INSERT INTO public.owner_read_fixture VALUES ('fixture-public',true),('fixture-private',false);
 REVOKE ALL ON public.owner_read_fixture FROM public, anon, authenticated;
 CREATE FUNCTION public.doh_get_system_data_rpc() RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path TO ''
 AS $full$ SELECT pg_catalog.jsonb_build_object('floodRoutes',pg_catalog.jsonb_agg(pg_catalog.to_jsonb(f) ORDER BY f.id),'detourRoutes','[]'::jsonb,'highwayLayers','[]'::jsonb,'systemSettings','{}'::jsonb) FROM public.owner_read_fixture f $full$;
 CREATE FUNCTION public.doh_get_public_system_data_display_rpc() RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path TO ''
 AS $published$ SELECT pg_catalog.jsonb_build_object('floodRoutes',pg_catalog.jsonb_agg(pg_catalog.to_jsonb(f) ORDER BY f.id),'detourRoutes','[]'::jsonb) FROM public.owner_read_fixture f WHERE f.is_active $published$;
 REVOKE ALL ON FUNCTION public.doh_get_system_data_rpc(),public.doh_get_public_system_data_display_rpc() FROM public, anon, authenticated;
 GRANT EXECUTE ON FUNCTION public.doh_get_system_data_rpc() TO authenticated;
 GRANT EXECUTE ON FUNCTION public.doh_get_public_system_data_display_rpc() TO anon,authenticated;
 NOTIFY pgrst,'reload schema';`);
// PostgREST receives NOTIFY asynchronously. Wait on the harmless fixture
// public projection, rather than testing the owner request against a stale catalog.
let readyProjection;
for(let attempt=0;attempt<25;attempt++){
 readyProjection=await send('getPublicSystemDataAction',[]);
 if(readyProjection.status===200)break;
 await new Promise(resolve=>setTimeout(resolve,200));
}
assert.equal(readyProjection.status,200,'fixture RPC schema did not reload');
const adminReadIds=r=>{
 assert.equal(r.status,200,JSON.stringify(r.json));
 return r.json.floodRoutes.map(row=>row.id);
};
assert.deepEqual(adminReadIds(await send('getSystemDataAction',[],other.jwt)),['fixture-private','fixture-public']);
env.HDMS_SITE_OWNER_READ_STAGE='1';
for(const name of ['getSystemDataAction','getAdminOperationalDataAction','getAdminStaticGisDataAction']){
 const before=serviceCalls;
 assert.equal((await send(name,[],other.jwt)).status,403);
 assert.equal((await send(name,[])).status,403);
 assert.equal(serviceCalls,before);
 assert.equal((await send(name,[],owner.jwt)).status,200);
}
assert.deepEqual(adminReadIds(await send('getAdminOperationalDataAction',[],owner.jwt)),['fixture-private','fixture-public']);
assert.deepEqual(adminReadIds(await send('getPublicSystemDataAction',[])),['fixture-public']);
assert.deepEqual(adminReadIds(await send('getPublicSystemDataAction',[],other.jwt)),['fixture-public']);
await Promise.all(tasks);
console.log('Native Auth + Edge: staged admin reads deny unsigned and wrong users; published read unchanged.');
