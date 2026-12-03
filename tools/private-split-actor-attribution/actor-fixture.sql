BEGIN;
CREATE TEMP TABLE audit_fixture(key text PRIMARY KEY,val text);
GRANT ALL ON audit_fixture TO service_role;
INSERT INTO hdms_private.split_detour_drafts(id,name,mode)
 VALUES ('D2-ac3340f9-1abc-4d52-8f65-6eccd0373831','legacy untouched','TWO_WAY');
INSERT INTO hdms_private.split_detour_operations(operation_id,fingerprint,detour_id)
 VALUES ('af3340f9-1abc-4d52-8f65-6eccd0373831',repeat('3',64),'D2-ac3340f9-1abc-4d52-8f65-6eccd0373831');
SET LOCAL ROLE service_role;
DO $fixture$
DECLARE
  a constant text := repeat('a',64); b constant text := repeat('b',64);
  op constant uuid := 'b73340f9-1abc-4d52-8f65-6eccd0373831';
  edit constant uuid := 'c73340f9-1abc-4d52-8f65-6eccd0373831';
  payload constant jsonb := '{"name":"QA only","mode":"TWO_WAY"}';
  id text; out jsonb;
BEGIN
  IF has_function_privilege('anon','public.doh_staff_actor_split_detour_draft(text,text,text,integer,uuid,text,jsonb,text,integer)','EXECUTE')
    OR has_function_privilege('authenticated','public.doh_staff_actor_split_detour_draft(text,text,text,integer,uuid,text,jsonb,text,integer)','EXECUTE')
    OR has_function_privilege('service_role','public.doh_staff_split_detour_draft(text,text,integer,uuid,text,jsonb,text,integer)','EXECUTE') THEN
    RAISE EXCEPTION 'unexpected RPC privilege';
  END IF;
  IF public.doh_staff_actor_split_detour_draft(NULL,'listDrafts')->>'error' IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'missing actor accepted'; END IF;
  IF public.doh_staff_actor_split_detour_draft(a,'probe',NULL,NULL,'af3340f9-1abc-4d52-8f65-6eccd0373831',repeat('3',64))->>'error' IS DISTINCT FROM 'operation_reused' THEN
    RAISE EXCEPTION 'historical receipt silently relabeled';
  END IF;
  IF public.doh_staff_actor_split_detour_draft(a,'probe',NULL,NULL,op,repeat('1',64))->>'pending' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'initial protected probe failed';
  END IF;
  out:=public.doh_staff_actor_split_detour_draft(a,'createDraft',NULL,NULL,op,repeat('1',64),payload);
  IF out->>'applied' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'create failed'; END IF;
  id:=out->'snapshot'->>'detourId';
  INSERT INTO audit_fixture VALUES ('id',id);
  IF public.doh_staff_actor_split_detour_draft(a,'createDraft',NULL,NULL,op,repeat('1',64),payload)->>'applied' IS DISTINCT FROM 'false'
    OR public.doh_staff_actor_split_detour_draft(b,'probe',NULL,NULL,op,repeat('1',64))->>'error' IS DISTINCT FROM 'operation_reused'
    OR public.doh_staff_actor_split_detour_draft(a,'probe',NULL,NULL,op,repeat('1',64))->>'applied' IS DISTINCT FROM 'false'
    OR public.doh_staff_actor_split_detour_draft(b,'createDraft',NULL,NULL,op,repeat('1',64),payload)->>'error' IS DISTINCT FROM 'operation_reused' THEN
    RAISE EXCEPTION 'actor-bound idempotency broken';
  END IF;
  out:=public.doh_staff_actor_split_detour_draft(a,'saveDraftDirection',id,1,edit,repeat('2',64),
    '{"roadSide":"left","start":{"coord":[101.3,6.9]},"end":{"coord":[101.4,6.91]},"line":[[101.3,6.9],[101.4,6.91]]}','ab');
  IF out->>'applied' IS DISTINCT FROM 'true' OR out->'snapshot'->>'revision' IS DISTINCT FROM '2' THEN
    RAISE EXCEPTION 'direction save failed';
  END IF;
END
$fixture$;
RESET ROLE;
DO $audit$
DECLARE fixture text := (SELECT val FROM audit_fixture WHERE key='id');
BEGIN
 IF (SELECT count(*) FROM hdms_private.split_detour_operations WHERE detour_id=fixture AND actor_hash=repeat('a',64)) <> 2
   OR NOT EXISTS (SELECT 1 FROM hdms_private.split_detour_operations WHERE detour_id=fixture AND operation_action='saveDraftDirection')
   OR NOT EXISTS (SELECT 1 FROM hdms_private.split_detour_operations WHERE operation_id='af3340f9-1abc-4d52-8f65-6eccd0373831' AND actor_hash IS NULL AND operation_action IS NULL) THEN
   RAISE EXCEPTION 'attribution persistence invalid';
 END IF;
END
$audit$;
ROLLBACK;
