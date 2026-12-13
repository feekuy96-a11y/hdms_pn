-- REVIEW ONLY. Fixture adapter; do not install or expose on Supabase.
ALTER TABLE hdms_private.split_detour_directions
  ADD COLUMN direction_revision integer NOT NULL DEFAULT 1 CHECK (direction_revision > 0);

CREATE FUNCTION hdms_private.fixture_split_direction_cas(
  p_detour_id text, p_direction text, p_expected integer, p_details jsonb
) RETURNS integer
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $body$
DECLARE written integer;
BEGIN
  IF p_expected IS NULL OR p_expected < 0 OR p_expected >= 2147483647 OR
     p_direction IS NULL OR p_direction NOT IN ('ab','ba') OR
     jsonb_typeof(p_details) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'invalid split direction operation' USING ERRCODE='22023';
  END IF;
  IF p_expected = 0 THEN
    INSERT INTO hdms_private.split_detour_directions(detour_id,direction,road_side,details,direction_revision)
    VALUES (p_detour_id,p_direction,CASE p_direction WHEN 'ab' THEN 'left' ELSE 'right' END,p_details,1)
    ON CONFLICT (detour_id,direction) DO NOTHING RETURNING direction_revision INTO written;
  ELSE
    UPDATE hdms_private.split_detour_directions
    SET details=p_details,direction_revision=direction_revision+1
    WHERE detour_id=p_detour_id AND direction=p_direction AND direction_revision=p_expected
    RETURNING direction_revision INTO written;
  END IF;
  RETURN written;
END
$body$;
REVOKE ALL ON FUNCTION hdms_private.fixture_split_direction_cas(text,text,integer,jsonb) FROM PUBLIC;
