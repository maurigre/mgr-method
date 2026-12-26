import { test } from "node:test";
import assert from "node:assert/strict";

import { handoffGuard, handoffGuardOutput } from "../../src/session/handoff-guard.js";
import { HANDOFF_DUE_FILE } from "../../src/session/handoff-due.js";
import { getMessages } from "../../src/core/messages.js";

const record = { schemaVersion: 1, slug: "demo", task: "P1.1", session: "session-a", tokens: 320837, ceiling: 307000 };
const set = { state: "set", record };
const stdin = (session) => JSON.stringify({ session_id: session, tool_name: "Agent" });

test("should allow with input-invalid when the text carries no string session id", () => {
  for (const text of ["not json", "", "null", "3", '"session-a"', "[]", "{}", '{"session_id":1}']) {
    assert.deepEqual(handoffGuard({ text, due: set }), { decision: "allow", reason: "input-invalid" }, text);
  }
});

test("should allow with absent when there is no record", () => {
  const result = handoffGuard({ text: stdin("session-a"), due: { state: "absent" } });
  assert.deepEqual(result, { decision: "allow", reason: "absent" });
});

test("should allow with invalid and carry why the record cannot be read", () => {
  const result = handoffGuard({ text: stdin("session-a"), due: { state: "invalid", reason: "not-json" } });
  assert.deepEqual(result, { decision: "allow", reason: "invalid", detail: "not-json" });
});

test("should report an invalid record even when the text is invalid too", () => {
  const result = handoffGuard({ text: "not json", due: { state: "invalid", reason: "schema-version" } });
  assert.deepEqual(result, { decision: "allow", reason: "invalid", detail: "schema-version" });
});

test("should allow with other-session when the record belongs to another session", () => {
  const result = handoffGuard({ text: stdin("session-b"), due: set });
  assert.deepEqual(result, { decision: "allow", reason: "other-session" });
});

test("should deny with the record when it belongs to the same session", () => {
  assert.deepEqual(handoffGuard({ text: stdin("session-a"), due: set }), { decision: "deny", record });
});

test("should output the PreToolUse denial with the reason from the message table", () => {
  for (const lang of ["en", "pt-BR"]) {
    const messages = getMessages(lang);
    const output = JSON.parse(handoffGuardOutput({ decision: "deny", record }, messages));
    assert.deepEqual(Object.keys(output), ["hookSpecificOutput"]);
    assert.deepEqual(Object.keys(output.hookSpecificOutput), [
      "hookEventName",
      "permissionDecision",
      "permissionDecisionReason",
    ]);
    assert.equal(output.hookSpecificOutput.hookEventName, "PreToolUse");
    assert.equal(output.hookSpecificOutput.permissionDecision, "deny");
    assert.equal(
      output.hookSpecificOutput.permissionDecisionReason,
      messages.handoffGuardDenied("P1.1", 320837, 307000, HANDOFF_DUE_FILE),
    );
  }
});

test("should output an empty string when the commission is allowed", () => {
  for (const reason of ["input-invalid", "absent", "invalid", "other-session"]) {
    assert.equal(handoffGuardOutput({ decision: "allow", reason }, getMessages("en")), "", reason);
  }
});
