// Oraculo da F1, parte 2 (RN-19, specs/archive/2026-10-09-entrega-f1-runtime-no-projeto/03-spec.md secoes 7 e 9). Prova que o
// runtime instalado no projeto funciona SEM `mgr` no PATH, de um subdiretorio e sem rede. Regra inegociavel:
// este arquivo NAO importa nada de `src/`; so executa processos filhos e le o disco. Os literais esperados
// vem dos criterios CA-2, CA-3, CA-15 e CA-19 e da regra "Sem PATH" da secao 7.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tempDir } from "../../scripts/lib/tmp.mjs";

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MGR_BIN = path.join(PACKAGE_ROOT, "bin", "mgr.js");
const RUNTIME = path.join(".mgr-core", "runtime", "bin", "mgr-runtime.js");
const TIMEOUT_MS = 120000;
const HOOK_MARKER = "mgr-session-hook";

const COMMANDS = [
  ["spec", "status", "demo", "--json"],
  ["spec", "validate", "demo"],
  ["spec", "next", "demo"],
  ["agents", "drafting", "--json"],
  ["agents", "execution", "--json"],
  ["agents", "set", "review", "--effort", "high"],
  ["origin", "set", "greenfield"],
  ["agents", "apply"],
  ["sdd-check"],
  ["doctor"],
];

const SPEC_TEXT = "<!-- mgr-spec-format: 1 -->\n# Spec - demo\n\n- [ ] **CA-1:** the demo criterion is observable\n";
const PLAN_TEXT = [
  "<!-- mgr-plan-format: 1 -->",
  "# Plan - demo",
  "",
  "## P0 - Blocking",
  "### P0.1 - Demo task",
  "- **priority:** P0",
  "- **depends_on:** []",
  "- **files:** [src/demo.js]",
  "- **artifact:** one demo module",
  "- **done_when:** the demo test passes",
  "- **status:** todo",
  "",
].join("\n");
const PRELOAD_TEXT = [
  'import net from "node:net";',
  'globalThis.fetch = () => { throw new Error("network is forbidden in this test"); };',
  'net.connect = () => { throw new Error("network is forbidden in this test"); };',
  'net.createConnection = () => { throw new Error("network is forbidden in this test"); };',
  "",
].join("\n");

const collectStrings = (value) => {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(collectStrings);
  if (value && typeof value === "object") return Object.values(value).flatMap(collectStrings);
  return [];
};

const makeTemp = (label) => fs.realpathSync(tempDir(`mgr-e2e-${label}-`));

const assertOutsideGit = (dir) => {
  const probe = spawnSync("git", ["-C", dir, "rev-parse", "--is-inside-work-tree"], { encoding: "utf8" });
  assert.equal(probe.error, undefined, "git must be runnable to prove the temp dir is outside a repository");
  assert.notEqual(probe.status, 0, "the temp dir must not be inside a git work tree");
};

let reducedPathDir = null;

function reducedPath() {
  if (reducedPathDir) return reducedPathDir;
  const dir = makeTemp("path");
  fs.symlinkSync(process.execPath, path.join(dir, "node"));
  const absoluteSh = spawnSync("sh", ["-c", "command -v sh"], { encoding: "utf8" }).stdout.trim();
  assert.ok(path.isAbsolute(absoluteSh), `sh must resolve to an absolute path: ${absoluteSh}`);
  const probe = spawnSync(absoluteSh, ["-c", "command -v mgr"], { encoding: "utf8", env: { PATH: dir } });
  assert.equal(probe.error, undefined, "the probe must run");
  assert.notEqual(probe.status, 0, `mgr must not resolve in the reduced PATH: ${probe.stdout}`);
  reducedPathDir = dir;
  return dir;
}

const runtimeEnv = (home, extra = {}) => ({ PATH: reducedPath(), HOME: home, LC_ALL: "C", ...extra });

function runNode(args, { cwd, env }) {
  return spawnSync("node", args, { cwd, encoding: "utf8", timeout: TIMEOUT_MS, env });
}

function runPackage(args, { cwd, home, extra = {} }) {
  return spawnSync(process.execPath, [MGR_BIN, ...args], {
    cwd,
    encoding: "utf8",
    timeout: TIMEOUT_MS,
    env: { ...process.env, LC_ALL: "C", HOME: home, ...extra },
  });
}

function fixture(label) {
  const project = makeTemp(label);
  const home = makeTemp(`${label}-home`);
  assertOutsideGit(project);
  const installed = runPackage(["install", project, "-y", "--engine", "both", "--all-skills"], { cwd: project, home });
  assert.equal(installed.status, 0, `install failed: ${installed.stderr}`);
  fs.mkdirSync(path.join(project, "docs", "sdd"), { recursive: true });
  fs.writeFileSync(path.join(project, "docs", "sdd", "CONSTITUTION.md"), "# Constitution\n", "utf8");
  fs.writeFileSync(path.join(project, "docs", "sdd", "00-overview.md"), "# Overview\n", "utf8");
  const feature = path.join(project, "specs", "demo");
  fs.mkdirSync(feature, { recursive: true });
  fs.writeFileSync(path.join(feature, "02-prd.md"), "# PRD - demo\n", "utf8");
  fs.writeFileSync(path.join(feature, "03-spec.md"), SPEC_TEXT, "utf8");
  fs.writeFileSync(path.join(feature, "04-plan.md"), PLAN_TEXT, "utf8");
  return { project, home };
}

const nestedPackage = (project) => {
  const nested = path.join(project, "packages", "a");
  fs.mkdirSync(path.join(nested, ".git"), { recursive: true });
  fs.writeFileSync(path.join(nested, "package.json"), '{ "name": "nested-a", "version": "0.0.0" }\n', "utf8");
  return nested;
};

test("should exit 0 on the ten runtime commands from the single runtime with only node in the PATH (CA-6)", () => {
  const { project, home } = fixture("ca2");
  for (const command of COMMANDS) {
    const result = runNode([RUNTIME, ...command], { cwd: project, env: runtimeEnv(home) });
    assert.equal(result.error, undefined, `${RUNTIME} ${command.join(" ")}: ${result.error}`);
    assert.equal(result.status, 0, `${RUNTIME} ${command.join(" ")}: ${result.stdout}${result.stderr}`);
  }
});

test("should resolve the project root and the saved model from a subdirectory with its own package.json and .git (CA-3)", () => {
  const { project, home } = fixture("ca3");
  const runtime = path.join(project, RUNTIME);
  const set =runNode([runtime, "agents", "set", "drafting", "--model", "opus"], { cwd: project, env: runtimeEnv(home) });
  assert.equal(set.status, 0, set.stderr);
  const nested = nestedPackage(project);

  const status = runNode([runtime, "spec", "status", "demo", "--json"], { cwd: nested, env: runtimeEnv(home) });
  assert.equal(status.status, 0, status.stderr);
  const specRoot = JSON.parse(status.stdout).specRoot;
  const resolved = path.resolve(project, specRoot);
  assert.equal(resolved, path.join(project, "specs", "demo"));
  assert.equal(fs.existsSync(path.join(nested, "specs")), false, "no specs folder may appear in the subdirectory");

  const agents = runNode([runtime, "agents", "drafting", "--json"], { cwd: nested, env: runtimeEnv(home) });
  assert.equal(agents.status, 0, agents.stderr);
  const engine = JSON.parse(agents.stdout).intents.drafting.engines["claude-code"];
  assert.equal(engine.model, "opus");
  assert.equal(engine.modelSource, "configured");
  assert.equal(fs.existsSync(path.join(nested, ".mgr-core")), false, "the config must not be written in the subdirectory");
});

test("should keep the CA-2 exit codes with fetch and net.connect throwing (CA-15)", () => {
  const { project, home } = fixture("ca15");
  const preload = path.join(project, "no-network.mjs");
  fs.writeFileSync(preload, PRELOAD_TEXT, "utf8");
  const importFlag = ["--import", pathToFileURL(preload).href];

  const guard = runNode(
    [...importFlag, "-e", "let n = 0; for (const f of [() => fetch('http://127.0.0.1:1'), () => require('node:net').connect(1), () => require('node:net').createConnection(1)]) { try { f(); } catch { n += 1; } } process.exit(n === 3 ? 0 : 1);"],
    { cwd: project, env: runtimeEnv(home) },
  );
  assert.equal(guard.status, 0, `the preload must make the network calls throw: ${guard.stderr}`);

  for (const command of COMMANDS) {
    const result = runNode([...importFlag, RUNTIME, ...command], { cwd: project, env: runtimeEnv(home) });
    assert.equal(result.status, 0, `${RUNTIME} ${command.join(" ")} offline: ${result.stdout}${result.stderr}`);
  }
});

test("should answer in the manifest language, not the locale, from a subdirectory in both CLIs (CA-19)", () => {
  const { project, home } = fixture("ca19");
  const manifestFile = path.join(project, ".mgr-core", "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  manifest.userLanguage = "en";
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  const nested = nestedPackage(project);
  const english = "This is FILE EXISTENCE, not progress.";
  const portuguese = "Isto é EXISTÊNCIA DE ARQUIVO, não progresso.";

  const viaPackage = runPackage(["spec", "status", "--all"], { cwd: nested, home, extra: { LC_ALL: "pt_BR.UTF-8" } });
  const viaRuntime = runNode([path.join(project, RUNTIME), "spec", "status", "--all"], {
    cwd: nested,
    env: runtimeEnv(home, { LC_ALL: "pt_BR.UTF-8" }),
  });
  for (const [label, result] of [["package", viaPackage], ["runtime", viaRuntime]]) {
    assert.equal(result.status, 0, `${label}: ${result.stderr}`);
    assert.ok(result.stdout.includes("demo"), `${label}: ${result.stdout}`);
    assert.ok(result.stdout.includes(english), `${label} must answer in English: ${result.stdout}`);
    assert.equal(result.stdout.includes(portuguese), false, `${label} must not answer in Portuguese`);
  }
});

test("should name the npx lifecycle command, never a bare mgr, in the doctor fixes of the runtime (DT-15)", () => {
  const { project, home } = fixture("dt15");
  const { version } = JSON.parse(fs.readFileSync(path.join(project, ".mgr-core", "manifest.json"), "utf8"));
  fs.rmSync(path.join(project, ".claude", "agents", "mgr-draft.md"));

  const result = runNode([RUNTIME, "doctor"], { cwd: project, env: runtimeEnv(home) });
  assert.equal(result.status, 1, result.stdout);
  assert.ok(result.stdout.includes(`npx mgr-method@${version} update`), result.stdout);
  assert.equal(/resolva com: mgr /.test(result.stdout), false, result.stdout);
});

test("should keep the eight engine-independent commands at exit 0 and name the removed .claude agents on the other two after the whole .claude folder is deleted (CA-7)", () => {
  const { project, home } = fixture("ca25");
  fs.rmSync(path.join(project, ".claude"), { recursive: true, force: true });
  const inspectsRemovedEngine = (command) => ["agents apply", "doctor"].includes(command.join(" "));

  const version = runNode([RUNTIME, "version"], { cwd: project, env: runtimeEnv(home) });
  assert.equal(version.status, 0, version.stderr);
  const agents = runNode([RUNTIME, "agents", "--json"], { cwd: project, env: runtimeEnv(home) });
  assert.equal(agents.status, 0, agents.stderr);
  const settings = JSON.parse(fs.readFileSync(path.join(project, ".github", "copilot", "settings.local.json"), "utf8"));
  const [sessionCommand] = collectStrings(settings.hooks?.sessionStart ?? []).filter((text) => text.includes(HOOK_MARKER));
  assert.ok(sessionCommand, "no sessionStart entry owned by the MGR in the copilot settings");
  const session = spawnSync("sh", ["-c", sessionCommand], {
    cwd: project,
    input: "",
    encoding: "utf8",
    timeout: TIMEOUT_MS,
    env: { ...process.env, LC_ALL: "C", HOME: home },
  });
  assert.equal(session.status, 0, `copilot sessionStart: ${session.stderr}`);

  for (const command of COMMANDS) {
    const result = runNode([RUNTIME, ...command], { cwd: project, env: runtimeEnv(home) });
    const label = `${RUNTIME} ${command.join(" ")}`;
    if (!inspectsRemovedEngine(command)) {
      assert.equal(result.status, 0, `${label}: ${result.stdout}${result.stderr}`);
      continue;
    }
    assert.equal(result.status, 1, `${label}: ${result.stdout}${result.stderr}`);
    assert.ok(`${result.stdout}${result.stderr}`.includes(path.join(".claude", "agents", "mgr-draft.md")), label);
  }
});

const manifestPathOf = (project) => path.join(project, ".mgr-core", "manifest.json");

const withManifest = (project, mutate) => {
  const manifest = JSON.parse(fs.readFileSync(manifestPathOf(project), "utf8"));
  mutate(manifest);
  fs.writeFileSync(manifestPathOf(project), JSON.stringify(manifest, null, 2) + "\n", "utf8");
};

const doctorJson = (project, home) => runNode([RUNTIME, "doctor", "--json"], { cwd: project, env: runtimeEnv(home) });

const LETHAL_FIELDS = [
  ["skills", {}],
  ["skillsDirs", "x"],
  ["engines", 7],
  ["agents", true],
  ["scope", "bogus"],
];

for (const [field, value] of LETHAL_FIELDS) {
  test(`should exit 2 with invalid-manifest JSON from the runtime when ${field} is ${JSON.stringify(value)} (CA-1, CA-2)`, () => {
    const { project, home } = fixture(`lethal-${field}`);
    withManifest(project, (manifest) => {
      manifest[field] = value;
    });
    const result = doctorJson(project, home);
    assert.equal(result.status, 2, `${result.stdout}${result.stderr}`);
    const report = JSON.parse(result.stdout);
    assert.equal(report.outcome, "invalid-manifest");
    assert.equal(report.blocks, true);
    assert.equal(report.checks, 0);
    assert.deepEqual(report.findings, []);
    assert.ok(report.manifest.problems.length > 0, "the invalid manifest names at least one problem, so the person knows what to fix");
  });
}

const NON_OBJECT_MANIFESTS = [
  ["an unreadable file", "{ nao e json", "CA-4"],
  ["an empty file", "", "CA-4"],
  ["the string \"x\"", '"x"', "CA-5"],
  ["null", "null", "CA-5"],
  ["the number 7", "7", "CA-5"],
  ["the array [1,2]", "[1,2]", "CA-5"],
];

for (const [label, content, criterion] of NON_OBJECT_MANIFESTS) {
  test(`should exit 2 with invalid-manifest JSON from the runtime when the manifest is ${label} (${criterion})`, () => {
    const { project, home } = fixture(`shape-${criterion}-${content.length}`);
    fs.writeFileSync(manifestPathOf(project), content, "utf8");
    const result = doctorJson(project, home);
    assert.equal(result.status, 2, `${result.stdout}${result.stderr}`);
    const report = JSON.parse(result.stdout);
    assert.equal(report.outcome, "invalid-manifest");
    assert.equal(report.blocks, true);
    assert.equal(report.checks, 0);
    assert.deepEqual(report.findings, []);
    if (criterion === "CA-4") {
      assert.equal(report.manifest.state, "unreadable");
    }
    if (content === '"x"' || content === "null") {
      assert.equal(report.manifest.problems[0].kind, "root");
    }
  });
}

test("should keep outcome audited from the runtime when skills holds a path-like entry (CA-18)", () => {
  const { project, home } = fixture("ca18");
  withManifest(project, (manifest) => {
    manifest.skills = ["../x"];
  });
  const result = doctorJson(project, home);
  const report = JSON.parse(result.stdout);
  assert.equal(report.outcome, "audited", result.stdout);
  assert.ok(report.findings.length > 0, result.stdout);
  assert.notEqual(result.status, 2, `${result.stdout}${result.stderr}`);
});

test("should keep outcome audited with exit 0 from the runtime on a valid manifest (CA-7)", () => {
  const { project, home } = fixture("ca7");
  const result = doctorJson(project, home);
  assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
  assert.equal(JSON.parse(result.stdout).outcome, "audited");
});

test("should answer the no-install envelope with exit 0 on --json from a runtime copy with no manifest (CA-19)", () => {
  const { project, home } = fixture("ca19-source");
  const bare = makeTemp("ca19-bare");
  assertOutsideGit(bare);
  fs.cpSync(path.join(project, ".mgr-core"), path.join(bare, ".mgr-core"), { recursive: true });
  fs.rmSync(manifestPathOf(bare));
  const result = doctorJson(bare, home);
  assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
  assert.deepEqual(JSON.parse(result.stdout), { schemaVersion: 1, blocks: false, outcome: "no-install", findings: [], checks: 0 });
});

test("should leave an invalid manifest byte for byte unchanged after the runtime doctor, with and without --json (CA-17)", () => {
  const { project, home } = fixture("ca17");
  const content = '{ "skills": {}, "engines": 7, \n  "x": "ç" }\n';
  fs.writeFileSync(manifestPathOf(project), content, "utf8");
  const before = fs.readFileSync(manifestPathOf(project));
  for (const args of [["doctor"], ["doctor", "--json"]]) {
    const result = runNode([RUNTIME, ...args], { cwd: project, env: runtimeEnv(home) });
    assert.equal(result.status, 2, `${args.join(" ")}: ${result.stdout}${result.stderr}`);
    assert.ok(before.equals(fs.readFileSync(manifestPathOf(project))), `${args.join(" ")} changed the manifest`);
  }
});

test("should print the unknown runtime version as one whole sentence in each language when no version can be read", () => {
  const { project, home } = fixture("versao-desconhecida");
  const pacoteDoRuntime = path.join(project, ".mgr-core", "runtime", "package.json");
  const pacote = JSON.parse(fs.readFileSync(pacoteDoRuntime, "utf8"));
  delete pacote.version;
  fs.writeFileSync(pacoteDoRuntime, JSON.stringify(pacote, null, 2) + "\n", "utf8");
  withManifest(project, (manifest) => { delete manifest.version; });
  for (const [idioma, frase] of [
    ["en", "mgr-method, version unknown (project runtime)"],
    ["pt-BR", "mgr-method, versão desconhecida (runtime do projeto)"],
  ]) {
    const resultado = runNode([RUNTIME, "version", "--user-language", idioma], { cwd: project, env: runtimeEnv(home) });
    assert.equal(resultado.status, 0, resultado.stderr);
    assert.equal(resultado.stdout.trim(), frase);
  }
});

test("should record the model and the effort of the task-review intent with agents set", () => {
  const { project, home } = fixture("task-review-effort");
  const runtime = path.join(project, RUNTIME);
  const set = runNode([runtime, "agents", "set", "task-review", "--model", "sonnet", "--effort", "low"], { cwd: project, env: runtimeEnv(home) });
  assert.equal(set.status, 0, set.stderr);
  const config = JSON.parse(fs.readFileSync(path.join(project, ".mgr-core", "config.json"), "utf8"));
  assert.equal(config.agents["task-review"].effort, "low");
  assert.equal(config.agents["task-review"].model["claude-code"], "sonnet");
});
