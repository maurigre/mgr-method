#!/usr/bin/env node
// CLI do MGR — Método Governado por Rastreabilidade.
import { existsSync } from "node:fs";
import path from "node:path";
import * as p from "@clack/prompts";
import pc from "picocolors";
import * as bundle from "../src/core/bundle.js";
import * as installer from "../src/install/installer.js";
import * as catalogo from "../src/core/catalog.js";
import { agents } from "../src/commands/agents.js";
import { specArchive, specCommitCheck, specCost, specDone, specNext, specProgress, specReviewPack, specReviewed, specStatus, specValidate } from "../src/commands/spec.js";
import { review } from "../src/commands/review.js";
import { isEnabled } from "../src/sdd/review-run.js";
import { createReviewIo } from "./review-io.js";
import { detectHook, precompactHook, suggestionsFor } from "../src/commands/hooks.js";
import { escreverSync, lerPayload, modificados } from "./hook-io.js";
import { projectRoot } from "../src/sdd/project-root.js";
import { LOCAL_CONFIG_NAME, ORIGINS, configPath, inspectExternalReview, misplacedTeamKeys, readAgents, readOrigin, readPersonal, readRuntimeVersioning } from "../src/plugins/registry.js";
import { indexedFiles } from "./git-index.js";
import * as engineRegistry from "../src/engines/index.js";
import * as tokens from "../src/core/tokens.js";
import * as audit from "../src/plugins/audit.js";
import { doctor } from "../src/commands/doctor.js";
import { sddCheck } from "../src/commands/sdd-check.js";
import { initials } from "../src/commands/initials.js";
import { origin } from "../src/commands/origin.js";
import {
  refuseInvalidRuntimeVersioning, planRuntimeLine, reportGitIndex, reportRuntimeChoice, reportRuntimeIgnoreAfter, reportRuntimeIgnoreBefore,
  posixRelative, runtimeVersioning,
} from "../src/commands/runtime-versioning.js";
import { buildRuntime, gateSummary, inheritingModel, runtimeIgnoreEffect, runtimeIgnoreState } from "../src/install/builder.js";
import { validateAll } from "../src/plugins/validator.js";
import { printBanner } from "../src/core/banner.js";
import { BLOCK_LINES, planGitignore, removeGitignoreBlock, writeGitignoreBlock } from "../src/install/gitignore.js";
import { GITIGNORE_DECLINE, GITIGNORE_WRITE, askRuntimeVersioning, confirmInTerminal, consentEach, consentToGitignore, consentToBlock, BLOCK_WRITE, BLOCK_DECLINE, updateOutcome, consentToRemove, detectUserLanguage, removalMode, replacementMode, removalOutcome, CANCELLED, OUTCOME_KEPT_BY_CHOICE, OUTCOME_KEPT_NO_CONSENT, OUTCOME_REMOVED, REMOVE, promptsNoIdioma } from "../src/install/prompts.js";
import { getMessages } from "../src/core/messages.js";
import { renderError } from "../src/core/errors.js";
import { renderText } from "../src/core/ui-text.js";
import { askInstall } from "../src/install/install-interactive.js";
import { MANIFEST_NAME, QUESTION_FIELDS, problemText, readUserLanguage } from "../src/install/manifest.js";
import { instructionsToRemove, planInstructions, removeInstructionBlock, writeInstructionBlock } from "../src/install/instructions.js";
import {
  add as addPlugin, remove as removePlugin, restore as restorePlugins,
  installedPluginNames, CANCELLED_EXIT_CODE,
} from "../src/install/plugin-installer.js";
import {
  addRegistry, fetchIndex, listRegistries, readDetectionMode,
  readLawsPreamble, removeRegistry, readConfig, readSessionPolicy,
} from "../src/plugins/registry.js";
import { diff as lockfileDiff, readLockfile, replacedByEngine, LOCKFILE_NAME } from "../src/install/lockfile.js";
import { detect } from "../src/plugins/detector.js";
import { applyIdleCompactionPolicy, hookFilePath, planOwnedHooks, removeHook, rewriteOwnedHooks, runtimeCommand, syncOwnedHooks, uninstallIdleCompaction, writeHook, writtenEvents } from "../src/install/hooks.js";
import { PACKAGE_COMMANDS, resolveEntry, checkBareModelFlag, checkEffortFlags, checkFlags, effortFlagLevels, mergeEfforts, parseArgs, resolveEffortFlags, resolveModelFlags } from "../src/core/cli-args.js";

const SCOPES = ["project", "global"];
// Comandos de skill plugável: o posicional é o nome da skill/registry, nunca o repositório.
const PLUGIN_COMMANDS = ["add", "remove", "registry"];
// Comandos cujo primeiro posicional é SUBCOMANDO, não repositório. Sem isto, `mgr spec validate`
// resolveria o repo como `<cwd>/validate`, o manifesto não seria encontrado e o `userLanguage` do
// projeto seria descartado — quebrando, só para o comando novo, a precedência
// flag > manifesto > locale que os demais respeitam.
const SUBCOMMAND_COMMANDS = ["spec", "agents", "tokens", "precompact", "origin", "runtime-versioning", "review"];
const isTTY = process.stdin.isTTY && process.stdout.isTTY;

// Tabela de mensagens da CLI. Começa pelo locale; o main refina com a precedência
// flag --user-language > manifesto (project > global) > locale.
let idiomaDaSaida = detectUserLanguage(process.env);
let M = getMessages(idiomaDaSaida);

// Adaptador real de prompts, no idioma escolhido; o src/install/prompts.js o recebe injetado (nos testes,
// um stub). A tabela e lida na hora da chamada, porque o main refina o `M` depois daqui.
const CLACK = promptsNoIdioma(p, () => M);

function bail(msg) { p.cancel(msg || M.aborted); process.exit(0); }

// Motores que recebem hook nesta instalação: os escolhidos pelo usuário, menos o alvo
// `custom` do --skills-dir, e nenhum quando `--no-hooks`.
// Plano do bloco de instrução quando ele não se aplica (escopo global, `--skills-dir`): nada a oferecer.
const SEM_INSTRUCOES = Object.freeze({ constitution: "absent", offer: Object.freeze([]), kept: Object.freeze([]) });

const hookEngines = (plan, flags) => (flags.noHooks
  ? []
  : plan.targets.map((target) => target.engine).filter((engine) => installer.ENGINES.includes(engine)));

// DT-16: the core decides and announces each persisted change through `announce`; this edge only maps the
// events and the outcomes to message lines. Only kept-user-value and not-owned print a line of their own
// (nothing changed); the other outcomes are silent or already said by their events.
const IDLE_EVENT_LINES = {
  "key:write": { before: "idleCompactionWriting", after: "idleCompactionWritten" },
  "key:remove": { before: "idleCompactionRemoving", after: "idleCompactionRemoved" },
  "key:remove:file": { before: "idleCompactionFileDeleting", after: "idleCompactionFileDeleted" },
  "ownership:write": { before: "idleCompactionOwnershipRecording", after: "idleCompactionOwnershipRecorded" },
  "ownership:remove": { before: "idleCompactionOwnershipClearing", after: "idleCompactionOwnershipCleared" },
};
const IDLE_OUTCOME_LINES = { "kept-user-value": "idleCompactionKeptUserValue", "not-owned": "idleCompactionNotOwned" };

function idleCompactionReporter(repo, out) {
  const rel = (file) => path.relative(repo, file);
  return {
    announce: ({ phase, target, action, file, key, fileDeleted }) => {
      const name = IDLE_EVENT_LINES[`${target}:${action}${fileDeleted ? ":file" : ""}`][phase];
      out(M[name](rel(file), key));
    },
    report: ({ outcome, file, key }) => {
      if (IDLE_OUTCOME_LINES[outcome]) out(M[IDLE_OUTCOME_LINES[outcome]](rel(file), key));
    },
  };
}

function printIdleCompactionPolicy({ engine, repo, core, policy, hooksOwned, out }) {
  const reporter = idleCompactionReporter(repo, out);
  reporter.report(applyIdleCompactionPolicy({ engine, repo, coreDir: core, policy, hooksOwned, announce: reporter.announce }));
}

// Níveis aceitos pelas flags --effort-<intenção>: os do plugin mais `inherit`, que tira o campo do agente.
const effortFlagLevelsText = effortFlagLevels.join(" | ");
// Linha de origem do plano: a flag vence; sem ela, o valor gravado; sem os dois, "sem registro".
const origemDoPlano = (flag, gravada) => {
  if (flag) return M.planOrigin(flag);
  return gravada.state === "recorded" ? M.planOrigin(gravada.origin) : M.planOriginNotRecorded;
};
// Texto único de cada recusa das flags de esforço: a recusa precoce e a autoritativa usam o mesmo.
const effortRefusalText = ({ reason, intent, value }, engines) => ({
  "bare-effort": () => M.effortFlagBare(effortFlagLevelsText, catalogo.INTENTS),
  "invalid-level": () => M.effortFlagInvalid(intent, value, effortFlagLevelsText),
  "no-effort-engine": () => M.effortFlagNoEffortEngine(intent, engines.join(", ")),
}[reason]());

// Avisos de camada em stderr (DT-2), compartilhados por install e update. Devolve o caminho relativo do
// arquivo pessoal, que as mensagens de migração citam.
function warnLayers(core, repo) {
  const localFile = path.relative(repo, path.join(core, LOCAL_CONFIG_NAME));
  const { ignoredTeam, ignoredUnknown } = readPersonal(core);
  if (ignoredTeam.length) console.error(pc.yellow(M.personalKeysIgnored(localFile, ignoredTeam.join(", "))));
  if (ignoredUnknown.length) console.error(pc.yellow(M.personalKeysUnknown(LOCAL_CONFIG_NAME, ignoredUnknown.join(", "))));
  if (misplacedTeamKeys(core).includes("projectId")) console.error(pc.yellow(M.projectIdPersonal));
  return localFile;
}


async function cmdInstall(flags, positional) {
  const repo = path.resolve(positional[0] || ".");
  // Validado ANTES de qualquer escrita: com origem desconhecida nada é criado (CA-4).
  if (flags.origin !== undefined && !ORIGINS.includes(flags.origin)) {
    console.error(pc.red(M.errorPrefix(M.originUnknown(flags.origin, ORIGINS.join(" | ")))));
    process.exit(1);
  }
  // --model sem intenção e flags de esforço malformadas também recusam ANTES de qualquer escrita.
  if (!checkBareModelFlag(flags).ok) {
    console.error(pc.red(M.errorPrefix(M.modelFlagBare(catalogo.INTENTS))));
    process.exit(1);
  }
  const checkedEfforts = checkEffortFlags(flags, { levels: effortFlagLevels });
  if (!checkedEfforts.ok) {
    console.error(pc.red(M.errorPrefix(effortRefusalText(checkedEfforts, []))));
    process.exit(1);
  }
  printBanner(M);
  p.intro(pc.bgCyan(pc.black(M.installIntro)));

  const found = installer.detect(repo);
  if (found.length) {
    p.note(found.map((f) => M.existingSkillsLine(M.scopeLabel(f.scope), f.path, f.count)).join("\n"),
      M.existingSkillsTitle);
  }

  const skillsDirFlag = flags.skillsDir ? path.resolve(flags.skillsDir) : null;
  let custom;
  const askQuestions = !skillsDirFlag && isTTY && !flags.yes;
  let engines = flags.engines;
  let scope = flags.scope;
  let language = flags.language || null;
  let architecture = flags.arch || null;
  let userLanguage = flags.userLanguage || null;
  let projectId = flags.projectId || null;
  let optional = [];
  let allSkills = flags.allSkills;
  let answeredModels = {};
  let answeredEfforts = {};
  let answeredOrigin = null;
  let answeredRuntimeVersioning = null;

  // `--scope` inválido recusa antes do primeiro uso, com a mesma mensagem nos dois caminhos: com terminal,
  // ele chegava ao `coreDir` das perguntas e saía como `unknownScope` (ponto 4 do review do bloco P3).
  if (flags.scope && !SCOPES.includes(flags.scope)) { p.log.error(M.invalidScope(flags.scope)); process.exit(1); }
  if (askQuestions) {
    // A recusa antes da primeira pergunta, os padrões e o contexto moram no núcleo (P3.1); a borda só liga o clack.
    const answers = await askInstall(CLACK, { flags, repo, env: process.env, msg: M });
    if (answers === CANCELLED) bail();
    ({ engines, scope, language, architecture, userLanguage, projectId } = answers);
    optional.push(...answers.optional);
    answeredModels = answers.models;
    answeredEfforts = answers.efforts;
    answeredOrigin = answers.origin;
    answeredRuntimeVersioning = answers.runtimeVersioning;
    M = getMessages(userLanguage);
  }
  // Sem TTY/-y e sem flag: herda o locale — nunca grava null em instalação nova
  // (o backfill pt-BR do update é só para manifestos da era sem o campo).
  // O explícito desta execução é montado ANTES dos padrões abaixo: o que o usuário não deu não é explícito.
  scope = scope || "project";
  // Uma resolução do manifesto anterior, antes de qualquer escrita (DT-6, DT-7): recusa sai pelo catch usual.
  const explicit = installer.explicitOfInstall(engines, {
    skillsDir: skillsDirFlag, language, architecture, userLanguage, optional, all: allSkills,
  });
  const read = installer.readPrior(scope, repo);
  const { state: estadoAnterior, prior, declarations, repairs } = installer.resolvePrior(read, {
    scope, repo, explicit, asked: askQuestions ? QUESTION_FIELDS : [], command: installer.COMMAND.INSTALL,
    localeLanguage: detectUserLanguage(process.env),
  });
  // A precedência (DT-6) e o que não foi perguntado são decididos no núcleo; a borda só repassa.
  ({ engines, custom, language, architecture, userLanguage, optional, allSkills } = installer.effectiveInstallChoices({
    declarations, askQuestions, skillsDirFlag, scope, repo, localeLanguage: detectUserLanguage(process.env),
    answered: { engines, language, architecture, userLanguage, optional },
  }));
  // As flags de modelo também são validadas ANTES de qualquer escrita (CA-32). Flag vence a pergunta.
  // Com `--skills-dir` o único motor é `custom` (o `planInstall` o usa), e ele não aceita modelo: resolver
  // contra o motor padrão gravaria política de um motor que nem foi instalado.
  const alvoCustom = custom.state === "resolved";
  const motoresDoPlano = alvoCustom ? ["custom"] : engines;
  const resolvedModels = resolveModelFlags(flags, { engines: motoresDoPlano, supportsModel: engineRegistry.supportsModel });
  if (!resolvedModels.ok) {
    const { reason, intent, engine, value } = resolvedModels;
    const text = {
      "engine-not-chosen": () => M.modelFlagEngineNotChosen(intent, engine, motoresDoPlano.join(", ")),
      "bare-value-many-engines": () => M.modelFlagNeedsEngineValues(intent),
      "no-model-engine": () => M.modelFlagNoModelEngine(intent, engine ?? motoresDoPlano.join(", ")),
      malformed: () => M.modelFlagMalformed(intent, value),
    }[reason]();
    console.error(pc.red(M.errorPrefix(text)));
    process.exit(1);
  }
  const models = { ...answeredModels };
  for (const [intent, byEngine] of Object.entries(resolvedModels.models)) {
    models[intent] = { ...models[intent], ...byEngine };
  }
  // As flags de esforço seguem a mesma regra: validadas antes de qualquer escrita; flag vence a pergunta.
  const resolvedEfforts = resolveEffortFlags(flags, { engines: motoresDoPlano, supportsEffort: engineRegistry.supportsEffort, levels: effortFlagLevels });
  if (!resolvedEfforts.ok) {
    console.error(pc.red(M.errorPrefix(effortRefusalText(resolvedEfforts, motoresDoPlano))));
    process.exit(1);
  }
  const efforts = mergeEfforts(answeredEfforts, resolvedEfforts.efforts);
  const origin = flags.origin ?? answeredOrigin;

  // Lido cedo de propósito: modo de detecção inválido falha ANTES de escrever qualquer coisa.
  const core = installer.coreDir(scope, repo);
  const detectionMode = readDetectionMode(core);
  // DT-11: valor gravado invalido recusa ANTES de escrever; sobrescreve-lo viraria o padrao em silencio.
  refuseInvalidRuntimeVersioning({ scope, core, repo, M });
  const idlePolicy = readSessionPolicy(readConfig(core)).idleCompaction;

  // Avisos de camada em stderr: o que foi ignorado nunca some em silêncio (DT-2).
  const localFile = warnLayers(core, repo);

  if (estadoAnterior === "read") {
    const migracao = installer.runtimeMigration(prior);
    if (prior.model === "runtime-launcher") p.log.warn(M.oldInstallWarn(prior.version));
    else if (migracao === "none") p.log.warn(M.resyncWarn);
    const destinoRuntime = pathsForDisplay([installer.runtimeDir(scope, repo)], scope, repo);
    if (migracao === "copy") p.log.warn(M.runtimeMigrated(prior.version ?? "?", destinoRuntime));
    else if (migracao === "relocate") p.log.warn(M.runtimeRelocated(prior.version ?? "?", destinoRuntime));
    if (installer.needsConfigMigration(prior)) p.log.warn(M.configMigrated(prior.version ?? "?", localFile));
  }
  if (repairs.length) {
    p.log.warn([M.manifestRepairTitle(MANIFEST_NAME), ...repairs.map((r) => renderText(M, problemText(r)))].join("\n"));
  }

  const lockfile = readLockfile(repo);
  const replaced = replacedByEngine(lockfile);
  const plan = installer.planInstall(engines, scope, repo, { ...installer.opcoesDoCustom(custom), language, architecture, userLanguage, optional, all: allSkills, projectId, replaced, models, efforts, origin, runtimeVersioning: answeredRuntimeVersioning, prior, declarations, lockfile });
  const relOfItem = (item) => (plan.scope === "project" ? path.relative(plan.repo, item.path) : item.path);
  // O caminho do config como o usuário o lê (ADR-0031), um só para o plano e para o anúncio.
  const arquivoConfig = pathsForDisplay([configPath(installer.coreDir(plan.scope, plan.repo))], plan.scope, plan.repo);
  const motoresComHook = hookEngines(plan, flags);
  // O que esta instalacao deixa de DECLARAR aparece no plano antes de qualquer escrita, inclusive
  // no --dry-run. O calculo vive no nucleo; aqui fica so a cola (CONSTITUTION secao 2.2), e o modo
  // e resolvido UMA vez: nenhum teste de terminal novo entra no fluxo.
  const abandonadas = installer.abandonedSkills({ prior, plan });
  const modoDeRemocao = removalMode({ isTTY, yes: flags.yes });
  // O .gitignore do usuario so e tocado no escopo project; o plano o anuncia antes de qualquer escrita.
  const gitignorePlan = plan.scope === "project" ? planGitignore(plan.repo) : null;
  const motoresReais = [...new Set(plan.targets.map((t) => t.engine).filter((e) => installer.ENGINES.includes(e)))];
  const instrPlan = plan.scope === "project" && !alvoCustom
    ? planInstructions(plan.repo, { engines: motoresReais })
    : SEM_INSTRUCOES;
  // Q-3: com --no-hooks o MGR não cria hook, mas a entrada que já é dele passa a apontar para o
  // runtime novo. Só no escopo project, e só onde o comando muda: calculado aqui, sem escrita, para
  // o plano anunciar antes (LOG-1), como o `update` faz com `planOwnedHooks`.
  const reescritaSemHook = flags.noHooks && plan.scope === "project"
    ? motoresReais
      .map((engine) => ({ engine, rewrite: planOwnedHooks(engine, plan.repo, { command: runtimeCommand(plan.scope, plan.repo) }).rewrite }))
      .filter(({ rewrite }) => rewrite.length)
    : [];
  // DT-5: o efeito no arquivo de ignorar sai do estado do disco ANTES da escrita, para a linha de
  // depois dizer o que de fato aconteceu.
  const { efeito: efeitoIgnore, arquivoIgnore, relRuntime } = runtimeEffectOf(plan);
  const linhasIgnoreAntes = [];
  if (plan.scope === "project") {
    reportRuntimeIgnoreBefore({ effect: efeitoIgnore, rel: arquivoIgnore, M, out: (t) => linhasIgnoreAntes.push(t) });
  }
  p.note(
    [
      M.planProject(plan.projectId, plan.scope),
      M.planEngines(plan.engines.join(", ")),
      M.planStack(plan.language || "—", plan.architecture || "—"),
      `${M.planOutput(plan.userLanguage || "—")}  ${pc.dim(M.planOutputHint)}`,
      origemDoPlano(origin, readOrigin(core)),
      `${M.planConfig(installer.coreDir(plan.scope, plan.repo))}  ${pc.dim(M.planConfigHint)}`,
      ...(gitignorePlan ? [M.planGitignore, ...gitignorePlan.teamIgnoredLines.map((line) => M.gitignoreTeamIgnored(line))] : []),
      ...instrPlan.offer.map(({ file }) => M.planInstructions(file)),
      ...instrPlan.kept.map(({ file, engine }) => M.instructionsKept(file, engine)),
      ...plan.targets.map((t) => M.planSkillsDir(t.dir)),
      M.planSkills(plan.skills.length, plan.skills.join(", ")),
      ...(abandonadas.length
        ? [M.planAbandoned(abandonadas.map((saindo) => M.removalReason(saindo.name, saindo.class)))]
        : []),
      ...plan.occupied.blocked.map((item) => M.enteringBlockedByPlugin(relOfItem(item), item.name)),
      // O hook mora em arquivo do usuário; ele vê no plano o que será escrito antes de
      // confirmar, e pode abortar. Consentimento visível sem pergunta nova (ADR-0009).
      ...(motoresComHook.length
        ? [`${M.planHooks(motoresComHook.map((engine) => path.relative(plan.repo, hookFilePath(engine, plan.repo))).join(" · "))}  ${pc.dim(M.planHooksHint)}`]
        : []),
      ...reescritaSemHook.flatMap(({ engine, rewrite }) =>
        rewrite.map((evento) => M.hookCommandToRewrite(path.relative(plan.repo, hookFilePath(engine, plan.repo)), evento))),
      // O runtime também é escrita em diretório do usuário: aparece no plano antes da confirmação.
      M.planRuntime(pathsForDisplay([installer.runtimeDir(plan.scope, plan.repo)], plan.scope, plan.repo), catalogo.RUNTIME_FILES.length + 1),
      ...(plan.scope === "project"
        ? [planRuntimeLine({ runtimeVersioning: plan.runtimeVersioning, M }), ...linhasIgnoreAntes]
        : []),
      ...(plan.legacyRuntime.remove.length ? [M.legacyRuntimeToRemove(pathsForDisplay(plan.legacyRuntime.remove, plan.scope, plan.repo))] : []),
      ...(plan.legacyRuntime.keep.length ? [M.legacyRuntimeKept(pathsForDisplay(plan.legacyRuntime.keep, plan.scope, plan.repo))] : []),
      // O agente também mora em diretório do usuário: ele vê modelo e esforço por motor
      // ANTES de confirmar, e vê o que o motor não suporta (ADR-0010).
      // ADR-0031: a migração do reviewGate aparece no plano antes da confirmação.
      ...(plan.reviewGateMigration.state === "migrated" ? [M.planReviewGateMigration(plan.reviewGateMigration, arquivoConfig)] : []),
      ...linhasDoGate(plan),
      // A fonte de leis e o preâmbulo também são escrita em arquivo do usuário: aparecem no
      // plano antes da confirmação, como o hook e o agente (ADR-0011).
      ...linhasDasLeis(plan),
    ].join("\n"),
    M.planTitle
  );

  if (flags.dryRun) { p.outro(pc.dim(M.dryRun)); return 0; }

  // O consentimento vem DEPOIS do retorno do dry-run e ANTES do confirm de instalacao: assim o que
  // sai e parte do plano que a pessoa confirma, e o --dry-run segue sem perguntar e sem escrever.
  const decisao = await consentToRemove(CLACK, abandonadas, { mode: modoDeRemocao, msg: M });
  if (decisao === CANCELLED) bail();
  // "Posse vale sempre": a substituição de pasta alheia usa o modo próprio, que não herda o `-y`.
  const substituicao = await consentEach(CLACK, plan.occupied.replaceable.map((item) => ({ kind: "replace", item })), {
    mode: replacementMode({ isTTY }), msg: M, messageOf: ({ item }) => M.confirmReplaceOne(relOfItem(item), item.name),
  });
  if (substituicao === CANCELLED) bail();
  const substituidas = new Set(substituicao.remove.map(({ item }) => item.path));
  const recusadas = plan.occupied.replaceable.filter((item) => !substituidas.has(item.path));
  for (const recusada of recusadas) console.log(M.enteringKeptNotOurs(relOfItem(recusada), recusada.name));
  const skip = installer.skippedByConsent({ occupied: plan.occupied }, { declinedReplacements: recusadas });
  const aRemover = decisao === REMOVE ? abandonadas : [];
  // O que fica em disco continua DECLARADO. Sem isto, recusar (ou nao ter terminal para perguntar)
  // criaria uma orfa NOVA, que nao tem remediacao, e a mensagem que cita o `-y` seria falsa: na
  // execucao seguinte o nome ja nao estaria no manifesto para virar candidato.
  const aManter = decisao === REMOVE ? [] : abandonadas;
  const decisaoGitignore = gitignorePlan ? await consentToGitignore(CLACK, { mode: modoDeRemocao, msg: M }) : null;
  if (decisaoGitignore === CANCELLED) bail();
  const decisoesInstr = [];
  for (const item of instrPlan.offer) {
    const decisaoBloco = await consentToBlock(CLACK, { mode: modoDeRemocao, message: M.qInstructionsBlock(item.file) });
    if (decisaoBloco === CANCELLED) bail();
    decisoesInstr.push({ item, decisao: decisaoBloco });
  }
  if (isTTY && !flags.yes) {
    const ok = await CLACK.confirm({ message: M.confirmInstall });
    if (p.isCancel(ok) || !ok) bail();
  }

  const spinner = CLACK.spinner();
  spinner.start(M.installing);
  // Nome que esta versao ja nao distribui sai do conjunto mantido: reconstrui-lo lancaria e a RECUSA
  // viraria erro de instalacao. Ele e ANUNCIADO abaixo, nunca descartado em silencio.
  const { mantidas, semFonte } = installer.splitKept(aManter);
  const res = installer.execute(installer.withoutEntering(installer.keepDeclared(plan, mantidas), skip), { abandoned: aRemover });
  spinner.stop(M.installedAt(res.targets.map((t) => t.dir).join(" · ")));
  if (res.migrated) p.log.info(M.migrationInfo(res.migrated.removed.length));
  // O caminho declarado que difere do recalculado nunca é removido, e é anunciado (E-4 do gate isolado).
  for (const ignorado of res.migrated?.ignored ?? []) p.log.warn(M.uninstallPathIgnored(ignorado));
  // ADR-0031: a remoção do reviewGate é anunciada depois da escrita, como a migração de layout.
  if (res.reviewGateMigration.state === "migrated") p.log.warn(M.reviewGateMigrated(res.reviewGateMigration, arquivoConfig));
  p.log.success(M.runtimeWritten(pathsForDisplay([res.runtime.dir], plan.scope, plan.repo), res.runtime.files));
  // LOG-1: a linha de depois do arquivo de ignorar e a escolha saem logo apos a escrita do runtime.
  if (plan.scope === "project") {
    reportRuntimeIgnoreAfter({ effect: efeitoIgnore, rel: arquivoIgnore, M, out: (t) => p.log.success(t) });
  }
  reportRuntimeChoice({ runtimeVersioning: plan.runtimeVersioning, M, out: (t) => (plan.runtimeVersioning.source === "answered" ? p.log.success(t) : p.log.info(t)) });
  if (res.legacyRuntimeRemoved.length) p.log.success(M.legacyRuntimeRemoved(pathsForDisplay(res.legacyRuntimeRemoved, plan.scope, plan.repo)));
  // Os quatro caminhos saem 0: recusar a remocao nunca transforma a instalacao em erro. Escrita em
  // diretorio do usuario e anunciada, e o que NAO saiu tambem e — em silencio, viraria orfa.
  // A lista do "continua declarado" e a das MANTIDAS, nunca a das abandonadas: dizer que uma skill
  // que esta versao ja nao distribui "segue declarada" seria falso, e foi o que a medicao mostrou.
  const desfecho = removalOutcome({ removed: res.removed, abandoned: mantidas, mode: modoDeRemocao });
  const nomes = mantidas.map((saindo) => saindo.name);
  if (desfecho === OUTCOME_REMOVED) p.log.success(M.removedSkills(res.removed.map((alvo) => path.relative(plan.repo, alvo))));
  else if (desfecho === OUTCOME_KEPT_NO_CONSENT) p.log.warn(M.keptNoConsent(nomes));
  else if (desfecho === OUTCOME_KEPT_BY_CHOICE) p.log.info(M.keptByChoice(nomes));
  if (semFonte.length) p.log.warn(M.keptNoSource(semFonte.map((saindo) => saindo.name)));
  // Degradação declarada, uma vez por capacidade ausente — nunca em silêncio (ADR-0010).
  // Escrita em diretório do usuário é anunciada, como a do hook — LOG-1 do guia.
  for (const file of res.agents || []) {
    p.log.success(M.agentWritten(path.basename(file, path.extname(file)).replace(/\.agent$/, ""), path.relative(plan.repo, file)));
  }
  for (const aviso of res.gateWarnings || []) {
    if (aviso.blocked) p.log.warn(M.gateBlocked(path.relative(plan.repo, aviso.blocked)));
    else p.log.warn(M.gateSkipped(aviso.engine, aviso.capability));
  }
  // O que ficou SEM declaração é dito depois da escrita: modelo herdado e origem ausente (CA-3).
  const motoresDoGate = plan.engines.filter((engine) => engine !== "custom");
  const ligadas = catalogo.INTENTS.filter((intent) => plan.agents.policies[intent]?.enabled);
  const herdando = motoresDoGate.length ? inheritingModel(ligadas, motoresDoGate, plan.agents.policies) : [];
  if (herdando.length) p.log.warn(M.installModelSkipped(herdando.join(", ")));
  if (readOrigin(core).state !== "recorded") p.log.warn(M.installOriginAbsent);

  for (const engine of motoresComHook) {
    const file = writeHook(engine, plan.repo, { command: runtimeCommand(plan.scope, plan.repo) });
    p.log.success(M.hookWritten(path.relative(plan.repo, file), writtenEvents(engine).join(" · ")));
    printIdleCompactionPolicy({ engine, repo: plan.repo, core, policy: idlePolicy, hooksOwned: true, out: (t) => p.log.success(t) });
  }
  // Q-3: só os motores que o plano anunciou; arquivo cujo comando já é o certo não é regravado.
  for (const { engine } of reescritaSemHook) {
    const result = rewriteOwnedHooks(engine, plan.repo, { command: runtimeCommand(plan.scope, plan.repo) });
    if (result) p.log.success(M.hookWritten(path.relative(plan.repo, result.file), result.events.join(" · ")));
  }
  // O hook do repositório só carrega depois do folder trust; sem este aviso o usuário conclui,
  // com razão, que o MGR gravou algo quebrado (verificado por experimento — ADR-0009).
  if (motoresComHook.includes("copilot")) p.log.warn(M.hookCopilotTrust);

  if (decisaoGitignore === GITIGNORE_WRITE) p.log.success(M.gitignoreWritten(path.relative(plan.repo, writeGitignoreBlock(plan.repo))));
  else if (decisaoGitignore === GITIGNORE_DECLINE) p.log.info(M.gitignoreDeclined(BLOCK_LINES.join(", ")));
  for (const { item, decisao: decisaoBloco } of decisoesInstr) {
    if (decisaoBloco === BLOCK_WRITE) {
      writeInstructionBlock(plan.repo, item.engine);
      p.log.success(M.instructionsWritten(item.file));
    } else if (decisaoBloco === BLOCK_DECLINE) p.log.info(M.instructionsDeclined(item.file));
  }

  if (readLockfile(plan.repo)) {
    p.log.step(M.restoring(LOCKFILE_NAME));
    const restored = await restoreLockedPlugins(plan.repo, plan.targets, (message) => p.log.warn(message));
    if (restored) p.log.success(M.restoreDone(restored.restored.length));
  }

  if (detectionMode === "suggest") await proposeDetected(plan.repo, plan.scope, plan.targets);

  // DT-8: a leitura do git fica no fim, depois de todas as escritas (lockfile e sugestoes aceitas).
  if (plan.runtimeVersioning.value === "unversioned") {
    reportGitIndex({ repo: plan.repo, relDir: relRuntime, gitIndex: indexedFiles, M, info: (t) => p.log.info(t), warn: (t) => p.log.warn(t) });
  }
  // Uma linha que só descreve a revisão externa, sem perguntar nem gravar (spec §11.3, CA-24): o install
  // nunca liga a funcionalidade (RN-2), e o update não repete a linha. Config inválida é avisada em
  // destaque e não muda o exit (R4-P6): a instalação já concluiu.
  if (plan.scope === "project") {
    const revisao = inspectExternalReview(installer.coreDir(plan.scope, plan.repo));
    if (revisao.state === "invalid") {
      p.log.warn(pc.bold(pc.yellow(M.installExternalReviewInvalid)));
      p.log.warn(pc.yellow(renderError(M, revisao.error)));
    } else {
      p.log.info(isEnabled(revisao) ? M.installExternalReviewOn : M.installExternalReviewOff);
    }
  }
  p.outro(pc.green(M.done));
  return skip.length ? 1 : 0;
}


// Motores/pastas de destino das skills plugáveis: as flags mandam; sem flag, herda os
// motores da instalação do método neste escopo; sem instalação, claude-code.
function pluginTargets(flags, repo) {
  const scope = flags.scope || "project";
  if (!SCOPES.includes(scope)) { p.log.error(M.invalidScope(scope)); process.exit(1); }
  const prior = installer.detectPrior(scope, repo);
  const engines = (flags.engines.length ? flags.engines : (prior?.engines || []))
    .filter((engine) => installer.ENGINES.includes(engine));
  const chosen = engines.length ? engines : engineRegistry.DEFAULT_ENGINES;
  return { scope, targets: chosen.map((engine) => ({ engine, dir: installer.engineSkillsDir(engine, scope, repo) })) };
}

// Confirmação humana obrigatória do `mgr add` (ADR-0007): mostra origem, versão,
// permissões declaradas e checksum ANTES de qualquer escrita. Sem flag de bypass.
function pluginConfirmer() {
  return async (proposal) => {
    p.note([
      M.pluginProposalName(proposal.name, proposal.version),
      M.pluginProposalOrigin(proposal.origin.name, proposal.origin.url),
      M.pluginProposalTrust(proposal.origin.trusted === true),
      M.pluginProposalCategory(proposal.category),
      M.pluginProposalPermissionsLine(proposal.permissions),
      M.pluginProposalChecksum(proposal.checksum),
      M.pluginProposalEngines(proposal.engines.join(", ")),
      ...(proposal.extends ? [M.pluginProposalExtends(proposal.extends)] : []),
    ].join("\n"), M.pluginProposalTitle);
    const ok = await CLACK.confirm({ message: M.pluginConfirm, initialValue: false });
    return !p.isCancel(ok) && ok === true;
  };
}

// Colisão com skill do método (ADR-0008): quem decide é o humano, e o default é a opção
// que não desfaz nada. Cancelar cai no mesmo caminho do `confirm` — nada é escrito.
function pluginCollisionResolver() {
  return async (collision) => {
    const choice = await CLACK.select({
      message: M.pluginCollisionQuestion(collision.methodSkill),
      initialValue: "alongside",
      options: [
        { value: "alongside", label: M.pluginCollisionAlongside, hint: M.pluginCollisionAlongsideHint(collision.alongsideDir) },
        { value: "replace", label: M.pluginCollisionReplace, hint: M.pluginCollisionReplaceHint(collision.methodSkill) },
      ],
    });
    return p.isCancel(choice) ? null : choice;
  };
}

async function cmdAdd(flags, positional) {
  const name = positional[0];
  if (!name) { console.error(M.pluginUsageAdd); return 1; }
  // Sem TTY não há como confirmar, e confirmação é requisito de segurança da fase.
  if (!isTTY) { console.error(pc.red(M.errorPrefix(M.pluginNeedsTty))); return 1; }

  const repo = path.resolve(".");
  const { scope, targets } = pluginTargets(flags, repo);
  p.intro(pc.bgCyan(pc.black(M.addIntro)));
  p.log.step(M.pluginInstalling);

  let result;
  try {
    result = await addPlugin(name, {
      repo, coreDir: installer.coreDir(scope, repo), targets,
      fetchImpl: globalThis.fetch, confirm: pluginConfirmer(), resolveCollision: pluginCollisionResolver(),
    });
  } catch (error) {
    if (error.exitCode === CANCELLED_EXIT_CODE) { p.cancel(M.pluginCancelled); return CANCELLED_EXIT_CODE; }
    throw error;
  }

  for (const skill of result.installed) {
    p.log.success(M.pluginInstalled(skill.name, Object.values(skill.dirs).join(" · ")));
    for (const { engine, warning } of skill.warnings) p.log.warn(M.pluginWarning(engine, renderText(M, warning)));
  }
  p.outro(pc.green(M.pluginLocked(path.relative(repo, result.lockfile) || result.lockfile)));
  return 0;
}


function cmdRemove(flags, positional) {
  const name = positional[0];
  if (!name) { console.error(M.pluginUsageRemove); return 1; }
  const repo = path.resolve(".");
  const scope = flags.scope || "project";
  if (!SCOPES.includes(scope)) { console.error(M.invalidScope(scope)); return 1; }
  // Alvos de TODOS os motores conhecidos: o remove honra os engines travados no lockfile
  // (entry.engines), não a instalação atual do método — sem pasta órfã se o conjunto de
  // motores mudou entre o add e o remove (review do bloco P1).
  const targets = installer.ENGINES.map((engine) => ({ engine, dir: installer.engineSkillsDir(engine, scope, repo) }));
  console.log(M.pluginRemoving(name));
  const result = removePlugin(name, { repo, targets });
  for (const dir of result.removed) console.log(pc.dim(M.removedItem(path.relative(repo, dir) || dir)));
  for (const { dir } of result.skipped) console.warn(M.pluginRemoveSkipped(path.relative(repo, dir) || dir, name));
  if (result.entry.replaces) console.warn(M.pluginRemoveReturns(result.entry.replaces));
  console.log(pc.green(M.pluginRemoved(name)));
  return 0;
}

// `mgr registry add|remove|list` — CRUD dos registries em .mgr-core/config.json (ADR-0005).
function cmdRegistry(flags, positional) {
  const [action, ...args] = positional;
  const repo = path.resolve(".");
  const scope = flags.scope || "project";
  if (!SCOPES.includes(scope)) { console.error(M.invalidScope(scope)); return 1; }
  const core = installer.coreDir(scope, repo);

  if (action === "add") {
    const [name, url] = args;
    if (!name || !url) { console.error(M.registryUsage); return 1; }
    console.log(M.registryAdding(name));
    addRegistry(core, { name, url, trusted: flags.trusted === true });
    console.log(pc.green(M.registryAdded(name, url)));
    return 0;
  }
  if (action === "remove") {
    const [name] = args;
    if (!name) { console.error(M.registryUsage); return 1; }
    console.log(M.registryRemoving(name));
    removeRegistry(core, name);
    console.log(pc.green(M.registryRemoved(name)));
    return 0;
  }
  if (action === "list") {
    const registries = listRegistries(core);
    if (!registries.length) { console.log(M.registryListEmpty); return 0; }
    console.log(pc.bold(M.registryListTitle));
    for (const registry of registries) console.log(M.registryListItem(registry.name, registry.url, registry.trusted));
    return 0;
  }
  console.error(M.registryUsage);
  return 1;
}


// `mgr list` — extensão ADITIVA (DT-2/CONSTITUTION 2.7): o catálogo do método sai igual;
// as seções de plugin só aparecem quando há lockfile ou registry configurado.
async function cmdList(_flags, positional) {
  bundle.skillNames().forEach((name) => console.log(name));
  const repo = path.resolve(positional[0] || ".");

  const lockfile = readLockfile(repo);
  const installed = Object.entries(lockfile?.skills || {});
  if (installed.length) {
    console.log("");
    console.log(pc.bold(M.pluginsInstalledTitle));
    for (const [name, entry] of installed) {
      console.log(M.pluginsInstalledItem(name, entry.version, entry.registry, entry.dir));
    }
  }

  const registries = listRegistries(installer.coreDir("project", repo));
  if (!registries.length) return 0;
  console.log("");
  console.log(pc.bold(M.pluginsAvailableTitle));
  for (const registry of registries) {
    try {
      const index = await fetchIndex(registry.url, { fetchImpl: globalThis.fetch });
      for (const [category, entries] of Object.entries(index.categories)) {
        for (const entry of entries) console.log(M.pluginsAvailableItem(entry.name, entry.version, category));
      }
    } catch (error) {
      // Registry fora do ar não derruba o `list`: a parte local do comando já foi entregue.
      console.log(pc.dim(M.pluginsAvailableError(registry.name, renderError(M, error))));
    }
  }
  return 0;
}


// Restauração do conjunto travado (DT-2/ADR-0006 §4): `install` e `update` reinstalam os
// plugins do `mgr-skills.lock` quando o arquivo existe. Sem lockfile, no-op absoluto —
// é o que mantém a saída de quem não usa plugins idêntica à de hoje (CONSTITUTION 2.7).
async function restoreLockedPlugins(repo, targets, warn) {
  const result = await restorePlugins({ repo, targets, fetchImpl: globalThis.fetch });
  for (const skill of result?.restored || []) {
    if (skill.skippedEngines.length) warn(M.restoreSkippedEngine(skill.name, skill.skippedEngines.join(", ")));
  }
  return result?.restored.length ? result : null;
}

// `mgr detect` — le o projeto e mostra o que o registry oferece para o que foi detectado.
// NAO ESCREVE NADA: nem lockfile, nem config, nem pasta de motor. Com `--hook <motor>`,
// emite o relatorio no formato daquele motor, que e o que o hook de sessao consome.
async function cmdDetect(flags, positional) {
  // O ramo do hook vive na cola testável (src/commands/hooks.js); este ramo é saída de terminal.
  if (flags.hook) return detectHook({ ...commandIo(flags, positional), proc: hookProc });

  const repo = positional[0] ? path.resolve(positional[0]) : projectRoot(process.cwd()).root;
  const detected = detect(repo);

  if (!detected.length) { console.log(M.detectNothing); return 0; }
  console.log(pc.bold(M.detectTitle));
  for (const item of detected) console.log(M.detectItem(item.ecosystem, item.evidence));

  const { suggestions, unreachable } = await suggestionsFor(repo, detected);
  console.log("");
  // Registry fora do ar e REPORTADO, como no `list`: sem isso o usuario leria "nenhuma skill
  // corresponde" quando a verdade e "nao consegui falar com o registry".
  for (const falha of unreachable) console.log(pc.dim(M.pluginsAvailableError(falha.registry, renderError(M, falha.error))));
  if (!suggestions.length) { console.log(M.suggestNone); return 0; }
  console.log(pc.bold(M.suggestTitle));
  for (const item of suggestions) console.log(M.suggestItem(item.name, item.version, item.ecosystem, item.evidence));
  return 0;
}
// Sugestão ao fim do install (ADR-0009). Aceitar entra no MESMO fluxo do `mgr add`: a
// confirmação que mostra origem, permissões e checksum continua sendo a última palavra, e
// esta feature não cria um segundo caminho de instalação.
async function proposeDetected(repo, scope, targets) {
  const detected = detect(repo);
  if (!detected.length) return;

  const { suggestions: sugestoes } = await suggestionsFor(repo, detected);
  if (!sugestoes.length) return;

  p.note(
    sugestoes.map((item) => M.suggestItem(item.name, item.version, item.ecosystem, item.evidence)).join("\n"),
    M.suggestTitle,
  );
  if (!isTTY) { p.log.info(M.suggestNonInteractive); return; }

  const motores = targets.filter((target) => installer.ENGINES.includes(target.engine));
  if (!motores.length) return;

  let instaladas = 0;
  for (const item of sugestoes) {
    const aceito = await CLACK.confirm({ message: M.suggestConfirm(item.name), initialValue: false });
    if (p.isCancel(aceito) || !aceito) continue;
    const resultado = await addPlugin(item.name, {
      repo, coreDir: installer.coreDir(scope, repo), targets: motores,
      fetchImpl: globalThis.fetch, confirm: pluginConfirmer(), resolveCollision: pluginCollisionResolver(),
    });
    for (const skill of resultado.installed) {
      p.log.success(M.pluginInstalled(skill.name, Object.values(skill.dirs).join(" · ")));
      for (const { engine, warning } of skill.warnings) p.log.warn(M.pluginWarning(engine, renderText(M, warning)));
    }
    instaladas += resultado.installed.length;
  }
  if (!instaladas) p.log.info(M.suggestSkipped);
}

// IO dos comandos montado na borda (Humble Object): raiz do projeto, cwd, flags, mensagens e saída.
// As colas testáveis vivem em src/commands/*.js e recebem este objeto.
const commandIo = (flags, positional) => ({
  root: projectRoot(process.cwd()).root,
  cwd: process.cwd(),
  flags,
  positional,
  M,
  io: {
    out: (l) => console.log(l),
    err: (l) => console.error(l),
    style: { dim: pc.dim, yellow: pc.yellow, green: pc.green, red: pc.red, bold: pc.bold },
    invocation: "mgr",
    lifecycle: "mgr",
  },
});
// `mgr spec validate` — valida artefato do PROJETO do usuário. Não confundir com `mgr validate`,
// que valida autoria de SKILL.md: são contratos diferentes (ADR-0012). Descoberta, leitura e
// política vivem em src/sdd/plan-validator.js (INV-5); a cola vive em src/commands/spec.js.
const cmdSpecValidate = (flags, positional) => specValidate(commandIo(flags, positional));

// Linhas das leis no plano de instalação: onde elas são gravadas e se o preâmbulo está ligado.
// Vazio quando só há o motor `custom`.
function linhasDasLeis(plan) {
  const motores = plan.targets.filter((alvo) => alvo.engine !== "custom");
  if (!motores.length) return [];
  const dirs = motores.map((alvo) => path.relative(plan.repo, path.join(alvo.dir, ...catalogo.LAWS_INSTALLED)));
  const ligado = readLawsPreamble(installer.coreDir(plan.scope, plan.repo)).enabled;
  return [
    `${M.planLaws([...new Set(dirs)].join(" · "))}  ${pc.dim(M.planLawsHint)}`,
    ligado ? M.planPreambleOn : M.planPreambleOff,
  ];
}

// Três estados por campo, não dois: ter valor, herdar por escolha, e o MOTOR não sustentar.
// Colapsar os dois últimos fazia o plano dizer "esforço da sessão" do copilot, que não tem o campo
// — o valor declarado pelo autor era descartado e a tela onde ele confirma não dizia nada (RN-3).
//
// Esta função serve o plano do install E o `mgr status`. O `cmdAgents` já distinguia; corrigir só
// lá teria deixado a mentira viva nas duas superfícies que importam mais.
function linhaDoMotor(engine, gate, formato = M.planGateEngineLine) {
  const { model, effort, skipped } = gateSummary(engine, gate);
  const estado = (valor, campo) => (valor
    ? { value: valor, state: "value" }
    : { state: skipped.includes(campo) ? "unsupported" : "inherited" });
  return formato(engine, estado(model, "model"), estado(effort, "effort"));
}

// O plano lista UMA linha por intenção ligada e por motor, e não só a do gate (ADR-0017, §5).
// Três agentes eram escritos e um era anunciado: o plano é a superfície de consentimento, e
// consentir com um enquanto três são gravados não é consentir.
function linhasDoGate(plan) {
  const policies = plan.agents?.policies;
  const motores = plan.engines.filter((engine) => engine !== "custom");
  const ligadas = catalogo.INTENTS.filter((intent) => policies?.[intent]?.enabled);
  if (!ligadas.length || !motores.length) return [];
  const dirs = motores.map((engine) => path.relative(plan.repo, installer.engineAgentsDir(engine, plan.scope, plan.repo)));
  const linhas = [`${M.planGate([...new Set(dirs)].join(" · "))}  ${pc.dim(M.planGateHint)}`];
  for (const intent of ligadas) {
    linhas.push(M.planAgentIntent(intent, catalogo.AGENTS[intent].agent));
    for (const engine of motores) linhas.push(`  ${linhaDoMotor(engine, policies[intent])}`);
  }
  // O plano é a superfície de consentimento: quem confirma precisa saber que está aceitando três
  // agentes rodando no modelo da sessão, e o que fazer se não quiser isso.
  const herdando = inheritingModel(ligadas, motores, policies);
  if (herdando.length) linhas.push(pc.yellow(M.agentsInheritWarning(herdando.join(", "))));
  return linhas;
}

// `mgr spec next` — a próxima AÇÃO, não o estado (ADR-0014). Sem `--all`: a pergunta "o que faço
// agora" é sobre UMA feature. Aqui só há formatação e exit code; a decisão vive em src/sdd/plan-next.js.
const cmdSpecNext = (flags, positional) => specNext(commandIo(flags, positional));

// `mgr spec status` — delegação à cola testável em src/commands/spec.js.
const cmdSpecStatus = (flags, positional) => specStatus(commandIo(flags, positional));

// `mgr agents` — delegação à cola testável em src/commands/agents.js.
const cmdAgents = (flags, positional) => agents(commandIo(flags, positional));

// IO de processo dos hooks, injetado na cola (src/commands/hooks.js). A borda é quem sabe de stdin,
// fds e git (ADR-0018, "Git é da BORDA").
const hookProc = {
  escreverSync, lerPayload, modificados, stdoutFd: 1, stderrFd: 2,
  write: (texto) => process.stdout.write(texto),
};

// `mgr precompact --hook <motor>` — delegação à cola testável em src/commands/hooks.js.
const cmdPrecompact = (flags) => precompactHook({ ...commandIo(flags, []), proc: hookProc });

// `mgr origin` — delegação à cola testável em src/commands/origin.js (despacha `set` lá dentro).
const cmdOrigin = (flags, positional) => origin(commandIo(flags, positional));

// `mgr review` (revisor externo). A confirmacao humana so existe em terminal (DT-10; ADR-0007, Camada 4):
// fora dele o adaptador responde "sem terminal" e a cola recusa sem gravar.
const cmdReview = (flags, positional) => review({
  ...commandIo(flags, positional), reviewIo: createReviewIo(), confirm: confirmInTerminal(CLACK, isTTY), language: idiomaDaSaida,
});

// `mgr runtime-versioning` — cola em src/commands/runtime-versioning.js. O git e o .gitignore da raiz
// são da borda (DT-7, DT-8): entram injetados.
const cmdRuntimeVersioning = (flags, positional) => {
  const io = commandIo(flags, positional);
  return runtimeVersioning({ ...io, gitIndex: indexedFiles, rootIgnoredLines: () => planGitignore(io.root).teamIgnoredLines });
};

// DT-5/DT-6: o cálculo do runtime que o install e o update compartilham, sem escrita. O efeito sai do
// estado do disco ANTES da escrita, para a linha de depois dizer o que de fato aconteceu.
function runtimeEffectOf(plan) {
  const dirRuntime = installer.runtimeDir(plan.scope, plan.repo);
  return {
    efeito: runtimeIgnoreEffect({ state: runtimeIgnoreState(dirRuntime), ignoreFile: plan.runtimeIgnore }),
    arquivoIgnore: posixRelative(plan.repo, path.join(dirRuntime, catalogo.RUNTIME_IGNORE_FILE)),
    relRuntime: posixRelative(plan.repo, dirRuntime),
  };
}

// `mgr tokens` — quanto o fluxo consumiu (ADR-0017). O PRIMEIRO transcript é o da conversa; os
// demais são os dos agentes que ela subiu. Medir só a conversa contaria a economia e esconderia o
// custo, porque agente não compartilha contexto.
//
// A decisão vive em `src/core/tokens.js`; aqui só se escolhe a palavra e o exit code.
function cmdTokens(flags, positional) {
  if (!positional.length) {
    console.error(M.errorPrefix(M.tokensNoInput));
    return 1;
  }
  // Caminho que não existe é ERRO DE ENTRADA, não medição zero: um erro de digitação sairia com
  // `total 0` e cara de medida real. O núcleo tolera arquivo ausente de propósito — um transcript
  // de agente pode ainda não ter sido escrito —, e essa tolerância é dele, não da borda.
  const ausentes = positional.filter((caminho) => !existsSync(caminho));
  if (ausentes.length) {
    console.error(M.errorPrefix(M.tokensMissing(ausentes.join(", "))));
    return 1;
  }

  const [conversation, ...agents] = positional;
  const medicao = tokens.summarize({ conversation, agents });
  const { budget } = readAgents(installer.coreDir("project", projectRoot(process.cwd()).root));
  const teto = budget?.totalTokens ?? null;
  const veredito = tokens.verdict(medicao, teto);

  if (flags.json) {
    console.log(JSON.stringify({ schemaVersion: 1, ...medicao, budget: teto, verdict: veredito }, null, 2));
    return veredito === tokens.OVER_BUDGET ? 1 : 0;
  }

  console.log(M.tokensTotal(medicao.total));
  console.log(M.tokensConversation(medicao.conversationContext, medicao.conversationTotal));
  console.log(M.tokensAgents(medicao.agentsTotal, medicao.agentsCounted));
  console.log(pc.dim(M.tokensCacheRead(medicao.cacheRead)));
  console.log("");
  if (veredito === tokens.NO_BUDGET) console.log(pc.dim(M.tokensNoBudget));
  else if (veredito === tokens.WITHIN_BUDGET) console.log(pc.green(M.tokensWithin(medicao.total, teto)));
  else console.log(pc.red(M.tokensOver(medicao.total, teto)));
  return veredito === tokens.OVER_BUDGET ? 1 : 0;
}

const COMANDO_SPEC = "spec";

function cmdSpec(flags, positional) {
  const sub = positional[0];
  if (sub === "validate") return cmdSpecValidate(flags, positional.slice(1));
  if (sub === "next") return cmdSpecNext(flags, positional.slice(1));
  if (sub === "status") return cmdSpecStatus(flags, positional.slice(1));
  if (sub === "initials") return initials(commandIo(flags, positional.slice(1)));
  if (sub === "archive") return specArchive({ ...commandIo(flags, positional.slice(1)), reviewIo: createReviewIo() });
  if (sub === "done") return specDone({ ...commandIo(flags, positional.slice(1)), reviewIo: createReviewIo() });
  if (sub === "progress") return specProgress(commandIo(flags, positional.slice(1)));
  if (sub === "cost") return specCost(commandIo(flags, positional.slice(1)));
  if (sub === "review-pack") return specReviewPack({ ...commandIo(flags, positional.slice(1)), reviewIo: createReviewIo() });
  if (sub === "reviewed") return specReviewed({ ...commandIo(flags, positional.slice(1)), reviewIo: createReviewIo() });
  if (sub === "commit-check") return specCommitCheck({ ...commandIo(flags, positional.slice(1)), reviewIo: createReviewIo() });
  console.error(M.errorPrefix(M.unknownCommand(`${COMANDO_SPEC} ${sub || ""}`.trim())));
  return 1;
}

function cmdStatus(_f, positional) {
  const repo = positional[0] ? path.resolve(positional[0]) : projectRoot(process.cwd()).root;
  let shown = false;
  for (const scope of SCOPES) {
    for (const man of installer.installs(scope, repo)) {
      shown = true;
      // DT-2: os mesmos avisos de camada do install e do update, em stderr.
      warnLayers(man.core, repo);
      const model = man.model === "runtime-launcher" ? M.statusOldModel : (man.model || "self-contained");
      console.log(pc.bold(`[${scope}]`) + M.statusInstallSummary(man.version, (man.engines || [man.engine]).join(", "), model));
      console.log(M.statusProject(readPersonal(man.core).projectId ?? man.projectId ?? "—"));
      console.log(M.statusConfig(man.core));
      if (man.language || man.architecture) console.log(M.statusStack(man.language || "—", man.architecture || "—"));
      if (man.userLanguage) console.log(M.statusOutput(man.userLanguage));
      for (const d of man.skillsDirs || [man.skillsDir]) if (d) console.log(M.statusSkillsDir(d));
      console.log(M.statusSkills((man.skills || []).join(", ")));
      // O gate é respondido a partir do config + manifest, sem abrir o arquivo do agente.
      // A política de CADA intenção, da mesma fonte que a instalação usa. Reportar a do apelido
      // fazia o `status` responder sobre uma política diferente da que está no disco.
      const { policies } = readAgents(man.core);
      const ligadas = catalogo.INTENTS.filter((intent) => policies[intent].enabled);
      if (!ligadas.length) {
        console.log(M.statusGateOffLine);
      } else if ((man.agents || []).length) {
        console.log(M.statusGate((man.agents || []).join(" · ")));
        for (const intent of ligadas) {
          console.log(M.planAgentIntent(intent, catalogo.AGENTS[intent].agent));
          for (const engine of (man.engines || [man.engine]).filter(Boolean)) {
            if (engine === "custom") continue;
            console.log(`  ${linhaDoMotor(engine, policies[intent], M.statusGateEngineLine)}`);
          }
        }
      }
      const preambulo = readLawsPreamble(man.core);
      console.log(M.statusLawsLine(preambulo.enabled));
      console.log(M.statusInstalledAt(man.installedAt));
    }
  }
  const lockfile = readLockfile(repo);
  const plugins = Object.entries(lockfile?.skills || {});
  if (plugins.length) {
    // Plugin travado é instalação encontrada: sem isto o status listaria os plugins e logo
    // depois afirmaria "nenhuma instalação encontrada", saindo 1 num projeto que TEM algo.
    shown = true;
    console.log(M.statusPluginsTitle(LOCKFILE_NAME));
    for (const [name, entry] of plugins) {
      console.log(entry.replaces
        ? M.statusPluginItemReplacing(name, entry.version, entry.registry, entry.replaces)
        : M.statusPluginItem(name, entry.version, entry.registry));
    }
    // Divergência entre o contrato do time e ESTA máquina é reportada, nunca corrigida em
    // silêncio (RN-8): quem decide restaurar é o usuário.
    const alvos = installer.ENGINES.map((engine) => ({ engine, dir: installer.engineSkillsDir(engine, "project", repo) }));
    const ausentes = lockfileDiff(lockfile, installedPluginNames(lockfile, alvos)).missing;
    if (ausentes.length) {
      console.log(M.statusDivergenceTitle);
      for (const name of ausentes) console.log(M.statusDivergenceItem(name));
      console.log(M.statusDivergenceHint);
    }
  }
  if (!shown) { console.log(M.statusNone); return 1; }
  return 0;
}

// Caminhos absolutos para exibição: relativos ao repo no escopo project, absolutos no global.
const pathsForDisplay = (dirs, scope, repo) =>
  dirs.map((dir) => (scope === "project" ? path.relative(repo, dir) : dir)).join(" · ");

async function cmdUpdate(flags, positional) {
  const repo = positional[0] ? path.resolve(positional[0]) : projectRoot(process.cwd()).root;
  let scope = flags.scope;
  if (!scope) {
    // DT-7: o escopo sai da presença do manifesto no disco, não da leitura dele (que pode estar malformado).
    scope = installer.scopeByManifestPresence(repo);
  }
  // Passo 1 (DT-11): config inválida falha ANTES de qualquer escrita; o que a camada ignorou vai a stderr.
  const core = installer.coreDir(scope, repo);
  // Só o que o update CONSOME falha cedo: a política de agentes, que ele usa para gravar os arquivos
  // de agente. Chave alheia (ex.: `detectionMode`) não é lida. O update só grava no config a escolha
  // do runtime, e só quando a pessoa responde (DT-6); o resto do config ele não toca (X-17).
  readAgents(core);
  // DT-11: valor gravado invalido recusa ANTES de qualquer escrita; sobrescreve-lo viraria o padrao em silencio.
  refuseInvalidRuntimeVersioning({ scope, core, repo, M });
  const idlePolicy = readSessionPolicy(readConfig(core)).idleCompaction;
  const localFile = warnLayers(core, repo);

  // Passo 2: o plano. Nada é escrito até o `installer.update`.
  const lockfile = readLockfile(repo);
  // DT-8: o manifesto é lido e normalizado uma vez; a recusa sai pelo catch comum, antes de qualquer escrita.
  const read = installer.readPrior(scope, repo);
  const { state, prior: priorResolved, declarations, repairs } = installer.resolvePrior(read, {
    scope, repo, explicit: {}, command: installer.COMMAND.UPDATE,
  });
  const planned = installer.planUpdate(scope, repo, {
    replaced: replacedByEngine(lockfile), lockfile, projectId: flags.projectId || null,
    state, prior: priorResolved, declarations,
  });
  const { prior, entering, abandoned, orphans, migration } = planned;
  const relOf = (item) => (scope === "project" ? path.relative(repo, item.path) : item.path);
  const itens = installer.consentItems(planned);

  // Passo 3: o que muda, antes de qualquer pergunta. A migração de config abre a lista, antes de
  // qualquer linha de diferença (DT-11, passo 3).
  if (repairs.length) {
    console.log(M.manifestRepairTitle(MANIFEST_NAME));
    for (const reparo of repairs) console.log(renderText(M, problemText(reparo)));
  }
  if (migration.config) console.log(M.configMigrated(prior.version ?? "?", localFile));
  const destinoRuntime = pathsForDisplay([installer.runtimeDir(scope, repo)], scope, repo);
  if (migration.runtime === "copy") console.log(M.runtimeMigrated(prior.version ?? "?", destinoRuntime));
  else if (migration.runtime === "relocate") console.log(M.runtimeRelocated(prior.version ?? "?", destinoRuntime));
  const legado = planned.plan.legacyRuntime;
  if (legado.remove.length) console.log(M.legacyRuntimeToRemove(pathsForDisplay(legado.remove, scope, repo)));
  if (legado.keep.length) console.log(M.legacyRuntimeKept(pathsForDisplay(legado.keep, scope, repo)));
  // A entrante bloqueada por plugin não entra: sai desta linha e ganha a sua (X-26).
  const bloqueadas = new Set(planned.occupied.blocked.map((b) => b.name));
  for (const nome of entering.filter((n) => !bloqueadas.has(n))) console.log(M.updateSkillEntering(nome));
  for (const saindo of abandoned) console.log(M.updateSkillLeaving(M.removalReason(saindo.name, saindo.class)));
  for (const candidata of orphans.candidates) {
    const evidencia = candidata.class === "marked" ? M.orphanEvidenceMarked : M.orphanEvidenceDistributed;
    console.log(M.updateOrphanOffered(relOf(candidata), evidencia));
  }
  if (orphans.outOfReach.length) {
    console.log(M.updateOutOfReach(orphans.outOfReach.map((fora) => path.join(path.relative(repo, fora.dir), fora.name)).join(", ")));
  }
  for (const bloqueada of planned.occupied.blocked) console.log(M.enteringBlockedByPlugin(relOf(bloqueada), bloqueada.name));
  // D-13: o .gitignore também é convergido no update, só no escopo project e só sem o bloco gerenciado;
  // o plano o anuncia antes de perguntar ou gravar.
  const gitignorePlan = scope === "project" ? planGitignore(repo) : null;
  const precisaGitignore = Boolean(gitignorePlan) && gitignorePlan.state !== "present";
  if (precisaGitignore) console.log(M.planGitignore);
  // DT-6: a novidade, so no escopo project e com a escolha ainda nao gravada.
  const perguntaRuntime = scope === "project" && readRuntimeVersioning(core).state === "absent";
  if (perguntaRuntime) console.log(M.runtimeVersioningNew(bundle.readVersion()));
  // L-5: o evento de hook que será gravado é anunciado AQUI, por cálculo sem escrita (`planOwnedHooks`).
  const motoresReais = [...new Set(planned.plan.targets.map((t) => t.engine).filter((e) => installer.ENGINES.includes(e)))];
  const instrPlan = scope === "project" ? planInstructions(repo, { engines: motoresReais }) : SEM_INSTRUCOES;
  for (const { file } of instrPlan.offer) console.log(M.planInstructions(file));
  for (const { file, engine } of instrPlan.kept) console.log(M.instructionsKept(file, engine));
  for (const engine of motoresReais) {
    // L-10 (X-25): o comando que vai mudar também é anunciado antes de gravar.
    const previsto = planOwnedHooks(engine, repo, { command: runtimeCommand(scope, repo) });
    const arquivo = path.relative(repo, hookFilePath(engine, repo));
    for (const evento of previsto.added) console.log(M.hookEventToAdd(arquivo, evento));
    for (const evento of previsto.rewrite) console.log(M.hookCommandToRewrite(arquivo, evento));
  }

  // Passo 4: o núcleo enumera o que se pergunta (`consentItems`) e particiona a decisão (`partitionConsent`);
  // a borda só pergunta item a item, na ordem, com a mensagem de cada natureza.
  // "Posse vale sempre": a substituição de arquivo alheio usa o modo próprio, que não herda o `--yes`.
  const messageOf = ({ kind, item }) => (kind === "replace" ? M.confirmReplaceOne(relOf(item), item.name) : M.confirmRemoveOne(relOf(item)));
  const decisaoRemocao = await consentEach(CLACK, itens.filter(({ kind }) => kind !== "replace"), {
    mode: removalMode({ isTTY, yes: flags.yes }), msg: M, messageOf,
  });
  if (decisaoRemocao === CANCELLED) bail();
  const decisaoSubstituicao = await consentEach(CLACK, itens.filter(({ kind }) => kind === "replace"), {
    mode: replacementMode({ isTTY }), msg: M, messageOf,
  });
  if (decisaoSubstituicao === CANCELLED) bail();
  const decisao = { remove: [...decisaoRemocao.remove, ...decisaoSubstituicao.remove] };
  const part = installer.partitionConsent(planned, new Set(decisao.remove.map(({ item }) => item.path)));
  for (const recusada of part.declinedReplacements) console.log(M.enteringKeptNotOurs(relOf(recusada), recusada.name));

  // D-13: o .gitignore também é convergido no update, só no escopo project e só sem o bloco gerenciado.
  const decisaoGitignore = precisaGitignore
    ? await consentToGitignore(CLACK, { mode: removalMode({ isTTY, yes: flags.yes }), msg: M })
    : null;
  if (decisaoGitignore === CANCELLED) bail();
  const decisoesInstr = [];
  for (const item of instrPlan.offer) {
    const decisaoBloco = await consentToBlock(CLACK, { mode: removalMode({ isTTY, yes: flags.yes }), message: M.qInstructionsBlock(item.file) });
    if (decisaoBloco === CANCELLED) bail();
    decisoesInstr.push({ item, decisao: decisaoBloco });
  }
  const respostaRuntime = perguntaRuntime
    ? await askRuntimeVersioning(CLACK, { mode: removalMode({ isTTY, yes: flags.yes }), msg: M })
    : null;
  if (respostaRuntime === CANCELLED) bail();
  const escolhaRespondida = respostaRuntime?.source === "answered" ? respostaRuntime.value : null;

  // DT-6: a linha do plano e a do efeito, ANTES da escrita (LOG-1), calculadas sem escrever.
  const planoRuntime = scope === "project"
    ? installer.withRuntimeVersioning(planned.plan, escolhaRespondida)
    : null;
  const calculoRuntime = planoRuntime && runtimeEffectOf(planoRuntime);
  if (calculoRuntime) {
    const escolha = planoRuntime.runtimeVersioning;
    if (escolha.source !== "recorded") console.log(planRuntimeLine({ runtimeVersioning: escolha, M }));
    const { efeito, arquivoIgnore } = calculoRuntime;
    reportRuntimeIgnoreBefore({ effect: efeito, rel: arquivoIgnore, M, out: (t) => console.log(t) });
  }

  // Passo 5: execução. Só as abandonadas mantidas voltam ao manifesto (`mantidas`); órfã nunca esteve nele.
  const skipEntering = installer.skippedByConsent(planned, part);
  const res = installer.applyUpdate(planned, { aRemover: part.aRemover, mantidas: part.mantidas, skipEntering, runtimeVersioning: escolhaRespondida });
  if (res.removed.length) console.log(pc.dim(M.removedSkills(res.removed.map((alvo) => path.relative(repo, alvo)))));
  if (migration.runtime !== "none") console.log(pc.dim(M.runtimeWritten(pathsForDisplay([res.runtime.dir], scope, repo), res.runtime.files)));
  if (calculoRuntime) {
    const dim = (t) => console.log(pc.dim(t));
    reportRuntimeIgnoreAfter({ effect: calculoRuntime.efeito, rel: calculoRuntime.arquivoIgnore, M, out: dim });
    reportRuntimeChoice({ runtimeVersioning: planoRuntime.runtimeVersioning, M, out: dim });
  }
  if (res.legacyRuntimeRemoved.length) console.log(pc.dim(M.legacyRuntimeRemoved(pathsForDisplay(res.legacyRuntimeRemoved, scope, repo))));

  // DT-12: converge os hooks SEMPRE; só arquivo onde o MGR já tem entrada (sem entrada, nada é impresso).
  let confiancaCopilot = false;
  for (const engine of new Set(res.targets.map((t) => t.engine).filter((e) => installer.ENGINES.includes(e)))) {
    const sync = syncOwnedHooks(engine, repo, { command: runtimeCommand(scope, repo) });
    printIdleCompactionPolicy({ engine, repo, core, policy: idlePolicy, hooksOwned: sync.outcome === "synced", out: (t) => console.log(pc.dim(t)) });
    if (sync.outcome !== "synced") continue;
    const rel = path.relative(repo, sync.file);
    for (const evento of sync.added) console.log(pc.dim(M.hookEventAdded(rel, evento)));
    if (sync.rewritten.length) console.log(pc.dim(M.hookWritten(rel, sync.rewritten.join(" · "))));
    if (engine === "copilot" && sync.added.length) confiancaCopilot = true;
  }
  if (confiancaCopilot) console.log(M.hookCopilotTrust);
  if (decisaoGitignore === GITIGNORE_WRITE) console.log(pc.dim(M.gitignoreWritten(path.relative(repo, writeGitignoreBlock(repo)))));
  else if (decisaoGitignore === GITIGNORE_DECLINE) console.log(pc.dim(M.gitignoreDeclined(BLOCK_LINES.join(", "))));
  for (const { item, decisao: decisaoBloco } of decisoesInstr) {
    if (decisaoBloco === BLOCK_WRITE) {
      writeInstructionBlock(repo, item.engine);
      console.log(pc.dim(M.instructionsWritten(item.file)));
    } else if (decisaoBloco === BLOCK_DECLINE) console.log(pc.dim(M.instructionsDeclined(item.file)));
  }
  if (calculoRuntime) {
    const escolha = planoRuntime.runtimeVersioning;
    if (escolha.source === "answered" && escolha.value === "versioned") {
      for (const linha of gitignorePlan.teamIgnoredLines) console.log(pc.yellow(M.gitignoreTeamIgnored(linha)));
    }
  }
  if (res.migrated) console.log(pc.dim(M.updateMigrated));
  for (const ignorado of res.migrated?.ignored ?? []) console.log(M.uninstallPathIgnored(ignorado));
  console.log(pc.green(M.updateDone(scope, res.skills.length, res.targets.map((t) => t.dir).join(" · "))));

  // O `update` reescreve o frontmatter dos agentes a partir do config, e fazia isso em SILÊNCIO:
  // quem ajustava o modelo não via confirmação nenhuma de que pegou (ADR-0017). Só o que de fato
  // mudou é impresso — relatar o que ficou igual encheria a saída de linha sem informação.
  for (const mudanca of res.agentChanges || []) {
    if (!mudanca.before) { console.log(pc.dim(M.agentCreated(mudanca.agent, mudanca.engine))); continue; }
    for (const campo of ["model", "effort"]) {
      if (mudanca.before[campo] === mudanca.after[campo]) continue;
      console.log(M.agentChanged(mudanca.agent, mudanca.engine, campo, mudanca.before[campo], mudanca.after[campo]));
    }
  }

  if (readLockfile(repo)) {
    console.log(M.restoring(LOCKFILE_NAME));
    const restored = await restoreLockedPlugins(repo, res.targets, (message) => console.warn(message));
    if (restored) console.log(pc.green(M.restoreDone(restored.restored.length)));
  }

  // DT-8: a leitura do git fica no fim, depois de todas as escritas (inclusive o lockfile).
  if (calculoRuntime && planoRuntime.runtimeVersioning.value === "unversioned") {
    reportGitIndex({ repo, relDir: calculoRuntime.relRuntime, gitIndex: indexedFiles, M, info: (t) => console.log(pc.dim(t)), warn: (t) => console.log(pc.yellow(t)) });
  }

  // Passo 6: o exit sai do que ficou divergente. `keptAbandoned` exclui o que não tem mais fonte (já em
  // `res.semFonte`), para o nome não contar duas vezes.
  const semFonte = new Set(res.semFonte.map((x) => x.path));
  const { exit, divergent } = updateOutcome({
    keptAbandoned: part.mantidas.filter((x) => !semFonte.has(x.path)),
    keptOrphans: part.keptOrphans,
    keptNoSource: res.semFonte,
    keptEntering: skipEntering,
  });
  if (exit) console.log(pc.yellow(M.updateDivergent(bundle.readVersion(), divergent.join(", "))));
  return exit;
}

async function cmdUninstall(flags, positional) {
  const repo = path.resolve(positional[0] || ".");
  const scope = flags.scope || "project";
  // The checks run before any removal: a refusal (no installation, a refused manifest, or a managed
  // block with no closing line) leaves through the common catch, and the ignored paths are announced
  // before the confirmation.
  const plan = installer.planUninstall(scope, repo);
  if (scope === "project") planGitignore(repo);
  for (const item of plan.ignored) console.log(M.uninstallPathIgnored(item.path));
  const instrRemove = instructionsToRemove(repo, { scope, projectInstalled: Boolean(installer.detectPrior("project", repo)) });
  for (const { file } of instrRemove) console.log(M.instructionsToRemove(file));
  if (isTTY && !flags.yes) {
    const ok = await CLACK.confirm({ message: M.uninstallConfirm(scope), initialValue: false });
    if (p.isCancel(ok) || !ok) bail();
  }
  // The owned idleCompaction key goes before anything else: the ownership lives in .mgr-core, which the
  // uninstall removes, and the hook removal below can then delete a file the MGR created.
  const core = installer.coreDir(scope, repo);
  const idle = idleCompactionReporter(repo, (t) => console.log(pc.dim(t)));
  for (const result of uninstallIdleCompaction({ engines: installer.ENGINES, repo, coreDir: core, announce: idle.announce })) idle.report(result);
  const res = installer.uninstall(scope, repo);
  for (const r of res.removed) console.log(pc.dim(M.removedItem(r)));
  for (const engine of installer.ENGINES) {
    // Os eventos vêm do núcleo, como na escrita: remontá-los aqui duplicaria a regra de quais
    // eventos o método usa, que foi a reprovação do gate do bloco P1.
    const eventos = writtenEvents(engine).join(" · ");
    const file = removeHook(engine, repo);
    if (file) console.log(pc.dim(M.hookRemoved(path.relative(repo, file), eventos)));
  }
  if (scope === "project") {
    const gitignore = removeGitignoreBlock(repo);
    if (gitignore.outcome === "removed") console.log(pc.dim(M.gitignoreRemoved(path.relative(repo, gitignore.file))));
  }
  for (const { engine, file } of instrRemove) {
    const removed = removeInstructionBlock(repo, engine);
    if (removed.outcome === "removed") console.log(pc.dim(M.instructionsRemoved(file)));
  }
  console.log(pc.green(M.uninstalled));
  return 0;
}

function cmdBuild(flags) {
  const dest = path.resolve(flags.out || "dist/mgr-runtime");
  const names = buildRuntime(dest);
  console.log(M.buildDone(dest, names.join(", ")));
  return 0;
}

// `mgr audit` — a Camada 1 da defesa do ADR-0007, e o comparador que aquele ADR situou na Fase 2.
//
// A borda faz o que a §2.2 manda: despacha, formata e devolve exit code. A inferência, a comparação
// e a leitura das skills vivem em `src/plugins/audit.js` — e o `done_when` desta task proíbe o contrário.
//
// **Só `EXCEEDS` sai com 1.** O ADR-0007 manda "bloqueio ou warning forte" para "declarou X e
// detectou X+Y", e para "não declarou" manda CONFIRMAÇÃO OBRIGATÓRIA, que é exigência do fluxo de
// instalação e não falha de gate.
function cmdAudit(flags) {
  const resultados = audit.auditAll();
  const bloqueia = audit.blocks(resultados);

  if (flags.json) {
    console.log(JSON.stringify({
      schemaVersion: 1,
      classes: audit.CLASSES,
      blocks: bloqueia,
      skills: resultados,
    }, null, 2));
    return bloqueia ? 1 : 0;
  }

  const cor = { [audit.EXCEEDS]: pc.red, [audit.UNDECLARED]: pc.yellow, [audit.MATCHES]: pc.green };
  for (const { name, outcome, branch, inferred, declared, undeclared, findings } of resultados) {
    // O `branch` é nulo quando o arquivo não abre, então a mensagem é própria.
    if (outcome === audit.UNREADABLE) {
      console.log(`${pc.yellow("?")} ${M.auditSkillUnreadable(name)}`);
      continue;
    }
    if (branch === audit.NOTHING_TO_DECLARE) {
      console.log(`${pc.green("✓")} ${M.auditNothingToDeclare(name)}`);
      continue;
    }
    console.log(cor[branch](`• ${name} — ${branch}`));
    if (declared.length) console.log(M.auditDeclared(declared.join(", ")));
    // `inferred`, e não `undeclared`: este é o conjunto inferido, e o que sobra sai na linha abaixo.
    console.log(M.auditInferred(inferred.join(", ")));
    if (undeclared.length && undeclared.length !== inferred.length) {
      console.log(M.auditUndeclared(undeclared.join(", ")));
    }
    // O trecho e a linha de cada achado, porque quem julga é o humano e ele precisa do fato para
    // descartar um falso positivo em segundos. É o veto do ADR-0007 a prometer scanner que garante
    // segurança, virando forma de saída.
    for (const { capability, line, excerpt } of findings) {
      console.log(pc.dim(M.auditFindingLine(capability, line, excerpt)));
    }
  }

  console.log("");
  console.log(M.auditFooterInference);
  console.log(M.auditFooterNoAttestation);
  return bloqueia ? 1 : 0;
}

function cmdValidate() {
  let ok = true;
  for (const [name, problems] of Object.entries(validateAll())) {
    if (problems.length) {
      ok = false;
      console.log(pc.red(`✗ ${name}`));
      for (const pr of problems) console.log(`    - ${renderText(M, pr)}`);
    } else console.log(pc.green(`✓ ${name}`));
  }
  return ok ? 0 : 1;
}

async function main() {
  const [, , command, ...rest] = process.argv;
  const { flags, positional, unknownFlag, missingValue, seen } = parseArgs(rest, { engines: installer.ENGINES });
  // Refina o idioma da CLI: flag > manifesto (project > global) > locale (default acima).
  const semRepoPosicional = PLUGIN_COMMANDS.includes(command) || SUBCOMMAND_COMMANDS.includes(command);
  const repo = !semRepoPosicional && positional[0] ? path.resolve(positional[0]) : projectRoot(process.cwd()).root;
  // Manifesto corrompido não pode derrubar o processo ANTES do try: num hook, um stack trace no
  // stderr é exatamente o ruído no contexto do agente que a DT-8 do ADR-0018 quer impedir.
  // DT-4: `readUserLanguage` nunca lança e só olha o idioma; os outros campos não o apagam.
  const idiomaDe = (escopo) => {
    const lido = readUserLanguage(installer.coreDir(escopo, repo));
    return lido.state === "declared" ? lido.value : null;
  };
  const manifestLang = idiomaDe("project") || idiomaDe("global");
  idiomaDaSaida = flags.userLanguage || manifestLang || detectUserLanguage(process.env);
  M = getMessages(idiomaDaSaida);
  // DT-10: um dist/ gerado para outra versão do package.json ao lado não roda nenhum comando.
  const versaoBundle = bundle.buildVersion();
  if (versaoBundle !== null) {
    const versaoPacote = bundle.packageVersion();
    if (versaoPacote !== versaoBundle) {
      console.error(M.distVersionMismatch(versaoBundle, versaoPacote));
      return 1;
    }
  }
  if (unknownFlag) { console.error(M.unknownFlag(unknownFlag)); process.exit(1); }
  // Flag de valor sem valor: só no comando com entrada na tabela; sem entrada vale a mensagem do comando.
  if (missingValue && resolveEntry(PACKAGE_COMMANDS, command, positional, seen).state === "entry") {
    console.error(M.flagNeedsValue(missingValue));
    process.exit(1);
  }
  // ADR-0040: a flag conhecida que o comando não usa é recusada aqui, antes de qualquer escrita.
  const julgamento = checkFlags({ commands: PACKAGE_COMMANDS, command, positional, seen });
  if (!julgamento.ok) { console.error(M.flagNotAccepted(julgamento.flag, julgamento.entry, julgamento.acceptedBy)); process.exit(1); }
  try {
    switch (command) {
      case "install": return await cmdInstall(flags, positional);
      case "add": return await cmdAdd(flags, positional);
      case "remove": return cmdRemove(flags, positional);
      case "registry": return cmdRegistry(flags, positional);
      case "detect": return await cmdDetect(flags, positional);
      case "precompact": return await cmdPrecompact(flags);
      case "status": return cmdStatus(flags, positional);
      case "update": return await cmdUpdate(flags, positional);
      case "uninstall": return await cmdUninstall(flags, positional);
      case "build": return cmdBuild(flags);
      case "validate": return cmdValidate();
      case "audit": return cmdAudit(flags);
      case "doctor": return doctor({ ...commandIo(flags, positional), root: repo });
      case "sdd-check": return sddCheck({ ...commandIo(flags, positional), root: repo });
      case "spec": return cmdSpec(flags, positional);
      case "agents": return cmdAgents(flags, positional);
      case "origin": return cmdOrigin(flags, positional);
      case "review": return await cmdReview(flags, positional);
      case "runtime-versioning": return cmdRuntimeVersioning(flags, positional);
      case "tokens": return cmdTokens(flags, positional);
      case "list": return await cmdList(flags, positional);
      case "version": case "--version": case "-v":
        console.log(M.versionLine(bundle.readVersion())); return 0;
      case undefined: case "help": case "--help": case "-h":
        printBanner(M); process.stdout.write(M.help); return 0;
      default:
        console.error(M.unknownCommand(command)); process.stdout.write(M.help); return 1;
    }
  } catch (e) {
    console.error(pc.red(M.errorPrefix(renderError(M, e))));
    return 1;
  }
}

main().then((code) => process.exit(code ?? 0));
