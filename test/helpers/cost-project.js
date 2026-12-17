import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tempDir } from "../../scripts/lib/tmp.mjs";

export const COST_LOG_PATH = "specs/x/05-execution.md";
export const COST_MARKER = "mgr-commission: x P0.1 review 1";
export const COST_REVIEW_ROW = "| P0.1 | mgr-review | opus | high | 2 | 300 | 5 | 27 | forma | — |";

const COST_PLAN = [
  "<!-- mgr-plan-format: 1 -->",
  "# Plan",
  "",
  "### P0.1 — First",
  "- **priority:** P0",
  "- **depends_on:** []",
  "- **files:** [a.js]",
  "- **artifact:** a",
  "- **done_when:** b",
  "- **determined:** forma",
  "- **status:** todo",
  "",
  "### P0.2 — Second",
  "- **priority:** P0",
  "- **depends_on:** [P0.1]",
  "- **files:** [b.js]",
  "- **artifact:** c",
  "- **done_when:** d",
  "- **status:** todo",
  "",
  "### P0.3 — Third",
  "- **priority:** P0",
  "- **depends_on:** []",
  "- **files:** [c.js]",
  "- **artifact:** e",
  "- **done_when:** f",
  "- **determined:** bogus",
  "- **status:** todo",
  "",
].join("\n");

export const COST_HEADER = "| task | agent | model | effort | turns | cache read | cache created | output | determined | lines |";
export const COST_LOG = [
  "<!-- mgr-execution-format: 2 -->",
  "# Log",
  "",
  "## Custo de comissão",
  "",
  COST_HEADER,
  "|---|---|---|---|---|---|---|---|---|---|",
  "| P0.0 | mgr-task | sonnet | high | 1 | 2 | 3 | 4 | forma | 5 |",
  "",
].join("\n");

const CONFIG = {
  agents: {
    review: { model: { "claude-code": "opus" }, effort: "high" },
    execution: { model: { "claude-code": "sonnet" }, effort: "high" },
  },
};

export const usage = (input, cacheRead, cacheCreate, output) => ({
  input_tokens: input,
  cache_read_input_tokens: cacheRead,
  cache_creation_input_tokens: cacheCreate,
  output_tokens: output,
});

export const costUserLine = (marker) => JSON.stringify({ type: "user", message: { role: "user", content: `${marker}\n\nReview the diff.` } });
export const assistantLine = (id, usageValue, timestamp = "2026-12-01T10:00:00Z") =>
  JSON.stringify({ type: "assistant", timestamp, message: { id, usage: usageValue } });

export const COST_TRANSCRIPT = [
  costUserLine(COST_MARKER),
  assistantLine("m1", usage(1, 100, 5, 7)),
  assistantLine("m1", usage(1, 100, 5, 7)),
  assistantLine("m2", usage(1, 200, 0, 20)),
].join("\n");

export const claudeProjectDir = (base, root) => path.join(base, "projects", root.replace(/[^A-Za-z0-9]/g, "-"));

export const addSubagent = (dir, session, name, text) => {
  mkdirSync(path.join(dir, session, "subagents"), { recursive: true });
  writeFileSync(path.join(dir, session, "subagents", name), text);
};

export const setupCostProject = ({ engines = ["claude-code"], log = COST_LOG, transcript = COST_TRANSCRIPT, withoutLog = false, withoutTranscript = false } = {}) => {
  const root = tempDir("mgr-cost-project-");
  const home = tempDir("mgr-cost-project-home-");
  mkdirSync(path.join(root, "specs", "x"), { recursive: true });
  writeFileSync(path.join(root, "specs", "x", "04-plan.md"), COST_PLAN);
  if (!withoutLog) writeFileSync(path.join(root, COST_LOG_PATH), log);
  mkdirSync(path.join(root, ".mgr-core"), { recursive: true });
  writeFileSync(path.join(root, ".mgr-core", "manifest.json"), JSON.stringify({ engines }));
  writeFileSync(path.join(root, ".mgr-core", "config.json"), JSON.stringify(CONFIG));
  if (!withoutTranscript) addSubagent(claudeProjectDir(path.join(home, ".claude"), root), "session-a", "agent-1.jsonl", transcript);
  return { root, home };
};
