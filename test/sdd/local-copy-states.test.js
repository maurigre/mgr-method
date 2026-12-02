import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Buffer } from "node:buffer";
import { readLocalCopy as lerCopiaLocal } from "../../src/sdd/local-copy.js";
import { tempDir } from "../../scripts/lib/tmp.mjs";

const STATES = [
  ["an absent path", () => {}, "x.js", { kind: "absent" }],
  ["a directory", (repo) => mkdirSync(path.join(repo, "d")), "d", { kind: "directory" }],
  ["a regular file", (repo) => writeFileSync(path.join(repo, "a.js"), "a\n"), "a.js", { kind: "file", content: Buffer.from("a\n") }],
  ["a symbolic link", (repo) => symlinkSync(Buffer.from([0x63, 0x61, 0x66, 0xe9]), path.join(repo, "lnk")), "lnk",
    { kind: "link", content: Buffer.from([0x63, 0x61, 0x66, 0xe9]) }],
  ["a FIFO", (repo) => execFileSync("mkfifo", [path.join(repo, "fifo")]), "fifo", { kind: "other" }],
  ["a file without read permission", (repo) => {
    writeFileSync(path.join(repo, "closed.js"), "a\n");
    chmodSync(path.join(repo, "closed.js"), 0o000);
  }, "closed.js", { kind: "unreadable" }],
  ["a file below a directory without permission", (repo) => {
    mkdirSync(path.join(repo, "locked"));
    writeFileSync(path.join(repo, "locked", "a.js"), "a\n");
    chmodSync(path.join(repo, "locked"), 0o000);
  }, "locked/a.js", { kind: "unreadable" }],
  ["a file below a parent that is a link", (repo) => {
    const outside = tempDir("local-copy-outside-");
    writeFileSync(path.join(outside, "a.js"), "outside\n");
    symlinkSync(outside, path.join(repo, "via-link"));
  }, "via-link/a.js", { kind: "absent" }],
  ["a file below a parent that is a file", (repo) => writeFileSync(path.join(repo, "plain"), "x\n"), "plain/a.js", { kind: "absent" }],
  ["a file below an absent parent", () => {}, "missing/a.js", { kind: "absent" }],
];

const reopen = (repo) => {
  for (const name of ["closed.js", "locked"]) {
    if (existsSync(path.join(repo, name))) chmodSync(path.join(repo, name), 0o700);
  }
};

for (const [description, prepare, reviewedPath, expected] of STATES) {
  test(`should read ${description} as ${expected.kind} without throwing`, () => {
    const repo = tempDir("local-copy-");
    prepare(repo);
    try {
      assert.deepEqual(lerCopiaLocal(repo, reviewedPath), expected);
    } finally {
      reopen(repo);
    }
  });
}
