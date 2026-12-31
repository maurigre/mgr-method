import { test } from "node:test";
import assert from "node:assert/strict";
import { REASONS, blockClosed, decideDone, markDone, regenerateProgress, renderProgress } from "../../src/sdd/plan-progress.js";
import { check } from "../../src/sdd/plan-rules.js";
import { parse, progressItems } from "../../src/sdd/plan-parser.js";
import { getMessages } from "../../src/core/messages.js";
import { InvariantError } from "../../src/core/errors.js";
import { check as checkExecution } from "../../src/sdd/execution-rules.js";
import { parse as parseLog } from "../../src/sdd/execution-parser.js";

const OPEN = "<!-- >>> mgr-progress >>> -->";
const CLOSE = "<!-- <<< mgr-progress <<< -->";

const PLAN = [
  "<!-- mgr-plan-format: 1 -->",
  "# Plan",
  "",
  "Intro.",
  "",
  "### P0.1 — First",
  "- **depends_on:** []",
  "- **status:** todo",
  "",
  "### P0.2 — Second",
  "- **depends_on:** [P0.1]",
  "",
].join("\n");

const markedPlan = (text, taskId) => markDone(text, parse(text), taskId);
const clearLog = { state: "regular", file: "specs/x/05-execution.md", findings: [] };
const decide = (text, taskId, execution = clearLog) => decideDone({ taskId, text, parsed: parse(text), execution });

test("should render the block with one line per task and the mark of its status", () => {
  assert.deepEqual(renderProgress([{ id: "P0.1", title: "First", done: true }, { id: "P0.2", title: "Second", done: false }]), [
    OPEN, "- [x] P0.1 — First", "- [ ] P0.2 — Second", CLOSE,
  ]);
});

test("should replace the status line and create the block right after the title, keeping every other line", () => {
  assert.equal(markedPlan(PLAN, "P0.1"), [
    "<!-- mgr-plan-format: 1 -->",
    "# Plan",
    "",
    OPEN, "- [x] P0.1 — First", "- [ ] P0.2 — Second", CLOSE,
    "",
    "Intro.",
    "",
    "### P0.1 — First",
    "- **depends_on:** []",
    "- **status:** done",
    "",
    "### P0.2 — Second",
    "- **depends_on:** [P0.1]",
    "",
  ].join("\n"));
});

test("should add the status line after the last field when the task has none", () => {
  const text = markedPlan(PLAN.replace("- **status:** todo", "- **status:** done"), "P0.2");
  assert.match(text, /### P0\.2 — Second\n- \*\*depends_on:\*\* \[P0\.1\]\n- \*\*status:\*\* done\n$/);
});

test("should add the status line right after the header when the task has no field", () => {
  const text = markedPlan("# Plan\n\n### P0.1 — Only\nProse.\n", "P0.1");
  assert.match(text, /### P0\.1 — Only\n- \*\*status:\*\* done\nProse\.\n$/);
});

test("should regenerate an existing block in place and leave the text around it byte for byte", () => {
  const stale = PLAN.replace("Intro.", ["Intro.", "", OPEN, "- [x] P0.2 — Old title", CLOSE, "", "Tail."].join("\n"));
  const text = markedPlan(stale, "P0.1");
  assert.equal(text, stale
    .replace("- [x] P0.2 — Old title", "- [x] P0.1 — First\n- [ ] P0.2 — Second")
    .replace("- **status:** todo", "- **status:** done"));
});

test("should create the block after the format marker when there is no title, and at the top without both", () => {
  assert.ok(markedPlan("<!-- mgr-plan-format: 1 -->\n### P0.1 — A\n", "P0.1").startsWith(`<!-- mgr-plan-format: 1 -->\n\n${OPEN}\n- [x] P0.1 — A\n${CLOSE}\n\n### P0.1`));
  assert.ok(markedPlan("### P0.1 — A\n", "P0.1").startsWith(`${OPEN}\n- [x] P0.1 — A\n${CLOSE}\n\n### P0.1`));
});

test("should keep the CRLF line endings of the file in every line it writes", () => {
  const text = markedPlan(PLAN.replaceAll("\n", "\r\n"), "P0.2");
  assert.equal(text.replaceAll("\r\n", "").includes("\n"), false);
  assert.match(text, /- \*\*status:\*\* done\r\n$/);
});

test("should give the last line its break when the status is added at the end of a file without a final break", () => {
  assert.equal(markedPlan("### P0.1 — A\n- **depends_on:** []", "P0.1"),
    `${OPEN}\n- [x] P0.1 — A\n${CLOSE}\n\n### P0.1 — A\n- **depends_on:** []\n- **status:** done`);
});

test("should ignore a status line and a block written inside a fenced example", () => {
  const fence = ["```markdown", OPEN, "- [ ] P9.9 — Example", CLOSE, "- **status:** todo", "```"].join("\n");
  const text = markedPlan(`# Plan\n\n### P0.1 — A\n${fence}\n`, "P0.1");
  assert.ok(text.includes(fence), text);
  assert.match(text, /### P0\.1 — A\n- \*\*status:\*\* done\n```markdown/);
  assert.ok(text.startsWith(`# Plan\n\n${OPEN}\n- [x] P0.1 — A\n${CLOSE}\n`), text);
});

test("should give a plan the parser reads back with the task done and the block equal to the status", () => {
  const reparsed = parse(markedPlan(PLAN, "P0.1"));
  assert.equal(reparsed.tasks.find((task) => task.id === "P0.1").status, "done");
  assert.equal(reparsed.progress.closed, true);
  assert.deepEqual(reparsed.progress.items.map(({ id, done, title }) => ({ id, title, done })), progressItems(reparsed.tasks));
});

test("should mark the task done when the only fences are outside a complete block", () => {
  const example = ["```", "npm test", "```"].join("\n");
  const text = PLAN.replace("Intro.", [example, OPEN, "- [ ] P0.1 — First", "- [ ] P0.2 — Second", CLOSE, "", example].join("\n"));
  const decision = decide(text, "P0.1");
  assert.equal(decision.outcome, "marked");
  assert.equal(decision.text, text.replace("- [ ] P0.1", "- [x] P0.1").replace("- **status:** todo", "- **status:** done"));
});

const UNCLOSED = PLAN.replace("Intro.", `${OPEN}\n- [ ] P0.1 — First`);

test("should throw managedBlockNoClosingLine naming the plan when the block is opened and never closed", () => {
  assert.throws(() => markDone(UNCLOSED, parse(UNCLOSED), "P0.1", { file: "specs/x/04-plan.md" }),
    (error) => error.key === "managedBlockNoClosingLine" && error.params[0] === "specs/x/04-plan.md");
});

test("should refuse a plan whose block has no closing line, together with the other refusals", () => {
  assert.deepEqual(decideDone({ taskId: "P0.2", text: UNCLOSED, parsed: parse(UNCLOSED), execution: clearLog, file: "specs/x/04-plan.md" }), {
    outcome: "refused",
    reasons: [{ code: "dependency-open", ids: ["P0.1"] }, { code: "progress-block-unclosed", file: "specs/x/04-plan.md" }],
  });
});

test("should refuse a closing border in a second carriage return, which neither the parser nor the writer sees as one", () => {
  const closing = `${CLOSE}\r\r\n`;
  const text = PLAN.replace("Intro.\n", `${OPEN}\n- [ ] P0.1 — First\n- [ ] P0.2 — Second\n${closing}`);
  assert.equal(parse(text).progress.closed, false);
  assert.deepEqual(decide(text, "P0.1").reasons, [
    { code: "progress-block-unclosed", file: "04-plan.md" }, { code: "progress-block-malformed", file: "04-plan.md" },
  ]);
});

test("should refuse with unknown-task when the plan has no such task", () => {
  assert.deepEqual(decide(PLAN, "P7.7"), { outcome: "refused", reasons: [{ code: "unknown-task", task: "P7.7" }] });
});

test("should refuse with dependency-open naming the dependencies not done, a missing one included", () => {
  const text = PLAN.replace("- **depends_on:** [P0.1]", "- **depends_on:** [P0.1, P3.3]");
  assert.deepEqual(decide(text, "P0.2").reasons, [{ code: "dependency-open", ids: ["P0.1", "P3.3"] }]);
});

for (const state of ["unexpected-type", "no-permission", "ancestor-swapped"]) {
  test(`should refuse with execution-unreadable when the log is ${state}`, () => {
    const result = decide(PLAN, "P0.1", { state, file: "specs/x/05-execution.md" });
    assert.deepEqual(result, { outcome: "refused", reasons: [{ code: "execution-unreadable", file: "specs/x/05-execution.md", state }] });
  });
}

test("should refuse with execution-findings carrying the sorted codes of the target task only", () => {
  const findings = [
    { code: "EXEC-3", task: "P0.1" }, { code: "EXEC-2", task: "P0.1" }, { code: "EXEC-3", task: "P0.1" }, { code: "EXEC-1", task: "P0.9" },
  ];
  assert.deepEqual(decide(PLAN, "P0.1", { ...clearLog, findings }).reasons, [{ code: "execution-findings", codes: ["EXEC-2", "EXEC-3"] }]);
});

test("should not refuse for findings of other tasks nor for an absent log", () => {
  assert.equal(decide(PLAN, "P0.1", { ...clearLog, findings: [{ code: "EXEC-1", task: "P0.9" }] }).outcome, "marked");
  assert.equal(decide(PLAN, "P0.1", { state: "absent", file: "specs/x/05-execution.md" }).outcome, "marked");
});

const PLAN_TWO = ["<!-- mgr-plan-format: 1 -->", "# Plan", "", "### P0.1 — First", "- **status:** todo", "", "### P0.2 — Second", "- **status:** todo", ""].join("\n");
const PLAN_FIRST_DONE = PLAN_TWO.replace("### P0.1 — First\n- **status:** todo", "### P0.1 — First\n- **status:** done");
const LOG_FORMAT_3_FILE = "specs/x/05-execution.md";
const ROW_3 = (id) => `| ${id} | orquestrador | opus | — | — | — | — | — | decisao | 10 |`;
const LOG_FORMAT_3 = (records) => [
  "<!-- mgr-execution-format: 3 -->", "# Log",
  "## P0.1 — First", "- **review:** block", "",
  "## P0.2 — Second", "- **review:** block", "",
  ...records,
  "## Custo de comissão", "",
  "| task | agente | modelo | esforço | turns | cache read | cache created | output | determined | lines |",
  "|---|---|---|---|---|---|---|---|---|---|",
  `${ROW_3("P0.1")}`, `${ROW_3("P0.2")}`, "",
].join("\n");
const RECORD_P0 = [
  "## Block P0 — Block zero", "- **review:** independent · mgr-review · 0 standards · 0 spec",
  "- **summary:** the two tasks", "- **open:** 0", "- **outside_list:** 0", "",
].join("\n");
const executionOf = (logText, doneIds) => {
  const parsed = parse(PLAN_TWO);
  const done = { ...parsed, tasks: parsed.tasks.map((task) => (doneIds.includes(task.id) ? { ...task, status: "done" } : task)) };
  return { state: "regular", file: LOG_FORMAT_3_FILE, findings: checkExecution(parseLog(logText), done, LOG_FORMAT_3_FILE, { readState: "regular" }) };
};

test("should refuse the task that closes its block while the record of the block is missing, naming EXEC-5", () => {
  const execution = executionOf(LOG_FORMAT_3([]), ["P0.1", "P0.2"]);
  assert.deepEqual(decideDone({ taskId: "P0.2", text: PLAN_FIRST_DONE, parsed: parse(PLAN_FIRST_DONE), execution }).reasons, [
    { code: "execution-findings", codes: ["EXEC-5"] },
  ]);
});

test("should accept the task that closes its block when the record of the block is complete", () => {
  const execution = executionOf(LOG_FORMAT_3([RECORD_P0]), ["P0.1", "P0.2"]);
  assert.equal(decideDone({ taskId: "P0.2", text: PLAN_FIRST_DONE, parsed: parse(PLAN_FIRST_DONE), execution }).outcome, "marked");
});

test("should not refuse a task that does not close its block for the missing record of the block", () => {
  const execution = executionOf(LOG_FORMAT_3([]), ["P0.1"]);
  assert.equal(decideDone({ taskId: "P0.1", text: PLAN_TWO, parsed: parse(PLAN_TWO), execution }).outcome, "marked");
});

test("should report every refusal at once", () => {
  const result = decide(PLAN, "P0.2", { state: "no-permission", file: "f" });
  assert.deepEqual(result.reasons.map((reason) => reason.code), ["dependency-open", "execution-unreadable"]);
});

test("should mark with the new text when the task is open", () => {
  assert.deepEqual(decide(PLAN, "P0.1"), { outcome: "marked", reasons: [], text: markedPlan(PLAN, "P0.1") });
});

test("should mark when the task is already done but the plan has no block", () => {
  const done = PLAN.replace("- **status:** todo", "- **status:** done");
  assert.equal(decide(done, "P0.1").outcome, "marked");
});

test("should leave the plan unchanged when the task is already done with the right block", () => {
  const current = markedPlan(PLAN, "P0.1");
  assert.deepEqual(decide(current, "P0.1"), { outcome: "unchanged", reasons: [] });
});

const REASON_KEYS = {
  "no-plan": ["specDoneNoPlan", ["x"]],
  "unknown-task": ["specDoneUnknownTask", ["P0.1"]],
  "dependency-open": ["specDoneDependencyOpen", ["P0.1"]],
  "execution-findings": ["specDoneExecutionFindings", ["EXEC-2", "x"]],
  "execution-unreadable": ["specDoneExecutionUnreadable", ["specs/x/05-execution.md", "no-permission"]],
  "not-a-regular-file": ["specDoneNotRegularFile", ["specs/x/04-plan.md"]],
  "no-permission": ["specDoneNoPermission", ["specs/x/04-plan.md"]],
  "plan-changed": ["specDonePlanChanged", ["specs/x/04-plan.md"]],
  "write-failed": ["specDoneWriteFailed", ["specs/x/04-plan.md", "EACCES"]],
  "progress-block-unclosed": ["managedBlockNoClosingLine", ["specs/x/04-plan.md"]],
  "plan-not-utf8": ["specDonePlanNotUtf8", ["specs/x/04-plan.md"]],
  "task-duplicated": ["specDoneTaskDuplicated", ["specs/x/04-plan.md", "P0.1"]],
  "progress-block-malformed": ["specDoneBlockMalformed", ["specs/x/04-plan.md"]],
  "progress-block-fenced": ["specDoneBlockFenced", ["specs/x/04-plan.md"]],
};

test("should have one message key for every refusal code, and no key for a code that does not exist", () => {
  assert.deepEqual(Object.keys(REASON_KEYS).sort(), Object.values(REASONS).sort());
});

const en = getMessages("en");
const ptBR = getMessages("pt-BR");
const COMMAND_KEYS = [
  ...Object.values(REASON_KEYS),
  ["specDoneMarking", ["P0.1", "specs/x/04-plan.md"]],
  ["specDoneMarked", ["P0.1", "specs/x/04-plan.md"]],
  ["specDoneUnchanged", ["P0.1"]],
  ["specDoneRefused", ["x", "P0.1"]],
  ["specProgressRefused", ["x"]],
  ["specProgressWriting", ["specs/x/04-plan.md"]],
  ["specProgressWritten", ["specs/x/04-plan.md"]],
  ["specProgressCurrent", ["specs/x/04-plan.md"]],
];

for (const [key, args] of COMMAND_KEYS) {
  test(`should render ${key} in each language with its first argument and a different text per language`, () => {
    const english = en[key](...args);
    const portuguese = ptBR[key](...args);
    assert.notEqual(english, portuguese);
    for (const text of [english, portuguese]) assert.ok(text.includes(args[0]), text);
  });
}

test("should name the state of an unreadable log in words of each language, not by its code", () => {
  for (const state of ["unexpected-type", "no-permission", "ancestor-swapped"]) {
    assert.ok(!en.specDoneExecutionUnreadable("f", state).includes(state), state);
    assert.ok(!ptBR.specDoneExecutionUnreadable("f", state).includes(state), state);
  }
});

test("should leave a status already done untouched even with spaces after the value", () => {
  const current = markedPlan(PLAN, "P0.1").replace("- **status:** done", "- **status:** done  ");
  assert.equal(decide(current, "P0.1").outcome, "unchanged");
});

test("should replace the last status line of the task, the one the parser keeps", () => {
  const twice = PLAN.replace("- **status:** todo", "- **status:** done\n- **status:** todo");
  const text = markedPlan(twice, "P0.1");
  assert.match(text, /- \*\*status:\*\* done\n- \*\*status:\*\* done\n/);
});

test("should end a CRLF file without a final break the same way after adding the status at its end", () => {
  const text = markedPlan(`${OPEN}\r\n- [ ] P0.1 — A\r\n${CLOSE}\r\n\r\n### P0.1 — A\r\n- **depends_on:** []`, "P0.1");
  assert.equal(text, `${OPEN}\r\n- [x] P0.1 — A\r\n${CLOSE}\r\n\r\n### P0.1 — A\r\n- **depends_on:** []\r\n- **status:** done`);
});

test("should keep a CRLF file without a final break when the block it regenerates is its last line", () => {
  const text = markedPlan(`### P0.1 — A\r\n- **status:** todo\r\n\r\n${OPEN}\r\n- [ ] P0.1 — A\r\n${CLOSE}`, "P0.1");
  assert.equal(text, `### P0.1 — A\r\n- **status:** done\r\n\r\n${OPEN}\r\n- [x] P0.1 — A\r\n${CLOSE}`);
});

test("should give the title its break when the block is created after a title that ends the file", () => {
  assert.equal(markedPlan("### P0.1 — A\n- **status:** todo\n# Plan", "P0.1"),
    `### P0.1 — A\n- **status:** done\n# Plan\n\n${OPEN}\n- [x] P0.1 — A\n${CLOSE}`);
});

for (const key of ["specDoneNeedsArgs", "specProgressNeedsSlug"]) {
  test(`should have ${key} in both languages naming the command, with a different text per language`, () => {
    const english = getMessages("en", { invocation: "npx mgr" })[key];
    const portuguese = getMessages("pt-BR", { invocation: "npx mgr" })[key];
    assert.notEqual(english, portuguese);
    const command = key === "specDoneNeedsArgs" ? "`npx mgr spec done`" : "`npx mgr spec progress`";
    for (const text of [english, portuguese]) assert.ok(text.startsWith(command), text);
  });
}

test("should drop a task header written inside the block when the block is regenerated, leaving no PLAN-7", () => {
  const text = PLAN.replace("Intro.\n", `${OPEN}\n### P0.9 — Ghost\n- [ ] P0.1 — First\n- [ ] P0.2 — Second\n${CLOSE}\n`);
  const regenerated = regenerateProgress(text, parse(text));
  assert.deepEqual(parse(text).tasks.map((task) => task.id), ["P0.1", "P0.2"]);
  assert.equal(regenerated.includes("P0.9"), false);
  assert.deepEqual(check(parse(regenerated), "04-plan.md").filter((finding) => finding.code === "PLAN-7"), []);
});

test("should add the status line of a task outside the block when a status field is written inside it", () => {
  const text = PLAN.replace("- **depends_on:** [P0.1]\n", `- **depends_on:** [P0.1]\n${OPEN}\n- **status:** done\n- [ ] P0.1 — First\n${CLOSE}\n`);
  const marked = parse(markedPlan(text, "P0.2"));
  assert.equal(marked.tasks.find((task) => task.id === "P0.2").status, "done");
  assert.deepEqual(parse(text).tasks.find((task) => task.id === "P0.2").dependsOn, ["P0.1"]);
});

for (const [name, border] of [["opening", OPEN], ["closing", CLOSE]]) {
  test(`should refuse progress-block-malformed for an ${name} border followed by more than one carriage return`, () => {
    for (const ending of ["\r\r", "\r\r\r"]) {
      const text = PLAN.replace("Intro.\n", `${border}${ending}\n`);
      assert.ok(decide(text, "P0.1").reasons.some((reason) => reason.code === "progress-block-malformed"), JSON.stringify(ending));
    }
  });
}

test("should accept a border followed by a single carriage return, as in a CRLF plan", () => {
  const text = PLAN.replaceAll("\n", "\r\n").replace("Intro.\r\n", `${OPEN}\r\n- [ ] P0.1 — First\r\n- [ ] P0.2 — Second\r\n${CLOSE}\r\n`);
  assert.equal(decide(text, "P0.1").outcome, "marked");
});

const LINE_ENDINGS = [
  ["LF", (text) => text],
  ["CRLF", (text) => text.replaceAll("\n", "\r\n")],
  ["a lone carriage return at the end of the file", (text) => text.replace(/\n$/, "\r")],
  ["a prose line ending in two carriage returns", (text) => text.replace("Intro.\n", "Intro.\r\r\n")],
];

for (const [name, withEnding] of LINE_ENDINGS) {
  test(`should give a plan with ${name} that the parser reads back with the task done and the block equal to the status`, () => {
    const text = withEnding(PLAN.replace("- **depends_on:** [P0.1]\n", "- **depends_on:** [P0.1]\n- **status:** todo\n"));
    const marked = markedPlan(text, "P0.2");
    const reparsed = parse(marked);
    assert.equal(reparsed.tasks.find((task) => task.id === "P0.2").status, "done");
    assert.equal(reparsed.progress.closed, true);
    assert.deepEqual(reparsed.progress.items.map(({ id, done, title }) => ({ id, title, done })), progressItems(reparsed.tasks));
    assert.equal(markedPlan(marked, "P0.2"), marked);
  });
}

test("should accept, not refuse as malformed, a prose line that ends in more than one carriage return", () => {
  assert.equal(decide(PLAN.replace("Intro.\n", "Intro.\r\r\n"), "P0.1").outcome, "marked");
});

const planOf = (...tasks) => tasks.map(([id, status]) => `### ${id} — Task\n- **status:** ${status}\n`).join("\n");

test("should report the block closed for the last task of the block when every task of the block is done", () => {
  const text = planOf(["P1.1", "done"], ["P1.2", "done"], ["P2.1", "todo"]);
  assert.deepEqual(blockClosed(parse(text), "P1.2"), { closed: true, block: "P1" });
});

test("should report the block open for a task that is not the last of the block while a later task of the block is todo", () => {
  const text = planOf(["P1.1", "done"], ["P1.2", "todo"], ["P2.1", "done"]);
  assert.deepEqual(blockClosed(parse(text), "P1.1"), { closed: false, block: "P1" });
});

test("should report a block of one task closed when that task is done", () => {
  assert.deepEqual(blockClosed(parse(planOf(["P3.1", "done"])), "P3.1"), { closed: true, block: "P3" });
});

test("should throw naming the task when the task is not in the plan", () => {
  assert.throws(() => blockClosed(parse(planOf(["P1.1", "done"])), "P9.9"), (error) =>
    error instanceof InvariantError && error.key === "specDoneUnknownTask" && error.params[0] === "P9.9");
});

const CLOSED_SECOND_BLOCK = `${OPEN}\n- [ ] P0.1 — First\n- [ ] P0.2 — Second\n${CLOSE}\n`;
const MEASURED_CASE = PLAN.replace("# Plan\n", `# Plan\n${OPEN}\n`).concat(CLOSED_SECOND_BLOCK);
const FENCED_EXAMPLE_WITH_CLOSING_BORDER = ["```markdown", CLOSE, "```", ""].join("\n");
const MEASURED_CASE_WITH_EXAMPLE = PLAN.replace("# Plan\n", `# Plan\n${OPEN}\n${FENCED_EXAMPLE_WITH_CLOSING_BORDER}`).concat(CLOSED_SECOND_BLOCK);

const UNCLOSED_TASK_CASES = [
  ["the measured case", MEASURED_CASE],
  ["the measured case with a fenced example glued to the first block", MEASURED_CASE_WITH_EXAMPLE],
];

for (const [name, text] of UNCLOSED_TASK_CASES) {
  test(`should read every task between the two blocks and leave progress closed false for ${name}`, () => {
    const parsed = parse(text);
    assert.deepEqual(parsed.tasks.map((task) => task.id), ["P0.1", "P0.2"]);
    assert.equal(parsed.progress.closed, false);
  });
}

test("should not refuse a task for the incomplete record of another block", () => {
  const plan = PLAN_FIRST_DONE.replace("### P0.2", "### P1.1");
  const finding = { code: "EXEC-5", task: "P0" };
  const decisionWith = (findings) => decideDone({ taskId: "P1.1", text: plan, parsed: parse(plan), execution: { state: "regular", file: LOG_FORMAT_3_FILE, findings } });
  assert.equal(decisionWith([finding]).outcome, "marked");
  assert.equal(decisionWith([{ ...finding, task: "P1" }]).outcome, "refused");
});
