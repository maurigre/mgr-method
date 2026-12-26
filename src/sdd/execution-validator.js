// Validation of the execution log (`specs/<slug>/05-execution.md`): discovery, reading and the rules
// (DT-2, DT-7 IN-2 of task-progress-log). Same role as `plan-validator.js`: the rules stay pure in
// `execution-rules.js`, and this module does the IO.
//
// The log is read without following links (SEC-2), through `local-copy.js`, and every state becomes data,
// never an exception. Discovery is `featureEntries`, not `artifactFiles` nor `slugs`: the `existsSync` filter
// of the first is false for a dangling link and for a log below a folder that cannot be searched, and the
// directory filter of the second skips a feature folder that is a link. Both would hide as "absent"
// states that `EXEC-0` must name.
//
// Every read of the log, whatever it found, is checked against the ancestors seen before the read, by
// identity: one swapped in between is `ancestor-swapped`, never "no log" (R1-P2 of the external review) nor
// the log of the folder put in its place (R2-P3). Declared limit, as in `local-copy.js`: an ancestor swapped
// and swapped back between the checks is not detected.
import path from "node:path";
import { SPECS_DIR, featureEntries, featureNames } from "./artifacts.js";
import { DISK_QUERIES, readState, readsOnce } from "./local-copy.js";
import { parse as parseLog } from "./execution-parser.js";
import { PLAN_FILE, parse as parsePlan } from "./plan-parser.js";
import { check } from "./execution-rules.js";

export const EXECUTION_FILE = "05-execution.md";

// The log as `{ state, text }`: `regular` with its text, or the IN-2 state with no text. `spec done` reads
// it here too (`plan-progress.js`), so both commands give the log the same states. `read` and `disk` replace
// the reader and the disk queries only in the tests, to swap a folder or fail a query in the middle of the read.
// A folder above that lost its permission in between is `no-permission`, not a swap.
const asLog = ({ state, content }) => (state === "regular" ? { state, text: content.toString("utf8") } : { state });

export function readLog(repo, relativePath, options = {}) {
  return asLog(readState(repo, relativePath, options));
}

// The plan only feeds the done tasks: a plan that cannot be read as a regular file gives none here, and its
// own state is the plan validator's to report. The plan is read by the same `readArtifact` as the plan
// validator's (R1-P1).
function readPlanText(repo, slug, readArtifact) {
  const { state, content } = readArtifact(repo, path.posix.join(SPECS_DIR, slug, PLAN_FILE));
  return state === "regular" ? content.toString("utf8") : "";
}

export function validateExecution(
  repo,
  { slug = null, disk = DISK_QUERIES, readArtifact = readsOnce(disk), listing = featureEntries(repo, disk) } = {},
) {
  const files = [];
  const findings = [];
  // A `specs/` that cannot be listed is a state of every log below it, reported once.
  if (listing.state !== "listed") {
    const pattern = path.posix.join(SPECS_DIR, "*", EXECUTION_FILE);
    return { files: [pattern], findings: check(parseLog(""), parsePlan(""), pattern, { readState: listing.state }) };
  }
  // With a slug, only one that `specs/` lists is read: an allow list (SEC-1), so `..`, `a/b` or `archive`
  // never become a path.
  const names = featureNames(listing, slug);
  for (const name of names) {
    const relativePath = path.posix.join(SPECS_DIR, name, EXECUTION_FILE);
    const log = asLog(readArtifact(repo, relativePath));
    if (log.state === "absent") continue;
    files.push(relativePath);
    const execParsed = log.state === "regular" ? parseLog(log.text) : parseLog("");
    findings.push(...check(execParsed, parsePlan(readPlanText(repo, name, readArtifact)), relativePath, { readState: log.state }));
  }
  return { files, findings };
}
