// Reads the local copy of a reviewed path without following links (DT-4 of task-progress-log; DT-5 of revisor-externo; SEC-2). This module is the
// shared reader: `review-run.js` moves to it in task P1.2, and `execution-validator.js` uses it from P1.7.
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readlinkSync } from "node:fs";
import path from "node:path";

// A lookup that can lose the race with a component of the path being swapped: ENOENT, ENOTDIR, ELOOP and
// EINVAL become `null` (the path changed, which diverges); any other error is rethrown.
const CHANGED = new Set(["ENOENT", "ENOTDIR", "ELOOP", "EINVAL"]);
// A lookup the process has no permission for (R7-P1): the equality cannot be confirmed, so it diverges
// as `unreadable` instead of ending the review with an exception.
export const ACCESS_DENIED = Symbol("access-denied");
const DENIED = new Set(["EACCES", "EPERM"]);

export function lookupUnlessChanged(query) {
  try {
    return query();
  } catch (error) {
    if (CHANGED.has(error.code)) return null;
    if (DENIED.has(error.code)) return ACCESS_DENIED;
    throw error;
  }
}

// The ancestors of the path in the local copy: `clear` with the identity (device and inode) of each one,
// `absent` (one of them does not exist) or `blocked` (one is a link, a file, or changed in the middle).
// Nothing beyond them is consulted before this answer.
export function ancestorsOf(repo, reviewedPath) {
  const parts = reviewedPath.split("/");
  const ids = [];
  for (let end = 1; end < parts.length; end += 1) {
    const ancestor = lookupUnlessChanged(() => lstatSync(path.join(repo, ...parts.slice(0, end)), { throwIfNoEntry: false }));
    if (ancestor === ACCESS_DENIED) return { state: "denied" };
    if (ancestor === undefined) return { state: "absent" };
    if (ancestor === null || !ancestor.isDirectory()) return { state: "blocked" };
    ids.push(`${ancestor.dev}:${ancestor.ino}`);
  }
  return { state: "clear", ids };
}

// The same ancestors as before, compared by identity: an ancestor swapped for ANOTHER directory does not pass (R5-P1).
// Exported so the log reader and the plan writer of task-progress-log compare in this one form (R1-P1, R1-P2).
export const sameAncestors = (before, repo, reviewedPath) => {
  const after = ancestorsOf(repo, reviewedPath);
  return after.state === "clear" && after.ids.join("/") === before.ids.join("/");
};

// The local copy of a path, without following a link in any component (DT-5 of revisor-externo; SEC-2): if an ancestor does
// not exist or is not a real directory, the path does not exist in the local copy and nothing outside the
// repository is read. A file is read by its bytes, a link by its target bytes; a component that changes in
// the middle diverges.
export function readLocalCopy(repo, reviewedPath) {
  const before = ancestorsOf(repo, reviewedPath);
  if (before.state === "denied") return { kind: "unreadable" };
  if (before.state !== "clear") return { kind: "absent" };
  const absolute = path.join(repo, reviewedPath);
  const stat = lookupUnlessChanged(() => lstatSync(absolute, { throwIfNoEntry: false }));
  if (stat === ACCESS_DENIED) return { kind: "unreadable" };
  if (stat === null) return { kind: "other" };
  if (stat === undefined) return { kind: "absent" };
  if (stat.isSymbolicLink()) {
    const target = lookupUnlessChanged(() => readlinkSync(absolute, { encoding: "buffer" }));
    if (target === ACCESS_DENIED) return { kind: "unreadable" };
    return target !== null && sameAncestors(before, repo, reviewedPath) ? { kind: "link", content: target } : { kind: "other" };
  }
  if (stat.isFile()) return readFileWithoutFollowing(repo, reviewedPath, absolute, stat, before);
  return stat.isDirectory() ? { kind: "directory" } : { kind: "other" };
}

// Reads the file through the open descriptor with `O_NOFOLLOW` and `O_NONBLOCK` (a FIFO put in its place
// does not block the open), checks it is the same file as the `lstat` (device and inode) and, after the
// read, that the path is still that file and that the ancestors are the same as before, by identity
// (SEC-2; R6-P1): a component swapped in between becomes `other`, which diverges. Declared limit: the Node 22
// `fs` API has no directory-anchored open (`openat`; measured: `typeof fs.openat` is `undefined`), so an
// ancestor swapped and swapped back between the two checks is not detected.
export function readFileWithoutFollowing(repo, relativePath, absolute, stat, before) {
  const descriptor = lookupUnlessChanged(() => openSync(absolute, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK));
  if (descriptor === ACCESS_DENIED) return { kind: "unreadable" };
  if (descriptor === null) return { kind: "other" };
  try {
    const opened = fstatSync(descriptor);
    if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino) return { kind: "other" };
    const content = readFileSync(descriptor);
    const after = lookupUnlessChanged(() => lstatSync(absolute, { throwIfNoEntry: false }));
    const sameFile = after?.isFile() === true && after.dev === stat.dev && after.ino === stat.ino;
    return sameFile && sameAncestors(before, repo, relativePath) ? { kind: "file", content } : { kind: "other" };
  } finally {
    closeSync(descriptor);
  }
}
