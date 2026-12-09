import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDeviceAuth, digest, proofMessage, PUBLIC_HDMS_ACTIONS } from '../../supabase/functions/hdms-api/device-auth.mjs';

const origin = 'https://hdms.example.test';
const req = (token, requestOrigin = origin) => new Request('https://edge.example.test', {
  method: 'POST', headers: {origin:requestOrigin, ...(token ? {'x-hdms-device-token':token} : {})}
});

test('default private, approved P-256 browser, single-use exchange and revocation', async () => {
  assert.deepEqual([...PUBLIC_HDMS_ACTIONS], ['getPublicSystemDataAction']);
  const key = await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'}, false, ['sign','verify']);
  await assert.rejects(crypto.subtle.exportKey('jwk',key.privateKey));
  const pub = Buffer.from(await crypto.subtle.exportKey('raw', key.publicKey)).toString('base64url');
  const keyHash = await digest(pub);
  const challenges = new Set();
  const sessions = new Set();
  let approved = false;
  const auth = createDeviceAuth({origin, rpc: async (name, p) => {
    if (!approved) return false;
    if (name === 'hdms_device_check') return sessions.has(p.p_token);
    assert.equal(p.p_key,keyHash);
    if(name === 'hdms_device_begin') return challenges.add(p.p_nonce) === challenges;
    if(name === 'hdms_device_proof_key') return challenges.has(p.p_nonce) ? pub : null;
    if(name === 'hdms_device_exchange') return challenges.delete(p.p_nonce) && !!sessions.add(p.p_token);
    throw new Error('unexpected RPC');
  }});
  const sign = async (actionOrigin, nonce) => Buffer.from(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'}, key.privateKey, proofMessage(actionOrigin,keyHash,nonce))).toString('base64url');
  assert.equal(await auth.authorize(req()),false);
  assert.equal(await auth.exchange(req(), 'deviceChallengeAction',[keyHash]),null);
  approved = true;
  assert.equal(await auth.exchange(req(null, 'https://pn-weekly.example.test'), 'deviceChallengeAction',[keyHash]),null);
  const {nonce} = await auth.exchange(req(),'deviceChallengeAction',[keyHash]);
  assert.equal(await auth.exchange(req(),'deviceSessionAction',[keyHash,nonce,await sign('https://pn-weekly.example.test',nonce)]),null);
  const signature = await sign(origin,nonce);
  const results = await Promise.all([0,1].map(() => auth.exchange(req(),'deviceSessionAction',[keyHash,nonce,signature])));
  assert.equal(results.filter(Boolean).length,1);
  const {token,expiresIn} = results.find(Boolean);
  assert.equal(expiresIn,600);
  assert.equal(sessions.has(token),false);
  assert.equal(await auth.authorize(req(token)),true);
  assert.equal(await auth.authorize(req(token, 'https://pn-weekly.example.test')),false);
  approved = false;
  assert.equal(await auth.authorize(req(token)),false);
});
