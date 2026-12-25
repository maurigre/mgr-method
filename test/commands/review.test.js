import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Buffer } from "node:buffer";
import { review } from "../../src/commands/review.js";
import { createReviewIo, lerArvore, lerBatch, lerRaizECommit, separarPorNulo } from "../../bin/review-io.js";
import { ACCESS_DENIED, ancestorsOf as ancestrais, readFileWithoutFollowing as lerArquivoSemSeguir, lookupUnlessChanged as seNaoMudou } from "../../src/sdd/local-copy.js";
import { getMessages } from "../../src/core/messages.js";
import { GUIDE_PATH, PROOF_FILE, buildPrompt } from "../../src/sdd/external-review.js";
import { readExternalReview, readReviewConsent } from "../../src/plugins/registry.js";
import { get as reviewerOf } from "../../src/reviewers/index.js";
import { RESPOSTA_VAZIA, criarCodexFalso, envSemCodex, SESSAO_FALSA, VERSAO_FALSA } from "../helpers/codex-falso.js";
import { tempDir } from "../../scripts/lib/tmp.mjs";

const IDIOMAS = ["en", "pt-BR"];
const FICHA = reviewerOf("codex");
const FATIA = "x";
const SUBCOMANDOS = ["external", "status", "enable", "disable", "consent", "revoke", "set", "waive"];
const AGORA = "2026-11-26T10:00:00Z";
const DATA_DO_CONSENTIMENTO = "2026-11-26T10:00:00.000Z";
const GUIA = "1. (SEC-4) Never build a shell\n   command line as text.\n";
const SPEC = "CA-1: must do it\n";
const RELATIVA_DA_PROVA = `specs/${FATIA}/${PROOF_FILE}`;
const OPCOES_CODEX = { codex: { model: "m1", effort: "e1" } };
const RESPOSTA_COM_ACHADOS = {
  specAxis: "reviewed",
  standards: [
    { rule: "SEC-4", quote: "Never build a shell command line as text.", violation: "concatena texto de shell", justification: "montagem por texto", fix: "usar argv", file: "b.js", line: 1 },
    { rule: "X-1", quote: "regra inventada", violation: "sem regra", justification: "j", fix: "f", file: "b.js", line: 1 },
  ],
  spec: [
    { source: "specs/x/03-spec.md", quote: "must do it", finding: "nao cobre", justification: "j", fix: "f", file: "b.js", line: 1 },
  ],
  suggestions: [{ text: "renomear a variavel" }],
};
const MODOS_DE_FALHA = [
  ["nao-logado", "not-logged-in"],
  ["falha", "reviewer-failed"],
  ["json-invalido", "response-invalid"],
  ["fora-do-schema", "response-invalid"],
  ["sem-o", "response-invalid"],
  ["sem-sessao", "session-missing"],
];
const DESLIGADAS = [
  ["off", { ligada: false }],
  ["without review config", { semRevisao: true }],
];

const git = (cwd, ...argumentos) => execFileSync("git", argumentos, { cwd, encoding: "utf8" });
const sha256 = (conteudo) => createHash("sha256").update(conteudo).digest("hex");
const pastaDaFatia = (root) => path.join(root, "specs", FATIA);
const caminhoDaProva = (root) => path.join(pastaDaFatia(root), PROOF_FILE);
const caminhoDoConfig = (core) => path.join(core, "config.json");
const lerSeExiste = (caminho) => (existsSync(caminho) ? readFileSync(caminho, "utf8") : undefined);
const lerProva = (root) => JSON.parse(readFileSync(caminhoDaProva(root), "utf8"));
const lerConfig = (core) => JSON.parse(readFileSync(caminhoDoConfig(core), "utf8"));
const contemPar = (argv, flag, valor) => argv.some((item, indice) => item === flag && argv[indice + 1] === valor);
const confirmacaoProibida = async () => {
  throw new Error("confirm nao deveria ser chamado neste caso");
};
const agora = () => new Date(AGORA);

function montarProjeto({ ligada = true, consentimento = true, options, semRevisao = false } = {}) {
  const root = tempDir("mgr-review-projeto-");
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.email", "teste@example.invalid");
  git(root, "config", "user.name", "teste");
  mkdirSync(path.join(root, "docs", "sdd"), { recursive: true });
  writeFileSync(path.join(root, GUIDE_PATH), GUIA);
  writeFileSync(path.join(root, ".gitignore"), "specs/\n.mgr-core/\n");
  writeFileSync(path.join(root, "a.js"), "x\n");
  git(root, "add", ".");
  git(root, "commit", "-qm", "base");
  writeFileSync(path.join(root, "b.js"), "y\n");
  git(root, "add", ".");
  git(root, "commit", "-qm", "feat");
  const core = path.join(root, ".mgr-core");
  mkdirSync(core, { recursive: true });
  mkdirSync(pastaDaFatia(root), { recursive: true });
  writeFileSync(path.join(pastaDaFatia(root), "03-spec.md"), SPEC);
  const configuracao = semRevisao
    ? {}
    : { externalReview: { enabled: ligada, reviewers: [FICHA.id], ...(options === undefined ? {} : { options }) } };
  writeFileSync(caminhoDoConfig(core), JSON.stringify(configuracao));
  if (consentimento) {
    writeFileSync(path.join(core, "config.local.json"), JSON.stringify({ externalReviewConsent: { codex: { at: DATA_DO_CONSENTIMENTO } } }));
  }
  return { root, core };
}

function cenario({ modo = "ok", resposta, env, ...projeto } = {}) {
  const montado = montarProjeto(projeto);
  const falso = criarCodexFalso(modo, { resposta });
  const tmpRoot = tempDir("mgr-review-tmp-");
  const reviewIo = createReviewIo({ env: env ?? falso.env, tmpRoot });
  return { ...montado, falso, reviewIo, tmpRoot };
}

function ambienteDe({ root, idioma = "pt-BR", reviewIo, confirm = confirmacaoProibida }) {
  const out = [];
  const err = [];
  const io = {
    out: (linha) => out.push(linha),
    err: (linha) => err.push(linha),
    style: { yellow: (texto) => texto },
  };
  const mensagens = getMessages(idioma);
  const executar = (positional, flags = {}) => review({
    root, positional, flags, io, M: mensagens, reviewIo, confirm, language: idioma, now: agora,
  });
  return { out, err, mensagens, executar };
}

async function recusada({ idioma, projeto = {}, preparar = () => {}, flags, linha }) {
  const { root, reviewIo, falso } = cenario(projeto);
  preparar(root);
  const provaAntes = lerSeExiste(caminhoDaProva(root));
  const amb = ambienteDe({ root, idioma, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], flags), 1);
  assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(linha(amb.mensagens))]);
  assert.deepEqual(falso.chamadas(), []);
  assert.equal(lerSeExiste(caminhoDaProva(root)), provaAntes);
}

for (const idioma of IDIOMAS) {
  test(`should refuse a review with no subcommand and list the valid ones (${idioma})`, async () => {
    const root = tempDir("mgr-review-vazio-");
    const amb = ambienteDe({ root, idioma });
    assert.equal(await amb.executar([]), 1);
    assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewNeedsSub(SUBCOMANDOS))]);
  });

  test(`should refuse an unknown subcommand and name it (${idioma})`, async () => {
    const root = tempDir("mgr-review-vazio-");
    const amb = ambienteDe({ root, idioma });
    assert.equal(await amb.executar(["sumir"]), 1);
    assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.unknownCommand("review sumir"))]);
  });

  test(`should refuse an external review without a feature slug and call no reviewer (${idioma})`, async () => {
    const { root, reviewIo, falso } = cenario();
    const amb = ambienteDe({ root, idioma, reviewIo });
    assert.equal(await amb.executar(["external"], { base: "HEAD~1" }), 1);
    assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewNeedsSlug)]);
    assert.deepEqual(falso.chamadas(), []);
  });

  test(`should refuse an external review of a feature that does not exist (${idioma})`, async () => {
    const { root, reviewIo, falso } = cenario();
    const amb = ambienteDe({ root, idioma, reviewIo });
    assert.equal(await amb.executar(["external", "nao-existe"], { base: "HEAD~1" }), 1);
    assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewSliceNotFound("nao-existe"))]);
    assert.deepEqual(falso.chamadas(), []);
  });

  for (const [descricao, projeto] of DESLIGADAS) {
    test(`should refuse an external review when review is ${descricao} and write no proof (${idioma})`, async () => {
      const { root, reviewIo, falso } = cenario(projeto);
      const amb = ambienteDe({ root, idioma, reviewIo });
      assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 1);
      assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewDisabled)]);
      assert.deepEqual(falso.chamadas(), []);
      assert.equal(existsSync(caminhoDaProva(root)), false);
    });
  }

  test(`should refuse an external review without the person's consent and call no reviewer (${idioma})`, async () => {
    const { root, reviewIo, falso } = cenario({ consentimento: false });
    const amb = ambienteDe({ root, idioma, reviewIo });
    assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 1);
    assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewNoConsent(FICHA.id, FICHA.provider))]);
    assert.deepEqual(falso.chamadas(), []);
  });

  test(`should refuse a reviewer that is not configured in the project (${idioma})`, async () => {
    const { root, reviewIo, falso } = cenario();
    const amb = ambienteDe({ root, idioma, reviewIo });
    assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1", reviewer: "outro" }), 1);
    assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewReviewerNotConfigured("outro", [FICHA.id]))]);
    assert.deepEqual(falso.chamadas(), []);
  });

  test(`should refuse an external review without --base (${idioma})`, async () => {
    await recusada({ idioma, flags: {}, linha: (mensagens) => mensagens.reviewNeedsBase });
  });

  test(`should refuse an external review whose --base is not a commit (${idioma})`, async () => {
    await recusada({
      idioma,
      flags: { base: "nao-existe" },
      linha: (mensagens) => mensagens.reviewBaseUnknown("nao-existe"),
    });
  });

  test(`should refuse an external review with an uncommitted file outside specs and name it (${idioma})`, async () => {
    await recusada({
      idioma,
      preparar: (root) => writeFileSync(path.join(root, "novo.js"), "z\n"),
      flags: { base: "HEAD~1" },
      linha: (mensagens) => mensagens.reviewDirty(["novo.js"]),
    });
  });

  test(`should refuse an external review when the base is HEAD and the diff is empty (${idioma})`, async () => {
    await recusada({
      idioma,
      flags: { base: "HEAD" },
      linha: (mensagens) => mensagens.reviewEmptyDiff("HEAD"),
    });
  });

  test(`should refuse to overwrite an unreadable proof and leave it as it was (${idioma})`, async () => {
    await recusada({
      idioma,
      preparar: (root) => writeFileSync(caminhoDaProva(root), "lixo"),
      flags: { base: "HEAD~1" },
      linha: (mensagens) => mensagens.reviewProofUnreadable(RELATIVA_DA_PROVA, "json"),
    });
  });

  test(`should record a failure only when the reviewer is not installed (${idioma})`, async () => {
    const { root, reviewIo } = cenario({ env: envSemCodex() });
    const amb = ambienteDe({ root, idioma, reviewIo });
    assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 1);
    assert.deepEqual(amb.err, [
      amb.mensagens.errorPrefix(amb.mensagens.reviewNotInstalled(FICHA.id, FICHA.binary)),
      amb.mensagens.reviewFailureRecorded(RELATIVA_DA_PROVA),
    ]);
    const prova = lerProva(root);
    assert.deepEqual(prova.entries.map((entrada) => entrada.kind), ["failure"]);
    assert.equal(prova.entries[0].code, "not-installed");
  });

  test(`should record a review with the findings, the file hashes and the citations checked (${idioma})`, async () => {
    const { root, reviewIo } = cenario({ resposta: RESPOSTA_COM_ACHADOS });
    const amb = ambienteDe({ root, idioma, reviewIo });
    assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 0);
    const { mensagens } = amb;
    assert.ok(amb.out.includes(mensagens.reviewWritten(RELATIVA_DA_PROVA, 1)));
    assert.ok(amb.out.includes(mensagens.reviewFindingStandards("R1-S1", "SEC-4", "b.js", 1)));
    assert.ok(amb.out.includes(mensagens.reviewFindingSpec("R1-P1", "specs/x/03-spec.md", "b.js", 1)));
    assert.ok(amb.out.includes(mensagens.reviewSuggestion("renomear a variavel")));
    assert.ok(amb.out.includes(mensagens.reviewDemoted("b.js:1 sem regra", "rule-not-in-guide")));
    assert.ok(amb.out.includes(mensagens.reviewSummary(1, 1, 2)));
    const prova = lerProva(root);
    assert.equal(prova.entries.length, 1);
    const [entrada] = prova.entries;
    assert.equal(entrada.kind, "review");
    assert.equal(entrada.round, 1);
    assert.equal(entrada.reviewer, FICHA.id);
    assert.equal(entrada.version, VERSAO_FALSA);
    assert.equal(entrada.session, SESSAO_FALSA);
    assert.equal(entrada.language, idioma);
    assert.equal(entrada.at, DATA_DO_CONSENTIMENTO);
    assert.deepEqual(entrada.files, [
      { path: "b.js", state: "present", sha256: sha256(git(root, "show", "HEAD:b.js")) },
    ]);
    assert.equal(entrada.findings.standards[0].id, "R1-S1");
    assert.equal(entrada.findings.spec[0].id, "R1-P1");
    assert.deepEqual(entrada.suggestions, [
      { text: "renomear a variavel" },
      { text: "b.js:1 sem regra", demotedFrom: "standards", reason: "rule-not-in-guide", rule: "X-1", quote: "regra inventada" },
    ]);
  });

  test(`should append round 2 keeping round 1, and warn past the two rounds of the flow (${idioma})`, async () => {
    const { root, reviewIo } = cenario();
    const amb = ambienteDe({ root, idioma, reviewIo });
    const flags = { base: "HEAD~1" };
    assert.equal(await amb.executar(["external", FATIA], flags), 0);
    const primeira = lerProva(root).entries[0];
    assert.equal(await amb.executar(["external", FATIA], flags), 0);
    const entradas = lerProva(root).entries;
    assert.equal(entradas.length, 2);
    assert.deepEqual(entradas[0], primeira);
    assert.equal(entradas[1].round, 2);
    assert.equal(await amb.executar(["external", FATIA], flags), 0);
    assert.ok(amb.out.includes(amb.mensagens.reviewRoundBeyondFlow(3)));
  });

  test(`should decline enable on a no, write nothing and say so (${idioma})`, async () => {
    const { root, core } = montarProjeto({ semRevisao: true, consentimento: false });
    const amb = ambienteDe({ root, idioma, confirm: async () => ({ state: "no" }) });
    assert.equal(await amb.executar(["enable"], {}), 1);
    assert.deepEqual(amb.err, [amb.mensagens.reviewDeclined]);
    assert.equal(Object.hasOwn(lerConfig(core), "externalReview"), false);
  });

  test(`should refuse enable without a person at the terminal and write nothing (${idioma})`, async () => {
    const { root, core } = montarProjeto({ semRevisao: true, consentimento: false });
    const amb = ambienteDe({ root, idioma, confirm: async () => ({ state: "no-tty" }) });
    assert.equal(await amb.executar(["enable"], {}), 1);
    assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewNeedsTty("enable"))]);
    assert.equal(Object.hasOwn(lerConfig(core), "externalReview"), false);
  });

  test(`should turn review on after a yes, print its effects and the consent hint (${idioma})`, async () => {
    const { root, core } = montarProjeto({ semRevisao: true, consentimento: false });
    const amb = ambienteDe({ root, idioma, confirm: async () => ({ state: "yes" }) });
    assert.equal(await amb.executar(["enable"], {}), 0);
    const config = readExternalReview(core);
    assert.equal(config.state, "configured");
    assert.equal(config.enabled, true);
    assert.deepEqual(config.reviewers, [FICHA.id]);
    const efeitos = amb.mensagens.reviewEnableEffects(FICHA.provider);
    assert.deepEqual(amb.out.slice(0, efeitos.length), efeitos);
    assert.ok(amb.out.includes(amb.mensagens.reviewEnabledWritten([FICHA.id])));
    assert.ok(amb.out.includes(amb.mensagens.reviewEnableConsentHint(FICHA.id)));
  });

  test(`should turn review off after disable, keeping the reviewers and the options (${idioma})`, async () => {
    const { root, core } = montarProjeto({ ligada: true, options: OPCOES_CODEX });
    const amb = ambienteDe({ root, idioma });
    assert.equal(await amb.executar(["disable"], {}), 0);
    const config = readExternalReview(core);
    assert.equal(config.enabled, false);
    assert.deepEqual(config.reviewers, [FICHA.id]);
    assert.deepEqual(config.options, OPCOES_CODEX);
    assert.ok(amb.out.includes(amb.mensagens.reviewDisabledWritten));
    assert.ok(amb.out.includes(amb.mensagens.reviewDisableEffect));
  });

  test(`should report that review is already off and leave the config byte for byte (${idioma})`, async () => {
    const { root, core } = montarProjeto({ ligada: false, options: OPCOES_CODEX });
    const antes = readFileSync(caminhoDoConfig(core), "utf8");
    const amb = ambienteDe({ root, idioma });
    assert.equal(await amb.executar(["disable"], {}), 0);
    assert.ok(amb.out.includes(amb.mensagens.reviewAlreadyOff));
    assert.equal(readFileSync(caminhoDoConfig(core), "utf8"), antes);
  });

  test(`should record consent in the personal layer with the clock date after a yes (${idioma})`, async () => {
    const { root, core } = montarProjeto({ semRevisao: true, consentimento: false });
    const amb = ambienteDe({ root, idioma, confirm: async () => ({ state: "yes" }) });
    assert.equal(await amb.executar(["consent"], {}), 0);
    assert.deepEqual(readReviewConsent(core, FICHA.id), { state: "given", at: DATA_DO_CONSENTIMENTO });
    assert.equal(Object.hasOwn(lerConfig(core), "externalReviewConsent"), false);
    const efeitos = amb.mensagens.reviewConsentEffects(FICHA.provider);
    assert.deepEqual(amb.out.slice(0, efeitos.length), efeitos);
    assert.ok(amb.out.includes(amb.mensagens.reviewConsentWritten(FICHA.id)));
  });

  test(`should refuse consent without a person at the terminal and record nothing (${idioma})`, async () => {
    const { root, core } = montarProjeto({ semRevisao: true, consentimento: false });
    const amb = ambienteDe({ root, idioma, confirm: async () => ({ state: "no-tty" }) });
    assert.equal(await amb.executar(["consent"], {}), 1);
    assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewNeedsTty("consent"))]);
    assert.equal(readReviewConsent(core, FICHA.id).state, "absent");
  });

  test(`should revoke a given consent and remove it from the personal layer (${idioma})`, async () => {
    const { root, core } = montarProjeto({ consentimento: true });
    const amb = ambienteDe({ root, idioma });
    assert.equal(await amb.executar(["revoke"], {}), 0);
    assert.equal(readReviewConsent(core, FICHA.id).state, "absent");
    assert.ok(amb.out.includes(amb.mensagens.reviewConsentRevoked(FICHA.id)));
  });

  test(`should report that there is no consent to revoke and write nothing (${idioma})`, async () => {
    const { root, core } = montarProjeto({ consentimento: false });
    const amb = ambienteDe({ root, idioma });
    assert.equal(await amb.executar(["revoke"], {}), 0);
    assert.ok(amb.out.includes(amb.mensagens.reviewConsentAlreadyAbsent(FICHA.id)));
    assert.equal(readReviewConsent(core, FICHA.id).state, "absent");
  });

  test(`should refuse set without --model or --effort (${idioma})`, async () => {
    const { root } = montarProjeto({ semRevisao: true });
    const amb = ambienteDe({ root, idioma });
    assert.equal(await amb.executar(["set"], {}), 1);
    assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewSetNeedsValue)]);
  });

  test(`should write the model of the reviewer and leave review off when it was not on (${idioma})`, async () => {
    const { root, core } = montarProjeto({ semRevisao: true });
    const amb = ambienteDe({ root, idioma });
    assert.equal(await amb.executar(["set"], { model: "m2" }), 0);
    const config = readExternalReview(core);
    assert.equal(config.state, "configured");
    assert.equal(config.enabled, false);
    assert.deepEqual(config.reviewers, [FICHA.id]);
    assert.deepEqual(config.options, { codex: { model: "m2" } });
    assert.ok(amb.out.includes(amb.mensagens.reviewOptionsWritten(FICHA.id, "m2", amb.mensagens.reviewDefaultValue)));
  });

  test(`should print the status as off by default with consent absent (${idioma})`, async () => {
    const { root } = montarProjeto({ semRevisao: true, consentimento: false });
    const amb = ambienteDe({ root, idioma });
    assert.equal(await amb.executar(["status"], {}), 0);
    assert.deepEqual(amb.out, [
      amb.mensagens.reviewStatusLine("off", "default"),
      amb.mensagens.reviewStatusConsent(FICHA.id, "absent"),
    ]);
  });

  test(`should print the status as on from the project config with consent given (${idioma})`, async () => {
    const { root } = montarProjeto({ ligada: true, consentimento: true });
    const amb = ambienteDe({ root, idioma });
    assert.equal(await amb.executar(["status"], {}), 0);
    assert.deepEqual(amb.out, [
      amb.mensagens.reviewStatusLine("on", "configured"),
      amb.mensagens.reviewStatusReviewers([FICHA.id]),
      amb.mensagens.reviewStatusOptions(FICHA.id, amb.mensagens.reviewDefaultValue, amb.mensagens.reviewDefaultValue),
      amb.mensagens.reviewStatusConsent(FICHA.id, "given"),
    ]);
  });
}

for (const [modo, codigo] of MODOS_DE_FALHA) {
  test(`should record only a failure with code ${codigo} when the reviewer mode is ${modo}`, async () => {
    const { root, reviewIo } = cenario({ modo });
    const amb = ambienteDe({ root, reviewIo });
    assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 1);
    const prova = lerProva(root);
    assert.deepEqual(prova.entries.map((entrada) => entrada.kind), ["failure"]);
    assert.equal(prova.entries[0].code, codigo);
    assert.equal(amb.err.at(-1), amb.mensagens.reviewFailureRecorded(RELATIVA_DA_PROVA));
  });
}

for (const idioma of IDIOMAS) {
  test(`should show the reviewer's login answer when it is not logged in (${idioma})`, async () => {
    const { root, reviewIo } = cenario({ modo: "nao-logado" });
    const amb = ambienteDe({ root, idioma, reviewIo });
    assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 1);
    assert.deepEqual(amb.err, [
      amb.mensagens.errorPrefix(amb.mensagens.reviewNotLoggedIn(FICHA.id, FICHA.binary, "Not logged in")),
      amb.mensagens.reviewFailureRecorded(RELATIVA_DA_PROVA),
    ]);
  });

  test(`should show the reviewer's own message when it fails (${idioma})`, async () => {
    const { root, reviewIo } = cenario({ modo: "falha" });
    const amb = ambienteDe({ root, idioma, reviewIo });
    assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 1);
    assert.deepEqual(amb.err, [
      amb.mensagens.errorPrefix(amb.mensagens.reviewFailed(FICHA.id, 2, "erro do revisor: limite atingido\n")),
      amb.mensagens.reviewFailureRecorded(RELATIVA_DA_PROVA),
    ]);
  });
}

test("should not refuse a dirty spec, because specs are outside the reviewed files", async () => {
  const { root, reviewIo, falso } = cenario();
  git(root, "add", "-f", `specs/${FATIA}/03-spec.md`);
  git(root, "commit", "-qm", "spec");
  writeFileSync(path.join(pastaDaFatia(root), "03-spec.md"), "CA-1: must do it\nCA-2: outro\n");
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~2" }), 0);
  assert.deepEqual(amb.err, []);
  assert.ok(falso.chamadas().length > 0);
});

test("should pass model and effort as separate argv elements and record them", async () => {
  const { root, reviewIo, falso } = cenario({ options: OPCOES_CODEX });
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 0);
  const argv = falso.chamadas().at(-1);
  assert.ok(contemPar(argv, "-m", "m1"));
  assert.ok(contemPar(argv, "-c", "model_reasoning_effort=e1"));
  const [entrada] = lerProva(root).entries;
  assert.equal(entrada.model, "m1");
  assert.equal(entrada.effort, "e1");
});

test("should send neither model nor effort and record neither when the project chose none", async () => {
  const { root, reviewIo, falso } = cenario();
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 0);
  const argv = falso.chamadas().at(-1);
  assert.equal(argv.includes("-m"), false);
  assert.equal(argv.some((item) => item.startsWith("model_reasoning_effort=")), false);
  const [entrada] = lerProva(root).entries;
  assert.equal(Object.hasOwn(entrada, "model"), false);
  assert.equal(Object.hasOwn(entrada, "effort"), false);
});

test("should record only a failure when the reviewer refuses the reasoning effort", async () => {
  const { root, reviewIo } = cenario({ modo: "recusa-esforco", options: { codex: { effort: "e1" } } });
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 1);
  assert.ok(amb.err.some((linha) => linha.includes("unsupported reasoning effort")));
  const prova = lerProva(root);
  assert.deepEqual(prova.entries.map((entrada) => entrada.kind), ["failure"]);
});

test("should record a file the feature deleted as deleted in the proof", async () => {
  const { root, reviewIo } = cenario();
  git(root, "rm", "-q", "a.js");
  git(root, "commit", "-qm", "remove a");
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~2" }), 0, amb.err.join("\n"));
  assert.deepEqual(lerProva(root).entries[0].files, [
    { path: "a.js", state: "deleted" },
    { path: "b.js", state: "present", sha256: sha256("y\n") },
  ]);
});

test("should record a reviewer failure when the reviewer cannot report its version", async () => {
  const { root, reviewIo } = cenario({ modo: "sem-versao" });
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 1);
  assert.ok(amb.err.some((linha) => linha.includes("versao indisponivel")));
  assert.deepEqual(lerProva(root).entries.map(({ kind, code }) => [kind, code]), [["failure", "reviewer-failed"]]);
});

test("should record a reviewer failure when the reviewer binary cannot start", async () => {
  const { root, reviewIo } = cenario({ modo: "sem-permissao" });
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 1);
  assert.ok(amb.err[0].startsWith(amb.mensagens.errorPrefix(amb.mensagens.reviewFailed("codex", "failed-to-start (EACCES)", ""))));
  assert.deepEqual(lerProva(root).entries.map(({ kind, code }) => [kind, code]), [["failure", "reviewer-failed"]]);
});

test("should refuse an external review of an archived feature and call no reviewer", async () => {
  const { root, reviewIo, falso } = cenario();
  mkdirSync(path.join(root, "specs", "archive", `2026-01-01-${FATIA}`), { recursive: true });
  rmSync(pastaDaFatia(root), { recursive: true });
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 1);
  assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewSliceArchived(FATIA))]);
  assert.deepEqual(falso.chamadas(), []);
});

test("should refuse an external review outside a git repository and call no reviewer", async () => {
  const { root, reviewIo, falso } = cenario();
  rmSync(path.join(root, ".git"), { recursive: true });
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 1);
  assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewNotGitRepo)]);
  assert.deepEqual(falso.chamadas(), []);
});

test("should refuse a --base that starts with a dash as an unknown commit", async () => {
  const { root, reviewIo, falso } = cenario();
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "--output=x" }), 1);
  assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewBaseUnknown("--output=x"))]);
  assert.deepEqual(falso.chamadas(), []);
});

test("should demote every standards finding when the project has no review guide", async () => {
  const resposta = { specAxis: "abstained", standards: [{ rule: "SEC-4", quote: "Never build a shell command line as text.", violation: "v", justification: "j", fix: "f", file: "b.js", line: 1 }], spec: [], suggestions: [] };
  const { root, reviewIo } = cenario({ resposta });
  git(root, "rm", "-q", GUIDE_PATH);
  git(root, "commit", "-qm", "sem guia");
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~2" }), 0, amb.err.join("\n"));
  const entrada = lerProva(root).entries[0];
  assert.deepEqual(entrada.findings, { standards: [], spec: [] });
  assert.deepEqual(entrada.suggestions.map(({ reason }) => reason), ["no-guide"]);
  assert.ok(amb.out.includes(amb.mensagens.reviewSpecAbstained));
});

test("should accept the configured reviewer when it is named with --reviewer", async () => {
  const { root, reviewIo, falso } = cenario();
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1", reviewer: "codex" }), 0, amb.err.join("\n"));
  assert.equal(falso.chamadas().length, 3);
});

for (const sub of ["enable", "consent", "revoke", "set"]) {
  test(`should refuse review ${sub} for a reviewer that does not exist and write nothing`, async () => {
    const { root, core } = montarProjeto({ ligada: false, consentimento: false });
    const configAntes = readFileSync(caminhoDoConfig(core), "utf8");
    const amb = ambienteDe({ root, confirm: async () => ({ state: "yes" }) });
    assert.equal(await amb.executar([sub], { reviewer: "gemini", model: "m1" }), 1);
    assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewReviewerNotConfigured("gemini", ["codex"]))]);
    assert.equal(readFileSync(caminhoDoConfig(core), "utf8"), configAntes);
    assert.equal(existsSync(path.join(core, "config.local.json")), false);
  });
}

test("should keep the model and show the reviewer default effort when only the model is set", async () => {
  const { root, core } = montarProjeto({ options: { codex: { model: "m1" } } });
  const amb = ambienteDe({ root });
  assert.equal(await amb.executar(["set"], { effort: "high" }), 0);
  assert.deepEqual(lerConfig(core).externalReview.options.codex, { model: "m1", effort: "high" });
  assert.ok(amb.out.includes(amb.mensagens.reviewOptionsWritten("codex", "m1", "high")));
});

test("should record the consent with the current time when no clock is injected", async () => {
  const { root, core } = montarProjeto({ consentimento: false });
  const antes = Date.now();
  const out = [];
  const io = { out: (linha) => out.push(linha), err: (linha) => out.push(linha), style: { yellow: (texto) => texto } };
  const codigo = await review({ root, positional: ["consent"], flags: {}, io, M: getMessages("en"), confirm: async () => ({ state: "yes" }), language: "en" });
  assert.equal(codigo, 0);
  const gravado = Date.parse(JSON.parse(readFileSync(path.join(core, "config.local.json"), "utf8")).externalReviewConsent.codex.at);
  assert.ok(gravado >= antes && gravado <= Date.now());
});

test("should show the error events of the reviewer stream when exec fails with only a notice on stderr", async () => {
  const { root, reviewIo } = cenario({ modo: "falha-no-fluxo" });
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 1);
  assert.ok(amb.err.join("\n").includes("Reading additional input from stdin..."));
  assert.ok(amb.err.join("\n").includes("{\"type\":\"error\",\"message\":\"modelo desconhecido\"}"));
  assert.ok(amb.err.join("\n").includes("\"type\":\"turn.failed\""));
  assert.deepEqual(lerProva(root).entries.map(({ kind, code }) => [kind, code]), [["failure", "reviewer-failed"]]);
});

test("should send exactly the argv of the reviewer sheet to the fake codex", async () => {
  const { root, reviewIo, falso, tmpRoot } = cenario();
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 0, amb.err.join("\n"));
  const enviado = falso.chamadas().at(-1);
  const prompt = buildPrompt({
    slug: FATIA, base: git(root, "rev-parse", "HEAD~1").trim(), files: ["b.js"], specSources: [`specs/${FATIA}/03-spec.md`], language: "pt-BR",
  });
  assert.deepEqual(enviado, FICHA.execArgv({ repo: root, schemaFile: enviado[4], lastMessageFile: enviado[6], prompt }));
  assert.ok(enviado[4].startsWith(tmpRoot) && enviado[6].startsWith(tmpRoot));
});

test("should log a line before and after every git and reviewer call", async () => {
  const { root, reviewIo } = cenario();
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 0, amb.err.join("\n"));
  const linhas = amb.out;
  for (const etapa of ["--version", "login status", "exec"]) {
    const antes = linhas.indexOf(amb.mensagens.reviewCalling("codex", etapa));
    assert.ok(antes >= 0, etapa);
    assert.equal(linhas[antes + 1], amb.mensagens.reviewCalled("codex", etapa, "0"));
  }
  for (const etapa of ["rev-parse --is-inside-work-tree", "rev-parse --verify", "rev-parse HEAD", "status --porcelain", "diff --name-only", "cat-file --batch"]) {
    const antes = linhas.indexOf(amb.mensagens.reviewGitCalling(etapa));
    assert.ok(antes >= 0, etapa);
    assert.equal(linhas[antes + 1], amb.mensagens.reviewGitCalled(etapa, true), etapa);
  }
});

for (const [modo, campo] of [["json-invalido", "json"], ["fora-do-schema", "$.specAxis"], ["sem-o", "output-last-message"]]) {
  test(`should name the field ${campo} when the reviewer answers outside the format in mode ${modo}`, async () => {
    const { root, reviewIo } = cenario({ modo });
    const amb = ambienteDe({ root, reviewIo });
    assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 1);
    assert.equal(amb.err[0], amb.mensagens.errorPrefix(amb.mensagens.reviewResponseInvalid("codex", campo)));
  });
}

test("should record nothing when the working tree changes while the reviewer runs", async () => {
  const { root, reviewIo } = cenario({ modo: "suja-a-arvore" });
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 1);
  assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewChangedDuringReview)]);
  assert.equal(existsSync(caminhoDaProva(root)), false);
});

test("should refuse a reviewed file name with a line break and call no reviewer", async () => {
  const { root, reviewIo, falso } = cenario();
  writeFileSync(path.join(root, "a\nb.js"), "z\n");
  git(root, "add", ".");
  git(root, "commit", "-qm", "nome com quebra");
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~2" }), 1);
  assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewPathWithNewline([JSON.stringify("a\nb.js")]))]);
  assert.deepEqual(falso.chamadas(), []);
});

test("should write nothing when the person declines the consent", async () => {
  const { root, core } = montarProjeto({ consentimento: false });
  const amb = ambienteDe({ root, confirm: async () => ({ state: "no" }) });
  assert.equal(await amb.executar(["consent"]), 1);
  assert.deepEqual(amb.err, [amb.mensagens.reviewDeclined]);
  assert.equal(existsSync(path.join(core, "config.local.json")), false);
});

test("should print the review state as JSON with enabled as a boolean", async () => {
  const { root } = montarProjeto();
  const amb = ambienteDe({ root });
  assert.equal(await amb.executar(["status"], { json: true }), 0);
  assert.deepEqual(JSON.parse(amb.out[0]), {
    schemaVersion: 1, enabled: true, source: "configured", reviewers: ["codex"], options: {}, consent: { codex: "given" },
  });
});

test("should record a file that became a directory as deleted in the proof", async () => {
  const { root, reviewIo } = cenario();
  git(root, "rm", "-q", "a.js");
  mkdirSync(path.join(root, "a.js"));
  writeFileSync(path.join(root, "a.js", "dentro.js"), "w\n");
  git(root, "add", ".");
  git(root, "commit", "-qm", "arquivo vira pasta");
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~2" }), 0, amb.err.join("\n"));
  assert.deepEqual(lerProva(root).entries[0].files, [
    { path: "a.js", state: "deleted" },
    { path: "a.js/dentro.js", state: "present", sha256: sha256("w\n") },
    { path: "b.js", state: "present", sha256: sha256("y\n") },
  ]);
});

test("should warn past the two rounds of the flow before calling the reviewer, even when the call fails", async () => {
  const { root, reviewIo } = cenario();
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 0);
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 0);
  const falha = criarCodexFalso("falha");
  const terceira = ambienteDe({ root, reviewIo: createReviewIo({ env: falha.env, tmpRoot: tempDir("mgr-review-tmp-") }) });
  assert.equal(await terceira.executar(["external", FATIA], { base: "HEAD~1" }), 1);
  assert.equal(terceira.err.at(-1), terceira.mensagens.reviewFailureRecorded(RELATIVA_DA_PROVA));
  const aviso = terceira.out.indexOf(terceira.mensagens.reviewRoundBeyondFlow(3));
  assert.ok(aviso >= 0);
  assert.ok(aviso < terceira.out.indexOf(terceira.mensagens.reviewCalling("codex", "--version")));
});

function comFalhaRegistrada({ semIniciais = false } = {}) {
  const { root, core, reviewIo } = cenario({ modo: "falha" });
  const local = JSON.parse(readFileSync(path.join(core, "config.local.json"), "utf8"));
  writeFileSync(path.join(core, "config.local.json"), JSON.stringify(semIniciais ? local : { ...local, initials: "mr" }));
  return { root, core, reviewIo };
}

for (const idioma of IDIOMAS) {
  test(`should record a waiver with the initials, the reason and the failure it follows (${idioma})`, async () => {
    const { root, reviewIo } = comFalhaRegistrada();
    const revisao = ambienteDe({ root, idioma, reviewIo });
    assert.equal(await revisao.executar(["external", FATIA], { base: "HEAD~1" }), 1);
    assert.equal(revisao.err.at(-1), revisao.mensagens.reviewFailureRecorded(RELATIVA_DA_PROVA));
    const amb = ambienteDe({ root, idioma, confirm: async () => ({ state: "yes" }) });
    assert.equal(await amb.executar(["waive", FATIA], { reason: "  cota esgotada  " }), 0, amb.err.join("\n"));
    assert.deepEqual(lerProva(root).entries.at(-1), { kind: "waiver", by: "mr", at: new Date(AGORA).toISOString(), reason: "cota esgotada", failure: "reviewer-failed" });
    assert.ok(amb.out.includes(amb.mensagens.reviewWaived(FATIA, "mr")));
  });

  for (const [descricao, preparar, flags, linha] of [
    ["without a reason", () => comFalhaRegistrada(), { reason: "   " }, (mensagens) => mensagens.reviewWaiveNeedsReason],
    ["without initials", () => comFalhaRegistrada({ semIniciais: true }), { reason: "cota" }, (mensagens) => mensagens.reviewWaiveNeedsInitials],
  ]) {
    test(`should refuse a waiver ${descricao} and write nothing (${idioma})`, async () => {
      const { root, reviewIo } = preparar();
      const revisao = ambienteDe({ root, idioma, reviewIo });
      await revisao.executar(["external", FATIA], { base: "HEAD~1" });
      const provaAntes = readFileSync(caminhoDaProva(root), "utf8");
      const amb = ambienteDe({ root, idioma, confirm: async () => ({ state: "yes" }) });
      assert.equal(await amb.executar(["waive", FATIA], flags), 1);
      assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(linha(amb.mensagens))]);
      assert.equal(readFileSync(caminhoDaProva(root), "utf8"), provaAntes);
    });
  }

  test(`should refuse a waiver when the last entry is not a reviewer failure (${idioma})`, async () => {
    const { root } = comFalhaRegistrada();
    const amb = ambienteDe({ root, idioma, confirm: async () => ({ state: "yes" }) });
    assert.equal(await amb.executar(["waive", FATIA], { reason: "cota" }), 1);
    assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewWaiveNeedsFailure(FATIA))]);
    assert.equal(existsSync(caminhoDaProva(root)), false);
  });

  test(`should refuse a waiver without a terminal and write nothing (${idioma})`, async () => {
    const { root, reviewIo } = comFalhaRegistrada();
    await ambienteDe({ root, idioma, reviewIo }).executar(["external", FATIA], { base: "HEAD~1" });
    const provaAntes = readFileSync(caminhoDaProva(root), "utf8");
    const amb = ambienteDe({ root, idioma, confirm: async () => ({ state: "no-tty" }) });
    assert.equal(await amb.executar(["waive", FATIA], { reason: "cota" }), 1);
    assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewNeedsTty("waive"))]);
    assert.equal(readFileSync(caminhoDaProva(root), "utf8"), provaAntes);
  });

  test(`should decline a waiver on a no, write nothing and keep the proof byte for byte (${idioma})`, async () => {
    const { root, reviewIo } = comFalhaRegistrada();
    await ambienteDe({ root, idioma, reviewIo }).executar(["external", FATIA], { base: "HEAD~1" });
    const provaAntes = readFileSync(caminhoDaProva(root), "utf8");
    const amb = ambienteDe({ root, idioma, confirm: async () => ({ state: "no" }) });
    assert.equal(await amb.executar(["waive", FATIA], { reason: "cota" }), 1);
    assert.deepEqual(amb.err, [amb.mensagens.reviewDeclined]);
    assert.equal(readFileSync(caminhoDaProva(root), "utf8"), provaAntes);
  });

  test(`should refuse a waiver without a feature slug and call no confirmation (${idioma})`, async () => {
    const { root } = comFalhaRegistrada();
    const amb = ambienteDe({ root, idioma, confirm: confirmacaoProibida });
    assert.equal(await amb.executar(["waive"], { reason: "cota" }), 1);
    assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewWaiveNeedsSlug)]);
  });

  test(`should refuse a waiver with --all and the slug as if it had no slug (${idioma})`, async () => {
    const { root } = comFalhaRegistrada();
    const amb = ambienteDe({ root, idioma, confirm: confirmacaoProibida });
    assert.equal(await amb.executar(["waive", FATIA], { all: true, reason: "cota" }), 1);
    assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewWaiveNeedsSlug)]);
  });

  test(`should refuse a waiver of a feature that does not exist (${idioma})`, async () => {
    const { root } = montarProjeto();
    const amb = ambienteDe({ root, idioma, confirm: confirmacaoProibida });
    assert.equal(await amb.executar(["waive", "nao-existe"], { reason: "cota" }), 1);
    assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewSliceNotFound("nao-existe"))]);
  });

  test(`should refuse a waiver of an archived feature (${idioma})`, async () => {
    const { root } = montarProjeto();
    mkdirSync(path.join(root, "specs", "archive", `2026-01-01-${FATIA}`), { recursive: true });
    rmSync(pastaDaFatia(root), { recursive: true });
    const amb = ambienteDe({ root, idioma, confirm: confirmacaoProibida });
    assert.equal(await amb.executar(["waive", FATIA], { reason: "cota" }), 1);
    assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewSliceArchived(FATIA))]);
  });

  test(`should refuse a waiver without the --reason flag and call no confirmation (${idioma})`, async () => {
    const { root } = comFalhaRegistrada();
    const amb = ambienteDe({ root, idioma, confirm: confirmacaoProibida });
    assert.equal(await amb.executar(["waive", FATIA], {}), 1);
    assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewWaiveNeedsReason)]);
  });

  test(`should refuse a waiver over an unreadable proof and leave the proof as it was (${idioma})`, async () => {
    const { root } = comFalhaRegistrada();
    writeFileSync(caminhoDaProva(root), "lixo");
    const amb = ambienteDe({ root, idioma, confirm: confirmacaoProibida });
    assert.equal(await amb.executar(["waive", FATIA], { reason: "cota" }), 1);
    assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewProofUnreadable(RELATIVA_DA_PROVA, "json"))]);
    assert.equal(readFileSync(caminhoDaProva(root), "utf8"), "lixo");
  });

  test(`should refuse a waiver when the last entry is a successful review (${idioma})`, async () => {
    const { root, core, reviewIo } = cenario();
    writeFileSync(path.join(core, "config.local.json"), JSON.stringify({ externalReviewConsent: { codex: { at: DATA_DO_CONSENTIMENTO } }, initials: "mr" }));
    const revisao = ambienteDe({ root, idioma, reviewIo });
    assert.equal(await revisao.executar(["external", FATIA], { base: "HEAD~1" }), 0);
    assert.equal(lerProva(root).entries.at(-1).kind, "review");
    const amb = ambienteDe({ root, idioma, confirm: confirmacaoProibida });
    assert.equal(await amb.executar(["waive", FATIA], { reason: "cota" }), 1);
    assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewWaiveNeedsFailure(FATIA))]);
  });
}

test("should record a submodule as a submodule identified by its commit and never as deleted", async () => {
  const { root, reviewIo } = cenario();
  const externo = tempDir("mgr-review-submodulo-");
  git(externo, "init", "-q");
  git(externo, "-c", "user.email=t@example.invalid", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "s");
  const fora = git(externo, "rev-parse", "HEAD").trim();
  const dentro = git(root, "rev-parse", "HEAD").trim();
  mkdirSync(path.join(root, "mod-fora"));
  mkdirSync(path.join(root, "mod-dentro"));
  git(root, "update-index", "--add", "--cacheinfo", `160000,${fora},mod-fora`, "--cacheinfo", `160000,${dentro},mod-dentro`);
  git(root, "commit", "-qm", "gitlinks");
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~2" }), 0, amb.err.join("\n"));
  assert.deepEqual(lerProva(root).entries[0].files, [
    { path: "b.js", state: "present", sha256: sha256("y\n") },
    { path: "mod-dentro", state: "submodule", commit: dentro },
    { path: "mod-fora", state: "submodule", commit: fora },
  ]);
});

test("should refuse a reviewed file whose name is not UTF-8 and call no reviewer", async () => {
  const { root, reviewIo, falso } = cenario();
  const nome = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x2e, 0x74, 0x78, 0x74]);
  writeFileSync(Buffer.concat([Buffer.from(`${root}${path.sep}`), nome]), "z\n");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "nome fora do utf-8");
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~2" }), 1);
  assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewPathNotUtf8(['"caf\\351.txt"']))]);
  assert.deepEqual(falso.chamadas(), []);
  assert.equal(existsSync(caminhoDaProva(root)), false);
});

for (const [marca, mexer] of [
  ["assume-unchanged", (root) => writeFileSync(path.join(root, "b.js"), "editado\n")],
  ["skip-worktree", (root) => writeFileSync(path.join(root, "b.js"), "editado\n")],
  ["skip-worktree", (root) => rmSync(path.join(root, "b.js"))],
]) {
  test(`should refuse a reviewed file hidden by --${marca} that differs from the commit (${mexer.toString().includes("rmSync") ? "deleted" : "edited"})`, async () => {
    const { root, reviewIo, falso } = cenario();
    git(root, "update-index", `--${marca}`, "b.js");
    mexer(root);
    const amb = ambienteDe({ root, reviewIo });
    assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 1);
    assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewWorktreeDiffers(["b.js"]))]);
    assert.deepEqual(falso.chamadas(), []);
    assert.equal(existsSync(caminhoDaProva(root)), false);
  });
}

test("should record nothing when a reviewed file hidden by --assume-unchanged changes during the review", async () => {
  const { root, reviewIo } = cenario({ modo: "edita-revisado" });
  git(root, "update-index", "--assume-unchanged", "b.js");
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 1);
  assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewChangedDuringReview)]);
  assert.equal(existsSync(caminhoDaProva(root)), false);
});

test("should treat a reviewed spec axis as out of format when the feature has no PRD nor spec", async () => {
  const { root, reviewIo } = cenario();
  rmSync(path.join(pastaDaFatia(root), "03-spec.md"));
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 1);
  assert.equal(amb.err[0], amb.mensagens.errorPrefix(amb.mensagens.reviewResponseInvalid("codex", "$.specAxis")));
  assert.deepEqual(lerProva(root).entries.map(({ kind, code }) => [kind, code]), [["failure", "response-invalid"]]);
});

test("should record not even the reviewer failure when the working tree changes while it fails", async () => {
  const { root, reviewIo } = cenario({ modo: "suja-e-falha" });
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 1);
  assert.equal(amb.err.at(-1), amb.mensagens.errorPrefix(amb.mensagens.reviewChangedDuringReview));
  assert.equal(existsSync(caminhoDaProva(root)), false);
});

for (const [nome, quebrar] of [
  ["tree", (git) => ({ ...git, treeAt: () => ({ ok: false }) })],
  ["objects", (git) => ({ ...git, objects: () => ({ ok: false }) })],
  ["missing blob", (git) => ({ ...git, objects: (cwd, oids) => ({ ok: true, objects: oids.map((oid) => ({ oid, found: false })) }) })],
]) {
  test(`should refuse as not a git repository when git cannot read the ${nome} of the commit`, async () => {
    const { root, reviewIo, falso } = cenario();
    const amb = ambienteDe({ root, reviewIo: { ...reviewIo, git: quebrar(reviewIo.git) } });
    assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 1);
    assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewNotGitRepo)]);
    assert.deepEqual(falso.chamadas(), []);
  });
}

test("should read a missing object as not found through the real git border", () => {
  const { root, reviewIo } = cenario();
  assert.deepEqual(reviewIo.git.objects(root, ["0".repeat(40)]), { ok: true, objects: [{ oid: "0".repeat(40), found: false }] });
});


test("should fail loud on a cat-file output that does not close exactly with the requests", () => {
  const conteudo = Buffer.from("o1 blob 3\nabc\n");
  assert.deepEqual(lerBatch(conteudo, ["o1"]).ok, true);
  assert.deepEqual(lerBatch(Buffer.from("o1 blob 3"), ["o1"]), { ok: false });
  assert.deepEqual(lerBatch(Buffer.from("o1 blob x\nabc\n"), ["o1"]), { ok: false });
  assert.deepEqual(lerBatch(Buffer.from("o1 blob 9\nabc\n"), ["o1"]), { ok: false });
  assert.deepEqual(lerBatch(Buffer.concat([conteudo, Buffer.from("sobra")]), ["o1"]), { ok: false });
});

test("should fail loud on an ls-tree output without the NUL or the TAB of an entry", () => {
  const nome = Buffer.from([0x63, 0x61, 0x66, 0xe9]);
  const oid = "a".repeat(40);
  const entrada = Buffer.concat([Buffer.from(`100644 blob ${oid}\t`), nome, Buffer.from([0])]);
  assert.deepEqual(lerArvore(entrada), { ok: true, entries: [{ mode: "100644", type: "blob", oid, path: nome }] });
  assert.deepEqual(lerArvore(Buffer.from(`100644 blob ${oid}\tsem-nulo`)), { ok: false });
  assert.deepEqual(lerArvore(Buffer.from(`100644 blob ${oid} sem-tab\0`)), { ok: false });
});

const comIniciais = (core) => {
  const local = JSON.parse(readFileSync(path.join(core, "config.local.json"), "utf8"));
  writeFileSync(path.join(core, "config.local.json"), JSON.stringify({ ...local, initials: "mr" }));
};

function comSubmodulo(root) {
  const biblioteca = tempDir("mgr-review-biblioteca-");
  git(biblioteca, "init", "-q");
  for (const mensagem of ["um", "dois"]) {
    git(biblioteca, "-c", "user.email=t@example.invalid", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", mensagem);
  }
  git(root, "-c", "protocol.file.allow=always", "submodule", "add", "-q", biblioteca, "m");
  git(root, "config", "-f", ".gitmodules", "submodule.m.ignore", "all");
  git(root, "add", ".gitmodules");
  git(root, "commit", "-qm", "submodulo");
}

for (const idioma of IDIOMAS) {
  test(`should refuse with the worktree phrase a reviewed file hidden by --assume-unchanged and edited (${idioma})`, async () => {
    await recusada({
      idioma,
      preparar: (root) => {
        git(root, "update-index", "--assume-unchanged", "b.js");
        writeFileSync(path.join(root, "b.js"), "editado\n");
      },
      flags: { base: "HEAD~1" },
      linha: (mensagens) => mensagens.reviewWorktreeDiffers(["b.js"]),
    });
  });

  test(`should print the failure line and then the changed-during-review phrase, recording nothing (${idioma})`, async () => {
    const { root, core, reviewIo } = cenario({ modo: "suja-e-falha" });
    const amb = ambienteDe({ root, idioma, reviewIo });
    assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 1);
    assert.equal(amb.err.length, 2);
    assert.equal(amb.err[1], amb.mensagens.errorPrefix(amb.mensagens.reviewChangedDuringReview));
    assert.equal(existsSync(caminhoDaProva(root)), false);
    comIniciais(core);
    const dispensa = ambienteDe({ root, idioma, confirm: async () => ({ state: "yes" }) });
    assert.equal(await dispensa.executar(["waive", FATIA], { reason: "cota" }), 1);
    assert.deepEqual(dispensa.err, [dispensa.mensagens.errorPrefix(dispensa.mensagens.reviewWaiveNeedsFailure(FATIA))]);
    assert.equal(existsSync(caminhoDaProva(root)), false);
  });

  test(`should record a review where the reviewer abstained on the Spec axis of a feature with no PRD nor spec (${idioma})`, async () => {
    const { root, reviewIo } = cenario({ resposta: { ...RESPOSTA_VAZIA, specAxis: "abstained" } });
    rmSync(path.join(pastaDaFatia(root), "03-spec.md"));
    const amb = ambienteDe({ root, idioma, reviewIo });
    assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 0, amb.err.join("\n"));
    assert.equal(lerProva(root).entries[0].kind, "review");
    assert.ok(amb.out.includes(amb.mensagens.reviewSpecAbstained));
  });
}

test("should review a file marked --assume-unchanged that was not edited", async () => {
  const { root, reviewIo } = cenario();
  git(root, "update-index", "--assume-unchanged", "b.js");
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 0, amb.err.join("\n"));
});

test("should review an intact symbolic link whose target is not UTF-8 and record the sha256 of the target bytes", async () => {
  const { root, reviewIo } = cenario();
  const alvo = Buffer.from([0x63, 0x61, 0x66, 0xe9]);
  symlinkSync(alvo, path.join(root, "lnk"));
  git(root, "add", "lnk");
  git(root, "commit", "-qm", "link");
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~2" }), 0, amb.err.join("\n"));
  assert.deepEqual(lerProva(root).entries[0].files.find((arquivo) => arquivo.path === "lnk"),
    { path: "lnk", state: "present", sha256: sha256(alvo) });
});

test("should refuse a path the feature removed that came back as an ignored local file", async () => {
  const { root, reviewIo, falso } = cenario();
  git(root, "rm", "-q", "b.js");
  writeFileSync(path.join(root, ".gitignore"), "specs/\n.mgr-core/\nb.js\n");
  git(root, "add", ".gitignore");
  git(root, "commit", "-qm", "remove b");
  writeFileSync(path.join(root, "b.js"), "voltou\n");
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 1);
  assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewWorktreeDiffers(["b.js"]))]);
  assert.deepEqual(falso.chamadas(), []);
});

test("should refuse as a dirty tree a submodule checked out at another commit even with ignore all", async () => {
  const { root, reviewIo, falso } = cenario();
  comSubmodulo(root);
  git(path.join(root, "m"), "checkout", "-q", "HEAD~1");
  assert.equal(git(root, "status", "--porcelain"), "");
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~2" }), 1);
  assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewDirty(["m"]))]);
  assert.deepEqual(falso.chamadas(), []);
});

test("should refuse a submodule whose checkout points to another commit hidden by --skip-worktree", async () => {
  const { root, reviewIo, falso } = cenario();
  comSubmodulo(root);
  git(root, "update-index", "--skip-worktree", "m");
  git(path.join(root, "m"), "checkout", "-q", "HEAD~1");
  assert.equal(git(root, "status", "--porcelain"), "");
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~2" }), 1);
  assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewWorktreeDiffers(["m"]))]);
  assert.deepEqual(falso.chamadas(), []);
});

test("should review a submodule whose checkout points to the recorded commit, even with ignore all", async () => {
  const { root, reviewIo } = cenario();
  comSubmodulo(root);
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~2" }), 0, amb.err.join("\n"));
  assert.equal(lerProva(root).entries[0].files.find((arquivo) => arquivo.path === "m").state, "submodule");
});

test("should refuse a submodule whose checkout git cannot read", async () => {
  const { root, reviewIo, falso } = cenario();
  comSubmodulo(root);
  const amb = ambienteDe({ root, reviewIo: { ...reviewIo, git: { ...reviewIo.git, submoduleHead: () => ({ ok: false }) } } });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~2" }), 1);
  assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewWorktreeDiffers(["m"]))]);
  assert.deepEqual(falso.chamadas(), []);
});

test("should refuse a reviewed path that is not a safe relative path before reading anything", async () => {
  const { root, reviewIo, falso } = cenario();
  const git2 = { ...reviewIo.git, changedFiles: () => ({ ok: true, files: [Buffer.from("../fora.js")] }) };
  const amb = ambienteDe({ root, reviewIo: { ...reviewIo, git: git2 } });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 1);
  assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewPathUnsafe(['"../fora.js"']))]);
  assert.deepEqual(falso.chamadas(), []);
});

test("should not refuse a name that is not UTF-8 inside specs, which is never reviewed", async () => {
  const { root, reviewIo } = cenario();
  const nome = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x2e, 0x6d, 0x64]);
  writeFileSync(Buffer.concat([Buffer.from(`${pastaDaFatia(root)}${path.sep}`), nome]), "z\n");
  git(root, "add", "-f", "specs");
  git(root, "commit", "-qm", "nome em specs");
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~2" }), 0, amb.err.join("\n"));
});

test("should record response-invalid before session-missing when a feature with no PRD nor spec gets a reviewed Spec axis and no session", async () => {
  const { root, reviewIo } = cenario({ modo: "sem-sessao" });
  rmSync(path.join(pastaDaFatia(root), "03-spec.md"));
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 1);
  assert.equal(amb.err[0], amb.mensagens.errorPrefix(amb.mensagens.reviewResponseInvalid("codex", "$.specAxis")));
  assert.deepEqual(lerProva(root).entries.map(({ kind, code }) => [kind, code]), [["failure", "response-invalid"]]);
});

test("should fail loud on an ls-tree entry whose header is incomplete even with the TAB and the NUL", () => {
  for (const cabecalho of ["100644 blob", "100644", "blob abc", "100644 blob xyz", "100644 Blob " + "a".repeat(40), "10064 blob " + "a".repeat(40)]) {
    assert.deepEqual(lerArvore(Buffer.from(`${cabecalho}\tx.js\0`)), { ok: false }, cabecalho);
  }
  assert.deepEqual(lerArvore(Buffer.from(`100644 blob ${"a".repeat(40)}\t\0`)), { ok: false });
});

test("should refuse as not a git repository when git returns a reviewed object that is not a blob", async () => {
  const { root, reviewIo, falso } = cenario();
  const objetos = (cwd, oids) => ({ ok: true, objects: reviewIo.git.objects(cwd, oids).objects.map((objeto) => ({ ...objeto, type: "tree" })) });
  const amb = ambienteDe({ root, reviewIo: { ...reviewIo, git: { ...reviewIo.git, objects: objetos } } });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 1);
  assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewNotGitRepo)]);
  assert.deepEqual(falso.chamadas(), []);
});

test("should review a feature that replaced a directory with a regular file", async () => {
  const { root, reviewIo } = cenario();
  mkdirSync(path.join(root, "d"));
  writeFileSync(path.join(root, "d", "x.js"), "x\n");
  git(root, "add", "d");
  git(root, "commit", "-qm", "dir");
  git(root, "rm", "-rq", "d");
  writeFileSync(path.join(root, "d"), "agora arquivo\n");
  git(root, "add", "d");
  git(root, "commit", "-qm", "dir vira arquivo");
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 0, amb.err.join("\n"));
  assert.deepEqual(lerProva(root).entries[0].files, [
    { path: "d", state: "present", sha256: sha256("agora arquivo\n") },
    { path: "d/x.js", state: "deleted" },
  ]);
});

test("should not read through a directory the feature replaced with a link to outside the repository", async () => {
  const { root, reviewIo } = cenario();
  const fora = tempDir("mgr-review-fora-");
  writeFileSync(path.join(fora, "x.js"), "de fora\n");
  mkdirSync(path.join(root, "d"));
  writeFileSync(path.join(root, "d", "x.js"), "x\n");
  git(root, "add", "d");
  git(root, "commit", "-qm", "dir");
  git(root, "rm", "-rq", "d");
  symlinkSync(fora, path.join(root, "d"));
  git(root, "add", "d");
  git(root, "commit", "-qm", "dir vira link");
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 0, amb.err.join("\n"));
  assert.deepEqual(lerProva(root).entries[0].files.find((arquivo) => arquivo.path === "d/x.js"), { path: "d/x.js", state: "deleted" });
});

test("should match a new review by the exact name and never by a name that is not UTF-8 decoding to the same text", async () => {
  const { root, reviewIo } = cenario();
  const perdido = Buffer.from([0x63, 0x61, 0x66, 0xe9]);
  writeFileSync(Buffer.concat([Buffer.from(`${root}${path.sep}`), perdido]), "fica\n");
  writeFileSync(path.join(root, "caf�"), "sai\n");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "dois nomes");
  git(root, "rm", "-q", "caf�");
  git(root, "commit", "-qm", "remove o valido");
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 0, amb.err.join("\n"));
  assert.deepEqual(lerProva(root).entries[0].files, [{ path: "caf�", state: "deleted" }]);
});

test("should refuse a submodule whose checkout root git reports as another directory", async () => {
  const { root, reviewIo, falso } = cenario();
  comSubmodulo(root);
  const outra = tempDir("mgr-review-outra-raiz-");
  const submoduleHead = (cwd, caminho) => ({ ...reviewIo.git.submoduleHead(cwd, caminho), toplevel: outra });
  const amb = ambienteDe({ root, reviewIo: { ...reviewIo, git: { ...reviewIo.git, submoduleHead } } });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~2" }), 1);
  assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewWorktreeDiffers(["m"]))]);
  assert.deepEqual(falso.chamadas(), []);
});

test("should fail loud on a cat-file output with another oid, an extra field, a size that is not decimal or no line break after the content", () => {
  const oid = "a".repeat(40);
  assert.equal(lerBatch(Buffer.from(`${oid} blob 3\nabc\n`), [oid]).ok, true);
  assert.deepEqual(lerBatch(Buffer.from(`${oid} missing\n`), [oid]), { ok: true, objects: [{ oid, found: false }] });
  for (const saida of [`${"b".repeat(40)} blob 3\nabc\n`, `${oid} blob 3 x\nabc\n`, `${oid} blob 3\nabcX`, `${oid} blob 0x3\nabc\n`,
    `${oid} blob -3\nabc\n`, `${oid} missing extra\n`, `${"b".repeat(40)} missing\n`]) {
    assert.deepEqual(lerBatch(Buffer.from(saida), [oid]), { ok: false }, JSON.stringify(saida));
  }
});

test("should refuse a submodule folder replaced by a link to a checkout outside the repository, even at the same commit", async () => {
  const { root, reviewIo, falso } = cenario();
  comSubmodulo(root);
  const fora = tempDir("mgr-review-checkout-fora-");
  git(fora, "-c", "protocol.file.allow=always", "clone", "-q", path.join(root, "m"), "copia");
  git(root, "update-index", "--skip-worktree", "m");
  rmSync(path.join(root, "m"), { recursive: true, force: true });
  symlinkSync(path.join(fora, "copia"), path.join(root, "m"));
  const pastasDoGit = [];
  const submoduleHead = (cwd, caminho) => {
    pastasDoGit.push(caminho);
    return reviewIo.git.submoduleHead(cwd, caminho);
  };
  const amb = ambienteDe({ root, reviewIo: { ...reviewIo, git: { ...reviewIo.git, submoduleHead } } });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~2" }), 1);
  assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewWorktreeDiffers(["m"]))]);
  assert.deepEqual(pastasDoGit, []);
  assert.deepEqual(falso.chamadas(), []);
});

test("should refuse a path the feature removed that came back as an ignored special entry", async () => {
  const { root, reviewIo, falso } = cenario();
  git(root, "rm", "-q", "b.js");
  writeFileSync(path.join(root, ".gitignore"), "specs/\n.mgr-core/\nb.js\n");
  git(root, "add", ".gitignore");
  git(root, "commit", "-qm", "remove b");
  execFileSync("mkfifo", [path.join(root, "b.js")]);
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 1);
  assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewWorktreeDiffers(["b.js"]))]);
  assert.deepEqual(falso.chamadas(), []);
});

test("should read the checkout root and commit of rev-parse with the commit as the last line, even when the root has a line break", () => {
  const commit = "c".repeat(40);
  assert.deepEqual(lerRaizECommit(Buffer.from(`/repo/m\n${commit}\n`)), { ok: true, toplevel: "/repo/m", commit });
  assert.deepEqual(lerRaizECommit(Buffer.from(`/re\npo/m\n${commit}\n`)), { ok: true, toplevel: "/re\npo/m", commit });
  for (const saida of [`${commit}\n`, `relativa/m\n${commit}\n`, `/repo/m\nnao-e-commit\n`, `/repo/m\n${"c".repeat(39)}\n`, ""]) {
    assert.deepEqual(lerRaizECommit(Buffer.from(saida)), { ok: false }, JSON.stringify(saida));
  }
});

test("should review a submodule whose folder is absent, as in a sparse checkout, as not initialized", async () => {
  const { root, reviewIo } = cenario();
  const commit = git(root, "rev-parse", "HEAD").trim();
  git(root, "update-index", "--add", "--cacheinfo", `160000,${commit},m`);
  git(root, "commit", "-qm", "gitlink sem pasta");
  git(root, "update-index", "--skip-worktree", "m");
  assert.equal(existsSync(path.join(root, "m")), false);
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~2" }), 0, amb.err.join("\n"));
  assert.deepEqual(lerProva(root).entries[0].files.find((arquivo) => arquivo.path === "m"), { path: "m", state: "submodule", commit });
});

test("should refuse a submodule below an ancestor that is a link, without running git in it", async () => {
  const { root, reviewIo, falso } = cenario();
  const commit = git(root, "rev-parse", "HEAD").trim();
  git(root, "update-index", "--add", "--cacheinfo", `160000,${commit},d/m`);
  writeFileSync(path.join(root, ".gitignore"), "specs/\n.mgr-core/\n/d\n");
  git(root, "add", ".gitignore");
  git(root, "commit", "-qm", "gitlink aninhado");
  git(root, "update-index", "--skip-worktree", "d/m");
  const fora = tempDir("mgr-review-ancestral-");
  mkdirSync(path.join(fora, "m"));
  symlinkSync(fora, path.join(root, "d"));
  const pastasDoGit = [];
  const submoduleHead = (cwd, caminho) => {
    pastasDoGit.push(caminho);
    return reviewIo.git.submoduleHead(cwd, caminho);
  };
  const amb = ambienteDe({ root, reviewIo: { ...reviewIo, git: { ...reviewIo.git, submoduleHead } } });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~2" }), 1);
  assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewWorktreeDiffers(["d/m"]))]);
  assert.deepEqual(pastasDoGit, []);
  assert.deepEqual(falso.chamadas(), []);
});

test("should read a file by a descriptor that is the one lstat saw, and treat a swapped component as changed", () => {
  const repo = tempDir("mgr-review-descritor-");
  mkdirSync(path.join(repo, "d"));
  writeFileSync(path.join(repo, "d", "a.js"), "a\n");
  writeFileSync(path.join(repo, "outro.js"), "b\n");
  const absoluto = path.join(repo, "d", "a.js");
  const antes = ancestrais(repo, "d/a.js");
  assert.deepEqual(lerArquivoSemSeguir(repo, "d/a.js", absoluto, lstatSync(absoluto), antes), { kind: "file", content: Buffer.from("a\n") });
  assert.deepEqual(lerArquivoSemSeguir(repo, "d/a.js", absoluto, lstatSync(path.join(repo, "outro.js")), antes), { kind: "other" });
  symlinkSync(path.join(repo, "outro.js"), path.join(repo, "lnk"));
  assert.deepEqual(lerArquivoSemSeguir(repo, "lnk", path.join(repo, "lnk"), lstatSync(path.join(repo, "outro.js")), ancestrais(repo, "lnk")), { kind: "other" });
  assert.deepEqual(lerArquivoSemSeguir(repo, "x.js", path.join(repo, "x.js"), lstatSync(absoluto), ancestrais(repo, "x.js")), { kind: "other" });
});

test("should treat a parent directory replaced by another directory after the first check as changed", () => {
  const repo = tempDir("mgr-review-ancestral-trocado-");
  mkdirSync(path.join(repo, "d"));
  writeFileSync(path.join(repo, "d", "a.js"), "a\n");
  const antes = ancestrais(repo, "d/a.js");
  renameSync(path.join(repo, "d"), path.join(repo, "d-velho"));
  mkdirSync(path.join(repo, "d"));
  writeFileSync(path.join(repo, "d", "a.js"), "a\n");
  const absoluto = path.join(repo, "d", "a.js");
  assert.equal(ancestrais(repo, "d/a.js").state, "clear");
  assert.deepEqual(lerArquivoSemSeguir(repo, "d/a.js", absoluto, lstatSync(absoluto), antes), { kind: "other" });
});

test("should answer a lookup that lost the race as changed, a denied one as denied instead of ACCESS_DENIED and let any other error through", () => {
  for (const code of ["ENOENT", "ENOTDIR", "ELOOP", "EINVAL"]) {
    assert.deepEqual(seNaoMudou(() => { throw Object.assign(new Error(code), { code }); }), { kind: "changed" }, code);
  }
  assert.deepEqual(seNaoMudou(() => "lido"), { kind: "value", value: "lido" });
  for (const code of ["EACCES", "EPERM"]) {
    const outcome = seNaoMudou(() => { throw Object.assign(new Error(code), { code }); });
    assert.deepEqual(outcome, { kind: "denied" }, code);
    assert.notEqual(outcome, ACCESS_DENIED, code);
  }
  assert.throws(() => seNaoMudou(() => { throw Object.assign(new Error("EIO"), { code: "EIO" }); }), /EIO/);
});

test("should split a -z output into records and refuse one truncated without the final NUL", () => {
  assert.deepEqual(separarPorNulo(Buffer.from("a\0b\0")), [Buffer.from("a"), Buffer.from("b")]);
  assert.deepEqual(separarPorNulo(Buffer.alloc(0)), []);
  assert.equal(separarPorNulo(Buffer.from("a\0b")), null);
});

test("should treat a submodule checkout root that disappeared before realpath as unreadable, not as an error", async () => {
  const { root, reviewIo, falso } = cenario();
  comSubmodulo(root);
  const sumiu = path.join(tempDir("mgr-review-sumiu-"), "nao-existe");
  const submoduleHead = (cwd, caminho) => ({ ...reviewIo.git.submoduleHead(cwd, caminho), toplevel: sumiu });
  const amb = ambienteDe({ root, reviewIo: { ...reviewIo, git: { ...reviewIo.git, submoduleHead } } });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~2" }), 1);
  assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewWorktreeDiffers(["m"]))]);
  assert.deepEqual(falso.chamadas(), []);
});

test("should not announce a cat-file call when the review has no file content to read", async () => {
  const { root, reviewIo } = cenario();
  git(root, "rm", "-q", "b.js");
  git(root, "commit", "-qm", "remove b");
  const amb = ambienteDe({ root, reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 0, amb.err.join("\n"));
  assert.equal(amb.out.includes(amb.mensagens.reviewGitCalling("cat-file --batch")), false);
  assert.equal(amb.out.includes(amb.mensagens.reviewGitCalling("ls-tree -r")), true);
});

test("should compare the checkout root git reports as text, without looking it up on disk", async () => {
  const { root, reviewIo, falso } = cenario();
  comSubmodulo(root);
  const fechada = tempDir("mgr-review-raiz-fechada-");
  mkdirSync(path.join(fechada, "dentro"));
  chmodSync(fechada, 0o000);
  try {
    const submoduleHead = (cwd, caminho) => ({ ...reviewIo.git.submoduleHead(cwd, caminho), toplevel: path.join(fechada, "dentro") });
    const amb = ambienteDe({ root, reviewIo: { ...reviewIo, git: { ...reviewIo.git, submoduleHead } } });
    assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~2" }), 1);
    assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewWorktreeDiffers(["m"]))]);
    assert.deepEqual(falso.chamadas(), []);
  } finally {
    chmodSync(fechada, 0o700);
  }
});

for (const [modo, codigo] of [["true", 1], ["input", 0]]) {
  test(`should ${codigo ? "refuse" : "run"} the review when core.autocrlf=${modo} makes the working copy ${codigo ? "differ from" : "match"} the commit`, async () => {
    const { root, reviewIo } = cenario();
    git(root, "config", "core.autocrlf", modo);
    rmSync(path.join(root, "b.js"));
    git(root, "checkout", "-q", "--", "b.js");
    assert.equal(git(root, "status", "--porcelain"), "");
    const amb = ambienteDe({ root, reviewIo });
    assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), codigo, amb.err.join("\n"));
    if (codigo) assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewWorktreeDiffers(["b.js"]))]);
  });
}

test("should label the submodule checkout call with the real git command in the pt-BR log", async () => {
  const { root, reviewIo } = cenario();
  comSubmodulo(root);
  const amb = ambienteDe({ root, idioma: "pt-BR", reviewIo });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~2" }), 0, amb.err.join("\n"));
  assert.ok(amb.out.includes(amb.mensagens.reviewGitCalling("rev-parse --show-toplevel HEAD")));
  assert.equal(amb.out.some((linha) => linha.includes("submodule")), false);
});

test("should not hang when a FIFO takes the place of the file between lstat and open", { timeout: 10000 }, () => {
  const repo = tempDir("mgr-review-fifo-");
  const absoluto = path.join(repo, "a.js");
  writeFileSync(absoluto, "a\n");
  const estado = lstatSync(absoluto);
  rmSync(absoluto);
  execFileSync("mkfifo", [absoluto]);
  assert.deepEqual(lerArquivoSemSeguir(repo, "a.js", absoluto, estado, ancestrais(repo, "a.js")), { kind: "other" });
});

test("should refuse a reviewed file hidden by --assume-unchanged that the process cannot read as a working copy that differs", async () => {
  const { root, reviewIo, falso } = cenario();
  git(root, "update-index", "--assume-unchanged", "b.js");
  chmodSync(path.join(root, "b.js"), 0o000);
  try {
    const amb = ambienteDe({ root, reviewIo });
    assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 1);
    assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewWorktreeDiffers(["b.js"]))]);
    assert.deepEqual(falso.chamadas(), []);
  } finally {
    chmodSync(path.join(root, "b.js"), 0o644);
  }
});

test("should review the repository at its folder even when GIT_DIR and GIT_WORK_TREE point at another one", async () => {
  const { root, falso } = cenario();
  const outro = tempDir("mgr-review-outro-repo-");
  git(outro, "init", "-q");
  writeFileSync(path.join(outro, "c.js"), "z\n");
  git(outro, "add", ".");
  git(outro, "-c", "user.email=t@example.invalid", "-c", "user.name=t", "commit", "-qm", "outro");
  const env = { ...falso.env, GIT_DIR: path.join(outro, ".git"), GIT_WORK_TREE: outro };
  const amb = ambienteDe({ root, reviewIo: createReviewIo({ env, tmpRoot: tempDir("mgr-review-tmp-") }) });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~1" }), 0, amb.err.join("\n"));
  assert.deepEqual(lerProva(root).entries[0].files, [{ path: "b.js", state: "present", sha256: sha256("y\n") }]);
});

test("should refuse a submodule checked out at another commit even when the inherited GIT_DIR points at the parent", async () => {
  const { root, falso } = cenario();
  comSubmodulo(root);
  git(root, "update-index", "--skip-worktree", "m");
  git(path.join(root, "m"), "checkout", "-q", "HEAD~1");
  const env = { ...falso.env, GIT_DIR: path.join(root, ".git"), GIT_WORK_TREE: root };
  const amb = ambienteDe({ root, reviewIo: createReviewIo({ env, tmpRoot: tempDir("mgr-review-tmp-") }) });
  assert.equal(await amb.executar(["external", FATIA], { base: "HEAD~2" }), 1);
  assert.deepEqual(amb.err, [amb.mensagens.errorPrefix(amb.mensagens.reviewWorktreeDiffers(["m"]))]);
  assert.deepEqual(falso.chamadas(), []);
});

