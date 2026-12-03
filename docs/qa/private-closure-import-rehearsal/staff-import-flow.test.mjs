import assert from 'node:assert/strict';
import { createPrivateClosureStaffFlow } from './staff-import-flow.mjs';

const eventId='EV-QA-1';
const draft=JSON.stringify({eventId,reason:'dummy'});
let now=5000, writes=0, unknown=false, state='available';
const c = createPrivateClosureStaffFlow({
 async lookup(id) { return {eventId:id,status:state} },
 async validate({eventId}) { return {eventId,status:'ready',token:'synthetic',expiresAt:now+5} },
 async commit({eventId,token}) {
   assert.equal(token,'synthetic'); writes++;
   if (unknown) throw new Error('fixture lost response');
   state='exists'; return {eventId,status:'inserted',receipt:'synthetic-receipt'};
 }
},()=>now);
assert.equal((await c.validate(draft)).phase,'idle');
assert.equal((await c.lookup(eventId)).phase,'available');
assert.equal((await c.validate(draft)).phase,'ready');
assert.equal((await c.commit('wrong',draft)).phase,'ready');
assert.equal((await c.commit(eventId,draft+' ')).phase,'available');
assert.equal(writes,0);
await c.validate(draft); now+=6;
assert.equal((await c.commit(eventId,draft)).phase,'expired');
await c.lookup(eventId); await c.validate(draft);
const a=c.commit(eventId,draft), b=c.commit(eventId,draft);
assert.equal((await b).phase,'committing');
assert.equal((await a).phase,'inserted');
assert.equal(writes,1);
assert.equal((await c.lookup(eventId)).phase,'exists');
assert.equal((await c.validate(draft)).phase,'exists');
state='available'; unknown=true;
await c.lookup(eventId); await c.validate(draft);
assert.equal((await c.commit(eventId,draft)).phase,'commit-unknown');
await c.commit(eventId,draft);
assert.equal(writes,2);
await c.lookup(eventId); await c.validate(draft);
assert.equal(c.discardValidation().phase,'available');
assert.equal((await c.commit(eventId,draft)).phase,'available');
assert.equal(writes,2);
console.log('PASS: exact target/draft, expiry, single commit, duplicate, lost response, edit invalidation');
