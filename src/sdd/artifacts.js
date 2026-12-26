// Descoberta dos artefatos de spec em disco, compartilhada pelos validadores (ADR-0012, ADR-0013).
//
// Existe porque `planFiles` e `specFiles` eram o mesmo corpo com um nome de arquivo diferente, e
// `SPECS_DIR` estava declarado duas vezes. Espelhar o papel do outro validador é o desenho; copiar
// o código não era necessário para isso.
import { existsSync } from "node:fs";
import path from "node:path";
import { UsageError } from "../core/errors.js";
import { ANCESTOR_STATES, CHANGE_STATES, DISK_QUERIES, ancestorsChange, ancestorsOf, lookupUnlessChanged } from "./local-copy.js";

export const SPECS_DIR = "specs";
export const ARCHIVE_DIR = "archive";

const NOME_ARQUIVADO = /^(\d{4}-\d{2}-\d{2})-(.+)$/;

// A raiz do repositório, subindo a partir de um diretório qualquer.
//
// Existe porque os comandos `spec` tratavam `path.resolve(".")` como raiz: rodados de dentro de
// `specs/<slug>/`, procuravam artefato em `specs/<slug>/specs` e não achavam nada. O `slugFromCwd`
// nunca devolvia slug pela CLI, porque recebia `repo === cwd` e a relativização dava sempre `..`.
//
// A subida PARA na fronteira do projeto — diretório com `.git` ou `package.json` — para nunca
// atravessar para um repositório de cima e responder sobre as specs de outra pessoa. Sem `specs/`
// no caminho, devolve o ponto de partida, que é o comportamento de hoje e a mensagem de hoje.
export function repoRoot(partida) {
  let atual = path.resolve(partida);
  for (;;) {
    if (existsSync(path.join(atual, SPECS_DIR))) return atual;
    if (existsSync(path.join(atual, ".git")) || existsSync(path.join(atual, "package.json"))) break;
    const pai = path.dirname(atual);
    if (pai === atual) break;
    atual = pai;
  }
  return path.resolve(partida);
}

// Os slugs que existem em disco, em ordem estável. Vazio quando `specs/` não existe — quem chama
// decide o que fazer, em vez de receber uma exceção por algo que é ausência legítima (DES-1).
//
// Fonte ÚNICA da listagem: o `artifactFiles` abaixo consome esta função em vez de repetir a
// descoberta. Duplicar descoberta foi reprovação do gate isolado na fatia 2, e este módulo
// nasceu justamente daquela reprovação.
//
// The listing is the one of `featureEntries`, without the folders that are links; a caller that already has it
// passes it as `listing`. A `specs/` that cannot be listed is not absence: it is a `UsageError`.
export function slugs(repo, listing = featureEntries(repo)) {
  if (listing.state !== "listed") throw new UsageError("specsNotListed", [listing.state]);
  return listing.names.filter((name) => !listing.links.includes(name));
}

// The feature folders under `specs/`, links included (a link is reported, never followed), and `archive`
// excluded, as `{ state: "listed", names, links }`, where `links` are the names that are links. A `specs/` that
// cannot be listed is `{ state: "no-permission" | "ancestor-swapped" }`. `specs/` itself is checked before it is
// listed and again after, by identity: `readdirSync` follows a link, so a `specs/` that is a link gave the names
// of its target, or none (R3-P2 of the external review of task-progress-log).
export function featureEntries(repo, disk = DISK_QUERIES) {
  const probe = path.posix.join(SPECS_DIR, "x");
  const before = ancestorsOf(repo, probe, disk);
  if (before.state === "absent") return listed([]);
  if (before.state !== "clear") return Object.freeze({ state: ANCESTOR_STATES[before.state] });
  const listing = lookupUnlessChanged(() => disk.readdir(path.join(repo, SPECS_DIR), { withFileTypes: true }));
  // The identity is confirmed before the listing is read, a denied listing included: a `specs/` swapped for a
  // link to a folder without permission is a swap, whatever its target is.
  const change = ancestorsChange(before, repo, probe, disk);
  if (change !== "same") return Object.freeze({ state: CHANGE_STATES[change] });
  if (listing.kind === "denied") return Object.freeze({ state: "no-permission" });
  if (listing.kind === "changed") return Object.freeze({ state: "ancestor-swapped" });
  return listed(listing.value.filter((entry) => entry.name !== ARCHIVE_DIR && (entry.isDirectory() || entry.isSymbolicLink())));
}

function listed(entries) {
  const sorted = [...entries].sort((first, second) => comparaTexto(first.name, second.name));
  return Object.freeze({
    state: "listed",
    names: Object.freeze(sorted.map((entry) => entry.name)),
    links: Object.freeze(sorted.filter((entry) => entry.isSymbolicLink()).map((entry) => entry.name)),
  });
}

// The allow list of slugs (SEC-1), the one the validators share: a slug only selects a name that the listing
// has. It reads `listing.names`, so the caller passes a listing whose `state` is `listed`.
export function featureNames(listing, slug) {
  return slug ? listing.names.filter((name) => name === slug) : listing.names;
}

// Um arquivo por slug, ou de todos os slugs. Nunca inventa caminho: só devolve o que existe.
export function artifactFiles(repo, slug, nomeDoArquivo) {
  const nomes = slug ? [slug] : slugs(repo);
  return nomes.map((nome) => path.join(repo, SPECS_DIR, nome, nomeDoArquivo)).filter(existsSync);
}

// As fatias em specs/archive/, uma entrada por subpasta. A entrada é discriminada por `recognized`
// (DES-1, sem `null` como sentinela): reconhecida carrega `date` e `slug`; fora do padrão
// AAAA-MM-DD-<slug> carrega só `name` e `path`, e NÃO some, porque a listagem mostra exatamente o que
// está no archive. Sem a pasta, ou com `specs/archive` que não é diretório, devolve vazio sem lançar.
// A folder without permission, or changed in the middle of the listing, is empty too; a link to a folder is
// followed.
export function archivedEntries(repo, disk = DISK_QUERIES) {
  const raiz = path.join(repo, SPECS_DIR, ARCHIVE_DIR);
  const listing = lookupUnlessChanged(() => disk.readdir(raiz, { withFileTypes: true }));
  if (listing.kind !== "value") return [];
  return listing.value
    .filter((entrada) => entrada.isDirectory())
    .map((entrada) => {
      const base = { name: entrada.name, path: path.join(SPECS_DIR, ARCHIVE_DIR, entrada.name) };
      const casou = NOME_ARQUIVADO.exec(entrada.name);
      return casou ? { ...base, recognized: true, date: casou[1], slug: casou[2] } : { ...base, recognized: false };
    })
    .sort(ordemDeArquivada);
}

// Reconhecidos por data decrescente e slug crescente; os fora do padrão no fim, por nome.
function ordemDeArquivada(primeira, segunda) {
  if (!primeira.recognized || !segunda.recognized) {
    if (primeira.recognized) return -1;
    if (segunda.recognized) return 1;
    return comparaTexto(primeira.name, segunda.name);
  }
  return comparaTexto(segunda.date, primeira.date) || comparaTexto(primeira.slug, segunda.slug);
}

function comparaTexto(esquerda, direita) {
  if (esquerda === direita) return 0;
  return esquerda < direita ? -1 : 1;
}

// Onde um slug vive. `reserved` é o nome do próprio archive; ativa vence arquivada.
export function locate(repo, slug, listing = featureEntries(repo), disk = DISK_QUERIES) {
  if (slug === ARCHIVE_DIR) return { state: "reserved" };
  if (slugs(repo, listing).includes(slug)) return { state: "active" };
  const paths = archivedEntries(repo, disk)
    .filter((entrada) => entrada.recognized && entrada.slug === slug)
    .map((entrada) => entrada.path);
  if (paths.length > 0) return { state: "archived", paths };
  return { state: "absent" };
}

// A listed link is a name the validators report, so an archived feature with the same slug does not hide it.
export function locateListed(repo, slug, listing, disk = DISK_QUERIES) {
  if (listing.state === "listed" && listing.links.includes(slug)) return { state: "linked" };
  return locate(repo, slug, listing, disk);
}
