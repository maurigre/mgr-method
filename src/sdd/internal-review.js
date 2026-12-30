// The internal review proof of a slice, `specs/<slug>/internal-review.json` (ADR-0042; DT-1, DT-4 and DT-6 of
// review-proof-by-hash). This part is pure: the bytes of the proof go in and its state comes out.
import path from "node:path";
import { HEX64, OID, caminhoSeguro, conferirObjeto, decodePaths, ehUtf8, reviewedPaths, sha256 } from "./external-review.js";
import { DISK_QUERIES, UNREADABLE_STATES, lookupUnlessChanged, readEntry } from "./local-copy.js";
import { readPlan, slugRefusals } from "./plan-progress.js";
import { replaceFile, replaceTarget } from "./replace-file.js";
import { SPECS_DIR } from "./artifacts.js";

export const INTERNAL_REVIEW_FILE = "internal-review.json";

const INTERNAL_REVIEW_SCHEMA_VERSION = 1;
const REVIEWERS = Object.freeze(["mgr-review", "degraded"]);

// The schema of §4, the single source of the shape: the root, the entry and the file of each state. The test of
// class C3 derives its fields from here, so a field added here without a row of its own fails it.
export const INTERNAL_REVIEW_FIELDS = Object.freeze({
  root: Object.freeze(["schemaVersion", "slug", "entries"]),
  entry: Object.freeze({ required: Object.freeze(["task", "reviewer", "at", "files"]), optional: Object.freeze(["reason"]) }),
  file: Object.freeze({
    present: Object.freeze(["path", "state", "sha256", "oid"]),
    deleted: Object.freeze(["path", "state"]),
    submodule: Object.freeze(["path", "state", "commit"]),
  }),
});

const TASK_ID = /^P\d+\.\d+$/;
const FILE_STATES = Object.keys(INTERNAL_REVIEW_FIELDS.file);

// The closed shape of each level, for `conferirObjeto`: the root holds the entries, an entry holds the files,
// and a file is first closed against the fields of every state and then against the fields of its own.
const text = { type: "string" };
const FIELD_TYPES = Object.freeze({ schemaVersion: { type: "integer", minimum: 0 }, reviewer: { type: "string", enum: REVIEWERS } });
const closedObject = (required, optional = [], nested = {}) => ({
  type: "object",
  required,
  properties: Object.fromEntries([...required, ...optional].map((field) => [field, nested[field] ?? FIELD_TYPES[field] ?? text])),
});
const ANY_FILE = closedObject(["path", "state"], [...new Set(Object.values(INTERNAL_REVIEW_FIELDS.file).flat())]);
const ENTRY_SCHEMA = closedObject(INTERNAL_REVIEW_FIELDS.entry.required, INTERNAL_REVIEW_FIELDS.entry.optional, {
  files: { type: "array", items: ANY_FILE },
});
const ROOT_SCHEMA = closedObject(INTERNAL_REVIEW_FIELDS.root, [], { entries: { type: "array", items: ENTRY_SCHEMA } });
const FILE_SCHEMAS = Object.fromEntries(FILE_STATES.map((state) => [state, closedObject(INTERNAL_REVIEW_FIELDS.file[state])]));

const valid = { ok: true };
const wrong = (field) => ({ ok: false, field });
const insideSpecs = (relativePath) => reviewedPaths([relativePath]).length === 0;
const sameInstant = (at) => !Number.isNaN(Date.parse(at)) && new Date(at).toISOString() === at;

// The shape pass, after the closed objects of `conferirObjeto`: an optional field present has to be text (it is
// not typed by `conferirObjeto`, which types only the required ones), and each file is closed against the fields
// of its own state.
function checkShape(review) {
  for (const [position, entry] of review.entries.entries()) {
    const where = `entries[${position}]`;
    const untyped = INTERNAL_REVIEW_FIELDS.entry.optional.find((field) => Object.hasOwn(entry, field) && typeof entry[field] !== "string");
    if (untyped !== undefined) return wrong(`${where}.${untyped}`);
    for (const [index, file] of entry.files.entries()) {
      const at = `${where}.files[${index}]`;
      const shape = FILE_STATES.includes(file.state) ? conferirObjeto(file, FILE_SCHEMAS[file.state], at) : wrong(`${at}.state`);
      if (!shape.ok) return shape;
    }
  }
  return valid;
}

function checkFile(file, where) {
  if (!caminhoSeguro(file.path) || insideSpecs(file.path)) return wrong(`${where}.path`);
  if (file.state === "present" && !HEX64.test(file.sha256)) return wrong(`${where}.sha256`);
  if (file.state === "present" && !OID.test(file.oid)) return wrong(`${where}.oid`);
  if (file.state === "submodule" && !OID.test(file.commit)) return wrong(`${where}.commit`);
  return valid;
}

function checkEntry(entry, where) {
  if (!TASK_ID.test(entry.task)) return wrong(`${where}.task`);
  const hasReason = Object.hasOwn(entry, "reason");
  if (entry.reviewer === "mgr-review" ? hasReason : !hasReason || entry.reason.trim() === "") return wrong(`${where}.reason`);
  if (!sameInstant(entry.at)) return wrong(`${where}.at`);
  if (entry.files.length === 0) return wrong(`${where}.files`);
  const seen = new Set();
  for (const [position, file] of entry.files.entries()) {
    const checked = checkFile(file, `${where}.files[${position}]`);
    if (!checked.ok) return checked;
    if (seen.has(file.path)) return wrong(`${where}.files[${position}].path`);
    seen.add(file.path);
  }
  return valid;
}

// The proof as `{ state: "valid", review }` or `{ state: "invalid", detail }`, with the FIRST wrong field, in
// the mold of `parseProof` (`external-review.js`): the bytes have to be UTF-8, then JSON, then a closed and typed
// object at each level, the file closed by its state, and only then the domain of each field (§4).
export function parseInternalReview(bytes, slug) {
  if (!ehUtf8(bytes)) return { state: "invalid", detail: "encoding" };
  let review;
  try {
    review = JSON.parse(bytes.toString("utf8"));
  } catch {
    return { state: "invalid", detail: "json" };
  }
  const shape = conferirObjeto(review, ROOT_SCHEMA, "");
  if (!shape.ok) return { state: "invalid", detail: shape.field === "" ? "json" : shape.field.slice(1) };
  const closed = checkShape(review);
  if (!closed.ok) return { state: "invalid", detail: closed.field };
  if (review.schemaVersion !== INTERNAL_REVIEW_SCHEMA_VERSION) return { state: "invalid", detail: "schemaVersion" };
  if (review.slug !== slug) return { state: "invalid", detail: "slug" };
  for (const [position, entry] of review.entries.entries()) {
    const checked = checkEntry(entry, `entries[${position}]`);
    if (!checked.ok) return { state: "invalid", detail: checked.field };
  }
  return { state: "valid", review };
}

// Stable refusal codes of each command (§5): data, the same in every language; the command maps each one to a
// message key.
export const REVIEWED_REASONS = Object.freeze({
  noPlan: "no-plan",
  notARegularFile: "not-a-regular-file",
  noPermission: "no-permission",
  unknownTask: "unknown-task",
  degradedNeedsReason: "degraded-needs-reason",
  internalReviewInvalid: "internal-review-invalid",
  notAGitRepo: "not-a-git-repo",
  notRepoRoot: "not-repo-root",
  nothingChanged: "nothing-changed",
  pathNotUtf8: "path-not-utf8",
  pathUnsafe: "path-unsafe",
  unreadablePath: "unreadable-path",
  changedWhileRecording: "changed-while-recording",
  internalReviewChanged: "internal-review-changed",
  writeFailed: "write-failed",
});

export const COMMIT_CHECK_REASONS = Object.freeze({
  noPlan: "no-plan",
  noPermission: "no-permission",
  internalReviewInvalid: "internal-review-invalid",
  notAGitRepo: "not-a-git-repo",
  notRepoRoot: "not-repo-root",
  pathNotUtf8: "path-not-utf8",
  uncovered: "uncovered",
  changedAfterReview: "changed-after-review",
  indexUnmerged: "index-unmerged",
});

// The staged names joined with the index (DT-5): each name with its index entries (one per stage in a conflict,
// in the order of the index), or `removed` when the name is no longer in the index (DES-1: no `undefined` as a
// marker). The index is grouped once by the raw bytes of each path (`latin1` maps byte to character, losing none).
export function joinStaged(names, index) {
  const byPath = new Map();
  for (const entry of index) {
    const key = entry.path.toString("latin1");
    byPath.set(key, [...(byPath.get(key) ?? []), entry]);
  }
  return names.flatMap((name) => {
    const indexed = byPath.get(name.toString("latin1")) ?? [];
    if (indexed.length === 0) return [{ kind: "removed", path: name }];
    return indexed.map((entry) => ({ kind: "indexed", ...entry }));
  });
}

const SUBMODULE_MODE = "160000";
const byPath = (left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0);
const canonical = (value) => JSON.stringify(Object.keys(value).sort().map((key) => [key, value[key]]));
const sameFiles = (left, right) => left.length === right.length && left.every((file, index) => canonical(file) === canonical(right[index]));
const sameButTheInstant = (entry, last) => last !== undefined && entry.task === last.task && entry.reviewer === last.reviewer
  && entry.reason === last.reason && sameFiles(entry.files, last.files);

// Step 2 of DT-1 on its own, so the caller runs it before reading the disk or calling git (the order that fails
// early): the refusals of the reviewer and its reason, none when it may go on.
export function reviewerRefusals({ reviewer, reason }) {
  return reviewer === "degraded" && (typeof reason !== "string" || reason.trim() === "")
    ? [{ code: REVIEWED_REASONS.degradedNeedsReason }]
    : [];
}

// Steps 2, 7 (an empty list) and 11 of DT-1. `reason` is the value of `--degraded`, kept without the spaces at
// its ends; `files` come in any order and are written by path. The entry goes back with the outcome, so the
// writer records exactly what was decided.
export function decideReviewed({ taskId, reviewer, reason, now, previous, files }) {
  const refusals = reviewerRefusals({ reviewer, reason });
  if (refusals.length) return { outcome: "refused", reasons: refusals };
  if (files.length === 0) return { outcome: "refused", reasons: [{ code: REVIEWED_REASONS.nothingChanged }] };
  const entry = {
    task: taskId,
    reviewer,
    ...(reviewer === "degraded" ? { reason: reason.trim() } : {}),
    at: now.toISOString(),
    files: [...files].sort(byPath),
  };
  const outcome = sameButTheInstant(entry, previous.at(-1)) ? "unchanged" : "recorded";
  return { outcome, reasons: [], entry };
}

// Whether the most recent entry that lists the path covers what is staged: a removal only by `deleted`, a
// submodule (mode 160000) only by `submodule` with the same commit, anything else by `present` with the same oid.
// The `sha256` is never compared: the staged bytes can differ from the disk by the filters (E-21).
function covers(file, item) {
  if (item.kind === "removed") return file.state === "deleted";
  if (item.mode === SUBMODULE_MODE) return file.state === "submodule" && file.commit === item.oid;
  return file.state === "present" && file.oid === item.oid;
}

const sortedUnique = (paths) => [...new Set(paths)].sort();

// Steps 5 to 8 of DT-6, over the staged paths outside `specs/`, already decoded. The most recent entry is the
// last one of the vector that lists the path: the order of the recording, never the `at`, so no clock decides.
export function decideCommitCheck({ entries, staged }) {
  const checked = sortedUnique(staged.map((item) => item.path));
  const unmerged = staged.filter((item) => item.kind === "indexed" && item.stage !== 0);
  if (unmerged.length) {
    return { outcome: "refused", checked, reasons: [{ code: COMMIT_CHECK_REASONS.indexUnmerged, paths: sortedUnique(unmerged.map((item) => item.path)) }] };
  }
  const uncovered = [];
  const changed = [];
  for (const item of staged) {
    const listsItem = (file) => file.path === item.path;
    const latest = entries.findLast((entry) => entry.files.some(listsItem));
    if (latest === undefined) uncovered.push(item.path);
    else if (!covers(latest.files.find(listsItem), item)) changed.push(item.path);
  }
  const reasons = [
    ...(uncovered.length ? [{ code: COMMIT_CHECK_REASONS.uncovered, paths: sortedUnique(uncovered) }] : []),
    ...(changed.length ? [{ code: COMMIT_CHECK_REASONS.changedAfterReview, paths: sortedUnique(changed) }] : []),
  ];
  return { outcome: reasons.length ? "refused" : "covered", checked, reasons };
}

// ---- Disk and git (DT-1 and DT-4). One read of each source feeds the decision; the write rereads the proof.

const sameIdentity = (left, right) => left.dev === right.dev && left.ino === right.ino;
const statOf = (absolute, reads) => lookupUnlessChanged(() => reads.lstat(absolute));
const usableStat = (outcome) => outcome.kind === "value";

// R2, the same for both commands: the proof by `replaceTarget`. Absent is no entry yet; a proof that cannot be
// read or parsed is `internal-review-invalid` with its state or its field, never read as absent (DT-4, DT-6). An
// absent proof whose folders are no longer in place is still no entry, marked for the write to refuse.
function proofOf(repo, slug, reads) {
  const file = path.posix.join(SPECS_DIR, slug, INTERNAL_REVIEW_FILE);
  const target = replaceTarget(repo, file, reads);
  if (target.state === "refused") {
    return UNREADABLE_STATES.includes(target.code)
      ? { refused: [{ code: REVIEWED_REASONS.internalReviewInvalid, file, state: target.code }] }
      : { file, ancestorsChanged: true, entries: [] };
  }
  const { ancestors, original } = target;
  if (target.state === "absent") return { file, ancestors, original, entries: [] };
  const parsed = parseInternalReview(target.content, slug);
  if (parsed.state === "invalid") return { refused: [{ code: REVIEWED_REASONS.internalReviewInvalid, file, detail: parsed.detail }] };
  return { file, ancestors, original, entries: parsed.review.entries };
}

// R2 for the write of `spec reviewed`: a proof never overwritten when invalid (DT-4) and, when absent, with the
// ancestors taken right after the read, so the write rereads them by identity; a folder that changed in between
// refuses.
function readProof(repo, slug, reads) {
  const proof = proofOf(repo, slug, reads);
  return proof.ancestorsChanged ? { refused: [{ code: REVIEWED_REASONS.internalReviewChanged, file: proof.file }] } : proof;
}

// Step 5: a work tree whose root is the root of the MGR, compared by identity (`dev:ino` of the `lstat`), so the
// root-relative paths of git compose over the MGR root (PM-4). A root that cannot be read is not the same.
function repoRoot(repo, git, reads) {
  if (!git.isRepo(repo)) return { refused: [{ code: REVIEWED_REASONS.notAGitRepo }] };
  const top = git.toplevel(repo);
  if (!top.ok) return { refused: [{ code: REVIEWED_REASONS.notRepoRoot }] };
  const [mine, theirs] = [statOf(repo, reads), statOf(top.root, reads)];
  return usableStat(mine) && usableStat(theirs) && sameIdentity(mine.value, theirs.value) ? { root: top.root } : { refused: [{ code: REVIEWED_REASONS.notRepoRoot }] };
}

// Steps 6 and 7: the changed entries outside `specs/`, filtered on the raw bytes before decoding (as
// `review-run.js`), then the names that are not UTF-8 and the paths that are not safe, each a refusal alone.
function changedPaths(repo, git) {
  const changed = git.changed(repo);
  if (!changed.ok) return { refused: [{ code: REVIEWED_REASONS.notAGitRepo }] };
  const outside = changed.entries.filter((entry) => !insideSpecs(entry.path.toString("utf8")));
  const names = decodePaths(outside.map((entry) => entry.path));
  if (names.notUtf8.length) return { refused: [{ code: REVIEWED_REASONS.pathNotUtf8, paths: [...new Set(names.notUtf8)].sort() }] };
  const pathsWhere = (test) => new Set(outside.filter((entry) => test(entry.xy)).map((entry) => entry.path.toString("utf8")));
  const untracked = pathsWhere((xy) => xy === "??");
  const removed = pathsWhere((xy) => xy.includes("D"));
  const removedFromIndex = pathsWhere((xy) => xy === "D ");
  const paths = reviewedPaths(names.paths);
  const unsafe = paths.filter((relativePath) => !caminhoSeguro(relativePath));
  if (unsafe.length) return { refused: [{ code: REVIEWED_REASONS.pathUnsafe, paths: unsafe.map((relativePath) => JSON.stringify(relativePath)) }] };
  return { paths, untracked, removed, removedFromIndex };
}

// Step 8 for a path that is not a file: a tracked directory that git says is the checkout of a submodule is
// `submodule` with its commit (Q-1); anything else, an untracked nested repository included, is unreadable.
// DES-1: the answer is the list of the one submodule entry, empty when the path is not one.
function submoduleOf(repo, relativePath, git, root) {
  const head = git.submoduleHead(repo, relativePath);
  return head.ok && head.toplevel === path.join(root, relativePath) ? [{ path: relativePath, state: "submodule", commit: head.commit }] : [];
}

// Step 8: each path by `readEntry` (R3). A link is unreadable, never an oid: `hash-object` follows it (PM-2).
// A path read as absent is `deleted` only when git saw it removed too: a lookup that lost a race also reads as
// absent, and recording an existing file as deleted would be a false proof, so that path changed meanwhile.
// A path removed from the index (`D ` exactly, as after `git rm --cached`) is `deleted` whatever the disk holds,
// because that is what the commit carries (amendment of DT-1 at the closing gate, decided by the author). A
// conflict (`DU`, `DD`) shows the two sides of the merge, not the index, and is read as any other path.
function readChanged(repo, { paths, untracked, removed, removedFromIndex }, git, root, reads) {
  const files = [];
  const contents = new Map();
  const unreadable = [];
  const vanished = [];
  for (const relativePath of paths) {
    if (removedFromIndex.has(relativePath)) {
      files.push({ path: relativePath, state: "deleted" });
      continue;
    }
    const entry = readEntry(repo, relativePath, reads);
    if (entry.state === "file") {
      contents.set(relativePath, entry.content);
      files.push({ path: relativePath, state: "present", sha256: sha256(entry.content) });
    } else if (entry.state === "absent") {
      if (removed.has(relativePath)) files.push({ path: relativePath, state: "deleted" });
      else vanished.push(relativePath);
    } else {
      const submodule = entry.state === "unexpected-type" && !untracked.has(relativePath) ? submoduleOf(repo, relativePath, git, root) : [];
      if (submodule.length) files.push(...submodule);
      else unreadable.push({ path: relativePath, state: entry.state === "link" ? "unexpected-type" : entry.state });
    }
  }
  if (unreadable.length) return { refused: [{ code: REVIEWED_REASONS.unreadablePath, paths: unreadable }] };
  if (vanished.length) return { refused: [{ code: REVIEWED_REASONS.changedWhileRecording, paths: vanished }] };
  return { files, contents };
}

// Steps 9 and 10: the oid of each present path, then each one read again; bytes that changed refuse.
function withOids(repo, { files, contents }, git, reads) {
  const present = files.filter((file) => file.state === "present").map((file) => file.path);
  const oids = git.blobOids(repo, present);
  if (!oids.ok) return { refused: [{ code: REVIEWED_REASONS.notAGitRepo }] };
  const changed = present.filter((relativePath) => {
    const again = readEntry(repo, relativePath, reads);
    return again.state !== "file" || !again.content.equals(contents.get(relativePath));
  });
  if (changed.length) return { refused: [{ code: REVIEWED_REASONS.changedWhileRecording, paths: changed }] };
  const oidOf = new Map(present.map((relativePath, index) => [relativePath, oids.oids[index]]));
  return { files: files.map((file) => (file.state === "present" ? { ...file, oid: oidOf.get(file.path) } : file)) };
}

// The facts of `spec reviewed`, in the order of DT-1 that fails early: the reviewer and its reason, the plan
// and the task, the proof, the repository, the changed paths, their reading, their oids and their reread. Every
// state of the disk and every answer of git becomes a refusal of `REVIEWED_REASONS`, never an exception.
// `git`, `now` and `reads` are the borders, replaced only in the tests.
export function planReviewed(repo, slug, taskId, { degraded, git, now = new Date(), reads = DISK_QUERIES }) {
  const reviewer = degraded === undefined ? "mgr-review" : "degraded";
  const refused = (reasons) => ({ outcome: "refused", reasons, task: taskId });
  const reviewerReasons = reviewerRefusals({ reviewer, reason: degraded });
  if (reviewerReasons.length) return refused(reviewerReasons);
  const plan = readPlan(repo, slug, reads);
  if (plan.refused) return refused(plan.refused);
  if (!plan.parsed.tasks.some((task) => task.id === taskId)) return refused([{ code: REVIEWED_REASONS.unknownTask, task: taskId }]);
  const proof = readProof(repo, slug, reads);
  if (proof.refused) return refused(proof.refused);
  const top = repoRoot(repo, git, reads);
  if (top.refused) return refused(top.refused);
  const changed = changedPaths(repo, git);
  if (changed.refused) return refused(changed.refused);
  const read = readChanged(repo, changed, git, top.root, reads);
  if (read.refused) return refused(read.refused);
  const hashed = withOids(repo, read, git, reads);
  if (hashed.refused) return refused(hashed.refused);
  const decision = decideReviewed({ taskId, reviewer, reason: degraded, now, previous: proof.entries, files: hashed.files });
  if (decision.outcome === "refused") return refused(decision.reasons);
  const summary = { task: taskId, reviewer, files: decision.entry.files.map(({ path: filePath, state }) => ({ path: filePath, state })) };
  if (decision.outcome === "unchanged") return { outcome: "unchanged", reasons: [], ...summary };
  const proofText = `${JSON.stringify({ schemaVersion: INTERNAL_REVIEW_SCHEMA_VERSION, slug, entries: [...proof.entries, decision.entry] }, null, 2)}\n`;
  return { outcome: "recorded", reasons: [], ...summary, file: proof.file, ancestors: proof.ancestors, original: proof.original, text: proofText };
}

// The refusal of the proof for each neutral cause of `replaceFile` (DT-4).
const CAUSE_REFUSALS = Object.freeze({
  changed: REVIEWED_REASONS.internalReviewChanged, "no-permission": REVIEWED_REASONS.noPermission, "write-failed": REVIEWED_REASONS.writeFailed,
});

// W1: the proof written through the shared replacement, which rereads it and its ancestors first. `injected`
// passes through, only in the tests, to make the reread or the write fail.
export function applyReviewed(repo, plan, injected = {}) {
  const written = replaceFile(repo, { file: plan.file, ancestors: plan.ancestors, original: plan.original, text: plan.text }, injected);
  if (written.outcome === "written") return { outcome: "recorded", reasons: [], task: plan.task, reviewer: plan.reviewer, files: plan.files, file: plan.file };
  const file = plan.file;
  const code = CAUSE_REFUSALS[written.cause];
  const reason = code === REVIEWED_REASONS.writeFailed ? { code, file, error: written.error } : { code, file };
  return { outcome: "refused", reasons: [reason], task: plan.task };
}

// Step 4 of DT-6: the staged names and the index, one subprocess each, joined by `joinStaged`. The names inside
// `specs/` are filtered on the raw bytes before decoding, and a name outside it that is not UTF-8 refuses alone.
function stagedOutsideSpecs(repo, git) {
  const answer = git.stagedNames(repo);
  if (!answer.ok) return { refused: [{ code: COMMIT_CHECK_REASONS.notAGitRepo }] };
  const outside = answer.names.filter((name) => !insideSpecs(name.toString("utf8")));
  const decoded = decodePaths(outside);
  if (decoded.notUtf8.length) return { refused: [{ code: COMMIT_CHECK_REASONS.pathNotUtf8, paths: [...decoded.notUtf8].sort() }] };
  if (outside.length === 0) return { staged: [] };
  const index = git.index(repo);
  if (!index.ok) return { refused: [{ code: COMMIT_CHECK_REASONS.notAGitRepo }] };
  return { staged: joinStaged(outside, index.entries).map((item) => ({ ...item, path: item.path.toString("utf8") })) };
}

// The facts of `spec commit-check`, in the order of DT-6 (a refusal before the staged paths are known checked none): the slug, the proof (absent is no coverage), the
// repository, the staged paths outside `specs/` and the decision. It only reads: it never writes the proof
// nor the index, nor a temporary outside the folder of the border (step 8 of DT-6). `git` and `reads` are the borders, replaced only in the tests.
export function checkCommit(repo, slug, { git, reads = DISK_QUERIES }) {
  const refused = (reasons) => ({ outcome: "refused", checked: [], reasons });
  const slugReasons = slugRefusals(repo, slug);
  if (slugReasons.length) return refused(slugReasons);
  const proof = proofOf(repo, slug, reads);
  if (proof.refused) return refused(proof.refused);
  const top = repoRoot(repo, git, reads);
  if (top.refused) return refused(top.refused);
  const staged = stagedOutsideSpecs(repo, git);
  if (staged.refused) return refused(staged.refused);
  return decideCommitCheck({ entries: proof.entries, staged: staged.staged });
}
