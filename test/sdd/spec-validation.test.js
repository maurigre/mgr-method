import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { validateStructure } from "../../src/sdd/spec-validation.js";
import { tempDir } from "../../scripts/lib/tmp.mjs";
import { CHANGES, DENIALS, failingAt } from "../helpers/disk-faults.js";

const VALIDATION_QUERIES = 69;
const PLAN = "<!-- mgr-plan-format: 1 -->\n# Plan\n\n### P0.1 — First\n- **depends_on:** [P9.9]\n"
  + "- **artifact:** one file\n- **done_when:** it exists\n- **status:** todo\n";
const SPEC = "<!-- mgr-spec-format: 1 -->\n# Spec\n";
const COMPLETION = "# Completion\n";
const LOG = "<!-- mgr-execution-format: 1 -->\n# Log\n";

const ARTIFACTS_WITH_AN_ERROR = [
  { file: "specs/x/04-plan.md", text: PLAN, error: "PLAN-1", ancestorQueries: [6, 7] },
  { file: "specs/x/03-spec.md", text: SPEC, error: "SPEC-1", ancestorQueries: [19, 20] },
  { file: "specs/x/06-completion.md", text: COMPLETION, error: "DOC-3", ancestorQueries: [59, 60] },
];

const repoWithBrokenArtifacts = () => {
  const repo = tempDir("spec-validation-");
  mkdirSync(path.join(repo, "specs", "x"), { recursive: true });
  for (const { file, text } of ARTIFACTS_WITH_AN_ERROR) {
    writeFileSync(path.join(repo, file), text);
  }
  writeFileSync(path.join(repo, "specs", "x", "05-execution.md"), LOG);
  return repo;
};

const isErrorOf = ({ file, error }) => (finding) => finding.code === error && finding.file === file;

const isTraceOf = ({ file }) => (finding) => ["PROV-0", "EXEC-0"].includes(finding.code)
  && (finding.file === file || finding.file === `specs/*/${path.posix.basename(file)}`);

const isReadAsAbsent = ({ file, ancestorQueries }, { failAt, code, files }) => ancestorQueries.includes(failAt)
  && CHANGES.includes(code) && !files.includes(file);

test("should never lose an artifact error without a trace when any query of the structural validation fails", () => {
  const repo = repoWithBrokenArtifacts();
  const clean = failingAt(0, "EACCES");
  const cleanFindings = validateStructure(repo, { disk: clean.disk }).findings;
  for (const artifact of ARTIFACTS_WITH_AN_ERROR) {
    assert.ok(cleanFindings.some(isErrorOf(artifact)), artifact.file);
  }
  for (let failAt = 1; failAt <= clean.names.length; failAt += 1) {
    for (const code of [...DENIALS, ...CHANGES]) {
      const { files, findings } = validateStructure(repo, { disk: failingAt(failAt, code).disk });
      for (const artifact of ARTIFACTS_WITH_AN_ERROR) {
        const where = `${artifact.file}: ${code} at query ${failAt} (${clean.names[failAt - 1]})`;
        assert.ok(
          findings.some(isErrorOf(artifact)) || findings.some(isTraceOf(artifact))
            || isReadAsAbsent(artifact, { failAt, code, files }),
          where,
        );
      }
    }
  }
  assert.equal(clean.names.length, VALIDATION_QUERIES);
});
