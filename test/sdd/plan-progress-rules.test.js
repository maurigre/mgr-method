import { test } from "node:test";
import assert from "node:assert/strict";
import { parse, progressItems } from "../../src/sdd/plan-parser.js";
import { checkConsistency } from "../../src/sdd/plan-rules.js";
import { getMessages } from "../../src/core/messages.js";

const PLAN = (marker, block) => [
  marker ? "<!-- mgr-plan-format: 1 -->" : "",
  "# Plan",
  ...(block === null ? [] : ["<!-- >>> mgr-progress >>> -->", ...block, "<!-- <<< mgr-progress <<< -->"]),
  "### P0.1 — First",
  "- **status:** done",
  "### P0.2 — Second",
  "- **status:** todo",
].join("\n");

const plan7 = (text) => checkConsistency(parse(text), "04-plan.md").filter((finding) => finding.code === "PLAN-7");

test("should derive the progress items from the status and the task titles", () => {
  assert.deepEqual(progressItems(parse(PLAN(true, null)).tasks), [
    { id: "P0.1", title: "First", done: true },
    { id: "P0.2", title: "Second", done: false },
  ]);
});

test("should read the progress block with its items and line", () => {
  const { progress } = parse(PLAN(true, ["- [x] P0.1 — First", "- [ ] P0.2 — Second"]));
  assert.equal(progress.present, true);
  assert.equal(progress.line, 3);
  assert.deepEqual(progress.items.map(({ id, done }) => [id, done]), [["P0.1", true], ["P0.2", false]]);
});

test("should accept a block that matches the status", () => {
  assert.deepEqual(plan7(PLAN(true, ["- [x] P0.1 — First", "- [ ] P0.2 — Second"])), []);
});

test("should flag as an error, with the marker, a task whose mark differs from its status", () => {
  const [finding] = plan7(PLAN(true, ["- [x] P0.1 — First", "- [x] P0.2 — Second"]));
  assert.equal(finding.severity, "error");
  assert.ok(finding.message.includes("P0.2"));
});

test("should flag as a warning, without the marker, the same divergence", () => {
  assert.equal(plan7(PLAN(false, ["- [x] P0.1 — First", "- [x] P0.2 — Second"]))[0].severity, "warning");
});

test("should flag a task missing from the block and a line for a task that does not exist", () => {
  const [finding] = plan7(PLAN(true, ["- [x] P0.1 — First", "- [ ] P9.9 — Ghost"]));
  assert.ok(finding.message.includes("P0.2"));
  assert.ok(finding.message.includes("P9.9"));
});

test("should not run without the block, so a plan without it gives the same findings as before", () => {
  assert.deepEqual(plan7(PLAN(true, null)), []);
  assert.equal(parse(PLAN(true, null)).progress.present, false);
});

test("should judge each line, so a task listed twice with different marks is flagged in both orders", () => {
  for (const block of [["- [x] P0.1 — First", "- [x] P0.2 — Second", "- [ ] P0.2 — Second"], ["- [x] P0.1 — First", "- [ ] P0.2 — Second", "- [x] P0.2 — Second"]]) {
    const [finding] = plan7(PLAN(true, block));
    assert.ok(finding?.message.includes("P0.2"), block.join(" | "));
  }
});

test("should ignore a line inside the block that is not an item", () => {
  assert.deepEqual(plan7(PLAN(true, ["- [x] P0.1 — First", "some prose", "- [ ] P0.2 — Second"])), []);
});

test("should flag every task when the block has no closing line", () => {
  const text = ["<!-- mgr-plan-format: 1 -->", "# Plan", "<!-- >>> mgr-progress >>> -->", "- [x] P0.1 — First", "- [ ] P0.2 — Second", "### P0.1 — First", "- **status:** done", "### P0.2 — Second", "- **status:** todo"].join("\n");
  assert.equal(parse(text).progress.closed, false);
  const [finding] = plan7(text);
  assert.ok(finding.message.includes("P0.1") && finding.message.includes("P0.2"));
});


test("should read a CRLF plan as an LF one: marker, fields, titles and the block", () => {
  const lf = PLAN(true, ["- [x] P0.1 — First", "- [ ] P0.2 — Second"]);
  assert.deepEqual(parse(lf.replaceAll("\n", "\r\n")), parse(lf));
});

test("should flag a task listed twice with the same mark as its status", () => {
  const [finding] = plan7(PLAN(true, ["- [x] P0.1 — First", "- [ ] P0.2 — Second", "- [ ] P0.2 — Second"]));
  assert.ok(finding.message.includes("P0.2"));
  assert.ok(!finding.message.includes("P0.1"));
});

const plan12 = (text) => checkConsistency(parse(text), "04-plan.md").filter((finding) => finding.code === "PLAN-12");
const REPEATED = (marker) => [
  marker ? "<!-- mgr-plan-format: 1 -->" : "", "# Plan", "### P0.1 — First", "### P0.2 — Second", "### P0.1 — Again", "### P0.1 — Third",
].join("\n");

test("should flag a repeated task ID once, at its second header, as an error with the marker", () => {
  assert.deepEqual(plan12(REPEATED(true)).map((finding) => [finding.severity, finding.task, finding.line]), [["error", "P0.1", 5]]);
});

test("should flag a repeated task ID as a warning without the marker", () => {
  assert.deepEqual(plan12(REPEATED(false)).map((finding) => finding.severity), ["warning"]);
});

test("should not flag a plan whose task IDs are all different", () => {
  assert.deepEqual(plan12(PLAN(true, null)), []);
});

test("should flag each repeated task ID once, at its own second header, naming the line of its first", () => {
  const text = ["<!-- mgr-plan-format: 1 -->", "# Plan", "### P0.1 — A", "### P0.2 — B", "### P0.1 — C", "### P0.2 — D"].join("\n");
  assert.deepEqual(plan12(text).map((finding) => [finding.task, finding.line, finding.message]), [
    ["P0.1", 5, getMessages("en").artifactPlan12Message("P0.1", 3)],
    ["P0.2", 6, getMessages("en").artifactPlan12Message("P0.2", 4)],
  ]);
});
