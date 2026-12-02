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
import { readdirSync } from "node:fs";
import path from "node:path";
import { ARCHIVE_DIR, SPECS_DIR } from "./artifacts.js";
import { ACCESS_DENIED, ancestorsOf, lookupUnlessChanged, readLocalCopy, sameAncestors } from "./local-copy.js";
import { parse as parseLog } from "./execution-parser.js";
import { PLAN_FILE, parse as parsePlan } from "./plan-parser.js";
import { check } from "./execution-rules.js";

export const EXECUTION_FILE = "05-execution.md";
const ANCESTOR_STATES = { blocked: "ancestor-swapped", denied: "no-permission", absent: "absent" };
const COPY_STATES = { directory: "unexpected-type", link: "unexpected-type", other: "unexpected-type", unreadable: "no-permission", absent: "absent" };

// The feature folders under `specs/`, links included (a link is reported, never followed), and `archive`
// excluded. `specs/` that cannot be listed is a state of every log below it, reported once.
function featureNames(repo) {
  const entries = lookupUnlessChanged(() => readdirSync(path.join(repo, SPECS_DIR), { withFileTypes: true }));
  if (entries === ACCESS_DENIED) return { names: [], unlisted: "no-permission" };
  if (entries === null) {
    const specs = ancestorsOf(repo, path.posix.join(SPECS_DIR, "x"));
    return { names: [], unlisted: specs.state === "absent" ? null : "ancestor-swapped" };
  }
  const names = entries
    .filter((entry) => entry.name !== ARCHIVE_DIR && (entry.isDirectory() || entry.isSymbolicLink()))
    .map((entry) => entry.name)
    .sort();
  return { names, unlisted: null };
}

// The log as `{ state, text }`: `regular` with its text, or the IN-2 state with no text. `spec done` reads
// it here too (`plan-progress.js`), so both commands give the log the same states. `read` replaces the
// reader only in the tests, to swap a folder in the middle of the read.
export function readLog(repo, relativePath, read = readLocalCopy) {
  const ancestors = ancestorsOf(repo, relativePath);
  if (ancestors.state !== "clear") return { state: ANCESTOR_STATES[ancestors.state] };
  const copy = read(repo, relativePath);
  if (!sameAncestors(ancestors, repo, relativePath)) return { state: "ancestor-swapped" };
  if (copy.kind === "file") return { state: "regular", text: copy.content.toString("utf8") };
  return { state: COPY_STATES[copy.kind] };
}

// The plan only feeds the done tasks: a plan that cannot be read as a regular file gives none here, and its
// own state is the plan validator's to report.
function readPlanText(repo, slug) {
  const copy = readLocalCopy(repo, path.posix.join(SPECS_DIR, slug, PLAN_FILE));
  return copy.kind === "file" ? copy.content.toString("utf8") : "";
}

export function validateExecution(repo, { slug = null } = {}) {
  const files = [];
  const findings = [];
  // With a slug, only one that `specs/` lists is read: an allow list (SEC-1), so `..`, `a/b` or `archive`
  // never become a path.
  const listing = featureNames(repo);
  const names = slug ? listing.names.filter((name) => name === slug) : listing.names;
  const { unlisted } = listing;
  if (unlisted) {
    const pattern = path.posix.join(SPECS_DIR, "*", EXECUTION_FILE);
    files.push(pattern);
    findings.push(...check(parseLog(""), parsePlan(""), pattern, { readState: unlisted }));
  }
  for (const name of names) {
    const relativePath = path.posix.join(SPECS_DIR, name, EXECUTION_FILE);
    const log = readLog(repo, relativePath);
    if (log.state === "absent") continue;
    files.push(relativePath);
    const execParsed = log.state === "regular" ? parseLog(log.text) : parseLog("");
    findings.push(...check(execParsed, parsePlan(readPlanText(repo, name)), relativePath, { readState: log.state }));
  }
  return { files, findings };
}
