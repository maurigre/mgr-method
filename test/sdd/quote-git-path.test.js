import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { Buffer } from "node:buffer";
import { quoteGitPath } from "../../src/sdd/external-review.js";
import { tempDir } from "../../scripts/lib/tmp.mjs";

const NAMES = [
  [0x61, 0x09, 0x62],
  [0x63, 0x01, 0x64],
  [0x65, 0xe9, 0x66],
  [0x67, 0x22, 0x68],
  [0x69, 0x5c, 0x6a],
  [0x6b, 0x7f, 0x6c],
  [0x6d, 0x07, 0x6e, 0x08, 0x6f, 0x0b, 0x70, 0x0c, 0x71, 0x0d, 0x72],
].map((bytes) => Buffer.from(bytes));

test("should quote a file name exactly as git ls-files shows it", () => {
  const repo = tempDir("quote-git-path-");
  execFileSync("git", ["init", "-q"], { cwd: repo });
  for (const name of NAMES) writeFileSync(Buffer.concat([Buffer.from(`${repo}${path.sep}`), name]), "x");
  execFileSync("git", ["add", "-A"], { cwd: repo });
  const shownByGit = execFileSync("git", ["-c", "core.quotepath=true", "ls-files"], { cwd: repo, encoding: "utf8" }).trim().split("\n");
  assert.deepEqual(NAMES.map(quoteGitPath).sort(), [...shownByGit].sort());
});

test("should escape a line break the way git does", () => {
  assert.equal(quoteGitPath(Buffer.from([0x61, 0x0a, 0x62])), '"a\\nb"');
});
