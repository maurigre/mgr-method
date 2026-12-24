// The hand-off state block (DT-19 of process-token-economy, amendment of 2026-12-18): a short block with the
// progress of the spec, kept between two markers at the top of the hand-off file. `handoffStateBlock` and
// `withHandoffState` are pure; `writeHandoffState` reads the file as the other writers of `specs/` do and replaces
// it through the shared checked write of `replace-file.js`. Results are data: no sentence is built here; the
// errors carry a stable `code` and the command maps each one to its own message.
import { Buffer } from "node:buffer";
import { stripFencedBlocks } from "../core/markdown.js";
import { withoutCr } from "../install/managed-block.js";
import { ancestorsOf, readState } from "./local-copy.js";
import { replaceFile } from "./replace-file.js";

export const HANDOFF_STATE_START = "<!-- mgr-handoff-state:start -->";
export const HANDOFF_STATE_END = "<!-- mgr-handoff-state:end -->";

/** Stable codes of the refusals of `withHandoffState`. */
export const HANDOFF_STATE_CODES = Object.freeze({
  duplicated: "handoff-state-duplicated",
  unpaired: "handoff-state-unpaired",
});

/**
 * The block, markers included, with no final line break.
 *
 * @param {{done: number, total: number, next: ?string, date: string}} state `next` is the task ID that comes
 *     next, or `null` when none is left
 * @return {string} the block as lines joined by `\n`
 */
export function handoffStateBlock({ done, total, next, date }) {
  return [
    HANDOFF_STATE_START,
    `- ${done}/${total} done`,
    `- next: ${next ?? "none"}`,
    `- date: ${date}`,
    HANDOFF_STATE_END,
  ].join("\n");
}

function locate(text) {
  const lines = stripFencedBlocks(text).split("\n").map(withoutCr);
  const starts = [];
  const ends = [];
  lines.forEach((line, index) => {
    if (line === HANDOFF_STATE_START) starts.push(index);
    if (line === HANDOFF_STATE_END) ends.push(index);
  });
  if (starts.length > 1 || ends.length > 1) return { refused: HANDOFF_STATE_CODES.duplicated };
  if (starts.length !== ends.length || (starts.length === 1 && ends[0] < starts[0])) {
    return { refused: HANDOFF_STATE_CODES.unpaired };
  }
  return starts.length === 0 ? { found: false } : { found: true, start: starts[0], end: ends[0] };
}

/**
 * The text with the block replaced, or added at the top when there is none; everything else stays byte for byte.
 * New lines take the line ending the text already uses. A block opened and not closed, closed and not opened,
 * closed before it opens, or present twice cannot be located without guessing, so it is refused and never
 * silently fixed.
 *
 * @param {string} text the current text of the file, `""` when the file does not exist
 * @param {string} block the block of `handoffStateBlock`
 * @return {{text?: string, refused?: string}} the new text, or the refusal code of `HANDOFF_STATE_CODES`
 */
export function withHandoffState(text, block) {
  const position = locate(text);
  if (position.refused) return position;
  const blockLines = block.split("\n");
  const carriage = text.includes("\r\n") ? "\r" : "";
  if (!position.found) {
    const head = blockLines.map((line) => `${line}${carriage}\n`).join("");
    return { text: text === "" ? head : `${head}${carriage}\n${text}` };
  }
  const lines = text.split("\n");
  const closing = lines[position.end];
  const replacement = blockLines.map((line) => `${line}${carriage}`);
  replacement[replacement.length - 1] = blockLines[blockLines.length - 1] + closing.slice(withoutCr(closing).length);
  lines.splice(position.start, position.end - position.start + 1, ...replacement);
  return { text: lines.join("\n") };
}

const refusal = (reason) => ({ outcome: "refused", reasons: [reason] });

const READ_REFUSALS = Object.freeze({
  "unexpected-type": "not-a-regular-file",
  "ancestor-swapped": "not-a-regular-file",
  "no-permission": "no-permission",
});

const CAUSE_REFUSALS = Object.freeze({ changed: "handoff-changed", "no-permission": "no-permission", "write-failed": "write-failed" });

function readCurrent(repo, file, injected = {}) {
  const read = readState(repo, file, injected);
  if (read.state === "regular") return { state: "regular", original: read.content, ancestors: read.ancestors };
  if (read.state !== "absent") return { refusal: refusal({ code: READ_REFUSALS[read.state], file }) };
  const ancestors = ancestorsOf(repo, file);
  if (ancestors.state !== "clear") return { refusal: refusal({ code: "write-failed", file, error: `ancestor-${ancestors.state}` }) };
  return { state: "absent", ancestors: ancestors.ids };
}

function inspect(repo, file, injected) {
  const current = readCurrent(repo, file, injected);
  if (current.refusal) return { refusal: current.refusal };
  if (current.state === "absent") return { current, before: "" };
  const before = current.original.toString("utf8");
  if (!Buffer.from(before, "utf8").equals(current.original)) {
    return { refusal: refusal({ code: "write-failed", file, error: "not-utf8" }) };
  }
  return { current, before };
}

/**
 * Tells, before anything is written, whether `writeHandoffState` would refuse for a cause that does not depend on
 * a race: a link or other non regular entry, no permission, a file that is not UTF-8, a missing file whose folder
 * above does not exist, or duplicated or unpaired markers. It reads only and writes nothing.
 *
 * @param {string} repo the project root
 * @param {string} file the path of the hand-off file, relative to `repo`, with `/`
 * @param {Object} injected replaces some disk calls of the read, only in the tests
 * @return {{ok: true} | {refused: Array<Object>}} the reasons `{ code, file, error? }` of the refusal
 */
export function checkHandoffState(repo, file, injected = {}) {
  const inspected = inspect(repo, file, injected);
  if (inspected.refusal) return { refused: inspected.refusal.reasons };
  const located = locate(inspected.before);
  return located.refused ? { refused: [{ code: located.refused, file }] } : { ok: true };
}

/**
 * Writes the block into the hand-off file through the checked write (reread, ancestors by identity, temporary
 * file and `rename`). The file is read without following a link: a link, a directory or any other non regular
 * entry is `not-a-regular-file`; a file the process cannot read is `no-permission`. A file that is absent is
 * created, with the block alone. A duplicated or unpaired marker is `handoff-state-duplicated` or
 * `handoff-state-unpaired`; a file that is not UTF-8, or whose folder does not exist, is `write-failed`.
 * A refusal writes nothing.
 *
 * @param {string} repo the project root
 * @param {string} file the path of the hand-off file, relative to `repo`, with `/`
 * @param {string} block the block of `handoffStateBlock`
 * @param {Object} injected replaces some disk calls of the checked write, only in the tests
 * @return {{outcome: string, file?: string, reasons?: Array<Object>}} `written` with the file, or `refused`
 *     with a reason `{ code, file, error? }`
 */
export function writeHandoffState(repo, file, block, injected = {}) {
  const inspected = inspect(repo, file, {});
  if (inspected.refusal) return inspected.refusal;
  const { current, before } = inspected;
  const updated = withHandoffState(before, block);
  if (updated.refused) return refusal({ code: updated.refused, file });
  const { text } = updated;
  const original = current.state === "regular" ? { kind: "file", content: current.original } : { kind: "absent" };
  const replaced = replaceFile(repo, { file, ancestors: current.ancestors, original, text }, injected);
  if (replaced.outcome === "written") return { outcome: "written", file };
  const reason = { code: CAUSE_REFUSALS[replaced.cause], file };
  return refusal(replaced.error === undefined ? reason : { ...reason, error: replaced.error });
}
