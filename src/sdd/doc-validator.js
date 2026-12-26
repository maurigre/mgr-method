// Descoberta e leitura dos artefatos para o eixo de documentação (ADR-0020). Espelha o
// `prov-validator`: IO e orquestração aqui, decisão pura em `doc-rules`.
//
// Discovery is the received `listing` (`featureEntries`), read through `readFeatureArtifacts` in
// `plan-validator`, which reads each feature through the received `readArtifact` and skips what is
// not `regular`.
import { featureEntries } from "./artifacts.js";
import { summarize } from "./findings.js";
import { DISK_QUERIES, readsOnce } from "./local-copy.js";
import { readFeatureArtifacts } from "./plan-validator.js";
import { COMPLETION_FILE, check, parse } from "./doc-rules.js";

/**
 * Roda o eixo de documentação sobre as features do repositório, ou sobre uma só.
 *
 * **Só o artefato de fechamento é lido.** Os outros nem chegam à regra: exigir a declaração de diff
 * de um brief seria acusar ausência de algo que aquele artefato nunca prometeu — e é a mesma
 * disciplina que o `prov-rules` aplica ao só olhar posição de marca.
 */
export function validateDocs(
  repo,
  { slug = null, disk = DISK_QUERIES, readArtifact = readsOnce(disk), listing = featureEntries(repo, disk) } = {},
) {
  const artifacts = readFeatureArtifacts(repo, { slug, file: COMPLETION_FILE, readArtifact, listing });
  const findings = artifacts.flatMap(({ relativePath, text }) => check(parse(text), relativePath, { repo }));
  return { files: artifacts.map((artifact) => artifact.relativePath), findings, summary: summarize(findings) };
}
