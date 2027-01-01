import { test } from "node:test";
import assert from "node:assert/strict";
import { createHandler } from "../../supabase/functions/hdms-split-test-workspace/handler.mjs";

const origin = "https://feekuy96-a11y.github.io";
const url = "https://api.invalid/functions/v1/hdms-split-test-workspace";
const save = { direction:"forward",expectedRevision:0,value:{start:"6.8, 101.4",end:"6.81, 101.41",path:"",routeNote:"not public"} };
const run = (handler, { body, query="", site=origin, method=body ? "POST" : "GET" } = {}) =>
  handler(new Request(url+query,{method,headers:{origin:site,"content-type":"application/json"},
    ...(body ? {body:JSON.stringify(body)} : {})}));

test("only exact test operations reach the DB; display is read-only", async () => {
  const calls = [];
  const handler = createHandler(origin, args => {
    calls.push(args);
    return Response.json(args.p_op === "save" ? {direction:args.p_direction,revision:1} : {});
  });
  assert.equal((await run(handler,{site:"https://elsewhere.invalid"})).status,403);
  assert.equal((await run(handler,{query:"?route=canonical-production-id"})).status,400);
  assert.equal((await run(handler,{query:"?view=map",body:save})).status,405);
  assert.equal((await run(handler,{body:{...save,value:{...save.value,path:"6.81, 101.41\n6.8, 101.4"}}})).status,400);
  assert.equal((await run(handler,{body:{...save,value:{...save.value,photo:"external"}}})).status,400);
  assert.equal((await run(handler,{body:{...save,value:{...save.value,routeNote:"ก".repeat(30000)}}})).status,400);
  assert.equal(calls.length,0);
  assert.deepEqual(await (await run(handler,{body:save})).json(),{direction:"forward",revision:1});
  assert.equal(calls[0].p_value.path,"6.8, 101.4\n6.81, 101.41");
  assert.equal((await run(handler,{query:"?view=map"})).status,200);
  assert.deepEqual(calls[1],{p_op:"display",p_direction:null,p_expected:null,p_value:null});
});

test("service errors and stale saves produce honest responses", async () => {
  for (const code of [409,429,500]) {
    const handler = createHandler(origin, () => new Response("internal",{status:code}));
    const response = await run(handler,{body:save});
    assert.equal(response.status,code === 500 ? 503 : code);
    assert.doesNotMatch(await response.text(),/internal/);
  }
});

test("route turns accept only bounded synthetic positions and known types", async () => {
  const all = [];
  const handler = createHandler(origin, args => {
    all.push(args);
    return Response.json({direction:args.p_direction,revision:1});
  });
  const mark = {point:"6.805,101.405",kind:"uturn"};
  const body = turns => ({...save,value:{...save.value,turns}});
  for (const bad of [[{...mark,kind:"unknown"}],[{...mark,point:"91, 101"}],[{...mark,text:"internal"}], Array(21).fill(mark)]) {
    assert.equal((await run(handler,{body:body(bad)})).status,400);
  }
  assert.equal(all.length,0);
  assert.equal((await run(handler,{body:body([mark])})).status,200);
  assert.deepEqual(all[0].p_value.turns,[{point:"6.805, 101.405",kind:"uturn"}]);
  assert.equal((await run(handler,{body:body([])})).status,200);
  assert.deepEqual(all[1].p_value.turns,[]);
});
