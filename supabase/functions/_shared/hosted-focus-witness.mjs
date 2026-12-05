// Hosted reader; this must execute in the same transaction as route and receipt reads.
export const READ_HOSTED_WITNESS_SQL = `with target as materialized (
  select d.id, nullif(d.flood_id_ref,'') as legacy_id, cover.generation
  from public.doh_detour_routes d
  cross join hdms_focus_direct.coverage cover
  where d.id=$1 and d.is_active and d.deleted_at is null
    and (select count(*) from pg_catalog.pg_trigger where tgrelid in (
      'public.doh_detour_routes'::regclass,'public.doh_event_detour_links'::regclass,
      'public.doh_event_segments'::regclass,'public.doh_flood_routes'::regclass)
      and tgname in ('hdms_focus_graph_row','hdms_focus_graph_truncate') and tgenabled='A'
      and tgfoid='hdms_focus_direct.bump_graph_epoch()'::regprocedure)=8
    and (($2='FORWARD' and d.direction_mode in ('TWO_WAY','FORWARD_ONLY'))
      or ($2='REVERSE' and d.direction_mode in ('TWO_WAY','REVERSE_ONLY')))
), links as materialized (
  select l.event_id,l.event_direction
  from target t join public.doh_event_detour_links l on l.detour_id=t.id
  order by l.event_id,l.event_direction limit 33
), events as materialized (
  select distinct event_id from links
), segments as materialized (
  select e.event_id,s.flood_id
  from events e cross join lateral (
    select s.flood_id
    from public.doh_event_segments s where s.event_id=e.event_id
    order by s.flood_id limit 33
  ) s limit 257
), scopes as materialized (
  select 'route'::text as kind,t.id::text as id from target t
 union select 'links',t.id::text from target t
 union select 'segments',e.event_id::text from events e
 union select 'flood',s.flood_id::text from segments s
 union select 'flood',t.legacy_id::text from target t where t.legacy_id is not null
 union select 'truncate',v.kind from (values ('route'),('links'),('segments'),('flood')) v(kind)
), stamps as materialized (
 select s.kind,s.id,coalesce(e.epoch,0) as epoch
 from scopes s left join hdms_focus_direct.graph_epoch e using(kind,id)
), bounded_complete as materialized (
  select t.*
  from target t left join public.doh_flood_routes f on f.id=t.legacy_id
  where (select count(*) from links)<=32
    and (select count(*) from segments)<=256
    and not exists(select 1 from segments group by event_id having count(*)>32)
    and not exists(select 1 from segments s where not exists(select 1 from public.doh_flood_routes f where f.id=s.flood_id))
    and (t.legacy_id is null or f.id is not null)
)
select jsonb_build_array('hdms-focus-direct-hosted:v1', t.id, $2::text, t.generation,
  (select coalesce(jsonb_agg(jsonb_build_array(kind,id,epoch) order by kind,id),'[]'::jsonb) from stamps),
  (select coalesce(jsonb_agg(jsonb_build_array(event_id,event_direction) order by event_id,event_direction),'[]'::jsonb) from links),
  (select coalesce(jsonb_agg(jsonb_build_array(event_id,flood_id) order by event_id,flood_id),'[]'::jsonb) from segments)
)::text as witness
from bounded_complete t
where (public.doh_detour_has_active_event_link(t.id,true) or t.legacy_id is null
  or exists(select 1 from public.doh_flood_routes f where f.id=t.legacy_id and f.is_active and f.deleted_at is null))
`;

export async function readHostedEligibilityWitness({tx,key}) {
  if (typeof key?.routeId !== "string" || !/^[\w-]{1,64}$/.test(key.routeId) ||
      (key.direction !== "FORWARD" && key.direction !== "REVERSE")) return null;
  const result=await tx.query(READ_HOSTED_WITNESS_SQL,[key.routeId,key.direction]);
  const value=result.rows?.length===1 ? result.rows[0].witness : null;
  if (typeof value !== "string" || value.length<1 || value.length>65_536) return null;
  // Keep PG bigint epochs as canonical JSON text: no JS number conversion/rounding.
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte=>byte.toString(16).padStart(2,"0")).join("");
}
