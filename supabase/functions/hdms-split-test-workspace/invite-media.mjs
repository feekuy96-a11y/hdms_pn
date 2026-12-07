import { limitedJSON, payload } from './handler.mjs';

const maxBody = 24576 + 2 * 87432;
const directions = ['forward', 'reverse'];

export function createInviteMediaHandler({origin, enabled, rpc, clean}) {
  return async request => {
    if (!enabled || !origin) return new Response(null,{status:404});
    if (request.headers.get('origin') !== origin) return new Response(null,{status:403});
    const headers = {'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS',
      'Access-Control-Allow-Headers':'content-type, authorization','Cache-Control':'private, no-store',
      'X-Content-Type-Options':'nosniff',Vary:'Origin, Authorization'};
    const reply = (status, data={}) => Response.json(data,{status,headers});
    if (new URL(request.url).search !== '?media=1') return reply(404);
    if (request.method === 'OPTIONS') return new Response(null,{status:204,headers});
    if (request.method !== 'POST') return reply(405);
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.get('authorization') ?? '')?.[1];
    if (!token) return reply(403);
    try {
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token)));
      const p_hash = Array.from(digest,n=>n.toString(16).padStart(2,'0')).join('');
      const call = params => rpc({p_hash,...params});
      const access = await call({p_op:'access'});
      if (!access.ok) return reply(access.status === 403 ? 403 : 503);
      if ((await access.json())?.allowed !== true) return reply(403);
      const input = await limitedJSON(request,maxBody);
      if (!input || typeof input !== 'object' || !['access','read','save'].includes(input.action)) return reply(400);
      if (input.action === 'access') return Object.keys(input).length === 1 ? reply(200,{allowed:true}) : reply(400);
      const {direction,revision,slot} = input;
      if (!directions.includes(direction) || !Number.isSafeInteger(revision) || revision < 0 || revision > 2147483647) return reply(400);
      const args = {p_op:input.action,p_direction:direction,p_revision:revision};
      if (input.action === 'read') {
        if (Object.keys(input).length !== 4 || revision < 1 || !['start','end'].includes(slot)) return reply(400);
        const result = await call({...args,p_slot:slot});
        if (!result.ok) return reply(result.status === 403 ? 403 : 503);
        const image = (await result.json()).image;
        if (!image) return reply(404);
        const bytes = Uint8Array.from(atob(image),c=>c.charCodeAt(0));
        if (bytes.length < 16 || bytes.length > 65536) return reply(503);
        return new Response(bytes,{headers:{...headers,'Content-Type':'image/jpeg'}});
      }
      const value = payload(input.value), photos = input.photos;
      if (!value || revision === 2147483647 || Object.keys(input).length !== 5 ||
          !photos || typeof photos !== 'object' || Object.keys(photos).length !== 2 ||
          !Object.hasOwn(photos,'start') || !Object.hasOwn(photos,'end')) return reply(400);
      let p_start,p_end;
      try {
        p_start = photos.start === null || photos.start === "keep" ? photos.start : clean(photos.start);
        p_end = photos.end === null || photos.end === "keep" ? photos.end : clean(photos.end);
      } catch { return reply(400); }
      const result = await call({...args,p_value:value,p_start,p_end});
      if (!result.ok) return reply([403,409,429].includes(result.status) ? result.status : 503);
      return reply(200,await result.json());
    } catch {return reply(503);}
  };
}
