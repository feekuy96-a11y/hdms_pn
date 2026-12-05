// Disposable #305 reference only. Production has no proven versions or coverage table.
// No runtime entry point may import this file.
export const READ_REFERENCE_WITNESS_SQL = `
with target as materialized (
  select d.id, d.fx_epoch, nullif(d.flood_id_ref,'') as legacy_id, cover.generation
  from public.doh_detour_routes d
  join focus_fixture.coverage cover on cover.detour_id=d.id
  where d.id=$1 and d.is_active and d.deleted_at is null and d.fx_epoch>0 and cover.generation>0
    and (($2='FORWARD' and d.direction_mode in ('TWO_WAY','FORWARD_ONLY'))
      or ($2='REVERSE' and d.direction_mode in ('TWO_WAY','REVERSE_ONLY')))
), links as materialized (
  select l.event_id,l.event_direction,l.fx_epoch
  from target t join public.doh_event_detour_links l on l.detour_id=t.id
  order by l.event_id,l.event_direction limit 33
), events as materialized (
  select distinct event_id from links
), segments as materialized (
  select e.event_id,s.flood_id,s.fx_epoch
  from events e cross join lateral (
    select s.flood_id,s.fx_epoch
    from public.doh_event_segments s where s.event_id=e.event_id
    order by s.flood_id limit 33
  ) s limit 257
), scopes as materialized (
  select 'detour_id'::text as kind,t.id::text as id from target t
  union all
  select 'event_id',e.event_id::text from events e
), stamps as materialized (
  select s.kind,s.id,m.epoch
  from scopes s left join focus_fixture.membership m on m.kind=s.kind and m.id=s.id
), recorded_segments as materialized (
  select s.event_id,s.flood_id,s.fx_epoch,f.fx_epoch as flood_epoch
  from segments s left join public.doh_flood_routes f on f.id=s.flood_id
), bounded_complete as materialized (
  select t.*, f.id as actual_legacy, f.fx_epoch as legacy_epoch
  from target t left join public.doh_flood_routes f on f.id=t.legacy_id
  where (select count(*) from links)<=32
    and (select count(*) from segments)<=256
    and not exists(select 1 from segments group by event_id having count(*)>32)
    and not exists(select 1 from stamps where epoch is null or epoch<=0)
    and not exists(select 1 from links where fx_epoch is null or fx_epoch<=0)
    and not exists(select 1 from recorded_segments where fx_epoch is null or fx_epoch<=0 or flood_epoch is null or flood_epoch<=0)
    and (t.legacy_id is null or (f.id is not null and f.fx_epoch>0))
)
select jsonb_build_array('hdms-focus-source-witness-reference:v1', t.id, $2::text, t.generation, t.fx_epoch,
  t.actual_legacy, t.legacy_epoch,
  (select coalesce(jsonb_agg(jsonb_build_array(kind,id,epoch) order by kind,id),'[]'::jsonb) from stamps),
  (select coalesce(jsonb_agg(jsonb_build_array(event_id,event_direction,fx_epoch) order by event_id,event_direction),'[]'::jsonb) from links),
  (select coalesce(jsonb_agg(jsonb_build_array(event_id,flood_id,fx_epoch,flood_epoch) order by event_id,flood_id),'[]'::jsonb) from recorded_segments)
)::text as witness
from bounded_complete t
where (public.doh_detour_has_active_event_link(t.id,true) or t.legacy_id is null
  or exists(select 1 from public.doh_flood_routes f where f.id=t.legacy_id and f.is_active and f.deleted_at is null))
`;

/** Client for the reference fixture only; receive the caller's already-open transaction. */
export async function readReferenceEligibilityWitness({tx,key}) {
  if (typeof key?.routeId !== "string" || !/^[\w-]{1,64}$/.test(key.routeId) ||
      (key.direction !== "FORWARD" && key.direction !== "REVERSE")) return null;
  const result=await tx.query(READ_REFERENCE_WITNESS_SQL,[key.routeId,key.direction]);
  const value=result.rows?.length===1 ? result.rows[0].witness : null;
  if (typeof value !== "string" || value.length<1 || value.length>65_536) return null;
  // Keep PG bigint epochs as canonical JSON text: no JS number conversion/rounding.
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte=>byte.toString(16).padStart(2,"0")).join("");
}
