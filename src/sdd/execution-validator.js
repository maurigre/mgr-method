// Validation of the execution log (`specs/<slug>/05-execution.md`): discovery, reading and the rules
// (DT-2, DT-7 IN-2 of task-progress-log). Same role as `plan-validator.js`: the rules stay pure in
// `execution-rules.js`, and this module does the IO.
//
// The log is read without following links (SEC-2), through `local-copy.js`, and every state becomes data,
// never an exception. Discovery does not use `artifactFiles` nor `slugs`: the `existsSync` filter of the
// first is false for a dangling link and for a log below a folder that cannot be searched, and the
// directory filter of the second skips a feature folder that is a link. Both would hide as "absent"
// states that `EXEC-0` must name.
//
// Every read of the log, whatever it found, is checked against the ancestors seen before the read, by
// identity: one swapped in between is `ancestor-swapped`, never "no log" (R1-P2 of the external review) nor
// the log of the folder put in its place (R2-P3). Declared limit, as in `local-copy.js`: an ancestor swapped
// and swapped back between the checks is not detected.
import path from "node:path";
import { ARCHIVE_DIR, SPECS_DIR } from "./artifacts.js";
import { ACCESS_DENIED, ANCESTOR_STATES, CHANGE_STATES, DISK_QUERIES, ancestorsChange, ancestorsOf, lookupUnlessChanged, readLocalCopy, readState } from "./local-copy.js";
import { parse as parseLog } from "./execution-parser.js";
import { PLAN_FILE, parse as parsePlan } from "./plan-parser.js";
import { check } from "./execution-rules.js";

export const EXECUTION_FILE = "05-execution.md";

// The feature folders under `specs/`, links included (a link is reported, never followed), and `archive`
// excluded. `specs/` that cannot be listed is a state of every log below it, reported once. `specs/` itself is
// checked before it is listed and again after, by identity: `readdirSync` follows a link, so a `specs/` that is
// a link gave the names of its target, or none, and the warning depended on the target (R3-P2).
function featureNames(repo, disk) {
  const probe = path.posix.join(SPECS_DIR, "x");
  const before = ancestorsOf(repo, probe, disk);
  if (before.state === "absent") return { names: [], unlisted: null };
  if (before.state !== "clear") return { names: [], unlisted: ANCESTOR_STATES[before.state] };
  const entries = lookupUnlessChanged(() => disk.readdir(path.join(repo, SPECS_DIR), { withFileTypes: true }));
  // The identity is confirmed before the listing is read, a denied listing included: a `specs/` swapped for a
  // link to a folder without permission is a swap, whatever its target is.
  const change = ancestorsChange(before, repo, probe, disk);
  if (change !== "same") return { names: [], unlisted: CHANGE_STATES[change] };
  if (entries === ACCESS_DENIED) return { names: [], unlisted: "no-permission" };
  if (entries === null) return { names: [], unlisted: "ancestor-swapped" };
  const names = entries
    .filter((entry) => entry.name !== ARCHIVE_DIR && (entry.isDirectory() || entry.isSymbolicLink()))
    .map((entry) => entry.name)
    .sort();
  return { names, unlisted: null };
}

// The log as `{ state, text }`: `regular` with its text, or the IN-2 state with no text. `spec done` reads
// it here too (`plan-progress.js`), so both commands give the log the same states. `read` and `disk` replace
// the reader and the disk queries only in the tests, to swap a folder or fail a query in the middle of the read.
// A folder above that lost its permission in between is `no-permission`, not a swap.
export function readLog(repo, relativePath, options = {}) {
  const { state, content } = readState(repo, relativePath, options);
  return state === "regular" ? { state, text: content.toString("utf8") } : { state };
}

// The plan only feeds the done tasks: a plan that cannot be read as a regular file gives none here, and its
// own state is the plan validator's to report.
function readPlanText(repo, slug, disk) {
  const copy = readLocalCopy(repo, path.posix.join(SPECS_DIR, slug, PLAN_FILE), disk);
  return copy.kind === "file" ? copy.content.toString("utf8") : "";
}

export function validateExecution(repo, { slug = null, disk = DISK_QUERIES } = {}) {
  const files = [];
  const findings = [];
  // With a slug, only one that `specs/` lists is read: an allow list (SEC-1), so `..`, `a/b` or `archive`
  // never become a path.
  const listing = featureNames(repo, disk);
  const names = slug ? listing.names.filter((name) => name === slug) : listing.names;
  const { unlisted } = listing;
  if (unlisted) {
    const pattern = path.posix.join(SPECS_DIR, "*", EXECUTION_FILE);
    files.push(pattern);
    findings.push(...check(parseLog(""), parsePlan(""), pattern, { readState: unlisted }));
  }
  for (const name of names) {
    const relativePath = path.posix.join(SPECS_DIR, name, EXECUTION_FILE);
    const log = readLog(repo, relativePath, { disk });
    if (log.state === "absent") continue;
    files.push(relativePath);
    const execParsed = log.state === "regular" ? parseLog(log.text) : parseLog("");
    findings.push(...check(execParsed, parsePlan(readPlanText(repo, name, disk)), relativePath, { readState: log.state }));
  }
  return { files, findings };
}
