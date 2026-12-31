import { test } from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  estimateTokens,
  main,
  measureArtifacts,
  parseCostRecord,
  parseCostTable,
  readSliceArtifacts,
  resolveSlugPath,
} from "../../scripts/measure-cost.mjs";
import { tempDir } from "../../scripts/lib/tmp.mjs";
import { caminhoDaFatia } from "../helpers/fonte-presente.js";
import { slugs } from "../../src/sdd/artifacts.js";
import { ROW_PROBLEM_CODES, TABLE_PROBLEM_CODES, parse as parseExecution } from "../../src/sdd/execution-parser.js";
import { getMessages } from "../../src/core/messages.js";

const fatiaPresente = (slug) => {
  const existe = existsSync(caminhoDaFatia(slug));
  if (!existe) {
    console.error(
      `[declarado] fatia ${slug} ausente (specs/ e gitignored): este caso NAO foi conferido nesta execucao`,
    );
  }
  return existe;
};

test("shouldMeasureTheThreeRealSlicesWithoutInstrumentFindings", () => {
  const slugs = ["corte-regra-obrigatoria", "sec-regras-citaveis", "metodo-mede-o-custo"]
    .filter(fatiaPresente);
  for (const slug of slugs) {
    const resultado = resolveSlugPath(slug);
    assert.deepEqual(resultado.problems, []);
    assert.ok(resultado.paths.length > 0);
  }
});

test("shouldParseAWellFormedCostRecord", () => {
  const texto = `
## Custo de comissão

| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |
|---|---|---|---|---|---|---|---|
| P0.1 | mgr-task | haiku | low | 1000 | 5 | forma | 40 |
| P0.2 | mgr-draft | claude | medium | 2000 | 3 | forma | 120 |
`;
  const { linhas, problemas } = parseCostTable(texto);
  assert.deepEqual(problemas, []);
  assert.equal(linhas.length, 2);
  const totalTokens = linhas.reduce((sum, l) => sum + l.tokens, 0);
  assert.equal(totalTokens, 3000);
});

test("shouldParseTheEightColumnTableWithBothDeterminationValues", () => {
  const texto = `
## Custo de comissão

| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |
|---|---|---|---|---|---|---|---|
| P0.1 | mgr-task | haiku | low | 1000 | 5 | forma | 40 |
| P0.2 | mgr-draft | claude | medium | 2000 | 3 | decisao | 280 |
`;
  const { linhas, problemas } = parseCostTable(texto);
  assert.deepEqual(problemas, []);
  assert.equal(linhas[0].determinado, "forma");
  assert.equal(linhas[1].determinado, "decisao");
  assert.equal(linhas[1].linhasEntregues, 280);
});

test("shouldReportASixColumnRecordInsteadOfAcceptingIt", () => {
  const texto = `
## Custo de comissão

| task | agente | modelo | esforço | tokens | chamadas |
|---|---|---|---|---|---|
| P0.1 | mgr-task | haiku | low | 1000 | 5 |
`;
  const { linhas, problemas } = parseCostTable(texto);
  assert.equal(problemas.length, 1);
  assert.equal(problemas[0], 'a linha de custo da task P0.1 na linha 6 não tem 8 colunas (tem 6)');
  assert.equal(linhas.length, 0);
});

test("shouldRejectADashAsDetermination", () => {
  const texto = `
## Custo de comissão

| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |
|---|---|---|---|---|---|---|---|
| P0.1 | mgr-task | haiku | low | 1000 | 5 | — | 40 |
`;
  const { linhas, problemas } = parseCostTable(texto);
  assert.equal(problemas.length, 1);
  assert.equal(problemas[0], 'a linha de custo da task P0.1 na linha 6 tem a coluna determinado diferente de forma e de decisao (é "—")');
  assert.equal(linhas.length, 0);
});

test("shouldAcceptADashAsLinesDeliveredWithoutCountingItAsZero", () => {
  const texto = `
## Custo de comissão

| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |
|---|---|---|---|---|---|---|---|
| P0.1 | mgr-task | haiku | low | 1000 | 5 | decisao | — |
`;
  const { linhas, problemas } = parseCostTable(texto);
  assert.deepEqual(problemas, []);
  assert.equal(linhas[0].linhasEntregues, "—");
  assert.notEqual(linhas[0].linhasEntregues, 0);
});

test("shouldReportLinesDeliveredThatIsNeitherIntegerNorDash", () => {
  const texto = `
## Custo de comissão

| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |
|---|---|---|---|---|---|---|---|
| P0.1 | mgr-task | haiku | low | 1000 | 5 | forma | muitas |
`;
  const { linhas, problemas } = parseCostTable(texto);
  assert.equal(problemas.length, 1);
  assert.equal(problemas[0], 'a linha de custo da task P0.1 na linha 6 tem linhas que não são inteiro nem — (é "muitas")');
  assert.equal(linhas.length, 0);
});

test("shouldApplyTheCompleteL33FormulaWithTheBuffer", () => {
  const resultado = estimateTokens(53483);
  assert.equal(resultado, 16044);
  assert.notEqual(resultado, 13370);
});

test("shouldReportASliceThatDoesNotExist", () => {
  const resultado = resolveSlugPath("fatia-que-nao-existe");
  assert.equal(resultado.problems.length, 1);
  assert.match(resultado.problems[0], /Diretorio da fatia nao existe/);
});

test("shouldReportAMissingCostSection", () => {
  const texto = "## Outro cabeçalho\n\nAlgum texto";
  const { problemas } = parseCostTable(texto);
  assert.equal(problemas.length, 1);
  assert.equal(problemas[0], getMessages("pt-BR").artifactExecCostSectionMissingMessage);
});

test("shouldReportACostSectionWithNoDataRow", () => {
  const texto = `
## Custo de comissão

| task | agente | modelo | esforço | tokens | chamadas |
|---|---|---|---|---|---|
`;
  const { problemas } = parseCostTable(texto);
  assert.equal(problemas.length, 1);
  assert.equal(problemas[0], getMessages("pt-BR").artifactExecCostTableEmptyMessage);
});

test("shouldReportANonIntegerTokenCount", () => {
  const texto = `
## Custo de comissão

| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |
|---|---|---|---|---|---|---|---|
| P0.1 | mgr-task | haiku | low | 30.717 | 5 | forma | 40 |
| P0.2 | mgr-draft | claude | medium | abc | 3 | forma | 40 |
| P0.3 | mgr-execute | gpt | high | 1000 | 2 | forma | 40 |
`;
  const { linhas, problemas } = parseCostTable(texto);
  assert.equal(problemas.length, 2);
  assert.equal(linhas.length, 1);
  assert.equal(linhas[0].task, "P0.3");
});

test("shouldReportARowWithTheWrongColumnCount", () => {
  const texto = `
## Custo de comissão

| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |
|---|---|---|---|---|---|---|---|
| P0.1 | mgr-task | haiku | low | 1000 |
`;
  const { problemas } = parseCostTable(texto);
  assert.equal(problemas.length, 1);
  assert.equal(problemas[0], 'a linha de custo da task P0.1 na linha 6 não tem 8 colunas (tem 5)');
});

test("shouldReportSevenColumnsWhenTheDeterminationCellIsEmpty", () => {
  const texto = `
## Custo de comissão

| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |
|---|---|---|---|---|---|---|---|
| P0.1 | mgr-task | haiku | low | 1000 | 5 |  | 40 |
`;
  const { linhas, problemas } = parseCostTable(texto);
  assert.equal(problemas.length, 1);
  assert.equal(problemas[0], 'a linha de custo da task P0.1 na linha 6 não tem 8 colunas (tem 7)');
  assert.equal(linhas.length, 0);
});

test("shouldReportNineColumnsNamingTheTaskAndTheLine", () => {
  const texto = `
## Custo de comissão

| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |
|---|---|---|---|---|---|---|---|
| P0.1 | mgr-task | haiku | low | 1000 | 5 | forma | 40 | sobrando |
`;
  const { linhas, problemas } = parseCostTable(texto);
  assert.equal(problemas.length, 1);
  assert.equal(problemas[0], 'a linha de custo da task P0.1 na linha 6 não tem 8 colunas (tem 9)');
  assert.equal(linhas.length, 0);
});

test("shouldRejectADeterminationOutsideTheVocabularyNamingTheLine", () => {
  const texto = `
## Custo de comissão

| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |
|---|---|---|---|---|---|---|---|
| P0.1 | mgr-task | haiku | low | 1000 | 5 | talvez | 40 |
`;
  const { linhas, problemas } = parseCostTable(texto);
  assert.equal(problemas.length, 1);
  assert.equal(problemas[0], 'a linha de custo da task P0.1 na linha 6 tem a coluna determinado diferente de forma e de decisao (é "talvez")');
  assert.equal(linhas.length, 0);
});

test("shouldAcceptTheHeadingWithOrWithoutTheAccent", () => {
  const textoComAcento = `
## Custo de comissão

| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |
|---|---|---|---|---|---|---|---|
| P0.1 | mgr-task | haiku | low | 1000 | 5 | forma | 40 |
`;
  const textoSemAcento = `
## Custo de comissao

| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |
|---|---|---|---|---|---|---|---|
| P0.1 | mgr-task | haiku | low | 1000 | 5 | forma | 40 |
`;
  const { problemas: problemas1 } = parseCostTable(textoComAcento);
  const { problemas: problemas2 } = parseCostTable(textoSemAcento);
  assert.deepEqual(problemas1, []);
  assert.deepEqual(problemas2, []);
});

test("shouldCountEveryMarkdownFileOfTheSliceIncludingTheOnesSpecStatusDoesNotDeclare", () => {
  const base = tempDir("mc-extras-");
  const sliceDir = path.join(base, "fatia-com-extra");

  mkdirSync(sliceDir, { recursive: true });

  try {
    for (let i = 1; i <= 7; i++) {
      writeFileSync(
        path.join(sliceDir, `${i.toString().padStart(2, "0")}-file.md`),
        "# Content\n",
        "utf8"
      );
    }

    const resultado = resolveSlugPath("fatia-com-extra", base);
    assert.equal(resultado.paths.length, 7);
    assert.deepEqual(resultado.problems, []);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("shouldCountCharactersAndNotBytesOnAccentedText", () => {
  const dir = tempDir("mc-acentos-");
  const fatia = path.join(dir, "fatia-acentuada");
  mkdirSync(fatia);
  const acentuado = "coração, ação, informação, decisão\n";
  writeFileSync(path.join(fatia, "01-brief.md"), acentuado);
  try {
    const caracteres = acentuado.length;
    const bytes = Buffer.byteLength(acentuado, "utf8");
    assert.notEqual(caracteres, bytes);
    const { paths } = resolveSlugPath("fatia-acentuada", dir);
    const { artefatos } = readSliceArtifacts(paths);
    assert.equal(artefatos[0].chars, caracteres);
    assert.notEqual(artefatos[0].chars, bytes);
    const { totalTokens } = measureArtifacts(artefatos);
    assert.equal(totalTokens, estimateTokens(caracteres));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const CANONICO = /^0[1-6]-[a-z-]+\.md$/;
const fatiaAtivaComExtraEmDisco = () => slugs(".").find((slug) => readdirSync(path.join("specs", slug))
  .some((nome) => nome.endsWith(".md") && !CANONICO.test(nome)));

test("shouldCountExtraArtifactsOnTheSpecStatusBranchToo", () => {
  const slug = fatiaAtivaComExtraEmDisco();
  if (!slug) {
    console.error("[declarado] nenhuma fatia ativa com artefato extra em specs/: este caso NAO foi conferido nesta execucao");
    return;
  }
  const comExtras = resolveSlugPath(slug, "specs", () => {});
  assert.equal(comExtras.method, "mgr spec status");
  assert.ok(comExtras.extras.length > 0);
  assert.equal(
    comExtras.paths.length,
    comExtras.canonicos.length + comExtras.extras.length,
  );
  for (const extra of comExtras.extras) {
    assert.ok(!comExtras.canonicos.includes(extra));
  }
});

test("shouldAcceptADashAsCostNotReturnedWithoutCountingItAsZero", () => {
  const texto = `
## Custo de comissão

| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |
|---|---|---|---|---|---|---|---|
| P1.1 | mgr-task | haiku | low | 1000 | 5 | forma | 40 |
| P1.3 | orquestrador | opus | — | — | — | decisao | 280 |
`;
  const { linhas, problemas } = parseCostTable(texto);
  assert.deepEqual(problemas, []);
  assert.equal(linhas.length, 2);
  assert.equal(linhas[1].tokens, "\u2014");
  assert.equal(linhas[1].chamadas, "\u2014");
  assert.notEqual(linhas[1].tokens, 0);
  assert.notEqual(linhas[1].tokens, null);
});

test("shouldDeclareTheThreeUnmeasuredParcelsInTheOutput", () => {
  if (!fatiaPresente("metodo-mede-o-custo")) return;
  const impressas = [];
  const code = main(["metodo-mede-o-custo"], (linha) => impressas.push(linha));
  const saida = impressas.join("\n");
  assert.equal(code, 0);
  assert.match(saida, /NAO medido/);
  assert.match(saida, /janela do orquestrador/);
  assert.match(saida, /retrabalho de comissao/);
  assert.match(saida, /idas e voltas com o autor/);
  assert.match(saida, /custo das COMISSOES, nunca/);
});

const montaFatia = (prefixo, plano, registro) => {
  const base = tempDir(prefixo);
  const fatia = path.join(base, "fatia-montada");
  mkdirSync(fatia, { recursive: true });
  writeFileSync(path.join(fatia, "01-brief.md"), "# Brief\n", "utf8");
  writeFileSync(path.join(fatia, "04-plan.md"), plano, "utf8");
  writeFileSync(path.join(fatia, "05-execution.md"), registro, "utf8");
  return base;
};

test("shouldDetectADoneTaskWithTwoHashHeadersSoTheGapCheckCanActuallyFail", () => {
  const plano = `<!-- mgr-plan-format: 1 -->
## P0.1 — primeira
- **status:** done

## P0.2 — segunda
- **status:** done
`;
  const registro = `## Custo de comissão

| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |
|---|---|---|---|---|---|---|---|
| P0.1 | mgr-task | haiku | low | 1000 | 5 | forma | 40 |
`;
  const base = montaFatia("mc-dt7-", plano, registro);
  try {
    const impressas = [];
    const code = main(["fatia-montada"], (linha) => impressas.push(linha), base);
    const saida = impressas.join("\n");
    assert.equal(code, 0);
    assert.match(saida, /Task P0\.2 com status done mas sem linha no registro de custo/);
    assert.doesNotMatch(saida, /Task P0\.1 com status done/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

const printedForPlan = (prefix, plan) => {
  const record = `## Custo de comissão

| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |
|---|---|---|---|---|---|---|---|
| P9.9 | mgr-task | haiku | low | 1000 | 5 | forma | 40 |
`;
  const base = montaFatia(prefix, plan, record);
  try {
    const printed = [];
    assert.equal(main(["fatia-montada"], (line) => printed.push(line), base), 0);
    return printed.join("\n");
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
};

test("shouldNotCountAStatusDoneLineInsideAFenceAsADoneTask", () => {
  const plan = `<!-- mgr-plan-format: 1 -->
## P0.1 — first
- **status:** todo

\`\`\`
- **status:** done

## P0.3 — a whole task inside the fence
- **status:** done
\`\`\`

## P0.2 — second
- **status:** done
`;
  const output = printedForPlan("mc-fence-", plan);
  assert.doesNotMatch(output, /Task P0\.1 com status done/);
  assert.doesNotMatch(output, /Task P0\.3/);
  assert.match(output, /Task P0\.2 com status done mas sem linha no registro de custo/);
});

test("shouldNotCountTheLinesOfTheProgressBlockAsADoneTask", () => {
  const plan = `<!-- mgr-plan-format: 1 -->
## P0.1 — first
- **status:** todo

<!-- >>> mgr-progress >>> -->
- [x] P0.1 — first
- **status:** done
<!-- <<< mgr-progress <<< -->

## P0.2 — second
- **status:** done
`;
  const output = printedForPlan("mc-progress-", plan);
  assert.doesNotMatch(output, /Task P0\.1 com status done/);
  assert.match(output, /Task P0\.2 com status done mas sem linha no registro de custo/);
});

const costRecord = (row) => `## Custo de comissão

| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |
|---|---|---|---|---|---|---|---|
${row}
`;

const RECORD_OF_PROBLEM = {
  "cost-section-missing": "## Outro cabeçalho\n",
  "cost-table-empty": costRecord(""),
  "column-count": costRecord("| P0.1 | mgr-task |"),
  "determined-invalid": costRecord("| P0.1 | mgr-task | haiku | low | 1000 | 5 | talvez | 40 |"),
  "tokens-invalid": costRecord("| P0.1 | mgr-task | haiku | low | abc | 5 | forma | 40 |"),
  "calls-invalid": costRecord("| P0.1 | mgr-task | haiku | low | 1000 | abc | forma | 40 |"),
  "lines-invalid": costRecord("| P0.1 | mgr-task | haiku | low | 1000 | 5 | forma | abc |"),
  "measured-invalid": `<!-- mgr-execution-format: 2 -->
## Custo de comissão

| task | agente | modelo | esforço | turnos | lidos do cache | gravados no cache | saída | determinado | linhas |
|---|---|---|---|---|---|---|---|---|---|
| P0.1 | mgr-task | haiku | low | 4 | — | 200 | 50 | forma | 40 |
`,
};

test("shouldRenderASentenceForEveryProblemCodeOfTheExecutionParser", () => {
  for (const code of [...TABLE_PROBLEM_CODES, ...ROW_PROBLEM_CODES]) {
    const record = RECORD_OF_PROBLEM[code];
    assert.deepEqual(parseExecution(record).problems.map((problem) => problem.code), [code], code);
    const { problemas } = parseCostTable(record);
    assert.equal(problemas.length, 1, code);
    assert.equal(typeof problemas[0], "string", code);
    assert.notEqual(problemas[0].trim(), "", code);
    assert.notEqual(problemas[0], code, code);
  }
});

test("shouldKeepExitZeroAndDeclareNotMeasuredWhenEveryRecordRowIsRefused", () => {
  const plano = `<!-- mgr-plan-format: 1 -->
## P0.1 — primeira
- **status:** done

## P0.2 — segunda
- **status:** done
`;
  const registro = `## Custo de comissão

| task | agente | modelo | esforço | tokens | chamadas |
|---|---|---|---|---|---|
| P0.1 | mgr-task | haiku | low | 30717 | 12 |
| P0.2 | mgr-task | haiku | low | 28140 | 5 |
`;
  const base = montaFatia("mc-recusado-", plano, registro);
  try {
    const impressas = [];
    const code = main(["fatia-montada"], (linha) => impressas.push(linha), base);
    const saida = impressas.join("\n");
    assert.equal(code, 0);
    assert.match(saida, /artefato \/ comissao: nao medido/);
    assert.doesNotMatch(saida, /artefato \/ comissao: 0,0%/);
    assert.match(saida, /Registro com 2 linha\(s\) recusada\(s\)/);
    assert.doesNotMatch(saida, /Task P0\.1 com status done mas sem linha/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("shouldDeclareNotMeasuredWhenEveryRowWasDoneInTheOrchestrator", () => {
  const plano = `<!-- mgr-plan-format: 1 -->
## P0.1 — primeira
- **status:** done
`;
  const registro = `## Custo de comissão

| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |
|---|---|---|---|---|---|---|---|
| P0.1 | orquestrador | opus | — | — | — | decisao | 40 |
`;
  const base = montaFatia("mc-orq-", plano, registro);
  try {
    const impressas = [];
    const code = main(["fatia-montada"], (linha) => impressas.push(linha), base);
    const saida = impressas.join("\n");
    assert.equal(code, 0);
    assert.match(saida, /artefato \/ comissao: nao medido/);
    assert.doesNotMatch(saida, /artefato \/ comissao: 0,0%/);
    assert.doesNotMatch(saida, /TOTAL {26}0 {8}0/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("shouldPrintDeterminationAndLinesDeliveredInTheCostTable", () => {
  const plano = `<!-- mgr-plan-format: 1 -->
## P0.1 — primeira
- **status:** done

## P1.1 — segunda
- **status:** done
`;
  const registro = `## Custo de comissão

| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |
|---|---|---|---|---|---|---|---|
| P0.1 | mgr-task | haiku | low | 1000 | 5 | forma | 40 |
| P1.1 | orquestrador | opus | — | — | — | decisao | — |
`;
  const base = montaFatia("mc-saida-", plano, registro);
  try {
    const impressas = [];
    const code = main(["fatia-montada"], (linha) => impressas.push(linha), base);
    const saida = impressas.join("\n");
    assert.equal(code, 0);
    assert.match(saida, /^ {2}task {6}agente {8}modelo {2}esforco {3}tokens chamadas {2}determinado {2}linhas$/m);
    const linhasSaida = saida.split("\n");
    const cabecalho = linhasSaida.find((l) => l.includes("determinado"));
    const dado = linhasSaida.find((l) => l.includes("forma"));
    assert.equal(cabecalho.length, dado.length);
    assert.match(saida, /forma {12}40/);
    assert.match(saida, /decisao {11}—/);
    assert.match(saida, /1 linha\(s\) sem tamanho entregue, fora do total de linhas/);
    assert.match(saida, /TOTAL.* {18}40/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("shouldKeepExitZeroWhenTheNumbersAreHighAndFindingsExist", () => {
  const plano = `<!-- mgr-plan-format: 1 -->
## P0.1 — primeira
- **status:** done
`;
  const registro = `## Custo de comissão

| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |
|---|---|---|---|---|---|---|---|
| P0.1 | mgr-task | haiku | low | 346950 | 120 | forma | 40 |
| P9.9 | mgr-task | haiku | low | 214228 | 66 | decisao | abc |
`;
  const base = montaFatia("mc-altos-", plano, registro);
  try {
    const impressas = [];
    const code = main(["fatia-montada"], (linha) => impressas.push(linha), base);
    const saida = impressas.join("\n");
    assert.equal(code, 0);
    assert.match(saida, /346950/);
    assert.match(saida, /ACHADO/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
  assert.equal(main([], () => {}), 1);
  assert.equal(main(["fatia-que-nao-existe-em-lugar-nenhum"], () => {}), 1);
});

test("shouldLogBeforeAndAfterTheSubprocess", () => {
  if (!fatiaPresente("metodo-mede-o-custo")) return;
  const registradas = [];
  resolveSlugPath("metodo-mede-o-custo", "specs", (linha) => registradas.push(linha));
  assert.equal(registradas.length, 2);
  assert.match(registradas[0], /resolvendo caminhos de metodo-mede-o-custo via mgr spec status/);
  assert.match(registradas[1], /mgr spec status devolveu status \d+/);
});

const PLAN_P01 = "<!-- mgr-plan-format: 1 -->\n## P0.1 — primeira\n- **status:** done\n";
const pad = (width) => " ".repeat(width);

const FORMAT_TWO_HEADER = `<!-- mgr-execution-format: 2 -->
## Custo de comissão

| task | agente | modelo | esforço | turnos | lidos do cache | gravados no cache | saída | determinado | linhas |
|---|---|---|---|---|---|---|---|---|---|
`;

const printedOutput = (prefix, record) => {
  const base = montaFatia(prefix, PLAN_P01, record);
  try {
    const printed = [];
    const code = main(["fatia-montada"], (line) => printed.push(line), base);
    const names = ["01-brief.md", "04-plan.md", "05-execution.md"];
    const { artefatos } = readSliceArtifacts(names.map((name) => path.join(base, "fatia-montada", name)));
    return { code, printed, artifacts: measureArtifacts(artefatos) };
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
};

const expectedArtifacts = (artifacts) => {
  const rows = artifacts.artefatos.map(
    (artifact) => `  ${artifact.nome.padEnd(26)}${String(artifact.linhas).padStart(6)}${String(artifact.tokens).padStart(13)}\n`,
  );
  const total = `  ${"TOTAL".padEnd(26)}${String(artifacts.totalLinhas).padStart(6)}${String(artifacts.totalTokens).padStart(13)}\n\n`;
  return `  artefato                  linhas   tokens (estimado)\n${rows.join("")}${total}`;
};

for (const [label, marker] of [["without a marker", ""], ["with the format 1 marker", "<!-- mgr-execution-format: 1 -->\n"]]) {
  test(`should keep the output of a log ${label} byte for byte`, () => {
    const { printed, artifacts } = printedOutput("mc-f1-", `${marker}## Custo de comissão

| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |
|---|---|---|---|---|---|---|---|
| P0.1 | mgr-task | haiku | low | 1000 | 5 | forma | 40 |
| P0.2 | orquestrador | opus | — | — | — | decisao | — |
`);
    const ratio = ((artifacts.totalTokens / 1000) * 100).toFixed(1).replace(".", ",");
    assert.equal(printed[0], `measure:cost — fatia-montada  (caminhos via layout literal)\n\n${expectedArtifacts(artifacts)}`
      + "  custo de comissao (do registro em 05-execution.md)\n"
      + "  task      agente        modelo  esforco   tokens chamadas  determinado  linhas\n"
      + `  P0.1${pad(6)}mgr-task${pad(6)}haiku${pad(3)}low${pad(9)}1000${pad(8)}5  forma${pad(12)}40\n`
      + `  P0.2${pad(6)}orquestrador  opus${pad(4)}—${pad(14)}—${pad(8)}—  decisao${pad(11)}—\n`
      + `  TOTAL${pad(39)}1000${pad(8)}5${pad(19)}40\n`
      + "  1 linha(s) com custo NAO DEVOLVIDO, fora do total (task feita no orquestrador)\n"
      + "  1 linha(s) sem tamanho entregue, fora do total de linhas\n\n"
      + `  artefato / comissao: ${ratio}%\n\n`
      + "  NAO medido: a janela do orquestrador, o retrabalho de comissao que voltou\n"
      + "  errada, e as idas e voltas com o autor. Isto e o custo das COMISSOES, nunca\n"
      + "  o custo da sessao.\n\n"
      + "  tokens sao ESTIMADOS pela L3.3 (0,25/caractere + 20%); contagem real exigiria\n"
      + "  chamada de API, que este metodo nao faz.\n");
  });
}

const FORMAT_TWO_RECORD = `${FORMAT_TWO_HEADER}| P0.1 | mgr-task | haiku | low | 4 | 1000 | 200 | 50 | forma | 40 |
| P0.2 | mgr-task | haiku | low | 6 | 3000 | 300 | 70 | decisao | 10 |
| P0.3 | mgr-task | haiku | low | 30717 | 12 | forma | 5 |
`;

test("shouldPrintFormatTwoCategoriesTotalledApartAndLegacyRowsSeparately", () => {
  const { code, printed } = printedOutput("mc-f2-", FORMAT_TWO_RECORD);
  const [output] = printed;
  const legacyStart = output.indexOf("contexto final (legado)");
  assert.equal(code, 0);
  assert.match(output, /formato 2/);
  assert.match(output, new RegExp(`TOTAL${pad(41)}10${pad(8)}4000${pad(9)}500${pad(7)}120${pad(19)}50\n`));
  assert.match(output, /contexto final \(legado\): 1 linha\(s\), fora dos totais/);
  assert.match(output.slice(legacyStart), /P0\.3 .* 30717 {7}12 /);
  assert.doesNotMatch(output.slice(0, legacyStart), /P0\.3/);
  assert.doesNotMatch(output, /NAO DEVOLVIDA|sem tamanho entregue/);
});

test("should print a format 3 log as a format 2 log, naming its own format", () => {
  const formatTwo = printedOutput("mc-f3-", FORMAT_TWO_RECORD).printed[0];
  const formatThree = printedOutput("mc-f3-", FORMAT_TWO_RECORD.replace("format: 2", "format: 3")).printed[0];
  assert.match(formatThree, /05-execution\.md, formato 3\)/);
  assert.equal(formatThree.replace("formato 3", "formato 2"), formatTwo);
});

test("shouldNotComputeTheArtifactRatioInFormatTwoAndSayWhy", () => {
  const { printed } = printedOutput("mc-f2-razao-", FORMAT_TWO_RECORD);
  assert.match(printed[0], /artefato \/ comissao: nao calculada \(somaria categorias de peso diferente/);
  assert.doesNotMatch(printed[0], /artefato \/ comissao: \d/);
});

test("shouldTotalOnlyTheMeasuredRowsWhenTheFormatTwoLogMixesThemWithUnmeasuredOnes", () => {
  const { printed } = printedOutput("mc-f2-mista-", `${FORMAT_TWO_HEADER}| P0.1 | mgr-task | haiku | low | 4 | 1000 | 200 | 50 | forma | 40 |
| P0.2 | orquestrador | opus | — | — | — | — | — | decisao | 11 |
| P0.3 | mgr-task | haiku | low | 6 | 3000 | 300 | 70 | forma | — |
`);
  assert.match(printed[0], new RegExp(`TOTAL${pad(41)}10${pad(8)}4000${pad(9)}500${pad(7)}120${pad(19)}51\n`));
  assert.match(printed[0], /1 linha\(s\) com medida NAO DEVOLVIDA, fora dos totais/);
  assert.match(printed[0], /1 linha\(s\) sem tamanho entregue, fora do total de linhas/);
});

test("shouldDeclareFormatTwoRowsWithoutMeasureAndKeepThemOutOfTheTotals", () => {
  const { printed } = printedOutput("mc-f2-semmedida-", `${FORMAT_TWO_HEADER}| P0.1 | mgr-task | haiku | low | — | — | — | — | forma | 40 |
`);
  assert.match(printed[0], new RegExp(`TOTAL${pad(67)}nao medido${pad(19)}40\n`));
  assert.match(printed[0], /1 linha\(s\) com medida NAO DEVOLVIDA, fora dos totais/);
  assert.match(printed[0], /contexto final \(legado\): 0 linha\(s\)/);
});

test("shouldGiveASentenceToTheMeasuredInvalidCodeAndTheFormatTwoColumnCount", () => {
  const record = `<!-- mgr-execution-format: 2 -->
## Custo de comissão

| task | agente | modelo | esforço | turnos | lidos do cache | gravados no cache | saída | determinado | linhas |
|---|---|---|---|---|---|---|---|---|---|
| P0.1 | mgr-task | haiku | low | 4 | — | 200 | 50 | forma | 40 |
| P0.2 | mgr-task | haiku | low | 4 | forma | 40 |
`;
  const { problemas } = parseCostRecord(record);
  assert.equal(problemas.length, 2);
  const ptBR = getMessages("pt-BR");
  assert.equal(problemas[0], ptBR.artifactExec3Message("P0.1", "measured-invalid", 6));
  assert.equal(problemas[1], ptBR.artifactExec3Message("P0.2", "column-count", 7, { count: 7, expected: 10 }));
});
