import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../integrations/google-apps-script/Code.gs", import.meta.url), "utf8");
const time = (revision) => "2026-12-06T00:00:0" + revision + "Z";

function fixture() {
  const files = [], rows = [], errors = [];
  const faults = {};
  let locked = false;
  const folder = {
    getFiles() {
      let i = 0;
      return { hasNext: () => i < files.length, next: () => files[i++] };
    },
    createFile() {
      const id = "fixture-" + (files.length + 1);
      const file = {
        getId: () => id,
        setSharing() { if (faults.sharing) throw Error("sharing failed"); },
        setDescription(value) {
          if (faults.marker !== "before") this.description = value;
          if (faults.marker) throw Error("marker failed");
        },
        getDescription() { return this.description; },
        setTrashed(value) {
          if (faults.cleanup) throw Error("cleanup failed");
          this.trashed = value;
        },
        isTrashed() { return this.trashed === true; },
      };
      files.push(file);
      return file;
    },
  };
  const sheet = {
    getLastRow: () => rows.length,
    appendRow: (row) => rows.push([...row]),
    getRange(row, col, height = 1, width = 1) {
      return {
        getValue: () => rows[row - 1][col - 1],
        getValues: () => rows.slice(row - 1, row - 1 + height).map((line) => line.slice(col - 1, col - 1 + width)),
        setValues: (value) => { rows[row - 1] = [...value[0]]; },
        createTextFinder: (key) => ({
          matchEntireCell: () => ({
            findNext() {
              const offset = rows.slice(row - 1, row - 1 + height).findIndex((line) => line[col - 1] === key);
              return offset === -1 ? null : { getRow: () => row + offset };
            },
          }),
        }),
      };
    },
  };
  const globals = {
    console: { error: (error) => errors.push(error.message), warn() {} },
    LockService: { getScriptLock: () => ({
      tryLock() { if (locked) return false; locked = true; return true; },
      hasLock: () => locked,
      releaseLock() { locked = false; },
    }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (name) => ({
      APPS_SCRIPT_API_SECRET: "local-fixture", GOOGLE_DRIVE_FOLDER_ID: "mock-folder", SPREADSHEET_ID: "mock-sheet",
    })[name] }) },
    Utilities: { base64Decode: (value) => Buffer.from(value, "base64"), newBlob: (...args) => args },
    DriveApp: { getFolderById: () => folder, Access: { ANYONE_WITH_LINK: 1 }, Permission: { VIEW: 1 } },
    SpreadsheetApp: { openById: () => ({ getSheetByName: () => sheet }) },
    ContentService: { MimeType: { JSON: "json" }, createTextOutput: (value) => ({ setMimeType: () => value }) },
  };
  const doPost = runInNewContext(source + "\ndoPost", globals, { filename: "Code.gs" });
  const call = (body) => JSON.parse(doPost({ postData: { contents: JSON.stringify({ secret: "local-fixture", ...body }) } }));
  const upload = (operationId, args) => call({ action: "uploadMedia", operationId, dataUrl: "data:image/jpeg;base64,/9j/2Q==", fileName: "local.jpg", ...args });
  const report = (updatedAt, status, { recordType = "PROJECT", isActive = status !== "DELETED", key = "report" } = {}) =>
    call({ action: "syncReportingRow", idempotencyKey: key, record: { recordId: key, recordType, updatedAt, status, isActive } });
  return { files, rows, errors, faults, upload, report };
}

test("upload denial, sharing failure and normal response replay retain prior behavior", () => {
  const { files, faults, upload } = fixture();
  assert.deepEqual(upload("a", { secret: "invalid" }), { ok: false, error: "unauthorized" });
  assert.equal(files.length, 0);
  faults.sharing = true;
  assert.deepEqual(upload("a"), { ok: false, error: "public-sharing-failed" });
  assert.equal(files[0].isTrashed(), true);
  delete faults.sharing;
  const saved = upload("a");
  assert.equal(saved.ok, true);
  assert.equal(upload("a").mediaId, saved.mediaId);
  assert.equal(files.length, 2);
});

test("description failure compensates only new upload; retry ignores any trashed marker", () => {
  for (const fault of ["before", "after"]) {
    const { files, faults, upload } = fixture();
    const old = upload("old");
    faults.marker = fault;
    assert.deepEqual(upload("new"), { ok: false, error: "internal-error" });
    assert.equal(files[0].isTrashed(), false);
    assert.equal(files[1].isTrashed(), true);
    delete faults.marker;
    assert.equal(upload("new").mediaId, "fixture-3");
    assert.equal(upload("old").mediaId, old.mediaId);
    assert.equal(files.filter((file) => !file.isTrashed()).length, 2);
  }
});

test("failed compensation is logged and no success is returned", () => {
  const { faults, files, errors, upload } = fixture();
  faults.marker = "before";
  faults.cleanup = true;
  assert.deepEqual(upload("a"), { ok: false, error: "internal-error" });
  assert.deepEqual(errors, ["cleanup failed", "marker failed"]);
  assert.equal(files[0].isTrashed(), false);
});

test("bad dates cannot overwrite a valid row; undated legacy insert and repair still work", () => {
  const { rows, report } = fixture();
  assert.equal(report(undefined, "LEGACY").operation, "inserted");
  assert.equal(report(time(2), "CURRENT").operation, "updated");
  for (const date of [undefined, "not-a-date", time(1)]) {
    assert.equal(report(date, "STALE").operation, "skipped-stale");
    assert.equal(rows[1][5], "CURRENT");
  }
  assert.equal(report(time(3), "NEW").operation, "updated");
  assert.equal(rows[1][5], "NEW");
  assert.equal(rows.length, 2);
});

test("PROJECT tombstone wins equal-time arrivals in both orders, without blocking later revisions", () => {
  for (const order of [["ACTIVE", "DELETED"], ["DELETED", "ACTIVE"]]) {
    const { rows, report } = fixture();
    assert.equal(report(time(2), order[0]).operation, "inserted");
    assert.equal(report(time(2), order[1]).operation, order[0] === "DELETED" ? "skipped-stale" : "updated");
    assert.deepEqual(rows[1].slice(5, 7), ["DELETED", false]);
    assert.equal(report(time(2), "DELETED").operation, "updated");
    assert.equal(report(time(3), "ACTIVE").operation, "updated");
    assert.deepEqual(rows[1].slice(5, 7), ["ACTIVE", true]);
  }
  const { report } = fixture();
  assert.equal(report(time(2), "DELETED", { recordType: "FLOOD" }).operation, "inserted");
  assert.equal(report(time(2), "ACTIVE", { recordType: "FLOOD" }).operation, "updated");
});
