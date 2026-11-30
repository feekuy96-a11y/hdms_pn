-- Disposable Supabase/PostgreSQL only, after applying the publication migration.
-- These synthetic announcements must never be inserted on production.
BEGIN;
DO $test$
BEGIN
  BEGIN
    INSERT INTO public.doh_public_road_closure_notices (route_label,start_label,end_label,direction,line,expires_at)
    VALUES ('invalid geometry','A','B','BOTH','[[6,101],[6,102]]',now()+interval '1 hour');
    RAISE EXCEPTION 'Invalid [lon,lat] geometry passed staging';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END;
$test$;
INSERT INTO public.doh_public_road_closure_notices
  (id,route_label,start_label,end_label,direction,notice,line,published_at,expires_at,revoked_at)
VALUES
  ('d2621381-7ded-4a3f-9de1-521b7370d001','synthetic active','A','B','BOTH','','[[101,6],[101.2,6.1]]',now()-interval '1 hour',now()+interval '1 hour',NULL),
  ('d2621381-7ded-4a3f-9de1-521b7370d002','synthetic draft','A','B','BOTH','','[[101,6],[101.2,6.1]]',NULL,now()+interval '1 hour',NULL),
  ('d2621381-7ded-4a3f-9de1-521b7370d003','synthetic future','A','B','BOTH','','[[101,6],[101.2,6.1]]',now()+interval '1 hour',now()+interval '2 hours',NULL),
  ('d2621381-7ded-4a3f-9de1-521b7370d004','synthetic expired','A','B','BOTH','','[[101,6],[101.2,6.1]]',now()-interval '2 hours',now()-interval '1 hour',NULL),
  ('d2621381-7ded-4a3f-9de1-521b7370d005','synthetic revoked','A','B','BOTH','','[[101,6],[101.2,6.1]]',now()-interval '1 hour',now()+interval '1 hour',now());
SET LOCAL ROLE anon;
DO $test$
BEGIN
  IF (SELECT array_agg(route_label ORDER BY route_label)
      FROM public.doh_public_road_closure_notices
      WHERE id::text LIKE 'd2621381-7ded-4a3f-9de1-521b7370d00%')
      IS DISTINCT FROM ARRAY['synthetic active']::text[] THEN
    RAISE EXCEPTION 'Only active published notices may be read by anon';
  END IF;
  BEGIN
    PERFORM revoked_at FROM public.doh_public_road_closure_notices;
    RAISE EXCEPTION 'Anonymous projection includes revocation metadata';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  IF has_table_privilege(current_user,'public.doh_public_road_closure_notices','DELETE,INSERT,UPDATE,TRUNCATE')
      OR has_any_column_privilege(current_user,'public.doh_public_road_closure_notices','INSERT,UPDATE') THEN
    RAISE EXCEPTION 'Anonymous publication writes must be prohibited';
  END IF;
END;
$test$;

RESET ROLE;
UPDATE public.doh_public_road_closure_notices
  SET published_at=statement_timestamp()
  WHERE id='d2621381-7ded-4a3f-9de1-521b7370d002' AND published_at IS NULL AND revoked_at IS NULL;
UPDATE public.doh_public_road_closure_notices
  SET revoked_at=statement_timestamp()
  WHERE id='d2621381-7ded-4a3f-9de1-521b7370d001' AND revoked_at IS NULL;
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
  IF (SELECT array_agg(route_label ORDER BY route_label)
      FROM public.doh_public_road_closure_notices
      WHERE id::text LIKE 'd2621381-7ded-4a3f-9de1-521b7370d00%')
      IS DISTINCT FROM ARRAY['synthetic draft']::text[] THEN
    RAISE EXCEPTION 'Explicit activation and revocation must take effect promptly';
  END IF;
  IF has_table_privilege(current_user,'public.doh_public_road_closure_notices','DELETE,INSERT,UPDATE,TRUNCATE')
      OR has_any_column_privilege(current_user,'public.doh_public_road_closure_notices','INSERT,UPDATE') THEN
    RAISE EXCEPTION 'A browser session must not get publication writes';
  END IF;
END;
$test$;
ROLLBACK;
