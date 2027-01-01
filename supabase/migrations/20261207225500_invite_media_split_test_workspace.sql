-- Candidate migration. Apply only after isolated end-to-end CI and approved rollout.
begin;
create table hdms_split_test.media_invite (
  id boolean primary key default true check (id),
  token_hash bytea not null check (octet_length(token_hash)=32),
  expires_at timestamptz not null
);
create table hdms_split_test.endpoint_media (
  direction text primary key references hdms_split_test.directions(direction),
  revision integer not null check (revision > 0),
  start_bytes bytea check (octet_length(start_bytes) between 16 and 65536),
  end_bytes bytea check (octet_length(end_bytes) between 16 and 65536)
);
alter table hdms_split_test.media_invite enable row level security;
alter table hdms_split_test.endpoint_media enable row level security;
revoke all on hdms_split_test.media_invite, hdms_split_test.endpoint_media
  from public, anon, authenticated, service_role;

-- One rotating invite for this isolated workspace. Only a trusted database
-- operator provisions its digest; no browser or public function issues it.
create function public.hdms_split_test_media_v2(
  p_hash text, p_op text, p_direction text default null, p_revision integer default null,
  p_value jsonb default null, p_slot text default null,
  p_start text default null, p_end text default null
) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
  receipt jsonb;
  image bytea;
  prior_start bytea;
  prior_end bytea;
begin
  if p_hash is null or p_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'media invitation denied' using errcode='PT403';
  end if;
  -- Lock the grant for this short operation so a concurrent rotation is ordered
  -- with a save. No expensive image decoding while holding the lock.
  perform 1 from hdms_split_test.media_invite
    where token_hash=decode(p_hash,'hex') and expires_at > clock_timestamp() for share;
  if not found then
    raise exception 'media invitation denied' using errcode='PT403';
  end if;
  if p_op='access' and p_direction is null and p_revision is null and p_value is null
     and p_slot is null and p_start is null and p_end is null then
    return '{"allowed":true}'::jsonb;
  end if;
  if p_direction is null or p_direction not in ('forward','reverse') or p_revision is null then
    raise exception 'invalid media request' using errcode='22023';
  end if;
  if p_op='read' and p_revision > 0 and p_slot in ('start','end')
     and p_value is null and p_start is null and p_end is null then
    select case p_slot when 'start' then m.start_bytes else m.end_bytes end into image
      from hdms_split_test.endpoint_media m join hdms_split_test.directions d using(direction,revision)
      where m.direction=p_direction and m.revision=p_revision;
    return jsonb_build_object('image',encode(image,'base64'));
  end if;
  if p_op is distinct from 'save' or p_slot is not null or p_value is null
     or p_revision not between 0 and 2147483646
     or coalesce(length(p_start),0)>87384 or coalesce(length(p_end),0)>87384 then
    raise exception 'invalid media request' using errcode='22023';
  end if;
  -- Preserve an unedited slot only when its associated pin is still identical.
  -- A concurrent v1 writer changes the revision; v1 below then rolls back this save.
  if p_start='keep' or p_end='keep' then
    select case when d.value->>'start'=p_value->>'start' then m.start_bytes end,
           case when d.value->>'end'=p_value->>'end' then m.end_bytes end
    into prior_start,prior_end
    from hdms_split_test.endpoint_media m join hdms_split_test.directions d using(direction,revision)
    where m.direction=p_direction and m.revision=p_revision;
  end if;
  -- Reuse the original compare-and-save and write window, in this transaction.
  receipt := public.hdms_split_test_workspace_v1('save',p_direction,p_revision,p_value);
  insert into hdms_split_test.endpoint_media
    values (p_direction,(receipt->>'revision')::integer,
      case when p_start='keep' then prior_start else decode(p_start,'base64') end,
      case when p_end='keep' then prior_end else decode(p_end,'base64') end)
  on conflict (direction) do update
    set revision=excluded.revision,start_bytes=excluded.start_bytes,end_bytes=excluded.end_bytes;
  return receipt;
end $fn$;
revoke all on function public.hdms_split_test_media_v2(text,text,text,integer,jsonb,text,text,text)
  from public, anon, authenticated, service_role;
grant execute on function public.hdms_split_test_media_v2(text,text,text,integer,jsonb,text,text,text)
  to service_role;
commit;
