import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { specDone } from "../../src/commands/spec.js";
import { getMessages } from "../../src/core/messages.js";
import { HANDOFF_DUE_FILE } from "../../src/session/handoff-due.js";
import {
  CEILING, addTranscripts, commandRunner, completeLog, handoffStateLines, specDoneProject, transcriptDir, writeManifest,
} from "../helpers/spec-done-project.js";
import { tempDir } from "../../scripts/lib/tmp.mjs";

const messages = getMessages("en");
const HOME = tempDir("mgr-spec-done-guard-home-");

const TASK = (id, dependsOn) => [
  `### ${id} — Task`,
  "- **priority:** P0",
  `- **depends_on:** [${dependsOn}]`,
  "- **files:** [a.js]",
  "- **artifact:** a",
  "- **done_when:** b",
  "- **status:** todo",
  "",
];
const PLAN_HEAD = ["<!-- mgr-plan-format: 1 -->", "# Plan", ""];
const OPEN_BLOCK_PLAN = [...PLAN_HEAD, ...TASK("P0.1", ""), ...TASK("P0.2", "P0.1")].join("\n");
const CLOSING_PLAN = [...PLAN_HEAD, ...TASK("P0.1", "")].join("\n");
const LOG = completeLog("Task");

const project = ({ tokens, plan = OPEN_BLOCK_PLAN } = {}) => {
  const root = specDoneProject({ prefix: "mgr-spec-done-guard-", plan, log: LOG });
  writeManifest(root, JSON.stringify({ engines: ["claude-code"] }));
  addTranscripts(transcriptDir(HOME, root), tokens === undefined ? [] : [{ name: "s.jsonl", tokens }]);
  return root;
};

const runCommand = commandRunner(HOME);
const run = (root, flags = {}) => runCommand(specDone, root, ["x", "P0.1"], flags);

const recordPath = (root) => path.join(root, HANDOFF_DUE_FILE);
const recordOf = (session) => `${JSON.stringify({ schemaVersion: 1, slug: "x", task: "P0.0", session, tokens: 2, ceiling: 1 })}\n`;
const writeRecord = (root, session) => {
  mkdirSync(path.dirname(recordPath(root)), { recursive: true });
  writeFileSync(recordPath(root), recordOf(session));
};

const stateLines = handoffStateLines(messages);
const guardLines = (lines, tokens) =>
  lines.slice(lines.indexOf(messages.specDoneContextMeasured(tokens, CEILING, "conservative-default")) + 1, -stateLines.length);

test("should record the hand-off due between the context lines and the state block when the ceiling is reached", () => {
  const root = project({ tokens: CEILING });
  const { exitCode, out } = run(root);
  assert.equal(exitCode, 0);
  assert.deepEqual(out.slice(2), [
    messages.specDoneContextMeasured(CEILING, CEILING, "conservative-default"),
    messages.specDoneHandoffCeiling,
    messages.specDoneHandoffGuardWriting(HANDOFF_DUE_FILE),
    messages.specDoneHandoffGuardWritten(HANDOFF_DUE_FILE),
    ...stateLines,
  ]);
  assert.deepEqual(JSON.parse(readFileSync(recordPath(root), "utf8")), {
    schemaVersion: 1, slug: "x", task: "P0.1", session: "s", tokens: CEILING, ceiling: CEILING,
  });
});

test("should clear the record of the same session when the measured context is under the ceiling", () => {
  const root = project({ tokens: CEILING - 1 });
  writeRecord(root, "s");
  const { exitCode, out } = run(root);
  assert.equal(exitCode, 0);
  assert.deepEqual(guardLines(out, CEILING - 1), [
    messages.specDoneHandoffGuardClearing(HANDOFF_DUE_FILE),
    messages.specDoneHandoffGuardCleared(HANDOFF_DUE_FILE),
  ]);
  assert.equal(existsSync(recordPath(root)), false);
});

test("should clear the record and write none when the only hand-off reason is the end of the block", () => {
  const root = project({ tokens: 10, plan: CLOSING_PLAN });
  writeRecord(root, "s");
  const { exitCode, out } = run(root);
  assert.equal(exitCode, 0);
  assert.deepEqual(guardLines(out, 10), [
    messages.specDoneHandoffBlockEndContinue("P0"),
    messages.specDoneHandoffGuardClearing(HANDOFF_DUE_FILE),
    messages.specDoneHandoffGuardCleared(HANDOFF_DUE_FILE),
  ]);
  assert.equal(existsSync(recordPath(root)), false);
});

test("should keep the record of another session and print no guard line", () => {
  const root = project({ tokens: 10 });
  writeRecord(root, "other");
  const { exitCode, out } = run(root);
  assert.equal(exitCode, 0);
  assert.deepEqual(guardLines(out, 10), []);
  assert.equal(readFileSync(recordPath(root), "utf8"), recordOf("other"));
});

test("should print no guard line and create no record when there is none under the ceiling", () => {
  const root = project({ tokens: 10 });
  const { exitCode, out } = run(root);
  assert.equal(exitCode, 0);
  assert.deepEqual(guardLines(out, 10), []);
  assert.equal(existsSync(recordPath(root)), false);
});

test("should leave the record untouched and print no guard line when the context is not measured", () => {
  const root = project();
  writeRecord(root, "s");
  const { exitCode, out } = run(root);
  assert.equal(exitCode, 0);
  assert.deepEqual(out.slice(2), [messages.specDoneContextUnavailable("no-transcript"), ...stateLines]);
  assert.equal(readFileSync(recordPath(root), "utf8"), recordOf("s"));
});

test("should declare the failed write of the record and still exit 0", () => {
  const root = project({ tokens: CEILING });
  mkdirSync(recordPath(root), { recursive: true });
  const { exitCode, out } = run(root);
  assert.equal(exitCode, 0);
  assert.deepEqual(guardLines(out, CEILING), [
    messages.specDoneHandoffCeiling,
    messages.specDoneHandoffGuardWriting(HANDOFF_DUE_FILE),
    messages.specDoneHandoffGuardFailed(HANDOFF_DUE_FILE, "unexpected-type"),
  ]);
});

test("should declare the failed removal of the record and still exit 0", { skip: process.getuid?.() === 0 }, () => {
  const root = project({ tokens: 10 });
  writeRecord(root, "s");
  chmodSync(path.dirname(recordPath(root)), 0o500);
  try {
    const { exitCode, out } = run(root);
    assert.equal(exitCode, 0);
    assert.deepEqual(guardLines(out, 10), [
      messages.specDoneHandoffGuardClearing(HANDOFF_DUE_FILE),
      messages.specDoneHandoffGuardFailed(HANDOFF_DUE_FILE, "EACCES"),
    ]);
    assert.equal(readFileSync(recordPath(root), "utf8"), recordOf("s"));
  } finally {
    chmodSync(path.dirname(recordPath(root)), 0o700);
  }
});

test("should send the guard lines to the error output with --json and exit 0", () => {
  const root = project({ tokens: CEILING });
  const { exitCode, out, err } = run(root, { json: true });
  assert.equal(exitCode, 0);
  assert.equal(JSON.parse(out.join("\n")).outcome, "marked");
  assert.deepEqual(guardLines(err, CEILING), [
    messages.specDoneHandoffCeiling,
    messages.specDoneHandoffGuardWriting(HANDOFF_DUE_FILE),
    messages.specDoneHandoffGuardWritten(HANDOFF_DUE_FILE),
  ]);
});
