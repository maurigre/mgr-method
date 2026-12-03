// Rules over the parsed execution log (DT-2 of task-progress-log). Pure: they receive the parse of the
// log and of the plan, and return findings.
//
// The trigger is the log's own marker, never the plan's format: `EXEC-1..3` run only when the log
// declares `mgr-execution-format: 1`. A log without the marker, or with a malformed one (the parser
// does not recognize it), produces nothing, because it never promised the records (E-13).
//
// `EXEC-0` is the only rule about reading (Q-1): a log that exists and cannot be read is a warning
// with its path and state. It is not exempt from `--strict`, because it is a read failure and not a
// legacy format. An absent log produces nothing.
import { create } from "./findings.js";
import { UNREADABLE_STATES } from "./local-copy.js";
import { STATUS_DONE } from "./plan-parser.js";
import { text } from "../core/ui-text.js";

// The log states in which it cannot be read (Q-1): `EXEC-0` here, and the `execution-unreadable` refusal of
// `spec done` (`plan-progress.js`), read this single list, which lives with the reader (`local-copy.js`).
export { UNREADABLE_STATES };
const SUPPORTED_VERSION = 1;
const REVIEW_KINDS = ["independent", "degraded"];
// The code of a task with no cost row at all, next to the row problems of the parser (`ROW_PROBLEM_CODES`):
// together, every code `EXEC-3` names.
export const MISSING_COST_ROW = "missing";

const isMarked = (execParsed) => Boolean(execParsed?.declared) && execParsed.version === SUPPORTED_VERSION;

const firstToken = (value) => String(value ?? "").trim().split(/\s+/)[0];

function unreadable(file, state) {
  return create({
    code: "EXEC-0", severity: "warning", file,
    message: text("artifactExec0Message", file, state),
    remediation: text("artifactExec0Remediation"),
    example: text("artifactExec0Example"),
  });
}

// EXEC-1 and EXEC-2. The first block of a task is the one judged, as the parser keeps the first value
// of a repeated field.
function checkBlock(execParsed, task, file) {
  const block = execParsed.blocks.find((candidate) => candidate.task === task.id);
  if (!block) {
    return [create({
      code: "EXEC-1", severity: "error", file, task: task.id,
      message: text("artifactExec1Message", task.id),
      remediation: text("artifactExec1Remediation"),
      example: text("artifactExec1Example"),
    })];
  }
  if (REVIEW_KINDS.includes(firstToken(block.fields.review))) return [];
  return [create({
    code: "EXEC-2", severity: "error", file, line: block.line, task: task.id,
    message: text("artifactExec2Message", task.id),
    remediation: text("artifactExec2Remediation"),
    example: text("artifactExec2Example"),
  })];
}

// EXEC-3. A row matches a task only by its exact `taskId`: the range row (`P1.2 a P1.5`) keeps its
// literal cell and covers no task. Every malformed row of the task is reported, even next to a valid
// one, because a row of the task in another shape is itself the error.
function checkCost(execParsed, task, file) {
  const rowProblems = execParsed.problems.filter((problem) => problem.task === task.id);
  const hasValidRow = execParsed.costRows.some((row) => row.task === task.id);
  const reported = rowProblems.length || hasValidRow
    ? rowProblems
    : [{ code: MISSING_COST_ROW, line: null }];
  return reported.map((problem) => create({
    code: "EXEC-3", severity: "error", file, line: problem.line, task: task.id,
    message: text("artifactExec3Message", task.id, problem.code, problem.line),
    remediation: text("artifactExec3Remediation"),
    example: text("artifactExec3Example"),
  }));
}

export function check(execParsed, planParsed, file, { readState } = {}) {
  if (UNREADABLE_STATES.includes(readState)) return [unreadable(file, readState)];
  if (!isMarked(execParsed)) return [];
  return planParsed.tasks
    .filter((task) => task.status === STATUS_DONE)
    .flatMap((task) => [...checkBlock(execParsed, task, file), ...checkCost(execParsed, task, file)]);
}
