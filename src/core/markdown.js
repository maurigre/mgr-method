// Utilitários de leitura de markdown compartilhados pelos parsers de artefato (ADR-0013).

// Cerca de bloco: três ou mais crases OU três ou mais tis. O grupo captura a cerca inteira, porque
// o comprimento importa para o fechamento.
export const FENCE = /^[ \t]*(`{3,}|~{3,})/;

// Remove blocos cercados antes de parsear: o que está dentro de um exemplo é documentação, não
// conteúdo. Sem isto, uma spec que documenta o próprio formato passa a declará-lo por acidente, e
// as tasks do exemplo viram tasks — foi o que aconteceu com a spec desta feature.
//
// Substitui por vazio em vez de apagar a linha, para que o número de linha do achado continue
// apontando para o lugar certo no arquivo original.
//
// O fechamento segue a regra do CommonMark (§4.5): fecha só cerca do MESMO caractere, de
// comprimento MAIOR OU IGUAL ao da abertura, e sem texto depois. Alternar em qualquer cerca —
// como a primeira versão fazia — reabria o bloco no meio de um exemplo que documenta markdown
// dentro de markdown (```` envolvendo ```), e o resto do exemplo voltava a contar como conteúdo:
// exatamente o buraco que esta função existe para fechar.
//
// Cerca sem fechamento vale até o fim do arquivo, também pelo CommonMark. É deliberado e tem
// custo: um artefato com cerca desbalanceada perde tudo o que vem depois dela. Preferimos isso a
// adivinhar onde o autor quis fechar — e o `SPEC-1`/`PLAN-1` que resulta aponta para o defeito.
//
// NÃO remove código inline: o corpo de um critério legitimamente cita `comando` entre crases, e
// removê-lo mutilaria o texto do achado. O marcador citado em prosa é tratado de outro jeito —
// ele só conta quando ocupa a linha inteira (ver FORMAT_MARKER nos parsers).
export function stripFencedBlocks(text, borders = []) {
  const [opening, closing] = borders;
  const lines = text.split("\n");
  let abertura = null;
  let openingSeen = false;
  let managedEnd = -1;
  return lines.map((linha, index) => {
    // The lines of a managed block are data of the runtime, not markdown of the author: a fence there neither
    // opens nor closes one, or it would blank the closing border. Only the first opening outside a fence counts,
    // with the same border match as `findBorders`.
    if (index <= managedEnd) return linha;
    if (!abertura && !openingSeen && withoutCr(linha) === opening) {
      openingSeen = true;
      managedEnd = contiguousClosing(lines, index, closing);
    }
    const cerca = linha.match(FENCE);
    if (!abertura) {
      if (!cerca) return linha;
      abertura = { caractere: cerca[1][0], tamanho: cerca[1].length };
      return "";
    }
    const fecha = cerca
      && cerca[1][0] === abertura.caractere
      && cerca[1].length >= abertura.tamanho
      && !linha.slice(cerca[0].length).trim();
    if (fecha) abertura = null;
    return "";
  }).join("\n");
}

// The closing border of the block opened at `start`, or -1. This function only says which lines to copy as data of
// the block; `findBorders` decides whether the block is closed, and that includes a second opening, which this
// function does not look for. The runtime writes a block without a blank line or a heading, so with either one
// before the border nothing is copied: a border further down, in an example, would take the author's text for
// lines of the block. After the border, the first fence or heading decides. A fence means the border may be inside
// a fenced example glued to a block left open, so nothing is copied; a heading, or neither, keeps the border. An
// example with a heading between its border and its fence is taken for a block, and a real block with a loose fence
// followed by another fence before any heading is taken for an example: the text does not tell them apart.
function contiguousClosing(lines, start, closing) {
  const end = lines.findIndex((line, index) => index > start
    && (withoutCr(line) === closing || line.trim() === "" || HEADING.test(line)));
  if (end === -1 || withoutCr(lines[end]) !== closing) return -1;
  const next = lines.slice(end + 1).find((line) => FENCE.test(line) || HEADING.test(line));
  return next !== undefined && FENCE.test(next) ? -1 : end;
}

// A line without its final `\r`, one only: the form the borders of a managed block are matched with. Between the
// opening and the closing, a border ending in `\r\r\n` is not ignored: `findBorders` takes it as the next border, and
// the block is left without a closing line. One form for the reader and the writer of a plan (R3-S2, class C4).
export const withoutCr = (line) => line.replace(/\r$/, "");

// A line without any final `\r`: the end-of-line rule of everything that reads an artifact line by line.
export const withoutEveryCr = (line) => line.replace(/\r+$/, "");

// The lines with the fenced blocks blanked, each one still carrying its `\r`: the input of `findBorders` and
// `locateBlock`, which do their own one-`\r` match. Between the opening and the closing, a border ending in
// `\r\r\n` is not ignored: the block is left without a closing line. One line per line of the original.
export const rawMarkdownLines = (rawText, borders) => stripFencedBlocks(rawText, borders).split("\n");

// The lines a parser reads: `rawMarkdownLines` without any final `\r`, with the same line numbers.
export const markdownLines = (rawText, borders) => rawMarkdownLines(rawText, borders).map(withoutEveryCr);

// The two parts of an ATX heading of CommonMark (spec 0.31.2, "ATX headings"): up to three spaces of
// indentation, then the `#` run, then a space, a tab or the end of the line. A no-break space is not a
// separator, and four spaces of indentation are a code block. The heading forms of the execution log
// (`execution-parser.js`) and of the spec inventory (`spec-parser.js`) are built from these two parts,
// so a part cannot drift in one form alone; other readers still write their own forms (class C2 of the
// external review: R2-P2 with a tab, R3-P3 indented, and the review of P2.36).
export const HEADING_INDENT = " {0,3}";
export const HEADING_SPACE = "[ \\t]";

// `\s` and not HEADING_SPACE: it covers the final `\r` of a CRLF line. It is wider, so `#` followed by a no-break
// space also counts as a heading here, in both searches of `contiguousClosing`.
const HEADING = new RegExp(`^${HEADING_INDENT}#{1,6}(?:\\s|$)`);
