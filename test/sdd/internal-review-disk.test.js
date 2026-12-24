import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";
import { Buffer } from "node:buffer";
import { readEntry } from "../../src/sdd/local-copy.js";
import { CHANGES, DENIALS, failingAt } from "../helpers/disk-faults.js";
import { COMMIT_CHECK_REASONS, INTERNAL_REVIEW_FILE, REVIEWED_REASONS, applyReviewed, checkCommit, planReviewed } from "../../src/sdd/internal-review.js";
import { BYTE_ROWS, DOMAIN_ROWS, EXTRA_FIELD_ROWS, MISSING_FIELD_ROWS, SLUG, WRONG_TYPE_ROWS, validProof } from "../helpers/internal-review-rows.js";
import { createReviewIo } from "../../bin/review-io.js";
import { envSemCodex } from "../helpers/codex-falso.js";
import { gitIn, isolatedGitEnv } from "../helpers/review-proof-git.js";

const GIT_ENV = isolatedGitEnv(envSemCodex());
import { tempDir } from "../../scripts/lib/tmp.mjs";

const ENTRY = "a/b/entry.txt";

const repoWith = (prepare) => {
  const repo = tempDir("internal-review-disk-");
  mkdirSync(path.join(repo, "a", "b"), { recursive: true });
  prepare(path.join(repo, ENTRY), repo);
  return repo;
};

const identities = (repo) => ["a", "a/b"].map((ancestor) => {
  const stat = lstatSync(path.join(repo, ancestor));
  return `${stat.dev}:${stat.ino}`;
});

test("should read a regular file as file with its bytes and the identity of its ancestors", () => {
  const repo = repoWith((file) => writeFileSync(file, "bytes\n"));
  assert.deepEqual(readEntry(repo, ENTRY), { state: "file", content: Buffer.from("bytes\n"), ancestors: identities(repo) });
});

test("should read a symbolic link as link with the bytes of its target path and the identity of its ancestors", () => {
  const repo = repoWith((file) => symlinkSync("../elsewhere.txt", file));
  assert.deepEqual(readEntry(repo, ENTRY), { state: "link", content: Buffer.from("../elsewhere.txt"), ancestors: identities(repo) });
});

test("should read a file at the root of the repository as file with no ancestors", () => {
  const repo = repoWith(() => {});
  writeFileSync(path.join(repo, "entry.txt"), "root\n");
  assert.deepEqual(readEntry(repo, "entry.txt"), { state: "file", content: Buffer.from("root\n"), ancestors: [] });
});

const WITHOUT_CONTENT = [
  ["absent", () => {}, "absent"],
  ["a directory", (file) => mkdirSync(file), "unexpected-type"],
  ["a FIFO", (file) => execFileSync("mkfifo", [file]), "unexpected-type"],
  ["a file without read permission", (file) => {
    writeFileSync(file, "closed\n");
    chmodSync(file, 0o000);
  }, "no-permission"],
  ["under an ancestor that is a link", (file, repo) => {
    renameSync(path.join(repo, "a"), path.join(repo, "real"));
    symlinkSync("real", path.join(repo, "a"));
    writeFileSync(path.join(repo, "real", "b", "entry.txt"), "outside\n");
  }, "ancestor-swapped"],
];

for (const [description, prepare, state] of WITHOUT_CONTENT) {
  test(`should read the entry as ${state} with no content when it is ${description}`, () => {
    assert.deepEqual(readEntry(repoWith(prepare), ENTRY), { state });
  });
}

test("should read the entry as ancestor-swapped when an ancestor is swapped for a link while it is read", () => {
  const repo = repoWith((file) => writeFileSync(file, "bytes\n"));
  const folder = path.join(repo, "a", "b");
  const { disk } = failingAt(0, "EACCES", (query) => {
    if (query !== "open") return;
    renameSync(folder, `${folder}-old`);
    symlinkSync(`${folder}-old`, folder);
  });
  assert.deepEqual(readEntry(repo, ENTRY, disk), { state: "ancestor-swapped" });
});

const GIT = createReviewIo({ env: GIT_ENV }).git;
const NOW = new Date("2026-12-04T10:00:00.000Z");
const PROOF = `specs/${SLUG}/${INTERNAL_REVIEW_FILE}`;
const PLAN = "<!-- mgr-plan-format: 1 -->\n# Plan\n\n### P1.2 — Task\n- **depends_on:** []\n";
const PREVIOUS = { schemaVersion: 1, slug: SLUG, entries: [{ task: "P1.1", reviewer: "mgr-review", at: "2026-12-01T00:00:00.000Z", files: [{ path: "src/z.js", state: "deleted" }] }] };
const proofText = (proof) => `${JSON.stringify(proof, null, 2)}\n`;
const REVIEWED_CODES = new Set(Object.values(REVIEWED_REASONS));

const featureFolder = (prepareProof) => {
  const repo = tempDir("internal-review-reviewed-");
  mkdirSync(path.join(repo, "specs", SLUG), { recursive: true });
  writeFileSync(path.join(repo, "specs", SLUG, "04-plan.md"), PLAN);
  prepareProof(path.join(repo, PROOF));
  return repo;
};

const silentGit = new Proxy({}, { get: (target, name) => () => assert.fail(`git.${String(name)} was called`) });

const swapFeatureFolder = (repo) => {
  const folder = path.join(repo, "specs", SLUG);
  renameSync(folder, `${folder}.old`);
  mkdirSync(folder);
  writeFileSync(path.join(folder, "04-plan.md"), PLAN);
};

const gitRepoWithChanges = (prepareProof = (proof) => writeFileSync(proof, proofText(PREVIOUS))) => {
  const repo = featureFolder(prepareProof);
  mkdirSync(path.join(repo, "src"));
  writeFileSync(path.join(repo, "src", "old.js"), "old\n");
  gitIn(repo, "init", "-q");
  gitIn(repo, "add", "src/old.js");
  gitIn(repo, "commit", "-qm", "base");
  rmSync(path.join(repo, "src", "old.js"));
  writeFileSync(path.join(repo, "src", "a.js"), "new\n");
  return repo;
};

const proofSnapshot = (repo) => {
  const proof = path.join(repo, PROOF);
  const stat = lstatSync(proof, { throwIfNoEntry: false });
  if (!stat) return "absent";
  if (!stat.isFile()) return `${stat.mode & 0o170000}`;
  return (stat.mode & 0o400) === 0 ? `${stat.mode}:${stat.size}:${stat.mtimeMs}:${stat.ino}` : readFileSync(proof);
};

const record = (repo, options = {}) => {
  const plan = planReviewed(repo, SLUG, "P1.2", { git: GIT, now: NOW, ...options });
  return plan.outcome === "recorded" ? applyReviewed(repo, plan, { reads: options.reads }) : plan;
};

const oidOf = (repo, file) => execFileSync("git", ["hash-object", file], { cwd: repo, env: GIT_ENV, encoding: "utf8" }).trim();

test("should record the changed paths outside specs with their sha256 and oid, and be unchanged when run again on the same bytes", () => {
  const repo = gitRepoWithChanges();
  assert.deepEqual(record(repo), {
    outcome: "recorded", reasons: [], task: "P1.2", reviewer: "mgr-review",
    files: [{ path: "src/a.js", state: "present" }, { path: "src/old.js", state: "deleted" }], file: PROOF,
  });
  const written = JSON.parse(readFileSync(path.join(repo, PROOF), "utf8"));
  assert.deepEqual(written.entries.at(-1), {
    task: "P1.2", reviewer: "mgr-review", at: NOW.toISOString(),
    files: [
      { path: "src/a.js", state: "present", sha256: createHash("sha256").update("new\n").digest("hex"), oid: oidOf(repo, "src/a.js") },
      { path: "src/old.js", state: "deleted" },
    ],
  });
  assert.equal(written.entries.length, 2);
  const before = proofSnapshot(repo);
  assert.equal(record(repo, { now: new Date("2026-12-05T00:00:00.000Z") }).outcome, "unchanged");
  assert.deepEqual(proofSnapshot(repo), before);
});

test("should create the proof when it was absent, with the new entry as its only one", () => {
  const repo = gitRepoWithChanges(() => {});
  assert.equal(record(repo).outcome, "recorded");
  const written = JSON.parse(readFileSync(path.join(repo, PROOF), "utf8"));
  assert.deepEqual([written.schemaVersion, written.slug, written.entries.length], [1, SLUG, 1]);
});

test("should refuse a changed symbolic link as unreadable-path with unexpected-type, because hash-object follows it", () => {
  const repo = gitRepoWithChanges();
  symlinkSync("a.js", path.join(repo, "src", "link.js"));
  const before = proofSnapshot(repo);
  assert.deepEqual(record(repo).reasons, [{ code: "unreadable-path", paths: [{ path: "src/link.js", state: "unexpected-type" }] }]);
  assert.deepEqual(proofSnapshot(repo), before);
});

const lastEntry = (repo) => JSON.parse(readFileSync(path.join(repo, PROOF), "utf8")).entries.at(-1);

const PROOF_AT_START = [
  ["present", (proof) => writeFileSync(proof, proofText(PREVIOUS)), ["04-plan.md", INTERNAL_REVIEW_FILE]],
  ["absent", () => {}, ["04-plan.md"]],
];

for (const [proofState, prepareProof, folderNames] of PROOF_AT_START) {
  test(`should refuse with the closed list and keep the ${proofState} proof, or write exactly the clean entry, when any query of a run fails with any code`, () => {
    const counted = failingAt(0, "EACCES");
    const cleanRepo = gitRepoWithChanges(prepareProof);
    assert.equal(record(cleanRepo, { reads: counted.disk }).outcome, "recorded");
    const cleanEntry = lastEntry(cleanRepo);
    const repo = gitRepoWithChanges(prepareProof);
    const before = proofSnapshot(repo);
    const restore = () => (before === "absent" ? rmSync(path.join(repo, PROOF)) : writeFileSync(path.join(repo, PROOF), before));
    const outcomes = new Set();
    for (const code of [...DENIALS, ...CHANGES]) {
      for (let failAt = 1; failAt <= counted.names.length; failAt += 1) {
        const where = `${code} at ${failAt} (${counted.names[failAt - 1]})`;
        const result = record(repo, { reads: failingAt(failAt, code).disk });
        outcomes.add(result.outcome);
        if (result.outcome === "recorded") {
          assert.deepEqual(lastEntry(repo), cleanEntry, where);
          restore();
        } else {
          assert.equal(result.outcome, "refused", where);
          for (const reason of result.reasons) assert.ok(REVIEWED_CODES.has(reason.code), `${where}: ${reason.code}`);
        }
        assert.deepEqual(proofSnapshot(repo), before, where);
        assert.deepEqual(readdirSync(path.join(repo, "specs", SLUG)).sort(), folderNames, where);
      }
    }
    assert.ok(outcomes.has("refused"));
  });
}

test("should refuse internal-review-changed and write nothing when the feature folder is swapped for a link after an absent proof is read and before its ancestors are taken", () => {
  const repo = gitRepoWithChanges(() => {});
  const folder = path.join(repo, "specs", SLUG);
  const proof = path.join(repo, PROOF);
  let proofLooked = false;
  let folderLooks = 0;
  let swapped = false;
  const reads = { ...failingAt(0, "EACCES").disk, lstat: (target, ...rest) => {
    if (target === proof) proofLooked = true;
    else if (proofLooked && target === folder) folderLooks += 1;
    if (folderLooks === 2 && !swapped) {
      swapped = true;
      renameSync(folder, `${folder}.old`);
      symlinkSync(`${SLUG}.old`, folder);
    }
    return lstatSync(target, ...rest);
  } };
  const plan = planReviewed(repo, SLUG, "P1.2", { git: GIT, now: NOW, reads });
  assert.ok(swapped);
  assert.deepEqual(plan.reasons, [{ code: "internal-review-changed", file: PROOF }]);
  assert.equal(lstatSync(path.join(repo, "specs", `${SLUG}.old`, INTERNAL_REVIEW_FILE), { throwIfNoEntry: false }), undefined);
});

const GIT_FAILURES = [
  ["toplevel", "not-repo-root"],
  ["changed", "not-a-git-repo"],
  ["blobOids", "not-a-git-repo"],
];

for (const [query, code] of GIT_FAILURES) {
  test(`should refuse ${code} and leave the proof as it was when git.${query} gives no answer`, () => {
    const repo = gitRepoWithChanges();
    const before = proofSnapshot(repo);
    const git = { ...GIT, [query]: () => ({ ok: false }) };
    assert.deepEqual(record(repo, { git }).reasons, [{ code }]);
    assert.deepEqual(proofSnapshot(repo), before);
  });
}

const PROOF_STATE_TIMEOUT = 10000;

const INTERNAL_REVIEW_MODULE = new URL("../../src/sdd/internal-review.js", import.meta.url).href;
const REVIEW_IO_MODULE = new URL("../../bin/review-io.js", import.meta.url).href;
const childReasons = (call, repo) => {
  const script = [
    `const core = await import(${JSON.stringify(INTERNAL_REVIEW_MODULE)});`,
    `const { createReviewIo } = await import(${JSON.stringify(REVIEW_IO_MODULE)});`,
    "const git = createReviewIo({ env: process.env }).git;",
    `const result = ${call};`,
    "process.stdout.write(JSON.stringify(result.reasons));",
  ].join("\n");
  const output = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: repo, env: { ...GIT_ENV, MGR_REPO: repo }, encoding: "utf8", timeout: PROOF_STATE_TIMEOUT / 2, stdio: ["ignore", "pipe", "pipe"],
  });
  return JSON.parse(output);
};
const reviewedReasons = (repo, isFifo) => (isFifo
  ? childReasons(`core.planReviewed(process.env.MGR_REPO, ${JSON.stringify(SLUG)}, "P1.2", { git, now: new Date(${JSON.stringify(NOW.toISOString())}) })`, repo)
  : record(repo).reasons);
const commitCheckReasons = (repo, isFifo) => (isFifo
  ? childReasons(`core.checkCommit(process.env.MGR_REPO, ${JSON.stringify(SLUG)}, { git })`, repo)
  : checkCommit(repo, SLUG, { git: GIT }).reasons);

const PROOF_STATES = [
  ["a directory", (proof) => mkdirSync(proof), "unexpected-type", false],
  ["a symbolic link", (proof) => {
    writeFileSync(`${proof}.target`, proofText(PREVIOUS));
    symlinkSync(`${INTERNAL_REVIEW_FILE}.target`, proof);
  }, "unexpected-type", false],
  ["a FIFO", (proof) => execFileSync("mkfifo", [proof]), "unexpected-type", true],
  ["a file with no permission to read", (proof) => {
    writeFileSync(proof, proofText(PREVIOUS));
    chmodSync(proof, 0o000);
  }, "no-permission", false],
];

for (const [description, prepare, state, isFifo] of PROOF_STATES) {
  test(`should refuse internal-review-invalid with the state ${state} and leave the proof as it was when it is ${description}`, { skip: state === "no-permission" && process.getuid?.() === 0, timeout: PROOF_STATE_TIMEOUT }, () => {
    const repo = gitRepoWithChanges(prepare);
    const before = proofSnapshot(repo);
    assert.deepEqual(reviewedReasons(repo, isFifo), [{ code: "internal-review-invalid", file: PROOF, state }]);
    assert.deepEqual(proofSnapshot(repo), before);
  });
}

test("should refuse internal-review-invalid with the state ancestor-swapped when the feature folder is swapped during the read of the proof", () => {
  const repo = gitRepoWithChanges();
  let swapped = false;
  let reads = 0;
  const { disk } = failingAt(0, "EACCES", (query) => {
    if (query !== "read") return;
    reads += 1;
    if (reads !== 2) return;
    swapped = true;
    swapFeatureFolder(repo);
  });
  const plan = planReviewed(repo, SLUG, "P1.2", { git: GIT, now: NOW, reads: disk });
  assert.ok(swapped);
  assert.deepEqual(plan.reasons, [{ code: "internal-review-invalid", file: PROOF, state: "ancestor-swapped" }]);
});

const planQueries = () => {
  const counted = failingAt(0, "EACCES");
  planReviewed(gitRepoWithChanges(), SLUG, "P1.2", { git: GIT, now: NOW, reads: counted.disk });
  return counted.names;
};

test("should refuse internal-review-changed when the proof changes before the first query of the reread of the write, keeping the change", () => {
  const firstOfWrite = planQueries().length + 1;
  const repo = gitRepoWithChanges();
  const { disk } = failingAt(0, "EACCES", (name, count) => {
    if (count === firstOfWrite) writeFileSync(path.join(repo, PROOF), "changed\n");
  });
  assert.deepEqual(record(repo, { reads: disk }).reasons, [{ code: "internal-review-changed", file: PROOF }]);
  assert.equal(readFileSync(path.join(repo, PROOF), "utf8"), "changed\n");
});

test("should refuse changed-while-recording when a changed file changes before the open of its reread", () => {
  const names = planQueries();
  const lastOpen = names.lastIndexOf("open") + 1;
  const repo = gitRepoWithChanges();
  const before = proofSnapshot(repo);
  const { disk } = failingAt(0, "EACCES", (name, count) => {
    if (count === lastOpen) writeFileSync(path.join(repo, "src", "a.js"), "other\n");
  });
  assert.deepEqual(record(repo, { reads: disk }).reasons, [{ code: "changed-while-recording", paths: ["src/a.js"] }]);
  assert.deepEqual(proofSnapshot(repo), before);
});

test("should refuse write-failed with the error and leave no temporary file when the write fails", () => {
  const repo = gitRepoWithChanges();
  const before = proofSnapshot(repo);
  const plan = planReviewed(repo, SLUG, "P1.2", { git: GIT, now: NOW });
  const failing = () => {
    throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
  };
  assert.deepEqual(applyReviewed(repo, plan, { writeFileSync: failing }).reasons, [{ code: "write-failed", file: PROOF, error: "ENOSPC" }]);
  assert.deepEqual(proofSnapshot(repo), before);
  assert.deepEqual(readdirSync(path.join(repo, "specs", SLUG)).sort(), ["04-plan.md", INTERNAL_REVIEW_FILE]);
});

const proofBytes = (change) => {
  const proof = validProof();
  change(proof);
  return Buffer.from(JSON.stringify(proof));
};

const C3_ROWS = [
  ...BYTE_ROWS.map(([description, bytes, detail]) => [description, bytes, detail]),
  ...[...MISSING_FIELD_ROWS, ...EXTRA_FIELD_ROWS, ...WRONG_TYPE_ROWS].map(([description, change, detail]) => [description, proofBytes(change), detail]),
  ...DOMAIN_ROWS.map(([, description, change, detail]) => [description, proofBytes(change), detail]),
];

test("should refuse internal-review-invalid with the detail of each row of class C3, before any git call, and leave the proof byte for byte", () => {
  for (const [description, bytes, detail] of C3_ROWS) {
    const repo = featureFolder((proof) => writeFileSync(proof, bytes));
    const plan = planReviewed(repo, SLUG, "P1.2", { git: silentGit, now: NOW });
    assert.deepEqual(plan.reasons, [{ code: "internal-review-invalid", file: PROOF, detail }], description);
    assert.deepEqual(readFileSync(path.join(repo, PROOF)), bytes, description);
  }
});

const COMMIT_CHECK_CODES = new Set(Object.values(COMMIT_CHECK_REASONS));

const reviewedAndStaged = (prepareProof) => {
  const repo = gitRepoWithChanges(prepareProof);
  assert.equal(record(repo).outcome, "recorded");
  gitIn(repo, "add", "-A", "src");
  return repo;
};

test("should cover the staged paths the most recent entry recorded, and refuse what changed after it or was never recorded", () => {
  const repo = reviewedAndStaged();
  assert.deepEqual(checkCommit(repo, SLUG, { git: GIT }), { outcome: "covered", checked: ["src/a.js", "src/old.js"], reasons: [] });
  writeFileSync(path.join(repo, "src", "a.js"), "after\n");
  writeFileSync(path.join(repo, "src", "b.js"), "never\n");
  gitIn(repo, "add", "src");
  const before = proofSnapshot(repo);
  assert.deepEqual(checkCommit(repo, SLUG, { git: GIT }).reasons, [
    { code: "uncovered", paths: ["src/b.js"] },
    { code: "changed-after-review", paths: ["src/a.js"] },
  ]);
  assert.deepEqual(proofSnapshot(repo), before);
});

test("should read an absent proof as no coverage, and cover nothing staged outside specs", () => {
  const repo = gitRepoWithChanges(() => {});
  assert.deepEqual(checkCommit(repo, SLUG, { git: GIT }), { outcome: "covered", checked: [], reasons: [] });
  gitIn(repo, "add", "-A", "src");
  assert.deepEqual(checkCommit(repo, SLUG, { git: GIT }).reasons, [{ code: "uncovered", paths: ["src/a.js", "src/old.js"] }]);
  assert.equal(proofSnapshot(repo), "absent");
});

test("should refuse no-plan for a slug that is not a feature, before any git call", () => {
  assert.deepEqual(checkCommit(featureFolder(() => {}), "other", { git: silentGit }).reasons, [{ code: "no-plan", slug: "other" }]);
});

test("should refuse with the closed list and never write when any query of the commit-check fails with any code", () => {
  const counted = failingAt(0, "EACCES");
  const repo = reviewedAndStaged();
  const clean = checkCommit(repo, SLUG, { git: GIT, reads: counted.disk });
  assert.equal(clean.outcome, "covered");
  const before = proofSnapshot(repo);
  const indexBefore = readFileSync(path.join(repo, ".git", "index"));
  for (const code of [...DENIALS, ...CHANGES]) {
    for (let failAt = 1; failAt <= counted.names.length; failAt += 1) {
      const where = `${code} at ${failAt} (${counted.names[failAt - 1]})`;
      const result = checkCommit(repo, SLUG, { git: GIT, reads: failingAt(failAt, code).disk });
      assert.equal(result.outcome, "refused", where);
      for (const reason of result.reasons) assert.ok(COMMIT_CHECK_CODES.has(reason.code), `${where}: ${reason.code}`);
      assert.deepEqual(proofSnapshot(repo), before, where);
      assert.deepEqual(readFileSync(path.join(repo, ".git", "index")), indexBefore, where);
      assert.deepEqual(readdirSync(path.join(repo, "specs", SLUG)).sort(), ["04-plan.md", INTERNAL_REVIEW_FILE], where);
    }
  }
});

for (const [description, prepare, state, isFifo] of PROOF_STATES) {
  test(`should refuse the commit-check with internal-review-invalid and the state ${state}, never as an absent proof, when it is ${description}`, { skip: state === "no-permission" && process.getuid?.() === 0, timeout: PROOF_STATE_TIMEOUT }, () => {
    const repo = gitRepoWithChanges(prepare);
    gitIn(repo, "add", "-A", "src");
    const before = proofSnapshot(repo);
    assert.deepEqual(commitCheckReasons(repo, isFifo), [{ code: "internal-review-invalid", file: PROOF, state }]);
    assert.deepEqual(proofSnapshot(repo), before);
  });
}

test("should refuse the commit-check with internal-review-invalid and the state ancestor-swapped when the feature folder is swapped during the read of the proof", () => {
  const repo = reviewedAndStaged();
  let swapped = false;
  const { disk } = failingAt(0, "EACCES", (query) => {
    if (query !== "read" || swapped) return;
    swapped = true;
    swapFeatureFolder(repo);
  });
  assert.deepEqual(checkCommit(repo, SLUG, { git: GIT, reads: disk }).reasons, [{ code: "internal-review-invalid", file: PROOF, state: "ancestor-swapped" }]);
  assert.ok(swapped);
  assert.equal(proofSnapshot(repo), "absent");
  assert.ok(lstatSync(path.join(repo, "specs", `${SLUG}.old`, INTERNAL_REVIEW_FILE)).isFile());
});

test("should refuse the commit-check with internal-review-invalid and the state ancestor-swapped when specs is a link to the real folder", () => {
  const repo = reviewedAndStaged();
  renameSync(path.join(repo, "specs"), path.join(repo, "real-specs"));
  symlinkSync("real-specs", path.join(repo, "specs"));
  const before = proofSnapshot(repo);
  assert.deepEqual(checkCommit(repo, SLUG, { git: GIT }).reasons, [{ code: "internal-review-invalid", file: PROOF, state: "ancestor-swapped" }]);
  assert.deepEqual(proofSnapshot(repo), before);
});

test("should leave out of the commit-check every staged name inside specs, a name that is not UTF-8 included", () => {
  const repo = reviewedAndStaged();
  writeFileSync(path.join(repo, "specs", SLUG, "notes.md"), "notes\n");
  writeFileSync(Buffer.concat([Buffer.from(path.join(repo, "specs", SLUG, "n")), Buffer.from([0xff])]), "raw\n");
  gitIn(repo, "add", "specs");
  const before = proofSnapshot(repo);
  assert.deepEqual(checkCommit(repo, SLUG, { git: GIT }), { outcome: "covered", checked: ["src/a.js", "src/old.js"], reasons: [] });
  assert.deepEqual(proofSnapshot(repo), before);
});

const COMMIT_GIT_FAILURES = [
  ["toplevel", "not-repo-root"],
  ["stagedNames", "not-a-git-repo"],
  ["index", "not-a-git-repo"],
];

for (const [query, code] of COMMIT_GIT_FAILURES) {
  test(`should refuse the commit-check with ${code} and leave the proof as it was when git.${query} gives no answer`, () => {
    const repo = reviewedAndStaged();
    const before = proofSnapshot(repo);
    assert.deepEqual(checkCommit(repo, SLUG, { git: { ...GIT, [query]: () => ({ ok: false }) } }).reasons, [{ code }]);
    assert.deepEqual(proofSnapshot(repo), before);
  });
}

test("should refuse the commit-check with path-not-utf8 for a staged name outside specs that is not UTF-8", () => {
  const repo = reviewedAndStaged();
  const before = proofSnapshot(repo);
  const git = { ...GIT, stagedNames: () => ({ ok: true, names: [Buffer.from([0x73, 0x72, 0x63, 0x2f, 0xff])] }) };
  assert.deepEqual(checkCommit(repo, SLUG, { git }).reasons, [{ code: "path-not-utf8", paths: ['"src/\\377"'] }]);
  assert.deepEqual(proofSnapshot(repo), before);
});

test("should refuse the commit-check with internal-review-invalid and the detail of each row of class C3, before any git call, and leave the proof byte for byte", () => {
  for (const [description, bytes, detail] of C3_ROWS) {
    const repo = featureFolder((proof) => writeFileSync(proof, bytes));
    assert.deepEqual(checkCommit(repo, SLUG, { git: silentGit }).reasons, [{ code: "internal-review-invalid", file: PROOF, detail }], description);
    assert.deepEqual(readFileSync(path.join(repo, PROOF)), bytes, description);
  }
});
