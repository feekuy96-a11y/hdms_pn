import assert from "node:assert/strict";
import test from "node:test";
import { createIndependentSplitDraftWriter } from "./writer.mjs";

const owner = Symbol("synthetic authenticated request");
const a = { start: { coord: [101.2,6.8] }, end: { coord: [101.21,6.81] },
  line: [[101.2,6.8],[101.21,6.81]], selectedPhotoRefs: { START:"ab-start" } };
const b = { start: { coord: [101.211,6.811] }, end: { coord: [101.201,6.801] },
  line: [[101.211,6.811],[101.201,6.801]], selectedPhotoRefs: { END:"ba-end" } };
const input = (direction, operationId, expectedDirectionRevision = 0) => ({
  detourId:"draft", direction, operationId, expectedDirectionRevision, details:direction === "ab" ? a : b,
});
function fixture(options = {}) {
  let directions = {}, receipts = new Map(), tail = Promise.resolve();
  const tx = {
    canEditDraft: (actor, id) => actor === "owner" && id === "draft",
    lockReceipt: id => receipts.get(id),
    eligiblePrivatePhotoRefs: ({direction}, details) => Object.values(details.selectedPhotoRefs)
      .every(ref => direction === "ab" ? ref === "ab-start" : ref === "ba-end"),
    compareAndWriteDirection: ({direction, expectedDirectionRevision, directionRevision, roadSide, details}) => {
      if ((directions[direction]?.directionRevision ?? 0) !== expectedDirectionRevision) return false;
      directions[direction] = { directionRevision, roadSide, details }; return true;
    },
    insertReceipt: receipt => { if (options.receiptFails) throw Error("receipt"); receipts.set(receipt.operationId, receipt); },
  };
  return createIndependentSplitDraftWriter({
    enabled: options.enabled ?? true, authorize: request => request === owner ? "owner" : null,
    parseDirection: value => value, fingerprint: JSON.stringify,
    store: {
      transact: fn => {
        const run = tail.then(async () => {
          const before = {...directions}, oldReceipts = new Map(receipts);
          try { return await fn(tx); } catch (error) { directions = before; receipts = oldReceipts; throw error; }
        });
        tail = run.catch(() => {});
        return run;
      },
      readAuthorizedDraft: ({actorId, detourId}) => actorId === "owner" && detourId === "draft" ? {directions} : null,
    },
  });
}
test("opposite sides start at revision zero and reopen with separate points, line and chosen photos", async () => {
  const writer = fixture();
  assert.deepEqual((await Promise.all([writer.save(owner,input("ab","1")),writer.save(owner,input("ba","2"))]))
    .map(x=>x.directionRevision),[1,1]);
  const first=await writer.reopen(owner,"draft");
  assert.deepEqual(first.directions.ab,{ roadSide:"left",directionRevision:1,details:a });
  assert.deepEqual(first.directions.ba,{ roadSide:"right",directionRevision:1,details:b });
  assert.equal((await writer.save(owner,input("ab","3",1))).directionRevision,2);
  assert.deepEqual((await writer.reopen(owner,"draft")).directions.ba,first.directions.ba);
});
test("same-side stale save conflicts; exact replay returns receipt; changed payload conflicts", async () => {
  const writer = fixture();
  const command=input("ab","1");
  assert.equal((await writer.save(owner,command)).kind,"saved");
  assert.equal((await writer.save(owner,input("ab","2"))).kind,"conflict");
  assert.equal((await writer.save(owner,command)).directionRevision,1);
  assert.equal((await writer.save(owner,input("ba","1"))).kind,"conflict");
});
test("off, unverified actor, other draft and cross-side photo never write or reveal details", async () => {
  const writer=fixture();
  const command=input("ab","1");
  for (const result of [await writer.save({},command),await writer.reopen({},"draft"),
    await writer.save(owner,{...command,detourId:"other"}),
    await fixture({enabled:false}).save(owner,command)]) assert.equal(result.kind,"unavailable");
  assert.equal((await writer.save(owner,{...command,details:b})).kind,"invalid");
  assert.deepEqual((await writer.reopen(owner,"draft")).directions,{});
});
test("a failed receipt leaves no committed side in the transactional fixture", async () => {
  const writer=fixture({receiptFails:true});
  await assert.rejects(()=>writer.save(owner,input("ab","1")),/receipt/);
  assert.deepEqual((await writer.reopen(owner,"draft")).directions,{});
});
