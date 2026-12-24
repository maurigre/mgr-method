// The git and the feature folders shared by the tests of the review proof (review-proof-by-hash): one place for
// the isolated environment, the git runner of the preparation and the fixture of the two commands, so a fix to
// any of them is made once (QUAL-6).
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { withoutRepositoryLocalVariables } from "../../bin/review-io.js";
import { INTERNAL_REVIEW_FILE } from "../../src/sdd/internal-review.js";
import { envSemCodex } from "./codex-falso.js";
import { tempDir } from "../../scripts/lib/tmp.mjs";

// No global or system config, and none of the variables that would point git at another repository: a suite run
// from inside a git hook inherits `GIT_DIR` and `GIT_INDEX_FILE`. Each test that builds a review border passes
// `envSemCodex()` itself, so `test/arquitetura/sem-codex-real.test.js` sees in that file where its env comes from.
export const isolatedGitEnv = (base) => ({ ...withoutRepositoryLocalVariables(base), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });

const PREPARATION_ENV = isolatedGitEnv(envSemCodex());

export const gitIn = (repo, ...argv) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...argv], { cwd: repo, env: PREPARATION_ENV, stdio: "pipe" });

// The fixture of the command tests: the feature `x`, whose proof is checked, and the slugs of table C4 that must
// never be reached, `a/b` (which has a plan) and an archived one, under the name the archive gives it.
export const COMMAND_PLAN = "<!-- mgr-plan-format: 1 -->\n# Plan\n\n### P1.1 — Task\n- **depends_on:** []\n";
export const COMMAND_PROOF = `specs/x/${INTERNAL_REVIEW_FILE}`;
export const UNREACHABLE_SLUGS = Object.freeze(["a/b", "archive/2026-12-01-y"]);

export function writeCommandPlans(repo) {
  for (const slug of ["x", ...UNREACHABLE_SLUGS]) {
    mkdirSync(path.join(repo, "specs", slug), { recursive: true });
    writeFileSync(path.join(repo, "specs", slug, "04-plan.md"), COMMAND_PLAN);
  }
}

// A terminal that keeps each line of each output.
export function recordingIo() {
  const out = [];
  const err = [];
  return { out, err, io: { out: (line) => out.push(line), err: (line) => err.push(line), style: { dim: (text) => text } } };
}

// CA-4 and CA-9: the same command through the package CLI and through the installed runtime. The project is
// installed once and committed, so the installed files are not changes; each run gets its own copy, prepared the
// same way, so the first command cannot change what the second one sees.
export const PACKAGE_CLI = path.join(import.meta.dirname, "..", "..", "bin", "mgr.js");
const INSTALLED_RUNTIME = path.join(".mgr-core", "runtime", "bin", "mgr-runtime.js");
const CLI_ENV = { ...PREPARATION_ENV, NO_COLOR: "1", CI: "true" };

export function installedProject() {
  const repo = tempDir("review-proof-installed-");
  gitIn(repo, "init", "-q");
  const install = spawnSync(process.execPath, [PACKAGE_CLI, "install", "--engine", "claude-code", "--language", "javascript", "--arch", "layered", "-y"], {
    cwd: repo, env: CLI_ENV, encoding: "utf8", timeout: 120000,
  });
  if (install.status !== 0) throw new Error(`install failed: ${install.stderr}`);
  writeCommandPlans(repo);
  mkdirSync(path.join(repo, "src"));
  writeFileSync(path.join(repo, "src", "kept.js"), "kept\n");
  gitIn(repo, "add", "-A");
  gitIn(repo, "commit", "-qm", "installed");
  return repo;
}

// The one runner of a real CLI in the tests of the slice: the program, its argv and `--user-language en` last.
export const runCli = (project, program, argv) => {
  const result = spawnSync(process.execPath, [program, ...argv, "--user-language", "en"], { cwd: project, env: CLI_ENV, encoding: "utf8", timeout: 60000 });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
};

export function throughBothClis(installed, prepare, argv) {
  const copyOf = () => {
    const project = tempDir("review-proof-copy-");
    cpSync(installed, project, { recursive: true });
    prepare(project);
    return project;
  };
  const packageCopy = copyOf();
  const runtimeCopy = copyOf();
  return { package: runCli(packageCopy, PACKAGE_CLI, argv), runtime: runCli(runtimeCopy, path.join(runtimeCopy, INSTALLED_RUNTIME), argv) };
}

// The messages name the command by the invocation of whoever runs it (`bin/mgr-runtime.js:80-83`): `mgr` in the
// package, the relative runtime path in the runtime. Apart from that name, both answers are equal byte for byte.
const asRuntimeSays = (text) => text.replaceAll("`mgr ", `\`node ${INSTALLED_RUNTIME.split(path.sep).join("/")} `);

export function assertSameOnBothClis(result, status) {
  assert.equal(result.package.status, status, result.package.stderr);
  assert.deepEqual(result.runtime, { ...result.package, stdout: asRuntimeSays(result.package.stdout), stderr: asRuntimeSays(result.package.stderr) });
}
