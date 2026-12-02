-- Deploy after 20261202142500. No public mutation grant or legacy route changes.
-- Rollback: disable the gateway; revoke EXECUTE from service_role, retaining private drafts.
create or replace function hdms_private.split_detour_header(d hdms_private.split_detour_drafts) returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object('detourId',d.id,'revision',d.revision,
    'shared',jsonb_strip_nulls(jsonb_build_object('name',d.name,'eventId',d.event_id,'mode',d.mode,'status',d.status)))
$$;
create or replace function hdms_private.split_detour_snapshot(p_id text) returns jsonb
language sql stable set search_path = ''
as $$
  select hdms_private.split_detour_header(d) || jsonb_build_object('details',coalesce((
    select jsonb_object_agg(s.direction,s.details || jsonb_build_object('roadSide',s.road_side))
    from hdms_private.split_detour_directions s where s.detour_id = d.id
  ),'{}'::jsonb))
  from hdms_private.split_detour_drafts d where d.id = p_id
$$;
revoke all on function hdms_private.split_detour_header(hdms_private.split_detour_drafts),
  hdms_private.split_detour_snapshot(text) from public, anon, authenticated, service_role;

create or replace function public.doh_staff_split_detour_draft(
  p_action text, p_id text default null, p_expected integer default null,
  p_operation uuid default null, p_fingerprint text default null,
  p_payload jsonb default null, p_direction text default null, p_limit integer default 25
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  existing hdms_private.split_detour_drafts%rowtype;
  recorded hdms_private.split_detour_operations%rowtype;
  out_id text;
  linked_event text;
  chosen_side text;
  previous jsonb;
  snapshot jsonb;
begin
  if p_action = 'readDraft' then
    snapshot := hdms_private.split_detour_snapshot(p_id);
    return coalesce(snapshot,jsonb_build_object('error','not_found'));
  end if;
  if p_action = 'listDrafts' then
    if p_limit is null or p_limit not between 1 and 50 then return jsonb_build_object('error','invalid'); end if;
    return (
      with candidates as (
        select d.id,hdms_private.split_detour_header(d) as header
        from hdms_private.split_detour_drafts d where p_id is null or d.id > p_id order by d.id limit p_limit + 1
      ), page as (select * from candidates order by id limit p_limit)
      select jsonb_strip_nulls(jsonb_build_object('items',coalesce(jsonb_agg(page.header order by page.id),'[]'::jsonb),
        'cursor',case when (select count(*) from candidates) > p_limit then max(page.id) end)) from page
    );
  end if;
  if p_action is null or p_action not in ('probe','createDraft','updateDraftShared','saveDraftDirection')
     or p_operation is null or p_fingerprint is null or p_fingerprint !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('error','invalid');
  end if;

  -- Serializes even concurrent retries of the same operation.
  perform pg_advisory_xact_lock(hashtextextended('hdms:split:draft:op:' || p_operation::text,0));
  select * into recorded from hdms_private.split_detour_operations where operation_id = p_operation;
  if found then
    if recorded.fingerprint <> p_fingerprint or (p_id is not null and recorded.detour_id <> p_id) then
      return jsonb_build_object('error','operation_reused');
    end if;
    return jsonb_build_object('snapshot',hdms_private.split_detour_snapshot(recorded.detour_id),'applied',false);
  end if;
  if p_action = 'probe' then return jsonb_build_object('pending',true); end if;
  if jsonb_typeof(p_payload) is distinct from 'object' then return jsonb_build_object('error','invalid'); end if;

  if p_action in ('createDraft','updateDraftShared') then
    linked_event := p_payload->>'eventId';
    if jsonb_typeof(p_payload->'name') is distinct from 'string'
       or char_length(btrim(p_payload->>'name')) not between 1 and 160
       or coalesce(p_payload->>'mode','') not in ('TWO_WAY','FORWARD_ONLY','REVERSE_ONLY')
       or (p_payload ? 'eventId' and (jsonb_typeof(p_payload->'eventId') <> 'string'
          or char_length(btrim(linked_event)) not between 1 and 128)) then
      return jsonb_build_object('error','invalid');
    end if;
    if linked_event is not null then
      perform 1 from public.doh_flood_events f where f.id = linked_event for key share;
      if not found then return jsonb_build_object('error','event_not_found'); end if;
    end if;
  end if;

  if p_action = 'createDraft' then
    insert into hdms_private.split_detour_drafts(name,event_id,mode)
      values (btrim(p_payload->>'name'),linked_event,p_payload->>'mode') returning id into out_id;
  else
    select * into existing from hdms_private.split_detour_drafts d where d.id = p_id for update;
    if not found then return jsonb_build_object('error','not_found'); end if;
    if p_expected is null or existing.revision <> p_expected or existing.revision >= 2147483647 then
      return jsonb_build_object('error','conflict');
    end if;
    out_id := existing.id;
    if p_action = 'updateDraftShared' then
      if exists (select 1 from hdms_private.split_detour_directions where detour_id = out_id
        and ((p_payload->>'mode' = 'FORWARD_ONLY' and direction = 'ba') or
             (p_payload->>'mode' = 'REVERSE_ONLY' and direction = 'ab'))) then
        return jsonb_build_object('error','direction_exists');
      end if;
      update hdms_private.split_detour_drafts set name = btrim(p_payload->>'name'),
        event_id = linked_event,mode = p_payload->>'mode',revision = revision + 1 where id = out_id;
    else
      chosen_side := p_payload->>'roadSide';
      if p_direction is null or p_direction not in ('ab','ba') or coalesce(chosen_side,'') not in ('left','right')
         or jsonb_typeof(p_payload->'start') is distinct from 'object'
         or jsonb_typeof(p_payload->'end') is distinct from 'object'
         or jsonb_typeof(p_payload->'line') is distinct from 'array' then
        return jsonb_build_object('error','invalid');
      end if;
      if (p_direction = 'ab' and existing.mode = 'REVERSE_ONLY') or
         (p_direction = 'ba' and existing.mode = 'FORWARD_ONLY') then
        return jsonb_build_object('error','direction_not_allowed');
      end if;
      if exists (select 1 from hdms_private.split_detour_directions s
        where s.detour_id = out_id and s.direction <> p_direction and s.road_side = chosen_side) then
        return jsonb_build_object('error','duplicate_road_side');
      end if;
      if exists (
        select 1 from (values ('start'),('end')) slot(name)
        where p_payload->slot.name ? 'photoPath' and (
          jsonb_typeof(p_payload->slot.name->'photoPath') <> 'string'
          or p_payload->slot.name->>'photoPath' !~ ('^' || out_id ||
            '/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/' || p_direction || '/' || slot.name || '$')
        )
      ) then return jsonb_build_object('error','invalid'); end if;
      select s.details into previous from hdms_private.split_detour_directions s
        where s.detour_id = out_id and s.direction = p_direction;
      insert into hdms_private.split_detour_directions(detour_id,direction,road_side,details)
        values (out_id,p_direction,chosen_side,p_payload - 'roadSide')
        on conflict (detour_id,direction) do update set road_side=excluded.road_side,details=excluded.details;
      update hdms_private.split_detour_drafts set revision = revision + 1 where id = out_id;
    end if;
  end if;
  insert into hdms_private.split_detour_operations(operation_id,fingerprint,detour_id)
    values (p_operation,p_fingerprint,out_id);
  return jsonb_build_object('snapshot',hdms_private.split_detour_snapshot(out_id),'applied',true,'previous',previous);
end
$$;
revoke all on function public.doh_staff_split_detour_draft(text,text,integer,uuid,text,jsonb,text,integer)
  from public, anon, authenticated;
grant execute on function public.doh_staff_split_detour_draft(text,text,integer,uuid,text,jsonb,text,integer)
  to service_role;
