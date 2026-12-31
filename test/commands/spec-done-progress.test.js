import { test } from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { specDone, specProgress, specValidate } from "../../src/commands/spec.js";
import { getMessages } from "../../src/core/messages.js";
import { AMBIGUITY_WINDOW_MS } from "../../src/session/transcript-usage.js";
import { DEFAULT_1M_COMPACTION_POINT, TASK_MARGIN_TOKENS } from "../../src/session/context-ceiling.js";
import { UsageError } from "../../src/core/errors.js";
import {
  CEILING, HANDOFF_PATH, LOG_PATH, PLAN_PATH, addTranscripts, commandRunner, completeLog, handoffStateLines, specDoneProject, transcriptDir, writeManifest,
} from "../helpers/spec-done-project.js";
import { tempDir } from "../../scripts/lib/tmp.mjs";
import { HANDOFF_DUE_FILE } from "../../src/session/handoff-due.js";
import { MISSING_COST_ROW, UNREADABLE_STATES } from "../../src/sdd/execution-rules.js";
import { ROW_PROBLEM_CODES } from "../../src/sdd/execution-parser.js";

const messages = getMessages("en");
const TODAY = new Date(2026, 11, 18, 12);
const STATE_BLOCK = "<!-- mgr-handoff-state:start -->\n- 1/2 done\n- next: P0.2\n- date: 2026-12-18\n<!-- mgr-handoff-state:end -->";
const OPEN = "<!-- >>> mgr-progress >>> -->";
const CLOSE = "<!-- <<< mgr-progress <<< -->";

const PLAN = [
  "<!-- mgr-plan-format: 1 -->",
  "# Plan",
  "",
  "### P0.1 — First",
  "- **priority:** P0",
  "- **depends_on:** []",
  "- **files:** [a.js]",
  "- **artifact:** a",
  "- **done_when:** b",
  "- **status:** todo",
  "",
  "### P0.2 — Second",
  "- **priority:** P0",
  "- **depends_on:** [P0.1]",
  "- **files:** [b.js]",
  "- **artifact:** c",
  "- **done_when:** d",
  "- **status:** todo",
  "",
].join("\n");
const COMPLETE_LOG = completeLog("First");

const repoWith = (prepare) => specDoneProject({ prefix: "mgr-spec-done-progress-", plan: PLAN, log: COMPLETE_LOG, prepare });

const HOME = tempDir("mgr-spec-done-home-");

const run = commandRunner(HOME);

const planText = (root) => readFileSync(path.join(root, PLAN_PATH), "utf8");

test("should mark the task and write the block in one write announced by the two LOG-1 lines", () => {
  const root = repoWith();
  const { exitCode, out } = run(specDone, root, ["x", "P0.1"]);
  assert.equal(exitCode, 0);
  assert.deepEqual(out, [
    messages.specDoneMarking("P0.1", PLAN_PATH),
    messages.specDoneMarked("P0.1", PLAN_PATH),
    messages.specDoneContextUnavailable("engine-without-usage"),
    messages.specDoneHandoffStateWriting(HANDOFF_PATH),
    messages.specDoneHandoffStateWritten(HANDOFF_PATH),
  ]);
  const text = planText(root);
  assert.match(text, /### P0\.1 — First\n(?:- .*\n)*- \*\*status:\*\* done\n/);
  assert.ok(text.includes("<!-- >>> mgr-progress >>> -->\n- [x] P0.1 — First\n- [ ] P0.2 — Second\n<!-- <<< mgr-progress <<< -->"), text);
});

test("should exit 0 with unchanged and write nothing when run again", () => {
  const root = repoWith();
  run(specDone, root, ["x", "P0.1"]);
  const before = statSync(path.join(root, PLAN_PATH));
  const bytes = planText(root);
  const { exitCode, out } = run(specDone, root, ["x", "P0.1"]);
  assert.equal(exitCode, 0);
  assert.deepEqual(out, [messages.specDoneUnchanged("P0.1")]);
  assert.equal(statSync(path.join(root, PLAN_PATH)).mtimeMs, before.mtimeMs);
  assert.equal(planText(root), bytes);
});

test("should leave spec validate without PLAN-7 after spec done", () => {
  const root = repoWith();
  run(specDone, root, ["x", "P0.1"]);
  const { out } = run(specValidate, root, ["x"], { json: true });
  const codes = JSON.parse(out.join("\n")).findings.map((finding) => finding.code);
  assert.ok(!codes.includes("PLAN-7"), codes.join(","));
});

test("should answer spec done with the JSON of the contract, keeping the LOG-1 lines out of it", () => {
  const root = repoWith();
  const { exitCode, out, err } = run(specDone, root, ["x", "P0.1"], { json: true });
  assert.equal(exitCode, 0);
  assert.deepEqual(JSON.parse(out.join("\n")), {
    schemaVersion: 1,
    outcome: "marked",
    task: "P0.1",
    reasons: [],
    context: { state: "unavailable", reason: "engine-without-usage" },
    handoff: { due: false, reasons: [], endSession: false },
  });
  assert.deepEqual(err, [
    messages.specDoneMarking("P0.1", PLAN_PATH),
    messages.specDoneMarked("P0.1", PLAN_PATH),
    messages.specDoneContextUnavailable("engine-without-usage"),
    messages.specDoneHandoffStateWriting(HANDOFF_PATH),
    messages.specDoneHandoffStateWritten(HANDOFF_PATH),
  ]);
});

const ONE_TASK_PLAN = PLAN.split("### P0.2")[0];
const contextRepo = ({ transcripts = [], closesBlock = false, engines = ["claude-code"], broken = false, manifest, noDir = false, userOnly = false, config, settings, model } = {}) =>
  repoWith((root) => {
    writeManifest(root, manifest ?? JSON.stringify({ engines }));
    if (config) writeFileSync(path.join(root, ".mgr-core", "config.json"), JSON.stringify(config));
    if (settings) {
      mkdirSync(path.join(root, ".claude"), { recursive: true });
      writeFileSync(path.join(root, ".claude", "settings.json"), JSON.stringify(settings));
    }
    if (closesBlock) writeFileSync(path.join(root, PLAN_PATH), ONE_TASK_PLAN);
    const dir = transcriptDir(HOME, root);
    rmSync(dir, { recursive: true, force: true });
    if (broken) {
      mkdirSync(path.dirname(dir), { recursive: true });
      writeFileSync(dir, "not a folder");
      return;
    }
    if (noDir) return;
    addTranscripts(dir, transcripts, model);
    if (userOnly) writeFileSync(path.join(dir, "u.jsonl"), `${JSON.stringify({ type: "user", timestamp: "2026-12-11T10:00:00Z" })}\n`);
  });

const doneOf = (root, flags = {}) => {
  const result = run(specDone, root, ["x", "P0.1"], flags);
  const all = flags.json ? result.err.slice(2) : result.out.slice(2);
  assert.deepEqual(all.slice(-2), handoffStateLines(messages));
  const lines = all.slice(0, -2);
  return { ...result, lines, json: flags.json ? JSON.parse(result.out.join("\n")) : undefined };
};

const SESSION = { name: "s.jsonl", tokens: CEILING };
const GUARD_LINES = (languageMessages) => [languageMessages.specDoneHandoffGuardWriting(HANDOFF_DUE_FILE), languageMessages.specDoneHandoffGuardWritten(HANDOFF_DUE_FILE)];

test("should report ceiling as the only reason when the context equals the ceiling and the block is open", () => {
  const { exitCode, lines, json } = doneOf(contextRepo({ transcripts: [SESSION] }), { json: true });
  assert.equal(exitCode, 0);
  assert.deepEqual(lines, [messages.specDoneContextMeasured(CEILING, CEILING, "conservative-default"), messages.specDoneHandoffCeiling, ...GUARD_LINES(messages)]);
  assert.deepEqual({ ...json.context, file: path.basename(json.context.file) }, { state: "measured", tokens: CEILING, ceiling: CEILING, ceilingOrigin: "conservative-default", file: "s.jsonl" });
  assert.deepEqual(json.handoff, { due: true, reasons: ["ceiling"], endSession: true });
});

test("should report no hand-off and a single line when the context is one token under the ceiling and the block is open", () => {
  const { lines, json } = doneOf(contextRepo({ transcripts: [{ ...SESSION, tokens: CEILING - 1 }] }), { json: true });
  assert.deepEqual(lines, [messages.specDoneContextMeasured(CEILING - 1, CEILING, "conservative-default")]);
  assert.equal(json.context.tokens, CEILING - 1);
  assert.deepEqual(json.handoff, { due: false, reasons: [], endSession: false });
});

test("should report block-end with the block when the task closes it and the context is under the ceiling", () => {
  const { lines, json } = doneOf(contextRepo({ transcripts: [{ ...SESSION, tokens: 10 }], closesBlock: true }), { json: true });
  assert.deepEqual(lines, [messages.specDoneContextMeasured(10, CEILING, "conservative-default"), messages.specDoneHandoffBlockEndContinue("P0")]);
  assert.deepEqual(json.handoff, { due: true, reasons: ["block-end"], block: "P0", endSession: false });
});

test("should report both reasons with their own sentence when the block closes and the ceiling is reached", () => {
  const { lines, json } = doneOf(contextRepo({ transcripts: [SESSION], closesBlock: true }), { json: true });
  assert.deepEqual(lines, [messages.specDoneContextMeasured(CEILING, CEILING, "conservative-default"), messages.specDoneHandoffBoth("P0"), ...GUARD_LINES(messages)]);
  assert.deepEqual(json.handoff, { due: true, reasons: ["block-end", "ceiling"], block: "P0", endSession: true });
});

test("should declare the context in the other language with its own sentences", () => {
  const pt = getMessages("pt-BR");
  const { out } = run(specDone, contextRepo({ transcripts: [SESSION], closesBlock: true }), ["x", "P0.1"], {}, () => {}, pt);
  assert.deepEqual(out.slice(2), [
    pt.specDoneContextMeasured(CEILING, CEILING, "conservative-default"),
    pt.specDoneHandoffBoth("P0"),
    ...GUARD_LINES(pt),
    pt.specDoneHandoffStateWriting(HANDOFF_PATH),
    pt.specDoneHandoffStateWritten(HANDOFF_PATH),
  ]);
});

const ORIGIN_CASES = [
  { origin: "config", options: { config: { context: { ceilingTokens: 150000 } } }, env: {}, ceiling: 150000 },
  { origin: "env", options: {}, env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "200000" }, ceiling: 123500 },
  { origin: "settings", options: { settings: { autoCompactWindow: 200000 } }, env: {}, ceiling: 123500 },
  { origin: "model-default", options: { model: "claude-opus-5-5" }, env: {}, ceiling: DEFAULT_1M_COMPACTION_POINT - TASK_MARGIN_TOKENS },
  { origin: "conservative-default", options: {}, env: {}, ceiling: CEILING },
];

for (const { origin, options, env, ceiling } of ORIGIN_CASES) {
  test(`should name the ${origin} origin of the ceiling in both languages and in the JSON`, () => {
    const transcripts = [{ name: "s.jsonl", tokens: 10 }];
    const asJson = run(specDone, contextRepo({ ...options, transcripts }), ["x", "P0.1"], { json: true }, () => {}, messages, { env });
    assert.equal(asJson.exitCode, 0);
    assert.equal(JSON.parse(asJson.out.join("\n")).context.ceilingOrigin, origin);
    assert.equal(asJson.err[2], messages.specDoneContextMeasured(10, ceiling, origin));
    const pt = getMessages("pt-BR");
    const asText = run(specDone, contextRepo({ ...options, transcripts }), ["x", "P0.1"], {}, () => {}, pt, { env });
    assert.equal(asText.exitCode, 0);
    assert.equal(asText.out[2], pt.specDoneContextMeasured(10, ceiling, origin));
    assert.notEqual(asText.out[2], messages.specDoneContextMeasured(10, ceiling, origin));
  });
}

test("should refuse spec done with a usage error and write nothing when context.ceilingTokens is not a positive integer", () => {
  const root = contextRepo({ config: { context: { ceilingTokens: "150000" } } });
  assert.throws(
    () => run(specDone, root, ["x", "P0.1"]),
    (error) => error instanceof UsageError && error.key === "configValueNotPositiveInteger",
  );
  assert.doesNotMatch(planText(root), /status:\*\* done/);
});

const DEGRADED = [
  ["no transcript in the folder", { transcripts: [] }, "", () => messages.specDoneContextUnavailable("no-transcript")],
  ["no transcript folder", { noDir: true }, "", () => messages.specDoneContextUnavailable("no-transcript-dir")],
  ["a transcript without an assistant record", { userOnly: true }, "", () => messages.specDoneContextUnavailable("no-usage-record")],
  ["two transcripts in the same window", { transcripts: [SESSION, { name: "t.jsonl", tokens: 5 }] }, "ambiguous"],
  ["a transcript older than the window", { transcripts: [{ ...SESSION, ageMs: AMBIGUITY_WINDOW_MS + 1000 }] }, "", () => messages.specDoneContextUnavailable("stale-transcript")],
  ["a transcript folder that cannot be listed", { broken: true }, "failed"],
  ["no engine in the manifest", { engines: [] }, "", () => messages.specDoneContextUnavailable("engine-without-usage")],
  ["only an engine that does not measure", { engines: ["copilot"] }, "", () => messages.specDoneContextUnavailable("engine-without-usage")],
  ["a manifest the reader rejects", { manifest: "{" }, "", () => messages.specDoneContextUnavailable("manifest-invalid")],
];

for (const [description, options, kind, expected] of DEGRADED) {
  test(`should exit 0, mark the task and send the trigger back to the block when there is ${description}`, () => {
    const root = contextRepo(options);
    const { exitCode, lines, json } = doneOf(root, { json: true });
    assert.equal(exitCode, 0);
    assert.match(planText(root), /- \*\*status:\*\* done/);
    assert.equal(lines.length, 1);
    assert.ok(lines[0].endsWith("`L3.8`"), lines[0]);
    assert.deepEqual(json.handoff, { due: false, reasons: [], endSession: false });
    if (expected) assert.equal(lines[0], expected());
    if (json.context.reason) assert.ok(!lines[0].includes(json.context.reason), lines[0]);
    if (kind === "ambiguous") assert.equal(json.context.state, "ambiguous");
    if (kind === "ambiguous") assert.equal(lines[0], messages.specDoneContextAmbiguous(json.context.files));
    if (kind === "failed") assert.equal(lines[0], messages.specDoneContextReadFailed(json.context.code));
    if (kind === "failed") assert.equal(json.context.state, "failed");
  });
}

test("should keep the trigger in the context sentence and add the block-end sentence when the context is not measured and the block closes", () => {
  const { lines, json } = doneOf(contextRepo({ transcripts: [], closesBlock: true }), { json: true });
  assert.deepEqual(lines, [messages.specDoneContextUnavailable("no-transcript"), messages.specDoneHandoffBlockEnd("P0")]);
  assert.deepEqual(json.handoff, { due: true, reasons: ["block-end"], block: "P0", endSession: true });
});

test("should keep the block-end continue sentence literal in both languages", () => {
  assert.equal(messages.specDoneHandoffBlockEndContinue("P0"), "hand-off due, reason `block-end`: block P0 is closed and the context is under the ceiling; write the hand-off and, after the checkpoint, continue in this session");
  assert.equal(getMessages("pt-BR").specDoneHandoffBlockEndContinue("P0"), "hand-off devido, motivo `block-end`: o bloco P0 está fechado e o contexto está abaixo do teto; grave o hand-off e, depois do checkpoint, siga nesta sessão");
});

test("should tell the reader to continue in a new session in the sentences that end the session, in both languages", () => {
  const pt = getMessages("pt-BR");
  assert.equal(messages.specDoneHandoffBlockEnd("P0"), "hand-off due, reason `block-end`: block P0 is closed; write the hand-off and continue in a new session");
  assert.equal(messages.specDoneHandoffCeiling, "hand-off due, reason `ceiling`: the context reached the declared ceiling; write the hand-off and continue in a new session");
  assert.equal(messages.specDoneHandoffBoth("P0"), "hand-off due, reasons `block-end` and `ceiling`: block P0 is closed and the context reached the declared ceiling; write the hand-off and continue in a new session");
  assert.equal(pt.specDoneHandoffBlockEnd("P0"), "hand-off devido, motivo `block-end`: o bloco P0 está fechado; grave o hand-off e siga numa sessão nova");
  assert.equal(pt.specDoneHandoffCeiling, "hand-off devido, motivo `ceiling`: o contexto chegou ao teto declarado; grave o hand-off e siga numa sessão nova");
  assert.equal(pt.specDoneHandoffBoth("P0"), "hand-off devido, motivos `block-end` e `ceiling`: o bloco P0 está fechado e o contexto chegou ao teto declarado; grave o hand-off e siga numa sessão nova");
});

test("should keep the lines on the standard output without --json", () => {
  const { out, err } = run(specDone, contextRepo({ transcripts: [SESSION] }), ["x", "P0.1"]);
  assert.equal(out.length, 8);
  assert.deepEqual(err, []);
});

test("should not print nor answer the context nor take the snapshot when the task is unchanged or refused", () => {
  const root = contextRepo({ transcripts: [SESSION] });
  run(specDone, root, ["x", "P0.1"]);
  const reviewIo = { git: gitPort({ dirty: ["a.js"] }) };
  const unchanged = run(specDone, root, ["x", "P0.1"], { json: true }, () => {}, messages, { reviewIo });
  assert.deepEqual(JSON.parse(unchanged.out.join("\n")), { schemaVersion: 1, outcome: "unchanged", task: "P0.1", reasons: [] });
  assert.deepEqual(unchanged.err, []);
  const refused = run(specDone, root, ["x", "P9.9"], { json: true }, () => {}, messages, { reviewIo });
  assert.equal(refused.exitCode, 1);
  assert.equal(JSON.parse(refused.out.join("\n")).context, undefined);
  assert.deepEqual(refused.err, []);
  assert.equal(existsSync(path.join(root, ".specs-cache", "x")), false);
});

const REFUSALS = [
  ["the task does not exist", () => {}, ["x", "P9.9"], messages.specDoneUnknownTask("P9.9")],
  ["a dependency is open", (root) => rmSync(path.join(root, LOG_PATH)), ["x", "P0.2"], messages.specDoneDependencyOpen("P0.1")],
  ["the marked log has no review for the task", (root) => writeFileSync(path.join(root, LOG_PATH), COMPLETE_LOG.replace(/- \*\*review:\*\*.*\n/, "")),
    ["x", "P0.1"], messages.specDoneExecutionFindings("EXEC-2", "x")],
  ["the log cannot be read", (root) => {
    rmSync(path.join(root, LOG_PATH));
    mkdirSync(path.join(root, LOG_PATH));
  }, ["x", "P0.1"], messages.specDoneExecutionUnreadable(LOG_PATH, "unexpected-type")],
  ["the plan is a link", (root) => {
    writeFileSync(path.join(root, "outside.md"), PLAN);
    rmSync(path.join(root, PLAN_PATH));
    symlinkSync(path.join(root, "outside.md"), path.join(root, PLAN_PATH));
  }, ["x", "P0.1"], messages.specDoneNotRegularFile(PLAN_PATH)],
  ["the plan cannot be read", (root) => chmodSync(path.join(root, PLAN_PATH), 0o000), ["x", "P0.1"], messages.specDoneNoPermission(PLAN_PATH)],
  ["the slug has ..", () => {}, ["x/..", "P0.1"], messages.specDoneNoPlan("x/..")],
];

for (const [description, prepare, positional, line] of REFUSALS) {
  test(`should refuse with exit 1 and its line, the plan byte for byte equal, when ${description}`, () => {
    const root = repoWith(prepare);
    const plan = path.join(root, PLAN_PATH);
    try {
      const { exitCode, out, err } = run(specDone, root, positional);
      assert.equal(exitCode, 1);
      assert.deepEqual(out, []);
      assert.deepEqual(err, [messages.errorPrefix(messages.specDoneRefused(positional[0], positional[1])), line]);
      chmodSync(plan, 0o600);
      assert.equal(readFileSync(plan, "utf8"), PLAN);
    } finally {
      chmodSync(plan, 0o600);
    }
  });
}

test("should refuse not-a-regular-file with exit 1 when a folder above the plan is a link", () => {
  const root = tempDir("mgr-spec-done-progress-");
  const real = tempDir("mgr-spec-done-progress-real-");
  mkdirSync(path.join(real, "x"));
  writeFileSync(path.join(real, "x", "04-plan.md"), PLAN);
  symlinkSync(real, path.join(root, "specs"));
  const { exitCode, err } = run(specDone, root, ["x", "P0.1"]);
  assert.equal(exitCode, 1);
  assert.deepEqual(err.slice(1), [messages.specDoneNotRegularFile(PLAN_PATH)]);
  assert.equal(readFileSync(path.join(real, "x", "04-plan.md"), "utf8"), PLAN);
});

test("should answer a refusal with the JSON of the contract and exit 1", () => {
  const { exitCode, out } = run(specDone, repoWith((root) => rmSync(path.join(root, LOG_PATH))), ["x", "P0.2"], { json: true });
  assert.equal(exitCode, 1);
  assert.deepEqual(JSON.parse(out.join("\n")), {
    schemaVersion: 1, outcome: "refused", task: "P0.2", reasons: [{ code: "dependency-open", ids: ["P0.1"] }],
  });
});

const UNCLOSED = PLAN.replace("# Plan\n", `# Plan\n${OPEN}\n`);
const repoWithUnclosed = () => repoWith((dir) => writeFileSync(path.join(dir, PLAN_PATH), UNCLOSED));
const MEASURED_CASE = UNCLOSED.concat(`${OPEN}\n- [ ] P0.1 — First\n- [ ] P0.2 — Second\n${CLOSE}\n`);
const UNCLOSED_CASES = [
  ["the unclosed block", UNCLOSED],
  ["the measured case in LF", MEASURED_CASE],
  ["the measured case in CRLF", MEASURED_CASE.replaceAll("\n", "\r\n")],
];

for (const [description, plan] of UNCLOSED_CASES) {
  test(`should refuse the unclosed block with exit 1 and no write, in both commands, for ${description}`, () => {
    const root = repoWith((dir) => writeFileSync(path.join(dir, PLAN_PATH), plan));
    const cases = [
      [specDone, ["x", "P0.1"], {}, messages.specDoneRefused("x", "P0.1")],
      [specProgress, ["x"], { write: true }, messages.specProgressRefused("x")],
    ];
    for (const [command, positional, flags, header] of cases) {
      const { exitCode, out, err } = run(command, root, positional, flags);
      assert.equal(exitCode, 1);
      assert.deepEqual(out, []);
      assert.deepEqual(err, [messages.errorPrefix(header), messages.managedBlockNoClosingLine(PLAN_PATH)]);
    }
    assert.equal(planText(root), plan);
  });
}

test("should answer the unclosed block as a JSON refusal of spec done", () => {
  const root = repoWithUnclosed();
  const { exitCode, out } = run(specDone, root, ["x", "P0.1"], { json: true });
  assert.equal(exitCode, 1);
  assert.deepEqual(JSON.parse(out.join("\n")), {
    schemaVersion: 1, outcome: "refused", task: "P0.1", reasons: [{ code: "progress-block-unclosed", file: PLAN_PATH }],
  });
  assert.equal(planText(root), UNCLOSED);
});

for (const [description, plan] of UNCLOSED_CASES) {
  test(`should still list the progress of a plan whose block has no closing line when nothing is written, for ${description}`, () => {
    const root = repoWith((dir) => writeFileSync(path.join(dir, PLAN_PATH), plan));
    const { exitCode, out } = run(specProgress, root, ["x"]);
    assert.equal(exitCode, 0);
    assert.deepEqual(out, ["- [ ] P0.1 — First", "- [ ] P0.2 — Second"]);
    assert.equal(planText(root), plan);
  });
}

test("should refuse spec done without the slug and the task, and spec progress without the slug", () => {
  const root = repoWith();
  for (const positional of [[], ["x"]]) {
    assert.deepEqual(run(specDone, root, positional).err, [messages.errorPrefix(messages.specDoneNeedsArgs)]);
  }
  assert.deepEqual(run(specProgress, root, []).err, [messages.errorPrefix(messages.specProgressNeedsSlug)]);
});

test("should print the progress list and write nothing without --write", () => {
  const root = repoWith();
  const before = statSync(path.join(root, PLAN_PATH));
  const { exitCode, out } = run(specProgress, root, ["x"]);
  assert.equal(exitCode, 0);
  assert.deepEqual(out, ["- [ ] P0.1 — First", "- [ ] P0.2 — Second"]);
  assert.equal(statSync(path.join(root, PLAN_PATH)).mtimeMs, before.mtimeMs);
  assert.equal(planText(root), PLAN);
});

test("should regenerate only the block with --write, leaving spec validate without PLAN-7", () => {
  const root = repoWith((dir) => writeFileSync(path.join(dir, PLAN_PATH),
    PLAN.replace("# Plan\n", "# Plan\n\n<!-- >>> mgr-progress >>> -->\n- [x] P0.2 — Old\n<!-- <<< mgr-progress <<< -->\n")));
  const { exitCode, out } = run(specProgress, root, ["x"], { write: true });
  assert.equal(exitCode, 0);
  assert.deepEqual(out.slice(-2), [messages.specProgressWriting(PLAN_PATH), messages.specProgressWritten(PLAN_PATH)]);
  assert.equal(planText(root), PLAN.replace("# Plan\n", "# Plan\n\n<!-- >>> mgr-progress >>> -->\n- [ ] P0.1 — First\n- [ ] P0.2 — Second\n<!-- <<< mgr-progress <<< -->\n"));
  const codes = JSON.parse(run(specValidate, root, ["x"], { json: true }).out.join("\n")).findings.map((finding) => finding.code);
  assert.ok(!codes.includes("PLAN-7"), codes.join(","));
});

test("should answer spec progress with the JSON of the contract, written or not", () => {
  const root = repoWith();
  const listed = run(specProgress, root, ["x"], { json: true });
  assert.deepEqual(JSON.parse(listed.out.join("\n")), {
    schemaVersion: 1, tasks: [{ id: "P0.1", title: "First", done: false }, { id: "P0.2", title: "Second", done: false }], written: false,
  });
  const written = run(specProgress, root, ["x"], { write: true, json: true });
  assert.equal(JSON.parse(written.out.join("\n")).written, true);
  assert.equal(run(specProgress, root, ["x"], { write: true, json: true }).out.length, 1);
});

test("should say the list is current and write nothing when --write finds the block current", () => {
  const root = repoWith();
  run(specProgress, root, ["x"], { write: true });
  const before = statSync(path.join(root, PLAN_PATH));
  const { out } = run(specProgress, root, ["x"], { write: true });
  assert.equal(out.at(-1), messages.specProgressCurrent(PLAN_PATH));
  assert.equal(statSync(path.join(root, PLAN_PATH)).mtimeMs, before.mtimeMs);
});

test("should refuse spec progress with exit 1 when the slug is not a feature", () => {
  const { exitCode, err } = run(specProgress, repoWith(), ["missing"]);
  assert.equal(exitCode, 1);
  assert.deepEqual(err, [messages.errorPrefix(messages.specProgressRefused("missing")), messages.specDoneNoPlan("missing")]);
});

test("should refuse write-failed with exit 1 after the first LOG-1 line when the plan folder cannot be written", () => {
  const root = repoWith();
  chmodSync(path.join(root, "specs", "x"), 0o500);
  try {
    const { exitCode, out, err } = run(specDone, root, ["x", "P0.1"]);
    assert.equal(exitCode, 1);
    assert.deepEqual(out, [messages.specDoneMarking("P0.1", PLAN_PATH)]);
    assert.deepEqual(err, [messages.errorPrefix(messages.specDoneRefused("x", "P0.1")), messages.specDoneWriteFailed(PLAN_PATH, "EACCES")]);
    assert.equal(planText(root), PLAN);
  } finally {
    chmodSync(path.join(root, "specs", "x"), 0o700);
  }
});

test("should refuse no-plan with the JSON of the contract for archive and for a feature that only exists archived", () => {
  const root = repoWith((dir) => mkdirSync(path.join(dir, "specs", "archive", "2026-11-01-old"), { recursive: true }));
  writeFileSync(path.join(root, "specs", "archive", "2026-11-01-old", "04-plan.md"), PLAN);
  for (const slug of ["archive", "old"]) {
    const { exitCode, out } = run(specDone, root, [slug, "P0.1"], { json: true });
    assert.equal(exitCode, 1);
    assert.deepEqual(JSON.parse(out.join("\n")).reasons, [{ code: "no-plan", slug }]);
  }
});

test("should refuse no-permission naming specs, without an exception, when specs cannot be listed", () => {
  const root = repoWith((dir) => chmodSync(path.join(dir, "specs"), 0o000));
  try {
    for (const [command, positional, header] of [[specDone, ["x", "P0.1"], messages.specDoneRefused("x", "P0.1")], [specProgress, ["x"], messages.specProgressRefused("x")]]) {
      const { exitCode, err } = run(command, root, positional);
      assert.equal(exitCode, 1);
      assert.deepEqual(err, [messages.errorPrefix(header), messages.specDoneNoPermission("specs")]);
    }
  } finally {
    chmodSync(path.join(root, "specs"), 0o700);
  }
});

test("should refuse plan-changed with exit 1 when the plan changes between the read and the write", () => {
  const root = repoWith();
  const edited = PLAN.replace("Second", "Second, edited");
  const editOnFirstLogLine = (line) => {
    if (line === messages.specDoneMarking("P0.1", PLAN_PATH)) writeFileSync(path.join(root, PLAN_PATH), edited);
  };
  const { exitCode, err } = run(specDone, root, ["x", "P0.1"], {}, editOnFirstLogLine);
  assert.equal(exitCode, 1);
  assert.deepEqual(err, [messages.errorPrefix(messages.specDoneRefused("x", "P0.1")), messages.specDonePlanChanged(PLAN_PATH)]);
  assert.equal(planText(root), edited);
});

test("should answer unchanged with the JSON of the contract", () => {
  const root = repoWith();
  run(specDone, root, ["x", "P0.1"]);
  const { exitCode, out } = run(specDone, root, ["x", "P0.1"], { json: true });
  assert.equal(exitCode, 0);
  assert.deepEqual(JSON.parse(out.join("\n")), { schemaVersion: 1, outcome: "unchanged", task: "P0.1", reasons: [] });
});

const COMMIT = "1".repeat(40);
const gitPort = ({ repo = true, dirty = [], throws, throwsOnDirty } = {}) => ({
  isRepo: () => {
    if (throws) throw throws;
    return repo;
  },
  head: () => ({ found: true, commit: COMMIT }),
  submoduleHead: (cwd) => ({ ok: true, toplevel: cwd, commit: COMMIT }),
  dirty: () => {
    if (throwsOnDirty) throw throwsOnDirty;
    return { ok: true, files: dirty.map((name) => Buffer.from(name)) };
  },
});

test("should write the snapshot and declare it as the last line after the context", () => {
  const root = repoWith((dir) => {
    mkdirSync(path.join(dir, "src"));
    writeFileSync(path.join(dir, "src", "a.js"), "a\n");
  });
  const { exitCode, out } = run(specDone, root, ["x", "P0.1"], {}, () => {}, messages, { reviewIo: { git: gitPort({ dirty: ["src/a.js"] }) } });
  assert.equal(exitCode, 0);
  assert.ok(out.indexOf(messages.specDoneContextUnavailable("engine-without-usage")) < out.indexOf(messages.specDoneSnapshotWritten(1)));
  assert.equal(out.at(-1), messages.specDoneSnapshotWritten(1));
  assert.match(planText(root), /- \*\*status:\*\* done\n/);
  assert.match(readFileSync(path.join(root, ".specs-cache", "x", "review", "snapshot.json"), "utf8"), /"path": "src\/a.js"/);
});

test("should declare the snapshot as skipped, exit 0 and mark the task when there is no git repository", () => {
  const root = repoWith();
  const { exitCode, out } = run(specDone, root, ["x", "P0.1"], {}, () => {}, messages, { reviewIo: { git: gitPort({ repo: false }) } });
  assert.equal(exitCode, 0);
  assert.equal(out.at(-1), messages.specDoneSnapshotSkipped);
  assert.match(planText(root), /- \*\*status:\*\* done\n/);
});

test("should declare the snapshot as failed, exit 0 and mark the task when the snapshot cannot be written", () => {
  const root = repoWith((dir) => {
    mkdirSync(path.join(dir, "src"));
    writeFileSync(path.join(dir, "src", "a.js"), "a\n");
    writeFileSync(path.join(dir, ".specs-cache"), "not a folder");
  });
  const { exitCode, out } = run(specDone, root, ["x", "P0.1"], {}, () => {}, messages, { reviewIo: { git: gitPort({ dirty: ["src/a.js"] }) } });
  assert.equal(exitCode, 0);
  assert.equal(out.at(-1), messages.specDoneSnapshotFailed("ENOTDIR"));
  assert.match(planText(root), /- \*\*status:\*\* done\n/);
});

test("should declare the snapshot sentence of each checkout failure in both languages", () => {
  const checkouts = [
    ["not-repo-root", () => ({ ok: true, toplevel: tempDir("snapshot-other-root-"), commit: COMMIT })],
    ["no-checkout-root", () => ({ ok: false })],
  ];
  for (const languageMessages of [messages, getMessages("pt-BR")]) {
    for (const [code, submoduleHead] of checkouts) {
      const root = repoWith(() => {});
      const git = { ...gitPort(), submoduleHead };
      const { exitCode, out } = run(specDone, root, ["x", "P0.1"], {}, () => {}, languageMessages, { reviewIo: { git } });
      assert.equal(exitCode, 0, code);
      assert.equal(out.at(-1), languageMessages.specDoneSnapshotFailed(code), code);
      assert.doesNotMatch(out.at(-1), /no sentence of its own|sem frase própria/, code);
    }
  }
});

test("should declare the snapshot as failed, exit 0 and mark the task when a dirty path is not a regular file", () => {
  const root = repoWith((dir) => mkdirSync(path.join(dir, "src", "dir"), { recursive: true }));
  const { exitCode, out } = run(specDone, root, ["x", "P0.1"], {}, () => {}, messages, { reviewIo: { git: gitPort({ dirty: ["src/dir"] }) } });
  assert.equal(exitCode, 0);
  assert.equal(out.at(-1), messages.specDoneSnapshotFailed("path-not-regular"));
  assert.match(planText(root), /- \*\*status:\*\* done\n/);
});

test("should put the snapshot in the JSON of spec done and its line in the error output", () => {
  const root = repoWith();
  const { exitCode, out, err } = run(specDone, root, ["x", "P0.1"], { json: true }, () => {}, messages, { reviewIo: { git: gitPort({ repo: false }) } });
  assert.equal(exitCode, 0);
  assert.deepEqual(JSON.parse(out.join("\n")).snapshot, { state: "skipped", reason: "not-a-git-repo" });
  assert.equal(err.at(-1), messages.specDoneSnapshotSkipped);
});

test("should answer a refused write with the JSON of the contract and refuse a failed spec progress write", () => {
  const root = repoWith();
  chmodSync(path.join(root, "specs", "x"), 0o500);
  try {
    const done = run(specDone, root, ["x", "P0.1"], { json: true });
    assert.equal(done.exitCode, 1);
    assert.deepEqual(JSON.parse(done.out.join("\n")), {
      schemaVersion: 1, outcome: "refused", task: "P0.1", reasons: [{ code: "write-failed", file: PLAN_PATH, error: "EACCES" }],
    });
    const progress = run(specProgress, root, ["x"], { write: true });
    assert.equal(progress.exitCode, 1);
    assert.deepEqual(progress.err, [messages.errorPrefix(messages.specProgressRefused("x")), messages.specDoneWriteFailed(PLAN_PATH, "EACCES")]);
    assert.equal(planText(root), PLAN);
  } finally {
    chmodSync(path.join(root, "specs", "x"), 0o700);
  }
});

const NOT_UTF8 = Buffer.concat([Buffer.from(PLAN), Buffer.from("caf"), Buffer.from([0xe9, 0x0a])]);
const planBytes = (root) => readFileSync(path.join(root, PLAN_PATH));

test("should refuse plan-not-utf8 with exit 1 and no write, in both commands and both languages", () => {
  const root = repoWith((dir) => writeFileSync(path.join(dir, PLAN_PATH), NOT_UTF8));
  for (const languageMessages of [messages, getMessages("pt-BR")]) {
    const cases = [
      [specDone, ["x", "P0.1"], {}, languageMessages.specDoneRefused("x", "P0.1")],
      [specProgress, ["x"], { write: true }, languageMessages.specProgressRefused("x")],
    ];
    for (const [command, positional, flags, header] of cases) {
      const { exitCode, out, err } = run(command, root, positional, flags, () => {}, languageMessages);
      assert.equal(exitCode, 1);
      assert.deepEqual(out, []);
      assert.deepEqual(err, [languageMessages.errorPrefix(header), languageMessages.specDonePlanNotUtf8(PLAN_PATH)]);
    }
  }
  assert.deepEqual(planBytes(root), NOT_UTF8);
});

test("should answer plan-not-utf8 as a JSON refusal of spec done", () => {
  const root = repoWith((dir) => writeFileSync(path.join(dir, PLAN_PATH), NOT_UTF8));
  const { exitCode, out } = run(specDone, root, ["x", "P0.1"], { json: true });
  assert.equal(exitCode, 1);
  assert.deepEqual(JSON.parse(out.join("\n")), {
    schemaVersion: 1, outcome: "refused", task: "P0.1", reasons: [{ code: "plan-not-utf8", file: PLAN_PATH }],
  });
  assert.deepEqual(planBytes(root), NOT_UTF8);
});

const COST_PROBLEMS = [MISSING_COST_ROW, ...ROW_PROBLEM_CODES];

test("should have a distinct sentence for each unreadable log state and each cost row problem in both languages", () => {
  for (const languageMessages of [messages, getMessages("pt-BR")]) {
    const sentences = [
      ...UNREADABLE_STATES.flatMap((state) => [languageMessages.specDoneExecutionUnreadable(LOG_PATH, state), languageMessages.artifactExec0Message(LOG_PATH, state)]),
      ...COST_PROBLEMS.map((problem) => languageMessages.artifactExec3Message("P0.1", problem, 7)),
    ];
    for (const sentence of sentences) assert.equal(typeof sentence, "string");
    assert.equal(new Set(sentences).size, sentences.length);
  }
  const ptBR = getMessages("pt-BR");
  for (const problem of COST_PROBLEMS) assert.notEqual(messages.artifactExec3Message("P0.1", problem, 7), ptBR.artifactExec3Message("P0.1", problem, 7), problem);
});

test("should say the line of a malformed cost row, not that the task has no valid row, when the task also has a valid one", () => {
  const log = COMPLETE_LOG.replace(/\n$/, "") + "\n| P0.1 | orquestrador | opus |\n";
  const root = repoWith((dir) => {
    writeFileSync(path.join(dir, LOG_PATH), log);
    writeFileSync(path.join(dir, PLAN_PATH), PLAN.replace("- **status:** todo", "- **status:** done"));
  });
  const { findings } = JSON.parse(run(specValidate, root, ["x"], { json: true }).out.join("\n"));
  const line = log.split("\n").indexOf("| P0.1 | orquestrador | opus |") + 1;
  const exec3 = findings.filter((finding) => finding.code === "EXEC-3");
  assert.deepEqual(exec3.map((finding) => finding.message), [messages.artifactExec3Message("P0.1", "column-count", line)]);
  assert.equal(exec3[0].line, line);
  assert.ok(exec3[0].message.includes(`line ${line}`));
  assert.ok(!exec3[0].message.includes("no valid"));
});

for (const [problem, cells] of [["tokens-invalid", "— | 2"], ["calls-invalid", "5 | —"]]) {
  test(`should say the pair rule of — when a cost row has ${problem} with — on one side only`, () => {
    const log = COMPLETE_LOG.replace(/\| P0\.1 \|.*\n/, `| P0.1 | orquestrador | opus | — | ${cells} | decisao | 18 |\n`);
    const root = repoWith((dir) => {
      writeFileSync(path.join(dir, LOG_PATH), log);
      writeFileSync(path.join(dir, PLAN_PATH), PLAN.replace("- **status:** todo", "- **status:** done"));
    });
    const { findings } = JSON.parse(run(specValidate, root, ["x"], { json: true }).out.join("\n"));
    const [finding] = findings.filter((candidate) => candidate.code === "EXEC-3");
    assert.equal(finding.message, messages.artifactExec3Message("P0.1", problem, finding.line));
    assert.match(finding.message, /— counts only when tokens and calls are both —/);
  });
}

const DUPLICATED = PLAN.replace("### P0.2 — Second", "### P0.1 — Again\n\n### P0.2 — Second");

test("should refuse task-duplicated with exit 1 and no write, in both commands and both languages, and in the JSON", () => {
  const root = repoWith((dir) => writeFileSync(path.join(dir, PLAN_PATH), DUPLICATED));
  for (const languageMessages of [messages, getMessages("pt-BR")]) {
    const cases = [
      [specDone, ["x", "P0.2"], {}, languageMessages.specDoneRefused("x", "P0.2")],
      [specProgress, ["x"], { write: true }, languageMessages.specProgressRefused("x")],
    ];
    for (const [command, positional, flags, header] of cases) {
      const { exitCode, out, err } = run(command, root, positional, flags, () => {}, languageMessages);
      assert.equal(exitCode, 1);
      assert.deepEqual(out, []);
      assert.deepEqual(err, [languageMessages.errorPrefix(header), languageMessages.specDoneTaskDuplicated(PLAN_PATH, "P0.1")]);
    }
  }
  const { out } = run(specDone, root, ["x", "P0.2"], { json: true });
  assert.deepEqual(JSON.parse(out.join("\n")).reasons, [{ code: "task-duplicated", file: PLAN_PATH, ids: ["P0.1"] }]);
  assert.equal(planText(root), DUPLICATED);
});

const NEAR_BORDER = PLAN.replace("# Plan\n", "# Plan\n<!-- >>> mgr-progress >>> -->\r\r\n");
const FENCED_BLOCK = PLAN.replace("# Plan\n", `# Plan\n${OPEN}\n- [ ] P0.1 — First\n\`\`\`\n- [ ] P0.2 — Second\n${CLOSE}\n`);

const BLOCK_REFUSALS = [
  ["progress-block-malformed", NEAR_BORDER, "specDoneBlockMalformed"],
  ["progress-block-fenced", FENCED_BLOCK, "specDoneBlockFenced"],
];

for (const [code, plan, messageKey] of BLOCK_REFUSALS) {
  test(`should refuse ${code} with exit 1 and no write, in both commands and both languages`, () => {
    const root = repoWith((dir) => writeFileSync(path.join(dir, PLAN_PATH), plan));
    for (const languageMessages of [messages, getMessages("pt-BR")]) {
      const cases = [
        [specDone, ["x", "P0.1"], {}, languageMessages.specDoneRefused("x", "P0.1")],
        [specProgress, ["x"], { write: true }, languageMessages.specProgressRefused("x")],
      ];
      for (const [command, positional, flags, header] of cases) {
        const { exitCode, err } = run(command, root, positional, flags, () => {}, languageMessages);
        assert.equal(exitCode, 1);
        assert.deepEqual(err, [languageMessages.errorPrefix(header), languageMessages[messageKey](PLAN_PATH)]);
      }
    }
    const { out } = run(specDone, root, ["x", "P0.1"], { json: true });
    assert.deepEqual(JSON.parse(out.join("\n")).reasons, [{ code, file: PLAN_PATH }]);
    assert.equal(planText(root), plan);
  });
}

test("should announce the snapshot right before it and log each git call around it", () => {
  const root = repoWith((dir) => {
    mkdirSync(path.join(dir, "src"));
    writeFileSync(path.join(dir, "src", "a.js"), "a\n");
  });
  const { out } = run(specDone, root, ["x", "P0.1"], {}, () => {}, messages, { reviewIo: { git: gitPort({ dirty: ["src/a.js"] }) } });
  const start = out.indexOf(messages.specDoneSnapshotWriting("P0.1"));
  assert.deepEqual(out.slice(start), [
    messages.specDoneSnapshotWriting("P0.1"),
    messages.reviewGitCalling("rev-parse --is-inside-work-tree"),
    messages.reviewGitCalled("rev-parse --is-inside-work-tree", true),
    messages.reviewGitCalling("rev-parse HEAD"),
    messages.reviewGitCalled("rev-parse HEAD", true),
    messages.reviewGitCalling("rev-parse --show-toplevel HEAD"),
    messages.reviewGitCalled("rev-parse --show-toplevel HEAD", true),
    messages.reviewGitCalling("status --porcelain"),
    messages.reviewGitCalled("status --porcelain", true),
    messages.specDoneSnapshotWritten(1),
  ]);
});

test("should answer the written and the failed snapshot in the JSON with the lines on the error output", () => {
  const cleanRoot = repoWith((dir) => {
    mkdirSync(path.join(dir, "src"));
    writeFileSync(path.join(dir, "src", "a.js"), "a\n");
  });
  const ok = run(specDone, cleanRoot, ["x", "P0.1"], { json: true }, () => {}, messages, { reviewIo: { git: gitPort({ dirty: ["src/a.js"] }) } });
  assert.deepEqual(JSON.parse(ok.out.join("\n")).snapshot, { state: "written", files: 1 });
  assert.ok(ok.err.includes(messages.specDoneSnapshotWriting("P0.1")));
  const brokenRoot = repoWith((dir) => {
    mkdirSync(path.join(dir, "src"));
    writeFileSync(path.join(dir, "src", "a.js"), "a\n");
    writeFileSync(path.join(dir, ".specs-cache"), "not a folder");
  });
  const failed = run(specDone, brokenRoot, ["x", "P0.1"], { json: true }, () => {}, messages, { reviewIo: { git: gitPort({ dirty: ["src/a.js"] }) } });
  assert.deepEqual(JSON.parse(failed.out.join("\n")).snapshot, { state: "failed", code: "ENOTDIR" });
  assert.equal(failed.err.at(-1), messages.specDoneSnapshotFailed("ENOTDIR"));
});

const handoffText = (root) => readFileSync(path.join(root, HANDOFF_PATH), "utf8");
const doneWithToday = (root, flags = {}, languageMessages = messages) => run(specDone, root, ["x", "P0.1"], flags, () => {}, languageMessages, { now: TODAY });

test("should create the hand-off with the state block of the progress, the next task and the date when the file is absent", () => {
  const root = repoWith();
  const { exitCode } = doneWithToday(root);
  assert.equal(exitCode, 0);
  assert.equal(handoffText(root), `${STATE_BLOCK}\n`);
});

test("should replace only the state block and keep the rest of an existing hand-off byte for byte", () => {
  const rest = "# Hand-off\n\nnotes é here\n\n```\nkeep\n```\n";
  const stale = "<!-- mgr-handoff-state:start -->\n- done: 0/2\n- next: P0.1\n- date: 2026-01-01\n<!-- mgr-handoff-state:end -->\n";
  const root = repoWith((dir) => writeFileSync(path.join(dir, HANDOFF_PATH), stale + rest));
  assert.equal(doneWithToday(root).exitCode, 0);
  assert.equal(handoffText(root), `${STATE_BLOCK}\n${rest}`);
});

test("should add the state block at the top of an existing hand-off that has none and keep the rest", () => {
  const rest = "# Hand-off\n\nnotes\n";
  const root = repoWith((dir) => writeFileSync(path.join(dir, HANDOFF_PATH), rest));
  assert.equal(doneWithToday(root).exitCode, 0);
  assert.equal(handoffText(root), `${STATE_BLOCK}\n\n${rest}`);
});

test("should write next as none when the task closes the plan", () => {
  const root = repoWith();
  run(specDone, root, ["x", "P0.1"], {}, () => {}, messages, { now: TODAY });
  writeFileSync(path.join(root, LOG_PATH), COMPLETE_LOG.replace(/P0\.1/g, "P0.2").replace("First", "Second"));
  const { exitCode } = run(specDone, root, ["x", "P0.2"], {}, () => {}, messages, { now: TODAY });
  assert.equal(exitCode, 0);
  assert.match(handoffText(root), /- 2\/2 done\n- next: none\n/);
});

test("should refuse with exit 1 and leave the plan not done when the hand-off is a link", () => {
  const root = repoWith((dir) => {
    writeFileSync(path.join(dir, "outside.md"), "outside\n");
    symlinkSync(path.join(dir, "outside.md"), path.join(dir, HANDOFF_PATH));
  });
  const { exitCode, out, err } = doneWithToday(root);
  assert.equal(exitCode, 1);
  assert.deepEqual(out, []);
  assert.deepEqual(err, [messages.errorPrefix(messages.specDoneHandoffPrecheckRefused("not-a-regular-file", HANDOFF_PATH))]);
  assert.equal(planText(root), PLAN);
  assert.equal(readFileSync(path.join(root, "outside.md"), "utf8"), "outside\n");
});

test("should refuse again on a rerun and never take the unchanged branch when the hand-off is a link", () => {
  const root = repoWith((dir) => {
    writeFileSync(path.join(dir, "outside.md"), "outside\n");
    symlinkSync(path.join(dir, "outside.md"), path.join(dir, HANDOFF_PATH));
  });
  doneWithToday(root);
  assert.equal(doneWithToday(root).exitCode, 1);
  assert.equal(planText(root), PLAN);
});

test("should still write the snapshot of the task when the hand-off write is refused after the plan is done", () => {
  const root = repoWith((dir) => {
    mkdirSync(path.join(dir, "src"));
    writeFileSync(path.join(dir, "src", "a.js"), "a\n");
    writeFileSync(path.join(dir, "outside.md"), "outside\n");
  });
  const linkOnMarking = (line) => {
    if (line === messages.specDoneMarking("P0.1", PLAN_PATH)) symlinkSync(path.join(root, "outside.md"), path.join(root, HANDOFF_PATH));
  };
  const { exitCode, out, err } = run(specDone, root, ["x", "P0.1"], {}, linkOnMarking, messages, { reviewIo: { git: gitPort({ dirty: ["src/a.js"] }) } });
  assert.equal(exitCode, 1);
  assert.equal(out.at(-1), messages.specDoneSnapshotWritten(1));
  assert.deepEqual(err, [messages.errorPrefix(messages.specDoneHandoffStateFailed("not-a-regular-file", HANDOFF_PATH))]);
  assert.match(readFileSync(path.join(root, ".specs-cache", "x", "review", "snapshot.json"), "utf8"), /"path": "src\/a.js"/);
});

test("should refuse with exit 1 and leave the plan not done when the hand-off cannot be read", { skip: process.getuid?.() === 0 }, () => {
  const root = repoWith((dir) => {
    writeFileSync(path.join(dir, HANDOFF_PATH), "private\n");
    chmodSync(path.join(dir, HANDOFF_PATH), 0o000);
  });
  try {
    const { exitCode, err } = doneWithToday(root);
    assert.equal(exitCode, 1);
    assert.deepEqual(err, [messages.errorPrefix(messages.specDoneHandoffPrecheckRefused("no-permission", HANDOFF_PATH))]);
    assert.equal(planText(root), PLAN);
  } finally {
    chmodSync(path.join(root, HANDOFF_PATH), 0o600);
  }
});

test("should answer the hand-off refusal in the JSON with the reason and exit 1", () => {
  const root = repoWith((dir) => {
    writeFileSync(path.join(dir, "outside.md"), "outside\n");
    symlinkSync(path.join(dir, "outside.md"), path.join(dir, HANDOFF_PATH));
  });
  const { exitCode, out, err } = doneWithToday(root, { json: true });
  assert.equal(exitCode, 1);
  assert.deepEqual(JSON.parse(out.join("\n")), {
    schemaVersion: 1, outcome: "refused", task: "P0.1", reasons: [{ code: "not-a-regular-file", file: HANDOFF_PATH }],
  });
  assert.deepEqual(err, []);
  assert.equal(planText(root), PLAN);
});

test("should say the hand-off state lines and the failure in both languages", () => {
  const pt = getMessages("pt-BR");
  const ok = doneWithToday(repoWith(), {}, pt);
  assert.deepEqual(ok.out.slice(-2), [pt.specDoneHandoffStateWriting(HANDOFF_PATH), pt.specDoneHandoffStateWritten(HANDOFF_PATH)]);
  assert.notEqual(pt.specDoneHandoffStateWriting(HANDOFF_PATH), messages.specDoneHandoffStateWriting(HANDOFF_PATH));
  assert.notEqual(pt.specDoneHandoffStateWritten(HANDOFF_PATH), messages.specDoneHandoffStateWritten(HANDOFF_PATH));
  assert.notEqual(pt.specDoneHandoffStateFailed("no-permission", HANDOFF_PATH), messages.specDoneHandoffStateFailed("no-permission", HANDOFF_PATH));
  const linked = repoWith((dir) => {
    writeFileSync(path.join(dir, "outside.md"), "outside\n");
    symlinkSync(path.join(dir, "outside.md"), path.join(dir, HANDOFF_PATH));
  });
  assert.notEqual(pt.specDoneHandoffPrecheckRefused("no-permission", HANDOFF_PATH), messages.specDoneHandoffPrecheckRefused("no-permission", HANDOFF_PATH));
  assert.deepEqual(doneWithToday(linked, {}, pt).err, [pt.errorPrefix(pt.specDoneHandoffPrecheckRefused("not-a-regular-file", HANDOFF_PATH))]);
});

test("should declare the snapshot as failed, exit 0 and mark the task when the git port throws a disk error", () => {
  const root = repoWith();
  const throws = Object.assign(new Error("mkdtemp"), { code: "ENOENT", syscall: "mkdtemp" });
  const { exitCode, out, err } = run(specDone, root, ["x", "P0.1"], { json: true }, () => {}, messages, { reviewIo: { git: gitPort({ throws }) } });
  assert.equal(exitCode, 0);
  assert.deepEqual(JSON.parse(out.join("\n")).snapshot, { state: "failed", code: "ENOENT" });
  assert.equal(err.at(-1), messages.specDoneSnapshotFailed("ENOENT"));
  assert.match(planText(root), /- \*\*status:\*\* done\n/);
});

test("should declare the snapshot as failed when the git port throws on the dirty files after the head", () => {
  const root = repoWith();
  const throwsOnDirty = Object.assign(new Error("mkdtemp"), { code: "EACCES", syscall: "mkdtemp" });
  const { exitCode, out } = run(specDone, root, ["x", "P0.1"], { json: true }, () => {}, messages, { reviewIo: { git: gitPort({ throwsOnDirty }) } });
  assert.equal(exitCode, 0);
  assert.deepEqual(JSON.parse(out.join("\n")).snapshot, { state: "failed", code: "EACCES" });
});

test("should state every ceiling origin as a whole pt-BR sentence", () => {
  const pt = getMessages("pt-BR");
  const expected = {
    config: "da config do MGR `context.ceilingTokens`",
    env: "da variável de ambiente `CLAUDE_CODE_AUTO_COMPACT_WINDOW`",
    settings: "do `autoCompactWindow` das configurações do Claude Code",
    "model-default": "do padrão documentado do modelo",
    "conservative-default": "do padrão conservador de 200K para modelo desconhecido",
  };
  for (const [origin, tail] of Object.entries(expected)) {
    assert.equal(pt.specDoneContextMeasured(5, 9, origin), `contexto: 5 de 9 tokens, medido no transcript; o teto vem ${tail}`);
  }
});

test("should refuse a context ceiling that is not a positive integer with a whole pt-BR sentence", () => {
  assert.equal(getMessages("pt-BR").configValueNotPositiveInteger("context.ceilingTokens", "\"150000\""), "context.ceilingTokens inválido: \"150000\" (esperado um inteiro positivo)");
});

test("should name an unknown ceiling origin in both languages", () => {
  assert.equal(messages.specDoneContextMeasured(5, 9, "future"), "context: 5 of 9 tokens, measured from the transcript; the ceiling comes from origin future");
  assert.equal(getMessages("pt-BR").specDoneContextMeasured(5, 9, "future"), "contexto: 5 de 9 tokens, medido no transcript; o teto vem da origem future");
});

const BLOCK_ROW = (id) => `| ${id} | orquestrador | opus | — | — | — | — | — | forma | 10 |`;
const FORMAT_3_LOG = [
  "<!-- mgr-execution-format: 3 -->", "# Log", "",
  "## P0.1 — First", "- **review:** block", "",
  "## P0.2 — Second", "- **review:** block", "",
  "## Custo de comissão", "",
  "| task | agent | model | effort | turns | cache read | cache created | output | determined | lines |",
  "|---|---|---|---|---|---|---|---|---|---|",
  BLOCK_ROW("P0.1"), BLOCK_ROW("P0.2"), "",
].join("\n");
const BLOCK_RECORD = "## Block P0 — Zero\n- **review:** independent · mgr-review · 0 standards · 0 spec\n- **summary:** done\n- **open:** 0\n- **outside_list:** 0\n\n";

test("should close a task inside the block, refuse the one that closes it without the block record, and accept it with the record", () => {
  const root = specDoneProject({ prefix: "mgr-spec-done-block-", plan: PLAN, log: FORMAT_3_LOG });
  assert.equal(run(specDone, root, ["x", "P0.1"]).exitCode, 0);
  const before = planText(root);
  const refusal = run(specDone, root, ["x", "P0.2"]);
  assert.equal(refusal.exitCode, 1);
  assert.ok(refusal.err.join("\n").includes(messages.specDoneExecutionFindings("EXEC-5", "x")), refusal.err.join("\n"));
  assert.ok(refusal.err.includes(messages.specDoneExecutionFinding("EXEC-5", messages.artifactExec5Message("P0", "missing"))), refusal.err.join("\n"));
  assert.equal(planText(root), before);
  writeFileSync(path.join(root, LOG_PATH), FORMAT_3_LOG.replace("## Custo", `${BLOCK_RECORD}## Custo`));
  assert.equal(run(specDone, root, ["x", "P0.2"]).exitCode, 0);
  assert.match(planText(root), /- \[x\] P0\.2 — Second/);
});

test("should say each finding of a format 3 log under the reason of the log, with the reason of the risk", () => {
  const plan = `${PLAN.replace("- **done_when:** b\n", "- **done_when:** b\n- **risk:** data\n")}${OPEN}\n`;
  const root = specDoneProject({ prefix: "mgr-spec-done-risk-", plan, log: FORMAT_3_LOG });
  const { exitCode, err } = run(specDone, root, ["x", "P0.1"]);
  assert.equal(exitCode, 1);
  assert.deepEqual(err, [
    messages.errorPrefix(messages.specDoneRefused("x", "P0.1")),
    messages.specDoneExecutionFindings("EXEC-2", "x"),
    messages.specDoneExecutionFinding("EXEC-2", messages.artifactExec2RiskMessage("P0.1", ["risk: data"])),
    messages.managedBlockNoClosingLine(PLAN_PATH),
  ]);
});

test("should not say that the task is done when spec done refuses it for a format 3 log without its block", () => {
  const root = specDoneProject({ prefix: "mgr-spec-done-no-block-", plan: PLAN, log: FORMAT_3_LOG.replace("## P0.1 — First", "## Notes") });
  const { exitCode, err } = run(specDone, root, ["x", "P0.1"]);
  assert.equal(exitCode, 1);
  assert.deepEqual(err, [
    messages.errorPrefix(messages.specDoneRefused("x", "P0.1")),
    messages.specDoneExecutionFindings("EXEC-1", "x"),
    messages.specDoneExecutionFinding("EXEC-1", messages.artifactExec1Format3Message("P0.1")),
  ]);
});

test("should mark a task whose only finding is the EXEC-4 warning of a legacy cost row", () => {
  for (const format of [2, 3]) {
    const log = `${FORMAT_3_LOG.replace("mgr-execution-format: 3", `mgr-execution-format: ${format}`)
      .replaceAll("**review:** block", "**review:** independent · mgr-review")
      .replace(BLOCK_ROW("P0.1"), "| P0.1 | orquestrador | opus | — | — | — | forma | 10 |")}`;
    const root = specDoneProject({ prefix: "mgr-spec-done-legacy-row-", plan: PLAN, log });
    assert.equal(run(specDone, root, ["x", "P0.1"]).exitCode, 0, `format ${format}`);
    assert.match(planText(root), /- \[x\] P0\.1 — First/);
  }
});
