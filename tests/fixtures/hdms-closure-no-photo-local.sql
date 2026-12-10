--  Disposable fixture only; loaded by hdms-owner-native-local after its loopback checks.
--  Publication core and no-photo wrapper match the installed function bodies.
CREATE SCHEMA hdms_a2_private;
REVOKE ALL ON SCHEMA hdms_a2_private FROM PUBLIC,anon,authenticated;
CREATE TABLE hdms_a2_private.closure_media_pending(event_id text PRIMARY KEY);
CREATE TABLE hdms_a2_private.closure_publications(event_id text PRIMARY KEY,notice_id uuid NOT NULL);
CREATE TABLE public.doh_event_segments(event_id text NOT NULL, flood_id text NOT NULL);
INSERT INTO public.doh_flood_routes(id,route_no,road_side,is_active) VALUES ('fixture-closure-link','0042','BOTH',false);
INSERT INTO public.doh_event_segments(event_id,flood_id) VALUES ('fixture-private-closure','fixture-closure-link');
CREATE OR REPLACE FUNCTION public.doh_publish_closure_a2(p_event_id text, p_draft jsonb, p_public jsonb, p_expires_at timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $owner_closure_fixture$
DECLARE
  v_prior jsonb;
  v_notice public.doh_public_road_closure_notices%ROWTYPE;
  v_now timestamptz;
BEGIN
  IF p_event_id IS NULL OR char_length(p_event_id) NOT BETWEEN 1 AND 128
    OR pg_catalog.jsonb_typeof(p_draft) IS DISTINCT FROM 'object'
    OR p_draft ->> 'eventId' IS DISTINCT FROM p_event_id
    OR p_draft ->> 'roadMode' IS DISTINCT FROM 'MAP_AB'
    OR p_draft ->> 'direction' IS DISTINCT FROM 'BOTH'
    OR pg_catalog.jsonb_typeof(p_public) IS DISTINCT FROM 'object'
    OR p_expires_at IS NULL OR NOT pg_catalog.isfinite(p_expires_at) THEN
    RAISE EXCEPTION 'Invalid publication input' USING ERRCODE = '22023';
  END IF;
  -- Serializes all publish requests for the same canonical event; the row lock also prevents its deletion.
  PERFORM 1 FROM public.doh_flood_events WHERE id = p_event_id FOR UPDATE;
  IF NOT FOUND THEN RETURN pg_catalog.jsonb_build_object('status','missing'); END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.doh_event_segments s JOIN public.doh_flood_routes f ON f.id=s.flood_id
    WHERE s.event_id=p_event_id AND f.deleted_at IS NULL
      AND pg_catalog.btrim(f.route_no) = pg_catalog.btrim(p_draft->>'route')
  ) THEN RETURN pg_catalog.jsonb_build_object('status','invalid_route'); END IF;
  IF NOT FOUND THEN RETURN pg_catalog.jsonb_build_object('status','missing'); END IF;
  v_now := pg_catalog.clock_timestamp();

  SELECT n.* INTO v_notice
    FROM hdms_a2_private.closure_publications m
    JOIN public.doh_public_road_closure_notices n ON n.id = m.notice_id
    WHERE m.event_id = p_event_id;
  SELECT payload INTO v_prior FROM public.doh_road_closure_records WHERE event_id = p_event_id;
  IF v_notice.id IS NOT NULL THEN
    IF v_notice.revoked_at IS NOT NULL OR v_notice.published_at IS NULL OR v_notice.expires_at <= v_now THEN
      RETURN pg_catalog.jsonb_build_object('status','inactive');
    END IF;
    IF v_prior - 'savedAt' IS DISTINCT FROM p_draft - 'savedAt'
       OR v_notice.route_label IS DISTINCT FROM p_public ->> 'route_label'
       OR v_notice.start_label IS DISTINCT FROM p_public ->> 'start_label'
       OR v_notice.end_label IS DISTINCT FROM p_public ->> 'end_label'
       OR v_notice.notice IS DISTINCT FROM p_public ->> 'notice'
       OR v_notice.direction IS DISTINCT FROM 'BOTH'
       OR v_notice.line IS DISTINCT FROM p_draft -> 'line'
       OR v_notice.expires_at IS DISTINCT FROM p_expires_at THEN
      RETURN pg_catalog.jsonb_build_object('status','exists');
    END IF;
    RETURN pg_catalog.jsonb_build_object('status','published','noticeId',v_notice.id,'replayed',true);
  END IF;
  IF p_expires_at <= v_now THEN
    RAISE EXCEPTION 'Closure must expire in the future' USING ERRCODE = '22023';
  END IF;

  -- Never overwrite an existing private record. An identical earlier draft can be published.
  IF v_prior IS NULL THEN
    INSERT INTO public.doh_road_closure_records(event_id,payload) VALUES (p_event_id,p_draft)
      ON CONFLICT(event_id) DO NOTHING;
    SELECT payload INTO v_prior FROM public.doh_road_closure_records WHERE event_id = p_event_id;
  END IF;
  IF v_prior - 'savedAt' IS DISTINCT FROM p_draft - 'savedAt' THEN
    RETURN pg_catalog.jsonb_build_object('status','exists');
  END IF;
  -- Intentionally project only the operator's explicit public fields and the reviewed line.
  -- Private note, photos, event id, reasons and detour links never go to the public row.
  INSERT INTO public.doh_public_road_closure_notices
    (route_label,start_label,end_label,direction,notice,line,published_at,expires_at)
    VALUES (p_public->>'route_label',p_public->>'start_label',p_public->>'end_label',
      'BOTH',p_public->>'notice',p_draft->'line',v_now,p_expires_at)
    RETURNING * INTO v_notice;
  INSERT INTO hdms_a2_private.closure_publications(event_id,notice_id) VALUES (p_event_id,v_notice.id);
  RETURN pg_catalog.jsonb_build_object('status','published','noticeId',v_notice.id,'replayed',false);
END;
$owner_closure_fixture$;

CREATE OR REPLACE FUNCTION public.doh_publish_closure_a2_without_selected_photos(p_event_id text, p_draft jsonb, p_public jsonb, p_expires_at timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $owner_closure_fixture$
BEGIN
  -- The same reservation lock orders this request with photo-backed saves.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('hdms-a2-media:'||p_event_id,0));
  IF EXISTS (SELECT 1 FROM hdms_a2_private.closure_media_pending p WHERE event_id=p_event_id) THEN
    RETURN pg_catalog.jsonb_build_object('status','exists');
  END IF;
  RETURN public.doh_publish_closure_a2(p_event_id,p_draft,p_public,p_expires_at);
END;
$owner_closure_fixture$;

REVOKE ALL ON FUNCTION public.doh_publish_closure_a2(text,jsonb,jsonb,timestamptz),
 public.doh_publish_closure_a2_without_selected_photos(text,jsonb,jsonb,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.doh_publish_closure_a2_without_selected_photos(text,jsonb,jsonb,timestamptz) TO service_role;
NOTIFY pgrst,'reload schema';
