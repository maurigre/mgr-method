// The record of a hand-off that is due (DT-22 of process-token-economy, amendment of 2026-12-26): `spec done`
// writes it when the measured context reached the ceiling, and the pre-commission hook reads it. It is read and
// replaced as the hand-off state block is (`handoff-state.js`). Results are data: codes only, no sentence.
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { DISK_QUERIES, isDiskError, readState } from "../sdd/local-copy.js";
import { replaceFile, replaceTarget } from "../sdd/replace-file.js";

export const HANDOFF_DUE_FILE = ".specs-cache/handoff-due.json";

const RECORD_FIELDS = Object.freeze({ slug: "string", task: "string", session: "string", tokens: "number", ceiling: "number" });

const invalid = (reason) => ({ state: "invalid", reason });
const failed = (code) => ({ outcome: "failed", code });

function diskFailure(error) {
  if (!isDiskError(error)) throw error;
  return failed(error.code);
}

/**
 * The id of the session a transcript belongs to: its file name without `.jsonl`.
 *
 * @param {string} file the path of the transcript
 * @return {string} the session id
 */
export function sessionOf(file) {
  return path.basename(file, ".jsonl");
}

/**
 * What `spec done` does with the record: nothing when the context was not measured; writes it when the context
 * reached the ceiling; otherwise clears the one of the same session. Pure: the caller does the disk work.
 *
 * @param {{ context: {state: string, file?: string, tokens?: number, ceiling?: number},
 *     handoff: {reasons: string[]}, slug: string, task: string }} request `context` is the measured context of the
 *     session and `handoff` the decision of the hand-off trigger
 * @return {{action: "none"} | {action: "write", record: Object} | {action: "clear", session: string}} `record` is
 *     what `writeHandoffDue` takes and `session` what `clearHandoffDue` takes
 */
export function handoffGuardAction({ context, handoff, slug, task }) {
  if (context.state !== "measured") return { action: "none" };
  const session = sessionOf(context.file);
  if (!handoff.reasons.includes("ceiling")) return { action: "clear", session };
  const { tokens, ceiling } = context;
  return { action: "write", record: { schemaVersion: 1, slug, task, session, tokens, ceiling } };
}

// The record as `readHandoffDue` returns it, except that a disk error outside the vocabulary of `readState` is
// thrown, so that `clearHandoffDue` reports it as `failed` and not as a record to keep.
function readRecord(root, disk) {
  const read = readState(root, HANDOFF_DUE_FILE, { disk });
  if (read.state === "absent") return { state: "absent" };
  if (read.state !== "regular") return invalid(read.state);
  let record;
  try {
    record = JSON.parse(read.content.toString("utf8"));
  } catch {
    return invalid("not-json");
  }
  if (record?.schemaVersion !== 1) return invalid("schema-version");
  if (!Object.entries(RECORD_FIELDS).every(([name, type]) => typeof record[name] === type)) return invalid("field-type");
  return { state: "set", record };
}

/**
 * The record on disk, read without following a link.
 *
 * @param {string} root the project root
 * @param {Object} injected `injected.reads` replaces the disk queries, only in the tests
 * @return {{state: "absent"} | {state: "set", record: Object} | {state: "invalid", reason: string}} `reason` is
 *     the state in which the file cannot be read, the code of a disk error, `not-json`, `schema-version` or
 *     `field-type`
 */
export function readHandoffDue(root, injected = {}) {
  try {
    return readRecord(root, injected.reads ?? DISK_QUERIES);
  } catch (error) {
    if (!isDiskError(error)) throw error;
    return invalid(error.code);
  }
}

/**
 * Writes the record through the checked write, creating its folder.
 *
 * @param {string} root the project root
 * @param {{schemaVersion: number, slug: string, task: string, session: string, tokens: number, ceiling: number}} record
 * @param {Object} injected replaces some disk calls of the checked write, only in the tests; `injected.reads`
 *     replaces the queries of the first read and of the reread
 * @return {{outcome: "written"} | {outcome: "failed", code: string}}
 */
export function writeHandoffDue(root, record, injected = {}) {
  try {
    mkdirSync(path.join(root, path.posix.dirname(HANDOFF_DUE_FILE)), { recursive: true });
    const target = replaceTarget(root, HANDOFF_DUE_FILE, injected.reads ?? DISK_QUERIES);
    if (target.state === "refused") return failed(target.code);
    const { ancestors, original } = target;
    const text = `${JSON.stringify(record, null, 2)}\n`;
    const replaced = replaceFile(root, { file: HANDOFF_DUE_FILE, ancestors, original, text }, injected);
    return replaced.outcome === "written" ? { outcome: "written" } : failed(replaced.error ?? replaced.cause);
  } catch (error) {
    return diskFailure(error);
  }
}

/**
 * Removes the record only when it is valid and belongs to `session`.
 *
 * @param {string} root the project root
 * @param {string} session the id of `sessionOf`
 * @param {function(): void} [beforeRemove] called once, right before the removal, only when the record is removed
 * @return {{outcome: "cleared" | "kept" | "absent"} | {outcome: "failed", code: string}}
 */
export function clearHandoffDue(root, session, beforeRemove = () => {}) {
  try {
    const due = readRecord(root, DISK_QUERIES);
    if (due.state === "absent") return { outcome: "absent" };
    if (due.state !== "set" || due.record.session !== session) return { outcome: "kept" };
    beforeRemove();
    rmSync(path.join(root, HANDOFF_DUE_FILE), { force: true });
    return { outcome: "cleared" };
  } catch (error) {
    return diskFailure(error);
  }
}
