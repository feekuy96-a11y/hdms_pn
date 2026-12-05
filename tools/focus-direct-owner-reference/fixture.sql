-- Exercises the actual additive schema only inside the isolated CI container.
insert into hdms_focus_direct.owner_scope values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','DT-test','FORWARD');
begin isolation level serializable;
do $$
begin
  insert into hdms_focus_direct.slot values ('DT-test','FORWARD','FT-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',1,'{"turns":[3]}');
  insert into hdms_focus_direct.receipt values ('DT-test','FORWARD','FT-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',1,'{"approved":[3]}');
  begin
    -- Deliberately fail receipt association after a first write. The entire pair rolls back.
    insert into hdms_focus_direct.slot values ('DT-test','REVERSE','FT-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',1,'{"turns":[2]}');
    insert into hdms_focus_direct.receipt values ('DT-test','REVERSE','FT-cccccccc-cccc-4ccc-8ccc-cccccccccccc',1,'{"approved":[2]}');
    raise exception 'missing receipt failure';
  exception when foreign_key_violation then null; end;
  if (select count(*) from hdms_focus_direct.slot)<>1 or (select count(*) from hdms_focus_direct.receipt)<>1
     or (select count(*) from hdms_focus_direct.owner_scope)<>1 then raise exception 'non-atomic slot'; end if;
  if has_schema_privilege('anon','hdms_focus_direct','USAGE') or
     has_schema_privilege('authenticated','hdms_focus_direct','USAGE') or
     has_schema_privilege('service_role','hdms_focus_direct','USAGE') then raise exception 'unexpected role grant'; end if;
end $$;
commit;
\echo Direct private schema: paired record, opposite-direction rollback, no existing role grants passed.
