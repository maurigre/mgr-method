// Regras sobre a spec parseada (ADR-0013). Puras: recebem o parse, devolvem findings.
//
// Diferença deliberada em relação ao plano: aqui NENHUMA regra roda sem o marcador, porque todas
// dependem da presença de `CA-*`. No plano havia regras de consistência que valiam sobre os campos
// já existentes; aqui não há equivalente — exigir critério de quem nunca prometeu tê-lo seria
// acusar ausência, e as 10 specs em disco seriam reprovadas.
//
// O que estas regras NÃO verificam, de propósito: se o critério é testável de verdade, se os
// critérios cobrem a spec, se o critério é bom. As três são julgamento, não parsing — e a segunda
// é o eixo Spec do `code-analyzer`, que a L6.1 proíbe fundir com outro eixo.
import { create } from "./findings.js";
import { ADVERSE_STATES } from "./spec-parser.js";
import { text } from "../core/ui-text.js";

// The codes that came with spec format 2, the source of the matrix of their message keys.
export const SPEC_FORMAT_CODES = Object.freeze(["SPEC-5", "SPEC-6", "SPEC-7", "SPEC-8", "SPEC-9", "SPEC-10"]);

const KNOWN_CLASSES = Object.freeze(Object.keys(ADVERSE_STATES));
// An outcome, a reason or a premise made only of punctuation says nothing: one rule for the empty text.
const HAS_CONTENT = /[\p{L}\p{N}]/u;

export function check(parsed, file) {
  if (!parsed.format.declared) {
    return [create({
      code: "SPEC-0", severity: "warning", file,
      message: text("artifactSpec0Message"),
      remediation: text("artifactSpec0Remediation"),
      example: text("artifactSpec0Example"),
    })];
  }

  const findings = [];

  // SPEC-1 — formato declarado e nenhum critério de aceitação.
  if (!parsed.criteria.length) {
    findings.push(create({
      code: "SPEC-1", severity: "error", file,
      message: text("artifactSpec1Message"),
      remediation: text("artifactSpec1Remediation"),
      example: text("artifactSpec1Example"),
    }));
    return [...findings, ...checkVersion(parsed, file)];
  }

  // SPEC-2 — duplicate identity. Two different things with the same name break the citation.
  //
  // The key is the identity in its decimal form without leading zeros (`criterionIdentity`), compared
  // exactly: `CA-1` and `CA-01` are the same criterion for the reader, while `CA-9007199254740992` and
  // `CA-9007199254740993` are two criteria even though a Number cannot tell them apart.
  const vistos = new Map();
  for (const criterio of parsed.criteria) {
    const anterior = vistos.get(criterionIdentity(criterio));
    if (anterior) {
      findings.push(create({
        code: "SPEC-2", severity: "error", file, line: criterio.line, task: criterio.id,
        message: anterior.id === criterio.id
          ? text("artifactSpec2DuplicateMessage", criterio.id, anterior.line)
          : text("artifactSpec2CollisionMessage", criterio.id, anterior.id, anterior.line),
        remediation: text("artifactSpec2Remediation"),
        example: text("artifactSpec2Example"),
      }));
    } else {
      vistos.set(criterionIdentity(criterio), { id: criterio.id, line: criterio.line });
    }
  }

  // SPEC-3 — critério sem corpo. Identidade sem enunciado não verifica nada.
  for (const criterio of parsed.criteria) {
    if (criterio.body) continue;
    findings.push(create({
      code: "SPEC-3", severity: "error", file, line: criterio.line, task: criterio.id,
      message: text("artifactSpec3Message", criterio.id),
      remediation: text("artifactSpec3Remediation"),
      example: text("artifactSpec3Example"),
    }));
  }

  findings.push(...checkNumbering(parsed, file));
  if (parsed.format.version >= 2) {
    findings.push(
      ...checkInputDeclaration(parsed, file),
      ...checkInventory(parsed, file),
      ...checkStateClosure(parsed, file),
      ...checkPremises(parsed, file),
    );
  }
  findings.push(...checkVersion(parsed, file));
  return findings;
}

// SPEC-5: the spec says which external inputs it reads, or says that it reads none, never both.
function checkInputDeclaration({ inputs, noInputs }, file) {
  const contradiction = noInputs.length > 0 && inputs.length > 0;
  const reasoned = noInputs.some(({ reason }) => HAS_CONTENT.test(reason));
  if (!contradiction && (inputs.length || reasoned)) return [];

  return [create({
    code: "SPEC-5", severity: "error", file, line: noInputs[0]?.line,
    message: text("artifactSpec5Message", contradiction ? "contradiction" : "missing"),
    remediation: text("artifactSpec5Remediation"),
    example: text("artifactSpec5Example"),
  })];
}

const stateIdentity = ({ cls, state }) => `${cls}/${state}`;

const requiredStates = (classes) => [...new Set(classes)]
  .filter((cls) => Object.hasOwn(ADVERSE_STATES, cls))
  .flatMap((cls) => ADVERSE_STATES[cls].map((state) => stateIdentity({ cls, state })));

function classProblems({ classes }) {
  if (!classes.length) return [{ problem: "no-class", values: KNOWN_CLASSES }];
  const unknown = [...new Set(classes.filter((cls) => !Object.hasOwn(ADVERSE_STATES, cls)))];
  const repeated = [...new Set(classes.filter((cls, index) => classes.indexOf(cls) !== index))];
  return [
    ...(unknown.length ? [{ problem: "unknown-class", value: unknown, values: KNOWN_CLASSES }] : []),
    ...repeated.map((cls) => ({ problem: "repeated-class", value: cls })),
  ];
}

function inputStateProblems({ classes, states }) {
  const required = requiredStates(classes);
  const written = new Set();
  const found = [];
  for (const state of states) {
    const identity = stateIdentity(state);
    if (written.has(identity)) found.push({ problem: "repeated-state", value: identity, line: state.line });
    else if (!required.includes(identity)) found.push({ problem: "foreign-state", value: identity, line: state.line });
    written.add(identity);
  }
  const missing = required.filter((identity) => !written.has(identity));
  if (missing.length) found.push({ problem: "missing-states", value: missing, values: missing });
  return found;
}

const inventoryFinding = (file, { problem, id, value, otherLine, values, line }) => create({
  code: "SPEC-6", severity: "error", file, line, task: id,
  message: text("artifactSpec6Message", problem, id, value, otherLine),
  remediation: text("artifactSpec6Remediation", problem, values),
  example: text("artifactSpec6Example"),
});

// SPEC-6: each input has a class of the closed vocabulary and closes every state of its classes, and a
// state with no input above it is an orphan whatever its class (Q-6 d).
function checkInventory({ inputs, orphanStates }, file) {
  const firstLines = new Map();
  const findings = [];
  for (const input of inputs) {
    const firstLine = firstLines.get(input.number);
    const found = [
      ...(firstLine ? [{ problem: "repeated-input", otherLine: firstLine }] : []),
      ...classProblems(input),
      ...inputStateProblems(input),
    ];
    if (!firstLine) firstLines.set(input.number, input.line);
    findings.push(...found.map((entry) => inventoryFinding(file, { id: input.id, line: input.line, ...entry })));
  }
  findings.push(...orphanStates.map((state) => inventoryFinding(file, {
    problem: "orphan-state", value: stateIdentity(state), line: state.line,
  })));
  return findings;
}

function closureProblems({ outcome, limit, criteria }, declared) {
  const unknown = criteria
    .filter((number) => !declared.has(String(number)))
    .map((number) => ({ problem: "unknown-criterion", criterion: `CA-${number}` }));
  if (!HAS_CONTENT.test(outcome) && !HAS_CONTENT.test(limit)) return [{ problem: "no-outcome" }, ...unknown];
  if (!limit && !criteria.length) return [{ problem: "no-criterion" }, ...unknown];
  return unknown;
}

const criterionIdentity = ({ id }) => id.replace(/^CA-0*(?=\d)/, "");

// SPEC-7: a state is closed by an outcome and an existing criterion, or by a limit with its reason.
// A cited criterion is matched by its decimal form without leading zeros, compared as text.
function checkStateClosure({ criteria, inputs }, file) {
  const declared = new Set(criteria.map(criterionIdentity));
  return inputs.flatMap((input) => input.states).flatMap((state) => closureProblems(state, declared)
    .map(({ problem, criterion }) => create({
      code: "SPEC-7", severity: "error", file, line: state.line,
      message: text("artifactSpec7Message", problem, stateIdentity(state), criterion),
      remediation: text("artifactSpec7Remediation"),
      example: text("artifactSpec7Example"),
    })));
}

const premiseFinding = (file, premise, problem, otherLine) => create({
  code: "SPEC-8", severity: "error", file, line: premise.line, task: premise.id,
  message: text("artifactSpec8Message", problem, premise.id, otherLine),
  remediation: text("artifactSpec8Remediation"),
  example: text("artifactSpec8Example"),
});

// SPEC-8: each premise has its own number and says what must be measured.
function checkPremises({ premises }, file) {
  const firstLines = new Map();
  const findings = [];
  for (const premise of premises) {
    const firstLine = firstLines.get(premise.number);
    if (firstLine) findings.push(premiseFinding(file, premise, "repeated", firstLine));
    else firstLines.set(premise.number, premise.line);
    if (!HAS_CONTENT.test(premise.body)) findings.push(premiseFinding(file, premise, "empty"));
  }
  return findings;
}

// The spec format version, one warning at most, always last. Below 2 (0 and 1, Q-5), SPEC-9: the
// inventory and the premises were not checked. Above 2, SPEC-10: a version this runtime does not
// know is checked as format 2, and the reader is told.
function checkVersion({ format }, file) {
  if (format.version < 2) {
    return [create({
      code: "SPEC-9", severity: "warning", file,
      message: text("artifactSpec9Message"),
      remediation: text("artifactSpec9Remediation"),
      example: text("artifactSpec9Example"),
    })];
  }
  if (format.version === 2) return [];

  return [create({
    code: "SPEC-10", severity: "warning", file,
    message: text("artifactSpec10Message", format.version),
    remediation: text("artifactSpec10Remediation"),
    example: text("artifactSpec10Example"),
  })];
}

// SPEC-4 — buraco na numeração. Aviso, não erro: numerar com folga é escolha de quem escreve, mas
// buraco costuma ser critério apagado sem renumerar — e aí a citação aponta para o nada.
function checkNumbering(parsed, file) {
  const numeros = [...new Set(parsed.criteria.map((criterio) => criterio.number))].sort((a, b) => a - b);
  if (!numeros.length) return [];

  const faltando = [];
  for (let esperado = numeros[0]; esperado < numeros[numeros.length - 1]; esperado += 1) {
    if (!numeros.includes(esperado)) faltando.push(`CA-${esperado}`);
  }
  if (!faltando.length) return [];

  return [create({
    code: "SPEC-4", severity: "warning", file, line: parsed.criteria[0].line,
    message: text("artifactSpec4Message", faltando),
    remediation: text("artifactSpec4Remediation"),
    example: text("artifactSpec4Example"),
  })];
}
