import { createHash, randomBytes, randomUUID } from 'node:crypto';

// Internal server adapter. Nothing imports or mounts this module on the public app.
// verifyOwner(context) must prove the configured owner and return a stable opaque actor
// ID, or null. context is a server request context, never the parsed client body.
// A transaction runner must supply the same authorised connection for all statements,
// honour readOnly, and commit only if its callback completes. Never inject the legacy
// public Edge client or an anonymous browser transport.
const GUARD = `SELECT EXISTS (
  SELECT FROM pg_catalog.pg_proc p
  WHERE p.oid=to_regprocedure('public.doh_sync_flood_event_segment()')
    AND NOT p.prosecdef AND p.provolatile='v' AND p.proparallel='u'
    AND p.proconfig=ARRAY['search_path=public, pg_temp']
    AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex')=
      '07033600563eed93c3c28e9864861065df417b46be0398f8f6dd5eab8cf93be0'
    AND (SELECT count(*) FROM pg_catalog.pg_trigger t WHERE t.tgfoid=p.oid)=1
    AND EXISTS(SELECT FROM pg_catalog.pg_trigger t
      WHERE t.tgfoid=p.oid AND t.tgrelid=to_regclass('public.doh_flood_routes')
        AND t.tgname='trg_doh_sync_flood_event_segment' AND t.tgenabled='O'
        AND t.tgqual IS NULL AND t.tgtype=21 AND t.tgnargs=0 AND NOT t.tgisinternal
        AND t.tgattr::text=pg_catalog.concat_ws(' ',
          (SELECT attnum FROM pg_catalog.pg_attribute WHERE attrelid=t.tgrelid AND attname='direction_meta' AND NOT attisdropped),
          (SELECT attnum FROM pg_catalog.pg_attribute WHERE attrelid=t.tgrelid AND attname='deleted_at' AND NOT attisdropped)))
    AND EXISTS(SELECT FROM pg_catalog.pg_class c
      WHERE c.oid=to_regclass('public.doh_road_closure_records') AND c.relrowsecurity)
    AND EXISTS(SELECT FROM pg_catalog.pg_constraint c
      WHERE c.conrelid=to_regclass('public.doh_road_closure_records') AND c.confrelid=to_regclass('public.doh_flood_events')
        AND c.contype='f' AND c.convalidated AND c.confdeltype='r'
        AND c.conkey=ARRAY[(SELECT attnum FROM pg_catalog.pg_attribute WHERE attrelid=c.conrelid AND attname='event_id' AND NOT attisdropped)]
        AND c.confkey=ARRAY[(SELECT attnum FROM pg_catalog.pg_attribute WHERE attrelid=c.confrelid AND attname='id' AND NOT attisdropped)])
    AND EXISTS(SELECT FROM pg_catalog.pg_trigger t
      WHERE t.tgrelid=to_regclass('public.doh_road_closure_records') AND t.tgname='trg_doh_road_closure_revision'
        AND t.tgfoid=to_regprocedure('public.doh_refresh_road_closure_revision()') AND t.tgenabled='O')
) AS installed`;
const STATUS = `SELECT EXISTS(SELECT FROM public.doh_flood_events WHERE id=$1) AS parent,
 EXISTS(SELECT FROM public.doh_road_closure_records WHERE event_id=$1) AS existing`;
const INSERT = `INSERT INTO public.doh_road_closure_records(event_id,payload)
 SELECT $1::text,$2::jsonb WHERE EXISTS(SELECT FROM public.doh_flood_events WHERE id=$1)
 ON CONFLICT(event_id) DO NOTHING RETURNING event_id`;
const point = (p) => Array.isArray(p) && p.length===2 && p.every(Number.isFinite) &&
  Math.abs(p[0])<=180 && Math.abs(p[1])<=90 && (p[0]!==0 || p[1]!==0);
const string = (s, max, min=0) => typeof s==='string' && [...s].length<=max && [...s.trim()].length>=min;
const rad = (v) => v*Math.PI/180;
function gap(a,b) {
  const h=Math.sin(rad(b[1]-a[1])/2)**2+Math.cos(rad(a[1]))*Math.cos(rad(b[1]))*Math.sin(rad(b[0]-a[0])/2)**2;
  return 12742000*Math.asin(Math.sqrt(Math.max(0,Math.min(1,h))));
}
function endpoint(p) {
  return point(p?.position) && string(p.km,12) && string(p.area,180,1) && string(p.landmark,180,1)
    && string(p.photo,319999) && (p.photo==='' || /^data:image\/(jpeg|webp);base64,[a-z0-9+/=]+$/i.test(p.photo));
}
function checkedDraft(text,eventId) {
  if (typeof text!=='string' || Buffer.byteLength(text,'utf8')>1_050_000) return null;
  let p;
  try { p=JSON.parse(text); } catch { return null; }
  if (p?.eventId!==eventId || p.version!==1 || !['HIGHWAY_KM','MAP_AB'].includes(p.roadMode)
      || !string(p.route,80,1) || !string(p.section,260) || !string(p.reason,500,1) || !string(p.note,500)
      || !endpoint(p.a) || !endpoint(p.b) || p.a.position.every((n,i)=>n===p.b.position[i])
      || !Array.isArray(p.line) || p.line.length<2 || p.line.length>2000 || !p.line.every(point)
      || !Array.isArray(p.detourIds) || p.detourIds.length>60 || !p.detourIds.every((id)=>string(id,128,1))
      || gap(p.a.position,p.line[0])>40 || gap(p.b.position,p.line.at(-1))>40) return null;
  if (!string(p.begins,100) || !string(p.savedAt,100) ||
      (p.direction!==undefined && p.direction!=="BOTH")) return null;
  // Allowlist shape and freeze the validated bytes. Extra object properties cannot
  // become private data persisted through this entry point.
  const stop = (x)=>({position:x.position,km:x.km,area:x.area,landmark:x.landmark,photo:x.photo});
  const payload=JSON.stringify({version:1,eventId,roadMode:p.roadMode,route:p.route,section:p.section,reason:p.reason,
    note:p.note,begins:p.begins,savedAt:p.savedAt,...(p.direction==="BOTH"?{direction:p.direction}:{}),
    detourIds:p.detourIds,a:stop(p.a),b:stop(p.b),line:p.line});
  return Buffer.byteLength(payload,'utf8')<=1_050_000 ? payload : null;
}

export function createPrivateClosureImportHandler({verifyOwner, transaction, clock=Date.now}={}) {
  if (typeof verifyOwner!=='function' || typeof transaction!=='function') {
    throw new TypeError('Verified owner and private database transaction adapters are required');
  }
  // These capabilities are deliberately process-local and ephemeral. A restart
  // invalidates them, rather than retrying a write. No secrets or drafts are logged.
  const preparations=new Map();
  const reply=(eventId,status)=>({eventId,status});
  async function inspect(db,eventId) {
    if ((await db.query(GUARD)).rows[0]?.installed!==true) return 'blocked';
    const {parent,existing}=(await db.query(STATUS,[eventId])).rows[0]??{};
    return existing===true ? 'exists' : parent===true && existing===false ? 'available' :
      parent===false && existing===false ? 'missing' : 'blocked';
  }
  return async function handle(context,operation,input) {
    let actor;
    try { actor=await verifyOwner(context); } catch { return {status:'blocked'}; }
    if (typeof actor!=='string' || !actor || !['lookup','validate','commit'].includes(operation)) return {status:'blocked'};
    const eventId=operation==='lookup' ? input : input?.eventId;
    if (typeof eventId!=='string' || !eventId || eventId.length>128 || eventId.trim()!==eventId) return {status:'blocked'};
    const now=clock();
    for (const [token,value] of preparations) if (value.expiresAt<=now && !value.running) preparations.delete(token);
    if (operation==='lookup') return reply(eventId,await transaction({readOnly:true},(db)=>inspect(db,eventId)));
    if (operation==='validate') {
      const payload=checkedDraft(input?.draftJson,eventId);
      if (!payload) return reply(eventId,'rejected');
      const status=await transaction({readOnly:true},(db)=>inspect(db,eventId));
      if (status!=='available') return reply(eventId,status);
      if (preparations.size>=32) return reply(eventId,'blocked');
      const token=randomUUID(),expiresAt=clock()+120_000;
      preparations.set(token,{actor,eventId,payload,expiresAt,running:false,result:null});
      return {eventId,status:'ready',token,expiresAt};
    }
    const prepared=preparations.get(input?.token);
    if (!prepared || prepared.actor!==actor || prepared.eventId!==eventId || prepared.expiresAt<=now) return reply(eventId,'expired');
    if (prepared.result) return prepared.result;
    prepared.running=true;
    prepared.result=(async()=>{
      try {
        return await transaction({readOnly:false},async(db)=>{
          const status=await inspect(db,eventId);
          if (status!=='available') return reply(eventId,status==='exists'?'exists':'blocked');
          const row=(await db.query(INSERT,[eventId,prepared.payload])).rows[0];
          if (row?.event_id===eventId) return {eventId,status:'inserted',receipt:randomUUID()};
          // Conflict and concurrent parent removal are distinct; never write twice.
          const after=await inspect(db,eventId);
          return reply(eventId,after==='exists'?'exists':'blocked');
        });
      } catch (error) {
        if (error?.code==='23503' || error?.code==='23514') return reply(eventId,'blocked');
        return reply(eventId,'unknown'); // host/UI must re-lookup after ambiguous outcome
      } finally {
        prepared.running=false;
        prepared.payload=null;
      }
    })();
    return prepared.result;
  };
}

const PRIVATE_CONNECTION_CHECK = `SELECT
 current_user=$1 AND session_user=$1 AND NOT p.rolsuper AND NOT p.rolbypassrls
 AND pg_catalog.has_column_privilege(current_user,events.oid,'id','SELECT')
 AND pg_catalog.has_column_privilege(current_user,private_closure.oid,'event_id','SELECT')
 AND pg_catalog.has_column_privilege(current_user,private_closure.oid,'event_id','INSERT')
 AND pg_catalog.has_column_privilege(current_user,private_closure.oid,'payload','INSERT')
 AND NOT pg_catalog.has_column_privilege(current_user,private_closure.oid,'payload','SELECT')
 AND NOT pg_catalog.has_column_privilege(current_user,private_closure.oid,'revision','SELECT')
 AND NOT pg_catalog.has_column_privilege(current_user,private_closure.oid,'updated_at','SELECT')
 AND NOT pg_catalog.has_column_privilege(current_user,private_closure.oid,'revision','INSERT')
 AND NOT pg_catalog.has_column_privilege(current_user,private_closure.oid,'updated_at','INSERT')
 AND NOT pg_catalog.has_any_column_privilege(current_user,private_closure.oid,'UPDATE')
 AND NOT pg_catalog.has_table_privilege(current_user,private_closure.oid,'DELETE,TRUNCATE,TRIGGER')
 AND NOT pg_catalog.has_any_column_privilege(current_user,events.oid,'INSERT,UPDATE')
 AND NOT pg_catalog.has_table_privilege(current_user,events.oid,'DELETE,TRUNCATE,TRIGGER')
 AND NOT pg_catalog.has_any_column_privilege(current_user,notices.oid,'INSERT,UPDATE')
 AND NOT pg_catalog.has_table_privilege(current_user,notices.oid,'DELETE,TRUNCATE,TRIGGER')
 AND private_closure.relrowsecurity AND events.relrowsecurity AND notices.relrowsecurity
 AS dedicated
 FROM pg_catalog.pg_roles p
 JOIN pg_catalog.pg_class events ON events.oid=to_regclass('public.doh_flood_events')
 JOIN pg_catalog.pg_class private_closure ON private_closure.oid=to_regclass('public.doh_road_closure_records')
 JOIN pg_catalog.pg_class notices ON notices.oid=to_regclass('public.doh_public_road_closure_notices')
 WHERE p.rolname=current_user`;


const STAGING_BOUNDARY = `SELECT relrowsecurity
 AND NOT pg_catalog.has_any_column_privilege('anon',oid,'SELECT,INSERT,UPDATE')
 AND NOT pg_catalog.has_any_column_privilege('authenticated',oid,'SELECT,INSERT,UPDATE')
 AND NOT pg_catalog.has_table_privilege('anon',oid,'DELETE,TRUNCATE')
 AND NOT pg_catalog.has_table_privilege('authenticated',oid,'DELETE,TRUNCATE')
 AS private_staging FROM pg_catalog.pg_class WHERE oid=to_regclass('hdms_private.closure_preparations')`;
const STAGE = `INSERT INTO hdms_private.closure_preparations(token_hash,actor_hash,event_id,payload)
 VALUES ($1,$2,$3,$4::jsonb)
 RETURNING floor(EXTRACT(EPOCH FROM expires_at)*1000)::text AS expires_ms`;
const CLAIM = `SELECT payload, outcome, receipt FROM hdms_private.closure_preparations
 WHERE token_hash=$1 AND actor_hash=$2 AND event_id=$3 AND expires_at>statement_timestamp() FOR UPDATE`;
const READ_RECEIPT = `SELECT outcome, receipt FROM hdms_private.closure_preparations
 WHERE token_hash=$1 AND actor_hash=$2 AND event_id=$3 AND expires_at>statement_timestamp() AND outcome<>'pending'`;
const FINISH = `UPDATE hdms_private.closure_preparations SET payload=NULL,outcome=$4,receipt=$5
 WHERE token_hash=$1 AND actor_hash=$2 AND event_id=$3 AND outcome='pending' AND expires_at>clock_timestamp()
 RETURNING outcome`;
const digest = value=>createHash('sha256').update(value).digest('hex');

function createDurableClosureDispatch({verifyOwner,transaction}) {
  const reply=(eventId,status)=>({eventId,status});
  async function inspect(db,eventId) {
    if ((await db.query(GUARD)).rows[0]?.installed!==true) return 'blocked';
    const {parent,existing}=(await db.query(STATUS,[eventId])).rows[0]??{};
    return existing===true ? 'exists' : parent===true && existing===false ? 'available' :
      parent===false && existing===false ? 'missing' : 'blocked';
  }
  return async function dispatch(context,operation,input) {
    let actor;
    try {actor=await verifyOwner(context);} catch {return {status:'blocked'};}
    if (typeof actor!=='string'||!actor||!['lookup','validate','commit','abort'].includes(operation)) return {status:'blocked'};
    const eventId=operation==='lookup'?input:input?.eventId;
    if (typeof eventId!=='string'||!eventId||eventId.trim()!==eventId||eventId.length>128) return {status:'blocked'};
    const actorHash=digest(actor);
    if (operation==='lookup') return reply(eventId,await transaction({readOnly:true},db=>inspect(db,eventId)));
    if (operation==='validate') {
      const payload=checkedDraft(input?.draftJson,eventId);
      if (!payload) return reply(eventId,'rejected');
      return transaction({readOnly:false},async db=>{
        const status=await inspect(db,eventId);
        if (status!=='available') return reply(eventId,status);
        const token=randomBytes(32).toString('hex');
        const expiresAt=Number((await db.query(STAGE,[digest(token),actorHash,eventId,payload])).rows[0]?.expires_ms);
        if (!Number.isSafeInteger(expiresAt)||expiresAt<=0) throw new Error('Invalid private preparation expiry');
        return {eventId,status:'ready',token,expiresAt};
      });
    }
    const token=input?.token;
    if (typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token)) return reply(eventId,'expired');
    const key=[digest(token),actorHash,eventId];
    try{
      return await transaction({readOnly:false},async db=>{
        // The pending-only UPDATE policy intentionally hides terminal rows from
        // SELECT FOR UPDATE. Check an outcome-only projection for safe replay.
        const staged=(await db.query(CLAIM,key)).rows[0]??(await db.query(READ_RECEIPT,key)).rows[0];
        if (!staged) return reply(eventId,'expired');
        if (staged.outcome==='inserted'&&staged.receipt) return {...reply(eventId,'inserted'),receipt:staged.receipt};
        if (['exists','blocked','aborted'].includes(staged.outcome)) return reply(eventId,staged.outcome);
        if (staged.outcome!=='pending') return reply(eventId,'blocked');
        let outcome='aborted',receipt=null;
        if (operation!=='abort') {
          const status=await inspect(db,eventId);
          if (status==='available') {
            const payload=checkedDraft(JSON.stringify(staged.payload),eventId);
            if (!payload) throw new Error('Stored closure preparation invalid');
            const row=(await db.query(INSERT,[eventId,payload])).rows[0];
            if (row?.event_id===eventId) {outcome='inserted';receipt=randomUUID();}
            else outcome=(await inspect(db,eventId))==='exists'?'exists':'blocked';
          } else outcome=status==='exists'?'exists':'blocked';
        }
        const done=(await db.query(FINISH,[...key,outcome,receipt])).rows[0]?.outcome;
        if (done!==outcome) throw Error('Private closure finish did not persist');
        return receipt ? {...reply(eventId,outcome),receipt} : reply(eventId,outcome);
      });
    } catch (error) {
      if (error?.code==='23503'||error?.code==='23514') return reply(eventId,'blocked');
      return reply(eventId,'unknown');
    }
  };
}

export function bindDedicatedPrivateClosureImport({ enabled=false, durablePreparations=false, expectedRole, pool, verifyOwner, clock }={}) {
  if (enabled!==true) return async()=>({status:'blocked'});
  if (typeof expectedRole!=='string' || !/^[a-z][a-z0-9_]{0,62}$/.test(expectedRole) ||
      ['postgres','anon','authenticated','service_role','authenticator','supabase_admin'].includes(expectedRole) ||
      typeof pool?.connect!=='function' || typeof verifyOwner!=='function') {
    throw new TypeError('Private closure transport requires a commissioned dedicated role and trusted owner verifier');
  }

  async function transaction({readOnly},run) {
    const connection=await pool.connect();
    let started=false, cleanupError;
    try {
      await connection.query(readOnly ? 'BEGIN READ ONLY' : 'BEGIN');
      started=true;
      await connection.query("SET LOCAL statement_timeout='5s'; SET LOCAL lock_timeout='2s'");
      if ((await connection.query(PRIVATE_CONNECTION_CHECK,[expectedRole])).rows[0]?.dedicated!==true) {
        throw new Error('Dedicated closure role checks did not pass');
      }
      if (durablePreparations===true && (await connection.query(STAGING_BOUNDARY)).rows[0]?.private_staging!==true) {
        throw new Error('Private closure preparation storage unavailable');
      }
      const result=await run({query(sql,params){
        const guardOnly=sql===GUARD && params===undefined;
        const readEvent=sql===STATUS && params?.length===1 && typeof params[0]==='string';
        const insertPrivate=!readOnly && sql===INSERT && params?.length===2 && params.every(v=>typeof v==='string');
        const privateStage=durablePreparations===true && !readOnly &&
          ((sql===STAGE && params?.length===4) || ((sql===CLAIM || sql===READ_RECEIPT) && params?.length===3) ||
            (sql===FINISH && params?.length===5));
        if (!guardOnly && !readEvent && !insertPrivate && !privateStage) throw new Error('Unsupported private closure operation');
        return connection.query(sql,params);
      }});
      await connection.query('COMMIT');
      started=false;
      return result;
    } catch (error) {
      if (started) {
        try { await connection.query('ROLLBACK'); } catch (failed) { cleanupError=failed; }
      }
      throw error;
    } finally {
      connection.release(cleanupError);
    }
  }

  const dispatch=durablePreparations===true ? createDurableClosureDispatch({verifyOwner,transaction}) :
    createPrivateClosureImportHandler({verifyOwner,transaction,clock});
  // Default mode has short-lived process-local preparation; durable mode must only
  // be commissioned with the dedicated private atomic store and retention policy.
  return async(context,operation,input)=>{
    try { return await dispatch(context,operation,input); }
    catch { return {status:'blocked'}; }
  };
}
