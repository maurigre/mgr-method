// Parsing do 03-spec.md (ADR-0013). Puro, sem IO — mesmo padrão do plan-parser.
//
// O critério de aceitação é reconhecido pelo PRÓPRIO ID, sem detectar seção. O título da seção é
// prosa e varia — "Critérios de aceitação testáveis", "7. Critérios de aceitação (testáveis)",
// "Testable acceptance criteria" — então detectá-lo reintroduziria a dependência de idioma que o
// ADR-0012 eliminou. O ID não varia, e não precisa: o validador só precisa saber que o critério
// existe, tem identidade e não está vazio; onde ele mora é irrelevante para isso.
//
// `CA-<n>` já existia no repositório antes desta feature, inventado pelo autor na
// skill-diagnosing-bugs sem que nenhuma regra pedisse.

import { HEADING_INDENT, HEADING_SPACE, markdownLines } from "../core/markdown.js";

// Closed vocabulary of the adverse states of format 2, in English because it is identity (ADR-0012).
// The single source of the rule, the messages and the matrix (DT-1).
export const ADVERSE_STATES = Object.freeze({
  "process-output": Object.freeze(["truncated", "empty-record", "extra-field", "missing-field", "out-of-domain"]),
  disk: Object.freeze(["absent", "unexpected-type", "no-permission", "ancestor-swapped"]),
  environment: Object.freeze(["inherited"]),
  race: Object.freeze(["check-then-use"]),
});

// Linha inteira, de propósito: `<!-- mgr-spec-format: 1 -->` citado no meio de uma frase
// é documentação. Só declara o formato quem o põe sozinho numa linha.
// One line only, as the plan and log markers: `\s` matches a line break (R1-P4 of task-progress-log).
export const FORMAT_MARKER = /^[ \t]*<!--[ \t]*mgr-spec-format:[ \t]*(\d+)[ \t]*-->[ \t]*$/m;

// Casa `**CA-1:**`, `- [ ] **CA-2 (validador):**` e variações com marcador de lista ou checkbox.
// O rótulo entre parênteses é livre: é prosa do autor, não identidade.
export const CRITERION = /^\s*(?:[-*]\s+)?(?:\[[ xX]\]\s+)?\*\*(CA-(\d+))(?:\s*\([^)]*\))?:\*\*\s*(.*)$/;

// The identities of format 2. The separators are `[ \t]`, never `\s`, which also matches a no-break space.
// The list marker is optional for an input, a premise and `IN-none`, and required for a state: one item each.
// An input without brackets is still an input, with no class, so that a rule can report it.
export const INPUT = /^[ \t]*(?:[-*][ \t]+)?(?:\[[ xX]\][ \t]+)?\*\*(IN-(\d+))(?:[ \t]*\[([^\]]*)\])?:\*\*[ \t]*(.*)$/;
export const NO_INPUTS = /^[ \t]*(?:[-*][ \t]+)?(?:\[[ xX]\][ \t]+)?\*\*IN-none:\*\*[ \t]*(.*)$/;
export const STATE = /^[ \t]*[-*][ \t]+(?:\[[ xX]\][ \t]+)?\*\*([^\s/*:]+)\/([^\s/*:]+):\*\*[ \t]*(.*)$/;
export const PREMISE = /^[ \t]*(?:[-*][ \t]+)?(?:\[[ xX]\][ \t]+)?\*\*(PM-(\d+)):\*\*[ \t]*(.*)$/;

// An ATX heading of any level ends the states of the input above it.
const ATX_HEADING = new RegExp(`^${HEADING_INDENT}#{1,6}(?:${HEADING_SPACE}|$)`);
const CITED_CRITERION = /\bCA-(\d+)\b/g;
const LIMIT = /^limit:[ \t]*(.*)$/;

const identified = ([, id, number, body], line) => ({ id, number: Number(number), line, body: body.trim() });

// Past the safe integers the digits are kept as text: `Number` would round them to another criterion.
const citedCriterion = ([, digits]) => (Number.isSafeInteger(Number(digits)) ? Number(digits) : digits.replace(/^0+/, ""));

// The last balanced, outermost pair: the one that closes at the last `)` that has a `(` before it.
// A `(` with no closing one is outside every pair. Returns the indexes of the pair's parentheses.
function lastParentheses(body) {
  const opened = [];
  let pair = { found: false };
  for (let index = 0; index < body.length; index += 1) {
    if (body[index] === "(") opened.push(index);
    else if (body[index] === ")" && opened.length > 0) pair = { found: true, start: opened.pop(), end: index };
  }
  return pair;
}

// The criteria cited anywhere inside the last balanced, outermost pair of parentheses, and that pair is
// not part of the outcome. A field the line does not have is empty.
function stateItem([, cls, state, body], line) {
  const pair = lastParentheses(body);
  const criteria = pair.found ? [...body.slice(pair.start, pair.end + 1).matchAll(CITED_CRITERION)].map(citedCriterion) : [];
  const text = (criteria.length ? body.slice(0, pair.start) + body.slice(pair.end + 1) : body).trim();
  const limit = LIMIT.exec(text);
  return { cls, state, line, outcome: limit ? "" : text, criteria, limit: limit ? limit[1].trim() : "" };
}

const inputItem = ([, id, number, classes = ""], line) => ({
  id,
  number: Number(number),
  line,
  classes: classes.split(",").map((cls) => cls.trim()).filter(Boolean),
  states: [],
});

export function parse(rawText) {
  const lines = markdownLines(rawText);
  const marcador = lines.join("\n").match(FORMAT_MARKER);
  const criteria = [];
  const inputs = [];
  const premises = [];
  const orphanStates = [];
  const noInputs = [];
  // Where the next state goes: the last input above it, or the orphans when there is none.
  let states = orphanStates;

  for (const [index, text] of lines.entries()) {
    const line = index + 1;
    const criterion = CRITERION.exec(text);
    const input = INPUT.exec(text);
    const none = NO_INPUTS.exec(text);
    const premise = PREMISE.exec(text);
    const state = criterion || input ? null : STATE.exec(text);

    if (criterion) criteria.push(identified(criterion, line));
    if (premise) premises.push(identified(premise, line));
    if (state) states.push(stateItem(state, line));
    if (input) {
      inputs.push(inputItem(input, line));
      states = inputs.at(-1).states;
    }
    if (none) noInputs.push({ reason: none[1].trim(), line });
    if (none || ATX_HEADING.test(text)) states = orphanStates;
  }

  // Tipo explícito, nunca `null` como sentinela (DES-1/QUAL-1): "formato não declarado" é decisão
  // de domínio — é o que separa "as regras valem" de "só o aviso".
  return {
    format: marcador ? { declared: true, version: Number(marcador[1]) } : { declared: false, version: 0 },
    criteria,
    inputs,
    noInputs,
    premises,
    orphanStates,
  };
}
