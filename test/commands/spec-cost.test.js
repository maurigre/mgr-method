import { test } from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { specCost } from "../../src/commands/spec.js";
import { getMessages } from "../../src/core/messages.js";
import { parse } from "../../src/sdd/execution-parser.js";
import { DISK_QUERIES } from "../../src/sdd/local-copy.js";
import {
  COST_LOG,
  COST_LOG_PATH,
  COST_MARKER,
  COST_REVIEW_ROW,
  COST_TRANSCRIPT,
  addSubagent,
  claudeProjectDir,
  costUserLine,
  setupCostProject,
} from "../helpers/cost-project.js";

const messages = getMessages("en");
const messagesPt = getMessages("pt");
const SAFE_MAX = String(Number.MAX_SAFE_INTEGER);
const ABOVE_SAFE_MAX = "9007199254740992";

const run = ({ root, home }, positional, flags = {}, extra = {}) => {
  const out = [];
  const err = [];
  const io = { out: (line) => out.push(line), err: (line) => err.push(line), style: { dim: (text) => text } };
  const exitCode = specCost({ root, home, env: {}, flags, positional, io, M: extra.M ?? messages, injected: extra.injected });
  return { exitCode, out, err };
};

const logOf = ({ root }) => readFileSync(path.join(root, COST_LOG_PATH), "utf8");
const claudeDir = (project) => claudeProjectDir(path.join(project.home, ".claude"), project.root);

test("should print the measured row without writing when --write is absent", () => {
  const project = setupCostProject();
  const { exitCode, out, err } = run(project, ["x", "P0.1"], { role: "review" });
  assert.equal(exitCode, 0);
  assert.deepEqual(out, [messages.specCostMeasured("P0.1", COST_REVIEW_ROW)]);
  assert.deepEqual(err, []);
  assert.equal(logOf(project), COST_LOG);
});

test("should answer the JSON of contract 3 for a measured row", () => {
  const project = setupCostProject();
  const { exitCode, out } = run(project, ["x", "P0.1"], { role: "review", json: true });
  const file = path.join(claudeDir(project), "session-a", "subagents", "agent-1.jsonl");
  assert.equal(exitCode, 0);
  assert.deepEqual(JSON.parse(out[0]), {
    schemaVersion: 1,
    outcome: "measured",
    task: "P0.1",
    role: "review",
    round: 1,
    marker: COST_MARKER,
    measurement: { state: "measured", turns: 2, cacheRead: 300, cacheCreate: 5, output: 27, file },
    row: COST_REVIEW_ROW,
    reasons: [],
  });
});

test("should put the round of the flag in the marker and the lines of the flag in the row", () => {
  const project = setupCostProject({ transcript: COST_TRANSCRIPT.replace(COST_MARKER, "mgr-commission: x P0.1 review 10") });
  const { exitCode, out } = run(project, ["x", "P0.1"], { role: "review", round: "10", lines: "0", json: true });
  assert.equal(exitCode, 0);
  const answer = JSON.parse(out[0]);
  assert.equal(answer.round, 10);
  assert.equal(answer.marker, "mgr-commission: x P0.1 review 10");
  assert.equal(answer.row, COST_REVIEW_ROW.replace("| — |", "| 0 |"));
});

test("should write the log line before and after the write and append the row after the last table row with --write", () => {
  const project = setupCostProject();
  const { exitCode, out, err } = run(project, ["x", "P0.1"], { role: "review", write: true });
  assert.equal(exitCode, 0);
  assert.deepEqual(out, [messages.specCostWriting("P0.1", COST_LOG_PATH), messages.specCostWritten("P0.1", COST_LOG_PATH)]);
  assert.deepEqual(err, []);
  assert.equal(logOf(project), COST_LOG.replace("| 5 |\n", `| 5 |\n${COST_REVIEW_ROW}\n`));
  assert.equal(parse(logOf(project)).costRows.length, 2);
});

test("should keep the standard output as the JSON alone and send the two log lines to the error output with --write --json", () => {
  const project = setupCostProject();
  const { out, err } = run(project, ["x", "P0.1"], { role: "review", write: true, json: true });
  const answer = JSON.parse(out[0]);
  assert.equal(out.length, 1);
  assert.equal(answer.outcome, "written");
  assert.equal(answer.row, COST_REVIEW_ROW);
  assert.deepEqual(answer.reasons, []);
  assert.deepEqual(err, [messages.specCostWriting("P0.1", COST_LOG_PATH), messages.specCostWritten("P0.1", COST_LOG_PATH)]);
});

test("should say the writing and the written row in the language of the messages", () => {
  const project = setupCostProject();
  const { out } = run(project, ["x", "P0.1"], { role: "review", write: true }, { M: messagesPt });
  assert.deepEqual(out, [messagesPt.specCostWriting("P0.1", COST_LOG_PATH), messagesPt.specCostWritten("P0.1", COST_LOG_PATH)]);
  assert.notEqual(messagesPt.specCostWriting("P0.1", COST_LOG_PATH), messages.specCostWriting("P0.1", COST_LOG_PATH));
  assert.notEqual(messagesPt.specCostWritten("P0.1", COST_LOG_PATH), messages.specCostWritten("P0.1", COST_LOG_PATH));
});

test("should write the header of the language when the log has no cost section", () => {
  const project = setupCostProject({ log: "<!-- mgr-execution-format: 2 -->\n# Log\n" });
  run(project, ["x", "P0.1"], { role: "review", write: true }, { M: messagesPt });
  assert.ok(logOf(project).includes(`${messagesPt.specCostTableHeader}\n`));
  assert.ok(logOf(project).includes(`${COST_REVIEW_ROW}\n`));
});

test("should refuse commission-not-found with the marker and the log untouched when the engine measures", () => {
  const project = setupCostProject({ transcript: COST_TRANSCRIPT.replace(COST_MARKER, "mgr-commission: x P0.1 review 2") });
  const { exitCode, out, err } = run(project, ["x", "P0.1"], { role: "review", write: true });
  assert.equal(exitCode, 1);
  assert.deepEqual(out, []);
  assert.deepEqual(err, [messages.errorPrefix(messages.specCostRefusedCommissionNotFound(COST_MARKER))]);
  assert.equal(logOf(project), COST_LOG);
});

test("should refuse commission-ambiguous with the two files and the log untouched", () => {
  const project = setupCostProject();
  addSubagent(claudeDir(project), "session-b", "agent-2.jsonl", COST_TRANSCRIPT);
  const { exitCode, err } = run(project, ["x", "P0.1"], { role: "review", write: true });
  const files = [["session-a", "agent-1.jsonl"], ["session-b", "agent-2.jsonl"]].map(([session, name]) => path.join(claudeDir(project), session, "subagents", name));
  assert.equal(exitCode, 1);
  assert.equal(err.length, 1);
  for (const file of files) assert.ok(err[0].includes(file), err[0]);
  assert.equal(logOf(project), COST_LOG);
});

test("should report the files of an ambiguous commission in the JSON reason", () => {
  const project = setupCostProject();
  addSubagent(claudeDir(project), "session-b", "agent-2.jsonl", COST_TRANSCRIPT);
  const { out } = run(project, ["x", "P0.1"], { role: "review", json: true });
  const answer = JSON.parse(out[0]);
  assert.equal(answer.outcome, "refused");
  assert.equal(answer.marker, COST_MARKER);
  assert.equal(answer.reasons[0].code, "commission-ambiguous");
  assert.equal(answer.reasons[0].files.length, 2);
});

test("should refuse determined-missing with --write and the log byte for byte intact", () => {
  const project = setupCostProject({ transcript: COST_TRANSCRIPT.replace(COST_MARKER, "mgr-commission: x P0.2 review 1") });
  const { exitCode, out, err } = run(project, ["x", "P0.2"], { role: "review", write: true });
  assert.equal(exitCode, 1);
  assert.deepEqual(out, []);
  assert.deepEqual(err, [messages.errorPrefix(messages.specCostRefusedDeterminedMissing("P0.2"))]);
  assert.equal(logOf(project), COST_LOG);
});

test("should refuse determined-mismatch with --write and the log byte for byte intact", () => {
  const project = setupCostProject();
  const { exitCode, out, err } = run(project, ["x", "P0.1"], { role: "review", determined: "decisao", write: true });
  assert.equal(exitCode, 1);
  assert.deepEqual(out, []);
  assert.deepEqual(err, [messages.errorPrefix(messages.specCostRefusedDeterminedMismatch("P0.1", "forma", "decisao"))]);
  assert.equal(logOf(project), COST_LOG);
});

test("should refuse no-plan for an unknown slug and for a slug that climbs out of specs with --write and the log intact", () => {
  const project = setupCostProject();
  for (const slug of ["nope", "..", "x/../x", "archive"]) {
    const { exitCode, out, err } = run(project, [slug, "P0.1"], { role: "review", write: true });
    assert.equal(exitCode, 1, slug);
    assert.deepEqual(out, [], slug);
    assert.deepEqual(err, [messages.errorPrefix(messages.specCostRefusedNoPlan(slug))], slug);
    assert.equal(logOf(project), COST_LOG, slug);
  }
});

test("should refuse unknown-task for a task the plan does not have with --write and the log intact", () => {
  const project = setupCostProject();
  const { exitCode, out, err } = run(project, ["x", "P9.9"], { role: "review", write: true });
  assert.equal(exitCode, 1);
  assert.deepEqual(out, []);
  assert.deepEqual(err, [messages.errorPrefix(messages.specCostRefusedUnknownTask("P9.9"))]);
  assert.equal(logOf(project), COST_LOG);
});

test("should answer the refusals of the plan in JSON with the marker and the reason", () => {
  const project = setupCostProject();
  const { exitCode, out } = run(project, ["x", "P9.9"], { role: "review", json: true, write: true });
  const answer = JSON.parse(out[0]);
  assert.equal(exitCode, 1);
  assert.equal(answer.outcome, "refused");
  assert.equal(answer.marker, "mgr-commission: x P9.9 review 1");
  assert.deepEqual(answer.reasons, [{ code: "unknown-task" }]);
  assert.equal(logOf(project), COST_LOG);
});

test("should refuse not-a-regular-file with --write and the log intact when the plan path is a directory", () => {
  const project = setupCostProject();
  rmSync(path.join(project.root, "specs", "x", "04-plan.md"));
  mkdirSync(path.join(project.root, "specs", "x", "04-plan.md"));
  const { exitCode, out, err } = run(project, ["x", "P0.1"], { role: "review", write: true });
  assert.equal(exitCode, 1);
  assert.deepEqual(out, []);
  assert.deepEqual(err, [messages.errorPrefix(messages.specCostRefusedNotRegularFile("specs/x/04-plan.md"))]);
  assert.equal(logOf(project), COST_LOG);
});

test("should refuse no-execution-log with --write and still measure without it", () => {
  const project = setupCostProject({ withoutLog: true });
  const written = run(project, ["x", "P0.1"], { role: "review", write: true });
  assert.equal(written.exitCode, 1);
  assert.deepEqual(written.out, [messages.specCostWriting("P0.1", COST_LOG_PATH)]);
  assert.deepEqual(written.err, [messages.errorPrefix(messages.specCostRefusedNoExecutionLog("x"))]);
  assert.equal(run(project, ["x", "P0.1"], { role: "review" }).exitCode, 0);
});

test("should refuse execution-format-1 with the log byte for byte intact", () => {
  const legacy = COST_LOG.replace("format: 2", "format: 1");
  const project = setupCostProject({ log: legacy });
  const { exitCode, err } = run(project, ["x", "P0.1"], { role: "review", write: true });
  assert.equal(exitCode, 1);
  assert.deepEqual(err, [messages.errorPrefix(messages.specCostRefusedExecutionFormat1)]);
  assert.equal(logOf(project), legacy);
});

test("should refuse cost-row-not-visible when the section sits in a fence never closed", () => {
  const hidden = "<!-- mgr-execution-format: 2 -->\n# Log\n\n```\n## Custo de comissão\n";
  const project = setupCostProject({ log: hidden });
  const { exitCode, err } = run(project, ["x", "P0.1"], { role: "review", write: true });
  assert.equal(exitCode, 1);
  assert.deepEqual(err, [messages.errorPrefix(messages.specCostRefusedCostRowNotVisible)]);
  assert.equal(logOf(project), hidden);
});

test("should refuse log-changed and leave the log intact when it changes between the read and the write", () => {
  const project = setupCostProject();
  const reads = { ...DISK_QUERIES, read: (descriptor) => Buffer.concat([readFileSync(descriptor), Buffer.from("changed\n")]) };
  const { exitCode, err } = run(project, ["x", "P0.1"], { role: "review", write: true }, { injected: { reads } });
  assert.equal(exitCode, 1);
  assert.deepEqual(err, [messages.errorPrefix(messages.specCostRefusedLogChanged)]);
  assert.equal(logOf(project), COST_LOG);
});

test("should refuse write-failed with the error code and leave the log intact when the write fails", () => {
  const project = setupCostProject();
  const failingWrite = () => {
    throw Object.assign(new Error("disk"), { code: "ENOSPC" });
  };
  const { exitCode, err } = run(project, ["x", "P0.1"], { role: "review", write: true }, { injected: { writeFileSync: failingWrite } });
  assert.equal(exitCode, 1);
  assert.deepEqual(err, [messages.errorPrefix(messages.specCostRefusedWriteFailed(COST_LOG_PATH, "ENOSPC"))]);
  assert.equal(logOf(project), COST_LOG);
});

test("should answer a refused write in JSON with the measurement and the row of the attempt", () => {
  const project = setupCostProject({ log: COST_LOG.replace("format: 2", "format: 1") });
  const { out } = run(project, ["x", "P0.1"], { role: "review", write: true, json: true });
  const answer = JSON.parse(out[0]);
  assert.equal(answer.outcome, "refused");
  assert.equal(answer.row, COST_REVIEW_ROW);
  assert.equal(answer.measurement.state, "measured");
  assert.deepEqual(answer.reasons, [{ code: "execution-format-1" }]);
});

test("should write dashes in the four measured cells and declare the degradation for an engine without usage", () => {
  const project = setupCostProject({ engines: ["copilot"], withoutTranscript: true });
  const { exitCode, out } = run(project, ["x", "P0.1"], { role: "task", write: true });
  assert.equal(exitCode, 0);
  assert.deepEqual(out, [messages.specCostWriting("P0.1", COST_LOG_PATH), messages.specCostWritten("P0.1", COST_LOG_PATH), messages.specCostEngineWithoutUsage("copilot")]);
  assert.ok(logOf(project).includes("\n| P0.1 | mgr-task | — | — | — | — | — | — | forma | — |\n"));
});

test("should declare the degradation also when the row is only measured", () => {
  const project = setupCostProject({ engines: ["copilot"], withoutTranscript: true });
  const { exitCode, out } = run(project, ["x", "P0.1"], { role: "task" });
  assert.equal(exitCode, 0);
  assert.equal(out.length, 2);
  assert.equal(out[1], messages.specCostEngineWithoutUsage("copilot"));
  assert.equal(logOf(project), COST_LOG);
});

test("should send the declaration to the error output and keep the standard output as the JSON alone", () => {
  const project = setupCostProject({ engines: ["copilot"], withoutTranscript: true });
  const { out, err } = run(project, ["x", "P0.1"], { role: "task", json: true });
  assert.equal(out.length, 1);
  assert.deepEqual(JSON.parse(out[0]).measurement, { state: "unavailable", reason: "engine-without-usage" });
  assert.deepEqual(err, [messages.specCostEngineWithoutUsage("copilot")]);
});

test("should declare that no engine is installed when the manifest names none", () => {
  const project = setupCostProject({ withoutTranscript: true });
  writeFileSync(path.join(project.root, ".mgr-core", "manifest.json"), JSON.stringify({}));
  const { exitCode, err } = run(project, ["x", "P0.1"], { role: "task", json: true });
  assert.equal(exitCode, 0);
  assert.deepEqual(err, [messages.specCostNoEngine]);
});

test("should declare that the transcript has no assistant record, not that the engine lacks usage", () => {
  const project = setupCostProject({ transcript: costUserLine(COST_MARKER) });
  const { exitCode, err } = run(project, ["x", "P0.1"], { role: "review", json: true });
  assert.equal(exitCode, 0);
  assert.deepEqual(err, [messages.specCostNoUsageRecord]);
});

test("should declare that the transcript could not be read and write dashes in the four measured cells", () => {
  const project = setupCostProject();
  mkdirSync(path.join(claudeDir(project), "session-b", "subagents", "agent-2.jsonl"), { recursive: true });
  const { exitCode, out, err } = run(project, ["x", "P0.1"], { role: "review", write: true, json: true });
  assert.equal(exitCode, 0);
  assert.deepEqual(JSON.parse(out[0]).measurement, { state: "unavailable", reason: "transcript-unreadable" });
  assert.deepEqual(err, [messages.specCostWriting("P0.1", COST_LOG_PATH), messages.specCostWritten("P0.1", COST_LOG_PATH), messages.specCostTranscriptUnreadable]);
  assert.ok(logOf(project).includes("\n| P0.1 | mgr-review | opus | high | — | — | — | — | forma | — |\n"));
});

test("should declare the degradation in the language of the messages", () => {
  const project = setupCostProject({ withoutTranscript: true });
  writeFileSync(path.join(project.root, ".mgr-core", "manifest.json"), JSON.stringify({ engines: [] }));
  const { out } = run(project, ["x", "P0.1"], { role: "task" }, { M: messagesPt });
  assert.equal(out[1], messagesPt.specCostNoEngine);
});

test("should name the engines of the manifest in the declaration when some are installed", () => {
  const project = setupCostProject({ engines: ["copilot", "custom"], withoutTranscript: true });
  const { out } = run(project, ["x", "P0.1"], { role: "task" });
  assert.equal(out[1], messages.specCostEngineWithoutUsage("copilot, custom"));
});

test("should keep the declaration sentences distinct from each other and between languages", () => {
  const sentences = [
    messages.specCostNoEngine, messages.specCostNoUsageRecord, messages.specCostTranscriptUnreadable, messages.specCostEngineWithoutUsage("e"),
    messagesPt.specCostNoEngine, messagesPt.specCostNoUsageRecord, messagesPt.specCostTranscriptUnreadable, messagesPt.specCostEngineWithoutUsage("e"),
  ];
  assert.equal(new Set(sentences).size, sentences.length);
});

const INVALID_ARGUMENTS = [
  [["x"], { role: "review" }, "<slug> <task>"],
  [[], { role: "review" }, "<slug> <task>"],
  [["", "P0.1"], { role: "review" }, "<slug> <task>"],
  [["x", "P0.1"], {}, "--role"],
  [["x", "P0.1"], { role: "orchestrator" }, "--role"],
  [["x", "P0.1"], { role: "__proto__" }, "--role"],
  [["x", "P0.1"], { role: true }, "--role"],
  [["x", "P0.1"], { role: "review", round: "0" }, "--round"],
  [["x", "P0.1"], { role: "review", round: "01" }, "--round"],
  [["x", "P0.1"], { role: "review", round: "1.5" }, "--round"],
  [["x", "P0.1"], { role: "review", round: "-1" }, "--round"],
  [["x", "P0.1"], { role: "review", round: "abc" }, "--round"],
  [["x", "P0.1"], { role: "review", round: true }, "--round"],
  [["x", "P0.1"], { role: "review", round: "99999999999999999999" }, "--round"],
  [["x", "P0.1"], { role: "review", round: ABOVE_SAFE_MAX }, "--round"],
  [["x", "P0.1"], { role: "review", determined: "other" }, "--determined"],
  [["x", "P0.1"], { role: "review", determined: "" }, "--determined"],
  [["x", "P0.1"], { role: "review", lines: "x" }, "--lines"],
  [["x", "P0.1"], { role: "review", lines: "-1" }, "--lines"],
  [["x", "P0.1"], { role: "review", lines: "1.5" }, "--lines"],
  [["x", "P0.1"], { role: "review", lines: "" }, "--lines"],
  [["x", "P0.1"], { role: "review", lines: "007" }, "--lines"],
  [["x", "P0.1"], { role: "review", lines: true }, "--lines"],
  [["x", "P0.1"], { role: "review", lines: ABOVE_SAFE_MAX }, "--lines"],
];

const EXPECTED = { "--role": ["task", "review"], "--round": "positive-integer", "--determined": ["forma", "decisao"], "--lines": "count" };
const sentenceOf = (M, flag, flags) => (flag === "<slug> <task>"
  ? M.specCostNeedsArgs
  : M.specCostFlagInvalid(flag, flags[flag.slice(2)], EXPECTED[flag]));

for (const [positional, flags, flag] of INVALID_ARGUMENTS) {
  test(`should refuse the arguments ${JSON.stringify(positional)} ${JSON.stringify(flags)} naming ${flag} and write nothing`, () => {
    const project = setupCostProject();
    const { exitCode, out, err } = run(project, positional, { ...flags, write: true });
    assert.equal(exitCode, 1);
    assert.deepEqual(out, []);
    assert.deepEqual(err, [messages.errorPrefix(sentenceOf(messages, flag, flags))]);
    assert.equal(logOf(project), COST_LOG);
  });
}

test("should accept the largest safe integer in --round and --lines", () => {
  const project = setupCostProject({ transcript: COST_TRANSCRIPT.replace(COST_MARKER, `mgr-commission: x P0.1 review ${SAFE_MAX}`) });
  const { exitCode, out } = run(project, ["x", "P0.1"], { role: "review", round: SAFE_MAX, lines: SAFE_MAX, json: true });
  const answer = JSON.parse(out[0]);
  assert.equal(exitCode, 0);
  assert.equal(answer.round, Number.MAX_SAFE_INTEGER);
  assert.equal(answer.row, COST_REVIEW_ROW.replace("| — |", `| ${SAFE_MAX} |`));
});

test("should accept zero in --lines and put it in the row", () => {
  const project = setupCostProject();
  const { exitCode, out } = run(project, ["x", "P0.1"], { role: "review", lines: "0", json: true });
  assert.equal(exitCode, 0);
  assert.equal(JSON.parse(out[0]).row, COST_REVIEW_ROW.replace("| — |", "| 0 |"));
});

test("should say the invalid argument in the language of the messages with the value and what is expected", () => {
  const project = setupCostProject();
  const { err } = run(project, ["x", "P0.1"], { role: "review", round: "01" }, { M: messagesPt });
  assert.deepEqual(err, [messagesPt.errorPrefix(messagesPt.specCostFlagInvalid("--round", "01", "positive-integer"))]);
  assert.ok(err[0].includes("\"01\""), err[0]);
  assert.ok(err[0].includes("sem zero à esquerda"), err[0]);
  assert.ok(err[0].includes(SAFE_MAX), err[0]);
});

test("should say that the flag is absent when the value is missing and name the allowed roles", () => {
  const project = setupCostProject();
  const english = run(project, ["x", "P0.1"], {});
  const portuguese = run(project, ["x", "P0.1"], {}, { M: messagesPt });
  assert.ok(english.err[0].includes("--role is absent: expected task | review"), english.err[0]);
  assert.ok(portuguese.err[0].includes("--role está ausente: esperado task | review"), portuguese.err[0]);
});

test("should say the missing slug and task in both languages with distinct sentences", () => {
  const project = setupCostProject();
  const english = run(project, ["x"], { role: "review" });
  const portuguese = run(project, ["x"], { role: "review" }, { M: messagesPt });
  assert.deepEqual(english.err, [messages.errorPrefix(messages.specCostNeedsArgs)]);
  assert.deepEqual(portuguese.err, [messagesPt.errorPrefix(messagesPt.specCostNeedsArgs)]);
  assert.notEqual(messages.specCostNeedsArgs, messagesPt.specCostNeedsArgs);
});
