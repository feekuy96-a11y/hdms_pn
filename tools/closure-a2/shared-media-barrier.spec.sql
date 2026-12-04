\set ON_ERROR_STOP on
\i tools/closure-a2/shared-media-barrier.reference.sql
INSERT INTO public.doh_flood_events(id) VALUES ('event-photos');
INSERT INTO public.doh_event_segments VALUES ('event-photos','test-flood');
INSERT INTO hdms_a2_private.closure_media_pending
  VALUES ('event-photos',fixture_draft('event-photos'),fixture_public('photo-test'),fixture_expire());
INSERT INTO hdms_a2_private.closure_media_slot(event_id,side,job_id,staged_path) VALUES
  ('event-photos','A','10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000011.jpg'),
  ('event-photos','B','10000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000012.jpg');
SET ROLE service_role;
DO $$
BEGIN
  ASSERT public.doh_lookup_closure_a2_photo('event-photos','A','10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000011.jpg');
  ASSERT NOT public.doh_lookup_closure_a2_photo('event-photos','B','10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000011.jpg');
  ASSERT public.doh_complete_closure_a2_photo('event-photos','B','10000000-0000-0000-0000-000000000001',
    '10000000-0000-0000-0000-000000000011.jpg','https://lh3.googleusercontent.com/d/fixture_image_a')->>'status'='blocked';
  ASSERT public.doh_complete_closure_a2_photo('event-photos','A','10000000-0000-0000-0000-000000000001',
    '10000000-0000-0000-0000-000000000011.jpg','https://bad.invalid/file.jpg')->>'status'='blocked';
  ASSERT public.doh_complete_closure_a2_photo('event-photos','A','10000000-0000-0000-0000-000000000001',
    '10000000-0000-0000-0000-000000000011.jpg','https://lh3.googleusercontent.com/d/fixture_image_a')->>'status'='pending';
END $$;
RESET ROLE;
SET ROLE anon;
DO $$ BEGIN
  ASSERT NOT EXISTS (SELECT id FROM public.doh_public_road_closure_notices WHERE start_label='photo-test');
  ASSERT NOT has_function_privilege(current_user,'public.doh_complete_closure_a2_photo(text,text,uuid,text,text)','EXECUTE');
END $$;
RESET ROLE;
SET ROLE service_role;
DO $$
DECLARE a jsonb; b jsonb;
BEGIN
  a:=public.doh_complete_closure_a2_photo('event-photos','B','10000000-0000-0000-0000-000000000002',
    '10000000-0000-0000-0000-000000000012.jpg','https://lh3.googleusercontent.com/d/fixture_image_b');
  b:=public.doh_complete_closure_a2_photo('event-photos','B','10000000-0000-0000-0000-000000000002',
    '10000000-0000-0000-0000-000000000012.jpg','https://lh3.googleusercontent.com/d/fixture_image_b');
  ASSERT a->>'status'='published' AND b->>'replayed'='true' AND a->>'noticeId'=b->>'noticeId';
END $$;
RESET ROLE;
SET ROLE anon;
DO $$ BEGIN
  ASSERT (SELECT count(id) FROM public.doh_public_road_closure_notices WHERE start_label='photo-test')=1;
  ASSERT EXISTS (SELECT id FROM public.doh_public_road_closure_notices WHERE start_label='photo-test'
    AND start_photo_url='https://lh3.googleusercontent.com/d/fixture_image_a'
    AND end_photo_url='https://lh3.googleusercontent.com/d/fixture_image_b');
END $$;
RESET ROLE;
