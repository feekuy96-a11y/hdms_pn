-- Apply once as the private Site's schema-owned D1 migration, not in request handling.
CREATE TABLE hdms_owner_technical (
  namespace TEXT NOT NULL CHECK (namespace IN ('send','challenge','session','nonce','one_use')),
  entry_key TEXT NOT NULL CHECK (length(entry_key)=43 AND entry_key NOT GLOB '*[^A-Za-z0-9_-]*'),
  expires_at INTEGER NOT NULL,
  sealed TEXT,
  PRIMARY KEY (namespace,entry_key),
  CHECK (CASE WHEN namespace='session' THEN sealed IS NOT NULL AND length(sealed) BETWEEN 64 AND 8192
              ELSE sealed IS NULL END)
) STRICT;
CREATE INDEX hdms_owner_technical_expiry ON hdms_owner_technical(expires_at);
