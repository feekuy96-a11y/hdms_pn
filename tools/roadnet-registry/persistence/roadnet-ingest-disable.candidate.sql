-- Candidate rollback: stop new submissions and issuance without erasing pending records.
begin;
revoke usage on schema hdms_roadnet from hdms_roadnet_ingest_runtime, hdms_roadnet_ingest_issuer;
commit;
