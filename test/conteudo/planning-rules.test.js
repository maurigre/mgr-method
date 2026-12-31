import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import * as bundle from "../../src/core/bundle.js";
import { readFlat } from "../helpers/flat-text.js";
import { AGENTS } from "../../src/core/catalog.js";
import { tempDir } from "../../scripts/lib/tmp.mjs";
import { validateStructure } from "../../src/sdd/spec-validation.js";

const SPEC_CREATE = readFlat(path.join(bundle.skillsDir(), "spec-create", "SKILL.md"));
const PLAN_TEMPLATE = readFlat(path.join(bundle.skillsDir(), "spec-create", "templates", "04-plan.md"));
const COMPLETION_TEMPLATE = readFlat(path.join(bundle.skillsDir(), "spec-create", "templates", "06-completion.md"));
const SPEC_EXECUTE = readFlat(path.join(bundle.skillsDir(), "spec-execute", "SKILL.md"));
const CODE_ANALYZER = readFlat(path.join(bundle.skillsDir(), "code-analyzer", "SKILL.md"));
const CONFIGURE_AGENTS = readFlat(path.join(bundle.skillsDir(), "configure-agents", "SKILL.md"));
const REVIEW_AGENT = readFlat(path.join(bundle.agentsDir(), "mgr-review.md"));
const TASK_AGENT = readFlat(path.join(bundle.agentsDir(), "mgr-task.md"));
const QUALITY_RULES = readFlat(path.join(bundle.sharedDir(), "quality", "quality-rules.md"));
const LAWS = readFlat(path.join(bundle.sharedDir(), "laws", "execution-laws.md"));

const lawText = (id) => {
  const start = LAWS.indexOf(`### ${id} `);
  const end = LAWS.indexOf("### L", start + 1);
  return LAWS.slice(start, end);
};

const markdownUnder = (directory) =>
  readdirSync(directory, { recursive: true })
    .filter((name) => name.endsWith(".md"))
    .map((name) => path.join(directory, name));

test("should require the block review before the last spec done of a block in spec-execute", () => {
  assert.ok(SPEC_EXECUTE.includes("The block review comes before the block's last `spec done`** (log in format 3)."));
  assert.ok(SPEC_EXECUTE.includes("The cost of each round goes in with `--role review`, and its proof with"));
  assert.ok(SPEC_EXECUTE.includes("the block record says `degraded` with the reason"));
});

test("should send only a task of risk to its own review in spec-execute", () => {
  assert.ok(SPEC_EXECUTE.includes("**A task is of risk** when its plan declares `risk`"));
  assert.ok(SPEC_EXECUTE.includes("The self-check stays in every task"));
  assert.ok(!SPEC_EXECUTE.includes("Commission the per-task review to `mgr-task-review`"));
});

test("should describe the block review as the full mode of mgr-review in code-analyzer and mgr-review", () => {
  assert.ok(CODE_ANALYZER.includes("**Block review (full mode).** Before the last `spec done` of a priority block, `mgr-review` runs this skill"));
  assert.ok(CODE_ANALYZER.includes("The pack mode is not used for the block review."));
  assert.ok(CODE_ANALYZER.includes("With a named review pack (only for a task with a review of its own),"));
  assert.ok(REVIEW_AGENT.includes("the block review (full mode, the diff of the block and the whole spec, no pack)"));
  assert.ok(REVIEW_AGENT.includes("the closing gate (full mode, the whole feature)"));
});

test("should send the review of configure-agents to the risk tasks and to the end of each block", () => {
  assert.ok(CONFIGURE_AGENTS.includes("| `task-review` | `mgr-task-review` |"));
  assert.ok(CONFIGURE_AGENTS.includes("Once per task of risk"));
  assert.ok(CONFIGURE_AGENTS.includes("At the end of each block and at the closing gate"));
  assert.ok(!CONFIGURE_AGENTS.includes("Once per task |"));
});

test("should keep the per-task self-check as a separate step from the block review in the quality rules", () => {
  assert.ok(QUALITY_RULES.includes("The self-review stays in every task and does not replace the review of a task of risk or the block review."));
});

test("should make the mgr-task agent report other places of the same kind instead of editing them", () => {
  assert.ok(TASK_AGENT.includes("**Same kind, other places.**"));
  assert.ok(TASK_AGENT.includes("**Lines of the plan that went stale.**"));
  assert.ok(TASK_AGENT.includes("The skill that commissioned you decides whether to correct them"));
});

test("should define a task by its complete behavior and make more than 3 files a PLAN-3 warning in spec-create", () => {
  assert.ok(SPEC_CREATE.includes("a task that delivers a whole behavior may touch more than 3 files"));
  assert.ok(SPEC_CREATE.includes("`PLAN-3` reports that as a warning"));
  assert.ok(SPEC_CREATE.includes("12. **Mandatory granularity** (≤30/60 min); a task is a complete behavior, and more than 3 files is a `PLAN-3` warning."));
  assert.ok(!SPEC_CREATE.includes("≤ 3 files"));
  assert.ok(!SPEC_CREATE.includes("≤3 files"));
});

test("should declare the optional risk field and its meaning in spec-create", () => {
  assert.ok(SPEC_CREATE.includes("and the optional `risk` (`data`, `security` or `contract`"));
  assert.ok(SPEC_CREATE.includes("A task is of risk when it declares `risk` or when its `determined` is `decisao` (in both, an empty or unknown value counts too)"));
});

test("should require the places section before CHECKPOINT 3 in spec-create", () => {
  const section = SPEC_CREATE.indexOf("Before CHECKPOINT 3, every rule that the plan changes or creates is searched in the project");
  const checkpoint = SPEC_CREATE.indexOf("**CHECKPOINT 3 (blocking):**");
  assert.ok(section > 0);
  assert.ok(section < checkpoint);
  assert.ok(SPEC_CREATE.includes("A place that does not exist fails `PROV-2`."));
});

test("should ship the places section with the pattern, the places and the gap in the plan template", () => {
  assert.ok(PLAN_TEMPLATE.includes("## Lugares de cada regra"));
  assert.ok(PLAN_TEMPLATE.includes("This heading is format identity and stays as written, in any language."));
  assert.ok(PLAN_TEMPLATE.includes("**Pattern searched:** the pattern and the paths"));
  assert.ok(PLAN_TEMPLATE.includes("one per line, each ending in [code:<path>:<line>]"));
  assert.ok(PLAN_TEMPLATE.includes("**Not covered:** what the search did not reach"));
});

test("should declare the risk field and the PLAN-3 warning in the plan template", () => {
  assert.ok(PLAN_TEMPLATE.includes("`risk` is optional: `data`, `security` or `contract`"));
  assert.ok(PLAN_TEMPLATE.includes("More than 3 files in a task is a PLAN-3 warning, not an error."));
  assert.ok(!PLAN_TEMPLATE.includes("≤3 files"));
});

test("should fix the corrections at once in every place of the same kind, without a new task, in spec-execute", () => {
  assert.ok(SPEC_EXECUTE.includes("in every place of the same kind"));
  assert.ok(SPEC_EXECUTE.includes("No new task is created for a finding, and each place that was outside the plan's \"Lugares de cada regra\" is counted in `outside_list`."));
  assert.ok(SPEC_EXECUTE.includes("When the fix changes the spec or does not fit the approved work, STOP and ask"));
  assert.ok(!SPEC_EXECUTE.includes("fixed in the task that found them, whoever found them"));
});

test("should count a forgotten place of an approved rule in outside_list and stop on any other plan error in spec-execute", () => {
  assert.ok(SPEC_EXECUTE.includes("A place forgotten by a rule the plan already approved"));
  assert.ok(SPEC_EXECUTE.includes("counted in `outside_list` of the block record"));
  assert.ok(SPEC_EXECUTE.includes("A task that deletes or shortens a file named in that section has its line there updated, by you, when the task closes; `PROV-2` accuses only a file or a line that no longer exists. Any other plan error still stops you, as above."));
  assert.ok(SPEC_EXECUTE.includes("The exception is a place forgotten by a rule the plan already approved, which \"Fidelity to the plan\" tells you to correct and count."));
});

test("should name the kind of defect and the places seen in each finding of code-analyzer", () => {
  assert.ok(CODE_ANALYZER.includes("Each finding names the kind of defect and the other places of the same kind that the review saw"));
});

test("should ask the completion for the four numbers of RN-6 and the statement that they are an indication", () => {
  assert.ok(COMPLETION_TEMPLATE.includes("## Defects that escaped"));
  assert.ok(COMPLETION_TEMPLATE.includes("blocking findings, with citation, of the closing gate and of the external review that led to a fix: <n>"));
  assert.ok(COMPLETION_TEMPLATE.includes("tasks in the plan: <n>"));
  assert.ok(COMPLETION_TEMPLATE.includes("tasks created to fix findings: <n>"));
  assert.ok(COMPLETION_TEMPLATE.includes("sum of outside_list in the blocks' records, plus, with a log in format 1 or 2, the forgotten places counted in the tasks' decisions: <n>"));
  assert.ok(COMPLETION_TEMPLATE.includes("State that this result is an indication, not a proof."));
});

test("should describe mgr-task-review in the catalog as the review of a task with a review of its own", () => {
  assert.ok(AGENTS["task-review"].description.startsWith("MGR per-task review agent, for a task with a review of its own."));
});

test("should report PROV-2 for a place of the section that does not exist, and accept one that does", () => {
  const root = tempDir("planning-rules-places-");
  const directory = path.join(root, "specs", "demo");
  mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(root, "a.js"), "one line\n");
  const codesFor = (place) => {
    const plan = `<!-- mgr-plan-format: 1 -->\n# Plan\n\n### P0.1 — First\n- **artifact:** a\n- **done_when:** b\n\n## Lugares de cada regra\n\n- the place [code:${place}]\n`;
    writeFileSync(path.join(directory, "04-plan.md"), plan);
    return validateStructure(root, { slug: "demo" }).findings.map((finding) => finding.code);
  };
  assert.ok(codesFor("missing.js:1").includes("PROV-2"));
  assert.ok(!codesFor("a.js:1").includes("PROV-2"));
});

test("should state in L4.8 the exception to the checkpoint, its three conditions and what always waits", () => {
  const law = lawText("L4.8");
  assert.ok(law.includes("**The only exception is the checkpoint at the end of a priority block.** It does not wait for the user when the three conditions hold, all read from disk:"));
  assert.ok(law.includes("1. the automatic mode is on and valid for this folder, turned on by the user;"));
  assert.ok(law.includes("2. the record of the block has a `review` that starts with `independent`, and `open: 0`;"));
  assert.ok(law.includes("3. the `summary` of the block is written in that record."));
  assert.ok(law.includes("A condition that could not be checked does not hold, and the checkpoint waits."));
  assert.ok(law.includes("**What always waits for the user, in any mode:** the approval of the PRD, of the spec and of the plan, and every commit and push."));
});

test("should keep the exception conditions only in L4.8 and out of every skill, agent and other shared file", () => {
  const laws = path.join(bundle.sharedDir(), "laws", "execution-laws.md");
  const skills = markdownUnder(bundle.skillsDir());
  const agents = markdownUnder(bundle.agentsDir());
  const shared = markdownUnder(bundle.sharedDir()).filter((file) => file !== laws);
  assert.ok(skills.length > 0);
  assert.ok(agents.length > 0);
  assert.ok(shared.length > 0);
  const phrases = [
    "The only exception is the checkpoint at the end",
    "the automatic mode is on and valid",
    "has a `review` that starts with `independent`, and `open: 0`",
    "the `summary` of the block is written in that record",
    "What always waits for the user, in any mode",
  ];
  for (const phrase of phrases) {
    assert.equal(LAWS.split(phrase).length - 1, 1);
    for (const file of [...skills, ...agents, ...shared]) {
      assert.ok(!readFlat(file).includes(phrase), file);
    }
  }
});

test("should point L3.4, L3.8, spec-execute and spec-create to L4.8 and drop the unconditional waits", () => {
  assert.ok(lawText("L3.4").includes("which waits for the user except where `L4.8` allows it"));
  assert.ok(lawText("L3.4").includes("no: go on in this session, after the block checkpoint (`L4.8`)"));
  assert.ok(lawText("L3.8").includes("after the block checkpoint (`L4.8`), and go on in a new one."));
  assert.ok(!LAWS.includes("which stays blocking"));
  assert.ok(!LAWS.includes("write the hand-off and go on in a new one."));
  assert.ok(SPEC_EXECUTE.includes("when they wait is `L4.8`."));
  assert.ok(SPEC_EXECUTE.includes("wait for the user's ok, except where `L4.8` allows going on without it."));
  assert.ok(SPEC_EXECUTE.includes("which waits for the user except where `L4.8` allows it."));
  assert.ok(SPEC_EXECUTE.includes("go on in this session after the block checkpoint (`L4.8`)"));
  assert.ok(!SPEC_EXECUTE.includes("which stays blocking"));
  assert.ok(!SPEC_EXECUTE.includes("wait for the user's ok."));
  assert.ok(SPEC_CREATE.includes("CHECKPOINTs 1 to 3 always blocking and the block checkpoints ruled by `L4.8`"));
  assert.ok(SPEC_CREATE.includes("## Flow — 6 phases, with CHECKPOINTs 1 to 3 and the block checkpoints (`L4.8`)"));
  assert.ok(SPEC_CREATE.includes("applies the checkpoints per priority block (`L4.8`)"));
  assert.ok(SPEC_CREATE.includes("after the block checkpoint (`L4.8`)"));
  assert.ok(SPEC_CREATE.includes("**CHECKPOINTs 1 to 3 are blocking.** Never skip; waiting for the answer is mandatory. The checkpoint at the end of a priority block follows `L4.8`."));
  assert.ok(!SPEC_CREATE.includes("**Checkpoints are blocking.**"));
});

test("should say in L3.3 that the end of a priority block archives the record of that block", () => {
  assert.ok(lawText("L3.3").includes("(a structured block per task: what was done, files, decisions; and, at the end of a priority block, the record of that block)"));
});

test("should require the independent review of the block and of a task of risk in L6.2", () => {
  const law = lawText("L6.2");
  assert.ok(law.includes("**Where it is mandatory:** the review of each priority block, before the block closes, the review of each task of risk, and the closing gate."));
  assert.ok(law.includes("A task without risk is covered by the review of its block, and its self-check does not replace that review."));
  assert.ok(law.includes("In an execution log in format 1 or 2 there is no review by block, and every task keeps a review of its own."));
});

test("should carry the forgotten place and the stop for any other plan error in L4.3, L4.4 and L4.5", () => {
  assert.ok(lawText("L4.3").includes("The one exception is a **forgotten place**: a place that applies a rule the plan already approved and that is missing from the plan's list of places."));
  assert.ok(lawText("L4.3").includes("It is corrected in the task that finds it and counted in `outside_list` of the block record, or in the task's `decisions` field when the log is in format 1 or 2."));
  assert.ok(lawText("L4.4").includes("A forgotten place (`L4.3`) is not a wrong plan. Neither is a line of the plan's list of places that went stale because the task deleted or shortened the file it names: the line is updated when that task closes. Any other error of the plan stops the work."));
  assert.ok(lawText("L4.5").includes("Correcting a forgotten place (`L4.3`) is not added scope, because the rule was already approved, and it is never silent, because it is counted."));
});

test("should not ask for an independent review of every task in the skills, the review agent and the laws", () => {
  const everyTask = /(every|each|all) tasks?(?! of risk)[^.]{0,80}independent|independent[^.]{0,80}(every|each|all) tasks?(?! of risk)/i;
  const everyTaskReviewed = /(every|each|all) tasks? (is|are|gets?|goes|must|has to) [^.]{0,60}review|reviews? (of )?(every|each|all) tasks?(?! of risk)/i;
  const olderFormats = "In a log in format 1 or 2, every task keeps a review of its own (`independent` or `degraded`)";
  assert.ok(SPEC_EXECUTE.includes(olderFormats));
  for (const text of [SPEC_EXECUTE.replace(olderFormats, ""), CODE_ANALYZER, CONFIGURE_AGENTS, REVIEW_AGENT, LAWS]) {
    assert.doesNotMatch(text, everyTask);
    assert.doesNotMatch(text, everyTaskReviewed);
  }
  assert.ok(SPEC_EXECUTE.includes("Only a task of risk gets its own review. Every other task registers `review: block`"));
  assert.ok(CODE_ANALYZER.includes("which is commissioned only for a task of risk, or for any task when the execution log is in format 1 or 2."));
  assert.ok(REVIEW_AGENT.includes("and the review of a task of risk (with its pack when one is named). With an execution log in format 1 or 2, every task has that review."));
});

test("should tell spec-execute how a started feature takes the review by block", () => {
  assert.ok(SPEC_EXECUTE.includes("**This is the rule of a log in format 3.**"));
  assert.ok(SPEC_EXECUTE.includes("change the marker to `3` by hand"));
  assert.ok(SPEC_EXECUTE.includes("write the record of each block already closed: `EXEC-5` asks for it. Its `review` is `degraded · reviewed task by task`, and `independent` only after `mgr-review` reviews that block. Its `outside_list` is the sum of the forgotten places counted in the `decisions` of its tasks."));
  assert.ok(SPEC_EXECUTE.includes("no block record is asked, and a forgotten place is counted in the task's `decisions` field."));
});

test("should have what is corrected after a review reviewed again before its proof, and bind who commissions it", () => {
  const law = lawText("L6.2");
  assert.ok(law.startsWith("### L6.2 — Anti-self-confirmation `[Planner, Executor, Verifier]`"));
  assert.ok(law.includes("what it changed is reviewed again before the proof of the review is recorded, and only what it changed."));
  assert.ok(SPEC_EXECUTE.includes("Then `mgr-review` reviews the corrections, and only them, in the full mode"));
  assert.ok(SPEC_EXECUTE.includes("What is corrected after it is seen by the block review; in a log in format 1 or 2, which has none, by a next round of the task's own review."));
  for (const text of [SPEC_EXECUTE, SPEC_CREATE]) assert.ok(text.includes("What that review leads you to correct is reviewed again before it is recorded."));
  assert.ok(SPEC_EXECUTE.includes("a correction nobody reviewed is not recorded as reviewed (`L6.2`)"));
  assert.ok(SPEC_EXECUTE.includes("Its corrections are reviewed as those of the block review are, before `spec reviewed`."));
  assert.ok(SPEC_CREATE.includes("What is corrected after it is reviewed again by `mgr-review`, and only that, before `spec reviewed` (`L6.2`)."));
});

test("should treat the closing gate as mandatory in the laws and in the skills", () => {
  assert.ok(lawText("L6.2").includes("and the closing gate."));
  assert.ok(SPEC_CREATE.includes("**Final review (the closing gate, mandatory: `L6.2`):**"));
  assert.ok(SPEC_EXECUTE.includes("the closing gate, the full review by `mgr-review` over the whole feature, which is not optional (`L6.2`)"));
  assert.ok(!CODE_ANALYZER.includes("suggests"));
});
