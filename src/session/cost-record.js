// Commission cost of one task or review (DT-11): the marker that names the subagent of a commission, the
// search of its transcript, the resolution of the `determined` class and the 10-column row of the log, and the
// pair `planCost`/`applyCost` that decides, measures and writes it, in the mold of `planDone`/`applyDone` of
// `plan-progress.js`. The disk is read by `planCost` (plan and transcripts) and by `applyCost` (the log); the write goes
// through the shared replacement of `replace-file.js`, which rereads the log before replacing it. Results are data: no sentence is built here (DT-14).

import { Buffer } from "node:buffer";
import * as nodeFs from "node:fs";
import path from "node:path";
import { AGENTS } from "../core/catalog.js";
import { stripFencedBlocks } from "../core/markdown.js";
import * as engineDescriptors from "../engines/index.js";
import { gateSummary } from "../install/builder.js";
import { coreDir } from "../install/installer.js";
import { withoutCr } from "../install/managed-block.js";
import { readAgents } from "../plugins/registry.js";
import { manifestEngines } from "./measuring-engines.js";
import { sumByCategory, transcriptEntries, transcriptsProjectDir, usageRecords } from "./transcript-usage.js";
import { SPECS_DIR } from "../sdd/artifacts.js";
import { DETERMINED_VALUES } from "../sdd/determined-values.js";
import { COST_SECTION, MEASURED_FORMAT, NOT_RETURNED, SECTION_HEADING, TABLE_ROW, parse } from "../sdd/execution-parser.js";
import { EXECUTION_FILE } from "../sdd/execution-validator.js";
import { DISK_QUERIES, isDiskError, readState } from "../sdd/local-copy.js";
import { readPlan } from "../sdd/plan-progress.js";
import { replaceFile } from "../sdd/replace-file.js";

const SUBAGENT_FILE = /^agent-.+\.jsonl$/;
const COST_SECTION_TITLE = "## Custo de comissão";

/** Role of the commission to the intent of the agent that runs it (`catalog.AGENTS`). */
export const COST_ROLE_INTENT = Object.freeze({ task: "execution", review: "review", "task-review": "task-review" });
// Roles the pack mode binds (DT-21, plan H-56): in the gate and in the task a whole-file read is allowed.
export const PACK_MODE_ROLES = Object.freeze(["task-review"]);

const FULL_READ_FILES = Object.freeze([
  "02-prd.md",
  "03-spec.md",
  "04-plan.md",
  "05-execution.md",
  "09-review-rules.md",
  "execution-laws.md",
]);

const isMissingDir = (error) => error.code === "ENOENT" || error.code === "ENOTDIR";

const namesOf = (fs, dir) => {
  try {
    return fs.readdirSync(dir);
  } catch (error) {
    if (isMissingDir(error)) return [];
    throw error;
  }
};

const subagentFiles = (fs, projectDir) =>
  namesOf(fs, projectDir).flatMap((session) =>
    namesOf(fs, `${projectDir}/${session}/subagents`)
      .filter((name) => SUBAGENT_FILE.test(name))
      .map((name) => `${projectDir}/${session}/subagents/${name}`));

const textOf = (content) => {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return typeof content[0]?.text === "string" ? content[0].text : "";
};

const firstUserText = (text) => {
  for (const entry of transcriptEntries(text.split("\n"))) {
    if (entry?.type === "user") return textOf(entry.message?.content);
  }
  return "";
};

const commissionsOf = (fs, marker, files) =>
  files.flatMap((file) => {
    const text = fs.readFileSync(file, "utf8");
    return firstUserText(text).split("\n", 1)[0] === marker ? [{ file, text }] : [];
  });

/**
 * First line of the commission prompt that names the subagent (spec DT-11, item marker).
 *
 * @param {string} slug the spec slug
 * @param {string} taskId the task ID, such as `P1.11`
 * @param {string} role `task` or `review`
 * @param {number} round integer, 1 or more
 * @return {string} `mgr-commission: <slug> <taskId> <role> <round>`
 */
export function commissionMarker(slug, taskId, role, round) {
  return `mgr-commission: ${slug} ${taskId} ${role} ${round}`;
}

/**
 * Finds the subagent transcript whose first user message has the marker as its first line (spec DT-11, item 1).
 * Looks at the `agent-*.jsonl` files of the `subagents` directory of each session. A missing project
 * directory, or a loose entry where a session directory should be, holds no subagent and is not an error.
 *
 * @param {{projectDir: string, marker: string, fs: ?Object}} options `fs` defaults to `node:fs`
 * @return {{state: string, file?: string, text?: string, files?: Array<string>}} `found` with the file and its
 *     text, read once; `not-found`; or `ambiguous` with the files
 */
export function findCommission({ projectDir, marker, fs = nodeFs }) {
  const commissions = commissionsOf(fs, marker, subagentFiles(fs, projectDir));
  if (commissions.length === 0) return { state: "not-found" };
  if (commissions.length === 1) return { state: "found", ...commissions[0] };
  return { state: "ambiguous", files: commissions.map((commission) => commission.file) };
}

/**
 * Class of the task (DT-5): the plan value and the `--determined` flag. An empty value counts as absent.
 *
 * @param {string} planValue the `determined` field of the plan, `""` when absent
 * @param {string} flagValue the `--determined` flag, `""` when absent
 * @return {{state: string, value?: string, plan?: string, flag?: string}} `resolved`, `mismatch` or `missing`
 */
export function resolveDetermined(planValue, flagValue) {
  const fromPlan = Boolean(planValue);
  const fromFlag = Boolean(flagValue);
  if (fromPlan && fromFlag) {
    return planValue === flagValue
      ? { state: "resolved", value: planValue }
      : { state: "mismatch", plan: planValue, flag: flagValue };
  }
  if (fromPlan) return { state: "resolved", value: planValue };
  if (fromFlag) return { state: "resolved", value: flagValue };
  return { state: "missing" };
}

/**
 * One row of the cost table of the execution log, format 2 (DT-10): 10 cells. The four measured cells are
 * the sums by category, kept apart, or all `—` when the engine has no `usage` (DT-11, D-7).
 *
 * @param {{task: string, agent: string, model: string, effort: string, measurement: Object,
 *     determined: string, lines: (number|string)}} cells `measurement` is `{state: "measured", turns,
 *     cacheRead, cacheCreate, output}` or `{state: "unavailable", reason}`; `lines` is a count or `—`
 * @return {string} the row, with the outer pipes
 */
export function formatCostRow({ task, agent, model, effort, measurement, determined, lines }) {
  const measured = measurement.state === "unavailable"
    ? [NOT_RETURNED, NOT_RETURNED, NOT_RETURNED, NOT_RETURNED]
    : [measurement.turns, measurement.cacheRead, measurement.cacheCreate, measurement.output];
  return `| ${[task, agent, model, effort, ...measured, determined, lines].join(" | ")} |`;
}

const scannedLines = (text) => stripFencedBlocks(text).split("\n").map(withoutCr);

const sectionEnd = (lines, headingIndex) => {
  const next = lines.findIndex((line, index) => index > headingIndex && SECTION_HEADING.test(line));
  return next === -1 ? lines.length : next;
};

const lastRowIndex = (lines, headingIndex) => {
  for (let index = sectionEnd(lines, headingIndex) - 1; index > headingIndex; index -= 1) {
    if (TABLE_ROW.test(lines[index])) return index;
  }
  return -1;
};

const separatorOf = (headerLine) => `|${"---|".repeat(headerLine.trim().split("|").slice(1, -1).length)}`;

// Inserts the items after the line at `afterIndex`, with the line ending the log already uses. After the last
// line of a log with no final newline, the new lines get no ending of their own, so the log still ends as it did.
const insertAfter = (text, afterIndex, items) => {
  const carriage = text.includes("\r\n") ? "\r" : "";
  const lines = text.split("\n");
  if (afterIndex === lines.length - 1) {
    lines[afterIndex] += `${carriage}\n${items.join(`${carriage}\n`)}`;
  } else {
    lines.splice(afterIndex + 1, 0, ...items.map((item) => `${item}${carriage}`));
  }
  return lines.join("\n");
};

const withNewSection = (logText, headerLine, row) => {
  const eol = logText.includes("\r\n") ? "\r\n" : "\n";
  const base = logText.endsWith("\n") ? logText : `${logText}${eol}`;
  const section = ["", COST_SECTION_TITLE, "", headerLine, separatorOf(headerLine), row, ""].join(eol);
  return `${base}${section}`;
};

const withRow = (logText, headerLine, row) => {
  const scanned = scannedLines(logText);
  const headingIndex = scanned.findIndex((line) => COST_SECTION.test(line));
  if (headingIndex === -1) return withNewSection(logText, headerLine, row);
  const last = lastRowIndex(scanned, headingIndex);
  if (last === -1) {
    const table = [headerLine, separatorOf(headerLine), row];
    const followed = headingIndex + 1 < scanned.length && scanned[headingIndex + 1].trim() !== "";
    return insertAfter(logText, headingIndex, followed ? [...table, ""] : table);
  }
  return insertAfter(logText, last, [row]);
};

/**
 * Adds the row to the cost table of the execution log (spec DT-11, item 6). The row goes after the last table
 * line of the `## Custo de comissão` section, searched only up to the next heading of level 1 or 2; without the
 * section, the section is created at the end with the header received and the separator derived from it; a
 * section without a table gets the header, the separator and the row right under its heading, plus a blank line
 * when text follows the heading directly, because in GFM a table only ends at a blank line or another block and
 * the prose would render as a row. The log is read
 * as `parse` reads it, so a heading inside a fenced block does not count. A CRLF log stays CRLF. After the
 * insertion the text is read back: if the cost rows did not grow by exactly one, the row is not visible to the
 * parser (for example inside a fence never closed) and the call is refused. A refusal carries no text.
 *
 * @param {string} logText the text of `05-execution.md`
 * @param {string} row the row of `formatCostRow`
 * @param {string} headerLine the header line of the table, without the separator
 * @return {{state: string, text?: string, code?: string}} `appended` with the new text, or `refused` with
 *     `execution-format-1` when the log is not format 2, or `cost-row-not-visible`
 */
export function appendCostRow(logText, row, headerLine) {
  const before = parse(logText);
  if (before.version !== MEASURED_FORMAT) return { state: "refused", code: "execution-format-1" };
  const text = withRow(logText, headerLine, row);
  if (parse(text).costRows.length !== before.costRows.length + 1) {
    return { state: "refused", code: "cost-row-not-visible" };
  }
  return { state: "appended", text };
}

const unavailable = (reason) => ({ state: "unavailable", reason });
const refusal = (reason) => ({ outcome: "refused", reasons: [reason] });

// Agent, model and effort of the role (DT-11 item 3, plan H-50): the model is the one the transcript recorded, as
// the engine's documented alias, and the policy only when the transcript recorded none; the effort is always the
// policy, because the transcript does not record it. `—` when inherited or when there is no engine to ask.
function agentCells(repo, role, engines, models) {
  const intent = COST_ROLE_INTENT[role];
  const agent = AGENTS[intent].agent;
  if (engines.known.length === 0) return { agent, model: NOT_RETURNED, effort: NOT_RETURNED, modelSource: "policy" };
  const engine = engines.measuring[0] ?? engines.known[0];
  const { policies } = readAgents(coreDir("project", repo));
  const { model, effort } = gateSummary(engine, policies[intent]);
  const aliases = aliasesOf(engine, models);
  return {
    agent,
    model: aliases.length > 0 ? aliases.join("+") : model ?? NOT_RETURNED,
    effort: effort ?? NOT_RETURNED,
    modelSource: aliases.length > 0 ? "transcript" : "policy",
  };
}

const aliasOf = (documented, id) => documented.find((alias) => id.includes(alias)) ?? id;

const aliasesOf = (engine, models) => {
  const documented = engineDescriptors.get(engine).documentedModels ?? [];
  return [...new Set(models.map((id) => aliasOf(documented, id)))].sort();
};

// A record the engine writes itself, with no model call behind it (seen in subagent transcripts with zero input
// tokens); it is not a model that ran, so it never reaches the model cell.
const SYNTHETIC_MODEL = "<synthetic>";

const modelsOf = (text) => {
  const ids = new Set();
  for (const entry of transcriptEntries(text.split("\n"))) {
    const id = entry?.type === "assistant" ? entry.message?.model : undefined;
    if (typeof id === "string" && id !== "" && id !== SYNTHETIC_MODEL) ids.add(id);
  }
  return [...ids];
};

// A read error of the filesystem (it carries the `syscall` that failed) is a state, not an exception (H-18, item
// 14); any other error, an internal `ERR_*` of Node included, is a defect and goes up.
function locateCommission(options) {
  try {
    return findCommission(options);
  } catch (error) {
    if (!isDiskError(error)) throw error;
    return { state: "unreadable" };
  }
}

const readTargets = (entry) => {
  if (entry?.type !== "assistant" || !Array.isArray(entry.message?.content)) return [];
  return entry.message.content.flatMap((item) => {
    if (item?.type !== "tool_use" || item.name !== "Read") return [];
    const input = item.input ?? {};
    if (Object.hasOwn(input, "offset") || Object.hasOwn(input, "limit")) return [];
    const { file_path: filePath } = input;
    const name = FULL_READ_FILES.find((candidate) => typeof filePath === "string" && filePath.endsWith(`/${candidate}`));
    return name ? [name] : [];
  });
};

/**
 * Whole-file reads of the governed artifacts in a transcript (spec DT-21 item 2): a `Read` tool use
 * with neither `offset` nor `limit` whose `file_path` ends with `/<basename>` for one of the six governed files.
 * Lines that are not JSON are skipped. The list is ordered by basename, and a file with no read is not listed.
 *
 * @param {string} transcriptText the text of one subagent transcript (JSONL)
 * @return {Array<{file: string, count: number}>} the basename of each governed file read in full, with the count
 */
export function fullReadsOf(transcriptText) {
  const counts = new Map();
  for (const entry of transcriptEntries(transcriptText.split("\n"))) {
    for (const name of readTargets(entry)) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts.keys()].sort().map((file) => ({ file, count: counts.get(file) }));
}

// A result with `measurement`, `fullReads` (the whole-file reads of the transcript) and `models` (the models it
// recorded), both `[]` when there is no transcript text, or with `refusal` when the commission cannot be told apart (DT-11 item 1).
function measureCommission({ repo, home, env, marker, engines, fs }) {
  if (engines.measuring.length === 0) return { measurement: unavailable("engine-without-usage"), fullReads: [], models: [] };
  const transcripts = engineDescriptors.get(engines.measuring[0]).transcripts;
  const found = locateCommission({ projectDir: transcriptsProjectDir(transcripts, { root: repo, home, env }), marker, fs });
  if (found.state === "unreadable") return { measurement: unavailable("transcript-unreadable"), fullReads: [], models: [] };
  if (found.state === "not-found") return { refusal: { code: "commission-not-found" } };
  if (found.state === "ambiguous") return { refusal: { code: "commission-ambiguous", files: found.files } };
  const fullReads = fullReadsOf(found.text);
  const models = modelsOf(found.text);
  const records = usageRecords(found.text);
  if (records.length === 0) return { measurement: unavailable("no-usage-record"), fullReads, models };
  return { measurement: { state: "measured", ...sumByCategory(records), file: found.file }, fullReads, models };
}

/**
 * Decides and measures the cost row of one commission (contract 3, DT-11), reading the plan, the manifest, the
 * agent policy and the subagent transcript; nothing is written. The slug is accepted only as `readPlan` accepts
 * it, so `..`, `a/b` and `archive` never become a path. A class of the plan outside the vocabulary counts as
 * absent. A transcript the filesystem cannot read is a `measurement` `unavailable` with `transcript-unreadable`.
 *
 * @param {string} repo the project root
 * @param {{slug: string, taskId: string, role: string, round: number, determined: string,
 *     lines: (number|string)}} request `role` is a key of `COST_ROLE_INTENT`; `determined` is `""` when the flag
 *     is absent; `lines` is a count or `—`
 * @param {{home: string, env: ?Object, fs: ?Object}} injected `home` and `env` locate the transcripts; `fs`
 *     defaults to `node:fs`
 * @return {{outcome: string, marker: string, reasons?: Array<Object>, measurement?: Object, fullReads?: Array<Object>,
 *     forbiddenReads?: Array<Object>, modelSource?: string, row?: string, engineNames?: Array<string>, file?: string}} `refused` with the marker and the reasons (the codes
 *     of `readPlan`, plus `unknown-task`, `determined-missing`, `determined-mismatch`, `commission-not-found`,
 *     `commission-ambiguous`), or `measured` with the marker, the measurement, `fullReads` (the whole-file reads of
 *     the governed artifacts found in the transcript, as `fullReadsOf`; `[]` when there is no transcript text),
 *     `forbiddenReads` (those same reads when the role is bound by the pack mode, `PACK_MODE_ROLES`; `[]` otherwise),
 *     `modelSource` (`transcript` when the model cell is the `message.model` of the transcript mapped to the
 *     documented alias of the engine, several distinct ones sorted and joined with `+`; `policy` when the transcript
 *     recorded none; the effort always comes from the policy, the transcript does not record it),
 *     the row, the names of the manifest engines and the execution log file the row would go to
 */
export function planCost(repo, { slug, taskId, role, round, determined, lines }, { home, env, fs = nodeFs }) {
  const marker = commissionMarker(slug, taskId, role, round);
  const refused = (reasons) => ({ outcome: "refused", marker, reasons });
  const plan = readPlan(repo, slug, DISK_QUERIES);
  if (plan.refused) return refused(plan.refused);
  const task = plan.parsed.tasks.find((candidate) => candidate.id === taskId);
  if (!task) return refused([{ code: "unknown-task" }]);
  const resolved = resolveDetermined(DETERMINED_VALUES.includes(task.determined) ? task.determined : "", determined);
  if (resolved.state === "missing") return refused([{ code: "determined-missing" }]);
  if (resolved.state === "mismatch") return refused([{ code: "determined-mismatch", plan: resolved.plan, flag: resolved.flag }]);
  const engines = manifestEngines(repo);
  const measured = measureCommission({ repo, home, env, marker, engines, fs });
  if (measured.refusal) return refused([measured.refusal]);
  const { measurement, fullReads, models } = measured;
  const { modelSource, ...cells } = agentCells(repo, role, engines, models);
  const row = formatCostRow({ task: taskId, ...cells, measurement, determined: resolved.value, lines });
  const forbiddenReads = PACK_MODE_ROLES.includes(role) ? fullReads : [];
  return { outcome: "measured", marker, measurement, fullReads, forbiddenReads, modelSource, row, engineNames: engines.names, file: path.posix.join(SPECS_DIR, slug, EXECUTION_FILE) };
}

// The neutral cause of `replaceFile` to the refusal of this module.
const CAUSE_REFUSAL = Object.freeze({ changed: "log-changed", "no-permission": "no-permission", "write-failed": "write-failed" });

/**
 * Appends the measured row to the execution log (DT-11 item 6, DT-12): the log is read once, the row goes into
 * its text and the file is replaced by the checked write. A log that is not UTF-8, a directory in place of the
 * log and the states `unexpected-type` and `ancestor-swapped` are `write-failed` with a neutral `error`, because
 * contract 3 is closed. A refusal writes nothing.
 *
 * @param {string} repo the project root
 * @param {{file: string, row: string}} plan the `measured` result of `planCost`
 * @param {string} headerLine the header line of the table of the language, for a log with no table yet
 * @param {Object} injected replaces some disk calls of the checked write, only in the tests
 * @return {{outcome: string, file?: string, reasons?: Array<Object>}} `written` with the log file, or `refused`
 *     with `no-execution-log`, `execution-format-1`, `cost-row-not-visible`, `log-changed`, `no-permission` or
 *     `write-failed`
 */
export function applyCost(repo, plan, headerLine, injected = {}) {
  const { file } = plan;
  const read = readState(repo, file);
  if (read.state === "absent") return refusal({ code: "no-execution-log" });
  if (read.state === "no-permission") return refusal({ code: "no-permission", file });
  if (read.state !== "regular") return refusal({ code: "write-failed", file, error: read.state });
  const logText = read.content.toString("utf8");
  if (!Buffer.from(logText, "utf8").equals(read.content)) return refusal({ code: "write-failed", file, error: "not-utf8" });
  const appended = appendCostRow(logText, plan.row, headerLine);
  if (appended.state === "refused") return refusal({ code: appended.code });
  const replaced = replaceFile(repo, { file, ancestors: read.ancestors, original: { kind: "file", content: read.content }, text: appended.text }, injected);
  if (replaced.outcome === "written") return { outcome: "written", file };
  const reason = { code: CAUSE_REFUSAL[replaced.cause], file };
  return refusal(replaced.error === undefined ? reason : { ...reason, error: replaced.error });
}
