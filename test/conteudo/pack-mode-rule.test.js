import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import * as bundle from "../../src/core/bundle.js";

const flat = (file) => readFileSync(file, "utf8").replace(/\s+/g, " ");
const CODE_ANALYZER = flat(path.join(bundle.skillsDir(), "code-analyzer", "SKILL.md"));
const SPEC_EXECUTE = flat(path.join(bundle.skillsDir(), "spec-execute", "SKILL.md"));
const REVIEW_AGENT = flat(path.join(bundle.agentsDir(), "mgr-review.md"));

test("should bind the pack-mode reading rule to a commission that names a pack and free the closing gate", () => {
  assert.ok(CODE_ANALYZER.includes("**Pack-mode reading rule.** It holds only while the commission names a pack; the closing gate, which hands over no pack, reads the whole feature and is not bound by it."));
});

test("should forbid whole reads of the governed files in pack mode", () => {
  assert.ok(CODE_ANALYZER.includes("**Never read whole:** `03-spec.md`, `04-plan.md`, `05-execution.md`, `02-prd.md` and `execution-laws.md`."));
  assert.ok(CODE_ANALYZER.includes("listed in the report under `## Disk reads beyond the pack`"));
});

test("should say that spec cost reports the whole-file reads after the fact", () => {
  assert.ok(CODE_ANALYZER.includes("`spec cost` reports afterwards the whole-file reads of those files and of the guide (`fullReads`), without preventing them."));
});

test("should keep the review agent body neutral about which agent it is and send the closing gate to the full mode", () => {
  assert.ok(REVIEW_AGENT.includes("without a pack, as in the closing gate, review in the full mode and read the whole feature."));
  assert.ok(REVIEW_AGENT.includes("by line range and never whole for the files the skill forbids in pack mode."));
  assert.ok(!REVIEW_AGENT.includes("mgr-task-review"));
});

test("should commission the per-task review to mgr-task-review with the fallback declared and keep the gate on mgr-review", () => {
  assert.ok(SPEC_EXECUTE.includes("Commission the per-task review to `mgr-task-review`"));
  assert.ok(SPEC_EXECUTE.includes("`node {{MGR_RUNTIME}} agents task-review --json` gives its model and effort"));
  assert.ok(SPEC_EXECUTE.includes("commission `mgr-review` instead and declare the degradation in the log. The closing gate stays on `mgr-review`."));
  assert.ok(!SPEC_EXECUTE.includes("Send that per-task review to the `code-analyzer`, which runs in the validation gate"));
});

test("should record the per-task review cost with its own role and route the full-read warning to the log", () => {
  assert.ok(SPEC_EXECUTE.includes("--role <task|task-review|review>"));
  assert.ok(SPEC_EXECUTE.includes("Put that warning in the task's log block"));
});
