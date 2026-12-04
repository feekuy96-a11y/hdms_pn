\set ON_ERROR_STOP on
CREATE TABLE public.doh_external_jobs (id uuid PRIMARY KEY,kind text NOT NULL,payload jsonb NOT NULL);
\i tools/closure-a2/shared-media-barrier.reference.sql
INSERT INTO public.doh_flood_events(id) VALUES ('event-photos');
INSERT INTO public.doh_event_segments VALUES ('event-photos','test-flood');
INSERT INTO hdms_a2_private.closure_media_pending(event_id,draft,public_fields,expires_at)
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

INSERT INTO public.doh_flood_events(id) VALUES ('event-reserve');
INSERT INTO public.doh_event_segments VALUES ('event-reserve','test-flood');
SET ROLE service_role;
DO $$
DECLARE first_call jsonb; second_call jsonb; current_slot jsonb; final_notice jsonb;
actor constant uuid := '10000000-0000-0000-0000-000000000042';
different constant uuid := '10000000-0000-0000-0000-000000000043';
intent jsonb:=jsonb_build_object('A',repeat('a',64),'B',repeat('b',64));
BEGIN
  first_call:=public.doh_reserve_closure_a2_photos(actor,'event-reserve',fixture_draft('event-reserve'),fixture_public('reserve'),fixture_expire(),intent);
  second_call:=public.doh_reserve_closure_a2_photos(actor,'event-reserve',fixture_draft('event-reserve')||'{"savedAt":"retry"}',fixture_public('reserve'),fixture_expire(),intent);
  ASSERT first_call->>'status'='pending' AND second_call=first_call AND jsonb_array_length(first_call->'slots')=2;
  ASSERT public.doh_publish_closure_a2_without_selected_photos('event-reserve',fixture_draft('event-reserve'),fixture_public('reserve'),fixture_expire())->>'status'='exists';
  ASSERT public.doh_reserve_closure_a2_photos(different,'event-reserve',fixture_draft('event-reserve'),fixture_public('reserve'),fixture_expire(),intent)->>'status'='exists';
  ASSERT public.doh_get_closure_a2_photo_progress(different,'event-reserve')->>'status'='missing';
  ASSERT public.doh_get_closure_a2_photo_progress(actor,'event-reserve')=jsonb_build_object('status','pending','ready',0);
  current_slot:=first_call #> '{slots,0}';
  ASSERT current_slot->>'side'='A';
  ASSERT NOT public.doh_queue_closure_a2_photo(different,'event-reserve','A',(current_slot->>'jobId')::uuid,current_slot->>'path','fixture-url');
  ASSERT NOT public.doh_queue_closure_a2_photo(actor,'event-reserve','B',(current_slot->>'jobId')::uuid,current_slot->>'path','fixture-url');
  ASSERT public.doh_queue_closure_a2_photo(actor,'event-reserve','A',(current_slot->>'jobId')::uuid,current_slot->>'path','fixture-url');
  ASSERT public.doh_queue_closure_a2_photo(actor,'event-reserve','A',(current_slot->>'jobId')::uuid,current_slot->>'path','fixture-url');
  ASSERT public.doh_complete_closure_a2_photo('event-reserve','A',(current_slot->>'jobId')::uuid,current_slot->>'path','https://lh3.googleusercontent.com/d/fixture_reserve_a')->>'status'='pending';
  ASSERT public.doh_get_closure_a2_photo_progress(actor,'event-reserve')=jsonb_build_object('status','pending','ready',1);
  current_slot:=first_call #> '{slots,1}';
  ASSERT current_slot->>'side'='B';
  final_notice:=public.doh_complete_closure_a2_photo('event-reserve','B',(current_slot->>'jobId')::uuid,current_slot->>'path','https://lh3.googleusercontent.com/d/fixture_reserve_b');
  ASSERT final_notice->>'status'='published', 'final notice: '||final_notice::text;
  ASSERT public.doh_get_closure_a2_photo_progress(actor,'event-reserve')=jsonb_build_object('status','published','noticeId',final_notice->>'noticeId'),
    'readback: '||public.doh_get_closure_a2_photo_progress(actor,'event-reserve')::text||', final notice: '||final_notice::text;
END $$;
RESET ROLE;
