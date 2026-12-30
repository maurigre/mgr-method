// Line diff for the review pack (DT-8). Pure: the texts go in, the hunks and the unified text come out.
//
// The shortest edit script is found with Myers' greedy O(ND) algorithm: E. W. Myers, "An O(ND) Difference
// Algorithm and Its Variations", Algorithmica 1(2), 1986. The forward pass keeps, for each step d, a copy of
// the furthest-reaching diagonals (only the 2d+3 that the backtrack reads), and the script is rebuilt by
// walking those copies back from the end.
//
// Names follow the paper: oldIndex and newIndex are its x and y, diagonal is its k, and the step d is its D. The
// loop index k and the previousK, previousX, previousY, middleX and middleY names keep the paper's letters.
//
// A line is the text up to and including its "\n", so a "\r" before the break stays in the content (CRLF
// is preserved) and a last line with no break is a different line from the same text with one. Each hunk
// line is its prefix (" ", "-" or "+") followed by that text, so joining the old lines and the new lines of
// the hunks reproduces the file exactly. Formatting adds the break that the last line lacks, with the
// "\ No newline at end of file" marker that git uses.

// Splits a text into lines, each keeping its own "\n" when it has one.
function splitLines(text) {
  return Array.from(text.matchAll(/[^\n]*\n|[^\n]+/g), (match) => match[0]);
}

// Forward pass of Myers. The snapshot of step d holds the diagonals -d-1 .. d+1 as they were before step d.
function shortestEditTrace(oldLines, newLines) {
  const oldCount = oldLines.length;
  const newCount = newLines.length;
  const max = oldCount + newCount;
  const offset = max + 1;
  const furthest = new Int32Array(2 * max + 3);
  const trace = [];
  // D is the shortest script and deleting every old line then inserting every new one is a script of N + M,
  // so the return below is reached by d = max.
  for (let d = 0; ; d++) {
    trace.push(furthest.slice(offset - d - 1, offset + d + 2));
    for (let k = -d; k <= d; k += 2) {
      const goDown = k === -d || (k !== d && furthest[offset + k - 1] < furthest[offset + k + 1]);
      let oldIndex = goDown ? furthest[offset + k + 1] : furthest[offset + k - 1] + 1;
      let newIndex = oldIndex - k;
      while (oldIndex < oldCount && newIndex < newCount && oldLines[oldIndex] === newLines[newIndex]) {
        oldIndex++;
        newIndex++;
      }
      furthest[offset + k] = oldIndex;
      if (oldIndex >= oldCount && newIndex >= newCount) {
        return trace;
      }
    }
  }
}

// Backtrack over the snapshots. Returns the edit script in order: { prefix, token } per line.
function editScript(oldLines, newLines, trace) {
  let oldIndex = oldLines.length;
  let newIndex = newLines.length;
  const reversed = [];
  for (let d = trace.length - 1; d >= 0; d--) {
    const snapshot = trace[d];
    const diagonal = oldIndex - newIndex;
    const goDown = diagonal === -d || (diagonal !== d && snapshot[diagonal - 1 + d + 1] < snapshot[diagonal + 1 + d + 1]);
    const previousK = goDown ? diagonal + 1 : diagonal - 1;
    const previousX = snapshot[previousK + d + 1];
    const previousY = previousX - previousK;
    const middleX = goDown ? previousX : previousX + 1;
    const middleY = goDown ? previousY + 1 : previousY;
    while (oldIndex > middleX && newIndex > middleY) {
      reversed.push({ prefix: " ", token: oldLines[oldIndex - 1] });
      oldIndex--;
      newIndex--;
    }
    if (d > 0) {
      reversed.push(goDown ? { prefix: "+", token: newLines[previousY] } : { prefix: "-", token: oldLines[previousX] });
    }
    oldIndex = previousX;
    newIndex = previousY;
  }
  return reversed.reverse();
}

// One hunk from consecutive script lines. The start is the line before the range when the range is empty,
// as the unified format writes it.
function hunkOf(lines) {
  const first = lines[0];
  const oldCount = lines.filter((line) => line.prefix !== "+").length;
  const newCount = lines.filter((line) => line.prefix !== "-").length;
  return {
    oldStart: oldCount > 0 ? first.oldBefore + 1 : first.oldBefore,
    oldLines: oldCount,
    newStart: newCount > 0 ? first.newBefore + 1 : first.newBefore,
    newLines: newCount,
    lines: lines.map((line) => line.prefix + line.token),
  };
}

// Groups the changed lines into hunks: a run of unchanged lines longer than twice the context splits them.
function groupHunks(script, context) {
  const annotated = [];
  let oldBefore = 0;
  let newBefore = 0;
  for (const { prefix, token } of script) {
    annotated.push({ prefix, token, oldBefore, newBefore });
    if (prefix !== "+") oldBefore++;
    if (prefix !== "-") newBefore++;
  }
  const changes = [];
  annotated.forEach((line, index) => {
    if (line.prefix !== " ") changes.push(index);
  });
  const hunks = [];
  let first = 0;
  while (first < changes.length) {
    let last = first;
    while (last + 1 < changes.length && changes[last + 1] - changes[last] - 1 <= 2 * context) {
      last++;
    }
    const from = Math.max(0, changes[first] - context);
    const to = Math.min(annotated.length, changes[last] + context + 1);
    hunks.push(hunkOf(annotated.slice(from, to)));
    first = last + 1;
  }
  return hunks;
}

// A new or an emptied file needs no search, and the trace of Myers grows with the square of the edit distance: a
// large new file would exhaust the memory.
function scriptOf(oldLines, newLines) {
  if (oldLines.length === 0) return newLines.map((token) => ({ prefix: "+", token }));
  if (newLines.length === 0) return oldLines.map((token) => ({ prefix: "-", token }));
  return editScript(oldLines, newLines, shortestEditTrace(oldLines, newLines));
}

/**
 * Computes the hunks that turn `before` into `after`, with Myers' algorithm on lines.
 *
 * @param {string} before the original text
 * @param {string} after the new text
 * @param {{context?: number}} [options] unchanged lines kept around each change (default 3)
 * @returns {Array<{oldStart: number, oldLines: number, newStart: number, newLines: number, lines: string[]}>}
 *   each hunk line is " ", "-" or "+" followed by the line text, with its "\n" when it has one; empty when the
 *   texts are equal
 */
export function unifiedDiff(before, after, { context = 3 } = {}) {
  const oldLines = splitLines(before);
  const newLines = splitLines(after);
  return groupHunks(scriptOf(oldLines, newLines), context);
}

/**
 * Formats hunks as the text of a unified diff, with the `a/` and `b/` headers of git.
 *
 * @param {string} path the file path shown in the headers
 * @param {ReturnType<typeof unifiedDiff>} hunks the hunks from `unifiedDiff`
 * @returns {string} the diff text, or an empty string when there are no hunks
 */
export function formatUnifiedDiff(path, hunks) {
  if (hunks.length === 0) {
    return "";
  }
  const out = [`--- a/${path}\n`, `+++ b/${path}\n`];
  for (const hunk of hunks) {
    out.push(`@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@\n`);
    for (const line of hunk.lines) {
      out.push(line.endsWith("\n") ? line : `${line}\n\\ No newline at end of file\n`);
    }
  }
  return out.join("");
}
