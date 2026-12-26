import { test } from "node:test";
import assert from "node:assert/strict";
import * as docRules from "../../src/sdd/doc-rules.js";
import * as executionParser from "../../src/sdd/execution-parser.js";
import * as planParser from "../../src/sdd/plan-parser.js";
import * as sddCheck from "../../src/sdd/sdd-check.js";
import * as specParser from "../../src/sdd/spec-parser.js";

const { CRITERION, FORMAT_MARKER: SPEC_MARKER, INPUT, NO_INPUTS, PREMISE, STATE, parse } = specParser;
const { FIELD, FORMAT_MARKER: PLAN_MARKER, TASK_HEADER } = planParser;
const { COST_ROW, COST_SECTION, FORMAT_MARKER: LOG_MARKER, SECTION_HEADING, TABLE_ROW } = executionParser;
const { SECTION_END } = sddCheck;

const NBSP = "\u00a0";
const NO_MATCH = false;

const rows = (pattern, table) => table.map(([form, input, expected]) => ({ pattern, form, input, expected }));

const indented = (pattern, line, expectedByIndent) =>
  rows(pattern, expectedByIndent.map((expected, width) => [`indent ${width}`, " ".repeat(width) + line, expected]));

const headings = (pattern, line, matchingLevels) =>
  rows(pattern, [1, 2, 3, 4, 5, 6].map((level) =>
    [`heading level ${level}`, `${"#".repeat(level)} ${line}`, matchingLevels.includes(level)]));

const truncated = (pattern, line, identityEnd) =>
  rows(pattern, Array.from({ length: line.length + 1 }, (_, length) =>
    [`truncated at ${length}`, line.slice(0, length), length >= line.indexOf(identityEnd) + identityEnd.length]));

const five = (expected) => [expected, expected, expected, expected, expected];

const criterion = ["CA-1", "1", "the body"];
const input = ["IN-1", "1", "disk", "the plan"];
const state = ["disk", "absent", "refused (CA-1)"];
const premise = ["PM-1", "1", "the premise — the source"];
const field = ["status", "done"];
const task = ["P0.1", "Title"];

const TABLE = [
  ...indented(CRITERION, "- **CA-1:** the body", five(criterion)),
  ...rows(CRITERION, [
    ["no list marker", "**CA-1:** the body", criterion],
    ["checkbox with a label", "- [ ] **CA-1 (label):** the body", criterion],
    ["tab indent", "\t- **CA-1:** the body", criterion],
    ["tab after the marker", "-\t**CA-1:** the body", criterion],
    ["no-break space indent", `${NBSP}- **CA-1:** the body`, criterion],
    ["no-break space after the marker", `-${NBSP}**CA-1:** the body`, criterion],
  ]),
  ...headings(CRITERION, "**CA-1:** the body", []),
  ...truncated(CRITERION, "- **CA-1:** the body", ":**"),

  ...indented(SPEC_MARKER, "<!-- mgr-spec-format: 2 -->", five(["2"])),
  ...rows(SPEC_MARKER, [
    ["tab separators", "\t<!--\tmgr-spec-format:\t2\t-->\t", ["2"]],
    ["no-break space indent", `${NBSP}<!-- mgr-spec-format: 2 -->`, NO_MATCH],
    ["no-break space before the version", `<!-- mgr-spec-format:${NBSP}2 -->`, NO_MATCH],
  ]),
  ...headings(SPEC_MARKER, "<!-- mgr-spec-format: 2 -->", []),
  ...truncated(SPEC_MARKER, "<!-- mgr-spec-format: 2 -->", "-->"),

  ...indented(INPUT, "- **IN-1 [disk]:** the plan", five(input)),
  ...rows(INPUT, [
    ["no list marker", "**IN-1 [disk]:** the plan", input],
    ["asterisk marker", "* **IN-1 [disk]:** the plan", input],
    ["checkbox", "- [x] **IN-1 [disk]:** the plan", input],
    ["tab indent", "\t- **IN-1 [disk]:** the plan", input],
    ["tab after the marker", "-\t**IN-1 [disk]:** the plan", input],
    ["no space before the class", "**IN-1[disk]:** the plan", input],
    ["tab before the class", "**IN-1\t[disk]:** the plan", input],
    ["two classes", "**IN-1 [disk, race]:** the plan", ["IN-1", "1", "disk, race", "the plan"]],
    ["empty brackets", "**IN-1 []:** the plan", ["IN-1", "1", "", "the plan"]],
    ["no brackets", "**IN-1:** the plan", ["IN-1", "1", undefined, "the plan"]],
    ["no-break space indent", `${NBSP}- **IN-1 [disk]:** the plan`, NO_MATCH],
    ["no-break space after the marker", `-${NBSP}**IN-1 [disk]:** the plan`, NO_MATCH],
    ["no-break space after the checkbox", `- [ ]${NBSP}**IN-1 [disk]:** the plan`, NO_MATCH],
    ["no-break space before the class", `**IN-1${NBSP}[disk]:** the plan`, NO_MATCH],
    ["no-break space after the identity", `**IN-1 [disk]:**${NBSP}x`, ["IN-1", "1", "disk", `${NBSP}x`]],
  ]),
  ...headings(INPUT, "**IN-1 [disk]:** the plan", []),
  ...truncated(INPUT, "- **IN-1 [disk]:** the plan", ":**"),

  ...indented(NO_INPUTS, "- **IN-none:** no input", five(["no input"])),
  ...rows(NO_INPUTS, [
    ["no list marker", "**IN-none:** no input", ["no input"]],
    ["tab indent", "\t**IN-none:** no input", ["no input"]],
    ["no reason", "**IN-none:**", [""]],
    ["no-break space indent", `${NBSP}**IN-none:** no input`, NO_MATCH],
    ["no-break space after the marker", `-${NBSP}**IN-none:** no input`, NO_MATCH],
  ]),
  ...headings(NO_INPUTS, "**IN-none:** no input", []),
  ...truncated(NO_INPUTS, "**IN-none:** no input", ":**"),

  ...indented(STATE, "- **disk/absent:** refused (CA-1)", five(state)),
  ...rows(STATE, [
    ["asterisk marker", "* **disk/absent:** refused (CA-1)", state],
    ["tab indent", "\t- **disk/absent:** refused (CA-1)", state],
    ["tab after the marker", "-\t**disk/absent:** refused (CA-1)", state],
    ["no slash", "- **process-output:** y", NO_MATCH],
    ["hyphenated class and state", "- **process-output/empty-record:** x", ["process-output", "empty-record", "x"]],
    ["no list marker", "**disk/absent:** refused (CA-1)", NO_MATCH],
    ["upper case", "- **disk/Absent:** refused (CA-1)", ["disk", "Absent", "refused (CA-1)"]],
    ["digit", "- **disk/absent2:** refused (CA-1)", ["disk", "absent2", "refused (CA-1)"]],
    ["underscore", "- **disk/absent_2:** refused (CA-1)", ["disk", "absent_2", "refused (CA-1)"]],
    ["non-ASCII letter", "- **disk/não-lido:** refused (CA-1)", ["disk", "não-lido", "refused (CA-1)"]],
    ["no-break space indent", `${NBSP}- **disk/absent:** refused (CA-1)`, NO_MATCH],
    ["no-break space after the marker", `-${NBSP}**disk/absent:** refused (CA-1)`, NO_MATCH],
  ]),
  ...headings(STATE, "**disk/absent:** refused (CA-1)", []),
  ...truncated(STATE, "- **disk/absent:** refused (CA-1)", ":**"),

  ...indented(PREMISE, "- **PM-1:** the premise — the source", five(premise)),
  ...rows(PREMISE, [
    ["no list marker", "**PM-1:** the premise — the source", premise],
    ["tab indent", "\t**PM-1:** the premise — the source", premise],
    ["no-break space indent", `${NBSP}**PM-1:** the premise — the source`, NO_MATCH],
    ["no-break space after the marker", `-${NBSP}**PM-1:** the premise — the source`, NO_MATCH],
  ]),
  ...headings(PREMISE, "**PM-1:** the premise — the source", []),
  ...truncated(PREMISE, "- **PM-1:** the premise — the source", ":**"),

  ...indented(PLAN_MARKER, "<!-- mgr-plan-format: 1 -->", five(["1"])),
  ...rows(PLAN_MARKER, [
    ["tab separators", "\t<!--\tmgr-plan-format:\t1\t-->\t", ["1"]],
    ["no-break space indent", `${NBSP}<!-- mgr-plan-format: 1 -->`, NO_MATCH],
    ["no-break space before the version", `<!-- mgr-plan-format:${NBSP}1 -->`, NO_MATCH],
  ]),
  ...headings(PLAN_MARKER, "<!-- mgr-plan-format: 1 -->", []),
  ...truncated(PLAN_MARKER, "<!-- mgr-plan-format: 1 -->", "-->"),

  ...indented(FIELD, "- **status:** done", five(field)),
  ...rows(FIELD, [
    ["tab indent", "\t- **status:** done", field],
    ["tab after the marker", "-\t**status:** done", field],
    ["no-break space indent", `${NBSP}- **status:** done`, field],
    ["no-break space after the marker", `-${NBSP}**status:** done`, field],
    ["no list marker", "**status:** done", NO_MATCH],
  ]),
  ...headings(FIELD, "**status:** done", []),
  ...truncated(FIELD, "- **status:** done", ":**"),

  ...indented(TASK_HEADER, "### P0.1 — Title", [task, NO_MATCH, NO_MATCH, NO_MATCH, NO_MATCH]),
  ...rows(TASK_HEADER, [
    ["tab after the hashes", "###\tP0.1 — Title", task],
    ["no-break space after the hashes", `###${NBSP}P0.1 — Title`, task],
    ["tab indent", "\t### P0.1 — Title", NO_MATCH],
    ["no-break space indent", `${NBSP}### P0.1 — Title`, NO_MATCH],
  ]),
  ...headings(TASK_HEADER, "P0.1 — Title", [2, 3, 4]),
  ...truncated(TASK_HEADER, "### P0.1 — Title", "P0.1"),

  ...indented(LOG_MARKER, "<!-- mgr-execution-format: 1 -->", [["1"], ["1"], ["1"], ["1"], NO_MATCH]),
  ...rows(LOG_MARKER, [
    ["tab separators", "<!--\tmgr-execution-format:\t1\t-->\t", ["1"]],
    ["tab indent", "\t<!-- mgr-execution-format: 1 -->", NO_MATCH],
    ["no-break space indent", `${NBSP}<!-- mgr-execution-format: 1 -->`, NO_MATCH],
    ["no-break space before the version", `<!-- mgr-execution-format:${NBSP}1 -->`, NO_MATCH],
  ]),
  ...headings(LOG_MARKER, "<!-- mgr-execution-format: 1 -->", []),
  ...truncated(LOG_MARKER, "<!-- mgr-execution-format: 1 -->", "-->"),

  ...indented(SECTION_HEADING, "## Title", [true, true, true, true, NO_MATCH]),
  ...rows(SECTION_HEADING, [
    ["tab after the hashes", "##\tTitle", true],
    ["hashes alone", "##", true],
    ["no space after the hashes", "##Title", NO_MATCH],
    ["no-break space after the hashes", `##${NBSP}Title`, NO_MATCH],
    ["tab indent", "\t## Title", NO_MATCH],
    ["no-break space indent", `${NBSP}## Title`, NO_MATCH],
  ]),
  ...headings(SECTION_HEADING, "Title", [1, 2]),
  ...truncated(SECTION_HEADING, "## Title", "#"),

  ...indented(COST_SECTION, "## Custo de comissão", [true, true, true, true, NO_MATCH]),
  ...rows(COST_SECTION, [
    ["without the accent", "## Custo de comissao", true],
    ["tab after the hashes", "##\tCusto de comissão", true],
    ["trailing spaces", "## Custo de comissão  ", true],
    ["three hashes", "### Custo de comissão", NO_MATCH],
    ["text after the title", "## Custo de comissão extra", NO_MATCH],
    ["tab indent", "\t## Custo de comissão", NO_MATCH],
  ]),

  ...indented(TABLE_ROW, "| a |", [true, true, true, true, NO_MATCH]),
  ...rows(TABLE_ROW, [
    ["tab indent", "\t| a |", NO_MATCH],
    ["no-break space indent", `${NBSP}| a |`, NO_MATCH],
    ["no-break space in place of an indent space", ` ${NBSP} | a |`, NO_MATCH],
    ["no leading pipe", "a | b |", NO_MATCH],
  ]),
  ...headings(TABLE_ROW, "| a |", []),
  ...truncated(TABLE_ROW, "| a |", "|"),

  ...indented(COST_ROW, "| P0.1 |", [["P0.1"], NO_MATCH, NO_MATCH, NO_MATCH, NO_MATCH]),
  ...rows(COST_ROW, [
    ["range", "| P1.2 a P1.5 | x |", ["P1.2 a P1.5"]],
    ["cut after the ID", "| P0.1", ["P0.1"]],
    ["no space around the ID", "|P0.1|", ["P0.1"]],
    ["tab around the ID", "|\tP0.1\t|", ["P0.1"]],
    ["no-break space around the ID", `|${NBSP}P0.1${NBSP}|`, ["P0.1"]],
    ["no-break space inside a range", `| P1.2${NBSP}a${NBSP}P1.5 |`, [`P1.2${NBSP}a${NBSP}P1.5`]],
    ["no task ID", "| task |", NO_MATCH],
  ]),
  ...headings(COST_ROW, "| P0.1 |", []),
  ...truncated(COST_ROW, "| P0.1 |", "P0.1"),

  ...rows(SECTION_END, [
    ["space after the hashes", "## ", true],
    ["tab after the hashes", "##\t", true],
    ["one hash alone", "#", true],
    ["three hashes", "###", NO_MATCH],
    ["four spaces of indent", "    ## Title", NO_MATCH],
    ["no-break space after the hashes", `##${NBSP}Title`, NO_MATCH],
  ]),
];

test("should give the declared result for every line form of every pattern", () => {
  for (const { pattern, form, input: line, expected } of TABLE) {
    const match = pattern.exec(line);
    const result = typeof expected === "boolean" ? match !== null : match !== null && match.slice(1);
    assert.deepEqual(result, expected, `${pattern.source} | ${form} | ${JSON.stringify(line)}`);
  }
});

test("should have a row for every pattern the artifact parsers export", () => {
  const modules = { specParser, planParser, executionParser, docRules, sddCheck };
  const covered = new Set(TABLE.map((row) => row.pattern));
  const missing = Object.entries(modules).flatMap(([moduleName, exported]) =>
    Object.entries(exported)
      .filter(([, value]) => value instanceof RegExp && !covered.has(value))
      .map(([name]) => `${moduleName}.${name}`));
  assert.deepEqual(missing, []);
});

test("should end the states of an input only at a heading of level one to six or at IN-none", () => {
  const ownersAfter = (between) => {
    const { inputs, orphanStates } = parse(`**IN-1 [disk]:** x\n${between}\n- **disk/absent:** y (CA-1)\n`);
    return [inputs[0].states.length, orphanStates.length];
  };
  for (const heading of ["#", "## a", "### a", "#### a", "##### a", "###### a", "   ## a", "##\ta", "**IN-none:** r"]) {
    assert.deepEqual(ownersAfter(heading), [0, 1], heading);
  }
  for (const text of ["####### a", "    ## a", "##a", `##${NBSP}a`, "prose"]) {
    assert.deepEqual(ownersAfter(text), [1, 0], text);
  }
});
