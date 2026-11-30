import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createReviewIo } from "../../bin/review-io.js";
import { MARCA_DO_BLOQUEIO } from "../helpers/bloqueia-codex-real.mjs";
import { tempDir } from "../../scripts/lib/tmp.mjs";
import { criarCodexFalso, pathSemCodex, VERSAO_FALSA } from "../helpers/codex-falso.js";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const relativo = (caminho) => path.relative(RAIZ, caminho).split(path.sep).join("/");

function testesDe(diretorio) {
  return readdirSync(diretorio, { withFileTypes: true }).flatMap((entrada) => {
    const caminho = path.join(diretorio, entrada.name);
    if (entrada.isDirectory()) return testesDe(caminho);
    return entrada.name.endsWith(".test.js") ? [caminho] : [];
  });
}

test("should leave no directory of the test PATH containing a codex file", () => {
  const pastasComCodex = pathSemCodex()
    .split(path.delimiter)
    .filter((pasta) => pasta !== "" && existsSync(path.join(pasta, "codex")));
  assert.deepEqual(pastasComCodex, [], `o PATH de teste ainda tem um codex real em: ${pastasComCodex.join(", ")}`);
});

test("should answer the fake codex version when run through the test environment", () => {
  const resultado = createReviewIo({ env: criarCodexFalso("ok").env })
    .run("codex", ["--version"], { cwd: tempDir("sem-codex-real-") });
  assert.equal(resultado.stdout?.trim(), VERSAO_FALSA, `codex --version no ambiente de teste nao devolveu a marca do falso (outcome: ${resultado.outcome})`);
});

const PURE_PARSERS = new Set(["lerArvore", "lerBatch", "lerRaizECommit", "parseStatusPaths", "separarPorNulo", "withoutRepositoryLocalVariables"]);
const STATIC_IMPORTS = /import\s+([^;]+?)\s+from\s+["'][^"']*review-io\.js["']/g;
const DYNAMIC_IMPORT = /import\(\s*["'][^"']*review-io\.js["']\s*\)/;
const CLI_REVIEW = /"review",\s*"external"/;

function canRunTheReviewer(source) {
  if (CLI_REVIEW.test(source) || DYNAMIC_IMPORT.test(source)) return true;
  return [...source.matchAll(STATIC_IMPORTS)].some(([, clause]) => {
    const specifiers = clause.trim();
    if (!specifiers.startsWith("{")) return true;
    return specifiers.slice(1, -1).split(",").map((name) => name.trim().split(/\s+as\s+/)[0]).filter(Boolean)
      .some((name) => !PURE_PARSERS.has(name));
  });
}

test("should flag the imports that can run the reviewer and leave the pure parsers alone", () => {
  const casos = [
    ['import { lerBatch, separarPorNulo } from "../../bin/review-io.js";', false],
    ['import { createReviewIo } from "../../bin/review-io.js";', true],
    ['import { createReviewIo as criar } from "../../bin/review-io.js";', true],
    ['import * as io from "../../bin/review-io.js";', true],
    ['const io = await import("../../bin/review-io.js");', true],
    ['cli(["review", "external", "demo"]);', true],
  ];
  for (const [fonte, esperado] of casos) assert.equal(canRunTheReviewer(fonte), esperado, fonte);
});

test("should import codex-falso.js in every test file that runs the external review", () => {
  const semFalso = testesDe(path.join(RAIZ, "test"))
    .filter((arquivo) => {
      const conteudo = readFileSync(arquivo, "utf8");
      return canRunTheReviewer(conteudo) && !conteudo.includes("codex-falso.js");
    })
    .map(relativo);
  assert.deepEqual(semFalso, [], `arquivos que rodam a revisao externa sem o codex falso: ${semFalso.join(", ")}`);
});

test("should preload the codex blocker in the test and coverage scripts", () => {
  const scripts = JSON.parse(readFileSync(path.join(RAIZ, "package.json"), "utf8")).scripts;
  const semBloqueio = ["test", "coverage"].filter((nome) => !scripts[nome].includes("--import ./test/helpers/bloqueia-codex-real.mjs"));
  assert.deepEqual(semBloqueio, [], `scripts sem o bloqueio do codex real: ${semBloqueio.join(", ")}`);
});

test("should hit the blocker and never the real codex when a test calls codex with the ambient PATH", () => {
  const resultado = createReviewIo({ env: process.env }).run("codex", ["--version"], { cwd: tempDir("sem-codex-real-") });
  assert.equal(resultado.status, 97, `o codex do PATH ambiente nao e o bloqueio (outcome: ${resultado.outcome})`);
  assert.equal(resultado.stderr.trim(), MARCA_DO_BLOQUEIO);
});
