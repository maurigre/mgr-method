import { test } from "node:test";
import assert from "node:assert/strict";
import { parse as parsePlan } from "../../src/sdd/plan-parser.js";
import { parse as parseLog } from "../../src/sdd/execution-parser.js";
import { check } from "../../src/sdd/execution-rules.js";
import { blocking } from "../../src/sdd/findings.js";
import { getMessages } from "../../src/core/messages.js";

const MARKER = "<!-- mgr-execution-format: 1 -->";
const FORMAT_2_MARKER = "<!-- mgr-execution-format: 2 -->";
const HEADER = "| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |\n|---|---|---|---|---|---|---|---|";
const REVIEW = "independent · mgr-review · 0 standards · 0 spec";
const FILE = "specs/x/05-execution.md";

const plan = (statuses) => parsePlan([
  "<!-- mgr-plan-format: 1 -->",
  "# Plan",
  ...Object.entries(statuses).flatMap(([id, status]) => [`### ${id} — Task ${id}`, `- **status:** ${status}`]),
].join("\n"));

const block = (id, review = REVIEW) => [
  `## ${id} — Task ${id}`,
  "- **files:** src/a.js",
  ...(review === null ? [] : [`- **review:** ${review}`]),
].join("\n");

const row = (id, cells = "orquestrador | opus | — | 100 | 2 | decisao | 10") => `| ${id} | ${cells} |`;

const log = ({ marker = MARKER, blocks = [], rows = [] } = {}) =>
  [marker, "# Log", ...blocks, "## Custo de comissão", "", HEADER, ...rows, ""].join("\n");

const findings = (logText, statuses, readState = "regular") =>
  check(parseLog(logText), plan(statuses), FILE, { readState });

const summary = (result) => result.map((finding) => [finding.code, finding.task, finding.severity]);

test("should accept a marked log with a reviewed block and a cost row for every done task", () => {
  const text = log({ blocks: [block("P0.1"), block("P0.2", "degraded · measurement task without code diff")], rows: [row("P0.1"), row("P0.2")] });
  assert.deepEqual(findings(text, { "P0.1": "done", "P0.2": "done" }), []);
});

test("should report EXEC-1 naming the done task that has no block", () => {
  const result = findings(log({ rows: [row("P0.1")] }), { "P0.1": "done" });
  assert.deepEqual(summary(result), [["EXEC-1", "P0.1", "error"]]);
  assert.match(result[0].message, /P0\.1/);
});

test("should report EXEC-2 when the block has no review line or a review outside independent and degraded", () => {
  for (const review of [null, "ok", "pendente", ""]) {
    const result = findings(log({ blocks: [block("P0.1", review)], rows: [row("P0.1")] }), { "P0.1": "done" });
    assert.deepEqual(summary(result), [["EXEC-2", "P0.1", "error"]], `review: ${review}`);
    assert.equal(result[0].line, 3);
  }
});

test("should report EXEC-3 with the problem of each missing or malformed cost row", () => {
  const cases = [
    [[], "has no row in the cost table"],
    [[row("P0.1", "a | b | c | 1 | 2")], "does not have 8 columns"],
    [[row("P0.1", "a | b | c | 1 | 2 | x | 3")], "not forma nor decisao"],
    [[row("P0.1", "a | b | c | 1.200 | 2 | forma | 3")], "has tokens that are not an integer; — counts only when"],
  ];
  for (const [rows, reason] of cases) {
    const result = findings(log({ blocks: [block("P0.1")], rows }), { "P0.1": "done" });
    assert.deepEqual(summary(result), [["EXEC-3", "P0.1", "error"]], reason);
    assert.match(result[0].message, new RegExp(reason));
  }
});

test("should report a malformed row of the task even when another row of it is valid", () => {
  const rows = [row("P0.1"), row("P0.1", "a | b | c | 1 | 2 | x | 3")];
  const result = findings(log({ blocks: [block("P0.1")], rows }), { "P0.1": "done" });
  assert.deepEqual(summary(result), [["EXEC-3", "P0.1", "error"]]);
  assert.equal(result[0].line, 11);
});

test("should not let a range row cover any of the done tasks it names", () => {
  const ids = ["P1.2", "P1.3", "P1.4", "P1.5"];
  const text = log({ blocks: ids.map((id) => block(id)), rows: [row("P1.2 a P1.5")] });
  const result = findings(text, Object.fromEntries(ids.map((id) => [id, "done"])));
  assert.deepEqual(summary(result), ids.map((id) => ["EXEC-3", id, "error"]));
});

test("should count cost rows interleaved under other headings after the cost heading", () => {
  const text = [MARKER, block("P0.1"), block("P0.2"), "## Custo de comissão", "", HEADER, row("P0.1"), "", "## Notes", "text", HEADER, row("P0.2"), ""].join("\n");
  assert.deepEqual(findings(text, { "P0.1": "done", "P0.2": "done" }), []);
});

test("should not check tasks that are not done", () => {
  assert.deepEqual(findings(log({ blocks: [block("P0.1", "pendente")] }), { "P0.1": "todo" }), []);
});

test("should produce no EXEC-1 to EXEC-3 when the log has no marker or a malformed one", () => {
  const markers = ["", "<!-- mgr-execution-format: -->", "<!-- mgr-execution-format: 1", "<!-- mgr-execution-format: 1 extra -->", "<!-- mgr-execution-format 1 -->"];
  for (const marker of markers) {
    assert.deepEqual(findings(log({ marker }), { "P0.1": "done" }), [], `marker: ${marker}`);
  }
});

test("should produce no EXEC-1 to EXEC-3 when the log declares a version other than 1 or 2", () => {
  assert.deepEqual(findings(log({ marker: "<!-- mgr-execution-format: 3 -->" }), { "P0.1": "done" }), []);
});

test("should warn with EXEC-4 when a format 2 log keeps a format 1 cost row", () => {
  const text = log({ marker: FORMAT_2_MARKER, blocks: [block("P0.1")], rows: [row("P0.1")] });
  const result = findings(text, { "P0.1": "done" });
  assert.deepEqual(summary(result), [["EXEC-4", "P0.1", "warning"]]);
  assert.match(result[0].message, /format 1: the number is the final context, not the consumption/);
});

test("should warn with EXEC-4 only for the task whose cost row is legacy in a format 2 log", () => {
  const text = log({ marker: FORMAT_2_MARKER, blocks: [block("P0.1"), block("P0.2")], rows: [row("P0.1"), row("P0.2", "orquestrador | opus | — | — | — | — | — | decisao | 10")] });
  assert.deepEqual(summary(findings(text, { "P0.1": "done", "P0.2": "done" })), [["EXEC-4", "P0.1", "warning"]]);
});

test("should not produce EXEC-4 when a format 1 log has a cost row with 8 columns", () => {
  assert.deepEqual(findings(log({ blocks: [block("P0.1")], rows: [row("P0.1")] }), { "P0.1": "done" }), []);
});

test("should accept a valid 10-column cost row in a format 2 log", () => {
  const text = log({ marker: FORMAT_2_MARKER, blocks: [block("P0.1")], rows: [row("P0.1", "orquestrador | opus | — | — | — | — | — | decisao | 10")] });
  assert.deepEqual(findings(text, { "P0.1": "done" }), []);
});

test("should report EXEC-3 naming 10 columns when a format 2 cost row has 9 columns", () => {
  const text = log({ marker: FORMAT_2_MARKER, blocks: [block("P0.1")], rows: [row("P0.1", "b | c | 1 | 2 | 3 | 4 | decisao | 10")] });
  const result = findings(text, { "P0.1": "done" });
  assert.deepEqual(summary(result), [["EXEC-3", "P0.1", "error"]]);
  assert.match(result[0].message, /does not have 10 columns/);
});

test("should warn with EXEC-0 naming the path and the state when the log cannot be read", () => {
  const states = [
    ["unexpected-type", /it is not a regular file/],
    ["no-permission", /no permission to read it/],
    ["ancestor-swapped", /a folder above it is not a real directory/],
  ];
  for (const [state, reason] of states) {
    const result = check(null, plan({ "P0.1": "done" }), FILE, { readState: state });
    assert.deepEqual(result.map((finding) => [finding.code, finding.severity]), [["EXEC-0", "warning"]], state);
    assert.match(result[0].message, new RegExp(FILE));
    assert.match(result[0].message, reason);
  }
});

test("should keep EXEC-0 blocking under strict, as a read failure and not a legacy format", () => {
  const result = check(null, plan({}), FILE, { readState: "no-permission" });
  assert.equal(blocking(result), 0);
  assert.equal(blocking(result, { strict: true }), 1);
});

test("should produce no finding when the log is absent", () => {
  assert.deepEqual(check(null, plan({ "P0.1": "done" }), FILE, { readState: "absent" }), []);
});

test("should charge a malformed cost row only to the task it names", () => {
  const rows = [row("P0.1"), row("P0.2", "a | b | c | 1 | 2 | x | 3")];
  const result = findings(log({ blocks: [block("P0.1"), block("P0.2")], rows }), { "P0.1": "done", "P0.2": "done" });
  assert.deepEqual(summary(result), [["EXEC-3", "P0.2", "error"]]);
});

test("should judge only the first token of the review line", () => {
  const text = log({ blocks: [block("P0.1", "degraded no diff to review")], rows: [row("P0.1")] });
  assert.deepEqual(findings(text, { "P0.1": "done" }), []);
});

test("should give EXEC-3 in a format 2 log the 10-column remediation and example", () => {
  const logText = log({ marker: FORMAT_2_MARKER, blocks: [block("P0.1")], rows: [row("P0.1", "b | c | 1 | 2 | 3 | 4 | decisao | 10")] });
  const [finding] = findings(logText, { "P0.1": "done" });
  assert.equal(finding.code, "EXEC-3");
  assert.deepEqual(finding.remediation, getMessages("en").artifactExec3Format2Remediation);
  assert.deepEqual(finding.example, getMessages("en").artifactExec3Format2Example);
});

test("should keep the 8-column remediation and example of EXEC-3 in a format 1 log", () => {
  const [finding] = findings(log({ blocks: [block("P0.1")], rows: [row("P0.1", "a | b | c | 1 | 2")] }), { "P0.1": "done" });
  assert.equal(finding.code, "EXEC-3");
  assert.deepEqual(finding.remediation, getMessages("en").artifactExec3Remediation);
  assert.deepEqual(finding.example, getMessages("en").artifactExec3Example);
});

test("should give EXEC-4 a conforming example with 10 columns", () => {
  const [finding] = findings(log({ marker: FORMAT_2_MARKER, blocks: [block("P0.1")], rows: [row("P0.1")] }), { "P0.1": "done" });
  assert.equal(finding.code, "EXEC-4");
  assert.deepEqual(finding.example, getMessages("en").artifactExec4Example);
  assert.deepEqual(finding.remediation, getMessages("en").artifactExec4Remediation);
});

test("should accept the format 2 example of EXEC-3 and EXEC-4 as a conforming row", () => {
  const examples = ["en", "pt-BR"].flatMap((language) => [
    getMessages(language).artifactExec3Format2Example,
    getMessages(language).artifactExec4Example,
  ]);
  for (const example of examples) {
    const logText = log({ marker: FORMAT_2_MARKER, blocks: [block("P0.1")], rows: [example] });
    assert.deepEqual(parseLog(logText).costRows.map((costRow) => costRow.legacy), [false]);
    assert.deepEqual(findings(logText, { "P0.1": "done" }), []);
  }
});
