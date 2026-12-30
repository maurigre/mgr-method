/**
 * Reads the token usage of a Claude Code transcript (JSONL).
 *
 * `transcriptEntries`, `usageRecords`, `sumByCategory`, `contextOf` and `transcriptsProjectDir` are pure: the
 * caller passes the text (or the descriptor) and this module returns records, sums and a path. `currentContext`
 * is the only function that touches the filesystem, and it does so through an injected fs-like object (sync API,
 * same shape as `node:fs`); `transcriptsProjectDir` is shared by it and by the cost record of `spec cost`
 * (`src/session/cost-record.js`), which reads the subagent transcripts itself. The rule for duplicated turns
 * follows the DT-0 probe (item 4): streamed pieces of one
 * message share a `message.id`, and their `usage` is identical, so only the first record of each id
 * is kept.
 */

import { Buffer } from "node:buffer";
import * as nodeFs from "node:fs";
import { ceilingFor } from "./context-ceiling.js";

const CATEGORIES = ["cacheRead", "cacheCreate", "output"];

const SETTINGS_FILES = [
  (root) => `${root}/.claude/settings.local.json`,
  (root) => `${root}/.claude/settings.json`,
  (root, home) => `${home}/.claude/settings.json`,
];

/**
 * Window in milliseconds used to tell the current session apart. Design choice, not a measurement:
 * a second transcript modified less than this before the newest one makes the choice ambiguous, and a
 * newest transcript older than this makes the usage stale. Same treatment as `REPEAT_WINDOW_MS` in
 * `precompact.js`.
 */
export const AMBIGUITY_WINDOW_MS = 600000;

/**
 * Bytes read per step when scanning the transcript tail from its end. Design choice, not a
 * measurement: it only bounds the memory of each read. The transcripts measured in ADR-0019 were
 * 2.5 to 10.3 MB, so the scan must stop as soon as an assistant record is found.
 */
const TAIL_BLOCK_BYTES = 64 * 1024;

const NEWLINE = 0x0a;

const numberOrZero = (value) => (typeof value === "number" ? value : 0);

const isObject = (value) => value !== null && typeof value === "object";

const toRecord = (entry) => {
  const message = isObject(entry.message) ? entry.message : null;
  const usage = message !== null && isObject(message.usage) ? message.usage : {};
  return {
    id: message?.id ?? null,
    timestamp: entry.timestamp ?? null,
    input: numberOrZero(usage.input_tokens),
    cacheRead: numberOrZero(usage.cache_read_input_tokens),
    cacheCreate: numberOrZero(usage.cache_creation_input_tokens),
    output: numberOrZero(usage.output_tokens),
  };
};

const isAssistantTurn = (entry) => isObject(entry) && entry.type === "assistant";

/**
 * Yields each parsed line of a transcript, in order, lazily. A line that does not parse is skipped.
 *
 * @param {Iterable<string>} lines the transcript lines, each one JSON text
 * @return {Generator<*>} the parsed value of each line that parses
 */
export function* transcriptEntries(lines) {
  for (const line of lines) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    yield entry;
  }
}

function assistantEntries(lines) {
  const entries = [];
  for (const entry of transcriptEntries(lines)) if (isAssistantTurn(entry)) entries.push(entry);
  return entries;
}

/**
 * Extracts one record per assistant turn, mirroring `measure-session.sh` (lines 48-52, with no date filter): every
 * parsed object with `type === "assistant"` is a turn, even without `message` or `usage`; a missing
 * or non-numeric field counts as 0. Duplicates are dropped by `message.id` keeping the first record
 * in file order, and records without an id share one key (null), as jq `unique_by` groups them.
 *
 * Lines that do not parse are skipped, as the context manifest does.
 *
 * @param {string} text the full transcript in JSONL form
 * @return {Array<{id: ?string, timestamp: ?string, input: number, cacheRead: number,
 *     cacheCreate: number, output: number}>} records in file order
 */
export function usageRecords(text) {
  const seen = new Set();
  const records = [];
  for (const entry of assistantEntries(text.split("\n"))) {
    const record = toRecord(entry);
    if (seen.has(record.id)) continue;
    seen.add(record.id);
    records.push(record);
  }
  return records;
}

/**
 * Sums each category separately. No total across categories is returned on purpose: the cache
 * categories and the output have different costs, so adding them would hide the difference.
 *
 * @param {Array<{cacheRead: number, cacheCreate: number, output: number}>} records
 * @return {{turns: number, cacheRead: number, cacheCreate: number, output: number}}
 */
export function sumByCategory(records) {
  const sums = { turns: records.length };
  for (const category of CATEGORIES) {
    sums[category] = records.reduce((total, record) => total + record[category], 0);
  }
  return sums;
}

/**
 * Context size of one turn: the input plus both cache categories, the formula used by
 * `measure-session.sh` (lines 18-19).
 *
 * @param {{input: number, cacheRead: number, cacheCreate: number}} record
 * @return {number}
 */
export function contextOf(record) {
  return record.input + record.cacheRead + record.cacheCreate;
}

const unavailable = (reason) => ({ state: "unavailable", reason });

/**
 * Directory of the transcripts of a project for an engine descriptor, with `CLAUDE_CONFIG_DIR` moving the
 * root when it is a non-empty string; an empty value counts as unset, because `configDir = ""` would not
 * trigger the default of the descriptor and would give `/projects/...` (H-3 of the plan).
 *
 * @param {{projectDir: Function}} transcripts the `transcripts` of an engine descriptor
 * @param {{root: string, home: string, env: ?Object}} options `env` defaults to no variables
 * @return {string} the project directory
 */
export function transcriptsProjectDir(transcripts, { root, home, env }) {
  const configDir = env?.CLAUDE_CONFIG_DIR;
  return typeof configDir === "string" && configDir.length > 0
    ? transcripts.projectDir(root, home, configDir)
    : transcripts.projectDir(root, home);
}

const isInside = (root, cwd) => {
  const base = root.endsWith("/") ? root : `${root}/`;
  return cwd === root || cwd.startsWith(base);
};

const timeOf = (entry) => {
  const time = typeof entry.timestamp === "string" ? Date.parse(entry.timestamp) : NaN;
  return Number.isNaN(time) ? -Infinity : time;
};

const latestByTimestamp = (entries) =>
  entries.reduce((latest, entry) => (timeOf(entry) >= timeOf(latest) ? entry : latest));

/**
 * Splits a buffer at each newline byte. The first segment is what precedes the first newline, and the
 * last one is what follows the last newline (empty when the buffer ends with a newline).
 */
const splitBytes = (buffer) => {
  const segments = [];
  let start = 0;
  let end = buffer.indexOf(NEWLINE, start);
  while (end !== -1) {
    segments.push(buffer.subarray(start, end));
    start = end + 1;
    end = buffer.indexOf(NEWLINE, start);
  }
  segments.push(buffer.subarray(start));
  return segments;
};

/**
 * Reads the file from its end, one block at a time, and parses only the lines that each new block
 * completes. The first segment of a block may be the end of a line that begins before the block, so it
 * is carried over, undecoded, and joined to the next block read (the one before it in the file), which
 * reveals its beginning. Stops at
 * the first block whose complete lines hold an assistant record, and returns the latest of those
 * records, or `{found: false}` when the file has none.
 */
const lastAssistantTurn = (fs, file, size) => {
  const fd = fs.openSync(file, "r");
  try {
    let position = size;
    let carry = Buffer.alloc(0);
    while (position > 0) {
      const length = Math.min(TAIL_BLOCK_BYTES, position);
      position -= length;
      const block = Buffer.alloc(length);
      fs.readSync(fd, block, 0, length, position);
      const segments = splitBytes(Buffer.concat([block, carry]));
      const startsMidFile = position > 0;
      const complete = startsMidFile ? segments.slice(1) : segments;
      carry = startsMidFile ? segments[0] : Buffer.alloc(0);
      const turns = assistantEntries(complete.map((segment) => segment.toString("utf8")));
      if (turns.length > 0) return { found: true, entry: latestByTimestamp(turns) };
    }
    return { found: false };
  } finally {
    fs.closeSync(fd);
  }
};

const listTranscripts = (fs, dir, names) =>
  names
    .filter((name) => name.endsWith(".jsonl"))
    .map((name) => {
      const file = `${dir}/${name}`;
      return { file, stat: fs.statSync(file) };
    })
    .filter((candidate) => candidate.stat.isFile())
    .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);

/**
 * Reads the Claude Code settings files in precedence order. An absent file is skipped; a file that cannot be
 * read, is not valid JSON or is not an object counts as `{}` and is listed in `ignored`, so the ignore is
 * declared: only the ceiling depends on these files, and an unreadable one must not stop the measurement.
 */
const readSettings = (fs, root, home) => {
  const settings = [];
  const ignored = [];
  for (const locate of SETTINGS_FILES) {
    const file = locate(root, home);
    let text;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch (error) {
      settings.push({});
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR") ignored.push(file);
      continue;
    }
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
    if (isObject(parsed) && !Array.isArray(parsed)) {
      settings.push(parsed);
    } else {
      settings.push({});
      ignored.push(file);
    }
  }
  return { settings, ignored };
};

/**
 * Current context of the main conversation of a project, read from its transcript (spec DT-3).
 *
 * The transcript is the newest `*.jsonl` directly under the project directory. When another one was
 * modified less than `AMBIGUITY_WINDOW_MS` before it, the state is `ambiguous` and nothing is chosen,
 * unless the newest one is already older than the window: then `stale-transcript` takes precedence.
 * The context is `contextOf` of the latest assistant record, read from the end of the file.
 *
 * The ceiling comes from `ceilingFor` (spec DT-17): the model is `message.model` of that same record, the
 * settings are read from the project and user files, and `configCeiling` is injected by the caller (the
 * validated `context.ceilingTokens`, or null), which keeps this module out of `src/plugins`.
 *
 * @param {{root: string, home: string, env: ?Object, engine: ?Object, fs: ?Object,
 *     configCeiling: ?number}} options `engine` is the engine descriptor; `fs` defaults to `node:fs`
 * @return {{state: string, tokens?: number, ceiling?: ?number, ceilingOrigin?: string, settingsIgnored?:
 *     Array<string>, file?: string, files?: Array<string>, reason?: string}} exactly one of `measured`,
 *     `ambiguous` or `unavailable`
 */
export function currentContext({ root, home, env, engine, fs = nodeFs, configCeiling = null }) {
  if (!engine?.transcripts) return unavailable("engine-without-usage");
  const dir = transcriptsProjectDir(engine.transcripts, { root, home, env });

  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (error) {
    if (error.code === "ENOENT") return unavailable("no-transcript-dir");
    throw error;
  }

  const candidates = listTranscripts(fs, dir, names);
  if (candidates.length === 0) return unavailable("no-transcript");

  const newest = candidates[0];
  if (Date.now() - newest.stat.mtimeMs > AMBIGUITY_WINDOW_MS) return unavailable("stale-transcript");

  const close = candidates.filter((candidate) => newest.stat.mtimeMs - candidate.stat.mtimeMs < AMBIGUITY_WINDOW_MS);
  if (close.length > 1) return { state: "ambiguous", files: close.map((candidate) => candidate.file) };

  const last = lastAssistantTurn(fs, newest.file, newest.stat.size);
  if (!last.found) return unavailable("no-usage-record");
  const turn = last.entry;
  if (typeof turn.cwd === "string" && !isInside(root, turn.cwd)) return unavailable("cwd-mismatch");

  const { settings, ignored } = readSettings(fs, root, home);
  const model = isObject(turn.message) ? turn.message.model : undefined;
  const { tokens: ceiling, origin } = ceilingFor({ engine, model, env, settings, configCeiling });
  const measured = {
    state: "measured",
    tokens: contextOf(toRecord(turn)),
    ceiling,
    ceilingOrigin: origin,
    file: newest.file,
  };
  return ignored.length > 0 ? { ...measured, settingsIgnored: ignored } : measured;
}
