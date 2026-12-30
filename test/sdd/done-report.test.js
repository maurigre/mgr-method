import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../../scripts/lib/tmp.mjs";
import { handoffDecision } from "../../src/sdd/plan-progress.js";
import { isDiskError } from "../../src/sdd/local-copy.js";
import { manifestEngines, sessionContext } from "../../src/session/measuring-engines.js";
import { CONSERVATIVE_COMPACTION_POINT, TASK_MARGIN_TOKENS } from "../../src/session/context-ceiling.js";

const CONTEXT_CEILING_TOKENS = CONSERVATIVE_COMPACTION_POINT - TASK_MARGIN_TOKENS;
import { claudeProjectDir } from "../helpers/cost-project.js";

const task = (id, status) => [
  `### ${id} — Task ${id}`,
  `- **priority:** P${id[1]}`,
  "- **depends_on:** []",
  "- **files:** [a.js]",
  "- **artifact:** a",
  "- **done_when:** b",
  `- **status:** ${status}`,
  "",
];

const planWith = (statuses) => [
  "<!-- mgr-plan-format: 1 -->",
  "# Plan",
  "",
  ...statuses.flatMap(([id, status]) => task(id, status)),
].join("\n");

const measured = (tokens) => ({ state: "measured", tokens, ceiling: CONTEXT_CEILING_TOKENS, file: "/x/s.jsonl" });

const writeManifest = (repo, engines) => {
  mkdirSync(join(repo, ".mgr-core"), { recursive: true });
  writeFileSync(join(repo, ".mgr-core", "manifest.json"), JSON.stringify({ engines }));
};

const turn = (tokens) => JSON.stringify({
  type: "assistant",
  timestamp: "2026-12-12T10:00:00Z",
  message: { id: "m1", usage: { input_tokens: tokens - 10, cache_read_input_tokens: 7, cache_creation_input_tokens: 3, output_tokens: 1 } },
});

const claudeProject = (engines = ["claude-code"]) => {
  const repo = tempDir("done-report-repo-");
  const home = tempDir("done-report-home-");
  const configDir = tempDir("done-report-config-");
  writeManifest(repo, engines);
  return { repo, home, env: { CLAUDE_CONFIG_DIR: configDir }, configDir };
};

const sessionWithTurn = (tokens, engines) => {
  const project = claudeProject(engines);
  const dir = claudeProjectDir(project.configDir, project.repo);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "session.jsonl"), `${turn(tokens)}\n`);
  return project;
};

const diskError = (code, syscall) => Object.assign(new Error(code), { code, syscall });

test("should read no engines when the project has no manifest", () => {
  const repo = tempDir("done-report-repo-");
  assert.deepEqual(manifestEngines(repo), { names: [], known: [], measuring: [] });
});

test("should read no engines when the manifest engines key is not a list", () => {
  const repo = tempDir("done-report-repo-");
  writeManifest(repo, "claude-code");
  assert.deepEqual(manifestEngines(repo), { names: [], known: [], measuring: [] });
});

test("should keep an unknown engine in the names but out of the known and the measuring ones", () => {
  const repo = tempDir("done-report-repo-");
  writeManifest(repo, ["claude-code", "not-an-engine"]);
  assert.deepEqual(manifestEngines(repo), {
    names: ["claude-code", "not-an-engine"],
    known: ["claude-code"],
    measuring: ["claude-code"],
  });
});

test("should list a known engine without transcripts as known and not measuring", () => {
  const repo = tempDir("done-report-repo-");
  writeManifest(repo, ["copilot"]);
  assert.deepEqual(manifestEngines(repo), { names: ["copilot"], known: ["copilot"], measuring: [] });
});

test("should be unavailable with engine-without-usage when no engine of the manifest measures", () => {
  const repo = tempDir("done-report-repo-");
  writeManifest(repo, ["copilot"]);
  assert.deepEqual(sessionContext({ repo, home: tempDir("done-report-home-"), env: {} }), {
    state: "unavailable",
    reason: "engine-without-usage",
  });
});

test("should be unavailable with no-transcript-dir when the project has no transcript directory", () => {
  const project = claudeProject();
  assert.deepEqual(sessionContext(project), { state: "unavailable", reason: "no-transcript-dir" });
});

test("should measure the context as the sum of the three input categories of the last turn", () => {
  const project = sessionWithTurn(450000);
  assert.deepEqual(sessionContext(project), {
    state: "measured",
    tokens: 450000,
    ceiling: CONTEXT_CEILING_TOKENS,
    ceilingOrigin: "conservative-default",
    file: join(claudeProjectDir(project.configDir, project.repo), "session.jsonl"),
  });
});

test("should measure with claude-code when a manifest engine before it does not measure", () => {
  const project = sessionWithTurn(450000, ["copilot", "claude-code"]);
  assert.deepEqual(sessionContext(project), {
    state: "measured",
    tokens: 450000,
    ceiling: CONTEXT_CEILING_TOKENS,
    ceilingOrigin: "conservative-default",
    file: join(claudeProjectDir(project.configDir, project.repo), "session.jsonl"),
  });
});

test("should give the ceiling at exactly the constant of the transcript module", () => {
  const context = sessionContext(sessionWithTurn(CONTEXT_CEILING_TOKENS));
  assert.deepEqual(handoffDecision({ planText: planWith([["P1.1", "done"], ["P1.2", "todo"]]), taskId: "P1.1", context }), {
    due: true,
    reasons: ["ceiling"],
    endSession: true,
  });
});

test("should not give the ceiling one token below the constant of the transcript module", () => {
  const context = sessionContext(sessionWithTurn(CONTEXT_CEILING_TOKENS - 1));
  assert.deepEqual(handoffDecision({ planText: planWith([["P1.1", "done"], ["P1.2", "todo"]]), taskId: "P1.1", context }), {
    due: false,
    reasons: [],
    endSession: false,
  });
});

test("should return failed with the code of a disk error the current context lets through", () => {
  const project = claudeProject();
  const fs = { readdirSync: () => { throw diskError("EACCES", "scandir"); } };
  assert.deepEqual(sessionContext({ ...project, fs }), { state: "failed", code: "EACCES" });
});

test("should throw an error without syscall instead of turning it into a state", () => {
  const project = claudeProject();
  const fs = { readdirSync: () => { throw Object.assign(new Error("internal defect"), { code: "ERR_INTERNAL_ASSERTION" }); } };
  assert.throws(() => sessionContext({ ...project, fs }), /internal defect/);
});

test("should give block-end with the block when the last todo of its level closes below the ceiling", () => {
  const context = measured(CONTEXT_CEILING_TOKENS - 1);
  assert.deepEqual(handoffDecision({ planText: planWith([["P1.1", "done"], ["P1.2", "done"], ["P2.1", "todo"]]), taskId: "P1.2", context }), {
    due: true,
    reasons: ["block-end"],
    block: "P1",
    endSession: false,
  });
});

test("should end the session at the block end when the context is not measured with a ceiling", () => {
  const unmeasured = [
    { state: "unavailable", reason: "no-usage-record" },
    { state: "ambiguous", files: ["/x/a.jsonl", "/x/b.jsonl"] },
    { state: "failed", code: "EACCES" },
    { ...measured(CONTEXT_CEILING_TOKENS - 1), ceiling: null },
  ];
  for (const context of unmeasured) {
    assert.deepEqual(handoffDecision({ planText: planWith([["P1.1", "done"], ["P1.2", "done"]]), taskId: "P1.2", context }), {
      due: true,
      reasons: ["block-end"],
      block: "P1",
      endSession: true,
    });
  }
});

test("should give no reason and no block while another task of the level is still todo below the ceiling", () => {
  const context = measured(CONTEXT_CEILING_TOKENS - 1);
  assert.deepEqual(handoffDecision({ planText: planWith([["P1.1", "todo"], ["P1.2", "done"]]), taskId: "P1.2", context }), {
    due: false,
    reasons: [],
    endSession: false,
  });
});

test("should give ceiling alone and no block when the ceiling is reached while the block stays open", () => {
  const context = measured(CONTEXT_CEILING_TOKENS);
  assert.deepEqual(handoffDecision({ planText: planWith([["P1.1", "todo"], ["P1.2", "done"]]), taskId: "P1.2", context }), {
    due: true,
    reasons: ["ceiling"],
    endSession: true,
  });
});

test("should give no ceiling reason when the engine has no ceiling", () => {
  const context = { ...measured(CONTEXT_CEILING_TOKENS), ceiling: null };
  assert.deepEqual(handoffDecision({ planText: planWith([["P1.1", "todo"], ["P1.2", "done"]]), taskId: "P1.2", context }), {
    due: false,
    reasons: [],
    endSession: false,
  });
});

test("should give both reasons in the spec order with the block when the block closes at the ceiling", () => {
  const context = measured(CONTEXT_CEILING_TOKENS);
  assert.deepEqual(handoffDecision({ planText: planWith([["P1.1", "done"], ["P1.2", "done"]]), taskId: "P1.2", context }), {
    due: true,
    reasons: ["block-end", "ceiling"],
    block: "P1",
    endSession: true,
  });
});

test("should give no ceiling for any state other than measured, however high the tokens", () => {
  const contexts = [
    { state: "ambiguous", files: ["/x/a.jsonl", "/x/b.jsonl"], tokens: CONTEXT_CEILING_TOKENS, ceiling: CONTEXT_CEILING_TOKENS },
    { state: "unavailable", reason: "no-usage-record", tokens: CONTEXT_CEILING_TOKENS, ceiling: CONTEXT_CEILING_TOKENS },
    { state: "failed", code: "EACCES" },
  ];
  for (const context of contexts) {
    assert.deepEqual(handoffDecision({ planText: planWith([["P1.1", "todo"], ["P1.2", "done"]]), taskId: "P1.2", context }), {
      due: false,
      reasons: [],
      endSession: false,
    });
  }
});

test("should not take a thrown null or a value without syscall for a disk error", () => {
  assert.equal(isDiskError(null), false);
  assert.equal(isDiskError({ code: "ERR_INVALID_ARG_TYPE" }), false);
  assert.equal(isDiskError({ code: "EACCES", syscall: "open" }), true);
});
