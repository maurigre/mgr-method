import { test } from "node:test";
import assert from "node:assert/strict";
import { read, sourceFiles } from "../helpers/source-files.js";

const LINE_SOURCE = "src/core/markdown.js";
const PARSERS = [
  "src/sdd/spec-parser.js",
  "src/sdd/plan-parser.js",
  "src/sdd/execution-parser.js",
  "src/sdd/doc-rules.js",
  "src/sdd/sdd-check.js",
];
const STRIP_CALL = /\bstripFencedBlocks\s*\(/;
const STRIP_REACH = /import\s*\{[^}]*\bstripFencedBlocks\b[^}]*\}\s*from|import\s*\*\s*as\s+\w+\s+from\s*["'][^"']*\/core\/markdown\.js["']/;
const LINES_IMPORT = /import\s*\{[^}]*\bmarkdownLines\b[^}]*\}\s*from\s*["']\.\.\/core\/markdown\.js["']/;
const LINES_CALL = /\bmarkdownLines\s*\(/;
const NEWLINE_SPLIT = /\.split\(\s*["'`/][^)]*\\n/;
const WITHOUT_CR_FROM_MANAGED_BLOCK = /(?:import|export)\s*\{[^}]*\bwithoutCr\b[^}]*\}\s*from\s*["'][^"']*\/managed-block\.js["']/;

test("should call or import stripFencedBlocks only inside the markdown module", () => {
  const reaches = (source) => STRIP_CALL.test(source) || STRIP_REACH.test(source);
  const offenders = sourceFiles().filter((file) => file !== LINE_SOURCE && reaches(read(file)));
  assert.deepEqual(offenders, [], `stripFencedBlocks called or imported outside ${LINE_SOURCE}: ${offenders.join(", ")}`);
});

for (const parser of PARSERS) {
  test(`should read the lines of ${parser} through markdownLines`, () => {
    const source = read(parser);
    assert.match(source, LINES_IMPORT);
    assert.match(source, LINES_CALL);
    assert.doesNotMatch(source, NEWLINE_SPLIT);
  });
}

test("should not import withoutCr from the managed block module anywhere in src", () => {
  const offenders = sourceFiles().filter((file) => WITHOUT_CR_FROM_MANAGED_BLOCK.test(read(file)));
  assert.deepEqual(offenders, [], `withoutCr imported from managed-block.js: ${offenders.join(", ")}`);
});

test("should write the heading indent only inside the markdown module", () => {
  const offenders = sourceFiles().filter((file) => file !== LINE_SOURCE && read(file).includes(" {0,3}"));
  assert.deepEqual(offenders, [], `heading indent written outside ${LINE_SOURCE}: ${offenders.join(", ")}`);
});

test("should search the lines of the plan writer through markdownLines", () => {
  const source = read("src/sdd/plan-progress.js");
  assert.match(source, LINES_IMPORT);
  assert.match(source, LINES_CALL);
  assert.doesNotMatch(source, /withoutEveryCr\(\s*(?:visible\[|lines\[statusLine\])/);
  assert.doesNotMatch(source, /visible\.findIndex/);
});

const PROGRESS_READERS = ["src/sdd/plan-parser.js", "src/sdd/plan-progress.js", "src/sdd/provenance.js"];
const LINE_READ_CALL = /\b(?:raw)?[mM]arkdownLines\s*\(/g;
const LINE_READ_WITH_BORDERS = /\b(?:raw)?[mM]arkdownLines\([^()]*, PROGRESS_BORDERS\)/g;

test("should pass PROGRESS_BORDERS as the last argument of every line read in the progress readers", () => {
  for (const file of PROGRESS_READERS) {
    const source = read(file);
    const calls = source.match(LINE_READ_CALL) ?? [];
    const withBorders = source.match(LINE_READ_WITH_BORDERS) ?? [];
    assert.ok(calls.length > 0, `${file} reads no lines through markdownLines`);
    assert.equal(withBorders.length, calls.length, `${file} has a line read without PROGRESS_BORDERS`);
  }
});

const OTHER_LINE_READERS = PARSERS.filter((file) => !PROGRESS_READERS.includes(file));
const RAW_LINE_SCANNERS = ["src/sdd/handoff-state.js", "src/sdd/review-pack.js", "src/session/cost-record.js"];

test("should call markdownLines only from the progress readers and the other line readers", () => {
  const readers = sourceFiles().filter((file) => file !== LINE_SOURCE && read(file).match(LINE_READ_CALL) !== null).sort();
  assert.deepEqual(readers, [...PROGRESS_READERS, ...OTHER_LINE_READERS, ...RAW_LINE_SCANNERS].sort());
});
