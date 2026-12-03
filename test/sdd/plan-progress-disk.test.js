import { test } from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { chmodSync, closeSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { applyDone, applyProgress, markDone, planDone, planProgress, regenerateProgress } from "../../src/sdd/plan-progress.js";
import { parse } from "../../src/sdd/plan-parser.js";
import { tempDir } from "../../scripts/lib/tmp.mjs";
import { CHANGES, DENIALS, failingAt } from "../helpers/disk-faults.js";

const PLAN_PATH = "specs/x/04-plan.md";
const LOG_PATH = "specs/x/05-execution.md";
const PLAN = [
  "<!-- mgr-plan-format: 1 -->",
  "# Plan",
  "",
  "### P0.1 — First",
  "- **depends_on:** []",
  "- **status:** todo",
  "",
  "### P0.2 — Second",
  "- **depends_on:** [P0.1]",
  "",
].join("\n");
const MARKED_LOG = "<!-- mgr-execution-format: 1 -->\n# Log\n";

const repoWith = (prepare = () => {}) => {
  const repo = tempDir("plan-progress-disk-");
  mkdirSync(path.join(repo, "specs", "x"), { recursive: true });
  writeFileSync(path.join(repo, PLAN_PATH), PLAN);
  prepare(repo);
  return repo;
};

const planBytes = (repo) => readFileSync(path.join(repo, PLAN_PATH));

const planSnapshot = (repo) => {
  const plan = path.join(repo, PLAN_PATH);
  const stat = lstatSync(plan, { throwIfNoEntry: false });
  if (!stat) return "absent";
  if (stat.isSymbolicLink()) return `link ${readlinkSync(plan)} ${readFileSync(plan, "utf8")}`;
  if (stat.isDirectory()) return `directory ${readdirSync(plan).join(",")}`;
  chmodSync(plan, 0o600);
  const content = readFileSync(plan, "utf8");
  chmodSync(plan, stat.mode & 0o777);
  return `file ${stat.mode & 0o777} ${content}`;
};

const codesOf = (result) => result.reasons.map((reason) => reason.code);

test("should mark the task, write the plan once and then find it unchanged", () => {
  const repo = repoWith();
  const plan = planDone(repo, "x", "P0.1");
  assert.equal(plan.outcome, "marked");
  assert.deepEqual(applyDone(repo, plan), { outcome: "written", file: PLAN_PATH });
  assert.equal(planBytes(repo).toString("utf8"), markDone(PLAN, parse(PLAN), "P0.1"));
  assert.deepEqual(planDone(repo, "x", "P0.1"), { outcome: "unchanged", reasons: [], task: "P0.1", file: PLAN_PATH });
});

test("should keep the permission bits of the plan it replaces, the ones the umask would drop included", () => {
  for (const mode of [0o640, 0o666]) {
    const repo = repoWith((root) => chmodSync(path.join(root, PLAN_PATH), mode));
    applyDone(repo, planDone(repo, "x", "P0.1"));
    assert.equal(statSync(path.join(repo, PLAN_PATH)).mode & 0o777, mode);
  }
});

const REFUSALS = [
  ["the feature folder has no plan", (repo) => rmSync(path.join(repo, PLAN_PATH)), "x", { code: "no-plan", slug: "x" }],
  ["the slug is not a feature", () => {}, "missing", { code: "no-plan", slug: "missing" }],
  ["the slug is archive", (repo) => mkdirSync(path.join(repo, "specs", "archive")), "archive", { code: "no-plan", slug: "archive" }],
  ["the plan is a directory", (repo) => {
    rmSync(path.join(repo, PLAN_PATH));
    mkdirSync(path.join(repo, PLAN_PATH));
  }, "x", { code: "not-a-regular-file", file: PLAN_PATH }],
  ["the plan is a link", (repo) => {
    writeFileSync(path.join(repo, "outside.md"), PLAN);
    rmSync(path.join(repo, PLAN_PATH));
    symlinkSync(path.join(repo, "outside.md"), path.join(repo, PLAN_PATH));
  }, "x", { code: "not-a-regular-file", file: PLAN_PATH }],
  ["the plan cannot be read", (repo) => chmodSync(path.join(repo, PLAN_PATH), 0o000), "x", { code: "no-permission", file: PLAN_PATH }],
];

for (const [description, prepare, slug, reason] of REFUSALS) {
  test(`should refuse ${reason.code} without an exception and without touching the plan when ${description}`, () => {
    const repo = repoWith(prepare);
    try {
      const before = [readdirSync(path.join(repo, "specs", "x")), planSnapshot(repo)];
      assert.deepEqual(planDone(repo, slug, "P0.1"), { outcome: "refused", task: "P0.1", reasons: [reason] });
      assert.deepEqual(planProgress(repo, slug, { write: true }), { outcome: "refused", reasons: [reason] });
      assert.deepEqual([readdirSync(path.join(repo, "specs", "x")), planSnapshot(repo)], before);
    } finally {
      if (reason.code === "no-permission") chmodSync(path.join(repo, PLAN_PATH), 0o600);
    }
  });
}

test("should refuse a slug that is not one path segment without reading the plan it would reach", () => {
  const repo = repoWith((root) => {
    writeFileSync(path.join(root, "04-plan.md"), PLAN);
    writeFileSync(path.join(root, "specs", "04-plan.md"), PLAN);
  });
  for (const slug of ["..", "x/..", ".", "x/../.."]) {
    assert.deepEqual(planDone(repo, slug, "P0.1").reasons, [{ code: "no-plan", slug }], slug);
  }
  assert.equal(readFileSync(path.join(repo, "04-plan.md"), "utf8"), PLAN);
});

test("should refuse not-a-regular-file when a folder above the plan is a link", () => {
  const repo = tempDir("plan-progress-disk-");
  const real = tempDir("plan-progress-disk-real-");
  mkdirSync(path.join(real, "x"));
  writeFileSync(path.join(real, "x", "04-plan.md"), PLAN);
  symlinkSync(real, path.join(repo, "specs"));
  assert.deepEqual(planDone(repo, "x", "P0.1").reasons, [{ code: "not-a-regular-file", file: PLAN_PATH }]);
  assert.equal(readFileSync(path.join(real, "x", "04-plan.md"), "utf8"), PLAN);
});

test("should refuse no-plan when the feature folder is a link, without reading through it", () => {
  const repo = tempDir("plan-progress-disk-");
  const outside = tempDir("plan-progress-disk-outside-");
  writeFileSync(path.join(outside, "04-plan.md"), PLAN);
  mkdirSync(path.join(repo, "specs"));
  symlinkSync(outside, path.join(repo, "specs", "x"));
  assert.deepEqual(planDone(repo, "x", "P0.1").reasons, [{ code: "no-plan", slug: "x" }]);
  assert.equal(readFileSync(path.join(outside, "04-plan.md"), "utf8"), PLAN);
});

test("should refuse no-permission naming specs when specs cannot be listed", () => {
  const repo = repoWith((root) => chmodSync(path.join(root, "specs"), 0o000));
  try {
    assert.deepEqual(planDone(repo, "x", "P0.1").reasons, [{ code: "no-permission", file: "specs" }]);
    chmodSync(path.join(repo, "specs"), 0o700);
    assert.equal(planBytes(repo).toString("utf8"), PLAN);
  } finally {
    chmodSync(path.join(repo, "specs"), 0o700);
  }
});

test("should refuse unknown-task and dependency-open read from the disk", () => {
  const repo = repoWith();
  assert.deepEqual(codesOf(planDone(repo, "x", "P9.9")), ["unknown-task"]);
  assert.deepEqual(planDone(repo, "x", "P0.2").reasons, [{ code: "dependency-open", ids: ["P0.1"] }]);
});

test("should refuse execution-findings with the EXEC codes of the target task treated as done", () => {
  const repo = repoWith((root) => writeFileSync(path.join(root, LOG_PATH), MARKED_LOG));
  assert.deepEqual(planDone(repo, "x", "P0.1").reasons, [{ code: "execution-findings", codes: ["EXEC-1", "EXEC-3"] }]);
});

test("should refuse execution-unreadable when the log is a directory", () => {
  const repo = repoWith((root) => mkdirSync(path.join(root, LOG_PATH)));
  assert.deepEqual(planDone(repo, "x", "P0.1").reasons, [{ code: "execution-unreadable", file: LOG_PATH, state: "unexpected-type" }]);
});

test("should mark with a log that has no marker", () => {
  const repo = repoWith((root) => writeFileSync(path.join(root, LOG_PATH), "# Log\n"));
  assert.equal(planDone(repo, "x", "P0.1").outcome, "marked");
});

test("should refuse plan-changed and keep the edited plan when it changes between the read and the write", () => {
  const repo = repoWith();
  const plan = planDone(repo, "x", "P0.1");
  const edited = PLAN.replace("Second", "Second, edited");
  writeFileSync(path.join(repo, PLAN_PATH), edited);
  assert.deepEqual(applyDone(repo, plan), { outcome: "refused", reasons: [{ code: "plan-changed", file: PLAN_PATH }] });
  assert.equal(planBytes(repo).toString("utf8"), edited);
});

test("should refuse plan-changed when the plan became a link between the read and the write", () => {
  const repo = repoWith((root) => writeFileSync(path.join(root, "outside.md"), PLAN));
  const plan = planDone(repo, "x", "P0.1");
  rmSync(path.join(repo, PLAN_PATH));
  symlinkSync(path.join(repo, "outside.md"), path.join(repo, PLAN_PATH));
  assert.equal(codesOf(applyDone(repo, plan))[0], "plan-changed");
  assert.equal(readFileSync(path.join(repo, "outside.md"), "utf8"), PLAN);
});

test("should refuse plan-changed when the feature folder was swapped for another holding the same plan", () => {
  for (const [command, read] of [[applyDone, (repo) => planDone(repo, "x", "P0.1")], [applyProgress, (repo) => planProgress(repo, "x", { write: true })]]) {
    const repo = repoWith();
    const plan = read(repo);
    renameSync(path.join(repo, "specs", "x"), path.join(repo, "specs", "x-old"));
    mkdirSync(path.join(repo, "specs", "x"));
    writeFileSync(path.join(repo, PLAN_PATH), PLAN);
    assert.deepEqual(command(repo, plan), { outcome: "refused", reasons: [{ code: "plan-changed", file: PLAN_PATH }] });
    assert.equal(planBytes(repo).toString("utf8"), PLAN);
    assert.equal(readFileSync(path.join(repo, "specs", "x-old", "04-plan.md"), "utf8"), PLAN);
  }
});

test("should refuse plan-changed, without an exception, when the feature folder became a link to a folder with the same plan", () => {
  for (const [command, read] of [[applyDone, (repo) => planDone(repo, "x", "P0.1")], [applyProgress, (repo) => planProgress(repo, "x", { write: true })]]) {
    const repo = repoWith();
    const plan = read(repo);
    renameSync(path.join(repo, "specs", "x"), path.join(repo, "specs", "x-old"));
    symlinkSync(path.join(repo, "specs", "x-old"), path.join(repo, "specs", "x"));
    assert.deepEqual(command(repo, plan), { outcome: "refused", reasons: [{ code: "plan-changed", file: PLAN_PATH }] });
    assert.equal(readFileSync(path.join(repo, "specs", "x-old", "04-plan.md"), "utf8"), PLAN);
  }
});

test("should refuse write-failed with the error code, keep the plan and leave no temporary file", () => {
  const repo = repoWith();
  const failingRename = () => {
    throw Object.assign(new Error("injected"), { code: "EXDEV" });
  };
  const result = applyDone(repo, planDone(repo, "x", "P0.1"), { writeFileSync, renameSync: failingRename, rmSync });
  assert.deepEqual(result, { outcome: "refused", reasons: [{ code: "write-failed", file: PLAN_PATH, error: "EXDEV" }] });
  assert.equal(planBytes(repo).toString("utf8"), PLAN);
  assert.deepEqual(readdirSync(path.join(repo, "specs", "x")), ["04-plan.md"]);
});

test("should refuse write-failed when the folder of the plan cannot be written", () => {
  const repo = repoWith();
  const plan = planDone(repo, "x", "P0.1");
  chmodSync(path.join(repo, "specs", "x"), 0o500);
  try {
    assert.equal(codesOf(applyDone(repo, plan))[0], "write-failed");
    assert.equal(planBytes(repo).toString("utf8"), PLAN);
  } finally {
    chmodSync(path.join(repo, "specs", "x"), 0o700);
  }
});

test("should list the progress from the status without writing the plan", () => {
  const repo = repoWith();
  const before = statSync(path.join(repo, PLAN_PATH));
  const result = planProgress(repo, "x");
  assert.deepEqual(result, {
    outcome: "listed", reasons: [], file: PLAN_PATH,
    items: [{ id: "P0.1", title: "First", done: false }, { id: "P0.2", title: "Second", done: false }],
  });
  assert.equal(statSync(path.join(repo, PLAN_PATH)).mtimeMs, before.mtimeMs);
  assert.equal(planBytes(repo).toString("utf8"), PLAN);
});

test("should write only the block with write, and find it current afterwards", () => {
  const repo = repoWith();
  const plan = planProgress(repo, "x", { write: true });
  assert.equal(plan.current, false);
  assert.equal(applyProgress(repo, plan).outcome, "written");
  assert.equal(planBytes(repo).toString("utf8"), regenerateProgress(PLAN, parse(PLAN)));
  assert.equal(planProgress(repo, "x", { write: true }).current, true);
});

test("should still answer write-failed when the cleanup of the temporary file fails too", () => {
  const repo = repoWith();
  const failing = (code) => () => {
    throw Object.assign(new Error("injected"), { code });
  };
  const result = applyDone(repo, planDone(repo, "x", "P0.1"), { writeFileSync, renameSync: failing("EROFS"), rmSync: failing("EROFS") });
  assert.deepEqual(result.reasons, [{ code: "write-failed", file: PLAN_PATH, error: "EROFS" }]);
  assert.equal(planBytes(repo).toString("utf8"), PLAN);
});

test("should refuse execution-unreadable when the log is a link or cannot be read, without following the link", () => {
  const linked = repoWith((root) => {
    writeFileSync(path.join(root, "outside-log.md"), MARKED_LOG);
    symlinkSync(path.join(root, "outside-log.md"), path.join(root, LOG_PATH));
  });
  assert.deepEqual(planDone(linked, "x", "P0.1").reasons, [{ code: "execution-unreadable", file: LOG_PATH, state: "unexpected-type" }]);
  const locked = repoWith((root) => {
    writeFileSync(path.join(root, LOG_PATH), MARKED_LOG);
    chmodSync(path.join(root, LOG_PATH), 0o000);
  });
  try {
    assert.deepEqual(planDone(locked, "x", "P0.1").reasons, [{ code: "execution-unreadable", file: LOG_PATH, state: "no-permission" }]);
  } finally {
    chmodSync(path.join(locked, LOG_PATH), 0o600);
  }
  assert.equal(planBytes(locked).toString("utf8"), PLAN);
});

test("should answer write-failed, keep the plan and leave no temporary file when closing the temporary file fails", () => {
  const repo = repoWith();
  const failingClose = (descriptor) => {
    closeSync(descriptor);
    throw Object.assign(new Error("injected"), { code: "EIO" });
  };
  const result = applyDone(repo, planDone(repo, "x", "P0.1"), { writeFileSync, closeSync: failingClose, renameSync, rmSync });
  assert.deepEqual(result.reasons, [{ code: "write-failed", file: PLAN_PATH, error: "EIO" }]);
  assert.equal(planBytes(repo).toString("utf8"), PLAN);
  assert.deepEqual(readdirSync(path.join(repo, "specs", "x")), ["04-plan.md"]);
});

const NOT_UTF8 = Buffer.concat([Buffer.from(PLAN), Buffer.from("caf"), Buffer.from([0xe9, 0x0a])]);
const repoWithNotUtf8 = () => repoWith((root) => writeFileSync(path.join(root, PLAN_PATH), NOT_UTF8));

test("should refuse plan-not-utf8 in spec done and keep every byte of the plan", () => {
  const repo = repoWithNotUtf8();
  assert.deepEqual(planDone(repo, "x", "P0.1"), { outcome: "refused", task: "P0.1", reasons: [{ code: "plan-not-utf8", file: PLAN_PATH }] });
  assert.deepEqual(planBytes(repo), NOT_UTF8);
});

test("should refuse plan-not-utf8 in spec progress with write and keep every byte of the plan", () => {
  const repo = repoWithNotUtf8();
  assert.deepEqual(planProgress(repo, "x", { write: true }), { outcome: "refused", reasons: [{ code: "plan-not-utf8", file: PLAN_PATH }] });
  assert.deepEqual(planBytes(repo), NOT_UTF8);
});

test("should refuse plan-not-utf8 alone in spec progress with write, before the unclosed block", () => {
  const repo = repoWith((root) => writeFileSync(path.join(root, PLAN_PATH), Buffer.concat([Buffer.from("<!-- >>> mgr-progress >>> -->\n"), NOT_UTF8])));
  assert.deepEqual(planProgress(repo, "x", { write: true }).reasons, [{ code: "plan-not-utf8", file: PLAN_PATH }]);
});

test("should list a plan that is not UTF-8 without writing it", () => {
  const repo = repoWithNotUtf8();
  assert.equal(planProgress(repo, "x").outcome, "listed");
  assert.deepEqual(planBytes(repo), NOT_UTF8);
});

test("should refuse no-permission when a query of the reread is denied, and plan-changed when it finds a change, keeping the plan", () => {
  const repo = repoWith();
  const plan = planDone(repo, "x", "P0.1");
  const clean = failingAt(0, "EACCES");
  assert.equal(applyDone(repo, { ...plan, text: plan.original.toString("utf8") }, { reads: clean.disk }).outcome, "written");
  for (let failAt = 1; failAt <= clean.names.length; failAt += 1) {
    for (const [code, expected] of [["EACCES", "no-permission"], ["EPERM", "no-permission"], ["ENOENT", "plan-changed"], ["ELOOP", "plan-changed"]]) {
      const result = applyDone(repo, plan, { reads: failingAt(failAt, code).disk });
      assert.deepEqual(result, { outcome: "refused", reasons: [{ code: expected, file: PLAN_PATH }] }, `${code} at query ${failAt}`);
      assert.equal(planBytes(repo).toString("utf8"), PLAN);
    }
  }
});

const DUPLICATED = PLAN.replace("### P0.2 — Second", "### P0.1 — Again\n\n### P0.2 — Second");

test("should refuse task-duplicated in spec done and spec progress with write, keeping every byte of the plan", () => {
  const repo = repoWith((root) => writeFileSync(path.join(root, PLAN_PATH), DUPLICATED));
  const reasons = [{ code: "task-duplicated", file: PLAN_PATH, ids: ["P0.1"] }];
  assert.deepEqual(planDone(repo, "x", "P0.2"), { outcome: "refused", task: "P0.2", reasons });
  assert.deepEqual(planProgress(repo, "x", { write: true }), { outcome: "refused", reasons });
  assert.equal(planBytes(repo).toString("utf8"), DUPLICATED);
});

test("should refuse plan-not-utf8 alone when the plan also repeats a task", () => {
  const repo = repoWith((root) => writeFileSync(path.join(root, PLAN_PATH), Buffer.concat([Buffer.from(DUPLICATED), Buffer.from([0xe9, 0x0a])])));
  assert.deepEqual(planDone(repo, "x", "P0.2").reasons.map((reason) => reason.code), ["plan-not-utf8"]);
});

test("should list a plan that repeats a task without writing it", () => {
  const repo = repoWith((root) => writeFileSync(path.join(root, PLAN_PATH), DUPLICATED));
  assert.equal(planProgress(repo, "x").outcome, "listed");
});

test("should refuse progress-block-malformed in spec progress with write and keep every byte of the plan", () => {
  const text = PLAN.replace("# Plan\n", "# Plan\n<!-- <<< mgr-progress <<< -->\r\r\n");
  const repo = repoWith((root) => writeFileSync(path.join(root, PLAN_PATH), text));
  assert.deepEqual(planProgress(repo, "x", { write: true }).reasons, [{ code: "progress-block-malformed", file: PLAN_PATH }]);
  assert.equal(planBytes(repo).toString("utf8"), text);
});

const INNER_ANCESTOR_QUERIES = [3, 4];

test("should refuse no-permission when a query of the first read is denied, and a refusal of the plan state when it changed, never an exception", () => {
  const repo = repoWith();
  const clean = failingAt(0, "EACCES");
  assert.equal(planDone(repo, "x", "P0.1", { reads: clean.disk }).outcome, "marked");
  for (let failAt = 1; failAt <= clean.names.length; failAt += 1) {
    const where = (code) => `${code} at query ${failAt} (${clean.names[failAt - 1]})`;
    for (const code of DENIALS) {
      const { reasons } = planDone(repo, "x", "P0.1", { reads: failingAt(failAt, code).disk });
      assert.deepEqual(reasons.map((reason) => reason.code), ["no-permission"], where(code));
    }
    const expected = INNER_ANCESTOR_QUERIES.includes(failAt) ? "no-plan" : "not-a-regular-file";
    for (const code of CHANGES) {
      const { reasons } = planDone(repo, "x", "P0.1", { reads: failingAt(failAt, code).disk });
      assert.deepEqual(reasons.map((reason) => reason.code), [expected], where(code));
    }
  }
});

test("should refuse plan-changed, not no-permission, when the feature folder is swapped for one that cannot be read before the write", () => {
  const repo = repoWith();
  const plan = planDone(repo, "x", "P0.1");
  renameSync(path.join(repo, "specs", "x"), path.join(repo, "specs", "x-old"));
  mkdirSync(path.join(repo, "specs", "x"));
  writeFileSync(path.join(repo, PLAN_PATH), PLAN);
  chmodSync(path.join(repo, "specs", "x"), 0o000);
  try {
    assert.deepEqual(applyDone(repo, plan).reasons, [{ code: "plan-changed", file: PLAN_PATH }]);
  } finally {
    chmodSync(path.join(repo, "specs", "x"), 0o700);
  }
});

test("should refuse no-permission when the feature folder lost its permission before the write", () => {
  const repo = repoWith();
  const plan = planDone(repo, "x", "P0.1");
  chmodSync(path.join(repo, "specs", "x"), 0o000);
  try {
    assert.deepEqual(applyDone(repo, plan).reasons, [{ code: "no-permission", file: PLAN_PATH }]);
  } finally {
    chmodSync(path.join(repo, "specs", "x"), 0o700);
  }
});

test("should refuse not-a-regular-file when the feature folder is swapped for a link while the plan is read", () => {
  const repo = repoWith();
  const feature = path.join(repo, "specs", "x");
  const { disk } = failingAt(0, "EACCES", (_query, count) => {
    if (count !== INNER_ANCESTOR_QUERIES[0]) return;
    renameSync(feature, `${feature}-old`);
    symlinkSync(`${feature}-old`, feature);
  });
  assert.deepEqual(planDone(repo, "x", "P0.1", { reads: disk }).reasons, [{ code: "not-a-regular-file", file: PLAN_PATH }]);
});

test("should name every repeated task ID, sorted, in the task-duplicated refusal", () => {
  const twice = PLAN.replace("### P0.2 — Second", "### P0.2 — Twice\n\n### P0.2 — Second\n\n### P0.1 — Again");
  const repo = repoWith((root) => writeFileSync(path.join(root, PLAN_PATH), twice));
  assert.deepEqual(planDone(repo, "x", "P0.1").reasons, [{ code: "task-duplicated", file: PLAN_PATH, ids: ["P0.1", "P0.2"] }]);
});
