// Parser of the execution log (`specs/<slug>/05-execution.md`): the format marker, one block per task
// (`## <taskId> — <title>` with `- **key:** value` fields) and the commission cost rows. Pure: text in,
// data out. Problems are returned as data (`{ code, line, ... }`), never as sentences: the text layer
// (or `scripts/measure-cost.mjs`) turns them into words (QUAL-8). A problem of a cost row also carries
// `task`, the literal first cell, so that `EXEC-3` can name the task of a malformed row.
//
// A cost row counts wherever it is after the `## Custo de comissão` heading, not only in the first
// table under it (E-3 of task-progress-log): the archived log of robustez-revisao-externa had 14 rows,
// and the previous parser, which stopped at the first line that was not a table row, counted 1.

import { HEADING_INDENT, HEADING_SPACE, markdownLines } from "../core/markdown.js";
import { FIELD } from "./plan-parser.js";
import { DETERMINED_VALUES } from "./determined-values.js";

// One line only, as the plan marker: `\s` would match a line break and declare a marker spread over
// several lines (R1-P4 of the external review of task-progress-log). It is indented as a heading is, up to
// three spaces.
export const FORMAT_MARKER = new RegExp(
  `^${HEADING_INDENT}<!--${HEADING_SPACE}*mgr-execution-format:${HEADING_SPACE}*(\\d+)${HEADING_SPACE}*-->${HEADING_SPACE}*$`,
  "m",
);
// The block of a task opens only in the declared form, at the first column and with the em dash
// (`## <taskId> — <title>`; R2-P1: a hyphen let a header out of the form satisfy `EXEC-1`).
const TASK_BLOCK = new RegExp(`^##${HEADING_SPACE}+(P\\d+\\.\\d+)${HEADING_SPACE}+—${HEADING_SPACE}+(.*)$`);
// The record of a block, format 3 (D-2): `## Block P<n> — <título>`. It is kept apart from the task blocks, so a
// record never counts as the block of a task.
const BLOCK_RECORD = new RegExp(`^##${HEADING_SPACE}+Block${HEADING_SPACE}+(P\\d+)${HEADING_SPACE}+—${HEADING_SPACE}+(.*)$`);
// Any heading of level 1 or 2 ends the block of a task, so the fields of another section never count for
// the task before it; a level 3 to 6 heading is a part of the block.
export const SECTION_HEADING = new RegExp(`^${HEADING_INDENT}#{1,2}(?:${HEADING_SPACE}|$)`);
export const COST_SECTION = new RegExp(`^${HEADING_INDENT}##${HEADING_SPACE}+Custo de comiss[ãa]o${HEADING_SPACE}*$`);
// A row of a task is any table line whose first cell is a task ID (or a range), with the cell closed by `|` or
// by the end of the line: requiring the closing `|` let a row cut right after the ID escape the column count,
// so a task with another valid row passed (R3-P4, class C2). Inside a row, the space around a cell is any
// whitespace, `\s` on one line: the cells are cut with `trim()`, which removes the same set, so a row is
// recognized with the same spaces it is read with (a no-break space around the ID dropped the row; review of
// P2.37).
export const COST_ROW = /^\|\s*(P\d+\.\d+(?:\s+a\s+P\d+\.\d+)?)\s*(?:\||$)/;
// The problems a cost row of a task can have, declared once: the parser emits these names, and the text layer
// gives a sentence to each code of the list. The list is not the order of the checks: a measured row checks the
// measures before the lines, while `measuredInvalid` is listed after `linesInvalid`. The list keeps this order,
// which a test asserts (class C6; review of P2.37).
const ROW_PROBLEM = Object.freeze({
  columnCount: "column-count", determinedInvalid: "determined-invalid", tokensInvalid: "tokens-invalid",
  callsInvalid: "calls-invalid", linesInvalid: "lines-invalid", measuredInvalid: "measured-invalid",
});
export const ROW_PROBLEM_CODES = Object.freeze(Object.values(ROW_PROBLEM));
// The problems of the cost table as a whole, which no row carries.
const TABLE_PROBLEM = Object.freeze({ sectionMissing: "cost-section-missing", tableEmpty: "cost-table-empty" });
export const TABLE_PROBLEM_CODES = Object.freeze(Object.values(TABLE_PROBLEM));
// A table line starts with `|` after at most the indentation of a heading; further in it is a code block.
export const TABLE_ROW = new RegExp(`^${HEADING_INDENT}\\|`);
const SEPARATOR_ROW = /^\|(\s*-+\s*\|)+\s*$/;

export const NOT_RETURNED = "—";
const INTEGER = /^\d+$/;
// The log versions that carry the four measured columns (DT-10; format 3 keeps them, D-1), and the version that
// adds the record of each block (D-2). The width of each version's row is the same for 2 and 3.
export const MEASURED_FORMATS = Object.freeze([2, 3]);
export const BLOCK_RECORD_FORMAT = 3;
const LEGACY_WIDTH = 8;
const MEASURED_WIDTH = 10;

function parseBlocks(lines) {
  const blocks = [];
  const blockRecords = [];
  let current = null;
  lines.forEach((line, index) => {
    const header = TASK_BLOCK.exec(line);
    if (header) {
      current = { task: header[1], title: header[2].trim(), line: index + 1, fields: {} };
      blocks.push(current);
      return;
    }
    const record = BLOCK_RECORD.exec(line);
    if (record) {
      current = { block: record[1], title: record[2].trim(), line: index + 1, fields: {}, repeatedFields: [] };
      blockRecords.push(current);
      return;
    }
    if (SECTION_HEADING.test(line)) {
      current = null;
      return;
    }
    const field = current && FIELD.exec(line);
    if (!field) return;
    // The first value is the one kept. Only the record of a block also says which fields came again (`EXEC-5`).
    if (!(field[1] in current.fields)) current.fields[field[1]] = field[2].trim();
    else if (current.repeatedFields) current.repeatedFields.push(field[1]);
  });
  return { blocks, blockRecords };
}

const isInteger = (cell) => INTEGER.test(cell);
const isNotReturned = (cell) => cell === NOT_RETURNED;
const cellValue = (cell) => (isNotReturned(cell) ? NOT_RETURNED : Number(cell));

const valueProblem = (code, line, task, value) => ({ code, line, task, value });
// A check gives no problem or one: the empty list is the valid cell, never a null sentinel (DES-1).
const problemsUnless = (valid, problem) => (valid ? [] : [problem]);
const baseRow = (columns, line) => {
  const [task, agent, model, effort] = columns;
  return { task, line, columns, agent, model, effort };
};
// The two checks both formats share. Each format lists its checks in its own order, and the first problem wins.
const determinedProblems = (line, task, determined) =>
  problemsUnless(DETERMINED_VALUES.includes(determined), valueProblem(ROW_PROBLEM.determinedInvalid, line, task, determined));
const linesProblems = (line, task, delivered) =>
  problemsUnless(isNotReturned(delivered) || isInteger(delivered), valueProblem(ROW_PROBLEM.linesInvalid, line, task, delivered));

// Format 1: determined, then the token and call pair, then lines.
function costRow(columns, line) {
  const [task, , , , tokens, calls, determined, delivered] = columns;
  const notReturned = tokens === NOT_RETURNED && calls === NOT_RETURNED;
  const problems = [
    ...determinedProblems(line, task, determined),
    ...problemsUnless(notReturned || isInteger(tokens), valueProblem(ROW_PROBLEM.tokensInvalid, line, task, tokens)),
    ...problemsUnless(notReturned || isInteger(calls), valueProblem(ROW_PROBLEM.callsInvalid, line, task, calls)),
    ...linesProblems(line, task, delivered),
  ];
  if (problems.length > 0) return { problem: problems[0] };
  return {
    row: {
      ...baseRow(columns, line),
      tokens: notReturned ? NOT_RETURNED : Number(tokens),
      calls: notReturned ? NOT_RETURNED : Number(calls),
      determined,
      delivered: cellValue(delivered),
    },
  };
}

// Formats 2 and 3 (DT-10): the four measured cells are all integers or all `—`; categories are kept apart, never summed.
// Its order is determined, then the measures, then lines.
function measuredRow(columns, line) {
  const [task, , , , turns, cacheRead, cacheCreate, output, determined, delivered] = columns;
  const measured = [turns, cacheRead, cacheCreate, output];
  const measuresValid = measured.every(isInteger) || measured.every(isNotReturned);
  const problems = [
    ...determinedProblems(line, task, determined),
    ...problemsUnless(measuresValid, { code: ROW_PROBLEM.measuredInvalid, line, task }),
    ...linesProblems(line, task, delivered),
  ];
  if (problems.length > 0) return { problem: problems[0] };
  return {
    row: {
      ...baseRow(columns, line),
      turns: cellValue(turns),
      cacheRead: cellValue(cacheRead),
      cacheCreate: cellValue(cacheCreate),
      output: cellValue(output),
      determined,
      delivered: cellValue(delivered),
      legacy: false,
    },
  };
}

function rowResult(columns, line, measuredLog) {
  if (!measuredLog) return costRow(columns, line);
  if (columns.length === MEASURED_WIDTH) return measuredRow(columns, line);
  const parsed = costRow(columns, line);
  return parsed.row ? { row: { ...parsed.row, legacy: true } } : parsed;
}

function parseCost(lines, version) {
  const sectionIndex = lines.findIndex((line) => COST_SECTION.test(line));
  if (sectionIndex === -1) return { costRows: [], problems: [{ code: TABLE_PROBLEM.sectionMissing }] };
  const measuredLog = MEASURED_FORMATS.includes(version);
  const accepted = measuredLog ? [MEASURED_WIDTH, LEGACY_WIDTH] : [LEGACY_WIDTH];
  const costRows = [];
  const problems = [];
  let tableSeen = false;
  let candidates = 0;
  lines.forEach((text, index) => {
    if (index <= sectionIndex || !TABLE_ROW.test(text)) return;
    tableSeen = true;
    const trimmed = text.trim();
    if (SEPARATOR_ROW.test(trimmed) || !COST_ROW.test(trimmed)) return;
    candidates += 1;
    const line = index + 1;
    // The cells between the outer borders, an empty one included: dropping every empty cell made a row of
    // nine physical columns with one empty count as eight (R1-P3). A row whose cells are an accepted width with
    // an empty one still reports the count of the filled ones, as before; any other row reports its cells.
    const cells = trimmed.split("|").map((column) => column.trim()).slice(1, trimmed.endsWith("|") ? -1 : undefined);
    const columns = cells.filter((column) => column);
    if (!accepted.includes(cells.length) || columns.length !== cells.length) {
      const problem = { code: ROW_PROBLEM.columnCount, line, task: columns[0], count: accepted.includes(cells.length) ? columns.length : cells.length };
      if (measuredLog) problem.expected = MEASURED_WIDTH;
      problems.push(problem);
      return;
    }
    const parsed = rowResult(columns, line, measuredLog);
    if (parsed.problem) problems.push(parsed.problem);
    else costRows.push(parsed.row);
  });
  if (tableSeen && candidates === 0) problems.push({ code: TABLE_PROBLEM.tableEmpty });
  return { costRows, problems };
}

// The lines come from `markdownLines` (`core/markdown.js`): fenced blocks blanked, and each line without any
// final `\r`. The block and field forms end in `$`, so a CRLF log read as zero blocks (gate of
// task-progress-log) and a last line ending in a lone `\r` lost its field (class C4, review of P2.59); a log
// that quotes its own format inside a fence would otherwise declare it. Line numbers do not change.
export function parse(rawText) {
  const lines = markdownLines(String(rawText ?? ""));
  const marker = FORMAT_MARKER.exec(lines.join("\n"));
  const version = marker ? Number(marker[1]) : 0;
  const { costRows, problems } = parseCost(lines, version);
  const { blocks, blockRecords } = parseBlocks(lines);
  return {
    declared: marker !== null,
    version,
    blocks,
    blockRecords,
    costRows,
    problems,
  };
}
