// Mecânica genérica de um bloco que o MGR gerencia dentro de um arquivo de texto do USUÁRIO (DT-1).
// O `.gitignore` é o primeiro consumidor; o módulo não conhece nenhum arquivo específico.
//
// `block` é o array completo, com as DUAS linhas de borda como primeiro e último elementos. A marca
// de posse são essas duas linhas. Tudo o que está fora do bloco é preservado byte a byte: a escrita
// troca só as linhas do bloco, e a remoção tira só essas linhas.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { UsageError } from "../core/errors.js";
import { withoutCr, withoutEveryCr } from "../core/markdown.js";

const lerTexto = (file) => (existsSync(file) ? readFileSync(file, "utf8") : null);

// O bloco novo usa o fim de linha que o arquivo já usa, e as linhas vizinhas são copiadas como estão
// (com o `\r` delas, se houver): é isso que mantém o resto do arquivo byte a byte.
const eolDe = (texto) => (texto.includes("\r\n") ? "\r\n" : "\n");
const antesDoBloco = (linhas, start) => linhas.slice(0, start).map((linha) => linha + "\n").join("");
const depoisDoBloco = (linhas, end) => linhas.slice(end + 1).join("\n");
// Terminador da linha de fecho, que o bloco substituído carregava. Só existe se há conteúdo depois.
const terminadorDoFecho = (linhas, end) => (linhas[end].endsWith("\r") ? "\r\n" : "\n");

// The borders in the lines, pure and without refusing: `start` is -1 when there is no opening. After the
// opening, the next border decides: a closing ends the block, and `end` is its index; another opening, or a
// border followed by more than one `\r`, leaves the block without a closing of its own, and `end` is -1, as
// when there is no border at all. The text before a later closing may be the person's, and taking that closing
// would rewrite it. The plan parser reads the progress block with it, so the reader and the writer agree on a
// border in `\r\r\n` (R2-S1 of the external review of task-progress-log). `core/markdown.js` repeats the
// comparison to copy a contiguous block, because `core/` does not import from `install/`.
export function findBorders(lines, opening, closing) {
  const start = lines.findIndex((line) => withoutCr(line) === opening);
  if (start === -1) return { start, end: -1 };
  const next = lines.findIndex((line, i) => i > start && [opening, closing].includes(withoutEveryCr(line)));
  const closed = next !== -1 && withoutCr(lines[next]) === closing;
  return { start, end: closed ? next : -1 };
}

/**
 * Position of the block in the lines: `{ found: false }` or `{ found: true, start, end }`. An opened block
 * with no closing line is refused, and so is one with a second opening before its closing (see
 * `findBorders`): adding another block over it would duplicate the mark, and removing it blindly would
 * erase lines that are not MGR's.
 */
export function locateBlock(lines, block, file) {
  const { start, end } = findBorders(lines, block[0], block[block.length - 1]);
  if (start === -1) return { found: false };
  if (end === -1) {
    throw new UsageError("managedBlockNoClosingLine", [file]);
  }
  return { found: true, start, end };
}

/**
 * Estado do bloco e as linhas do arquivo, numa leitura só: `state` é `no-file`, `absent` (arquivo sem
 * as marcas), `current` (marcas presentes e o miolo igual ao de `block`) ou `outdated` (marcas
 * presentes, miolo diferente); `lines` são as linhas sem o `\r` final, vazias quando não há arquivo.
 * Quem precisa ler o arquivo além do bloco (o `.gitignore`, para as linhas do time) usa `lines` em vez
 * de lê-lo de novo.
 */
export function inspectBlock(file, block) {
  const texto = lerTexto(file);
  if (texto === null) return { state: "no-file", lines: [] };

  const linhas = texto.split("\n");
  const lines = linhas.map(withoutCr);
  const posicao = locateBlock(linhas, block, file);
  if (!posicao.found) return { state: "absent", lines };

  const atual = lines.slice(posicao.start + 1, posicao.end);
  const esperado = block.slice(1, -1);
  const igual = atual.length === esperado.length && atual.every((linha, i) => linha === esperado[i]);
  return { state: igual ? "current" : "outdated", lines };
}

// Só o estado (ver `inspectBlock`).
export function blockState(file, block) {
  return inspectBlock(file, block).state;
}

// Idempotente: troca o bloco no lugar, ou acrescenta ao fim. Sem bloco e sem arquivo, cria o arquivo
// (e o diretório pai, se faltar).
export function writeBlock(file, block) {
  const texto = lerTexto(file) ?? "";

  const eol = eolDe(texto);
  const bloco = block.join(eol);
  const linhas = texto.split("\n");
  const posicao = locateBlock(linhas, block, file);
  let atualizado;
  if (posicao.found) {
    const { start, end } = posicao;
    const temDepois = end + 1 < linhas.length;
    atualizado = antesDoBloco(linhas, start) + bloco
      + (temDepois ? terminadorDoFecho(linhas, end) + depoisDoBloco(linhas, end) : "");
  } else if (texto === "") {
    atualizado = bloco + eol;
  } else {
    // Arquivo sem quebra final ganha a quebra antes do bloco; o resto do conteúdo fica como estava.
    const separador = texto.endsWith("\n") ? "" : eol;
    atualizado = texto + separador + bloco + eol;
  }

  if (atualizado !== texto) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, atualizado, "utf8");
  }
  return file;
}

// Remove só o bloco. Se o arquivo ficar só com espaço em branco, apaga o arquivo: foi o MGR que o
// criou, e é o mesmo critério do `removeHook`. Devolve `{ outcome, file }`: `removed` (bloco tirado),
// `absent` (arquivo sem o bloco, intocado) ou `no-file` (não há o arquivo).
export function removeBlock(file, block) {
  const texto = lerTexto(file);
  if (texto === null) return { outcome: "no-file", file };

  const linhas = texto.split("\n");
  const posicao = locateBlock(linhas, block, file);
  if (!posicao.found) return { outcome: "absent", file };

  const restante = antesDoBloco(linhas, posicao.start) + depoisDoBloco(linhas, posicao.end);
  if (restante.trim() === "") {
    rmSync(file, { force: true });
    return { outcome: "removed", file };
  }
  writeFileSync(file, restante, "utf8");
  return { outcome: "removed", file };
}
