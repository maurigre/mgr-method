import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { specValidate } from "../../src/commands/spec.js";
import { getMessages } from "../../src/core/messages.js";
import { tempDir } from "../../scripts/lib/tmp.mjs";

const messages = getMessages("en");

const PLAN = "<!-- mgr-plan-format: 1 -->\n# Plan\n### P0.1 — First\n- **artifact:** a\n- **done_when:** b\n- **status:** done\n";
const MARKER = "<!-- mgr-execution-format: 1 -->\n";
const BLOCK = "## P0.1 — First\n- **files:** a.js\n- **review:** independent · mgr-review · 0 standards · 0 spec\n";
const BLOCK_WITH_REVIEW_OK = "## P0.1 — First\n- **files:** a.js\n- **review:** ok\n";
const COST_HEADER = "| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |\n|---|---|---|---|---|---|---|---|\n";
const COST_ROW = "| P0.1 | orquestrador | opus | — | — | — | decisao | 10 |\n";

const logWith = ({ marker = true, block = BLOCK, cost = COST_ROW } = {}) =>
  `${marker ? MARKER : ""}${block}\n## Custo de comissão\n\n${COST_HEADER}${cost}`;

const repoWith = (log) => {
  const root = tempDir("mgr-spec-validate-execution-");
  const dir = path.join(root, "specs", "x");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "04-plan.md"), PLAN);
  writeFileSync(path.join(dir, "05-execution.md"), log);
  return root;
};

const run = (root, flags = {}) => {
  const out = [];
  const err = [];
  const io = { out: (line) => out.push(line), err: (line) => err.push(line), style: { dim: (output) => output }, invocation: "mgr", lifecycle: "mgr" };
  const exitCode = specValidate({ root, cwd: root, flags, positional: ["x"], io, M: messages });
  return { exitCode, out, output: out.join("\n") };
};

test("should exit 1 naming the task when a marked log has no block for a done task", () => {
  const { exitCode, output } = run(repoWith(logWith({ block: "" })));
  assert.equal(exitCode, 1);
  assert.ok(output.includes("EXEC-1"));
  assert.ok(output.includes("P0.1"));
});

test("should exit 1 with EXEC-2 when the block of a done task has review ok", () => {
  const { exitCode, output } = run(repoWith(logWith({ block: BLOCK_WITH_REVIEW_OK })));
  assert.equal(exitCode, 1);
  assert.ok(output.includes("EXEC-2"));
  assert.ok(output.includes("P0.1"));
});

test("should exit 1 with EXEC-3 when the done task has no cost row", () => {
  const { exitCode, output } = run(repoWith(logWith({ cost: "" })));
  assert.equal(exitCode, 1);
  assert.ok(output.includes("EXEC-3"));
  assert.ok(output.includes("P0.1"));
});

test("should exit 0 when the marked log has the block, the review and the cost row of the done task", () => {
  const { exitCode, output } = run(repoWith(logWith()));
  assert.equal(exitCode, 0);
  assert.ok(!output.includes("EXEC-"));
});

test("should not report EXEC-1 to EXEC-3 when the same log has no marker", () => {
  const { exitCode, output } = run(repoWith(logWith({ marker: false, block: "" })));
  assert.equal(exitCode, 0);
  assert.ok(!output.includes("EXEC-"));
});

test("should list the execution log among the files and keep the json shape", () => {
  const { out } = run(repoWith(logWith()), { json: true });
  const report = JSON.parse(out[0]);
  assert.deepEqual(Object.keys(report), ["schemaVersion", "scope", "files", "findings", "summary"]);
  assert.ok(report.files.includes("specs/x/05-execution.md"));
});

test("should list an execution log that is a directory and warn with EXEC-0 without throwing", () => {
  const root = repoWith("");
  rmSync(path.join(root, "specs", "x", "05-execution.md"));
  mkdirSync(path.join(root, "specs", "x", "05-execution.md"));
  const { out } = run(root, { json: true });
  const report = JSON.parse(out[0]);
  assert.ok(report.files.includes("specs/x/05-execution.md"));
  assert.deepEqual(report.findings.filter((finding) => finding.code.startsWith("EXEC")).map((finding) => [finding.code, finding.severity]), [["EXEC-0", "warning"]]);
});

const FORMAT_3_LOG = (record) => [
  "<!-- mgr-execution-format: 3 -->", "# Log", "",
  "## P0.1 — First", "- **review:** block", "",
  record,
  "## Custo de comissão", "",
  "| task | agent | model | effort | turns | cache read | cache created | output | determined | lines |",
  "|---|---|---|---|---|---|---|---|---|---|",
  "| P0.1 | orquestrador | opus | — | — | — | — | — | forma | 10 |", "",
].join("\n");

test("should exit 1 naming the block and the field when the record of a closed block is incomplete", () => {
  const record = "## Block P0 — Zero\n- **review:** independent · mgr-review · 0 standards · 0 spec\n- **summary:** done\n- **outside_list:** 0\n";
  const { exitCode, output } = run(repoWith(FORMAT_3_LOG(record)));
  assert.equal(exitCode, 1);
  assert.ok(output.includes("EXEC-5"));
  assert.ok(output.includes(messages.artifactExec5Message("P0", "open-invalid")));
});

test("should exit 0 when the record of a closed block is complete, with an independent or an explained degraded review", () => {
  for (const review of ["independent · mgr-review · 0 standards · 0 spec", "degraded · the engine has no agent"]) {
    const record = `## Block P0 — Zero\n- **review:** ${review}\n- **summary:** done\n- **open:** 0\n- **outside_list:** 2\n`;
    const { exitCode, output } = run(repoWith(FORMAT_3_LOG(record)));
    assert.equal(exitCode, 0, output);
    assert.ok(!output.includes("EXEC-"));
  }
});
