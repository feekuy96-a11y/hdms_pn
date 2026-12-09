-- Staging only. Not in the Supabase migrations directory.
BEGIN;
CREATE SCHEMA hdms_device_private;
REVOKE ALL ON SCHEMA hdms_device_private FROM PUBLIC, anon, authenticated, service_role;
CREATE TABLE hdms_device_private.device (
  key_hash text PRIMARY KEY CHECK (key_hash ~ '^[a-f0-9]{64}$'),
  public_key text NOT NULL CHECK (public_key ~ '^B[A-Za-z0-9_-]{86}$'),
  revoked_at timestamptz
);
CREATE TABLE hdms_device_private.challenge (
  nonce_hash text PRIMARY KEY CHECK (nonce_hash ~ '^[a-f0-9]{64}$'),
  key_hash text NOT NULL REFERENCES hdms_device_private.device ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE TABLE hdms_device_private.session (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  key_hash text NOT NULL REFERENCES hdms_device_private.device ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
REVOKE ALL ON ALL TABLES IN SCHEMA hdms_device_private FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.hdms_device_begin(p_key text, p_nonce text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout='2s' AS $$
BEGIN
  PERFORM 1 FROM hdms_device_private.device WHERE key_hash=p_key AND revoked_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  DELETE FROM hdms_device_private.challenge WHERE key_hash=p_key AND expires_at<=clock_timestamp();
  IF (SELECT count(*) FROM hdms_device_private.challenge WHERE key_hash=p_key)>=4 THEN RETURN false; END IF;
  INSERT INTO hdms_device_private.challenge VALUES (p_nonce,p_key,clock_timestamp()+interval '45 seconds');
  RETURN true;
END $$;

CREATE FUNCTION public.hdms_device_proof_key(p_key text, p_nonce text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT d.public_key FROM hdms_device_private.device d JOIN hdms_device_private.challenge c USING(key_hash)
  WHERE d.key_hash=p_key AND d.revoked_at IS NULL AND c.nonce_hash=p_nonce AND c.expires_at>now()
$$;

CREATE FUNCTION public.hdms_device_exchange(p_key text, p_nonce text, p_token text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout='2s' AS $$
BEGIN
  PERFORM 1 FROM hdms_device_private.device WHERE key_hash=p_key AND revoked_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  DELETE FROM hdms_device_private.challenge WHERE nonce_hash=p_nonce AND key_hash=p_key AND expires_at>clock_timestamp();
  IF NOT FOUND THEN RETURN false; END IF;
  DELETE FROM hdms_device_private.session WHERE key_hash=p_key AND expires_at<=clock_timestamp();
  IF (SELECT count(*) FROM hdms_device_private.session WHERE key_hash=p_key)>=8 THEN RETURN false; END IF;
  INSERT INTO hdms_device_private.session VALUES (p_token,p_key,clock_timestamp()+interval '10 minutes');
  RETURN true;
END $$;

CREATE FUNCTION public.hdms_device_check(p_token text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS(SELECT FROM hdms_device_private.device d JOIN hdms_device_private.session s USING(key_hash)
  WHERE s.token_hash=p_token AND s.expires_at>now() AND d.revoked_at IS NULL)
$$;

REVOKE ALL ON FUNCTION public.hdms_device_begin(text,text), public.hdms_device_proof_key(text,text),
  public.hdms_device_exchange(text,text,text), public.hdms_device_check(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hdms_device_begin(text,text), public.hdms_device_proof_key(text,text),
  public.hdms_device_exchange(text,text,text), public.hdms_device_check(text) TO service_role;
COMMIT;
