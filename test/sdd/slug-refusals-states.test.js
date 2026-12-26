import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { planDone, slugRefusals } from "../../src/sdd/plan-progress.js";
import { tempDir } from "../../scripts/lib/tmp.mjs";
import { failingAt } from "../helpers/disk-faults.js";

const PLAN = [
  "<!-- mgr-plan-format: 1 -->",
  "# Plan",
  "",
  "### P0.1 — First",
  "- **depends_on:** []",
  "- **status:** todo",
  "",
].join("\n");
const PLAN_PATH = "specs/x/04-plan.md";
const IS_ROOT = process.getuid?.() === 0;

const writePlanIn = (folder) => {
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, "04-plan.md"), PLAN);
};

const emptyRepo = () => tempDir("slug-states-");

const linkedSpecs = (prepareTarget) => {
  const repo = emptyRepo();
  const target = path.join(repo, "real-specs");
  prepareTarget(target);
  symlinkSync(target, path.join(repo, "specs"));
  return repo;
};

const noPlan = (slug) => [{ code: "no-plan", slug }];
const noPermission = [{ code: "no-permission", file: "specs" }];
const notARegularFile = [{ code: "not-a-regular-file", file: PLAN_PATH }];

const assertOutcome = (repo, { refusals, done }) => {
  assert.deepEqual(slugRefusals(repo, "x"), refusals);
  assert.deepEqual(planDone(repo, "x", "P0.1"), { outcome: "refused", task: "P0.1", reasons: done });
};

const STATES = [
  ["specs/ is absent", emptyRepo, { refusals: noPlan("x"), done: noPlan("x") }],
  ["specs is a regular file", () => {
    const repo = emptyRepo();
    writeFileSync(path.join(repo, "specs"), "not a folder\n");
    return repo;
  }, { refusals: [], done: notARegularFile }],
  ["specs/ is a link to a folder with the slug", () => linkedSpecs((target) => writePlanIn(path.join(target, "x"))), { refusals: [], done: notARegularFile }],
  ["specs/ is a dangling link", () => linkedSpecs(() => {}), { refusals: [], done: notARegularFile }],
  ["specs/ is a link to a folder without the slug", () => linkedSpecs((target) => mkdirSync(target)), { refusals: [], done: notARegularFile }],
  ["the feature folder is a link", () => {
    const repo = emptyRepo();
    writePlanIn(path.join(repo, "outside"));
    mkdirSync(path.join(repo, "specs"));
    symlinkSync(path.join(repo, "outside"), path.join(repo, "specs", "x"));
    return repo;
  }, { refusals: noPlan("x"), done: noPlan("x") }],
];

for (const [description, prepare, expected] of STATES) {
  test(`should answer the decided outcome when ${description}`, () => {
    assertOutcome(prepare(), expected);
  });
}

test("should refuse no-permission naming specs when specs/ has no permission", { skip: IS_ROOT }, () => {
  const repo = emptyRepo();
  writePlanIn(path.join(repo, "specs", "x"));
  chmodSync(path.join(repo, "specs"), 0o000);
  try {
    assertOutcome(repo, { refusals: noPermission, done: noPermission });
  } finally {
    chmodSync(path.join(repo, "specs"), 0o700);
  }
});

test("should leave the state to the reader when specs/ is a link to a folder that cannot be listed", { skip: IS_ROOT }, () => {
  const repo = linkedSpecs((target) => writePlanIn(path.join(target, "x")));
  chmodSync(path.join(repo, "real-specs"), 0o000);
  try {
    assertOutcome(repo, { refusals: [], done: notARegularFile });
  } finally {
    chmodSync(path.join(repo, "real-specs"), 0o700);
  }
});

const INVALID_SLUGS = ["..", "../..", "a/b", ".", "archive", "", "a\\b"];

const fillSpecs = (specs) => {
  writePlanIn(specs);
  writePlanIn(path.join(specs, "x"));
  writePlanIn(path.join(specs, "a", "b"));
  writePlanIn(path.join(specs, "a\\b"));
  writePlanIn(path.join(specs, "archive"));
};

const nestedRepo = (placeSpecs) => {
  const base = tempDir("slug-states-base-");
  const repo = path.join(base, "repo");
  writePlanIn(base);
  writePlanIn(repo);
  placeSpecs(repo);
  return { base, repo };
};

const SPECS_SHAPES = [
  ["a folder", (repo) => fillSpecs(path.join(repo, "specs"))],
  ["a link", (repo) => {
    fillSpecs(path.join(repo, "real-specs"));
    symlinkSync(path.join(repo, "real-specs"), path.join(repo, "specs"));
  }],
];

const outsideSpecs = ({ base, repo }) => [base, repo].map((folder) => {
  const file = path.join(folder, "04-plan.md");
  return { entries: readdirSync(folder).sort(), content: readFileSync(file, "utf8"), modified: statSync(file).mtimeMs };
});

const assertNeverAPath = (fixture, slug) => {
  const before = outsideSpecs(fixture);
  const { disk, names } = failingAt(0, "EACCES");
  assert.deepEqual(slugRefusals(fixture.repo, slug), noPlan(slug));
  assert.deepEqual(planDone(fixture.repo, slug, "P0.1", { reads: disk }), { outcome: "refused", task: "P0.1", reasons: noPlan(slug) });
  assert.deepEqual(names, []);
  assert.deepEqual(outsideSpecs(fixture), before);
};

for (const [shape, placeSpecs] of SPECS_SHAPES) {
  for (const slug of INVALID_SLUGS) {
    test(`should refuse no-plan for the slug ${JSON.stringify(slug)} without reading the plan, with specs/ as ${shape}`, () => {
      assertNeverAPath(nestedRepo(placeSpecs), slug);
    });
  }
}

test("should refuse no-plan for an invalid slug when specs/ cannot be listed", { skip: IS_ROOT }, () => {
  const fixture = nestedRepo(SPECS_SHAPES[0][1]);
  const specs = path.join(fixture.repo, "specs");
  chmodSync(specs, 0o000);
  try {
    for (const slug of INVALID_SLUGS) assertNeverAPath(fixture, slug);
  } finally {
    chmodSync(specs, 0o700);
  }
});
