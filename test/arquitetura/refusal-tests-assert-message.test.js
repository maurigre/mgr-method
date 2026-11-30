import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const GUARDED_FILES = ["test/commands/review.test.js", "test/commands/spec-archive-revisao.test.js"];
const TEST_START = /^\s*test\(/gm;
const EXIT_ONE = /assert\.equal\((?:await\s+)?[^;]*?(?:executar|arquivar)\([^;]*?,\s*1\s*[,)]|assert\.equal\(codigo,\s*1\s*[,)]/;
const ASSERTS_ON_STDERR = /assert\.\w+\(\s*[\w.$[\]()"'-]*\berr\b/;

function testsAssertingExitWithoutMessage(source) {
  const starts = [...source.matchAll(TEST_START)].map((match) => match.index);
  return starts.map((start, index) => source.slice(start, starts[index + 1] ?? source.length))
    .filter((block) => EXIT_ONE.test(block) && !ASSERTS_ON_STDERR.test(block))
    .map((block) => /test\((["`])(.*?)\1/.exec(block)?.[2] ?? block.slice(0, 80));
}

for (const file of GUARDED_FILES) {
  test(`should find no test in ${file} that asserts exit 1 without asserting the message`, () => {
    assert.deepEqual(testsAssertingExitWithoutMessage(readFileSync(path.join(ROOT, file), "utf8")), []);
  });
}

test("should flag a test that asserts exit 1 and never reads the error output", () => {
  const source = [
    "test(\"refuses\", async () => {",
    "  assert.equal(await amb.executar([\"external\"], {}), 1);",
    "});",
    "test(\"refuses with message\", async () => {",
    "  assert.equal(await amb.executar([\"external\"], {}), 1);",
    "  assert.deepEqual(amb.err, [\"x\"]);",
    "});",
    "test(\"refuses with err only as a diagnostic\", async () => {",
    "  assert.equal(await amb.executar([\"external\"], {}), 1, amb.err.join(\"\\n\"));",
    "});",
    "test(\"refuses with the last line\", async () => {",
    "  assert.equal(await amb.executar([\"external\"], {}), 1);",
    "  assert.equal(amb.err.at(-1), \"x\");",
    "});",
  ].join("\n");
  assert.deepEqual(testsAssertingExitWithoutMessage(source), ["refuses", "refuses with err only as a diagnostic"]);
});
