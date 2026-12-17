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
const STATUS_PREFIX = /^(?<xy>..) $/;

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

// The path comes back as raw bytes, as `changedFiles` does: a name that is not UTF-8 is the caller's to
// decide. Only the ASCII prefix `XY ` is read as text; a record with no path after it is refused.
export function parseStatusPaths(output) {
  const records = separarPorNulo(output);
  if (records === null) return null;
  const paths = [];
  for (const record of records) {
    if (record.length <= 3) return null;
    const prefix = STATUS_PREFIX.exec(record.subarray(0, 3).toString("latin1"));
    if (prefix === null || !STATUS_PAIRS.has(prefix.groups.xy)) return null;
    paths.push(Buffer.from(record.subarray(3)));
  }
  return paths;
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
      changedFiles(cwd, baseCommit) {
        const resultado = git(cwd, ["diff", "--name-only", "--no-renames", "--ignore-submodules=none", "-z", `${baseCommit}...HEAD`]);
        if (!gitOk(resultado)) return { ok: false };
        const files = separarPorNulo(resultado.stdout);
        return files === null ? { ok: false } : { ok: true, files };
      },
      dirty(cwd) {
        const resultado = git(cwd, ["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all", "--ignore-submodules=none"]);
        if (!gitOk(resultado)) return { ok: false };
        const files = parseStatusPaths(resultado.stdout);
        return files === null ? { ok: false } : { ok: true, files };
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
