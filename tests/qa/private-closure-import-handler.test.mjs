import assert from 'node:assert/strict';
import {createPrivateClosureImportHandler} from '../../lib/private-closure-import.server.mjs';

const eventId='EV-QA-DUMMY';
const fixture={version:1,eventId,roadMode:'MAP_AB',direction:'BOTH',route:'test',section:'',reason:'test',note:'',begins:'',savedAt:'',
  detourIds:[],a:{position:[101,6],km:'',area:'A',landmark:'A',photo:''},
  b:{position:[101.1,6],km:'',area:'B',landmark:'B',photo:''},line:[[101,6],[101.1,6]]};
const draftJson=JSON.stringify(fixture);
let now=10,installed=true,exists=false,parent=true,calls=0,inserts=0;
let fail=null;
const handler=createPrivateClosureImportHandler({
 verifyOwner:async (c)=>c.verified===true?c.actor:null,clock:()=>now,
 transaction:async({readOnly},f)=>f({query:async(sql,params)=>{
  calls++;
  if(sql.includes('AS installed'))return {rows:[{installed}]};
  if(sql.includes('AS parent'))return {rows:[{parent,existing:exists}]};
  assert.match(sql,/ON CONFLICT\(event_id\) DO NOTHING/);
  assert.doesNotMatch(sql,/doh_public_road_closure_notices|UPDATE\s|DELETE\s/);
  assert.equal(readOnly,false);
  assert.equal(params[0],eventId);
  assert.deepEqual(JSON.parse(params[1]),fixture);
  inserts++;
  if(fail)throw Object.assign(new Error('dummy'),fail);
  exists=true;
  return {rows:[{event_id:eventId}]};
 }})
});
const owner={verified:true,actor:'trusted-a'},other={verified:true,actor:'trusted-b'};
assert.deepEqual(await handler({actor:'trusted-a'},'lookup',eventId),{status:'blocked'});
assert.equal(calls,0);
installed=false;
assert.equal((await handler(owner,'validate',{eventId,draftJson})).status,'blocked');
installed=true;
parent=false;
assert.equal((await handler(owner,'lookup',eventId)).status,'missing');
parent=true;
assert.equal((await handler(owner,'validate',{eventId,draftJson:JSON.stringify({...fixture,line:[...fixture.line].reverse()})})).status,'rejected');
assert.equal((await handler(owner,'validate',{eventId,draftJson:JSON.stringify({...fixture,direction:'B_TO_A'})})).status,'rejected');
let prep=await handler(owner,'validate',{eventId,draftJson});
assert.equal(prep.status,'ready');
assert.equal((await handler(other,'commit',prep)).status,'expired');
assert.equal((await handler(owner,'commit',{...prep,eventId:'other'})).status,'expired');
assert.equal(inserts,0);
now=prep.expiresAt;
assert.equal((await handler(owner,'commit',prep)).status,'expired');
prep=await handler(owner,'validate',{eventId,draftJson});
installed=false;
assert.equal((await handler(owner,'commit',prep)).status,'blocked');
assert.equal(inserts,0);
installed=true;
prep=await handler(owner,'validate',{eventId,draftJson});
const [one,two]=await Promise.all([handler(owner,'commit',prep),handler(owner,'commit',prep)]);
assert.deepEqual(one,two); assert.equal(one.status,'inserted'); assert.equal(inserts,1);
assert.equal((await handler(owner,'validate',{eventId,draftJson})).status,'exists');
exists=false;
prep=await handler(owner,'validate',{eventId,draftJson}); fail={};
assert.equal((await handler(owner,'commit',prep)).status,'unknown');
assert.equal((await handler(owner,'commit',prep)).status,'unknown');
assert.equal(inserts,2);
console.log('PASS: verified owner and actor binding, exact event, validation, expiry, real guard recheck, insert-only/deduped, ambiguous outcome');
