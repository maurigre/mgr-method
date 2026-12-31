import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "../../src/sdd/plan-parser.js";
import { check, checkConsistency, checkPresence } from "../../src/sdd/plan-rules.js";
import { findingTexts } from "../../src/sdd/findings.js";
import { getMessages } from "../../src/core/messages.js";
import { renderText } from "../../src/core/ui-text.js";
import { pastasDasFatias } from "../helpers/fonte-presente.js";

const plano = (corpo, comMarcador = true) =>
  parse(`${comMarcador ? "<!-- mgr-plan-format: 1 -->\n" : ""}${corpo}`);
const codigos = (findings) => findings.map((f) => f.code).sort();

test("PLAN-1 acusa dependência para task que não existe", () => {
  const parsed = plano("### P0.1 — a\n- **depends_on:** [P9.9]\n- **done_when:** x\n- **artifact:** y\n");
  const [finding] = checkConsistency(parsed, "04-plan.md");
  assert.equal(finding.code, "PLAN-1");
  assert.equal(finding.task, "P0.1");
  assert.match(finding.message, /P9\.9/);
  assert.match(renderText(getMessages("pt-BR"), findingTexts(finding).remediation), /Ids válidos aqui: P0\.1/);
});

test("PLAN-1 não acusa dependência que existe", () => {
  const parsed = plano("### P0.1 — a\n### P1.1 — b\n- **depends_on:** [P0.1]\n");
  assert.deepEqual(checkConsistency(parsed, "f"), []);
});

test("PLAN-2 acusa ciclo direto e ciclo INDIRETO", () => {
  const direto = plano("### P0.1 — a\n- **depends_on:** [P0.2]\n### P0.2 — b\n- **depends_on:** [P0.1]\n");
  assert.ok(checkConsistency(direto, "f").some((f) => f.code === "PLAN-2"));

  const indireto = plano(
    "### P0.1 — a\n- **depends_on:** [P0.2]\n### P0.2 — b\n- **depends_on:** [P0.3]\n### P0.3 — c\n- **depends_on:** [P0.1]\n",
  );
  const ciclo = checkConsistency(indireto, "f").find((f) => f.code === "PLAN-2");
  assert.ok(ciclo, "ciclo A→B→C→A tem de ser detectado");
  assert.match(ciclo.message, /→/);
});

test("PLAN-2 relata o ciclo uma vez, não uma por task", () => {
  const parsed = plano("### P0.1 — a\n- **depends_on:** [P0.2]\n### P0.2 — b\n- **depends_on:** [P0.1]\n");
  assert.equal(checkConsistency(parsed, "f").filter((f) => f.code === "PLAN-2").length, 1);
});

test("should report PLAN-3 as a warning, with or without the marker, and accept exactly 3 files", () => {
  for (const withMarker of [true, false]) {
    const fourFiles = checkConsistency(plano("### P0.1 — a\n- **files:** [a, b, c, d]\n", withMarker), "f");
    assert.deepEqual(codigos(fourFiles), ["PLAN-3"], `with marker: ${withMarker}`);
    assert.equal(fourFiles[0].severity, "warning", `with marker: ${withMarker}`);

    const threeFiles = plano("### P0.1 — a\n- **files:** [a, b, c]\n", withMarker);
    assert.deepEqual(checkConsistency(threeFiles, "f"), [], `with marker: ${withMarker}`);
  }
});

test("as regras de consistência rodam TAMBÉM sem marcador, mas como AVISO — nunca reprovam", () => {
  const legado = plano("### P0.1 — a\n- **depends_on:** [P9.9]\n", false);
  assert.equal(legado.format.declared, false);
  const findings = checkConsistency(legado, "f");
  assert.deepEqual(codigos(findings), ["PLAN-1"], "a regra RODA: o autor vê a dependência quebrada");
  assert.equal(findings[0].severity, "warning", "mas não reprova: RN-2 — legado degrada com aviso");
});

test("a MESMA regra reprova quando o formato é declarado", () => {
  const declarado = plano("### P0.1 — a\n- **depends_on:** [P9.9]\n- **artifact:** x\n- **done_when:** y\n");
  assert.equal(checkConsistency(declarado, "f")[0].severity, "error");
});

test("todo achado emitido tem remediação e exemplo — garantido pelo construtor", () => {
  const parsed = plano("### P0.1 — a\n- **depends_on:** [P9.9]\n- **files:** [a, b, c, d]\n");
  const findings = checkConsistency(parsed, "f");
  assert.ok(findings.length >= 2);
  for (const finding of findings) {
    assert.ok(finding.remediation.length > 0, `${finding.code} sem remediação`);
    assert.ok(finding.example.length > 0, `${finding.code} sem exemplo`);
  }
});

test("PLAN-0 avisa sobre o formato não declarado e NÃO reprova", () => {
  const legado = plano("### P0.1 — a\n", false);
  const findings = checkPresence(legado, "f");
  assert.deepEqual(codigos(findings), ["PLAN-0"]);
  assert.equal(findings[0].severity, "warning");
  assert.match(renderText(getMessages("pt-BR"), findingTexts(findings[0]).remediation), /nenhum plano existente é reprovado/);
});

test("PLAN-4 NÃO roda sem marcador, mesmo com task sem done_when", () => {
  const legado = plano("### P0.1 — a\n### P0.2 — b\n### P0.3 — c\n", false);
  assert.deepEqual(codigos(checkPresence(legado, "f")), ["PLAN-0"], "só o aviso, nenhum PLAN-4");
});

test("PLAN-4 roda com marcador e nomeia o que falta", () => {
  const semNada = plano("### P0.1 — a\n");
  const [finding] = checkPresence(semNada, "f");
  assert.equal(finding.code, "PLAN-4");
  assert.match(renderText(getMessages("pt-BR"), findingTexts(finding).message), /sem done_when e sem artifact/);
  assert.match(renderText(getMessages("pt-BR"), findingTexts(finding).remediation), /QUANTIDADE exatos \(L4\.3\)/);

  const soArtifact = plano("### P0.1 — a\n- **artifact:** 1 módulo\n");
  assert.match(renderText(getMessages("pt-BR"), findingTexts(checkPresence(soArtifact, "f")[0]).message), /sem done_when$/);
});

test("PLAN-4 não acusa task completa", () => {
  const completa = plano("### P0.1 — a\n- **artifact:** 1 módulo\n- **done_when:** verde\n");
  assert.deepEqual(checkPresence(completa, "f"), []);
});

test("PLAN-5 avisa quando bloqueante depende de complementar", () => {
  const parsed = plano("### P0.1 — a\n- **artifact:** x\n- **done_when:** y\n- **depends_on:** [P2.1]\n### P2.1 — b\n- **artifact:** x\n- **done_when:** y\n");
  const aviso = checkPresence(parsed, "f").find((f) => f.code === "PLAN-5");
  assert.ok(aviso);
  assert.equal(aviso.severity, "warning");
  assert.match(renderText(getMessages("pt-BR"), findingTexts(aviso).message), /P0 depende de `P2\.1`, que é P2/);
});

test("PLAN-5 não avisa na ordem natural", () => {
  const parsed = plano("### P0.1 — a\n- **artifact:** x\n- **done_when:** y\n### P1.1 — b\n- **artifact:** x\n- **done_when:** y\n- **depends_on:** [P0.1]\n");
  assert.ok(!checkPresence(parsed, "f").some((f) => f.code === "PLAN-5"));
});

// --- P1.4: a prova da RN-2, sobre fixtures VERSIONADAS ---
const RAIZ = fileURLToPath(new URL("../..", import.meta.url));
const FIXTURES = path.join(RAIZ, "test", "fixtures", "plans");

// Varre o diretório inteiro de propósito: fixture real nova entra na garantia sem ninguém
// lembrar de listá-la. `invalidos/` fica de fora porque o defeito lá é DELIBERADO — é o
// material dos testes que precisam de um plano quebrado.
test("nenhuma das formas reais de plano produz erro", () => {
  for (const nome of readdirSync(FIXTURES, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name)) {
    const findings = check(parse(readFileSync(path.join(FIXTURES, nome), "utf8")), nome);
    assert.deepEqual(
      findings.filter((f) => f.severity === "error").map((f) => f.code), [],
      `${nome}: a feature não pode reprovar plano escrito antes dela existir (RN-2)`,
    );
  }
});

test("os planos sem marcador recebem o aviso PLAN-0, nunca erro", () => {
  for (const nome of ["legado-puro.md", "misto.md"]) {
    const findings = check(parse(readFileSync(path.join(FIXTURES, nome), "utf8")), nome);
    assert.ok(findings.some((f) => f.code === "PLAN-0" && f.severity === "warning"), nome);
    assert.equal(findings.filter((f) => f.severity === "error").length, 0, nome);
  }
});

test("os planos vivos, quando existem, também produzem zero erros", () => {
  const erros = [];
  for (const pasta of pastasDasFatias()) {
    const arquivo = path.join(pasta, "04-plan.md");
    if (!existsSync(arquivo)) continue;
    erros.push(...check(parse(readFileSync(arquivo, "utf8")), path.basename(pasta)).filter((f) => f.severity === "error"));
  }
  assert.deepEqual(erros.map((f) => `${f.file}:${f.code}`), []);
});

test("o template do método passa no próprio validador — exemplo que falharia é mau exemplo", () => {
  const template = path.join(RAIZ, "skills", "spec-create", "templates", "04-plan.md");
  const parsed = parse(readFileSync(template, "utf8"));
  assert.equal(parsed.format.declared, true, "o template declara o formato que ele ensina");
  assert.deepEqual(check(parsed, "template").filter((f) => f.severity === "error").map((f) => f.code), []);
  // O template mostra `status` nos dois valores. Se um deles saísse do vocabulário, o exemplo
  // ensinaria o erro — e a PLAN-6 acusaria o próprio template.
  assert.deepEqual(codigos(check(parsed, "template")), [], "nem aviso: o exemplo é conforme");
  assert.deepEqual(parsed.tasks.map((task) => task.status), ["todo", "todo"],
    "template que já viesse com uma task `done` faria o `next` PULAR trabalho que ninguém fez");
});

// PLAN-6 (ADR-0014). Os dois lados da decisão: valor válido não avisa, valor fora do vocabulário
// avisa. Sem o lado positivo, a regra provaria só que sabe falhar.
test("PLAN-6 avisa sobre status fora do vocabulário, e só sobre ele", () => {
  const plano = (status) => parse([
    "<!-- mgr-plan-format: 1 -->",
    "### P0.1 — a", "- **artifact:** 1 x", "- **done_when:** y", `- **status:** ${status}`,
  ].join("\n"));

  for (const valido of ["todo", "done"]) {
    assert.deepEqual(codigos(check(plano(valido), "04-plan.md")), [], `\`${valido}\` é do vocabulário`);
  }

  const [aviso] = check(plano("concluído"), "04-plan.md");
  assert.equal(aviso.code, "PLAN-6");
  assert.equal(aviso.severity, "warning", "campo novo nunca reprova plano escrito antes dele");
  assert.equal(aviso.task, "P0.1");
  assert.match(renderText(getMessages("pt-BR"), findingTexts(aviso).message), /status `concluído` não é `todo` nem `done`/);
});

test("PLAN-6 vale também no plano legado, e continua aviso", () => {
  const legado = parse("### P0.1 — a\n- **status:** wip\n");
  assert.ok(codigos(check(legado, "04-plan.md")).includes("PLAN-6"));
  assert.deepEqual(
    check(legado, "04-plan.md").filter((f) => f.severity === "error").map((f) => f.code), [],
    "nada de erro num plano sem marcador",
  );
});

// PLAN-13 (DT-5). Both sides: a value outside the vocabulary is reported, a value inside it is not.
// The severity follows the marker, like the whole consistency family.
const planWithDetermined = (value, withMarker = true) =>
  plano(`### P0.1 — a\n- **artifact:** 1 x\n- **done_when:** y\n- **determined:** ${value}\n`, withMarker);

test("should report PLAN-13 as an error when the plan declares the marker and determined is outside the vocabulary", () => {
  const [finding] = check(planWithDetermined("dificil"), "04-plan.md").filter((f) => f.code === "PLAN-13");
  assert.equal(finding.severity, "error");
  assert.equal(finding.task, "P0.1");
  assert.match(renderText(getMessages("pt-BR"), findingTexts(finding).message), /o campo `determined` com `dificil` está fora do vocabulário fechado, que aceita só `forma` e `decisao`/);
});

test("should report PLAN-13 as a warning when the plan has no marker and determined is outside the vocabulary", () => {
  const [finding] = check(planWithDetermined("dificil", false), "04-plan.md").filter((f) => f.code === "PLAN-13");
  assert.equal(finding.severity, "warning");
});

test("should report nothing for determined when it holds a value of the vocabulary", () => {
  for (const valid of ["forma", "decisao"]) {
    assert.deepEqual(codigos(check(planWithDetermined(valid), "04-plan.md")), [], `\`${valid}\` is in the vocabulary`);
  }
});

test("should report nothing for determined when the field is absent", () => {
  const withoutField = plano("### P0.1 — a\n- **artifact:** 1 x\n- **done_when:** y\n");
  assert.deepEqual(codigos(check(withoutField, "04-plan.md")), []);
});

test("should keep the other findings of a plan unchanged when determined is absent", () => {
  const withDependency = plano("### P0.1 — a\n- **depends_on:** [P9.9]\n- **artifact:** 1 x\n- **done_when:** y\n");
  assert.deepEqual(codigos(check(withDependency, "04-plan.md")), ["PLAN-1"]);
});

const planWithRisk = (value, withMarker = true) =>
  plano(`### P0.1 — a\n- **artifact:** 1 x\n- **done_when:** y\n- **risk:** ${value}\n`, withMarker);

test("should report PLAN-14 as an error when the plan declares the marker and risk is outside the vocabulary", () => {
  const [finding] = check(planWithRisk("dificil"), "04-plan.md").filter((f) => f.code === "PLAN-14");
  assert.equal(finding.line, 2);
  assert.equal(finding.severity, "error");
  assert.equal(finding.task, "P0.1");
  assert.match(renderText(getMessages("pt-BR"), findingTexts(finding).message), /o campo `risk` com `dificil` está fora do vocabulário fechado, que aceita só `data`, `security`, `contract`/);
});

test("should report PLAN-14 as a warning when the plan has no marker and risk is outside the vocabulary", () => {
  const [finding] = check(planWithRisk("dificil", false), "04-plan.md").filter((f) => f.code === "PLAN-14");
  assert.equal(finding.severity, "warning");
});

test("should report nothing for risk when it holds a value of the vocabulary", () => {
  for (const valid of ["data", "security", "contract"]) {
    assert.deepEqual(codigos(check(planWithRisk(valid), "04-plan.md")), [], `\`${valid}\` is in the vocabulary`);
  }
});

test("should report nothing for risk when the field is absent", () => {
  const withoutField = plano("### P0.1 — a\n- **artifact:** 1 x\n- **done_when:** y\n");
  assert.deepEqual(codigos(check(withoutField, "04-plan.md")), []);
});

// A fixture inválida existe para ser defeituosa, e a varredura por diretório não a alcança.
// Sem esta asserção, nada afirma o defeito que ela promete no próprio cabeçalho.
test("a fixture de plano inválido produz exatamente o PLAN-1 que ela promete", () => {
  const caminho = path.join(FIXTURES, "invalidos", "nada-pronto.md");
  const findings = check(parse(readFileSync(caminho, "utf8")), "nada-pronto.md");
  assert.deepEqual(findings.filter((f) => f.severity === "error").map((f) => f.code), ["PLAN-1"]);
  assert.match(findings[0].message, /P9\.9/);
});
