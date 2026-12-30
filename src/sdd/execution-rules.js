// Rules over the parsed execution log (DT-2 of task-progress-log). Pure: they receive the parse of the
// log and of the plan, and return findings.
//
// The trigger is the log's own marker, never the plan's format: `EXEC-1..4` run only when the log
// declares `mgr-execution-format: 1` or `2`. A log without the marker, or with a malformed one (the parser
// does not recognize it), produces nothing, because it never promised the records (E-13).
//
// `EXEC-0` is the only rule about reading (Q-1): a log that exists and cannot be read is a warning
// with its path and state. It is not exempt from `--strict`, because it is a read failure and not a
// legacy format. An absent log produces nothing.
import { create } from "./findings.js";
import { MEASURED_FORMAT } from "./execution-parser.js";
import { UNREADABLE_STATES } from "./local-copy.js";
import { STATUS_DONE } from "./plan-parser.js";
import { text } from "../core/ui-text.js";

// The log states in which it cannot be read (Q-1): `EXEC-0` here, and the `execution-unreadable` refusal of
// `spec done` (`plan-progress.js`), read this single list, which lives with the reader (`local-copy.js`).
export { UNREADABLE_STATES };
const SUPPORTED_VERSIONS = Object.freeze([1, 2]);
const REVIEW_KINDS = ["independent", "degraded"];
// The code of a task with no cost row at all, next to the row problems of the parser (`ROW_PROBLEM_CODES`):
// together, every code `EXEC-3` names.
export const MISSING_COST_ROW = "missing";

const isMarked = (execParsed) => Boolean(execParsed?.declared) && SUPPORTED_VERSIONS.includes(execParsed.version);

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
// one, because a row of the task in another shape is itself the error. The remediation and the example
// name the columns of the log's own format: 8 in format 1, 10 in format 2 (DT-10).
function checkCost(execParsed, task, file) {
  const rowProblems = execParsed.problems.filter((problem) => problem.task === task.id);
  const hasValidRow = execParsed.costRows.some((row) => row.task === task.id);
  const reported = rowProblems.length || hasValidRow
    ? rowProblems
    : [{ code: MISSING_COST_ROW, line: null }];
  const format2 = execParsed.version === MEASURED_FORMAT;
  return reported.map((problem) => create({
    code: "EXEC-3", severity: "error", file, line: problem.line, task: task.id,
    message: text("artifactExec3Message", task.id, problem.code, problem.line, { expected: problem.expected }),
    remediation: text(format2 ? "artifactExec3Format2Remediation" : "artifactExec3Remediation"),
    example: text(format2 ? "artifactExec3Format2Example" : "artifactExec3Example"),
  }));
}

// EXEC-4 (DT-10). A format 1 row kept in a format 2 log satisfies `EXEC-3` and is a warning: its number is
// the final context, not the consumption. The example is the conforming 10-column row.
function checkLegacyCost(execParsed, task, file) {
  return execParsed.costRows
    .filter((row) => row.task === task.id && row.legacy === true)
    .map((row) => create({
      code: "EXEC-4", severity: "warning", file, line: row.line, task: task.id,
      message: text("artifactExec4Message", task.id),
      remediation: text("artifactExec4Remediation"),
      example: text("artifactExec4Example"),
    }));
}

export function check(execParsed, planParsed, file, { readState } = {}) {
  if (UNREADABLE_STATES.includes(readState)) return [unreadable(file, readState)];
  if (!isMarked(execParsed)) return [];
  return planParsed.tasks
    .filter((task) => task.status === STATUS_DONE)
    .flatMap((task) => [
      ...checkBlock(execParsed, task, file),
      ...checkCost(execParsed, task, file),
      ...checkLegacyCost(execParsed, task, file),
    ]);
}
