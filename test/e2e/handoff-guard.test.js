import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { closeSync, mkdirSync, openSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "../../scripts/lib/tmp.mjs";
import { getMessages } from "../../src/core/messages.js";
import { HANDOFF_DUE_FILE } from "../../src/session/handoff-due.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ENTRY = path.join(ROOT, "bin", "mgr-runtime.js");
const MESSAGES = getMessages("en");

const runEntry = (cwd, options, ...args) => spawnSync(process.execPath, [ENTRY, ...args], {
  cwd,
  encoding: "utf8",
  env: { ...process.env, LC_ALL: "C", NO_COLOR: "1" },
  ...options,
});

const runWithInput = (cwd, input, ...args) => runEntry(cwd, { input }, ...args);

const withProject = (body) => () => {
  const dir = tempDir("mgr-handoff-guard-");
  try {
    mkdirSync(path.join(dir, "docs", "sdd"), { recursive: true });
    mkdirSync(path.join(dir, "specs", "demo"), { recursive: true });
    writeFileSync(path.join(dir, "docs", "sdd", "CONSTITUTION.md"), "# Constitution\n");
    writeFileSync(path.join(dir, "docs", "sdd", "00-overview.md"), "# Overview\n");
    writeFileSync(path.join(dir, "specs", "demo", "01-brief.md"), "# Brief\n");
    body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const writeDue = (dir, content) => {
  mkdirSync(path.join(dir, ".specs-cache"), { recursive: true });
  writeFileSync(path.join(dir, HANDOFF_DUE_FILE), content);
};

const RECORD = JSON.stringify({
  schemaVersion: 1, slug: "demo", task: "P1.1", session: "session-a", tokens: 300000, ceiling: 250000,
});

const hookInput = (session) => JSON.stringify({ session_id: session });

const runGuard = (dir, input) => runWithInput(dir, input, "handoff-guard", "--hook", "claude-code");

test("should deny the commission only in the session that owns the hand-off and exit 0 in every case", withProject((dir) => {
  writeDue(dir, RECORD);
  const sameSession = runGuard(dir, hookInput("session-a"));
  assert.equal(sameSession.status, 0, sameSession.stderr);
  const decision = JSON.parse(sameSession.stdout).hookSpecificOutput;
  assert.equal(decision.hookEventName, "PreToolUse");
  assert.equal(decision.permissionDecision, "deny");
  assert.equal(decision.permissionDecisionReason, MESSAGES.handoffGuardDenied("P1.1", 300000, 250000, HANDOFF_DUE_FILE));
  assert.equal(sameSession.stderr, "");

  const otherSession = runGuard(dir, hookInput("session-b"));
  assert.equal(otherSession.status, 0, otherSession.stderr);
  assert.equal(otherSession.stdout, "");

  const invalidInput = runGuard(dir, "not json");
  assert.equal(invalidInput.status, 0, invalidInput.stderr);
  assert.equal(invalidInput.stdout, "");
  assert.equal(invalidInput.stderr, "");

  rmSync(path.join(dir, HANDOFF_DUE_FILE));
  const noRecord = runGuard(dir, hookInput("session-a"));
  assert.equal(noRecord.status, 0, noRecord.stderr);
  assert.equal(noRecord.stdout, "");
  assert.equal(noRecord.stderr, "");

  writeDue(dir, "not json");
  const invalidRecord = runGuard(dir, hookInput("session-a"));
  assert.equal(invalidRecord.status, 0, invalidRecord.stderr);
  assert.equal(invalidRecord.stdout, "");
  assert.equal(invalidRecord.stderr.trim(), MESSAGES.handoffGuardInvalid(HANDOFF_DUE_FILE, "not-json"));
}));

test("should exit 0 with no output when the hook engine is unknown or missing", withProject((dir) => {
  writeDue(dir, "not json");
  const unknownEngine = runWithInput(dir, hookInput("session-a"), "handoff-guard", "--hook", "nope");
  assert.equal(unknownEngine.status, 0, unknownEngine.stderr);
  assert.equal(unknownEngine.stdout, "");
  assert.equal(unknownEngine.stderr, "");

  const noHook = runWithInput(dir, hookInput("session-a"), "handoff-guard");
  assert.equal(noHook.status, 0, noHook.stderr);
  assert.equal(noHook.stdout, "");
  assert.equal(noHook.stderr, "");
}));

test("should declare the invalid record on stderr when the stdin cannot be read", withProject((dir) => {
  writeDue(dir, "not json");
  const stdinFile = openSync(path.join(dir, "stdin.txt"), "w");
  let result;
  try {
    result = runEntry(dir, { stdio: [stdinFile, "pipe", "pipe"] }, "handoff-guard", "--hook", "claude-code");
  } finally {
    closeSync(stdinFile);
  }
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr.trim(), MESSAGES.handoffGuardInvalid(HANDOFF_DUE_FILE, "not-json"));
}));
