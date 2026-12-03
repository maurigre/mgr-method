import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { readLog, validateExecution } from "../../src/sdd/execution-validator.js";
import { DISK_QUERIES, readLocalCopy } from "../../src/sdd/local-copy.js";
import { CHANGES, DENIALS, failingAt } from "../helpers/disk-faults.js";
import { getMessages } from "../../src/core/messages.js";
import { tempDir } from "../../scripts/lib/tmp.mjs";

const LOG = "specs/x/05-execution.md";
const MARKED_LOG_WITHOUT_BLOCKS = "<!-- mgr-execution-format: 1 -->\n# Log\n## Custo de comissão\n\n| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |\n|---|---|---|---|---|---|---|---|\n";
const PLAN_WITH_DONE_TASK = "<!-- mgr-plan-format: 1 -->\n# Plan\n### P0.1 — First\n- **status:** done\n";

const repoWith = (prepare) => {
  const repo = tempDir("execution-validator-");
  mkdirSync(path.join(repo, "specs", "x"), { recursive: true });
  writeFileSync(path.join(repo, "specs", "x", "04-plan.md"), PLAN_WITH_DONE_TASK);
  prepare(repo);
  return repo;
};

const UNREADABLE = [
  ["a directory", (repo) => mkdirSync(path.join(repo, LOG)), "unexpected-type", /it is not a regular file/],
  ["a symbolic link", (repo) => {
    writeFileSync(path.join(repo, "outside.md"), MARKED_LOG_WITHOUT_BLOCKS);
    symlinkSync(path.join(repo, "outside.md"), path.join(repo, LOG));
  }, "unexpected-type", /it is not a regular file/],
  ["a FIFO", (repo) => execFileSync("mkfifo", [path.join(repo, LOG)]), "unexpected-type", /it is not a regular file/],
  ["a file without read permission", (repo) => {
    writeFileSync(path.join(repo, LOG), MARKED_LOG_WITHOUT_BLOCKS);
    chmodSync(path.join(repo, LOG), 0o000);
  }, "no-permission", /no permission to read it/],
];

for (const [description, prepare, state, reason] of UNREADABLE) {
  test(`should warn with EXEC-0 naming the path and the state ${state} when the log is ${description}`, () => {
    const repo = repoWith(prepare);
    try {
      const result = validateExecution(repo, { slug: "x" });
      assert.deepEqual(result.files, [LOG]);
      assert.deepEqual(result.findings.map((finding) => [finding.code, finding.severity, finding.file]), [["EXEC-0", "warning", LOG]]);
      assert.match(result.findings[0].message, new RegExp(LOG));
      assert.match(result.findings[0].message, reason);
    } finally {
      if (state === "no-permission") chmodSync(path.join(repo, LOG), 0o600);
    }
  });
}

test("should warn with EXEC-0 and no-permission when the folder of the log cannot be read", () => {
  const repo = repoWith((root) => {
    writeFileSync(path.join(root, LOG), MARKED_LOG_WITHOUT_BLOCKS);
    chmodSync(path.join(root, "specs", "x"), 0o000);
  });
  try {
    const result = validateExecution(repo, { slug: "x" });
    assert.deepEqual(result.findings.map((finding) => [finding.code, finding.file]), [["EXEC-0", LOG]]);
    assert.match(result.findings[0].message, /no permission to read it/);
  } finally {
    chmodSync(path.join(repo, "specs", "x"), 0o700);
  }
});

test("should warn with EXEC-0 and ancestor-swapped when the feature folder is a link, without reading through it", () => {
  const repo = tempDir("execution-validator-");
  const outside = tempDir("execution-validator-outside-");
  writeFileSync(path.join(outside, "04-plan.md"), PLAN_WITH_DONE_TASK);
  writeFileSync(path.join(outside, "05-execution.md"), MARKED_LOG_WITHOUT_BLOCKS);
  mkdirSync(path.join(repo, "specs"));
  symlinkSync(outside, path.join(repo, "specs", "x"));
  const result = validateExecution(repo, { slug: "x" });
  assert.deepEqual(result.findings.map((finding) => [finding.code, finding.severity]), [["EXEC-0", "warning"]]);
  assert.match(result.findings[0].message, new RegExp(LOG));
  assert.match(result.findings[0].message, /a folder above it is not a real directory/);
});

test("should produce no finding and list no file when the log is absent", () => {
  const result = validateExecution(repoWith(() => {}), { slug: "x" });
  assert.deepEqual(result, { files: [], findings: [] });
});

test("should run EXEC-1 to EXEC-3 against the done tasks of the plan when the log is marked", () => {
  const repo = repoWith((root) => writeFileSync(path.join(root, LOG), MARKED_LOG_WITHOUT_BLOCKS));
  const result = validateExecution(repo, { slug: "x" });
  assert.deepEqual(result.findings.map((finding) => [finding.code, finding.task]), [["EXEC-1", "P0.1"], ["EXEC-3", "P0.1"]]);
});

test("should list a readable log without marker and report nothing on it", () => {
  const repo = repoWith((root) => writeFileSync(path.join(root, LOG), MARKED_LOG_WITHOUT_BLOCKS.replace(/^<!--.*-->\n/, "")));
  const result = validateExecution(repo, { slug: "x" });
  assert.deepEqual(result.files, [LOG]);
  assert.deepEqual(result.findings, []);
});

test("should validate the log of every feature when no slug is given", () => {
  const repo = repoWith((root) => {
    writeFileSync(path.join(root, LOG), MARKED_LOG_WITHOUT_BLOCKS);
    mkdirSync(path.join(root, "specs", "y"));
    mkdirSync(path.join(root, "specs", "y", "05-execution.md"));
  });
  const result = validateExecution(repo);
  assert.deepEqual(result.files, [LOG, "specs/y/05-execution.md"]);
  assert.deepEqual(result.findings.map((finding) => [finding.code, finding.file]), [
    ["EXEC-1", LOG], ["EXEC-3", LOG], ["EXEC-0", "specs/y/05-execution.md"],
  ]);
});

test("should not read outside specs nor the archive when the slug is not a listed feature", () => {
  const repo = repoWith((root) => {
    for (const folder of [root, path.join(root, "specs")]) {
      writeFileSync(path.join(folder, "05-execution.md"), MARKED_LOG_WITHOUT_BLOCKS);
      writeFileSync(path.join(folder, "04-plan.md"), PLAN_WITH_DONE_TASK);
    }
  });
  mkdirSync(path.join(repo, "specs", "archive"));
  writeFileSync(path.join(repo, "specs", "archive", "05-execution.md"), MARKED_LOG_WITHOUT_BLOCKS);
  for (const slug of ["..", "x/..", ".", "archive"]) {
    assert.deepEqual(validateExecution(repo, { slug }).files, [], slug);
  }
});

test("should warn with EXEC-0 and no-permission on the pattern of every log when specs cannot be listed and a slug is given", () => {
  const repo = repoWith((root) => {
    writeFileSync(path.join(root, LOG), MARKED_LOG_WITHOUT_BLOCKS);
    chmodSync(path.join(root, "specs"), 0o000);
  });
  try {
    const result = validateExecution(repo, { slug: "x" });
    assert.deepEqual(result.findings.map((finding) => [finding.code, finding.file]), [["EXEC-0", "specs/*/05-execution.md"]]);
    assert.match(result.findings[0].message, /no permission to read it/);
  } finally {
    chmodSync(path.join(repo, "specs"), 0o700);
  }
});

test("should produce no finding when the folder of the given slug does not exist", () => {
  assert.deepEqual(validateExecution(repoWith(() => {}), { slug: "missing" }), { files: [], findings: [] });
});

test("should report a feature folder that is a link when no slug is given, without reading through it", () => {
  const repo = tempDir("execution-validator-");
  const outside = tempDir("execution-validator-outside-");
  writeFileSync(path.join(outside, "05-execution.md"), MARKED_LOG_WITHOUT_BLOCKS);
  mkdirSync(path.join(repo, "specs", "archive", "05-execution.md"), { recursive: true });
  writeFileSync(path.join(repo, "specs", "README.md"), "notes\n");
  symlinkSync(outside, path.join(repo, "specs", "x"));
  const result = validateExecution(repo);
  assert.deepEqual(result.files, [LOG]);
  assert.match(result.findings[0].message, /a folder above it is not a real directory/);
  assert.equal(result.findings.length, 1);
});

const SPECS_PATTERN = "specs/*/05-execution.md";

test("should warn once with EXEC-0 and no-permission when specs cannot be listed and no slug is given", () => {
  const repo = repoWith((root) => chmodSync(path.join(root, "specs"), 0o000));
  try {
    const result = validateExecution(repo);
    assert.deepEqual(result.files, [SPECS_PATTERN]);
    assert.deepEqual(result.findings.map((finding) => [finding.code, finding.severity, finding.file]), [["EXEC-0", "warning", SPECS_PATTERN]]);
    assert.match(result.findings[0].message, /no permission to read it/);
  } finally {
    chmodSync(path.join(repo, "specs"), 0o700);
  }
});

test("should warn once with EXEC-0 and ancestor-swapped when specs is a regular file and no slug is given", () => {
  const repo = tempDir("execution-validator-");
  writeFileSync(path.join(repo, "specs"), "not a folder\n");
  const result = validateExecution(repo);
  assert.deepEqual(result.findings.map((finding) => [finding.code, finding.file]), [["EXEC-0", SPECS_PATTERN]]);
  assert.match(result.findings[0].message, /a folder above it is not a real directory/);
});

test("should produce no finding when specs does not exist and no slug is given", () => {
  assert.deepEqual(validateExecution(tempDir("execution-validator-")), { files: [], findings: [] });
});

test("should read only the log of the given slug when several features have one", () => {
  const repo = repoWith((root) => {
    writeFileSync(path.join(root, LOG), MARKED_LOG_WITHOUT_BLOCKS);
    mkdirSync(path.join(root, "specs", "y"));
    writeFileSync(path.join(root, "specs", "y", "05-execution.md"), MARKED_LOG_WITHOUT_BLOCKS);
  });
  assert.deepEqual(validateExecution(repo, { slug: "y" }).files, ["specs/y/05-execution.md"]);
});

const FOLDER_SWAPS = [
  ["removed", () => {}],
  ["swapped for an empty folder", (root) => mkdirSync(path.join(root, "specs", "x"))],
  ["swapped for a folder holding a regular log", (root) => {
    mkdirSync(path.join(root, "specs", "x"));
    writeFileSync(path.join(root, LOG), MARKED_LOG_WITHOUT_BLOCKS);
  }],
  ["swapped for a folder where the log is a directory", (root) => mkdirSync(path.join(root, LOG), { recursive: true })],
];

for (const [name, replace] of FOLDER_SWAPS) {
  test(`should read as ancestor-swapped a log whose feature folder was ${name} before the read`, () => {
    const repo = repoWith(() => {});
    const swapThenRead = (root, file) => {
      renameSync(path.join(root, "specs", "x"), path.join(root, "specs", "x-old"));
      replace(root);
      return readLocalCopy(root, file);
    };
    assert.deepEqual(readLog(repo, LOG, { read: swapThenRead }), { state: "ancestor-swapped" });
  });
}

test("should read as regular a log whose folders were not swapped", () => {
  const repo = repoWith((root) => writeFileSync(path.join(root, LOG), MARKED_LOG_WITHOUT_BLOCKS));
  assert.deepEqual(readLog(repo, LOG), { state: "regular", text: MARKED_LOG_WITHOUT_BLOCKS });
});

test("should read as absent a log that does not exist when no folder was swapped", () => {
  assert.deepEqual(readLog(repoWith(() => {}), LOG), { state: "absent" });
});

const SPECS_STATES = [
  ["a link to a folder holding the feature", (repo) => {
    const target = tempDir("execution-validator-target-");
    mkdirSync(path.join(target, "x"));
    writeFileSync(path.join(target, "x", "05-execution.md"), MARKED_LOG_WITHOUT_BLOCKS);
    symlinkSync(target, path.join(repo, "specs"));
  }, "ancestor-swapped"],
  ["a link to an empty folder", (repo) => symlinkSync(tempDir("execution-validator-target-"), path.join(repo, "specs")), "ancestor-swapped"],
  ["a dangling link", (repo) => symlinkSync(path.join(repo, "nowhere"), path.join(repo, "specs")), "ancestor-swapped"],
  ["a regular file", (repo) => writeFileSync(path.join(repo, "specs"), "not a folder\n"), "ancestor-swapped"],
];

for (const [name, prepare, state] of SPECS_STATES) {
  for (const slug of [null, "x"]) {
    test(`should warn once with EXEC-0 and ${state}, without reading through it, when specs is ${name} and the slug is ${slug ?? "absent"}`, () => {
      const repo = tempDir("execution-validator-");
      prepare(repo);
      const result = validateExecution(repo, { slug });
      assert.deepEqual(result.files, [SPECS_PATTERN]);
      assert.deepEqual(result.findings.map((finding) => [finding.code, finding.file, finding.message.includes(SPECS_PATTERN)]), [["EXEC-0", SPECS_PATTERN, true]]);
    });
  }
}

test("should read as no-permission, not ancestor-swapped, a log whose folder lost its permission during the read", () => {
  const repo = repoWith((root) => writeFileSync(path.join(root, LOG), MARKED_LOG_WITHOUT_BLOCKS));
  const readThenLock = (root, file, disk) => {
    const copy = readLocalCopy(root, file, disk);
    chmodSync(path.join(root, "specs"), 0o000);
    return copy;
  };
  try {
    assert.deepEqual(readLog(repo, LOG, { read: readThenLock }), { state: "no-permission" });
  } finally {
    chmodSync(path.join(repo, "specs"), 0o700);
  }
});

const LOG_STATES = ["regular", "absent", "unexpected-type", "no-permission", "ancestor-swapped"];
const SPECS_STATE = (code) => (DENIALS.includes(code) ? "no-permission" : "ancestor-swapped");

test("should answer a log state and EXEC findings, never an exception, when any disk query of the validation fails", () => {
  const repo = repoWith((root) => writeFileSync(path.join(root, LOG), MARKED_LOG_WITHOUT_BLOCKS));
  const clean = failingAt(0, "EACCES");
  validateExecution(repo, { disk: clean.disk });
  assert.deepEqual(clean.names.slice(0, 3), ["lstat", "readdir", "lstat"]);
  for (let failAt = 1; failAt <= clean.names.length; failAt += 1) {
    for (const code of [...DENIALS, ...CHANGES]) {
      const where = `${code} at query ${failAt} (${clean.names[failAt - 1]})`;
      assert.ok(LOG_STATES.includes(readLog(repo, LOG, { disk: failingAt(failAt, code).disk }).state), where);
      const { findings } = validateExecution(repo, { disk: failingAt(failAt, code).disk });
      assert.ok(findings.every((finding) => /^EXEC-[0-3]$/.test(finding.code)), where);
      if (failAt <= 3) {
        assert.deepEqual(findings.map((finding) => [finding.code, finding.message]),
          [["EXEC-0", getMessages("en").artifactExec0Message(SPECS_PATTERN, SPECS_STATE(code))]], where);
      }
    }
  }
});

test("should warn once with EXEC-0 and ancestor-swapped when specs is swapped for another folder while it is listed", () => {
  const repo = repoWith((root) => writeFileSync(path.join(root, LOG), MARKED_LOG_WITHOUT_BLOCKS));
  const swapWhileListing = (folder, options) => {
    const entries = DISK_QUERIES.readdir(folder, options);
    renameSync(path.join(repo, "specs"), path.join(repo, "specs-old"));
    mkdirSync(path.join(repo, "specs", "x"), { recursive: true });
    return entries;
  };
  const result = validateExecution(repo, { disk: { ...DISK_QUERIES, readdir: swapWhileListing } });
  assert.deepEqual(result.findings.map((finding) => [finding.code, finding.file]), [["EXEC-0", SPECS_PATTERN]]);
  assert.match(result.findings[0].message, /a folder above it is not a real directory/);
});

test("should warn once with EXEC-0 and ancestor-swapped when specs is swapped while listed for a link to a folder without permission", () => {
  const repo = repoWith((root) => writeFileSync(path.join(root, LOG), MARKED_LOG_WITHOUT_BLOCKS));
  const locked = tempDir("execution-validator-locked-");
  chmodSync(locked, 0o000);
  const swapThenList = (folder, options) => {
    renameSync(path.join(repo, "specs"), path.join(repo, "specs-old"));
    symlinkSync(locked, path.join(repo, "specs"));
    return DISK_QUERIES.readdir(folder, options);
  };
  try {
    const result = validateExecution(repo, { disk: { ...DISK_QUERIES, readdir: swapThenList } });
    assert.deepEqual(result.findings.map((finding) => [finding.code, finding.message]),
      [["EXEC-0", getMessages("en").artifactExec0Message(SPECS_PATTERN, "ancestor-swapped")]]);
  } finally {
    chmodSync(locked, 0o700);
  }
});
