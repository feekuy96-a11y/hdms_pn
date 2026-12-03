BEGIN;
\ir exact-split-cleanup.sql
DO $fixture$
DECLARE
  target constant text := 'D2-0ab3e928-882a-4fc7-974c-083889c26bd6';
  sibling constant text := 'D2-1ab3e928-882a-4fc7-974c-083889c26bd6';
  tag constant text := 'HDMS-QA-2ab3e928-882a-4fc7-974c-083889c26bd6';
  op constant uuid := '3ab3e928-882a-4fc7-974c-083889c26bd6';
  sibling_op constant uuid := '4ab3e928-882a-4fc7-974c-083889c26bd6';
  attempt constant text := '5ab3e928-882a-4fc7-974c-083889c26bd6';
  keys jsonb;
  remaining jsonb;
  dir text;
BEGIN
  INSERT INTO hdms_private.split_detour_drafts(id,name,mode,revision)
    VALUES (target,tag,'TWO_WAY',3),(sibling,'sibling must survive','TWO_WAY',3);
  INSERT INTO hdms_private.split_detour_operations(operation_id,fingerprint,detour_id)
    VALUES (op,repeat('a',64),target),(sibling_op,repeat('b',64),sibling);
  SELECT jsonb_object_agg(d||'/'||s,target||'/'||attempt||'/'||d||'/'||s)
    INTO keys FROM unnest(ARRAY['ab','ba']) d CROSS JOIN unnest(ARRAY['start','end']) s;
  FOREACH dir IN ARRAY ARRAY['ab','ba'] LOOP
    INSERT INTO hdms_private.split_detour_directions(detour_id,direction,road_side,details)
    VALUES (target,dir,CASE dir WHEN 'ab' THEN 'left' ELSE 'right' END,jsonb_build_object(
      'start',jsonb_build_object('photoPath',keys->>(dir||'/start')),
      'end',jsonb_build_object('photoPath',keys->>(dir||'/end'))));
  END LOOP;
  INSERT INTO hdms_private.split_detour_directions(detour_id,direction,road_side,details)
    VALUES(sibling,'ab','left',jsonb_build_object('start',jsonb_build_object('photoPath',keys->>'ab/start')));
  BEGIN
    PERFORM pg_temp.detach_exact_split_fixture(target,tag,3,op,keys);
    RAISE SQLSTATE 'XX000' USING message='shared media should fail';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'fixture keys referenced by another draft' THEN RAISE; END IF;
  END;
  UPDATE hdms_private.split_detour_directions SET details = '{"start":{"photoPath":"sibling-original-object"}}' WHERE detour_id=sibling;
  BEGIN
    PERFORM pg_temp.detach_exact_split_fixture(target,tag,3,sibling_op,keys);
    RAISE SQLSTATE 'XX000' USING message='foreign operation should fail';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'fixture identity no longer matches' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM pg_temp.detach_exact_split_fixture(target,tag,3,op,jsonb_set(keys,ARRAY['ab/start'],'"foreign/object"'));
    RAISE SQLSTATE 'XX000' USING message='foreign key should fail';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'fixture media manifest no longer matches' THEN RAISE; END IF;
  END;
  remaining := pg_temp.detach_exact_split_fixture(target,tag,3,op,keys);
  IF remaining IS DISTINCT FROM keys OR EXISTS (SELECT 1 FROM hdms_private.split_detour_drafts WHERE id=target)
    OR NOT EXISTS (SELECT 1 FROM hdms_private.split_detour_drafts WHERE id=sibling AND revision=3)
    OR NOT EXISTS (SELECT 1 FROM hdms_private.split_detour_operations WHERE operation_id=sibling_op)
    OR NOT EXISTS (SELECT 1 FROM hdms_private.split_detour_directions WHERE detour_id=sibling AND details->'start'->>'photoPath'='sibling-original-object') THEN
    RAISE EXCEPTION 'failed exact fixture cleanup or sibling changed';
  END IF;
END
$fixture$;
ROLLBACK;
