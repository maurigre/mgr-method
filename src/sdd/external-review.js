// Núcleo puro da revisão externa (ADR-0036, K13; spec da fatia revisor-externo, DT-5 a DT-8 e DT-12).
// Nada aqui chama processo nem toca o disco: o texto do guia e da spec, a saída do revisor e o conteúdo
// dos arquivos no HEAD chegam por parâmetro. Quem roda o `codex` e o `git` é a borda (`bin/review-io.js`),
// e quem lê e grava arquivos é a cola (`src/commands/review.js`), no desenho do `archive.js`.
//
// O MGR nunca confia na conformidade declarada pelo revisor: a resposta é revalidada aqui contra a mesma
// forma do schema, e cada citação é conferida no texto da fonte. Apontamento sem citação conferida não
// bloqueia: vira sugestão registrada (RN-14, resposta 6 do CHECKPOINT 1).
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { HEADING_INDENT } from "../core/markdown.js";
import { SPECS_DIR } from "./artifacts.js";

export const PROOF_FILE = "external-review.json";
const PROOF_SCHEMA_VERSION = 1;
export const GUIDE_PATH = "docs/sdd/09-review-rules.md";

// Códigos estáveis: dado, não prosa (a cola traduz cada um para uma chave de mensagem).
export const REVIEW_REASONS = Object.freeze({
  needsSlug: "needs-slug",
  notFound: "not-found",
  archived: "archived",
  disabled: "disabled",
  reviewerAmbiguous: "reviewer-ambiguous",
  reviewerNotConfigured: "reviewer-not-configured",
  noConsent: "no-consent",
  notAGitRepo: "not-a-git-repo",
  needsBase: "needs-base",
  baseUnknown: "base-unknown",
  dirtyWorktree: "dirty-worktree",
  emptyDiff: "empty-diff",
  proofUnreadable: "proof-unreadable",
  notInstalled: "not-installed",
  notLoggedIn: "not-logged-in",
  reviewerFailed: "reviewer-failed",
  responseInvalid: "response-invalid",
  sessionMissing: "session-missing",
  pathWithNewline: "path-with-newline",
  pathNotUtf8: "path-not-utf8",
  pathUnsafe: "path-unsafe",
  worktreeDiffers: "worktree-differs",
  changedDuringReview: "changed-during-review",
  waiveNeedsSlug: "waive-needs-slug",
  waiveNeedsReason: "waive-needs-reason",
  waiveNeedsFailure: "waive-needs-failure",
  waiveNeedsInitials: "waive-needs-initials",
});

// As falhas do REVISOR (DT-9, casos 6 a 10): só elas viram entrada `failure` na prova, para a dispensa
// poder citar a falha que a originou. As falhas de uso e de pré-condição não são do revisor.
export const REVIEWER_FAILURES = Object.freeze([
  REVIEW_REASONS.notInstalled,
  REVIEW_REASONS.notLoggedIn,
  REVIEW_REASONS.reviewerFailed,
  REVIEW_REASONS.responseInvalid,
  REVIEW_REASONS.sessionMissing,
]);

const texto = { type: "string" };
const linha = { type: "integer", minimum: 1 };
const objetoFechado = (campos) => ({
  type: "object",
  additionalProperties: false,
  required: Object.keys(campos),
  properties: campos,
});

// Formato fixo da resposta (DT-7): todo campo obrigatório, nenhum extra, sem `null` (DES-1). Espelha o
// achado do `code-analyzer` nos dois eixos, Standards e Spec, separados.
export const RESPONSE_SCHEMA = Object.freeze(objetoFechado({
  specAxis: { type: "string", enum: ["reviewed", "abstained"] },
  standards: {
    type: "array",
    items: objetoFechado({ rule: texto, quote: texto, violation: texto, justification: texto, fix: texto, file: texto, line: linha }),
  },
  spec: {
    type: "array",
    items: objetoFechado({ source: texto, quote: texto, finding: texto, justification: texto, fix: texto, file: texto, line: linha }),
  },
  suggestions: { type: "array", items: objetoFechado({ text: texto }) },
}));

// O pedido é o mesmo para qualquer ficha. Texto em inglês canônico (ADR-0003), com a linha de idioma
// vinda do `userLanguage`: não é texto mostrado ao usuário, é instrução ao revisor.
export function buildPrompt({ slug, base, files, specSources, language }) {
  const eixoSpec = specSources.length
    ? `- Spec: the originating spec at ${specSources.join(", ")}. Every spec finding MUST name the source file and quote the\n  spec line VERBATIM.`
    : "- Spec: No originating spec is available: set specAxis to \"abstained\" and leave spec empty.";
  return [
    `You are an external, read-only code reviewer for the feature "${slug}".`,
    `Do not modify any file. Review only these files, as changed by \`git diff ${base}...HEAD\`:`,
    ...files,
    "Review on two independent axes and never merge them:",
    `- Standards: the project rules guide at ${GUIDE_PATH}. Every standards finding MUST`,
    "  name the rule ID exactly as written in the guide, e.g. (SEC-4), and quote the rule text VERBATIM.",
    eixoSpec,
    "A problem with no verbatim rule or spec line is NOT a finding: put it in suggestions.",
    "Report each finding at its code location as file (repository-relative path) and line.",
    `Output language: ${language}. Write every free-text field in that language; keep rule IDs,`,
    "paths and quotes exactly as they appear in the source.",
    "Answer only with the JSON object required by the output schema.",
  ].join("\n");
}

const isPlainObject = (valor) => typeof valor === "object" && valor !== null && !Array.isArray(valor);

// Caminho que veio de fora (SEC-2): relativo ao repositório e sem subir de diretório.
export const caminhoSeguro = (valor) =>
  typeof valor === "string" && valor !== "" && !valor.startsWith("/") && !/^[A-Za-z]:/.test(valor)
  && !valor.split(/[\\/]/).includes("..");

// Confere `valor` contra a forma do schema. Resultado discriminado (DES-1): `{ ok: true }` ou
// `{ ok: false, field }` com o caminho do PRIMEIRO campo errado.
const certo = { ok: true };
const errado = (field) => ({ ok: false, field });

function conferirLista(valor, schema, caminho) {
  if (!Array.isArray(valor)) return errado(caminho);
  for (const [posicao, item] of valor.entries()) {
    const conferido = conferir(item, schema.items, `${caminho}[${posicao}]`);
    if (!conferido.ok) return conferido;
  }
  return certo;
}

export function conferirObjeto(valor, schema, caminho) {
  if (!isPlainObject(valor)) return errado(caminho);
  const extra = Object.keys(valor).find((chave) => !Object.hasOwn(schema.properties, chave));
  if (extra !== undefined) return errado(`${caminho}.${extra}`);
  for (const chave of schema.required) {
    if (!Object.hasOwn(valor, chave)) return errado(`${caminho}.${chave}`);
    const conferido = conferir(valor[chave], schema.properties[chave], `${caminho}.${chave}`);
    if (!conferido.ok) return conferido;
  }
  return certo;
}

function conferir(valor, schema, caminho) {
  if (schema.type === "string") {
    return typeof valor === "string" && (!schema.enum || schema.enum.includes(valor)) ? certo : errado(caminho);
  }
  if (schema.type === "integer") return Number.isInteger(valor) && valor >= schema.minimum ? certo : errado(caminho);
  if (schema.type === "array") return conferirLista(valor, schema, caminho);
  return conferirObjeto(valor, schema, caminho);
}

// Revalida a resposta já interpretada como JSON. Devolve o caminho do PRIMEIRO campo errado.
export function validateResponse(valor) {
  const conferido = conferir(valor, RESPONSE_SCHEMA, "$");
  if (!conferido.ok) return conferido;
  const achados = [...valor.standards.map((achado, posicao) => [achado, `$.standards[${posicao}].file`]),
    ...valor.spec.map((achado, posicao) => [achado, `$.spec[${posicao}].file`])];
  const inseguro = achados.find(([achado]) => !caminhoSeguro(achado.file));
  if (inseguro) return errado(inseguro[1]);
  return { ok: true, response: valor };
}

// As regras do guia quebram linha no meio da frase: sem colapsar o espaço, citação fiel falharia.
// Limite declarado: não remove marcação Markdown.
const normalizar = (valor) => valor.replace(/\s+/g, " ").trim();
const contem = (fonte, citacao) => normalizar(citacao) !== "" && normalizar(fonte).includes(normalizar(citacao));

// O ID como o guia o escreve, sem a moldura: o revisor pode devolver `(SEC-4)` ou `` `SEC-4` ``, e o guia
// é conferido pelo texto `(SEC-4)` (medido na primeira revisão real, 2026-11-26).
const ruleId = (valor) => valor.trim().replace(/^[(`\s]+|[)`\s]+$/g, "");

// Citação conferida ou o motivo do rebaixamento, discriminados (DES-1).
const confirmada = { confirmed: true };
const rebaixar = (reason) => ({ confirmed: false, reason });

// Padrões da DT-8. O fim admite até 3 espaços antes do `#` e do `>`: é o recuo que o CommonMark
// aceita para cabeçalho e citação em bloco; com 4 ou mais, a linha é continuação do item.
const INICIO_DO_ITEM = /^\s*\d+\.\s+\((?<id>[^)\s]+)\)/;
const FIM_DO_ITEM = /^\s*$|^\s{0,3}#|^\s{0,3}>/;

// Every item of the guide (R2-P3; answer Q-7) in text order: its id, the line (base 1) where it starts and its lines. An item starts
// at the `N. (ID)` line and ends before a blank line, a heading, a block quote or the next item. Only that shape
// is recognised: an ID that appears only in prose is not a citable rule. Text outside any item is ignored.
function textItems(text) {
  const items = [];
  let current = null;
  text.split("\n").forEach((line, index) => {
    const start = INICIO_DO_ITEM.exec(line);
    if (start) {
      current = { id: start.groups.id, line: index + 1, linhas: [line] };
      items.push(current);
    } else if (current && !FIM_DO_ITEM.test(line)) {
      current.linhas.push(line);
    } else {
      current = null;
    }
  });
  return items;
}

// The items grouped by id, read once: `ruleItems` (the citation) and `duplicateRuleIds` (the sdd-check) both
// read this same result (QUAL-6).
function itensPorId(text) {
  const byId = new Map();
  for (const item of textItems(text)) byId.set(item.id, [...(byId.get(item.id) ?? []), item]);
  return byId;
}

// O texto de cada regra, por ID; o mesmo ID em dois itens guarda os dois textos, e quem cita decide o que
// fazer com a ambiguidade (`citacaoDoGuia`).
export function ruleItems(texto) {
  return new Map([...itensPorId(texto)].map(([id, itens]) => [id, itens.map((item) => item.linhas.join("\n"))]));
}

// Os IDs que começam mais de um item do guia, com as linhas de cada início, na ordem do texto.
export function duplicateRuleIds(texto) {
  return [...itensPorId(texto)].filter(([, itens]) => itens.length > 1).map(([id, itens]) => ({ id, lines: itens.map((item) => item.line) }));
}

// Heading of level 1 to 3 per CommonMark ATX: up to 3 spaces of indent, then 1 to 3 `#`, then the end of the line
// or at least one space or tab (not `\s`, which would accept a no-break space). A bare `#` is an empty heading.
const HEADING = new RegExp(`^${HEADING_INDENT}(#{1,3})(?:[ \\t]+(.*?))?[ \\t]*\\r?$`);
// A closing sequence of `#` leaves the title only when a space or tab comes before it.
const CLOSING_SEQUENCE = /(?:^|[ \t]+)#+$/;

// Index of the guide by section: each heading runs to the line before the next heading of any level, or to the end
// of the text. Lines before the first heading form a level-0 section without title, when there are any. Each item
// keeps only its id and its line range (base 1), not the rule body (DT-7.6).
export function guideIndex(text) {
  const lines = text.split("\n");
  const last = text === "" || text.endsWith("\n") ? lines.length - 1 : lines.length;
  const headings = [];
  lines.forEach((line, index) => {
    const heading = HEADING.exec(line);
    if (heading) {
      headings.push({ level: heading[1].length, title: (heading[2] ?? "").replace(CLOSING_SEQUENCE, ""), start: index + 1 });
    }
  });
  const items = textItems(text);
  const itemsBetween = (start, end) => items
    .filter((item) => item.line >= start && item.line <= end)
    .map((item) => ({ id: item.id, start: item.line, end: item.line + item.linhas.length - 1 }));
  const sections = headings.map((heading, position) => {
    const next = headings[position + 1];
    const end = next ? next.start - 1 : last;
    return { ...heading, end, items: itemsBetween(heading.start, end) };
  });
  const preambleEnd = headings.length ? headings[0].start - 1 : last;
  const preamble = preambleEnd >= 1
    ? [{ level: 0, title: "", start: 1, end: preambleEnd, items: itemsBetween(1, preambleEnd) }]
    : [];
  return { sections: [...preamble, ...sections] };
}

// A citação tem de estar no item da regra citada (§3.1): a de outra regra, ou de fora de qualquer item,
// não bloqueia. A normalização de espaços (DT-8) continua valendo dentro do item.
function citacaoDoGuia(achado, guide, itens) {
  if (!guide.present) return rebaixar("no-guide");
  const textos = itens.get(ruleId(achado.rule));
  if (textos === undefined) return rebaixar("rule-not-in-guide");
  // Dois itens com o mesmo ID quebram a citação (como a `SPEC-2` para a spec): não bloqueia (E-2).
  if (textos.length > 1) return rebaixar("rule-ambiguous");
  if (textos.some((texto) => contem(texto, achado.quote))) return confirmada;
  return contem(guide.text, achado.quote) ? rebaixar("quote-not-in-rule") : rebaixar("quote-not-in-guide");
}

function citacaoDaSpec(achado, specSources) {
  const fonte = specSources.find((candidata) => candidata.path === achado.source);
  if (!fonte) return rebaixar("source-not-allowed");
  return contem(fonte.text, achado.quote) ? confirmada : rebaixar("quote-not-in-source");
}

// Confere cada citação no texto da fonte (DT-8). `guide` é `{ present: false }` ou `{ present: true,
// text }`; `specSources` é a lista PERMITIDA de `{ path, text }` (os 02/03 da fatia). Achado conferido
// ganha id `R<rodada>-S<n>`/`R<rodada>-P<n>`; o resto vira sugestão com o motivo do rebaixamento.
export function checkCitations(response, { guide, specSources, round }) {
  const rebaixadas = [];
  const standards = [];
  // Os itens do guia são lidos uma vez por resposta, não a cada achado.
  const itens = guide.present ? ruleItems(guide.text) : new Map();
  for (const achado of response.standards) {
    const citacao = citacaoDoGuia(achado, guide, itens);
    if (citacao.confirmed) standards.push({ id: `R${round}-S${standards.length + 1}`, ...achado, rule: ruleId(achado.rule) });
    else rebaixadas.push({ text: `${achado.file}:${achado.line} ${achado.violation}`, demotedFrom: "standards", reason: citacao.reason, rule: achado.rule, quote: achado.quote });
  }
  const spec = [];
  for (const achado of response.spec) {
    const citacao = citacaoDaSpec(achado, specSources);
    if (citacao.confirmed) spec.push({ id: `R${round}-P${spec.length + 1}`, ...achado });
    else rebaixadas.push({ text: `${achado.file}:${achado.line} ${achado.finding}`, demotedFrom: "spec", reason: citacao.reason, source: achado.source, quote: achado.quote });
  }
  return {
    specAxis: response.specAxis,
    findings: { standards, spec },
    suggestions: [...response.suggestions.map(({ text }) => ({ text })), ...rebaixadas],
  };
}

// Os arquivos revisados (DT-5): o que mudou desde a base, menos `specs/` (a spec é a REFERÊNCIA do eixo
// Spec, não o código revisado; e o próprio arquivo de prova nunca entra). Ordem estável.
export function reviewedPaths(changed) {
  return [...new Set(changed)]
    .filter((caminho) => caminho !== SPECS_DIR && !caminho.startsWith(`${SPECS_DIR}/`))
    .sort();
}

export const sha256 = (conteudo) => createHash("sha256").update(conteudo).digest("hex");

export const ehUtf8 = (bytes) => Buffer.from(bytes.toString("utf8"), "utf8").equals(bytes);

// O nome como o git o mostra com `core.quotePath`: entre aspas, com `\ooo` para o byte fora do ASCII
// imprimível. É a forma legível de um nome que não cabe numa string UTF-8 (R4-P2).
// Git C-quoting (as `git ls-files` with core.quotePath shows a name): short escapes for the seven
// control characters that have one, `\"` and `\\`, and three-digit octal for any other byte outside
// printable ASCII. Measured against git on 2026-11-30.
const SHORT_ESCAPES = new Map([[0x07, "a"], [0x08, "b"], [0x09, "t"], [0x0a, "n"], [0x0b, "v"], [0x0c, "f"], [0x0d, "r"]]);
const escaparByte = (byte) => {
  if (byte === 0x22 || byte === 0x5c) return `\\${String.fromCharCode(byte)}`;
  if (SHORT_ESCAPES.has(byte)) return `\\${SHORT_ESCAPES.get(byte)}`;
  if (byte >= 0x20 && byte < 0x7f) return String.fromCharCode(byte);
  return `\\${byte.toString(8).padStart(3, "0")}`;
};

export function quoteGitPath(bytes) {
  return `"${Array.from(bytes, escaparByte).join("")}"`;
}

// Separa os nomes da borda (bytes) entre os que são UTF-8 e os que não são (R4-P2): o segundo grupo
// não sobrevive à prova, que guarda o caminho como string.
export function decodePaths(nomes) {
  const paths = [];
  const notUtf8 = [];
  for (const nome of nomes) {
    if (ehUtf8(nome)) paths.push(nome.toString("utf8"));
    else notUtf8.push(quoteGitPath(nome));
  }
  return { paths, notUtf8 };
}

// A espécie de cada caminho no commit (R4-P1), pela árvore da borda. Só dois pares existem (DT-2):
// `blob` com modo de arquivo, executável ou link é arquivo; `commit` com `160000` é submódulo (gitlink).
// Entrada ausente é removido; qualquer outro par é `{ ok: false }`, nunca "removido" (RN-3).
// O nome casa pelos bytes exatos. `lossy` só serve ao archive (resposta 10; DT-4): um caminho da prova
// da 0.7.0 sem entrada exata, mas com uma entrada que decodificada com perda dá o mesmo texto, é
// `lossy-match`: a prova dizia algo de um nome que perdeu bytes, e ela vence. O hash ou o commit da
// entrada de outro nome nunca confirma a identidade. A revisão nova não usa: seus nomes são UTF-8.
const MODOS_DE_ARQUIVO = new Set(["100644", "100755", "120000"]);
const LOSSY_MATCH = "lossy-match";
const MODO_DE_SUBMODULO = "160000";

export function classifyPaths(paths, entries, { lossy = false } = {}) {
  const porCaminho = new Map(entries.filter((entrada) => ehUtf8(entrada.path)).map((entrada) => [entrada.path.toString("utf8"), entrada]));
  const comPerda = new Set(lossy ? entries.filter((entrada) => !ehUtf8(entrada.path)).map((entrada) => entrada.path.toString("utf8")) : []);
  const classified = [];
  for (const caminho of paths) {
    const entrada = porCaminho.get(caminho);
    if (entrada === undefined && comPerda.has(caminho)) classified.push({ path: caminho, state: LOSSY_MATCH });
    else if (entrada === undefined) classified.push({ path: caminho, state: "deleted" });
    else if (entrada.type === "blob" && MODOS_DE_ARQUIVO.has(entrada.mode)) classified.push({ path: caminho, state: "present", oid: entrada.oid, mode: entrada.mode });
    else if (entrada.type === "commit" && entrada.mode === MODO_DE_SUBMODULO) classified.push({ path: caminho, state: "submodule", commit: entrada.oid });
    else return { ok: false };
  }
  return { ok: true, classified };
}

// Os oids cujo conteúdo a prova precisa (só arquivo tem conteúdo).
export const blobOids = (classificados) => classificados.filter((item) => item.state === "present").map((item) => item.oid);

// The reviewed paths among the names the git port returns as bytes: a name outside the reviewed set (`specs/`)
// is never decoded, so a name that is not UTF-8 there refuses nothing; the others split into decoded paths and
// the quoted names that are not UTF-8.
export function reviewableNames(names) {
  const reviewable = names.filter((name) => reviewedPaths([name.toString("utf8")]).length > 0);
  const decoded = decodePaths(reviewable);
  return { paths: reviewedPaths(decoded.paths), notUtf8: decoded.notUtf8 };
}

const conteudoPorOid = (objetos) => new Map(objetos.filter((objeto) => objeto.found).map((objeto) => [objeto.oid, objeto.content]));

// O registro da prova para cada caminho: arquivo pelo sha256 do conteúdo, submódulo pelo commit apontado.
export function fileHashes(classificados, objetos) {
  const conteudos = conteudoPorOid(objetos);
  return classificados.map((item) => {
    if (item.state === "present") return { path: item.path, state: "present", sha256: sha256(conteudos.get(item.oid)) };
    if (item.state === "submodule") return { path: item.path, state: "submodule", commit: item.commit };
    if (item.state === LOSSY_MATCH) return { path: item.path, state: LOSSY_MATCH };
    return { path: item.path, state: "deleted" };
  });
}

// A cópia local de cada arquivo revisado tem de ser a do commit (R4-P3): compara bytes do disco com o
// conteúdo do commit, sem passar pelo `git status`, que `assume-unchanged`/`skip-worktree` enganam.
// Submódulo: o checkout local tem de apontar para o commit gravado; o não inicializado conta como igual
// (resposta Q-3: sem checkout o revisor só vê o ponteiro); o ilegível diverge. Caminho removido no commit
// aceita só ausência ou diretório na cópia local (DT-5); arquivo, link ou entrada especial divergem.
export function worktreeDivergence(classificados, objetos, leituras) {
  const conteudos = conteudoPorOid(objetos);
  return classificados.filter((item) => {
    const local = leituras.get(item.path);
    if (item.state === "submodule") return local.kind !== "uninitialized" && local.commit !== item.commit;
    if (item.state === "deleted") return local.kind !== "absent" && local.kind !== "directory";
    const esperado = conteudos.get(item.oid);
    const tipoCerto = item.mode === "120000" ? local.kind === "link" : local.kind === "file";
    return !tipoCerto || !local.content.equals(esperado);
  }).map((item) => item.path);
}

// Compara os arquivos de uma revisão com os mesmos caminhos no HEAD de agora. Vale também depois do
// merge (resposta 2). Devolve os caminhos que mudaram; lista vazia = a revisão cobre o HEAD. A espécie
// conta: um "removido" que voltou, como arquivo ou submódulo, vence a prova (R4-P1).
export function staleFiles(revisados, atuais) {
  const porCaminho = new Map(atuais.map((arquivo) => [arquivo.path, arquivo]));
  return revisados.filter((revisado) => {
    const atual = porCaminho.get(revisado.path);
    if (!atual || atual.state !== revisado.state) return true;
    if (revisado.state === "present") return atual.sha256 !== revisado.sha256;
    if (revisado.state === "submodule") return atual.commit !== revisado.commit;
    return false;
  }).map((revisado) => revisado.path);
}

const ENTRY_KINDS = ["review", "failure", "waiver"];
export const HEX64 = /^[0-9a-f]{64}$/;
export const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const textoNaoVazio = (valor) => typeof valor === "string" && valor !== "";

function arquivoValido(arquivo) {
  if (!isPlainObject(arquivo) || !caminhoSeguro(arquivo.path)) return false;
  if (arquivo.state === "deleted") return true;
  if (arquivo.state === "submodule") return typeof arquivo.commit === "string" && OID.test(arquivo.commit);
  return arquivo.state === "present" && typeof arquivo.sha256 === "string" && HEX64.test(arquivo.sha256);
}

const CAMPOS_DA_REVISAO = ["reviewer", "provider", "version", "session", "at", "language", "base", "baseCommit", "head"];
const comId = (schema) => ({ ...schema, required: ["id", ...schema.required], properties: { id: texto, ...schema.properties } });
const ACHADO_GRAVADO = Object.freeze({
  standards: comId(RESPONSE_SCHEMA.properties.standards.items),
  spec: comId(RESPONSE_SCHEMA.properties.spec.items),
});
const CAMPOS_DA_SUGESTAO = ["text", "demotedFrom", "reason", "rule", "quote", "source"];

const sugestaoValida = (sugestao) => isPlainObject(sugestao) && typeof sugestao.text === "string"
  && Object.entries(sugestao).every(([chave, valor]) => CAMPOS_DA_SUGESTAO.includes(chave) && typeof valor === "string");

function achadosValidos(findings) {
  if (!isPlainObject(findings)) return errado("findings");
  for (const eixo of ["standards", "spec"]) {
    if (!Array.isArray(findings[eixo])) return errado(`findings.${eixo}`);
    for (const [posicao, achado] of findings[eixo].entries()) {
      if (!conferir(achado, ACHADO_GRAVADO[eixo], "").ok) return errado(`findings.${eixo}[${posicao}]`);
    }
  }
  return certo;
}

// A forma inteira de cada entrada (spec DT-6; R1-P5): `{ ok: true }` ou o campo errado.
function conferirRevisao(entrada) {
  const faltando = CAMPOS_DA_REVISAO.find((campo) => !textoNaoVazio(entrada[campo]));
  if (faltando) return errado(faltando);
  const opcional = ["model", "effort"].find((campo) => Object.hasOwn(entrada, campo) && !textoNaoVazio(entrada[campo]));
  if (opcional) return errado(opcional);
  if (!Array.isArray(entrada.files) || entrada.files.length === 0 || !entrada.files.every(arquivoValido)) return errado("files");
  if (!["reviewed", "abstained"].includes(entrada.specAxis)) return errado("specAxis");
  const achados = achadosValidos(entrada.findings);
  if (!achados.ok) return achados;
  return Array.isArray(entrada.suggestions) && entrada.suggestions.every(sugestaoValida) ? certo : errado("suggestions");
}

function conferirEntrada(entrada) {
  if (!isPlainObject(entrada) || !ENTRY_KINDS.includes(entrada.kind)) return errado("kind");
  if (entrada.kind === "waiver") {
    const faltando = ["by", "at", "reason", "failure"].find((campo) => !textoNaoVazio(entrada[campo]));
    return faltando ? errado(faltando) : certo;
  }
  if (!textoNaoVazio(entrada.reviewer)) return errado("reviewer");
  if (!Number.isInteger(entrada.round) || entrada.round < 1) return errado("round");
  if (entrada.kind === "failure") {
    const faltando = ["at", "code"].find((campo) => !textoNaoVazio(entrada[campo]));
    return faltando ? errado(faltando) : certo;
  }
  return conferirRevisao(entrada);
}

// Lê a prova (DT-6). `text` ausente (o arquivo não existe) é estado próprio, não prova vazia. Arquivo
// que não é a forma conhecida é `invalid` com o detalhe, e a cola recusa sobrescrevê-lo.
export function parseProof(text, slug) {
  if (text === undefined) return { state: "absent" };
  let proof;
  try {
    proof = JSON.parse(text);
  } catch {
    return { state: "invalid", detail: "json" };
  }
  if (!isPlainObject(proof)) return { state: "invalid", detail: "json" };
  if (proof.schemaVersion !== PROOF_SCHEMA_VERSION) return { state: "invalid", detail: "schemaVersion" };
  if (proof.slug !== slug) return { state: "invalid", detail: "slug" };
  if (!Array.isArray(proof.entries)) return { state: "invalid", detail: "entries" };
  for (const [posicao, entrada] of proof.entries.entries()) {
    const conferida = conferirEntrada(entrada);
    if (!conferida.ok) return { state: "invalid", detail: `entries[${posicao}].${conferida.field}` };
  }
  return { state: "valid", proof };
}

// A rodada da próxima revisão: entradas `review` anteriores + 1 (resposta 4).
export const nextRound = (proofState) =>
  (proofState.state === "valid" ? proofState.proof.entries.filter((entrada) => entrada.kind === "review").length : 0) + 1;

// Acrescenta uma entrada sem apagar as anteriores. Só aceita prova ausente ou válida: a inválida nunca
// é sobrescrita (a cola recusa antes).
export function appendEntry(proofState, slug, entrada) {
  const anteriores = proofState.state === "valid" ? proofState.proof.entries : [];
  return { schemaVersion: PROOF_SCHEMA_VERSION, slug, entries: [...anteriores, entrada] };
}

// A última entrada que decide o archive: `review` ou `waiver`. A `failure` não é prova.
export function lastDecisive(proof) {
  const decisivas = proof.entries.filter((entrada) => entrada.kind !== "failure");
  return decisivas.length ? { found: true, entry: decisivas.at(-1) } : { found: false };
}
