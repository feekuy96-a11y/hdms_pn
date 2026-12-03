-- Operator-only psql helper, never a public or persistent RPC.
-- In one transaction call pg_temp.detach_exact_split_fixture with the
-- creation receipt and the four persisted Storage keys. It returns only
-- those exact keys; perform Storage deletion through the private Storage API
-- after SQL commits. Keep the receipt for a separately reviewed partial retry.
CREATE FUNCTION pg_temp.detach_exact_split_fixture(
  p_id text, p_tag text, p_revision integer, p_create_operation uuid, p_keys jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $operation$
DECLARE
  found_keys jsonb;
  lock_row hdms_private.split_detour_drafts%ROWTYPE;
  expected_uuid CONSTANT text := '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
BEGIN
  IF p_id IS NULL OR p_id !~ ('^D2-' || expected_uuid || '$')
    OR p_tag IS NULL OR p_tag !~ ('^HDMS-QA-' || expected_uuid || '$')
    OR p_revision IS NULL OR p_revision < 3 OR p_create_operation IS NULL
    OR jsonb_typeof(p_keys) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'invalid fixture cleanup receipt';
  END IF;
  SELECT * INTO lock_row FROM hdms_private.split_detour_drafts
    WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR lock_row.name <> p_tag OR lock_row.status <> 'DRAFT'
    OR lock_row.mode NOT IN ('TWO_WAY') OR lock_row.revision <> p_revision
    OR lock_row.event_id IS NOT NULL
    OR NOT EXISTS (SELECT 1 FROM hdms_private.split_detour_operations WHERE operation_id=p_create_operation AND detour_id=p_id)
    OR EXISTS (SELECT 1 FROM hdms_private.split_detour_drafts WHERE id<>p_id AND name=p_tag) THEN
    RAISE EXCEPTION 'fixture identity no longer matches';
  END IF;

  PERFORM direction FROM hdms_private.split_detour_directions WHERE detour_id=p_id FOR UPDATE;
  SELECT jsonb_object_agg(direction || '/' || slot, key) INTO found_keys FROM (
    SELECT direction, slot, details->slot->>'photoPath' AS key
    FROM hdms_private.split_detour_directions CROSS JOIN (VALUES ('start'),('end')) AS slots(slot)
    WHERE detour_id=p_id
  ) AS owned
  WHERE key ~ ('^' || p_id || '/' || expected_uuid || '/' || direction || '/' || slot || '$');
  IF found_keys IS DISTINCT FROM p_keys OR NOT (found_keys ?& ARRAY['ab/start','ab/end','ba/start','ba/end']) OR found_keys IS NULL THEN
    RAISE EXCEPTION 'fixture media manifest no longer matches';
  END IF;
  IF EXISTS (
    SELECT 1 FROM hdms_private.split_detour_directions AS others
    CROSS JOIN (VALUES('start'),('end')) AS slots(slot)
    WHERE others.detour_id<>p_id
      AND others.details->slot->>'photoPath' IN (SELECT jsonb_each_text.value FROM jsonb_each_text(found_keys))
  ) THEN RAISE EXCEPTION 'fixture keys referenced by another draft'; END IF;

  DELETE FROM hdms_private.split_detour_operations WHERE detour_id=p_id;
  DELETE FROM hdms_private.split_detour_directions WHERE detour_id=p_id;
  DELETE FROM hdms_private.split_detour_drafts WHERE id=p_id;
  RETURN found_keys;
END
$operation$;
