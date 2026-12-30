import { test } from "node:test";
import assert from "node:assert/strict";
import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Buffer } from "node:buffer";
import { replaceFile, replaceTarget } from "../../src/sdd/replace-file.js";
import { DISK_QUERIES, ancestorsOf } from "../../src/sdd/local-copy.js";
import { failingAt } from "../helpers/disk-faults.js";
import { tempDir } from "../../scripts/lib/tmp.mjs";

const FILE = "specs/x/internal-review.json";
const TEXT = "{\"schemaVersion\":1}\n";

const repoWithFeatureFolder = () => {
  const repo = tempDir("replace-file-");
  mkdirSync(path.join(repo, "specs", "x"), { recursive: true });
  return repo;
};

const absentTarget = (repo) => ({ file: FILE, ancestors: ancestorsOf(repo, FILE).ids, original: { kind: "absent" }, text: TEXT });

const defaultMode = (repo) => {
  const probe = path.join(repo, "probe");
  closeSync(openSync(probe, "wx"));
  const mode = lstatSync(probe).mode & 0o777;
  rmSync(probe);
  return mode;
};

const failing = (code) => () => {
  throw Object.assign(new Error(code), { code });
};

test("should create the file with the default mode of the open when it was absent and is still absent", () => {
  const repo = repoWithFeatureFolder();
  assert.deepEqual(replaceFile(repo, absentTarget(repo)), { outcome: "written" });
  assert.equal(readFileSync(path.join(repo, FILE), "utf8"), TEXT);
  assert.equal(lstatSync(path.join(repo, FILE)).mode & 0o777, defaultMode(repo));
  assert.deepEqual(readdirSync(path.join(repo, "specs", "x")), ["internal-review.json"]);
});

const CREATED_IN_BETWEEN = [
  ["an empty file", (target) => writeFileSync(target, ""), (target) => readFileSync(target, "utf8"), ""],
  ["a file with content", (target) => writeFileSync(target, "intruder\n"), (target) => readFileSync(target, "utf8"), "intruder\n"],
  ["a symbolic link", (target) => symlinkSync("elsewhere", target), (target) => readlinkSync(target), "elsewhere"],
  ["a directory", (target) => mkdirSync(target), (target) => lstatSync(target).isDirectory(), true],
];

for (const [description, create, observe, expected] of CREATED_IN_BETWEEN) {
  test(`should refuse as changed, keep it and leave no temporary file when ${description} was created between the read and the reread`, () => {
    const repo = repoWithFeatureFolder();
    const target = absentTarget(repo);
    const created = path.join(repo, FILE);
    let done = false;
    const { disk } = failingAt(0, "EACCES", (query) => {
      if (query !== "lstat" || done) return;
      done = true;
      create(created);
    });
    assert.deepEqual(replaceFile(repo, target, { reads: disk }), { outcome: "refused", cause: "changed" });
    assert.equal(observe(created), expected);
    assert.deepEqual(readdirSync(path.join(repo, "specs", "x")), ["internal-review.json"]);
  });
}

test("should target a regular file with its content as the original and the identity of its ancestors", () => {
  const repo = repoWithFeatureFolder();
  writeFileSync(path.join(repo, FILE), TEXT);
  const content = Buffer.from(TEXT);
  assert.deepEqual(replaceTarget(repo, FILE), {
    state: "regular", content, original: { kind: "file", content }, ancestors: ancestorsOf(repo, FILE).ids,
  });
});

test("should target an absent file with the identity of its ancestors", () => {
  const repo = repoWithFeatureFolder();
  assert.deepEqual(replaceTarget(repo, FILE), {
    state: "absent", original: { kind: "absent" }, ancestors: ancestorsOf(repo, FILE).ids,
  });
});

test("should refuse the target as ancestor-absent when a folder above an absent file does not exist", () => {
  assert.deepEqual(replaceTarget(tempDir("replace-file-"), FILE), { state: "refused", code: "ancestor-absent" });
});

const FOLDER_AFTER_ABSENT_READ = 8;
const LOST_ANCESTORS = [
  ["ancestor-denied", "EACCES"],
  ["ancestor-blocked", "ENOENT"],
];

for (const [code, diskCode] of LOST_ANCESTORS) {
  test(`should refuse the target as ${code} when the folder changes after the file was read as absent`, () => {
    const repo = repoWithFeatureFolder();
    const { disk } = failingAt(FOLDER_AFTER_ABSENT_READ, diskCode);
    assert.deepEqual(replaceTarget(repo, FILE, disk), { state: "refused", code });
  });
}

const UNREADABLE_TARGETS = [
  ["unexpected-type", "a directory", (repo) => mkdirSync(path.join(repo, FILE))],
  ["unexpected-type", "a symbolic link", (repo) => symlinkSync("elsewhere", path.join(repo, FILE))],
  ["ancestor-swapped", "behind a linked folder", (repo) => {
    renameSync(path.join(repo, "specs", "x"), path.join(repo, "specs", "y"));
    symlinkSync("y", path.join(repo, "specs", "x"));
  }],
];

for (const [code, description, create] of UNREADABLE_TARGETS) {
  test(`should refuse the target as ${code} when it is ${description}`, () => {
    const repo = repoWithFeatureFolder();
    create(repo);
    assert.deepEqual(replaceTarget(repo, FILE), { state: "refused", code });
  });
}

test("should refuse the target as no-permission when the read is denied", () => {
  const repo = repoWithFeatureFolder();
  const disk = { ...DISK_QUERIES, lstat: failing("EACCES") };
  assert.deepEqual(replaceTarget(repo, FILE, disk), { state: "refused", code: "no-permission" });
});

const WRITES = [
  ["writeFileSync", { writeFileSync: failing("ENOSPC") }, "ENOSPC"],
  ["closeSync", { closeSync: (descriptor) => {
    closeSync(descriptor);
    failing("EIO")();
  } }, "EIO"],
  ["renameSync", { renameSync: failing("EXDEV") }, "EXDEV"],
];

for (const [name, injected, code] of WRITES) {
  test(`should refuse write-failed with ${code}, leaving no temporary file and no target, when ${name} fails on an absent file`, () => {
    const repo = repoWithFeatureFolder();
    assert.deepEqual(replaceFile(repo, absentTarget(repo), { writeFileSync, closeSync, renameSync, rmSync, ...injected }), {
      outcome: "refused", cause: "write-failed", error: code,
    });
    assert.deepEqual(readdirSync(path.join(repo, "specs", "x")), []);
  });
}
