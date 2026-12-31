// Regras sobre o plano parseado (ADR-0012). Puras: recebem o parse, devolvem findings.
//
// Duas famílias, e a distinção é o que protege quem já tem plano escrito:
//
//   CONSISTÊNCIA (PLAN-1, PLAN-2, PLAN-3, PLAN-6, PLAN-7, PLAN-12, PLAN-13, PLAN-14) — rodam SEMPRE, sobre os campos que existirem
//   (a PLAN-7, sobre o bloco de progresso, só quando o bloco existe). Um plano
//   legado que declare `depends_on` ganha verificação de dependência de graça, sem migrar nada.
//
//   PRESENÇA (PLAN-4) — só rodam com o marcador de formato. Sem ele, exigir campo seria acusar
//   ausência de algo que o autor nunca prometeu: 3 dos 9 planos em disco são mistos e nenhum tem
//   `done_when`; inferir formato os reprovaria 35 vezes.
import { create } from "./findings.js";
import { STATUS_VALUES, priorityLevel, progressItems, repeatedTasks } from "./plan-parser.js";
import { DETERMINED_VALUES } from "./determined-values.js";
import { RISK_VALUES } from "./risk-values.js";
import { text } from "../core/ui-text.js";

const MAX_FILES = 3;

// Em plano LEGADO o achado de consistência sai como AVISO, nunca como erro: a RN-2 promete que
// formato antigo degrada com warning, e o README repete a promessa. Mas a regra continua RODANDO
// — o autor vê a dependência quebrada, só não é reprovado por ela. Desligar a checagem perderia
// os 31 `depends_on` que os planos mistos já declaram.
const severidade = (parsed) => (parsed.format.declared ? "error" : "warning");

export function checkConsistency(parsed, file) {
  const findings = [];
  const gravidade = severidade(parsed);
  const ids = new Set(parsed.tasks.map((task) => task.id));

  for (const task of parsed.tasks) {
    // PLAN-1 — dependência apontando para task que não existe.
    for (const dependencia of task.dependsOn) {
      if (ids.has(dependencia)) continue;
      findings.push(create({
        code: "PLAN-1", severity: gravidade, file, line: task.line, task: task.id,
        message: text("artifactPlan1Message", dependencia),
        remediation: text("artifactPlan1Remediation", dependencia, [...ids]),
        example: text("artifactPlan1Example"),
      }));
    }

    // PLAN-3 — granularity: a task that touches more than 3 files asks for a check. Always a WARNING, with or
    // without the marker (CA-38): the number of files does not prove that the task holds two behaviours.
    if (task.files.length > MAX_FILES) {
      findings.push(create({
        code: "PLAN-3", severity: "warning", file, line: task.line, task: task.id,
        message: text("artifactPlan3Message", task.files.length, MAX_FILES),
        remediation: text("artifactPlan3Remediation"),
        example: text("artifactPlan3Example"),
      }));
    }
  }

  findings.push(...detectCycles(parsed, file, gravidade));
  findings.push(...checkStatus(parsed, file));
  findings.push(...checkDuplicates(parsed, file, gravidade));
  findings.push(...checkProgress(parsed, file, gravidade));
  findings.push(...checkDetermined(parsed, file, gravidade));
  findings.push(...checkRisk(parsed, file, gravidade));
  return findings;
}

// PLAN-13 — `determined` declared with a value outside the closed vocabulary (DT-5). The field is
// optional: a plan without it has no finding. Severity follows the plan marker, like the rest of the family.
function checkDetermined(parsed, file, severity) {
  return checkClosedField(parsed, file, severity, {
    field: "determined", values: DETERMINED_VALUES, code: "PLAN-13", prefix: "artifactPlan13",
  });
}

// PLAN-14 — `risk` declared with a value outside the closed vocabulary (D-4). Same shape as PLAN-13: optional
// field, severity follows the plan marker.
function checkRisk(parsed, file, severity) {
  return checkClosedField(parsed, file, severity, {
    field: "risk", values: RISK_VALUES, code: "PLAN-14", prefix: "artifactPlan14",
  });
}

// The one body behind PLAN-13 and PLAN-14 (QUAL-6): a declared field whose value leaves its closed vocabulary.
function checkClosedField(parsed, file, severity, { field, values, code, prefix }) {
  const declared = `${field}Declared`;
  return parsed.tasks
    .filter((task) => task[declared] && !values.includes(task[field]))
    .map((task) => create({
      code, severity, file, line: task.line, task: task.id,
      message: text(`${prefix}Message`, task[field], values),
      remediation: text(`${prefix}Remediation`, values),
      example: text(`${prefix}Example`),
    }));
}

// PLAN-12 — a task ID written more than once (R3-P5 of the external review, class C3). The ID is the identity
// of a task (ADR-0012): with two headers for one ID, `depends_on`, `spec next` and `spec done` each pick one,
// and the progress block cannot be derived. One finding per repeated ID, at its second header.
function checkDuplicates(parsed, file, severity) {
  return repeatedTasks(parsed.tasks).map(({ id, line, firstLine }) => create({
    code: "PLAN-12", severity, file, line, task: id,
    message: text("artifactPlan12Message", id, firstLine),
    remediation: text("artifactPlan12Remediation"),
    example: text("artifactPlan12Example"),
  }));
}

// PLAN-7 — the progress block diverges from the status (RN-19; DT-1 of task-progress-log). Runs only when
// the block exists: a plan without it changes nothing. A mark that differs from the status, a task
// missing from the block, a line for a task that does not exist and a task listed twice (R1-P5) are all
// divergence.
function checkProgress(parsed, file, severity) {
  const { progress } = parsed;
  if (!progress?.present) return [];
  const expected = new Map(progressItems(parsed.tasks).map((item) => [item.id, item.done]));
  const listedIds = new Set();
  const divergent = new Set(progress.closed ? [] : expected.keys());
  for (const item of progress.items) {
    if (listedIds.has(item.id) || expected.get(item.id) !== item.done) divergent.add(item.id);
    listedIds.add(item.id);
  }
  for (const id of expected.keys()) if (!listedIds.has(id)) divergent.add(id);
  if (divergent.size === 0) return [];
  return [create({
    code: "PLAN-7", severity, file, line: progress.line,
    message: text("artifactPlan7Message", [...divergent]),
    remediation: text("artifactPlan7Remediation"),
    example: text("artifactPlan7Example"),
  })];
}

// PLAN-2 — ciclo no DAG, inclusive indireto (A→B→C→A). Busca em profundidade com pilha.
function detectCycles(parsed, file, gravidade) {
  const porId = new Map(parsed.tasks.map((task) => [task.id, task]));
  const estado = new Map();
  const findings = [];
  const relatados = new Set();

  const visitar = (id, caminho) => {
    if (estado.get(id) === "pronto") return;
    if (estado.get(id) === "visitando") {
      const inicio = caminho.indexOf(id);
      const ciclo = [...caminho.slice(inicio), id];
      const chave = [...ciclo].sort().join(">");
      if (relatados.has(chave)) return;
      relatados.add(chave);
      const task = porId.get(id);
      findings.push(create({
        code: "PLAN-2", severity: gravidade, file, line: task ? task.line : null, task: id,
        message: text("artifactPlan2Message", ciclo),
        remediation: text("artifactPlan2Remediation"),
        example: text("artifactPlan2Example"),
      }));
      return;
    }
    estado.set(id, "visitando");
    for (const dependencia of porId.get(id)?.dependsOn || []) {
      if (porId.has(dependencia)) visitar(dependencia, [...caminho, id]);
    }
    estado.set(id, "pronto");
  };

  for (const task of parsed.tasks) visitar(task.id, []);
  return findings;
}

// PRESENÇA e ORDEM. `PLAN-0` avisa que o formato não foi declarado; `PLAN-4` só roda quando foi.
export function checkPresence(parsed, file) {
  const findings = [];

  if (!parsed.format.declared) {
    findings.push(create({
      code: "PLAN-0", severity: "warning", file,
      message: text("artifactPlan0Message"),
      remediation: text("artifactPlan0Remediation"),
      example: text("artifactPlan0Example"),
    }));
    return findings;
  }

  for (const task of parsed.tasks) {
    const faltando = [];
    if (!task.doneWhen) faltando.push("done_when");
    if (!task.artifact) faltando.push("artifact");
    if (!faltando.length) continue;
    findings.push(create({
      code: "PLAN-4", severity: "error", file, line: task.line, task: task.id,
      message: text("artifactPlan4Message", faltando),
      remediation: text("artifactPlan4Remediation"),
      example: text("artifactPlan4Example"),
    }));
  }

  findings.push(...checkPriorityOrder(parsed, file));
  return findings;
}

// PLAN-6 — `status` fora do vocabulário fechado (ADR-0014). Família CONSISTÊNCIA, e não presença:
// ela julga um campo que EXISTE, em vez de cobrar um que falta. Por isso roda também em plano
// legado, que é onde um `status` escrito à mão tem mais chance de sair errado.
//
// Aviso SEMPRE, e não `gravidade`: o campo é novo, e nenhum plano escrito antes dele existir pode
// ser reprovado por causa dele — nem quando declara o formato.
//
// Ignorar o valor errado em silêncio faria o `mgr spec next` responder errado sem ninguém saber —
// que é a forma do defeito que a fatia 2 encontrou no marcador dentro de bloco cercado. O valor
// inválido já falha para o lado seguro (nunca conta como `done`); esta regra faz o autor VER.
function checkStatus(parsed, file) {
  return parsed.tasks
    .filter((task) => !STATUS_VALUES.includes(task.status))
    .map((task) => create({
      code: "PLAN-6", severity: "warning", file, line: task.line, task: task.id,
      message: text("artifactPlan6Message", task.status, STATUS_VALUES),
      remediation: text("artifactPlan6Remediation", STATUS_VALUES),
      example: text("artifactPlan6Example"),
    }));
}

// PLAN-5 — dependência fora de ordem de prioridade. Warning: às vezes é intencional, e reprovar
// julgamento de sequência seria decidir por quem planejou.
function checkPriorityOrder(parsed, file) {
  const porId = new Map(parsed.tasks.map((task) => [task.id, task]));
  const findings = [];

  for (const task of parsed.tasks) {
    for (const dependencia of task.dependsOn) {
      if (!porId.has(dependencia)) continue;
      if (!(priorityLevel(task.id) < priorityLevel(dependencia))) continue;
      findings.push(create({
        code: "PLAN-5", severity: "warning", file, line: task.line, task: task.id,
        message: text("artifactPlan5Message", priorityLevel(task.id), dependencia, priorityLevel(dependencia)),
        remediation: text("artifactPlan5Remediation"),
        example: text("artifactPlan5Example"),
      }));
    }
  }
  return findings;
}

// Tudo junto, na ordem em que a borda consome.
export const check = (parsed, file) => [...checkConsistency(parsed, file), ...checkPresence(parsed, file)];
