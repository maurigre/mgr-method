import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execute, planInstall, update } from "../../src/install/installer.js";
import { PERSONAL_KEYS, TEAM_KEYS, misplacedTeamKeys, previewPlan, readAgents, readContextCeiling, readIdleCompactionOwnership, readInitials, readPersonal, readSessionPolicy, writeIdleCompactionOwnership, writeInitials, writePersonal } from "../../src/plugins/registry.js";
import { tempDir } from "../../scripts/lib/tmp.mjs";

const diretorioTemporario = () => tempDir("mgr-config-layers-");

test("should read projectId from the personal layer", () => {
  const coreDir = diretorioTemporario();
  writePersonal(coreDir, { projectId: "abc123" });

  assert.deepEqual(readPersonal(coreDir), {
    projectId: "abc123",
    ignoredTeam: [],
    ignoredUnknown: [],
  });
});

test("should ignore and report a team key written in config.local.json", () => {
  const coreDir = diretorioTemporario();
  writeFileSync(path.join(coreDir, "config.local.json"), JSON.stringify({ projectId: "abc123", agents: {} }));

  const personal = readPersonal(coreDir);
  assert.equal(personal.projectId, "abc123");
  assert.deepEqual(personal.ignoredTeam, ["agents"]);
  assert.deepEqual(personal.ignoredUnknown, []);
});

test("should ignore and report an unknown key in config.local.json", () => {
  const coreDir = diretorioTemporario();
  writeFileSync(path.join(coreDir, "config.local.json"), JSON.stringify({ projectId: "abc123", foo: 1 }));

  const personal = readPersonal(coreDir);
  assert.equal(personal.projectId, "abc123");
  assert.deepEqual(personal.ignoredTeam, []);
  assert.deepEqual(personal.ignoredUnknown, ["foo"]);
});

test("should report projectId written in config.json as misplaced", () => {
  const coreDir = diretorioTemporario();
  writeFileSync(path.join(coreDir, "config.json"), JSON.stringify({ registries: [], projectId: "abc123" }));

  assert.deepEqual(misplacedTeamKeys(coreDir), ["projectId"]);
});

test("should keep reading the model policy only from config.json", () => {
  const baseline = readAgents(diretorioTemporario());

  const coreDir = diretorioTemporario();
  writeFileSync(
    path.join(coreDir, "config.local.json"),
    JSON.stringify({ agents: { review: { enabled: false, model: { "claude-code": "haiku" } } } }),
  );

  assert.deepEqual(readAgents(coreDir).policies, baseline.policies);
  assert.deepEqual(readAgents(coreDir).sources, baseline.sources);
});

test("should preserve unknown team keys when writing the personal layer", () => {
  const coreDir = diretorioTemporario();
  const file = path.join(coreDir, "config.local.json");
  writeFileSync(file, JSON.stringify({ agents: { review: { enabled: false } }, foo: 1 }));

  writePersonal(coreDir, { projectId: "novo-id" });

  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), {
    agents: { review: { enabled: false } },
    foo: 1,
    projectId: "novo-id",
  });
});

test("should name the file when config.local.json is not valid JSON and keep it untouched on write", () => {
  const core = diretorioTemporario();
  const file = path.join(core, "config.local.json");
  writeFileSync(file, "{ not json", "utf8");
  assert.throws(() => readPersonal(core), (error) => error.message.includes(file) && error.message.includes("not valid JSON"));
  assert.throws(() => writePersonal(core, { projectId: "dev-a" }), /not valid JSON/);
  assert.equal(readFileSync(file, "utf8"), "{ not json");
});

test("should refuse a config.local.json that is not a JSON object", () => {
  const core = diretorioTemporario();
  writeFileSync(path.join(core, "config.local.json"), "[]", "utf8");
  assert.throws(() => readPersonal(core), /must contain a JSON object/);
});

test("should refuse an empty or non-string projectId on read and on write", () => {
  const core = diretorioTemporario();
  writeFileSync(path.join(core, "config.local.json"), JSON.stringify({ projectId: "" }), "utf8");
  assert.throws(() => readPersonal(core), /invalid projectId/);
  assert.throws(() => writePersonal(diretorioTemporario(), { projectId: 42 }), /invalid projectId/);
  assert.throws(() => writePersonal(diretorioTemporario()), /invalid projectId/);
});

test("should fix the team and personal key lists of DT-2", () => {
  assert.deepEqual([...PERSONAL_KEYS], ["projectId", "initials", "externalReviewConsent", "idleCompactionWritten"]);
  assert.deepEqual([...TEAM_KEYS].sort(), [
    "agents", "architecture", "context", "detectionMode", "externalReview", "language", "lawsPreamble", "origin", "registries", "reviewGate", "runtimeVersioning",
    "session", "userLanguage",
  ]);
});

test("should return no projectId and empty lists when config.local.json is absent", () => {
  const read = readPersonal(diretorioTemporario());
  assert.deepEqual(read, { ignoredTeam: [], ignoredUnknown: [] });
  assert.equal(Object.hasOwn(read, "projectId"), false);
});

test("should report a team key and no projectId when config.local.json has only a team key", () => {
  const core = diretorioTemporario();
  writeFileSync(path.join(core, "config.local.json"), JSON.stringify({ agents: {} }), "utf8");
  assert.deepEqual(readPersonal(core), { ignoredTeam: ["agents"], ignoredUnknown: [] });
});

test("should refuse a non-string projectId on read and an empty one on write", () => {
  const core = diretorioTemporario();
  writeFileSync(path.join(core, "config.local.json"), JSON.stringify({ projectId: 42 }), "utf8");
  assert.throws(() => readPersonal(core), /invalid projectId/);
  assert.throws(() => writePersonal(diretorioTemporario(), { projectId: "" }), /invalid projectId/);
});

test("should report no misplaced key when config.json has no projectId", () => {
  const core = diretorioTemporario();
  writeFileSync(path.join(core, "config.json"), JSON.stringify({ origin: "brownfield" }), "utf8");
  assert.deepEqual(misplacedTeamKeys(core), []);
});

// --- P1.2: o install grava só o que foi respondido ---
const repoTemporario = () => tempDir("mgr-p12-");
const instalar = (repo, opts = {}) => {
  const plan = planInstall(["claude-code"], "project", repo, { all: true, ...opts });
  return { plan, result: execute(plan) };
};
const configDe = (repo) => path.join(repo, ".mgr-core", "config.json");
const lerConfig = (repo) => JSON.parse(readFileSync(configDe(repo), "utf8"));

test("should not create config.json when nothing was answered", () => {
  const repo = repoTemporario();
  instalar(repo);
  assert.equal(existsSync(configDe(repo)), false);
});

test("should write only the answered intent and engine", () => {
  const repo = repoTemporario();
  instalar(repo, { models: { review: { "claude-code": "haiku" } } });
  assert.deepEqual(lerConfig(repo).agents, { review: { model: { "claude-code": "haiku" } } });
});

test("should write origin only when answered", () => {
  const sem = repoTemporario();
  instalar(sem, { origin: null });
  assert.equal(existsSync(configDe(sem)), false);

  const com = repoTemporario();
  instalar(com, { origin: "brownfield" });
  assert.equal(lerConfig(com).origin, "brownfield");
});

test("should preserve unknown team keys when writing answers", () => {
  const repo = repoTemporario();
  mkdirSync(path.join(repo, ".mgr-core"), { recursive: true });
  writeFileSync(configDe(repo), JSON.stringify({ registries: [], chaveDoTime: { a: 1 }, agents: { execution: { effort: "low" } } }));
  instalar(repo, { models: { review: { "claude-code": "haiku" } }, origin: "greenfield" });
  const config = lerConfig(repo);
  assert.deepEqual(config.chaveDoTime, { a: 1 });
  assert.equal(config.agents.execution.effort, "low");
  assert.equal(config.agents.review.model["claude-code"], "haiku");
  assert.equal(config.origin, "greenfield");
});

test("should install agent files from the same policy the plan showed", () => {
  const repo = repoTemporario();
  const { plan, result } = instalar(repo, { models: { review: { "claude-code": "haiku" } } });
  assert.equal(plan.agents.policies.review.model["claude-code"], "haiku");
  assert.equal(existsSync(configDe(repo)), true);
  assert.deepEqual(plan.agents, readAgents(path.join(repo, ".mgr-core")), "o plano tem de ser a política que ficou gravada");
  const conteudos = result.agents.map((arquivo) => readFileSync(path.resolve(repo, arquivo), "utf8"));
  assert.ok(conteudos.some((texto) => texto.includes("model: haiku")));
});

test("should not write config.json while previewing the agents", () => {
  const core = diretorioTemporario();
  const preview = previewPlan(core, { review: { "claude-code": "haiku" } }).agents;
  assert.equal(preview.policies.review.model["claude-code"], "haiku");
  assert.equal(existsSync(path.join(core, "config.json")), false);
  assert.throws(() => previewPlan(core, { inexistente: { "claude-code": "x" } }).agents, /unknown agent intent/);
  assert.deepEqual(previewPlan(core, {}).agents, readAgents(core));
});

const agenteDe = (repo, nome) => readFileSync(path.join(repo, ".claude", "agents", `${nome}.md`), "utf8");

test("should write only the answered effort and install it in the agent file", () => {
  const repo = repoTemporario();
  const { plan } = instalar(repo, { efforts: { drafting: "max" } });
  assert.equal(plan.agents.policies.drafting.effort, "max");
  assert.deepEqual(lerConfig(repo).agents, { drafting: { effort: "max" } });
  assert.ok(agenteDe(repo, "mgr-draft").includes("effort: max"));
  assert.deepEqual(plan.agents, readAgents(path.join(repo, ".mgr-core")));
});

test("should write the model and the effort of the same intent together", () => {
  const repo = repoTemporario();
  instalar(repo, { models: { drafting: { "claude-code": "opus" } }, efforts: { drafting: "max" } });
  assert.deepEqual(lerConfig(repo).agents.drafting, { model: { "claude-code": "opus" }, effort: "max" });
});

test("should preserve the keys already in config.json when writing an effort", () => {
  const repo = repoTemporario();
  mkdirSync(path.join(repo, ".mgr-core"), { recursive: true });
  writeFileSync(configDe(repo), JSON.stringify({ registries: [], chaveDoTime: { a: 1 }, agents: { execution: { effort: "low" } } }));
  instalar(repo, { efforts: { drafting: "max" } });
  const config = lerConfig(repo);
  assert.deepEqual(config.chaveDoTime, { a: 1 });
  assert.equal(config.agents.execution.effort, "low");
  assert.equal(config.agents.drafting.effort, "max");
});

test("should not write config.json while previewing an effort", () => {
  const core = diretorioTemporario();
  const preview = previewPlan(core, {}, { review: "max" }).agents;
  assert.equal(preview.policies.review.effort, "max");
  assert.equal(existsSync(path.join(core, "config.json")), false);
  assert.throws(() => previewPlan(core, {}, { inexistente: "max" }).agents, /unknown agent intent/);
  assert.deepEqual(previewPlan(core, {}, {}).agents, readAgents(core));
});

test("should refuse to preview an effort over an agents entry that is not an object and leave config.json intact", () => {
  const core = diretorioTemporario();
  const original = JSON.stringify({ agents: { review: "opus" } });
  writeFileSync(path.join(core, "config.json"), original);
  assert.throws(() => previewPlan(core, {}, { review: "max" }).agents, /invalid agents\.review/);
  assert.equal(readFileSync(path.join(core, "config.json"), "utf8"), original);
});

test("should refuse to preview an effort when agents in config.json is not an object", () => {
  const core = diretorioTemporario();
  writeFileSync(path.join(core, "config.json"), JSON.stringify({ agents: 5 }));
  assert.throws(() => previewPlan(core, {}, { review: "max" }).agents, /invalid agents: 5/);
  assert.throws(() => previewPlan(core, { review: { "claude-code": "opus" } }).agents, /invalid agents: 5/);
});

test("should ignore an effort entry without a level when previewing", () => {
  const core = diretorioTemporario();
  assert.deepEqual(previewPlan(core, {}, { review: undefined }).agents, readAgents(core));
});

test("should not create config.json when the only effort answer is empty", () => {
  const repo = repoTemporario();
  const plan = planInstall(["claude-code"], "project", repo, { all: true });
  execute({ ...plan, answers: { ...plan.answers, efforts: { review: "" } } });
  assert.equal(existsSync(configDe(repo)), false);
});

test("should create no config.json and keep the default efforts when none was answered", () => {
  const repo = repoTemporario();
  instalar(repo, { models: {}, efforts: {} });
  assert.equal(existsSync(configDe(repo)), false);
  assert.ok(agenteDe(repo, "mgr-draft").includes("effort: high"));
  assert.ok(agenteDe(repo, "mgr-task").includes("effort: low"));
  assert.ok(agenteDe(repo, "mgr-review").includes("effort: max"));
});

const escreverConfigDoTime = (repo, config) => {
  mkdirSync(path.join(repo, ".mgr-core"), { recursive: true });
  writeFileSync(configDe(repo), JSON.stringify(config, null, 2) + "\n", "utf8");
};

test("should preview the review policy on top of reviewGate without writing and without the alias", () => {
  const core = diretorioTemporario();
  const file = path.join(core, "config.json");
  writeFileSync(file, JSON.stringify({ reviewGate: { enabled: false } }), "utf8");
  const antes = readFileSync(file, "utf8");

  const preview = previewPlan(core, {}, { review: "max" }).agents;

  assert.equal(preview.policies.review.enabled, false);
  assert.equal(preview.policies.review.effort, "max");
  assert.equal(preview.aliasOverridden, false);
  assert.equal(readFileSync(file, "utf8"), antes);
});

test("should install an answered review model on top of reviewGate and record what was kept", () => {
  const repo = repoTemporario();
  escreverConfigDoTime(repo, { reviewGate: { effort: "high" } });

  const { plan, result } = instalar(repo, { models: { review: { "claude-code": "haiku" } } });

  const config = lerConfig(repo);
  assert.deepEqual(config.agents.review, { effort: "high", model: { "claude-code": "haiku" } });
  assert.equal(Object.hasOwn(config, "reviewGate"), false);
  assert.deepEqual(result.reviewGateMigration, { state: "migrated", kept: [{ field: "effort", value: "high" }], replaced: [] });
  assert.deepEqual(plan.agents, readAgents(path.join(repo, ".mgr-core")));
  const agente = agenteDe(repo, "mgr-review");
  assert.ok(agente.includes("effort: high"));
  assert.ok(agente.includes("model: haiku"));
});

test("should leave reviewGate byte for byte when the install answers nothing for review", () => {
  const repo = repoTemporario();
  escreverConfigDoTime(repo, { reviewGate: { enabled: false } });
  const antes = JSON.stringify(lerConfig(repo).reviewGate);

  const { plan, result } = instalar(repo, { efforts: { drafting: "max" } });

  assert.equal(JSON.stringify(lerConfig(repo).reviewGate), antes);
  assert.equal(result.reviewGateMigration.state, "none");
  assert.equal(plan.reviewGateMigration.state, "none");
  assert.deepEqual(plan.agents, readAgents(path.join(repo, ".mgr-core")));
});

test("should plan and execute a hand-written conflict without migrating", () => {
  const repo = repoTemporario();
  const fixture = JSON.parse(readFileSync(fileURLToPath(new URL("../fixtures/agents/config-conflito.json", import.meta.url)), "utf8"));
  escreverConfigDoTime(repo, { registries: [], ...fixture });

  const { plan, result } = instalar(repo, { efforts: { review: "low" } });

  assert.equal(plan.reviewGateMigration.state, "none");
  assert.equal(result.reviewGateMigration.state, "none");
  assert.deepEqual(lerConfig(repo).reviewGate, fixture.reviewGate);
  assert.equal(readAgents(path.join(repo, ".mgr-core")).aliasOverridden, true);
});

test("should write the agents keys in the order the answers came", () => {
  const repo = repoTemporario();
  instalar(repo, { models: { review: { "claude-code": "opus" } }, efforts: { drafting: "low" } });
  assert.deepEqual(Object.keys(lerConfig(repo).agents), ["review", "drafting"]);
  const outro = repoTemporario();
  instalar(outro, { models: { drafting: { "claude-code": "opus" } }, efforts: { review: "low" } });
  assert.deepEqual(Object.keys(lerConfig(outro).agents), ["drafting", "review"]);
});

test("should fix invalid fields of two intents in one install and plan the same", () => {
  const repo = repoTemporario();
  escreverConfigDoTime(repo, { agents: { drafting: { effort: "extremo" }, review: { effort: "extremo" } } });
  const { plan } = instalar(repo, { efforts: { drafting: "max", review: "max" } });
  assert.deepEqual(lerConfig(repo).agents, { drafting: { effort: "max" }, review: { effort: "max" } });
  assert.deepEqual(plan.agents, readAgents(path.join(repo, ".mgr-core")));
});

test("should plan a null agents.review as absent when there is no reviewGate", () => {
  const repo = repoTemporario();
  escreverConfigDoTime(repo, { agents: { review: null } });
  const { agents, reviewGateMigration } = previewPlan(path.join(repo, ".mgr-core"), {}, { review: "low" });
  assert.equal(agents.policies.review.effort, "low");
  assert.equal(agents.sources.review.effort, "configured");
  assert.equal(reviewGateMigration.state, "none");
});

test("should migrate reviewGate and write another intent in the same install", () => {
  const repo = repoTemporario();
  escreverConfigDoTime(repo, { reviewGate: { enabled: false } });
  const { plan, result } = instalar(repo, { models: { review: { "claude-code": "haiku" } }, efforts: { drafting: "low" } });
  const config = lerConfig(repo);
  assert.deepEqual(config.agents, { review: { enabled: false, model: { "claude-code": "haiku" } }, drafting: { effort: "low" } });
  assert.equal(Object.hasOwn(config, "reviewGate"), false);
  assert.deepEqual(result.reviewGateMigration, { state: "migrated", kept: [{ field: "enabled", value: false }], replaced: [] });
  assert.deepEqual(plan.reviewGateMigration, result.reviewGateMigration);
  assert.deepEqual(plan.agents, readAgents(path.join(repo, ".mgr-core")));
});

test("should not treat an empty model map as a request in the plan", () => {
  const repo = repoTemporario();
  escreverConfigDoTime(repo, { reviewGate: { enabled: false } });
  const core = path.join(repo, ".mgr-core");
  const { agents, reviewGateMigration } = previewPlan(core, { review: {} });
  assert.equal(reviewGateMigration.state, "none");
  assert.equal(agents.policies.review.enabled, false);
});

test("should not overlay an empty requested effort in the plan", () => {
  const core = diretorioTemporario();
  writeFileSync(path.join(core, "config.json"), JSON.stringify({ reviewGate: { enabled: false } }), "utf8");

  const plan = previewPlan(core, {}, { review: "" });

  assert.equal(plan.reviewGateMigration.state, "none");
  assert.equal(plan.agents.policies.review.enabled, false);
});

test("should leave reviewGate byte for byte on update", () => {
  const repo = repoTemporario();
  instalar(repo);
  escreverConfigDoTime(repo, { reviewGate: { enabled: false, effort: "high" } });
  const antes = readFileSync(configDe(repo), "utf8");

  const result = update("project", repo);

  assert.equal(readFileSync(configDe(repo), "utf8"), antes);
  assert.equal(result.reviewGateMigration.state, "none");
});

test("should plan the same review gate migration that execute reports", () => {
  const repo = repoTemporario();
  escreverConfigDoTime(repo, { reviewGate: { enabled: false, effort: "high" } });

  const { plan, result } = instalar(repo, { efforts: { review: "max" } });

  assert.equal(plan.reviewGateMigration.state, "migrated");
  assert.deepEqual(plan.reviewGateMigration, result.reviewGateMigration);
  assert.deepEqual(result.reviewGateMigration, {
    state: "migrated",
    kept: [{ field: "enabled", value: false }],
    replaced: [{ field: "effort", from: "high", to: "max" }],
  });
});

test("should record optional and allSkills in the manifest", () => {
  const repo = repoTemporario();
  instalar(repo, { all: true, optional: ["x-opcional"] });
  const man = JSON.parse(readFileSync(path.join(repo, ".mgr-core", "manifest.json"), "utf8"));
  assert.deepEqual(man.optional, ["x-opcional"]);
  assert.equal(man.allSkills, true);

  const outro = repoTemporario();
  instalar(outro, { all: false, language: "java", architecture: "hexagonal" });
  const manOutro = JSON.parse(readFileSync(path.join(outro, ".mgr-core", "manifest.json"), "utf8"));
  assert.deepEqual(manOutro.optional, []);
  assert.equal(manOutro.allSkills, false);
});

// --- P1.17: `agents` avisa a chave pessoal ignorada só em stderr (CA-6), pelo runtime copiado ---
const MGR_BIN_P117 = fileURLToPath(new URL("../../bin/mgr.js", import.meta.url));
const RUNTIME_P117 = path.join(".mgr-core", "runtime", "bin", "mgr-runtime.js");

const projetoInstaladoP117 = () => {
  const project = tempDir("mgr-p117-projeto-");
  const home = tempDir("mgr-p117-home-");
  const probe = spawnSync("git", ["-C", project, "rev-parse", "--is-inside-work-tree"], { encoding: "utf8" });
  assert.equal(probe.error, undefined, "git must be runnable to prove the temp dir is outside a repository");
  assert.notEqual(probe.status, 0, "the temp dir must not be inside a git work tree");
  const env = { ...process.env, LC_ALL: "C", HOME: home };
  const instalado = spawnSync(process.execPath, [MGR_BIN_P117, "install", project, "-y", "--engine", "claude-code"], {
    cwd: project, encoding: "utf8", env,
  });
  assert.equal(instalado.status, 0, `install failed: ${instalado.stderr}`);
  return { project, home };
};

const agentsRuntimeP117 = (project, home) => spawnSync(
  process.execPath,
  [path.join(project, RUNTIME_P117), "agents", "review", "--json"],
  { cwd: project, encoding: "utf8", env: { ...process.env, LC_ALL: "C", HOME: home } },
);

test("should keep the team review model when config.local.json declares another", () => {
  const { project, home } = projetoInstaladoP117();
  writeFileSync(path.join(project, ".mgr-core", "config.json"), JSON.stringify({ agents: { review: { model: { "claude-code": "opus" } } } }), "utf8");
  writeFileSync(path.join(project, ".mgr-core", "config.local.json"), JSON.stringify({ agents: { review: { model: { "claude-code": "haiku" } } } }), "utf8");

  const result = agentsRuntimeP117(project, home);
  assert.equal(result.status, 0, result.stderr);
  const engine = JSON.parse(result.stdout).intents.review.engines["claude-code"];
  assert.equal(engine.model, "opus");
  assert.equal(engine.modelSource, "configured");
});

test("should print valid JSON on stdout and the ignored-key notice on stderr", () => {
  const { project, home } = projetoInstaladoP117();
  writeFileSync(path.join(project, ".mgr-core", "config.local.json"), JSON.stringify({ agents: { review: { model: { "claude-code": "haiku" } } } }), "utf8");

  const result = agentsRuntimeP117(project, home);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotThrow(() => JSON.parse(result.stdout), "stdout must stay pure JSON");
  assert.equal(result.stdout.includes("config.local.json"), false, "the notice must not reach stdout");
  assert.ok(
    result.stderr.includes("config.local.json: agents belong to the team config (.mgr-core/config.json) and were ignored."),
    result.stderr,
  );
});

test("should name an unreadable config.local.json on stderr and keep the agents output", async () => {
  const { agents } = await import("../../src/commands/agents.js");
  const { getMessages } = await import("../../src/core/messages.js");
  const root = diretorioTemporario();
  mkdirSync(path.join(root, ".mgr-core"), { recursive: true });
  const ler = () => {
    const out = [];
    const err = [];
    const code = agents({ root, cwd: root, flags: { json: true }, positional: ["review"], io: { out: (linha) => out.push(linha), err: (linha) => err.push(linha) }, M: getMessages("en") });
    return { code, out, err };
  };
  const antes = ler();
  writeFileSync(path.join(root, ".mgr-core", "config.local.json"), "{ quebrado", "utf8");
  const depois = ler();
  assert.equal(depois.code, antes.code);
  assert.deepEqual(depois.out, antes.out, "o stdout e guarda de paridade da F1");
  assert.ok(depois.err.some((linha) => linha.includes("config.local.json") && linha.includes("not valid JSON")), depois.err.join("\n"));
});

test("should read the origin as recorded, absent or invalid", async () => {
  const { readOrigin } = await import("../../src/plugins/registry.js");
  const core = diretorioTemporario();
  assert.deepEqual(readOrigin(core), { state: "absent" });
  writeFileSync(path.join(core, "config.json"), JSON.stringify({ origin: "brownfield" }), "utf8");
  assert.deepEqual(readOrigin(core), { state: "recorded", origin: "brownfield" });
  writeFileSync(path.join(core, "config.json"), JSON.stringify({ origin: "legacy" }), "utf8");
  assert.deepEqual(readOrigin(core), { state: "invalid", value: "legacy" });
});

// --- P1.18: `origin [--json]`, modo de leitura (CA-23, DT-15) ---
const coletorDeSaida = () => {
  const out = [];
  const err = [];
  return { out, err, io: { out: (linha) => out.push(linha), err: (linha) => err.push(linha) } };
};

test("should report absent origin as JSON with exit 0", async () => {
  const { origin } = await import("../../src/commands/origin.js");
  const { getMessages } = await import("../../src/core/messages.js");
  const root = diretorioTemporario();
  const saida = coletorDeSaida();
  const code = origin({ root, positional: [], flags: { json: true }, io: saida.io, M: getMessages("en") });
  assert.equal(code, 0);
  assert.deepEqual(saida.out, [`{"schemaVersion":1,"state":"absent"}`]);
  assert.deepEqual(saida.err, []);
});

test("should report the recorded origin after install", async () => {
  const { origin } = await import("../../src/commands/origin.js");
  const { getMessages } = await import("../../src/core/messages.js");
  const project = tempDir("mgr-p118-projeto-");
  const home = tempDir("mgr-p118-home-");
  const probe = spawnSync("git", ["-C", project, "rev-parse", "--is-inside-work-tree"], { encoding: "utf8" });
  assert.equal(probe.error, undefined, "git must be runnable to prove the temp dir is outside a repository");
  assert.notEqual(probe.status, 0, "the temp dir must not be inside a git work tree");
  const instalado = spawnSync(
    process.execPath,
    [MGR_BIN_P117, "install", "--engine", "claude-code", "--origin", "brownfield", "-y", project],
    { cwd: project, encoding: "utf8", env: { ...process.env, LC_ALL: "C", HOME: home } },
  );
  assert.equal(instalado.status, 0, `install failed: ${instalado.stderr}`);

  const saida = coletorDeSaida();
  const code = origin({ root: project, positional: [], flags: { json: true }, io: saida.io, M: getMessages("en") });
  assert.equal(code, 0);
  assert.deepEqual(saida.out, [`{"schemaVersion":1,"state":"recorded","origin":"brownfield"}`]);
});

test("should report an invalid hand-written origin with exit 1", async () => {
  const { origin } = await import("../../src/commands/origin.js");
  const { getMessages } = await import("../../src/core/messages.js");
  const root = diretorioTemporario();
  mkdirSync(path.join(root, ".mgr-core"), { recursive: true });
  writeFileSync(path.join(root, ".mgr-core", "config.json"), JSON.stringify({ origin: "legacy" }), "utf8");
  const saida = coletorDeSaida();
  const code = origin({ root, positional: [], flags: { json: true }, io: saida.io, M: getMessages("en") });
  assert.equal(code, 1);
  assert.deepEqual(saida.out, [`{"schemaVersion":1,"state":"invalid","value":"legacy"}`]);
});

test("should keep refusing origin with a value but without set", async () => {
  const { origin } = await import("../../src/commands/origin.js");
  const { getMessages } = await import("../../src/core/messages.js");
  const root = diretorioTemporario();
  const saida = coletorDeSaida();
  const code = origin({ root, positional: ["brownfield"], flags: {}, io: saida.io, M: getMessages("en") });
  assert.equal(code, 1);
  assert.deepEqual(saida.out, []);
  assert.equal(saida.err.length, 1);
  assert.ok(saida.err[0].includes("origin set needs a value"), saida.err.join("\n"));
  assert.equal(existsSync(path.join(root, ".mgr-core", "config.json")), false, "a recusa nao grava nada");
});

test("should print the human origin text for each of the three states", async () => {
  const { origin } = await import("../../src/commands/origin.js");
  const { getMessages } = await import("../../src/core/messages.js");
  const msg = getMessages("en", { invocation: "node X" });
  const root = diretorioTemporario();
  mkdirSync(path.join(root, ".mgr-core"), { recursive: true });
  const ler = () => {
    const out = [];
    const code = origin({ root, positional: [], flags: {}, io: { out: (linha) => out.push(linha), err: () => {} }, M: msg });
    return { code, out };
  };
  assert.deepEqual(ler(), { code: 0, out: ["project origin: not recorded — run node X origin set greenfield|brownfield"] });
  writeFileSync(path.join(root, ".mgr-core", "config.json"), JSON.stringify({ origin: "greenfield" }), "utf8");
  assert.deepEqual(ler(), { code: 0, out: ["project origin: greenfield (.mgr-core/config.json)"] });
  writeFileSync(path.join(root, ".mgr-core", "config.json"), JSON.stringify({ origin: "legacy" }), "utf8");
  assert.deepEqual(ler(), { code: 1, out: ["project origin: invalid value legacy in .mgr-core/config.json"] });
});

test("should warn on stderr about an unknown key in config.local.json and keep the agents output", async () => {
  const { agents } = await import("../../src/commands/agents.js");
  const { getMessages } = await import("../../src/core/messages.js");
  const root = diretorioTemporario();
  mkdirSync(path.join(root, ".mgr-core"), { recursive: true });
  const ler = () => {
    const out = [];
    const err = [];
    agents({ root, cwd: root, flags: { json: true }, positional: ["review"], io: { out: (linha) => out.push(linha), err: (linha) => err.push(linha) }, M: getMessages("en") });
    return { out, err };
  };
  const antes = ler();
  writeFileSync(path.join(root, ".mgr-core", "config.local.json"), JSON.stringify({ projectid: "digitado-errado" }), "utf8");
  const depois = ler();
  assert.deepEqual(depois.out, antes.out);
  assert.deepEqual(depois.err, ["config.local.json: projectid is not a recognized key and was ignored."]);
});

test("should read recorded, absent and invalid initials", () => {
  const core = diretorioTemporario();
  assert.deepEqual(readInitials(core), { state: "absent" });
  writeFileSync(path.join(core, "config.local.json"), JSON.stringify({ initials: "mr" }), "utf8");
  assert.deepEqual(readInitials(core), { state: "recorded", initials: "mr" });
  writeFileSync(path.join(core, "config.local.json"), JSON.stringify({ initials: "M_R" }), "utf8");
  assert.deepEqual(readInitials(core), { state: "invalid", value: "M_R" });
});

test("should write initials and keep projectId", () => {
  const core = diretorioTemporario();
  const file = path.join(core, "config.local.json");
  writePersonal(core, { projectId: "abc123" });
  const resultado = writeInitials(core, "mr");
  assert.deepEqual(resultado.before, { state: "absent" });
  assert.equal(resultado.after, "mr");
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { projectId: "abc123", initials: "mr" });
  assert.deepEqual(readInitials(core), { state: "recorded", initials: "mr" });
  assert.equal(readPersonal(core).projectId, "abc123");
});

test("should refuse invalid initials and leave the file byte for byte", () => {
  const core = diretorioTemporario();
  const file = path.join(core, "config.local.json");
  writePersonal(core, { projectId: "abc123" });
  const antes = readFileSync(file, "utf8");
  for (const valor of ["a", "abcde", "AB", "a_b", "a/b", "á"]) {
    assert.throws(() => writeInitials(core, valor), /invalid initials/);
    assert.equal(readFileSync(file, "utf8"), antes);
  }
});

test("should not list initials as an unknown personal key", () => {
  const core = diretorioTemporario();
  writeFileSync(path.join(core, "config.local.json"), JSON.stringify({ projectId: "abc123", initials: "mr" }), "utf8");
  assert.deepEqual(readPersonal(core), { projectId: "abc123", ignoredTeam: [], ignoredUnknown: [] });
});

test("should refuse to write initials over an unreadable config.local.json and keep it untouched", () => {
  const core = diretorioTemporario();
  const file = path.join(core, "config.local.json");
  writeFileSync(file, "{ nao e json", "utf8");

  assert.throws(() => writeInitials(core, "mr"), /not valid JSON/);
  assert.equal(readFileSync(file, "utf8"), "{ nao e json");
});

test("should not warn about projectId when only initials is in config.json", async () => {
  const { getMessages } = await import("../../src/core/messages.js");
  const aviso = getMessages("en").projectIdPersonal;
  const casos = [
    { config: { initials: "mr" }, avisa: false },
    { config: { projectId: "x" }, avisa: true },
  ];
  for (const { config, avisa } of casos) {
    const project = tempDir("mgr-p13-projeto-");
    const home = tempDir("mgr-p13-home-");
    const probe = spawnSync("git", ["-C", project, "rev-parse", "--is-inside-work-tree"], { encoding: "utf8" });
    assert.equal(probe.error, undefined, "git must be runnable to prove the temp dir is outside a repository");
    assert.notEqual(probe.status, 0, "the temp dir must not be inside a git work tree");
    mkdirSync(path.join(project, ".mgr-core"), { recursive: true });
    writeFileSync(path.join(project, ".mgr-core", "config.json"), JSON.stringify(config), "utf8");
    const instalado = spawnSync(process.execPath, [MGR_BIN_P117, "install", project, "-y", "--engine", "claude-code"], {
      cwd: project, encoding: "utf8", env: { ...process.env, LC_ALL: "C", HOME: home },
    });
    assert.equal(instalado.status, 0, `install failed: ${instalado.stderr}`);
    assert.equal(instalado.stderr.includes(aviso), avisa, instalado.stderr);
  }
});

test("should keep reading the personal layer and agents with invalid initials", () => {
  const core = diretorioTemporario();
  writeFileSync(path.join(core, "config.local.json"), JSON.stringify({ projectId: "abc", initials: "M_R" }), "utf8");
  const lido = readPersonal(core);
  assert.equal(lido.projectId, "abc");
  assert.deepEqual(lido.ignoredUnknown, []);

  const { project, home } = projetoInstaladoP117();
  writeFileSync(path.join(project, ".mgr-core", "config.local.json"), JSON.stringify({ projectId: "abc", initials: "M_R" }), "utf8");
  const result = agentsRuntimeP117(project, home);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotThrow(() => JSON.parse(result.stdout), "stdout must stay pure JSON");
});

test("should accept four lowercase letters as the upper boundary of initials", () => {
  const core = diretorioTemporario();
  writeInitials(core, "abcd");

  assert.deepEqual(readInitials(core), { state: "recorded", initials: "abcd" });
});

test("should refuse non-string initials on write and read them as invalid", () => {
  const core = diretorioTemporario();
  const file = path.join(core, "config.local.json");
  writePersonal(core, { projectId: "abc123" });
  const antes = readFileSync(file, "utf8");

  assert.throws(() => writeInitials(core, ["mr"]), /invalid initials/);
  assert.equal(readFileSync(file, "utf8"), antes);
  for (const valor of [42, null, ["mr"]]) {
    writeFileSync(file, JSON.stringify({ projectId: "abc123", initials: valor }), "utf8");
    assert.deepEqual(readInitials(core), { state: "invalid", value: valor });
  }
});

test("should return the previous initials as a state when overwriting them", () => {
  const core = diretorioTemporario();
  writeInitials(core, "mr");

  assert.deepEqual(writeInitials(core, "abcd").before, { state: "recorded", initials: "mr" });
});

test("should default idleCompaction to disable when session is absent or has no such key", () => {
  assert.deepEqual(readSessionPolicy({}), { idleCompaction: "disable" });
  assert.deepEqual(readSessionPolicy({ session: {} }), { idleCompaction: "disable" });
});

test("should accept disable and keep as idleCompaction values", () => {
  assert.deepEqual(readSessionPolicy({ session: { idleCompaction: "disable" } }), { idleCompaction: "disable" });
  assert.deepEqual(readSessionPolicy({ session: { idleCompaction: "keep" } }), { idleCompaction: "keep" });
});

test("should refuse any other idleCompaction value and name the key", () => {
  for (const value of ["auto", "", "Keep", 0, 1, true, null, {}, []]) {
    assert.throws(() => readSessionPolicy({ session: { idleCompaction: value } }), /invalid session\.idleCompaction/);
  }
});

test("should refuse a session that is not an object", () => {
  assert.throws(() => readSessionPolicy({ session: "keep" }), /invalid session/);
});

test("should read the context ceiling as absent when not set", () => {
  assert.deepEqual(readContextCeiling({}), { state: "absent" });
  assert.deepEqual(readContextCeiling({ context: {} }), { state: "absent" });
});

test("should accept a positive safe integer as the context ceiling", () => {
  assert.deepEqual(readContextCeiling({ context: { ceilingTokens: 307000 } }), { state: "set", tokens: 307000 });
  assert.deepEqual(readContextCeiling({ context: { ceilingTokens: 1 } }), { state: "set", tokens: 1 });
  assert.deepEqual(readContextCeiling({ context: { ceilingTokens: Number.MAX_SAFE_INTEGER } }), { state: "set", tokens: Number.MAX_SAFE_INTEGER });
});

test("should refuse a context ceiling that is zero, negative, fractional, text, null, object or unsafe", () => {
  for (const value of [0, -1, 1.5, "307000", null, {}, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => readContextCeiling({ context: { ceilingTokens: value } }), /invalid context\.ceilingTokens: .* \(expected a positive integer\)/);
  }
});

test("should refuse a context that is not an object", () => {
  assert.throws(() => readContextCeiling({ context: 307000 }), /invalid context/);
});

test("should read idle compaction ownership as false when config.local.json is absent", () => {
  assert.equal(readIdleCompactionOwnership(diretorioTemporario()), false);
});

test("should record idle compaction ownership and read it back", () => {
  const core = diretorioTemporario();
  writeIdleCompactionOwnership(core, true);
  assert.equal(readIdleCompactionOwnership(core), true);
  assert.deepEqual(JSON.parse(readFileSync(path.join(core, "config.local.json"), "utf8")), { idleCompactionWritten: true });
});

test("should clear idle compaction ownership when written is truthy but not true", () => {
  const core = diretorioTemporario();
  writeIdleCompactionOwnership(core, true);
  writeIdleCompactionOwnership(core, "yes");
  assert.equal(readIdleCompactionOwnership(core), false);
});

test("should remove idle compaction ownership and the ownership key when it was the only entry", () => {
  const core = diretorioTemporario();
  writeIdleCompactionOwnership(core, true);
  writeIdleCompactionOwnership(core, false);
  assert.equal(readIdleCompactionOwnership(core), false);
  assert.deepEqual(JSON.parse(readFileSync(path.join(core, "config.local.json"), "utf8")), {});
});

test("should not create config.local.json when clearing ownership that was never written", () => {
  const core = diretorioTemporario();
  writeIdleCompactionOwnership(core, false);
  assert.equal(existsSync(path.join(core, "config.local.json")), false);
});

test("should preserve the other keys of config.local.json when writing and clearing ownership", () => {
  const core = diretorioTemporario();
  const file = path.join(core, "config.local.json");
  writeFileSync(file, JSON.stringify({ projectId: "abc123", initials: "mr" }), "utf8");

  writeIdleCompactionOwnership(core, true);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { projectId: "abc123", initials: "mr", idleCompactionWritten: true });

  writeIdleCompactionOwnership(core, false);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { projectId: "abc123", initials: "mr" });
});

test("should not read ownership from a session section of the local file", () => {
  const core = diretorioTemporario();
  writeFileSync(path.join(core, "config.local.json"), JSON.stringify({ session: { idleCompactionWritten: true } }), "utf8");
  assert.equal(readIdleCompactionOwnership(core), false);
});

test("should treat a session section in the local file as a team key and keep the ownership key personal", () => {
  const core = diretorioTemporario();
  writeFileSync(path.join(core, "config.local.json"), JSON.stringify({ session: { idleCompaction: "keep" }, idleCompactionWritten: true }), "utf8");
  const personal = readPersonal(core);
  assert.deepEqual(personal.ignoredTeam, ["session"]);
  assert.deepEqual(personal.ignoredUnknown, []);
});
