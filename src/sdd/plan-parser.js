// Parsing do 04-plan.md (ADR-0012). Puro, sem IO — o padrão de `checkSkill` em src/plugins/validator.js.
//
// A identidade é o ID da task e a CHAVE do campo, ambos em inglês; a prosa fica no idioma do
// usuário. Cabeçalho em prosa não serve como identidade: a medição de 2026-08-31 mostrou que
// nenhum dos 9 planos em disco usa os cabeçalhos do template, porque os artefatos são escritos no
// idioma do usuário e o template é inglês canônico (ADR-0003).
//
// E o formato é DECLARADO por marcador, nunca inferido. Inferir "formato novo" pela presença de
// chave em inglês reprovaria 35 tasks: 3 dos 9 planos são mistos — usam `depends_on` em inglês ao
// lado de campos em português, e nenhum deles tem `done_when`.

import { markdownLines, rawMarkdownLines } from "../core/markdown.js";
import { findBorders } from "../install/managed-block.js";

// Whole line, on purpose: `<!-- mgr-plan-format: 1 -->` quoted in the middle of a sentence is
// documentation. Only a marker alone on one line declares the format, and on one line only: the inner
// spaces are `[ \t]`, because `\s` matches the line break and accepted a marker spread over several
// lines (R1-P4 of the external review of task-progress-log).
export const FORMAT_MARKER = /^[ \t]*<!--[ \t]*mgr-plan-format:[ \t]*(\d+)[ \t]*-->[ \t]*$/m;
// `### P0.1 — título livre`. O ID é o que identifica; o resto do cabeçalho é prosa do usuário.
// Measured on 2026-10-01: a previous copy of this form in `scripts/measure-cost.mjs` required `###`
// AND the em dash; a plan written with `##` gave zero done tasks, so its check could not fail (L2.6).
// That is why the form accepts `##` to `####` and does not require the em dash. The second group is the
// title, optional so the match is the same as without it; `.*` stops before a `\r`, so a CRLF line still
// matches (R1-S2: the title form had been written again in a second pattern).
export const TASK_HEADER = /^#{2,4}\s+(P\d+\.\d+)\b\s*(?:[—-]\s*)?(.*)/;
// `- **chave:** valor` — só as chaves conhecidas entram; chave desconhecida é ignorada, não é erro.
// Exported so the writer of `spec done` (`plan-progress.js`) finds the field lines with this same form.
export const FIELD = /^\s*[-*]\s+\*\*([a-z_]+):\*\*\s*(.*)$/;

// The progress block (RN-19, DT-1 of task-progress-log): derived from the `status` of each task and
// written only by the runtime (`spec done`, `spec progress --write`). It is an additive part of format 1,
// so a plan without it parses exactly as before.
export const PROGRESS_OPEN = "<!-- >>> mgr-progress >>> -->";
export const PROGRESS_CLOSE = "<!-- <<< mgr-progress <<< -->";
export const PROGRESS_BORDERS = Object.freeze([PROGRESS_OPEN, PROGRESS_CLOSE]);
const PROGRESS_ITEM = /^\s*-\s+\[( |x)\]\s+(P\d+\.\d+)\s+—\s+(.*)$/;

const KNOWN_FIELDS = new Set(["priority", "depends_on", "files", "artifact", "done_when", "helper_skill", "status", "determined", "risk"]);

// Vocabulário FECHADO do estado da task (ADR-0014). Em inglês porque aqui o valor é IDENTIDADE,
// não prosa — a mesma regra que o ADR-0012 aplicou às chaves. `status: concluído` não pode
// funcionar pela mesma razão que `depends_on` não virou `depende_de`.
//
// Fonte única: a `PLAN-6` valida contra esta lista e o `plan-next` decide por ela. Duas listas
// divergiriam, e divergir é o defeito que este projeto já mediu duas vezes.
export const STATUS_VALUES = ["todo", "done"];
export const STATUS_DONE = "done";

// Nome do artefato e derivação de prioridade moram aqui, com o resto do conhecimento de FORMATO.
// Estavam duplicados em `plan-validator` e `plan-next`, e as duas cópias de `nivel` já divergiam
// no fallback — que é como toda duplicação começa a mentir.
export const PLAN_FILE = "04-plan.md";

// Prioridade vem do ID, nunca do campo `priority`: duas fontes divergiriam (ADR-0014). ID fora da
// forma `P<n>.<n>` vai para o fim em vez de virar `NaN` e envenenar comparação. Inalcançável pelo
// parser, que só cria task a partir de `TASK_HEADER`, e explícito de propósito.
export const priorityLevel = (id) => {
  const encontrado = String(id).match(/^P(\d+)\./);
  return encontrado ? Number(encontrado[1]) : Number.MAX_SAFE_INTEGER;
};

// The block of a task is its priority level, `P<n>`. A block is closed when every task of its level is `done`. Single
// source for the hand-off at the end of a block (`plan-progress.js`) and for `EXEC-5` (`execution-rules.js`): two copies
// could announce the end of a block whose record was never required.
export const blockName = (taskId) => `P${priorityLevel(taskId)}`;
export function closedBlocks(tasks) {
  const open = new Set(tasks.filter((task) => task.status !== STATUS_DONE).map((task) => blockName(task.id)));
  return [...new Set(tasks.map((task) => blockName(task.id)))].filter((block) => !open.has(block));
}

// `[a, b]` ou `a, b` ou vazio — o autor escreve à mão, então as duas formas valem.
function parseList(raw) {
  const limpo = raw.trim().replace(/^\[|\]$/g, "").trim();
  if (!limpo || limpo === "—" || limpo === "-") return [];
  return limpo.split(",").map((item) => item.trim().replace(/^`|`$/g, "")).filter(Boolean);
}

export function parse(rawText) {
  // The lines are the ones the writer searches (`plan-progress.js`): `markdownLines`, with the fenced blocks
  // blanked, no final `\r` at all and the line numbers of the original. A CRLF plan once read as all `todo`,
  // because the field form ends in `$` (P1.19); a last line ending in a lone `\r` was a field for the writer
  // and not for the parser (class C4, review of P2.42). The borders of the progress block are the exception:
  // they are found on the lines that keep their `\r`. A border ending in `\r\r\n` does not open the block. After
  // the opening it is not skipped: it interrupts the search and leaves the block without a closing line (`findBorders` in
  // `src/install/managed-block.js`). The format marker counts only outside the closed block, whose lines
  // are the runtime's (DT-4).
  const linhas = markdownLines(rawText, PROGRESS_BORDERS);
  const progress = parseProgress(linhas, findBorders(rawMarkdownLines(rawText, PROGRESS_BORDERS), PROGRESS_OPEN, PROGRESS_CLOSE));
  const marcador = linhas.filter((_, indice) => !insideProgress(progress, indice)).join("\n").match(FORMAT_MARKER);
  const tasks = [];
  let atual = null;

  for (const [indice, linha] of linhas.entries()) {
    if (insideProgress(progress, indice)) continue;
    const cabecalho = linha.match(TASK_HEADER);
    if (cabecalho) {
      atual = {
        id: cabecalho[1],
        title: cabecalho[2].trim(),
        line: indice + 1,
        priority: "",
        dependsOn: [],
        files: [],
        artifact: "",
        doneWhen: "",
        helperSkill: "",
        // Ausência vale `todo`: 100% dos planos em disco não têm a chave, e ausência jamais
        // pode virar `done` — falha para o lado seguro (ADR-0014).
        status: "todo",
        // Presença é diferente de default. Quem escreve `status: todo` DECLAROU o estado, e a
        // resposta do `mgr spec next` afirma quantas tasks declararam — contar por `!== "todo"`
        // faria a ferramenta dizer "não sei o que você já fez" a um plano que diz exatamente isso.
        statusDeclared: false,
        // Same rule as `status`: absence is the empty string, presence is declared and read raw.
        determined: "",
        determinedDeclared: false,
        // Same rule as `determined`: absence is the empty string, presence is declared and read raw.
        risk: "",
        riskDeclared: false,
      };
      tasks.push(atual);
      continue;
    }
    if (!atual) continue;

    const campo = linha.match(FIELD);
    if (!campo) continue;
    const [, chave, valor] = campo;
    if (!KNOWN_FIELDS.has(chave)) continue;

    if (chave === "depends_on") atual.dependsOn = parseList(valor);
    else if (chave === "files") atual.files = parseList(valor);
    else if (chave === "priority") atual.priority = valor.trim();
    else if (chave === "artifact") atual.artifact = valor.trim();
    else if (chave === "done_when") atual.doneWhen = valor.trim();
    else if (chave === "helper_skill") atual.helperSkill = valor.trim();
    // O valor entra CRU, sem normalizar: quem julga se ele é válido é a `PLAN-6`. Normalizar aqui
    // apagaria o defeito antes de alguém poder apontá-lo.
    else if (chave === "status") { atual.status = valor.trim(); atual.statusDeclared = true; }
    else if (chave === "determined") { atual.determined = everyValue(atual.determinedDeclared, atual.determined, valor); atual.determinedDeclared = true; }
    else if (chave === "risk") { atual.risk = everyValue(atual.riskDeclared, atual.risk, valor); atual.riskDeclared = true; }
  }

  // Tipo explícito em vez de `null` como sentinela: "formato não declarado" é decisão de
  // domínio — é o que separa "roda tudo" de "roda só consistência" — e DES-1/QUAL-1 pedem
  // tipo explícito justamente para esse caso.
  return {
    format: marcador ? { declared: true, version: Number(marcador[1]) } : { declared: false, version: 0 },
    tasks,
    progress,
  };
}

// `determined` or `risk` written twice keeps both values, so it leaves its vocabulary: `PLAN-13` or `PLAN-14` shows them, and the
// task counts as one of risk. Keeping only one would let `decisao` followed by `forma` drop the review without a word.
const everyValue = (declared, before, value) => (declared ? `${before}, ${value.trim()}` : value.trim());

// The borders come from `findBorders` (`src/install/managed-block.js`), the same match `locateBlock` makes
// on the write path: `spec validate` and `spec done` must see the same block. A block without its closing
// line is reported as `closed: false`, its items running to the end, and PLAN-7 treats it as divergent.
function parseProgress(lines, { start, end }) {
  if (start === -1) return { present: false, closed: false, line: 0, closingLine: 0, items: [] };
  const last = end === -1 ? lines.length : end;
  const items = [];
  for (let index = start + 1; index < last; index += 1) {
    const item = PROGRESS_ITEM.exec(lines[index]);
    if (item) items.push({ id: item[2], done: item[1] === "x", title: item[3].trim(), line: index + 1 });
  }
  return { present: true, closed: end !== -1, line: start + 1, closingLine: end + 1, items };
}

// Whether the 0-based line `index` is in the closed progress block, borders included. Those lines are the
// runtime's, so they never open a task nor give a field: a task header inside the block became a task, and
// regenerating the block from it kept a task the plan does not have (R2-P4 of the external review). The
// writer of `spec done` skips them by this same test.
export const insideProgress = (progress, index) => progress.closed && index >= progress.line - 1 && index <= progress.closingLine - 1;

// The progress list as the status says it is: the single source the block is derived from.
export function progressItems(tasks) {
  return tasks.map((task) => ({ id: task.id, title: task.title, done: task.status === STATUS_DONE }));
}

// Every task ID written more than once, in the order of its second header: `{ id, line, firstLine }`, where
// `line` is the second header and `firstLine` the first. The single answer to "is a task ID repeated?": the
// `PLAN-12` of `spec validate` and the `task-duplicated` refusal of the writers both read it (R3-P5, class C3).
export function repeatedTasks(tasks) {
  const firstLine = new Map();
  const repeated = new Map();
  for (const task of tasks) {
    if (!firstLine.has(task.id)) firstLine.set(task.id, task.line);
    else if (!repeated.has(task.id)) repeated.set(task.id, { id: task.id, line: task.line, firstLine: firstLine.get(task.id) });
  }
  return [...repeated.values()];
}
