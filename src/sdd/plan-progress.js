// `spec done` and `spec progress` (RN-19; DT-1, DT-3 of task-progress-log). This part is pure: the text of
// the plan goes in, the decision and the new text come out. Reading the disk comes later, in the same module,
// in the mold of `archive.js` (`decide` pure, `planArchive`/`applyArchive` with the IO); the write goes through
// the shared replacement of `replace-file.js`.
//
// The `status` of each task is the single source; the progress block is derived from it and is never
// edited by itself. Both edits are made on the lines of the text as they are: everything outside the
// status line and the block stays byte for byte.
import { Buffer } from "node:buffer";
import path from "node:path";
import { InvariantError, UsageError } from "../core/errors.js";
import { FENCE, markdownLines, rawMarkdownLines, withoutCr, withoutEveryCr } from "../core/markdown.js";
import { findBorders, locateBlock } from "../install/managed-block.js";
import { FIELD, FORMAT_MARKER, PLAN_FILE, PROGRESS_BORDERS, PROGRESS_CLOSE, PROGRESS_OPEN, STATUS_DONE, insideProgress, blockName, closedBlocks, parse, progressItems, repeatedTasks } from "./plan-parser.js";
import { DISK_QUERIES, readState } from "./local-copy.js";
import { replaceFile } from "./replace-file.js";
import { ARCHIVE_DIR, SPECS_DIR, featureEntries } from "./artifacts.js";
import { EXECUTION_FILE, readLog } from "./execution-validator.js";
import { BLOCK_RECORD_FORMAT, parse as parseLog } from "./execution-parser.js";
import { UNREADABLE_STATES, check } from "./execution-rules.js";

// Stable refusal codes: data, the same in every language (the command maps each one to a message key).
export const REASONS = Object.freeze({
  noPlan: "no-plan",
  unknownTask: "unknown-task",
  dependencyOpen: "dependency-open",
  executionFindings: "execution-findings",
  executionUnreadable: "execution-unreadable",
  notARegularFile: "not-a-regular-file",
  noPermission: "no-permission",
  planChanged: "plan-changed",
  writeFailed: "write-failed",
  blockUnclosed: "progress-block-unclosed",
  planNotUtf8: "plan-not-utf8",
  taskDuplicated: "task-duplicated",
  blockMalformed: "progress-block-malformed",
  blockFenced: "progress-block-fenced",
});

const TITLE = /^#\s/;
const STATUS_KEY = "status";

// The block as lines, borders included: the form `locateBlock` takes.
export function renderProgress(items) {
  const lines = items.map((item) => `- [${item.done ? "x" : " "}] ${item.id} — ${item.title}`);
  return [PROGRESS_OPEN, ...lines, PROGRESS_CLOSE];
}

// New lines take the line ending the file already uses. Inserting after the last line of a file with no
// final line break gives that line its break, and the new last line goes without one, as the file was.
function insertLines(lines, at, newLines, cr) {
  const ended = newLines.map((line) => line + cr);
  if (at === lines.length) {
    lines[at - 1] += cr;
    ended[ended.length - 1] = newLines[newLines.length - 1];
  }
  lines.splice(at, 0, ...ended);
}

// The lines of the task: from its header to the next task header, as the parser reads them.
function taskRange(parsed, taskId, lineCount) {
  const index = parsed.tasks.findIndex((task) => task.id === taskId);
  const start = parsed.tasks[index].line - 1;
  const next = parsed.tasks[index + 1];
  return { start, end: next ? next.line - 1 : lineCount };
}

// The status line becomes `done`, or a status line is added after the last field of the task. The last
// status line is the one replaced, because it is the one the parser keeps. The lines are searched with the
// fenced blocks blanked, no final `\r` and the progress block skipped, as the parser searches them; the line
// that is rewritten keeps its own ending.
function markStatus(lines, visible, searched, parsed, taskId, cr) {
  const { start, end } = taskRange(parsed, taskId, lines.length);
  let lastField = start;
  let statusLine = -1;
  for (let index = start + 1; index < end; index += 1) {
    if (insideProgress(parsed.progress, index)) continue;
    const field = searched[index].match(FIELD);
    if (!field) continue;
    lastField = index;
    if (field[1] === STATUS_KEY) statusLine = index;
  }
  if (statusLine === -1) {
    insertLines(lines, lastField + 1, [`- **${STATUS_KEY}:** ${STATUS_DONE}`], cr);
    visible.splice(lastField + 1, 0, "");
    searched.splice(lastField + 1, 0, "");
    return;
  }
  const line = searched[statusLine];
  const value = line.match(FIELD)[2];
  if (value.trim() === STATUS_DONE) return;
  lines[statusLine] = line.slice(0, line.length - value.length) + STATUS_DONE + lines[statusLine].slice(line.length);
}

// Where a new block is born (DT-1): right after the `# ` title; without a title, right after the format
// marker; without both, at the top.
function birthLine(searched) {
  const title = searched.findIndex((line) => TITLE.test(line));
  if (title !== -1) return title + 1;
  const marker = searched.findIndex((line) => FORMAT_MARKER.test(line));
  return marker + 1;
}

// The block is regenerated in place, or created. A block opened and never closed is refused before this
// (`blockUnclosed`, R1-P6) by the same `locateBlock` call, so the `managedBlockNoClosingLine` it throws is not
// reached from the commands.
function placeBlock(lines, visible, searched, block, cr, file) {
  const position = locateBlock(visible, block, file);
  if (position.found) {
    const closing = lines[position.end];
    const ended = block.map((line) => line + cr);
    ended[ended.length - 1] = block[block.length - 1] + closing.slice(withoutCr(closing).length);
    lines.splice(position.start, position.end - position.start + 1, ...ended);
    return;
  }
  const at = birthLine(searched);
  const before = at > 0 ? [""] : [];
  const after = at < lines.length && withoutEveryCr(lines[at]) !== "" ? [""] : [];
  insertLines(lines, at, [...before, ...block, ...after], cr);
}

// One pass over the lines: an optional edit of the status, then the block derived from `tasks`.
function rewrite(text, tasks, file, editStatus = () => {}) {
  const cr = text.includes("\r\n") ? "\r" : "";
  const lines = text.split("\n");
  const visible = rawMarkdownLines(text, PROGRESS_BORDERS);
  const searched = markdownLines(text, PROGRESS_BORDERS);
  editStatus(lines, visible, searched, cr);
  placeBlock(lines, visible, searched, renderProgress(progressItems(tasks)), cr, file);
  return lines.join("\n");
}

const withTaskDone = (tasks, taskId) => tasks.map((task) => (task.id === taskId ? { ...task, status: STATUS_DONE } : task));

// The plan with `taskId` marked `done` and the block derived from the status. `parsed` is the parse of
// `text`, and the task exists in it.
export function markDone(text, parsed, taskId, { file = PLAN_FILE } = {}) {
  return rewrite(text, withTaskDone(parsed.tasks, taskId), file, (lines, visible, searched, cr) => markStatus(lines, visible, searched, parsed, taskId, cr));
}

// The plan with only the block regenerated from the status (`spec progress --write`).
export function regenerateProgress(text, parsed, { file = PLAN_FILE } = {}) {
  return rewrite(text, parsed.tasks, file);
}

// DT-4: the block of `taskId` is closed when every task with the same priority level is `done`, as `parsed`
// reads them. The block is named by its level, `P<n>`. An unknown task is a caller error, thrown: the
// answer would be about a block that the task is not in.
export function blockClosed(parsed, taskId) {
  if (!parsed.tasks.some((task) => task.id === taskId)) throw new InvariantError("specDoneUnknownTask", [taskId]);
  const block = blockName(taskId);
  return { closed: closedBlocks(parsed.tasks).includes(block), block };
}

// DT-4 of process-token-economy: the hand-off is due at the end of a block (`block-end`) and when the measured
// context reached the ceiling (`ceiling`), in this order. Only a `measured` context can reach the ceiling; any other
// state gives no reason. `block` is set only with `block-end`. `planText` must already carry the task marked `done`,
// so the block is judged on the status the command just wrote.
// DT-23: `endSession` is true at the ceiling, and at the end of a block whenever the context is not measured with
// an integer ceiling; a block end under a measured context below the ceiling keeps the session open.
export function handoffDecision({ planText, taskId, context }) {
  const { closed, block } = blockClosed(parse(planText), taskId);
  const measuredWithCeiling = context.state === "measured" && Number.isInteger(context.ceiling);
  const atCeiling = measuredWithCeiling && context.tokens >= context.ceiling;
  const reasons = [...(closed ? ["block-end"] : []), ...(atCeiling ? ["ceiling"] : [])];
  const endSession = atCeiling || (closed && !measuredWithCeiling);
  return { due: reasons.length > 0, reasons, endSession, ...(closed ? { block } : {}) };
}

function dependencyReasons(parsed, task) {
  const done = new Set(parsed.tasks.filter((other) => other.status === STATUS_DONE).map((other) => other.id));
  const open = task.dependsOn.filter((id) => !done.has(id));
  return open.length ? [{ code: REASONS.dependencyOpen, ids: open }] : [];
}

// DT-3 and Q-1: an unreadable log refuses; a readable one refuses with the `EXEC-*` codes of this task. The findings
// of its block count too (D-3): `EXEC-5` names the block `P<n>`, and it exists only when, with this task `done`, the whole
// block is. A warning (`EXEC-4`) never refuses.
const findingsOf = (execution, taskId) =>
  (execution.findings ?? []).filter((finding) =>
    finding.severity !== "warning" && (finding.task === taskId || finding.task === blockName(taskId)));

// In format 3 the findings go with the refusal: a task still open on disk has none of them in `spec validate`.
// The refusal of formats 1 and 2 stays as it was (CA-6).
const explainedFindings = (execution, taskId) =>
  (execution.version === BLOCK_RECORD_FORMAT ? { findings: findingsOf(execution, taskId) } : {});

function executionReasons(execution, taskId) {
  if (UNREADABLE_STATES.includes(execution.state)) {
    return [{ code: REASONS.executionUnreadable, file: execution.file, state: execution.state }];
  }
  const codes = [...new Set(findingsOf(execution, taskId).map((finding) => finding.code))].sort();
  return codes.length ? [{ code: REASONS.executionFindings, codes }] : [];
}

const refused = (reasons) => ({ outcome: "refused", reasons });

// A block opened and never closed: writing over it would duplicate the border. It is a refusal, never an
// exception, so `--json` answers it as any other (R1-P6 of the external review). The question goes to the
// writer's own `locateBlock`, over the same lines `rewrite` gives it, and it refuses a second opening too. The
// parser finds the borders with the same `findBorders` (R2-S1): a border ending in `\r\r\n` after the opening
// ends the search without closing the block, for the parser and the writer alike.
function unclosedReasons(text, file) {
  try {
    locateBlock(rawMarkdownLines(text, PROGRESS_BORDERS), PROGRESS_BORDERS, file);
    return [];
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    return [{ code: REASONS.blockUnclosed, file }];
  }
}

// A line that is a border followed by more than one `\r` neither opens nor closes a block, for the parser and the
// writer alike (R2-S1). In the place of the opening, a write would add a new block and leave that line, and the old
// block, in the plan. It is refused wherever it is outside a
// fenced example, as the unclosed block is (class C4 of the external review).
const nearBorder = (line) => withoutCr(line) !== withoutEveryCr(line) && PROGRESS_BORDERS.includes(withoutEveryCr(line));
function malformedReasons(text, file) {
  return rawMarkdownLines(text, PROGRESS_BORDERS).some(nearBorder) ? [{ code: REASONS.blockMalformed, file }] : [];
}

// The MGR never writes a fence inside the progress block (`renderProgress`), so a fence line between the borders
// is the person's text, or the border belongs to an example. The borders are the ones the parser finds; the fence
// lines are read from the original text, because `rawMarkdownLines` blanks the fences outside the copied block.
// Without both borders there is no block to check here.
function fencedReasons(text, file) {
  const { start, end } = findBorders(rawMarkdownLines(text, PROGRESS_BORDERS), PROGRESS_OPEN, PROGRESS_CLOSE);
  if (end === -1) return [];
  const inside = text.split("\n").slice(start + 1, end);
  return inside.some((line) => FENCE.test(line)) ? [{ code: REASONS.blockFenced, file }] : [];
}

// Every reason the block cannot be written over.
const blockReasons = (text, file) => [...unclosedReasons(text, file), ...malformedReasons(text, file), ...fencedReasons(text, file)];

// The decision of `spec done` over a plan already read as a regular file. `facts` is `{ taskId, text,
// parsed, execution: { state, file, version, findings } }`, where `version` is the format of the log and `findings`
// are the `EXEC-*` of the log with the target task treated as `done`. The refusal over a format 3 log carries them too. An unknown task is refused alone, as a precondition; the other refusals
// are reported at once, as in `archive.js`. With none, the task
// already `done` with the right block is `unchanged`, and anything else is `marked` with the new text.
export function decideDone({ taskId, text, parsed, execution, file = PLAN_FILE }) {
  const task = parsed.tasks.find((candidate) => candidate.id === taskId);
  if (!task) return refused([{ code: REASONS.unknownTask, task: taskId }]);
  const reasons = [...dependencyReasons(parsed, task), ...executionReasons(execution, taskId), ...blockReasons(text, file)];
  if (reasons.length) return { ...refused(reasons), ...explainedFindings(execution, taskId) };
  const marked = markDone(text, parsed, taskId, { file });
  return marked === text ? { outcome: "unchanged", reasons: [] } : { outcome: "marked", reasons: [], text: marked };
}

// ---- Disk (DT-7 IN-1). One read feeds the decision, and the write rereads before it replaces the plan.

// IN-1: each state of the plan on disk becomes a refusal, never an exception: one map, from the single
// vocabulary of the reader (`readState`).
const STATE_REFUSALS = Object.freeze({
  absent: REASONS.noPlan, "unexpected-type": REASONS.notARegularFile,
  "ancestor-swapped": REASONS.notARegularFile, "no-permission": REASONS.noPermission,
});

function refusal(code, slug, file) {
  return code === REASONS.noPlan ? { code, slug } : { code, file };
}

const SINGLE_SEGMENT = /^[^/\\]+$/;
const NEVER_A_FEATURE = Object.freeze([".", "..", ARCHIVE_DIR]);
const isFeatureSlug = (slug) => SINGLE_SEGMENT.test(slug) && !NEVER_A_FEATURE.includes(slug);

// The slug is checked by its form before anything is listed, so `..`, `a/b` and `archive` never become a path
// (SEC-1, SEC-2; E-3 of adverse-states-inventory). Then only a folder of `featureEntries` that is not a link is
// a feature. A `specs/` without permission is a refusal; one that is `ancestor-swapped` is not refused here,
// because the reader of each command reports that state.
export function slugRefusals(repo, slug) {
  const unknown = [{ code: REASONS.noPlan, slug }];
  if (!isFeatureSlug(slug)) return unknown;
  const features = featureEntries(repo);
  if (features.state === "no-permission") return [{ code: REASONS.noPermission, file: SPECS_DIR }];
  if (features.state === "ancestor-swapped") return [];
  return features.names.includes(slug) && !features.links.includes(slug) ? [] : unknown;
}

// The plan read by `readState`, as the log (P1.7) and the provenance: ancestors first, then the file without
// following a link, then the ancestors confirmed by identity, so a folder swapped in between is
// `not-a-regular-file` (DT-7 IN-1, `ancestor-swapped`) and one that lost its permission is `no-permission`
// (class C1 of the external review, reviews of P2.46 and P2.50). `reads` replaces the disk queries only in the
// tests.
export function readPlan(repo, slug, reads) {
  const refusals = slugRefusals(repo, slug);
  if (refusals.length) return { refused: refusals };
  const file = path.posix.join(SPECS_DIR, slug, PLAN_FILE);
  const read = readState(repo, file, { disk: reads });
  if (read.state !== "regular") return { refused: [refusal(STATE_REFUSALS[read.state], slug, file)] };
  const text = read.content.toString("utf8");
  return { file, ancestors: read.ancestors, original: read.content, text, parsed: parse(text) };
}

// Both commands write the plan from its text, so bytes that are not UTF-8 would come back as `EF BF BD`
// outside the edited lines (R2-P5 of the external review; CA-7). Such a plan is refused alone, before any
// check of its content, in both commands, with the file untouched; listing it without writing is not refused.
function encodingRefusals(plan) {
  return Buffer.from(plan.text, "utf8").equals(plan.original) ? [] : [{ code: REASONS.planNotUtf8, file: plan.file }];
}

// A task ID written twice makes the plan ambiguous for both commands: `spec done` marked one header and
// derived the block from both, and the block came out with two lines and `PLAN-7` (R3-P5, class C3). Such a
// plan is refused alone, after the encoding, before any other check of its content.
function duplicateRefusals(plan) {
  const ids = repeatedTasks(plan.parsed.tasks).map((repeated) => repeated.id).sort();
  return ids.length ? [{ code: REASONS.taskDuplicated, file: plan.file, ids }] : [];
}

// The plan can be written only when its bytes are UTF-8 (they come back as they are) and its task IDs are
// unique (otherwise the task to mark and the block are ambiguous).
function contentRefusals(plan) {
  const encoding = encodingRefusals(plan);
  return encoding.length ? encoding : duplicateRefusals(plan);
}

// The `EXEC-*` of the target task, with it treated as `done` (DT-3), from the same reading the validator does.
function executionFacts(repo, slug, parsed, taskId) {
  const file = path.posix.join(SPECS_DIR, slug, EXECUTION_FILE);
  const log = readLog(repo, file);
  const execParsed = parseLog(log.state === "regular" ? log.text : "");
  const plan = { ...parsed, tasks: withTaskDone(parsed.tasks, taskId) };
  return { state: log.state, file, version: execParsed.version, findings: check(execParsed, plan, file, { readState: log.state }) };
}

export function planDone(repo, slug, taskId, { reads = DISK_QUERIES } = {}) {
  const plan = readPlan(repo, slug, reads);
  if (plan.refused) return { outcome: "refused", task: taskId, reasons: plan.refused };
  const content = contentRefusals(plan);
  if (content.length) return { outcome: "refused", task: taskId, reasons: content };
  const execution = executionFacts(repo, slug, plan.parsed, taskId);
  const decision = decideDone({ taskId, text: plan.text, parsed: plan.parsed, execution, file: plan.file });
  if (decision.outcome !== "marked") return { ...decision, task: taskId, file: plan.file };
  return { outcome: "marked", task: taskId, reasons: [], file: plan.file, ancestors: plan.ancestors, original: plan.original, text: decision.text };
}

// `spec progress`: the list from the status, and with `write` the plan with the block regenerated.
export function planProgress(repo, slug, { write = false, reads = DISK_QUERIES } = {}) {
  const plan = readPlan(repo, slug, reads);
  if (plan.refused) return { outcome: "refused", reasons: plan.refused };
  const items = progressItems(plan.parsed.tasks);
  const result = { outcome: "listed", reasons: [], file: plan.file, items };
  if (!write) return result;
  const content = contentRefusals(plan);
  if (content.length) return { outcome: "refused", reasons: content };
  const blocked = blockReasons(plan.text, plan.file);
  if (blocked.length) return { outcome: "refused", reasons: blocked };
  const text = regenerateProgress(plan.text, plan.parsed, { file: plan.file });
  return { ...result, ancestors: plan.ancestors, original: plan.original, text, current: text === plan.text };
}

// The plan's refusal for each neutral cause of `replaceFile` (DT-4 of review-proof-by-hash).
const CAUSE_REFUSALS = Object.freeze({
  changed: REASONS.planChanged, "no-permission": REASONS.noPermission, "write-failed": REASONS.writeFailed,
});

// The single write of both commands, through the shared replacement of `replace-file.js` (DT-4):
// the reread, the comparison of the ancestors and the `rename` live there. `injected` passes through, only in
// the tests, to make the write or the reread fail.
function writePlan(repo, plan, injected = {}) {
  const replaced = replaceFile(repo, { file: plan.file, ancestors: plan.ancestors, original: { kind: "file", content: plan.original }, text: plan.text }, injected);
  if (replaced.outcome === "written") return { outcome: "written", file: plan.file };
  const reason = { code: CAUSE_REFUSALS[replaced.cause], file: plan.file };
  return { outcome: "refused", reasons: [replaced.error === undefined ? reason : { ...reason, error: replaced.error }] };
}

export const applyDone = writePlan;
export const applyProgress = writePlan;
