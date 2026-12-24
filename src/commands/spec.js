// Cola dos comandos `mgr spec status|validate|next|archive`. Humble Object: aqui só há parse de flag,
// formatação e exit code; o IO (stdout/stderr, cor) entra por `io` e a raiz por `root`, para o
// teste exercitar sem processo filho. A decisão vive em src/ (plan-validator, plan-next, spec-status,
// archive).
import path from "node:path";
import * as planValidator from "../sdd/plan-validator.js";
import * as specValidator from "../sdd/spec-validator.js";
import * as provValidator from "../sdd/prov-validator.js";
import * as docValidator from "../sdd/doc-validator.js";
import * as executionValidator from "../sdd/execution-validator.js";
import * as planNext from "../sdd/plan-next.js";
import * as specStatusModel from "../sdd/spec-status.js";
import { ARCHIVE_DIR, SPECS_DIR, locate, slugs } from "../sdd/artifacts.js";
import { REASONS, applyArchive, archivedWithWaivers, isWaivedEntry, planArchive } from "../sdd/archive.js";
import { gitComLog } from "./review.js";
import { REASONS as PROGRESS_REASONS, applyDone, applyProgress, planDone, planProgress, renderProgress } from "../sdd/plan-progress.js";
import { blocking, findingTexts, summarize } from "../sdd/findings.js";
import { REVIEWED_REASONS, applyReviewed, checkCommit, planReviewed } from "../sdd/internal-review.js";
import { getMessages } from "../core/messages.js";
import { renderText } from "../core/ui-text.js";

// Fatia que só existe no archive, ou o próprio nome `archive`: recusa explícita com o caminho, antes
// do núcleo (resposta 7 do CHECKPOINT 1). Sem ela, `spec validate <arquivada>` diria "nenhuma spec
// encontrada" — verdadeiro e enganoso. Resultado discriminado (DES-1): `{ refused: false }` para
// seguir, ou `{ refused: true, exitCode }` depois de escrever a recusa.
function recusaDeArquivada(repo, slug, io, M) {
  const seguir = { refused: false };
  if (!slug) return seguir;
  const onde = locate(repo, slug);
  if (onde.state === "reserved") {
    io.err(M.errorPrefix(M.specArchiveReserved));
    return { refused: true, exitCode: 1 };
  }
  if (onde.state === "archived") {
    io.err(M.errorPrefix(M.specArchived(slug, onde.paths.join(", "))));
    return { refused: true, exitCode: 1 };
  }
  return seguir;
}

// `mgr spec validate` — valida artefato do PROJETO do usuário. Não confundir com `mgr validate`,
// que valida autoria de SKILL.md: são contratos diferentes (ADR-0012). Aqui só há parse de flag,
// formatação e exit code; descoberta, leitura e política vivem em src/sdd/plan-validator.js (INV-5).
export function specValidate({ root, cwd, flags, positional, io, M }) {
  const repo = root;
  const slug = flags.all ? null : (positional[0] || planValidator.slugFromCwd(repo, cwd));
  const recusa = recusaDeArquivada(repo, slug, io, M);
  if (recusa.refused) return recusa.exitCode;
  // Five checks, one command: the plan (ADR-0012), the spec (ADR-0013), the provenance (ADR-0016), the
  // documentation declared at closing (ADR-0020) and the execution log (DT-2 of task-progress-log). The
  // plan, the spec and the log are one file per feature, the provenance covers any artifact and the
  // documentation only the closing: so the list of files is the UNION of the five, without repeats.
  const planos = planValidator.validatePlans(repo, { slug });
  const specs = specValidator.validateSpecs(repo, { slug });
  const proveniencia = provValidator.validateProvenance(repo, { slug });
  const documentacao = docValidator.validateDocs(repo, { slug });
  const execution = executionValidator.validateExecution(repo, { slug });
  const arquivos = [...new Set([...planos.files, ...specs.files, ...proveniencia.files, ...documentacao.files, ...execution.files])];
  const achados = [...planos.findings, ...specs.findings, ...proveniencia.findings, ...documentacao.findings, ...execution.findings];

  if (!arquivos.length) {
    io.err(M.errorPrefix(M.specValidateNoSpecs(slug || path.join(repo, SPECS_DIR))));
    return 1;
  }

  const resultado = {
    files: arquivos,
    tasks: planos.tasks,
    criteria: specs.criteria,
    findings: achados,
    summary: summarize(achados),
  };
  const bloqueantes = blocking(resultado.findings, { strict: flags.strict });

  if (flags.json) {
    io.out(JSON.stringify({
      schemaVersion: 1,
      scope: "structural",
      files: resultado.files,
      findings: resultado.findings,
      summary: resultado.summary,
    }, null, 2));
    return bloqueantes ? 1 : 0;
  }

  let arquivoAtual = null;
  for (const finding of resultado.findings) {
    if (finding.file !== arquivoAtual) { io.out(M.specValidateHeader(finding.file)); arquivoAtual = finding.file; }
    const textos = findingTexts(finding);
    io.out(M.specValidateItem(finding.code, finding.severity, finding.task, finding.line, renderText(M, textos.message)));
    io.out(M.specValidateFix(renderText(M, textos.remediation)));
    for (const linha of renderText(M, textos.example).split("\n")) io.out(M.specValidateExample(linha));
  }
  if (!resultado.findings.length) io.out(M.specValidateOk(resultado.tasks, resultado.criteria, resultado.files.length));
  io.out(M.specValidateSummary(resultado.summary.errors, resultado.summary.warnings));
  io.out(io.style.dim(M.specValidateScopeNote));
  if (bloqueantes) io.out(M.specValidateNextSteps);
  return bloqueantes ? 1 : 0;
}

// `mgr spec next` — a próxima AÇÃO, não o estado (ADR-0014). Sem `--all`: a pergunta "o que faço
// agora" é sobre UMA feature. Aqui só há formatação e exit code; a decisão vive em src/sdd/plan-next.js.
export function specNext({ root, cwd, flags, positional, io, M }) {
  const repo = root;

  // `--all` não é aceito e ignorado: a pergunta "o que faço agora" é sobre UMA feature, e aceitar a
  // flag em silêncio faz o comando responder sobre uma feature qualquer com cara de resposta sobre
  // todas (ADR-0016, DT-8).
  if (flags.all) {
    io.err(M.errorPrefix(M.specNextAllRefused));
    return 1;
  }

  const slug = positional[0] || planValidator.slugFromCwd(repo, cwd);
  const recusa = recusaDeArquivada(repo, slug, io, M);
  if (recusa.refused) return recusa.exitCode;

  // Sem slug e fora de `specs/<slug>/`, a descoberta escolhia a primeira feature em ordem
  // alfabética e respondia como se fosse A resposta. Dizer quantas existem e pedir o nome custa uma
  // linha; a escolha silenciosa custa uma resposta errada que ninguém tem como perceber.
  const existentes = slugs(repo);
  if (!slug && existentes.length) {
    io.err(M.errorPrefix(M.specNextNeedsSlug(existentes.length)));
    return 1;
  }

  const resultado = planNext.nextTask(repo, { slug });

  if (resultado.outcome === "no-plan") {
    io.err(M.errorPrefix(M.specNextNoPlan(slug || path.join(repo, SPECS_DIR))));
    return 1;
  }

  if (flags.json) {
    io.out(JSON.stringify({
      schemaVersion: 1,
      outcome: resultado.outcome,
      file: resultado.file,
      task: resultado.task,
      blocked: resultado.blocked || [],
      stateDeclared: resultado.stateDeclared,
      taskCount: resultado.taskCount,
    }, null, 2));
    return 0;
  }

  // O arquivo, sempre: sem slug e com vários planos a descoberta escolhe um, e o leitor precisa
  // saber de qual feature a resposta fala.
  io.out(M.specNextFile(resultado.file));

  if (resultado.outcome === "task") {
    const { task } = resultado;
    io.out(M.specNextTask(task.id));
    if (task.artifact) io.out(M.specNextArtifact(task.artifact));
    if (task.doneWhen) io.out(M.specNextDoneWhen(task.doneWhen));
    if (task.helperSkill) io.out(M.specNextSkill(task.helperSkill));
    if (task.dependsOn.length) io.out(M.specNextDependsOn(task.dependsOn.join(", ")));
  } else if (resultado.outcome === "all-done") {
    io.out(M.specNextAllDone(resultado.taskCount));
  } else if (resultado.outcome === "nothing-ready") {
    io.out(M.specNextNothingReady);
    for (const item of resultado.blocked) io.out(M.specNextBlocked(item.id, item.waitingFor.join(", ")));
    io.out(M.specNextRunValidate);
  } else if (resultado.outcome === "no-tasks") {
    io.out(M.specNextNoTasks);
  } else {
    io.out(M.specNextFormatNotDeclared);
  }

  // A base do que se afirma, em TODA resposta — a CA-6 diz "toda", e o caminho sem marcador não
  // era exceção escrita em lugar nenhum. Sem ela, devolver P0.1 para sempre seria lido como
  // "esta é a próxima", quando o correto é "esta é a primeira que pode começar" (ADR-0014).
  io.out("");
  io.out(resultado.stateDeclared
    ? M.specNextBasis(resultado.stateDeclared, resultado.taskCount)
    : M.specNextNoState(resultado.taskCount));
  // A ressalva só é verdadeira quando de fato se devolveu uma task. Dizê-la em "nada pronto"
  // seria a saída prometendo o que não fez.
  if (!resultado.stateDeclared && resultado.outcome === "task") io.out(M.specNextFirstStartable);
  return 0;
}

// `brief` vira `brief`, ausente vira `-brief`. O traço marca o que NÃO está lá sem inventar
// palavra nova, e o aviso logo abaixo diz o que a marca significa e o que ela não significa.
const marcaDeArtefato = (artefato) =>
  (artefato.status === specStatusModel.PRESENT ? "" : "-") + artefato.id;

const resumoDeStatus = (feature) =>
  `${feature.artifacts.filter((a) => a.status === specStatusModel.PRESENT).length}/${feature.artifacts.length}`
  + (feature.handoff.exists ? "  handoff" : "");

// `mgr spec status` — o que EXISTE em disco, e o aviso de que existência não é progresso
// (ADR-0015). Aqui só há formatação e exit code; o modelo e o IO vivem em src/sdd/spec-status.js.
export function specStatus({ root, cwd, flags, positional, io, M }) {
  const repo = root;

  if (flags.archived) return statusDasArquivadas(repo, flags, positional, io, M);

  if (flags.all) {
    const todas = specStatusModel.statusAll(repo);
    if (!todas.length) {
      io.err(M.errorPrefix(M.specStatusEmpty(path.join(repo, SPECS_DIR))));
      return 1;
    }
    if (flags.json) {
      io.out(JSON.stringify({ schemaVersion: 1, basis: specStatusModel.BASIS, warning: getMessages("en").specStatusWarning, features: todas }, null, 2));
      return 0;
    }
    for (const feature of todas) io.out(M.specStatusLine(feature.slug, resumoDeStatus(feature)));
    io.out("");
    io.out(M.specStatusWarning);
    return 0;
  }

  const slug = positional[0] || planValidator.slugFromCwd(repo, cwd);
  const recusa = recusaDeArquivada(repo, slug, io, M);
  if (recusa.refused) return recusa.exitCode;
  const resultado = specStatusModel.statusFor(repo, { slug });

  if (!resultado.found) {
    io.err(M.errorPrefix(M.specStatusNotFound(slug || "")));
    return 1;
  }

  if (flags.json) {
    io.out(JSON.stringify({ schemaVersion: 1, ...resultado, warning: getMessages("en").specStatusWarning }, null, 2));
    return 0;
  }

  io.out(M.specStatusRoot(resultado.specRoot));
  io.out(M.specStatusArtifacts(resultado.artifacts.map(marcaDeArtefato).join(" ")));
  io.out(resultado.nextReady.length
    ? M.specStatusNextReady(resultado.nextReady.join(", "))
    : M.specStatusNothingReady);
  io.out(resultado.handoff.exists
    ? M.specStatusHandoffOn(resultado.handoff.path)
    : M.specStatusHandoffNone);
  io.out("");
  io.out(M.specStatusWarning);
  return 0;
}

// `mgr spec status --archived` — o que está em specs/archive/, mais recentes primeiro. Vazio sai 0:
// um projeto sem nada arquivado é o estado inicial legítimo, não erro de diretório. A listagem só diz
// o que está na pasta (limite declarado: uma pasta posta à mão aparece igual).
function statusDasArquivadas(repo, flags, positional, io, M) {
  if (positional[0] || flags.all) {
    io.err(M.errorPrefix(M.specStatusArchivedExclusive));
    return 1;
  }
  // A fatia arquivada com a revisão externa dispensada ganha a marca; sem prova, nada muda (DT-11).
  const arquivadas = archivedWithWaivers(repo);
  if (flags.json) {
    io.out(JSON.stringify({ schemaVersion: 1, archived: arquivadas }, null, 2));
    return 0;
  }
  if (!arquivadas.length) {
    io.out(M.specStatusArchivedEmpty(path.join(repo, SPECS_DIR, ARCHIVE_DIR)));
    return 0;
  }
  for (const entrada of arquivadas) {
    if (!entrada.recognized) io.out(M.specStatusArchivedUnrecognized(entrada.name));
    else if (isWaivedEntry(entrada)) io.out(M.specStatusArchivedLineWaived(entrada.date, entrada.slug));
    else io.out(M.specStatusArchivedLine(entrada.date, entrada.slug));
  }
  return 0;
}

// Código de recusa (dado, `REASONS`) → linha no idioma. A tabela mora na cola, como a de
// `src/commands/sdd-check.js`: o núcleo devolve o código, e só a borda escolhe as palavras.
const LINHA_DO_MOTIVO = {
  [REASONS.reservedSlug]: (M) => M.specArchiveReserved,
  [REASONS.notFound]: (M, motivo) => M.specStatusNotFound(motivo.slug),
  [REASONS.alreadyArchived]: (M, motivo, slug) => M.specArchived(slug, motivo.paths.join(", ")),
  [REASONS.invalidDate]: (M, motivo) => M.specArchiveDateInvalid(motivo.value ?? ""),
  [REASONS.futureDate]: (M, motivo) => M.specArchiveDateFuture(motivo.value),
  [REASONS.noPlan]: (M) => M.specArchiveNoPlan,
  [REASONS.noTasks]: (M) => M.specArchiveNoTasks,
  [REASONS.tasksNotDone]: (M, motivo) => M.specArchiveTasksNotDone(motivo.ids.join(", ")),
  [REASONS.noCompletion]: (M) => M.specArchiveNoCompletion,
  [REASONS.completionFindings]: (M, motivo) => M.specArchiveCompletionFindings(motivo.codes.join(", "), motivo.slug),
  [REASONS.sddCheckFailed]: (M, motivo) => M.specArchiveSddFailed(motivo.reason),
  [REASONS.externalReviewMissing]: (M, motivo) => M.specArchiveReviewMissing(motivo.slug, motivo.consent === "given"),
  [REASONS.externalReviewInvalid]: (M, motivo) => (Object.hasOwn(motivo, "reviewer")
    ? M.specArchiveReviewReviewerNotConfigured(motivo.reviewer, motivo.reviewers)
    : M.specArchiveReviewInvalid(motivo.detail)),
  [REASONS.externalReviewStale]: (M, motivo) => M.specArchiveReviewStale(motivo.paths),
  [REASONS.externalReviewUnverifiable]: (M) => M.specArchiveReviewUnverifiable,
  [REASONS.destinationExists]: (M, motivo) => M.specArchiveDestinationExists(motivo.destination),
};

// `mgr spec archive <slug> [--date AAAA-MM-DD]` — move a fatia terminada para specs/archive/, e só se
// as condições valerem: as três de sempre e, com a revisão externa ligada, a quarta (ADR-0036, K06a; ADR-0039). Slug sempre explícito: o movimento é irreversível, e
// rodar de dentro da pasta que vai mudar de lugar deixaria o shell num diretório que não existe.
// `--all` é recusado, não ignorado: cada fatia é arquivada pelo nome, uma de cada vez.
export function specArchive({ root, flags, positional, io, M, reviewIo }) {
  const repo = root;
  if (flags.all) {
    io.err(M.errorPrefix(M.specArchiveAllRefused));
    return 1;
  }
  const slug = positional[0];
  if (!slug) {
    io.err(M.errorPrefix(M.specArchiveNeedsSlug));
    return 1;
  }
  // O git só é chamado com a revisão externa ligada (DT-13), e cada chamada tem o seu par de LOG-2.
  const git = reviewIo === undefined ? undefined : gitComLog(reviewIo.git, io, M);
  const plano = planArchive(repo, slug, Object.hasOwn(flags, "date") ? { date: flags.date, git } : { git });
  if (plano.outcome === "refused") {
    io.err(M.errorPrefix(M.specArchiveRefused(slug)));
    for (const motivo of plano.reasons) io.err(LINHA_DO_MOTIVO[motivo.code](M, motivo, slug));
    return 1;
  }
  // LOG-1: uma linha logo antes e outra logo depois de alterar o disco.
  io.out(M.specArchiveMoving(path.join(SPECS_DIR, slug), plano.destination));
  const movimento = applyArchive(repo, plano);
  if (movimento.outcome !== "moved") {
    io.err(M.errorPrefix(M.specArchiveMoveFailed(movimento.from, movimento.to, movimento.code)));
    return 1;
  }
  io.out(M.specArchiveDone(movimento.from, movimento.to));
  // Dispensa nunca é silenciosa (resposta 3c): o aviso sai em destaque, com quem, quando e o motivo.
  if (plano.waived) io.out(io.style.bold(io.style.yellow(M.specArchiveWaived(plano.waived.by, plano.waived.at, plano.waived.reason))));
  if (plano.sddWarnings > 0) io.out(M.specArchiveSddWarnings(plano.sddWarnings));
  return 0;
}

// Refusal code of `spec done`/`spec progress` (data, `PROGRESS_REASONS`) → line in the language. The
// refusals of `spec progress` are a subset of these, so both commands share the table.
const PROGRESS_REASON_LINE = {
  [PROGRESS_REASONS.noPlan]: (M, reason) => M.specDoneNoPlan(reason.slug),
  [PROGRESS_REASONS.unknownTask]: (M, reason) => M.specDoneUnknownTask(reason.task),
  [PROGRESS_REASONS.dependencyOpen]: (M, reason) => M.specDoneDependencyOpen(reason.ids.join(", ")),
  [PROGRESS_REASONS.executionFindings]: (M, reason, slug) => M.specDoneExecutionFindings(reason.codes.join(", "), slug),
  [PROGRESS_REASONS.executionUnreadable]: (M, reason) => M.specDoneExecutionUnreadable(reason.file, reason.state),
  [PROGRESS_REASONS.notARegularFile]: (M, reason) => M.specDoneNotRegularFile(reason.file),
  [PROGRESS_REASONS.noPermission]: (M, reason) => M.specDoneNoPermission(reason.file),
  [PROGRESS_REASONS.planChanged]: (M, reason) => M.specDonePlanChanged(reason.file),
  [PROGRESS_REASONS.writeFailed]: (M, reason) => M.specDoneWriteFailed(reason.file, reason.error),
  [PROGRESS_REASONS.blockUnclosed]: (M, reason) => M.managedBlockNoClosingLine(reason.file),
  [PROGRESS_REASONS.planNotUtf8]: (M, reason) => M.specDonePlanNotUtf8(reason.file),
  [PROGRESS_REASONS.taskDuplicated]: (M, reason) => M.specDoneTaskDuplicated(reason.file, reason.ids.join(", ")),
  [PROGRESS_REASONS.blockMalformed]: (M, reason) => M.specDoneBlockMalformed(reason.file),
};

function printRefusal(io, M, header, reasons, slug) {
  io.err(M.errorPrefix(header));
  for (const reason of reasons) io.err(PROGRESS_REASON_LINE[reason.code](M, reason, slug));
}

// With `--json` the standard output is the JSON alone, so the two LOG-1 lines go to the error output.
const logLine = (io, flags) => (flags.json ? io.err : io.out);

// `mgr spec done <slug> <taskId>` — marks the task `done` and regenerates the progress block, in one write
// (RN-19; DT-1, DT-3 of task-progress-log). Flag, text and exit only: the decision and the disk live in
// `src/sdd/plan-progress.js`, which also refuses `archive`, an archived feature and an unlistable `specs/`
// (DT-7 IN-1). The slug is always explicit, as in `spec archive`: the command changes the plan.
export function specDone({ root, flags, positional, io, M }) {
  const [slug, taskId] = positional;
  if (!slug || !taskId) {
    io.err(M.errorPrefix(M.specDoneNeedsArgs));
    return 1;
  }
  const answer = (outcome, reasons) => io.out(JSON.stringify({ schemaVersion: 1, outcome, task: taskId, reasons }, null, 2));
  const refuse = (reasons) => {
    if (flags.json) answer("refused", reasons);
    else printRefusal(io, M, M.specDoneRefused(slug, taskId), reasons, slug);
    return 1;
  };
  const plan = planDone(root, slug, taskId);
  if (plan.outcome === "refused") return refuse(plan.reasons);
  if (plan.outcome === "unchanged") {
    if (flags.json) answer("unchanged", []);
    else io.out(M.specDoneUnchanged(taskId));
    return 0;
  }
  // LOG-1: one line right before and another right after writing the plan.
  logLine(io, flags)(M.specDoneMarking(taskId, plan.file));
  const written = applyDone(root, plan);
  if (written.outcome === "refused") return refuse(written.reasons);
  logLine(io, flags)(M.specDoneMarked(taskId, plan.file));
  if (flags.json) answer("marked", []);
  return 0;
}

// The message key of a refusal code of the review proof: `specReviewed` + `no-plan` → `specReviewedNoPlan`. The
// keys of both commands are derived the same way, and `messages-review-proof-keys.test.js` fails a code without one.
const REVIEWED_KEY_PREFIX = "specReviewed";
const reasonKey = (prefix, code) => `${prefix}${code.split("-").map((word) => word[0].toUpperCase() + word.slice(1)).join("")}`;

// A path in the human output (DT-7): one with a control character is shown by `JSON.stringify`, as in
// `review-run.js`. The codes whose paths the core already shows (`quoteGitPath`, `JSON.stringify`) pass as they are.
const isControl = (character) => character.charCodeAt(0) < 0x20 || character.charCodeAt(0) === 0x7f;
const shownPath = (relativePath) => ([...relativePath].some(isControl) ? JSON.stringify(relativePath) : relativePath);
const ALREADY_SHOWN = new Set([REVIEWED_REASONS.pathNotUtf8, REVIEWED_REASONS.pathUnsafe]);
const shownReason = (reason) => {
  if (!Array.isArray(reason.paths) || ALREADY_SHOWN.has(reason.code)) return reason;
  const paths = reason.paths.map((item) => (typeof item === "string" ? shownPath(item) : { ...item, path: shownPath(item.path) }));
  return { ...reason, paths };
};

// `mgr spec reviewed <slug> <taskId> [--degraded <reason>]` — records the independent review of the changed
// files outside specs/, by sha256 and oid, in specs/<slug>/internal-review.json (DT-1 of review-proof-by-hash).
// Flag, text and exit only: the order, the disk and git live in `src/sdd/internal-review.js`.
export function specReviewed({ root, flags, positional, io, M, reviewIo }) {
  const [slug, taskId] = positional;
  if (!slug || !taskId) {
    io.err(M.errorPrefix(M.specReviewedNeedsArgs));
    return 1;
  }
  const answer = (result) => io.out(JSON.stringify({
    schemaVersion: 1, outcome: result.outcome, task: taskId,
    ...(result.reviewer ? { reviewer: result.reviewer, files: result.files } : {}), reasons: result.reasons,
  }, null, 2));
  const refuse = (result) => {
    if (flags.json) answer(result);
    else {
      io.err(M.errorPrefix(M.specReviewedRefused(slug, taskId)));
      for (const reason of result.reasons) io.err(M[reasonKey(REVIEWED_KEY_PREFIX, reason.code)](shownReason(reason)));
    }
    return 1;
  };
  const git = gitComLog(reviewIo.git, io, M, logLine(io, flags));
  const plan = planReviewed(root, slug, taskId, { degraded: flags.degraded, git });
  if (plan.outcome === "refused") return refuse(plan);
  if (plan.outcome === "unchanged") {
    if (flags.json) answer(plan);
    else io.out(M.specReviewedUnchanged(taskId));
    return 0;
  }
  // LOG-1: one line right before and another right after writing the proof.
  logLine(io, flags)(M.specReviewedRecording(taskId, plan.file));
  const written = applyReviewed(root, plan);
  if (written.outcome === "refused") return refuse(written);
  logLine(io, flags)(M.specReviewedRecorded(taskId, plan.file));
  if (flags.json) answer(written);
  return 0;
}

// `mgr spec progress <slug> [--write]` — the progress list derived from the status; with `--write`, the
// block of the plan regenerated, and nothing else in the file (RN-19; DT-1 of task-progress-log).
export function specProgress({ root, flags, positional, io, M }) {
  const [slug] = positional;
  if (!slug) {
    io.err(M.errorPrefix(M.specProgressNeedsSlug));
    return 1;
  }
  const answer = (items, written) => io.out(JSON.stringify({ schemaVersion: 1, tasks: items, written }, null, 2));
  const refuse = (reasons) => {
    printRefusal(io, M, M.specProgressRefused(slug), reasons, slug);
    return 1;
  };
  const plan = planProgress(root, slug, { write: Boolean(flags.write) });
  if (plan.outcome === "refused") return refuse(plan.reasons);
  if (!flags.json) for (const line of renderProgress(plan.items).slice(1, -1)) io.out(line);
  if (!flags.write || plan.current) {
    if (flags.write) logLine(io, flags)(M.specProgressCurrent(plan.file));
    if (flags.json) answer(plan.items, false);
    return 0;
  }
  logLine(io, flags)(M.specProgressWriting(plan.file));
  const written = applyProgress(root, plan);
  if (written.outcome === "refused") return refuse(written.reasons);
  logLine(io, flags)(M.specProgressWritten(plan.file));
  if (flags.json) answer(plan.items, true);
  return 0;
}

const COMMIT_CHECK_KEY_PREFIX = "specCommitCheck";

// `mgr spec commit-check <slug>` — checks that every staged file outside specs/ is covered, by oid, by the most
// recent entry that lists it in specs/<slug>/internal-review.json (DT-6 of review-proof-by-hash). It never writes.
// Flag, text and exit only: the order, the disk and git live in `src/sdd/internal-review.js`.
export function specCommitCheck({ root, flags, positional, io, M, reviewIo }) {
  const [slug] = positional;
  if (!slug) {
    io.err(M.errorPrefix(M.specCommitCheckNeedsArgs));
    return 1;
  }
  const git = gitComLog(reviewIo.git, io, M, logLine(io, flags));
  const result = checkCommit(root, slug, { git });
  if (flags.json) {
    io.out(JSON.stringify({ schemaVersion: 1, outcome: result.outcome, checked: result.checked, reasons: result.reasons }, null, 2));
    return result.outcome === "covered" ? 0 : 1;
  }
  if (result.outcome === "covered") {
    io.out(M.specCommitCheckCovered(result.checked.length));
    return 0;
  }
  io.err(M.errorPrefix(M.specCommitCheckRefused(slug)));
  for (const reason of result.reasons) io.err(M[reasonKey(COMMIT_CHECK_KEY_PREFIX, reason.code)](shownReason(reason)));
  return 1;
}
