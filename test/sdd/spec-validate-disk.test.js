import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { specValidate } from "../../src/commands/spec.js";
import { UsageError } from "../../src/core/errors.js";
import { archivedEntries, featureEntries, locate, locateListed, slugs } from "../../src/sdd/artifacts.js";
import { validateDocs } from "../../src/sdd/doc-validator.js";
import { validateExecution } from "../../src/sdd/execution-validator.js";
import { summarize } from "../../src/sdd/findings.js";
import { validatePlans } from "../../src/sdd/plan-validator.js";
import { check } from "../../src/sdd/prov-rules.js";
import { validateProvenance } from "../../src/sdd/prov-validator.js";
import {
  checkPointer, parse, POINTER_NO_FILE, POINTER_OK, POINTER_UNREADABLE,
} from "../../src/sdd/provenance.js";
import { validateSpecs } from "../../src/sdd/spec-validator.js";
import { getMessages } from "../../src/core/messages.js";
import { tempDir } from "../../scripts/lib/tmp.mjs";
import { CHANGES, DENIALS, failingAt } from "../helpers/disk-faults.js";

const PATTERN = "specs/*/05-execution.md";
const LOG = "specs/x/05-execution.md";
const MARKED_LOG = "<!-- mgr-execution-format: 1 -->\n# Log\n";
const PLAN = "<!-- mgr-plan-format: 1 -->\n# Plan\n\n### P0.1 — First\n- **depends_on:** []\n- **status:** done\n";

const FEATURE_ENTRIES_QUERIES = 3;
const VALIDATION_QUERIES = 29;
const LOG_COPY_ANCESTOR_QUERIES = [6, 7];
const FIRST_PLAN_QUERY = 17;

const writeFeature = (folder) => {
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, "05-execution.md"), MARKED_LOG);
  writeFileSync(path.join(folder, "04-plan.md"), PLAN);
};

const repoWithFeature = () => {
  const repo = tempDir("spec-validate-disk-");
  writeFeature(path.join(repo, "specs", "x"));
  return repo;
};

const unlistedState = (code) => (DENIALS.includes(code) ? "no-permission" : "ancestor-swapped");

const exec0 = (state) => [["EXEC-0", getMessages("en").artifactExec0Message(PATTERN, state)]];

const codeAndMessage = (result) => result.findings.map((finding) => [finding.code, finding.message]);

test(`should answer a state, never an exception, when any of the ${FEATURE_ENTRIES_QUERIES} queries of the discovery fails`, () => {
  const repo = repoWithFeature();
  const clean = failingAt(0, "EACCES");
  assert.deepEqual(featureEntries(repo, clean.disk), { state: "listed", names: ["x"], links: [] });
  assert.deepEqual(clean.names, ["lstat", "readdir", "lstat"]);
  assert.equal(clean.names.length, FEATURE_ENTRIES_QUERIES);
  for (let failAt = 1; failAt <= FEATURE_ENTRIES_QUERIES; failAt += 1) {
    for (const code of [...DENIALS, ...CHANGES]) {
      const where = `${code} at query ${failAt} (${clean.names[failAt - 1]})`;
      assert.deepEqual(featureEntries(repo, failingAt(failAt, code).disk), { state: unlistedState(code) }, where);
    }
  }
});

test(`should answer findings, never an exception, when any of the ${VALIDATION_QUERIES} queries of the validation fails`, () => {
  const repo = repoWithFeature();
  const clean = failingAt(0, "EACCES");
  assert.deepEqual(validateExecution(repo, { disk: clean.disk }).findings.map((finding) => finding.code), ["EXEC-1", "EXEC-3"]);
  assert.equal(clean.names.length, VALIDATION_QUERIES);
  for (let failAt = 1; failAt <= VALIDATION_QUERIES; failAt += 1) {
    for (const code of [...DENIALS, ...CHANGES]) {
      const where = `${code} at query ${failAt} (${clean.names[failAt - 1]})`;
      const result = validateExecution(repo, { disk: failingAt(failAt, code).disk });
      if (failAt <= FEATURE_ENTRIES_QUERIES) {
        assert.deepEqual(codeAndMessage(result), exec0(unlistedState(code)), where);
      } else if (LOG_COPY_ANCESTOR_QUERIES.includes(failAt) && CHANGES.includes(code)) {
        assert.deepEqual(result.files, [LOG], where);
        assert.deepEqual(codeAndMessage(result), [["EXEC-0", getMessages("en").artifactExec0Message(LOG, "ancestor-swapped")]], where);
      } else {
        assert.deepEqual(result.files, [LOG], where);
        assert.deepEqual(result.findings.map((finding) => finding.code), failAt < FIRST_PLAN_QUERY ? ["EXEC-0"] : [], where);
      }
    }
  }
});

const SPEC = "<!-- mgr-spec-format: 1 -->\n# Spec\n\n- [ ] **CA-1:** a\n";
const ARTIFACT_VALIDATION_QUERIES = 16;

const ARTIFACT_VALIDATORS = [
  { name: "validatePlans", validate: validatePlans, file: "04-plan.md", text: PLAN, counter: "tasks" },
  { name: "validateSpecs", validate: validateSpecs, file: "03-spec.md", text: SPEC, counter: "criteria" },
];

const nothingRead = (counter) => ({ files: [], [counter]: 0, findings: [], summary: summarize([]) });

const repoWithArtifact = ({ file, text }) => {
  const repo = repoWithFeature();
  writeFileSync(path.join(repo, "specs", "x", file), text);
  return repo;
};

for (const validator of ARTIFACT_VALIDATORS) {
  const { name, validate, file, counter } = validator;

  test(`should answer nothing read, never an exception, when any of the ${ARTIFACT_VALIDATION_QUERIES} queries of ${name} fails`, () => {
    const repo = repoWithArtifact(validator);
    const clean = failingAt(0, "EACCES");
    const read = validate(repo, { disk: clean.disk });
    assert.deepEqual(read.files, [`specs/x/${file}`]);
    assert.equal(read[counter], 1);
    assert.equal(clean.names.length, ARTIFACT_VALIDATION_QUERIES);
    for (let failAt = 1; failAt <= ARTIFACT_VALIDATION_QUERIES; failAt += 1) {
      for (const code of [...DENIALS, ...CHANGES]) {
        const where = `${code} at query ${failAt} (${clean.names[failAt - 1]})`;
        assert.deepEqual(validate(repo, { disk: failingAt(failAt, code).disk }), nothingRead(counter), where);
      }
    }
  });
}

const replaceArtifact = (create) => (artifact, validator) => {
  rmSync(artifact);
  create(artifact, validator);
};

const UNREADABLE_ARTIFACTS = [
  ["a folder", replaceArtifact((artifact) => mkdirSync(artifact))],
  ["a FIFO", replaceArtifact((artifact) => execFileSync("mkfifo", [artifact]))],
  ["a link to a readable artifact", replaceArtifact((artifact, { text }) => {
    const target = path.join(tempDir("spec-validate-disk-target-"), "artifact.md");
    writeFileSync(target, text);
    symlinkSync(target, artifact);
  })],
  ["a dangling link", replaceArtifact((artifact) => symlinkSync(`${artifact}.nowhere`, artifact))],
];

for (const validator of ARTIFACT_VALIDATORS) {
  const { name, validate, file, text, counter } = validator;

  for (const [state, prepare] of UNREADABLE_ARTIFACTS) {
    test(`should skip the artifact in ${name} when it is ${state}`, () => {
      const repo = repoWithArtifact(validator);
      prepare(path.join(repo, "specs", "x", file), validator);
      assert.deepEqual(validate(repo), nothingRead(counter));
    });
  }

  test(`should skip the artifact in ${name} when it has no permission`, () => {
    const repo = repoWithArtifact(validator);
    const artifact = path.join(repo, "specs", "x", file);
    chmodSync(artifact, 0o000);
    try {
      assert.deepEqual(validate(repo), nothingRead(counter));
    } finally {
      chmodSync(artifact, 0o600);
    }
  });

  test(`should skip the artifact in ${name} when its folder is swapped while it is read`, () => {
    const repo = repoWithArtifact(validator);
    const folder = path.join(repo, "specs", "x");
    const { disk } = failingAt(0, "EACCES", (query) => {
      if (query !== "read") return;
      renameSync(folder, path.join(repo, "x-old"));
      mkdirSync(folder);
      writeFileSync(path.join(folder, file), text);
    });
    assert.deepEqual(validate(repo, { disk }), nothingRead(counter));
  });

  test(`should not read the artifact in ${name} through a feature folder that is a link`, () => {
    const repo = tempDir("spec-validate-disk-");
    const outside = tempDir("spec-validate-disk-outside-");
    writeFileSync(path.join(outside, file), text);
    mkdirSync(path.join(repo, "specs"));
    symlinkSync(outside, path.join(repo, "specs", "x"));
    assert.deepEqual(validate(repo), nothingRead(counter));
  });

  test(`should read in ${name} only a slug that specs lists`, () => {
    const repo = repoWithArtifact(validator);
    for (const folder of [repo, path.join(repo, "specs"), path.join(repo, "specs", "archive")]) {
      mkdirSync(folder, { recursive: true });
      writeFileSync(path.join(folder, file), text);
    }
    assert.deepEqual(validate(repo, { slug: "x" }).files, [`specs/x/${file}`]);
    for (const slug of ["..", ".", "archive", "x/../x", "absent"]) {
      assert.deepEqual(validate(repo, { slug }), nothingRead(counter), slug);
    }
  });

  test(`should answer nothing read in ${name}, without a finding of its own, when specs cannot be listed`, () => {
    const repo = repoWithArtifact(validator);
    chmodSync(path.join(repo, "specs"), 0o000);
    try {
      assert.deepEqual(validate(repo), nothingRead(counter));
    } finally {
      chmodSync(path.join(repo, "specs"), 0o700);
    }
  });
}

const DOC_ARTIFACT = "06-completion.md";
const DOC_TEXT = "# Completion\n";

const repoWithCompletion = () => {
  const repo = repoWithFeature();
  writeFileSync(path.join(repo, "specs", "x", DOC_ARTIFACT), DOC_TEXT);
  return repo;
};

test(`should read the completion in ${ARTIFACT_VALIDATION_QUERIES} queries in a clean run of validateDocs`, () => {
  const repo = repoWithCompletion();
  const clean = failingAt(0, "EACCES");
  assert.deepEqual(validateDocs(repo, { disk: clean.disk }).files, [`specs/x/${DOC_ARTIFACT}`]);
  assert.equal(clean.names.length, ARTIFACT_VALIDATION_QUERIES);
});

test(`should skip the completion in validateDocs, never throwing, when any of the ${ARTIFACT_VALIDATION_QUERIES} queries fails`, () => {
  const repo = repoWithCompletion();
  const skipped = { files: [], findings: [], summary: summarize([]) };
  for (let failAt = 1; failAt <= ARTIFACT_VALIDATION_QUERIES; failAt += 1) {
    for (const code of [...DENIALS, ...CHANGES]) {
      const where = `${code} at query ${failAt}`;
      assert.deepEqual(validateDocs(repo, { disk: failingAt(failAt, code).disk }), skipped, where);
    }
  }
});

const PROVENANCE_QUERIES = 57;
const FIRST_PROVENANCE_LOG_QUERY = 38;
const LAST_PROVENANCE_LOG_QUERY = 50;
const INNER_PLAN_ANCESTOR_QUERY = 28;
const FINAL_PLAN_CHECK_QUERY = 29;
const PROVENANCE_ARTIFACTS = ["01-brief.md", "02-prd.md", "03-spec.md", "04-plan.md", "06-completion.md"];

const prov0 = (file, state) => ["PROV-0", file, getMessages("en").artifactProv0Message(file, state)];

const provenanceFindings = (result) => result.findings.map((finding) => [finding.code, finding.file, finding.message]);

const unlistedProvenance = (state) => PROVENANCE_ARTIFACTS.map((artifact) => prov0(`specs/*/${artifact}`, state));

test(`should answer findings, never an exception, when any of the ${PROVENANCE_QUERIES} queries of the provenance fails`, () => {
  const repo = repoWithFeature();
  const clean = failingAt(0, "EACCES");
  const read = validateProvenance(repo, { disk: clean.disk });
  assert.deepEqual(read.files, ["specs/x/04-plan.md", LOG]);
  assert.deepEqual(read.findings, []);
  assert.equal(clean.names.length, PROVENANCE_QUERIES);
  const featureFiles = PROVENANCE_ARTIFACTS.map((artifact) => `specs/x/${artifact}`);
  for (let failAt = 1; failAt <= PROVENANCE_QUERIES; failAt += 1) {
    for (const code of [...DENIALS, ...CHANGES]) {
      const where = `${code} at query ${failAt} (${clean.names[failAt - 1]})`;
      const result = validateProvenance(repo, { disk: failingAt(failAt, code).disk });
      if (failAt <= FEATURE_ENTRIES_QUERIES) {
        assert.deepEqual(provenanceFindings(result), unlistedProvenance(unlistedState(code)), where);
        continue;
      }
      const states = DENIALS.includes(code) ? ["no-permission"] : ["unexpected-type", "ancestor-swapped"];
      const ofTheLog = failAt >= FIRST_PROVENANCE_LOG_QUERY && failAt <= LAST_PROVENANCE_LOG_QUERY;
      assert.equal(result.findings.length, ofTheLog ? 0 : 1, where);
      for (const finding of result.findings) {
        assert.equal(finding.code, "PROV-0", where);
        assert.ok(featureFiles.includes(finding.file) && result.files.includes(finding.file), where);
        assert.ok(states.some((state) => finding.message === getMessages("en").artifactProv0Message(finding.file, state)), where);
      }
    }
  }
});

test("should report the plan as ancestor-swapped when its folder is away for the inner ancestor check and back for the final one", () => {
  const repo = repoWithFeature();
  const folder = path.join(repo, "specs", "x");
  const away = path.join(repo, "x-old");
  const { disk } = failingAt(0, "EACCES", (_query, count) => {
    if (count === INNER_PLAN_ANCESTOR_QUERY) renameSync(folder, away);
    if (count === FINAL_PLAN_CHECK_QUERY) renameSync(away, folder);
  });
  const result = validateProvenance(repo, { disk });
  assert.deepEqual(result.files, ["specs/x/04-plan.md", LOG]);
  assert.deepEqual(provenanceFindings(result), [prov0("specs/x/04-plan.md", "ancestor-swapped")]);
});

test("should report every canonical artifact but the log with its pattern and state when specs cannot be listed", () => {
  const repo = repoWithFeature();
  chmodSync(path.join(repo, "specs"), 0o000);
  try {
    const result = validateProvenance(repo);
    assert.deepEqual(result.files, PROVENANCE_ARTIFACTS.map((artifact) => `specs/*/${artifact}`));
    assert.deepEqual(provenanceFindings(result), unlistedProvenance("no-permission"));
    assert.deepEqual(result.summary, summarize(result.findings));
  } finally {
    chmodSync(path.join(repo, "specs"), 0o700);
  }
});

const POINTER_QUERIES = 9;
const UNREAD_POINTER_QUERIES = 4;
const POINTER_TARGET = "lib/target.js";
const POINTER_LABEL = { pointer: { path: POINTER_TARGET, line: 1 } };

const repoWithTarget = () => {
  const repo = tempDir("spec-validate-disk-");
  mkdirSync(path.join(repo, "lib"));
  writeFileSync(path.join(repo, POINTER_TARGET), "one line\n");
  return repo;
};

const pointerAnswer = (outcome, state) => ({ outcome, path: POINTER_TARGET, line: 1, lines: null, ...(state && { state }) });

const pointerFindings = (repo, disk) => check(parse(`fact [code:${POINTER_TARGET}:1]`), LOG, { repo, disk })
  .map((finding) => [finding.code, finding.severity, finding.message]);

const unreadFinding = (state) => [["PROV-2", "error", getMessages("en").artifactProv2UnreadableMessage(POINTER_TARGET, state)]];

const missingFinding = [["PROV-2", "error", getMessages("en").artifactProv2NoFileMessage(POINTER_TARGET)]];

const replaceTarget = (create) => (repo) => {
  const target = path.join(repo, POINTER_TARGET);
  rmSync(target);
  create(target);
};

const POINTER_TARGETS = [
  ["absent", replaceTarget(() => {}), pointerAnswer(POINTER_NO_FILE), missingFinding],
  ["a folder", replaceTarget((target) => mkdirSync(target)), pointerAnswer(POINTER_NO_FILE), missingFinding],
  ["a FIFO", replaceTarget((target) => execFileSync("mkfifo", [target])),
    pointerAnswer(POINTER_UNREADABLE, "unexpected-type"), unreadFinding("unexpected-type")],
  ["a link to a readable file", replaceTarget((target) => {
    writeFileSync(`${target}.real`, "one line\n");
    symlinkSync(`${target}.real`, target);
  }), pointerAnswer(POINTER_UNREADABLE, "unexpected-type"), unreadFinding("unexpected-type")],
  ["under a folder that is a link", (repo) => {
    renameSync(path.join(repo, "lib"), path.join(repo, "lib-real"));
    symlinkSync(path.join(repo, "lib-real"), path.join(repo, "lib"));
  }, pointerAnswer(POINTER_UNREADABLE, "ancestor-swapped"), unreadFinding("ancestor-swapped")],
];

for (const [name, prepare, expected, findings] of POINTER_TARGETS) {
  test(`should answer ${expected.outcome} and one PROV-2 when the pointer target is ${name}`, () => {
    const repo = repoWithTarget();
    prepare(repo);
    assert.deepEqual(checkPointer(repo, POINTER_LABEL), expected);
    assert.deepEqual(pointerFindings(repo), findings);
  });
}

const IMPOSSIBLE_NAMES = [
  ["a component longer than the file system allows", `lib/${"a".repeat(300)}.js`],
  ["a NUL byte", "lib/x\0y.js"],
];

for (const [name, impossible] of IMPOSSIBLE_NAMES) {
  test(`should answer no-file, never throwing, when the pointer names ${name}`, () => {
    const repo = repoWithTarget();
    assert.deepEqual(checkPointer(repo, { pointer: { path: impossible, line: 1 } }), { outcome: POINTER_NO_FILE, path: impossible, line: 1, lines: null });
  });
}

test("should report a pointer target without permission as not checked, never as missing", () => {
  const repo = repoWithTarget();
  const target = path.join(repo, POINTER_TARGET);
  chmodSync(target, 0o000);
  try {
    assert.deepEqual(checkPointer(repo, POINTER_LABEL), pointerAnswer(POINTER_UNREADABLE, "no-permission"));
    assert.deepEqual(pointerFindings(repo), unreadFinding("no-permission"));
  } finally {
    chmodSync(target, 0o600);
  }
});

test("should answer ancestor-swapped when the folder of the pointer target is swapped while it is read", () => {
  const repo = repoWithTarget();
  const { disk } = failingAt(0, "EACCES", (query) => {
    if (query !== "read") return;
    renameSync(path.join(repo, "lib"), path.join(repo, "lib-old"));
    mkdirSync(path.join(repo, "lib"));
    writeFileSync(path.join(repo, POINTER_TARGET), "one line\n");
  });
  assert.deepEqual(pointerFindings(repo, disk), unreadFinding("ancestor-swapped"));
});

const changedPointer = (failAt) => {
  const state = [1, 2, POINTER_QUERIES].includes(failAt) ? "ancestor-swapped" : "unexpected-type";
  return pointerAnswer(POINTER_UNREADABLE, state);
};

test(`should answer an outcome, never an exception, when any of the ${POINTER_QUERIES} queries of a pointer fails`, () => {
  const repo = repoWithTarget();
  const clean = failingAt(0, "EACCES");
  assert.equal(checkPointer(repo, POINTER_LABEL, clean.disk).outcome, POINTER_OK);
  assert.equal(clean.names.length, POINTER_QUERIES);
  for (let failAt = 1; failAt <= POINTER_QUERIES; failAt += 1) {
    for (const code of [...DENIALS, ...CHANGES]) {
      const where = `${code} at query ${failAt} (${clean.names[failAt - 1]})`;
      const expected = DENIALS.includes(code) ? pointerAnswer(POINTER_UNREADABLE, "no-permission") : changedPointer(failAt);
      assert.deepEqual(checkPointer(repo, POINTER_LABEL, failingAt(failAt, code).disk), expected, where);
    }
  }
});

test(`should answer no-file for a pointer to a folder in the ${UNREAD_POINTER_QUERIES} queries of readState alone`, () => {
  const repo = repoWithTarget();
  replaceTarget((target) => mkdirSync(target))(repo);
  const clean = failingAt(0, "EACCES");
  assert.deepEqual(checkPointer(repo, POINTER_LABEL, clean.disk), pointerAnswer(POINTER_NO_FILE));
  assert.equal(clean.names.length, UNREAD_POINTER_QUERIES);
});

test("should let an error that is neither a denial nor a change reach the caller of checkPointer", () => {
  const repo = repoWithTarget();
  assert.throws(() => checkPointer(repo, POINTER_LABEL, failingAt(1, "EIO").disk), { code: "EIO" });
});

test("should keep a FIFO target unreadable when its folder is swapped after the read for one where the name is a folder", () => {
  const repo = repoWithTarget();
  replaceTarget((fifo) => execFileSync("mkfifo", [fifo]))(repo);
  const { disk, names } = failingAt(0, "EACCES", (query, count) => {
    if (count !== UNREAD_POINTER_QUERIES + 1) return;
    renameSync(path.join(repo, "lib"), path.join(repo, "lib-old"));
    mkdirSync(path.join(repo, POINTER_TARGET), { recursive: true });
  });
  assert.deepEqual(checkPointer(repo, POINTER_LABEL, disk), pointerAnswer(POINTER_UNREADABLE, "unexpected-type"));
  assert.equal(names.length, UNREAD_POINTER_QUERIES);
});

test("should report a pointer target without permission through validateProvenance as not checked", () => {
  const repo = repoWithTarget();
  mkdirSync(path.join(repo, "specs", "x"), { recursive: true });
  writeFileSync(path.join(repo, "specs", "x", "01-brief.md"), `fact [code:${POINTER_TARGET}:1]\n`);
  const target = path.join(repo, POINTER_TARGET);
  chmodSync(target, 0o000);
  try {
    const { findings } = validateProvenance(repo, { slug: "x" });
    const message = getMessages("en").artifactProv2UnreadableMessage(POINTER_TARGET, "no-permission");
    assert.deepEqual(findings.map((finding) => [finding.code, finding.file, finding.message]), [["PROV-2", "specs/x/01-brief.md", message]]);
  } finally {
    chmodSync(target, 0o600);
  }
});

test("should not open the plan again for a pointer to it, written with or without a leading dot segment", () => {
  const repo = repoWithFeature();
  const run = (text) => {
    writeFileSync(path.join(repo, "specs", "x", "03-spec.md"), text);
    const { disk, names } = failingAt(0, "EACCES");
    const { findings } = validateProvenance(repo, { disk });
    return { findings, opens: names.filter((name) => name === "open").length };
  };
  const { opens } = run("fact\n");
  for (const written of ["specs/x/04-plan.md", "./specs/x/04-plan.md"]) {
    const text = `fact [code:${written}:6]\n`;
    assert.deepEqual(parse(text).labels.map((label) => [label.atMarkPosition, label.pointer]), [[true, { path: written, line: 6 }]]);
    assert.deepEqual(run(text), { findings: [], opens }, written);
  }
});

test("should answer an empty archive when the single query of its listing fails", () => {
  const repo = repoWithFeature();
  mkdirSync(path.join(repo, "specs", "archive", "2026-01-01-old"), { recursive: true });
  const clean = failingAt(0, "EACCES");
  assert.equal(archivedEntries(repo, clean.disk).length, 1);
  assert.deepEqual(clean.names, ["readdir"]);
  for (const code of [...DENIALS, ...CHANGES]) {
    assert.deepEqual(archivedEntries(repo, failingAt(1, code).disk), [], code);
  }
});

test("should list no feature and report nothing when specs does not exist", () => {
  const repo = tempDir("spec-validate-disk-");
  assert.deepEqual(featureEntries(repo), { state: "listed", names: [], links: [] });
  assert.deepEqual(validateExecution(repo), { files: [], findings: [] });
});

const UNLISTABLE_SPECS = [
  ["a regular file", (repo) => writeFileSync(path.join(repo, "specs"), "not a folder\n")],
  ["a link to a folder holding a feature", (repo) => {
    const target = tempDir("spec-validate-disk-target-");
    writeFeature(path.join(target, "x"));
    symlinkSync(target, path.join(repo, "specs"));
  }],
];

const refusesToList = (state) => (error) => {
  assert.ok(error instanceof UsageError);
  assert.deepEqual([error.key, error.params], ["specsNotListed", [state]]);
  return true;
};

for (const [name, prepare] of UNLISTABLE_SPECS) {
  test(`should refuse to list the slugs and to locate one as ancestor-swapped when specs is ${name}`, () => {
    const repo = tempDir("spec-validate-disk-");
    prepare(repo);
    assert.throws(() => slugs(repo), refusesToList("ancestor-swapped"));
    assert.throws(() => locate(repo, "x"), refusesToList("ancestor-swapped"));
  });

  test(`should answer ancestor-swapped with one EXEC-0 when specs is ${name}`, () => {
    const repo = tempDir("spec-validate-disk-");
    prepare(repo);
    assert.deepEqual(featureEntries(repo), { state: "ancestor-swapped" });
    assert.deepEqual(codeAndMessage(validateExecution(repo)), exec0("ancestor-swapped"));
  });
}

test("should answer no-permission with one EXEC-0 when specs cannot be listed", () => {
  const repo = repoWithFeature();
  chmodSync(path.join(repo, "specs"), 0o000);
  try {
    assert.deepEqual(featureEntries(repo), { state: "no-permission" });
    assert.deepEqual(codeAndMessage(validateExecution(repo)), exec0("no-permission"));
  } finally {
    chmodSync(path.join(repo, "specs"), 0o700);
  }
});

test("should refuse to list the slugs and to locate one as no-permission when specs cannot be listed", () => {
  const repo = repoWithFeature();
  chmodSync(path.join(repo, "specs"), 0o000);
  try {
    assert.throws(() => slugs(repo), refusesToList("no-permission"));
    assert.throws(() => locate(repo, "x"), refusesToList("no-permission"));
  } finally {
    chmodSync(path.join(repo, "specs"), 0o700);
  }
});

const BIN = fileURLToPath(new URL("../../bin/mgr.js", import.meta.url));

test("should name specs and the state when spec validate gets a slug and specs cannot be listed", () => {
  const repo = repoWithFeature();
  const env = { ...process.env, HOME: tempDir("spec-validate-disk-home-"), NO_COLOR: "1" };
  const table = getMessages("en");
  chmodSync(path.join(repo, "specs"), 0o000);
  try {
    const run = spawnSync(process.execPath, [BIN, "spec", "validate", "x", "--user-language", "en"], { cwd: repo, env, encoding: "utf8" });
    assert.equal(run.stderr, `${table.errorPrefix(table.specsNotListed("no-permission"))}\n`);
    assert.equal(run.stdout, "");
    assert.equal(run.status, 1);
  } finally {
    chmodSync(path.join(repo, "specs"), 0o700);
  }
});

test("should answer ancestor-swapped with one EXEC-0 when specs is swapped for another folder while it is listed", () => {
  const swapAt = (repo) => failingAt(0, "EACCES", (query) => {
    if (query !== "readdir") return;
    renameSync(path.join(repo, "specs"), path.join(repo, "specs-old"));
    writeFeature(path.join(repo, "specs", "x"));
  }).disk;
  const discovered = repoWithFeature();
  assert.deepEqual(featureEntries(discovered, swapAt(discovered)), { state: "ancestor-swapped" });
  const validated = repoWithFeature();
  assert.deepEqual(codeAndMessage(validateExecution(validated, { disk: swapAt(validated) })), exec0("ancestor-swapped"));
});

test("should list a feature folder that is a link, name it in links and leave out archive and loose files", () => {
  const repo = tempDir("spec-validate-disk-");
  const outside = tempDir("spec-validate-disk-outside-");
  writeFeature(outside);
  mkdirSync(path.join(repo, "specs", "archive"), { recursive: true });
  mkdirSync(path.join(repo, "specs", "y"));
  writeFileSync(path.join(repo, "specs", "README.md"), "notes\n");
  symlinkSync(outside, path.join(repo, "specs", "x"));
  const listing = featureEntries(repo);
  assert.deepEqual(listing, { state: "listed", names: ["x", "y"], links: ["x"] });
  assert.ok(Object.isFrozen(listing.links));
  assert.deepEqual(slugs(repo), ["y"]);
  const result = validateExecution(repo);
  assert.deepEqual(result.files, [LOG]);
  assert.deepEqual(result.findings.map((finding) => finding.code), ["EXEC-0"]);
});

test("should answer an empty archive, without an exception, when specs/archive cannot be listed", () => {
  const repo = repoWithFeature();
  const archive = path.join(repo, "specs", "archive");
  mkdirSync(path.join(archive, "2026-01-01-old"), { recursive: true });
  chmodSync(archive, 0o000);
  try {
    assert.deepEqual(archivedEntries(repo), []);
    assert.deepEqual(featureEntries(repo).names, ["x"]);
    assert.deepEqual(validateExecution(repo).files, [LOG]);
  } finally {
    chmodSync(archive, 0o700);
  }
});

test("should list the archive through a specs/archive that is a link to a folder, and nothing through a dangling one", () => {
  const repo = repoWithFeature();
  const target = tempDir("spec-validate-disk-archive-");
  mkdirSync(path.join(target, "2026-01-01-old"));
  symlinkSync(target, path.join(repo, "specs", "archive"));
  assert.deepEqual(archivedEntries(repo).map((entry) => entry.slug), ["old"]);
  assert.deepEqual(featureEntries(repo), { state: "listed", names: ["x"], links: [] });
  const dangling = repoWithFeature();
  symlinkSync(path.join(dangling, "nowhere"), path.join(dangling, "specs", "archive"));
  assert.deepEqual(archivedEntries(dangling), []);
});

const validateFindings = (repo, disk, { flags = { json: true }, positional = ["x"] } = {}) => {
  const out = [];
  const io = { out: (line) => out.push(line), err: () => {}, style: { dim: (output) => output }, invocation: "mgr", lifecycle: "mgr" };
  specValidate({ root: repo, cwd: repo, flags, positional, io, M: getMessages("en"), disk });
  return JSON.parse(out.join("\n")).findings;
};

test("should report the plan once as PROV-0 when only its first read is denied, never reading it again", () => {
  const repo = repoWithFeature();
  const clean = failingAt(0, "EACCES");
  const run = (disk) => validateFindings(repo, disk);
  run(clean.disk);
  const opens = clean.names.filter((name) => name === "open").length;
  const firstPlanOpen = clean.names.indexOf("open") + 1;
  const denied = failingAt(firstPlanOpen, "EACCES");
  const findings = run(denied.disk);
  assert.equal(denied.names.filter((name) => name === "open").length, opens);
  const planFindings = findings.filter((finding) => finding.file === "specs/x/04-plan.md");
  assert.deepEqual(planFindings.map((finding) => [finding.code, finding.file, finding.message]), [prov0("specs/x/04-plan.md", "no-permission")]);
});

test("should list specs once in spec validate and answer one state for the refusal and the validators when it is denied", () => {
  const repo = repoWithFeature();
  const clean = failingAt(0, "EACCES");
  validateFindings(repo, clean.disk);
  assert.equal(clean.names.filter((name) => name === "readdir").length, 1);
  const listingQuery = clean.names.indexOf("readdir") + 1;
  assert.throws(() => validateFindings(repo, failingAt(listingQuery, "EACCES").disk), refusesToList("no-permission"));
  const findings = validateFindings(repo, failingAt(listingQuery, "EACCES").disk, { flags: { json: true, all: true }, positional: [] });
  const execution = exec0("no-permission").map(([code, message]) => [code, PATTERN, message]);
  assert.deepEqual(provenanceFindings({ findings }), [...unlistedProvenance("no-permission"), ...execution]);
});

test("should validate a feature folder that is a link, never refusing it for an archived feature of the same slug", () => {
  const repo = tempDir("spec-validate-disk-");
  const outside = tempDir("spec-validate-disk-outside-");
  writeFeature(outside);
  mkdirSync(path.join(repo, "specs"));
  symlinkSync(outside, path.join(repo, "specs", "x"));
  const withoutArchived = validateFindings(repo);
  mkdirSync(path.join(repo, "specs", "archive", "2026-01-01-x"), { recursive: true });
  const findings = validateFindings(repo);
  assert.deepEqual(findings, withoutArchived);
  const message = getMessages("en").artifactExec0Message(LOG, "ancestor-swapped");
  assert.ok(findings.some((finding) => finding.code === "EXEC-0" && finding.message === message));
});

test("should locate a listed link as linked, a folder as active, and keep an archived feature of the same slug as archived", () => {
  const repo = tempDir("spec-validate-disk-");
  const outside = tempDir("spec-validate-disk-outside-");
  writeFeature(outside);
  mkdirSync(path.join(repo, "specs", "y"), { recursive: true });
  symlinkSync(outside, path.join(repo, "specs", "x"));
  mkdirSync(path.join(repo, "specs", "archive", "2026-01-01-x"), { recursive: true });
  const listing = featureEntries(repo);
  assert.deepEqual(locateListed(repo, "x", listing), { state: "linked" });
  assert.deepEqual(locateListed(repo, "y", listing), { state: "active" });
  assert.deepEqual(locateListed(repo, "absent", listing), { state: "absent" });
  assert.deepEqual(locate(repo, "x", listing), { state: "archived", paths: ["specs/archive/2026-01-01-x"] });
});

test("should list the archive through the received disk when spec validate refuses an archived slug", () => {
  const repo = repoWithFeature();
  mkdirSync(path.join(repo, "specs", "archive", "2026-01-01-old"), { recursive: true });
  const { disk, names } = failingAt(0, "EACCES");
  const table = getMessages("en");
  const err = [];
  const io = { out: () => {}, err: (line) => err.push(line), style: { dim: (output) => output }, invocation: "mgr", lifecycle: "mgr" };
  const exitCode = specValidate({ root: repo, cwd: repo, flags: {}, positional: ["old"], io, M: table, disk });
  assert.equal(exitCode, 1);
  assert.deepEqual(err, [table.errorPrefix(table.specArchived("old", path.join("specs", "archive", "2026-01-01-old")))]);
  assert.equal(names.filter((name) => name === "readdir").length, 2);
});
