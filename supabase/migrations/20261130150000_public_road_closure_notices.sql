-- Public notices are separately reviewed, redacted projections, never a view
-- or automatic copy of private closure records. Apply before the public reader.
BEGIN;

CREATE TABLE IF NOT EXISTS public.doh_public_road_closure_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  route_label text NOT NULL CHECK (char_length(btrim(route_label)) BETWEEN 1 AND 140),
  start_label text NOT NULL CHECK (char_length(btrim(start_label)) BETWEEN 1 AND 180),
  end_label text NOT NULL CHECK (char_length(btrim(end_label)) BETWEEN 1 AND 180),
  direction text NOT NULL CHECK (direction IN ('BOTH', 'A_TO_B', 'B_TO_A')),
  notice text NOT NULL DEFAULT '' CHECK (char_length(notice) <= 500),
  line jsonb NOT NULL CHECK (
    CASE WHEN jsonb_typeof(line) = 'array' THEN jsonb_array_length(line) BETWEEN 2 AND 2000
    ELSE false END
  ),
  CHECK (NOT (line @? 'strict $[*] ? (
    @.type() != "array" || @.size() != 2 ||
    @[0].type() != "number" || @[1].type() != "number" ||
    @[0] < -180 || @[0] > 180 || @[1] < -90 || @[1] > 90 ||
    (@[0] == 0 && @[1] == 0)
  )')),
  published_at timestamptz,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CHECK (published_at IS NULL OR expires_at > published_at)
);

ALTER TABLE public.doh_public_road_closure_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.doh_public_road_closure_notices FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, route_label, start_label, end_label, direction, notice, line, published_at, expires_at)
  ON public.doh_public_road_closure_notices TO anon, authenticated;

DROP POLICY IF EXISTS road_closure_public_notice_read ON public.doh_public_road_closure_notices;
CREATE POLICY road_closure_public_notice_read
  ON public.doh_public_road_closure_notices FOR SELECT TO anon, authenticated
  USING (published_at IS NOT NULL
    AND published_at <= statement_timestamp()
    AND expires_at > statement_timestamp()
    AND revoked_at IS NULL);

COMMIT;
