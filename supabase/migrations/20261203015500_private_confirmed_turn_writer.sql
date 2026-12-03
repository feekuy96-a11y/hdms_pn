-- Staged only after the service-only aggregate RPC. No public projection,
-- table migration, new legacy route key, or public access.
-- Rollback: disable the private gateway action and revoke the dedicated RPC.
-- Keep the omission guard and stored data; reverting it could erase pins.
create or replace function hdms_private.merge_split_turn_context(p_old jsonb,p_next jsonb) returns jsonb
language plpgsql immutable set search_path = ''
as $$
declare
  cleaned jsonb := p_next - 'roadSide' - 'confirmedTurns' - 'turnContextRevision';
  ctx bigint := 1;
  state jsonb := p_old->'confirmedTurns';
  changed boolean := p_old is not null and
    (p_old->'line' is distinct from cleaned->'line' or p_old->>'guidance' is distinct from cleaned->>'guidance');
begin
  if p_old ? 'turnContextRevision' then ctx := (p_old->>'turnContextRevision')::bigint; end if;
  if changed then
    if ctx >= 9007199254740990 then raise exception 'Directional turn revision limit'; end if;
    ctx := ctx+1;
    if state->>'status'='CURRENT' then state:=jsonb_set(state,'{status}','"STALE"'::jsonb); end if;
  end if;
  cleaned := cleaned || jsonb_build_object('turnContextRevision',ctx);
  if state is not null then cleaned := cleaned || jsonb_build_object('confirmedTurns',state); end if;
  return cleaned;
end
$$;
revoke all on function hdms_private.merge_split_turn_context(jsonb,jsonb) from public,anon,authenticated,service_role;

-- Patch the one verified per-direction JSONB value expression. Refuse to install
-- if upstream changed; never replace an unrecognized deployed function body.
do $$
declare
  definition text := pg_get_functiondef('public.doh_staff_split_detour_draft(text,text,integer,uuid,text,jsonb,text,integer)'::regprocedure);
  before text := 'values (out_id,p_direction,chosen_side,p_payload - ''roadSide'')';
  after text := 'values (out_id,p_direction,chosen_side,hdms_private.merge_split_turn_context(previous,p_payload))';
begin
  if strpos(definition,after)>0 then return; end if;
  if (length(definition)-length(replace(definition,before,'')))<>length(before) then
    raise exception 'Unexpected split detour draft upsert; refusing to alter it';
  end if;
  execute replace(definition,before,after);
end
$$;

create or replace function public.doh_staff_split_confirmed_turn_write(
  p_id text,p_direction text,p_expected integer,p_turn_revision bigint,
  p_operation uuid,p_fingerprint text,p_state jsonb
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  parent hdms_private.split_detour_drafts%rowtype;
  saved hdms_private.split_detour_directions%rowtype;
  recorded hdms_private.split_detour_operations%rowtype;
begin
  if p_id is null or p_direction is null or p_direction not in ('ab','ba') or p_turn_revision is null or p_turn_revision<1
     or p_expected is null or p_operation is null or p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$'
     or jsonb_typeof(p_state) is distinct from 'object'
     or coalesce(p_state->>'status','') not in ('CURRENT','CLEARED') then
    return jsonb_build_object('error','invalid');
  end if;
  if p_state->>'status'='CURRENT' then
    if p_state#>>'{batch,routeId}' is distinct from p_id or
       p_state#>>'{batch,direction}' is distinct from (case when p_direction='ab' then 'FORWARD' else 'REVERSE' end) or
       p_state#>>'{batch,confirmation}' is distinct from 'VERIFIED' or
       coalesce(p_state#>>'{batch,contextFingerprint}','') !~ '^[a-f0-9]{64}$' or
       jsonb_typeof(p_state#>'{batch,turns}') is distinct from 'array' then
      return jsonb_build_object('error','invalid');
    end if;
    if jsonb_array_length(p_state#>'{batch,turns}') not between 1 and 60 then
      return jsonb_build_object('error','invalid');
    end if;
  elsif p_state <> '{"status":"CLEARED"}'::jsonb then
    return jsonb_build_object('error','invalid');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('hdms:split:draft:op:'||p_operation::text,0));
  select * into recorded from hdms_private.split_detour_operations where operation_id=p_operation;
  if found then
    if recorded.detour_id<>p_id or recorded.fingerprint<>p_fingerprint then return jsonb_build_object('error','operation_reused'); end if;
    return jsonb_build_object('snapshot',hdms_private.split_detour_snapshot(p_id),'applied',false);
  end if;
  select * into parent from hdms_private.split_detour_drafts where id=p_id for update;
  if not found then return jsonb_build_object('error','not_found'); end if;
  if parent.revision<>p_expected or parent.revision>=2147483647 then return jsonb_build_object('error','conflict'); end if;
  if (p_direction='ab' and parent.mode='REVERSE_ONLY') or (p_direction='ba' and parent.mode='FORWARD_ONLY') then
    return jsonb_build_object('error','direction_not_allowed');
  end if;
  select * into saved from hdms_private.split_detour_directions where detour_id=p_id and direction=p_direction;
  if not found then return jsonb_build_object('error','not_found'); end if;
  if coalesce((saved.details->>'turnContextRevision')::bigint,1)<>p_turn_revision then
    return jsonb_build_object('error','conflict');
  end if;
  update hdms_private.split_detour_directions
    set details=details||jsonb_build_object('confirmedTurns',p_state)
    where detour_id=p_id and direction=p_direction;
  update hdms_private.split_detour_drafts set revision=revision+1 where id=p_id;
  insert into hdms_private.split_detour_operations(operation_id,fingerprint,detour_id) values(p_operation,p_fingerprint,p_id);
  return jsonb_build_object('snapshot',hdms_private.split_detour_snapshot(p_id),'applied',true);
end
$$;
revoke all on function public.doh_staff_split_confirmed_turn_write(text,text,integer,bigint,uuid,text,jsonb)
  from public,anon,authenticated;
grant execute on function public.doh_staff_split_confirmed_turn_write(text,text,integer,bigint,uuid,text,jsonb)
  to service_role;
