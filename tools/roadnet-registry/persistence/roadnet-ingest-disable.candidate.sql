-- Candidate rollback: stop future entry without losing pending Roadnet records.
begin;
revoke usage on schema hdms_roadnet from hdms_roadnet_ingest_runtime;
commit;
