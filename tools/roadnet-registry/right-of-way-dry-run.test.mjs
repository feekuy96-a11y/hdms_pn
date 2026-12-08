import assert from "node:assert/strict";
import { test } from "node:test";
import { previewRightOfWayRows, ROW_DRY_RUN_PROFILE } from "./right-of-way-dry-run.mjs";

const key = {ownerCode:"fixture-owner",routeCode:"0090",sectionCode:"0007"};
const section = {sectionCode:"0007",sectionName:"Synthetic section",kmStartM:0,kmEndM:2000};
const routes = [{ownerCode:key.ownerCode,routeCode:key.routeCode,officialName:"Synthetic route",sections:[section]}];
const row = (start, end, total, left, right) =>
  [start, end, total, left, right, " Evidence: 001 ", "review_pending", "Synthetic note, \"quoted\"."];
const run = records => previewRightOfWayRows(routes,key,ROW_DRY_RUN_PROFILE,records);

test("exact canonical section and neutral profile; no leading-zero guessing", () => {
  const result = run([]);
  assert.equal(result.status,"preview");
  assert.deepEqual(result.section,key);
  for (const missing of [{...key,sectionCode:"7"},{...key,routeCode:"90"},{...key,ownerCode:"other"}])
    assert.equal(previewRightOfWayRows(routes,missing,ROW_DRY_RUN_PROFILE,[]).status,"unknown_section");
  assert.equal(previewRightOfWayRows([...routes,...routes],key,ROW_DRY_RUN_PROFILE,[]).status,"unknown_section");
  const changed = [...ROW_DRY_RUN_PROFILE];
  [changed[3],changed[4]] = [changed[4],changed[3]];
  assert.equal(previewRightOfWayRows(routes,key,changed,[]).status,"unknown_profile");
  assert.equal(previewRightOfWayRows(routes,key,["km","left","right"],[]).status,"unknown_profile");
  assert.equal(previewRightOfWayRows([{...routes[0],sections:[{...section,kmStartM:1.1}]}],key,ROW_DRY_RUN_PROFILE,[]).status,"invalid_section_bounds");
});

test("exact millimetres and original display text; widths are never inferred", () => {
  const result = run([row("0+000"," 1+207.20 ","40.000", "", "23.5"),
    row("1+207.20","2+000","41.701","18.2","23.501")]);
  assert.deepEqual(result.errors,[]);
  const [a,b] = result.rows;
  assert.deepEqual([a.kmStartMm,a.kmEndMm,a.widthTotalMm,a.widthLeftMm,a.widthRightMm],[0,1207200,40000,null,23500]);
  assert.deepEqual(a.source,{kmStart:"0+000",kmEnd:" 1+207.20 ",widthTotal:"40.000",widthLeft:"",widthRight:"23.5",evidence:" Evidence: 001 ",status:"review_pending",remarks:"Synthetic note, \"quoted\"."});
  assert.deepEqual(b.flags,[]);
});

test("overlap, duplicates and measured width mismatch remain reviewable", () => {
  const result = run([row("0+400","0+800","40.001","15","25"), row("0+000","0+400","40","15","25"),
    row("0+400","0+800","40","12","28"), row("0+799.999","1+000","","","")]);
  assert.deepEqual(result.errors,[]);
  assert.deepEqual(result.rows.map(r=>r.sourceRow),[2,3,4,5]);
  assert.deepEqual(result.rows.map(r=>r.flags),[["width_discrepancy","overlap"],[],["overlap"],["overlap"]]);
  assert.equal(result.rows[0].widthTotalMm,40001);
});

test("reject malformed rows, ambiguous units, overflow and cross-section ranges", () => {
  const result = run([["0+000"],row("0+001.0001","0+010","40","15","25"),
    row("1+500","2+000.001","40","15","25"),row("0+000","0+010","40","-1","25"),
    row("0+010","0+010","40","15","25"),row("10","20","40","15","25"),
    row("9007199254740991+000","9007199254740991+100","40","15","25")]);
  assert.deepEqual(result.rows,[]);
  assert.deepEqual(result.errors.map(e=>[e.sourceRow,e.code]),[[2,"columns"],[3,"chainage"],[4,"outside_section"],
    [5,"width"],[6,"chainage"],[7,"chainage"],[8,"chainage"]]);
});
