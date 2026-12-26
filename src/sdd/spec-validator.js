// Descoberta e leitura das specs de um projeto (ADR-0013). Espelha o `plan-validator`: IO e
// orquestração no núcleo, nunca na borda (INV-5). A borda só formata e converte em exit code.
import { featureEntries } from "./artifacts.js";
import { summarize } from "./findings.js";
import { DISK_QUERIES, readsOnce } from "./local-copy.js";
import { readFeatureArtifacts } from "./plan-validator.js";
import { parse } from "./spec-parser.js";
import { check } from "./spec-rules.js";

const SPEC_FILE = "03-spec.md";

export function validateSpecs(
  repo,
  { slug = null, disk = DISK_QUERIES, readArtifact = readsOnce(disk), listing = featureEntries(repo, disk) } = {},
) {
  const artifacts = readFeatureArtifacts(repo, { slug, file: SPEC_FILE, readArtifact, listing });
  const findings = [];
  let criteria = 0;
  for (const { relativePath, text } of artifacts) {
    const parsed = parse(text);
    // Só conta o que foi de fato CONFERIDO: numa spec sem marcador as regras não rodam, e somar
    // os critérios dela faria a linha de OK dizer "N conferidos" sobre o que ninguém olhou.
    if (parsed.format.declared) criteria += parsed.criteria.length;
    findings.push(...check(parsed, relativePath));
  }
  return {
    files: artifacts.map((artifact) => artifact.relativePath),
    criteria,
    findings,
    summary: summarize(findings),
  };
}
