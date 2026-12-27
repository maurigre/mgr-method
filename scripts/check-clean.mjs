#!/usr/bin/env node
// Reproduz a condicao do CI num comando (feature leis-de-verificacao, task P1.5).
// Ferramenta de desenvolvimento do repo — fora do tarball npm.
//
// POR QUE ELE EXISTE, e e um erro real medido: duas vezes nesta serie o CI reprovou algo que passava
// na maquina. Nas duas o motivo foi o ambiente, nao o codigo:
//   1. dez testes liam a instalacao de dogfooding do repo (`.claude/`, `.mgr-core/`), que e
//      gitignored e NAO existe no checkout do CI;
//   2. uma fixture herdava o idioma do ambiente, e o runner nao tem locale pt_BR.
//   3. (2026-11-19, PR #54) 22 testes comparavam a linha de erro exata, e o runner define `CI`: o
//      picocolors liga a cor quando ve `CI`, a linha chegou com codigos ANSI, e o check passava aqui
//      porque nao definia `CI`.
// E na segunda vez a conferencia manual nao pegou porque eu a rodei COM o locale desta maquina, e
// depois nao a repeti apos mudar codigo. Virou comando para deixar de depender de eu lembrar.
//
// O QUE ELE NAO FAZ: nao substitui o CI. Ele reproduz tres condicoes — arvore sem os arquivos
// gitignored, locale neutro e a variavel `CI` — e nao reproduz sistema operacional, versao de Node nem rede do
// runner. Verde aqui NAO prova verde la; vermelho aqui prova vermelho la.

import { execFileSync, execSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import path from "node:path";
import { tempDir } from "./lib/tmp.mjs";

const RAIZ = process.cwd();

// O ambiente do runner: locale neutro, sem LANG, e `CI` definida. Sem `NO_COLOR` nem `FORCE_COLOR`
// herdados desta maquina: qualquer um deles mudaria a cor da saida e esconderia o que o CI ve.
export function ambienteDoCi(base = process.env) {
  const env = { ...base, LC_ALL: "C", CI: "true" };
  for (const chave of ["LANG", "LANGUAGE", "NO_COLOR", "FORCE_COLOR"]) delete env[chave];
  return env;
}

/** Arquivos versionaveis ainda nao commitados: eles precisam ir para a arvore limpa. */
export function pendentes(raiz = RAIZ) {
  // LOG-2: par de logs em volta do subprocesso.
  console.log("  lendo os arquivos pendentes (git status)");
  const saida = execSync("git status --porcelain", { cwd: raiz, encoding: "utf8" });
  console.log(`  lidos: ${saida.split("\n").filter(Boolean).length} caminho(s) em stage ou modificados`);
  return saida
    .split("\n")
    .filter(Boolean)
    .map((linha) => destinoDaLinha(linha))
    .filter((relativo) => existsSync(path.join(raiz, relativo)));
}

// Renomeacao (`R`) e copia (`C`) no indice aparecem como `R  antigo -> novo`: o novo e o arquivo a
// copiar; na renomeacao o antigo e a remover, e na copia ele continua. Sem isto o texto inteiro
// `antigo -> novo` virava um caminho que nao existe, e a arvore limpa ficava com o arquivo antigo e
// sem o novo (achado na fatia reorganiza-src: 46 `git mv`).
const temOrigemEDestino = (linha) => linha[0] === "R" || linha[0] === "C";
const caminhoDaLinha = (linha) => linha.slice(3).trim();
const destinoDaLinha = (linha) => (temOrigemEDestino(linha) ? caminhoDaLinha(linha).split(" -> ")[1] : caminhoDaLinha(linha));
const origemDaRenomeacao = (linha) => caminhoDaLinha(linha).split(" -> ")[0];

/**
 * Arquivos apagados na arvore ou no indice (status `D` em qualquer coluna). Eles NAO existem no
 * worktree, por isso `pendentes()` os descarta, e sem esta lista a arvore limpa ficaria com o
 * arquivo que o desenvolvedor apagou.
 */
export function removidos(raiz = RAIZ) {
  // LOG-2: par de logs em volta do subprocesso.
  console.log("  lendo os arquivos removidos (git status)");
  const saida = execSync("git status --porcelain", { cwd: raiz, encoding: "utf8" });
  const linhas = saida.split("\n").filter(Boolean);
  const lista = [
    ...linhas.filter((linha) => linha[0] === "D" || linha[1] === "D").map(destinoDaLinha),
    ...linhas.filter((linha) => linha[0] === "R").map(origemDaRenomeacao),
  ];
  console.log(`  lidos: ${lista.length} caminho(s) removido(s) em stage ou na arvore`);
  return lista;
}

// Remove a arvore e nunca lanca: ela roda no `finally` e no caminho de erro, e uma excecao aqui
// substituiria o motivo real da falha pelo problema da limpeza.
function removeArvore(destino) {
  console.log(`  removendo a arvore ${destino}`);
  try {
    execFileSync("git", ["worktree", "remove", "--force", destino], { cwd: RAIZ });
    console.log("  arvore removida");
  } catch (erro) {
    console.error(`  AVISO: a arvore ${destino} ficou em disco (${erro.message}). Rode: git worktree prune`);
  }
}

// A arvore e criada DENTRO do try de quem chama? Nao: ela e criada aqui, e por isso a limpeza do
// caminho de erro tambem e daqui. Sem isso, uma falha entre o `worktree add` e o `return` deixava
// arvore registrada em `.git/worktrees` e diretorio temporario orfaos.
function montaArvore() {
  const destino = tempDir("mgr-limpo-");
  console.log(`  criando a arvore em ${destino}`);
  execFileSync("git", ["worktree", "add", "-q", "--detach", destino, "HEAD"], { cwd: RAIZ });
  console.log("  arvore criada no HEAD");
  try {
    // LOG-1: par de logs em volta da remocao, para o numero de arquivos apagados ficar visivel.
    const apagados = removidos();
    console.log(`  removendo ${apagados.length} arquivo(s) apagado(s) da arvore`);
    for (const relativo of apagados) {
      rmSync(path.join(destino, relativo), { force: true });
    }
    console.log("  remocao concluida");
    const copiados = pendentes();
    console.log(`  copiando ${copiados.length} arquivo(s) pendente(s) para a arvore`);
    for (const relativo of copiados) {
      mkdirSync(path.dirname(path.join(destino, relativo)), { recursive: true });
      cpSync(path.join(RAIZ, relativo), path.join(destino, relativo), { recursive: true });
    }
    console.log("  copia concluida; ligando node_modules");
    symlinkSync(path.join(RAIZ, "node_modules"), path.join(destino, "node_modules"), "dir");
    console.log("  node_modules ligado");
  } catch (erro) {
    removeArvore(destino);
    throw erro;
  }
  return destino;
}

const PASSOS = [
  ["npm test", ["npm", "test"]],
  ["npm run check:laws", ["npm", "run", "check:laws"]],
  ["npm run check:claims", ["npm", "run", "check:claims"]],
  ["npx eslint .", ["npx", "eslint", "."]],
];

function main() {
  const arvore = montaArvore();
  const gitignorados = [".claude", ".mgr-core"].filter((d) => existsSync(path.join(arvore, d)));
  const falhas = [];

  try {
    console.log(`arvore limpa em ${arvore}`);
    console.log(`  gitignorados presentes: ${gitignorados.length ? gitignorados.join(", ") : "nenhum (e a condicao do CI)"}`);
    console.log("  ambiente: LC_ALL=C, CI=true, sem LANG, LANGUAGE, NO_COLOR e FORCE_COLOR");
    console.log("");

    for (const [rotulo, comando] of PASSOS) {
      // O codigo de saida vem do PROCESSO, nunca depois de um pipe: `cmd | tail` faz `$?` ser do
      // tail, e isso ja mascarou lint quebrado numa sessao inteira.
      let codigo = 0;
      console.log(`  rodando ${rotulo}`);
      // No output limit: the suite passed 1 MiB, the default, and a green run was killed and reported as red.
      try {
        execFileSync(comando[0], comando.slice(1), { cwd: arvore, env: ambienteDoCi(), stdio: "pipe", maxBuffer: Infinity });
      } catch (erro) {
        codigo = erro.status ?? 1;
        falhas.push([rotulo, `${erro.stdout ?? ""}${erro.stderr ?? ""}`]);
      }
      console.log(`  ${codigo === 0 ? "ok  " : "FALHOU"} ${rotulo} (exit ${codigo})`);
    }
  } finally {
    removeArvore(arvore);
  }

  console.log("");
  if (falhas.length) {
    for (const [rotulo, saida] of falhas) {
      console.error(`--- ${rotulo} ---`);
      console.error(saida.split("\n").slice(-30).join("\n"));
    }
    console.error(`check-clean: ${falhas.length} passo(s) falharam em ambiente limpo`);
    console.error("Isto reproduz o CI em tres condicoes. Vermelho aqui e vermelho la.");
    return 1;
  }
  console.log("check-clean OK — os quatro passos passam sem os gitignorados, com locale neutro e com CI=true");
  console.log("Isto NAO prova verde no CI: sistema, versao de Node e rede do runner nao sao reproduzidos.");
  return 0;
}

if (process.argv[1] && process.argv[1].endsWith("check-clean.mjs")) {
  process.exit(main());
}

export { montaArvore };
