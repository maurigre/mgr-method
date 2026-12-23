import { test } from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { INTERNAL_REVIEW_FIELDS, decideCommitCheck, decideReviewed, parseInternalReview, reviewerRefusals } from "../../src/sdd/internal-review.js";
import { BYTE_ROWS, DOMAIN_ROWS, EXTRA_FIELD_ROWS, MISSING_FIELD_ROWS, OID40, OID64, SLUG, WRONG_TYPE_ROWS, validProof } from "../helpers/internal-review-rows.js";

const parsed = (proof) => parseInternalReview(Buffer.from(JSON.stringify(proof)), SLUG);
const mutated = (change) => {
  const proof = validProof();
  change(proof);
  return parsed(proof);
};

test("should accept a valid proof with oids of 40 and of 64 hex and the three file states", () => {
  assert.deepEqual(parsed(validProof()), { state: "valid", review: validProof() });
});

for (const [description, bytes, detail] of BYTE_ROWS) {
  test(`should refuse ${description} as invalid with detail ${detail}`, () => {
    assert.deepEqual(parseInternalReview(bytes, SLUG), { state: "invalid", detail });
  });
}

for (const [description, change, detail] of [...MISSING_FIELD_ROWS, ...EXTRA_FIELD_ROWS, ...WRONG_TYPE_ROWS]) {
  test(`should refuse a proof with ${description} as invalid with detail ${detail}`, () => {
    assert.deepEqual(mutated(change), { state: "invalid", detail });
  });
}

for (const [, description, change, detail] of DOMAIN_ROWS) {
  test(`should refuse a proof with ${description} as invalid with detail ${detail}`, () => {
    assert.deepEqual(mutated(change), { state: "invalid", detail });
  });
}

test("should have a domain row for every field of the schema, a field of a single file state under its state", () => {
  const fileStates = Object.entries(INTERNAL_REVIEW_FIELDS.file);
  const inEveryState = (field) => fileStates.every(([, fields]) => fields.includes(field));
  const fields = new Set([
    ...INTERNAL_REVIEW_FIELDS.root,
    ...INTERNAL_REVIEW_FIELDS.entry.required,
    ...INTERNAL_REVIEW_FIELDS.entry.optional,
    ...fileStates.flatMap(([state, stateFields]) => stateFields.map((field) => (inEveryState(field) ? field : `${state}.${field}`))),
  ]);
  assert.deepEqual([...fields].filter((field) => !DOMAIN_ROWS.some(([covered]) => covered === field)), []);
});

const NOW = new Date("2026-12-03T14:00:00.000Z");
const PRESENT = { path: "src/a.js", state: "present", sha256: "a".repeat(64), oid: OID40 };
const DELETED = { path: "src/b.js", state: "deleted" };
const reviewed = (facts) => decideReviewed({ taskId: "P1.2", reviewer: "mgr-review", reason: undefined, now: NOW, previous: [], files: [PRESENT], ...facts });

test("should record a new entry with the files ordered by path and the instant given", () => {
  assert.deepEqual(reviewed({ files: [PRESENT, DELETED, { path: "lib", state: "submodule", commit: OID64 }] }), {
    outcome: "recorded",
    reasons: [],
    entry: { task: "P1.2", reviewer: "mgr-review", at: NOW.toISOString(), files: [{ path: "lib", state: "submodule", commit: OID64 }, PRESENT, DELETED] },
  });
});

test("should record a degraded entry with the reason without the spaces at its ends", () => {
  assert.deepEqual(reviewed({ reviewer: "degraded", reason: "  no isolation  " }).entry.reason, "no isolation");
});

for (const reason of [undefined, "", "   "]) {
  test(`should refuse degraded-needs-reason when the degraded reason is ${JSON.stringify(reason)}`, () => {
    assert.deepEqual(reviewed({ reviewer: "degraded", reason }), { outcome: "refused", reasons: [{ code: "degraded-needs-reason" }] });
  });
}

test("should refuse nothing-changed when no path changed", () => {
  assert.deepEqual(reviewed({ files: [] }), { outcome: "refused", reasons: [{ code: "nothing-changed" }] });
});

test("should be unchanged when the new entry equals the last one but for the instant, whatever the order of the keys", () => {
  const last = { at: "2026-12-01T00:00:00.000Z", files: [{ oid: OID40, sha256: "a".repeat(64), state: "present", path: "src/a.js" }], reviewer: "mgr-review", task: "P1.2" };
  assert.equal(reviewed({ previous: [last] }).outcome, "unchanged");
});

test("should refuse degraded-needs-reason before nothing-changed when both apply", () => {
  assert.deepEqual(reviewed({ reviewer: "degraded", reason: " ", files: [] }), { outcome: "refused", reasons: [{ code: "degraded-needs-reason" }] });
});

for (const [reviewer, reason, expected] of [
  ["mgr-review", undefined, []],
  ["degraded", "no isolation", []],
  ["degraded", " ", [{ code: "degraded-needs-reason" }]],
]) {
  test(`should give the reviewer refusals ${JSON.stringify(expected)} for ${reviewer} with the reason ${JSON.stringify(reason)}`, () => {
    assert.deepEqual(reviewerRefusals({ reviewer, reason }), expected);
  });
}

const lastWith = (change) => ({ task: "P1.2", reviewer: "mgr-review", at: "2026-12-01T00:00:00.000Z", files: [PRESENT], ...change });

for (const [description, previous, change] of [
  ["another task", [lastWith({})], { taskId: "P1.3" }],
  ["another file", [lastWith({})], { files: [DELETED] }],
  ["another oid", [lastWith({})], { files: [{ ...PRESENT, oid: OID64 }] }],
  ["another reviewer", [lastWith({})], { reviewer: "degraded", reason: "x" }],
  ["another reason", [lastWith({ reviewer: "degraded", reason: "x" })], { reviewer: "degraded", reason: "y" }],
  ["fewer files", [lastWith({ files: [PRESENT, DELETED] })], { files: [PRESENT] }],
  ["more files", [lastWith({})], { files: [PRESENT, DELETED] }],
  ["an older entry that is equal, the last one being another", [lastWith({}), lastWith({ task: "P1.3" })], {}],
]) {
  test(`should record when the new entry differs from the last one by ${description}`, () => {
    assert.equal(reviewed({ previous, ...change }).outcome, "recorded");
  });
}

test("should be unchanged when the last of several entries is equal, whatever the older ones are", () => {
  assert.equal(reviewed({ previous: [lastWith({ task: "P1.3" }), lastWith({})] }).outcome, "unchanged");
});

const entryOf = (...files) => ({ task: "P1.2", reviewer: "mgr-review", at: NOW.toISOString(), files });
const indexed = (path, oid, { mode = "100644", stage = 0 } = {}) => ({ kind: "indexed", mode, oid, stage, path });

const COMMIT_CHECK_CASES = [
  ["a stage 1 entry alone is index-unmerged",
    [entryOf(PRESENT)], [indexed("src/a.js", OID40, { stage: 1 })], "refused", [{ code: "index-unmerged", paths: ["src/a.js"] }]],
  ["a stage 3 entry alone is index-unmerged",
    [entryOf(PRESENT)], [indexed("src/a.js", OID40, { stage: 3 })], "refused", [{ code: "index-unmerged", paths: ["src/a.js"] }]],
  ["a path with no entry alone is uncovered",
    [entryOf(PRESENT)], [indexed("src/a.js", OID40), indexed("src/z.js", OID40)], "refused", [{ code: "uncovered", paths: ["src/z.js"] }]],
  ["the same oid with another sha256 is covered",
    [entryOf({ ...PRESENT, sha256: "f".repeat(64) })], [indexed("src/a.js", OID40)], "covered", []],
  ["another oid with the same sha256 is changed-after-review",
    [entryOf(PRESENT)], [indexed("src/a.js", OID64)], "refused", [{ code: "changed-after-review", paths: ["src/a.js"] }]],
  ["the most recent entry decides, not an older one that covers",
    [entryOf(PRESENT), entryOf({ ...PRESENT, oid: OID64 })], [indexed("src/a.js", OID40)], "refused", [{ code: "changed-after-review", paths: ["src/a.js"] }]],
  ["the most recent entry that lists the path decides, past a later one that does not list it",
    [entryOf(PRESENT), entryOf(DELETED)], [indexed("src/a.js", OID40)], "covered", []],
  ["a submodule with the same commit is covered",
    [entryOf({ path: "lib", state: "submodule", commit: OID40 })], [indexed("lib", OID40, { mode: "160000" })], "covered", []],
  ["a submodule with another commit is changed-after-review",
    [entryOf({ path: "lib", state: "submodule", commit: OID64 })], [indexed("lib", OID40, { mode: "160000" })], "refused", [{ code: "changed-after-review", paths: ["lib"] }]],
  ["a submodule recorded as present with its commit as oid is changed-after-review",
    [entryOf({ ...PRESENT, path: "lib" })], [indexed("lib", OID40, { mode: "160000" })], "refused", [{ code: "changed-after-review", paths: ["lib"] }]],
  ["a removal recorded as deleted is covered",
    [entryOf(DELETED)], [{ kind: "removed", path: "src/b.js" }], "covered", []],
  ["a removal recorded as present is changed-after-review",
    [entryOf({ ...PRESENT, path: "src/b.js" })], [{ kind: "removed", path: "src/b.js" }], "refused", [{ code: "changed-after-review", paths: ["src/b.js"] }]],
  ["a file recorded as deleted and staged is changed-after-review",
    [entryOf({ ...DELETED, path: "src/a.js" })], [indexed("src/a.js", OID40)], "refused", [{ code: "changed-after-review", paths: ["src/a.js"] }]],
  ["a stage 2 entry is index-unmerged, before any coverage",
    [], [indexed("src/a.js", OID40, { stage: 1 }), indexed("src/a.js", OID64, { stage: 2 }), indexed("src/c.js", OID40)], "refused", [{ code: "index-unmerged", paths: ["src/a.js"] }]],
  ["uncovered and changed-after-review come out together",
    [entryOf(PRESENT)], [indexed("src/z.js", OID40), indexed("src/a.js", OID64)], "refused",
    [{ code: "uncovered", paths: ["src/z.js"] }, { code: "changed-after-review", paths: ["src/a.js"] }]],
  ["nothing staged is covered", [], [], "covered", []],
];

const CHECKED = {
  "a path with no entry alone is uncovered": ["src/a.js", "src/z.js"],
  "a stage 2 entry is index-unmerged, before any coverage": ["src/a.js", "src/c.js"],
  "uncovered and changed-after-review come out together": ["src/a.js", "src/z.js"],
  "nothing staged is covered": [],
};

for (const [description, entries, staged, outcome, reasons] of COMMIT_CHECK_CASES) {
  test(`should decide that ${description}`, () => {
    const decided = decideCommitCheck({ entries, staged });
    assert.deepEqual([decided.outcome, decided.reasons], [outcome, reasons]);
    assert.deepEqual(decided.checked, CHECKED[description] ?? staged.slice(0, 1).map((item) => item.path));
  });
}
