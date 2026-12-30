import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { planOwnedHooks, rewriteOwnedHooks, syncOwnedHooks } from "../../src/install/hooks.js";
import { tempDir } from "../../scripts/lib/tmp.mjs";

const COMANDO = 'node "/projeto/.claude/skills/_shared/mgr/bin/mgr-runtime.js"';

function comArquivo(hooks, fn) {
  const repo = tempDir("mgr-hooks-sync-");
  try {
    mkdirSync(path.join(repo, ".claude"), { recursive: true });
    writeFileSync(path.join(repo, ".claude", "settings.local.json"), JSON.stringify({ hooks }, null, 2) + "\n", "utf8");
    fn(repo);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}

const entrada = (comando) => ({ matcher: "startup", hooks: [{ type: "command", command: comando, timeout: 5 }] });

const resumeEntry = (comando) => ({ matcher: "resume|fork", hooks: [{ type: "command", command: comando, timeout: 15 }] });
const CURRENT_RESUME = `${COMANDO} resume-notice --hook claude-code # mgr-session-hook`;
const guarda = { matcher: "Agent", hooks: [{ type: "command", command: `${COMANDO} handoff-guard --hook claude-code # mgr-session-hook`, timeout: 15 }] };

test("should report no rewritten event when the MGR command is already the current one", () => {
  const atual = `${COMANDO} detect --hook claude-code # mgr-session-hook`;
  const compactacao = { matcher: "manual|auto", hooks: [{ type: "command", command: `${COMANDO} precompact --hook claude-code # mgr-session-hook`, timeout: 15 }] };
  comArquivo({ SessionStart: [entrada(atual), resumeEntry(CURRENT_RESUME)], PreCompact: [compactacao], PreToolUse: [guarda] }, (repo) => {
    const result = syncOwnedHooks("claude-code", repo, { command: COMANDO });
    assert.equal(result.outcome, "synced");
    assert.deepEqual(result.rewritten, [], "instalação já convergida não tem linha de diferença (X-23)");
    assert.deepEqual(result.added, []);
  });
});

test("should leave the file byte for byte untouched when nothing changes, whatever its formatting", () => {
  const atual = `${COMANDO} detect --hook claude-code # mgr-session-hook`;
  const compactacao = { matcher: "manual|auto", hooks: [{ type: "command", command: `${COMANDO} precompact --hook claude-code # mgr-session-hook`, timeout: 15 }] };
  const sessao = [entrada(atual), resumeEntry(CURRENT_RESUME)];
  comArquivo({ SessionStart: sessao, PreCompact: [compactacao], PreToolUse: [guarda] }, (repo) => {
    const file = path.join(repo, ".claude", "settings.local.json");
    writeFileSync(file, JSON.stringify({ hooks: { SessionStart: sessao, PreCompact: [compactacao], PreToolUse: [guarda] } }), "utf8");
    const before = readFileSync(file);
    assert.deepEqual(planOwnedHooks("claude-code", repo, { command: COMANDO }), { added: [], rewrite: [] });
    const result = syncOwnedHooks("claude-code", repo, { command: COMANDO });
    assert.deepEqual(result, { outcome: "synced", file, added: [], rewritten: [] });
    assert.ok(readFileSync(file).equals(before), "o arquivo não pode ser regravado quando nada muda (X-25)");
  });
});

test("should plan the rewrite of the events whose command will change, without writing", () => {
  comArquivo({ SessionStart: [entrada('node "/old/mgr.js" detect --hook claude-code # mgr-session-hook')] }, (repo) => {
    const file = path.join(repo, ".claude", "settings.local.json");
    const before = readFileSync(file);
    assert.deepEqual(planOwnedHooks("claude-code", repo, { command: COMANDO }), { added: ["SessionStart", "PreCompact", "PreToolUse"], rewrite: ["SessionStart"] });
    assert.deepEqual(planOwnedHooks("claude-code", repo), { added: ["SessionStart", "PreCompact", "PreToolUse"], rewrite: [] }, "sem command não há o que reescrever");
    assert.ok(readFileSync(file).equals(before), "o cálculo não escreve");
  });
});

test("should report the rewritten event when the MGR command changed", () => {
  comArquivo({ SessionStart: [entrada('node "/old/mgr.js" detect --hook claude-code # mgr-session-hook')] }, (repo) => {
    const result = syncOwnedHooks("claude-code", repo, { command: COMANDO });
    assert.deepEqual(result.rewritten, ["SessionStart"]);
  });
});

const readSessionStart = (repo) => JSON.parse(readFileSync(path.join(repo, ".claude", "settings.local.json"), "utf8")).hooks.SessionStart;

test("should add the resume entry to a file that only has the startup entry", () => {
  const atual = `${COMANDO} detect --hook claude-code # mgr-session-hook`;
  comArquivo({ SessionStart: [entrada(atual)] }, (repo) => {
    const result = syncOwnedHooks("claude-code", repo, { command: COMANDO });
    assert.deepEqual(result.added, ["SessionStart", "PreCompact", "PreToolUse"]);
    assert.deepEqual(readSessionStart(repo), [entrada(atual), resumeEntry(CURRENT_RESUME)]);
  });
});

test("should rewrite the command of both SessionStart entries without crossing them", () => {
  const oldStartup = 'node "/old/mgr.js" detect --hook claude-code # mgr-session-hook';
  const oldResume = 'node "/old/mgr.js" resume-notice --hook claude-code # mgr-session-hook';
  comArquivo({ SessionStart: [entrada(oldStartup), resumeEntry(oldResume)] }, (repo) => {
    const result = syncOwnedHooks("claude-code", repo, { command: COMANDO });
    assert.deepEqual(result.rewritten, ["SessionStart"]);
    assert.deepEqual(readSessionStart(repo), [
      entrada(`${COMANDO} detect --hook claude-code # mgr-session-hook`),
      resumeEntry(CURRENT_RESUME),
    ]);
  });
});

test("should keep a foreign SessionStart entry byte for byte when syncing", () => {
  const foreign = { matcher: "resume|fork", hooks: [{ type: "command", command: "meu-resume.sh" }] };
  const antiga = 'node "/old/mgr.js" detect --hook claude-code # mgr-session-hook';
  comArquivo({ SessionStart: [foreign, entrada(antiga)] }, (repo) => {
    syncOwnedHooks("claude-code", repo, { command: COMANDO });
    const entradas = readSessionStart(repo);
    assert.deepEqual(entradas[0], foreign);
    assert.equal(entradas.length, 3);
    assert.deepEqual(entradas.filter((item) => item.matcher === "resume|fork").length, 2);
  });
});

test("should rewrite owned entries with rewriteOwnedHooks without creating or crossing the other", () => {
  const oldResume = 'node "/old/mgr.js" resume-notice --hook claude-code # mgr-session-hook';
  comArquivo({ SessionStart: [resumeEntry(oldResume)] }, (repo) => {
    const result = rewriteOwnedHooks("claude-code", repo, { command: COMANDO });
    assert.deepEqual(result.events, ["SessionStart"]);
    assert.deepEqual(readSessionStart(repo), [resumeEntry(CURRENT_RESUME)]);
  });
});

test("should rewrite a startup entry with an edited matcher without adding a second startup entry", () => {
  const oldStartup = 'node "/old/mgr.js" detect --hook claude-code # mgr-session-hook';
  const edited = { ...entrada(oldStartup), matcher: "startup|clear" };
  comArquivo({ SessionStart: [edited, resumeEntry(CURRENT_RESUME)] }, (repo) => {
    const result = syncOwnedHooks("claude-code", repo, { command: COMANDO });
    assert.deepEqual(result.rewritten, ["SessionStart"]);
    assert.deepEqual(readSessionStart(repo), [
      { ...edited, hooks: [{ type: "command", command: `${COMANDO} detect --hook claude-code # mgr-session-hook`, timeout: 5 }] },
      resumeEntry(CURRENT_RESUME),
    ]);
  });
});

test("should keep a resume entry with an edited matcher in the resume slot and add no second resume entry", () => {
  const oldResume = 'node "/old/mgr.js" resume-notice --hook claude-code # mgr-session-hook';
  const edited = { ...resumeEntry(oldResume), matcher: "resume|fork|clear" };
  comArquivo({ SessionStart: [edited] }, (repo) => {
    syncOwnedHooks("claude-code", repo, { command: COMANDO });
    const entries = readSessionStart(repo);
    assert.equal(entries.filter((item) => item.matcher === "resume|fork|clear").length, 1);
    assert.equal(entries.filter((item) => item.matcher === "resume|fork").length, 0);
    assert.match(entries.find((item) => item.matcher === "resume|fork|clear").hooks[0].command, /resume-notice --hook claude-code/);
    assert.equal(entries.filter((item) => item.matcher === "startup").length, 1);
  });
});

test("should sync an old install holding only an edited startup entry and no PreCompact", () => {
  const edited = { ...entrada('node "/old/mgr.js" detect --hook claude-code # mgr-session-hook'), matcher: "startup|clear" };
  comArquivo({ SessionStart: [edited] }, (repo) => {
    const result = syncOwnedHooks("claude-code", repo, { command: COMANDO });
    assert.equal(result.outcome, "synced");
    assert.deepEqual(result.added, ["SessionStart", "PreCompact", "PreToolUse"]);
    assert.equal(readSessionStart(repo).filter((item) => item.matcher === "startup|clear").length, 1);
    assert.equal(readSessionStart(repo).filter((item) => item.matcher === "startup").length, 0);
  });
});
