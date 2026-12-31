// Rules over the parsed execution log (DT-2 of task-progress-log). Pure: they receive the parse of the
// log and of the plan, and return findings.
//
// The trigger is the log's own marker, never the plan's format: `EXEC-1..4` run only when the log
// declares `mgr-execution-format: 1`, `2` or `3`. A log without the marker, or with a malformed one (the parser
// does not recognize it), produces nothing, because it never promised the records (E-13).
//
// `EXEC-0` is the only rule about reading (Q-1): a log that exists and cannot be read is a warning
// with its path and state. It is not exempt from `--strict`, because it is a read failure and not a
// legacy format. An absent log produces nothing.
//
// Format 3 (D-1 to D-5 of continuidade-de-sessao): a task without risk may register `review: block`; a task of
// risk registers its own review (`independent` or `degraded`). `EXEC-5` checks the record of each block whose
// tasks are all `done`.
import { create } from "./findings.js";
import { BLOCK_RECORD_FORMAT, MEASURED_FORMATS } from "./execution-parser.js";
import { UNREADABLE_STATES } from "./local-copy.js";
import { STATUS_DONE, closedBlocks } from "./plan-parser.js";
import { riskReasons } from "./risk-values.js";
import { text } from "../core/ui-text.js";

// The log states in which it cannot be read (Q-1): `EXEC-0` here, and the `execution-unreadable` refusal of
// `spec done` (`plan-progress.js`), read this single list, which lives with the reader (`local-copy.js`).
export { UNREADABLE_STATES };
const SUPPORTED_VERSIONS = Object.freeze([1, 2, 3]);
const REVIEW_KINDS = ["independent", "degraded"];
// The review of a task that is reviewed with its block, in format 3 (D-5): the review itself is in the block record.
const BLOCK_REVIEW = "block";
// The problems a block record can have (D-2), declared once: the text layer gives a sentence to each.
export const RECORD_PROBLEM = Object.freeze({
  missing: "missing",
  repeated: "repeated",
  reviewInvalid: "review-invalid",
  degradedWithoutReason: "degraded-without-reason",
  summaryEmpty: "summary-empty",
  openInvalid: "open-invalid",
  outsideListInvalid: "outside-list-invalid",
  reviewRepeated: "review-repeated",
  summaryRepeated: "summary-repeated",
  openRepeated: "open-repeated",
  outsideListRepeated: "outside-list-repeated",
});
// The problem of each field of the record (D-2) written more than once: its two values can disagree.
const REPEATED_FIELD = Object.freeze({
  review: RECORD_PROBLEM.reviewRepeated,
  summary: RECORD_PROBLEM.summaryRepeated,
  open: RECORD_PROBLEM.openRepeated,
  outside_list: RECORD_PROBLEM.outsideListRepeated,
});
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

// EXEC-2 in format 3 (D-4, D-5). A review of the task's own is accepted in any task, since it is stricter than the
// review of the block; `block` is accepted only in a task without risk, and the refusal says why the task is of risk.
function checkFormat3Review(block, task, file) {
  const kind = firstToken(block.fields.review);
  if (REVIEW_KINDS.includes(kind)) return [];
  const reasons = riskReasons(task);
  if (reasons.length > 0) {
    return [create({
      code: "EXEC-2", severity: "error", file, line: block.line, task: task.id,
      message: text("artifactExec2RiskMessage", task.id, reasons),
      remediation: text("artifactExec2RiskRemediation"),
      example: text("artifactExec2RiskExample"),
    })];
  }
  if (kind === BLOCK_REVIEW) return [];
  return [create({
    code: "EXEC-2", severity: "error", file, line: block.line, task: task.id,
    message: text("artifactExec2Format3Message", task.id),
    remediation: text("artifactExec2Format3Remediation"),
    example: text("artifactExec2Format3Example"),
  })];
}

// The texts of EXEC-1. In format 3 the message is also shown by the refusal of `spec done`, when the task is still
// open on disk, and the example teaches the review that this task takes (D-5).
function missingBlockKeys(version, task) {
  if (version !== BLOCK_RECORD_FORMAT) return { messageKey: "artifactExec1Message", exampleKey: "artifactExec1Example" };
  const exampleKey = riskReasons(task).length > 0 ? "artifactExec1RiskExample" : "artifactExec1Format3Example";
  return { messageKey: "artifactExec1Format3Message", exampleKey };
}

// EXEC-1 and EXEC-2. The first block of a task is the one judged, as the parser keeps the first value
// of a repeated field.
function checkBlock(execParsed, task, file) {
  const block = execParsed.blocks.find((candidate) => candidate.task === task.id);
  if (!block) {
    const keys = missingBlockKeys(execParsed.version, task);
    return [create({
      code: "EXEC-1", severity: "error", file, task: task.id,
      message: text(keys.messageKey, task.id),
      remediation: text("artifactExec1Remediation"),
      example: text(keys.exampleKey),
    })];
  }
  if (execParsed.version === BLOCK_RECORD_FORMAT) return checkFormat3Review(block, task, file);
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
// name the columns of the log's own format: 8 in format 1, 10 in formats 2 and 3 (DT-10, D-1).
function checkCost(execParsed, task, file) {
  const rowProblems = execParsed.problems.filter((problem) => problem.task === task.id);
  const hasValidRow = execParsed.costRows.some((row) => row.task === task.id);
  const reported = rowProblems.length || hasValidRow
    ? rowProblems
    : [{ code: MISSING_COST_ROW, line: null }];
  const measured = MEASURED_FORMATS.includes(execParsed.version);
  return reported.map((problem) => create({
    code: "EXEC-3", severity: "error", file, line: problem.line, task: task.id,
    message: text("artifactExec3Message", task.id, problem.code, problem.line, { expected: problem.expected }),
    remediation: text(measured ? "artifactExec3Format2Remediation" : "artifactExec3Remediation"),
    example: text(measured ? "artifactExec3Format2Example" : "artifactExec3Example"),
  }));
}

// EXEC-4 (DT-10). A format 1 row kept in a format 2 or 3 log satisfies `EXEC-3` and is a warning: its number is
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

const isCount = (value) => /^\d+$/.test(value ?? "");
// The reason of `degraded` is what follows the word, once the separators are dropped (D-2).
const reviewReason = (review) => String(review ?? "").trim().slice(firstToken(review).length).replace(/^[\s·—–:,.;-]+/, "").trim();

// The problems of a block record, in the order of D-2. A missing record has no other problem to report.
function recordProblems(record) {
  if (!record) return [RECORD_PROBLEM.missing];
  const { fields } = record;
  const kind = firstToken(fields.review);
  const problems = [];
  if (!REVIEW_KINDS.includes(kind)) problems.push(RECORD_PROBLEM.reviewInvalid);
  if (kind === "degraded" && reviewReason(fields.review) === "") problems.push(RECORD_PROBLEM.degradedWithoutReason);
  if (String(fields.summary ?? "").trim() === "") problems.push(RECORD_PROBLEM.summaryEmpty);
  if (!isCount(fields.open)) problems.push(RECORD_PROBLEM.openInvalid);
  if (!isCount(fields.outside_list)) problems.push(RECORD_PROBLEM.outsideListInvalid);
  const repeated = Object.keys(REPEATED_FIELD).filter((name) => record.repeatedFields.includes(name));
  return [...problems, ...repeated.map((name) => REPEATED_FIELD[name])];
}

// EXEC-5 (D-2, D-3). One finding per problem of the record of a priority whose tasks are all `done`. The finding
// names the block (`P<n>`), because `create` has fixed fields and the locator printed is the block's. A second
// record of the same block is a problem too: two records can disagree about what stayed open.
function checkRecord(execParsed, block, file) {
  const [record, repeated] = execParsed.blockRecords.filter((candidate) => candidate.block === block);
  const located = [
    ...recordProblems(record).map((problem) => ({ problem, line: record ? record.line : null })),
    ...(repeated ? [{ problem: RECORD_PROBLEM.repeated, line: repeated.line }] : []),
  ];
  return located.map(({ problem, line }) => create({
    code: "EXEC-5", severity: "error", file, line, task: block,
    message: text("artifactExec5Message", block, problem),
    remediation: text("artifactExec5Remediation"),
    example: text("artifactExec5Example"),
  }));
}

export function check(execParsed, planParsed, file, { readState } = {}) {
  if (UNREADABLE_STATES.includes(readState)) return [unreadable(file, readState)];
  if (!isMarked(execParsed)) return [];
  const taskFindings = planParsed.tasks
    .filter((task) => task.status === STATUS_DONE)
    .flatMap((task) => [
      ...checkBlock(execParsed, task, file),
      ...checkCost(execParsed, task, file),
      ...checkLegacyCost(execParsed, task, file),
    ]);
  if (execParsed.version !== BLOCK_RECORD_FORMAT) return taskFindings;
  const recordFindings = closedBlocks(planParsed.tasks).flatMap((block) => checkRecord(execParsed, block, file));
  return [...taskFindings, ...recordFindings];
}
