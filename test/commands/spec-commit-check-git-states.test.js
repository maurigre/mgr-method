import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { Buffer } from "node:buffer";
import path from "node:path";
import { specCommitCheck, specReviewed } from "../../src/commands/spec.js";
import { getMessages } from "../../src/core/messages.js";
import { createReviewIo } from "../../bin/review-io.js";
import { envSemCodex } from "../helpers/codex-falso.js";
import { COMMAND_PROOF, gitIn, isolatedGitEnv, recordingIo, writeCommandPlans } from "../helpers/review-proof-git.js";
import { tempDir } from "../../scripts/lib/tmp.mjs";

const GIT_ENV = isolatedGitEnv(envSemCodex());
const messages = getMessages("en");

const REVIEW_IO = createReviewIo({ env: { ...GIT_ENV, GIT_CEILING_DIRECTORIES: path.dirname(tempDir("spec-commit-check-states-ceiling-")) } });

const writeIn = (repo, relativePath, content) => {
  mkdirSync(path.dirname(path.join(repo, relativePath)), { recursive: true });
  writeFileSync(path.join(repo, relativePath), content);
};

const committedRepo = (repo = tempDir("spec-commit-check-states-")) => {
  writeCommandPlans(repo);
  for (const name of ["kept.js", "gone.js"]) writeIn(repo, `src/${name}`, `${name}\n`);
  gitIn(repo, "init", "-q");
  gitIn(repo, "add", "src");
  gitIn(repo, "commit", "-qm", "base");
  return repo;
};

const runJson = (command, root, positional) => {
  const { out, io } = recordingIo();
  const code = command({ root, flags: { json: true }, positional, io, M: messages, reviewIo: REVIEW_IO });
  return { code, answer: JSON.parse(out.at(-1)) };
};

const reviewed = (root) => {
  const { code, answer } = runJson(specReviewed, root, ["x", "P1.1"]);
  return answer.outcome === "refused" ? { code, outcome: answer.outcome, reasons: answer.reasons } : { code, outcome: answer.outcome, files: answer.files };
};

const commitCheck = (root) => {
  const { code, answer } = runJson(specCommitCheck, root, ["x"]);
  return { code, outcome: answer.outcome, checked: answer.checked, reasons: answer.reasons };
};

const recorded = (files) => ({ code: 0, outcome: "recorded", files });
const reviewRefused = (reasons) => ({ code: 1, outcome: "refused", reasons });
const covered = (checked) => ({ code: 0, outcome: "covered", checked, reasons: [] });
const checkRefused = (checked, reasons) => ({ code: 1, outcome: "refused", checked, reasons });

const commitOn = (repo, relativePath, content, message) => {
  writeIn(repo, relativePath, content);
  gitIn(repo, "commit", "-qam", message);
};

const modifyOnOurSide = (repo) => commitOn(repo, "src/kept.js", "ours\n", "ours");

const deleteOnOurSide = (repo) => {
  gitIn(repo, "rm", "-q", "src/kept.js");
  gitIn(repo, "commit", "-qm", "ours");
};

const conflicted = (ourSide = modifyOnOurSide) => {
  const repo = committedRepo();
  gitIn(repo, "checkout", "-qb", "other");
  commitOn(repo, "src/kept.js", "theirs\n", "theirs");
  gitIn(repo, "checkout", "-q", "-");
  ourSide(repo);
  assert.throws(() => gitIn(repo, "merge", "-q", "other"));
  return repo;
};

const withSubmodule = () => {
  const repo = committedRepo();
  const inner = path.join(repo, "lib");
  writeIn(repo, "lib/inner.js", "one\n");
  gitIn(inner, "init", "-q");
  gitIn(inner, "add", "inner.js");
  gitIn(inner, "commit", "-qm", "inner one");
  gitIn(repo, "add", "lib");
  gitIn(repo, "commit", "-qm", "submodule");
  commitOn(inner, "inner.js", "two\n", "inner two");
  return { repo, commit: gitIn(inner, "rev-parse", "HEAD").toString().trim() };
};

const GIT_STATES = [
  {
    state: "a folder outside any repository",
    run: () => {
      const root = tempDir("spec-commit-check-states-");
      writeCommandPlans(root);
      writeIn(root, "src/kept.js", "kept\n");
      return { reviewed: reviewed(root), commitCheck: commitCheck(root) };
    },
    expected: () => ({ reviewed: reviewRefused([{ code: "not-a-git-repo" }]), commitCheck: checkRefused([], [{ code: "not-a-git-repo" }]) }),
  },
  {
    state: "a repository whose HEAD is not born yet (PM-3)",
    run: () => {
      const repo = tempDir("spec-commit-check-states-");
      writeCommandPlans(repo);
      writeIn(repo, "src/first.js", "first\n");
      gitIn(repo, "init", "-q");
      gitIn(repo, "add", "src");
      return { reviewed: reviewed(repo), commitCheck: commitCheck(repo) };
    },
    expected: () => ({ reviewed: recorded([{ path: "src/first.js", state: "present" }]), commitCheck: covered(["src/first.js"]) }),
  },
  {
    state: "the MGR root in a subfolder of the repository",
    run: () => {
      const outer = tempDir("spec-commit-check-states-");
      const root = committedRepo(path.join(outer, "nested-root"));
      rmSync(path.join(root, ".git"), { recursive: true });
      gitIn(outer, "init", "-q");
      gitIn(outer, "add", ".");
      writeIn(root, "src/kept.js", "edited\n");
      gitIn(outer, "add", ".");
      return { reviewed: reviewed(root), commitCheck: commitCheck(root) };
    },
    expected: () => ({ reviewed: reviewRefused([{ code: "not-repo-root" }]), commitCheck: checkRefused([], [{ code: "not-repo-root" }]) }),
  },
  {
    state: "an index with a merge conflict",
    run: () => ({ commitCheck: commitCheck(conflicted()) }),
    expected: () => ({ commitCheck: checkRefused(["src/kept.js"], [{ code: "index-unmerged", paths: ["src/kept.js"] }]) }),
  },
  {
    state: "a conflict where our side deleted the file and theirs modified it",
    run: () => {
      const repo = conflicted(deleteOnOurSide);
      return { reviewed: reviewed(repo), commitCheck: commitCheck(repo) };
    },
    expected: () => ({
      reviewed: recorded([{ path: "src/kept.js", state: "present" }]),
      commitCheck: checkRefused(["src/kept.js"], [{ code: "index-unmerged", paths: ["src/kept.js"] }]),
    }),
  },
  {
    state: "a path with a line break",
    run: () => {
      const repo = committedRepo();
      writeIn(repo, "src/two\nlines.js", "two lines\n");
      const before = reviewed(repo);
      gitIn(repo, "add", "src");
      return { reviewed: before, commitCheck: commitCheck(repo) };
    },
    expected: () => ({
      reviewed: recorded([{ path: "src/two\nlines.js", state: "present" }]),
      commitCheck: covered(["src/two\nlines.js"]),
    }),
  },
  {
    state: "a path whose bytes are not UTF-8",
    run: () => {
      const repo = committedRepo();
      writeFileSync(Buffer.concat([Buffer.from(path.join(repo, "src", "bad-")), Buffer.from([0xff]), Buffer.from(".js")]), "bad\n");
      const before = reviewed(repo);
      gitIn(repo, "add", "src");
      return { reviewed: before, commitCheck: commitCheck(repo) };
    },
    expected: () => ({
      reviewed: reviewRefused([{ code: "path-not-utf8", paths: ["\"src/bad-\\377.js\""] }]),
      commitCheck: checkRefused([], [{ code: "path-not-utf8", paths: ["\"src/bad-\\377.js\""] }]),
    }),
  },
  {
    state: "a modified submodule",
    run: () => {
      const { repo, commit } = withSubmodule();
      const before = reviewed(repo);
      gitIn(repo, "add", "lib");
      const recordedCommit = JSON.parse(readFileSync(path.join(repo, COMMAND_PROOF), "utf8")).entries[0].files[0].commit;
      return { reviewed: before, commitCheck: commitCheck(repo), recordedCommit, innerHead: commit };
    },
    expected: ({ innerHead }) => ({
      reviewed: recorded([{ path: "lib", state: "submodule" }]),
      commitCheck: covered(["lib"]),
      recordedCommit: innerHead,
      innerHead,
    }),
  },
  {
    state: "an untracked nested repository",
    run: () => {
      const repo = committedRepo();
      writeIn(repo, "vendor/inner.js", "inner\n");
      gitIn(path.join(repo, "vendor"), "init", "-q");
      return { reviewed: reviewed(repo) };
    },
    expected: () => ({ reviewed: reviewRefused([{ code: "unreadable-path", paths: [{ path: "vendor/", state: "unexpected-type" }] }]) }),
  },
  {
    state: "a staged rename whose old path the proof does not list",
    run: () => {
      const repo = committedRepo();
      writeIn(repo, "src/moved.js", "gone.js\n");
      const before = reviewed(repo);
      gitIn(repo, "rm", "-q", "src/gone.js");
      gitIn(repo, "add", "src/moved.js");
      return { reviewed: before, commitCheck: commitCheck(repo) };
    },
    expected: () => ({
      reviewed: recorded([{ path: "src/moved.js", state: "present" }]),
      commitCheck: checkRefused(["src/gone.js", "src/moved.js"], [{ code: "uncovered", paths: ["src/gone.js"] }]),
    }),
  },
  {
    state: "a staged removal",
    run: () => {
      const repo = committedRepo();
      gitIn(repo, "rm", "-q", "src/gone.js");
      return { reviewed: reviewed(repo), commitCheck: commitCheck(repo) };
    },
    expected: () => ({ reviewed: recorded([{ path: "src/gone.js", state: "deleted" }]), commitCheck: covered(["src/gone.js"]) }),
  },
  {
    state: "a removal from the index only, the file kept on disk",
    run: () => {
      const repo = committedRepo();
      gitIn(repo, "rm", "-q", "--cached", "src/gone.js");
      return { reviewed: reviewed(repo), commitCheck: commitCheck(repo) };
    },
    expected: () => ({ reviewed: recorded([{ path: "src/gone.js", state: "deleted" }]), commitCheck: covered(["src/gone.js"]) }),
  },
  {
    state: "a removal from the index only of a path whose bytes are not UTF-8",
    run: () => {
      const repo = committedRepo();
      const badName = Buffer.concat([Buffer.from("src/bad-"), Buffer.from([0xff]), Buffer.from(".js")]);
      writeFileSync(Buffer.concat([Buffer.from(`${repo}/`), badName]), "bad\n");
      gitIn(repo, "add", "src");
      gitIn(repo, "commit", "-q", "-m", "bad name");
      gitIn(repo, "rm", "-q", "--cached", "-r", "src");
      gitIn(repo, "add", "src/kept.js", "src/gone.js");
      return { reviewed: reviewed(repo), commitCheck: commitCheck(repo) };
    },
    expected: () => ({
      reviewed: reviewRefused([{ code: "path-not-utf8", paths: ["\"src/bad-\\377.js\""] }]),
      commitCheck: checkRefused([], [{ code: "path-not-utf8", paths: ["\"src/bad-\\377.js\""] }]),
    }),
  },
  {
    state: "an unstaged removal",
    run: () => {
      const repo = committedRepo();
      rmSync(path.join(repo, "src", "gone.js"));
      return { reviewed: reviewed(repo), commitCheck: commitCheck(repo) };
    },
    expected: () => ({ reviewed: recorded([{ path: "src/gone.js", state: "deleted" }]), commitCheck: covered([]) }),
  },
  {
    state: "a binary file",
    run: () => {
      const repo = committedRepo();
      writeIn(repo, "src/image.bin", Buffer.from([0x00, 0xff, 0x00, 0x89, 0x50, 0x4e, 0x47]));
      const before = reviewed(repo);
      gitIn(repo, "add", "src");
      return { reviewed: before, commitCheck: commitCheck(repo) };
    },
    expected: () => ({ reviewed: recorded([{ path: "src/image.bin", state: "present" }]), commitCheck: covered(["src/image.bin"]) }),
  },
  {
    state: "an untracked file outside specs and another inside",
    run: () => {
      const repo = committedRepo();
      writeIn(repo, "src/new.js", "new\n");
      writeIn(repo, "specs/x/notes.md", "notes\n");
      return { reviewed: reviewed(repo) };
    },
    expected: () => ({ reviewed: recorded([{ path: "src/new.js", state: "present" }]) }),
  },
  {
    state: "an ignored file",
    run: () => {
      const repo = committedRepo();
      writeIn(repo, ".gitignore", "*.log\n");
      gitIn(repo, "add", ".gitignore");
      gitIn(repo, "commit", "-qm", "ignore");
      writeIn(repo, "src/debug.log", "debug\n");
      return { reviewed: reviewed(repo), commitCheck: commitCheck(repo) };
    },
    expected: () => ({ reviewed: reviewRefused([{ code: "nothing-changed" }]), commitCheck: covered([]) }),
  },
  {
    state: "a CRLF file under core.autocrlf=true",
    run: () => {
      const repo = committedRepo();
      gitIn(repo, "config", "core.autocrlf", "true");
      writeIn(repo, "src/kept.js", "line one\r\nline two\r\n");
      const before = reviewed(repo);
      gitIn(repo, "add", "src");
      return { reviewed: before, commitCheck: commitCheck(repo) };
    },
    expected: () => ({ reviewed: recorded([{ path: "src/kept.js", state: "present" }]), commitCheck: covered(["src/kept.js"]) }),
  },
  {
    state: "a partial staging by add -p",
    run: () => {
      const repo = committedRepo();
      const lines = Array.from({ length: 12 }, (_, i) => `line ${i}`);
      writeIn(repo, "src/kept.js", `${lines.join("\n")}\n`);
      gitIn(repo, "commit", "-qam", "twelve lines");
      writeIn(repo, "src/kept.js", `${["first edit", ...lines.slice(1, -1), "last edit"].join("\n")}\n`);
      execFileSync("git", ["add", "-p", "src/kept.js"], { cwd: repo, env: GIT_ENV, input: "y\nn\n", stdio: "pipe" });
      const staged = gitIn(repo, "show", ":src/kept.js").toString();
      return { staged, reviewed: reviewed(repo), commitCheck: commitCheck(repo) };
    },
    expected: () => ({
      staged: `${["first edit", ...Array.from({ length: 11 }, (_, i) => `line ${i + 1}`)].join("\n")}\n`,
      reviewed: recorded([{ path: "src/kept.js", state: "present" }]),
      commitCheck: checkRefused(["src/kept.js"], [{ code: "changed-after-review", paths: ["src/kept.js"] }]),
    }),
  },
  {
    state: "an edit after the add",
    run: () => {
      const repo = committedRepo();
      writeIn(repo, "src/kept.js", "staged\n");
      gitIn(repo, "add", "src/kept.js");
      writeIn(repo, "src/kept.js", "edited after the add\n");
      return { reviewed: reviewed(repo), commitCheck: commitCheck(repo) };
    },
    expected: () => ({
      reviewed: recorded([{ path: "src/kept.js", state: "present" }]),
      commitCheck: checkRefused(["src/kept.js"], [{ code: "changed-after-review", paths: ["src/kept.js"] }]),
    }),
  },
];

for (const { state, run, expected } of GIT_STATES) {
  test(`should give the decided outcome, never an exception, for ${state}`, () => {
    const observed = run();
    assert.deepEqual(observed, expected(observed));
  });
}
