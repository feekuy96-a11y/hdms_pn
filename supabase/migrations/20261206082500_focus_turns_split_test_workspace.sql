-- Synthetic test workspace only; no operational relation or privilege changes.
begin;
create or replace function public.hdms_split_test_workspace_v1(p_op text, p_direction text, p_expected integer, p_value jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  result jsonb;
  next_revision integer;
  window_start timestamptz := pg_catalog.date_trunc('minute', pg_catalog.transaction_timestamp());
  total integer;
begin
  if p_op in ('edit','display') and p_direction is null and p_expected is null and p_value is null then
    select coalesce(jsonb_object_agg(direction,
      case when p_op='edit' then jsonb_build_object('value',value,'revision',revision)
      else jsonb_build_object('start',value->'start','end',value->'end','path',value->'path',
        'turns',coalesce(value->'turns','[]'::jsonb)) end
    ), '{}'::jsonb) into result from hdms_split_test.directions;
    return result;
  end if;
  if p_op is distinct from 'save' or p_direction is null or p_direction not in ('forward','reverse')
    or p_expected is null or p_expected not between 0 and 2147483646
    or p_value is null or jsonb_typeof(p_value) <> 'object' or octet_length(p_value::text) > 24576 then
    raise exception 'invalid test command' using errcode='22023';
  end if;
  if p_expected=0 then
    insert into hdms_split_test.directions values(p_direction,1,p_value)
      on conflict(direction) do nothing returning revision into next_revision;
  else
    -- Old clients may omit turns. Preserve them only when geometry still matches.
    update hdms_split_test.directions set value=case
      when not (p_value ? 'turns') and value ? 'turns'
        and value->'start'=p_value->'start' and value->'end'=p_value->'end' and value->'path'=p_value->'path'
      then p_value || jsonb_build_object('turns',value->'turns')
      else p_value end, revision=revision+1
      where direction=p_direction and revision=p_expected returning revision into next_revision;
  end if;
  if next_revision is null then raise exception 'stale test command' using errcode='PT409'; end if;
  insert into hdms_split_test.write_window as prior values(true,window_start,1)
    on conflict(id) do update set bucket=greatest(prior.bucket,excluded.bucket),
      writes=case when prior.bucket >= excluded.bucket then prior.writes+1 else 1 end
    returning writes into total;
  if total > 15 then raise exception 'test capacity' using errcode='PT429'; end if;
  return jsonb_build_object('direction',p_direction,'revision',next_revision);
end $$;
commit;
