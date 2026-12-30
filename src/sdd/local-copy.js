// Reads the local copy of a reviewed path without following links (DT-4 of task-progress-log; DT-5 of revisor-externo; SEC-2). This module is the
// shared reader: `review-run.js` moves to it in task P1.2, and `execution-validator.js` uses it from P1.7.
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readdirSync, readlinkSync } from "node:fs";
import path from "node:path";

// A lookup that can lose the race with a component of the path being swapped: ENOENT, ENOTDIR, ELOOP, EINVAL
// and ENXIO become `changed` (the path changed, which diverges); any other error is rethrown. ENXIO is the `open`
// of a file swapped for a UNIX socket after the `lstat` (measured on 2026-12-02 on Linux, R3 review of P2.32).
const CHANGED = new Set(["ENOENT", "ENOTDIR", "ELOOP", "EINVAL", "ENXIO"]);
// No lookup answers with this symbol: a denial is the `denied` outcome. It stays exported because
// `test/commands/review.test.js` imports it.
export const ACCESS_DENIED = Symbol("access-denied");
// A lookup the process has no permission for (R7-P1): the equality cannot be confirmed, so it diverges
// as `unreadable` instead of ending the review with an exception.
const DENIED = new Set(["EACCES", "EPERM"]);
export const isAccessDenied = (error) => DENIED.has(error?.code);

// A read error of the filesystem carries the `syscall` that failed (H-18 item 14, H-19 of process-token-economy).
// Any other error is a defect and goes up.
export const isDiskError = (error) => typeof error?.syscall === "string";

// Every call the readers of this slice make to the disk: this module's, and the `readdir` with which the
// discovery of the execution logs lists `specs/`. The readers take the whole set as an optional last argument
// (the writer of `spec done` passes it as `injected.reads`); only the tests replace it, to make the k-th query
// fail and prove that each one has its outcomes handled. `close` is not a query and is never made to fail
// (class C1 of the external review of task-progress-log: R3-P1 was a query whose `ACCESS_DENIED` was used as a
// `Stats`).
export const DISK_QUERIES = Object.freeze({
  lstat: lstatSync, readlink: readlinkSync, open: openSync, fstat: fstatSync, read: readFileSync, close: closeSync,
  readdir: readdirSync,
});

export function lookupUnlessChanged(query) {
  try {
    return { kind: "value", value: query() };
  } catch (error) {
    if (CHANGED.has(error.code)) return { kind: "changed" };
    if (isAccessDenied(error)) return { kind: "denied" };
    throw error;
  }
}

// The ancestors of the path in the local copy: `clear` with the identity (device and inode) of each one,
// `absent` (one of them does not exist) or `blocked` (one is a link, a file, or changed in the middle).
// Nothing beyond them is consulted before this answer.
export function ancestorsOf(repo, reviewedPath, disk = DISK_QUERIES) {
  const parts = reviewedPath.split("/");
  const ids = [];
  for (let end = 1; end < parts.length; end += 1) {
    const lookup = lookupUnlessChanged(() => disk.lstat(path.join(repo, ...parts.slice(0, end)), { throwIfNoEntry: false }));
    if (lookup.kind === "denied") return { state: "denied" };
    if (lookup.kind === "changed") return { state: "blocked" };
    const ancestor = lookup.value;
    if (ancestor === undefined) return { state: "absent" };
    if (!ancestor.isDirectory()) return { state: "blocked" };
    ids.push(`${ancestor.dev}:${ancestor.ino}`);
  }
  return { state: "clear", ids };
}

// The ancestors now against the ones before, compared by identity: `same`, `denied` (one can no longer be
// searched, so the identity cannot be confirmed) or `changed` (one was swapped for ANOTHER directory, a link
// or removed; R5-P1). Exported so the log reader and the plan writer of task-progress-log compare in this one
// form (R1-P1, R1-P2), and tell a lost permission from a swap (class C1, R3).
export function ancestorsChange(before, repo, reviewedPath, disk = DISK_QUERIES) {
  const after = ancestorsOf(repo, reviewedPath, disk);
  if (after.state === "denied") return "denied";
  return after.state === "clear" && after.ids.join("/") === before.ids.join("/") ? "same" : "changed";
}

// The outcome of a query, in one mapping for every query of the readers (class C1 of the external review): a
// value is `{ answered: true, value }`; `denied` stands for the copy `unreadable` and `changed` for `other`, as
// `{ answered: false, copy }`.
function answer(outcome) {
  if (outcome.kind === "denied") return { answered: false, copy: { kind: "unreadable" } };
  if (outcome.kind === "changed") return { answered: false, copy: { kind: "other" } };
  return { answered: true, value: outcome.value };
}

// The copy once the ancestors are confirmed against the ones before the read: a lost permission is
// `unreadable`, as any other denied query, and a swap is `other`.
function confirmed(copy, before, repo, reviewedPath, disk) {
  const change = ancestorsChange(before, repo, reviewedPath, disk);
  if (change === "same") return copy;
  return { kind: change === "denied" ? "unreadable" : "other" };
}

// The `absent` that comes from the ancestors, told apart from an absent leaf by identity: a caller that had
// already confirmed the ancestors reads it as a swap. To a caller that only looks at `kind` it is `absent`.
const ABSENT_BY_ANCESTORS = Object.freeze({ kind: "absent" });

// The local copy of a path, without following a link in any component (DT-5 of revisor-externo; SEC-2): if an ancestor does
// not exist or is not a real directory, the path does not exist in the local copy and nothing outside the
// repository is read. A file is read by its bytes, a link by its target bytes; a component that changes in
// the middle diverges.
export function readLocalCopy(repo, reviewedPath, disk = DISK_QUERIES) {
  const before = ancestorsOf(repo, reviewedPath, disk);
  if (before.state === "denied") return { kind: "unreadable" };
  if (before.state !== "clear") return ABSENT_BY_ANCESTORS;
  const absolute = path.join(repo, reviewedPath);
  const lstat = answer(lookupUnlessChanged(() => disk.lstat(absolute, { throwIfNoEntry: false })));
  if (!lstat.answered) return lstat.copy;
  const stat = lstat.value;
  if (stat === undefined) return { kind: "absent" };
  if (stat.isSymbolicLink()) {
    const target = answer(lookupUnlessChanged(() => disk.readlink(absolute, { encoding: "buffer" })));
    return target.answered ? confirmed({ kind: "link", content: target.value }, before, repo, reviewedPath, disk) : target.copy;
  }
  if (stat.isFile()) return readFileWithoutFollowing(repo, reviewedPath, absolute, stat, before, disk);
  return stat.isDirectory() ? { kind: "directory" } : { kind: "other" };
}

// Reads the file through the open descriptor with `O_NOFOLLOW` and `O_NONBLOCK` (a FIFO put in its place
// does not block the open), checks it is the same file as the `lstat` (device and inode) and, after the
// read, that the path is still that file and that the ancestors are the same as before, by identity
// (SEC-2; R6-P1): a component swapped in between becomes `other`, which diverges. Declared limit: the Node 22
// `fs` API has no directory-anchored open (`openat`; measured: `typeof fs.openat` is `undefined`), so an
// ancestor swapped and swapped back between the two checks is not detected.
export function readFileWithoutFollowing(repo, relativePath, absolute, stat, before, disk = DISK_QUERIES) {
  const opening = answer(lookupUnlessChanged(() => disk.open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)));
  if (!opening.answered) return opening.copy;
  try {
    return readOpened(repo, relativePath, absolute, { stat, before, descriptor: opening.value }, disk);
  } finally {
    disk.close(opening.value);
  }
}

// Each query on the open descriptor and the final check go through `lookupUnlessChanged` and `answer` too,
// so each outcome is handled before the value is used; anything that is not the same regular file is `other`.
const sameRegularFile = (candidate, stat) => candidate?.isFile() === true && candidate.dev === stat.dev && candidate.ino === stat.ino;

function readOpened(repo, relativePath, absolute, { stat, before, descriptor }, disk) {
  const opened = answer(lookupUnlessChanged(() => disk.fstat(descriptor)));
  if (!opened.answered) return opened.copy;
  if (!sameRegularFile(opened.value, stat)) return { kind: "other" };
  const content = answer(lookupUnlessChanged(() => disk.read(descriptor)));
  if (!content.answered) return content.copy;
  const after = answer(lookupUnlessChanged(() => disk.lstat(absolute, { throwIfNoEntry: false })));
  if (!after.answered) return after.copy;
  return sameRegularFile(after.value, stat) ? confirmed({ kind: "file", content: content.value }, before, repo, relativePath, disk) : { kind: "other" };
}

// The states of a file read by a reader of this slice (Q-1 and IN-2 of task-progress-log), one vocabulary for
// the log and the canonical artifacts: `regular`, `absent`, or one of the three in which it cannot be read.
export const UNREADABLE_STATES = Object.freeze(["unexpected-type", "no-permission", "ancestor-swapped"]);
export const ANCESTOR_STATES = Object.freeze({ blocked: "ancestor-swapped", denied: "no-permission", absent: "absent" });
export const CHANGE_STATES = Object.freeze({ denied: "no-permission", changed: "ancestor-swapped" });
const COPY_STATES = Object.freeze({
  directory: "unexpected-type", other: "unexpected-type", unreadable: "no-permission", absent: "absent",
});
const ENTRY_KINDS = new Set(["file", "link"]);

// The single composition of the reader with state (DT-2 of review-proof-by-hash): the ancestors are checked
// before the read and confirmed by identity after it, so a folder above swapped in between is
// `ancestor-swapped` and one that lost its permission is `no-permission`, whatever the copy found (R1-P2, R2-P3,
// class C1). A read that finds missing the ancestors already confirmed here is `ancestor-swapped` too, never
// `absent`, even when they are back by the final check. A file or a link carries its bytes (a link, the bytes
// of its target path, which is the blob git stores) and the identity of its ancestors.
function composeEntry(repo, relativePath, read, disk) {
  const ancestors = ancestorsOf(repo, relativePath, disk);
  if (ancestors.state !== "clear") return { state: ANCESTOR_STATES[ancestors.state] };
  const copy = read(repo, relativePath, disk);
  const change = ancestorsChange(ancestors, repo, relativePath, disk);
  if (change !== "same") return { state: CHANGE_STATES[change] };
  if (copy === ABSENT_BY_ANCESTORS) return { state: "ancestor-swapped" };
  if (ENTRY_KINDS.has(copy.kind)) return { state: copy.kind, content: copy.content, ancestors: ancestors.ids };
  const state = COPY_STATES[copy.kind];
  return state === "unexpected-type" ? { state, kind: copy.kind } : { state };
}

// A path of the local copy as `{ state: "file" | "link", content, ancestors }` or `{ state }`, the reader of
// the changed paths of `spec reviewed` (R3).
export function readEntry(repo, relativePath, disk = DISK_QUERIES) {
  const entry = composeEntry(repo, relativePath, readLocalCopy, disk);
  return entry.kind === undefined ? entry : { state: entry.state };
}

// A file as `{ state }`, with `content` when it is `regular`: the composition above, where a link is
// `unexpected-type`. An `unexpected-type` carries the `kind` the read observed: `directory`, `other` or `link`.
// The single reader with state of the log, of the provenance and of the plan (reviews of
// P2.35 and P2.50); a `regular` file carries the identity of its ancestors, which the writer of `spec done`
// compares again. `read` and `disk` replace the reader and the disk queries only in the tests.
export function readState(repo, relativePath, { read = readLocalCopy, disk = DISK_QUERIES } = {}) {
  const entry = composeEntry(repo, relativePath, read, disk);
  if (entry.state === "file") return { state: "regular", content: entry.content, ancestors: entry.ancestors };
  if (entry.state === "link") return { state: "unexpected-type", kind: "link" };
  return entry;
}

// Lets `spec validate` read each artifact once, so that every validator gets the same result (R1-P1 of the
// external review).
export function readsOnce(disk = DISK_QUERIES) {
  const results = new Map();
  return (repo, relativePath) => {
    const key = JSON.stringify([repo, relativePath]);
    if (!results.has(key)) results.set(key, readState(repo, relativePath, { disk }));
    return results.get(key);
  };
}
