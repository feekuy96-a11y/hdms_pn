import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createHdmsSiteOwnerGuard } from '../supabase/functions/_shared/hdms-site-owner-guard.mjs';

const ownerUserId = '10000000-0000-4000-8000-000000000001';
const otherUserId = '10000000-0000-4000-8000-000000000002';
const token = 'synthetic.header.signature';
const bearer = `Bearer ${token}`;
const owner = { id: ownerUserId, email_confirmed_at: '2026-01-01T00:00:00Z' };
const result = (user, error = null) => ({ data: { user }, error });
const guard = (getUser, overrides = {}) =>
  createHdmsSiteOwnerGuard({ enabled: true, ownerUserId, auth: { getUser }, ...overrides });

test('stage is off unless enabled explicitly; invalid/missing server owner UUID denies', async () => {
  let calls = 0;
  const auth = { getUser() { calls++; return result(owner); } };
  for (const enabled of [undefined, false, 'true']) {
    assert.equal(await createHdmsSiteOwnerGuard({ enabled, ownerUserId, auth })(bearer), false);
  }
  for (const badOwnerId of [undefined, '', 'an-email@example.test']) {
    assert.equal(await createHdmsSiteOwnerGuard({ enabled: true, ownerUserId: badOwnerId, auth })(bearer), false);
  }
  assert.equal(calls, 0);
});

test('only grants the exact verified owner UUID, from a fresh Auth lookup', async () => {
  let calls = 0;
  const verify = guard(async (jwt) => {
    assert.equal(jwt, token);
    return ++calls === 1 ? result(owner) : result(null, new Error('revoked'));
  });
  assert.equal(await verify(`bearer ${token}`), true);
  assert.equal(await verify(bearer), false);
  assert.equal(calls, 2);
});

test('missing, unsigned, malformed, repeated, or oversized bearer values never reach Auth', async () => {
  let calls = 0;
  const verify = guard(async () => { calls++; return result(owner); });
  for (const value of [undefined, null, '', token, 'Basic dGVzdA==', 'Bearer a.b.', `${bearer}\n`, `${bearer}, ${bearer}`, `Bearer ${'a'.repeat(8192)}.b.c`]) {
    assert.equal(await verify(value), false);
  }
  assert.equal(calls, 0);
});

test('wrong UUID, matching self-editable metadata, anonymous, and unconfirmed users are denied', async () => {
  for (const user of [
    { ...owner, id: otherUserId, user_metadata: { id: ownerUserId, role: 'owner' } },
    { ...owner, is_anonymous: true },
    { ...owner, email_confirmed_at: undefined },
    null,
  ]) {
    assert.equal(await guard(async () => result(user))(bearer), false);
  }
});

test('Auth error responses and exceptions never grant writes', async () => {
  assert.equal(await guard(async () => result(owner, new Error('verification failed')))(bearer), false);
  assert.equal(await guard(async () => { throw new Error('unavailable'); })(bearer), false);
});
