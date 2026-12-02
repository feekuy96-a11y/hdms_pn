-- Additive, staff-only data extension; does not change legacy routes/RPCs.
-- Rollback: disable the Edge handler; retain private records for re-enable/export.
create schema if not exists hdms_private;
revoke all on schema hdms_private from public, anon, authenticated, service_role;

create table if not exists hdms_private.split_detour_details (
  detour_id varchar(50) not null,
  parent_created_at timestamptz not null,
  revision integer not null check (revision > 0),
  details jsonb not null check (jsonb_typeof(details) = 'object'),
  primary key (detour_id, parent_created_at)
);
alter table hdms_private.split_detour_details enable row level security;
revoke all on hdms_private.split_detour_details from public, anon, authenticated, service_role;

-- A separate bucket: no anonymous/public bucket reads and no client writes.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('hdms-split-detour-private', 'hdms-split-detour-private', false, 2097152,
        array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;
do $$
begin
  if not exists (select 1 from storage.buckets where id = 'hdms-split-detour-private'
    and public = false and file_size_limit = 2097152
    and allowed_mime_types = array['image/jpeg','image/png','image/webp']) then
    raise exception 'Unexpected private split detour bucket configuration';
  end if;
end;
$$;

-- Explicit restrictive policy to protect this bucket from unrelated permissive policies.
drop policy if exists hdms_split_private_objects on storage.objects;
create policy hdms_split_private_objects on storage.objects as restrictive
for all to public using (bucket_id <> 'hdms-split-detour-private')
with check (bucket_id <> 'hdms-split-detour-private');

create or replace function public.doh_staff_split_detour_details(
  p_detour_id text, p_direction text default null,
  p_expected integer default null, p_details jsonb default null,
  p_generation timestamptz default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  parent public.doh_detour_routes%rowtype;
  current_details hdms_private.split_detour_details%rowtype;
  previous jsonb;
  active_details jsonb;
begin
  -- No FK/cascade/behavior changes to the old parent table. The generation key
  -- prevents resurrection of old private data when a hard-deleted ID is reused.
  select * into parent from public.doh_detour_routes
    where id = p_detour_id and deleted_at is null for share;
  if not found then return jsonb_build_object('error','not_found'); end if;
  if coalesce(parent.detour_meta->>'carriageway_type','') <> 'ASYMMETRIC_DETOUR'
     or coalesce(parent.direction_mode,'') not in ('TWO_WAY','FORWARD_ONLY','REVERSE_ONLY') then
    return jsonb_build_object('error','unsupported_parent');
  end if;
  if p_direction is not null then
    if p_direction not in ('ab','ba') or p_expected is null or p_expected < 0
       or jsonb_typeof(p_details) is distinct from 'object'
       or coalesce(p_details->>'roadSide','') not in ('left','right') then
      return jsonb_build_object('error','invalid');
    end if;
    if (p_direction = 'ab' and parent.direction_mode = 'REVERSE_ONLY')
       or (p_direction = 'ba' and parent.direction_mode = 'FORWARD_ONLY') then
      return jsonb_build_object('error','direction_not_allowed');
    end if;
    perform pg_advisory_xact_lock(hashtextextended('hdms:split:' || p_detour_id, 0));
  end if;
  select * into current_details from hdms_private.split_detour_details
    where detour_id = parent.id and parent_created_at = parent.created_at;
  if p_direction is not null then
    if parent.created_at is distinct from p_generation or coalesce(current_details.revision, 0) <> p_expected then
      return jsonb_build_object('error','conflict');
    end if;
    if parent.direction_mode = 'TWO_WAY' and
       current_details.details -> (case when p_direction = 'ab' then 'ba' else 'ab' end) ->> 'roadSide' = p_details->>'roadSide' then
      return jsonb_build_object('error','duplicate_road_side');
    end if;
    previous := current_details.details -> p_direction;
    insert into hdms_private.split_detour_details(detour_id,parent_created_at,revision,details)
      values (parent.id,parent.created_at,p_expected+1,
        jsonb_set(coalesce(current_details.details,'{}'::jsonb),array[p_direction],p_details))
    on conflict (detour_id,parent_created_at) do update
      set revision=excluded.revision, details=excluded.details
    returning * into current_details;
  end if;
  active_details := coalesce(current_details.details,'{}'::jsonb);
  if parent.direction_mode = 'REVERSE_ONLY' then active_details := active_details - 'ab'; end if;
  if parent.direction_mode = 'FORWARD_ONLY' then active_details := active_details - 'ba'; end if;
  return jsonb_build_object('revision',coalesce(current_details.revision,0),
    'details',active_details,'previous',previous,'generation',parent.created_at,'directionMode',parent.direction_mode);
end;
$$;
revoke all on function public.doh_staff_split_detour_details(text,text,integer,jsonb,timestamptz)
  from public, anon, authenticated;
grant execute on function public.doh_staff_split_detour_details(text,text,integer,jsonb,timestamptz)
  to service_role;
