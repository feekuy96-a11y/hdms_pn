-- Stage 3 candidate for the dedicated verified split gateway. Do not apply
-- until the exact stage-2 RPC exists and every split caller has cut over.
-- Run as one migration transaction. Existing operation receipts stay unlabeled.
ALTER TABLE hdms_private.split_detour_operations
  ADD COLUMN actor_hash text,
  ADD COLUMN operation_action text,
  ADD CONSTRAINT split_detour_operation_actor_pair CHECK (
    (actor_hash IS NULL AND operation_action IS NULL) OR (
      actor_hash IS NOT NULL AND operation_action IS NOT NULL
      AND actor_hash ~ '^[0-9a-f]{64}$'
      AND operation_action IN ('createDraft','updateDraftShared','saveDraftDirection')
    )
  );

CREATE FUNCTION public.doh_staff_actor_split_detour_draft(
  p_actor_hash text,
  p_action text, p_id text DEFAULT NULL, p_expected integer DEFAULT NULL,
  p_operation uuid DEFAULT NULL, p_fingerprint text DEFAULT NULL,
  p_payload jsonb DEFAULT NULL, p_direction text DEFAULT NULL, p_limit integer DEFAULT 25
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $actor$
DECLARE
  prior hdms_private.split_detour_operations%ROWTYPE;
  response jsonb;
  written integer;
BEGIN
  -- Gateway derives this scoped digest from the verified stable opaque actor,
  -- never from request JSON, display name, email, or arbitrary browser headers.
  IF p_actor_hash IS NULL OR length(p_actor_hash) <> 64 OR p_actor_hash !~ '^[0-9a-f]{64}$'
    OR p_action IS NULL OR p_action NOT IN ('listDrafts','readDraft','probe','createDraft','updateDraftShared','saveDraftDirection') THEN
    RETURN jsonb_build_object('error','invalid');
  END IF;

  IF p_action IN ('probe','createDraft','updateDraftShared','saveDraftDirection') THEN
    IF p_operation IS NULL THEN RETURN jsonb_build_object('error','invalid'); END IF;
    -- Same lock key as stage 2, acquired before checking/reusing the receipt.
    PERFORM pg_advisory_xact_lock(hashtextextended('hdms:split:draft:op:' || p_operation::text,0));
    SELECT * INTO prior FROM hdms_private.split_detour_operations WHERE operation_id=p_operation;
    IF FOUND AND (prior.actor_hash IS DISTINCT FROM p_actor_hash OR (p_action <> 'probe' AND prior.operation_action IS DISTINCT FROM p_action)) THEN
      RETURN jsonb_build_object('error','operation_reused');
    END IF;
  END IF;

  response := public.doh_staff_split_detour_draft(
    p_action,p_id,p_expected,p_operation,p_fingerprint,p_payload,p_direction,p_limit
  );

  IF p_action IN ('createDraft','updateDraftShared','saveDraftDirection') AND response->'applied' = 'true'::jsonb THEN
    UPDATE hdms_private.split_detour_operations
    SET actor_hash=p_actor_hash, operation_action=p_action
    WHERE operation_id=p_operation AND actor_hash IS NULL AND operation_action IS NULL;
    GET DIAGNOSTICS written = ROW_COUNT;
    -- Attribution and the actual draft write must commit together or neither.
    IF written <> 1 THEN RAISE EXCEPTION 'private operation attribution failed'; END IF;
  END IF;
  RETURN response;
END
$actor$;

REVOKE ALL ON FUNCTION public.doh_staff_actor_split_detour_draft(text,text,text,integer,uuid,text,jsonb,text,integer)
  FROM PUBLIC, anon, authenticated, service_role;
-- Service role stays server-side and receives no new table or schema rights.
GRANT EXECUTE ON FUNCTION public.doh_staff_actor_split_detour_draft(text,text,text,integer,uuid,text,jsonb,text,integer)
  TO service_role;
-- This cutover intentionally removes the actorless bypass. The definer above
-- must be owned by the same trusted migration role that owns the old RPC.
REVOKE ALL ON FUNCTION public.doh_staff_split_detour_draft(text,text,integer,uuid,text,jsonb,text,integer)
  FROM PUBLIC, anon, authenticated, service_role;
