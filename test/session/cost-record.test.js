import { test } from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "../../src/sdd/execution-parser.js";
import {
  COST_ROLE_INTENT,
  PACK_MODE_ROLES,
  appendCostRow,
  applyCost,
  commissionMarker,
  findCommission,
  formatCostRow,
  fullReadsOf,
  planCost,
  resolveDetermined,
} from "../../src/session/cost-record.js";
import { DISK_QUERIES } from "../../src/sdd/local-copy.js";
import { sumByCategory, usageRecords } from "../../src/session/transcript-usage.js";
import { tempDir } from "../../scripts/lib/tmp.mjs";
import {
  COST_HEADER,
  COST_LOG,
  COST_LOG_PATH,
  COST_MARKER,
  COST_REVIEW_ROW,
  COST_TRANSCRIPT,
  addSubagent,
  assistantLine,
  claudeProjectDir,
  costUserLine,
  setupCostProject,
  usage,
} from "../helpers/cost-project.js";

const MARKER = "mgr-commission: process-token-economy P1.11 task 1";

const userLine = (content) => JSON.stringify({ type: "user", message: { role: "user", content } });

const commissionTranscript = (marker) => [
  costUserLine(marker),
  assistantLine("m1", usage(10, 100, 5, 7)),
  assistantLine("m1", usage(10, 100, 5, 7)),
  assistantLine("m2", usage(3, 200, 0, 20)),
].join("\n");

const readLine = (input) => JSON.stringify({
  type: "assistant",
  message: { id: "r", usage: usage(1, 1, 1, 1), content: [{ type: "tool_use", name: "Read", input }] },
});

const cells = { task: "P1.11", agent: "mgr-task", model: "sonnet", effort: "high" };

const FORMAT_1 = "<!-- mgr-execution-format: 1 -->";
const FORMAT_2 = "<!-- mgr-execution-format: 2 -->";
const FORMAT_3 = "<!-- mgr-execution-format: 3 -->";
const FORMAT_4 = "<!-- mgr-execution-format: 4 -->";
const HEADER_LINE = "| task | agente | modelo | esforço | turnos | lidos do cache | gravados no cache | saída | determinado | linhas |";
const SEPARATOR = "|---|---|---|---|---|---|---|---|---|---|";
const TABLE_HEADER = [HEADER_LINE, SEPARATOR].join("\n");
const TITLE = "## Custo de comissão";
const ROW_OLD = "| P1.10 | mgr-task | sonnet | high | 1 | 2 | 3 | 4 | forma | 5 |";
const ROW_NEW = formatCostRow({
  ...cells,
  task: "P1.12",
  measurement: { state: "measured", turns: 2, cacheRead: 300, cacheCreate: 5, output: 27 },
  determined: "forma",
  lines: 40,
});

test("should build the marker from slug, task, role and round in this order", () => {
  assert.equal(commissionMarker("process-token-economy", "P1.11", "task", 1), MARKER);
});

test("should find the subagent whose first user message has the marker as its first line", () => {
  const projectDir = tempDir("cost-found");
  addSubagent(projectDir, "session-a", "agent-1.jsonl", commissionTranscript(MARKER));
  addSubagent(projectDir, "session-a", "agent-2.jsonl", commissionTranscript("mgr-commission: x P1.1 review 1"));

  const result = findCommission({ projectDir, marker: MARKER });

  assert.deepEqual(result, {
    state: "found",
    file: join(projectDir, "session-a", "subagents", "agent-1.jsonl"),
    text: commissionTranscript(MARKER),
  });
});

test("should return not-found when no subagent carries the marker", () => {
  const projectDir = tempDir("cost-missing");
  addSubagent(projectDir, "session-a", "agent-1.jsonl", commissionTranscript("mgr-commission: x P1.1 review 1"));

  assert.deepEqual(findCommission({ projectDir, marker: MARKER }), { state: "not-found" });
});

test("should return not-found when the project directory does not exist", () => {
  const projectDir = join(tempDir("cost-no-dir"), "absent");

  assert.deepEqual(findCommission({ projectDir, marker: MARKER }), { state: "not-found" });
});

test("should ignore a loose transcript directly under the project directory", () => {
  const projectDir = tempDir("cost-loose");
  writeFileSync(join(projectDir, "session.jsonl"), commissionTranscript(MARKER));

  assert.deepEqual(findCommission({ projectDir, marker: MARKER }), { state: "not-found" });
});

test("should return ambiguous with every candidate when two subagents carry the marker", () => {
  const projectDir = tempDir("cost-ambiguous");
  addSubagent(projectDir, "session-a", "agent-1.jsonl", commissionTranscript(MARKER));
  addSubagent(projectDir, "session-b", "agent-2.jsonl", commissionTranscript(MARKER));

  const result = findCommission({ projectDir, marker: MARKER });

  assert.equal(result.state, "ambiguous");
  assert.deepEqual(result.files.map((file) => file.split("/").pop()).sort(), ["agent-1.jsonl", "agent-2.jsonl"]);
});

test("should not match a marker that appears only in a later user message", () => {
  const projectDir = tempDir("cost-second-message");
  addSubagent(projectDir, "session-a", "agent-1.jsonl", [
    userLine("first prompt"),
    userLine(MARKER),
  ].join("\n"));

  assert.deepEqual(findCommission({ projectDir, marker: MARKER }), { state: "not-found" });
});

test("should match the marker when the first user message is a list of text blocks", () => {
  const projectDir = tempDir("cost-blocks");
  addSubagent(projectDir, "session-a", "agent-1.jsonl", userLine([{ type: "text", text: `${MARKER}\nbody` }]));

  assert.equal(findCommission({ projectDir, marker: MARKER }).state, "found");
});

test("should not match a first user message whose content is neither a string nor a list", () => {
  const projectDir = tempDir("cost-content-number");
  addSubagent(projectDir, "session-a", "agent-1.jsonl", userLine(5));

  assert.deepEqual(findCommission({ projectDir, marker: MARKER }), { state: "not-found" });
});

test("should not match a first user message whose first block has no text", () => {
  const projectDir = tempDir("cost-block-no-text");
  addSubagent(projectDir, "session-a", "agent-1.jsonl", userLine([{ type: "image" }]));

  assert.deepEqual(findCommission({ projectDir, marker: MARKER }), { state: "not-found" });
});

test("should not match a first user message whose content is an empty list", () => {
  const projectDir = tempDir("cost-empty-list");
  addSubagent(projectDir, "session-a", "agent-1.jsonl", userLine([]));

  assert.deepEqual(findCommission({ projectDir, marker: MARKER }), { state: "not-found" });
});

test("should not match a subagent whose first line only starts with the marker", () => {
  const projectDir = tempDir("cost-longer-line");
  addSubagent(projectDir, "session-a", "agent-1.jsonl", commissionTranscript(`${MARKER}0`));

  assert.deepEqual(findCommission({ projectDir, marker: MARKER }), { state: "not-found" });
});

test("should find the exact marker next to a subagent whose first line extends it", () => {
  const projectDir = tempDir("cost-longer-and-exact");
  addSubagent(projectDir, "session-a", "agent-1.jsonl", commissionTranscript(`${MARKER}0`));
  addSubagent(projectDir, "session-a", "agent-2.jsonl", commissionTranscript(MARKER));

  assert.deepEqual(findCommission({ projectDir, marker: MARKER }), {
    state: "found",
    file: join(projectDir, "session-a", "subagents", "agent-2.jsonl"),
    text: commissionTranscript(MARKER),
  });
});

test("should skip unparseable lines and non-user records before the first user message", () => {
  const projectDir = tempDir("cost-bad-line");
  addSubagent(projectDir, "session-a", "agent-1.jsonl", [
    "{not json",
    assistantLine("m0", usage(1, 1, 1, 1)),
    commissionTranscript(MARKER),
  ].join("\n"));

  assert.equal(findCommission({ projectDir, marker: MARKER }).state, "found");
});

test("should not match a subagent file that has no user message", () => {
  const projectDir = tempDir("cost-no-user");
  addSubagent(projectDir, "session-a", "agent-1.jsonl", assistantLine("m1", usage(1, 1, 1, 1)));

  assert.deepEqual(findCommission({ projectDir, marker: MARKER }), { state: "not-found" });
});

test("should ignore files whose name is not agent-*.jsonl", () => {
  const projectDir = tempDir("cost-name");
  addSubagent(projectDir, "session-a", "notes.jsonl", commissionTranscript(MARKER));

  assert.deepEqual(findCommission({ projectDir, marker: MARKER }), { state: "not-found" });
});

test("should propagate a read error that is not a missing directory", () => {
  const fs = {
    readdirSync() {
      throw Object.assign(new Error("denied"), { code: "EACCES" });
    },
  };

  assert.throws(() => findCommission({ projectDir: "/x", marker: MARKER, fs }), { code: "EACCES" });
});

test("should give the sums by category of the found transcript as computed by hand", () => {
  const projectDir = tempDir("cost-sums");
  addSubagent(projectDir, "session-a", "agent-1.jsonl", commissionTranscript(MARKER));
  const { text } = findCommission({ projectDir, marker: MARKER });

  assert.deepEqual(sumByCategory(usageRecords(text)), {
    turns: 2,
    cacheRead: 300,
    cacheCreate: 5,
    output: 27,
  });
});

test("should return an empty list of full reads when the transcript reads no governed file", () => {
  assert.deepEqual(fullReadsOf(commissionTranscript(MARKER)), []);
});

test("should count one whole-file read of each governed file ordered by basename", () => {
  const text = [
    readLine({ file_path: "/repo/docs/sdd/09-review-rules.md" }),
    readLine({ file_path: "/repo/specs/x/05-execution.md" }),
    readLine({ file_path: "/repo/specs/x/04-plan.md" }),
    readLine({ file_path: "/repo/specs/x/03-spec.md" }),
    readLine({ file_path: "/repo/specs/x/02-prd.md" }),
    readLine({ file_path: "/repo/.claude/skills/_shared/laws/execution-laws.md" }),
  ].join("\n");

  assert.deepEqual(fullReadsOf(text), [
    { file: "02-prd.md", count: 1 },
    { file: "03-spec.md", count: 1 },
    { file: "04-plan.md", count: 1 },
    { file: "05-execution.md", count: 1 },
    { file: "09-review-rules.md", count: 1 },
    { file: "execution-laws.md", count: 1 },
  ]);
});

test("should count repeated whole-file reads of the same governed file", () => {
  const text = [readLine({ file_path: "/repo/specs/x/04-plan.md" }), readLine({ file_path: "/repo/specs/x/04-plan.md" })].join("\n");

  assert.deepEqual(fullReadsOf(text), [{ file: "04-plan.md", count: 2 }]);
});

test("should not count a read of a governed file that carries an offset", () => {
  const text = readLine({ file_path: "/repo/specs/x/03-spec.md", offset: 10 });

  assert.deepEqual(fullReadsOf(text), []);
});

test("should not count a read of a governed file that carries a limit", () => {
  const text = readLine({ file_path: "/repo/specs/x/03-spec.md", limit: 50 });

  assert.deepEqual(fullReadsOf(text), []);
});

test("should not count a path whose basename only ends like a governed file", () => {
  const text = [
    readLine({ file_path: "/repo/specs/x/x03-spec.md" }),
    readLine({ file_path: "/repo/specs/x/04-plan.md.bak" }),
  ].join("\n");

  assert.deepEqual(fullReadsOf(text), []);
});

test("should skip a line that is not JSON and still count the reads around it", () => {
  const text = ["{not json", readLine({ file_path: "/repo/specs/x/02-prd.md" })].join("\n");

  assert.deepEqual(fullReadsOf(text), [{ file: "02-prd.md", count: 1 }]);
});

test("should not count a tool use that is not a Read of a governed file", () => {
  const text = JSON.stringify({
    type: "assistant",
    message: { id: "b", usage: usage(1, 1, 1, 1), content: [{ type: "tool_use", name: "Bash", input: { file_path: "/repo/specs/x/03-spec.md" } }] },
  });

  assert.deepEqual(fullReadsOf(text), []);
});

test("should resolve the class to the plan value when only the plan declares it", () => {
  assert.deepEqual(resolveDetermined("decisao", ""), { state: "resolved", value: "decisao" });
});

test("should resolve the class to the flag value when only the flag gives it", () => {
  assert.deepEqual(resolveDetermined("", "forma"), { state: "resolved", value: "forma" });
});

test("should resolve the class when the plan and the flag agree", () => {
  assert.deepEqual(resolveDetermined("forma", "forma"), { state: "resolved", value: "forma" });
});

test("should report a mismatch with both values when the plan and the flag differ", () => {
  assert.deepEqual(resolveDetermined("decisao", "forma"), { state: "mismatch", plan: "decisao", flag: "forma" });
});

test("should report missing when neither the plan nor the flag gives the class", () => {
  assert.deepEqual(resolveDetermined("", ""), { state: "missing" });
});

test("should write the measured sums and the declared fields in the ten columns of the row", () => {
  const row = formatCostRow({
    ...cells,
    measurement: { state: "measured", turns: 2, cacheRead: 300, cacheCreate: 5, output: 27 },
    determined: "forma",
    lines: 40,
  });

  assert.equal(row, "| P1.11 | mgr-task | sonnet | high | 2 | 300 | 5 | 27 | forma | 40 |");
});

test("should write an em dash in the four measured cells when the engine has no usage", () => {
  const row = formatCostRow({
    ...cells,
    measurement: { state: "unavailable", reason: "engine-without-usage" },
    determined: "forma",
    lines: "—",
  });

  assert.equal(row, "| P1.11 | mgr-task | sonnet | high | — | — | — | — | forma | — |");
});

test("should write a row that the log parser accepts as a format 2 cost row", () => {
  const row = formatCostRow({
    ...cells,
    measurement: { state: "measured", turns: 2, cacheRead: 300, cacheCreate: 5, output: 27 },
    determined: "forma",
    lines: 40,
  });
  const log = [
    FORMAT_2,
    "## Custo de comissão",
    "",
    TABLE_HEADER,
    row,
  ].join("\n");

  const parsed = parse(log);

  assert.deepEqual(parsed.problems, []);
  assert.equal(parsed.costRows[0].cacheRead, 300);
  assert.equal(parsed.costRows[0].legacy, false);
});

test("should append the row after the last table line of the cost section", () => {
  const log = [FORMAT_2, TITLE, "", TABLE_HEADER, ROW_OLD, "", "Closing note."].join("\n");

  const result = appendCostRow(log, ROW_NEW, HEADER_LINE);

  assert.deepEqual(result, {
    state: "appended",
    text: [FORMAT_2, TITLE, "", TABLE_HEADER, ROW_OLD, ROW_NEW, "", "Closing note."].join("\n"),
  });
});

test("should append the row after the last line of the log when the table is the last thing in it", () => {
  const log = [FORMAT_2, TITLE, "", TABLE_HEADER, ROW_OLD].join("\n");

  const result = appendCostRow(log, ROW_NEW, HEADER_LINE);

  assert.equal(result.text, [FORMAT_2, TITLE, "", TABLE_HEADER, ROW_OLD, ROW_NEW].join("\n"));
});

test("should add the row right after the separator when the table has no rows yet", () => {
  const log = [FORMAT_2, TITLE, "", HEADER_LINE, SEPARATOR, "", "Closing note."].join("\n");

  const result = appendCostRow(log, ROW_NEW, HEADER_LINE);

  assert.equal(result.text, [FORMAT_2, TITLE, "", HEADER_LINE, SEPARATOR, ROW_NEW, "", "Closing note."].join("\n"));
});

test("should add the table with no blank line after it when the cost heading is the last line", () => {
  const log = [FORMAT_2, TITLE].join("\n");

  const result = appendCostRow(log, ROW_NEW, HEADER_LINE);

  assert.equal(result.text, [FORMAT_2, TITLE, TABLE_HEADER, ROW_NEW].join("\n"));
});

test("should add the header, the derived separator and the row when the section has no table", () => {
  const log = [FORMAT_2, TITLE, "", "Closing note."].join("\n");

  const result = appendCostRow(log, ROW_NEW, HEADER_LINE);

  assert.equal(result.text, [FORMAT_2, TITLE, TABLE_HEADER, ROW_NEW, "", "Closing note."].join("\n"));
});

test("should derive a separator with one cell for each cell of a three column header", () => {
  const log = [FORMAT_2, TITLE, "Only prose."].join("\n");

  const result = appendCostRow(log, ROW_NEW, "| a | b | c |");

  assert.equal(result.text, [FORMAT_2, TITLE, "| a | b | c |", "|---|---|---|", ROW_NEW, "", "Only prose."].join("\n"));
});

test("should create the cost section at the end when the log has no section and no final newline", () => {
  const log = [FORMAT_2, "# Log"].join("\n");

  const result = appendCostRow(log, ROW_NEW, HEADER_LINE);

  assert.equal(result.text, `${log}\n\n${TITLE}\n\n${TABLE_HEADER}\n${ROW_NEW}\n`);
});

test("should create the cost section at the end when the log already ends with a newline", () => {
  const log = `${FORMAT_2}\n# Log\n`;

  const result = appendCostRow(log, ROW_NEW, HEADER_LINE);

  assert.equal(result.text, `${log}\n${TITLE}\n\n${TABLE_HEADER}\n${ROW_NEW}\n`);
});

test("should add exactly one line to the log when the row is appended", () => {
  const log = [FORMAT_2, TITLE, "", TABLE_HEADER, ROW_OLD].join("\n");

  const { text } = appendCostRow(log, ROW_NEW, HEADER_LINE);

  assert.equal(text.split("\n").length, log.split("\n").length + 1);
  assert.equal(parse(text).costRows.length, parse(log).costRows.length + 1);
});

test("should ignore a table that belongs to a later level 2 section when it looks for the last table line", () => {
  const log = [FORMAT_2, TITLE, "", TABLE_HEADER, ROW_OLD, "", "## Notes", "| x | y |"].join("\n");

  const result = appendCostRow(log, ROW_NEW, HEADER_LINE);

  assert.equal(result.text, [FORMAT_2, TITLE, "", TABLE_HEADER, ROW_OLD, ROW_NEW, "", "## Notes", "| x | y |"].join("\n"));
});

test("should ignore a table that belongs to a later level 1 section when it looks for the last table line", () => {
  const log = [FORMAT_2, TITLE, "", TABLE_HEADER, ROW_OLD, "", "# Notes", "| x | y |"].join("\n");

  const result = appendCostRow(log, ROW_NEW, HEADER_LINE);

  assert.equal(result.text, [FORMAT_2, TITLE, "", TABLE_HEADER, ROW_OLD, ROW_NEW, "", "# Notes", "| x | y |"].join("\n"));
});

test("should keep looking for the last table line past a level 3 heading", () => {
  const log = [FORMAT_2, TITLE, "", TABLE_HEADER, ROW_OLD, "### Detail", "| x | y |"].join("\n");

  const result = appendCostRow(log, ROW_NEW, HEADER_LINE);

  assert.equal(result.text, [FORMAT_2, TITLE, "", TABLE_HEADER, ROW_OLD, "### Detail", "| x | y |", ROW_NEW].join("\n"));
});

test("should put the header under the cost heading when only a later section has a table", () => {
  const log = [FORMAT_2, TITLE, "Only prose.", "## Notes", "| x | y |"].join("\n");

  const result = appendCostRow(log, ROW_NEW, HEADER_LINE);

  assert.equal(result.text, [FORMAT_2, TITLE, TABLE_HEADER, ROW_NEW, "", "Only prose.", "## Notes", "| x | y |"].join("\n"));
});

test("should not take a cost heading written inside a fenced block for the section", () => {
  const log = [FORMAT_2, "```", TITLE, "```", TITLE, "", TABLE_HEADER, ROW_OLD].join("\n");

  const result = appendCostRow(log, ROW_NEW, HEADER_LINE);

  assert.equal(result.text, [FORMAT_2, "```", TITLE, "```", TITLE, "", TABLE_HEADER, ROW_OLD, ROW_NEW].join("\n"));
});

test("should keep a CRLF log in CRLF when the row goes in the middle of it", () => {
  const log = [FORMAT_2, TITLE, "", TABLE_HEADER, ROW_OLD, "", "Closing note."].join("\r\n");

  const result = appendCostRow(log, ROW_NEW, HEADER_LINE);

  assert.equal(result.text, [FORMAT_2, TITLE, "", TABLE_HEADER, ROW_OLD, ROW_NEW, "", "Closing note."].join("\r\n"));
});

test("should keep a CRLF log in CRLF when the row goes after the last line of it", () => {
  const log = [FORMAT_2, TITLE, "", TABLE_HEADER, ROW_OLD].join("\r\n");

  const result = appendCostRow(log, ROW_NEW, HEADER_LINE);

  assert.equal(result.text, [FORMAT_2, TITLE, "", TABLE_HEADER, ROW_OLD, ROW_NEW].join("\r\n"));
});

test("should create the cost section with CRLF endings when the log is CRLF", () => {
  const log = `${FORMAT_2}\r\n# Log\r\n`;

  const result = appendCostRow(log, ROW_NEW, HEADER_LINE);

  assert.equal(result.text, `${log}\r\n${TITLE}\r\n\r\n${HEADER_LINE}\r\n${SEPARATOR}\r\n${ROW_NEW}\r\n`);
});

test("should refuse with cost-row-not-visible when a fence that never closes hides the new section", () => {
  const log = [FORMAT_2, "```", "open fence"].join("\n");

  assert.deepEqual(appendCostRow(log, ROW_NEW, HEADER_LINE), { state: "refused", code: "cost-row-not-visible" });
});

test("should refuse with cost-row-not-visible when the row is not one the parser reads as a cost row", () => {
  const log = [FORMAT_2, TITLE, "", TABLE_HEADER, ROW_OLD].join("\n");

  assert.deepEqual(appendCostRow(log, "| not a task row |", HEADER_LINE), { state: "refused", code: "cost-row-not-visible" });
});

test("should refuse a format 1 log and name the code without changing the caller's text", () => {
  const log = [FORMAT_1, TITLE, "", TABLE_HEADER, ROW_OLD].join("\n");

  assert.deepEqual(appendCostRow(log, ROW_NEW, HEADER_LINE), { state: "refused", code: "execution-format-1" });
});

test("should refuse a log of a version that is not 2 or 3 with the same code", () => {
  const log = [FORMAT_4, TITLE, "", TABLE_HEADER, ROW_OLD].join("\n");

  assert.deepEqual(appendCostRow(log, ROW_NEW, HEADER_LINE), { state: "refused", code: "execution-format-1" });
});

test("should append the row to a format 3 log, as to a format 2 log", () => {
  const log = [FORMAT_3, TITLE, "", TABLE_HEADER, ROW_OLD].join("\n");

  assert.equal(appendCostRow(log, ROW_NEW, HEADER_LINE).state, "appended");
});

test("should refuse a log without a format marker with the same code", () => {
  const log = [TITLE, "", TABLE_HEADER, ROW_OLD].join("\n");

  assert.deepEqual(appendCostRow(log, ROW_NEW, HEADER_LINE), { state: "refused", code: "execution-format-1" });
});

const REQUEST = { slug: "x", taskId: "P0.1", role: "review", round: 1, determined: "", lines: "—" };
const claudeDir = (project) => claudeProjectDir(join(project.home, ".claude"), project.root);
const planFor = (project, overrides = {}, injected = {}) =>
  planCost(project.root, { ...REQUEST, ...overrides }, { home: project.home, env: {}, ...injected });
const logOf = (project) => readFileSync(join(project.root, COST_LOG_PATH), "utf8");
const transcriptFor = (marker) => COST_TRANSCRIPT.replace(COST_MARKER, marker);
const DASHES = "— | — | — | —";

test("should measure the commission and build the row, the marker and the log file", () => {
  const project = setupCostProject();

  assert.deepEqual(planFor(project), {
    outcome: "measured",
    marker: COST_MARKER,
    measurement: {
      state: "measured",
      turns: 2,
      cacheRead: 300,
      cacheCreate: 5,
      output: 27,
      file: join(claudeDir(project), "session-a", "subagents", "agent-1.jsonl"),
    },
    fullReads: [],
    forbiddenReads: [],
    modelSource: "policy",
    row: COST_REVIEW_ROW,
    engineNames: ["claude-code"],
    file: COST_LOG_PATH,
  });
});

const withModel = (line, model) => {
  const entry = JSON.parse(line);
  entry.message.model = model;
  return JSON.stringify(entry);
};
const modelTranscript = (...models) => [
  costUserLine(COST_MARKER),
  ...models.map((model, index) => withModel(assistantLine(`m${index}`, usage(1, 100, 5, 7)), model)),
].join("\n");
const modelCell = (result) => result.row.split(" | ")[2];

test("should keep the policy value and mark the transcript source when the transcript model equals the config", () => {
  const result = planFor(setupCostProject({ transcript: modelTranscript("claude-opus-5") }));

  assert.equal(modelCell(result), "opus");
  assert.equal(result.modelSource, "transcript");
});

test("should report the transcript model when it differs from the configured one", () => {
  const project = setupCostProject({ transcript: modelTranscript("claude-sonnet-5-5") });
  writeFileSync(
    join(project.root, ".mgr-core", "config.json"),
    JSON.stringify({ agents: { review: { model: { "claude-code": "haiku" }, effort: "high" } } }),
  );

  const result = planFor(project);

  assert.equal(modelCell(result), "sonnet");
  assert.equal(result.modelSource, "transcript");
});

test("should report the model id as is when it has no documented alias", () => {
  const result = planFor(setupCostProject({ transcript: modelTranscript("glm-9") }));

  assert.equal(modelCell(result), "glm-9");
  assert.equal(result.modelSource, "transcript");
});

test("should join the distinct mapped models sorted with a plus sign and collapse equal aliases", () => {
  const result = planFor(setupCostProject({
    transcript: modelTranscript("claude-sonnet-5-5", "claude-haiku-5", "claude-sonnet-4"),
  }));

  assert.equal(modelCell(result), "haiku+sonnet");
  assert.equal(result.modelSource, "transcript");
});

test("should use the policy model and the policy source when the transcript records no model", () => {
  const result = planFor(setupCostProject({ transcript: modelTranscript(undefined, "") }));

  assert.equal(modelCell(result), "opus");
  assert.equal(result.modelSource, "policy");
});

test("should read the model only from assistant records", () => {
  const userWithModel = JSON.stringify({ type: "user", message: { role: "user", model: "claude-haiku-5", content: "x" } });
  const transcript = [modelTranscript("claude-sonnet-5-5"), userWithModel].join("\n");
  const result = planFor(setupCostProject({ transcript }));

  assert.equal(modelCell(result), "sonnet");
});

test("should leave the synthetic record out of the model cell", () => {
  const result = planFor(setupCostProject({ transcript: modelTranscript("<synthetic>", "claude-sonnet-5-5") }));

  assert.equal(modelCell(result), "sonnet");
  assert.equal(result.modelSource, "transcript");
});

test("should use the policy model when the only recorded model is synthetic", () => {
  const result = planFor(setupCostProject({ transcript: modelTranscript("<synthetic>") }));

  assert.equal(modelCell(result), "opus");
  assert.equal(result.modelSource, "policy");
});

test("should keep the effort from the policy when the transcript model is used", () => {
  const result = planFor(setupCostProject({ transcript: modelTranscript("claude-sonnet-5-5") }));

  assert.equal(result.row.split(" | ")[3], "high");
});

test("should return the whole-file reads of the commission transcript in the measured result", () => {
  const transcript = [
    costUserLine(COST_MARKER),
    readLine({ file_path: "/repo/specs/x/04-plan.md" }),
    readLine({ file_path: "/repo/specs/x/04-plan.md", offset: 1 }),
    assistantLine("m1", usage(1, 100, 5, 7)),
  ].join("\n");
  const project = setupCostProject({ transcript });

  assert.deepEqual(planFor(project).fullReads, [{ file: "04-plan.md", count: 1 }]);
});

test("should build the task-review row with the model and the effort of the task-review intent", () => {
  const project = setupCostProject({ transcript: transcriptFor("mgr-commission: x P0.1 task-review 1") });
  writeFileSync(
    join(project.root, ".mgr-core", "config.json"),
    JSON.stringify({ agents: { "task-review": { model: { "claude-code": "haiku" }, effort: "low" } } }),
  );

  const result = planFor(project, { role: "task-review" });

  assert.equal(result.outcome, "measured");
  assert.equal(result.row, "| P0.1 | mgr-task-review | haiku | low | 2 | 300 | 5 | 27 | forma | — |");
});

test("should use the task agent, its policy, the round and the lines of the request", () => {
  const project = setupCostProject({ transcript: transcriptFor("mgr-commission: x P0.1 task 2") });

  const result = planFor(project, { role: "task", round: 2, lines: 0 });

  assert.equal(result.row, "| P0.1 | mgr-task | sonnet | high | 2 | 300 | 5 | 27 | forma | 0 |");
  assert.equal(result.marker, "mgr-commission: x P0.1 task 2");
});

test("should not take the commission of another round or another role", () => {
  const project = setupCostProject();

  assert.deepEqual(planFor(project, { role: "task" }).reasons, [{ code: "commission-not-found" }]);
  assert.deepEqual(planFor(project, { round: 2 }).reasons, [{ code: "commission-not-found" }]);
});

test("should refuse no-plan with the slug and the marker for a slug that is not a listed feature", () => {
  const project = setupCostProject();

  for (const slug of ["nope", "..", "x/../x", "archive"]) {
    assert.deepEqual(planFor(project, { slug }), {
      outcome: "refused",
      marker: commissionMarker(slug, "P0.1", "review", 1),
      reasons: [{ code: "no-plan", slug }],
    }, slug);
  }
});

test("should refuse not-a-regular-file when the plan path is a directory", () => {
  const project = setupCostProject();
  rmSync(join(project.root, "specs", "x", "04-plan.md"));
  mkdirSync(join(project.root, "specs", "x", "04-plan.md"));

  assert.deepEqual(planFor(project).reasons, [{ code: "not-a-regular-file", file: "specs/x/04-plan.md" }]);
});

test("should refuse unknown-task for a task the plan does not have", () => {
  const project = setupCostProject();

  assert.deepEqual(planFor(project, { taskId: "P9.9" }).reasons, [{ code: "unknown-task" }]);
});

test("should refuse determined-missing when neither the plan nor the request has the class", () => {
  const project = setupCostProject({ transcript: transcriptFor("mgr-commission: x P0.2 review 1") });

  assert.deepEqual(planFor(project, { taskId: "P0.2" }).reasons, [{ code: "determined-missing" }]);
});

test("should take the class from the request when the plan has none", () => {
  const project = setupCostProject({ transcript: transcriptFor("mgr-commission: x P0.2 review 1") });

  assert.ok(planFor(project, { taskId: "P0.2", determined: "decisao" }).row.includes("| decisao |"));
});

test("should ignore a class of the plan outside the vocabulary and use the request", () => {
  const project = setupCostProject({ transcript: transcriptFor("mgr-commission: x P0.3 review 1") });

  assert.ok(planFor(project, { taskId: "P0.3", determined: "forma" }).row.includes("| forma |"));
  assert.deepEqual(planFor(project, { taskId: "P0.3" }).reasons, [{ code: "determined-missing" }]);
});

test("should refuse determined-mismatch with both classes when the request differs from the plan", () => {
  const project = setupCostProject();

  assert.deepEqual(planFor(project, { determined: "decisao" }).reasons, [{ code: "determined-mismatch", plan: "forma", flag: "decisao" }]);
});

test("should accept the same class in the plan and in the request", () => {
  const project = setupCostProject();

  assert.equal(planFor(project, { determined: "forma" }).outcome, "measured");
});

test("should refuse commission-ambiguous with both transcripts", () => {
  const project = setupCostProject();
  addSubagent(claudeDir(project), "session-b", "agent-2.jsonl", COST_TRANSCRIPT);

  const [reason] = planFor(project).reasons;

  assert.equal(reason.code, "commission-ambiguous");
  assert.equal(reason.files.length, 2);
});

test("should measure as unavailable with transcript-unreadable when a candidate transcript cannot be read", () => {
  const project = setupCostProject();
  mkdirSync(join(claudeDir(project), "session-b", "subagents", "agent-2.jsonl"), { recursive: true });

  const result = planFor(project);

  assert.equal(result.outcome, "measured");
  assert.deepEqual(result.measurement, { state: "unavailable", reason: "transcript-unreadable" });
  assert.equal(result.row, `| P0.1 | mgr-review | opus | high | ${DASHES} | forma | — |`);
});

test("should measure as unavailable with transcript-unreadable when the filesystem denies a listing", () => {
  const project = setupCostProject();
  const fs = {
    readdirSync() {
      throw Object.assign(new Error("denied"), { code: "EACCES", syscall: "scandir" });
    },
  };

  assert.deepEqual(planFor(project, {}, { fs }).measurement, { state: "unavailable", reason: "transcript-unreadable" });
});

test("should let an internal error of Node with a code and no syscall go up", () => {
  const project = setupCostProject();
  const fs = {
    readdirSync() {
      throw Object.assign(new TypeError("bad argument"), { code: "ERR_INVALID_ARG_TYPE" });
    },
  };

  assert.throws(() => planFor(project, {}, { fs }), { code: "ERR_INVALID_ARG_TYPE" });
});

test("should let an error without a filesystem code go up", () => {
  const project = setupCostProject();
  const fs = {
    readdirSync() {
      throw new TypeError("defect");
    },
  };

  assert.throws(() => planFor(project, {}, { fs }), TypeError);
});

test("should measure as unavailable with no-usage-record when the transcript has no assistant record", () => {
  const project = setupCostProject({ transcript: costUserLine(COST_MARKER) });

  assert.deepEqual(planFor(project).measurement, { state: "unavailable", reason: "no-usage-record" });
});

test("should write dashes in the model, the effort and the measured cells for an engine without usage", () => {
  const project = setupCostProject({ engines: ["copilot"], withoutTranscript: true });

  const result = planFor(project, { role: "task" });

  assert.deepEqual(result.measurement, { state: "unavailable", reason: "engine-without-usage" });
  assert.equal(result.row, `| P0.1 | mgr-task | — | — | ${DASHES} | forma | — |`);
  assert.deepEqual(result.engineNames, ["copilot"]);
});

test("should name every engine of the manifest, the unknown ones included", () => {
  const project = setupCostProject({ engines: ["copilot", "custom"], withoutTranscript: true });

  assert.deepEqual(planFor(project).engineNames, ["copilot", "custom"]);
});

test("should treat a manifest without engines, with an empty list or with a text as no engine", () => {
  for (const manifest of [{}, { engines: [] }, { engines: "claude-code" }]) {
    const project = setupCostProject({ withoutTranscript: true });
    writeFileSync(join(project.root, ".mgr-core", "manifest.json"), JSON.stringify(manifest));

    const result = planFor(project, { role: "task" });

    assert.deepEqual(result.engineNames, [], JSON.stringify(manifest));
    assert.deepEqual(result.measurement, { state: "unavailable", reason: "engine-without-usage" }, JSON.stringify(manifest));
    assert.equal(result.row, `| P0.1 | mgr-task | — | — | ${DASHES} | forma | — |`, JSON.stringify(manifest));
  }
});

test("should treat a project without a manifest file as no engine", () => {
  const project = setupCostProject({ withoutTranscript: true });
  rmSync(join(project.root, ".mgr-core", "manifest.json"));

  const result = planFor(project, { role: "task" });

  assert.deepEqual(result.engineNames, []);
  assert.deepEqual(result.measurement, { state: "unavailable", reason: "engine-without-usage" });
});

test("should look for the transcripts under CLAUDE_CONFIG_DIR when it is set and under home when it is empty", () => {
  const project = setupCostProject({ withoutTranscript: true });
  const configDir = tempDir("cost-config-dir-");
  addSubagent(claudeProjectDir(configDir, project.root), "session-a", "agent-1.jsonl", COST_TRANSCRIPT);

  assert.equal(planFor(project, {}, { env: { CLAUDE_CONFIG_DIR: configDir } }).outcome, "measured");
  assert.deepEqual(planFor(project, {}, { env: { CLAUDE_CONFIG_DIR: "" } }).reasons, [{ code: "commission-not-found" }]);
});

test("should append the measured row to the log and read it back", () => {
  const project = setupCostProject();

  const written = applyCost(project.root, planFor(project), COST_HEADER);

  assert.deepEqual(written, { outcome: "written", file: COST_LOG_PATH });
  assert.equal(logOf(project), COST_LOG.replace("| 5 |\n", `| 5 |\n${COST_REVIEW_ROW}\n`));
  assert.equal(parse(logOf(project)).costRows.length, 2);
});

test("should write the header it receives when the log has no cost section", () => {
  const project = setupCostProject({ log: "<!-- mgr-execution-format: 2 -->\n# Log\n" });

  applyCost(project.root, planFor(project), HEADER_LINE);

  assert.ok(logOf(project).includes(`${HEADER_LINE}\n`));
  assert.ok(logOf(project).includes(`${COST_REVIEW_ROW}\n`));
});

test("should refuse no-execution-log and create no file when the log is absent", () => {
  const project = setupCostProject({ withoutLog: true });

  const written = applyCost(project.root, planFor(project), COST_HEADER);

  assert.deepEqual(written, { outcome: "refused", reasons: [{ code: "no-execution-log" }] });
  assert.equal(readdirSync(join(project.root, "specs", "x")).includes("05-execution.md"), false);
});

test("should refuse execution-format-1 with the log byte for byte intact", () => {
  const legacy = COST_LOG.replace("format: 2", "format: 1");
  const project = setupCostProject({ log: legacy });

  assert.deepEqual(applyCost(project.root, planFor(project), COST_HEADER).reasons, [{ code: "execution-format-1" }]);
  assert.equal(logOf(project), legacy);
});

test("should refuse cost-row-not-visible when the section sits in a fence never closed", () => {
  const hidden = "<!-- mgr-execution-format: 2 -->\n# Log\n\n```\n## Custo de comissão\n";
  const project = setupCostProject({ log: hidden });

  assert.deepEqual(applyCost(project.root, planFor(project), COST_HEADER).reasons, [{ code: "cost-row-not-visible" }]);
  assert.equal(logOf(project), hidden);
});

test("should refuse log-changed without an error and leave the log intact when it changes between the read and the write", () => {
  const project = setupCostProject();
  const reads = { ...DISK_QUERIES, read: (descriptor) => Buffer.concat([readFileSync(descriptor), Buffer.from("changed\n")]) };

  const written = applyCost(project.root, planFor(project), COST_HEADER, { reads });

  assert.deepEqual(written, { outcome: "refused", reasons: [{ code: "log-changed", file: COST_LOG_PATH }] });
  assert.equal(logOf(project), COST_LOG);
});

test("should refuse write-failed with the error code and leave the log intact when the write fails", () => {
  const project = setupCostProject();
  const writeFileSyncFailing = () => {
    throw Object.assign(new Error("disk"), { code: "ENOSPC" });
  };

  const written = applyCost(project.root, planFor(project), COST_HEADER, { writeFileSync: writeFileSyncFailing });

  assert.deepEqual(written, { outcome: "refused", reasons: [{ code: "write-failed", file: COST_LOG_PATH, error: "ENOSPC" }] });
  assert.equal(logOf(project), COST_LOG);
});

test("should refuse write-failed with not-utf8 and leave the bytes of the log intact", () => {
  const project = setupCostProject();
  const bytes = Buffer.concat([Buffer.from(COST_LOG), Buffer.from([0xff, 0x0a])]);
  writeFileSync(join(project.root, COST_LOG_PATH), bytes);

  const written = applyCost(project.root, planFor(project), COST_HEADER);

  assert.deepEqual(written.reasons, [{ code: "write-failed", file: COST_LOG_PATH, error: "not-utf8" }]);
  assert.ok(readFileSync(join(project.root, COST_LOG_PATH)).equals(bytes));
});

test("should refuse write-failed with unexpected-type when the log path is a directory", () => {
  const project = setupCostProject({ withoutLog: true });
  mkdirSync(join(project.root, COST_LOG_PATH));

  assert.deepEqual(applyCost(project.root, planFor(project), COST_HEADER).reasons, [
    { code: "write-failed", file: COST_LOG_PATH, error: "unexpected-type" },
  ]);
});

test("should forbid the whole-file reads only for the roles the pack mode binds", () => {
  const spec = { file_path: "/repo/specs/x/03-spec.md" };
  const forbidden = {};
  for (const role of Object.keys(COST_ROLE_INTENT)) {
    const transcript = [costUserLine(`mgr-commission: x P0.1 ${role} 1`), readLine(spec)].join("\n");
    const result = planFor(setupCostProject({ transcript }), { role });
    assert.deepEqual(result.fullReads, [{ file: "03-spec.md", count: 1 }], role);
    forbidden[role] = result.forbiddenReads;
  }
  assert.deepEqual(forbidden, { task: [], review: [], "task-review": [{ file: "03-spec.md", count: 1 }] });
  assert.deepEqual(PACK_MODE_ROLES, ["task-review"]);
});
