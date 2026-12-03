import assert from "node:assert/strict";
import test from "node:test";
import { projectPublicConfirmedTurns, readPublicConfirmedTurns } from "../../lib/public-confirmed-turn-projection.ts";
const revision = "a".repeat(64);
const fp = "b".repeat(64);
const context = { routeId: "DT-public-3", direction: "FORWARD", revision, state: "PUBLISHED",
    guidance: [1, 2, 3].map(number => ({ id: `pub-${number}`, number, maneuver: "LEFT", instruction: `เลี้ยว ${number}` })) };
const points = context.guidance.map(({ number }) => ({ id: `priv-${number}`, number,
    coordinate: [101.2 + number * 0.01, 6.9] }));
const staff = { status: "CURRENT", confirmation: "VERIFIED", draftId: "D2-secret", direction: "FORWARD",
    contextFingerprint: fp, guidance: context.guidance.map(step => ({ ...step, id: `priv-${step.number}` })), turns: points };
const review = { status: "REVIEWED", routeId: context.routeId, direction: "FORWARD", publicRevision: revision,
    draftId: staff.draftId, staffFingerprint: fp, approved: points.map(p => ({ staffStepId: p.id,
        publicStepId: `pub-${p.number}`, coordinate: p.coordinate })) };
test("no confirmations or approval means no marker; missing #2 never renumbers #3", () => {
    assert.equal(projectPublicConfirmedTurns(context, null, review), null);
    assert.equal(projectPublicConfirmedTurns(context, staff, null), null);
    assert.equal(projectPublicConfirmedTurns(context, staff, { ...review, approved: [] }), null);
    const subset = [0, 2];
    const first = projectPublicConfirmedTurns(context, { ...staff, turns: subset.map(i => points[i]) }, { ...review, approved: subset.map(i => review.approved[i]) });
    assert.deepEqual(readPublicConfirmedTurns(first, context, "FOCUS")?.turns.map(t => t.number), [1, 3]);
    assert.deepEqual(context.guidance.map(t => t.number), [1, 2, 3]);
    const second = projectPublicConfirmedTurns(context, staff, review);
    assert.deepEqual(second?.turns.map(t => t.number), [1, 2, 3]);
    assert.deepEqual(second?.turns.filter(t => t.number !== 2), first?.turns);
});
test("only public IDs, positions, ordinal, scope, revision pass; sink labels are existing public guidance", () => {
    const source = Object.assign({ ...staff }, { credential: "secret-value", note: "hidden", photo: "signedUrl", editor: true });
    const value = projectPublicConfirmedTurns(context, source, review);
    assert.deepEqual(Object.keys(value ?? {}), ["version", "routeId", "direction", "revision", "turns"]);
    assert.deepEqual(Object.keys(value?.turns[0] ?? {}), ["id", "number", "coordinate"]);
    assert.doesNotMatch(JSON.stringify(value), /D2-secret|priv-|secret-value|hidden|signedUrl|editor|instruction/);
    assert.deepEqual(readPublicConfirmedTurns(value, context, "DIRECT")?.turns[0], { ...context.guidance[0], coordinate: points[0].coordinate });
    assert.equal(readPublicConfirmedTurns(value, context, "OVERVIEW"), null);
    assert.equal(readPublicConfirmedTurns(value, context, "CLOSED"), null);
    assert.equal(readPublicConfirmedTurns(null, context, "FOCUS"), null);
});
test("withdrawal, mismatched direction/route/current fingerprint, edited publication or replaced coordinate fail closed", () => {
    for (const state of [
        { ...review, status: "WITHDRAWN" }, { ...review, draftId: "D2-other" }, { ...review, routeId: "DT-other" },
        { ...review, direction: "REVERSE" }, { ...review, publicRevision: "c".repeat(64) },
        { ...review, staffFingerprint: "d".repeat(64) },
    ])
        assert.equal(projectPublicConfirmedTurns(context, staff, state), null);
    assert.equal(projectPublicConfirmedTurns(context, { ...staff, status: "STALE" }, review), null);
    const edited = { ...context, guidance: context.guidance.map(x => ({ ...x, instruction: "คำแนะนำเปลี่ยน" })) };
    assert.equal(projectPublicConfirmedTurns(edited, staff, review), null);
    const changed = { ...staff, turns: points.map(p => ({ ...p, coordinate: [101.9, 6.9] })) };
    assert.equal(projectPublicConfirmedTurns(context, changed, review), null);
    const value = projectPublicConfirmedTurns(context, staff, review);
    for (const current of [{ ...context, revision: "f".repeat(64) }, { ...context, routeId: "DT-other" },
        { ...context, direction: "REVERSE" }])
        assert.equal(readPublicConfirmedTurns(value, current, "FOCUS"), null);
});
test("duplicate, foreign step or private field in wire fail closed without partial rendering", () => {
    const value = projectPublicConfirmedTurns(context, staff, review);
    assert.ok(value);
    const first = value.turns[0];
    for (const turns of [[first, first], [{ ...first, id: "foreign" }], [{ ...first, number: 2 }],
        [{ ...first, coordinate: [181, 6.9] }], [{ ...first, notes: "private detail" }]]) {
        assert.equal(readPublicConfirmedTurns({ ...value, turns }, context, "FOCUS"), null);
    }
    assert.equal(projectPublicConfirmedTurns(context, staff, { ...review, approved: [review.approved[0], review.approved[0]] }), null);
    assert.equal(projectPublicConfirmedTurns(context, staff, { ...review, approved: [{ ...review.approved[0], publicStepId: "foreign" }] }), null);
});
