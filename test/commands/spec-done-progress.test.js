import { test } from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { chmodSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { specDone, specProgress, specValidate } from "../../src/commands/spec.js";
import { getMessages } from "../../src/core/messages.js";
import { tempDir } from "../../scripts/lib/tmp.mjs";
import { MISSING_COST_ROW, UNREADABLE_STATES } from "../../src/sdd/execution-rules.js";
import { ROW_PROBLEM_CODES } from "../../src/sdd/execution-parser.js";

const messages = getMessages("en");
const PLAN_PATH = "specs/x/04-plan.md";
const LOG_PATH = "specs/x/05-execution.md";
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
const COST_HEADER = "| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |\n|---|---|---|---|---|---|---|---|\n";
const COMPLETE_LOG = "<!-- mgr-execution-format: 1 -->\n# Log\n\n## P0.1 — First\n- **files:** a.js\n- **review:** independent · mgr-review · 0 standards · 0 spec\n\n"
  + `## Custo de comissão\n\n${COST_HEADER}| P0.1 | orquestrador | opus | — | — | — | decisao | 10 |\n`;

const repoWith = (prepare = () => {}) => {
  const root = tempDir("mgr-spec-done-progress-");
  mkdirSync(path.join(root, "specs", "x"), { recursive: true });
  writeFileSync(path.join(root, PLAN_PATH), PLAN);
  writeFileSync(path.join(root, LOG_PATH), COMPLETE_LOG);
  prepare(root);
  return root;
};

const run = (command, root, positional, flags = {}, onOut = () => {}, languageMessages = messages) => {
  const out = [];
  const err = [];
  const io = {
    out: (line) => {
      out.push(line);
      onOut(line);
    },
    err: (line) => err.push(line),
    style: { dim: (text) => text },
  };
  const exitCode = command({ root, cwd: root, flags, positional, io, M: languageMessages });
  return { exitCode, out, err };
};

const planText = (root) => readFileSync(path.join(root, PLAN_PATH), "utf8");

test("should mark the task and write the block in one write announced by the two LOG-1 lines", () => {
  const root = repoWith();
  const { exitCode, out } = run(specDone, root, ["x", "P0.1"]);
  assert.equal(exitCode, 0);
  assert.deepEqual(out, [messages.specDoneMarking("P0.1", PLAN_PATH), messages.specDoneMarked("P0.1", PLAN_PATH)]);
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
  assert.deepEqual(JSON.parse(out.join("\n")), { schemaVersion: 1, outcome: "marked", task: "P0.1", reasons: [] });
  assert.deepEqual(err, [messages.specDoneMarking("P0.1", PLAN_PATH), messages.specDoneMarked("P0.1", PLAN_PATH)]);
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
