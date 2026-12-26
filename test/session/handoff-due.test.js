import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

import {
  HANDOFF_DUE_FILE,
  clearHandoffDue,
  handoffGuardAction,
  readHandoffDue,
  sessionOf,
  writeHandoffDue,
} from "../../src/session/handoff-due.js";
import { DISK_QUERIES } from "../../src/sdd/local-copy.js";
import { failingAt } from "../helpers/disk-faults.js";
import { tempDir } from "../../scripts/lib/tmp.mjs";

const RECORD = Object.freeze({ schemaVersion: 1, slug: "feature", task: "P1.1", session: "a4cf020f", tokens: 320837, ceiling: 307000 });
const IS_ROOT = process.getuid?.() === 0;

const newRoot = () => tempDir("handoff-due-");
const fileOf = (root) => path.join(root, HANDOFF_DUE_FILE);
const folderOf = (root) => path.dirname(fileOf(root));
const rootWith = (content) => {
  const root = newRoot();
  mkdirSync(folderOf(root));
  writeFileSync(fileOf(root), content);
  return root;
};
const rootWithRecord = (record) => rootWith(JSON.stringify(record));
const without = (name) => Object.fromEntries(Object.entries(RECORD).filter(([key]) => key !== name));
const throwing = (code, syscall) => () => {
  throw Object.assign(new Error(code), { code, syscall });
};

test("should keep the record under the specs cache", () => {
  assert.equal(HANDOFF_DUE_FILE, ".specs-cache/handoff-due.json");
});

test("should take the session from the transcript name without the extension", () => {
  assert.equal(sessionOf("/home/author/.claude/projects/x/a4cf020f-1b2c.jsonl"), "a4cf020f-1b2c");
});

const MEASURED = Object.freeze({ state: "measured", file: "/x/a4cf020f.jsonl", tokens: 320837, ceiling: 307000 });
const actionFor = (context, reasons) => handoffGuardAction({ context, handoff: { reasons }, slug: "feature", task: "P1.1" });

test("should do nothing when the context was not measured", () => {
  for (const state of ["ambiguous", "unavailable", "failed"]) {
    assert.deepEqual(actionFor({ state }, ["ceiling"]), { action: "none" }, state);
    assert.deepEqual(actionFor({ state }, []), { action: "none" }, state);
  }
});

test("should write the record when the ceiling is a reason of the hand-off", () => {
  for (const reasons of [["ceiling"], ["block-end", "ceiling"]]) {
    assert.deepEqual(actionFor(MEASURED, reasons), { action: "write", record: { ...RECORD } });
  }
});

test("should clear the record of the session when the ceiling is not a reason", () => {
  for (const reasons of [[], ["block-end"]]) {
    assert.deepEqual(actionFor(MEASURED, reasons), { action: "clear", session: "a4cf020f" });
  }
});

test("should read absent when there is no folder", () => {
  assert.deepEqual(readHandoffDue(newRoot()), { state: "absent" });
});

test("should read absent when the folder has no record", () => {
  const root = newRoot();
  mkdirSync(folderOf(root));
  assert.deepEqual(readHandoffDue(root), { state: "absent" });
});

test("should read a valid record as set", () => {
  assert.deepEqual(readHandoffDue(rootWithRecord(RECORD)), { state: "set", record: { ...RECORD } });
});

test("should read a directory in place of the record as invalid", () => {
  const root = newRoot();
  mkdirSync(fileOf(root), { recursive: true });
  assert.deepEqual(readHandoffDue(root), { state: "invalid", reason: "unexpected-type" });
});

test("should read a record behind a linked folder as invalid", () => {
  const root = newRoot();
  symlinkSync(folderOf(rootWithRecord(RECORD)), folderOf(root));
  assert.deepEqual(readHandoffDue(root), { state: "invalid", reason: "ancestor-swapped" });
});

test("should read text that is not JSON as invalid", () => {
  for (const content of ["", "{", "not json"]) {
    assert.deepEqual(readHandoffDue(rootWith(content)), { state: "invalid", reason: "not-json" });
  }
});

test("should read another schema version as invalid", () => {
  for (const record of [null, 7, [], without("schemaVersion"), { ...RECORD, schemaVersion: 2 }, { ...RECORD, schemaVersion: "1" }]) {
    assert.deepEqual(readHandoffDue(rootWithRecord(record)), { state: "invalid", reason: "schema-version" });
  }
});

test("should read a missing field as invalid", () => {
  for (const name of ["slug", "task", "session", "tokens", "ceiling"]) {
    assert.deepEqual(readHandoffDue(rootWithRecord(without(name))), { state: "invalid", reason: "field-type" }, name);
  }
});

test("should read a field of the wrong type as invalid", () => {
  const wrong = { slug: 1, task: 1, session: 1, tokens: "1", ceiling: "1" };
  for (const [name, value] of Object.entries(wrong)) {
    const record = { ...RECORD, [name]: value };
    assert.deepEqual(readHandoffDue(rootWithRecord(record)), { state: "invalid", reason: "field-type" }, name);
  }
});

test("should read a disk error at any query as invalid with its code", () => {
  const root = rootWithRecord(RECORD);
  const { disk: clean, names } = failingAt(0, "");
  readHandoffDue(root, { reads: clean });
  assert.notEqual(names.length, 0);
  names.forEach((query, index) => {
    const { disk: reads } = failingAt(0, "", (name, count) => {
      if (count === index + 1) throwing("EIO", name)();
    });
    assert.deepEqual(readHandoffDue(root, { reads }), { state: "invalid", reason: "EIO" }, `${index + 1} ${query}`);
  });
});

test("should let an error of the read that is not from the disk go up", () => {
  const reads = {
    ...DISK_QUERIES,
    lstat: () => {
      throw new TypeError("defect");
    },
  };
  assert.throws(() => readHandoffDue(rootWithRecord(RECORD), { reads }), TypeError);
});

test("should write the record creating its folder", () => {
  const root = newRoot();
  assert.deepEqual(writeHandoffDue(root, RECORD), { outcome: "written" });
  assert.deepEqual(JSON.parse(readFileSync(fileOf(root), "utf8")), { ...RECORD });
});

test("should replace a record already there", () => {
  const root = rootWithRecord(RECORD);
  assert.deepEqual(writeHandoffDue(root, { ...RECORD, task: "P1.2" }), { outcome: "written" });
  assert.equal(readHandoffDue(root).record.task, "P1.2");
});

test("should fail with the disk code and keep the previous record when the write fails", () => {
  const root = rootWithRecord(RECORD);
  const result = writeHandoffDue(root, { ...RECORD, task: "P1.2" }, { writeFileSync: throwing("ENOSPC", "write") });
  assert.deepEqual(result, { outcome: "failed", code: "ENOSPC" });
  assert.equal(readFileSync(fileOf(root), "utf8"), JSON.stringify(RECORD));
  assert.deepEqual(readdirSync(folderOf(root)), ["handoff-due.json"]);
});

test("should fail when the folder cannot be created", () => {
  const root = newRoot();
  writeFileSync(folderOf(root), "");
  assert.deepEqual(writeHandoffDue(root, RECORD), { outcome: "failed", code: "EEXIST" });
});

test("should fail without writing through a linked folder", () => {
  const root = newRoot();
  const elsewhere = newRoot();
  symlinkSync(elsewhere, folderOf(root));
  assert.deepEqual(writeHandoffDue(root, RECORD), { outcome: "failed", code: "ancestor-swapped" });
  assert.deepEqual(readdirSync(elsewhere), []);
});

const REREAD_QUERY = 7;
const FOLDER_AFTER_ABSENT_READ = 5;

test("should fail with the disk code when the reread of the checked write fails", () => {
  const root = newRoot();
  const { disk: reads } = failingAt(0, "", (name, count) => {
    if (count === REREAD_QUERY) throwing("EIO", "lstat")();
  });
  assert.deepEqual(writeHandoffDue(root, RECORD, { reads }), { outcome: "failed", code: "EIO" });
});

test("should fail with the refusal cause when the checked write cannot confirm the file", () => {
  const root = newRoot();
  const { disk: reads } = failingAt(REREAD_QUERY, "EACCES");
  assert.deepEqual(writeHandoffDue(root, RECORD, { reads }), { outcome: "failed", code: "no-permission" });
});

test("should fail as ancestor-denied when only the folder above an absent record is denied", () => {
  const root = newRoot();
  const { disk: reads } = failingAt(FOLDER_AFTER_ABSENT_READ, "EACCES");
  assert.deepEqual(writeHandoffDue(root, RECORD, { reads }), { outcome: "failed", code: "ancestor-denied" });
  assert.equal(existsSync(fileOf(root)), false);
});

test("should let an error that is not from the disk go up", () => {
  const reads = {
    ...DISK_QUERIES,
    lstat: () => {
      throw new TypeError("defect");
    },
  };
  assert.throws(() => writeHandoffDue(newRoot(), RECORD, { reads }), TypeError);
});

test("should clear the record of the same session", () => {
  const root = rootWithRecord(RECORD);
  assert.deepEqual(clearHandoffDue(root, RECORD.session), { outcome: "cleared" });
  assert.equal(existsSync(fileOf(root)), false);
});

test("should keep the record of another session", () => {
  const root = rootWithRecord(RECORD);
  assert.deepEqual(clearHandoffDue(root, "other"), { outcome: "kept" });
  assert.equal(existsSync(fileOf(root)), true);
});

test("should keep an invalid record even when it names the session", () => {
  const root = rootWithRecord({ ...RECORD, schemaVersion: 2 });
  assert.deepEqual(clearHandoffDue(root, RECORD.session), { outcome: "kept" });
  assert.equal(existsSync(fileOf(root)), true);
});

test("should report absent when there is no record to clear", () => {
  assert.deepEqual(clearHandoffDue(newRoot(), RECORD.session), { outcome: "absent" });
});

test("should fail with the disk code, never keep, when the record cannot be read for a disk error", () => {
  const root = path.join(newRoot(), "a".repeat(300));
  assert.deepEqual(clearHandoffDue(root, RECORD.session), { outcome: "failed", code: "ENAMETOOLONG" });
});

test("should call the notice once while the record is still there", () => {
  const root = rootWithRecord(RECORD);
  const seen = [];
  assert.deepEqual(clearHandoffDue(root, RECORD.session, () => seen.push(existsSync(fileOf(root)))), { outcome: "cleared" });
  assert.deepEqual(seen, [true]);
  assert.equal(existsSync(fileOf(root)), false);
});

test("should not call the notice when the record is not removed", () => {
  const cases = [
    [newRoot(), "absent"],
    [rootWithRecord({ ...RECORD, session: "other" }), "kept"],
    [rootWith("not json"), "kept"],
  ];
  for (const [root, outcome] of cases) {
    let calls = 0;
    assert.deepEqual(clearHandoffDue(root, RECORD.session, () => calls++), { outcome });
    assert.equal(calls, 0, outcome);
  }
});

test("should fail with the disk code when the record cannot be removed", { skip: IS_ROOT }, () => {
  const root = rootWithRecord(RECORD);
  chmodSync(folderOf(root), 0o500);
  try {
    assert.deepEqual(clearHandoffDue(root, RECORD.session), { outcome: "failed", code: "EACCES" });
  } finally {
    chmodSync(folderOf(root), 0o700);
  }
});
