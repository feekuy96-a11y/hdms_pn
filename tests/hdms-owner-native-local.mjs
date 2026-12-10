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
async function account(email){
 const password=crypto.randomUUID()+crypto.randomUUID();
 const created=await privileged.auth.admin.createUser({email,password,email_confirm:true});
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
 NOTIFY pgrst,'reload schema';`);
const owner=await account('synthetic-owner@example.invalid');
const other=await account('synthetic-other@example.invalid');
let handle; let serviceCalls=0;
const env={HDMS_SITE_OWNER_ROUTE_STAGE:'1',HDMS_SITE_OWNER_USER_ID:owner.uid,
 SUPABASE_URL:api.origin,SUPABASE_ANON_KEY:anon,SUPABASE_SERVICE_ROLE_KEY:service};
const {outputText}=ts.transpileModule(readFileSync(new URL('../supabase/functions/hdms-api/index.ts',import.meta.url),'utf8'),
 {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});
runInNewContext(outputText,{exports:{},Response,URL,console,crypto,
 fetch:localFetch,
 Deno:{env:{get:key=>env[key]},serve:fn=>{handle=fn;}},
 require(name){
  if(name==='../_shared/hdms-site-owner-guard.mjs')return stage;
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
console.log('Local native Auth + existing Edge: owner office CRUD and draft flood save/edit/archive/restore; old version, other and unsigned denied; baselines unchanged.');
