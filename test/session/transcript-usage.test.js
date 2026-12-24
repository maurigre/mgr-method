import { test } from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import claudeCode from "../../src/engines/claude-code.js";
import copilot from "../../src/engines/copilot.js";
import {
  AMBIGUITY_WINDOW_MS,
  contextOf,
  currentContext,
  sumByCategory,
  transcriptEntries,
  usageRecords,
} from "../../src/session/transcript-usage.js";
import { tempDir } from "../../scripts/lib/tmp.mjs";
import { assistantLine as assistant, usage } from "../helpers/cost-project.js";
import { CONSERVATIVE_COMPACTION_POINT, TASK_MARGIN_TOKENS } from "../../src/session/context-ceiling.js";

const CONSERVATIVE_CEILING = CONSERVATIVE_COMPACTION_POINT - TASK_MARGIN_TOKENS;

const transcript = [
  assistant("m1", usage(10, 100, 5, 7)),
  JSON.stringify({ type: "user", timestamp: "2026-12-01T10:00:01Z", message: { role: "user", content: "hi" } }),
  assistant("m1", usage(10, 100, 5, 7), "2026-12-01T10:00:02Z"),
  "{not json",
  assistant("m2", usage(3, 200, 0, 20), "2026-12-01T10:00:05Z"),
  JSON.stringify({ type: "assistant", timestamp: "2026-12-01T10:00:06Z", message: { id: "m3" } }),
  assistant(null, usage(1, 0, 0, 1), "2026-12-01T10:00:07Z"),
].join("\n");

test("should yield every line that parses, of any type, and skip the lines that do not", () => {
  const types = [...transcriptEntries(transcript.split("\n"))].map((entry) => entry.type);

  assert.deepEqual(types, ["assistant", "user", "assistant", "assistant", "assistant", "assistant"]);
});

test("should keep one record per message id, the first in file order", () => {
  const records = usageRecords(transcript);

  assert.deepEqual(records.map((record) => record.id), ["m1", "m2", "m3", null]);
  assert.deepEqual(records[0], {
    id: "m1",
    timestamp: "2026-12-01T10:00:00Z",
    input: 10,
    cacheRead: 100,
    cacheCreate: 5,
    output: 7,
  });
});

test("should count an assistant turn without usage as a turn with zeros", () => {
  const records = usageRecords(transcript);

  assert.deepEqual(records[2], {
    id: "m3",
    timestamp: "2026-12-01T10:00:06Z",
    input: 0,
    cacheRead: 0,
    cacheCreate: 0,
    output: 0,
  });
});

test("should keep only the first of several records without a message id", () => {
  const twoWithoutId = [
    assistant(null, usage(1, 0, 0, 1)),
    assistant(null, usage(2, 0, 0, 2)),
  ].join("\n");

  const records = usageRecords(twoWithoutId);

  assert.deepEqual(records.map((record) => record.output), [1]);
});

test("should return no records for an empty transcript", () => {
  assert.deepEqual(usageRecords(""), []);
});

test("should skip a JSON line that is a number", () => {
  assert.deepEqual(usageRecords("42"), []);
});

test("should count an assistant line with null message as a turn with zeros", () => {
  const records = usageRecords('{"type":"assistant","message":null}');

  assert.deepEqual(records, [{ id: null, timestamp: null, input: 0, cacheRead: 0, cacheCreate: 0, output: 0 }]);
});

test("should count an assistant line with a string message as a turn with zeros", () => {
  const records = usageRecords('{"type":"assistant","message":"x"}');

  assert.deepEqual(records, [{ id: null, timestamp: null, input: 0, cacheRead: 0, cacheCreate: 0, output: 0 }]);
});

test("should count an assistant turn with null usage as a turn with zeros", () => {
  const records = usageRecords('{"type":"assistant","message":{"id":"m9","usage":null}}');

  assert.deepEqual(records, [{ id: "m9", timestamp: null, input: 0, cacheRead: 0, cacheCreate: 0, output: 0 }]);
});

test("should count a missing or non-numeric usage field as zero", () => {
  const partial = JSON.stringify({
    type: "assistant",
    timestamp: "2026-12-01T10:00:00Z",
    message: { id: "m10", usage: { input_tokens: 4, output_tokens: "x" } },
  });

  const records = usageRecords(partial);

  assert.deepEqual(records, [{
    id: "m10",
    timestamp: "2026-12-01T10:00:00Z",
    input: 4,
    cacheRead: 0,
    cacheCreate: 0,
    output: 0,
  }]);
});

test("should keep a null timestamp when the record has none", () => {
  const withoutTimestamp = JSON.stringify({ type: "assistant", message: { id: "m11", usage: usage(1, 2, 3, 4) } });

  const records = usageRecords(withoutTimestamp);

  assert.equal(records[0].timestamp, null);
});

test("should sum each category to the hand-computed values of the transcript", () => {
  const sums = sumByCategory(usageRecords(transcript));

  assert.deepEqual(sums, { turns: 4, cacheRead: 300, cacheCreate: 5, output: 28 });
});

test("should return zeroed sums when there are no records", () => {
  assert.deepEqual(sumByCategory([]), { turns: 0, cacheRead: 0, cacheCreate: 0, output: 0 });
});

test("should not return any field that adds categories together", () => {
  const keys = Object.keys(sumByCategory(usageRecords(transcript))).sort();

  assert.deepEqual(keys, ["cacheCreate", "cacheRead", "output", "turns"]);
});

test("should compute context as input plus both cache categories", () => {
  const records = usageRecords(transcript);

  assert.equal(contextOf(records[0]), 115);
  assert.equal(contextOf(records[1]), 203);
  assert.equal(contextOf(records[3]), 1);
});

const ROOT = "/home/tester/project";

const assistantLine = (id, tokens, { timestamp = "2026-12-10T10:00:00Z", cwd = ROOT } = {}) => JSON.stringify({
  type: "assistant",
  timestamp,
  cwd,
  message: { id, usage: tokens },
});

const userLine = (content = "hi") => JSON.stringify({
  type: "user",
  timestamp: "2026-12-10T09:59:00Z",
  cwd: ROOT,
  message: { role: "user", content },
});

const projectDirOf = (home, configDir) => claudeCode.transcripts.projectDir(ROOT, home, configDir);

const writeTranscriptAt = (dir, name, lines, mtimeMs) => {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  writeFileSync(file, lines.join("\n") + "\n");
  utimesSync(file, mtimeMs / 1000, mtimeMs / 1000);
  return file;
};

const writeTranscript = (dir, name, lines, ageMs = 0) => writeTranscriptAt(dir, name, lines, Date.now() - ageMs);

const wholeSecondsNow = () => Math.floor(Date.now() / 1000) * 1000;

const BLOCK_BYTES = 64 * 1024;

const contextFor = (home, overrides = {}) => currentContext({
  root: ROOT,
  home,
  env: {},
  engine: claudeCode,
  ...overrides,
});

test("should measure the context of the assistant record latest by timestamp", () => {
  const home = tempDir("home");
  const dir = projectDirOf(home);
  const file = writeTranscript(dir, "main.jsonl", [
    assistantLine("m1", usage(1, 2, 3, 4), { timestamp: "2026-12-10T10:00:05Z" }),
    userLine(),
    assistantLine("m2", usage(10, 100, 5, 7), { timestamp: "2026-12-10T10:00:09Z" }),
    assistantLine("m3", usage(9, 9, 9, 9), { timestamp: "2026-12-10T10:00:01Z" }),
  ]);

  assert.deepEqual(contextFor(home), {
    state: "measured",
    tokens: 115,
    ceiling: CONSERVATIVE_CEILING,
    ceilingOrigin: "conservative-default",
    file,
  });
});

const modelLine = (model) => JSON.stringify({
  type: "assistant",
  timestamp: "2026-12-10T10:00:00Z",
  cwd: ROOT,
  message: { id: "m1", model, usage: usage(1, 0, 0, 1) },
});

const writeSettings = (dir, name, content) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), content);
};

const contextWithModel = (home) => {
  writeTranscript(projectDirOf(home), "main.jsonl", [modelLine("claude-opus-5-5")]);
  return home;
};

test("should reach the model-default origin from the model of the last assistant record", () => {
  const home = contextWithModel(tempDir("home"));

  const context = contextFor(home);

  assert.equal(context.ceiling, 307000);
  assert.equal(context.ceilingOrigin, "model-default");
});

test("should reach the conservative-default origin when the record has no model", () => {
  const home = tempDir("home");
  writeTranscript(projectDirOf(home), "main.jsonl", [assistantLine("m1", usage(1, 0, 0, 1))]);

  const context = contextFor(home);

  assert.equal(context.ceiling, CONSERVATIVE_CEILING);
  assert.equal(context.ceilingOrigin, "conservative-default");
});

test("should reach the settings origin from the project settings file", () => {
  const home = tempDir("home");
  const root = tempDir("root");
  writeSettings(join(root, ".claude"), "settings.json", JSON.stringify({ autoCompactWindow: 200000 }));
  writeTranscript(claudeCode.transcripts.projectDir(root, home), "main.jsonl", [
    modelLine("claude-opus-5-5").replace(ROOT, root),
  ]);

  const context = contextFor(home, { root });

  assert.equal(context.ceilingOrigin, "settings");
  assert.equal(context.ceiling, Math.floor((200000 * 367000) / 400000) - 60000);
});

test("should reach the env origin from CLAUDE_CODE_AUTO_COMPACT_WINDOW", () => {
  const home = contextWithModel(tempDir("home"));

  const context = contextFor(home, { env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "200000" } });

  assert.equal(context.ceilingOrigin, "env");
});

test("should reach the config origin from the injected configCeiling", () => {
  const home = contextWithModel(tempDir("home"));

  const context = contextFor(home, { configCeiling: 123456 });

  assert.equal(context.ceiling, 123456);
  assert.equal(context.ceilingOrigin, "config");
});

test("should declare a malformed settings file as ignored and keep measuring", () => {
  const home = contextWithModel(tempDir("home"));
  writeSettings(join(home, ".claude"), "settings.json", "{not json");

  const context = contextFor(home);

  assert.deepEqual(context.settingsIgnored, [join(home, ".claude", "settings.json")]);
  assert.equal(context.ceilingOrigin, "model-default");
});

test("should declare a settings file that is not an object as ignored", () => {
  const home = contextWithModel(tempDir("home"));
  writeSettings(join(home, ".claude"), "settings.json", "[1]");

  assert.deepEqual(contextFor(home).settingsIgnored, [join(home, ".claude", "settings.json")]);
});

test("should declare an unreadable settings file as ignored and keep measuring", () => {
  const home = contextWithModel(tempDir("home"));
  mkdirSync(join(home, ".claude", "settings.json"), { recursive: true });

  const context = contextFor(home);

  assert.deepEqual(context.settingsIgnored, [join(home, ".claude", "settings.json")]);
  assert.equal(context.ceilingOrigin, "model-default");
});

test("should treat a settings path under a file as absent", () => {
  const home = tempDir("home");
  const root = tempDir("root");
  writeFileSync(join(root, ".claude"), "");
  writeTranscript(claudeCode.transcripts.projectDir(root, home), "main.jsonl", [
    modelLine("claude-opus-5-5").replace(ROOT, root),
  ]);

  const context = contextFor(home, { root });

  assert.equal("settingsIgnored" in context, false);
  assert.equal(context.ceilingOrigin, "model-default");
});

test("should skip a null modelSettings and read the plain key of the same file", () => {
  const home = contextWithModel(tempDir("home"));
  writeSettings(join(home, ".claude"), "settings.json", JSON.stringify({ modelSettings: null, autoCompactWindow: 200000 }));

  const context = contextFor(home);

  assert.equal(context.ceilingOrigin, "settings");
});

test("should measure a last assistant record without a message with the conservative ceiling", () => {
  const home = tempDir("home");
  writeTranscript(projectDirOf(home), "main.jsonl", [
    JSON.stringify({ type: "assistant", timestamp: "2026-12-10T10:00:00Z", cwd: ROOT }),
  ]);

  const context = contextFor(home);

  assert.equal(context.state, "measured");
  assert.equal(context.ceilingOrigin, "conservative-default");
});

test("should not report settingsIgnored when every settings file is absent", () => {
  const home = contextWithModel(tempDir("home"));

  assert.equal("settingsIgnored" in contextFor(home), false);
});

test("should measure zero tokens for a latest assistant record without usage", () => {
  const home = tempDir("home");
  writeTranscript(projectDirOf(home), "main.jsonl", [
    JSON.stringify({ type: "assistant", timestamp: "2026-12-10T10:00:00Z", cwd: ROOT, message: { id: "m1" } }),
  ]);

  assert.equal(contextFor(home).tokens, 0);
});

test("should skip a corrupt last line and measure the assistant record before it", () => {
  const home = tempDir("home");
  writeTranscript(projectDirOf(home), "main.jsonl", [
    assistantLine("m1", usage(10, 100, 5, 7)),
    "{not json",
  ]);

  assert.equal(contextFor(home).tokens, 115);
});

test("should report engine-without-usage when the engine has no transcripts", () => {
  const home = tempDir("home");

  assert.deepEqual(contextFor(home, { engine: copilot }), {
    state: "unavailable",
    reason: "engine-without-usage",
  });
});

test("should report engine-without-usage when the engine is undefined", () => {
  const home = tempDir("home");

  assert.deepEqual(contextFor(home, { engine: undefined }), {
    state: "unavailable",
    reason: "engine-without-usage",
  });
});

test("should report no-transcript-dir when the project directory does not exist", () => {
  const home = tempDir("home");

  assert.deepEqual(contextFor(home), { state: "unavailable", reason: "no-transcript-dir" });
});

test("should rethrow a readdir error other than ENOENT when the project path is a regular file", () => {
  const home = tempDir("home");
  mkdirSync(join(home, ".claude", "projects"), { recursive: true });
  writeFileSync(projectDirOf(home), "");

  assert.throws(() => contextFor(home), { code: "ENOTDIR" });
});

test("should report no-transcript when the project directory has no top-level jsonl file", () => {
  const home = tempDir("home");
  const dir = projectDirOf(home);
  writeTranscript(dir, "notes.txt", [assistantLine("m1", usage(1, 0, 0, 1))]);
  mkdirSync(join(dir, "folder.jsonl"));

  assert.deepEqual(contextFor(home), { state: "unavailable", reason: "no-transcript" });
});

test("should report stale-transcript when the newest transcript is older than the window", () => {
  const home = tempDir("home");
  writeTranscript(projectDirOf(home), "main.jsonl", [assistantLine("m1", usage(1, 0, 0, 1))], 2 * AMBIGUITY_WINDOW_MS);

  assert.deepEqual(contextFor(home), { state: "unavailable", reason: "stale-transcript" });
});

test("should report stale-transcript and not ambiguous when two old transcripts are within the window of each other", () => {
  const home = tempDir("home");
  const dir = projectDirOf(home);
  writeTranscript(dir, "older.jsonl", [assistantLine("m1", usage(1, 0, 0, 1))], 2 * AMBIGUITY_WINDOW_MS + 60000);
  writeTranscript(dir, "newer.jsonl", [assistantLine("m2", usage(2, 0, 0, 1))], 2 * AMBIGUITY_WINDOW_MS);

  assert.deepEqual(contextFor(home), { state: "unavailable", reason: "stale-transcript" });
});

test("should report ambiguous with both files when two transcripts were modified inside the window", () => {
  const home = tempDir("home");
  const dir = projectDirOf(home);
  const older = writeTranscript(dir, "older.jsonl", [assistantLine("m1", usage(1, 0, 0, 1))], 60000);
  const newer = writeTranscript(dir, "newer.jsonl", [assistantLine("m2", usage(2, 0, 0, 1))]);

  assert.deepEqual(contextFor(home), { state: "ambiguous", files: [newer, older] });
});

test("should not report ambiguous when the other transcript is older than the window", () => {
  const home = tempDir("home");
  const dir = projectDirOf(home);
  writeTranscript(dir, "older.jsonl", [assistantLine("m1", usage(1, 0, 0, 1))], AMBIGUITY_WINDOW_MS + 60000);
  const newer = writeTranscript(dir, "newer.jsonl", [assistantLine("m2", usage(2, 0, 0, 1))]);

  assert.deepEqual(contextFor(home), {
    state: "measured",
    tokens: 2,
    ceiling: CONSERVATIVE_CEILING,
    ceilingOrigin: "conservative-default",
    file: newer,
  });
});

test("should not report ambiguous when the other transcript is exactly at the window boundary", () => {
  const home = tempDir("home");
  const dir = projectDirOf(home);
  const now = wholeSecondsNow();
  writeTranscriptAt(dir, "older.jsonl", [assistantLine("m1", usage(1, 0, 0, 1))], now - AMBIGUITY_WINDOW_MS);
  const newer = writeTranscriptAt(dir, "newer.jsonl", [assistantLine("m2", usage(2, 0, 0, 1))], now);

  assert.deepEqual(contextFor(home), {
    state: "measured",
    tokens: 2,
    ceiling: CONSERVATIVE_CEILING,
    ceilingOrigin: "conservative-default",
    file: newer,
  });
});

test("should report ambiguous when the other transcript is one second inside the window", () => {
  const home = tempDir("home");
  const dir = projectDirOf(home);
  const now = wholeSecondsNow();
  const older = writeTranscriptAt(dir, "older.jsonl", [assistantLine("m1", usage(1, 0, 0, 1))], now - AMBIGUITY_WINDOW_MS + 1000);
  const newer = writeTranscriptAt(dir, "newer.jsonl", [assistantLine("m2", usage(2, 0, 0, 1))], now);

  assert.deepEqual(contextFor(home), { state: "ambiguous", files: [newer, older] });
});

test("should measure the newest transcript aged five seconds inside the window", () => {
  const home = tempDir("home");
  const now = wholeSecondsNow();
  const file = writeTranscriptAt(projectDirOf(home), "main.jsonl", [assistantLine("m1", usage(1, 0, 0, 1))], now - AMBIGUITY_WINDOW_MS + 5000);

  assert.deepEqual(contextFor(home), {
    state: "measured",
    tokens: 1,
    ceiling: CONSERVATIVE_CEILING,
    ceilingOrigin: "conservative-default",
    file,
  });
});

test("should report stale-transcript when the newest transcript is one second past the window", () => {
  const home = tempDir("home");
  const now = wholeSecondsNow();
  writeTranscriptAt(projectDirOf(home), "main.jsonl", [assistantLine("m1", usage(1, 0, 0, 1))], now - AMBIGUITY_WINDOW_MS - 1000);

  assert.deepEqual(contextFor(home), { state: "unavailable", reason: "stale-transcript" });
});

test("should report no-usage-record when the newest transcript has no assistant record", () => {
  const home = tempDir("home");
  writeTranscript(projectDirOf(home), "main.jsonl", [userLine(), userLine("again")]);

  assert.deepEqual(contextFor(home), { state: "unavailable", reason: "no-usage-record" });
});

test("should report no-usage-record when the newest transcript is empty", () => {
  const home = tempDir("home");
  writeTranscript(projectDirOf(home), "main.jsonl", []);

  assert.deepEqual(contextFor(home), { state: "unavailable", reason: "no-usage-record" });
});

test("should report no-usage-record when the newest transcript is zero bytes", () => {
  const home = tempDir("home");
  const dir = projectDirOf(home);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "main.jsonl"), "");

  assert.deepEqual(contextFor(home), { state: "unavailable", reason: "no-usage-record" });
});

test("should report cwd-mismatch when the assistant cwd is a sibling checkout with the same prefix", () => {
  const home = tempDir("home");
  writeTranscript(projectDirOf(home), "main.jsonl", [
    assistantLine("m1", usage(1, 0, 0, 1), { cwd: "/home/tester/project-other" }),
  ]);

  assert.deepEqual(contextFor(home), { state: "unavailable", reason: "cwd-mismatch" });
});

test("should report cwd-mismatch when the assistant cwd is outside the root", () => {
  const home = tempDir("home");
  writeTranscript(projectDirOf(home), "main.jsonl", [
    assistantLine("m1", usage(1, 0, 0, 1), { cwd: "/elsewhere" }),
  ]);

  assert.deepEqual(contextFor(home), { state: "unavailable", reason: "cwd-mismatch" });
});

test("should measure when the assistant cwd is a subfolder of the root", () => {
  const home = tempDir("home");
  writeTranscript(projectDirOf(home), "main.jsonl", [
    assistantLine("m1", usage(10, 100, 5, 7), { cwd: `${ROOT}/sandbox/teste` }),
  ]);

  assert.equal(contextFor(home).tokens, 115);
});

test("should measure a root with a trailing slash when the assistant cwd is inside it", () => {
  const home = tempDir("home");
  const root = `${ROOT}/`;
  const file = writeTranscript(claudeCode.transcripts.projectDir(root, home), "main.jsonl", [
    assistantLine("m1", usage(10, 100, 5, 7), { cwd: `${ROOT}/sandbox` }),
  ]);

  assert.deepEqual(contextFor(home, { root }), {
    state: "measured",
    tokens: 115,
    ceiling: CONSERVATIVE_CEILING,
    ceilingOrigin: "conservative-default",
    file,
  });
});

test("should measure when the assistant record has no cwd field", () => {
  const home = tempDir("home");
  writeTranscript(projectDirOf(home), "main.jsonl", [
    JSON.stringify({ type: "assistant", timestamp: "2026-12-10T10:00:00Z", message: { id: "m1", usage: usage(10, 100, 5, 7) } }),
  ]);

  assert.equal(contextFor(home).tokens, 115);
});

test("should prefer the dated assistant record over records without a valid timestamp", () => {
  const home = tempDir("home");
  const undated = JSON.stringify({ type: "assistant", cwd: ROOT, message: { id: "m2", usage: usage(1, 0, 0, 1) } });
  const invalid = JSON.stringify({
    type: "assistant",
    timestamp: "not-a-date",
    cwd: ROOT,
    message: { id: "m3", usage: usage(2, 0, 0, 1) },
  });
  writeTranscript(projectDirOf(home), "main.jsonl", [undated, invalid, assistantLine("m1", usage(10, 100, 5, 7))]);

  assert.equal(contextFor(home).tokens, 115);
});

test("should read a latest record that lies beyond one block from the end of the file", () => {
  const home = tempDir("home");
  writeTranscript(projectDirOf(home), "main.jsonl", [
    assistantLine("m1", usage(10, 100, 5, 7)),
    userLine("x".repeat(200000)),
    userLine(),
  ]);

  assert.equal(contextFor(home).tokens, 115);
});

test("should read a single assistant record that spans more than one block", () => {
  const home = tempDir("home");
  const padded = JSON.stringify({
    type: "assistant",
    timestamp: "2026-12-10T10:00:00Z",
    cwd: ROOT,
    message: { id: "m1", usage: usage(10, 100, 5, 7), padding: "y".repeat(100000) },
  });
  writeTranscript(projectDirOf(home), "main.jsonl", [padded, userLine()]);

  assert.equal(contextFor(home).tokens, 115);
});

test("should find an assistant record whose line and newline end exactly at the block boundary", () => {
  const home = tempDir("home");
  const withPadding = (padding) => JSON.stringify({
    type: "assistant",
    timestamp: "2026-12-10T10:00:00Z",
    cwd: ROOT,
    message: { id: "m1", usage: usage(10, 100, 5, 7), padding },
  });
  const line = withPadding("y".repeat(BLOCK_BYTES - 1 - Buffer.byteLength(withPadding(""))));
  assert.equal(Buffer.byteLength(line) + 1, BLOCK_BYTES);
  writeTranscript(projectDirOf(home), "main.jsonl", [userLine(), line]);

  assert.equal(contextFor(home).tokens, 115);
});

test("should look in CLAUDE_CONFIG_DIR when it is defined", () => {
  const home = tempDir("home");
  const custom = tempDir("config");
  const file = writeTranscript(projectDirOf(home, custom), "main.jsonl", [assistantLine("m1", usage(1, 2, 3, 4))]);

  assert.deepEqual(contextFor(home, { env: { CLAUDE_CONFIG_DIR: custom } }), {
    state: "measured",
    tokens: 6,
    ceiling: CONSERVATIVE_CEILING,
    ceilingOrigin: "conservative-default",
    file,
  });
});

test("should report no-transcript-dir when CLAUDE_CONFIG_DIR is defined and the transcript is only in the default dir", () => {
  const home = tempDir("home");
  const custom = tempDir("config");
  writeTranscript(projectDirOf(home), "main.jsonl", [assistantLine("m1", usage(1, 0, 0, 1))]);

  assert.deepEqual(contextFor(home, { env: { CLAUDE_CONFIG_DIR: custom } }), {
    state: "unavailable",
    reason: "no-transcript-dir",
  });
});

test("should treat an empty CLAUDE_CONFIG_DIR as undefined and look in the default dir", () => {
  const home = tempDir("home");
  const file = writeTranscript(projectDirOf(home), "main.jsonl", [assistantLine("m1", usage(1, 2, 3, 4))]);

  assert.deepEqual(contextFor(home, { env: { CLAUDE_CONFIG_DIR: "" } }), {
    state: "measured",
    tokens: 6,
    ceiling: CONSERVATIVE_CEILING,
    ceilingOrigin: "conservative-default",
    file,
  });
});

test("should look in the default dir when env is undefined", () => {
  const home = tempDir("home");
  const file = writeTranscript(projectDirOf(home), "main.jsonl", [assistantLine("m1", usage(1, 2, 3, 4))]);

  assert.deepEqual(contextFor(home, { env: undefined }), {
    state: "measured",
    tokens: 6,
    ceiling: CONSERVATIVE_CEILING,
    ceilingOrigin: "conservative-default",
    file,
  });
});
