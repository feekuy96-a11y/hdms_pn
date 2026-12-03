import assert from "node:assert/strict";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

export async function checkReviewedTurnPublication({ before, after, reverse, view, stale }) {
  if (!process.env.QA_PUBLIC_PROJECTION_PATH?.startsWith("/")) throw new Error("Missing exact #234 fixture module");
  const { projectPublicConfirmedTurns, readPublicConfirmedTurns } = await import(pathToFileURL(process.env.QA_PUBLIC_PROJECTION_PATH).href);
  const ctx = {
    routeId: "DT-synthetic-public", direction: "FORWARD", state: "PUBLISHED", revision: "a".repeat(64),
    guidance: after.steps.map(({ number, maneuver, instruction }) => ({ id: `pub-${number}`, number, maneuver, instruction })),
  };
  const staff = staffRead => ({
    status: "CURRENT", confirmation: "VERIFIED", draftId: staffRead.detourId,
    direction: ({ ab: "FORWARD", ba: "REVERSE" })[staffRead.direction],
    contextFingerprint: staffRead.contextFingerprint, guidance: staffRead.steps, turns: staffRead.turns,
  });
  const receipt = (read, indices) => ({
    status: "REVIEWED", routeId: ctx.routeId, direction: ctx.direction, publicRevision: ctx.revision,
    draftId: read.detourId, staffFingerprint: read.contextFingerprint,
    approved: read.turns.filter(t => indices.includes(t.number)).map(t => ({
      staffStepId: t.id, publicStepId: `pub-${t.number}`, coordinate: t.coordinate,
    })),
  });
  let review = receipt(before, [1, 3]);
  let online = true;
  // HTTP fixture, not an application endpoint. The staff upstream is real local Edge.
  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/json");
    if (req.method !== "GET" || req.url !== "/synthetic-published-turns") { res.writeHead(404).end(); return; }
    if (!online) { res.writeHead(503).end("null"); return; }
    try { res.end(JSON.stringify(projectPublicConfirmedTurns(ctx, staff(await view("ab")), review))); }
    catch { res.writeHead(503).end("null"); }
  });
  await new Promise((resolve, reject) => { server.on("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const url = `http://127.0.0.1:${server.address().port}/synthetic-published-turns`;
  let displayed = readPublicConfirmedTurns(projectPublicConfirmedTurns(ctx, staff(before), review), ctx, "FOCUS");
  let previouslySuccessful;
  const refresh = async () => {
    // Model a warm tab. Clear old markers before any fetch and never fall back to retained payload.
    displayed = null;
    const reply = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(15000) });
    assert.equal(reply.headers.get("cache-control"), "no-store");
    if (!reply.ok) return null;
    const data = await reply.json();
    if (data) previouslySuccessful = data;
    displayed = readPublicConfirmedTurns(data, ctx, "FOCUS");
    return displayed;
  };
  const ordinals = result => result?.turns.map(t => t.number) ?? [];
  try {
    assert.deepEqual(ordinals(displayed), [1, 3]);
    assert.deepEqual(ordinals(await refresh()), [1, 3], "#2 is confirmed in Edge, not yet approved for publication");
    assert.equal(projectPublicConfirmedTurns(ctx, staff(reverse), review), null, "actual reverse read cannot project forward");
    review = receipt(after, [1, 2, 3]);
    const all = await refresh();
    assert.deepEqual(ordinals(all), [1, 2, 3]);
    assert.deepEqual(all.turns.filter(t => t.number !== 2).map(t => t.coordinate), before.turns.map(t => t.coordinate));
    assert.deepEqual(Object.keys(previouslySuccessful), ["version", "routeId", "direction", "revision", "turns"]);
    for (const turn of previouslySuccessful.turns) assert.deepEqual(Object.keys(turn), ["id", "number", "coordinate"]);
    assert.equal(JSON.stringify(previouslySuccessful).includes(after.detourId), false);
    for (const step of after.steps) assert.equal(JSON.stringify(previouslySuccessful).includes(step.id), false);
    assert.equal(JSON.stringify(previouslySuccessful).includes(after.contextFingerprint), false);
    online = false;
    assert.deepEqual(ordinals(await refresh()), [], "last successful payload remains present but offline never reuses it");
    assert.equal(previouslySuccessful.turns.length, 3);
    online = true;
    // Exact same context, but editorial withdrawal means no markers from the next refresh.
    review = { ...review, status: "WITHDRAWN" };
    assert.deepEqual(ordinals(await refresh()), []);
    assert.equal(previouslySuccessful.turns.length, 3);
    review = receipt(after, [1, 2, 3]);
    await stale();
    assert.deepEqual(ordinals(await refresh()), [], "actual Edge stale guidance suppresses previously reviewed points");
    assert.equal((await view("ab")).turns.length, 0);
    assert.deepEqual((await view("ba")).turns, reverse.turns);
    console.log("Exact #233 Edge → synthetic explicit publication review → exact #234 projection: approval, allowlist, warm withdrawal, unavailable/stale, independent directions passed.");
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}
