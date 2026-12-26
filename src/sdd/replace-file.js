// The single replacement of a file of `specs/` (DT-4 of review-proof-by-hash), extracted from the writer of
// `spec done`, so that the plan and, from task P1.10 on, `internal-review.json` are written by this one body.
// The outcome is neutral, with no refusal code of any module, so no import cycle is created; each caller
// translates `cause` into its own. `replaceTarget`, the first read every writer prepares, answers in the
// vocabulary of `readState` (`code`), which each caller also translates.
import { closeSync, fchmodSync, lstatSync, openSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DISK_QUERIES, ancestorsChange, ancestorsOf, readLocalCopy, readState } from "./local-copy.js";

const DISK = { writeFileSync, closeSync, renameSync, rmSync };

const refusedTarget = (code) => ({ state: "refused", code });

/**
 * The first read of the file `replaceFile` is about to write, with the `original` and the `ancestors` it takes.
 * An absent file needs every folder above it in place.
 *
 * @param {string} repo the project root
 * @param {string} file the path of the file, relative to `repo`, with `/`
 * @param {Object} disk replaces the queries of the read, only in the tests
 * @return {{state: "regular", content: Buffer, original: {kind: "file", content: Buffer}, ancestors: string[]}
 *     | {state: "absent", original: {kind: "absent"}, ancestors: string[]}
 *     | {state: "refused", code: string}} `code` is the state of `readState` in which the file cannot be read, or
 *     `ancestor-<state>` of `ancestorsOf` for an absent file
 */
export function replaceTarget(repo, file, disk = DISK_QUERIES) {
  const read = readState(repo, file, { disk });
  if (read.state === "regular") {
    const { content, ancestors } = read;
    return { state: "regular", content, original: { kind: "file", content }, ancestors };
  }
  if (read.state !== "absent") return refusedTarget(read.state);
  const found = ancestorsOf(repo, file, disk);
  if (found.state !== "clear") return refusedTarget(`ancestor-${found.state}`);
  return { state: "absent", original: { kind: "absent" }, ancestors: found.ids };
}

// The reread against the first read, an explicit union (DES-1, amendment of the closing gate): `{ kind: "absent" }`
// has to be absent again, so one created in between is a change too; `{ kind: "file", content }` has to be the
// same regular file, byte for byte.
function foundAsRead(again, original) {
  if (original.kind === "absent") return again.kind === "absent";
  return again.kind === "file" && again.content.equals(original.content);
}

// The file is reread and compared byte for byte with the first read, and its ancestors by identity with the
// ones of that read, so a folder swapped for another holding the same bytes is `changed` too (R1-P1 of the
// external review of task-progress-log); the new text goes to a temporary file in the same folder, created
// exclusively, and enters by `rename`. Declared limit (DT-7 IN-1 of task-progress-log): a swap between the
// reread and the `rename` is not detected. `injected` replaces some of the disk calls, only in the tests, to
// make the write fail; `injected.reads` replaces the queries of the reread, to make one of them fail. A swap of
// the ancestors is checked first and is `changed`, whatever the swapped folder holds; then a reread the
// permission denies is `no-permission`: the file may be unchanged, it just cannot be confirmed (class C1 of the
// external review of task-progress-log, reviews of P2.32 and P2.46).
export function replaceFile(repo, { file, ancestors, original, text }, injected = {}) {
  const disk = { ...DISK, ...injected };
  const reads = injected.reads ?? DISK_QUERIES;
  const again = readLocalCopy(repo, file, reads);
  const change = ancestorsChange({ ids: ancestors }, repo, file, reads);
  const changed = { outcome: "refused", cause: "changed" };
  if (change === "changed") return changed;
  if (change === "denied" || again.kind === "unreadable") return { outcome: "refused", cause: "no-permission" };
  if (!foundAsRead(again, original)) return changed;
  const absolute = path.join(repo, file);
  const temporary = path.join(path.dirname(absolute), `.${path.basename(absolute)}.${process.pid}.${Date.now()}.tmp`);
  const failed = (error) => ({ outcome: "refused", cause: "write-failed", error: error.code ?? "UNKNOWN" });
  // Best effort, as in `archive.js`: the failure reported is the write's, never the cleanup's.
  const removeTemporary = () => {
    try {
      disk.rmSync(temporary, { force: true });
    } catch {
      // The folder became read-only or vanished: nothing left to undo here.
    }
  };
  let descriptor;
  let created = false;
  try {
    // Exclusive create, which never follows a link. A file that was absent is born with the default mode of the
    // open (`0o666` minus the umask); the bits of a file that existed go through the descriptor, because the
    // `mode` of the open goes through the umask and a path could be swapped for a link in between.
    if (original.kind === "absent") {
      descriptor = openSync(temporary, "wx");
      created = true;
    } else {
      const mode = lstatSync(absolute).mode & 0o777;
      descriptor = openSync(temporary, "wx", mode);
      created = true;
      fchmodSync(descriptor, mode);
    }
    disk.writeFileSync(descriptor, text);
    // The descriptor leaves the variable BEFORE the close, so a failed close is never retried: Linux
    // releases it early in the close, and `close(2)` says "Retrying the close() after a failure return is
    // the wrong thing to do", because the number may already belong to another open (R1-S1, not a leak).
    const opened = descriptor;
    descriptor = undefined;
    disk.closeSync(opened);
  } catch (error) {
    // Only the temporary file this call created is removed: a failed `lstat` or an `EEXIST` from the
    // exclusive open created nothing of ours; any later failure, the close included, leaves ours half written.
    if (descriptor !== undefined) {
      try {
        closeSync(descriptor);
      } catch {
        // The failure reported is the write's; the descriptor is released by the process either way.
      }
    }
    if (created) removeTemporary();
    return failed(error);
  }
  try {
    disk.renameSync(temporary, absolute);
    return { outcome: "written" };
  } catch (error) {
    removeTemporary();
    return failed(error);
  }
}
