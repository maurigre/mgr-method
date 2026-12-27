import { test } from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { specDone, specReviewPack } from "../../src/commands/spec.js";
import { getMessages } from "../../src/core/messages.js";
import { tempDir } from "../../scripts/lib/tmp.mjs";

const COMMIT = "1".repeat(40);
const PLAN_PATH = "specs/x/04-plan.md";
const PACK_PATH = ".specs-cache/x/review/P0.2.md";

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
  "- **status:** done",
  "",
  "### P0.2 — Second",
  "- **priority:** P0",
  "- **depends_on:** [P0.1]",
  "- **files:** [a.js]",
  "- **artifact:** c",
  "- **done_when:** d",
  "- **status:** todo",
  "",
].join("\n");

const SNAPSHOT = JSON.stringify({
  schemaVersion: 1,
  task: "P0.1",
  head: COMMIT,
  files: [{ path: "a.js", state: "present", sha256: "0".repeat(64) }],
});

const setupRoot = (prepare = () => {}) => {
  const root = tempDir("mgr-spec-review-pack-");
  mkdirSync(path.join(root, "specs", "x"), { recursive: true });
  writeFileSync(path.join(root, PLAN_PATH), PLAN);
  mkdirSync(path.join(root, ".specs-cache", "x", "review", "snapshot"), { recursive: true });
  writeFileSync(path.join(root, ".specs-cache", "x", "review", "snapshot", "a.js"), "old\n");
  writeFileSync(path.join(root, ".specs-cache", "x", "review", "snapshot.json"), SNAPSHOT);
  writeFileSync(path.join(root, "a.js"), "new\n");
  prepare(root);
  return root;
};

const gitPort = ({ repo = true, head = true, dirty = [], toplevel } = {}) => ({
  isRepo: () => repo,
  head: () => (head ? { found: true, commit: COMMIT } : { found: false }),
  submoduleHead: (cwd) => ({ ok: true, toplevel: toplevel ?? cwd, commit: COMMIT }),
  dirty: () => ({ ok: true, files: dirty.map((name) => (Buffer.isBuffer(name) ? name : Buffer.from(name))) }),
  filesSince: () => ({ ok: true, files: [] }),
  treeAt: () => ({ ok: true, entries: [] }),
  objects: () => ({ ok: true, objects: [] }),
});

const run = (root, positional, { flags = {}, git = gitPort({ dirty: ["a.js"] }), languageMessages = getMessages("en") } = {}) => {
  const out = [];
  const err = [];
  const io = { out: (line) => out.push(line), err: (line) => err.push(line), style: { dim: (text) => text } };
  const exitCode = specReviewPack({ root, cwd: root, flags, positional, io, M: languageMessages, reviewIo: { git } });
  return { exitCode, out, err };
};

const messages = getMessages("en");
const pt = getMessages("pt-BR");

const REFUSALS = [
  {
    name: "no-plan",
    positional: ["missing", "P0.2"],
    sentence: (M) => M.reviewPackRefusedNoPlan("missing"),
  },
  {
    name: "unknown-task",
    positional: ["x", "P9.9"],
    sentence: (M) => M.reviewPackRefusedUnknownTask("P9.9"),
  },
  {
    name: "not-a-git-repo",
    positional: ["x", "P0.2"],
    git: gitPort({ repo: false }),
    sentence: (M) => M.reviewPackRefusedNotGitRepo,
  },
  {
    name: "not-repo-root",
    positional: ["x", "P0.2"],
    git: gitPort({ toplevel: tempDir("mgr-other-root-") }),
    sentence: (M) => M.reviewPackRefusedNotRepoRoot,
  },
  {
    name: "git-failed with no-head",
    positional: ["x", "P0.2"],
    git: gitPort({ head: false, dirty: ["a.js"] }),
    sentence: (M) => M.reviewPackRefusedGitFailed,
    cause: (M) => M.reviewPackCauseNoHead,
  },
  {
    name: "git-failed with no-checkout-root",
    positional: ["x", "P0.2"],
    git: { ...gitPort({ dirty: ["a.js"] }), submoduleHead: () => ({ ok: false }) },
    sentence: (M) => M.reviewPackRefusedGitFailed,
    cause: (M) => M.reviewPackCauseNoCheckoutRoot,
  },
  {
    name: "path-unsafe",
    positional: ["x", "P0.2"],
    git: gitPort({ dirty: ["../escape.js"] }),
    sentence: (M) => M.reviewPackRefusedPathUnsafe,
  },
  {
    name: "path-not-utf8",
    positional: ["x", "P0.2"],
    git: gitPort({ dirty: [Buffer.from([0xff])] }),
    sentence: (M) => M.reviewPackRefusedPathNotUtf8,
  },
  {
    name: "path-not-regular",
    positional: ["x", "P0.2"],
    git: gitPort({ dirty: ["a.js", "src"] }),
    prepare: (root) => mkdirSync(path.join(root, "src")),
    sentence: (M) => M.reviewPackRefusedPathNotRegular,
  },
  {
    name: "snapshot-invalid",
    positional: ["x", "P0.2"],
    prepare: (root) => writeFileSync(path.join(root, ".specs-cache", "x", "review", "snapshot.json"), "{"),
    sentence: (M) => M.reviewPackRefusedSnapshotInvalid,
  },
  {
    name: "write-failed",
    positional: ["x", "P0.2"],
    prepare: (root) => {
      rmSync(path.join(root, ".specs-cache"), { recursive: true, force: true });
      writeFileSync(path.join(root, ".specs-cache"), "not a folder");
    },
    sentence: (M) => M.reviewPackRefusedWriteFailed,
  },
  {
    name: "plan that is not a regular file",
    positional: ["x", "P0.2"],
    prepare: (root) => {
      rmSync(path.join(root, PLAN_PATH));
      mkdirSync(path.join(root, PLAN_PATH));
    },
    sentence: (M) => M.reviewPackRefusedNotRegularFile(PLAN_PATH),
  },
];

test("should refuse each case with exit 1, its sentence and no file written, in both languages", () => {
  for (const languageMessages of [messages, pt]) {
    for (const refusal of REFUSALS) {
      const root = setupRoot(refusal.prepare);
      const { exitCode, out, err } = run(root, refusal.positional, {
        git: refusal.git ?? gitPort({ dirty: ["a.js"] }),
        languageMessages,
      });
      assert.equal(exitCode, 1, refusal.name);
      assert.equal(out.includes(languageMessages.reviewPackWritten("P0.2", PACK_PATH)), false, refusal.name);
      const expected = [languageMessages.errorPrefix(refusal.sentence(languageMessages))];
      if (refusal.cause) expected.push(refusal.cause(languageMessages));
      assert.deepEqual(err, expected, refusal.name);
      assert.equal(existsSync(path.join(root, PACK_PATH)), false, refusal.name);
    }
  }
});

test("should refuse without arguments with the usage sentence in both languages", () => {
  for (const languageMessages of [messages, pt]) {
    const root = setupRoot();
    const { exitCode, err } = run(root, ["x"], { languageMessages });
    assert.equal(exitCode, 1);
    assert.deepEqual(err, [languageMessages.errorPrefix(languageMessages.specReviewPackNeedsArgs)]);
  }
});

test("should write the pack with the LOG-1 lines around the write and only the change of the task", () => {
  const root = setupRoot();
  const { exitCode, out } = run(root, ["x", "P0.2"]);
  assert.equal(exitCode, 0);
  assert.ok(out.indexOf(messages.reviewPackWriting("P0.2", PACK_PATH)) !== -1);
  assert.ok(out.indexOf(messages.reviewPackWriting("P0.2", PACK_PATH)) < out.indexOf(messages.reviewPackWritten("P0.2", PACK_PATH)));
  const pack = readFileSync(path.join(root, PACK_PATH), "utf8");
  assert.ok(pack.startsWith("<!-- mgr-review-pack: 1 -->"));
  assert.match(pack, /^-old$/m);
  assert.match(pack, /^\+new$/m);
});

const PROGRESS_BLOCK_CASES = [
  ["a loose fence", "```"],
  ["a line shaped as the task header", "### P0.2 — Not the task"],
];

for (const [name, line] of PROGRESS_BLOCK_CASES) {
  test(`should copy the whole task section when the progress block holds ${name}`, () => {
    const root = setupRoot();
    const block = ["<!-- >>> mgr-progress >>> -->", "- [x] P0.1 — First", line, "- [ ] P0.2 — Second", "<!-- <<< mgr-progress <<< -->"].join("\n");
    writeFileSync(path.join(root, PLAN_PATH), `${PLAN.replace("# Plan\n", `# Plan\n${block}\n`).trimEnd()}\n\n### P0.3 — Third\n`);
    assert.equal(run(root, ["x", "P0.2"]).exitCode, 0);
    const pack = readFileSync(path.join(root, PACK_PATH), "utf8");
    assert.ok(pack.includes(PLAN.slice(PLAN.indexOf("### P0.2 — Second")).trimEnd()));
    for (const outside of ["- [x] P0.1 — First", "### P0.2 — Not the task", "### P0.3 — Third"]) assert.ok(!pack.includes(outside));
  });
}

test("should answer the contract 2 JSON with the snapshot base and no before or after bytes", () => {
  const root = setupRoot();
  const { exitCode, out } = run(root, ["x", "P0.2"], { flags: { json: true } });
  assert.equal(exitCode, 0);
  const answer = JSON.parse(out.join("\n"));
  assert.equal(answer.outcome, "written");
  assert.equal(answer.file, PACK_PATH);
  assert.deepEqual(answer.base, { kind: "snapshot", task: "P0.1", head: COMMIT });
  assert.deepEqual(answer.changed, [{ path: "a.js", declared: true, state: "modified", binary: false }]);
  assert.deepEqual(answer.overlapping, []);
  assert.deepEqual(answer.reasons, []);
  assert.equal("before" in answer.changed[0], false);
  assert.equal("after" in answer.changed[0], false);
});

const GUIDE = "docs/sdd/09-review-rules.md";
const UNREAD_SOURCES = [
  ["a directory", "not-a-regular-file", (file) => mkdirSync(file, { recursive: true })],
  ["unreadable", "no-permission", (file) => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, "rules\n", { mode: 0o000 });
  }],
];

for (const [name, code, prepare] of UNREAD_SOURCES) {
  test(`should refuse the pack naming the guide when the guide is ${name}`, { skip: process.getuid?.() === 0 }, () => {
    const root = setupRoot();
    prepare(path.join(root, GUIDE));
    const { exitCode, out } = run(root, ["x", "P0.2"], { flags: { json: true } });
    assert.equal(exitCode, 1);
    assert.deepEqual(JSON.parse(out.join("\n")).reasons, [{ code, file: GUIDE }]);
  });
}

test("should answer absent in the JSON hash of a source the project does not have", () => {
  const root = setupRoot();
  const { exitCode, out } = run(root, ["x", "P0.2"], { flags: { json: true } });
  assert.equal(exitCode, 0);
  const answer = JSON.parse(out.join("\n"));
  assert.equal(answer.sha256.prd, "absent");
  assert.equal(answer.sha256.spec, "absent");
  assert.equal(answer.sha256.files["a.js"].length, 64);
});

const writtenSequence = (M) => [
  M.reviewGitCalling("rev-parse --is-inside-work-tree"),
  M.reviewGitCalled("rev-parse --is-inside-work-tree", true),
  M.reviewGitCalling("rev-parse HEAD"),
  M.reviewGitCalled("rev-parse HEAD", true),
  M.reviewGitCalling("rev-parse --show-toplevel HEAD"),
  M.reviewGitCalled("rev-parse --show-toplevel HEAD", true),
  M.reviewGitCalling("status --porcelain"),
  M.reviewGitCalled("status --porcelain", true),
  M.reviewGitCalling("ls-tree -r"),
  M.reviewGitCalled("ls-tree -r", true),
  M.reviewPackWriting("P0.2", PACK_PATH),
  M.reviewPackWritten("P0.2", PACK_PATH),
];

test("should print only the git lines, the two LOG-1 lines and no JSON on success without the json flag", () => {
  const root = setupRoot();
  const { exitCode, out, err } = run(root, ["x", "P0.2"]);
  assert.equal(exitCode, 0);
  assert.deepEqual(out, writtenSequence(messages));
  assert.deepEqual(err, []);
});

test("should print the success lines in pt-BR when the locale is pt-BR", () => {
  const root = setupRoot();
  const { exitCode, out, err } = run(root, ["x", "P0.2"], { languageMessages: pt });
  assert.equal(exitCode, 0);
  assert.deepEqual(out, writtenSequence(pt));
  assert.deepEqual(err, []);
  assert.notEqual(pt.reviewPackWritten("P0.2", PACK_PATH), messages.reviewPackWritten("P0.2", PACK_PATH));
});

const refusalJson = (task, reasons) => JSON.stringify({ schemaVersion: 1, outcome: "refused", task, reasons }, null, 2);

test("should answer the unknown-task refusal with the exact JSON and no cause when the json flag is set", () => {
  const root = setupRoot();
  const { exitCode, out } = run(root, ["x", "P9.9"], { flags: { json: true } });
  assert.equal(exitCode, 1);
  assert.deepEqual(out, [refusalJson("P9.9", [{ code: "unknown-task" }])]);
  assert.equal(existsSync(path.join(root, ".specs-cache", "x", "review", "P9.9.md")), false);
});

test("should answer the git-failed refusal with the exact JSON and the no-head cause when the json flag is set", () => {
  const root = setupRoot();
  const { exitCode, out } = run(root, ["x", "P0.2"], { flags: { json: true }, git: gitPort({ head: false, dirty: ["a.js"] }) });
  assert.equal(exitCode, 1);
  assert.deepEqual(out, [refusalJson("P0.2", [{ code: "git-failed", cause: "no-head" }])]);
  assert.equal(existsSync(path.join(root, PACK_PATH)), false);
});

test("should answer a refusal that names a file with the file in the JSON reason", () => {
  const root = setupRoot((dir) => {
    rmSync(path.join(dir, PLAN_PATH));
    mkdirSync(path.join(dir, PLAN_PATH));
  });
  const { exitCode, out } = run(root, ["x", "P0.2"], { flags: { json: true } });
  assert.equal(exitCode, 1);
  assert.deepEqual(out, [refusalJson("P0.2", [{ code: "not-a-regular-file", file: PLAN_PATH }])]);
});

test("should refuse with the log path when the execution log is a directory", () => {
  const root = setupRoot((dir) => mkdirSync(path.join(dir, "specs", "x", "05-execution.md")));
  const { exitCode, err } = run(root, ["x", "P0.2"], { git: gitPort({ dirty: ["a.js"] }) });
  assert.equal(exitCode, 1);
  assert.deepEqual(err, [messages.errorPrefix(messages.reviewPackRefusedNotRegularFile("specs/x/05-execution.md"))]);
  assert.equal(existsSync(path.join(root, PACK_PATH)), false);
});

const E2E_PLAN = PLAN.replace("- **files:** [a.js]\n- **artifact:** a", "- **files:** [x.js]\n- **artifact:** a")
  .replace("- **status:** done", "- **status:** todo")
  .replace("- **files:** [a.js]\n- **artifact:** c", "- **files:** [y.js]\n- **artifact:** c");
const E2E_COST_HEADER = "| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |\n|---|---|---|---|---|---|---|---|\n";
const E2E_LOG = "<!-- mgr-execution-format: 1 -->\n# Log\n\n## P0.1 — First\n- **files:** x.js\n- **review:** independent · mgr-review · 0 standards · 0 spec\n\n"
  + `## Custo de comissão\n\n${E2E_COST_HEADER}| P0.1 | orquestrador | opus | — | — | — | decisao | 10 |\n`;

test("should review the next task against the snapshot spec done wrote and list only the file changed since", () => {
  const root = tempDir("mgr-spec-review-pack-e2e-");
  mkdirSync(path.join(root, "specs", "x"), { recursive: true });
  writeFileSync(path.join(root, PLAN_PATH), E2E_PLAN);
  writeFileSync(path.join(root, "specs", "x", "05-execution.md"), E2E_LOG);
  writeFileSync(path.join(root, "x.js"), "x1\n");
  writeFileSync(path.join(root, "y.js"), "y1\n");
  const git = gitPort({ dirty: ["x.js", "y.js"] });
  const doneOut = [];
  const doneIo = { out: (line) => doneOut.push(line), err: () => {}, style: { dim: (text) => text } };
  const doneExit = specDone({
    root,
    cwd: root,
    flags: {},
    positional: ["x", "P0.1"],
    io: doneIo,
    M: messages,
    home: tempDir("mgr-spec-review-pack-home-"),
    env: {},
    reviewIo: { git },
  });
  assert.equal(doneExit, 0);
  assert.ok(doneOut.includes(messages.specDoneSnapshotWritten(2)), doneOut.join("\n"));
  writeFileSync(path.join(root, "y.js"), "y2\n");
  const { exitCode, out } = run(root, ["x", "P0.2"], { flags: { json: true }, git });
  assert.equal(exitCode, 0);
  const answer = JSON.parse(out.join("\n"));
  assert.deepEqual(answer.base, { kind: "snapshot", task: "P0.1", head: COMMIT });
  assert.deepEqual(answer.changed, [{ path: "y.js", declared: true, state: "modified", binary: false }]);
  assert.equal(out.join("\n").includes("x.js"), false);
  const pack = readFileSync(path.join(root, PACK_PATH), "utf8");
  assert.equal(pack.includes("x.js"), false);
  assert.match(pack, /^-y1$/m);
  assert.match(pack, /^\+y2$/m);
});

test("should write the same bytes when the same disk is packed twice", () => {
  const root = setupRoot();
  run(root, ["x", "P0.2"]);
  const first = readFileSync(path.join(root, PACK_PATH));
  run(root, ["x", "P0.2"]);
  assert.deepEqual(readFileSync(path.join(root, PACK_PATH)), first);
});
