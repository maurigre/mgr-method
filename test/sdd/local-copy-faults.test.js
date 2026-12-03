import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { readLocalCopy } from "../../src/sdd/local-copy.js";
import { CHANGES, DENIALS, failingAt } from "../helpers/disk-faults.js";
import { tempDir } from "../../scripts/lib/tmp.mjs";

const TARGETS = [
  ["a regular file", (repo) => writeFileSync(path.join(repo, "a", "b", "file.md"), "x\n"), "a/b/file.md"],
  ["a symbolic link", (repo) => symlinkSync("elsewhere", path.join(repo, "a", "b", "link.md")), "a/b/link.md"],
  ["a directory", (repo) => mkdirSync(path.join(repo, "a", "b", "dir.md")), "a/b/dir.md"],
];

const repoWith = (prepare) => {
  const repo = tempDir("local-copy-faults-");
  mkdirSync(path.join(repo, "a", "b"), { recursive: true });
  prepare(repo);
  return repo;
};

for (const [name, prepare, reviewedPath] of TARGETS) {
  test(`should read ${name} as unreadable when any query is denied, as absent or other when it changed, and rethrow any other failure`, () => {
    const repo = repoWith(prepare);
    const clean = failingAt(0, "EACCES");
    readLocalCopy(repo, reviewedPath, clean.disk);
    assert.ok(clean.names.length > 0);
    for (let failAt = 1; failAt <= clean.names.length; failAt += 1) {
      const where = `query ${failAt} (${clean.names[failAt - 1]})`;
      for (const code of DENIALS) {
        assert.deepEqual(readLocalCopy(repo, reviewedPath, failingAt(failAt, code).disk), { kind: "unreadable" }, `${code} at ${where}`);
      }
      for (const code of CHANGES) {
        const { kind } = readLocalCopy(repo, reviewedPath, failingAt(failAt, code).disk);
        assert.ok(["absent", "other"].includes(kind), `${code} at ${where}: ${kind}`);
      }
      assert.throws(() => readLocalCopy(repo, reviewedPath, failingAt(failAt, "EIO").disk), { code: "EIO" }, `EIO at ${where}`);
    }
  });
}

const FINAL_CHECK_CHANGES = [
  ["removed", (file) => rmSync(file)],
  ["replaced by another file", (file) => {
    writeFileSync(`${file}.new`, "x\n");
    renameSync(`${file}.new`, file);
  }],
  ["replaced by a directory", (file) => {
    rmSync(file);
    mkdirSync(file);
  }],
];

for (const [name, change] of FINAL_CHECK_CHANGES) {
  test(`should read as other a regular file ${name} between the read and the final check`, () => {
    const repo = repoWith((root) => writeFileSync(path.join(root, "a", "b", "file.md"), "x\n"));
    const file = path.join(repo, "a", "b", "file.md");
    let read = false;
    const { disk } = failingAt(0, "EACCES", (query) => {
      if (query === "read") read = true;
      else if (read && query === "lstat") {
        read = false;
        change(file);
      }
    });
    assert.deepEqual(readLocalCopy(repo, "a/b/file.md", disk), { kind: "other" });
  });
}
