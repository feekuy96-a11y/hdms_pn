-- Review-only: run after the existing notice schema and A2 single-action SQL.
BEGIN;
ALTER TABLE public.doh_public_road_closure_notices
  ADD COLUMN IF NOT EXISTS start_photo_url text,
  ADD COLUMN IF NOT EXISTS end_photo_url text;
ALTER TABLE public.doh_public_road_closure_notices
  ADD CONSTRAINT doh_closure_start_photo_provider CHECK (start_photo_url IS NULL OR start_photo_url ~ '^https://lh3\.googleusercontent\.com/d/[a-zA-Z0-9_-]{10,200}$'),
  ADD CONSTRAINT doh_closure_end_photo_provider CHECK (end_photo_url IS NULL OR end_photo_url ~ '^https://lh3\.googleusercontent\.com/d/[a-zA-Z0-9_-]{10,200}$');
GRANT SELECT(start_photo_url,end_photo_url) ON public.doh_public_road_closure_notices TO anon,authenticated;

CREATE TABLE hdms_a2_private.closure_media_pending (
  event_id text PRIMARY KEY REFERENCES public.doh_flood_events(id) ON DELETE RESTRICT,
  draft jsonb NOT NULL,
  public_fields jsonb NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE TABLE hdms_a2_private.closure_media_slot (
  event_id text NOT NULL REFERENCES hdms_a2_private.closure_media_pending(event_id) ON DELETE RESTRICT,
  side text NOT NULL CHECK (side IN ('A','B')),
  -- Trusted Edge records only server-created outbox references; never passthrough a browser URL.
  job_id uuid UNIQUE NOT NULL,
  staged_path text UNIQUE NOT NULL CHECK (staged_path ~ '^[a-f0-9-]{36}\.jpg$'),
  drive_url text CHECK (drive_url IS NULL OR drive_url ~ '^https://lh3\.googleusercontent\.com/d/[a-zA-Z0-9_-]{10,200}$'),
  PRIMARY KEY(event_id,side)
);
ALTER TABLE hdms_a2_private.closure_media_pending ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdms_a2_private.closure_media_slot ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hdms_a2_private.closure_media_pending,hdms_a2_private.closure_media_slot FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.doh_lookup_closure_a2_photo(
  p_event_id text,p_side text,p_job_id uuid,p_path text
) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=''
AS $lookup$
  SELECT EXISTS (SELECT 1 FROM hdms_a2_private.closure_media_slot s
    JOIN hdms_a2_private.closure_media_pending p USING(event_id)
    WHERE s.event_id=p_event_id AND s.side=p_side AND s.job_id=p_job_id AND s.staged_path=p_path
      AND p.expires_at>pg_catalog.clock_timestamp());
$lookup$;
REVOKE ALL ON FUNCTION public.doh_lookup_closure_a2_photo(text,text,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.doh_lookup_closure_a2_photo(text,text,uuid,text) TO service_role;

-- Called by the existing shared worker only after the same manifest produced a finalized Drive URL.
-- Both the worker lookup and completion must use exact persisted event/side/job/path ownership.
CREATE FUNCTION public.doh_complete_closure_a2_photo(
  p_event_id text,p_side text,p_job_id uuid,p_path text,p_drive_url text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $fn$
DECLARE
  v_pending hdms_a2_private.closure_media_pending%ROWTYPE;
  v_slot hdms_a2_private.closure_media_slot%ROWTYPE;
  v_publication jsonb;
  v_a text;
  v_b text;
BEGIN
  IF p_drive_url IS NULL OR p_drive_url !~ '^https://lh3\.googleusercontent\.com/d/[a-zA-Z0-9_-]{10,200}$' THEN
    RETURN pg_catalog.jsonb_build_object('status','blocked');
  END IF;
  SELECT * INTO v_pending FROM hdms_a2_private.closure_media_pending p
    WHERE p.event_id=p_event_id FOR UPDATE;
  IF NOT FOUND THEN RETURN pg_catalog.jsonb_build_object('status','blocked'); END IF;
  SELECT * INTO v_slot FROM hdms_a2_private.closure_media_slot s
    WHERE s.event_id=p_event_id AND s.side=p_side AND s.job_id=p_job_id AND s.staged_path=p_path;
  IF NOT FOUND OR (v_slot.drive_url IS NOT NULL AND v_slot.drive_url IS DISTINCT FROM p_drive_url) THEN
    RETURN pg_catalog.jsonb_build_object('status','blocked');
  END IF;
  -- Never publish an expired pending save; never revive a previously revoked notice.
  IF v_pending.expires_at<=pg_catalog.clock_timestamp() THEN
    RETURN pg_catalog.jsonb_build_object('status','inactive');
  END IF;
  IF v_slot.drive_url IS NULL THEN
    UPDATE hdms_a2_private.closure_media_slot SET drive_url=p_drive_url
      WHERE event_id=p_event_id AND side=p_side;
  END IF;
  IF EXISTS (SELECT 1 FROM hdms_a2_private.closure_media_slot s WHERE s.event_id=p_event_id AND s.drive_url IS NULL) THEN
    RETURN pg_catalog.jsonb_build_object('status','pending');
  END IF;
  SELECT max(s.drive_url) FILTER (WHERE s.side='A'), max(s.drive_url) FILTER (WHERE s.side='B')
    INTO v_a,v_b FROM hdms_a2_private.closure_media_slot s WHERE s.event_id=p_event_id;
  v_publication:=public.doh_publish_closure_a2(p_event_id,v_pending.draft,v_pending.public_fields,v_pending.expires_at);
  IF v_publication->>'status' <> 'published' THEN RETURN v_publication; END IF;
  IF v_publication->>'replayed'='true' THEN
    -- An unrelated notice previously published without the same photos is never modified.
    IF NOT EXISTS (SELECT 1 FROM public.doh_public_road_closure_notices n
      WHERE n.id=(v_publication->>'noticeId')::uuid
        AND n.start_photo_url IS NOT DISTINCT FROM v_a AND n.end_photo_url IS NOT DISTINCT FROM v_b) THEN
      RETURN pg_catalog.jsonb_build_object('status','exists');
    END IF;
  ELSE
    UPDATE public.doh_public_road_closure_notices
      SET start_photo_url=v_a,end_photo_url=v_b WHERE id=(v_publication->>'noticeId')::uuid;
  END IF;
  RETURN v_publication;
END;
$fn$;
REVOKE ALL ON FUNCTION public.doh_complete_closure_a2_photo(text,text,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.doh_complete_closure_a2_photo(text,text,uuid,text,text) TO service_role;
COMMIT;
