import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { getMessages } from "../../src/core/messages.js";
import { CONSERVATIVE_COMPACTION_POINT, TASK_MARGIN_TOKENS } from "../../src/session/context-ceiling.js";
import { claudeProjectDir, usage } from "./cost-project.js";
import { tempDir } from "../../scripts/lib/tmp.mjs";

export const PLAN_PATH = "specs/x/04-plan.md";
export const LOG_PATH = "specs/x/05-execution.md";
export const HANDOFF_PATH = "specs/x/.handoff.md";
export const CEILING = CONSERVATIVE_COMPACTION_POINT - TASK_MARGIN_TOKENS;

export const completeLog = (title) => `<!-- mgr-execution-format: 1 -->\n# Log\n\n## P0.1 — ${title}\n- **files:** a.js\n- **review:** independent · mgr-review · 0 standards · 0 spec\n\n`
  + "## Custo de comissão\n\n| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |\n|---|---|---|---|---|---|---|---|\n"
  + "| P0.1 | orquestrador | opus | — | — | — | decisao | 10 |\n";

export const handoffStateLines = (languageMessages) => [
  languageMessages.specDoneHandoffStateWriting(HANDOFF_PATH),
  languageMessages.specDoneHandoffStateWritten(HANDOFF_PATH),
];

export const specDoneProject = ({ prefix, plan, log, prepare = () => {} }) => {
  const root = tempDir(prefix);
  mkdirSync(path.join(root, "specs", "x"), { recursive: true });
  writeFileSync(path.join(root, PLAN_PATH), plan);
  writeFileSync(path.join(root, LOG_PATH), log);
  prepare(root);
  return root;
};

export const writeManifest = (root, manifest) => {
  mkdirSync(path.join(root, ".mgr-core"), { recursive: true });
  writeFileSync(path.join(root, ".mgr-core", "manifest.json"), manifest);
};

export const transcriptDir = (home, root) => claudeProjectDir(path.join(home, ".claude"), root);

const transcriptLine = (id, tokens, model) => JSON.stringify({
  type: "assistant",
  timestamp: "2026-12-11T10:00:00Z",
  message: { id, model, usage: usage(0, tokens, 0, 1) },
});

export const addTranscripts = (dir, transcripts, model) => {
  mkdirSync(dir, { recursive: true });
  transcripts.forEach(({ name, tokens, ageMs = 0 }) => {
    const file = path.join(dir, name);
    writeFileSync(file, `${transcriptLine(name, tokens, model)}\n`);
    const time = new Date(Date.now() - ageMs);
    utimesSync(file, time, time);
  });
};

export const commandRunner = (home) => (command, root, positional, flags = {}, onOut = () => {}, languageMessages = getMessages("en"), extra = {}) => {
  const out = [];
  const err = [];
  const io = {
    out: (line) => {
      out.push(line);
      onOut(line);
    },
    err: (line) => err.push(line),
    style: { dim: (text) => text },
  };
  const exitCode = command({ root, cwd: root, flags, positional, io, M: languageMessages, home, env: {}, ...extra });
  return { exitCode, out, err };
};
