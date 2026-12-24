import { test } from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { chmodSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { specReviewed } from "../../src/commands/spec.js";
import { getMessages } from "../../src/core/messages.js";
import { INTERNAL_REVIEW_FILE, parseInternalReview } from "../../src/sdd/internal-review.js";
import { createReviewIo } from "../../bin/review-io.js";
import { envSemCodex } from "../helpers/codex-falso.js";
import { COMMAND_PLAN as PLAN, COMMAND_PROOF as PROOF, UNREACHABLE_SLUGS, gitIn, PACKAGE_CLI, assertSameOnBothClis, installedProject, isolatedGitEnv, recordingIo, runCli, throughBothClis, writeCommandPlans } from "../helpers/review-proof-git.js";

const GIT_ENV = isolatedGitEnv(envSemCodex());
import { tempDir } from "../../scripts/lib/tmp.mjs";

const messages = getMessages("en");
const REVIEW_IO = createReviewIo({ env: GIT_ENV });
const PREVIOUS = { schemaVersion: 1, slug: "x", entries: [{ task: "P1.1", reviewer: "mgr-review", at: "2026-12-01T00:00:00.000Z", files: [{ path: "src/z.js", state: "deleted" }] }] };
const PREVIOUS_TEXT = `${JSON.stringify(PREVIOUS, null, 2)}\n`;

const repoWith = (prepare = () => {}) => {
  const repo = tempDir("spec-reviewed-");
  writeCommandPlans(repo);
  writeFileSync(path.join(repo, PROOF), PREVIOUS_TEXT);
  mkdirSync(path.join(repo, "src"));
  for (const name of ["kept.js", "edited.js", "staged.js", "gone.js", "old.js"]) writeFileSync(path.join(repo, "src", name), `${name}\n`);
  gitIn(repo, "init", "-q");
  gitIn(repo, "add", "src");
  gitIn(repo, "commit", "-qm", "base");
  prepare(repo);
  return repo;
};

const changedTree = (repo) => {
  writeFileSync(path.join(repo, "src", "edited.js"), "edited\n");
  writeFileSync(path.join(repo, "src", "staged.js"), "staged\n");
  gitIn(repo, "add", "src/staged.js");
  writeFileSync(path.join(repo, "src", "new.js"), "new\n");
  rmSync(path.join(repo, "src", "gone.js"));
  gitIn(repo, "mv", "src/old.js", "src/moved.js");
  writeFileSync(path.join(repo, "specs", "x", "05-execution.md"), "log\n");
};

const run = (repo, positional, flags = {}, reviewIo = REVIEW_IO) => {
  const { out, err, io } = recordingIo();
  const code = specReviewed({ root: repo, flags, positional, io, M: messages, reviewIo });
  return { code, out, err };
};

const proofState = (repo) => {
  const proof = path.join(repo, PROOF);
  const stat = lstatSync(proof, { throwIfNoEntry: false });
  if (!stat) return "absent";
  return stat.isFile() && (stat.mode & 0o400) !== 0 ? readFileSync(proof) : `${stat.mode}:${stat.ino}`;
};

test("should record the modified, staged, untracked, removed and renamed paths outside specs, keep the previous entries, and be unchanged when run again", () => {
  const repo = repoWith(changedTree);
  const result = run(repo, ["x", "P1.1"]);
  assert.equal(result.code, 0, result.err.join("\n"));
  assert.deepEqual(result.out.slice(-2), [messages.specReviewedRecording("P1.1", PROOF), messages.specReviewedRecorded("P1.1", PROOF)]);
  const proof = parseInternalReview(readFileSync(path.join(repo, PROOF)), "x");
  assert.equal(proof.state, "valid");
  assert.deepEqual(proof.review.entries[0], PREVIOUS.entries[0]);
  const files = proof.review.entries[1].files;
  assert.deepEqual(files.map((file) => [file.path, file.state]), [
    ["src/edited.js", "present"], ["src/gone.js", "deleted"], ["src/moved.js", "present"], ["src/new.js", "present"], ["src/old.js", "deleted"], ["src/staged.js", "present"],
  ]);
  for (const file of files.filter((item) => item.state === "present")) {
    assert.equal(file.oid, execFileSync("git", ["hash-object", file.path], { cwd: repo, env: GIT_ENV, encoding: "utf8" }).trim());
    assert.match(file.sha256, /^[0-9a-f]{64}$/);
  }
  const before = [readFileSync(path.join(repo, PROOF)), statSync(path.join(repo, PROOF)).mtimeMs];
  const again = run(repo, ["x", "P1.1"]);
  assert.equal(again.code, 0);
  assert.equal(again.out.at(-1), messages.specReviewedUnchanged("P1.1"));
  assert.deepEqual([readFileSync(path.join(repo, PROOF)), statSync(path.join(repo, PROOF)).mtimeMs], before);
});

test("should record a degraded entry with its reason", () => {
  const repo = repoWith(changedTree);
  assert.equal(run(repo, ["x", "P1.1"], { degraded: "  engine without isolation " }).code, 0);
  const last = JSON.parse(readFileSync(path.join(repo, PROOF), "utf8")).entries.at(-1);
  assert.deepEqual([last.reviewer, last.reason], ["degraded", "engine without isolation"]);
});

test("should print only JSON on the standard output with --json, the git and LOG-1 lines going to the error output", () => {
  const repo = repoWith(changedTree);
  const result = run(repo, ["x", "P1.1"], { json: true });
  assert.equal(result.code, 0);
  const answer = JSON.parse(result.out.join("\n"));
  assert.deepEqual([answer.schemaVersion, answer.outcome, answer.task, answer.reviewer, answer.reasons], [1, "recorded", "P1.1", "mgr-review", []]);
  assert.ok(answer.files.every((file) => Object.keys(file).join() === "path,state"));
  assert.ok(result.err.includes(messages.specReviewedRecording("P1.1", PROOF)));
});

test("should print only the unchanged JSON on the standard output with --json, leaving the proof as it was", () => {
  const repo = repoWith(changedTree);
  assert.equal(run(repo, ["x", "P1.1"]).code, 0);
  const before = proofState(repo);
  const result = run(repo, ["x", "P1.1"], { json: true });
  assert.equal(result.code, 0);
  const answer = JSON.parse(result.out.join("\n"));
  assert.deepEqual([answer.schemaVersion, answer.outcome, answer.task, answer.reviewer, answer.reasons], [1, "unchanged", "P1.1", "mgr-review", []]);
  assert.ok(answer.files.length > 0 && answer.files.every((file) => Object.keys(file).join() === "path,state"));
  assert.deepEqual(proofState(repo), before);
});

test("should print the refusal as JSON on the standard output with --json", () => {
  const result = run(repoWith(), ["x", "P1.1"], { json: true });
  assert.equal(result.code, 1);
  assert.deepEqual(JSON.parse(result.out.join("\n")), { schemaVersion: 1, outcome: "refused", task: "P1.1", reasons: [{ code: "nothing-changed" }] });
});

const refusalHeader = (task) => messages.errorPrefix(messages.specReviewedRefused("x", task));

const fakeGit = (change) => ({ ...REVIEW_IO, git: { ...REVIEW_IO.git, ...change } });

const REFUSALS = [
  ["no-plan", (repo) => rmSync(path.join(repo, "specs", "x"), { recursive: true }), ["x", "P1.1"], {}, messages.specReviewedNoPlan({ slug: "x" })],
  ["not-a-regular-file", (repo) => {
    rmSync(path.join(repo, "specs", "x", "04-plan.md"));
    mkdirSync(path.join(repo, "specs", "x", "04-plan.md"));
  }, ["x", "P1.1"], {}, messages.specReviewedNotARegularFile({ file: "specs/x/04-plan.md" })],
  ["unknown-task", () => {}, ["x", "P9.9"], {}, messages.specReviewedUnknownTask({ task: "P9.9" })],
  ["degraded-needs-reason", () => {}, ["x", "P1.1"], { degraded: " " }, messages.specReviewedDegradedNeedsReason({})],
  ["internal-review-invalid", (repo) => writeFileSync(path.join(repo, PROOF), "{"), ["x", "P1.1"], {}, messages.specReviewedInternalReviewInvalid({ file: PROOF, detail: "json" })],
  ["not-a-git-repo", (repo) => rmSync(path.join(repo, ".git"), { recursive: true }), ["x", "P1.1"], {}, messages.specReviewedNotAGitRepo({})],
  ["nothing-changed", () => {}, ["x", "P1.1"], {}, messages.specReviewedNothingChanged({})],
  ["path-not-utf8", (repo) => writeFileSync(Buffer.concat([Buffer.from(path.join(repo, "src", "n")), Buffer.from([0xff])]), "x"), ["x", "P1.1"], {},
    messages.specReviewedPathNotUtf8({ paths: ['"src/n\\377"'] })],
  ["unreadable-path", (repo) => symlinkSync("kept.js", path.join(repo, "src", "link.js")), ["x", "P1.1"], {},
    messages.specReviewedUnreadablePath({ paths: [{ path: "src/link.js", state: "unexpected-type" }] })],
];

for (const [code, prepare, positional, flags, line] of REFUSALS) {
  test(`should refuse ${code} with exit 1 and its message, leaving the proof as it was`, () => {
    const repo = repoWith(prepare);
    const before = proofState(repo);
    const result = run(repo, positional, flags);
    assert.equal(result.code, 1);
    assert.deepEqual(result.err, [refusalHeader(positional[1]), line]);
    assert.deepEqual(proofState(repo), before);
  });
}

test("should refuse not-repo-root when the root of the MGR is a subfolder of the git work tree", () => {
  const outer = tempDir("spec-reviewed-outer-");
  gitIn(outer, "init", "-q");
  const repo = path.join(outer, "inner");
  mkdirSync(path.join(repo, "specs", "x"), { recursive: true });
  writeFileSync(path.join(repo, "specs", "x", "04-plan.md"), PLAN);
  const result = run(repo, ["x", "P1.1"]);
  assert.equal(result.code, 1);
  assert.ok(result.err.includes(messages.specReviewedNotRepoRoot({})));
  assert.equal(proofState(repo), "absent");
});

test("should refuse path-unsafe and show the path through JSON.stringify", () => {
  const repo = repoWith();
  const before = proofState(repo);
  const reviewIo = fakeGit({ changed: () => ({ ok: true, entries: [{ xy: "??", path: Buffer.from("src/../../etc") }] }) });
  const result = run(repo, ["x", "P1.1"], {}, reviewIo);
  assert.equal(result.code, 1);
  assert.ok(result.err.includes(messages.specReviewedPathUnsafe({ paths: ['"src/../../etc"'] })));
  assert.deepEqual(proofState(repo), before);
});

test("should refuse changed-while-recording when a file changes between its read and its reread, showing a control character by JSON.stringify", () => {
  const name = "src/tab\there.js";
  const repo = repoWith((root) => writeFileSync(path.join(root, name), "first\n"));
  const before = proofState(repo);
  const reviewIo = fakeGit({ blobOids: (cwd, paths) => {
    writeFileSync(path.join(repo, name), "second\n");
    return REVIEW_IO.git.blobOids(cwd, paths);
  } });
  const result = run(repo, ["x", "P1.1"], {}, reviewIo);
  assert.equal(result.code, 1);
  assert.ok(result.err.includes(messages.specReviewedChangedWhileRecording({ paths: [JSON.stringify(name)] })), result.err.join("\n"));
  assert.deepEqual(proofState(repo), before);
});

test("should refuse internal-review-changed when the proof changes during the run, keeping what was written", () => {
  const repo = repoWith(changedTree);
  const reviewIo = fakeGit({ blobOids: (cwd, paths) => {
    writeFileSync(path.join(repo, PROOF), "intruder\n");
    return REVIEW_IO.git.blobOids(cwd, paths);
  } });
  const result = run(repo, ["x", "P1.1"], {}, reviewIo);
  assert.equal(result.code, 1);
  assert.ok(result.err.includes(messages.specReviewedInternalReviewChanged({ file: PROOF })));
  assert.equal(readFileSync(path.join(repo, PROOF), "utf8"), "intruder\n");
});

test("should refuse the write and leave no temporary file when the feature folder cannot be written", { skip: process.getuid?.() === 0 }, () => {
  const repo = repoWith(changedTree);
  const folder = path.join(repo, "specs", "x");
  chmodSync(folder, 0o555);
  try {
    const result = run(repo, ["x", "P1.1"]);
    assert.equal(result.code, 1);
    assert.match(result.err.at(-1), /could not write specs\/x\/internal-review\.json \(EACCES\)/);
    assert.deepEqual(readdirSync(folder).sort(), ["04-plan.md", "05-execution.md", INTERNAL_REVIEW_FILE]);
    assert.equal(readFileSync(path.join(repo, PROOF), "utf8"), PREVIOUS_TEXT);
  } finally {
    chmodSync(folder, 0o755);
  }
});

test("should refuse no-permission, never an exception, when specs/ cannot be read", { skip: process.getuid?.() === 0 }, () => {
  const repo = repoWith(changedTree);
  const before = proofState(repo);
  chmodSync(path.join(repo, "specs"), 0o000);
  try {
    const result = run(repo, ["x", "P1.1"]);
    assert.equal(result.code, 1);
    assert.ok(result.err.includes(messages.specReviewedNoPermission({ file: "specs" })), result.err.join("\n"));
  } finally {
    chmodSync(path.join(repo, "specs"), 0o755);
  }
  assert.deepEqual(proofState(repo), before);
});

const C4 = [
  ["the empty slug", ["", "P1.1"], {}, messages.errorPrefix(messages.specReviewedNeedsArgs)],
  ["the slug ..", ["..", "P1.1"], {}, messages.specReviewedNoPlan({ slug: ".." })],
  ["the slug a/b, whose plan has the task", ["a/b", "P1.1"], {}, messages.specReviewedNoPlan({ slug: "a/b" })],
  ["the slug archive", ["archive", "P1.1"], {}, messages.specReviewedNoPlan({ slug: "archive" })],
  ["an archived slug", ["y", "P1.1"], {}, messages.specReviewedNoPlan({ slug: "y" })],
  ["the slug -x", ["-x", "P1.1"], {}, messages.specReviewedNoPlan({ slug: "-x" })],
  ["the task P9.9", ["x", "P9.9"], {}, messages.specReviewedUnknownTask({ task: "P9.9" })],
  ["the task p1.1", ["x", "p1.1"], {}, messages.specReviewedUnknownTask({ task: "p1.1" })],
  ["the task with a trailing space", ["x", "P1.1 "], {}, messages.specReviewedUnknownTask({ task: "P1.1 " })],
  ["the task ../P1.1", ["x", "../P1.1"], {}, messages.specReviewedUnknownTask({ task: "../P1.1" })],
  ["an empty --degraded", ["x", "P1.1"], { degraded: "" }, messages.specReviewedDegradedNeedsReason({})],
  ["a --degraded of spaces", ["x", "P1.1"], { degraded: "   " }, messages.specReviewedDegradedNeedsReason({})],
];

for (const [description, positional, flags, line] of C4) {
  test(`should refuse ${description} with exit 1 and its message, leaving every proof as it was`, () => {
    const repo = repoWith(changedTree);
    const before = proofState(repo);
    const result = run(repo, positional, flags);
    assert.equal(result.code, 1);
    assert.ok(result.err.includes(line), result.err.join("\n"));
    assert.deepEqual(proofState(repo), before);
    for (const slug of UNREACHABLE_SLUGS) assert.equal(lstatSync(path.join(repo, "specs", slug, INTERNAL_REVIEW_FILE), { throwIfNoEntry: false }), undefined);
  });
}

test("should give only the usage when the slug is empty or the task is missing", () => {
  for (const positional of [["", "P1.1"], ["x"]]) {
    const result = run(repoWith(), positional);
    assert.deepEqual([result.code, result.err], [1, [messages.errorPrefix(messages.specReviewedNeedsArgs)]]);
  }
});

const CONTROL_BOUNDARIES = [
  ["0x1f", "\u001f", true],
  ["0x20", " ", false],
  ["0x7e", "~", false],
  ["0x7f", "\u007f", true],
];

for (const [label, character, quoted] of CONTROL_BOUNDARIES) {
  test(`should ${quoted ? "" : "not "}show a path with the character ${label} by JSON.stringify`, () => {
    const name = `src/c${character}.js`;
    const repo = repoWith((root) => writeFileSync(path.join(root, name), "first\n"));
    const reviewIo = fakeGit({ blobOids: (cwd, paths) => {
      writeFileSync(path.join(repo, name), "second\n");
      return REVIEW_IO.git.blobOids(cwd, paths);
    } });
    const result = run(repo, ["x", "P1.1"], {}, reviewIo);
    assert.equal(result.code, 1);
    const shown = quoted ? JSON.stringify(name) : name;
    assert.ok(result.err.includes(messages.specReviewedChangedWhileRecording({ paths: [shown] })), result.err.join("\n"));
  });
}

const packageCli = (repo, flagArgv) => runCli(repo, PACKAGE_CLI, ["spec", "reviewed", "x", "P1.1", ...flagArgv]);

test("should refuse --degraded with no value through the package CLI, with the border message and the proof byte for byte", () => {
  const repo = repoWith(changedTree);
  const before = proofState(repo);
  const result = packageCli(repo, ["--degraded"]);
  assert.deepEqual([result.status, result.stdout, result.stderr.trim()], [1, "", messages.flagNeedsValue("--degraded")]);
  assert.deepEqual(proofState(repo), before);
});

test("should record reviewer degraded with the reason through the package CLI", () => {
  const repo = repoWith(changedTree);
  const result = packageCli(repo, ["--degraded", "engine without isolation"]);
  assert.equal(result.status, 0, result.stderr);
  const last = JSON.parse(readFileSync(path.join(repo, PROOF), "utf8")).entries.at(-1);
  assert.deepEqual([last.reviewer, last.reason], ["degraded", "engine without isolation"]);
});

const INSTALLED = installedProject();
const editKept = (project) => writeFileSync(path.join(project, "src", "kept.js"), "edited\n");

test("should record through the installed runtime with the same output and exit as the package CLI", () => {
  assertSameOnBothClis(throughBothClis(INSTALLED, editKept, ["spec", "reviewed", "x", "P1.1"]), 0);
});

test("should refuse an unknown task through the installed runtime with the same output and exit as the package CLI", () => {
  assertSameOnBothClis(throughBothClis(INSTALLED, editKept, ["spec", "reviewed", "x", "P9.9"]), 1);
});

test("should refuse --degraded with no value through the installed runtime with the same output and exit as the package CLI", () => {
  const result = throughBothClis(INSTALLED, editKept, ["spec", "reviewed", "x", "P1.1", "--degraded"]);
  assertSameOnBothClis(result, 1);
  assert.deepEqual([result.runtime.stdout, result.runtime.stderr.trim()], ["", messages.flagNeedsValue("--degraded")]);
});
