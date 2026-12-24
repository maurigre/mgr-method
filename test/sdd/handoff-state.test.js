import { Buffer } from "node:buffer";
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tempDir } from "../../scripts/lib/tmp.mjs";
import {
  HANDOFF_STATE_CODES,
  HANDOFF_STATE_END,
  HANDOFF_STATE_START,
  checkHandoffState,
  handoffStateBlock,
  withHandoffState,
  writeHandoffState,
} from "../../src/sdd/handoff-state.js";
import { DISK_QUERIES } from "../../src/sdd/local-copy.js";

const FILE = "specs/x/.handoff.md";
const OLD = handoffStateBlock({ done: 1, total: 4, next: "P1.2", date: "2026-12-17" });
const NEW = handoffStateBlock({ done: 2, total: 4, next: "P1.3", date: "2026-12-18" });
const REST = "# Hand-off\n\nbody line\nlast line\n";

const repoWithFolder = () => {
  const repo = tempDir("handoff-state-");
  mkdirSync(path.join(repo, "specs", "x"), { recursive: true });
  return repo;
};

const target = (repo) => path.join(repo, FILE);

test("should build the block between the two markers with the counts, the next task and the date", () => {
  assert.equal(NEW, `${HANDOFF_STATE_START}\n- 2/4 done\n- next: P1.3\n- date: 2026-12-18\n${HANDOFF_STATE_END}`);
});

test("should write none as the next task when no task is left", () => {
  assert.match(handoffStateBlock({ done: 4, total: 4, next: null, date: "2026-12-18" }), /- next: none\n/);
});

test("should return the block alone with a final line break when the text is empty", () => {
  assert.equal(withHandoffState("", NEW).text, `${NEW}\n`);
});

test("should prepend the block and a blank line, leaving the rest byte for byte, when there is no block", () => {
  assert.equal(withHandoffState(REST, NEW).text, `${NEW}\n\n${REST}`);
});

test("should replace the existing block, leaving the rest byte for byte", () => {
  const text = `before\n${OLD}\nafter\n`;
  assert.equal(withHandoffState(text, NEW).text, `before\n${NEW}\nafter\n`);
});

test("should replace the block of a file with no final line break and keep it that way", () => {
  assert.equal(withHandoffState(`top\n${OLD}`, NEW).text, `top\n${NEW}`);
});

test("should keep the line ending of a CRLF file when it replaces and when it prepends", () => {
  const crlf = REST.replaceAll("\n", "\r\n");
  const replaced = withHandoffState(`${OLD.replaceAll("\n", "\r\n")}\r\n${crlf}`, NEW).text;
  assert.equal(replaced, `${NEW.replaceAll("\n", "\r\n")}\r\n${crlf}`);
  assert.equal(withHandoffState(crlf, NEW).text, `${NEW.replaceAll("\n", "\r\n")}\r\n\r\n${crlf}`);
});

test("should be idempotent when the same block is written twice", () => {
  const once = withHandoffState(REST, NEW).text;
  assert.equal(withHandoffState(once, NEW).text, once);
});

test("should ignore markers that sit inside a fenced block", () => {
  const fenced = `\`\`\`\n${OLD}\n\`\`\`\n`;
  assert.equal(withHandoffState(fenced, NEW).text, `${NEW}\n\n${fenced}`);
});

const refusesWith = (text, code) => {
  assert.deepEqual(withHandoffState(text, NEW), { refused: code });
};

test("should refuse duplicated when two blocks are present", () => {
  refusesWith(`${OLD}\n${OLD}\n`, HANDOFF_STATE_CODES.duplicated);
});

test("should refuse duplicated when an end marker is repeated", () => {
  refusesWith(`${HANDOFF_STATE_START}\n${HANDOFF_STATE_END}\n${HANDOFF_STATE_END}\n`, HANDOFF_STATE_CODES.duplicated);
});

test("should refuse duplicated when a start marker is repeated", () => {
  refusesWith(`${HANDOFF_STATE_START}\n${HANDOFF_STATE_START}\n${HANDOFF_STATE_END}\n`, HANDOFF_STATE_CODES.duplicated);
});

test("should refuse unpaired when the start marker has no end marker", () => {
  refusesWith(`${HANDOFF_STATE_START}\n- done: 1/4\n`, HANDOFF_STATE_CODES.unpaired);
});

test("should refuse unpaired when the end marker has no start marker", () => {
  refusesWith(`- done: 1/4\n${HANDOFF_STATE_END}\n`, HANDOFF_STATE_CODES.unpaired);
});

test("should refuse unpaired when the end marker comes before the start marker", () => {
  refusesWith(`${HANDOFF_STATE_END}\n${HANDOFF_STATE_START}\n`, HANDOFF_STATE_CODES.unpaired);
});

test("should create the file with the block alone when it is absent", () => {
  const repo = repoWithFolder();
  assert.deepEqual(writeHandoffState(repo, FILE, NEW), { outcome: "written", file: FILE });
  assert.equal(readFileSync(target(repo), "utf8"), `${NEW}\n`);
  assert.deepEqual(readdirSync(path.join(repo, "specs", "x")), [".handoff.md"]);
});

test("should prepend the block to a file that has none, leaving the rest byte for byte", () => {
  const repo = repoWithFolder();
  writeFileSync(target(repo), REST);
  assert.equal(writeHandoffState(repo, FILE, NEW).outcome, "written");
  assert.equal(readFileSync(target(repo), "utf8"), `${NEW}\n\n${REST}`);
});

test("should replace the block of the file, leaving the rest byte for byte", () => {
  const repo = repoWithFolder();
  writeFileSync(target(repo), `${OLD}\n\n${REST}`);
  assert.equal(writeHandoffState(repo, FILE, NEW).outcome, "written");
  assert.equal(readFileSync(target(repo), "utf8"), `${NEW}\n\n${REST}`);
});

test("should refuse a duplicated block and leave the file untouched", () => {
  const repo = repoWithFolder();
  const text = `${OLD}\n${OLD}\n`;
  writeFileSync(target(repo), text);
  assert.deepEqual(writeHandoffState(repo, FILE, NEW), {
    outcome: "refused", reasons: [{ code: HANDOFF_STATE_CODES.duplicated, file: FILE }],
  });
  assert.equal(readFileSync(target(repo), "utf8"), text);
});

test("should refuse an unpaired marker and leave the file untouched", () => {
  const repo = repoWithFolder();
  const text = `${HANDOFF_STATE_START}\n${REST}`;
  writeFileSync(target(repo), text);
  assert.deepEqual(writeHandoffState(repo, FILE, NEW), {
    outcome: "refused", reasons: [{ code: HANDOFF_STATE_CODES.unpaired, file: FILE }],
  });
  assert.equal(readFileSync(target(repo), "utf8"), text);
});

test("should refuse a symbolic link in place of the file and not write through it", () => {
  const repo = repoWithFolder();
  const real = path.join(repo, "real.md");
  writeFileSync(real, REST);
  symlinkSync(real, target(repo));
  assert.deepEqual(writeHandoffState(repo, FILE, NEW), {
    outcome: "refused", reasons: [{ code: "not-a-regular-file", file: FILE }],
  });
  assert.equal(readFileSync(real, "utf8"), REST);
});

test("should refuse with no-permission when the file cannot be read", { skip: process.getuid?.() === 0 }, () => {
  const repo = repoWithFolder();
  writeFileSync(target(repo), REST);
  chmodSync(target(repo), 0o000);
  assert.deepEqual(writeHandoffState(repo, FILE, NEW), {
    outcome: "refused", reasons: [{ code: "no-permission", file: FILE }],
  });
});

test("should check ok when the file is absent or well formed and write nothing", () => {
  const repo = repoWithFolder();
  assert.deepEqual(checkHandoffState(repo, FILE), { ok: true });
  writeFileSync(target(repo), `${OLD}\n${REST}`);
  assert.deepEqual(checkHandoffState(repo, FILE), { ok: true });
  assert.equal(readFileSync(target(repo), "utf8"), `${OLD}\n${REST}`);
});

test("should check refused with the same reason as the write for a link, a duplicated block and a non UTF-8 file", () => {
  const linked = repoWithFolder();
  writeFileSync(path.join(linked, "real.md"), REST);
  symlinkSync(path.join(linked, "real.md"), target(linked));
  const duplicated = repoWithFolder();
  writeFileSync(target(duplicated), `${OLD}\n${OLD}\n`);
  const unpaired = repoWithFolder();
  writeFileSync(target(unpaired), `${HANDOFF_STATE_START}\n${REST}`);
  const binary = repoWithFolder();
  writeFileSync(target(binary), Buffer.from([0xff, 0xfe, 0x41]));
  for (const repo of [linked, duplicated, unpaired, binary]) {
    assert.deepEqual(checkHandoffState(repo, FILE).refused, writeHandoffState(repo, FILE, NEW).reasons);
  }
});

test("should check refused with no-permission when the file cannot be read", { skip: process.getuid?.() === 0 }, () => {
  const repo = repoWithFolder();
  writeFileSync(target(repo), REST);
  chmodSync(target(repo), 0o000);
  assert.deepEqual(checkHandoffState(repo, FILE), { refused: [{ code: "no-permission", file: FILE }] });
});

test("should refuse write-failed when the file is not UTF-8", () => {
  const repo = repoWithFolder();
  writeFileSync(target(repo), Buffer.from([0xff, 0xfe, 0x41]));
  assert.deepEqual(writeHandoffState(repo, FILE, NEW), {
    outcome: "refused", reasons: [{ code: "write-failed", file: FILE, error: "not-utf8" }],
  });
});

test("should refuse write-failed with the error code and leave no temporary file when the write fails", () => {
  const repo = repoWithFolder();
  const failing = () => {
    throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
  };
  assert.deepEqual(writeHandoffState(repo, FILE, NEW, { writeFileSync: failing }), {
    outcome: "refused", reasons: [{ code: "write-failed", file: FILE, error: "ENOSPC" }],
  });
  assert.deepEqual(readdirSync(path.join(repo, "specs", "x")), []);
});

test("should refuse handoff-changed with no error key when the reread diverges from the first read", () => {
  const repo = repoWithFolder();
  writeFileSync(target(repo), REST);
  const reads = { ...DISK_QUERIES, read: () => Buffer.from("changed in between\n") };
  assert.deepEqual(writeHandoffState(repo, FILE, NEW, { reads }), {
    outcome: "refused", reasons: [{ code: "handoff-changed", file: FILE }],
  });
  assert.equal(readFileSync(target(repo), "utf8"), REST);
});

test("should refuse write-failed when the folder of the file does not exist", () => {
  const repo = tempDir("handoff-state-");
  assert.deepEqual(writeHandoffState(repo, FILE, NEW), {
    outcome: "refused", reasons: [{ code: "write-failed", file: FILE, error: "ancestor-absent" }],
  });
});
