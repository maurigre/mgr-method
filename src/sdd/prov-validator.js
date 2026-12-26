// Descoberta e leitura da proveniência dos artefatos (ADR-0016). Terceiro do trio que o
// `plan-validator` e o `spec-validator` já formavam: IO e orquestração no núcleo, nunca na borda
// (INV-5). A borda só formata e converte em exit code.
//
// Diferença deliberada em relação aos outros dois: eles leem UM arquivo por feature — o plano, a
// spec. A proveniência vale para QUALQUER artefato, porque asserção normativa não mora só na spec.
// The features come from `featureEntries`, the single discovery of `spec validate`, and the file names from
// `ARTIFACTS`, the single table of the canonical artifacts.
//
// Each canonical artifact of a feature is read by the received `readArtifact`, `readsOnce` over `readState` by
// default (task-progress-log: P1.18, and the review of P2.35), the reader with state the execution log uses too:
// without following a link, without blocking on a FIFO, with the ancestors confirmed by identity after the read.
// The names come from `ARTIFACTS`, not from
// the files found by `existsSync`, which is false for a dangling link and below a folder that cannot be
// searched, and those artifacts vanished in silence. An artifact that is `absent` is not there; any state
// in which it cannot be read is listed and reported as `PROV-0` with its state, never skipped (R3-P6). The
// execution log is the exception: its state is `EXEC-0`'s, one finding per file, from its owner.
import path from "node:path";
import { SPECS_DIR, featureEntries, featureNames } from "./artifacts.js";
import { summarize } from "./findings.js";
import { DISK_QUERIES, readsOnce } from "./local-copy.js";
import { parse } from "./provenance.js";
import { check, unreadableArtifact } from "./prov-rules.js";
import { ARTIFACTS } from "./spec-status.js";

// A `specs/` that cannot be listed is a state of every artifact below it, reported once per canonical
// artifact; the execution log stays with `EXEC-0`.
function unlistedProvenance(state) {
  const files = ARTIFACTS.filter(({ id }) => id !== "execution").map(({ file }) => path.posix.join(SPECS_DIR, "*", file));
  const findings = files.map((pattern) => unreadableArtifact(pattern, state));
  return { files, findings, summary: summarize(findings) };
}

function readArtifacts(repo, name, readArtifact) {
  return ARTIFACTS.map(({ id, file }) => {
    const relativePath = path.posix.join(SPECS_DIR, name, file);
    return { id, relativePath, ...readArtifact(repo, relativePath) };
  });
}

export function validateProvenance(
  repo,
  { slug = null, disk = DISK_QUERIES, readArtifact = readsOnce(disk), listing = featureEntries(repo, disk) } = {},
) {
  if (listing.state !== "listed") return unlistedProvenance(listing.state);
  const names = featureNames(listing, slug);
  const files = [];
  const findings = [];

  for (const name of names) {
    const artifacts = readArtifacts(repo, name, readArtifact);
    // A feature is closed, for `PROV-3`, when its completion is read as a regular file (ADR-0015: nothing else
    // infers closure).
    const closed = artifacts.some(({ id, state }) => id === "completion" && state === "regular");
    for (const { id, relativePath, state, content } of artifacts) {
      if (state === "absent" || (state !== "regular" && id === "execution")) continue;
      files.push(relativePath);
      if (state !== "regular") {
        findings.push(unreadableArtifact(relativePath, state));
        continue;
      }
      findings.push(...check(parse(content.toString("utf8")), relativePath, { repo, closed, disk, readArtifact }));
    }
  }

  return { files, findings, summary: summarize(findings) };
}
