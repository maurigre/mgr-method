// Parser of the execution log (`specs/<slug>/05-execution.md`): the format marker, one block per task
// (`## <taskId> — <title>` with `- **key:** value` fields) and the commission cost rows. Pure: text in,
// data out. Problems are returned as data (`{ code, line, ... }`), never as sentences: the text layer
// (or `scripts/measure-cost.mjs`) turns them into words (QUAL-8). A problem of a cost row also carries
// `task`, the literal first cell, so that `EXEC-3` can name the task of a malformed row.
//
// A cost row counts wherever it is after the `## Custo de comissão` heading, not only in the first
// table under it (E-3 of task-progress-log): the archived log of robustez-revisao-externa had 14 rows,
// and the previous parser, which stopped at the first line that was not a table row, counted 1.

import { stripFencedBlocks } from "../core/markdown.js";
import { FIELD } from "./plan-parser.js";

// One line only, as the plan marker: `\s` would match a line break and declare a marker spread over
// several lines (R1-P4 of the external review of task-progress-log).
const FORMAT_MARKER = /^[ \t]*<!--[ \t]*mgr-execution-format:[ \t]*(\d+)[ \t]*-->[ \t]*$/m;
// The em dash only, as the spec declares the block (`## <taskId> — <title>`): a hyphen let a header out of the
// form satisfy `EXEC-1` (R2-P1 of the external review). No log on disk used a hyphen when this changed.
const TASK_BLOCK = /^##\s+(P\d+\.\d+)\s+—\s+(.*)$/;
// Any level-2 heading ends the block of a task: Markdown separates the `##` from its text by a space or a
// tab, and a heading with a tab let the fields of another section count for the task before it (R2-P2).
const LEVEL_2_HEADING = /^##(?:[ \t]|$)/;
const COST_SECTION = /^##\s+Custo de comiss[ãa]o\s*$/;
const COST_ROW = /^\|\s*(P\d+\.\d+(?:\s+a\s+P\d+\.\d+)?)\s*\|/;
const TABLE_ROW = /^\s*\|/;
const SEPARATOR_ROW = /^\|(\s*-+\s*\|)+\s*$/;

export const NOT_RETURNED = "—";
const DETERMINED_VALUES = ["forma", "decisao"];
const INTEGER = /^\d+$/;

function parseBlocks(lines) {
  const blocks = [];
  let current = null;
  lines.forEach((line, index) => {
    const header = TASK_BLOCK.exec(line);
    if (header) {
      current = { task: header[1], title: header[2].trim(), line: index + 1, fields: {} };
      blocks.push(current);
      return;
    }
    if (LEVEL_2_HEADING.test(line)) {
      current = null;
      return;
    }
    const field = current && FIELD.exec(line);
    if (field && !(field[1] in current.fields)) current.fields[field[1]] = field[2].trim();
  });
  return blocks;
}

function costRow(columns, line) {
  const [task, agent, model, effort, tokens, calls, determined, delivered] = columns;
  if (!DETERMINED_VALUES.includes(determined)) return { problem: { code: "determined-invalid", line, task, value: determined } };
  const notReturned = tokens === NOT_RETURNED && calls === NOT_RETURNED;
  if (!notReturned && !INTEGER.test(tokens ?? "")) return { problem: { code: "tokens-invalid", line, task, value: tokens } };
  if (!notReturned && !INTEGER.test(calls ?? "")) return { problem: { code: "calls-invalid", line, task, value: calls } };
  if (delivered !== NOT_RETURNED && !INTEGER.test(delivered)) return { problem: { code: "lines-invalid", line, task, value: delivered } };
  return {
    row: {
      task,
      line,
      columns,
      agent,
      model,
      effort,
      tokens: notReturned ? NOT_RETURNED : Number(tokens),
      calls: notReturned ? NOT_RETURNED : Number(calls),
      determined,
      delivered: delivered === NOT_RETURNED ? NOT_RETURNED : Number(delivered),
    },
  };
}

function parseCost(lines) {
  const sectionIndex = lines.findIndex((line) => COST_SECTION.test(line));
  if (sectionIndex === -1) return { costRows: [], problems: [{ code: "cost-section-missing" }] };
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
    // nine physical columns with one empty count as eight (R1-P3). A row of eight cells with an empty one
    // still reports the count of the filled ones, as before; any other row reports its cells.
    const cells = trimmed.split("|").map((column) => column.trim()).slice(1, trimmed.endsWith("|") ? -1 : undefined);
    const columns = cells.filter((column) => column);
    if (cells.length !== 8 || columns.length !== 8) {
      problems.push({ code: "column-count", line, task: columns[0], count: cells.length === 8 ? columns.length : cells.length });
      return;
    }
    const parsed = costRow(columns, line);
    if (parsed.problem) problems.push(parsed.problem);
    else costRows.push(parsed.row);
  });
  if (tableSeen && candidates === 0) problems.push({ code: "cost-table-empty" });
  return { costRows, problems };
}

// A CRLF log is read as LF, and fenced blocks are blanked, as in `plan-parser.js`: the block and field forms
// end in `$`, so a CRLF log read as zero blocks (measured on 2026-12-02, gate of task-progress-log), and a log that
// quotes its own format inside a fence would otherwise declare it. Line numbers do not change.
export function parse(rawText) {
  const text = stripFencedBlocks(String(rawText ?? "").replaceAll("\r\n", "\n"));
  const marker = FORMAT_MARKER.exec(text);
  const lines = text.split("\n");
  const { costRows, problems } = parseCost(lines);
  return {
    declared: marker !== null,
    version: marker ? Number(marker[1]) : 0,
    blocks: parseBlocks(lines),
    costRows,
    problems,
  };
}
