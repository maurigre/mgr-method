import { test } from "node:test";
import assert from "node:assert/strict";
import * as engines from "../../src/engines/index.js";
import { PLUGIN_ENGINES } from "../../src/install/adapters.js";

test("copilot declara que não tem esforço por agente", () => {
  assert.equal(engines.get("copilot").capabilities.agentEffort, false);
  assert.equal(engines.get("copilot").routing, "instruction");
  assert.equal(engines.get("copilot").agentFile("mgr-review"), "mgr-review.agent.md");
});

test("claude-code declara fork e esforço por agente", () => {
  const claudeCode = engines.get("claude-code");
  assert.equal(claudeCode.capabilities.contextFork, true);
  assert.equal(claudeCode.capabilities.agentEffort, true);
  assert.equal(claudeCode.routing, "fork");
  assert.equal(claudeCode.agentFile("mgr-review"), "mgr-review.md");
});

test("todo motor suportado tem descritor", () => {
  for (const engine of PLUGIN_ENGINES) {
    assert.doesNotThrow(() => engines.get(engine), `motor sem descritor: ${engine}`);
  }
  assert.deepEqual(engines.ids(), [...PLUGIN_ENGINES].sort());
});

test("motor desconhecido reprova com o nome na mensagem", () => {
  assert.throws(() => engines.get("cursor"), /unknown engine: cursor/);
});

test("should encode the project root into the claude-code transcript directory", () => {
  const { projectDir } = engines.get("claude-code").transcripts;
  const home = "/home/usuario";
  assert.equal(
    projectDir("/home/usuario/projetos/app-exemplo", home),
    "/home/usuario/.claude/projects/-home-usuario-projetos-app-exemplo",
  );
  assert.equal(
    projectDir("/home/usuario/documentos/Relatorio Teste (AS IS)", home),
    "/home/usuario/.claude/projects/-home-usuario-documentos-Relatorio-Teste--AS-IS-",
  );
  assert.equal(
    projectDir("/home/usuario/ferramentas/Painel Alfa - Beta IA", home),
    "/home/usuario/.claude/projects/-home-usuario-ferramentas-Painel-Alfa---Beta-IA",
  );
  assert.equal(
    projectDir("/home/usuario/projetos/extensão-navegador", home),
    "/home/usuario/.claude/projects/-home-usuario-projetos-extens-o-navegador",
  );
  assert.equal(
    projectDir("/tmp/claude-1000/-home-usuario/scratchpad/sessao", home),
    "/home/usuario/.claude/projects/-tmp-claude-1000--home-usuario-scratchpad-sessao",
  );
});

test("should replace home/.claude with the explicit configDir", () => {
  const { projectDir } = engines.get("claude-code").transcripts;
  assert.equal(
    projectDir("/home/usuario/projetos/app-exemplo", "/home/usuario", "/dados/claude-alt"),
    "/dados/claude-alt/projects/-home-usuario-projetos-app-exemplo",
  );
});

test("should declare no transcript layout for copilot", () => {
  assert.equal(engines.get("copilot").transcripts, null);
});

test("cada motor declara diretório de agente por escopo", () => {
  for (const engine of engines.ids()) {
    const { agentsDir } = engines.get(engine);
    assert.equal(typeof agentsDir.project, "string");
    assert.equal(typeof agentsDir.global, "string");
  }
});
