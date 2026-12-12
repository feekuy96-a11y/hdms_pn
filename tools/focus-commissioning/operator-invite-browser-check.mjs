// The server, administrator, recipients and database are loopback-only fixtures.
import assert from "node:assert/strict";
import { createServer } from "node:https";
import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { chromium, expect } from "@playwright/test";
import { createOperatorFocusInviteHandler } from "./operator-focus-invite.mjs";
import { createOperatorFocusInvitePostgres } from "./operator-focus-invite-postgres.mjs";
import { issueOperatorFocusInvite, revokeOperatorFocusInvite } from "./operator-focus-invite-admin.mjs";

const [certPath, keyPath, bundlePath] = process.argv.slice(2);
const origin = "https://127.0.0.1:41959";
const endpoint = "/functions/v1/hdms-operator-focus-invite";
const pilotEndpoint = "/functions/v1/hdms-private-focus-invite";
const { PGlite } = await import(process.env.HDMS_FOCUS_LOCAL_PGLITE);
const db = new PGlite();
const store = createOperatorFocusInvitePostgres({db:{
  transaction: (mode, work) => db.transaction(async tx => {
    await tx.exec(mode.readOnly ? "set transaction isolation level repeatable read read only" :
      "set transaction isolation level serializable read write");
    await tx.exec("set local role hdms_focus_operator_invite_runtime");
    return work(tx);
  }),
}});
const handle = createOperatorFocusInviteHandler({enabled:true,origin,store});
const [cert,key,bundle] = await Promise.all([certPath,keyPath,bundlePath].map(p=>readFile(p)));
const seen = [];
const server = createServer({cert,key}, async (req,res) => {
  // Do not record request URLs, headers, bodies or any invitation material.
  try {
    if (req.url === "/fixture.js") {
      res.writeHead(200,{"Content-Type":"application/javascript"});
      return res.end(bundle);
    }
    if (req.url === "/admin/focus/") {
      res.writeHead(200,{"Content-Type":"text/html; charset=utf-8","Referrer-Policy":"no-referrer","Cache-Control":"no-store"});
      return res.end('<meta charset="utf-8"><div id="focus-fixture"></div><script src="/fixture.js"></script>');
    }
    if (req.method === "POST" && req.url === pilotEndpoint) {
      seen.push("pilot"); // Route assertion only; never exercise the live pilot.
      res.writeHead(403,{"Cache-Control":"private, no-store","Content-Type":"application/json"});
      return res.end('{"status":"denied"}');
    }
    if (req.method === "POST" && req.url === endpoint) {
      seen.push("operator");
      const response = await handle(new Request(origin+endpoint,{
        method:"POST",headers:req.headers,body:Readable.toWeb(req),duplex:"half",
      }));
      res.writeHead(response.status,Object.fromEntries(response.headers));
      return res.end(await response.text());
    }
    res.writeHead(404); res.end();
  } catch {
    res.writeHead(500); res.end();
  }
});

let browser;
try {
  for (const f of ["fixture-before.sql","private-slot.staged.sql","private-slot-fixture.sql","operator-invite.staged.sql"])
    await db.exec(await readFile(new URL(f,import.meta.url),"utf8"));
  // The live helper being represented is already SECURITY DEFINER.
  await db.exec("alter function public.doh_detour_has_active_event_link(text,boolean) security definer");
  const forward={routeId:"fixture-b",direction:"FORWARD"};
  const reverse={routeId:"fixture-second",direction:"REVERSE"};
  const a=await issueOperatorFocusInvite(db,forward);
  const b=await issueOperatorFocusInvite(db,reverse);
  assert.ok(a && b);
  await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(41959,"127.0.0.1",resolve)});
  browser=await chromium.launch();
  const first=await browser.newContext({ignoreHTTPSErrors:true});
  const fresh=await browser.newContext({ignoreHTTPSErrors:true});
  const labels={turn:"คำแนะนำปัจจุบัน",lat:"ละติจูด",lon:"ลองจิจูด",save:"บันทึกจุดนี้"};
  const url=(token,scope)=>origin+"/admin/focus/#"+new URLSearchParams({rid:scope.routeId,d:scope.direction,invite:token});
  async function open(page, token, scope){
    // The grant is deliberately not included in diagnostics or assertion text.
    try {
      await page.goto("about:blank");
      await page.goto(url(token,scope));
      await page.waitForURL(origin+"/admin/focus/");
    } catch { throw Error("Fixture invitation was not opened and scrubbed"); }
  }
  const page=await first.newPage();
  await open(page,a.token,reverse);
  await expect(page.getByRole("status")).toContainText("ใช้ไม่ได้กับทิศนี้");
  await expect(page.locator("summary")).toHaveCount(0);
  await open(page,a.token,forward);
  await page.locator("summary").click();
  await page.getByLabel(labels.turn).selectOption("1");
  await page.getByLabel(labels.lat).fill("6");
  await page.getByLabel(labels.lon).fill("101.001");
  await page.getByRole("button",{name:labels.save}).click();
  await expect(page.getByRole("status")).toHaveText("บันทึกจุดนี้แล้ว");
  const reopened=await fresh.newPage();
  await open(reopened,a.token,forward);
  await reopened.locator("summary").click();
  await reopened.getByLabel(labels.turn).selectOption("1");
  await expect(reopened.getByLabel(labels.lon)).toHaveValue("101.001");
  await open(page,b.token,reverse);
  await page.locator("summary").click();
  await page.getByLabel(labels.turn).selectOption("1");
  await expect(page.getByLabel(labels.lon)).toHaveValue("");
  await page.getByLabel(labels.lat).fill("6");
  await page.getByLabel(labels.lon).fill("101.0012");
  await page.getByRole("button",{name:labels.save}).click();
  await expect(page.getByRole("status")).toHaveText("บันทึกจุดนี้แล้ว");
  await open(reopened,b.token,reverse);
  await reopened.locator("summary").click();
  await reopened.getByLabel(labels.turn).selectOption("1");
  await expect(reopened.getByLabel(labels.lon)).toHaveValue("101.0012");
  assert.equal(await revokeOperatorFocusInvite(db,forward,a.digest),true);
  await open(page,a.token,forward);
  await expect(page.getByRole("status")).toContainText("ถูกเพิกถอน");
  await open(page,a.token.replace("hfo1_","hfi1_"),forward);
  await expect(page.getByRole("status")).toContainText("ถูกเพิกถอน");
  assert.equal(seen.at(-1),"pilot");
  assert.equal(seen.filter(p=>p==="pilot").length,1);
  assert.deepEqual((await db.query("select slot_version::int as version,saved from hdms_focus_private.slot")).rows,
    [{version:1,saved:{fixture:"invite-pilot-unchanged"}}]);
  await db.query("delete from hdms_focus_operator_invite.grant_entry where secret_hash in ($1,$2)",[a.digest,b.digest]);
  await db.query("delete from hdms_focus_operator.slot where (route_id=$1 and direction=$2) or (route_id=$3 and direction=$4)",
    [forward.routeId,forward.direction,reverse.routeId,reverse.direction]);
  assert.equal((await db.query("select count(*)::int as n from hdms_focus_operator_invite.grant_entry")).rows[0].n,0);
  assert.equal((await db.query("select count(*)::int as n from hdms_focus_operator.slot")).rows[0].n,0);
  console.log("Operator Focus: admin issue -> actual /admin/focus -> Chromium HTTPS -> PGlite save/reopen, wrong scope, revocation, pilot isolation and cleanup PASS");
} finally {
  if (browser) await browser.close();
  try { server.close(); } catch { /* may not have started */ }
  await db.close();
}
