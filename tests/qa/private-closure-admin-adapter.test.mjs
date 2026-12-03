import assert from "node:assert/strict";
import { snapshotPrivateClosureDraft } from "../../lib/private-closure-admin-adapter.ts";
const draft={
  version:1,eventId:"EV-QA123",route:"0043",section:"ช่วงจำลอง",begins:"2026-12-03T09:00",
  reason:"ปิดทางทดสอบ",note:"",savedAt:"2026-12-03T02:00:00.000Z",detourIds:["QA-Detour"],
  a:{km:"31+010",position:[101.2,6.8],area:"A",landmark:"A",photo:""},
  b:{km:"31+020",position:[101.3,6.9],area:"B",landmark:"B",photo:""},
  line:[[101.2,6.8],[101.25,6.86],[101.3,6.9]],
};
assert.equal(snapshotPrivateClosureDraft(draft,null,true),null);
assert.equal(snapshotPrivateClosureDraft(draft,"FLOOD-LEGACY-FALLBACK",true),null);
assert.equal(snapshotPrivateClosureDraft(draft,draft.eventId,false),null);
assert.equal(snapshotPrivateClosureDraft({...draft,line:[]},draft.eventId,true),null);
assert.equal(snapshotPrivateClosureDraft({...draft,line:[[6,101],[7,101]]},draft.eventId,true),null);
assert.equal(snapshotPrivateClosureDraft({...draft,b:{...draft.b,km:"31+001"}},draft.eventId,true),null);
assert.deepEqual(JSON.parse(snapshotPrivateClosureDraft(draft,draft.eventId,true)),
  {...draft,roadMode:"MAP_AB",direction:"BOTH"});
console.log("PASS: only a matching confirmed saved event can preserve its route/KM/BOTH/snapped geometry");
