// Borda de PROCESSO da revisão externa (spec da fatia revisor-externo, DT-4): roda o revisor e o `git`.
// Fica em `bin/` porque nenhum arquivo de `src/` usa `child_process` (docs/sdd/02-architecture.md); a
// cola em `src/commands/review.js` recebe esta borda por injeção, e o teste a troca pelo `codex` falso
// no PATH, sem fake de função.
//
// O que esta borda NÃO faz: decidir, imprimir ou interpretar. O log antes e depois de cada subprocesso
// (LOG-2) é da cola, que tem o `io`. Aqui só se roda, captura e devolve resultado discriminado (DES-1).
//
// SEC-4: argv sempre separado, `shell: false`. O git é só leitura (CONSTITUTION §5) e roda com
// GIT_OPTIONAL_LOCKS=0, como em `bin/git-index.js`.
import { spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { Buffer } from "node:buffer";
import { OID } from "../src/sdd/external-review.js";

// stdout e stderr vão para ARQUIVO, e não para o buffer do `spawnSync`: o padrão do Node é 1 MiB, e o
// fluxo JSONL de uma revisão (ou o conteúdo dos arquivos pelo `cat-file`) pode passar disso. Passar do
// limite mata o filho. Sem teto de tempo na 0.7.0 (CHECKPOINT 2, P-2): o teto vem da medição real.
function executar(binary, argv, { cwd, env, input, pasta }) {
  const arquivoOut = path.join(pasta, "stdout");
  const arquivoErr = path.join(pasta, "stderr");
  const fdOut = openSync(arquivoOut, "w");
  let resultado;
  try {
    const fdErr = openSync(arquivoErr, "w");
    try {
      resultado = spawnSync(binary, argv, {
        cwd,
        env,
        shell: false,
        input,
        stdio: [input === undefined ? "ignore" : "pipe", fdOut, fdErr],
      });
    } finally {
      closeSync(fdErr);
    }
  } finally {
    closeSync(fdOut);
  }
  if (resultado.error?.code === "ENOENT") return { outcome: "not-found" };
  if (resultado.error) return { outcome: "failed-to-start", code: resultado.error.code ?? "UNKNOWN" };
  return {
    outcome: "exited",
    status: resultado.status ?? -1,
    stdout: readFileSync(arquivoOut),
    stderr: readFileSync(arquivoErr),
  };
}

// Cada execução tem a sua pasta temporária, removida no `finally` (QUAL-5).
function comPasta(tmpRoot, corpo) {
  const pasta = mkdtempSync(path.join(tmpRoot, "mgr-review-"));
  try {
    return corpo(pasta);
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
}

const comoTexto = (resultado) => (resultado.outcome === "exited"
  ? { ...resultado, stdout: resultado.stdout.toString("utf8"), stderr: resultado.stderr.toString("utf8") }
  : resultado);

// Lê a saída do `git cat-file --batch` para os oids pedidos: `<oid> <type> <size>\n<conteúdo>\n`, ou
// `<oid> missing\n`. Devolve o tipo cru e os bytes; quem decide o que cada tipo significa é o núcleo.
// Saída que não fecha exatamente com os pedidos é falha alta, nunca conteúdo desalinhado (R1-P2).
export function lerBatch(saida, pedidos) {
  const objetos = [];
  let posicao = 0;
  for (const oid of pedidos) {
    const fimDoCabecalho = saida.indexOf(0x0a, posicao);
    if (fimDoCabecalho < 0) return { ok: false };
    const campos = saida.subarray(posicao, fimDoCabecalho).toString("utf8").split(" ");
    posicao = fimDoCabecalho + 1;
    // O cabeçalho tem de ser o do oid pedido, em ordem: outro oid desalinharia o conteúdo (QUAL-2).
    if (campos[0] !== oid) return { ok: false };
    if (campos.length === 2 && campos[1] === "missing") {
      objetos.push({ oid, found: false });
      continue;
    }
    if (campos.length !== 3 || !/^[a-z]+$/.test(campos[1]) || !/^\d+$/.test(campos[2])) return { ok: false };
    const tamanho = Number(campos[2]);
    if (posicao + tamanho + 1 > saida.length || saida[posicao + tamanho] !== 0x0a) return { ok: false };
    objetos.push({ oid, found: true, type: campos[1], content: saida.subarray(posicao, posicao + tamanho) });
    posicao += tamanho + 1;
  }
  return posicao === saida.length ? { ok: true, objects: objetos } : { ok: false };
}

// `git ls-tree -r -z`: cada entrada é `<modo> <tipo> <oid>\t<caminho>\0`, com o caminho em bytes crus.
// `git rev-parse --show-toplevel HEAD`: `<raiz>\n<commit>\n`. O commit é a ÚLTIMA linha, porque a raiz
// absoluta pode conter quebra de linha (QUAL-2). Saída fora desse formato é `{ ok: false }`.
export function lerRaizECommit(saida) {
  const texto = saida.toString("utf8");
  // The output ends with a line break; without it, it was cut (R7-P2).
  if (!texto.endsWith("\n")) return { ok: false };
  const corpo = texto.slice(0, -1);
  const quebra = corpo.lastIndexOf("\n");
  const toplevel = corpo.slice(0, quebra);
  const commit = corpo.slice(quebra + 1);
  if (quebra <= 0 || !path.isAbsolute(toplevel) || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit)) return { ok: false };
  return { ok: true, toplevel, commit };
}

const CABECALHO_DA_ARVORE = [/^[0-7]{6}$/, /^[a-z]+$/, /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/];

export function lerArvore(saida) {
  const entradas = [];
  let posicao = 0;
  while (posicao < saida.length) {
    const fim = saida.indexOf(0x00, posicao);
    if (fim < 0) return { ok: false };
    const registro = saida.subarray(posicao, fim);
    const tab = registro.indexOf(0x09);
    if (tab < 0) return { ok: false };
    const campos = registro.subarray(0, tab).toString("utf8").split(" ");
    const caminho = registro.subarray(tab + 1);
    // Cabeçalho `<modo> <tipo> <oid>` completo e caminho não vazio; o resto é saída que não fecha.
    if (campos.length !== 3 || !CABECALHO_DA_ARVORE.every((forma, indice) => forma.test(campos[indice])) || caminho.length === 0) {
      return { ok: false };
    }
    const [mode, type, oid] = campos;
    entradas.push({ mode, type, oid, path: Buffer.from(caminho) });
    posicao = fim + 1;
  }
  return { ok: true, entries: entradas };
}

// Os registros de uma saída `-z`. Saída não vazia que não termina em NUL foi truncada: `null`, nunca uma
// lista que pareça completa (QUAL-2).
export const separarPorNulo = (saida) => {
  if (saida.length > 0 && saida[saida.length - 1] !== 0x00) return null;
  const partes = [];
  let posicao = 0;
  while (posicao < saida.length) {
    const fim = saida.indexOf(0x00, posicao);
    // Git never prints an empty path: an empty record means malformed output (R7-S1).
    if (fim === posicao) return null;
    partes.push(Buffer.from(saida.subarray(posicao, fim)));
    posicao = fim + 1;
  }
  return partes;
};

// `git status --porcelain=v1 -z --no-renames`: each entry is `XY <path>\0`, with two status characters,
// one space and a non-empty path. Output that does not close in this format is `null`, never a list
// that looks complete (QUAL-2).
const STATUS_SEPARATOR = 0x20;
const STATUS_PATH_START = 3;

// The XY pairs `git status --porcelain=v1` emits, from the table in git-status(1) (git 2.43,
// /usr/share/man/man1/git-status.1.gz, lines 434-459). Renames and copies (R, C) are left out because the
// call passes --no-renames, and `!!` because it does not pass --ignored.
const STATUS_PAIRS = new Set([
  ...["A", "M", "D", "T"].map((y) => ` ${y}`),
  ...["M", "T", "A"].flatMap((x) => [" ", "M", "T", "D"].map((y) => `${x}${y}`)),
  "D ",
  "DD", "AU", "UD", "UA", "DU", "AA", "UU",
  "??",
]);

// The entries with the path in raw bytes (DT-5 of review-proof-by-hash): the core decides what to do with a
// name that is not UTF-8.
export function parseStatusEntries(output) {
  const records = separarPorNulo(output);
  if (records === null) return null;
  const entries = [];
  for (const record of records) {
    const xy = record.subarray(0, 2).toString("latin1");
    if (record.length <= STATUS_PATH_START || record[2] !== STATUS_SEPARATOR || !STATUS_PAIRS.has(xy)) return null;
    entries.push({ xy, path: Buffer.from(record.subarray(STATUS_PATH_START)) });
  }
  return entries;
}

// The paths alone, still in raw bytes, as `changedFiles` does: a name that is not UTF-8 is the caller's to decide.
export function parseStatusPaths(output) {
  const entries = parseStatusEntries(output);
  return entries === null ? null : entries.map((entry) => entry.path);
}

// `git ls-files -s -z`: each entry is `<mode> <oid> <stage>\t<path>\0`, with the path in raw bytes. The stage
// goes from 0 to 3: 1 to 3 are the sides of a conflict (PM-5). Output that does not close is `null`.
const INDEX_MODE = /^[0-7]{6}$/;
const INDEX_STAGE = /^[0-3]$/;
const TAB = 0x09;

// The header `<mode> <oid> <stage>` field by field, with the oid of the core's single domain (`OID`).
function indexHeader(bytes) {
  const fields = bytes.toString("latin1").split(" ");
  if (fields.length !== 3) return null;
  const [mode, oid, stage] = fields;
  return INDEX_MODE.test(mode) && OID.test(oid) && INDEX_STAGE.test(stage) ? { mode, oid, stage: Number(stage) } : null;
}

export function parseIndex(output) {
  const records = separarPorNulo(output);
  if (records === null) return null;
  const entries = [];
  for (const record of records) {
    const tab = record.indexOf(TAB);
    const header = tab < 0 ? null : indexHeader(record.subarray(0, tab));
    if (header === null || tab === record.length - 1) return null;
    entries.push({ ...header, path: Buffer.from(record.subarray(tab + 1)) });
  }
  return entries;
}

// `git hash-object -- <path>...`: exactly one oid per path, one per line, in the order of the paths.

export function parseOids(output, count) {
  const text = output.toString("utf8");
  if (count === 0) return text === "" ? [] : null;
  if (!text.endsWith("\n")) return null;
  const oids = text.slice(0, -1).split("\n");
  return oids.length === count && oids.every((oid) => OID.test(oid)) ? oids : null;
}

// `git rev-parse --show-toplevel`: one absolute path on one line, with the final line break. A root with a
// line break in it, or an output without the final break, is `null`: the core accepts a root only on one line,
// and a wrong root that still fits is caught by the comparison of identity with the root of the MGR.
export function parseToplevel(output) {
  const text = output.toString("utf8");
  if (!text.endsWith("\n")) return null;
  const root = text.slice(0, -1);
  return root.includes("\n") || !path.isAbsolute(root) ? null : root;
}

// The variables git itself lists as local to a repository (`git rev-parse --local-env-vars`, git 2.43).
// Inherited from the environment they would point every call, the submodule one included, at another
// repository than the folder git runs in (R8-P1); the review always reads the repository at its cwd.
const REPOSITORY_LOCAL_VARIABLES = [
  "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_CONFIG", "GIT_CONFIG_PARAMETERS", "GIT_CONFIG_COUNT", "GIT_OBJECT_DIRECTORY",
  "GIT_DIR", "GIT_WORK_TREE", "GIT_IMPLICIT_WORK_TREE", "GIT_GRAFT_FILE", "GIT_INDEX_FILE", "GIT_NO_REPLACE_OBJECTS",
  "GIT_REPLACE_REF_BASE", "GIT_PREFIX", "GIT_SHALLOW_FILE", "GIT_COMMON_DIR",
];

export const withoutRepositoryLocalVariables = (env) =>
  Object.fromEntries(Object.entries(env).filter(([name]) => !REPOSITORY_LOCAL_VARIABLES.includes(name)));

const STATUS_ARGV = Object.freeze(["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all", "--ignore-submodules=none"]);

export function createReviewIo({ env = process.env, tmpRoot = os.tmpdir() } = {}) {
  const envDoGit = { ...withoutRepositoryLocalVariables(env), GIT_OPTIONAL_LOCKS: "0" };
  const git = (cwd, argv, input) =>
    comPasta(tmpRoot, (pasta) => executar("git", argv, { cwd, env: envDoGit, input, pasta }));
  const gitOk = (resultado) => resultado.outcome === "exited" && resultado.status === 0;
  const resolver = (cwd, ref) => {
    if (typeof ref !== "string" || ref === "" || ref.startsWith("-")) return { found: false };
    const resultado = git(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
    return gitOk(resultado) ? { found: true, commit: resultado.stdout.toString("utf8").trim() } : { found: false };
  };
  // The `--` ends the revisions: without it, a file named `HEAD` at the root makes git refuse the argument.
  const changedNames = (cwd, revisions) => {
    const result = git(cwd, ["diff", "--name-only", "--no-renames", "--ignore-submodules=none", "-z", ...revisions, "--"]);
    if (!gitOk(result)) return { ok: false };
    const files = separarPorNulo(result.stdout);
    return files === null ? { ok: false } : { ok: true, files };
  };

  return {
    // Chamada curta (versão, login): a saída volta como texto.
    run(binary, argv, { cwd }) {
      return comoTexto(comPasta(tmpRoot, (pasta) => executar(binary, argv, { cwd, env, pasta })));
    },

    // A revisão: grava o schema na pasta da execução, monta o argv com os caminhos dela e devolve a
    // última mensagem, se o revisor a escreveu.
    review(binary, montarArgv, { cwd, schema }) {
      return comPasta(tmpRoot, (pasta) => {
        const schemaFile = path.join(pasta, "schema.json");
        const lastMessageFile = path.join(pasta, "last-message.json");
        writeFileSync(schemaFile, JSON.stringify(schema), "utf8");
        const resultado = comoTexto(executar(binary, montarArgv({ schemaFile, lastMessageFile }), { cwd, env, pasta }));
        if (resultado.outcome !== "exited") return resultado;
        const lastMessage = existsSync(lastMessageFile)
          ? { present: true, text: readFileSync(lastMessageFile, "utf8") }
          : { present: false };
        return { ...resultado, lastMessage };
      });
    },

    git: {
      isRepo(cwd) {
        const resultado = git(cwd, ["rev-parse", "--is-inside-work-tree"]);
        return gitOk(resultado) && resultado.stdout.toString("utf8").trim() === "true";
      },
      // Ref que começa por `-` seria lida como opção do git: recusada antes de chegar ao argv.
      resolve: resolver,
      head: (cwd) => resolver(cwd, "HEAD"),
      // Três pontos: desde a merge-base. `--no-renames`: rename aparece como remoção mais inclusão. Os
      // nomes saem em bytes crus: o núcleo decide o que fazer com o que não é UTF-8 (R4-P2).
      changedFiles: (cwd, baseCommit) => changedNames(cwd, [`${baseCommit}...HEAD`]),
      // Two commits compared directly, with no merge base: what the review pack needs when a rebase dropped the
      // snapshot commit from the history.
      filesSince: (cwd, commit) => changedNames(cwd, [commit, "HEAD"]),
      dirty(cwd) {
        const resultado = git(cwd, STATUS_ARGV);
        if (!gitOk(resultado)) return { ok: false };
        const files = parseStatusPaths(resultado.stdout);
        return files === null ? { ok: false } : { ok: true, files };
      },
      // The same `status` as `dirty`, with each path in raw bytes and its XY pair (DT-5 of review-proof-by-hash).
      changed(cwd) {
        const result = git(cwd, STATUS_ARGV);
        if (!gitOk(result)) return { ok: false };
        const entries = parseStatusEntries(result.stdout);
        return entries === null ? { ok: false } : { ok: true, entries };
      },
      // The names staged against the HEAD (the whole index when there is no HEAD, PM-3), a rename as a removal
      // plus an addition. One subprocess per function, so the log wrapper has a line before and after each (LOG-2).
      stagedNames(cwd) {
        const result = git(cwd, ["diff", "--cached", "--name-only", "-z", "--no-renames", "--ignore-submodules=none"]);
        if (!gitOk(result)) return { ok: false };
        const names = separarPorNulo(result.stdout);
        return names === null ? { ok: false } : { ok: true, names };
      },
      // Every entry of the index. No path in the argv: a name with `*` would be a pathspec (PM-6). Precondition
      // (PM-4): `cwd` is the root of the work tree, which the core checks before calling, because from a subfolder
      // `ls-files` lists only that subtree, relative to it.
      index(cwd) {
        const result = git(cwd, ["ls-files", "-s", "-z"]);
        if (!gitOk(result)) return { ok: false };
        const entries = parseIndex(result.stdout);
        return entries === null ? { ok: false } : { ok: true, entries };
      },
      // The oid git would give each path, through the filters of the path (PM-1); never written (`-w`) and never
      // from the standard input.
      blobOids(cwd, paths) {
        if (paths.length === 0) return { ok: true, oids: [] };
        const result = git(cwd, ["hash-object", "--", ...paths]);
        if (!gitOk(result)) return { ok: false };
        const oids = parseOids(result.stdout, paths.length);
        return oids === null ? { ok: false } : { ok: true, oids };
      },
      // The root of the work tree the cwd is in; the core compares it with the root of the MGR (PM-4).
      toplevel(cwd) {
        const result = git(cwd, ["rev-parse", "--show-toplevel"]);
        if (!gitOk(result)) return { ok: false };
        const root = parseToplevel(result.stdout);
        return root === null ? { ok: false } : { ok: true, root };
      },
      // A árvore inteira do commit dado, com o tipo de cada entrada (R4-P1): um processo só, e nenhum
      // caminho no argv (SEC-4). O commit é fixado antes da chamada ao revisor (R1-P1).
      treeAt(cwd, commit) {
        const resultado = git(cwd, ["ls-tree", "-r", "-z", "--full-tree", commit]);
        if (!gitOk(resultado)) return { ok: false };
        return lerArvore(resultado.stdout);
      },
      // Os conteúdos pelos oids, num processo só (`cat-file --batch`).
      objects(cwd, oids) {
        if (oids.length === 0) return { ok: true, objects: [] };
        const resultado = git(cwd, ["cat-file", "--batch"], oids.map((oid) => `${oid}\n`).join(""));
        if (!gitOk(resultado)) return { ok: false };
        return lerBatch(resultado.stdout, oids);
      },
      // A raiz do checkout e o commit dele, na pasta do submódulo (quem decide é o núcleo, DT-5).
      submoduleHead(cwd, caminho) {
        const resultado = git(path.join(cwd, caminho), ["rev-parse", "--show-toplevel", "HEAD"]);
        return gitOk(resultado) ? lerRaizECommit(resultado.stdout) : { ok: false };
      },
    },
  };
}
