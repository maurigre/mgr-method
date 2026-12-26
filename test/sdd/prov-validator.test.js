import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { validateProvenance } from "../../src/sdd/prov-validator.js";
import { tempDir } from "../../scripts/lib/tmp.mjs";
import { getMessages } from "../../src/core/messages.js";
import { UNREADABLE_STATES } from "../../src/sdd/local-copy.js";
import { unreadableArtifact } from "../../src/sdd/prov-rules.js";
import { CHANGES, DENIALS, failingAt } from "../helpers/disk-faults.js";

const diretorioTemporario = () => tempDir("mgr-prov-");

const feature = (repo, slug, arquivos) => {
  mkdirSync(path.join(repo, "specs", slug), { recursive: true });
  for (const [nome, texto] of Object.entries(arquivos)) {
    writeFileSync(path.join(repo, "specs", slug, nome), texto);
  }
  return repo;
};

test("a proveniência é lida em TODOS os artefatos canônicos, não só no plano e na spec", () => {
  const repo = feature(diretorioTemporario(), "demo", {
    "01-brief.md": "sumiu [code:src/a.js:1]\n",
    "02-prd.md": "sumiu também [code:src/b.js:1]\n",
    "05-execution.md": "e aqui [code:src/c.js:1]\n",
  });
  const { files, findings } = validateProvenance(repo, { slug: "demo" });
  assert.deepEqual(files, ["specs/demo/01-brief.md", "specs/demo/02-prd.md", "specs/demo/05-execution.md"]);
  assert.deepEqual(findings.map((f) => f.code), ["PROV-2", "PROV-2", "PROV-2"]);
});

test("arquivo que não é artefato canônico não é lido", () => {
  const repo = feature(diretorioTemporario(), "demo", {
    "01-brief.md": "ok\n",
    "risk-closure.md": "sumiu [code:src/a.js:1]\n",
    "regression-baseline.json": "{}\n",
  });
  const { files, findings } = validateProvenance(repo, { slug: "demo" });
  assert.deepEqual(files, ["specs/demo/01-brief.md"]);
  assert.deepEqual(findings, []);
});

test("`closed` vem da existência de 06-completion.md, e nada mais", () => {
  const aberta = feature(diretorioTemporario(), "demo", { "01-brief.md": "o prazo [A DEFINIR]\n" });
  assert.deepEqual(validateProvenance(aberta, { slug: "demo" }).findings, []);

  const fechada = feature(diretorioTemporario(), "demo", {
    "01-brief.md": "o prazo [A DEFINIR]\n",
    "06-completion.md": "fechada\n",
  });
  const { findings } = validateProvenance(fechada, { slug: "demo" });
  assert.deepEqual(findings.map((f) => f.code), ["PROV-3"]);
  assert.equal(findings[0].severity, "warning");
});

test("sem slug, varre todas as features, cada uma com o próprio estado de fechamento", () => {
  const repo = diretorioTemporario();
  feature(repo, "alfa", { "01-brief.md": "o prazo [A DEFINIR]\n" });
  feature(repo, "beta", { "01-brief.md": "o prazo [A DEFINIR]\n", "06-completion.md": "fechada\n" });
  const { files, findings } = validateProvenance(repo);
  assert.equal(files.length, 3);
  assert.deepEqual(findings.map((f) => f.file), ["specs/beta/01-brief.md"], "só a fechada é apontada");
});

test("slug que não existe devolve vazio, sem lançar", () => {
  const repo = feature(diretorioTemporario(), "demo", { "01-brief.md": "ok\n" });
  assert.deepEqual(validateProvenance(repo, { slug: "nao-existe" }), {
    files: [], findings: [], summary: { errors: 0, warnings: 0 },
  });
});

test("repositório sem specs/ devolve vazio, sem lançar", () => {
  assert.deepEqual(validateProvenance(diretorioTemporario()).files, []);
});

test("o caminho do achado é relativo à raiz — nenhum caminho absoluto da máquina", () => {
  const repo = feature(diretorioTemporario(), "demo", { "01-brief.md": "sumiu [code:src/a.js:1]\n" });
  const { findings } = validateProvenance(repo, { slug: "demo" });
  assert.equal(findings[0].file, "specs/demo/01-brief.md");
  assert.ok(!JSON.stringify(findings).includes(repo));
});

const ADVERSE_FILES = [
  ["a directory", (file) => mkdirSync(file), "unexpected-type"],
  ["a FIFO", (file) => execFileSync("mkfifo", [file]), "unexpected-type"],
  ["a link to a file outside the repository", (file) => {
    const outside = path.join(tempDir("mgr-prov-outside-"), "artifact.md");
    writeFileSync(outside, "outside [code:src/a.js:1]\n");
    symlinkSync(outside, file);
  }, "unexpected-type"],
  ["a dangling link", (file) => symlinkSync(path.join(path.dirname(file), "nowhere.md"), file), "unexpected-type"],
  ["a file without read permission", (file) => {
    writeFileSync(file, "closed [code:src/a.js:1]\n");
    chmodSync(file, 0o000);
  }, "no-permission"],
];

for (const [description, prepare] of ADVERSE_FILES) {
  test(`should skip the execution log without throwing nor blocking when it is ${description}`, () => {
    const repo = feature(diretorioTemporario(), "demo", { "01-brief.md": "here [code:src/a.js:1]\n" });
    prepare(path.join(repo, "specs", "demo", "05-execution.md"));
    const { files, findings } = validateProvenance(repo, { slug: "demo" });
    assert.deepEqual(files, ["specs/demo/01-brief.md"]);
    assert.deepEqual(findings.map((finding) => [finding.code, finding.file]), [["PROV-2", "specs/demo/01-brief.md"]]);
  });
}

const en = getMessages("en");
const prov0 = (file, state) => ["PROV-0", "warning", file, en.artifactProv0Message(file, state)];
const summaryOf = (findings) => findings.map((finding) => [finding.code, finding.severity, finding.file, finding.message]);

for (const artifact of ["01-brief.md", "02-prd.md", "03-spec.md", "04-plan.md", "06-completion.md"]) {
  for (const [description, prepare, state] of ADVERSE_FILES) {
    test(`should list ${artifact} and warn with PROV-0 and ${state} when it is ${description}`, () => {
      const repo = feature(diretorioTemporario(), "demo", { "01-brief.md": "fine\n" });
      const file = `specs/demo/${artifact}`;
      if (artifact === "01-brief.md") rmSync(path.join(repo, file));
      prepare(path.join(repo, file));
      const { files, findings } = validateProvenance(repo, { slug: "demo" });
      assert.ok(files.includes(file));
      assert.deepEqual(summaryOf(findings), [prov0(file, state)]);
    });
  }
}

test("should warn with PROV-0 and no-permission on every canonical artifact but the log when the feature folder cannot be searched", () => {
  const repo = feature(diretorioTemporario(), "demo", { "01-brief.md": "fine\n" });
  chmodSync(path.join(repo, "specs", "demo"), 0o600);
  try {
    const { findings } = validateProvenance(repo, { slug: "demo" });
    assert.deepEqual(summaryOf(findings), ["01-brief.md", "02-prd.md", "03-spec.md", "04-plan.md", "06-completion.md"]
      .map((artifact) => prov0(`specs/demo/${artifact}`, "no-permission")));
  } finally {
    chmodSync(path.join(repo, "specs", "demo"), 0o700);
  }
});

test("should neither list nor report an artifact removed between the listing and the read", () => {
  const repo = feature(diretorioTemporario(), "demo", { "01-brief.md": "here [code:src/a.js:1]\n" });
  const brief = path.join(repo, "specs", "demo", "01-brief.md");
  const { disk } = failingAt(0, "EACCES", (query) => {
    if (query === "lstat") rmSync(brief, { force: true });
  });
  assert.deepEqual(validateProvenance(repo, { slug: "demo", disk }), validateProvenance(feature(diretorioTemporario(), "demo", {}), { slug: "demo" }));
});

test("should warn with PROV-0 and ancestor-swapped when the feature folder is swapped for a link while an artifact is read", () => {
  const repo = feature(diretorioTemporario(), "demo", { "01-brief.md": "here [code:src/a.js:1]\n" });
  const folder = path.join(repo, "specs", "demo");
  const discoveryQueries = 3;
  const copyAncestorQueryOfTheRead = 4;
  const { disk } = failingAt(0, "EACCES", (query, count) => {
    if (count !== discoveryQueries + copyAncestorQueryOfTheRead) return;
    renameSync(folder, `${folder}-old`);
    symlinkSync(`${folder}-old`, folder);
  });
  const { findings } = validateProvenance(repo, { slug: "demo", disk });
  assert.deepEqual(summaryOf(findings)[0], prov0("specs/demo/01-brief.md", "ancestor-swapped"));
});

test("should have a whole and distinct PROV-0 sentence for each unreadable state in both languages", () => {
  const ptBR = getMessages("pt-BR");
  for (const messages of [en, ptBR]) {
    const sentences = UNREADABLE_STATES.map((state) => messages.artifactProv0Message("specs/demo/01-brief.md", state));
    for (const sentence of sentences) assert.equal(typeof sentence, "string");
    assert.equal(new Set(sentences).size, sentences.length);
  }
  for (const state of UNREADABLE_STATES) {
    assert.notEqual(en.artifactProv0Message("f", state), ptBR.artifactProv0Message("f", state), state);
  }
});

test("should refuse to build PROV-0 for a state that has no sentence", () => {
  assert.throws(() => unreadableArtifact("specs/demo/01-brief.md", "absent"), { key: "invariantFindingNoMessage" });
});

test("should warn with PROV-0 and no-permission only, never an exception, when any disk query of the provenance is denied or changes", () => {
  const repo = feature(diretorioTemporario(), "demo", { "01-brief.md": "here [code:src/a.js:1]\n", "02-prd.md": "fine\n" });
  const clean = failingAt(0, "EACCES");
  validateProvenance(repo, { slug: "demo", disk: clean.disk });
  const discovery = ["lstat", "readdir", "lstat"];
  assert.deepEqual(clean.names.slice(0, discovery.length), discovery);
  const firstLogQuery = 44;
  const lastLogQuery = 50;
  const pointerQuery = 58;
  assert.equal(clean.names.length, pointerQuery);
  const unlisted = ["01-brief.md", "02-prd.md", "03-spec.md", "04-plan.md", "06-completion.md"]
    .map((artifact) => prov0(`specs/*/${artifact}`, "no-permission"));
  for (let failAt = 1; failAt <= clean.names.length; failAt += 1) {
    const where = (code) => `${code} at query ${failAt} (${clean.names[failAt - 1]})`;
    const silent = (failAt >= firstLogQuery && failAt <= lastLogQuery) || failAt === pointerQuery;
    const prov0Count = silent ? 0 : 1;
    for (const code of DENIALS) {
      const prov0s = validateProvenance(repo, { slug: "demo", disk: failingAt(failAt, code).disk }).findings.filter((finding) => finding.code === "PROV-0");
      if (failAt <= discovery.length) assert.deepEqual(summaryOf(prov0s), unlisted, where(code));
      else assert.equal(prov0s.length, prov0Count, where(code));
      assert.ok(prov0s.every((finding) => finding.message === en.artifactProv0Message(finding.file, "no-permission")), where(code));
    }
    for (const code of CHANGES) {
      const { findings } = validateProvenance(repo, { slug: "demo", disk: failingAt(failAt, code).disk });
      assert.ok(findings.every((finding) => /^PROV-[0-4]$/.test(finding.code)), where(code));
      assert.ok(!findings.some((finding) => finding.message === en.artifactProv0Message(finding.file, "no-permission")), where(code));
      const prov0s = findings.filter((finding) => finding.code === "PROV-0");
      if (failAt > discovery.length) assert.equal(prov0s.length, prov0Count, where(code));
      assert.ok(prov0s.every((finding) => ["unexpected-type", "ancestor-swapped"]
        .some((state) => finding.message === en.artifactProv0Message(finding.file, state))), where(code));
    }
  }
});
