// `spec done` and `spec progress` (RN-19; DT-1, DT-3 of task-progress-log). This part is pure: the text of
// the plan goes in, the decision and the new text come out. Reading and writing the disk come later, in the
// same module, in the mold of `archive.js` (`decide` pure, `planArchive`/`applyArchive` with the IO).
//
// The `status` of each task is the single source; the progress block is derived from it and is never
// edited by itself. Both edits are made on the lines of the text as they are: everything outside the
// status line and the block stays byte for byte.
import { Buffer } from "node:buffer";
import { closeSync, fchmodSync, lstatSync, openSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { UsageError } from "../core/errors.js";
import { stripFencedBlocks } from "../core/markdown.js";
import { locateBlock, withoutCr } from "../install/managed-block.js";
import { FIELD, FORMAT_MARKER, PLAN_FILE, PROGRESS_CLOSE, PROGRESS_OPEN, STATUS_DONE, insideProgress, parse, progressItems, repeatedTasks } from "./plan-parser.js";
import { ACCESS_DENIED, DISK_QUERIES, ancestorsChange, lookupUnlessChanged, readLocalCopy, readState } from "./local-copy.js";
import { SPECS_DIR, slugs } from "./artifacts.js";
import { EXECUTION_FILE, readLog } from "./execution-validator.js";
import { parse as parseLog } from "./execution-parser.js";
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
// fenced blocks blanked and the progress block skipped, as the parser searches them.
function markStatus(lines, visible, parsed, taskId, cr) {
  const { start, end } = taskRange(parsed, taskId, lines.length);
  let lastField = start;
  let statusLine = -1;
  for (let index = start + 1; index < end; index += 1) {
    if (insideProgress(parsed.progress, index)) continue;
    const field = withoutCr(visible[index]).match(FIELD);
    if (!field) continue;
    lastField = index;
    if (field[1] === STATUS_KEY) statusLine = index;
  }
  if (statusLine === -1) {
    insertLines(lines, lastField + 1, [`- **${STATUS_KEY}:** ${STATUS_DONE}`], cr);
    visible.splice(lastField + 1, 0, "");
    return;
  }
  const line = withoutCr(lines[statusLine]);
  const value = line.match(FIELD)[2];
  if (value.trim() === STATUS_DONE) return;
  lines[statusLine] = line.slice(0, line.length - value.length) + STATUS_DONE + lines[statusLine].slice(line.length);
}

// Where a new block is born (DT-1): right after the `# ` title; without a title, right after the format
// marker; without both, at the top.
function birthLine(visible) {
  const title = visible.findIndex((line) => TITLE.test(withoutCr(line)));
  if (title !== -1) return title + 1;
  const marker = visible.findIndex((line) => FORMAT_MARKER.test(withoutCr(line)));
  return marker + 1;
}

// The block is regenerated in place, or created. A block opened and never closed is refused before this
// (`blockUnclosed`, R1-P6) by the same `locateBlock` call, so the `managedBlockNoClosingLine` it throws is not
// reached from the commands.
function placeBlock(lines, visible, block, cr, file) {
  const position = locateBlock(visible, block, file);
  if (position.found) {
    const closing = lines[position.end];
    const ended = block.map((line) => line + cr);
    ended[ended.length - 1] = block[block.length - 1] + closing.slice(withoutCr(closing).length);
    lines.splice(position.start, position.end - position.start + 1, ...ended);
    return;
  }
  const at = birthLine(visible);
  const before = at > 0 ? [""] : [];
  const after = at < lines.length && withoutCr(lines[at]) !== "" ? [""] : [];
  insertLines(lines, at, [...before, ...block, ...after], cr);
}

// One pass over the lines: an optional edit of the status, then the block derived from `tasks`.
function rewrite(text, tasks, file, editStatus = () => {}) {
  const cr = text.includes("\r\n") ? "\r" : "";
  const lines = text.split("\n");
  const visible = stripFencedBlocks(text).split("\n");
  editStatus(lines, visible, cr);
  placeBlock(lines, visible, renderProgress(progressItems(tasks)), cr, file);
  return lines.join("\n");
}

const withTaskDone = (tasks, taskId) => tasks.map((task) => (task.id === taskId ? { ...task, status: STATUS_DONE } : task));

// The plan with `taskId` marked `done` and the block derived from the status. `parsed` is the parse of
// `text`, and the task exists in it.
export function markDone(text, parsed, taskId, { file = PLAN_FILE } = {}) {
  return rewrite(text, withTaskDone(parsed.tasks, taskId), file, (lines, visible, cr) => markStatus(lines, visible, parsed, taskId, cr));
}

// The plan with only the block regenerated from the status (`spec progress --write`).
export function regenerateProgress(text, parsed, { file = PLAN_FILE } = {}) {
  return rewrite(text, parsed.tasks, file);
}

function dependencyReasons(parsed, task) {
  const done = new Set(parsed.tasks.filter((other) => other.status === STATUS_DONE).map((other) => other.id));
  const open = task.dependsOn.filter((id) => !done.has(id));
  return open.length ? [{ code: REASONS.dependencyOpen, ids: open }] : [];
}

// DT-3 and Q-1: an unreadable log refuses; a readable one refuses with the `EXEC-*` codes of this task.
function executionReasons(execution, taskId) {
  if (UNREADABLE_STATES.includes(execution.state)) {
    return [{ code: REASONS.executionUnreadable, file: execution.file, state: execution.state }];
  }
  const codes = [...new Set((execution.findings ?? []).filter((finding) => finding.task === taskId).map((finding) => finding.code))].sort();
  return codes.length ? [{ code: REASONS.executionFindings, codes }] : [];
}

const refused = (reasons) => ({ outcome: "refused", reasons });

// A block opened and never closed: writing over it would duplicate the border. It is a refusal, never an
// exception, so `--json` answers it as any other (R1-P6 of the external review). The question goes to the
// writer's own `locateBlock`, over the same lines `rewrite` gives it; the parser finds the borders with the
// same `findBorders` (R2-S1), so both read a border ending in `\r\r\n` as no border.
const BORDERS = [PROGRESS_OPEN, PROGRESS_CLOSE];
function unclosedReasons(text, file) {
  try {
    locateBlock(stripFencedBlocks(text).split("\n"), BORDERS, file);
    return [];
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    return [{ code: REASONS.blockUnclosed, file }];
  }
}

// A line that is a border followed by more than one `\r` is a border for neither the parser nor the writer
// (R2-S1), so a write would add a new block and leave that line, and the old block, in the plan. It is refused
// as the unclosed block is (class C4 of the external review).
const withoutEveryCr = (line) => line.replace(/\r+$/, "");
const nearBorder = (line) => withoutCr(line) !== withoutEveryCr(line) && BORDERS.includes(withoutEveryCr(line));
function malformedReasons(text, file) {
  return stripFencedBlocks(text).split("\n").some(nearBorder) ? [{ code: REASONS.blockMalformed, file }] : [];
}

// Every reason the block cannot be written over.
const blockReasons = (text, file) => [...unclosedReasons(text, file), ...malformedReasons(text, file)];

// The decision of `spec done` over a plan already read as a regular file. `facts` is `{ taskId, text,
// parsed, execution: { state, file, findings } }`, where `findings` are the `EXEC-*` of the log with the
// target task treated as `done`. An unknown task is refused alone, as a precondition; the other refusals
// are reported at once, as in `archive.js`. With none, the task
// already `done` with the right block is `unchanged`, and anything else is `marked` with the new text.
export function decideDone({ taskId, text, parsed, execution, file = PLAN_FILE }) {
  const task = parsed.tasks.find((candidate) => candidate.id === taskId);
  if (!task) return refused([{ code: REASONS.unknownTask, task: taskId }]);
  const reasons = [...dependencyReasons(parsed, task), ...executionReasons(execution, taskId), ...blockReasons(text, file)];
  if (reasons.length) return refused(reasons);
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

// Only a slug `slugs(repo)` lists is a feature (DT-1; P0.1 f): `..`, `a/b` and `archive` never become a path.
// A `specs/` that cannot be listed is a refusal too.
function slugRefusals(repo, slug) {
  const known = lookupUnlessChanged(() => slugs(repo));
  if (known === ACCESS_DENIED) return [{ code: REASONS.noPermission, file: SPECS_DIR }];
  return Array.isArray(known) && known.includes(slug) ? [] : [{ code: REASONS.noPlan, slug }];
}

// The plan read by `readState`, as the log (P1.7) and the provenance: ancestors first, then the file without
// following a link, then the ancestors confirmed by identity, so a folder swapped in between is
// `not-a-regular-file` (DT-7 IN-1, `ancestor-swapped`) and one that lost its permission is `no-permission`
// (class C1 of the external review, reviews of P2.46 and P2.50). `reads` replaces the disk queries only in the
// tests.
function readPlan(repo, slug, reads) {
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
  return { state: log.state, file, findings: check(execParsed, plan, file, { readState: log.state }) };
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

const DISK = { writeFileSync, closeSync, renameSync, rmSync };

// The single write of both commands. The plan is reread and compared byte for byte with the first read, and
// its ancestors by identity with the ones of that read, so a folder swapped for another holding the same
// bytes is `plan-changed` too (R1-P1 of the external review); the new text goes to a temporary file in the same folder, created exclusively, and
// enters by `rename`. Declared limit (DT-7 IN-1): a swap between the reread and the `rename` is not detected.
// `injected` replaces some of the disk calls, only in the tests, to make the write fail; `injected.reads`
// replaces the queries of the reread, to make one of them fail. A swap of the ancestors is checked first and is
// `plan-changed`, whatever the swapped folder holds; then a reread the permission denies is `no-permission`
// (DT-7 IN-1): the plan may be unchanged, it just cannot be confirmed (class C1, reviews of P2.32 and P2.46).
function writePlan(repo, plan, injected = {}) {
  const disk = { ...DISK, ...injected };
  const reads = injected.reads ?? DISK_QUERIES;
  const again = readLocalCopy(repo, plan.file, reads);
  const change = ancestorsChange({ ids: plan.ancestors }, repo, plan.file, reads);
  const changed = { outcome: "refused", reasons: [{ code: REASONS.planChanged, file: plan.file }] };
  if (change === "changed") return changed;
  if (change === "denied" || again.kind === "unreadable") return { outcome: "refused", reasons: [{ code: REASONS.noPermission, file: plan.file }] };
  if (again.kind !== "file" || !again.content.equals(plan.original)) return changed;
  const absolute = path.join(repo, plan.file);
  const temporary = path.join(path.dirname(absolute), `.${PLAN_FILE}.${process.pid}.${Date.now()}.tmp`);
  const failed = (error) => ({ outcome: "refused", reasons: [{ code: REASONS.writeFailed, file: plan.file, error: error.code ?? "UNKNOWN" }] });
  // Best effort, as in `archive.js`: the failure reported is the write's, never the cleanup's.
  const removeTemporary = () => {
    try {
      disk.rmSync(temporary, { force: true });
    } catch {
      // The folder became read-only or vanished: nothing left to undo here.
    }
  };
  let descriptor;
  let created = false;
  try {
    const mode = lstatSync(absolute).mode & 0o777;
    // Exclusive create, which never follows a link; the bits go through the descriptor, because the `mode`
    // of the open goes through the umask and a path could be swapped for a link in between.
    descriptor = openSync(temporary, "wx", mode);
    created = true;
    fchmodSync(descriptor, mode);
    disk.writeFileSync(descriptor, plan.text);
    // The descriptor leaves the variable BEFORE the close, so a failed close is never retried: Linux
    // releases it early in the close, and `close(2)` says "Retrying the close() after a failure return is
    // the wrong thing to do", because the number may already belong to another open (R1-S1, not a leak).
    const opened = descriptor;
    descriptor = undefined;
    disk.closeSync(opened);
  } catch (error) {
    // Only the temporary file this call created is removed: a failed `lstat` or an `EEXIST` from the
    // exclusive open created nothing of ours; any later failure, the close included, leaves ours half written.
    if (descriptor !== undefined) {
      try {
        closeSync(descriptor);
      } catch {
        // The failure reported is the write's; the descriptor is released by the process either way.
      }
    }
    if (created) removeTemporary();
    return failed(error);
  }
  try {
    disk.renameSync(temporary, absolute);
    return { outcome: "written", file: plan.file };
  } catch (error) {
    removeTemporary();
    return failed(error);
  }
}

export const applyDone = writePlan;
export const applyProgress = writePlan;
