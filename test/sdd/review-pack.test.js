import { Buffer } from "node:buffer";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tempDir } from "../../scripts/lib/tmp.mjs";
import { changedSinceBase, citedLines, planReviewPack, renderReviewPack, writeReviewPack, writeSnapshot } from "../../src/sdd/review-pack.js";
import { parse } from "../../src/sdd/execution-parser.js";
import { DISK_QUERIES } from "../../src/sdd/local-copy.js";
import { failingAt } from "../helpers/disk-faults.js";
import { getMessages } from "../../src/core/messages.js";

const SLUG = "feat-x";
const TASK = "P1.1";
const COMMIT = "c0ffee".padEnd(40, "0");
const MOVED_COMMIT = "c1ff".padEnd(40, "0");
const sha256 = (content) => createHash("sha256").update(content).digest("hex");

function repositoryWith(files) {
  const root = tempDir("mgr-pack-");
  for (const [filePath, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, filePath)), { recursive: true });
    writeFileSync(path.join(root, filePath), content);
  }
  return root;
}

function gitPort({
  dirty = [],
  repo = true,
  head = { found: true, commit: COMMIT },
  status = { ok: true, files: dirty.map((name) => Buffer.from(name)) },
  tree = { ok: true, entries: [] },
  blobs = {},
  objectsOk = true,
  committed = { ok: true, files: [] },
  calls = { objects: [] },
  checkout = (cwd) => ({ ok: true, toplevel: cwd, commit: COMMIT }),
}) {
  return {
    isRepo: () => repo,
    head: () => head,
    submoduleHead: checkout,
    dirty: () => status,
    treeAt: () => tree,
    objects: (_root, oids) => {
      calls.objects.push(oids);
      return { ok: objectsOk, objects: oids.map((oid) => blobs[oid]) };
    },
    filesSince: () => committed,
  };
}

function treeWith(files) {
  const entries = [];
  const blobs = {};
  for (const [filePath, content] of Object.entries(files)) {
    const oid = `oid-${filePath}`;
    entries.push({ mode: "100644", type: "blob", oid, path: Buffer.from(filePath) });
    blobs[oid] = { oid, found: true, type: "blob", content: Buffer.from(content) };
  }
  return { tree: { ok: true, entries }, blobs };
}

const planWith = (files, id = TASK) => ({ tasks: [{ id, files }] });

function changedWith({
  root = repositoryWith({}),
  slug = SLUG,
  task = TASK,
  plan = planWith([]),
  execution = parse(""),
  git = gitPort({}),
} = {}) {
  return changedSinceBase({ root, slug, task, plan, execution, git });
}

const changedEntry = (filePath, { declared = false, state = "modified", binary = false, before = "", after = "" } = {}) => ({
  path: filePath,
  declared,
  state,
  binary,
  before: Buffer.from(before),
  after: Buffer.from(after),
});

const logWith = (blocks) => parse(blocks.map(([id, files]) => `## ${id} — title\n- **files:** ${files}\n`).join("\n"));

const cacheDirOf = (root) => path.join(root, ".specs-cache", SLUG, "review");

function diskRefusing(writeError) {
  return {
    existsSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    rmSync,
    writeFileSync: () => {
      throw writeError;
    },
  };
}

test("should write the manifest and a copy of each present dirty file", () => {
  const content = "const a = 1;\n";
  const root = repositoryWith({ "src/a.js": content });
  const result = writeSnapshot({ root, slug: SLUG, task: TASK, git: gitPort({ dirty: ["src/a.js"] }) });
  assert.equal(result.state, "written");
  assert.deepEqual(result.files, [{ path: "src/a.js", state: "present", sha256: sha256(content) }]);
  assert.equal(readFileSync(path.join(cacheDirOf(root), "snapshot", "src", "a.js"), "utf8"), content);
  const manifest = JSON.parse(readFileSync(path.join(cacheDirOf(root), "snapshot.json"), "utf8"));
  assert.deepEqual(manifest, {
    schemaVersion: 1,
    task: TASK,
    head: COMMIT,
    files: [{ path: "src/a.js", state: "present", sha256: sha256(content) }],
  });
});

test("should record a removed file as deleted with no hash and no copy", () => {
  const root = repositoryWith({});
  const result = writeSnapshot({ root, slug: SLUG, task: TASK, git: gitPort({ dirty: ["src/gone.js"] }) });
  assert.equal(result.state, "written");
  assert.deepEqual(result.files, [{ path: "src/gone.js", state: "deleted", sha256: null }]);
  assert.equal(existsSync(path.join(cacheDirOf(root), "snapshot", "src", "gone.js")), false);
});

test("should replace the previous snapshot so a file clean now keeps no old copy", () => {
  const root = repositoryWith({ "src/a.js": "a\n", "src/old.js": "old\n" });
  writeSnapshot({ root, slug: SLUG, task: "P1.1", git: gitPort({ dirty: ["src/a.js", "src/old.js"] }) });
  const result = writeSnapshot({ root, slug: SLUG, task: "P1.2", git: gitPort({ dirty: ["src/a.js"] }) });
  assert.equal(result.state, "written");
  assert.equal(existsSync(path.join(cacheDirOf(root), "snapshot", "src", "old.js")), false);
  assert.equal(existsSync(path.join(cacheDirOf(root), "snapshot", "src", "a.js")), true);
});

test("should leave specs and the cache out of the snapshot", () => {
  const root = repositoryWith({ "src/a.js": "a\n" });
  const dirty = ["specs/feat-x/03-spec.md", ".specs-cache/feat-x/review/snapshot.json", "src/a.js"];
  const result = writeSnapshot({ root, slug: SLUG, task: TASK, git: gitPort({ dirty }) });
  assert.equal(result.state, "written");
  assert.deepEqual(result.files.map((entry) => entry.path), ["src/a.js"]);
  assert.equal(existsSync(path.join(cacheDirOf(root), "snapshot", "specs")), false);
});

test("should leave out a dirty path named exactly like the cache folder", () => {
  const root = repositoryWith({ "src/a.js": "a\n" });
  const result = writeSnapshot({ root, slug: SLUG, task: TASK, git: gitPort({ dirty: [".specs-cache", "src/a.js"] }) });
  assert.equal(result.state, "written");
  assert.deepEqual(result.files.map((entry) => entry.path), ["src/a.js"]);
});

test("should skip the snapshot when the folder is not a git repository", () => {
  const root = repositoryWith({ "a.js": "a\n" });
  const result = writeSnapshot({ root, slug: SLUG, task: TASK, git: gitPort({ repo: false, dirty: ["a.js"] }) });
  assert.deepEqual(result, { state: "skipped", reason: "not-a-git-repo" });
  assert.equal(existsSync(path.join(root, ".specs-cache")), false);
});

test("should fail with the error code when the disk write is refused", () => {
  const root = repositoryWith({ "src/a.js": "a\n" });
  const result = writeSnapshot({
    root,
    slug: SLUG,
    task: TASK,
    git: gitPort({ dirty: ["src/a.js"] }),
    fs: diskRefusing(Object.assign(new Error("denied"), { code: "EACCES" })),
  });
  assert.deepEqual(result, { state: "failed", code: "EACCES" });
});

test("should fail with write-failed when the disk write throws an error without a code", () => {
  const root = repositoryWith({ "src/a.js": "a\n" });
  const result = writeSnapshot({
    root,
    slug: SLUG,
    task: TASK,
    git: gitPort({ dirty: ["src/a.js"] }),
    fs: diskRefusing(new Error("x")),
  });
  assert.deepEqual(result, { state: "failed", code: "write-failed" });
});

test("should fail with git-status when the dirty paths cannot be read", () => {
  const root = repositoryWith({});
  const result = writeSnapshot({ root, slug: SLUG, task: TASK, git: gitPort({ status: { ok: false } }) });
  assert.deepEqual(result, { state: "failed", code: "git-status" });
});

test("should fail with no-head when the repository has no commit yet", () => {
  const root = repositoryWith({});
  const result = writeSnapshot({ root, slug: SLUG, task: TASK, git: gitPort({ head: { found: false } }) });
  assert.deepEqual(result, { state: "failed", code: "no-head" });
});

test("should refuse the whole snapshot when a dirty path climbs out of the repository", () => {
  const root = repositoryWith({ "src/a.js": "a\n" });
  const result = writeSnapshot({
    root,
    slug: SLUG,
    task: TASK,
    git: gitPort({ dirty: ["src/a.js", "../outside.js"] }),
  });
  assert.deepEqual(result, { state: "failed", code: "path-unsafe" });
  assert.equal(existsSync(path.join(root, ".specs-cache")), false);
});

for (const linked of [".specs-cache", `.specs-cache/${SLUG}`, `.specs-cache/${SLUG}/review`, `.specs-cache/${SLUG}/review/snapshot`]) {
  test(`should refuse the snapshot and leave the target alone when ${linked} is a link`, () => {
    const root = repositoryWith({ "src/a.js": "a\n" });
    const outside = tempDir("mgr-snapshot-outside-");
    const kept = path.join(outside, "snapshot.json");
    writeFileSync(kept, "keep\n");
    mkdirSync(path.dirname(path.join(root, linked)), { recursive: true });
    symlinkSync(outside, path.join(root, linked));
    const result = writeSnapshot({ root, slug: SLUG, task: TASK, git: gitPort({ dirty: ["src/a.js"] }) });
    assert.deepEqual(result, { state: "failed", code: "path-unsafe" });
    assert.equal(readFileSync(kept, "utf8"), "keep\n");
  });
}

test("should refuse a slug that climbs out of the cache folder", () => {
  const root = repositoryWith({ "src/a.js": "a\n" });
  const result = writeSnapshot({ root, slug: "../outside", task: TASK, git: gitPort({ dirty: ["src/a.js"] }) });
  assert.deepEqual(result, { state: "failed", code: "path-unsafe" });
  assert.equal(existsSync(path.join(root, ".specs-cache")), false);
});

test("should list only the changes made after the snapshot, against the snapshot copy", () => {
  const root = repositoryWith({ "src/a.js": "a1\n", "src/b.js": "b-new\n" });
  writeSnapshot({ root, slug: SLUG, task: "P1.1", git: gitPort({ dirty: ["src/a.js"] }) });
  const result = changedWith({
    root,
    task: "P1.2",
    plan: planWith(["src/b.js"], "P1.2"),
    git: gitPort({
      dirty: ["src/a.js", "src/b.js", "specs/feat-x/03-spec.md", ".specs-cache/feat-x/review/snapshot.json"],
      ...treeWith({ "src/a.js": "a0\n", "src/b.js": "b-old\n" }),
    }),
  });
  assert.deepEqual(result, {
    state: "listed",
    base: { kind: "snapshot", task: "P1.1", head: COMMIT },
    changed: [changedEntry("src/b.js", { declared: true, before: "b-old\n", after: "b-new\n" })],
    overlapping: [],
  });
});

test("should mark a changed file outside the task files as undeclared", () => {
  const root = repositoryWith({ "src/c.js": "c-new\n" });
  const result = changedWith({
    root,
    task: "P1.2",
    plan: planWith(["src/b.js"], "P1.2"),
    git: gitPort({ dirty: ["src/c.js"], ...treeWith({ "src/c.js": "c-old\n" }) }),
  });
  assert.equal(result.state, "listed");
  assert.deepEqual(result.changed, [changedEntry("src/c.js", { before: "c-old\n", after: "c-new\n" })]);
});

test("should count a file committed after the snapshot when it differs from the snapshot head", () => {
  const root = repositoryWith({ "src/d.js": "d-new\n" });
  writeSnapshot({ root, slug: SLUG, task: "P1.1", git: gitPort({}) });
  const result = changedWith({
    root,
    task: "P1.2",
    plan: planWith(["src/d.js"], "P1.2"),
    git: gitPort({
      head: { found: true, commit: MOVED_COMMIT },
      committed: { ok: true, files: [Buffer.from("src/d.js")] },
      ...treeWith({ "src/d.js": "d-old\n" }),
    }),
  });
  assert.deepEqual(result, {
    state: "listed",
    base: { kind: "snapshot", task: "P1.1", head: COMMIT },
    changed: [changedEntry("src/d.js", { declared: true, before: "d-old\n", after: "d-new\n" })],
    overlapping: [],
  });
});

test("should use the head commit as base when the block has no snapshot yet", () => {
  const root = repositoryWith({ "src/a.js": "a1\n", "src/same.js": "s\n" });
  const result = changedWith({
    root,
    git: gitPort({ dirty: ["src/a.js", "src/same.js"], ...treeWith({ "src/a.js": "a0\n", "src/same.js": "s\n" }) }),
  });
  assert.deepEqual(result, {
    state: "listed",
    base: { kind: "head", commit: COMMIT },
    changed: [changedEntry("src/a.js", { before: "a0\n", after: "a1\n" })],
    overlapping: [],
  });
});

test("should report a removed file and a new file, and no path missing from both sides", () => {
  const root = repositoryWith({ "src/new.js": "n\n" });
  const result = changedWith({
    root,
    git: gitPort({
      dirty: ["src/gone.js", "src/new.js", "src/never.js"],
      ...treeWith({ "src/gone.js": "g\n" }),
    }),
  });
  assert.deepEqual(result.changed, [
    changedEntry("src/gone.js", { state: "deleted", before: "g\n" }),
    changedEntry("src/new.js", { state: "added", after: "n\n" }),
  ]);
});

test("should report a file recreated after the snapshot recorded it as deleted", () => {
  const root = repositoryWith({ "src/keep.js": "k\n" });
  writeSnapshot({ root, slug: SLUG, task: "P1.1", git: gitPort({ dirty: ["src/old.js"] }) });
  writeFileSync(path.join(root, "src/old.js"), "o\n");
  const result = changedWith({
    root,
    task: "P1.2",
    plan: planWith(["src/old.js"], "P1.2"),
    git: gitPort({ dirty: ["src/old.js"], ...treeWith({}) }),
  });
  assert.deepEqual(result, {
    state: "listed",
    base: { kind: "snapshot", task: "P1.1", head: COMMIT },
    changed: [changedEntry("src/old.js", { declared: true, state: "added", after: "o\n" })],
    overlapping: [],
  });
});

const CLEAN_AGAIN = [
  { change: "removes the file the snapshot kept", inSnapshot: "a1\n", after: null, expected: { state: "deleted", before: "a1\n" } },
  { change: "returns the file to the base commit", inSnapshot: "a1\n", after: "a0\n", expected: { before: "a1\n", after: "a0\n" } },
  { change: "restores the file the snapshot recorded as deleted", inSnapshot: null, after: "a0\n", expected: { state: "added", after: "a0\n" } },
];
for (const { change, inSnapshot, after, expected } of CLEAN_AGAIN) {
  test(`should report a path that is clean again in git when the task ${change}`, () => {
    const root = repositoryWith(inSnapshot === null ? {} : { "a.js": inSnapshot });
    writeSnapshot({ root, slug: SLUG, task: "P1.1", git: gitPort({ dirty: ["a.js"] }) });
    if (after === null) rmSync(path.join(root, "a.js"));
    else writeFileSync(path.join(root, "a.js"), after);
    const result = changedWith({ root, task: "P1.2", plan: planWith([], "P1.2"), git: gitPort({}) });
    assert.deepEqual(result.changed, [changedEntry("a.js", expected)]);
  });
}

test("should list a changed file whose name is valid UTF-8 outside ASCII", () => {
  const root = repositoryWith({ "src/ação.js": "a-new\n" });
  const result = changedWith({
    root,
    git: gitPort({ dirty: ["src/ação.js"], ...treeWith({ "src/ação.js": "a-old\n" }) }),
  });
  assert.deepEqual(result.changed, [changedEntry("src/ação.js", { before: "a-old\n", after: "a-new\n" })]);
});

test("should keep a file with UTF-8 non-ASCII content as text", () => {
  const root = repositoryWith({ "src/a.js": "ação\n" });
  const result = changedWith({
    root,
    git: gitPort({ dirty: ["src/a.js"], ...treeWith({ "src/a.js": "acao\n" }) }),
  });
  assert.deepEqual(result.changed, [changedEntry("src/a.js", { before: "acao\n", after: "ação\n" })]);
});

test("should mark a changed file with a NUL byte as binary", () => {
  const root = repositoryWith({ "src/data.bin": Buffer.from([0x61, 0x00, 0x62]) });
  const result = changedWith({
    root,
    git: gitPort({ dirty: ["src/data.bin"], ...treeWith({ "src/data.bin": "ab\n" }) }),
  });
  assert.deepEqual(result.changed, [changedEntry("src/data.bin", { binary: true, before: "ab\n", after: Buffer.from([0x61, 0x00, 0x62]) })]);
});

test("should mark a changed file outside UTF-8 as binary", () => {
  const root = repositoryWith({ "src/latin.txt": Buffer.from([0x61, 0xff]) });
  const result = changedWith({
    root,
    git: gitPort({ dirty: ["src/latin.txt"], ...treeWith({ "src/latin.txt": "a\n" }) }),
  });
  assert.deepEqual(result.changed, [changedEntry("src/latin.txt", { binary: true, before: "a\n", after: Buffer.from([0x61, 0xff]) })]);
});

test("should mark a file with a truncated multibyte sequence as binary", () => {
  const root = repositoryWith({ "src/cut.txt": Buffer.from([0x61, 0xc3]) });
  const result = changedWith({
    root,
    git: gitPort({ dirty: ["src/cut.txt"], ...treeWith({ "src/cut.txt": "a\n" }) }),
  });
  assert.deepEqual(result.changed, [changedEntry("src/cut.txt", { binary: true, before: "a\n", after: Buffer.from([0x61, 0xc3]) })]);
});

test("should mark a text file binary when its base version was binary", () => {
  const root = repositoryWith({ "src/a.js": "a-new\n" });
  const result = changedWith({
    root,
    git: gitPort({ dirty: ["src/a.js"], ...treeWith({ "src/a.js": Buffer.from([0x61, 0x00]) }) }),
  });
  assert.deepEqual(result.changed, [changedEntry("src/a.js", { binary: true, before: Buffer.from([0x61, 0x00]), after: "a-new\n" })]);
});

test("should report a deleted file whose base was binary as deleted and binary", () => {
  const root = repositoryWith({});
  const result = changedWith({
    root,
    git: gitPort({ dirty: ["src/gone.bin"], ...treeWith({ "src/gone.bin": Buffer.from([0x61, 0x00]) }) }),
  });
  assert.deepEqual(result.changed, [changedEntry("src/gone.bin", { state: "deleted", binary: true, before: Buffer.from([0x61, 0x00]) })]);
});

test("should report a new binary file as added and binary", () => {
  const root = repositoryWith({ "src/new.bin": Buffer.from([0x00, 0x01]) });
  const result = changedWith({ root, git: gitPort({ dirty: ["src/new.bin"] }) });
  assert.deepEqual(result.changed, [changedEntry("src/new.bin", { state: "added", binary: true, after: Buffer.from([0x00, 0x01]) })]);
});

const OVERLAP_TASK = "P1.2";
const overlapWith = (execution, git = gitPort({ dirty: ["src/a.js"], ...treeWith({ "src/a.js": "a0\n" }) })) =>
  changedWith({ root: repositoryWith({ "src/a.js": "a1\n" }), task: OVERLAP_TASK, plan: planWith([], OVERLAP_TASK), execution, git });

test("should list the task of the log whose files touch a changed path on a head base", () => {
  const result = overlapWith(logWith([["P1.1", "[src/a.js]"]]));
  assert.equal(result.base.kind, "head");
  assert.deepEqual(result.overlapping, ["P1.1"]);
});

test("should leave out a task of the log whose files touch no changed path", () => {
  assert.deepEqual(overlapWith(logWith([["P1.1", "[src/z.js]"]])).overlapping, []);
});

test("should leave out the requested task even when its own files touch a changed path", () => {
  assert.deepEqual(overlapWith(logWith([["P1.2", "[src/a.js]"]])).overlapping, []);
});

test("should list a task with two blocks in the log once", () => {
  const execution = logWith([["P1.1", "[src/a.js]"], ["P1.1", "[src/a.js]"]]);
  assert.deepEqual(overlapWith(execution).overlapping, ["P1.1"]);
});

test("should list the overlapping tasks in the order of the log, with or without brackets", () => {
  const execution = logWith([["P1.3", "[src/a.js]"], ["P1.1", "src/a.js"]]);
  assert.deepEqual(overlapWith(execution).overlapping, ["P1.3", "P1.1"]);
});

test("should match an annotated files field through the path tokens it names", () => {
  const git = gitPort({ dirty: ["test/c.js"], ...treeWith({ "test/c.js": "c0\n" }) });
  const execution = logWith([["P1.1", "src/a.js, test/b.js (and one entry in test/c.js, H-8 b)"]]);
  const result = changedWith({
    root: repositoryWith({ "test/c.js": "c1\n" }),
    task: OVERLAP_TASK,
    plan: planWith([], OVERLAP_TASK),
    execution,
    git,
  });
  assert.deepEqual(result.overlapping, ["P1.1"]);
});

test("should not match a files field that only holds a path as part of a longer token", () => {
  const execution = logWith([["P1.1", "[src/a.js.bak] `lib/src/a.js`"]]);
  assert.deepEqual(overlapWith(execution).overlapping, []);
});

test("should leave out a task of the log that declares no files", () => {
  assert.deepEqual(overlapWith(parse("## P1.1 — title\n")).overlapping, []);
});

test("should give no overlapping task on a snapshot base even when the log touches a changed path", () => {
  const root = repositoryWith({ "src/a.js": "a2\n" });
  writeSnapshot({ root, slug: SLUG, task: "P1.1", git: gitPort({ dirty: ["src/a.js"] }) });
  writeFileSync(path.join(root, "src/a.js"), "a3\n");
  const result = changedWith({
    root,
    task: OVERLAP_TASK,
    plan: planWith(["src/a.js"], OVERLAP_TASK),
    execution: logWith([["P1.1", "[src/a.js]"]]),
    git: gitPort({ dirty: ["src/a.js"] }),
  });
  assert.equal(result.base.kind, "snapshot");
  assert.deepEqual(result.overlapping, []);
});

test("should fail with git-failed no-head when the repository has no commit yet", () => {
  assert.deepEqual(changedWith({ git: gitPort({ head: { found: false } }) }), {
    state: "failed",
    code: "git-failed",
    cause: "no-head",
  });
});

test("should fail with git-failed git-status when the dirty paths cannot be read", () => {
  assert.deepEqual(changedWith({ git: gitPort({ status: { ok: false } }) }), {
    state: "failed",
    code: "git-failed",
    cause: "git-status",
  });
});

test("should fail with git-failed git-diff when the diff since the snapshot head cannot be read", () => {
  const root = repositoryWith({});
  writeSnapshot({ root, slug: SLUG, task: "P1.1", git: gitPort({}) });
  const git = gitPort({ head: { found: true, commit: MOVED_COMMIT }, committed: { ok: false } });
  assert.deepEqual(changedWith({ root, task: "P1.2", plan: planWith([], "P1.2"), git }), { state: "failed", code: "git-failed", cause: "git-diff" });
});

test("should fail with git-failed git-tree when the tree of the base commit cannot be read", () => {
  assert.deepEqual(changedWith({ git: gitPort({ dirty: ["src/a.js"], tree: { ok: false } }) }), {
    state: "failed",
    code: "git-failed",
    cause: "git-tree",
  });
});

test("should fail with git-failed blob-unreadable when the base object cannot be read", () => {
  const git = gitPort({ dirty: ["src/a.js"], ...treeWith({ "src/a.js": "a0\n" }), objectsOk: false });
  assert.deepEqual(changedWith({ git }), { state: "failed", code: "git-failed", cause: "blob-unreadable" });
});

test("should fail with git-failed blob-unreadable when the base object is missing from the repository", () => {
  const git = gitPort({
    dirty: ["src/a.js"],
    ...treeWith({ "src/a.js": "a0\n" }),
    blobs: { "oid-src/a.js": { oid: "oid-src/a.js", found: false } },
  });
  assert.deepEqual(changedWith({ git }), { state: "failed", code: "git-failed", cause: "blob-unreadable" });
});

test("should fail with git-failed blob-unreadable when the base object is not a blob", () => {
  const git = gitPort({
    dirty: ["src/a.js"],
    ...treeWith({ "src/a.js": "a0\n" }),
    blobs: { "oid-src/a.js": { oid: "oid-src/a.js", found: true, type: "tree", content: Buffer.alloc(0) } },
  });
  assert.deepEqual(changedWith({ git }), { state: "failed", code: "git-failed", cause: "blob-unreadable" });
});

test("should fail with unknown-task when the task is not in the plan", () => {
  assert.deepEqual(changedWith({ task: "P1.9", plan: planWith([], "P1.1") }), {
    state: "failed",
    code: "unknown-task",
  });
});

test("should fail with path-unsafe when a dirty path climbs out of the repository", () => {
  assert.deepEqual(changedWith({ git: gitPort({ dirty: ["../outside.js"] }) }), { state: "failed", code: "path-unsafe" });
});

test("should fail with path-unsafe when the slug climbs out of the cache folder", () => {
  assert.deepEqual(changedWith({ slug: "../outside" }), { state: "failed", code: "path-unsafe" });
});

test("should fail with path-not-regular when a dirty path is a directory on disk", () => {
  const root = repositoryWith({});
  mkdirSync(path.join(root, "src", "folder"), { recursive: true });
  assert.deepEqual(changedWith({ root, git: gitPort({ dirty: ["src/folder"] }) }), {
    state: "failed",
    code: "path-not-regular",
  });
});

test("should fail with path-not-regular when a snapshot copy is no longer a regular file", () => {
  const root = repositoryWith({ "src/a.js": "a0\n" });
  writeSnapshot({ root, slug: SLUG, task: "P1.1", git: gitPort({ dirty: ["src/a.js"] }) });
  rmSync(path.join(cacheDirOf(root), "snapshot", "src", "a.js"));
  mkdirSync(path.join(cacheDirOf(root), "snapshot", "src", "a.js"));
  const result = changedWith({
    root,
    task: "P1.2",
    plan: planWith(["src/a.js"], "P1.2"),
    git: gitPort({ dirty: ["src/a.js"] }),
  });
  assert.deepEqual(result, { state: "failed", code: "path-not-regular" });
});

test("should fail with path-not-utf8 when a committed name is not UTF-8", () => {
  const root = repositoryWith({});
  writeSnapshot({ root, slug: SLUG, task: "P1.1", git: gitPort({}) });
  const committed = { ok: true, files: [Buffer.from([0x73, 0xff])] };
  const git = gitPort({ head: { found: true, commit: MOVED_COMMIT }, committed });
  assert.deepEqual(changedWith({ root, task: "P1.2", plan: planWith([], "P1.2"), git }), { state: "failed", code: "path-not-utf8" });
});

test("should not refuse a committed name that is not UTF-8 under specs", () => {
  const root = repositoryWith({});
  writeSnapshot({ root, slug: SLUG, task: "P1.1", git: gitPort({}) });
  const committed = { ok: true, files: [Buffer.concat([Buffer.from("specs/"), Buffer.from([0xff])])] };
  const git = gitPort({ head: { found: true, commit: MOVED_COMMIT }, committed });
  assert.deepEqual(changedWith({ root, task: "P1.2", plan: planWith([], "P1.2"), git }), {
    state: "listed",
    base: { kind: "snapshot", task: "P1.1", head: COMMIT },
    changed: [],
    overlapping: [],
  });
});

test("should fail with path-not-utf8 when a dirty name is not UTF-8", () => {
  const status = { ok: true, files: [Buffer.from([0x73, 0xff])] };
  assert.deepEqual(changedWith({ git: gitPort({ status }) }), { state: "failed", code: "path-not-utf8" });
});

test("should refuse the snapshot with path-not-utf8 when a dirty name is not UTF-8", () => {
  const root = repositoryWith({});
  const status = { ok: true, files: [Buffer.from([0x73, 0xff])] };
  const result = writeSnapshot({ root, slug: SLUG, task: TASK, git: gitPort({ status }) });
  assert.deepEqual(result, { state: "failed", code: "path-not-utf8" });
  assert.equal(existsSync(path.join(root, ".specs-cache")), false);
});

test("should not refuse the snapshot for a dirty name that is not UTF-8 under specs", () => {
  const root = repositoryWith({ "src/a.js": "a\n" });
  const bad = Buffer.concat([Buffer.from("specs/"), Buffer.from([0xff])]);
  const status = { ok: true, files: [bad, Buffer.from("src/a.js")] };
  const result = writeSnapshot({ root, slug: SLUG, task: TASK, git: gitPort({ status }) });
  assert.deepEqual(result.files.map((entry) => entry.path), ["src/a.js"]);
});

test("should ignore a tree entry whose name is not UTF-8 without refusing", () => {
  const badName = Buffer.from([0x73, 0x72, 0x63, 0x2f, 0xff]);
  const tree = { ok: true, entries: [{ mode: "100644", type: "blob", oid: "oid-bad", path: badName }] };
  const root = repositoryWith({ "src/a.js": "a\n" });
  const result = changedWith({ root, git: gitPort({ dirty: ["src/a.js"], tree }) });
  assert.deepEqual(result.changed, [changedEntry("src/a.js", { state: "added", after: "a\n" })]);
});

test("should read the base blobs of two tree-based files with one objects call", () => {
  const root = repositoryWith({ "src/a.js": "a1\n", "src/b.js": "b1\n" });
  const calls = { objects: [] };
  const git = gitPort({
    dirty: ["src/a.js", "src/b.js"],
    ...treeWith({ "src/a.js": "a0\n", "src/b.js": "b0\n" }),
    calls,
  });
  const result = changedWith({ root, git });
  assert.equal(result.changed.length, 2);
  assert.deepEqual(calls.objects, [["oid-src/a.js", "oid-src/b.js"]]);
});

test("should make no objects call when no candidate comes from the tree", () => {
  const root = repositoryWith({ "src/new.js": "n\n" });
  const calls = { objects: [] };
  changedWith({ root, git: gitPort({ dirty: ["src/new.js"], calls }) });
  assert.deepEqual(calls.objects, []);
});

test("should fail with blob-unreadable when one of two requested blobs is missing", () => {
  const root = repositoryWith({ "src/a.js": "a1\n", "src/b.js": "b1\n" });
  const tree = treeWith({ "src/a.js": "a0\n", "src/b.js": "b0\n" });
  tree.blobs["oid-src/b.js"] = { oid: "oid-src/b.js", found: false };
  const git = gitPort({ dirty: ["src/a.js", "src/b.js"], ...tree });
  assert.deepEqual(changedWith({ root, git }), { state: "failed", code: "git-failed", cause: "blob-unreadable" });
});

test("should fail with path-not-regular when a dirty path is a symlink on disk", () => {
  const root = repositoryWith({ "src/real.js": "r\n" });
  symlinkSync(path.join(root, "src/real.js"), path.join(root, "src/link.js"));
  assert.deepEqual(changedWith({ root, git: gitPort({ dirty: ["src/link.js"] }) }), {
    state: "failed",
    code: "path-not-regular",
  });
});

test("should fail with path-not-regular when a dirty path is a dangling symlink on disk", () => {
  const root = repositoryWith({ "src/real.js": "r\n" });
  symlinkSync(path.join(root, "src/missing.js"), path.join(root, "src/link.js"));
  assert.deepEqual(changedWith({ root, git: gitPort({ dirty: ["src/link.js"] }) }), {
    state: "failed",
    code: "path-not-regular",
  });
});

test("should refuse the snapshot with path-not-regular when a dirty path is a symlink", () => {
  const root = repositoryWith({ "src/real.js": "r\n" });
  symlinkSync(path.join(root, "src/real.js"), path.join(root, "src/link.js"));
  const result = writeSnapshot({ root, slug: SLUG, task: TASK, git: gitPort({ dirty: ["src/link.js"] }) });
  assert.deepEqual(result, { state: "failed", code: "path-not-regular" });
  assert.equal(existsSync(path.join(root, ".specs-cache")), false);
});

test("should fail with path-not-regular when a snapshot copy is a symlink", () => {
  const root = repositoryWith({ "src/a.js": "a0\n", "src/real.js": "r\n" });
  writeSnapshot({ root, slug: SLUG, task: "P1.1", git: gitPort({ dirty: ["src/a.js"] }) });
  const copy = path.join(cacheDirOf(root), "snapshot", "src", "a.js");
  rmSync(copy);
  symlinkSync(path.join(root, "src/real.js"), copy);
  const result = changedWith({
    root,
    task: "P1.2",
    plan: planWith(["src/a.js"], "P1.2"),
    git: gitPort({ dirty: ["src/a.js"] }),
  });
  assert.deepEqual(result, { state: "failed", code: "path-not-regular" });
});

function snapshotManifest(root, manifest) {
  mkdirSync(cacheDirOf(root), { recursive: true });
  writeFileSync(path.join(cacheDirOf(root), "snapshot.json"), typeof manifest === "string" ? manifest : JSON.stringify(manifest));
}

const INVALID_SNAPSHOT = { state: "failed", code: "snapshot-invalid" };
const validManifest = (overrides = {}) => ({ schemaVersion: 1, task: "P1.1", head: COMMIT, files: [], ...overrides });

test("should fail with snapshot-invalid when snapshot.json does not parse", () => {
  const root = repositoryWith({});
  snapshotManifest(root, "{not json");
  assert.deepEqual(changedWith({ root, task: "P1.2", plan: planWith([], "P1.2") }), INVALID_SNAPSHOT);
});

test("should fail with snapshot-invalid when the snapshot has no head", () => {
  const root = repositoryWith({});
  snapshotManifest(root, validManifest({ head: undefined }));
  assert.deepEqual(changedWith({ root, task: "P1.2", plan: planWith([], "P1.2") }), INVALID_SNAPSHOT);
});

test("should fail with snapshot-invalid when the snapshot head is not a commit id", () => {
  const root = repositoryWith({});
  snapshotManifest(root, validManifest({ head: "not-a-commit" }));
  assert.deepEqual(changedWith({ root, task: "P1.2", plan: planWith([], "P1.2") }), INVALID_SNAPSHOT);
});

test("should fail with snapshot-invalid when the snapshot belongs to the requested task", () => {
  const root = repositoryWith({});
  snapshotManifest(root, validManifest({ task: "P1.2" }));
  assert.deepEqual(changedWith({ root, task: "P1.2", plan: planWith([], "P1.2") }), INVALID_SNAPSHOT);
});

test("should fail with snapshot-invalid when the snapshot files are not a list of entries", () => {
  const root = repositoryWith({});
  snapshotManifest(root, validManifest({ files: {} }));
  assert.deepEqual(changedWith({ root, task: "P1.2", plan: planWith([], "P1.2") }), INVALID_SNAPSHOT);
});

test("should fail with snapshot-invalid when a snapshot entry has no path", () => {
  const root = repositoryWith({});
  snapshotManifest(root, validManifest({ files: [{ state: "deleted" }] }));
  assert.deepEqual(changedWith({ root, task: "P1.2", plan: planWith([], "P1.2") }), INVALID_SNAPSHOT);
});

test("should fail with snapshot-invalid when the snapshot is not an object", () => {
  const root = repositoryWith({});
  snapshotManifest(root, "null");
  assert.deepEqual(changedWith({ root, task: "P1.2", plan: planWith([], "P1.2") }), INVALID_SNAPSHOT);
});

test("should check the task before any git call", () => {
  const git = new Proxy({}, {
    get: () => () => {
      throw new Error("git was called");
    },
  });
  assert.deepEqual(changedWith({ task: "P1.9", plan: planWith([], "P1.1"), git }), {
    state: "failed",
    code: "unknown-task",
  });
});

const treeEntry = (mode, type, filePath) => ({ mode, type, oid: `oid-${filePath}`, path: Buffer.from(filePath) });

test("should fail with path-not-regular and request no object when the base holds a submodule", () => {
  const root = repositoryWith({});
  const calls = { objects: [] };
  const tree = { ok: true, entries: [treeEntry("160000", "commit", "m")] };
  const result = changedWith({ root, git: gitPort({ dirty: ["m"], tree, calls }) });
  assert.deepEqual(result, { state: "failed", code: "path-not-regular" });
  assert.deepEqual(calls.objects, []);
});

test("should fail with path-not-regular when the base holds a symlink that is gone from the disk", () => {
  const root = repositoryWith({});
  const calls = { objects: [] };
  const tree = { ok: true, entries: [treeEntry("120000", "blob", "src/link.js")] };
  const result = changedWith({ root, git: gitPort({ dirty: ["src/link.js"], tree, calls }) });
  assert.deepEqual(result, { state: "failed", code: "path-not-regular" });
  assert.deepEqual(calls.objects, []);
});

test("should fail with git-failed git-tree when the base entry is neither a file nor a submodule", () => {
  const tree = { ok: true, entries: [treeEntry("040000", "tree", "src")] };
  const result = changedWith({ git: gitPort({ dirty: ["src"], tree }) });
  assert.deepEqual(result, { state: "failed", code: "git-failed", cause: "git-tree" });
});

test("should treat a dirty path under a regular file as deleted", () => {
  const root = repositoryWith({ "src/a.js": "a\n" });
  const git = gitPort({ dirty: ["src/a.js/x"], ...treeWith({ "src/a.js/x": "x\n" }) });
  assert.deepEqual(changedWith({ root, git }).changed, [changedEntry("src/a.js/x", { state: "deleted", before: "x\n" })]);
});

test("should propagate a disk error other than a missing path", () => {
  const root = repositoryWith({ "src/a.js": "a\n" });
  const denied = Object.assign(new Error("denied"), { code: "EACCES" });
  const fs = {
    existsSync,
    readFileSync,
    lstatSync: () => {
      throw denied;
    },
  };
  assert.throws(
    () => changedSinceBase({ root, slug: SLUG, task: TASK, plan: planWith([]), git: gitPort({ dirty: ["src/a.js"] }), fs }),
    { code: "EACCES" },
  );
});

test("should list a path the snapshot covers even when the base tree holds a symlink there", () => {
  const root = repositoryWith({ "src/l.js": "x0\n" });
  writeSnapshot({ root, slug: SLUG, task: "P1.1", git: gitPort({ dirty: ["src/l.js"] }) });
  writeFileSync(path.join(root, "src/l.js"), "x1\n");
  const tree = { ok: true, entries: [treeEntry("120000", "blob", "src/l.js")] };
  const result = changedWith({ root, task: "P1.2", plan: planWith([], "P1.2"), git: gitPort({ dirty: ["src/l.js"], tree }) });
  assert.equal(result.state, "listed");
  assert.deepEqual(result.changed.map((entry) => entry.path), ["src/l.js"]);
});

test("should request from the base only the blobs of the paths the snapshot does not cover", () => {
  const root = repositoryWith({ "src/a.js": "a1\n", "src/b.js": "b1\n" });
  writeSnapshot({ root, slug: SLUG, task: "P1.1", git: gitPort({ dirty: ["src/a.js"] }) });
  const calls = { objects: [] };
  const git = gitPort({
    dirty: ["src/a.js", "src/b.js"],
    ...treeWith({ "src/a.js": "a0\n", "src/b.js": "b0\n" }),
    calls,
  });
  changedWith({ root, task: "P1.2", plan: planWith([], "P1.2"), git });
  assert.deepEqual(calls.objects, [["oid-src/b.js"]]);
});

test("should fail with snapshot-invalid when the manifest says present and the copy is missing", () => {
  const root = repositoryWith({ "src/a.js": "a0\n" });
  writeSnapshot({ root, slug: SLUG, task: "P1.1", git: gitPort({ dirty: ["src/a.js"] }) });
  rmSync(path.join(cacheDirOf(root), "snapshot", "src", "a.js"));
  const result = changedWith({
    root,
    task: "P1.2",
    plan: planWith(["src/a.js"], "P1.2"),
    git: gitPort({ dirty: ["src/a.js"] }),
  });
  assert.deepEqual(result, INVALID_SNAPSHOT);
});

test("should fail with snapshot-invalid when the snapshot task is not text", () => {
  const root = repositoryWith({});
  snapshotManifest(root, validManifest({ task: 7 }));
  assert.deepEqual(changedWith({ root, task: "P1.2", plan: planWith([], "P1.2") }), INVALID_SNAPSHOT);
});

test("should fail with snapshot-invalid when the snapshot schema version is not 1", () => {
  const root = repositoryWith({});
  snapshotManifest(root, validManifest({ schemaVersion: 2 }));
  assert.deepEqual(changedWith({ root, task: "P1.2", plan: planWith([], "P1.2") }), INVALID_SNAPSHOT);
});

test("should fail with snapshot-invalid when a snapshot entry has a state other than present or deleted", () => {
  const root = repositoryWith({});
  snapshotManifest(root, validManifest({ files: [{ path: "src/a.js", state: "moved" }] }));
  assert.deepEqual(changedWith({ root, task: "P1.2", plan: planWith([], "P1.2") }), INVALID_SNAPSHOT);
});

test("should leave a cache name that is not UTF-8 out of the snapshot without refusing", () => {
  const root = repositoryWith({ "src/a.js": "a\n" });
  const bad = Buffer.concat([Buffer.from(".specs-cache/"), Buffer.from([0xff])]);
  const status = { ok: true, files: [bad, Buffer.from("src/a.js")] };
  const result = writeSnapshot({ root, slug: SLUG, task: TASK, git: gitPort({ status }) });
  assert.deepEqual(result.files.map((entry) => entry.path), ["src/a.js"]);
});

test("should list a file in the snapshot that the task changed again against the snapshot copy", () => {
  const root = repositoryWith({ "src/a.js": "a1\n", "src/b.js": "b1\n" });
  writeSnapshot({ root, slug: SLUG, task: "P1.1", git: gitPort({ dirty: ["src/a.js", "src/b.js"] }) });
  writeFileSync(path.join(root, "src/a.js"), "a2\n");
  const result = changedWith({
    root,
    task: "P1.2",
    plan: planWith(["src/a.js"], "P1.2"),
    git: gitPort({ dirty: ["src/a.js", "src/b.js"], ...treeWith({ "src/a.js": "a0\n", "src/b.js": "b0\n" }) }),
  });
  assert.deepEqual(result, {
    state: "listed",
    base: { kind: "snapshot", task: "P1.1", head: COMMIT },
    changed: [changedEntry("src/a.js", { declared: true, before: "a1\n", after: "a2\n" })],
    overlapping: [],
  });
});

const SPEC_FILE = "specs/feat-x/03-spec.md";
const citedSource = (text, file = SPEC_FILE) => ({ file, text });

test("should resolve a cited CA-n through its criterion line and the lines under it", () => {
  const sources = [citedSource("**CA-1:** the guard holds\nmore detail\n\n**CA-2:** other\n")];
  assert.deepEqual(citedLines("covers CA-1", sources), [
    { id: "CA-1", resolved: true, at: [{ file: SPEC_FILE, line: 1 }], lines: "**CA-1:** the guard holds\nmore detail" },
  ]);
});

test("should resolve a cited RN-n through the table row whose first cell is the ID", () => {
  const sources = [citedSource("| ID | rule |\n| --- | --- |\n| RN-1 | keep it |\n| RN-2 | other |\n\nend\n")];
  assert.deepEqual(citedLines("see RN-1", sources), [
    { id: "RN-1", resolved: true, at: [{ file: SPEC_FILE, line: 3 }], lines: "| RN-1 | keep it |" },
  ]);
});

test("should keep a table line that does not start with an ID in the block of a table row", () => {
  const sources = [citedSource("| RN-1 | keep it |\n| continues | here |\n\nend\n")];
  assert.deepEqual(citedLines("see RN-1", sources), [
    { id: "RN-1", resolved: true, at: [{ file: SPEC_FILE, line: 1 }], lines: "| RN-1 | keep it |\n| continues | here |" },
  ]);
});

test("should stop the block of a criterion at the next criterion when there is no blank line between them", () => {
  const sources = [citedSource("**CA-1:** one\n**CA-2:** two\n**CA-3:** three\n")];
  assert.deepEqual(citedLines("CA-2", sources), [
    { id: "CA-2", resolved: true, at: [{ file: SPEC_FILE, line: 2 }], lines: "**CA-2:** two" },
  ]);
});

test("should stop the block of a criterion at a table row that starts with another ID", () => {
  const sources = [citedSource("**CA-1:** one\n| RN-4 | rule |\n")];
  assert.deepEqual(citedLines("CA-1", sources), [
    { id: "CA-1", resolved: true, at: [{ file: SPEC_FILE, line: 1 }], lines: "**CA-1:** one" },
  ]);
});

test("should stop the block of a criterion at the next heading", () => {
  const sources = [citedSource("**CA-1:** one\nmore\n## Next\nafter\n")];
  assert.deepEqual(citedLines("CA-1", sources), [
    { id: "CA-1", resolved: true, at: [{ file: SPEC_FILE, line: 1 }], lines: "**CA-1:** one\nmore" },
  ]);
});

test("should copy the fenced lines under a criterion and keep going past the fence", () => {
  const sources = [citedSource("**CA-1:** run it\n```\nnpm test\n# not a heading\n**CA-9:** not a definition\n```\ntail\n\n**CA-2:** two\n")];
  assert.deepEqual(citedLines("CA-1", sources), [
    {
      id: "CA-1",
      resolved: true,
      at: [{ file: SPEC_FILE, line: 1 }],
      lines: "**CA-1:** run it\n```\nnpm test\n# not a heading\n**CA-9:** not a definition\n```\ntail",
    },
  ]);
});

test("should end a block at a bare hash or a tab separated heading and not at a hash glued to text", () => {
  assert.equal(citedLines("CA-1", [citedSource("**CA-1:** one\n#tag\n#\nafter\n")])[0].lines, "**CA-1:** one\n#tag");
  assert.equal(citedLines("CA-1", [citedSource("**CA-1:** one\n#\ttitle\n")])[0].lines, "**CA-1:** one");
});

test("should keep a blank line inside a fence in the block of a criterion", () => {
  const sources = [citedSource("**CA-1:** run\n```\na\n\nb\n```\ntail\n\nafter\n")];
  assert.deepEqual(citedLines("CA-1", sources)[0].lines, "**CA-1:** run\n```\na\n\nb\n```\ntail");
});

test("should resolve a criterion of a text with CRLF line endings and stop at the next criterion", () => {
  const sources = [citedSource("**CA-1:** one\r\nmore\r\n**CA-2:** two\r\n")];
  assert.deepEqual(citedLines("CA-1", sources), [
    { id: "CA-1", resolved: true, at: [{ file: SPEC_FILE, line: 1 }], lines: "**CA-1:** one\nmore" },
  ]);
});

test("should copy the original lines of a block, with the indentation they had", () => {
  const sources = [citedSource("**CA-1:** one\n    indented   \n")];
  assert.deepEqual(citedLines("CA-1", sources)[0].lines, "**CA-1:** one\n    indented   ");
});

test("should copy a block of a text with CRLF line endings without the carriage returns", () => {
  const sources = [citedSource("| RN-1 | one |\r\nmore\r\n\r\n| RN-2 | two |\r\n")];
  assert.deepEqual(citedLines("RN-1", sources)[0].lines, "| RN-1 | one |\nmore");
});

test("should run the block of a heading past blank lines to the next heading", () => {
  const sources = [citedSource("## DT-3 — title\n\nfirst paragraph\n\nsecond paragraph\n\n## DT-4 — next\n")];
  assert.deepEqual(citedLines("DT-3", sources), [
    {
      id: "DT-3",
      resolved: true,
      at: [{ file: SPEC_FILE, line: 1 }],
      lines: "## DT-3 — title\n\nfirst paragraph\n\nsecond paragraph",
    },
  ]);
});

test("should run the block of a heading to the end of the text when no heading follows", () => {
  const sources = [citedSource("## DT-3 — title\n\nbody\n")];
  assert.deepEqual(citedLines("DT-3", sources)[0].lines, "## DT-3 — title\n\nbody");
});

test("should not end the block of a heading at a line that looks like a heading inside a fence", () => {
  const sources = [citedSource("## DT-3 — title\n```\n# comment\n```\nafter\n# Next\n")];
  assert.deepEqual(citedLines("DT-3", sources)[0].lines, "## DT-3 — title\n```\n# comment\n```\nafter");
});

test("should not end the block of a heading at another definition line", () => {
  const sources = [citedSource("## DT-3 — title\n**CA-1:** one\n| RN-1 | rule |\n# Next\n")];
  assert.deepEqual(citedLines("DT-3", sources)[0].lines, "## DT-3 — title\n**CA-1:** one\n| RN-1 | rule |");
});

test("should recognize a heading indented by three spaces and not one indented by four", () => {
  const indented = citedLines("DT-3", [citedSource("   ## DT-3 — title\nbody\n")]);
  const code = citedLines("DT-3", [citedSource("    ## DT-3 — title\nbody\n")]);
  assert.equal(indented[0].resolved, true);
  assert.equal(code[0].resolved, false);
});

test("should end a block at a heading indented by three spaces and not at one indented by four", () => {
  const three = citedLines("CA-1", [citedSource("**CA-1:** one\n   ## Next\nafter\n")]);
  const four = citedLines("CA-1", [citedSource("**CA-1:** one\n    ## Next\nafter\n")]);
  assert.equal(three[0].lines, "**CA-1:** one");
  assert.equal(four[0].lines, "**CA-1:** one\n    ## Next\nafter");
});

test("should prefer a table row over a heading that defines the same ID", () => {
  const sources = [citedSource("## RN-1 — heading\n\n| RN-1 | row |\n")];
  assert.deepEqual(citedLines("RN-1", sources), [
    { id: "RN-1", resolved: true, at: [{ file: SPEC_FILE, line: 3 }], lines: "| RN-1 | row |" },
  ]);
});

test("should list both locations when an ID is defined twice and give the lines of the first", () => {
  const sources = [citedSource("| RN-1 | first |\n\ntext\n\n| RN-1 | second |\n")];
  assert.deepEqual(citedLines("RN-1", sources), [
    {
      id: "RN-1",
      resolved: true,
      at: [{ file: SPEC_FILE, line: 1 }, { file: SPEC_FILE, line: 5 }],
      lines: "| RN-1 | first |",
    },
  ]);
});

test("should list the definitions of an ID from two sources in the order of the sources", () => {
  const sources = [citedSource("| RN-1 | one |\n", "specs/feat-x/02-prd.md"), citedSource("| RN-1 | two |\n")];
  assert.deepEqual(citedLines("RN-1", sources)[0].at, [
    { file: "specs/feat-x/02-prd.md", line: 1 },
    { file: SPEC_FILE, line: 1 },
  ]);
});

test("should resolve a cited UC-n through the heading that starts with the ID", () => {
  const sources = [citedSource("# Intro\n\n## UC-1 — flow\nsteps\n# Next\n", "specs/feat-x/02-prd.md")];
  assert.deepEqual(citedLines("uses UC-1", sources), [
    { id: "UC-1", resolved: true, at: [{ file: "specs/feat-x/02-prd.md", line: 3 }], lines: "## UC-1 — flow\nsteps" },
  ]);
});

test("should list an ID with no definition as unresolved, with no location and no text", () => {
  assert.deepEqual(citedLines("uses RN-9", [citedSource("**CA-1:** x\n")]), [{ id: "RN-9", resolved: false, at: [], lines: "" }]);
});

test("should leave every cited ID unresolved when there are no sources", () => {
  assert.deepEqual(citedLines("uses RN-9", []), [{ id: "RN-9", resolved: false, at: [], lines: "" }]);
});

test("should return no cited line when the task section cites no ID", () => {
  assert.deepEqual(citedLines("## P1.1 — nothing cited\n- **files:** src/a.js\n", [citedSource("**CA-1:** x\n")]), []);
});

test("should not resolve CA-1 from a definition of CA-10, and should resolve CA-10 alone", () => {
  const sources = [citedSource("**CA-10:** ten\n")];
  assert.deepEqual(citedLines("CA-1 and CA-10", sources), [
    { id: "CA-1", resolved: false, at: [], lines: "" },
    { id: "CA-10", resolved: true, at: [{ file: SPEC_FILE, line: 1 }], lines: "**CA-10:** ten" },
  ]);
});

test("should not resolve CA-10 from a definition of CA-1", () => {
  assert.deepEqual(citedLines("CA-10", [citedSource("**CA-1:** one\n")]), [{ id: "CA-10", resolved: false, at: [], lines: "" }]);
});

test("should not resolve M-1 from a table row or a heading of M-10", () => {
  const sources = [citedSource("| M-10 | x |\n\n## M-10 — y\n")];
  assert.deepEqual(citedLines("cites M-1", sources), [{ id: "M-1", resolved: false, at: [], lines: "" }]);
});

test("should not resolve an ID defined only inside a fenced example", () => {
  const sources = [citedSource("```\n**CA-1:** example\n```\n")];
  assert.deepEqual(citedLines("covers CA-1", sources), [{ id: "CA-1", resolved: false, at: [], lines: "" }]);
});

test("should prefer the criterion line over a table row with the same ID", () => {
  const sources = [citedSource("| CA-1 | row |\n\n**CA-1:** crit\n")];
  assert.deepEqual(citedLines("covers CA-1", sources), [
    { id: "CA-1", resolved: true, at: [{ file: SPEC_FILE, line: 3 }], lines: "**CA-1:** crit" },
  ]);
});

test("should report the file of the source that holds the definition", () => {
  const sources = [citedSource("nothing here\n"), citedSource("| UC-1 | flow |\n", "specs/feat-x/02-prd.md")];
  assert.deepEqual(citedLines("uses UC-1", sources), [
    { id: "UC-1", resolved: true, at: [{ file: "specs/feat-x/02-prd.md", line: 1 }], lines: "| UC-1 | flow |" },
  ]);
});

test("should read every ID prefix of the review, and read DT-1 as DT and not as D", () => {
  const ids = citedLines("INV-3 M-2 UC-1 D-1 DT-1 RN-1 CA-1", []).map((item) => item.id);
  assert.deepEqual(ids, ["INV-3", "M-2", "UC-1", "D-1", "DT-1", "RN-1", "CA-1"]);
  assert.deepEqual(citedLines("DT-1", []).map((item) => item.id), ["DT-1"]);
});

test("should not read an ID that is part of a longer word as a citation", () => {
  assert.deepEqual(citedLines("ICA-1 and xD-1", []), []);
});

test("should list each cited ID once, in order of first appearance", () => {
  assert.deepEqual(citedLines("RN-2, CA-1, RN-2", []).map((item) => item.id), ["RN-2", "CA-1"]);
});

const EN = getMessages("en");
const ROOT = path.join(path.sep, "repo");
const PLAN_TEXT = "## Plan\n\n### P1.1: first\n- **files:** [src/a.js]\n\nbody one\n\n### P1.2: second\n- **files:** [src/b.js]\n\nbody two\n";
const GUIDE_TEXT = "# Rules\n\n1. (RN-1) rule\n2. (RN-2) rule\n";
const PRD_TEXT = "prd text\n";
const SPEC_TEXT = "**CA-1:** the guard holds\n";

function packSources({ plan = PLAN_TEXT, guide = GUIDE_TEXT } = {}) {
  const source = (file, text) => ({ path: path.join(ROOT, file), state: "present", content: Buffer.from(text) });
  return {
    plan: source(`specs/${SLUG}/04-plan.md`, plan),
    prd: source(`specs/${SLUG}/02-prd.md`, PRD_TEXT),
    spec: source(SPEC_FILE, SPEC_TEXT),
    guide: source("docs/sdd/09-review-rules.md", guide),
  };
}

function packInput(overrides = {}) {
  return {
    root: ROOT,
    task: "P1.1",
    sources: packSources(),
    base: { kind: "snapshot", task: "P1.0", head: COMMIT },
    changed: [],
    cited: [],
    overlapping: [],
    ...overrides,
  };
}

const renderPack = (overrides = {}, messages = EN) => renderReviewPack(packInput(overrides), messages);

const edited = (filePath, before, after, extra = {}) => ({
  path: filePath,
  declared: true,
  state: "modified",
  binary: false,
  before: Buffer.from(before),
  after: Buffer.from(after),
  ...extra,
});

test("should open with the marker and carry no date", () => {
  const pack = renderPack();
  assert.ok(pack.startsWith("<!-- mgr-review-pack: 1 -->\n"));
  assert.doesNotMatch(pack, /\d{4}-\d{2}-\d{2}/);
});

test("should give the same bytes when the same input is rendered twice", () => {
  const input = packInput({ changed: [edited("src/a.js", "old\n", "new\n")] });
  assert.equal(renderReviewPack(input, EN), renderReviewPack(input, EN));
});

test("should copy the task section verbatim up to the next task header", () => {
  const pack = renderPack();
  assert.ok(pack.includes("### P1.1: first\n- **files:** [src/a.js]\n\nbody one\n"));
  assert.ok(!pack.includes("body two"));
  assert.ok(!pack.includes("P1.2: second"));
});

test("should copy the last task section up to the end of the plan", () => {
  const pack = renderPack({ task: "P1.2" });
  assert.ok(pack.includes("### P1.2: second\n- **files:** [src/b.js]\n\nbody two\n"));
  assert.ok(!pack.includes("body one"));
});

test("should copy no line of the plan when the task is not in it", () => {
  const pack = renderPack({ task: "P1.9" });
  assert.ok(!pack.includes("body one"));
  assert.ok(!pack.includes("body two"));
});

test("should list the four sources with their relative path and sha256", () => {
  const pack = renderPack();
  const lines = [
    ["plan", `specs/${SLUG}/04-plan.md`, PLAN_TEXT],
    ["prd", `specs/${SLUG}/02-prd.md`, PRD_TEXT],
    ["spec", SPEC_FILE, SPEC_TEXT],
    ["guide", "docs/sdd/09-review-rules.md", GUIDE_TEXT],
  ];
  for (const [key, file, text] of lines) {
    assert.ok(pack.includes(`- ${key} \`${file}\` sha256 \`${sha256(Buffer.from(text))}\`\n`));
  }
});

test("should say that an empty file created has no lines to show", () => {
  const created = edited("src/new.js", "", "", { state: "added" });
  assert.ok(renderPack({ changed: [created] }).includes(`### \`src/new.js\`\n\n${EN.reviewPackEmptyFile}\n`));
});

test("should say that an empty file deleted has no lines to show", () => {
  const removed = edited("src/gone.js", "", "", { state: "deleted" });
  assert.ok(renderPack({ changed: [removed] }).includes(`### \`src/gone.js\`\n\n${EN.reviewPackEmptyFile}\n`));
});

test("should not say that a file is empty when it has lines to show", () => {
  assert.ok(!renderPack({ changed: [edited("src/a.js", "old\n", "new\n")] }).includes(EN.reviewPackEmptyFile));
});

test("should list the overlapping tasks under the head base sentence", () => {
  const pack = renderPack({ base: { kind: "head", commit: COMMIT }, overlapping: ["P1.0", "P0.9"] });
  const sentence = `- ${EN.reviewPackBaseIsHead}\n  - ${EN.reviewPackOverlapping}\n    - \`P1.0\`\n    - \`P0.9\`\n`;
  assert.ok(pack.includes(sentence));
});

test("should say nothing about overlapping tasks on a head base when none overlaps", () => {
  assert.ok(!renderPack({ base: { kind: "head", commit: COMMIT }, overlapping: [] }).includes(EN.reviewPackOverlapping));
});

test("should say nothing about overlapping tasks on a snapshot base", () => {
  assert.ok(!renderPack({ overlapping: ["P1.0"] }).includes(EN.reviewPackOverlapping));
});

test("should take the overlapping sentence from the locale given", () => {
  const input = packInput({ base: { kind: "head", commit: COMMIT }, overlapping: ["P1.0"] });
  assert.ok(renderReviewPack(input, getMessages("pt-BR")).includes(getMessages("pt-BR").reviewPackOverlapping));
});

test("should stop the task section at the next heading of level 1 or 2", () => {
  const plan = "### P1.1: first\nbody one\n\n## Handoff\nafter heading\n";
  const pack = renderPack({ sources: packSources({ plan }) });
  assert.ok(pack.includes("### P1.1: first\nbody one\n"));
  assert.ok(!pack.includes("after heading"));
  const top = renderPack({ sources: packSources({ plan: "### P1.1: first\nbody one\n# Top\nafter top\n" }) });
  assert.ok(!top.includes("after top"));
});

test("should keep a heading of level 3 that is not a task inside the task section", () => {
  const plan = "### P1.1: first\nbody\n### Notes\nnote line\n";
  assert.ok(renderPack({ sources: packSources({ plan }) }).includes("### P1.1: first\nbody\n### Notes\nnote line\n"));
});

test("should keep headings of level 4 and 6 and one indented by four spaces inside the task section", () => {
  const plan = "### P1.1: first\n#### sub\n    ## code\n###### deep\ntail\n";
  assert.ok(renderPack({ sources: packSources({ plan }) }).includes("### P1.1: first\n#### sub\n    ## code\n###### deep\ntail\n"));
});

test("should stop the task section at a tab separated heading and at a bare heading with CRLF", () => {
  const tab = renderPack({ sources: packSources({ plan: "### P1.1: first\nbody\n##\tNext\nafter\n" }) });
  assert.ok(tab.includes("### P1.1: first\nbody\n"));
  assert.ok(!tab.includes("after"));
  const crlf = renderPack({ sources: packSources({ plan: "### P1.1: first\r\nbody\r\n##\r\nafter\r\n" }) });
  assert.ok(crlf.includes("body"));
  assert.ok(!crlf.includes("after"));
});

test("should stop the task section at a level 2 heading indented by three spaces", () => {
  const plan = "### P1.1: first\nbody\n   ## Next\nafter\n";
  const pack = renderPack({ sources: packSources({ plan }) });
  assert.ok(pack.includes("### P1.1: first\nbody\n"));
  assert.ok(!pack.includes("after\n"));
});

test("should stop the task section at a bare hash heading and not at a hash glued to text", () => {
  const glued = renderPack({ sources: packSources({ plan: "### P1.1: first\n#tag\ntail\n" }) });
  assert.ok(glued.includes("#tag\ntail\n"));
  const bare = renderPack({ sources: packSources({ plan: "### P1.1: first\n#\ntail\n" }) });
  assert.ok(!bare.includes("tail"));
});

test("should not end the task section at a heading or a task header inside a fence", () => {
  const plan = "### P1.1: first\n```\n# comment\n### P1.2: example\n```\ntail\n\n### P1.2: second\nbody two\n";
  const pack = renderPack({ sources: packSources({ plan }) });
  assert.ok(pack.includes("# comment\n### P1.2: example\n```\ntail\n"));
  assert.ok(!pack.includes("body two"));
});

test("should not take a task header inside a fence for the start of the task section", () => {
  const plan = "```\n### P1.1: example\n```\n\n### P1.1: real\nreal body\n";
  const pack = renderPack({ sources: packSources({ plan }) });
  assert.ok(pack.includes("### P1.1: real\nreal body\n"));
  assert.ok(!pack.includes("### P1.1: example"));
});

const GUIDE_WITH_QUAL = "# Rules\n\n1. (QUAL-8) rule\n2. (QUAL-80) rule\n3. (DES-1) rule\n";
const guideIndexFor = (taskBody) => {
  const plan = `### P1.1: first\n${taskBody}\n`;
  return renderPack({ sources: packSources({ plan, guide: GUIDE_WITH_QUAL }) });
};

test("should set in bold the guide item whose ID the task section names and no other", () => {
  const pack = guideIndexFor("applies QUAL-8 here");
  assert.ok(pack.includes("  - **`QUAL-8`** `3-3`\n  - `QUAL-80` `4-4`\n  - `DES-1` `5-5`\n"));
});

test("should set in bold QUAL-80 and not QUAL-8 when the section names only QUAL-80", () => {
  const pack = guideIndexFor("applies QUAL-80 here");
  assert.ok(pack.includes("  - `QUAL-8` `3-3`\n  - **`QUAL-80`** `4-4`\n"));
});

test("should not set in bold a guide ID that is only the end of a longer ID or word", () => {
  const pack = guideIndexFor("see XDES-1 and NODES-1x and DES-12");
  assert.ok(pack.includes("  - `DES-1` `5-5`\n"));
});

test("should set in bold a guide ID that the section names as a whole line", () => {
  assert.ok(guideIndexFor("DES-1").includes("**`DES-1`**"));
});

test("should not set in bold a guide ID glued to a hyphen before it", () => {
  assert.ok(guideIndexFor("see X-DES-1").includes("  - `DES-1` `5-5`\n"));
});

test("should set in bold a guide ID the section names next to punctuation", () => {
  assert.ok(guideIndexFor("(DES-1), done").includes("**`DES-1`**"));
});

test("should set in bold a guide ID that is cited and not named in the section", () => {
  const cited = [{ id: "DES-1", resolved: false, at: [], lines: "" }];
  const pack = renderPack({ cited, sources: packSources({ guide: GUIDE_WITH_QUAL }) });
  assert.ok(pack.includes("  - `QUAL-8` `3-3`\n  - `QUAL-80` `4-4`\n  - **`DES-1`** `5-5`\n"));
});

test("should read an ID with a regex character as plain text", () => {
  const guide = "# Rules\n\n1. (A.B-1) rule\n2. (AxB-1) rule\n";
  const plan = "### P1.1: first\nnames AxB-1 only\n";
  const pack = renderPack({ sources: packSources({ plan, guide }) });
  assert.ok(pack.includes("  - `A.B-1` `3-3`\n  - **`AxB-1`** `4-4`\n"));
});

test("should set in bold no guide item when the section names none and nothing is cited", () => {
  assert.ok(!guideIndexFor("no rule here").includes("**`"));
});

test("should hash the plan and each present changed file with sha256", () => {
  const pack = renderPack({ changed: [edited("src/a.js", "old\n", "new\n")] });
  assert.ok(pack.includes(`- plan \`specs/${SLUG}/04-plan.md\` sha256 \`${sha256(Buffer.from(PLAN_TEXT))}\``));
  assert.ok(pack.includes(`- file \`src/a.js\` sha256 \`${sha256(Buffer.from("new\n"))}\``));
});

test("should leave a deleted file out of the hashes and show its removed lines", () => {
  const deleted = { path: "src/gone.js", declared: true, state: "deleted", binary: false, before: Buffer.from("gone\n"), after: Buffer.alloc(0) };
  const pack = renderPack({ changed: [deleted] });
  assert.ok(!pack.includes("`src/gone.js` sha256"));
  assert.ok(pack.includes(`- \`src/gone.js\` \`deleted\`, ${EN.reviewPackDeclared}\n`));
  assert.ok(pack.includes("-gone\n"));
});

test("should name the snapshot base with its task and head", () => {
  assert.ok(renderPack().includes(`- base \`snapshot\` task \`P1.0\` head \`${COMMIT}\``));
});

test("should name the head base and say that the previous task left no snapshot", () => {
  const pack = renderPack({ base: { kind: "head", commit: COMMIT } });
  assert.ok(pack.includes(`- base \`head\` commit \`${COMMIT}\`\n- ${EN.reviewPackBaseIsHead}\n`));
});

test("should list a declared file before the outside heading and an outside file under it", () => {
  const pack = renderPack({
    changed: [edited("src/a.js", "old\n", "new\n"), edited("src/c.js", "old\n", "new\n", { declared: false })],
  });
  const declaredAt = pack.indexOf("- `src/a.js` `modified`");
  const headingAt = pack.indexOf(`### ${EN.reviewPackOutsideFiles}`);
  const outsideAt = pack.indexOf("- `src/c.js` `modified`");
  assert.ok(declaredAt >= 0 && headingAt > declaredAt && outsideAt > headingAt);
});

test("should mark a declared file as declared and leave the mark off a file outside files", () => {
  const pack = renderPack({
    changed: [edited("src/a.js", "old\n", "new\n"), edited("src/c.js", "old\n", "new\n", { declared: false })],
  });
  assert.ok(pack.includes(`- \`src/a.js\` \`modified\`, ${EN.reviewPackDeclared}\n`));
  assert.ok(pack.includes("- `src/c.js` `modified`\n"));
});

test("should say that the task cites no ID when nothing is cited", () => {
  assert.ok(renderPack({ cited: [] }).includes(`## ${EN.reviewPackTitleCited}\n\n${EN.reviewPackNoCitedIds}\n`));
});

test("should list what the pack does not carry under the last heading", () => {
  assert.ok(renderPack().endsWith(`## ${EN.reviewPackTitleOutside}\n\n${EN.reviewPackOutsideBody}\n`));
});

test("should open no outside heading when every changed file is declared", () => {
  const pack = renderPack({ changed: [edited("src/a.js", "old\n", "new\n")] });
  assert.ok(!pack.includes(`### ${EN.reviewPackOutsideFiles}`));
});

test("should say that nothing changed when no file differs from the base", () => {
  assert.ok(renderPack({ changed: [] }).includes(`## ${EN.reviewPackTitleChanged}\n\n${EN.reviewPackEmptyDiff}\n`));
});

test("should carry a binary file with no hunks", () => {
  const binary = edited("src/img.png", [0, 1], [0, 2], { binary: true });
  const pack = renderPack({ changed: [binary] });
  assert.ok(pack.includes(`- \`src/img.png\` \`modified\`, ${EN.reviewPackBinary}, ${EN.reviewPackDeclared}\n`));
  assert.ok(!pack.includes("--- a/src/img.png"));
});

test("should write a unified diff with the a and b headers for a text file", () => {
  const pack = renderPack({ changed: [edited("src/a.js", "old\n", "new\n")] });
  assert.ok(pack.includes("--- a/src/a.js\n+++ b/src/a.js\n@@ -1,1 +1,1 @@\n-old\n+new\n"));
});

test("should fence a diff with a fence longer than any backtick run it holds", () => {
  const pack = renderPack({ changed: [edited("src/a.js", "```\n", "x\n")] });
  assert.ok(pack.includes("````diff\n"));
  assert.ok(pack.includes("\n````\n"));
});

test("should fence a cited block with three backticks when it holds none", () => {
  const cited = [{ id: "CA-1", resolved: true, at: [{ file: path.join(ROOT, SPEC_FILE), line: 1 }], lines: "**CA-1:** the guard holds" }];
  assert.ok(renderPack({ cited }).includes("```\n**CA-1:** the guard holds\n```\n"));
});

test("should show the cited location relative to the root and never the absolute root", () => {
  const cited = [{ id: "CA-1", resolved: true, at: [{ file: path.join(ROOT, SPEC_FILE), line: 1 }], lines: "**CA-1:** the guard holds" }];
  const pack = renderPack({ cited });
  assert.ok(pack.includes(`\`${SPEC_FILE}:1\``));
  assert.ok(!pack.includes(ROOT));
});

test("should keep a cited location that is already relative to the root", () => {
  const cited = [{ id: "CA-1", resolved: true, at: [{ file: SPEC_FILE, line: 1 }], lines: "**CA-1:** the guard holds" }];
  assert.ok(renderPack({ cited }).includes(`\`${SPEC_FILE}:1\``));
});

test("should write the instruction to read from disk an ID with no definition", () => {
  const cited = [{ id: "CA-9", resolved: false, at: [], lines: "" }];
  assert.ok(renderPack({ cited }).includes(`- \`CA-9\`: ${EN.reviewPackUnresolved}\n`));
});

test("should set in bold the guide IDs the task cites and leave the others plain", () => {
  const cited = [{ id: "RN-1", resolved: false, at: [], lines: "" }];
  const pack = renderPack({ cited });
  assert.ok(pack.includes("- `1-4` # Rules\n  - **`RN-1`** `3-3`\n  - `RN-2` `4-4`\n"));
});

test("should index the lines before the first heading as a section without a title", () => {
  const pack = renderPack({ sources: packSources({ guide: "1. (RN-1) rule\n" }) });
  assert.ok(pack.includes("- `1-1`\n  - `RN-1` `1-1`\n"));
});

test("should carry no body line of a guide item, only its ID and its range", () => {
  const guide = "# Rules\n\n1. (RN-1) the body text stays in the guide\n\n2. (RN-2) second body text\n";
  const pack = renderPack({ sources: packSources({ guide }) });
  assert.ok(!pack.includes("the body text stays in the guide"));
  assert.ok(!pack.includes("second body text"));
  assert.ok(pack.includes("  - `RN-1` `3-3`\n"));
});

test("should take the titles from the messages of the locale given", () => {
  assert.ok(renderReviewPack(packInput(), getMessages("pt-BR")).includes("## Procedência\n"));
});

test("should write the line of an absent source with its sentence and no hash", () => {
  const sources = { ...packSources(), prd: { path: path.join(ROOT, `specs/${SLUG}/02-prd.md`), state: "absent" } };
  const pack = renderPack({ sources });
  assert.ok(pack.includes(`- prd \`specs/${SLUG}/02-prd.md\` ${EN.reviewPackSourceAbsent}\n`));
  assert.ok(pack.includes(`- spec \`${SPEC_FILE}\` sha256 \``));
});

const PLANNED_PLAN = [
  "<!-- mgr-plan-format: 1 -->",
  "# Plan",
  "",
  "### P1.1 — First",
  "- **priority:** P0",
  "- **depends_on:** []",
  "- **files:** [a.js]",
  "- **artifact:** covers CA-1",
  "- **done_when:** d",
  "- **status:** todo",
  "",
].join("\n");

function plannedRoot(extra = {}) {
  return repositoryWith({ [`specs/${SLUG}/04-plan.md`]: PLANNED_PLAN, "a.js": "new\n", ...extra });
}

function recordingGit() {
  const calls = [];
  const port = gitPort({ dirty: ["a.js"], ...treeWith({ "a.js": "old\n" }) });
  const recorded = Object.fromEntries(Object.entries(port).map(([name, call]) => [name, (...args) => {
    calls.push(name);
    return call(...args);
  }]));
  return { calls, git: recorded };
}

const planFor = (root, git, task = TASK) => planReviewPack(root, { slug: SLUG, task, git }, EN);

test("should refuse an unknown task before any call to git", () => {
  const { calls, git } = recordingGit();
  const planned = planFor(plannedRoot(), git, "P9.9");
  assert.deepEqual(planned, { outcome: "refused", reasons: [{ code: "unknown-task", task: "P9.9" }] });
  assert.deepEqual(calls, []);
});

test("should refuse a missing plan with its reason before any call to git", () => {
  const { calls, git } = recordingGit();
  const planned = planReviewPack(repositoryWith({}), { slug: SLUG, task: TASK, git }, EN);
  assert.equal(planned.outcome, "refused");
  assert.equal(planned.reasons[0].code, "no-plan");
  assert.deepEqual(calls, []);
});

test("should refuse when the root is not a git repository", () => {
  const planned = planFor(plannedRoot(), gitPort({ repo: false }));
  assert.deepEqual(planned, { outcome: "refused", reasons: [{ code: "not-a-git-repo" }] });
});

const otherCheckout = () => ({ ok: true, toplevel: tempDir("mgr-checkout-"), commit: COMMIT });

test("should refuse the pack and the snapshot when the project is not at the root of the checkout", () => {
  const root = plannedRoot();
  const git = gitPort({ dirty: ["app/a.js"], checkout: otherCheckout });
  assert.equal(planFor(root, git).reasons[0].code, "not-repo-root");
  assert.deepEqual(writeSnapshot({ root, slug: SLUG, task: TASK, git }), { state: "failed", code: "not-repo-root" });
  assert.equal(existsSync(cacheDirOf(root)), false);
});

test("should fail as a git failure when the root of the checkout cannot be read", () => {
  const root = plannedRoot();
  const git = gitPort({ dirty: ["a.js"], checkout: () => ({ ok: false }) });
  const [reason] = planFor(root, git).reasons;
  assert.deepEqual({ code: reason.code, cause: reason.cause }, { code: "git-failed", cause: "no-checkout-root" });
  assert.deepEqual(writeSnapshot({ root, slug: SLUG, task: TASK, git }), { state: "failed", code: "no-checkout-root" });
});

test("should refuse with the failure of the changes, carrying the slug and the task", () => {
  const planned = planFor(plannedRoot(), gitPort({ head: { found: false } }));
  assert.deepEqual(planned, {
    outcome: "refused",
    reasons: [{ state: "failed", code: "git-failed", cause: "no-head", slug: SLUG, task: TASK }],
  });
});

test("should refuse with no-permission, naming the file, when a changed file cannot be read", { skip: process.getuid?.() === 0 }, () => {
  const root = plannedRoot();
  chmodSync(path.join(root, "a.js"), 0o000);
  const planned = planFor(root, recordingGit().git);
  assert.equal(planned.outcome, "refused");
  assert.deepEqual(planned.reasons.map(({ code, file }) => ({ code, file })), [{ code: "no-permission", file: "a.js" }]);
});

const throwingDirty = (error) => ({ ...recordingGit().git, dirty: () => { throw error; } });
const diskError = (code, extra = {}) => Object.assign(new Error(code), { code, syscall: "open", ...extra });

test("should let an error that is not an access refusal go up", () => {
  for (const error of [new TypeError("defect"), Object.assign(new Error("denied"), { code: "EACCES" }), diskError("EIO", { path: "/x" })]) {
    assert.throws(() => planFor(plannedRoot(), throwingDirty(error)), (thrown) => thrown === error);
  }
});

test("should refuse with no-permission naming the denied path, or the root when the error has none", () => {
  const root = plannedRoot();
  const named = planFor(root, throwingDirty(diskError("EPERM", { path: path.join(root, "src", "x.js") })));
  const unnamed = planFor(root, throwingDirty(diskError("EACCES")));
  const atRoot = planFor(root, throwingDirty(diskError("EACCES", { path: root })));
  assert.deepEqual([named, unnamed, atRoot].map(({ reasons: [{ code, file }] }) => ({ code, file })), [
    { code: "no-permission", file: "src/x.js" },
    { code: "no-permission", file: "." },
    { code: "no-permission", file: "." },
  ]);
});

test("should take a root reached through a symbolic link as the root of the checkout", () => {
  const real = plannedRoot();
  const link = path.join(tempDir("mgr-link-"), "project");
  symlinkSync(real, link);
  const git = gitPort({ dirty: ["a.js"], ...treeWith({ "a.js": "old\n" }), checkout: () => ({ ok: true, toplevel: real, commit: COMMIT }) });
  assert.equal(planFor(link, git).outcome, "planned");
});

test("should declare an absent source in the pack and as absent in the JSON hashes", () => {
  const planned = planFor(plannedRoot(), recordingGit().git);
  assert.equal(planned.outcome, "planned");
  assert.ok(planned.text.includes(EN.reviewPackSourceAbsent));
  assert.equal(planned.answer.sha256.prd, "absent");
  assert.equal(planned.answer.sha256.spec, "absent");
  assert.equal(planned.answer.sha256.guide, "absent");
  assert.equal(planned.answer.sha256.plan, sha256(Buffer.from(PLANNED_PLAN)));
  assert.deepEqual(planned.answer.cited, [{ id: "CA-1", resolved: false, at: [] }]);
  assert.deepEqual(planned.answer.overlapping, []);
  assert.equal(planned.file, `.specs-cache/${SLUG}/review/${TASK}.md`);
});

test("should read the PRD from the path artifactFiles finds and cite its lines", () => {
  const prd = "**CA-1:** the guard holds\n";
  const planned = planFor(plannedRoot({ [`specs/${SLUG}/02-prd.md`]: prd }), recordingGit().git);
  assert.equal(planned.answer.sha256.prd, sha256(Buffer.from(prd)));
  assert.deepEqual(planned.answer.cited, [{ id: "CA-1", resolved: true, at: [{ file: `specs/${SLUG}/02-prd.md`, line: 1 }] }]);
});

test("should refuse the pack naming the PRD when the PRD is not a regular file", () => {
  const root = plannedRoot();
  mkdirSync(path.join(root, "specs", SLUG, "02-prd.md"));
  const planned = planFor(root, recordingGit().git);
  assert.equal(planned.outcome, "refused");
  assert.deepEqual(planned.reasons, [{ code: "not-a-regular-file", file: `specs/${SLUG}/02-prd.md` }]);
});

test("should write the planned pack and overwrite it with the same bytes the second time", () => {
  const root = plannedRoot();
  const planned = planFor(root, recordingGit().git);
  assert.deepEqual(writeReviewPack(root, planned), { state: "written" });
  const first = readFileSync(path.join(root, planned.file));
  assert.equal(first.toString("utf8"), planned.text);
  assert.deepEqual(writeReviewPack(root, planned), { state: "written" });
  assert.deepEqual(readFileSync(path.join(root, planned.file)), first);
});

test("should refuse the pack and make no folder outside the project when the cache folder is a link", () => {
  const root = plannedRoot();
  const outside = tempDir("mgr-pack-outside-");
  symlinkSync(outside, path.join(root, ".specs-cache"));
  const file = `.specs-cache/${SLUG}/review/${TASK}.md`;
  assert.deepEqual(writeReviewPack(root, { file, text: "x" }), { state: "failed", code: "not-a-regular-file", file });
  assert.deepEqual(readdirSync(outside), []);
});

test("should fail the write with write-failed when a disk error stops the folder", () => {
  const root = plannedRoot({ ".specs-cache": "not a folder" });
  const file = `.specs-cache/${SLUG}/review/${TASK}.md`;
  assert.deepEqual(writeReviewPack(root, { file, text: "x" }), { state: "failed", code: "write-failed", file });
  assert.equal(existsSync(path.join(root, file)), false);
});

test("should fail the write when the pack is a folder, as not a regular file", () => {
  const root = plannedRoot();
  const file = `.specs-cache/${SLUG}/review/${TASK}.md`;
  mkdirSync(path.join(root, file), { recursive: true });
  assert.deepEqual(writeReviewPack(root, { file, text: "x" }), { state: "failed", code: "not-a-regular-file", file });
});

const PACK_FILE = `.specs-cache/${SLUG}/review/${TASK}.md`;
const LOG_FILE = `specs/${SLUG}/05-execution.md`;

test("should refuse with not-a-regular-file and the log path when the execution log is a directory, before any change is read", () => {
  const { calls, git } = recordingGit();
  const root = plannedRoot();
  mkdirSync(path.join(root, LOG_FILE));
  assert.deepEqual(planFor(root, git), { outcome: "refused", reasons: [{ code: "not-a-regular-file", file: LOG_FILE }] });
  assert.deepEqual(calls, ["isRepo"]);
});

test("should plan with a head base when the execution log is absent", () => {
  const planned = planFor(plannedRoot(), recordingGit().git);
  assert.equal(planned.outcome, "planned");
  assert.equal(planned.answer.base.kind, "head");
});

test("should list the overlapping task of the log in the plan and in the pack text", () => {
  const root = plannedRoot({ [LOG_FILE]: "## P1.0 — title\n- **files:** [a.js]\n" });
  const planned = planFor(root, recordingGit().git);
  assert.equal(planned.outcome, "planned");
  assert.deepEqual(planned.answer.overlapping, ["P1.0"]);
  assert.ok(planned.text.includes(`  - ${EN.reviewPackOverlapping}\n    - \`P1.0\`\n`));
});

test("should refuse the write as write-failed and keep the pack when it changes between the read and the write", () => {
  const root = plannedRoot();
  assert.deepEqual(writeReviewPack(root, { file: PACK_FILE, text: "first\n" }), { state: "written" });
  const reads = { ...DISK_QUERIES, read: (descriptor) => Buffer.concat([readFileSync(descriptor), Buffer.from("changed\n")]) };
  assert.deepEqual(writeReviewPack(root, { file: PACK_FILE, text: "second\n" }, { reads }), {
    state: "failed",
    code: "write-failed",
    file: PACK_FILE,
  });
  assert.equal(readFileSync(path.join(root, PACK_FILE), "utf8"), "first\n");
});

test("should refuse the write as no-permission when the reread is denied", () => {
  const root = plannedRoot();
  assert.deepEqual(writeReviewPack(root, { file: PACK_FILE, text: "first\n" }), { state: "written" });
  const { disk } = failingAt(1, "EACCES");
  assert.deepEqual(writeReviewPack(root, { file: PACK_FILE, text: "second\n" }, { reads: disk }), {
    state: "failed",
    code: "no-permission",
    file: PACK_FILE,
  });
  assert.equal(readFileSync(path.join(root, PACK_FILE), "utf8"), "first\n");
});

test("should refuse the write as write-failed and leave no temporary file when the rename fails", () => {
  const root = plannedRoot();
  const failingRename = () => {
    throw Object.assign(new Error("EXDEV"), { code: "EXDEV" });
  };
  assert.deepEqual(writeReviewPack(root, { file: PACK_FILE, text: "x\n" }, { renameSync: failingRename }), {
    state: "failed",
    code: "write-failed",
    file: PACK_FILE,
  });
  assert.equal(existsSync(path.join(root, PACK_FILE)), false);
  assert.deepEqual(readdirSync(path.join(root, ".specs-cache", SLUG, "review")), []);
});

test("should rethrow an error that is not a disk error", () => {
  assert.throws(() => writeReviewPack(plannedRoot(), { file: undefined, text: "x" }), (error) => error.syscall === undefined);
});

test("should refuse the write as write-failed before replacing when a folder above the pack is not there", () => {
  const root = plannedRoot();
  const file = `.specs-cache/${SLUG}/review/missing/../${TASK}.md`;
  const { disk, names } = failingAt(0, "EACCES");
  assert.deepEqual(writeReviewPack(root, { file, text: "x" }, { reads: disk }), { state: "failed", code: "write-failed", file });
  assert.deepEqual(names, []);
  assert.equal(existsSync(path.join(root, PACK_FILE)), false);
});
