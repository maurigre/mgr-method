import { test } from "node:test";
import assert from "node:assert/strict";
import { markdownLines, rawMarkdownLines, withoutCr, withoutEveryCr } from "../../src/core/markdown.js";
import { parse as parseSpec } from "../../src/sdd/spec-parser.js";
import { parse as parseLog } from "../../src/sdd/execution-parser.js";
import { parse as parseCompletion } from "../../src/sdd/doc-rules.js";
import { parse as parseProvenance } from "../../src/sdd/provenance.js";
import { inspectSdd } from "../../src/sdd/sdd-check.js";
import { PROGRESS_BORDERS, PROGRESS_CLOSE, PROGRESS_OPEN, parse as parsePlan } from "../../src/sdd/plan-parser.js";
import { decideDone } from "../../src/sdd/plan-progress.js";

const assertLines = (rawText, expected) => {
  const lines = markdownLines(rawText);
  assert.deepEqual(lines, expected);
  assert.equal(lines.length, rawText.split("\n").length);
};

test("should keep every line and its number when the text ends lines with LF", () => {
  assertLines("one\ntwo\n\nfour\n", ["one", "two", "", "four", ""]);
});

test("should remove the carriage return when the text ends lines with CRLF", () => {
  assertLines("one\r\ntwo\r\n\r\nfour\r\n", ["one", "two", "", "four", ""]);
});

test("should remove every final carriage return when a line ends in two of them before the LF", () => {
  assertLines("one\r\r\ntwo\r\r\nthree", ["one", "two", "three"]);
});

test("should remove a lone carriage return at the end of the last line", () => {
  assertLines("one\ntwo\r", ["one", "two"]);
});

test("should keep a carriage return that is not at the end of the line", () => {
  assertLines("one\rstill one\ntwo", ["one\rstill one", "two"]);
});

test("should blank a fenced block with CRLF without moving the lines after it", () => {
  assertLines("one\r\n```\r\nhidden\r\n```\r\nfive", ["one", "", "", "", "five"]);
});

test("should keep the carriage returns of the lines outside a fence in the raw lines", () => {
  assert.deepEqual(
    rawMarkdownLines("one\r\n```\r\nhidden\r\n```\r\nfive\r\r\nsix\r"),
    ["one\r", "", "", "", "five\r\r", "six\r"],
  );
});

test("should remove only one final carriage return with withoutCr", () => {
  assert.equal(withoutCr("line\r\r"), "line\r");
});

test("should remove all final carriage returns with withoutEveryCr", () => {
  assert.equal(withoutEveryCr("line\r\r"), "line");
});

const SPEC_LINES = [
  "<!-- mgr-spec-format: 2 -->",
  "**IN-1 [disk, race]:** the plan",
  "- **disk/absent:** refused (see the log) (CA-1, CA-2)",
  "- **race/check-then-use:** limit: single writer",
  "```",
  "**IN-9 [disk]:** an example",
  "```",
  "- **disk/no-permission:** (CA-1)",
  "## Next",
  "- **disk/unexpected-type:** refused (not a file)",
  "**IN-2:** no class",
  "**IN-none:** nothing else is read",
  "- **environment/inherited:** ignored (CA-2)",
  "**PM-1:** the premise — the source",
  "- [ ] **CA-1:** first",
  "- [ ] **CA-2:** second",
  "",
];

const SPEC_PARSE = {
  format: { declared: true, version: 2 },
  criteria: [
    { id: "CA-1", number: 1, line: 15, body: "first" },
    { id: "CA-2", number: 2, line: 16, body: "second" },
  ],
  inputs: [
    {
      id: "IN-1",
      number: 1,
      line: 2,
      classes: ["disk", "race"],
      states: [
        { cls: "disk", state: "absent", line: 3, outcome: "refused (see the log)", criteria: [1, 2], limit: "" },
        { cls: "race", state: "check-then-use", line: 4, outcome: "", criteria: [], limit: "single writer" },
        { cls: "disk", state: "no-permission", line: 8, outcome: "", criteria: [1], limit: "" },
      ],
    },
    { id: "IN-2", number: 2, line: 11, classes: [], states: [] },
  ],
  noInputs: [{ reason: "nothing else is read", line: 12 }],
  premises: [{ id: "PM-1", number: 1, line: 14, body: "the premise — the source" }],
  orphanStates: [
    { cls: "disk", state: "unexpected-type", line: 10, outcome: "refused (not a file)", criteria: [], limit: "" },
    { cls: "environment", state: "inherited", line: 13, outcome: "ignored", criteria: [2], limit: "" },
  ],
};

for (const [name, ending] of [["LF", "\n"], ["CRLF", "\r\n"], ["two carriage returns", "\r\r\n"]]) {
  test(`should parse the same format 2 spec when its lines end with ${name}`, () => {
    assert.deepEqual(parseSpec(SPEC_LINES.join(ending)), SPEC_PARSE);
  });
}

test("should declare no input when a spec has no IN-none line", () => {
  assert.deepEqual(parseSpec("<!-- mgr-spec-format: 2 -->\n").noInputs, []);
});

const LOG_LINES = [
  "<!-- mgr-execution-format: 2 -->",
  "## P0.1 — a",
  "- **files:** x",
  "- **decisions:** y",
  "- **tests:** z",
  "- **review:** independent · ok",
  "",
  "## Custo de comissão",
  "",
  "| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |",
  "|---|---|---|---|---|---|---|---|",
  "| P0.1 | mgr-task | haiku | low | 51767 | 6 | forma | 84 |",
  "",
];

test("should parse the same execution log whatever the line ending", () => {
  const expected = parseLog(LOG_LINES.join("\n"));
  assert.equal(expected.blocks.length, 1);
  assert.equal(expected.costRows.length, 1);
  assert.deepEqual(expected.problems, []);
  assert.deepEqual(parseLog(LOG_LINES.join("\r\n")), expected);
  assert.deepEqual(parseLog(LOG_LINES.join("\r\r\n")), expected);
});

test("should close the block of a task at a heading line that ends with two carriage returns", () => {
  const parsed = parseLog("<!-- mgr-execution-format: 2 -->\n## P0.1 — a\n##\r\r\n- **files:** fora\n");
  assert.deepEqual(parsed.blocks, [{ task: "P0.1", title: "a", line: 2, fields: {} }]);
});

const COMPLETION_LINES = [
  "# Completion",
  "",
  "## Diff do SDD",
  "",
  "- `docs/sdd/03-contracts.md`: a command",
  "### Architecture",
  "- `02-architecture.md`",
  "```",
  "## Diff do SDD",
  "`example.md`",
  "```",
  "## Next",
  "nenhuma alteracao",
  "",
];

test("should parse the same completion whatever the line ending", () => {
  const expected = parseCompletion(COMPLETION_LINES.join("\n"));
  assert.deepEqual(expected.headings.map(({ line }) => line), [1, 3, 6, 12]);
  assert.deepEqual(expected.headings[1].paths, ["docs/sdd/03-contracts.md", "02-architecture.md"]);
  assert.deepEqual(parseCompletion(COMPLETION_LINES.join("\r\n")), expected);
  assert.deepEqual(parseCompletion(COMPLETION_LINES.join("\r\r\n")), expected);
});

const PROVENANCE_LINES = [
  "The flag is kept [brief]",
  "The plan is read [code:src/a.js:3]",
  "```",
  "An example [user]",
  "```",
  "The limit is open [TO DEFINE]",
  "",
];

test("should parse the same provenance labels and marks whatever the line ending", () => {
  const expected = parseProvenance(PROVENANCE_LINES.join("\n"));
  assert.deepEqual(expected.labels.map(({ line }) => line), [1, 2, 6]);
  assert.deepEqual(expected.marks.map(({ line }) => line), [6]);
  assert.deepEqual(parseProvenance(PROVENANCE_LINES.join("\r\n")), expected);
  assert.deepEqual(parseProvenance(PROVENANCE_LINES.join("\r\r\n")), expected);
});

// The ids `inspectSdd` takes from the universal section of the quality source: with an empty guide, all of them
// are reported as missing. Every read is injected, so nothing touches the disk.
const idsOfUniversalSection = (source) => {
  const readFile = (file) => {
    if (file.endsWith("manifest.json")) return JSON.stringify({ architecture: "layered", skillsDirs: ["skills"] });
    return file.endsWith("quality-rules.md") ? source : "";
  };
  const { warnings } = inspectSdd("/repo", { exists: () => true, listMd: () => ["CONSTITUTION.md"], readFile });
  return warnings.find(({ code }) => code === "guide-behind-source")?.missing;
};

const SECTION_LINES = ["# Quality", "## Universal rules", "(QUAL-1)", "(SEC-1)", "##", "(QUAL-99)", ""];

for (const [name, ending] of [["LF", "\n"], ["CRLF", "\r\n"], ["two carriage returns", "\r\r\n"]]) {
  test(`should take the same ids from a source section when its lines end with ${name}`, () => {
    assert.deepEqual(idsOfUniversalSection(SECTION_LINES.join(ending)), ["QUAL-1", "SEC-1"]);
  });
}

test("should not end a source section at a heading line inside a fence", () => {
  const source = ["## Universal rules", "(QUAL-1)", "```", "## Example", "```", "(SEC-1)", "## Next", "(QUAL-99)"];
  assert.deepEqual(idsOfUniversalSection(source.join("\n")), ["QUAL-1", "SEC-1"]);
});

const PLAN_LINES = [
  "<!-- mgr-plan-format: 1 -->",
  "# Plan",
  "",
  PROGRESS_OPEN,
  "- [x] P0.1 — First",
  "- [ ] P0.2 — Second",
  PROGRESS_CLOSE,
  "",
  "### P0.1 — First",
  "- **depends_on:** []",
  "- **status:** done",
  "```",
  "### P9.9 — Example",
  "- **status:** done",
  "```",
  "### P0.2 — Second",
  "- **depends_on:** [P0.1]",
  "- **files:** [a.js]",
  "- **status:** todo",
  "",
];

const withPlanEnding = (ending, lines = PLAN_LINES) => lines
  .map((line) => line + ([PROGRESS_OPEN, PROGRESS_CLOSE].includes(line) && ending === "\r\r\n" ? "\r\n" : ending))
  .join("")
  .slice(0, -ending.length);

test("should parse the same plan with a fence and a progress block whatever the line ending", () => {
  const expected = parsePlan(PLAN_LINES.join("\n"));
  assert.deepEqual(expected.tasks.map(({ id, line, status }) => [id, line, status]), [["P0.1", 9, "done"], ["P0.2", 16, "todo"]]);
  assert.equal(expected.progress.closed, true);
  assert.deepEqual(expected.progress.items.map(({ id, line }) => [id, line]), [["P0.1", 5], ["P0.2", 6]]);
  assert.deepEqual(parsePlan(withPlanEnding("\r\n")), expected);
  assert.deepEqual(parsePlan(withPlanEnding("\r\r\n")), expected);
});

const decideFirstTask = (text) => decideDone({
  taskId: "P0.1", text, parsed: parsePlan(text), execution: { state: "regular", file: "05-execution.md", findings: [] },
});

const markedPlan = (ending) => {
  const text = ["# Plan", "", "### P0.1 — First", "- **status:** todo", ""].join(ending);
  return decideFirstTask(text);
};

test("should keep a single status line when the writer marks a task in lines with two carriage returns", () => {
  const decision = markedPlan("\r\r\n");
  assert.equal(decision.outcome, "marked");
  assert.deepEqual(markdownLines(decision.text).filter((line) => line.includes("**status:**")), ["- **status:** done"]);
  assert.ok(decision.text.endsWith("- **status:** done\r\r\n"));
});

test("should write the same plan lines whatever the line ending of the plan it marks", () => {
  const expected = markdownLines(markedPlan("\n").text);
  assert.deepEqual(markdownLines(markedPlan("\r\n").text), expected);
  assert.deepEqual(markdownLines(markedPlan("\r\r\n").text), expected);
});

test("should not declare the format with a marker that appears only inside the progress block", () => {
  const text = [PROGRESS_OPEN, "<!-- mgr-plan-format: 1 -->", PROGRESS_CLOSE, "### P0.1 — First", ""].join("\n");
  assert.deepEqual(parsePlan(text).format, { declared: false, version: 0 });
});

test("should keep the progress block closed when a fence is left open inside it", () => {
  const lines = [
    PROGRESS_OPEN,
    "<!-- mgr-plan-format: 1 -->",
    "```",
    PROGRESS_CLOSE,
    "",
    "### P0.1 — First",
    "- **status:** todo",
    "",
  ];
  for (const ending of ["\n", "\r\n", "\r\r\n"]) {
    const parsed = parsePlan(withPlanEnding(ending, lines));
    assert.deepEqual(parsed.format, { declared: false, version: 0 });
    assert.equal(parsed.progress.closed, true);
    assert.deepEqual(parsed.tasks.map(({ id }) => id), ["P0.1"]);
  }
});

test("should read the real progress block after example borders inside a fence", () => {
  const text = [
    "```",
    PROGRESS_OPEN,
    "- [ ] P9.9 — Example",
    PROGRESS_CLOSE,
    "```",
    PROGRESS_OPEN,
    "- [ ] P0.1 — First",
    "```",
    PROGRESS_CLOSE,
    "### P0.1 — First",
    "",
  ].join("\n");
  const parsed = parsePlan(text);
  assert.equal(parsed.progress.closed, true);
  assert.deepEqual(parsed.progress.items.map(({ id, line }) => [id, line]), [["P0.1", 7]]);
  assert.deepEqual(parsed.tasks.map(({ id }) => id), ["P0.1"]);
});

test("should let a fence inside a progress block without closing border blank the rest of the text", () => {
  const text = [PROGRESS_OPEN, "```", "### P0.1 — First", ""].join("\n");
  assert.deepEqual(markdownLines(text, PROGRESS_BORDERS), markdownLines(text));
  const parsed = parsePlan(text);
  assert.equal(parsed.progress.closed, false);
  assert.deepEqual(parsed.tasks, []);
});

const TASKS_AFTER_OPEN_BLOCK = ["### P0.1 — First", "- **status:** todo", "### P0.2 — Second", "- **status:** todo"];

for (const [name, separator] of [["a blank line", [""]], ["a heading", []]]) {
  test(`should keep the tasks after ${name} when the only closing border is inside a fenced example`, () => {
    const text = [PROGRESS_OPEN, ...separator, ...TASKS_AFTER_OPEN_BLOCK, "```", PROGRESS_CLOSE, "```", ""].join("\n");
    const parsed = parsePlan(text);
    assert.equal(parsed.progress.closed, false);
    assert.deepEqual(parsed.tasks.map(({ id }) => id), ["P0.1", "P0.2"]);
  });
}

for (const [name, ending] of [["LF", "\n"], ["CRLF", "\r\n"]]) {
  test(`should keep the text after a blank line when the only closing border is inside a fenced example, with lines ending in ${name}`, () => {
    const text = [PROGRESS_OPEN, "", "The author's text", "```", PROGRESS_CLOSE, "- **status:** todo", "```", ""].join(ending);
    assert.deepEqual(markdownLines(text, PROGRESS_BORDERS), markdownLines(text));
  });
}

test("should keep the tasks between an unclosed progress block and a later one with a fence left open", () => {
  const text = [PROGRESS_OPEN, "", ...TASKS_AFTER_OPEN_BLOCK, PROGRESS_OPEN, "```", PROGRESS_CLOSE, ""].join("\n");
  const parsed = parsePlan(text);
  assert.equal(parsed.progress.closed, false);
  assert.deepEqual(parsed.tasks.map(({ id }) => id), ["P0.1", "P0.2"]);
});

for (const [name, ending] of [["LF", "\n"], ["CRLF", "\r\n"]]) {
  test(`should refuse a plan whose progress block is never closed when a fenced example holds the border, with lines ending in ${name}`, () => {
    const text = [
      PROGRESS_OPEN,
      "- [ ] P0.1 — First",
      "",
      "The text without a heading",
      "### P0.1 — First",
      "- **status:** todo",
      "```",
      PROGRESS_CLOSE,
      "```",
      "",
    ].join(ending);
    const decision = decideFirstTask(text);
    assert.equal(decision.outcome, "refused");
    assert.deepEqual(decision.reasons.map(({ code }) => code), ["progress-block-unclosed"]);
    assert.equal(decision.text, undefined);
  });
}

test("should refuse to write over a progress block with a fence inside it and still read its tasks", () => {
  const text = [PROGRESS_OPEN, "```", PROGRESS_CLOSE, "", "### P0.1 — First", "- **status:** todo", ""].join("\n");
  const decision = decideFirstTask(text);
  assert.deepEqual(decision, { outcome: "refused", reasons: [{ code: "progress-block-fenced", file: "04-plan.md" }] });
  const parsed = parsePlan(text);
  assert.equal(parsed.progress.closed, true);
  assert.deepEqual(parsed.tasks.map(({ id, status }) => [id, status]), [["P0.1", "todo"]]);
});

test("should refuse a border with two carriage returns that comes after a progress block with a fence left open", () => {
  const text = [PROGRESS_OPEN, "```", PROGRESS_CLOSE, "", "### P0.1 — First", "- **status:** todo", `${PROGRESS_OPEN}\r\r`, ""].join("\n");
  const decision = decideFirstTask(text);
  assert.deepEqual(decision, {
    outcome: "refused",
    reasons: [
      { code: "progress-block-malformed", file: "04-plan.md" },
      { code: "progress-block-fenced", file: "04-plan.md" },
    ],
  });
});

test("should read a provenance label after a progress block with a fence left open", () => {
  const text = [PROGRESS_OPEN, "```", PROGRESS_CLOSE, "", "The plan is read [brief]", ""].join("\n");
  assert.deepEqual(parseProvenance(text).labels.map(({ token }) => token), ["brief"]);
});

test("should read an unclosed progress block without an exception when a single item follows it", () => {
  const parsed = parsePlan([PROGRESS_OPEN, "- [ ] P0.1 — First"].join("\n"));
  assert.equal(parsed.progress.closed, false);
});

for (const line of ["", "\t", "\r", "##\r", "# a", "## a", "#### a", "###### a", "   ## a", "##\ta", "##", "   "]) {
  test(`should keep the progress block open when a heading or blank line ${JSON.stringify(line)} precedes the border`, () => {
    const parsed = parsePlan([PROGRESS_OPEN, line, "```", PROGRESS_CLOSE, ""].join("\n"));
    assert.equal(parsed.progress.closed, false);
  });
}

for (const line of ["####### a", "    ## a", "##a", "prose"]) {
  test(`should close the progress block when ${JSON.stringify(line)} and a fence left open come before the border`, () => {
    const parsed = parsePlan([PROGRESS_OPEN, line, "```", PROGRESS_CLOSE, ""].join("\n"));
    assert.equal(parsed.progress.closed, true);
  });
}

test("should read the tasks after an unclosed progress block when a fenced example holds the border and tasks follow", () => {
  const text = [PROGRESS_OPEN, "- [ ] P0.1 — First", "```", PROGRESS_CLOSE, "```", "### P0.1 — First", "- **status:** todo", ""].join("\n");
  const parsed = parsePlan(text);
  assert.deepEqual(parsed.tasks.map(({ id }) => id), ["P0.1"]);
  const decision = decideFirstTask(text);
  assert.deepEqual(decision.reasons.map(({ code }) => code), ["progress-block-unclosed"]);
});

test("should close the progress block when its border is the last line and a fence is left open inside it", () => {
  const parsed = parsePlan([PROGRESS_OPEN, "- [ ] P0.1 — First", "```", PROGRESS_CLOSE].join("\n"));
  assert.equal(parsed.progress.closed, true);
});

for (const [name, separator] of [["a line of text", ["The author's text"]], ["a blank line and text", ["", "The author's text"]]]) {
  test(`should keep the block open and read the task when a fenced example with ${name} before its fence holds the only border`, () => {
    const text = [PROGRESS_OPEN, "- [ ] P0.1 — First", "```", PROGRESS_CLOSE, ...separator, "```", "### P0.1 — First", "- **status:** todo", ""].join("\n");
    const parsed = parsePlan(text);
    assert.equal(parsed.progress.closed, false);
    assert.deepEqual(parsed.tasks.map(({ id }) => id), ["P0.1"]);
  });
}

test("should close the progress block and read the task when a loose fence is inside it and another fence comes after a heading", () => {
  const text = [PROGRESS_OPEN, "- [ ] P0.1 — First", "```", PROGRESS_CLOSE, "", "### P0.1 — First", "- **status:** todo", "```", ""].join("\n");
  const parsed = parsePlan(text);
  assert.equal(parsed.progress.closed, true);
  assert.deepEqual(parsed.tasks.map(({ id }) => id), ["P0.1"]);
});
