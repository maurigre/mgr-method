import { test } from "node:test";
import assert from "node:assert/strict";
import { formatUnifiedDiff, unifiedDiff } from "../../src/sdd/text-diff.js";

function applyHunks(before, hunks) {
  const oldLines = Array.from(before.matchAll(/[^\n]*\n|[^\n]+/g), (match) => match[0]);
  let output = "";
  let next = 0;
  for (const hunk of hunks) {
    const start = hunk.oldLines === 0 ? hunk.oldStart : hunk.oldStart - 1;
    output += oldLines.slice(next, start).join("");
    next = start;
    for (const line of hunk.lines) {
      const prefix = line[0];
      const content = line.slice(1);
      if (prefix === " ") {
        output += content;
        next++;
      } else if (prefix === "-") {
        next++;
      } else {
        output += content;
      }
    }
  }
  return output + oldLines.slice(next).join("");
}

test("should return no hunks when both texts are empty", () => {
  assert.deepEqual(unifiedDiff("", ""), []);
  assert.equal(applyHunks("", []), "");
});

test("should reproduce the text when before is empty", () => {
  const after = "a\n";
  const hunks = unifiedDiff("", after);
  assert.deepEqual(hunks, [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 1, lines: ["+a\n"] }]);
  assert.equal(applyHunks("", hunks), after);
});

test("should reproduce the text when lines are only inserted", () => {
  const before = "a\nc\n";
  const after = "a\nb\nc\n";
  const hunks = unifiedDiff(before, after);
  assert.deepEqual(hunks, [{ oldStart: 1, oldLines: 2, newStart: 1, newLines: 3, lines: [" a\n", "+b\n", " c\n"] }]);
  assert.equal(applyHunks(before, hunks), after);
});

test("should reproduce the text when lines are only deleted", () => {
  const before = "a\nb\nc\n";
  const after = "a\nc\n";
  const hunks = unifiedDiff(before, after);
  assert.deepEqual(hunks, [{ oldStart: 1, oldLines: 3, newStart: 1, newLines: 2, lines: [" a\n", "-b\n", " c\n"] }]);
  assert.equal(applyHunks(before, hunks), after);
});

test("should reproduce the text when a line changes in the middle", () => {
  const before = "a\nb\nc\n";
  const after = "a\nX\nc\n";
  const hunks = unifiedDiff(before, after);
  assert.equal(hunks.length, 1);
  assert.equal(hunks[0].oldStart, 1);
  assert.equal(hunks[0].oldLines, 3);
  assert.equal(hunks[0].newStart, 1);
  assert.equal(hunks[0].newLines, 3);
  assert.equal(applyHunks(before, hunks), after);
});

test("should keep the carriage return of CRLF lines in the content", () => {
  const before = "a\r\nb\r\n";
  const after = "a\r\nc\r\n";
  const hunks = unifiedDiff(before, after);
  assert.ok(hunks[0].lines.includes(" a\r\n"));
  assert.ok(hunks[0].lines.includes("-b\r\n"));
  assert.ok(hunks[0].lines.includes("+c\r\n"));
  assert.equal(applyHunks(before, hunks), after);
});

test("should reproduce the text when only the final line break differs", () => {
  const before = "a\nb";
  const after = "a\nb\n";
  const hunks = unifiedDiff(before, after);
  assert.equal(applyHunks(before, hunks), after);
  assert.ok(formatUnifiedDiff("notes.md", hunks).includes("\\ No newline at end of file\n"));
});

test("should keep exactly 3 unchanged lines around a change by default", () => {
  const lines = Array.from({ length: 10 }, (_, index) => `l${index + 1}\n`);
  const before = lines.join("");
  const after = lines.map((line) => (line === "l5\n" ? "X\n" : line)).join("");
  const hunks = unifiedDiff(before, after);
  assert.equal(hunks.length, 1);
  assert.equal(hunks[0].oldStart, 2);
  assert.equal(hunks[0].oldLines, 7);
  assert.equal(hunks[0].newStart, 2);
  assert.equal(hunks[0].newLines, 7);
  assert.equal(hunks[0].lines.length, 8);
  assert.equal(hunks[0].lines[0], " l2\n");
  assert.equal(hunks[0].lines[2], " l4\n");
  assert.equal(hunks[0].lines[5], " l6\n");
  assert.equal(hunks[0].lines[7], " l8\n");
  assert.equal(applyHunks(before, hunks), after);
});

test("should format the headers and lines of a unified diff", () => {
  const hunks = unifiedDiff("a\nc\n", "a\nb\nc\n");
  assert.equal(formatUnifiedDiff("notes.md", hunks), "--- a/notes.md\n+++ b/notes.md\n@@ -1,2 +1,3 @@\n a\n+b\n c\n");
});

test("should format to an empty string when there are no hunks", () => {
  assert.equal(formatUnifiedDiff("notes.md", []), "");
});

function numberedLines(count) {
  return Array.from({ length: count }, (_, index) => `l${index + 1}\n`);
}

function changeAt(lines, positions) {
  return lines.map((line, index) => (positions.includes(index) ? `X${index + 1}\n` : line)).join("");
}

test("should merge two changes separated by exactly twice the context into one hunk", () => {
  const lines = numberedLines(20);
  const before = lines.join("");
  const after = changeAt(lines, [0, 7]);
  const hunks = unifiedDiff(before, after, { context: 3 });
  assert.equal(hunks.length, 1);
  assert.equal(hunks[0].oldStart, 1);
  assert.equal(hunks[0].newStart, 1);
  assert.equal(applyHunks(before, hunks), after);
});

test("should split two changes separated by more than twice the context into two hunks", () => {
  const lines = numberedLines(20);
  const before = lines.join("");
  const after = changeAt(lines, [0, 8]);
  const hunks = unifiedDiff(before, after, { context: 3 });
  assert.equal(hunks.length, 2);
  assert.deepEqual(hunks.map((hunk) => hunk.oldStart), [1, 6]);
  assert.deepEqual(hunks.map((hunk) => hunk.newStart), [1, 6]);
  assert.equal(applyHunks(before, hunks), after);
});

test("should produce a hunk with an empty new range when the text is emptied", () => {
  const before = "a\n";
  const hunks = unifiedDiff(before, "");
  assert.equal(hunks.length, 1);
  assert.equal(hunks[0].oldStart, 1);
  assert.equal(hunks[0].oldLines, 1);
  assert.equal(hunks[0].newStart, 0);
  assert.equal(hunks[0].newLines, 0);
  assert.equal(applyHunks(before, hunks), "");
});

for (const [name, sides, prefix] of [["new", (text) => ["", text], "+"], ["emptied", (text) => [text, ""], "-"]]) {
  test(`should diff a large ${name} file without exhausting the memory`, () => {
    const lines = Array.from({ length: 200000 }, (_, index) => `line ${index}\n`);
    const hunks = unifiedDiff(...sides(lines.join("")));
    assert.equal(hunks.length, 1);
    assert.equal(hunks[0].lines.length, lines.length);
    assert.equal(hunks[0].lines.at(-1), `${prefix}${lines.at(-1)}`);
  });
}
