// Glue of the commands `mgr spec status|validate|next|archive|done|progress|cost|review-pack`. Humble Object: only
// flag parsing, text and exit code live here; the IO (stdout/stderr, color) comes in through `io` and the root through
// `root`, so a test runs it without a child process. The decision lives in src/ (spec-validation, plan-validator,
// plan-next, spec-status, archive, plan-progress, cost-record, review-pack).
import os from "node:os";
import path from "node:path";
import * as planValidator from "../sdd/plan-validator.js";
import { validateStructure } from "../sdd/spec-validation.js";
import { DISK_QUERIES } from "../sdd/local-copy.js";
import * as planNext from "../sdd/plan-next.js";
import * as specStatusModel from "../sdd/spec-status.js";
import { ARCHIVE_DIR, SPECS_DIR, featureEntries, locate, locateListed, slugs } from "../sdd/artifacts.js";
import { REASONS, applyArchive, archivedWithWaivers, isWaivedEntry, localDate, planArchive } from "../sdd/archive.js";
import { parse as parsePlan } from "../sdd/plan-parser.js";
import { checkHandoffState, handoffStateBlock, writeHandoffState } from "../sdd/handoff-state.js";
import { gitComLog } from "./review.js";
import { REASONS as PROGRESS_REASONS, applyDone, applyProgress, handoffDecision, planDone, planProgress, renderProgress } from "../sdd/plan-progress.js";
import { sessionContext } from "../session/measuring-engines.js";
import { HANDOFF_DUE_FILE, clearHandoffDue, handoffGuardAction, writeHandoffDue } from "../session/handoff-due.js";
import { coreDir } from "../install/installer.js";
import { readConfig, readContextCeiling } from "../plugins/registry.js";
import { blocking, findingTexts, summarize } from "../sdd/findings.js";
import { REVIEWED_REASONS, applyReviewed, checkCommit, planReviewed } from "../sdd/internal-review.js";
import { getMessages } from "../core/messages.js";
import { renderText } from "../core/ui-text.js";
import { COST_ROLE_INTENT, applyCost, planCost } from "../session/cost-record.js";
import { planReviewPack, writeReviewPack, writeSnapshot } from "../sdd/review-pack.js";
import { DETERMINED_VALUES } from "../sdd/determined-values.js";
import { NOT_RETURNED } from "../sdd/execution-parser.js";

// Fatia que só existe no archive, ou o próprio nome `archive`: recusa explícita com o caminho, antes
// do núcleo (resposta 7 do CHECKPOINT 1). Sem ela, `spec validate <arquivada>` diria "nenhuma spec
// encontrada" — verdadeiro e enganoso. Resultado discriminado (DES-1): `{ refused: false }` para
// seguir, ou `{ refused: true, exitCode }` depois de escrever a recusa.
function recusaDeArquivada(repo, slug, io, M, locateSlug = locate) {
  const seguir = { refused: false };
  if (!slug) return seguir;
  const onde = locateSlug(repo, slug);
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

// `mgr spec validate` validates the user's PROJECT artifact. Do not confuse it with `mgr validate`,
// which validates SKILL.md authoring: they are different contracts (ADR-0012). Here the command only
// parses flags, formats output and returns the exit code. It asks `featureEntries` in
// src/sdd/artifacts.js for the single listing of `specs/`; reading and policy live in
// src/sdd/spec-validation.js and in the five validators (INV-5).
export function specValidate({ root, cwd, flags, positional, io, M, disk = DISK_QUERIES }) {
  const repo = root;
  const slug = flags.all ? null : (positional[0] || planValidator.slugFromCwd(repo, cwd));
  // One listing of `specs/`, through the received `disk`, for the refusal and for the five validators.
  const listing = featureEntries(repo, disk);
  const recusa = recusaDeArquivada(repo, slug, io, M, (root, name) => locateListed(root, name, listing, disk));
  if (recusa.refused) return recusa.exitCode;
  const { files: arquivos, tasks, criteria, findings: achados } = validateStructure(repo, { slug, disk, listing });

  if (!arquivos.length) {
    io.err(M.errorPrefix(M.specValidateNoSpecs(slug || path.join(repo, SPECS_DIR))));
    return 1;
  }

  const resultado = {
    files: arquivos,
    tasks,
    criteria,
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
  [PROGRESS_REASONS.blockFenced]: (M, reason) => M.specDoneBlockFenced(reason.file),
};

function printRefusal(io, M, header, reasons, slug, findings = []) {
  io.err(M.errorPrefix(header));
  for (const reason of reasons) {
    io.err(PROGRESS_REASON_LINE[reason.code](M, reason, slug));
    if (reason.code !== PROGRESS_REASONS.executionFindings) continue;
    for (const finding of findings) io.err(M.specDoneExecutionFinding(finding.code, renderText(M, findingTexts(finding).message)));
  }
}

// With `--json` the standard output is the JSON alone, so the LOG-1 and LOG-2 lines, the context line, the hand-off
// line and the snapshot line go to the error output.
const logLine = (io, flags) => (flags.json ? io.err : io.out);

// Context state → its declared line (DT-3, DT-4). Every sentence is a whole key of `messages.js`.
const CONTEXT_LINE = Object.freeze({
  measured: (M, context) => M.specDoneContextMeasured(context.tokens, context.ceiling, context.ceilingOrigin),
  ambiguous: (M, context) => M.specDoneContextAmbiguous(context.files),
  unavailable: (M, context) => M.specDoneContextUnavailable(context.reason),
  failed: (M, context) => M.specDoneContextReadFailed(context.code),
});

// The hand-off sentence: the two reasons together have one of their own, and the end of a block alone has two, chosen
// by `endSession` (DT-23).
function handoffLine(M, handoff) {
  const blockEnd = handoff.reasons.includes("block-end");
  const ceiling = handoff.reasons.includes("ceiling");
  if (blockEnd && ceiling) return M.specDoneHandoffBoth(handoff.block);
  if (!blockEnd) return M.specDoneHandoffCeiling;
  return handoff.endSession ? M.specDoneHandoffBlockEnd(handoff.block) : M.specDoneHandoffBlockEndContinue(handoff.block);
}

// The context, then the hand-off when it is due; the snapshot line comes after them (contract 1, at most three
// lines besides the LOG-1 and LOG-2 ones, H-27). A context that was not measured says in its own sentence that
// the trigger goes back to the end of the block and to `L3.8` (CA-3, H-24).
function doneLines(M, context, handoff) {
  return [CONTEXT_LINE[context.state](M, context), ...(handoff.due ? [handoffLine(M, handoff)] : [])];
}

// The record that makes the next commission of the session be denied (DT-22): written when the measured context
// reached the ceiling, removed when a measured context of the same session fits again, untouched when the context
// was not measured. A failure is a declared line and never changes the exit code.
function updateHandoffGuard(M, { root, slug, taskId, context, handoff, print }) {
  const action = handoffGuardAction({ context, handoff, slug, task: taskId });
  if (action.action === "none") return;
  if (action.action === "write") {
    print(M.specDoneHandoffGuardWriting(HANDOFF_DUE_FILE));
    const written = writeHandoffDue(root, action.record);
    print(written.outcome === "written"
      ? M.specDoneHandoffGuardWritten(HANDOFF_DUE_FILE)
      : M.specDoneHandoffGuardFailed(HANDOFF_DUE_FILE, written.code));
    return;
  }
  const cleared = clearHandoffDue(root, action.session, () => print(M.specDoneHandoffGuardClearing(HANDOFF_DUE_FILE)));
  if (cleared.outcome === "cleared") print(M.specDoneHandoffGuardCleared(HANDOFF_DUE_FILE));
  if (cleared.outcome === "failed") print(M.specDoneHandoffGuardFailed(HANDOFF_DUE_FILE, cleared.code));
}

// The snapshot of the task (DT-6, `writeSnapshot` in `src/sdd/review-pack.js`), in the shape of contract 1: a count
// of the paths, not their list. LOG-1 line right before the snapshot; its git calls log their LOG-2 lines through
// `logLine`, so `--json` keeps stdout clean.
function takeSnapshot(M, { root, slug, taskId, reviewIo, io, flags }) {
  logLine(io, flags)(M.specDoneSnapshotWriting(taskId));
  const git = gitComLog(reviewIo.git, { out: logLine(io, flags) }, M);
  const result = writeSnapshot({ root, slug, task: taskId, git });
  return result.state === "written" ? { state: "written", files: result.files.length } : result;
}

function snapshotLine(M, snapshot) {
  if (snapshot.state === "written") return M.specDoneSnapshotWritten(snapshot.files);
  if (snapshot.state === "skipped") return M.specDoneSnapshotSkipped;
  return M.specDoneSnapshotFailed(snapshot.code);
}

// `mgr spec done <slug> <taskId>` — marks the task `done` and regenerates the progress block, in one write
// (RN-19; DT-1, DT-3 of task-progress-log). Flag, text and exit only: the decision and the disk live in
// `src/sdd/plan-progress.js`, which also refuses `archive`, an archived feature and an unlistable `specs/`
// (DT-7 IN-1), and the context, the hand-off and the snapshot in `src/session/measuring-engines.js`,
// `handoffDecision` and `src/sdd/review-pack.js` (DT-4 of process-token-economy). The slug is always explicit, as in
// `spec archive`: the command changes the plan. `reviewIo` (optional, as in `spec archive`) is the git port; without it
// there is no snapshot and no snapshot line. A snapshot failure, a disk error of the git port included, is a
// declared line and never changes the exit code (H-27).
export function specDone({ root, flags, positional, io, M, home = os.homedir(), env = process.env, reviewIo, now = new Date() }) {
  const [slug, taskId] = positional;
  if (!slug || !taskId) {
    io.err(M.errorPrefix(M.specDoneNeedsArgs));
    return 1;
  }
  const answer = (outcome, reasons, details = {}) =>
    io.out(JSON.stringify({ schemaVersion: 1, outcome, task: taskId, reasons, ...details }, null, 2));
  const refuse = (reasons, findings) => {
    if (flags.json) answer("refused", reasons);
    else printRefusal(io, M, M.specDoneRefused(slug, taskId), reasons, slug, findings);
    return 1;
  };
  // The config is read before any write: an invalid `context.ceilingTokens` is a UsageError that exits 1 through the
  // top-level handler, and the plan stays as it was.
  const fixedCeiling = readContextCeiling(readConfig(coreDir("project", root)));
  const ceilingOption = fixedCeiling.state === "set" ? { configCeiling: fixedCeiling.tokens } : {};
  const plan = planDone(root, slug, taskId);
  if (plan.outcome === "refused") return refuse(plan.reasons, plan.findings);
  if (plan.outcome === "unchanged") {
    if (flags.json) answer("unchanged", []);
    else io.out(M.specDoneUnchanged(taskId));
    return 0;
  }
  const stateFile = specStatusModel.handoffPath(slug);
  const refuseHandoff = (reasons, sentence) => {
    if (flags.json) answer("refused", reasons);
    else io.err(M.errorPrefix(sentence(reasons[0].code, stateFile)));
    return 1;
  };
  const precheck = checkHandoffState(root, stateFile);
  if (precheck.refused) return refuseHandoff(precheck.refused, M.specDoneHandoffPrecheckRefused);
  // LOG-1: one line right before and another right after writing the plan.
  logLine(io, flags)(M.specDoneMarking(taskId, plan.file));
  const written = applyDone(root, plan);
  if (written.outcome === "refused") return refuse(written.reasons);
  logLine(io, flags)(M.specDoneMarked(taskId, plan.file));
  const context = sessionContext({ repo: root, home, env, ...ceilingOption });
  const handoff = handoffDecision({ planText: plan.text, taskId, context });
  for (const line of doneLines(M, context, handoff)) logLine(io, flags)(line);
  updateHandoffGuard(M, { root, slug, taskId, context, handoff, print: logLine(io, flags) });
  const state = planNext.choose(parsePlan(plan.text));
  const block = handoffStateBlock({ done: state.doneCount, total: state.taskCount, next: state.task?.id ?? null, date: localDate(now) });
  logLine(io, flags)(M.specDoneHandoffStateWriting(stateFile));
  const stateWritten = writeHandoffState(root, stateFile, block);
  const stateRefused = stateWritten.outcome === "refused";
  if (!stateRefused) logLine(io, flags)(M.specDoneHandoffStateWritten(stateFile));
  // The plan is already done, so the snapshot of the task is taken even when the hand-off was refused:
  // without it the review pack of the next task would refuse too.
  const snapshot = reviewIo === undefined ? undefined : takeSnapshot(M, { root, slug, taskId, reviewIo, io, flags });
  if (snapshot) logLine(io, flags)(snapshotLine(M, snapshot));
  if (stateRefused) return refuseHandoff(stateWritten.reasons, M.specDoneHandoffStateFailed);
  if (flags.json) answer("marked", [], { context, handoff, snapshot });
  return 0;
}

// `mgr spec review-pack <slug> <taskId> [--json]` — the review pack of a task (DT-7). Flag, text and exit only: the
// plan, the changes, the sources, the pack and the write are decided in `src/sdd/review-pack.js` (`planReviewPack`,
// `writeReviewPack`). The git port logs its LOG-2 lines through `gitComLog`. A refusal exits 1 and writes nothing.

const PACK_REFUSAL_LINE = {
  "no-plan": (M, reason) => M.reviewPackRefusedNoPlan(reason.slug),
  "not-a-regular-file": (M, reason) => M.reviewPackRefusedNotRegularFile(reason.file),
  "no-permission": (M, reason) => M.reviewPackRefusedNoPermission(reason.file),
  "unknown-task": (M, reason) => M.reviewPackRefusedUnknownTask(reason.task),
  "not-a-git-repo": (M) => M.reviewPackRefusedNotGitRepo,
  "not-repo-root": (M) => M.reviewPackRefusedNotRepoRoot,
  "path-unsafe": (M) => M.reviewPackRefusedPathUnsafe,
  "write-failed": (M) => M.reviewPackRefusedWriteFailed,
  "git-failed": (M) => M.reviewPackRefusedGitFailed,
  "path-not-regular": (M) => M.reviewPackRefusedPathNotRegular,
  "path-not-utf8": (M) => M.reviewPackRefusedPathNotUtf8,
  "snapshot-invalid": (M) => M.reviewPackRefusedSnapshotInvalid,
};

const PACK_CAUSE_LINE = {
  "no-head": (M) => M.reviewPackCauseNoHead,
  "git-status": (M) => M.reviewPackCauseGitStatus,
  "git-diff": (M) => M.reviewPackCauseGitDiff,
  "git-tree": (M) => M.reviewPackCauseGitTree,
  "blob-unreadable": (M) => M.reviewPackCauseBlobUnreadable,
  "no-checkout-root": (M) => M.reviewPackCauseNoCheckoutRoot,
};

const toJsonReason = ({ code, cause, file }) => ({ code, ...(cause === undefined ? {} : { cause }), ...(file === undefined ? {} : { file }) });

function printPackReason(io, M, reason) {
  io.err(M.errorPrefix(PACK_REFUSAL_LINE[reason.code](M, reason)));
  if (reason.code === "git-failed") io.err(PACK_CAUSE_LINE[reason.cause](M));
}

function refuseReviewPack(io, flags, M, taskId, reasons) {
  if (flags.json) io.out(JSON.stringify({ schemaVersion: 1, outcome: "refused", task: taskId, reasons: reasons.map(toJsonReason) }, null, 2));
  else for (const reason of reasons) printPackReason(io, M, reason);
  return 1;
}

export function specReviewPack({ root, flags, positional, io, M, reviewIo }) {
  const [slug, taskId] = positional;
  if (!slug || !taskId) {
    io.err(M.errorPrefix(M.specReviewPackNeedsArgs));
    return 1;
  }
  const refuse = (reasons) => refuseReviewPack(io, flags, M, taskId, reasons);
  const git = gitComLog(reviewIo.git, { out: logLine(io, flags) }, M);
  const planned = planReviewPack(root, { slug, task: taskId, git }, M);
  if (planned.outcome === "refused") return refuse(planned.reasons);
  logLine(io, flags)(M.reviewPackWriting(taskId, planned.file));
  const written = writeReviewPack(root, planned);
  if (written.state === "failed") return refuse([written]);
  logLine(io, flags)(M.reviewPackWritten(taskId, planned.file));
  if (flags.json) io.out(JSON.stringify(planned.answer, null, 2));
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

// ---- `mgr spec cost` (DT-11, DT-12): the cost of one commission, from its subagent transcript.

const POSITIVE_INTEGER = /^[1-9]\d*$/;
const COUNT = /^(0|[1-9]\d*)$/;

// The refusal code → its line. Data comes from the reason; the sentence is the language's (QUAL-8).
const COST_REFUSAL_LINE = Object.freeze({
  "no-plan": (M, reason, context) => M.specCostRefusedNoPlan(context.slug),
  "not-a-regular-file": (M, reason) => M.specCostRefusedNotRegularFile(reason.file),
  "unknown-task": (M, reason, context) => M.specCostRefusedUnknownTask(context.task),
  "commission-not-found": (M, reason, context) => M.specCostRefusedCommissionNotFound(context.marker),
  "commission-ambiguous": (M, reason, context) => M.specCostRefusedCommissionAmbiguous(context.marker, reason.files),
  "determined-missing": (M, reason, context) => M.specCostRefusedDeterminedMissing(context.task),
  "determined-mismatch": (M, reason, context) => M.specCostRefusedDeterminedMismatch(context.task, reason.plan, reason.flag),
  "no-execution-log": (M, reason, context) => M.specCostRefusedNoExecutionLog(context.slug),
  "execution-format-1": (M) => M.specCostRefusedExecutionFormat1,
  "cost-row-not-visible": (M) => M.specCostRefusedCostRowNotVisible,
  "log-changed": (M) => M.specCostRefusedLogChanged,
  "no-permission": (M, reason) => M.specCostRefusedNoPermission(reason.file),
  "write-failed": (M, reason) => M.specCostRefusedWriteFailed(reason.file, reason.error),
});

// The reason of an `unavailable` measurement → the declaration of the degradation (D-7). A measured one has none.
const COST_DECLARATION_LINE = Object.freeze({
  "engine-without-usage": (M, engineNames) => (engineNames.length === 0 ? M.specCostNoEngine : M.specCostEngineWithoutUsage(engineNames.join(", "))),
  "no-usage-record": (M) => M.specCostNoUsageRecord,
  "transcript-unreadable": (M) => M.specCostTranscriptUnreadable,
});

const isCount = (value, pattern) => typeof value === "string" && pattern.test(value) && Number.isSafeInteger(Number(value));

// Allow list of the arguments (SEC-1, NB-10 of the plan H-14): the first one that fails names its flag.
function costArguments(slug, taskId, flags) {
  if (!slug || !taskId) return { valid: false, needsArgs: true };
  const round = flags.round ?? "1";
  const checks = [
    ["--role", flags.role, Object.keys(COST_ROLE_INTENT), Object.hasOwn(COST_ROLE_INTENT, flags.role)],
    ["--round", flags.round, "positive-integer", isCount(round, POSITIVE_INTEGER)],
    ["--determined", flags.determined, DETERMINED_VALUES, flags.determined === undefined || DETERMINED_VALUES.includes(flags.determined)],
    ["--lines", flags.lines, "count", flags.lines === undefined || isCount(flags.lines, COUNT)],
  ];
  const failed = checks.find(([, , , valid]) => !valid);
  if (failed) return { valid: false, needsArgs: false, flag: failed[0], value: failed[1], expected: failed[2] };
  return { valid: true, role: flags.role, round: Number(round), determined: flags.determined ?? "", lines: flags.lines ?? NOT_RETURNED };
}

// `mgr spec cost <slug> <taskId> --role task|review|task-review [--round n] [--determined v] [--lines n] [--write] [--json]`
// (contract 3 of process-token-economy): measures the subagent transcript named by the commission marker and
// builds the 10-column row of the execution log; with `--write`, appends it. Flag, text and exit only; the
// decision, the measurement and the write live in `planCost` and `applyCost` of `src/session/cost-record.js`.
// `home`, `env` and `injected` (the disk calls of the checked write, only in the tests) default to the process.
// LOG-1: one line right before and another right after writing the log, in both modes.
export function specCost({ root, flags, positional, io, M, home = os.homedir(), env = process.env, injected = {} }) {
  const [slug, taskId] = positional;
  const args = costArguments(slug, taskId, flags);
  if (!args.valid) {
    io.err(M.errorPrefix(args.needsArgs ? M.specCostNeedsArgs : M.specCostFlagInvalid(args.flag, args.value, args.expected)));
    return 1;
  }
  const { role, round, determined, lines } = args;
  const plan = planCost(root, { slug, taskId, role, round, determined, lines }, { home, env });
  const { marker } = plan;
  const answer = (outcome, details, reasons) => io.out(JSON.stringify({ schemaVersion: 1, outcome, task: taskId, role, round, marker, ...details, reasons }, null, 2));
  const refuse = (reasons, details = {}) => {
    if (flags.json) answer("refused", details, reasons);
    else for (const reason of reasons) io.err(M.errorPrefix(COST_REFUSAL_LINE[reason.code](M, reason, { slug, task: taskId, marker })));
    return 1;
  };
  if (plan.outcome === "refused") return refuse(plan.reasons);
  const details = { measurement: plan.measurement, row: plan.row, modelSource: plan.modelSource, fullReads: plan.fullReads };
  const declare = () => {
    if (plan.measurement.state === "unavailable") logLine(io, flags)(COST_DECLARATION_LINE[plan.measurement.reason](M, plan.engineNames));
  };
  // Which roles the pack mode binds is decided in `planCost` (`forbiddenReads`); the JSON carries `fullReads` for every role.
  const warnFullReads = () => {
    if (plan.forbiddenReads.length > 0) logLine(io, flags)(M.specCostFullReads(plan.forbiddenReads));
  };
  if (!flags.write) {
    if (flags.json) answer("measured", details, []);
    else io.out(M.specCostMeasured(taskId, plan.row));
    warnFullReads();
    declare();
    return 0;
  }
  logLine(io, flags)(M.specCostWriting(taskId, plan.file));
  const written = applyCost(root, plan, M.specCostTableHeader, injected);
  if (written.outcome === "refused") return refuse(written.reasons, details);
  logLine(io, flags)(M.specCostWritten(taskId, written.file));
  warnFullReads();
  if (flags.json) answer("written", details, []);
  declare();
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
