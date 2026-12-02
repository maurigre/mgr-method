import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeInstallOutput, replaceRuntimeCount } from "../helpers/install-output.js";
import { tempDir } from "../../scripts/lib/tmp.mjs";
import { fotografar } from "../../scripts/check-update.mjs";
import { getMessages } from "../../src/core/messages.js";
import { ids as reviewerIds } from "../../src/reviewers/index.js";
import { RUNTIME_FILES } from "../../src/core/catalog.js";

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const BIN = path.join(RAIZ, "bin", "mgr.js");
const M = getMessages("en");
const ARGUMENTOS = ["install", "--engine", "claude-code", "--language", "javascript", "--arch", "layered", "-y", "--user-language", "en"];
const CONFIG = path.join(".mgr-core", "config.json");
const MANIFESTO = path.join(".mgr-core", "manifest.json");
const ARQUIVOS_COM_TEMPO = [MANIFESTO];
const DESABILITADA = { externalReview: { enabled: false, reviewers: ["codex"] } };
const HABILITADA = { externalReview: { enabled: true, reviewers: ["codex"] } };

const saidaDe = (resultado) => `${resultado.stdout}${resultado.stderr}`;
const diferencas = (x, y) => [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((chave) => x[chave] !== y[chave]);

function preparar(base, configuracao) {
  const projeto = path.join(base, "projeto");
  const home = path.join(base, "home");
  rmSync(projeto, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
  mkdirSync(projeto, { recursive: true });
  mkdirSync(home, { recursive: true });
  spawnSync("git", ["init", "-q"], { cwd: projeto });
  writeFileSync(path.join(projeto, "README.md"), "x\n");
  if (configuracao !== null) {
    mkdirSync(path.join(projeto, ".mgr-core"), { recursive: true });
    writeFileSync(path.join(projeto, CONFIG), configuracao);
  }
  return { projeto, home };
}

function instalar({ projeto, home }) {
  return spawnSync(process.execPath, [BIN, ...ARGUMENTOS], {
    cwd: projeto,
    env: { ...process.env, NO_COLOR: "1", CI: "true", HOME: home },
    encoding: "utf8",
    timeout: 60000,
  });
}

function manifestoSemTempo(projeto) {
  const manifesto = JSON.parse(readFileSync(path.join(projeto, MANIFESTO), "utf8"));
  delete manifesto.installedAt;
  return manifesto;
}

test("should finish the install with exit 0 and warn when externalReview.enabled is invalid", () => {
  const alvo = preparar(tempDir("install-revisao-"), JSON.stringify({ externalReview: { enabled: "sim" } }));
  const antes = readFileSync(path.join(alvo.projeto, CONFIG), "utf8");
  const resultado = instalar(alvo);
  assert.equal(resultado.status, 0, resultado.stderr);
  assert.equal(readFileSync(path.join(alvo.projeto, CONFIG), "utf8"), antes, "a config invalida nao e reescrita pelo install");
  assert.ok(saidaDe(resultado).includes(M.installExternalReviewInvalid), saidaDe(resultado));
  assert.ok(saidaDe(resultado).includes(M.configEnabledInvalid("externalReview", '"sim"')), saidaDe(resultado));
});

test("should finish the install with exit 0 and warn when reviewers is not an array or externalReview is not an object", () => {
  const casos = [
    ["reviewers", JSON.stringify({ externalReview: { enabled: true, reviewers: "x" } }),
      M.externalReviewReviewersInvalid("externalReview", '"x"', reviewerIds())],
    ["externalReview", JSON.stringify({ externalReview: "texto" }), M.configValueNotObject("externalReview", '"texto"')],
    ["options", JSON.stringify({ externalReview: { enabled: true, reviewers: ["codex"], options: "x" } }),
      M.configValueNotObject("externalReview.options", '"x"')],
  ];
  for (const [rotulo, configuracao, esperado] of casos) {
    const alvo = preparar(tempDir("install-revisao-"), configuracao);
    const antes = readFileSync(path.join(alvo.projeto, CONFIG), "utf8");
    const resultado = instalar(alvo);
    assert.equal(resultado.status, 0, `${rotulo}: ${resultado.stderr}`);
    assert.equal(readFileSync(path.join(alvo.projeto, CONFIG), "utf8"), antes, rotulo);
    assert.ok(saidaDe(resultado).includes(M.installExternalReviewInvalid), `${rotulo}: ${saidaDe(resultado)}`);
    assert.ok(saidaDe(resultado).includes(esperado), `${rotulo}: ${saidaDe(resultado)}`);
  }
});

const REFERENCIAS = path.join(RAIZ, "test", "fixtures", "install-05fe549");
const EXPECTED_RUNTIME_FILE_COUNT = RUNTIME_FILES.length + 1;
const printedRuntimeFileCounts = (text) => [...text.replace(/[│\s]/g, "").matchAll(/\((\d+)files/g)].map(([, count]) => Number(count));

for (const [estado, configuracao] of [["no-key", null], ["enabled", JSON.stringify(HABILITADA)], ["disabled", JSON.stringify(DESABILITADA)]]) {
  test(`should keep the install stdout, stderr and exit equal to those of 05fe549 with the external review ${estado}`, () => {
    const referencia = JSON.parse(readFileSync(path.join(REFERENCIAS, `${estado}.json`), "utf8"));
    const alvo = preparar(tempDir("install-referencia-"), configuracao);
    const resultado = instalar(alvo);
    assert.equal(resultado.status, referencia.status, resultado.stderr);
    assert.equal(normalizeInstallOutput(resultado.stdout, alvo.projeto), replaceRuntimeCount(referencia.stdout));
    assert.equal(normalizeInstallOutput(resultado.stderr, alvo.projeto), replaceRuntimeCount(referencia.stderr));
  });

  test(`should print the runtime file count as RUNTIME_FILES.length + 1 in every install output with the external review ${estado}`, () => {
    const target = preparar(tempDir("install-count-"), configuracao);
    const result = instalar(target);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(printedRuntimeFileCounts(result.stdout), [EXPECTED_RUNTIME_FILE_COUNT, EXPECTED_RUNTIME_FILE_COUNT]);
  });
}

test("should install the same files with an invalid config as with enabled false, except config.json and the installedAt of the manifest", () => {
  const base = tempDir("install-snapshot-");
  const instalacao = (configuracao) => {
    const alvo = preparar(base, configuracao);
    const resultado = instalar(alvo);
    assert.equal(resultado.status, 0, resultado.stderr);
    return {
      projeto: fotografar(alvo.projeto).arquivos,
      home: fotografar(alvo.home).arquivos,
      manifesto: manifestoSemTempo(alvo.projeto),
    };
  };
  const desabilitadaA = instalacao(JSON.stringify(DESABILITADA));
  const desabilitadaB = instalacao(JSON.stringify(DESABILITADA));
  assert.deepEqual(diferencas(desabilitadaA.projeto, desabilitadaB.projeto).filter((n) => !ARQUIVOS_COM_TEMPO.includes(n)), [],
    "entre duas instalacoes iguais so o manifesto pode mudar (installedAt)");
  assert.deepEqual(diferencas(desabilitadaA.home, desabilitadaB.home), []);
  assert.deepEqual(desabilitadaA.manifesto, desabilitadaB.manifesto);

  const invalida = instalacao(JSON.stringify({ externalReview: { enabled: "sim" } }));
  assert.deepEqual(diferencas(invalida.projeto, desabilitadaB.projeto)
    .filter((n) => n !== CONFIG && !ARQUIVOS_COM_TEMPO.includes(n)), []);
  assert.deepEqual(diferencas(invalida.home, desabilitadaB.home), []);
  assert.deepEqual(invalida.manifesto, desabilitadaB.manifesto);
});
