import { test } from "node:test";
import assert from "node:assert/strict";
import { NOT_RETURNED, ROW_PROBLEM_CODES, parse } from "../../src/sdd/execution-parser.js";

const HEADER = "| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |\n|---|---|---|---|---|---|---|---|";
const FORMAT_2_MARKER = "<!-- mgr-execution-format: 2 -->";
const measuredLog = (rows) => `${FORMAT_2_MARKER}\n## Custo de comissão\n\n${HEADER}\n${rows.join("\n")}\n`;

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

test("should read the record of each block in its own list, and keep the task blocks as they were", () => {
  const text = "## P0.1 — First\n- **review:** block\n\n## Block P0 — Block zero\n- **review:** independent · r · 0 standards · 0 spec\n- **summary:** done\n- **open:** 0\n";
  const { blocks, blockRecords } = parse(text);
  assert.deepEqual(blocks.map((block) => [block.task, block.title, block.fields]), [["P0.1", "First", { review: "block" }]]);
  assert.deepEqual(blockRecords.map((record) => [record.block, record.title, record.line]), [["P0", "Block zero", 4]]);
  assert.deepEqual(blockRecords[0].fields, { review: "independent · r · 0 standards · 0 spec", summary: "done", open: "0" });
});

test("should not take a record of a block as the block of a task, nor the fields after it as the task's", () => {
  const text = "## P0.1 — First\n- **review:** block\n## Block P0 — Zero\n- **review:** independent\n";
  assert.deepEqual(parse(text).blocks.map((block) => block.fields), [{ review: "block" }]);
});

test("should open a record only in the declared form, with the em dash", () => {
  for (const heading of ["## Block P0 - Zero", "## Block P0 Zero", "### Block P0 — Zero", "## Blocks P0 — Zero", "## Block 0 — Zero"]) {
    assert.deepEqual(parse(`${heading}\n- **review:** block\n`).blockRecords, [], heading);
  }
});

test("should read the rows of format 3 as the rows of format 2, ten columns with the four measures", () => {
  const row = "| P0.1 | orquestrador | opus | — | — | — | — | — | decisao | 10 |";
  const text = `<!-- mgr-execution-format: 3 -->\n## Custo de comissão\n\n${HEADER}\n${row}\n`;
  const { costRows, problems, version } = parse(text);
  assert.equal(version, 3);
  assert.deepEqual(problems, []);
  assert.deepEqual(costRows.map((costRow) => [costRow.task, costRow.legacy, costRow.determined]), [["P0.1", false, "decisao"]]);
});

test("should keep an eight-column row of format 3 as a legacy row, as format 2 keeps it", () => {
  const text = `<!-- mgr-execution-format: 3 -->\n## Custo de comissão\n\n${HEADER}\n${VALID_ROW}\n`;
  const { costRows } = parse(text);
  assert.deepEqual(costRows.map((costRow) => costRow.legacy), [true]);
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

const ENDS_THE_BLOCK = ["# Title", "#", "#\tTitle", "## Notes", "##\tNotes", "##", " ## Notes", "  ## Notes", "   ## Notes", "   # Title"];
const STAYS_IN_THE_BLOCK = ["### Notes", "#### Notes", "##### Notes", "###### Notes", "    ## Notes", "\t## Notes", "##Notes", "#Title", "## Notes", "# Title"];

for (const heading of ENDS_THE_BLOCK) {
  test(`should end the task block at the heading ${JSON.stringify(heading)}`, () => {
    const { blocks } = parse(`## P0.1 — First task\n${heading}\n- **review:** independent\n`);
    assert.deepEqual(blocks[0].fields, {});
  });
}

for (const heading of STAYS_IN_THE_BLOCK) {
  test(`should keep the task block open across the line ${JSON.stringify(heading)}`, () => {
    const { blocks } = parse(`## P0.1 — First task\n${heading}\n- **review:** independent\n`);
    assert.deepEqual(blocks[0].fields, { review: "independent" });
  });
}

const OPENS_A_BLOCK = [["## P0.1 — Title", "Title"], ["##\tP0.1\t—\tTitle", "Title"]];
const OPENS_NO_BLOCK = ["## P0.1 - Title", "### P0.1 — Title", " ## P0.1 — Title", "## P0.1 — Title", "## P0.1 — Title", "##P0.1 — Title", "# P0.1 — Title", "## P0.1 — Title", "## P0.1— Title", "## P0.1 —Title"];

for (const [header, title] of OPENS_A_BLOCK) {
  test(`should open a task block at the header ${JSON.stringify(header)}`, () => {
    assert.deepEqual(parse(`${header}\n`).blocks.map((block) => [block.task, block.title]), [["P0.1", title]]);
  });
}

for (const header of OPENS_NO_BLOCK) {
  test(`should open no task block at the header ${JSON.stringify(header)}`, () => {
    assert.deepEqual(parse(`${header}\n`).blocks, []);
  });
}

const COST_SECTIONS = ["## Custo de comissão", "##\tCusto de comissao", "   ## Custo de comissão", "## Custo de comissão  ", "## Custo de comissão\t"];

for (const heading of COST_SECTIONS) {
  test(`should find the cost section at ${JSON.stringify(heading)}`, () => {
    assert.deepEqual(parse(`${heading}\n\n${HEADER}\n| P0.1 | orquestrador | opus | — | — | — | decisao | 18 |\n`).costRows.map((row) => row.task), ["P0.1"]);
  });
}

for (const heading of ["### Custo de comissão", "    ## Custo de comissão", "## Custo de comissão", "# Custo de comissão", "\t## Custo de comissão", "##Custo de comissão", "## Custo de comissão "]) {
  test(`should not take ${JSON.stringify(heading)} for the cost section`, () => {
    assert.deepEqual(parse(`${heading}\n\n${HEADER}\n| P0.1 | orquestrador | opus | — | — | — | decisao | 18 |\n`).problems, [{ code: "cost-section-missing" }]);
  });
}

const VALID_ROW = "| P0.1 | orquestrador | opus | — | — | — | decisao | 18 |";
const EIGHTH_BORDER = [...VALID_ROW].reduce((found, char, index) => (char === "|" ? [...found, index] : found), [])[7];

test("should report every cut of a cost row through its first seven cells, even next to a valid row of the task", () => {
  for (let end = "| P0.1".length; end <= EIGHTH_BORDER + 1; end += 1) {
    const cut = VALID_ROW.slice(0, end);
    const parsed = parse(`## Custo de comissão\n\n${HEADER}\n${VALID_ROW}\n${cut}\n`);
    assert.deepEqual(parsed.problems.map((problem) => [problem.code, problem.task]), [["column-count", "P0.1"]], JSON.stringify(cut));
    assert.equal(parsed.costRows.length, 1);
  }
});

test("should name every row problem code the parser can report", () => {
  const rows = [
    "| P0.1 | orquestrador | opus |",
    "| P0.1 | orquestrador | opus | — | — | — | outro | 18 |",
    "| P0.1 | orquestrador | opus | — | x | 1 | decisao | 18 |",
    "| P0.1 | orquestrador | opus | — | 1 | x | decisao | 18 |",
    "| P0.1 | orquestrador | opus | — | — | — | decisao | x |",
    "| P0.1 | orquestrador | opus | — | 1 | — | — | — | decisao | 18 |",
  ];
  const codes = parse(measuredLog(rows)).problems.map((problem) => problem.code);
  assert.deepEqual(codes, [...ROW_PROBLEM_CODES]);
});

for (const [name, space] of [["a space", " "], ["a tab", "\t"], ["a no-break space", "\u00a0"], ["no space", ""]]) {
  test(`should report a cut cost row whose ID is surrounded by ${name}, next to a valid row of the task`, () => {
    const cut = `|${space}P0.1${space}| orquestrador | opus |`;
    const parsed = parse(`## Custo de comissão\n\n${HEADER}\n${VALID_ROW}\n${cut}\n`);
    assert.deepEqual(parsed.problems.map((problem) => [problem.code, problem.task]), [["column-count", "P0.1"]]);
  });
}

test("should read a review field on the last line ending in a lone carriage return", () => {
  const { blocks } = parse("## P0.1 — First task\n- **review:** independent\r");
  assert.deepEqual(blocks[0].fields, { review: "independent" });
});

test("should read a task header on the last line ending in a lone carriage return", () => {
  assert.deepEqual(parse("## P0.1 — First task\r").blocks.map((block) => [block.task, block.title]), [["P0.1", "First task"]]);
});

test("should read a ten-column row of format 2 with its four measured cells as integers, not legacy", () => {
  const { costRows, problems } = parse(measuredLog(["| P0.1 | a | b | c | 3 | 120 | 40 | 900 | forma | 18 |"]));
  assert.deepEqual(problems, []);
  assert.deepEqual(costRows.map((row) => [row.task, row.turns, row.cacheRead, row.cacheCreate, row.output, row.delivered, row.legacy]), [["P0.1", 3, 120, 40, 900, 18, false]]);
});

test("should read the four measured cells of a format 2 row as not returned when all are em dashes", () => {
  const [row] = parse(measuredLog(["| P0.1 | a | b | c | — | — | — | — | forma | — |"])).costRows;
  assert.deepEqual([row.turns, row.cacheRead, row.cacheCreate, row.output, row.delivered], [NOT_RETURNED, NOT_RETURNED, NOT_RETURNED, NOT_RETURNED, NOT_RETURNED]);
});

for (const measured of [["3", "—", "40", "900"], ["3", "120", "40", "x"], ["x", "x", "x", "x"]]) {
  test(`should report the measured cells ${JSON.stringify(measured)} of a format 2 row as measured-invalid`, () => {
    const { costRows, problems } = parse(measuredLog([`| P0.1 | a | b | c | ${measured.join(" | ")} | forma | 18 |`]));
    assert.deepEqual(problems, [{ code: "measured-invalid", line: 6, task: "P0.1" }]);
    assert.deepEqual(costRows, []);
  });
}

test("should read an eight-column row of a format 2 log as legacy, validated like format 1", () => {
  const { costRows, problems } = parse(measuredLog(["| P0.1 | a | b | c | 1 | 2 | forma | 3 |", "| P0.2 | a | b | c | 1 | x | forma | 3 |"]));
  assert.deepEqual(costRows.map((row) => [row.task, row.tokens, row.calls, row.legacy]), [["P0.1", 1, 2, true]]);
  assert.deepEqual(problems, [{ code: "calls-invalid", line: 7, task: "P0.2", value: "x" }]);
});

test("should report a row of a format 2 log that is neither eight nor ten columns with the expected count of ten", () => {
  const { problems } = parse(measuredLog(["| P0.1 | a | b | c | 1 | 2 | 3 | forma | 18 |"]));
  assert.deepEqual(problems, [{ code: "column-count", line: 6, task: "P0.1", count: 9, expected: 10 }]);
});

test("should report only the first problem of a row in the check order of each format", () => {
  const legacyText = `## Custo de comissão\n\n${HEADER}\n| P0.1 | a | b | c | 1.200 | 2 | talvez | 3 |\n`;
  assert.deepEqual(parse(legacyText).problems, [{ code: "determined-invalid", line: 5, task: "P0.1", value: "talvez" }]);
  const { problems } = parse(
    measuredLog(["| P0.1 | a | b | c | 3 | — | 40 | 900 | forma | x |", "| P0.2 | a | b | c | 3 | — | 40 | 900 | outro | 18 |"]),
  );
  assert.deepEqual(problems, [
    { code: "measured-invalid", line: 6, task: "P0.1" },
    { code: "determined-invalid", line: 7, task: "P0.2", value: "outro" },
  ]);
});

test("should report a ten-column row of a format 2 log with an unknown determined value as determined-invalid", () => {
  const { costRows, problems } = parse(measuredLog(["| P0.1 | a | b | c | 3 | 120 | 40 | 900 | outro | 18 |"]));
  assert.deepEqual(problems, [{ code: "determined-invalid", line: 6, task: "P0.1", value: "outro" }]);
  assert.deepEqual(costRows, []);
});

test("should report a ten-column row of a format 2 log with valid measures and lines x as lines-invalid", () => {
  const { costRows, problems } = parse(measuredLog(["| P0.1 | a | b | c | 3 | 120 | 40 | 900 | forma | x |"]));
  assert.deepEqual(problems, [{ code: "lines-invalid", line: 6, task: "P0.1", value: "x" }]);
  assert.deepEqual(costRows, []);
});

test("should keep the first value of a field repeated in the block of a task, without reporting it", () => {
  const { blocks } = parse("## P0.1 — First\n- **review:** independent\n- **review:** block\n");
  assert.deepEqual(blocks, [{ task: "P0.1", title: "First", line: 1, fields: { review: "independent" } }]);
});
