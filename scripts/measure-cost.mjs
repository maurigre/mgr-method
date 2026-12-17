// Medidor de custo de comissões — núcleo puro (task P0.1) e IO com resolução
// de caminho (task P1.1).
// Ferramenta de desenvolvimento do repo — fora do tarball npm.
//
// Uso:
//   estimateTokens(chars)     — L3.3 completa: chars * 0.25 * 1.2
//   parseCostTable(texto)     — parse da tabela sob ## Custo de comissão
//   parseCostRecord(texto)    — same parse, plus the log format
//   measureArtifacts(lista)   — agrega e calcula totais
//   resolveSlugPath(slug)     — DT-9: tenta mgr spec status, cai em layout literal
//   measureSlice(slug)        — lê artefatos e registro, imprime saída
//   main(argv)                — entry point, resolve exit code por DT-2

import { MEASURED_FORMAT, NOT_RETURNED as NAO_DEVOLVIDO, parse as parseExecution } from "../src/sdd/execution-parser.js";
import { TASK_HEADER } from "../src/sdd/plan-parser.js";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { locate } from "../src/sdd/artifacts.js";

// O 1.2 existe porque essa fatia inteira foi medida com chars / 4 — metade da
// formula — e todos os numeros sairam 20% baixos. A formula completa ja estava
// na L3.3, e o 1.2 e a outra metade da lei, nao margem de seguranca. Remover o
// 1.2 volta a meia formula e vai quebrar o teste P3.
export function estimateTokens(chars) {
  return Math.trunc(chars * 0.25 * 1.2);
}

// Parses the cost table under `## Custo de comissão` (accent optional). A format 1 log has 8 columns:
// task | agente | modelo | esforço | tokens | chamadas | determinado | linhas
// A format 2 log has 10 (turnos, lidos, gravados and saida in place of tokens and chamadas), and still
// accepts the 8 column row as legacy.
//
// Every problem is reported with its line: missing section, wrong column count, a measure that is not an
// integer, `determinado` outside forma/decisao, `linhas` neither integer nor em dash, and a table with no
// data row.
//
// NUNCA ignora linha malformada em silencio — isso e o defeito que a L2.6
// proibe. Instrumento que pula erro sem relatar promete verificacao que
// nao entrega.
//
// "30.717" com ponto NAO e inteiro valido — separador de milhar e ambiguo
// entre locales, e o parser nao deve adivinhar qual locale o usuario esperava.
// The parse itself lives in `src/sdd/execution-parser.js` (single source, Q-7 of task-progress-log):
// this function keeps its export and its output shape, and turns each problem code into the sentence
// the script has always printed.
const PROBLEM_SENTENCES = {
  "cost-section-missing": () => "Secao '## Custo de comissao' nao encontrada",
  "column-count": ({ line, count, expected }) => (expected
    ? `Linha ${line}: esperadas ${expected} colunas (ou 8, legado), obteve ${count}`
    : `Linha ${line}: esperadas 8 colunas, obteve ${count}`),
  "measured-invalid": ({ line }) => `Linha ${line}: turnos, lidos, gravados e saida devem ser todos inteiros ou todos "—"`,
  "determined-invalid": ({ line, value }) => `Linha ${line}: 'determinado' nao e "forma" nem "decisao": "${value}"`,
  "tokens-invalid": ({ line, value }) => `Linha ${line}: 'tokens' nao e inteiro valido: "${value}"`,
  "calls-invalid": ({ line, value }) => `Linha ${line}: 'chamadas' nao e inteiro valido: "${value}"`,
  "lines-invalid": ({ line, value }) => `Linha ${line}: 'linhas' nao e inteiro nem travessao: "${value}"`,
  "cost-table-empty": () => "Tabela sob '## Custo de comissao' nao tem nenhuma linha de dado",
};

const toLine = (row) => ({
  task: row.task,
  agente: row.agent,
  modelo: row.model,
  esforco: row.effort,
  tokens: row.tokens,
  chamadas: row.calls,
  determinado: row.determined,
  linhasEntregues: row.delivered,
  ...("turns" in row
    ? { turns: row.turns, cacheRead: row.cacheRead, cacheCreate: row.cacheCreate, output: row.output }
    : {}),
  ...(row.legacy ? { legacy: true } : {}),
});

// Same parse as `parseCostTable`, plus the log format: the output of a format 2 log differs from format 1.
export function parseCostRecord(texto) {
  const { costRows, problems, version } = parseExecution(texto);
  return {
    version,
    linhas: costRows.map(toLine),
    problemas: problems.map((problem) => PROBLEM_SENTENCES[problem.code](problem)),
  };
}

export function parseCostTable(texto) {
  const { linhas, problemas } = parseCostRecord(texto);
  return { linhas, problemas };
}

// Recebe lista de artefatos com nome e tamanho em caracteres, devolve
// medições agregadas. Cada artefato ganha o calculo de tokens pela L3.3.
// Lista vazia devolve totais em 0 — nao e problema, porque quem decide se
// a ausencia importa e a P1.1 (IO e decisoes sobre o resultado).
export function measureArtifacts(lista) {
  const artefatos = lista.map((item) => ({
    nome: item.nome,
    linhas: item.linhas,
    tokens: estimateTokens(item.chars),
  }));

  const totalLinhas = artefatos.reduce((sum, a) => sum + a.linhas, 0);
  const totalTokens = artefatos.reduce((sum, a) => sum + a.tokens, 0);

  return { artefatos, totalLinhas, totalTokens };
}

// DT-9: resolve caminho da fatia via mgr spec status --json, cai em layout literal.
// Devolve { paths, method, problem } onde paths e lista de caminhos dos artefatos
// declarados. Se method == "literal layout" e nao tem arquivo no disco, problem sera
// nomeado. Se spec status falhar, cai automaticamente para layout literal.
// `specsDir` e injetado (Humble Object, o mesmo padrao do `fetchImpl` em src/plugins/registry.js e
// do `exists = existsSync` em src/install/installer.js). Sem ele, testar a contagem de artefato
// extra exigia ESCREVER dentro de `specs/` — a pasta real de especificacoes do projeto —
// durante o `npm test`. Medido na P1.2: o teste criava `specs/test-measure-cost-<ts>/`
// porque nao havia outra via, e lixo ficaria lá se a limpeza nao chegasse ao `finally`.
export function resolveSlugPath(slug, specsDir = "specs", registra = console.error) {
  // Tenta mgr spec status <slug> --json primeiro.
  // O CLI so resolve fatia sob `specs/`. Com `specsDir` injetado o chamador mede outra
  // arvore, logo o CLI nao se aplica e o ramo literal e o certo — nao um fallback por
  // falha. A saida declara qual dos dois foi usado.
  // LOG-2: par de logs em volta do subprocesso, no formato do check-clean.mjs:34-37.
  const usaCli = specsDir === "specs";
  if (usaCli) registra(`  resolvendo caminhos de ${slug} via mgr spec status`);
  const resultado = !usaCli ? { status: 1 } : spawnSync(process.execPath, ["bin/mgr.js", "spec", "status", slug, "--json"], {
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  });

  if (usaCli) registra(`  mgr spec status devolveu status ${resultado.status}`);

  if (resultado.status === 0 && resultado.stdout) {
    try {
      const payload = JSON.parse(resultado.stdout);
      if (payload.artifacts && Array.isArray(payload.artifacts)) {
        const canonicos = payload.artifacts
          .filter((art) => art.status === "present")
          .map((art) => art.path);
        // O `spec status` devolve SO os 6 artefatos canonicos. Um .md extra na pasta da
        // fatia (registro de leitura de fonte, medicao de apoio) ficava de fora EM
        // SILENCIO, e o total era apresentado como o da fatia — omissao silenciosa, que
        // e o que a L2.6 e a DT-7 proibem. Medido na propria fatia que criou este
        // instrumento: 6 arquivos em disco, 5 contados.
        const extras = extraArtifacts(payload.specRoot || join(specsDir, slug), canonicos);
        return { paths: [...canonicos, ...extras], canonicos, extras, method: "mgr spec status", problems: [] };
      }
    } catch {
      // JSON invalido: cai no fallback literal, que e a resposta. O erro em si nao
      // informa nada que a saida nao diga ao declarar qual caminho foi usado.
    }
  }

  // Fallback: layout literal specs/<slug>/*.md. Uma fatia arquivada nao esta mais ali e o `spec status`
  // a recusa por desenho (ADR-0036, K06a): sob `specs/`, ela e procurada no archive pela mesma
  // descoberta do runtime, sem segundo reconhecimento de nome. Mais de uma arquivada com o mesmo slug
  // nao e escolhida em silencio: cai no problema de diretorio ausente, nomeado.
  const onde = specsDir === "specs" ? locate(".", slug) : { state: "absent" };
  const sliceDir = onde.state === "archived" && onde.paths.length === 1 ? onde.paths[0] : join(specsDir, slug);
  if (!existsSync(sliceDir)) {
    return { paths: [], canonicos: [], extras: [], method: "literal layout", problems: [`Diretorio da fatia nao existe: ${sliceDir}`] };
  }

  const arquivos = readdirSync(sliceDir)
    .filter((nome) => nome.endsWith(".md"))
    .map((nome) => join(sliceDir, nome))
    .sort();

  if (arquivos.length === 0) {
    return { paths: [], canonicos: [], extras: [], method: "literal layout", problems: [`Nenhum artefato .md encontrado em ${sliceDir}`] };
  }

  // No fallback nao existe "canonico" declarado: tudo que esta na pasta e artefato.
  return { paths: arquivos, canonicos: arquivos, extras: [], method: "literal layout", problems: [] };
}

// Os .md da pasta da fatia que o `spec status` nao declarou. Nada e descartado: o que
// nao e canonico aparece marcado como extra, com a origem declarada na saida.
function extraArtifacts(sliceDir, canonicos) {
  if (!existsSync(sliceDir)) return [];
  const jaContados = new Set(canonicos.map((caminho) => caminho.split("/").pop()));
  return readdirSync(sliceDir)
    .filter((nome) => nome.endsWith(".md") && !jaContados.has(nome))
    .map((nome) => join(sliceDir, nome))
    .sort();
}

// Le os artefatos .md de uma lista de caminhos, retorna artefatos com chars/linhas
// e lista de problemas (artefatos declarados que nao existem).
export function readSliceArtifacts(declaredPaths) {
  const artefatos = [];
  const findings = [];

  for (const caminho of declaredPaths) {
    if (!existsSync(caminho)) {
      findings.push(`Artefato declarado nao existe: ${caminho}`);
      continue;
    }

    const conteudo = readFileSync(caminho, "utf8");
    const linhas = conteudo.split("\n").length - 1;
    // `conteudo.length` conta CARACTERE, nao byte — e "1 character" e o que a L3.3 diz.
    // Quem escreveu esta fatia mediu primeiro com `chars / 4` (20% baixo) e depois com
    // tamanho em BYTES (3% alto em texto acentuado, porque `ã` ocupa 2 bytes e e 1
    // caractere). As duas medicoes estavam erradas; esta nao.
    const chars = conteudo.length;
    const nome = caminho.split("/").pop();

    artefatos.push({ nome, linhas, chars });
  }

  return { artefatos, findings };
}

// Le o arquivo 05-execution.md da fatia e extrai a tabela de custo.
// Returns what `parseCostRecord` returns; a missing log has no `version`, and goes out in format 1.
function readExecutionRecord(sliceDir) {
  const executionPath = join(sliceDir, "05-execution.md");

  if (!existsSync(executionPath)) {
    return { linhas: [], problemas: ["05-execution.md nao encontrado"] };
  }

  const conteudo = readFileSync(executionPath, "utf8");
  return parseCostRecord(conteudo);
}

// Le o arquivo 04-plan.md e extrai tasks que estao com status: done.
// Devolve lista de IDs de task (ex: ["P0.1", "P0.2"]).
//
// The task header form comes from `src/sdd/plan-parser.js` (`TASK_HEADER`), the single source: the
// copy that lived here was removed by task-progress-log (E-A3).

function readDoneTasks(sliceDir) {
  const planPath = join(sliceDir, "04-plan.md");

  if (!existsSync(planPath)) {
    return [];
  }

  const linhas = readFileSync(planPath, "utf8").split("\n");

  // Os inicios primeiro, para que o fim de cada secao seja o inicio da seguinte. A versao
  // anterior usava `linhas.indexOf(linha)`, que devolve a PRIMEIRA ocorrencia do texto da
  // linha — dois cabecalhos iguais apontariam para a mesma secao.
  const inicios = [];
  for (let i = 0; i < linhas.length; i++) {
    const match = linhas[i].match(TASK_HEADER);
    if (match) inicios.push({ id: match[1], linha: i });
  }

  const tasks = [];
  for (let k = 0; k < inicios.length; k++) {
    const fim = k + 1 < inicios.length ? inicios[k + 1].linha : linhas.length;
    const textoSecao = linhas.slice(inicios[k].linha, fim).join("\n");
    if (textoSecao.includes("- **status:** done")) {
      tasks.push(inicios[k].id);
    }
  }

  return tasks;
}

// Confere se tasks com status done tem linha correspondente no registro de custo.
// Devolve lista de nomes de tasks que estao done mas sem registro.
// `linhasRecusadas` > 0 significa que o registro tem linha que o parser nao conseguiu ler,
// logo NAO se sabe quais tasks estao registradas. Afirmar "sem linha no registro" ali seria
// relatar a CONSEQUENCIA de um defeito ja nomeado — o principio que este arquivo declara
// na secao da tabela vazia. Medido em 2026-10-01 contra `metodo-mede-o-custo`, que esta na
// forma de 6 colunas: a versao sem esta guarda devolvia **7 afirmacoes falsas**, uma por
// task, dizendo que a linha nao existia quando ela existe. Em vez delas, uma declaracao do
// que NAO foi conferido — silencio nao e aprovacao.
function checkDoneTasksInRecord(sliceDir, costRecords, linhasRecusadas = 0) {
  const doneTasks = readDoneTasks(sliceDir);
  if (linhasRecusadas > 0) {
    if (doneTasks.length === 0) return [];
    return [
      `Registro com ${linhasRecusadas} linha(s) recusada(s): a conferencia de task done sem `
      + `linha de custo NAO foi feita para as ${doneTasks.length} task(s) done`,
    ];
  }
  const recordTasks = new Set(costRecords.map((r) => r.task));
  const missings = [];

  for (const taskId of doneTasks) {
    if (!recordTasks.has(taskId)) {
      missings.push(`Task ${taskId} com status done mas sem linha no registro de custo`);
    }
  }

  return missings;
}

const isNumber = (value) => value !== NAO_DEVOLVIDO;
const sumNumbers = (values) => values.filter(isNumber).reduce((sum, value) => sum + value, 0);
const countMissing = (values) => values.filter((value) => !isNumber(value)).length;

const right = (value, width) => String(value).padStart(width);

// One function per row shape, shared by the header, the data rows and the total: widths written in two
// places diverge.
const titleLine = (slug, method) =>
  `measure:cost — ${slug}  (caminhos via ${method === "mgr spec status" ? "mgr spec status" : "layout literal"})`;

const artifactRow = ({ nome, linhas, tokens }) => `  ${nome.padEnd(26)}${right(linhas, 6)}${right(tokens, 13)}`;

const artifactLines = (measured) => [
  "  artefato                  linhas   tokens (estimado)",
  ...measured.artefatos.map(artifactRow),
  artifactRow({ nome: "TOTAL", linhas: measured.totalLinhas, tokens: measured.totalTokens }),
];

const costRow = (row, measuredCells) =>
  `  ${row.task.padEnd(10)}${row.agente.padEnd(14)}${row.modelo.padEnd(8)}${row.esforco.padEnd(9)}`
  + `${measuredCells}  ${row.determinado.padEnd(13)}${right(row.linhasEntregues, 6)}`;

const COST_HEADER = {
  task: "task", agente: "agente", modelo: "modelo", esforco: "esforco", determinado: "determinado", linhasEntregues: "linhas",
};

const costTotal = (linhasEntregues) => ({ task: "TOTAL", agente: "", modelo: "", esforco: "", determinado: "", linhasEntregues });

const contextCells = ({ tokens, chamadas }) => `${right(tokens, 7)}${right(chamadas, 9)}`;

const categoryCells = ({ turns, cacheRead, cacheCreate, output }) =>
  `${right(turns, 7)}${right(cacheRead, 12)}${right(cacheCreate, 12)}${right(output, 10)}`;

const CONTEXT_HEADER_CELLS = contextCells({ tokens: "tokens", chamadas: "chamadas" });
const CATEGORY_HEADER_CELLS = categoryCells({ turns: "turnos", cacheRead: "lidos", cacheCreate: "gravados", output: "saida" });

const NOT_MEASURED_LINES = [
  "  NAO medido: a janela do orquestrador, o retrabalho de comissao que voltou",
  "  errada, e as idas e voltas com o autor. Isto e o custo das COMISSOES, nunca",
  "  o custo da sessao.",
];

const missingSizeLine = (count) => `  ${count} linha(s) sem tamanho entregue, fora do total de linhas`;

// Formata a saida VERBATIM conforme a secao 3 da spec.
// `TOTAL 0 0` e `artefato / comissao: 0,0%` sao numeros plausiveis para uma fatia que custou
// centenas de milhares de tokens — exatamente o que a `L2.6` chama de instrumento que nao mede
// nada. Medido contra `metodo-mede-o-custo`: imprimia `0,0%` para ~213k de comissao.
//
// A PRIMEIRA versao desta guarda olhava `cost.linhas.length === 0 && cost.recusadas > 0`, e o
// gate isolado de 2026-10-01 mostrou que ela cobria UM dos dois caminhos: fatia inteira feita
// no orquestrador parseia sem recusa, soma zero, e caia no ramo normal imprimindo `0,0%` **sem
// nenhum achado**. Medido. A condicao certa nao e sobre COMO o total ficou vazio — e sobre o
// total estar vazio, e por isso ela e derivada do total.
function formatOutput(slug, method, measured, cost) {
  if (cost.version === MEASURED_FORMAT) return formatMeasuredOutput(slug, method, measured, cost);
  // `tokens`/`chamadas` trazem o travessao `NAO_DEVOLVIDO` quando o harness nao devolveu
  // numero (task do orquestrador). Imprimir `0` afirmaria que foi de graca; o travessao diz
  // o que e: nao ha numero. Nao se usa `null` aqui — DES-1/QUAL-1 proibem sentinela.
  const tokens = cost.linhas.map((row) => row.tokens);
  const sizes = cost.linhas.map((row) => row.linhasEntregues);
  const totalTokens = sumNumbers(tokens);
  const totalCalls = sumNumbers(cost.linhas.map((row) => row.chamadas));
  const withoutCost = countMissing(tokens);
  const withoutSize = countMissing(sizes);
  const notMeasured = totalTokens === 0;
  const totalCells = notMeasured
    ? right("nao medido", CONTEXT_HEADER_CELLS.length)
    : contextCells({ tokens: totalTokens, chamadas: totalCalls });
  const ratio = notMeasured
    ? "nao medido (nenhuma linha do registro devolveu custo)"
    : `${((measured.totalTokens / totalTokens) * 100).toFixed(1).replace(".", ",")}%`;

  return [
    titleLine(slug, method),
    "",
    ...artifactLines(measured),
    "",
    "  custo de comissao (do registro em 05-execution.md)",
    costRow(COST_HEADER, CONTEXT_HEADER_CELLS),
    ...cost.linhas.map((row) => costRow(row, contextCells(row))),
    costRow(costTotal(sumNumbers(sizes)), totalCells),
    // A exclusao e DECLARADA. Total que some linha sem numero mentiria; total que as omita
    // sem dizer quantas foram esconderia a parcela — as duas coisas que a L2.6 proibe.
    ...(withoutCost > 0
      ? [`  ${withoutCost} linha(s) com custo NAO DEVOLVIDO, fora do total (task feita no orquestrador)`]
      : []),
    ...(withoutSize > 0 ? [missingSizeLine(withoutSize)] : []),
    "",
    `  artefato / comissao: ${ratio}`,
    "",
    ...NOT_MEASURED_LINES,
    "",
    "  tokens sao ESTIMADOS pela L3.3 (0,25/caractere + 20%); contagem real exigiria",
    "  chamada de API, que este metodo nao faz.",
    "",
  ].join("\n");
}

const categoryTotals = (rows) => {
  const total = (category) => sumNumbers(rows.map((row) => row[category]));
  return categoryCells({
    turns: total("turns"), cacheRead: total("cacheRead"), cacheCreate: total("cacheCreate"), output: total("output"),
  });
};

// Format 2 (DT-13): four measured categories, each with its own total, never summed together. The legacy
// rows (format 1 inside a format 2 log) stay apart, outside the totals, with their count declared. The
// artifact/commission ratio is not computed: it would sum categories of different weight.
function formatMeasuredOutput(slug, method, measured, cost) {
  const measuredRows = cost.linhas.filter((row) => !row.legacy);
  const legacyRows = cost.linhas.filter((row) => row.legacy);
  const sizes = measuredRows.map((row) => row.linhasEntregues);
  const withoutMeasure = countMissing(measuredRows.map((row) => row.turns));
  const withoutSize = countMissing(sizes);
  const totalCells = withoutMeasure === measuredRows.length
    ? right("nao medido", CATEGORY_HEADER_CELLS.length)
    : categoryTotals(measuredRows);

  return [
    titleLine(slug, method),
    "",
    ...artifactLines(measured),
    "",
    "  custo de comissao (do registro em 05-execution.md, formato 2)",
    costRow(COST_HEADER, CATEGORY_HEADER_CELLS),
    ...measuredRows.map((row) => costRow(row, categoryCells(row))),
    costRow(costTotal(sumNumbers(sizes)), totalCells),
    ...(withoutMeasure > 0 ? [`  ${withoutMeasure} linha(s) com medida NAO DEVOLVIDA, fora dos totais`] : []),
    ...(withoutSize > 0 ? [missingSizeLine(withoutSize)] : []),
    "  cada categoria tem o seu total; nao ha soma entre categorias",
    "",
    `  contexto final (legado): ${legacyRows.length} linha(s), fora dos totais`,
    ...(legacyRows.length > 0
      ? [costRow(COST_HEADER, CONTEXT_HEADER_CELLS), ...legacyRows.map((row) => costRow(row, contextCells(row)))]
      : []),
    "",
    "  artefato / comissao: nao calculada (somaria categorias de peso diferente; o peso de cada uma ainda nao foi confirmado)",
    "",
    ...NOT_MEASURED_LINES,
    "",
    "  tokens dos artefatos sao ESTIMADOS pela L3.3 (0,25/caractere + 20%); contagem real exigiria",
    "  chamada de API, que este metodo nao faz.",
    "",
  ].join("\n");
}

// Orquestra a medicao: resolve caminho, le artefatos, le registro, imprime saida.
// Devolve { problems, canMeasure } onde canMeasure indica se conseguiu medir
// (decisão de exit code por DT-2).
// `specsDir` existe para TESTE, e nao por generalidade especulativa: sem ele o `main` so
// alcanca `specs/`, que neste projeto e gitignored — logo em checkout limpo a metade "exit 0"
// do `CA-4` nunca executava, e o gate de 2026-10-01 reprovou exatamente isso. O default
// mantem o comportamento do CLI identico.
export function measureSlice(slug, specsDir = "specs") {
  const { paths, method, problems: resolveProblems } = resolveSlugPath(slug, specsDir);

  // DT-2: fatia inexistente ou caminho que nao resolve = exit != 0.
  if (resolveProblems.length) {
    return { findings: resolveProblems, canMeasure: false, output: "" };
  }

  // Le artefatos.
  const { artefatos, findings: artifactFindings } = readSliceArtifacts(paths);
  let findings = artifactFindings;

  // Le registro de custo.
  const sliceDir = join(specsDir, slug);
  const { version, linhas: costLinhas, problemas: costProblemas } = readExecutionRecord(sliceDir);
  findings = findings.concat(costProblemas);

  // Confere tasks done sem registro (DT-7).
  const missingTaskRecords = checkDoneTasksInRecord(sliceDir, costLinhas, costProblemas.length);
  findings = findings.concat(missingTaskRecords);

  // Calcula totais dos artefatos.
  const measured = measureArtifacts(artefatos);

  // A saida e DEVOLVIDA, nao impressa aqui. Quem imprime e o `main`. Sem esta costura nao
  // havia ponto onde afirmar o TEXTO, e duas das cinco mutacoes que a §4 da spec planejou
  // (remover a declaracao do que nao e medido; numero alto virar exit != 0) **nao tinham
  // como ficar vermelhas** — achados E1/E2 do gate isolado.
  const output = formatOutput(slug, method, measured, { version, linhas: costLinhas, recusadas: costProblemas.length });

  // DT-2: mediu, com ou sem achado, exit 0.
  return { findings, canMeasure: true, output };
}

// Entry point: processa argumentos, imprime, decide exit code por DT-2.
// EXPORTADO para o teste poder afirmar o exit code por valor, sem subir processo.
export function main(argv, imprime = console.log, specsDir = "specs") {
  if (argv.length === 0) {
    console.error("erro: slug nao informado");
    return 1;
  }

  const slug = argv[0];
  const { canMeasure, findings, output } = measureSlice(slug, specsDir);
  if (output) imprime(output);
  // DT-7: achado e impresso e NAO muda o exit code.
  for (const finding of findings) imprime(`  ACHADO: ${finding}`);

  // DT-2: exit 0 se mediu (com ou sem achado); exit != 0 se nao conseguiu medir.
  return canMeasure ? 0 : 1;
}

// Roda main() apenas quando o arquivo e executado diretamente, nao quando importado
// (permite que os testes importem as funcoes sem rodar nada, padrao do check-laws.mjs).
if (process.argv[1] && process.argv[1].endsWith("measure-cost.mjs")) {
  process.exit(main(process.argv.slice(2)));
}
