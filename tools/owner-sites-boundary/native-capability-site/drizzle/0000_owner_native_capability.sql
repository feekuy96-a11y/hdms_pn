CREATE TABLE hdms_owner_native_capability (
  scope_hash TEXT NOT NULL PRIMARY KEY CHECK (length(scope_hash)=64 AND scope_hash NOT GLOB '*[^0-9a-f]*'),
  used INTEGER NOT NULL CHECK (used=1),
  deadline INTEGER NOT NULL CHECK (deadline>0)
) STRICT;
