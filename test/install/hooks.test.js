import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { applyIdleCompactionPolicy, eventsFor, hookCommand, hookFilePath, HOOK_MARKER, removeHook, removeIdleCompaction, runtimeCommand, syncOwnedHooks, uninstallIdleCompaction, writeHook, writeIdleCompaction } from "../../src/install/hooks.js";
import { readIdleCompactionOwnership, writeIdleCompactionOwnership } from "../../src/plugins/registry.js";
import { ids as engineIds } from "../../src/engines/index.js";
import { tempDir } from "../../scripts/lib/tmp.mjs";

const diretorioTemporario = () => tempDir("mgr-hooks-");
const MGR = "/usr/local/bin/mgr";

const ler = (file) => JSON.parse(readFileSync(file, "utf8"));

const escreverSettings = (repo, engine, conteudo) => {
  const file = hookFilePath(engine, repo);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(conteudo, null, 2), "utf8");
  return file;
};

test("cada motor recebe o formato nativo dele, no arquivo project-local", () => {
  const repo = diretorioTemporario();

  const claude = ler(writeHook("claude-code", repo, { command: MGR }));
  assert.equal(hookFilePath("claude-code", repo), path.join(repo, ".claude", "settings.local.json"));
  assert.equal(claude.hooks.SessionStart[0].matcher, "startup");
  assert.equal(claude.hooks.SessionStart[0].hooks[0].command, hookCommand(MGR, "claude-code"));
  assert.equal(claude.version, undefined, "claude-code não usa envelope de versão");

  const copilot = ler(writeHook("copilot", repo, { command: MGR }));
  assert.equal(hookFilePath("copilot", repo), path.join(repo, ".github", "copilot", "settings.local.json"));
  assert.equal(copilot.version, 1, "copilot exige o envelope");
  assert.equal(copilot.hooks.sessionStart[0].bash, hookCommand(MGR, "copilot"));
  assert.equal(copilot.hooks.sessionStart[0].type, "command");
});

test("o comando gravado carrega o marcador de posse e o motor", () => {
  for (const engine of engineIds()) {
    const command = hookCommand(MGR, engine);
    assert.ok(command.includes(HOOK_MARKER), "sem marcador não há como provar posse");
    assert.ok(command.includes(`--hook ${engine}`));
  }
});

test("instalar duas vezes não duplica a entrada do MGR", () => {
  const repo = diretorioTemporario();
  writeHook("claude-code", repo, { command: MGR });
  const file = writeHook("claude-code", repo, { command: "/outro/caminho/mgr" });

  const entradas = ler(file).hooks.SessionStart;
  assert.equal(entradas.length, 2, "substitui, nunca acumula");
  assert.ok(entradas.every((entrada) => entrada.hooks[0].command.startsWith("/outro/caminho/mgr")), "o comando é atualizado");
});

test("conteúdo alheio do usuário é preservado ao instalar e ao remover", () => {
  const repo = diretorioTemporario();
  const original = {
    permissions: { allow: ["Bash(npm test)"] },
    hooks: {
      SessionStart: [{ matcher: "startup", hooks: [{ type: "command", command: "meu-script.sh" }] }],
      PostToolUse: [{ matcher: "Write", hooks: [{ type: "command", command: "formatar.sh" }] }],
    },
  };
  const file = escreverSettings(repo, "claude-code", original);

  writeHook("claude-code", repo, { command: MGR });
  const comMgr = ler(file);
  assert.deepEqual(comMgr.permissions, original.permissions, "chave alheia intacta");
  assert.deepEqual(comMgr.hooks.PostToolUse, original.hooks.PostToolUse, "outro evento intacto");
  assert.equal(comMgr.hooks.SessionStart.length, 3, "o hook do usuário continua ao lado");
  assert.equal(comMgr.hooks.SessionStart[0].hooks[0].command, "meu-script.sh", "e vem primeiro");

  removeHook("claude-code", repo);
  assert.deepEqual(ler(file), original, "remover devolve o arquivo exatamente ao que era");
});

test("arquivo criado pelo MGR é apagado ao remover; sem arquivo, remover é no-op", () => {
  const repo = diretorioTemporario();
  const file = writeHook("copilot", repo, { command: MGR });
  assert.ok(existsSync(file));

  removeHook("copilot", repo);
  assert.ok(!existsSync(file), "não sobra arquivo órfão com só o envelope");
  assert.equal(removeHook("copilot", repo), null, "remover de novo não quebra");
});

test("remover preserva o arquivo quando o usuário tem outras chaves", () => {
  const repo = diretorioTemporario();
  escreverSettings(repo, "copilot", { version: 1, model: "gpt-5" });
  const file = writeHook("copilot", repo, { command: MGR });

  removeHook("copilot", repo);
  assert.deepEqual(ler(file), { version: 1, model: "gpt-5" }, "só a entrada do MGR sai");
});

test("motor desconhecido é erro explícito", () => {
  const repo = diretorioTemporario();
  assert.throws(() => writeHook("cursor", repo, { command: MGR }), /invalid engine for session hook/);
  assert.throws(() => hookFilePath("cursor", repo), /invalid engine for session hook/);
});

test("should give both engines the same runtime command under .mgr-core/runtime", () => {
  const root = path.join(path.sep, "work", "proj");
  const command = runtimeCommand("project", root);

  assert.equal(command, `node "${path.join(root, ".mgr-core", "runtime", "bin", "mgr-runtime.js")}"`);
  for (const engine of ["claude-code", "copilot"]) {
    const written = readFileSync(writeHook(engine, diretorioTemporario(), { command }), "utf8");
    assert.ok(written.includes(path.join(root, ".mgr-core", "runtime", "bin", "mgr-runtime.js")), engine);
  }
});

test("should write detect --hook and the ownership marker when the command comes from runtimeCommand", () => {
  for (const engine of ["claude-code", "copilot"]) {
    const repo = diretorioTemporario();
    const runtime = runtimeCommand("project", repo);

    const written = readFileSync(writeHook(engine, repo, { command: runtime }), "utf8");

    assert.ok(written.includes(`detect --hook ${engine}`), engine);
    assert.ok(written.includes(`# ${HOOK_MARKER}`), engine);
    assert.ok(written.includes("mgr-runtime.js"), engine);
  }
});

const CLAUDE = "claude-code";

const startupJson = (command) => JSON.stringify({ matcher: "startup", hooks: [{ type: "command", command: `${command} detect --hook claude-code # ${HOOK_MARKER}` }] });
const sessionStartOf = (repo) => ler(hookFilePath(CLAUDE, repo)).hooks.SessionStart;
const resumeOf = (entries) => entries.filter((entry) => entry.matcher === "resume|fork");
const startupOf = (entries) => entries.filter((entry) => entry.matcher === "startup");

test("should write the resume entry next to the startup entry in SessionStart", () => {
  const repo = diretorioTemporario();

  writeHook(CLAUDE, repo, { command: MGR });

  const entries = sessionStartOf(repo);
  assert.equal(entries.length, 2);
  assert.deepEqual(resumeOf(entries), [{
    matcher: "resume|fork",
    hooks: [{ type: "command", command: `${MGR} resume-notice --hook claude-code # ${HOOK_MARKER}`, timeout: 15 }],
  }]);
});

test("should keep the startup entry byte for byte identical to the previous format", () => {
  const repo = diretorioTemporario();

  writeHook(CLAUDE, repo, { command: MGR });

  assert.equal(JSON.stringify(startupOf(sessionStartOf(repo))[0]), startupJson(MGR));
});

test("should not duplicate either entry on a second write", () => {
  const repo = diretorioTemporario();
  writeHook(CLAUDE, repo, { command: MGR });
  const before = readFileSync(hookFilePath(CLAUDE, repo), "utf8");

  writeHook(CLAUDE, repo, { command: MGR });

  assert.equal(readFileSync(hookFilePath(CLAUDE, repo), "utf8"), before);
});

test("should keep owning a single MGR entry of an event by its marker when its matcher was edited", () => {
  const repo = diretorioTemporario();
  writeHook(CLAUDE, repo, { command: MGR });
  const file = hookFilePath(CLAUDE, repo);
  const edited = JSON.parse(readFileSync(file, "utf8"));
  edited.hooks.PreCompact[0].matcher = "manual";
  writeFileSync(file, JSON.stringify(edited, null, 2));

  writeHook(CLAUDE, repo, { command: MGR });

  assert.equal(JSON.parse(readFileSync(file, "utf8")).hooks.PreCompact.length, 1);
});

test("should replace only the matching entry command and never one for the other", () => {
  const repo = diretorioTemporario();
  writeHook(CLAUDE, repo, { command: MGR });

  writeHook(CLAUDE, repo, { command: "/novo/mgr" });

  const entries = sessionStartOf(repo);
  assert.equal(startupOf(entries).length, 1);
  assert.equal(resumeOf(entries).length, 1);
  assert.ok(startupOf(entries)[0].hooks[0].command.startsWith("/novo/mgr detect"));
  assert.ok(resumeOf(entries)[0].hooks[0].command.startsWith("/novo/mgr resume-notice"));
});

test("should keep a foreign entry in SessionStart byte for byte on write and removal", () => {
  const repo = diretorioTemporario();
  const foreign = { matcher: "resume|fork", hooks: [{ type: "command", command: "meu-resume.sh" }] };
  const file = escreverSettings(repo, CLAUDE, { hooks: { SessionStart: [foreign] } });

  writeHook(CLAUDE, repo, { command: MGR });
  assert.deepEqual(ler(file).hooks.SessionStart[0], foreign);
  assert.equal(ler(file).hooks.SessionStart.length, 3);

  removeHook(CLAUDE, repo);
  assert.deepEqual(ler(file), { hooks: { SessionStart: [foreign] } });
});

test("should remove both owned entries and delete the file the MGR created", () => {
  const repo = diretorioTemporario();
  const file = writeHook(CLAUDE, repo, { command: MGR });

  removeHook(CLAUDE, repo);

  assert.equal(existsSync(file), false);
});

test("should keep a file holding idleCompaction when both owned entries are removed", () => {
  const repo = diretorioTemporario();
  writeHook(CLAUDE, repo, { command: MGR });
  writeIdleCompaction(CLAUDE, repo);

  removeHook(CLAUDE, repo);

  assert.deepEqual(ler(hookFilePath(CLAUDE, repo)), { idleCompaction: false });
});

test("should give copilot no resume entry and keep its startup entry unchanged", () => {
  const repo = diretorioTemporario();

  const copilot = ler(writeHook("copilot", repo, { command: MGR }));

  assert.equal(copilot.hooks.sessionStart.length, 1);
  assert.equal(copilot.hooks.sessionStart[0].bash, hookCommand(MGR, "copilot"));
  assert.equal(JSON.stringify(copilot).includes("resume-notice"), false);
});

test("should write idleCompaction false and create the file when the policy is disable and the file is absent", () => {
  const repo = diretorioTemporario();

  const result = writeIdleCompaction(CLAUDE, repo);

  assert.equal(result.outcome, "written");
  assert.deepEqual(ler(hookFilePath(CLAUDE, repo)), { idleCompaction: false });
});

test("should write idleCompaction and keep other keys when the key is absent", () => {
  const repo = diretorioTemporario();
  escreverSettings(repo, CLAUDE, { theme: "dark", hooks: { Stop: [{ foreign: true }] } });

  const result = writeIdleCompaction(CLAUDE, repo);

  assert.equal(result.outcome, "written");
  assert.deepEqual(ler(hookFilePath(CLAUDE, repo)), { theme: "dark", hooks: { Stop: [{ foreign: true }] }, idleCompaction: false });
});

test("should keep a user value true untouched", () => {
  const repo = diretorioTemporario();
  const file = escreverSettings(repo, CLAUDE, { idleCompaction: true });
  const before = readFileSync(file, "utf8");

  const result = writeIdleCompaction(CLAUDE, repo);

  assert.equal(result.outcome, "kept-user-value");
  assert.equal(readFileSync(file, "utf8"), before);
});

test("should keep a user value false untouched", () => {
  const repo = diretorioTemporario();
  const file = escreverSettings(repo, CLAUDE, { idleCompaction: false });
  const before = readFileSync(file, "utf8");

  const result = writeIdleCompaction(CLAUDE, repo);

  assert.equal(result.outcome, "kept-user-value");
  assert.equal(readFileSync(file, "utf8"), before);
});

test("should report not-applicable for an engine without idleCompaction on write and removal", () => {
  const repo = diretorioTemporario();

  assert.equal(writeIdleCompaction("copilot", repo).outcome, "not-applicable");
  assert.equal(removeIdleCompaction("copilot", repo, true).outcome, "not-applicable");
  assert.equal(existsSync(hookFilePath("copilot", repo)), false);
});

test("should be idempotent on a second write", () => {
  const repo = diretorioTemporario();
  writeIdleCompaction(CLAUDE, repo);
  const before = readFileSync(hookFilePath(CLAUDE, repo), "utf8");

  const result = writeIdleCompaction(CLAUDE, repo);

  assert.equal(result.outcome, "kept-user-value");
  assert.equal(readFileSync(hookFilePath(CLAUDE, repo), "utf8"), before);
});

test("should throw on malformed settings when writing and removing", () => {
  const repo = diretorioTemporario();
  const file = hookFilePath(CLAUDE, repo);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, "{ not json", "utf8");

  assert.throws(() => writeIdleCompaction(CLAUDE, repo), /JSON/i);
  assert.throws(() => removeIdleCompaction(CLAUDE, repo, true), /JSON/i);
  assert.equal(readFileSync(file, "utf8"), "{ not json");
});

test("should remove the owned key and keep other keys byte for byte", () => {
  const repo = diretorioTemporario();
  escreverSettings(repo, CLAUDE, { theme: "dark", idleCompaction: false });

  const result = removeIdleCompaction(CLAUDE, repo, true);

  assert.equal(result.outcome, "removed");
  assert.deepEqual(ler(hookFilePath(CLAUDE, repo)), { theme: "dark" });
});

test("should delete the file when the owned key was the only content", () => {
  const repo = diretorioTemporario();
  writeIdleCompaction(CLAUDE, repo);

  const result = removeIdleCompaction(CLAUDE, repo, true);

  assert.equal(result.outcome, "removed");
  assert.equal(existsSync(hookFilePath(CLAUDE, repo)), false);
});

test("should not remove the key when the MGR does not own it", () => {
  const repo = diretorioTemporario();
  const file = escreverSettings(repo, CLAUDE, { idleCompaction: false });
  const before = readFileSync(file, "utf8");

  for (const owned of [false, undefined]) {
    assert.equal(removeIdleCompaction(CLAUDE, repo, owned).outcome, "not-owned");
  }
  assert.equal(readFileSync(file, "utf8"), before);
});

test("should not remove an owned key whose value the user changed to true", () => {
  const repo = diretorioTemporario();
  const file = escreverSettings(repo, CLAUDE, { idleCompaction: true });
  const before = readFileSync(file, "utf8");

  assert.equal(removeIdleCompaction(CLAUDE, repo, true).outcome, "not-owned");
  assert.equal(readFileSync(file, "utf8"), before);
});

test("should report absent when the file or the key does not exist", () => {
  const repo = diretorioTemporario();
  assert.equal(removeIdleCompaction(CLAUDE, repo, true).outcome, "absent");

  escreverSettings(repo, CLAUDE, { theme: "dark" });
  assert.equal(removeIdleCompaction(CLAUDE, repo, true).outcome, "absent");
  assert.deepEqual(ler(hookFilePath(CLAUDE, repo)), { theme: "dark" });
});

test("should rewrite a startup entry whose matcher was edited without adding a second startup entry", () => {
  const repo = diretorioTemporario();
  writeHook(CLAUDE, repo, { command: MGR });
  const file = hookFilePath(CLAUDE, repo);
  const edited = ler(file);
  edited.hooks.SessionStart[0].matcher = "startup|clear";
  writeFileSync(file, JSON.stringify(edited, null, 2));

  writeHook(CLAUDE, repo, { command: "/new/mgr" });

  const entries = sessionStartOf(repo);
  assert.equal(entries.length, 2);
  assert.equal(entries.filter((entry) => entry.matcher === "startup|clear").length, 0);
  assert.equal(startupOf(entries).length, 1);
  assert.equal(resumeOf(entries).length, 1);
  assert.ok(startupOf(entries)[0].hooks[0].command.startsWith("/new/mgr detect"));
});

const guardEntry = (command) => ({
  matcher: "Agent",
  hooks: [{ type: "command", command: `${command} handoff-guard --hook claude-code # ${HOOK_MARKER}`, timeout: 15 }],
});
const preToolUseOf = (repo) => ler(hookFilePath(CLAUDE, repo)).hooks.PreToolUse;

test("should write the hand-off guard entry in PreToolUse for claude-code", () => {
  const repo = diretorioTemporario();

  writeHook(CLAUDE, repo, { command: MGR });

  assert.deepEqual(preToolUseOf(repo), [guardEntry(MGR)]);
});

test("should write no pre-commission entry when the descriptor does not declare the event", () => {
  const descriptor = {
    hookEvents: { sessionStart: "OnStart" },
    hookMatchers: { sessionStart: null, preCommission: "Agent" },
    hookTimeouts: { sessionStart: null, preCommission: 15 },
    compaction: { event: null },
  };

  const entries = eventsFor(descriptor, "desk", "CMD");

  assert.deepEqual(entries.map(({ event }) => event), ["OnStart"]);
  assert.equal(entries.some(({ command }) => command.includes("handoff-guard")), false);
});

test("should give copilot no hand-off guard entry", () => {
  const repo = diretorioTemporario();

  const written = readFileSync(writeHook("copilot", repo, { command: MGR }), "utf8");

  assert.equal(written.includes("handoff-guard"), false);
});

test("should add the hand-off guard entry on update to an install that lacked it", () => {
  const repo = diretorioTemporario();
  writeHook(CLAUDE, repo, { command: MGR });
  const file = hookFilePath(CLAUDE, repo);
  const previous = ler(file);
  delete previous.hooks.PreToolUse;
  writeFileSync(file, JSON.stringify(previous, null, 2), "utf8");

  const result = syncOwnedHooks(CLAUDE, repo, { command: MGR });

  assert.deepEqual(result.added, ["PreToolUse"]);
  assert.deepEqual(preToolUseOf(repo), [guardEntry(MGR)]);
});

test("should remove only the MGR entry from PreToolUse on uninstall", () => {
  const repo = diretorioTemporario();
  const foreign = { matcher: "Agent", hooks: [{ type: "command", command: "my-guard.sh" }] };
  const file = escreverSettings(repo, CLAUDE, { hooks: { PreToolUse: [foreign] } });
  writeHook(CLAUDE, repo, { command: MGR });
  assert.deepEqual(preToolUseOf(repo), [foreign, guardEntry(MGR)]);

  removeHook(CLAUDE, repo);

  assert.deepEqual(ler(file), { hooks: { PreToolUse: [foreign] } });
});

const coreOf = (repo) => path.join(repo, ".mgr-core");

const recordEvents = () => {
  const events = [];
  return { events, announce: ({ phase, target, action, ...rest }) => events.push(`${phase}:${target}:${action}${rest.fileDeleted ? ":file" : ""}`) };
};

const applyPolicy = (repo, policy, hooksOwned, announce) =>
  applyIdleCompactionPolicy({ engine: CLAUDE, repo, coreDir: coreOf(repo), policy, hooksOwned, announce });

test("should report no-hooks and write nothing when the policy is disable and the hooks are not owned", () => {
  const repo = diretorioTemporario();
  const { events, announce } = recordEvents();

  const result = applyPolicy(repo, "disable", false, announce);

  assert.equal(result.outcome, "no-hooks");
  assert.equal(existsSync(hookFilePath(CLAUDE, repo)), false);
  assert.equal(readIdleCompactionOwnership(coreOf(repo)), false);
  assert.deepEqual(events, []);
});

test("should write the key, record the ownership and announce each change before and after", () => {
  const repo = diretorioTemporario();
  const { events, announce } = recordEvents();

  const result = applyPolicy(repo, "disable", true, announce);

  assert.equal(result.outcome, "written");
  assert.deepEqual(ler(hookFilePath(CLAUDE, repo)), { idleCompaction: false });
  assert.equal(readIdleCompactionOwnership(coreOf(repo)), true);
  assert.deepEqual(events, ["before:key:write", "after:key:write", "before:ownership:write", "after:ownership:write"]);
});

test("should report already-written and change nothing when the MGR wrote the key itself", () => {
  const repo = diretorioTemporario();
  applyPolicy(repo, "disable", true);
  const before = readFileSync(hookFilePath(CLAUDE, repo), "utf8");
  const { events, announce } = recordEvents();

  const result = applyPolicy(repo, "disable", true, announce);

  assert.equal(result.outcome, "already-written");
  assert.equal(readFileSync(hookFilePath(CLAUDE, repo), "utf8"), before);
  assert.deepEqual(events, []);
});

test("should report kept-user-value and record no ownership when the user set the key", () => {
  const repo = diretorioTemporario();
  escreverSettings(repo, CLAUDE, { idleCompaction: false });
  const { events, announce } = recordEvents();

  const result = applyPolicy(repo, "disable", true, announce);

  assert.equal(result.outcome, "kept-user-value");
  assert.equal(readIdleCompactionOwnership(coreOf(repo)), false);
  assert.deepEqual(events, []);
});

test("should report kept-user-value when the ownership is recorded but the value was changed", () => {
  const repo = diretorioTemporario();
  escreverSettings(repo, CLAUDE, { idleCompaction: true });
  writeIdleCompactionOwnership(coreOf(repo), true);

  assert.equal(applyPolicy(repo, "disable", true).outcome, "kept-user-value");
});

test("should remove the owned key and clear the ownership under keep, announcing each change", () => {
  const repo = diretorioTemporario();
  escreverSettings(repo, CLAUDE, { theme: "dark", idleCompaction: false });
  writeIdleCompactionOwnership(coreOf(repo), true);
  const { events, announce } = recordEvents();

  const result = applyPolicy(repo, "keep", false, announce);

  assert.equal(result.outcome, "removed");
  assert.equal(result.fileDeleted, false);
  assert.deepEqual(ler(hookFilePath(CLAUDE, repo)), { theme: "dark" });
  assert.equal(readIdleCompactionOwnership(coreOf(repo)), false);
  assert.deepEqual(events, ["before:key:remove", "after:key:remove", "before:ownership:remove", "after:ownership:remove"]);
});

test("should flag the deleted file when the removed key was the only content", () => {
  const repo = diretorioTemporario();
  applyPolicy(repo, "disable", true);
  const { events, announce } = recordEvents();

  const result = applyPolicy(repo, "keep", true, announce);

  assert.equal(result.outcome, "removed");
  assert.equal(result.fileDeleted, true);
  assert.equal(existsSync(hookFilePath(CLAUDE, repo)), false);
  assert.deepEqual(events, ["before:key:remove:file", "after:key:remove:file", "before:ownership:remove", "after:ownership:remove"]);
});

test("should report not-owned under keep when the ownership is not recorded", () => {
  const repo = diretorioTemporario();
  const file = escreverSettings(repo, CLAUDE, { idleCompaction: false });
  const before = readFileSync(file, "utf8");
  const { events, announce } = recordEvents();

  const result = applyPolicy(repo, "keep", true, announce);

  assert.equal(result.outcome, "not-owned");
  assert.equal(readFileSync(file, "utf8"), before);
  assert.deepEqual(events, []);
});

test("should report absent under keep when the key is not in the file", () => {
  const repo = diretorioTemporario();
  escreverSettings(repo, CLAUDE, { theme: "dark" });

  assert.equal(applyPolicy(repo, "keep", true).outcome, "absent");
});

test("should report not-applicable for an engine without idleCompaction under either policy", () => {
  const repo = diretorioTemporario();

  for (const policy of ["disable", "keep"]) {
    const result = applyIdleCompactionPolicy({ engine: "copilot", repo, coreDir: coreOf(repo), policy, hooksOwned: true });
    assert.equal(result.outcome, "not-applicable");
  }
  assert.equal(existsSync(hookFilePath("copilot", repo)), false);
});

test("should remove the owned key on uninstall and clear the ownership", () => {
  const repo = diretorioTemporario();
  writeHook(CLAUDE, repo, { command: MGR });
  applyPolicy(repo, "disable", true);
  const { events, announce } = recordEvents();

  const results = uninstallIdleCompaction({ engines: [CLAUDE, "copilot"], repo, coreDir: coreOf(repo), announce });

  assert.deepEqual(results.map(({ outcome }) => outcome), ["removed", "not-applicable"]);
  assert.equal("idleCompaction" in ler(hookFilePath(CLAUDE, repo)), false);
  assert.equal(readIdleCompactionOwnership(coreOf(repo)), false);
  assert.deepEqual(events, ["before:key:remove", "after:key:remove", "before:ownership:remove", "after:ownership:remove"]);
});

test("should clear a stale ownership on uninstall when the key is already gone", () => {
  const repo = diretorioTemporario();
  writeIdleCompactionOwnership(coreOf(repo), true);
  const { events, announce } = recordEvents();

  const results = uninstallIdleCompaction({ engines: [CLAUDE], repo, coreDir: coreOf(repo), announce });

  assert.deepEqual(results.map(({ outcome }) => outcome), ["absent"]);
  assert.equal(readIdleCompactionOwnership(coreOf(repo)), false);
  assert.deepEqual(events, ["before:ownership:remove", "after:ownership:remove"]);
});

test("should leave a user-set key and announce nothing on uninstall", () => {
  const repo = diretorioTemporario();
  escreverSettings(repo, CLAUDE, { idleCompaction: false });
  const { events, announce } = recordEvents();

  const results = uninstallIdleCompaction({ engines: [CLAUDE], repo, coreDir: coreOf(repo), announce });

  assert.deepEqual(results.map(({ outcome }) => outcome), ["not-owned"]);
  assert.deepEqual(ler(hookFilePath(CLAUDE, repo)), { idleCompaction: false });
  assert.deepEqual(events, []);
});
