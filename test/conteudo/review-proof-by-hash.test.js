import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import * as bundle from "../../src/core/bundle.js";
import { readFlat } from "../helpers/flat-text.js";
import { COMMIT_CHECK_REASONS, REVIEWED_REASONS } from "../../src/sdd/internal-review.js";

const skill = (name) => readFlat(path.join(bundle.skillsDir(), name, "SKILL.md"));

const COMMIT_CHECK_SENTENCES = [
  "Before displaying the commit message and asking, run `node {{MGR_RUNTIME}} spec commit-check <slug>`.",
  "On exit 1, do not ask: show the refusal, send the paths it names to an independent review (`mgr-review`, which did not write them),",
  "record that review with `node {{MGR_RUNTIME}} spec reviewed <slug> <taskId>` (or `--degraded <reason>`, with the reason declared) and run the check again.",
  "Stage each reviewed file whole: a partial staging is refused.",
  "A review that covers more than one task is recorded with the plan task that asked for it.",
];

for (const name of ["spec-create", "spec-execute"]) {
  test(`should tell ${name} to run spec commit-check before asking for the commit, and how to cover what it refuses`, () => {
    const text = skill(name);
    for (const sentence of COMMIT_CHECK_SENTENCES) assert.ok(text.includes(sentence), `${name}: ${sentence}`);
  });
}

const repoFile = (file) => readFileSync(path.join(import.meta.dirname, "..", "..", file), "utf8");

for (const file of ["README.md", "README.pt-BR.md"]) {
  test(`should cite spec reviewed and spec commit-check in ${file}, in the feature table and in the runtime list`, () => {
    const text = repoFile(file);
    for (const command of ["spec reviewed <slug> <taskId>", "spec commit-check <slug>"]) {
      assert.ok(text.includes(`\`mgr ${command}`), `${file}: the feature row cites ${command}`);
      assert.ok(text.includes(`\`${command}`), `${file}: the runtime list cites ${command}`);
    }
  });
}

const reviewProofEntry = () => {
  const changelog = repoFile("CHANGELOG.md");
  const unreleased = changelog.indexOf("## [Não lançado]");
  const start = changelog.indexOf("- **`spec reviewed <slug> <taskId>");
  assert.ok(unreleased >= 0 && start > unreleased, "the entry is under [Não lançado]");
  const next = changelog.indexOf("\n- **", start + 1);
  return changelog.slice(start, next < 0 ? changelog.length : next);
};

test("should name each refusal code of each command in the part of the CHANGELOG entry about that command", () => {
  const entry = reviewProofEntry();
  const split = entry.indexOf("O `spec commit-check` nunca grava");
  assert.ok(split > 0, "the entry has the commit-check part");
  const parts = [[entry.slice(0, split), REVIEWED_REASONS], [entry.slice(split), COMMIT_CHECK_REASONS]];
  assert.deepEqual(parts.flatMap(([part, reasons]) => Object.values(reasons).filter((code) => !part.includes(`\`${code}\``))), []);
});

test("should say in ADR-0042 that the commit-check compares the oid, not the sha256 of the disk", () => {
  const adr = repoFile(path.join("docs", "adr", "0042-revisao-independente-registrada-por-hash-e-conferida-antes-do-commit.md")).replace(/\s+/g, " ");
  assert.ok(adr.includes("Por isso a comparação é pelo `oid`."));
  assert.ok(adr.includes("o `commit-check` compara o `oid` do índice com o registrado"));
});
