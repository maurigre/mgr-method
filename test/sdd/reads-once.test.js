import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { readsOnce } from "../../src/sdd/local-copy.js";
import { tempDir } from "../../scripts/lib/tmp.mjs";
import { failingAt } from "../helpers/disk-faults.js";

const repoWithFile = () => {
  const repo = tempDir("reads-once-");
  writeFileSync(path.join(repo, "present.md"), "# Present\n");
  return repo;
};

test("should return the same result without a new disk query when a path is read again", () => {
  const repo = repoWithFile();
  const { disk, names } = failingAt(0, "EACCES");
  const read = readsOnce(disk);
  const first = read(repo, "present.md");
  const queriesOfTheFirstRead = names.length;
  assert.ok(queriesOfTheFirstRead > 0);
  assert.equal(read(repo, "present.md"), first);
  assert.equal(names.length, queriesOfTheFirstRead);
});

test("should read distinct paths separately, each with its own state", () => {
  const repo = repoWithFile();
  const { disk, names } = failingAt(0, "EACCES");
  const read = readsOnce(disk);
  assert.equal(read(repo, "present.md").state, "regular");
  const queriesOfTheFirstPath = names.length;
  assert.deepEqual(read(repo, "missing.md"), { state: "absent" });
  assert.ok(names.length > queriesOfTheFirstPath);
});
