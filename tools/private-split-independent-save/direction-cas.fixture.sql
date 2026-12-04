BEGIN;
INSERT INTO hdms_private.split_detour_drafts(id,name,mode,revision) VALUES ('D2-fixture','Synthetic','TWO_WAY',7);
DO $test$
DECLARE
  a jsonb := '{"start":[101.2,6.8],"end":[101.21,6.81],"line":[[101.2,6.8],[101.21,6.81]],"selectedPhotoRefs":{"START":"fixture_a_start"}}';
  b jsonb := '{"start":[101.211,6.811],"end":[101.201,6.801],"line":[[101.211,6.811],[101.201,6.801]],"selectedPhotoRefs":{"END":"fixture_b_end"}}';
  a2 jsonb;
  reopened jsonb;
  legacy_changed jsonb;
BEGIN
  IF hdms_private.fixture_split_direction_cas('D2-fixture','ab',0,a) IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'ab first save did not begin revision 1';
  END IF;
  IF hdms_private.fixture_split_direction_cas('D2-fixture','ba',0,b) IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'ba first save did not begin revision 1';
  END IF;
  a2 := jsonb_set(a,'{selectedPhotoRefs}','{"END":"fixture_a_end"}');
  IF hdms_private.fixture_split_direction_cas('D2-fixture','ab',1,a2) IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'ab intentional edit did not advance to revision 2';
  END IF;
  IF hdms_private.fixture_split_direction_cas('D2-fixture','ab',1,a) IS NOT NULL OR
     hdms_private.fixture_split_direction_cas('D2-fixture','ba',0,b) IS NOT NULL THEN
    RAISE EXCEPTION 'same-side CAS allowed stale update/duplicate initial save';
  END IF;
  IF has_schema_privilege('anon','hdms_private','USAGE') OR
     has_schema_privilege('authenticated','hdms_private','USAGE') OR
     has_schema_privilege('service_role','hdms_private','USAGE') THEN
    RAISE EXCEPTION 'fixture opened new private schema privilege';
  END IF;
  SELECT jsonb_object_agg(direction,jsonb_build_object('revision',direction_revision,'details',details,'side',road_side))
    INTO reopened FROM hdms_private.split_detour_directions WHERE detour_id='D2-fixture';
  IF reopened -> 'ab' IS DISTINCT FROM jsonb_build_object('revision',2,'details',a2,'side','left') OR
     reopened -> 'ba' IS DISTINCT FROM jsonb_build_object('revision',1,'details',b,'side','right') OR
     (SELECT revision FROM hdms_private.split_detour_drafts WHERE id='D2-fixture') IS DISTINCT FROM 7 THEN
    RAISE EXCEPTION 'reopen shifted direction, point, photo, geometry or shared revision';
  END IF;

  BEGIN
    IF hdms_private.fixture_split_direction_cas('D2-fixture','ab',2,a) IS DISTINCT FROM 3 THEN
      RAISE EXCEPTION 'transaction did not see its side CAS';
    END IF;
    INSERT INTO hdms_private.split_detour_operations(operation_id,fingerprint,detour_id)
    VALUES ('00000000-0000-4000-8000-000000000001','deliberately invalid','D2-fixture');
    RAISE EXCEPTION 'invalid receipt was unexpectedly committed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  IF (SELECT direction_revision FROM hdms_private.split_detour_directions WHERE detour_id='D2-fixture' AND direction='ab') IS DISTINCT FROM 2 OR
     EXISTS (SELECT 1 FROM hdms_private.split_detour_operations WHERE detour_id='D2-fixture') THEN
    RAISE EXCEPTION 'receipt failure did not roll back the side CAS';
  END IF;

  -- Exact migration allows an old writer to replace details without CAS/version.
  -- Demonstrate why mixed old/new direction writes are prohibited by cutover.
  UPDATE hdms_private.split_detour_directions SET details=a WHERE detour_id='D2-fixture' AND direction='ab'
    RETURNING details INTO legacy_changed;
  IF legacy_changed IS DISTINCT FROM a OR
     (SELECT direction_revision FROM hdms_private.split_detour_directions WHERE detour_id='D2-fixture' AND direction='ab') IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'fixture no longer models the legacy side-write incompatibility';
  END IF;
END
$test$;
ROLLBACK;
SELECT 'PASS: independent side CAS, reopen, atomic rollback, legacy incompatibility witness';
