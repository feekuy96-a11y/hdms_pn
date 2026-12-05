begin;
create table hdms_closure_test.photos (
  closure_id uuid not null references hdms_closure_test.rows(id) on delete cascade,
  side text not null check (side in ('a','b')),
  jpeg bytea not null check (
    octet_length(jpeg) between 16 and 65536
    and substring(jpeg from 1 for 3) = decode('ffd8ff','hex')
    and substring(jpeg from octet_length(jpeg)-1 for 2) = decode('ffd9','hex')
  ),
  primary key (closure_id,side)
);
alter table hdms_closure_test.photos enable row level security;
revoke all on hdms_closure_test.photos from public,anon,authenticated,service_role;

create function public.hdms_closure_test_media_v2(
  p_op text,p_id uuid,p_revision integer,p_payload jsonb,
  p_photo_a text,p_photo_b text,p_side text
)
returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
  v_ids uuid[];
  v_id uuid := p_id;
  v_side text;
  v_photo text;
  v_rows jsonb;
begin
  if p_op is null or p_op not in ('list','map','photo','save','hide','restore')
    or (p_op <> 'save' and (p_photo_a is not null or p_photo_b is not null))
    or (p_op = 'photo' and (p_id is null or p_revision is null or p_revision < 1 or p_side is null or p_side not in ('a','b')))
    then raise exception 'invalid media command' using errcode='22023'; end if;

  if p_op = 'photo' then
    select to_jsonb(encode(p.jpeg,'base64')) into v_rows from hdms_closure_test.photos p
    join hdms_closure_test.rows r on r.id=p.closure_id
    where r.id=p_id and r.revision=p_revision and not r.hidden and p.side=p_side;
    return coalesce(v_rows,'null'::jsonb);
  end if;

  if p_op in ('save','hide','restore') then
    if p_op = 'save' and p_id is null then
      -- Same transaction lock as v1: identify the new row without a second writer racing.
      perform pg_advisory_xact_lock(40961205,2);
      select coalesce(array_agg(id),'{}'::uuid[]) into v_ids from hdms_closure_test.rows;
    end if;
    perform public.hdms_closure_test_access_v1(p_op,p_id,p_revision,p_payload);
    if p_op = 'save' then
      if v_id is null then
        select id into strict v_id from hdms_closure_test.rows where not (id = any (v_ids));
      end if;
      for v_side,v_photo in values ('a',p_photo_a),('b',p_photo_b) loop
        if v_photo is null then continue; end if;
        if v_photo = '' then
          delete from hdms_closure_test.photos where closure_id=v_id and side=v_side;
        else
          if octet_length(v_photo)>87384 or v_photo !~ '^[A-Za-z0-9+/]+={0,2}$'
            then raise exception 'invalid media bytes' using errcode='22023'; end if;
          insert into hdms_closure_test.photos as photos(closure_id,side,jpeg)
            values(v_id,v_side,decode(v_photo,'base64'))
            on conflict(closure_id,side) do update set jpeg=excluded.jpeg;
        end if;
      end loop;
    end if;
  end if;

  -- The list contains only slot booleans; bytes are fetched one side at a time.
  select coalesce(jsonb_agg(
    (case when p_op='map' then jsonb_build_object('id',r.id,'label',r.payload->>'label',
      'a',jsonb_build_object('position',r.payload->'a'->'position'),
      'b',jsonb_build_object('position',r.payload->'b'->'position'))
    else r.payload || jsonb_build_object('id',r.id,'hidden',r.hidden) end)
    || jsonb_build_object('revision',r.revision,'_photo_a',not r.hidden and a.closure_id is not null,
       '_photo_b',not r.hidden and b.closure_id is not null)
    order by r.created_at,r.id),'[]'::jsonb)
  into v_rows from hdms_closure_test.rows r
  left join hdms_closure_test.photos a on a.closure_id=r.id and a.side='a'
  left join hdms_closure_test.photos b on b.closure_id=r.id and b.side='b'
  where p_op<>'map' or not r.hidden;
  return v_rows;
end $fn$;
revoke all on function public.hdms_closure_test_media_v2(text,uuid,integer,jsonb,text,text,text) from public,anon,authenticated;
grant execute on function public.hdms_closure_test_media_v2(text,uuid,integer,jsonb,text,text,text) to service_role;
commit;
