\set ON_ERROR_STOP on
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE SQL AS $$ SELECT NULL::uuid $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE SQL AS $$ SELECT '{}'::jsonb $$;
CREATE TABLE public.doh_flood_events(id text PRIMARY KEY);
CREATE TABLE public.doh_flood_routes(id text PRIMARY KEY, route_no text NOT NULL, deleted_at timestamptz);
CREATE TABLE public.doh_event_segments(event_id text REFERENCES public.doh_flood_events, flood_id text REFERENCES public.doh_flood_routes);
INSERT INTO public.doh_flood_events VALUES ('event-good'),('event-rollback'),('event-existing'),('event-race');
INSERT INTO public.doh_flood_routes VALUES ('test-flood','42',NULL);
INSERT INTO public.doh_event_segments SELECT id,'test-flood' FROM public.doh_flood_events;
\i supabase/migrations/20261130150000_public_road_closure_notices.sql
\i supabase/migrations/20261204082500_road_closure_records.sql
\i tools/closure-a2/single-action-publication.reference.sql

CREATE FUNCTION fixture_draft(e text, n text DEFAULT 'private-note') RETURNS jsonb LANGUAGE SQL AS $$
  SELECT jsonb_build_object('eventId',e,'version',1,'roadMode','MAP_AB','direction','BOTH','route','42','section','A-B',
    'reason','private-reason','note',n,'a','{"position":[101.2,6.8],"km":"12+000","area":"private-a","landmark":"private-landmark-a","photo":"data:image/jpeg;base64,QUJD"}'::jsonb,
    'b','{"position":[101.201,6.801],"km":"13+000","area":"private-b","landmark":"private-landmark-b","photo":""}'::jsonb,'line','[[101.2,6.8],[101.201,6.801]]'::jsonb,'detourIds','["private-link"]'::jsonb);
$$;
CREATE FUNCTION fixture_public(a text DEFAULT 'จุดต้น') RETURNS jsonb LANGUAGE SQL IMMUTABLE AS $$
  SELECT jsonb_build_object('route_label','ทล.42','start_label',a,'end_label','จุดปลาย','notice','ปิดทาง');
$$;
CREATE FUNCTION fixture_expire() RETURNS timestamptz LANGUAGE SQL STABLE AS $$ SELECT '2090-01-01T01:02:03Z'::timestamptz $$;
INSERT INTO public.doh_public_road_closure_notices
  (route_label,start_label,end_label,direction,notice,line,published_at,expires_at)
  VALUES ('Existing','ต้น','ปลาย','BOTH','unchanged','[[101.1,6.7],[101.2,6.8]]',statement_timestamp(),fixture_expire());

SET ROLE service_role;
DO $$
DECLARE p jsonb; q jsonb;
BEGIN
  ASSERT public.doh_publish_closure_a2('event-good',fixture_draft('event-good')||'{"route":"999"}',fixture_public(),fixture_expire())->>'status'='invalid_route';
  p := public.doh_publish_closure_a2('event-good',fixture_draft('event-good'),fixture_public(),fixture_expire());
  ASSERT p->>'status'='published' AND p->>'replayed'='false';
  q := public.doh_publish_closure_a2('event-good',fixture_draft('event-good')||'{"savedAt":"retry"}',fixture_public(),fixture_expire());
  ASSERT q->>'noticeId'=p->>'noticeId' AND q->>'replayed'='true';
  ASSERT public.doh_publish_closure_a2('event-good',fixture_draft('event-good','changed'),fixture_public(),fixture_expire())->>'status'='exists';
  ASSERT public.doh_publish_closure_a2('event-good',fixture_draft('event-good'),fixture_public('changed'),fixture_expire())->>'status'='exists';
  BEGIN
    PERFORM public.doh_publish_closure_a2('event-rollback',fixture_draft('event-rollback'),fixture_public(repeat('X',181)),fixture_expire());
    RAISE EXCEPTION 'expected constraint failure';
  EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
RESET ROLE;
INSERT INTO public.doh_road_closure_records(event_id,payload) VALUES ('event-existing',fixture_draft('event-existing','existing'));
SET ROLE service_role;
DO $$ BEGIN
  ASSERT public.doh_publish_closure_a2('event-existing',fixture_draft('event-existing','replace'),fixture_public(),fixture_expire())->>'status'='exists';
END $$;
RESET ROLE;
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.doh_road_closure_records WHERE event_id='event-rollback')=0;
  ASSERT (SELECT count(*) FROM hdms_a2_private.closure_publications WHERE event_id='event-rollback')=0;
  ASSERT (SELECT count(*) FROM public.doh_public_road_closure_notices)=2;
  ASSERT (SELECT notice FROM public.doh_public_road_closure_notices WHERE route_label='Existing')='unchanged';
  ASSERT (SELECT payload->>'note' FROM public.doh_road_closure_records WHERE event_id='event-existing')='existing';
END $$;
SET ROLE anon;
DO $$
DECLARE j jsonb;
BEGIN
  SELECT to_jsonb(x) INTO j FROM (
    SELECT id,route_label,start_label,end_label,direction,notice,line,published_at,expires_at
    FROM public.doh_public_road_closure_notices WHERE route_label='ทล.42'
  ) x;
  ASSERT j->>'notice' = 'ปิดทาง' AND NOT (j::text ~ 'private|event-good');
  ASSERT NOT has_function_privilege(current_user,'public.doh_publish_closure_a2(text,jsonb,jsonb,timestamptz)','EXECUTE');
  ASSERT NOT has_schema_privilege(current_user,'hdms_a2_private','USAGE');
END $$;
RESET ROLE;
SET ROLE authenticated;
DO $$ BEGIN
  ASSERT NOT has_function_privilege(current_user,'public.doh_publish_closure_a2(text,jsonb,jsonb,timestamptz)','EXECUTE');
  ASSERT NOT has_table_privilege(current_user,'public.doh_public_road_closure_notices','INSERT');
END $$;
RESET ROLE;
UPDATE public.doh_public_road_closure_notices SET revoked_at=statement_timestamp() WHERE route_label='ทล.42';
SET ROLE service_role;
DO $$ BEGIN
  ASSERT public.doh_publish_closure_a2('event-good',fixture_draft('event-good'),fixture_public(),fixture_expire())->>'status'='inactive';
END $$;
RESET ROLE;
SET ROLE anon;
DO $$ BEGIN
  ASSERT NOT EXISTS (SELECT id FROM public.doh_public_road_closure_notices WHERE route_label='ทล.42');
END $$;
RESET ROLE;
