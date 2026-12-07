import test from 'node:test';
import assert from 'node:assert/strict';
import {createInviteMediaHandler} from '../../supabase/functions/hdms-split-test-workspace/invite-media.mjs';
const origin='https://example.invalid',url='https://receiver.invalid/?media=1',token='z'.repeat(43);
const value={start:'6, 101',end:'7, 102',path:'6, 101\n7, 102'};
const body={action:'save',direction:'forward',revision:2,value,photos:{start:'fixture',end:null}};
const send=(handler,b=body,auth=token,from=origin)=>handler(new Request(url,{
  method:'POST',headers:{Origin:from,'Content-Type':'application/json',...(auth?{Authorization:'Bearer '+auth}:{})},
  body:JSON.stringify(b)}));
test('missing token, wrong origin and disabled route never reach storage',async()=>{
 let calls=0;const rpc=async()=>{calls++;throw Error()}; const opt={origin,enabled:true,rpc};
 assert.equal((await send(createInviteMediaHandler(opt),body,null)).status,403);
 assert.equal((await send(createInviteMediaHandler(opt),body,token,'https://else.invalid')).status,403);
 assert.equal((await send(createInviteMediaHandler({...opt,enabled:false}))).status,404);
 assert.equal(calls,0);
});
test('expired or unconfirmed invite never invokes image parser',async()=>{
 for(const r of [()=>Response.json({}, {status:403}),()=>Response.json({})]){
  const h=createInviteMediaHandler({origin,enabled:true,rpc:r,clean(){assert.fail('decoded before authorization')}});
  assert.equal((await send(h)).status,403);
 }
});
test('valid save forwards only digest and sanitized slots; expiry race is denied',async()=>{
 let calls=[];let expired=false;
 const h=createInviteMediaHandler({origin,enabled:true,clean:s=>s==='fixture'?'clean':assert.fail(),rpc:async a=>{
  calls.push(a);return a.p_op==='access'?Response.json({allowed:true}):Response.json({direction:'forward',revision:3},{status:expired?403:200});}});
 assert.equal((await send(h)).status,200);
 assert.deepEqual(calls.map(x=>x.p_op),['access','save']);
 assert.match(calls[1].p_hash,/^[a-f0-9]{64}$/);
 assert.equal(calls[1].p_start,'clean');assert.equal(calls[1].p_end,null);
 assert.ok(!JSON.stringify(calls).includes(token));
 expired=true;assert.equal((await send(h)).status,403);
});
test('read emits raw JPEG with private cache policy and scope',async()=>{
 const payload=Buffer.alloc(16,4);
 const h=createInviteMediaHandler({origin,enabled:true,rpc:async a=>{
  if(a.p_op==='access')return Response.json({allowed:true});
  assert.deepEqual([a.p_direction,a.p_revision,a.p_slot],['reverse',2,'end']);return Response.json({image:payload.toString('base64')});}});
 const r=await send(h,{action:'read',direction:'reverse',revision:2,slot:'end'});
 assert.equal(r.headers.get('content-type'),'image/jpeg');assert.equal(r.headers.get('cache-control'),'private, no-store');
 assert.deepEqual(Buffer.from(await r.arrayBuffer()),payload);
});
test('oversize, unknown route payload and bad image fail before save',async()=>{
 let calls=0; const h=createInviteMediaHandler({origin,enabled:true,clean(){throw Error('not JPEG')},rpc:async a=>{assert.equal(a.p_op,'access');calls++;return Response.json({allowed:true});}});
 assert.equal((await send(h,{...body,value:{...value,privateField:true}})).status,400);
 assert.equal((await send(h,{...body,photos:{start:'x'.repeat(210000),end:null}})).status,400);
 assert.equal((await send(h)).status,400); assert.equal(calls,3);
});
test('retaining one slot and clearing the other are different commands',async()=>{
 const h=createInviteMediaHandler({origin,enabled:true,clean(){assert.fail('no replacement to decode');},rpc:async a=>{
  if(a.p_op==='access')return Response.json({allowed:true});
  assert.equal(a.p_start,'keep');assert.equal(a.p_end,null);
  return Response.json({direction:'forward',revision:3});}});
 assert.equal((await send(h,{...body,photos:{start:'keep',end:null}})).status,200);
});
