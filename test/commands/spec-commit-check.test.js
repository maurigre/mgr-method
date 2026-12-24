import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { specCommitCheck, specReviewed } from "../../src/commands/spec.js";
import { getMessages } from "../../src/core/messages.js";
import { createReviewIo } from "../../bin/review-io.js";
import { envSemCodex } from "../helpers/codex-falso.js";
import { COMMAND_PROOF as PROOF, gitIn, assertSameOnBothClis, installedProject, isolatedGitEnv, recordingIo, throughBothClis, writeCommandPlans } from "../helpers/review-proof-git.js";

const GIT_ENV = isolatedGitEnv(envSemCodex());
import { tempDir } from "../../scripts/lib/tmp.mjs";

const messages = getMessages("en");
const REVIEW_IO = createReviewIo({ env: GIT_ENV });
const LOCAL_NAMES = execFileSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8" }).trim().split("\n");
const REPOSITORY_LOCAL = Object.fromEntries(LOCAL_NAMES.map((name) => [name, "/nonexistent"]));
const REAL_GIT = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();

const repoWith = (prepare = () => {}) => {
  const repo = tempDir("spec-commit-check-");
  writeCommandPlans(repo);
  mkdirSync(path.join(repo, "src"));
  for (const name of ["kept.js", "edited.js", "gone.js"]) writeFileSync(path.join(repo, "src", name), `${name}\n`);
  gitIn(repo, "init", "-q");
  prepare(repo);
  gitIn(repo, "add", "src");
  gitIn(repo, "commit", "-qm", "base");
  return repo;
};

const check = (repo, positional = ["x"], flags = {}, reviewIo = REVIEW_IO) => {
  const { out, err, io } = recordingIo();
  const code = specCommitCheck({ root: repo, flags, positional, io, M: messages, reviewIo });
  return { code, out, err };
};

const review = (repo, reviewIo = REVIEW_IO) => {
  const { err, io } = recordingIo();
  const code = specReviewed({ root: repo, flags: {}, positional: ["x", "P1.1"], io, M: messages, reviewIo });
  assert.equal(code, 0, err.join("\n"));
};

const frozen = (repo) => [PROOF, ".git/index"].map((file) => {
  const stat = lstatSync(path.join(repo, file), { throwIfNoEntry: false });
  return stat ? readFileSync(path.join(repo, file)) : "absent";
});

const refusal = (result, line) => {
  assert.equal(result.code, 1);
  assert.deepEqual(result.err, [messages.errorPrefix(messages.specCommitCheckRefused("x")), line]);
};

const editedAndReviewed = (repo) => {
  writeFileSync(path.join(repo, "src", "edited.js"), "edited\n");
  review(repo);
};

test("should pass a staged file equal to the reviewed one, leaving the proof and the index as they were", () => {
  const repo = repoWith();
  editedAndReviewed(repo);
  gitIn(repo, "add", "src/edited.js");
  const before = frozen(repo);
  const result = check(repo);
  assert.deepEqual([result.code, result.out.at(-1), result.err], [0, messages.specCommitCheckCovered(1), []]);
  assert.deepEqual(frozen(repo), before);
});

test("should refuse changed-after-review for a file edited and staged again after the review", () => {
  const repo = repoWith();
  editedAndReviewed(repo);
  writeFileSync(path.join(repo, "src", "edited.js"), "edited again\n");
  gitIn(repo, "add", "src/edited.js");
  const before = frozen(repo);
  refusal(check(repo), messages.specCommitCheckChangedAfterReview({ paths: ["src/edited.js"] }));
  assert.deepEqual(frozen(repo), before);
});

test("should refuse changed-after-review for a partial staging, whose index differs from the reviewed file", () => {
  const repo = repoWith();
  writeFileSync(path.join(repo, "src", "edited.js"), "first half\n");
  gitIn(repo, "add", "src/edited.js");
  writeFileSync(path.join(repo, "src", "edited.js"), "first half\nsecond half\n");
  review(repo);
  refusal(check(repo), messages.specCommitCheckChangedAfterReview({ paths: ["src/edited.js"] }));
});

test("should refuse uncovered for a staged file with no recorded entry", () => {
  const repo = repoWith();
  editedAndReviewed(repo);
  writeFileSync(path.join(repo, "src", "kept.js"), "never reviewed\n");
  gitIn(repo, "add", "src");
  refusal(check(repo), messages.specCommitCheckUncovered({ paths: ["src/kept.js"] }));
});

test("should pass a CRLF file under core.autocrlf=true, whose staged bytes differ from the disk", () => {
  const repo = repoWith((root) => gitIn(root, "config", "core.autocrlf", "true"));
  writeFileSync(path.join(repo, "src", "edited.js"), "line one\r\nline two\r\n");
  review(repo);
  gitIn(repo, "add", "src/edited.js");
  assert.equal(check(repo).code, 0);
});

test("should pass a removal covered by a deleted entry", () => {
  const repo = repoWith();
  gitIn(repo, "rm", "-q", "src/gone.js");
  review(repo);
  const result = check(repo);
  assert.deepEqual([result.code, result.out.at(-1)], [0, messages.specCommitCheckCovered(1)]);
});

test("should pass when only specs is staged, with no proof at all", () => {
  const repo = repoWith();
  writeFileSync(path.join(repo, "specs", "x", "05-execution.md"), "log\n");
  gitIn(repo, "add", "specs");
  const result = check(repo);
  assert.deepEqual([result.code, result.out.at(-1)], [0, messages.specCommitCheckCovered(0)]);
  assert.equal(frozen(repo)[0], "absent");
});

const spyIo = () => {
  const bin = tempDir("spec-commit-check-spy-");
  const record = path.join(bin, "calls");
  const locals = LOCAL_NAMES.join("|");
  writeFileSync(path.join(bin, "git"), [
    "#!/bin/sh",
    `printf '%s %s\\n' "$1" "$(env | grep -cE '^(${locals})=')" >> '${record}'`,
    `exec '${REAL_GIT}' "$@"`,
    "",
  ].join("\n"));
  chmodSync(path.join(bin, "git"), 0o755);
  const reviewIo = createReviewIo({ env: { ...GIT_ENV, ...REPOSITORY_LOCAL, PATH: `${bin}${path.delimiter}${GIT_ENV.PATH}` } });
  const calls = () => readFileSync(record, "utf8").trim().split("\n").map((line) => line.split(" "));
  return { reviewIo, calls };
};

const subcommands = (calls) => [...new Set(calls.map(([subcommand]) => subcommand))].sort();

test("should run only rev-parse, diff and ls-files in the commit-check, and only rev-parse, status and hash-object in the review, never with the repository-local variables", () => {
  const repo = repoWith();
  writeFileSync(path.join(repo, "src", "edited.js"), "edited\n");
  const reviewSpy = spyIo();
  review(repo, reviewSpy.reviewIo);
  gitIn(repo, "add", "src/edited.js");
  const checkSpy = spyIo();
  assert.equal(check(repo, ["x"], {}, checkSpy.reviewIo).code, 0);
  assert.deepEqual(subcommands(checkSpy.calls()), ["diff", "ls-files", "rev-parse"]);
  assert.deepEqual(subcommands(reviewSpy.calls()), ["hash-object", "rev-parse", "status"]);
  for (const [subcommand, localCount] of [...checkSpy.calls(), ...reviewSpy.calls()]) assert.equal(localCount, "0", subcommand);
});

test("should print only JSON on the standard output with --json, the git lines going to the error output", () => {
  const repo = repoWith();
  editedAndReviewed(repo);
  gitIn(repo, "add", "src/edited.js");
  const result = check(repo, ["x"], { json: true });
  assert.equal(result.code, 0);
  assert.deepEqual(JSON.parse(result.out.join("\n")), { schemaVersion: 1, outcome: "covered", checked: ["src/edited.js"], reasons: [] });
  assert.ok(result.err.length > 0);
});

test("should print the refusal as JSON on the standard output with --json, with no path checked before the staged ones are known", () => {
  const result = check(repoWith(), ["nope"], { json: true });
  assert.equal(result.code, 1);
  assert.deepEqual(JSON.parse(result.out.join("\n")), { schemaVersion: 1, outcome: "refused", checked: [], reasons: [{ code: "no-plan", slug: "nope" }] });
});

test("should give the usage when the slug is missing", () => {
  const result = check(repoWith(), []);
  assert.deepEqual([result.code, result.err], [1, [messages.errorPrefix(messages.specCommitCheckNeedsArgs)]]);
});

const C4 = [
  ["the slug ..", [".."], messages.specCommitCheckNoPlan({ slug: ".." })],
  ["the slug a/b, which has a plan", ["a/b"], messages.specCommitCheckNoPlan({ slug: "a/b" })],
  ["the slug archive", ["archive"], messages.specCommitCheckNoPlan({ slug: "archive" })],
  ["an archived slug", ["y"], messages.specCommitCheckNoPlan({ slug: "y" })],
  ["the empty slug", [""], messages.errorPrefix(messages.specCommitCheckNeedsArgs)],
  ["the slug -x", ["-x"], messages.specCommitCheckNoPlan({ slug: "-x" })],
];

for (const [description, positional, line] of C4) {
  test(`should refuse ${description} with exit 1 and its message, leaving the proof and the index as they were`, () => {
    const repo = repoWith();
    editedAndReviewed(repo);
    gitIn(repo, "add", "src/edited.js");
    const before = frozen(repo);
    const result = check(repo, positional);
    assert.equal(result.code, 1);
    assert.ok(result.err.includes(line), result.err.join("\n"));
    assert.deepEqual(frozen(repo), before);
  });
}

test("should refuse no-permission, never an exception, when specs/ cannot be read", { skip: process.getuid?.() === 0 }, () => {
  const repo = repoWith();
  chmodSync(path.join(repo, "specs"), 0o000);
  try {
    refusal(check(repo), messages.specCommitCheckNoPermission({ file: "specs" }));
  } finally {
    chmodSync(path.join(repo, "specs"), 0o755);
  }
});

test("should refuse internal-review-invalid with the field of a malformed proof", () => {
  const repo = repoWith();
  writeFileSync(path.join(repo, PROOF), "{");
  refusal(check(repo), messages.specCommitCheckInternalReviewInvalid({ file: PROOF, detail: "json" }));
});

test("should show a staged path with a control character through JSON.stringify", () => {
  const name = "src/tab\there.js";
  const repo = repoWith();
  writeFileSync(path.join(repo, name), "new\n");
  gitIn(repo, "add", name);
  refusal(check(repo), messages.specCommitCheckUncovered({ paths: [JSON.stringify(name)] }));
});

const INSTALLED = installedProject();

test("should pass a reviewed and staged file through the installed runtime with the same output and exit as the package CLI", () => {
  const reviewedAndStaged = (project) => {
    writeFileSync(path.join(project, "src", "kept.js"), "reviewed\n");
    review(project);
    gitIn(project, "add", "src/kept.js");
  };
  const result = throughBothClis(INSTALLED, reviewedAndStaged, ["spec", "commit-check", "x"]);
  assertSameOnBothClis(result, 0);
  assert.equal(result.runtime.stdout.trim().split("\n").at(-1), messages.specCommitCheckCovered(1));
});

test("should refuse an uncovered staged file through the installed runtime with the same output and exit as the package CLI", () => {
  const stageKept = (project) => {
    writeFileSync(path.join(project, "src", "kept.js"), "never reviewed\n");
    gitIn(project, "add", "src/kept.js");
  };
  assertSameOnBothClis(throughBothClis(INSTALLED, stageKept, ["spec", "commit-check", "x"]), 1);
});
