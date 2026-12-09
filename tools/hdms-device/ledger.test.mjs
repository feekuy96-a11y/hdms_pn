import { test } from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

test('private HDMS ledger grants, nonce consumption, expiry, revocation', async () => {
  const {PGlite} = await import(process.env.HDMS_TEST_PGLITE || '@electric-sql/pglite');
  const db = new PGlite();
  const key = 'a'.repeat(64), nonce = 'b'.repeat(64), token = 'c'.repeat(64);
  const value = async (sql, params = []) => (await db.query(sql, params)).rows[0]?.v;
  try {
    await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;');
    await db.exec(await readFile(new URL('./ledger.sql',import.meta.url),'utf8'));
    assert.equal(await value("SELECT has_schema_privilege('service_role','hdms_device_private','USAGE') v"),false);
    for (const role of ['anon','authenticated']) {
      assert.equal(await value("SELECT has_function_privilege($1,'public.hdms_device_begin(text,text)','EXECUTE') v",[role]),false);
      assert.equal(await value("SELECT has_function_privilege($1,'public.hdms_device_exchange(text,text,text)','EXECUTE') v",[role]),false);
      assert.equal(await value("SELECT has_function_privilege($1,'public.hdms_device_check(text)','EXECUTE') v",[role]),false);
      assert.equal(await value("SELECT has_function_privilege($1,'public.hdms_device_proof_key(text,text)','EXECUTE') v",[role]),false);
    }
    await db.exec('SET ROLE service_role;');
    assert.equal(await value('SELECT public.hdms_device_begin($1,$2) v',[key,nonce]),false);
    await db.exec('RESET ROLE;');
    await db.query('INSERT INTO hdms_device_private.device(key_hash,public_key) VALUES($1,$2)',[key,'B'+'A'.repeat(86)]);
    await db.exec('SET ROLE service_role;');
    assert.equal(await value('SELECT public.hdms_device_begin($1,$2) v',[key,nonce]),true);
    assert.equal(await value('SELECT public.hdms_device_exchange($1,$2,$3) v',[key,nonce,token]),true);
    assert.equal(await value('SELECT public.hdms_device_exchange($1,$2,$3) v',[key,nonce,token]),false);
    assert.equal(await value('SELECT public.hdms_device_check($1) v',[token]),true);
    await db.exec("RESET ROLE; UPDATE hdms_device_private.session SET expires_at=now()-interval '1 second'; SET ROLE service_role;");
    assert.equal(await value('SELECT public.hdms_device_check($1) v',[token]),false);
    await db.exec("RESET ROLE; UPDATE hdms_device_private.session SET expires_at=now()+interval '1 minute'; UPDATE hdms_device_private.device SET revoked_at=now(); SET ROLE service_role;");
    assert.equal(await value('SELECT public.hdms_device_check($1) v',[token]),false);
  } finally { await db.close(); }
});
