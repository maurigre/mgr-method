// Review pack core (`renderReviewPack` renders the pack from what `changedSinceBase` and `citedLines` return;
// `planReviewPack` decides the whole pack and `writeReviewPack` writes it).
//
// `writeSnapshot` runs when a task is marked done (DT-6): it writes `.specs-cache/<slug>/review/snapshot.json`,
// the dirty paths of the worktree as they are at that moment, and a copy of each dirty file. That snapshot is the
// base against which the next task of the block is reviewed.
//
// `changedSinceBase` lists the paths whose content differs from that base (DT-7.3): the snapshot copy, or the
// blob of the HEAD commit when the block has no snapshot.
//
// `citedLines` resolves the IDs a task section cites to the lines that define them (DT-7.5), from the sources the
// caller found with `artifactFiles`.
//
// The core never spawns a process. `git` is the port the border injects: `isRepo`, `head`, `dirty` and
// `filesSince` (names as Buffers), `submoduleHead` (the root of the checkout), `treeAt` (entry paths as
// Buffers) and `objects` (one call for many oids).
// `fs` is the disk (`existsSync`, `mkdirSync`, `readFileSync`, `rmSync`, `lstatSync`, `writeFileSync`),
// replaceable only in the tests. Nothing here throws on an expected failure; the result says so.
import { Buffer, isUtf8 } from "node:buffer";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { sha256 } from "../plugin.js";
import { HEADING_INDENT, rawMarkdownLines, withoutCr } from "../core/markdown.js";
import { SPECS_DIR, artifactFiles } from "./artifacts.js";
import { EXECUTION_FILE, readLog } from "./execution-validator.js";
import { parse as parseExecution } from "./execution-parser.js";
import { blobOids, caminhoSeguro, classifyPaths, GUIDE_PATH, guideIndex, OID, reviewableNames } from "./external-review.js";
import { isAccessDenied, isDiskError, readState } from "./local-copy.js";
import { readPlan } from "./plan-progress.js";
import { PROGRESS_BORDERS, TASK_HEADER, parse as parsePlan } from "./plan-parser.js";
import { replaceFile, replaceTarget } from "./replace-file.js";
import { parse as parseSpec } from "./spec-parser.js";
import { formatUnifiedDiff, unifiedDiff } from "./text-diff.js";

const DISK = { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync };
const CACHE_DIR = ".specs-cache";
const SNAPSHOT_SCHEMA = 1;

const failed = (code) => ({ state: "failed", code });
const gitFailed = (cause) => ({ state: "failed", code: "git-failed", cause });
const isCachePath = (filePath) => filePath === CACHE_DIR || filePath.startsWith(`${CACHE_DIR}/`);

// The names the git port returns as bytes become the candidate paths. The cache folder goes first, because it is
// never reviewed (N-1); then only the reviewed paths count, so a name that is not UTF-8 under `specs/` refuses
// nothing (the same rule as review-run.js); a path that is not safe refuses the whole list (SEC-2).
function candidatePaths(names) {
  const kept = names.filter((name) => !isCachePath(name.toString("utf8")));
  const reviewable = reviewableNames(kept);
  if (reviewable.notUtf8.length > 0) return failed("path-not-utf8");
  if (!reviewable.paths.every((filePath) => caminhoSeguro(filePath))) return failed("path-unsafe");
  return { state: "listed", paths: reviewable.paths };
}

// Whether the path itself exists, without following a symlink: a dangling link exists, and is refused as not
// regular instead of passing for a deleted file.
function pathExists(absolutePath, fs) {
  try {
    fs.lstatSync(absolutePath);
    return true;
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return false;
    throw error;
  }
}

// A file the review reads must be a regular file: a directory, a symlink or a submodule is refused, not read (DT-7).
function readRegularFile(absolutePath, fs) {
  if (!fs.lstatSync(absolutePath).isFile()) return failed("path-not-regular");
  return { state: "present", content: fs.readFileSync(absolutePath) };
}

// One dirty path becomes one manifest entry. A path that no longer exists is `deleted`, with no hash and no copy;
// one that is not a regular file refuses the snapshot, because copying a link target would read outside the tree.
function readEntry(root, filePath, fs) {
  const absolutePath = path.join(root, filePath);
  if (!pathExists(absolutePath, fs)) return { state: "listed", entry: { path: filePath, state: "deleted", sha256: null } };
  const read = readRegularFile(absolutePath, fs);
  if (read.state === "failed") return read;
  return { state: "listed", entry: { path: filePath, state: "present", sha256: sha256(read.content) }, content: read.content };
}

// The snapshot is rewritten whole: the old copies go first, so a removed file cannot survive in the copies.
// The manifest is written last, so a manifest never points to a copy that is missing.
function writeSnapshotFiles(dir, { task, head, entries }, fs) {
  fs.rmSync(path.join(dir, "snapshot.json"), { force: true });
  fs.rmSync(path.join(dir, "snapshot"), { recursive: true, force: true });
  for (const { entry, content } of entries) {
    if (entry.state !== "present") continue;
    const target = path.join(dir, "snapshot", entry.path);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  const manifest = { schemaVersion: SNAPSHOT_SCHEMA, task, head, files: entries.map(({ entry }) => entry) };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "snapshot.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");
  return manifest.files;
}

// The folders the snapshot removes and writes under. A link in one of them would carry both outside the project.
function reachesThroughLink(root, slug, fs) {
  return [CACHE_DIR, slug, "review", "snapshot"].some((_, index, names) => {
    const folder = path.join(root, ...names.slice(0, index + 1));
    return pathExists(folder, fs) && fs.lstatSync(folder).isSymbolicLink();
  });
}

// Writes `.specs-cache/<slug>/review/snapshot.json` and the copies of the dirty files. States: `written` (with the
// manifest files), `skipped` (not a git repository) and `failed` (with a code). `specs/` and `.specs-cache/` are
// left out, a name that is not UTF-8 refuses the whole snapshot, and so does a path that is not safe or a cache folder that is a link (SEC-2). A
// git port that throws, as a temporary folder that cannot be made, is `failed` too: the `spec done` never crashes
// on it after the plan is written (DT-4, H-27).
export function writeSnapshot({ root, slug, task, git, fs = DISK }) {
  if (!caminhoSeguro(slug)) return failed("path-unsafe");
  try {
    if (!git.isRepo(root)) return { state: "skipped", reason: "not-a-git-repo" };
    const head = git.head(root);
    if (!head.found) return failed("no-head");
    const verdict = checkoutVerdict(root, git);
    if (verdict.state === "failed") return failed(verdict.cause ?? verdict.code);
    const dirty = git.dirty(root);
    if (!dirty.ok) return failed("git-status");
    const candidates = candidatePaths(dirty.files);
    if (candidates.state === "failed") return candidates;
    if (reachesThroughLink(root, slug, fs)) return failed("path-unsafe");
    const dir = path.join(root, CACHE_DIR, slug, "review");
    const entries = candidates.paths.map((filePath) => readEntry(root, filePath, fs));
    const refused = entries.find((entry) => entry.state === "failed");
    if (refused) return refused;
    const files = writeSnapshotFiles(dir, { task, head: head.commit, entries }, fs);
    return { state: "written", files };
  } catch (error) {
    return failed(error.code ?? "write-failed");
  }
}

const isObject = (value) => value !== null && typeof value === "object";

const ENTRY_STATES = new Set(["present", "deleted"]);
const isUsableEntry = (entry) => isObject(entry) && typeof entry.path === "string" && ENTRY_STATES.has(entry.state);

// A manifest the review can trust: the known schema, a head that is a commit id, a task that is text and other
// than the one being reviewed (a snapshot of the task itself is not its base), and a list of entries with a path
// and a known state.
const isUsableManifest = (manifest, task) =>
  isObject(manifest)
  && manifest.schemaVersion === SNAPSHOT_SCHEMA
  && typeof manifest.head === "string"
  && OID.test(manifest.head)
  && typeof manifest.task === "string"
  && manifest.task !== task
  && Array.isArray(manifest.files)
  && manifest.files.every(isUsableEntry);

// git names every path from the root of its checkout, and the review joins them to the MGR root: when the two
// differ (a project in a subfolder of the repository), every changed file would look deleted, so it refuses (L2.6).
function checkoutVerdict(root, git) {
  const checkout = git.submoduleHead(root, ".");
  if (!checkout.ok) return gitFailed("no-checkout-root");
  return realpathSync(checkout.toplevel) === realpathSync(root) ? { state: "same" } : failed("not-repo-root");
}

// The snapshot manifest of the block, when the previous task wrote one. Without it, the base is the HEAD commit.
function readSnapshot(dir, task, fs) {
  const manifestPath = path.join(dir, "snapshot.json");
  if (!fs.existsSync(manifestPath)) return { state: "absent" };
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    if (!isUsableManifest(manifest, task)) return failed("snapshot-invalid");
    return { state: "found", manifest };
  } catch {
    return failed("snapshot-invalid");
  }
}

// Two versions are equal when both are deleted or both hold the same bytes.
const versionKey = (version) => (version.state === "present" ? `present:${sha256(version.content)}` : "deleted");

// A file with a NUL byte or outside UTF-8 has no lines to show, so it is declared as binary, without hunks (DT-7.4).
const isBinaryContent = (content) => content.includes(0) || !isUtf8(content);
const isBinaryVersion = (version) => version.state === "present" && isBinaryContent(version.content);

// The bytes of one side of a change; the side that is absent has none.
const bytesOf = (version) => (version.state === "present" ? version.content : Buffer.alloc(0));

// How the path changed, from the presence of its two sides: gone now is `deleted`, absent from the base is `added`,
// present on both sides is `modified`. Binary is a separate fact, so a deleted binary file still says it was one.
function changeState(before, current) {
  if (current.state === "deleted") return "deleted";
  return before.state === "deleted" ? "added" : "modified";
}

function currentVersion(root, filePath, fs) {
  const absolutePath = path.join(root, filePath);
  if (!pathExists(absolutePath, fs)) return { state: "deleted" };
  return readRegularFile(absolutePath, fs);
}

// A path in the snapshot has the copy the snapshot kept (or nothing, when it was deleted). A path that was clean
// at the snapshot has the blob of the base commit (DT-7.3).
function baseVersion(base, filePath) {
  if (base.snapshotFiles.has(filePath)) return snapshotVersion(base, filePath);
  if (!base.tree.has(filePath)) return { state: "deleted" };
  return { state: "present", content: base.blobs.get(base.tree.get(filePath)).content };
}

// A copy the manifest declares present but the folder lost is a broken snapshot, not a deleted file.
function snapshotVersion(base, filePath) {
  if (base.snapshotFiles.get(filePath).state === "deleted") return { state: "deleted" };
  const copy = path.join(base.dir, "snapshot", filePath);
  if (!pathExists(copy, base.fs)) return failed("snapshot-invalid");
  return readRegularFile(copy, base.fs);
}

const SYMLINK_MODE = "120000";

// The candidates the snapshot does not cover are read from the tree of the base commit, classified like the
// review does (DT-7.3). Only a blob has content: a submodule or a symlink in the base is refused, also when the
// path is gone from the disk. The blobs come with ONE call to the port (PERF-1); a blob the port does not return
// as a blob is a failure, not an empty content (DT-2).
function readTreeBase(git, root, commit, paths) {
  const tree = git.treeAt(root, commit);
  if (!tree.ok) return gitFailed("git-tree");
  const kinds = classifyPaths(paths, tree.entries);
  if (!kinds.ok) return gitFailed("git-tree");
  const classified = kinds.classified;
  if (classified.some((item) => item.state === "submodule" || item.mode === SYMLINK_MODE)) return failed("path-not-regular");
  const oids = [...new Set(blobOids(classified))];
  const tracked = new Map(classified.filter((item) => item.state === "present").map((item) => [item.path, item.oid]));
  if (oids.length === 0) return { state: "listed", tree: tracked, blobs: new Map() };
  const read = git.objects(root, oids);
  if (!read.ok) return gitFailed("blob-unreadable");
  const blobs = new Map(read.objects.map((object) => [object.oid, object]));
  const readable = (oid) => blobs.has(oid) && blobs.get(oid).found && blobs.get(oid).type === "blob";
  if (!oids.every(readable)) return gitFailed("blob-unreadable");
  return { state: "listed", tree: tracked, blobs };
}

// Files changed between the snapshot head and the current HEAD: a commit in between must not
// hide a change, nor a rebase that dropped the snapshot head, so the two commits are compared directly.
function movedFiles(root, from, to, git) {
  if (from === to) return { state: "listed", files: [] };
  const changed = git.filesSince(root, from);
  if (!changed.ok) return gitFailed("git-diff");
  return { state: "listed", files: changed.files };
}

// Every path token of a raw `files` field: it is split on whitespace, commas, brackets, parentheses and backticks,
// so an annotated field ("a.js, b.js (and one in c.js, H-8 b)") still yields each path it names (NB-5).
const pathTokens = (field) => field.split(/[\s,()[\]`]+/).filter((token) => token !== "");

// The tasks of the log, other than the requested one, whose files touch a changed path, in log order, once each.
function overlappingTasks(execution, task, changedPaths) {
  const touched = new Set(changedPaths);
  const ids = [];
  for (const block of execution.blocks) {
    if (block.task === task || ids.includes(block.task)) continue;
    if (pathTokens(block.fields.files ?? "").some((token) => touched.has(token))) ids.push(block.task);
  }
  return ids;
}

// The paths whose content differs from the base of the task (DT-7.3). The base is the snapshot of the previous
// task, or the HEAD commit when the block has none. `execution` is the `parse` of the execution log, given by the
// caller; `overlapping` lists the tasks of the log that touch a changed path, and it is empty with a snapshot base
// (H-13). Each changed entry also carries `before` and `after` as Buffers, empty on the absent side (H-22).
// A refusal comes back as `{state:"failed", code}` (DES-1).
export function changedSinceBase({ root, slug, task, plan, execution, git, fs = DISK }) {
  if (!caminhoSeguro(slug)) return failed("path-unsafe");
  const taskEntry = plan.tasks.find((entry) => entry.id === task);
  if (!taskEntry) return failed("unknown-task");
  const head = git.head(root);
  if (!head.found) return gitFailed("no-head");
  const verdict = checkoutVerdict(root, git);
  if (verdict.state === "failed") return verdict;
  const dir = path.join(root, CACHE_DIR, slug, "review");
  const snapshot = readSnapshot(dir, task, fs);
  if (snapshot.state === "failed") return snapshot;
  const hasSnapshot = snapshot.state === "found";
  const baseCommit = hasSnapshot ? snapshot.manifest.head : head.commit;
  const dirty = git.dirty(root);
  if (!dirty.ok) return gitFailed("git-status");
  const moved = hasSnapshot ? movedFiles(root, snapshot.manifest.head, head.commit, git) : { state: "listed", files: [] };
  if (moved.state === "failed") return moved;
  const snapshotFiles = new Map(hasSnapshot ? snapshot.manifest.files.map((entry) => [entry.path, entry]) : []);
  // A path of the snapshot that is clean again in git still differs from the snapshot copy (DT-7.3).
  const snapshotNames = [...snapshotFiles.keys()].map((filePath) => Buffer.from(filePath));
  const names = candidatePaths([...dirty.files, ...moved.files, ...snapshotNames]);
  if (names.state === "failed") return names;
  const candidates = names.paths;
  const fromTree = candidates.filter((filePath) => !snapshotFiles.has(filePath));
  const read = readTreeBase(git, root, baseCommit, fromTree);
  if (read.state === "failed") return read;
  const base = { dir, fs, snapshotFiles, tree: read.tree, blobs: read.blobs };
  const declared = new Set(taskEntry.files);
  const changed = [];
  for (const filePath of candidates) {
    const current = currentVersion(root, filePath, fs);
    if (current.state === "failed") return current;
    const before = baseVersion(base, filePath);
    if (before.state === "failed") return before;
    if (versionKey(before) !== versionKey(current)) {
      const binary = isBinaryVersion(current) || isBinaryVersion(before);
      changed.push({
        path: filePath,
        declared: declared.has(filePath),
        state: changeState(before, current),
        binary,
        before: bytesOf(before),
        after: bytesOf(current),
      });
    }
  }
  const origin = hasSnapshot
    ? { kind: "snapshot", task: snapshot.manifest.task, head: snapshot.manifest.head }
    : { kind: "head", commit: head.commit };
  const overlapping = hasSnapshot ? [] : overlappingTasks(execution, task, changed.map((entry) => entry.path));
  return { state: "listed", base: origin, changed, overlapping };
}

// The IDs the review cites (DT-7.5). `(?<![\w-])` keeps `DT-1` from being read as `D-1` and `ICA-1` as `CA-1`;
// `(?!\w)` keeps `CA-1` from matching the start of `CA-10`.
const ID_SOURCE = "(?:CA|RN|UC|DT|D|M|INV)-\\d+";
const CITED_ID = new RegExp(`(?<![\\w-])${ID_SOURCE}(?!\\w)`, "g");
const ID_TABLE_ROW = new RegExp(`^\\s*\\|\\s*${ID_SOURCE}\\s*\\|`);
const HEADING = new RegExp(`^${HEADING_INDENT}#{1,6}(?:[ \\t]|$)`);

const citedIds = (taskSection) => [...new Set(taskSection.match(CITED_ID) ?? [])];

const isBlank = (line) => line.trim() === "";

// A blank line is replaced by a mark that no fence matches before the fences are stripped, so a blank line that
// comes back empty was inside a fence: nothing inside a fence ends a block (DT-7.5).
const BLANK_MARK = "\u0000";
const blankOutsideFences = (original) => {
  const marked = rawMarkdownLines(original.map((line) => (isBlank(line) ? BLANK_MARK : line)).join("\n"));
  return (index) => marked[index] === BLANK_MARK;
};

// A source read once: its original lines (what the block copies), the same lines with the fenced examples
// blanked (where definitions and ends are looked for: an ID shown inside a block of documentation is not a
// definition), and the line of each criterion. CR is dropped first, so a CRLF source reads as an LF one.
function documentOf({ file, text }) {
  const original = text.split("\n").map(withoutCr);
  const criteria = parseSpec(original.join("\n")).criteria;
  const criterionLines = new Set(criteria.map((criterion) => criterion.line));
  const scanned = rawMarkdownLines(original.join("\n"));
  return {
    file,
    criteria,
    scanned,
    original,
    blankAt: blankOutsideFences(original),
    definesId: (index) => criterionLines.has(index + 1) || ID_TABLE_ROW.test(scanned[index]),
  };
}

const matchingLines = (lines, pattern) => lines.flatMap((line, index) => (pattern.test(line) ? [index + 1] : []));

// Where the lines under a definition stop (DT-7.5). A criterion or a table row stops at the first blank line,
// the next heading or the next line that defines another ID, none of them counting inside a fence. A heading
// runs to the next heading, blank lines included, and the blank lines left at its end are dropped.
function endOfBlock(document, line, end) {
  const { original, scanned } = document;
  const toNextHeading = end === "next-heading";
  let stop = line;
  while (stop < original.length) {
    const stops = HEADING.test(scanned[stop])
      || (!toNextHeading && (document.blankAt(stop) || document.definesId(stop)));
    if (stops) break;
    stop += 1;
  }
  while (toNextHeading && stop > line && isBlank(original[stop - 1])) stop -= 1;
  return stop;
}

const blockFrom = (document, line, end) => document.original.slice(line - 1, endOfBlock(document, line, end));

// The definitions of one ID, by the three forms in DT-7.5 order: the criterion line, the table row whose first
// cell is the ID, and the heading that starts with the ID. The first form that finds it wins, in source order.
function definitionsOf(id, documents) {
  const tableRow = new RegExp(`^\\s*\\|\\s*${id}\\s*\\|`);
  const heading = new RegExp(`^${HEADING_INDENT}#{1,6}[ \\t]+${id}(?![\\w-])`);
  const forms = [
    { end: "first-break", lineOf: (document) => document.criteria.filter((criterion) => criterion.id === id).map((criterion) => criterion.line) },
    { end: "first-break", lineOf: (document) => matchingLines(document.scanned, tableRow) },
    { end: "next-heading", lineOf: (document) => matchingLines(document.scanned, heading) },
  ];
  for (const { end, lineOf } of forms) {
    const found = documents.flatMap((document) =>
      lineOf(document).map((line) => ({ file: document.file, line, block: blockFrom(document, line, end) })));
    if (found.length > 0) return found;
  }
  return [];
}

// The definition of each ID the task section cites. `sources` is `{file, text}` for each artifact the caller found
// with `artifactFiles`, in order. An ID with no definition comes back `resolved: false`, with no location and no
// text: the pack says so, and the reviewer reads it from disk (RN-7). `lines` is the block of `at[0]`, copied from
// the original text.
export function citedLines(taskSection, sources) {
  const documents = sources.map(documentOf);
  return citedIds(taskSection).map((id) => {
    const found = definitionsOf(id, documents);
    return {
      id,
      resolved: found.length > 0,
      at: found.map(({ file, line }) => ({ file, line })),
      lines: found.length > 0 ? found[0].block.join("\n") : "",
    };
  });
}

const PACK_MARKER = "<!-- mgr-review-pack: 1 -->";
const SOURCE_KEYS = ["plan", "prd", "spec", "guide"];

// Every path the pack shows is relative to the root, so the same tree gives the same pack in any checkout.
const relativeTo = (root, file) => path.relative(root, path.resolve(root, file)).split(path.sep).join("/");

const longestBacktickRun = (text) => (text.match(/`+/g) ?? []).reduce((longest, run) => Math.max(longest, run.length), 0);

// A block fenced with a fence longer than any run of backticks inside it, so the text is copied as it is.
function fenced(info, body) {
  const text = body.endsWith("\n") ? body.slice(0, -1) : body;
  const fence = "`".repeat(Math.max(3, longestBacktickRun(text) + 1));
  return [`${fence}${info}`, text, fence];
}

const TOP_HEADING = new RegExp(`^${HEADING_INDENT}#{1,2}(?:[ \\t]|\\r?$)`);

// The task section, verbatim, from its header to the next task header or the next heading of level 1 or 2, none of
// them counting inside a fence (DT-7.2, H-22). The plan parser says where the task starts, and the borders keep a
// loose fence in the progress block from hiding the sections below it. The caller checks the task first.
function taskLines(planText, task) {
  const rows = planText.split("\n");
  const start = parsePlan(planText).tasks.find((entry) => entry.id === task)?.line;
  if (start === undefined) return [];
  const next = rawMarkdownLines(planText, PROGRESS_BORDERS).findIndex((row, index) => index >= start && (TASK_HEADER.test(row) || TOP_HEADING.test(row)));
  return rows.slice(start - 1, next === -1 ? rows.length : next);
}

// The sha256 of the four sources and of each changed file as it is now. A deleted file has no current content, so it
// is not hashed (H-14).
function provenanceLines({ root, sources, base, changed, overlapping }, messages) {
  const overlapLines = overlapping.length === 0
    ? []
    : [`  - ${messages.reviewPackOverlapping}`, ...overlapping.map((task) => `    - \`${task}\``)];
  const baseLines = base.kind === "snapshot"
    ? [`- base \`snapshot\` task \`${base.task}\` head \`${base.head}\``]
    : [`- base \`head\` commit \`${base.commit}\``, `- ${messages.reviewPackBaseIsHead}`, ...overlapLines];
  const sourceLines = SOURCE_KEYS.map((key) => {
    const shown = `- ${key} \`${relativeTo(root, sources[key].path)}\``;
    return sources[key].state === "absent" ? `${shown} ${messages.reviewPackSourceAbsent}` : `${shown} sha256 \`${sha256(sources[key].content)}\``;
  });
  const fileLines = changed
    .filter((item) => item.state !== "deleted")
    .map((item) => `- file \`${item.path}\` sha256 \`${sha256(item.after)}\``);
  return [...baseLines, ...sourceLines, ...fileLines];
}

// The changed files: the declared ones first, then the ones outside `files` under their own heading (DT-7.3).
function changedLines(changed, messages) {
  if (changed.length === 0) return [messages.reviewPackEmptyDiff];
  const entry = (item) => `- \`${item.path}\` \`${item.state}\`${item.binary ? `, ${messages.reviewPackBinary}` : ""}`;
  const declared = changed.filter((item) => item.declared).map((item) => `${entry(item)}, ${messages.reviewPackDeclared}`);
  const outside = changed.filter((item) => !item.declared).map(entry);
  return outside.length === 0
    ? declared
    : [...declared, "", `### ${messages.reviewPackOutsideFiles}`, "", ...outside];
}

// One unified diff per changed file, with 3 lines of context (DT-8). A binary file has no hunks (DT-7.4).
function diffBody(item, messages) {
  if (item.binary) return [messages.reviewPackBinary];
  const diff = formatUnifiedDiff(item.path, unifiedDiff(item.before.toString("utf8"), item.after.toString("utf8")));
  return diff === "" ? [messages.reviewPackEmptyFile] : fenced("diff", diff);
}

const diffLines = (changed, messages) =>
  changed.flatMap((item) => [`### \`${item.path}\``, "", ...diffBody(item, messages), ""]);

// Each cited ID with the lines that define it, or with the instruction to read it from disk (DT-7.5, RN-7).
function citedBlockLines(cited, root, messages) {
  if (cited.length === 0) return [messages.reviewPackNoCitedIds];
  return cited.flatMap((item) => {
    if (!item.resolved) return [`- \`${item.id}\`: ${messages.reviewPackUnresolved}`];
    const where = item.at.map((at) => `\`${relativeTo(root, at.file)}:${at.line}\``).join(" ");
    return [`- \`${item.id}\` ${where}`, "", ...fenced("", item.lines), ""];
  });
}

// The index of the guide: every section with its line range, and its items with theirs. The guide's rule text is not
// copied; the IDs the task cites, and the items whose own ID the task section names, are set in bold (DT-7.6).
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const namesId = (text, id) => new RegExp(`(?<![\\w-])${escapeRegExp(id)}(?!\\w)`).test(text);

function guideLines(guideText, cited, taskText) {
  const citedIds = new Set(cited.map((item) => item.id));
  return guideIndex(guideText).sections.flatMap((guideSection) => {
    const heading = guideSection.level === 0 ? "" : ` ${"#".repeat(guideSection.level)} ${guideSection.title}`;
    const items = guideSection.items.map((item) => {
      const id = citedIds.has(item.id) || namesId(taskText, item.id) ? `**\`${item.id}\`**` : `\`${item.id}\``;
      return `  - ${id} \`${item.start}-${item.end}\``;
    });
    return [`- \`${guideSection.start}-${guideSection.end}\`${heading}`, ...items];
  });
}

const section = (title, lines) => [`## ${title}`, "", ...lines];

// Renders the review pack as Markdown (DT-7). Pure and deterministic: the same input gives the same bytes, and no
// clock is read. Each of plan, prd, spec and guide in `sources` is `{path, state: "present", content: Buffer}` or
// `{path, state: "absent"}` (H-30), and the plan is always present; `base` and `changed` are the result of `changedSinceBase`, with `before` and `after` as Buffers (an empty Buffer for the side that is absent);
// `cited` is the result of `citedLines`; `overlapping` is the list of task IDs `changedSinceBase` found whose `files`
// touch the same paths, always passed (an empty array when there is none) and listed only for a `head` base.
// `messages` is the `reviewPack*` table of the locale the caller chose: the core writes no prose of its own (QUAL-8).
export function renderReviewPack({ root, task, sources, base, changed, cited, overlapping }, messages) {
  const taskSection = taskLines(sources.plan.content.toString("utf8"), task);
  const sections = [
    [PACK_MARKER],
    section(messages.reviewPackTitleProvenance, provenanceLines({ root, sources, base, changed, overlapping }, messages)),
    section(messages.reviewPackTitleTask, taskSection),
    section(messages.reviewPackTitleChanged, changedLines(changed, messages)),
    section(messages.reviewPackTitleDiff, diffLines(changed, messages)),
    section(messages.reviewPackTitleCited, citedBlockLines(cited, root, messages)),
    section(messages.reviewPackTitleGuide, guideLines(textOf(sources.guide), cited, taskSection.join("\n"))),
    section(messages.reviewPackTitleOutside, [messages.reviewPackOutsideBody]),
  ];
  return `${sections.map((lines) => lines.join("\n")).join("\n\n")}\n`;
}

const planRefusal = (...reasons) => ({ outcome: "refused", reasons });

// The refusal code of a file that exists and cannot be read as a regular file. `STATE_REFUSALS` of `plan-progress.js`
// is private and also maps `absent`, which here is not a refusal, so this local map holds the same three states.
const NON_REGULAR_REFUSALS = Object.freeze({
  "no-permission": "no-permission",
  "unexpected-type": "not-a-regular-file",
  "ancestor-swapped": "not-a-regular-file",
});

// A source is `{path, state: "present", content}` or `{path, state: "absent"}`: the sha256 of nothing is a plausible
// value that never was the hash of a file, so an absent source has none and is declared as absent.
// A source that exists and cannot be read is `refused`: a pack without the rules must not say the project has none.
const textOf = (source) => (source.state === "present" ? source.content.toString("utf8") : "");
const hashOf = (source) => (source.state === "present" ? sha256(source.content) : "absent");

function sourceOf(root, relative, absolutePath = path.join(root, relative)) {
  const read = readState(root, relative);
  if (read.state === "regular") return { path: absolutePath, state: "present", content: read.content };
  if (read.state === "absent") return { path: absolutePath, state: "absent" };
  return { path: absolutePath, state: "refused", code: NON_REGULAR_REFUSALS[read.state], file: relative };
}

// PRD and spec come from `artifactFiles`, never from the convention (DT-7.5); the guide from its fixed path.
function artifactSource(root, slug, name) {
  const [found] = artifactFiles(root, slug, name);
  const absolutePath = found ?? path.join(root, SPECS_DIR, slug, name);
  return sourceOf(root, relativeTo(root, absolutePath), absolutePath);
}

// The answer of contract 2: no bytes, only what the pack says. `sha256.<source>` is `"absent"` for a source with none.
function packAnswer(root, { task, file, sources, changed, cited }) {
  const files = Object.fromEntries(changed.changed.filter((item) => item.state !== "deleted").map((item) => [item.path, sha256(item.after)]));
  return {
    schemaVersion: 1,
    outcome: "written",
    task,
    file,
    base: changed.base,
    changed: changed.changed.map(({ path: filePath, declared, state, binary }) => ({ path: filePath, declared, state, binary })),
    cited: cited.map(({ id, resolved, at }) => ({
      id,
      resolved,
      at: at.map(({ file: source, line }) => ({ file: relativeTo(root, source), line })),
    })),
    overlapping: changed.overlapping,
    sha256: { plan: hashOf(sources.plan), prd: hashOf(sources.prd), spec: hashOf(sources.spec), guide: hashOf(sources.guide), files },
    reasons: [],
  };
}

// `changedSinceBase`, with a file the process may not read turned into a refusal that names it (L2.6).
function readableChanges(request) {
  try {
    return changedSinceBase(request);
  } catch (error) {
    if (!isDiskError(error) || !isAccessDenied(error)) throw error;
    const denied = typeof error.path === "string" ? relativeTo(request.root, error.path) : "";
    return { state: "failed", code: "no-permission", file: denied === "" ? "." : denied };
  }
}

// Decides the pack of one task and renders it; nothing is written. The order is fixed: the plan, the task in the plan
// (before any git call, H-11), the repository, the execution log, the changes, the sources, the cited lines, the
// render. Result: `{outcome: "refused", reasons}` or `{outcome: "planned", file, text, answer}`. `git` is the port.
export function planReviewPack(root, { slug, task, git }, messages) {
  const plan = readPlan(root, slug);
  if (plan.refused) return planRefusal(...plan.refused);
  if (!plan.parsed.tasks.some((entry) => entry.id === task)) return planRefusal({ code: "unknown-task", task });
  if (!git.isRepo(root)) return planRefusal({ code: "not-a-git-repo" });
  const logFile = path.posix.join(SPECS_DIR, slug, EXECUTION_FILE);
  const log = readLog(root, logFile);
  if (log.state !== "regular" && log.state !== "absent") return planRefusal({ code: NON_REGULAR_REFUSALS[log.state], file: logFile });
  const execution = parseExecution(log.state === "regular" ? log.text : "");
  const changed = readableChanges({ root, slug, task, plan: plan.parsed, execution, git });
  if (changed.state === "failed") return planRefusal({ ...changed, slug, task });
  const sources = {
    plan: { path: path.join(root, plan.file), state: "present", content: plan.original },
    prd: artifactSource(root, slug, "02-prd.md"),
    spec: artifactSource(root, slug, "03-spec.md"),
    guide: sourceOf(root, GUIDE_PATH),
  };
  const unread = Object.values(sources).find((source) => source.state === "refused");
  if (unread) return planRefusal({ code: unread.code, file: unread.file });
  const cited = citedLines(
    taskLines(plan.text, task).join("\n"),
    [sources.prd, sources.spec].filter((source) => source.state === "present").map((source) => ({ file: source.path, text: textOf(source) })),
  );
  const text = renderReviewPack({ root, task, sources, base: changed.base, changed: changed.changed, cited, overlapping: changed.overlapping }, messages);
  const file = path.posix.join(CACHE_DIR, slug, "review", `${task}.md`);
  return { outcome: "planned", file, text, answer: packAnswer(root, { task, file, sources, changed, cited }) };
}

// The current copy of the pack, as `replaceTarget` reads it, with its refusal translated: a code with no
// refusal of its own is an `ancestor-<state>` of an absent file, which is `write-failed`.
function packCopy(root, file) {
  const target = replaceTarget(root, file);
  if (target.state !== "refused") return target;
  return { state: "refused", code: NON_REGULAR_REFUSALS[target.code] ?? "write-failed" };
}

const writeFailure = (code, file) => ({ state: "failed", code, file });

// Writes the planned pack over `.specs-cache/<slug>/review/<task>.md`. A cache folder that is a link is refused
// before the folder is made. A disk error is
// `write-failed` with nothing written; any other error is a defect and goes up. Result: `{state: "written"}` or
// `{state: "failed", code, file}`. `injected` goes to `replaceFile` and replaces some of its disk calls, only in the
// tests, to make the write fail.
export function writeReviewPack(root, { file, text }, injected = {}) {
  try {
    if (reachesThroughLink(root, file.split("/")[1], DISK)) return writeFailure("not-a-regular-file", file);
    mkdirSync(path.join(root, path.posix.dirname(file)), { recursive: true });
    const copy = packCopy(root, file);
    if (copy.state === "refused") return writeFailure(copy.code, file);
    const replaced = replaceFile(root, { file, ancestors: copy.ancestors, original: copy.original, text }, injected);
    if (replaced.outcome === "written") return { state: "written" };
    return writeFailure(replaced.cause === "no-permission" ? "no-permission" : "write-failed", file);
  } catch (error) {
    if (!isDiskError(error)) throw error;
    return writeFailure("write-failed", file);
  }
}
