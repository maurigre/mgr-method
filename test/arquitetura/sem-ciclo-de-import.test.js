import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const IMPORT_RELATIVO = /(?:^|\n)\s*(?:import|export)[^;]*?from\s+["'](\.[^"']+)["']/g;

function modulosDe(diretorio) {
  return readdirSync(diretorio).flatMap((nome) => {
    const caminho = path.join(diretorio, nome);
    if (statSync(caminho).isDirectory()) return modulosDe(caminho);
    return nome.endsWith(".js") ? [caminho] : [];
  });
}

function grafoDeImports(modulos) {
  const conhecidos = new Set(modulos);
  return new Map(modulos.map((modulo) => [
    modulo,
    [...readFileSync(modulo, "utf8").matchAll(IMPORT_RELATIVO)]
      .map(([, relativo]) => path.resolve(path.dirname(modulo), relativo))
      .filter((alvo) => conhecidos.has(alvo)),
  ]));
}

function ciclosDe(grafo) {
  const ciclos = [];
  const estado = new Map();
  const pilha = [];
  const visitar = (modulo) => {
    estado.set(modulo, "aberto");
    pilha.push(modulo);
    for (const alvo of grafo.get(modulo)) {
      if (estado.get(alvo) === "aberto") ciclos.push([...pilha.slice(pilha.indexOf(alvo)), alvo].map((caminho) => path.relative(RAIZ, caminho)).join(" -> "));
      else if (!estado.has(alvo)) visitar(alvo);
    }
    pilha.pop();
    estado.set(modulo, "fechado");
  };
  for (const modulo of grafo.keys()) if (!estado.has(modulo)) visitar(modulo);
  return ciclos;
}

test("should have no circular import among the modules of src and bin (MNT-2)", () => {
  const grafo = grafoDeImports([...modulosDe(path.join(RAIZ, "src")), ...modulosDe(path.join(RAIZ, "bin"))]);
  assert.deepEqual(ciclosDe(grafo), []);
});

function folderGraph(moduleGraph) {
  const folderOf = (module) => {
    const folder = path.dirname(module);
    return folder === path.join(RAIZ, "src") ? module : folder;
  };
  const folders = new Map();
  for (const [module, targets] of moduleGraph) {
    const source = folderOf(module);
    const known = folders.get(source) ?? new Set();
    for (const target of targets) if (folderOf(target) !== source) known.add(folderOf(target));
    folders.set(source, known);
  }
  return folders;
}

test("should have no cycle among the folders of src (ADR-0035)", () => {
  assert.deepEqual(ciclosDe(folderGraph(grafoDeImports(modulosDe(path.join(RAIZ, "src"))))), []);
});

test("should report a cycle between two folders whose modules form none", () => {
  const module = (name) => path.join(RAIZ, "src", name);
  const graph = new Map([
    [module("sdd/a.js"), [module("session/b.js")]],
    [module("session/b.js"), []],
    [module("session/c.js"), [module("sdd/d.js")]],
    [module("sdd/d.js"), []],
  ]);
  assert.deepEqual(ciclosDe(graph), []);
  assert.deepEqual(ciclosDe(folderGraph(graph)), ["src/sdd -> src/session -> src/sdd"]);
});

test("should report a cycle that the import graph closes", () => {
  const modulo = (nome) => path.join(RAIZ, "src", nome);
  const grafo = new Map([
    [modulo("catalog.js"), [modulo("errors.js")]],
    [modulo("errors.js"), [modulo("messages.js")]],
    [modulo("messages.js"), [modulo("catalog.js")]],
  ]);
  assert.deepEqual(ciclosDe(grafo), ["src/catalog.js -> src/errors.js -> src/messages.js -> src/catalog.js"]);
});
