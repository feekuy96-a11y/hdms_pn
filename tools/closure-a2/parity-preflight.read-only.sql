-- Run only via an authorized operator, before any A2 SQL/Edge release.
-- Returns schema/privilege booleans only. Never call an A2 write RPC in smoke.
BEGIN READ ONLY;

SELECT
  to_regclass('public.doh_flood_events') IS NOT NULL AS has_event_table,
  to_regclass('public.doh_flood_routes') IS NOT NULL AS has_flood_routes,
  to_regclass('public.doh_event_segments') IS NOT NULL AS has_event_memberships,
  to_regclass('public.doh_road_closure_records') IS NOT NULL AS has_private_closure_table,
  to_regclass('public.doh_public_road_closure_notices') IS NOT NULL AS has_public_notice_table,
  to_regclass('public.doh_external_jobs') IS NOT NULL AS has_existing_media_outbox,
  to_regprocedure('public.doh_promote_staged_media(text,text)') IS NOT NULL AS has_existing_media_promotion,
  to_regprocedure('public.doh_claim_external_jobs(integer)') IS NOT NULL AS has_existing_worker_claim;

SELECT expected.table_name, expected.column_names,
  ARRAY(SELECT name FROM unnest(expected.column_names) AS need(name)
    WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema='public'
      AND c.table_name=expected.table_name AND c.column_name=need.name)) AS missing_columns
FROM (VALUES
  ('doh_flood_routes', ARRAY['id','route_no','deleted_at']),
  ('doh_event_segments', ARRAY['event_id','flood_id']),
  ('doh_road_closure_records', ARRAY['event_id','payload','revision']),
  ('doh_public_road_closure_notices', ARRAY['id','route_label','start_label','end_label','direction','notice','line','published_at','expires_at','revoked_at']),
  ('doh_external_jobs', ARRAY['id','kind','payload','status','external_id'])
) expected(table_name, column_names);

SELECT s.name,
  to_regprocedure(s.name) IS NOT NULL AS installed,
  CASE WHEN to_regprocedure(s.name) IS NOT NULL THEN
    has_function_privilege('service_role',to_regprocedure(s.name),'EXECUTE') END AS service_only_expected_enabled,
  CASE WHEN to_regprocedure(s.name) IS NOT NULL THEN
    has_function_privilege('anon',to_regprocedure(s.name),'EXECUTE') OR
    has_function_privilege('authenticated',to_regprocedure(s.name),'EXECUTE') END AS browser_execute_must_be_false
FROM (VALUES
  ('public.doh_publish_closure_a2(text,jsonb,jsonb,timestamp with time zone)'),
  ('public.doh_reserve_closure_a2_photos(uuid,text,jsonb,jsonb,timestamp with time zone,jsonb)'),
  ('public.doh_queue_closure_a2_photo(uuid,text,text,uuid,text,text)'),
  ('public.doh_lookup_closure_a2_photo(text,text,uuid,text)'),
  ('public.doh_complete_closure_a2_photo(text,text,uuid,text,text)'),
  ('public.doh_get_closure_a2_photo_progress(uuid,text)'),
  ('public.doh_publish_closure_a2_without_selected_photos(text,jsonb,jsonb,timestamp with time zone)')
) AS s(name);
ROLLBACK;
