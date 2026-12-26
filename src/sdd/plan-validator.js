// Validação de artefato do projeto: descoberta, leitura e política (ADR-0012).
//
// Existe porque a §1 da spec declarou o padrão do `src/plugins/validator.js` — `checkSkill` puro,
// `validateSkill` com IO, comando fino na borda — e a primeira versão entregou os dois módulos
// puros deixando descoberta, leitura e política de bloqueio dentro de `bin/mgr.js`. INV-5 atribui
// persistência e decisão ao núcleo; a borda faz parse de flag, formatação e exit code.
//
// A política de bloqueio subiu para `findings.js` quando passou a valer para dois artefatos:
// bloquear é propriedade do achado, não do plano. Quem precisa dela importa de lá.
import path from "node:path";
import { SPECS_DIR, featureEntries, featureNames } from "./artifacts.js";
import { summarize } from "./findings.js";
import { DISK_QUERIES, readsOnce } from "./local-copy.js";
import { PLAN_FILE, parse } from "./plan-parser.js";
import { check } from "./plan-rules.js";

// Slug derivado do diretório atual, quando se está dentro de `specs/<slug>/`. Devolve `null`
// quando não dá para derivar — quem chama decide o que fazer, em vez de receber um palpite.
export function slugFromCwd(repo, cwd) {
  const relativo = path.relative(path.join(repo, SPECS_DIR), cwd);
  if (!relativo || relativo.startsWith("..") || path.isAbsolute(relativo)) return null;
  return relativo.split(path.sep)[0] || null;
}

// The `file` of each feature that reads as `regular`, for the plan, the spec and the completion validators
// (DT-6 of adverse-states-inventory). Only a slug that `specs/` lists is read: an allow list (SEC-1).
// Anything else is skipped without a finding here, a `specs/` that cannot be listed included: reporting it
// is `PROV-0`'s.
// The listing and the read are the caller's, `listing` and `readArtifact`, so that `spec validate`
// lists `specs/` and reads each artifact once for the five validators (R1-P1, E-11).
export function readFeatureArtifacts(repo, { slug, file, readArtifact, listing }) {
  if (listing.state !== "listed") return [];
  const names = featureNames(listing, slug);
  return names.flatMap((name) => {
    const relativePath = path.posix.join(SPECS_DIR, name, file);
    const { state, content } = readArtifact(repo, relativePath);
    return state === "regular" ? [{ relativePath, text: content.toString("utf8") }] : [];
  });
}

export function validatePlans(
  repo,
  { slug = null, disk = DISK_QUERIES, readArtifact = readsOnce(disk), listing = featureEntries(repo, disk) } = {},
) {
  const artifacts = readFeatureArtifacts(repo, { slug, file: PLAN_FILE, readArtifact, listing });
  const findings = [];
  let tasks = 0;
  for (const { relativePath, text } of artifacts) {
    const parsed = parse(text);
    tasks += parsed.tasks.length;
    findings.push(...check(parsed, relativePath));
  }
  return {
    files: artifacts.map((artifact) => artifact.relativePath),
    tasks,
    findings,
    summary: summarize(findings),
  };
}
