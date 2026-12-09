const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const HASH = /^[a-f0-9]{64}$/;
const SIGNATURE = /^[A-Za-z0-9_-]{86}$/;
const PUBLIC_KEY = /^B[A-Za-z0-9_-]{86}$/;
const encode = (value) => new TextEncoder().encode(value);
const base64url = (value) => btoa(String.fromCharCode(...value)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
const bytes = (value) => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
export const digest = async (value) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', encode(value))), (b) => b.toString(16).padStart(2, '0')).join('');
export const proofMessage = (origin, keyHash, nonce) => encode(JSON.stringify(['HDMS-PN/device/v1', origin, keyHash, nonce]));
const secret = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

export const PUBLIC_HDMS_ACTIONS = new Set(['getPublicSystemDataAction']);

// Verify the non-secret browser origin in addition to, not instead of, permission.
export function createDeviceAuth({ origin, rpc }) {
  if (new URL(origin).origin !== origin || !origin.startsWith('https:') || typeof rpc !== 'function') {
    throw new Error('Invalid HDMS device binding');
  }
  return {
    async authorize(request) {
      const token = request.headers.get('x-hdms-device-token');
      return request.headers.get('origin') === origin && Boolean(token && TOKEN.test(token) &&
        await rpc('hdms_device_check', {p_token: await digest(token)}) === true);
    },
    async exchange(request, action, args) {
      if (request.method !== 'POST' || request.headers.get('origin') !== origin) return null;
      const [keyHash, nonce, signature] = args;
      if (typeof keyHash !== 'string' || !HASH.test(keyHash)) return null;
      if (action === 'deviceChallengeAction' && args.length === 1) {
        const challenge = secret();
        return await rpc('hdms_device_begin', {p_key:keyHash,p_nonce:await digest(challenge)}) === true ? { nonce:challenge } : null;
      }
      if (action !== 'deviceSessionAction' || args.length !== 3 || typeof nonce !== 'string' || !TOKEN.test(nonce) ||
          typeof signature !== 'string' || !SIGNATURE.test(signature)) return null;
      const nonceHash = await digest(nonce);
      const proofKey = await rpc('hdms_device_proof_key', {p_key:keyHash,p_nonce:nonceHash});
      if (typeof proofKey !== 'string' || !PUBLIC_KEY.test(proofKey) || await digest(proofKey) !== keyHash) return null;
      const key = await crypto.subtle.importKey('raw', bytes(proofKey), {name:'ECDSA',namedCurve:'P-256'}, false, ['verify']);
      if (!await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'}, key, bytes(signature), proofMessage(origin,keyHash,nonce))) return null;
      const token = secret();
      return await rpc('hdms_device_exchange', {p_key:keyHash,p_nonce:nonceHash,p_token:await digest(token)}) === true
        ? { token, expiresIn:600 } : null;
    },
  };
}
