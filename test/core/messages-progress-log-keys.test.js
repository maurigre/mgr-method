import { test } from "node:test";
import assert from "node:assert/strict";
import { getMessages } from "../../src/core/messages.js";
import { ROW_PROBLEM_CODES } from "../../src/sdd/execution-parser.js";
import { MISSING_COST_ROW, RECORD_PROBLEM } from "../../src/sdd/execution-rules.js";

const en = getMessages("en");
const ptBR = getMessages("pt-BR");

const MESSAGES = [
  ["artifactPlan7Message", [["P0.2", "P0.3"]]],
  ["artifactExec0Message", ["specs/x/05-execution.md", "no-permission"]],
  ["artifactExec1Message", ["P0.1"]],
  ["artifactExec2Message", ["P0.1"]],
  ["artifactExec3Message", ["P0.1", "missing"]],
  ["artifactExec1Format3Message", ["P0.1"]],
  ["artifactExec2Format3Message", ["P0.1"]],
  ["artifactExec2RiskMessage", ["P0.1", ["risk: data"]]],
  ["artifactExec5Message", ["P0", "missing"]],
];
const REMEDIATIONS = ["artifactPlan7Remediation", "artifactExec0Remediation", "artifactExec1Remediation", "artifactExec2Remediation", "artifactExec3Remediation", "artifactExec2Format3Remediation", "artifactExec2RiskRemediation", "artifactExec5Remediation"];
const EXAMPLES = ["artifactExec0Example", "artifactExec2Example", "artifactExec3Example", "artifactExec2Format3Example", "artifactExec2RiskExample"];
const TRANSLATED_EXAMPLES = ["artifactPlan7Example", "artifactExec1Example", "artifactExec1Format3Example", "artifactExec1RiskExample", "artifactExec5Example"];

for (const [key, args] of MESSAGES) {
  test(`should render ${key} in each language with its arguments and a different text per language`, () => {
    const english = en[key](...args);
    const portuguese = ptBR[key](...args);
    assert.notEqual(english, portuguese);
    for (const text of [english, portuguese]) assert.ok(text.includes(String(args[0]).split(",")[0]), text);
  });
}

for (const key of REMEDIATIONS) {
  test(`should have ${key} in both languages with a different text`, () => {
    assert.equal(typeof en[key], "string");
    assert.equal(typeof ptBR[key], "string");
    assert.notEqual(en[key], ptBR[key]);
  });
}

for (const key of EXAMPLES) {
  test(`should have ${key} as the same code example in both languages`, () => {
    assert.equal(typeof en[key], "string");
    assert.equal(en[key], ptBR[key]);
  });
}

for (const key of TRANSLATED_EXAMPLES) {
  test(`should have ${key} with its placeholders translated in each language`, () => {
    assert.notEqual(en[key], ptBR[key]);
    assert.ok(!ptBR[key].includes("<title>"), ptBR[key]);
  });
}

test("should name each log state and each cost problem in the language of the message, not by its code", () => {
  for (const state of ["unexpected-type", "no-permission", "ancestor-swapped"]) {
    assert.ok(!en.artifactExec0Message("f", state).endsWith(state), state);
    assert.ok(!ptBR.artifactExec0Message("f", state).endsWith(state), state);
  }
  for (const problem of [MISSING_COST_ROW, ...ROW_PROBLEM_CODES]) {
    assert.ok(!en.artifactExec3Message("P0.1", problem).endsWith(problem), problem);
    assert.ok(!ptBR.artifactExec3Message("P0.1", problem).endsWith(problem), problem);
  }
});

test("should say each problem of a block record in its own sentence, in each language", () => {
  for (const table of [en, ptBR]) {
    const sentences = Object.values(RECORD_PROBLEM).map((problem) => table.artifactExec5Message("P0", problem));
    for (const sentence of sentences) assert.match(sentence, /P0/);
    assert.equal(new Set(sentences).size, sentences.length);
  }
});
