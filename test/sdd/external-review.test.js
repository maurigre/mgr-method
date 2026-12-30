import { test } from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { readFileSync, readdirSync } from "node:fs";
import {
  appendEntry,
  buildPrompt,
  checkCitations,
  classifyPaths,
  duplicateRuleIds,
  decodePaths,
  guideIndex,
  quoteGitPath,
  ruleItems,
  fileHashes,
  lastDecisive,
  nextRound,
  parseProof,
  REVIEWER_FAILURES,
  reviewedPaths,
  staleFiles,
  worktreeDivergence,
  validateResponse,
} from "../../src/sdd/external-review.js";

const SLUG = "revisor-externo";
const HASH = "a".repeat(64);
const OUTRO_HASH = "b".repeat(64);

const MINIMA = { specAxis: "reviewed", standards: [], spec: [], suggestions: [] };
const CAMPOS_DO_TOPO = ["specAxis", "standards", "spec", "suggestions"];

const ACHADO_NORMA = {
  rule: "SEC-4",
  quote: "Nunca logar segredos em texto puro.",
  violation: "Log de token",
  justification: "Vaza credencial",
  fix: "Remover o log",
  file: "src/a.js",
  line: 3,
};
const ACHADO_SPEC = {
  source: "specs/x/02-spec.md",
  quote: "O sistema deve validar a entrada.",
  finding: "Falta validação",
  justification: "Requisito não cumprido",
  fix: "Validar a entrada",
  file: "src/b.js",
  line: 4,
};
const GUIA = { present: true, text: "# Regras\n\n1. (SEC-4) Nunca logar segredos\n   em texto puro.\n" };
const FONTES = [{ path: "specs/x/02-spec.md", text: "O sistema deve validar a entrada.\nFim." }];

const FALHA = { kind: "failure", round: 1, reviewer: "codex", at: "2026-11-26T10:00", code: "not-logged-in" };
const REVISAO = {
  kind: "review",
  reviewer: "codex",
  provider: "openai",
  version: "0.9.0",
  session: "sessao-1",
  at: "2026-11-26T10:05",
  language: "pt-BR",
  base: "release/mgr-evolution",
  baseCommit: "1111111",
  head: "2222222",
  round: 1,
  files: [{ path: "src/a.js", state: "present", sha256: HASH }],
  specAxis: "reviewed",
  findings: { standards: [{ id: "R1-S1", ...ACHADO_NORMA }], spec: [{ id: "R1-P1", ...ACHADO_SPEC }] },
  suggestions: [{ text: "s1" }, { text: "s2", demotedFrom: "standards", reason: "no-guide", rule: "SEC-4", quote: "q" }],
};
const DISPENSA = { kind: "waiver", by: "mr", at: "2026-11-26T11:00", reason: "cota", failure: "reviewer-failed" };

const semCampo = (objeto, campo) => Object.fromEntries(Object.entries(objeto).filter(([chave]) => chave !== campo));
const resposta = (sobrescritos = {}) => ({ ...MINIMA, ...sobrescritos });
const revisar = (sobrescritos = {}, guia = GUIA, round = 2) =>
  checkCitations(resposta(sobrescritos), { guide: guia, specSources: FONTES, round });
const provaCom = (entries) => ({ schemaVersion: 1, slug: SLUG, entries });
const textoDaProva = (entries, sobrescritos = {}) => JSON.stringify({ ...provaCom(entries), ...sobrescritos });

test("validateResponse should accept the minimal valid response and return it unchanged", () => {
  const valida = resposta();
  assert.deepEqual(validateResponse(valida), { ok: true, response: valida });
});

test("validateResponse should accept one finding per axis and one suggestion", () => {
  const valida = resposta({
    standards: [ACHADO_NORMA],
    spec: [ACHADO_SPEC],
    suggestions: [{ text: "Ajuste o log" }],
  });
  assert.deepEqual(validateResponse(valida), { ok: true, response: valida });
});

for (const campo of CAMPOS_DO_TOPO) {
  test(`validateResponse should report $.${campo} when ${campo} is missing`, () => {
    assert.deepEqual(validateResponse(semCampo(MINIMA, campo)), { ok: false, field: `$.${campo}` });
  });
}

test("validateResponse should report $.extra when the top level has an extra field", () => {
  assert.deepEqual(validateResponse(resposta({ extra: 1 })), { ok: false, field: "$.extra" });
});

test("validateResponse should report the extra field inside a standards finding", () => {
  assert.deepEqual(validateResponse(resposta({ standards: [{ ...ACHADO_NORMA, extra: "x" }] })), {
    ok: false,
    field: "$.standards[0].extra",
  });
});

test("validateResponse should report specAxis when the value is outside the enum", () => {
  assert.deepEqual(validateResponse(resposta({ specAxis: "maybe" })), { ok: false, field: "$.specAxis" });
});

test("validateResponse should report the line when it is zero", () => {
  assert.deepEqual(validateResponse(resposta({ standards: [{ ...ACHADO_NORMA, line: 0 }] })), {
    ok: false,
    field: "$.standards[0].line",
  });
});

test("validateResponse should report the line when it is not an integer", () => {
  assert.deepEqual(validateResponse(resposta({ standards: [{ ...ACHADO_NORMA, line: 1.5 }] })), {
    ok: false,
    field: "$.standards[0].line",
  });
});

test("validateResponse should report the line when it is a string", () => {
  assert.deepEqual(validateResponse(resposta({ standards: [{ ...ACHADO_NORMA, line: "1" }] })), {
    ok: false,
    field: "$.standards[0].line",
  });
});

test("validateResponse should report the file when it is an absolute path", () => {
  assert.deepEqual(validateResponse(resposta({ standards: [{ ...ACHADO_NORMA, file: "/etc/passwd" }] })), {
    ok: false,
    field: "$.standards[0].file",
  });
});

test("validateResponse should report the spec file when it climbs out with ..", () => {
  assert.deepEqual(validateResponse(resposta({ spec: [{ ...ACHADO_SPEC, file: "../x.js" }] })), {
    ok: false,
    field: "$.spec[0].file",
  });
});

test("validateResponse should report the file when it is a Windows drive path", () => {
  assert.deepEqual(validateResponse(resposta({ standards: [{ ...ACHADO_NORMA, file: "C:\\x.js" }] })), {
    ok: false,
    field: "$.standards[0].file",
  });
});

test("validateResponse should report $ when the response is an array", () => {
  assert.deepEqual(validateResponse([]), { ok: false, field: "$" });
});

test("validateResponse should report $ when the response is a string", () => {
  assert.deepEqual(validateResponse("texto"), { ok: false, field: "$" });
});

test("validateResponse should report the suggestion text when a suggestion has no text", () => {
  assert.deepEqual(validateResponse(resposta({ suggestions: [{}] })), {
    ok: false,
    field: "$.suggestions[0].text",
  });
});

test("checkCitations should demote a standards finding with reason no-guide when there is no guide", () => {
  assert.deepEqual(revisar({ standards: [ACHADO_NORMA] }, { present: false }), {
    specAxis: "reviewed",
    findings: { standards: [], spec: [] },
    suggestions: [{ text: "src/a.js:3 Log de token", demotedFrom: "standards", reason: "no-guide", rule: "SEC-4", quote: "Nunca logar segredos em texto puro." }],
  });
});

test("checkCitations should demote with rule-not-in-guide when the rule ID is absent from the guide", () => {
  assert.deepEqual(revisar({ standards: [{ ...ACHADO_NORMA, rule: "SEC-9" }] }).suggestions, [
    { text: "src/a.js:3 Log de token", demotedFrom: "standards", reason: "rule-not-in-guide", rule: "SEC-9", quote: ACHADO_NORMA.quote },
  ]);
});

test("checkCitations should demote with quote-not-in-guide when the rule exists but the quote does not", () => {
  assert.deepEqual(revisar({ standards: [{ ...ACHADO_NORMA, quote: "Texto inventado." }] }).suggestions, [
    { text: "src/a.js:3 Log de token", demotedFrom: "standards", reason: "quote-not-in-guide", rule: "SEC-4", quote: "Texto inventado." },
  ]);
});

test("checkCitations should keep a standards finding whose quote matches after whitespace normalization", () => {
  const resultado = revisar({
    standards: [{ ...ACHADO_NORMA, quote: "Nunca   logar segredos\n em texto puro." }],
  });
  assert.deepEqual(resultado.findings.standards, [
    { id: "R2-S1", ...ACHADO_NORMA, quote: "Nunca   logar segredos\n em texto puro." },
  ]);
});

test("checkCitations should demote with quote-not-in-guide when the quote is only whitespace", () => {
  assert.deepEqual(revisar({ standards: [{ ...ACHADO_NORMA, quote: "   " }] }).suggestions, [
    { text: "src/a.js:3 Log de token", demotedFrom: "standards", reason: "quote-not-in-guide", rule: "SEC-4", quote: "   " },
  ]);
});

test("checkCitations should number two valid standards findings S1 and S2 in order", () => {
  const resultado = revisar({ standards: [ACHADO_NORMA, { ...ACHADO_NORMA, file: "src/c.js", line: 9 }] });
  assert.deepEqual(resultado.findings.standards.map(({ id }) => id), ["R2-S1", "R2-S2"]);
});

test("checkCitations should demote with source-not-allowed when the spec source is outside the allowed list", () => {
  assert.deepEqual(revisar({ spec: [{ ...ACHADO_SPEC, source: "specs/y/02-spec.md" }] }).suggestions, [
    { text: "src/b.js:4 Falta validação", demotedFrom: "spec", reason: "source-not-allowed", source: "specs/y/02-spec.md", quote: ACHADO_SPEC.quote },
  ]);
});

test("checkCitations should demote with quote-not-in-source when the allowed source lacks the quote", () => {
  assert.deepEqual(revisar({ spec: [{ ...ACHADO_SPEC, quote: "Texto que não existe." }] }).suggestions, [
    { text: "src/b.js:4 Falta validação", demotedFrom: "spec", reason: "quote-not-in-source", source: ACHADO_SPEC.source, quote: "Texto que não existe." },
  ]);
});

test("checkCitations should keep a valid spec finding with id R2-P1", () => {
  const resultado = revisar({ spec: [ACHADO_SPEC] });
  assert.deepEqual(resultado.findings.spec.map(({ id }) => id), ["R2-P1"]);
});

test("checkCitations should number two valid spec findings P1 and P2 in order", () => {
  const resultado = revisar({ spec: [ACHADO_SPEC, { ...ACHADO_SPEC, quote: "Fim." }] });
  assert.deepEqual(resultado.findings.spec.map(({ id }) => id), ["R2-P1", "R2-P2"]);
});

test("checkCitations should list original suggestions first, keeping only their text, before demoted ones", () => {
  assert.deepEqual(revisar({ suggestions: [{ text: "Ajuste o log", extra: "x" }], standards: [ACHADO_NORMA] }, { present: false }).suggestions, [
    { text: "Ajuste o log" },
    { text: "src/a.js:3 Log de token", demotedFrom: "standards", reason: "no-guide", rule: "SEC-4", quote: "Nunca logar segredos em texto puro." },
  ]);
});

test("checkCitations should pass the specAxis through unchanged", () => {
  assert.equal(revisar({ specAxis: "abstained" }).specAxis, "abstained");
});

const PARAMETROS_DO_PROMPT = {
  slug: SLUG,
  base: "release/mgr-evolution",
  files: ["src/a.js", "src/b.js"],
  specSources: ["specs/x/02-spec.md", "specs/x/03-spec.md"],
  language: "pt-BR",
};

test("buildPrompt should name the slug and the diff range against the base", () => {
  const prompt = buildPrompt(PARAMETROS_DO_PROMPT);
  assert.ok(prompt.includes(SLUG));
  assert.ok(prompt.includes("git diff release/mgr-evolution...HEAD"));
});

test("buildPrompt should list each changed file on its own line", () => {
  const linhas = buildPrompt(PARAMETROS_DO_PROMPT).split("\n");
  assert.ok(linhas.includes("src/a.js"));
  assert.ok(linhas.includes("src/b.js"));
});

test("buildPrompt should point to the rules guide and the output language", () => {
  const prompt = buildPrompt(PARAMETROS_DO_PROMPT);
  assert.ok(prompt.includes("docs/sdd/09-review-rules.md"));
  assert.ok(prompt.includes("Output language: pt-BR"));
});

test("buildPrompt should list the spec paths and require verbatim quotes when there are spec sources", () => {
  const prompt = buildPrompt(PARAMETROS_DO_PROMPT);
  assert.ok(prompt.includes("specs/x/02-spec.md, specs/x/03-spec.md"));
  assert.ok(prompt.includes("Every spec finding MUST"));
});

test("buildPrompt should abstain on the spec axis and omit the verbatim requirement when there are no spec sources", () => {
  const prompt = buildPrompt({ ...PARAMETROS_DO_PROMPT, specSources: [] });
  assert.ok(prompt.includes('set specAxis to "abstained"'));
  assert.ok(!prompt.includes("Every spec finding MUST"));
});

test("reviewedPaths should drop the specs directory and the files inside it", () => {
  assert.deepEqual(reviewedPaths(["specs/x/03-spec.md", "specs", "src/a.js"]), ["src/a.js"]);
});

test("reviewedPaths should keep paths that only start with specs, deduplicate and sort", () => {
  assert.deepEqual(reviewedPaths(["src/a.js", "specsfoo.js", "src/a.js"]), ["specsfoo.js", "src/a.js"]);
});

test("fileHashes should hash the content of present files with sha256", () => {
  assert.deepEqual(fileHashes([{ path: "src/a.js", state: "present", oid: "o1", mode: "100644" }], [{ oid: "o1", found: true, type: "blob", content: Buffer.from("abc") }]), [
    { path: "src/a.js", state: "present", sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" },
  ]);
});

test("fileHashes should keep only path and state for deleted files", () => {
  assert.deepEqual(fileHashes([{ path: "src/gone.js", state: "deleted" }], []), [
    { path: "src/gone.js", state: "deleted" },
  ]);
});

test("staleFiles should return an empty list when the files are unchanged", () => {
  const revisados = [{ path: "src/a.js", state: "present", sha256: HASH }];
  assert.deepEqual(staleFiles(revisados, [{ path: "src/a.js", state: "present", sha256: HASH }]), []);
});

test("staleFiles should return the path when its hash changed", () => {
  const revisados = [{ path: "src/a.js", state: "present", sha256: HASH }];
  assert.deepEqual(staleFiles(revisados, [{ path: "src/a.js", state: "present", sha256: OUTRO_HASH }]), ["src/a.js"]);
});

test("staleFiles should return the path when a present file became deleted", () => {
  const revisados = [{ path: "src/a.js", state: "present", sha256: HASH }];
  assert.deepEqual(staleFiles(revisados, [{ path: "src/a.js", state: "deleted" }]), ["src/a.js"]);
});

test("staleFiles should return the path when a deleted file reappeared as present", () => {
  const revisados = [{ path: "src/a.js", state: "deleted" }];
  assert.deepEqual(staleFiles(revisados, [{ path: "src/a.js", state: "present", sha256: HASH }]), ["src/a.js"]);
});

test("staleFiles should return the path when it is missing from the current list", () => {
  const revisados = [{ path: "src/a.js", state: "present", sha256: HASH }];
  assert.deepEqual(staleFiles(revisados, []), ["src/a.js"]);
});

test("parseProof should return absent when the proof text is undefined", () => {
  assert.deepEqual(parseProof(undefined, SLUG), { state: "absent" });
});

test("parseProof should report detail json when the text is not JSON", () => {
  assert.deepEqual(parseProof("não é json", SLUG), { state: "invalid", detail: "json" });
});

test("parseProof should report detail json when the JSON is an array", () => {
  assert.deepEqual(parseProof("[]", SLUG), { state: "invalid", detail: "json" });
});

test("parseProof should report detail schemaVersion when the version is not 1", () => {
  assert.deepEqual(parseProof(textoDaProva([], { schemaVersion: 2 }), SLUG), { state: "invalid", detail: "schemaVersion" });
});

test("parseProof should report detail slug when the slug differs", () => {
  assert.deepEqual(parseProof(textoDaProva([], { slug: "outro" }), SLUG), { state: "invalid", detail: "slug" });
});

test("parseProof should report detail entries when entries is not an array", () => {
  assert.deepEqual(parseProof(textoDaProva({}), SLUG), { state: "invalid", detail: "entries" });
});

test("parseProof should report entries[0].kind when the entry kind is unknown", () => {
  assert.deepEqual(parseProof(textoDaProva([{ kind: "x" }]), SLUG), { state: "invalid", detail: "entries[0].kind" });
});

test("parseProof should accept a valid failure entry", () => {
  assert.deepEqual(parseProof(textoDaProva([FALHA]), SLUG), { state: "valid", proof: provaCom([FALHA]) });
});

test("parseProof should accept a complete valid review entry", () => {
  assert.deepEqual(parseProof(textoDaProva([REVISAO]), SLUG), { state: "valid", proof: provaCom([REVISAO]) });
});

test("parseProof should report entries[0].session when a review has no session", () => {
  assert.deepEqual(parseProof(textoDaProva([semCampo(REVISAO, "session")]), SLUG), {
    state: "invalid",
    detail: "entries[0].session",
  });
});

test("parseProof should report entries[0].files when a review has an empty files list", () => {
  assert.deepEqual(parseProof(textoDaProva([{ ...REVISAO, files: [] }]), SLUG), {
    state: "invalid",
    detail: "entries[0].files",
  });
});

test("parseProof should report entries[0].files when a file has a malformed sha256", () => {
  const arquivo = { path: "src/a.js", state: "present", sha256: "zzz" };
  assert.deepEqual(parseProof(textoDaProva([{ ...REVISAO, files: [arquivo] }]), SLUG), {
    state: "invalid",
    detail: "entries[0].files",
  });
});

test("parseProof should report entries[0].files when a file path climbs out with ..", () => {
  const arquivo = { path: "../a", state: "deleted" };
  assert.deepEqual(parseProof(textoDaProva([{ ...REVISAO, files: [arquivo] }]), SLUG), {
    state: "invalid",
    detail: "entries[0].files",
  });
});

test("parseProof should accept a valid waiver entry", () => {
  assert.deepEqual(parseProof(textoDaProva([DISPENSA]), SLUG), { state: "valid", proof: provaCom([DISPENSA]) });
});

test("parseProof should report entries[0].reason when a waiver has no reason", () => {
  assert.deepEqual(parseProof(textoDaProva([semCampo(DISPENSA, "reason")]), SLUG), {
    state: "invalid",
    detail: "entries[0].reason",
  });
});

test("parseProof should report entries[0].round when the round is zero", () => {
  assert.deepEqual(parseProof(textoDaProva([{ ...REVISAO, round: 0 }]), SLUG), {
    state: "invalid",
    detail: "entries[0].round",
  });
});

test("nextRound should return 1 when there is no proof", () => {
  assert.equal(nextRound({ state: "absent" }), 1);
});

test("nextRound should return the count of review entries plus one", () => {
  assert.equal(nextRound({ state: "valid", proof: provaCom([FALHA, REVISAO, REVISAO]) }), 3);
});

test("appendEntry should create a proof with the entry when there is no previous proof", () => {
  assert.deepEqual(appendEntry({ state: "absent" }, SLUG, FALHA), provaCom([FALHA]));
});

test("appendEntry should keep the previous entries in order and add the new one last", () => {
  assert.deepEqual(appendEntry({ state: "valid", proof: provaCom([FALHA]) }, SLUG, REVISAO), provaCom([FALHA, REVISAO]));
});

test("lastDecisive should return found false when there are only failures", () => {
  assert.deepEqual(lastDecisive(provaCom([FALHA, FALHA])), { found: false });
});

test("lastDecisive should return the review when a failure comes after it", () => {
  assert.deepEqual(lastDecisive(provaCom([REVISAO, FALHA])), { found: true, entry: REVISAO });
});

test("lastDecisive should return the waiver when a failure comes after the review and the waiver", () => {
  assert.deepEqual(lastDecisive(provaCom([REVISAO, DISPENSA, FALHA])), { found: true, entry: DISPENSA });
});

test("REVIEWER_FAILURES should list exactly the five reviewer failure codes and no precondition code", () => {
  assert.deepEqual([...REVIEWER_FAILURES].sort(), [
    "not-installed",
    "not-logged-in",
    "response-invalid",
    "reviewer-failed",
    "session-missing",
  ]);
});

test("validateResponse should report a text field that holds a number", () => {
  assert.deepEqual(validateResponse(resposta({ specAxis: 1 })), { ok: false, field: "$.specAxis" });
});

test("validateResponse should report a list field that holds an object", () => {
  assert.deepEqual(validateResponse(resposta({ standards: {} })), { ok: false, field: "$.standards" });
});

test("parseProof should accept a review whose files include a deleted file", () => {
  const revisao = { ...REVISAO, files: [{ path: "src/velho.js", state: "deleted" }] };
  assert.equal(parseProof(textoDaProva([revisao]), SLUG).state, "valid");
});

test("parseProof should report entries[0].reviewer when a failure has no reviewer", () => {
  assert.deepEqual(parseProof(textoDaProva([semCampo(FALHA, "reviewer")]), SLUG), { state: "invalid", detail: "entries[0].reviewer" });
});

test("parseProof should report entries[0].findings when a review has findings that are not an object", () => {
  assert.deepEqual(parseProof(textoDaProva([{ ...REVISAO, findings: [] }]), SLUG), { state: "invalid", detail: "entries[0].findings" });
});

for (const moldura of ["(SEC-4)", "`SEC-4`", " SEC-4 "]) {
  test(`checkCitations should accept the rule ID written as ${JSON.stringify(moldura)} and record it bare`, () => {
    const resultado = revisar({ standards: [{ ...ACHADO_NORMA, rule: moldura }] });
    assert.deepEqual(resultado.findings.standards.map(({ id, rule }) => [id, rule]), [["R2-S1", "SEC-4"]]);
    assert.deepEqual(resultado.suggestions, []);
  });
}

for (const [campo, valor, detalhe] of [
  ["specAxis", "talvez", "specAxis"],
  ["findings", { standards: {}, spec: [] }, "findings.standards"],
  ["findings", { standards: [], spec: [{ id: "R1-P1" }] }, "findings.spec[0]"],
  ["suggestions", [{ text: 1 }], "suggestions"],
  ["suggestions", [{ text: "s", extra: "x" }], "suggestions"],
  ["model", "", "model"],
  ["effort", 3, "effort"],
]) {
  test(`parseProof should report entries[0].${detalhe} when a review has an invalid ${campo}`, () => {
    assert.deepEqual(parseProof(textoDaProva([{ ...REVISAO, [campo]: valor }]), SLUG), { state: "invalid", detail: `entries[0].${detalhe}` });
  });
}

test("parseProof should report entries[0].at when a failure has no time", () => {
  assert.deepEqual(parseProof(textoDaProva([semCampo(FALHA, "at")]), SLUG), { state: "invalid", detail: "entries[0].at" });
});

test("checkCitations should demote a finding that cites one rule with the text of another rule", () => {
  const guia = { present: true, text: "1. (SEC-2) Validar a entrada na borda.\n2. (SEC-4) Nunca logar segredos em texto puro.\n" };
  const resultado = revisar({ standards: [{ ...ACHADO_NORMA, rule: "SEC-4", quote: "Validar a entrada na borda." }] }, guia);
  assert.deepEqual(resultado.findings.standards, []);
  assert.equal(resultado.suggestions[0].reason, "quote-not-in-rule");
});

const FONTES_DE_REGRAS = [
  "shared/arch/cross-cutting-rules.md",
  "shared/quality/quality-rules.md",
  ...readdirSync("skills").filter((pasta) => pasta.startsWith("arch-")).map((pasta) => `skills/${pasta}/SKILL.md`),
];
const INICIO = /^\s*\d+\.\s+\(([^)\s]+)\)\s*(.*)$/;

for (const fonte of FONTES_DE_REGRAS) {
  test(`ruleItems should read every rule of the shipped source ${fonte} as one item with its own text`, () => {
    const texto = readFileSync(fonte, "utf8");
    const inicios = texto.split("\n").map((linha) => INICIO.exec(linha)).filter(Boolean);
    const itens = ruleItems(texto);
    assert.ok(inicios.length > 0);
    assert.equal(itens.size, inicios.length);
    assert.deepEqual(duplicateRuleIds(texto), []);
    for (const [, id, corpo] of inicios) {
      assert.equal(itens.get(id).length, 1);
      assert.ok(itens.get(id)[0].includes(corpo), id);
    }
  });

  test(`checkCitations should block a citation inside its rule and demote one taken from another rule of ${fonte}`, () => {
    const texto = readFileSync(fonte, "utf8");
    const [primeira, segunda] = texto.split("\n").map((linha) => INICIO.exec(linha)).filter(Boolean);
    const resultado = revisar({
      standards: [
        { ...ACHADO_NORMA, rule: primeira[1], quote: primeira[2] },
        { ...ACHADO_NORMA, rule: primeira[1], quote: segunda[2] },
      ],
    }, { present: true, text: texto });
    assert.deepEqual(resultado.findings.standards.map((achado) => achado.quote), [primeira[2]]);
    assert.deepEqual(resultado.suggestions.map((sugestao) => sugestao.reason), ["quote-not-in-rule"]);
  });
}

const idsSoEmProsa = (texto) => {
  const itens = new Set(texto.split("\n").map((linha) => INICIO.exec(linha)?.[1]).filter(Boolean));
  return [...new Set(texto.match(/\b[A-Z]{2,5}-\d+\b/g) ?? [])].filter((id) => !itens.has(id));
};

test("checkCitations should demote as rule-not-in-guide every ID that a shipped source cites only in prose", () => {
  let conferidos = 0;
  for (const fonte of FONTES_DE_REGRAS) {
    const texto = readFileSync(fonte, "utf8");
    for (const id of idsSoEmProsa(texto)) {
      const resultado = revisar({ standards: [{ ...ACHADO_NORMA, rule: id, quote: id }] }, { present: true, text: texto });
      assert.deepEqual(resultado.suggestions.map((sugestao) => sugestao.reason), ["rule-not-in-guide"], `${fonte} ${id}`);
      conferidos += 1;
    }
  }
  assert.ok(conferidos > 0);
});

test("classifyPaths should mark a path found only by the lossy decoding as a lossy match, never as the other file", () => {
  const entrada = { mode: "100644", type: "blob", oid: "o1", path: Buffer.from([0x63, 0x61, 0x66, 0xe9]) };
  assert.deepEqual(classifyPaths(["caf\ufffd"], [entrada], { lossy: true }), { ok: true, classified: [{ path: "caf\ufffd", state: "lossy-match" }] });
});

test("checkCitations should demote as rule-ambiguous a citation of an ID that starts two items, even with the quote inside one", () => {
  const guia = { present: true, text: "1. (SEC-4) Nunca logar segredos.\n\n2. (SEC-4) Argumentos separados.\n" };
  const resultado = revisar({ standards: [{ ...ACHADO_NORMA, rule: "SEC-4", quote: "Nunca logar segredos." }] }, guia);
  assert.deepEqual(resultado.findings.standards, []);
  assert.deepEqual(resultado.suggestions.map((sugestao) => sugestao.reason), ["rule-ambiguous"]);
});

test("duplicateRuleIds should name each repeated ID with the lines where its items start", () => {
  const texto = "# Regras\n1. (A-1) um\n2. (B-1) dois\n3. (A-1) tres\n   continua\n4. (A-1) quatro\n";
  assert.deepEqual(duplicateRuleIds(texto), [{ id: "A-1", lines: [2, 4, 6] }]);
});

test("ruleItems should keep a continuation indented four spaces that starts with # or > inside the item", () => {
  const texto = "1. (L4.7) Regra com ID de lei.\n    # ainda o item\n    > ainda o item\n   # cabecalho encerra\nfora\n";
  assert.deepEqual(ruleItems(texto).get("L4.7"), ["1. (L4.7) Regra com ID de lei.\n    # ainda o item\n    > ainda o item"]);
});

test("ruleItems should end an item at a blank line, a heading, a block quote or the next item", () => {
  const itens = ruleItems("1. (A-1) um\n   dois\n\nfora\n2. (A-2) tres\n# titulo\n3. (A-3) quatro\n> citacao\n4. (A-4) cinco\n5. (A-5) seis\n");
  assert.deepEqual([...itens], [
    ["A-1", ["1. (A-1) um\n   dois"]],
    ["A-2", ["2. (A-2) tres"]],
    ["A-3", ["3. (A-3) quatro"]],
    ["A-4", ["4. (A-4) cinco"]],
    ["A-5", ["5. (A-5) seis"]],
  ]);
});

test("ruleItems should keep both texts when the same rule ID starts two items", () => {
  assert.deepEqual(ruleItems("1. (T-1) primeiro\n\n1. (T-1) segundo\n").get("T-1"), ["1. (T-1) primeiro", "1. (T-1) segundo"]);
});

test("guideIndex should give each section its level, title and line range up to the next heading of any level", () => {
  const text = "# Guia\nintro\n## Secao\n1. (A-1) um\n### Sub\n2. (B-1) dois\n\n# Fim\n";
  assert.deepEqual(guideIndex(text).sections, [
    { level: 1, title: "Guia", start: 1, end: 2, items: [] },
    { level: 2, title: "Secao", start: 3, end: 4, items: [{ id: "A-1", start: 4, end: 4 }] },
    { level: 3, title: "Sub", start: 5, end: 7, items: [{ id: "B-1", start: 6, end: 6 }] },
    { level: 1, title: "Fim", start: 8, end: 8, items: [] },
  ]);
});

test("guideIndex should end the last section at the end of the text and give an item its continuation lines", () => {
  assert.deepEqual(guideIndex("# S\n1. (A-1) um\n   dois\n\n2. (A-2) tres\n").sections, [
    { level: 1, title: "S", start: 1, end: 5, items: [{ id: "A-1", start: 2, end: 3 }, { id: "A-2", start: 5, end: 5 }] },
  ]);
  assert.deepEqual(guideIndex("# A\n1. (A-1) x").sections, [{ level: 1, title: "A", start: 1, end: 2, items: [{ id: "A-1", start: 2, end: 2 }] }]);
});

for (const [variant, text] of [
  ["without a preamble", "# Regras\n## Grupo\n1. (A-1) um\n2. (B-1) dois\n### Outro\n3. (C-1) tres\n"],
  ["with a preamble", "1. (Z-0) antes\n# Regras\n## Grupo\n1. (A-1) um\n2. (B-1) dois\n### Outro\n3. (C-1) tres\n"],
]) {
  test(`guideIndex should list the same item IDs as ruleItems in text order ${variant}`, () => {
    const ids = guideIndex(text).sections.flatMap((section) => section.items.map((item) => item.id));
    assert.deepEqual(ids, [...ruleItems(text).keys()]);
  });
}

test("guideIndex should return only ids and line ranges, with no rule body text", () => {
  assert.deepEqual(guideIndex("# Titulo\n1. (A-1) Corpo secreto da regra\n   continua aqui\n"), {
    sections: [{ level: 1, title: "Titulo", start: 1, end: 3, items: [{ id: "A-1", start: 2, end: 3 }] }],
  });
});

test("guideIndex should ignore headings deeper than level 3 and headings indented four spaces", () => {
  assert.deepEqual(guideIndex("#### Quatro\n    # nao\n## Dois\n").sections, [
    { level: 0, title: "", start: 1, end: 2, items: [] },
    { level: 2, title: "Dois", start: 3, end: 3, items: [] },
  ]);
});

test("guideIndex should emit a preamble section with the items before the first heading", () => {
  assert.deepEqual(guideIndex("1. (A-1) um\n# Depois\n").sections, [
    { level: 0, title: "", start: 1, end: 1, items: [{ id: "A-1", start: 1, end: 1 }] },
    { level: 1, title: "Depois", start: 2, end: 2, items: [] },
  ]);
});

test("guideIndex should emit one preamble section over the whole text when there is no heading", () => {
  assert.deepEqual(guideIndex("1. (A-1) x\n   y").sections, [
    { level: 0, title: "", start: 1, end: 2, items: [{ id: "A-1", start: 1, end: 2 }] },
  ]);
});

test("guideIndex should return no section for an empty text", () => {
  assert.deepEqual(guideIndex(""), { sections: [] });
});

test("guideIndex should not read a line as a heading when a no-break space follows the hashes", () => {
  assert.deepEqual(guideIndex("# Um\n#\u00a0Title\n").sections, [{ level: 1, title: "Um", start: 1, end: 2, items: [] }]);
});

test("guideIndex should strip the closing sequence of hashes from the title", () => {
  assert.deepEqual(guideIndex("## Title ##\n").sections, [{ level: 2, title: "Title", start: 1, end: 1, items: [] }]);
});

test("guideIndex should give a bare hash a level-1 section with an empty title", () => {
  assert.deepEqual(guideIndex("#\n").sections, [{ level: 1, title: "", start: 1, end: 1, items: [] }]);
});

test("staleFiles should keep a path that was deleted and is still deleted out of the stale list", () => {
  assert.deepEqual(staleFiles([{ path: "x.js", state: "deleted" }], [{ path: "x.js", state: "deleted" }]), []);
});

test("worktreeDivergence should ignore submodules and deleted paths that are still absent, and compare links by target", () => {
  const classificados = [
    { path: "m", state: "submodule", commit: "c".repeat(40) },
    { path: "gone.js", state: "deleted" },
    { path: "lnk", state: "present", oid: "o1", mode: "120000" },
  ];
  const objetos = [{ oid: "o1", found: true, type: "blob", content: Buffer.from("alvo") }];
  const leituras = new Map([["m", { kind: "uninitialized" }], ["gone.js", { kind: "absent" }], ["lnk", { kind: "link", content: Buffer.from("alvo") }]]);
  assert.deepEqual(worktreeDivergence(classificados, objetos, leituras), []);
  leituras.set("lnk", { kind: "file", content: Buffer.from("alvo") });
  assert.deepEqual(worktreeDivergence(classificados, objetos, leituras), ["lnk"]);
});


test("quoteGitPath should escape the quote, the backslash and the tab, and write other non-printable bytes in octal", () => {
  assert.equal(quoteGitPath(Buffer.from([0x61, 0x22, 0x5c, 0x09, 0xe9])), '"a\\"\\\\\\t\\351"');
});

test("decodePaths should keep UTF-8 names as text and quote the others the way git shows them", () => {
  const nomes = [Buffer.from("café.txt"), Buffer.from([0x63, 0x61, 0x66, 0xe9])];
  assert.deepEqual(decodePaths(nomes), { paths: ["café.txt"], notUtf8: ['"caf\\351"'] });
});

test("classifyPaths should read a blob as a file, a commit as a submodule and an absent path as deleted", () => {
  const entries = [
    { mode: "100755", type: "blob", oid: "o1", path: Buffer.from("a.sh") },
    { mode: "120000", type: "blob", oid: "o2", path: Buffer.from("lnk") },
    { mode: "160000", type: "commit", oid: "c".repeat(40), path: Buffer.from("m") },
  ];
  assert.deepEqual(classifyPaths(["a.sh", "lnk", "m", "x.js"], entries), { ok: true, classified: [
    { path: "a.sh", state: "present", oid: "o1", mode: "100755" },
    { path: "lnk", state: "present", oid: "o2", mode: "120000" },
    { path: "m", state: "submodule", commit: "c".repeat(40) },
    { path: "x.js", state: "deleted" },
  ] });
});

for (const [mode, type] of [["040000", "tree"], ["160000", "blob"], ["100644", "commit"], ["100644", "tag"]]) {
  test(`classifyPaths should refuse the pair ${mode}/${type} instead of reading it as deleted`, () => {
    assert.deepEqual(classifyPaths(["x"], [{ mode, type, oid: "o1", path: Buffer.from("x") }]), { ok: false });
  });
}

test("classifyPaths should prefer the exact name over a name that is not UTF-8 and decodes to the same text", () => {
  const perdido = Buffer.from([0x63, 0x61, 0x66, 0xe9]);
  const exato = Buffer.from("caf�");
  const entries = [
    { mode: "100644", type: "blob", oid: "perdido", path: perdido },
    { mode: "100644", type: "blob", oid: "exato", path: exato },
  ];
  assert.equal(classifyPaths(["caf�"], entries, { lossy: true }).classified[0].oid, "exato");
  assert.equal(classifyPaths(["caf�"], [entries[0]], { lossy: true }).classified[0].state, "lossy-match");
  assert.equal(classifyPaths(["caf�"], [entries[0]]).classified[0].state, "deleted");
});

for (const commit of ["x".repeat(40), "c".repeat(39), 7]) {
  test(`parseProof should refuse a submodule whose commit is not an object id (${JSON.stringify(commit)})`, () => {
    const revisao = { ...REVISAO, files: [{ path: "m", state: "submodule", commit }] };
    assert.equal(parseProof(textoDaProva([revisao]), SLUG).state, "invalid");
  });
}

test("parseProof should accept a submodule recorded with a 40 or 64 hexadecimal commit", () => {
  for (const commit of ["c".repeat(40), "c".repeat(64)]) {
    const revisao = { ...REVISAO, files: [{ path: "m", state: "submodule", commit }] };
    assert.equal(parseProof(textoDaProva([revisao]), SLUG).state, "valid");
  }
});
