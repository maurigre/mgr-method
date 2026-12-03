// Descoberta e leitura da proveniência dos artefatos (ADR-0016). Terceiro do trio que o
// `plan-validator` e o `spec-validator` já formavam: IO e orquestração no núcleo, nunca na borda
// (INV-5). A borda só formata e converte em exit code.
//
// Diferença deliberada em relação aos outros dois: eles leem UM arquivo por feature — o plano, a
// spec. A proveniência vale para QUALQUER artefato, porque asserção normativa não mora só na spec.
// Por isso a lista de arquivos vem do `spec-status`, que já é a fonte única dos seis artefatos
// canônicos, em vez de uma tabela nova aqui. Duplicar descoberta foi reprovação do gate isolado
// numa fatia anterior.
//
// Each canonical artifact of a feature is read by `readState` (task-progress-log: P1.18, and the review of
// P2.35), the reader with state the execution log uses too: without following a link, without blocking on a
// FIFO, with the ancestors confirmed by identity after the read. The names come from `ARTIFACTS`, not from
// the files `spec-status` found: its `existsSync` is false for a dangling link and below a folder that cannot
// be searched, and those artifacts vanished in silence. An artifact that is `absent` is not there; any state
// in which it cannot be read is listed and reported as `PROV-0` with its state, never skipped (R3-P6). The
// execution log is the exception: its state is `EXEC-0`'s, one finding per file, from its owner.
import path from "node:path";
import { SPECS_DIR } from "./artifacts.js";
import { summarize } from "./findings.js";
import { DISK_QUERIES, readState } from "./local-copy.js";
import { parse } from "./provenance.js";
import { check, unreadableArtifact } from "./prov-rules.js";
import { ARTIFACTS, PRESENT, statusAll, statusFor } from "./spec-status.js";

// `06-completion.md` em disco é o que torna a feature "fechada" para a `PROV-3` — o mesmo fato de
// existência de arquivo que o ADR-0015 fixou, lido pela mesma função. Não se infere fechamento de
// mais nada: o `spec-status` já diz que existência de artefato não é progresso, e cruzar com outro
// sinal seria julgamento disfarçado de dado.
const featureFechada = (feature) =>
  feature.artifacts.some((artefato) => artefato.id === "completion" && artefato.status === PRESENT);

export function validateProvenance(repo, { slug = null, disk = DISK_QUERIES } = {}) {
  const features = slug ? [statusFor(repo, { slug })] : statusAll(repo);
  const files = [];
  const findings = [];

  for (const feature of features) {
    if (!feature.found) continue;
    const closed = featureFechada(feature);
    for (const { id, file } of ARTIFACTS) {
      const relativePath = path.posix.join(SPECS_DIR, feature.slug, file);
      const { state, content } = readState(repo, relativePath, { disk });
      if (state === "absent" || (state !== "regular" && id === "execution")) continue;
      files.push(relativePath);
      if (state !== "regular") {
        findings.push(unreadableArtifact(relativePath, state));
        continue;
      }
      findings.push(...check(parse(content.toString("utf8")), relativePath, { repo, closed }));
    }
  }

  return { files, findings, summary: summarize(findings) };
}
