import { test } from "node:test";
import assert from "node:assert/strict";
import { NOT_RETURNED, parse } from "../../src/sdd/execution-parser.js";

const HEADER = "| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |\n|---|---|---|---|---|---|---|---|";

const LOG_WITH_REAL_SHAPES = [
  "<!-- mgr-execution-format: 1 -->",
  "# Log",
  "",
  "## P0.1 — First task",
  "- **files:** a.js",
  "- **review:** independent · mgr-review · 0 standards · 0 spec",
  "",
  "## Custo de comissão",
  "",
  HEADER,
  "| P0.1 | orquestrador | opus | — | — | — | decisao | 18 |",
  "",
  "## P1.1 — Second task",
  "- **files:** b.js",
  "| P1.1 | mgr-task | haiku | low | 51767 | 6 | forma | 84 |",
  "",
  "## P1.2 a P1.5 — Grouped tasks",
  "| P1.2 a P1.5 | orquestrador | opus | — | — | — | decisao | 210 |",
  "",
].join("\n");

test("should read the declared marker and its version", () => {
  const parsed = parse(LOG_WITH_REAL_SHAPES);
  assert.equal(parsed.declared, true);
  assert.equal(parsed.version, 1);
});

test("should not recognize a malformed marker", () => {
  for (const marker of ["<!-- mgr-execution-format: -->", "<!-- mgr-execution-format 1 -->", "<!-- mgr-execution-format: 1", "mgr-execution-format: 1"]) {
    assert.equal(parse(`${marker}\n# Log\n`).declared, false, marker);
  }
});

test("should return every cost row after the cost heading, also the rows interleaved under later headings", () => {
  const { costRows, problems } = parse(LOG_WITH_REAL_SHAPES);
  assert.deepEqual(problems, []);
  assert.deepEqual(costRows.map((row) => row.task), ["P0.1", "P1.1", "P1.2 a P1.5"]);
});

test("should keep the range row with its literal task cell", () => {
  const range = parse(LOG_WITH_REAL_SHAPES).costRows.find((row) => row.task === "P1.2 a P1.5");
  assert.equal(range.delivered, 210);
  assert.equal(range.tokens, NOT_RETURNED);
});

test("should read the task blocks with their fields", () => {
  const { blocks } = parse(LOG_WITH_REAL_SHAPES);
  assert.deepEqual(blocks.map((block) => block.task), ["P0.1", "P1.1"]);
  assert.equal(blocks[0].fields.review, "independent · mgr-review · 0 standards · 0 spec");
  assert.equal(blocks[0].title, "First task");
});

test("should report each malformed cost row as data with its line, never as text", () => {
  const text = `## Custo de comissão\n\n${HEADER}\n| P0.1 | a | b | c | 1 | 2 |\n| P0.2 | a | b | c | 1.200 | 2 | forma | 3 |\n| P0.3 | a | b | c | 1 | x | forma | 3 |\n| P0.4 | a | b | c | 1 | 2 | talvez | 3 |\n| P0.5 | a | b | c | 1 | 2 | forma | muitas |\n`;
  assert.deepEqual(parse(text).problems, [
    { code: "column-count", line: 5, task: "P0.1", count: 6 },
    { code: "tokens-invalid", line: 6, task: "P0.2", value: "1.200" },
    { code: "calls-invalid", line: 7, task: "P0.3", value: "x" },
    { code: "determined-invalid", line: 8, task: "P0.4", value: "talvez" },
    { code: "lines-invalid", line: 9, task: "P0.5", value: "muitas" },
  ]);
});

test("should report a missing cost heading and a table without data rows", () => {
  assert.deepEqual(parse("# Log\n").problems, [{ code: "cost-section-missing" }]);
  assert.deepEqual(parse(`## Custo de comissão\n\n${HEADER}\n`).problems, [{ code: "cost-table-empty" }]);
});

test("should ignore a row shaped like a cost row before the cost heading", () => {
  const text = `| P0.9 | a | b | c | 1 | 2 | forma | 3 |\n## Custo de comissão\n\n${HEADER}\n| P0.1 | a | b | c | 1 | 2 | forma | 3 |\n`;
  assert.deepEqual(parse(text).costRows.map((row) => row.task), ["P0.1"]);
});

test("should accept the em dash in tokens and calls only as a pair, and in delivered lines alone", () => {
  const text = `## Custo de comissão\n\n${HEADER}\n| P0.1 | a | b | c | — | — | forma | — |\n| P0.2 | a | b | c | — | 2 | forma | 3 |\n`;
  const { costRows, problems } = parse(text);
  assert.deepEqual(costRows.map((row) => [row.task, row.tokens, row.delivered]), [["P0.1", NOT_RETURNED, NOT_RETURNED]]);
  assert.deepEqual(problems, [{ code: "tokens-invalid", line: 6, task: "P0.2", value: "—" }]);
});


const CRLF_SOURCE = [
  "<!-- mgr-execution-format: 1 -->",
  "## P0.1 — First",
  "- **files:** a.js",
  "- **review:** independent · mgr-review · 0 standards · 0 spec",
  "",
  "## Custo de comissão",
  "",
  "| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |",
  "|---|---|---|---|---|---|---|---|",
  "| P0.1 | orquestrador | opus | — | — | — | decisao | 10 |",
  "",
].join("\n");

test("should read a CRLF log as the same log in LF", () => {
  const lf = parse(CRLF_SOURCE);
  assert.equal(lf.blocks.length, 1);
  assert.deepEqual(parse(CRLF_SOURCE.replaceAll("\n", "\r\n")), lf);
});

test("should not take a marker, a block nor a cost row written inside a fenced block", () => {
  const fenced = ["# Log", "```markdown", ...CRLF_SOURCE.split("\n"), "```", ""].join("\n");
  const result = parse(fenced);
  assert.equal(result.declared, false);
  assert.deepEqual(result.blocks, []);
  assert.deepEqual(result.costRows, []);
});

test("should count the empty cells of a cost row, so nine physical columns are not eight", () => {
  const text = `## Custo de comissão\n\n${HEADER}\n| P0.1 | a | b | c | 1 | 2 | forma | 3 | |\n| P0.2 | a | | c | 1 | 2 | forma | 3 |\n| P0.3 | a | b | c | 1 | 2 | forma | 3\n`;
  const result = parse(text);
  assert.deepEqual(result.problems, [
    { code: "column-count", line: 5, task: "P0.1", count: 9 },
    { code: "column-count", line: 6, task: "P0.2", count: 7 },
  ]);
  assert.deepEqual(result.costRows.map((row) => row.task), ["P0.3"]);
});

test("should not declare the format from a marker spread over several lines", () => {
  for (const marker of ["<!--\nmgr-execution-format: 1 -->", "<!-- mgr-execution-format:\n1 -->", "<!-- mgr-execution-format: 1\n-->"]) {
    assert.equal(parse(CRLF_SOURCE.replace("<!-- mgr-execution-format: 1 -->", marker)).declared, false);
  }
});

test("should report the physical cells of a row with fewer than eight, an empty one included", () => {
  const text = `## Custo de comissão\n\n${HEADER}\n| P0.1 | a | | c | 1 | 2 | forma |\n`;
  assert.deepEqual(parse(text).problems, [{ code: "column-count", line: 5, task: "P0.1", count: 7 }]);
});

test("should declare the format from a marker with tabs inside it, on one line", () => {
  const result = parse(CRLF_SOURCE.replace("<!-- mgr-execution-format: 1 -->", "<!--\tmgr-execution-format:\t1\t-->"));
  assert.equal(result.declared, true);
});

test("should not open a task block from a header with a hyphen in place of the em dash", () => {
  const { blocks } = parse("<!-- mgr-execution-format: 1 -->\n## P0.1 - Hyphen title\n- **review:** independent\n");
  assert.deepEqual(blocks, []);
});

test("should end the task block at a level-2 heading separated by a tab", () => {
  const { blocks } = parse("## P0.1 — First task\n- **files:** a.js\n##\tNotes\n- **review:** independent\n");
  assert.deepEqual(blocks.map((block) => block.fields), [{ files: "a.js" }]);
});

test("should end the task block at a bare level-2 heading", () => {
  const { blocks } = parse("## P0.1 — First task\n##\n- **review:** independent\n");
  assert.deepEqual(blocks[0].fields, {});
});

test("should keep the task block open across a level-3 heading", () => {
  const { blocks } = parse("## P0.1 — First task\n### Notes\n- **review:** independent\n");
  assert.deepEqual(blocks[0].fields, { review: "independent" });
});
