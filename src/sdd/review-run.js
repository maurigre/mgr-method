// Execução conferida de uma revisão externa (spec da fatia revisor-externo, DT-5, DT-6, DT-9, DT-12):
// o núcleo decide e persiste, a cola só traduz código em mensagem e escreve o log. Mesmo desenho do
// `archive.js` (gate R1, INV-5): `planReview` lê o disco e o git (injetado) e devolve recusa ou o alvo;
// `judge*` classificam a saída da borda sem IO; `appendToProof` grava, como o `applyArchive`.
//
// Os hashes saem ANTES da chamada ao revisor e fixados no commit do HEAD daquele momento (R1-P1): um
// commit feito durante a revisão não pode entrar na prova como conteúdo revisado. Depois da chamada,
// `unchangedSince` confere que o HEAD e a árvore são os mesmos; se não forem, nada é gravado.
import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readFileSync, readlinkSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { readExternalReview, readInitials, readReviewConsent } from "../plugins/registry.js";
import { get as reviewerOf } from "../reviewers/index.js";
import { SPECS_DIR, artifactFiles, locate } from "./artifacts.js";
import {
  GUIDE_PATH, PROOF_FILE, REVIEW_REASONS, appendEntry, blobOids, buildPrompt, caminhoSeguro, checkCitations, classifyPaths, decodePaths,
  fileHashes, lastDecisive, nextRound, parseProof, reviewedPaths, staleFiles, validateResponse, worktreeDivergence,
} from "./external-review.js";

// A lista PERMITIDA de fontes do eixo Spec (DT-8): os artefatos da fatia, por `artifactFiles`.
const SPEC_SOURCES = Object.freeze(["02-prd.md", "03-spec.md"]);

const relativo = (repo, absoluto) => path.relative(repo, absoluto).split(path.sep).join("/");
const recusa = (code, dados = {}) => ({ outcome: "refused", code, ...dados });

// A fatia nomeada, ativa: a mesma pré-condição do `review external` e do `review waive` (QUAL-6).
function fatiaAtiva(repo, slug, flags) {
  if (slug === undefined || flags.all) return recusa(REVIEW_REASONS.needsSlug);
  const local = locate(repo, slug);
  if (local.state === "archived") return recusa(REVIEW_REASONS.archived, { slug });
  if (local.state !== "active") return recusa(REVIEW_REASONS.notFound, { slug });
  return { outcome: "active" };
}

// A prova de uma pasta de fatia (ativa ou arquivada), lida uma vez só para os quatro usos (QUAL-6).
// Ausente é só o arquivo que não existe; um diretório no lugar da prova ou um arquivo sem permissão é prova
// ilegível, com o código do erro, e nunca derruba o comando sem o motivo (R3-P3).
function lerProva(pasta, slug) {
  const proofPath = path.join(pasta, PROOF_FILE);
  if (!existsSync(proofPath)) return { proofPath, proof: parseProof(undefined, slug) };
  try {
    return { proofPath, proof: parseProof(readFileSync(proofPath, "utf8"), slug) };
  } catch (erro) {
    return { proofPath, proof: { state: "invalid", detail: erro.code ?? "read" } };
  }
}

// Sem escolha silenciosa: com mais de um candidato, `--reviewer` é obrigatório.
export function chooseReviewer(flags, candidatos) {
  if (flags.reviewer !== undefined) {
    return candidatos.includes(flags.reviewer)
      ? { ok: true, id: flags.reviewer }
      : { ok: false, code: REVIEW_REASONS.reviewerNotConfigured, id: flags.reviewer, ids: candidatos };
  }
  if (candidatos.length === 1) return { ok: true, id: candidatos[0] };
  return { ok: false, code: REVIEW_REASONS.reviewerAmbiguous, ids: candidatos };
}

// A RN-1 num lugar só: a funcionalidade vale quando o time a ligou. Usado pelo comando e, na 3b, pelo archive.
export const isEnabled = (config) => config.state === "configured" && config.enabled === true;

// Rodadas do fluxo (RN-19): passar disso é decisão humana, e a saída avisa ANTES de gastar a cota.
const RODADAS_DO_FLUXO = 2;

// Pré-condições na ordem da tabela do DT-9 (casos 1 a 5) e os hashes do HEAD: nada é chamado, nada é
// gravado. `git` é a borda injetada (subprocesso, TST-2).
export function planReview(repo, { slug, flags, coreDir, git }) {
  const fatia = fatiaAtiva(repo, slug, flags);
  if (fatia.outcome === "refused") return fatia;
  const config = readExternalReview(coreDir);
  if (!isEnabled(config)) return recusa(REVIEW_REASONS.disabled);
  const escolha = chooseReviewer(flags, config.reviewers);
  if (!escolha.ok) return recusa(escolha.code, { id: escolha.id, ids: escolha.ids });
  const reviewer = reviewerOf(escolha.id);
  if (readReviewConsent(coreDir, reviewer.id).state !== "given") {
    return recusa(REVIEW_REASONS.noConsent, { id: reviewer.id, provider: reviewer.provider });
  }
  if (!git.isRepo(repo)) return recusa(REVIEW_REASONS.notAGitRepo);
  if (flags.base === undefined) return recusa(REVIEW_REASONS.needsBase);
  const base = git.resolve(repo, flags.base);
  if (!base.found) return recusa(REVIEW_REASONS.baseUnknown, { ref: flags.base });
  const head = git.head(repo);
  const sujos = git.dirty(repo);
  if (!head.found || !sujos.ok) return recusa(REVIEW_REASONS.notAGitRepo);
  const sujosForaDaSpec = reviewedPaths(sujos.files);
  if (sujosForaDaSpec.length) return recusa(REVIEW_REASONS.dirtyWorktree, { paths: sujosForaDaSpec });
  const mudados = git.changedFiles(repo, base.commit);
  if (!mudados.ok) return recusa(REVIEW_REASONS.baseUnknown, { ref: flags.base });
  // O nome que não é UTF-8 não cabe na prova (R4-P2; resposta Q-1): recusado, nomeado como o git o mostra.
  // Só entre os caminhos revisados: um nome assim em `specs/`, que nunca é revisado, não recusa nada.
  const revisaveis = mudados.files.filter((nome) => reviewedPaths([nome.toString("utf8")]).length > 0);
  const nomes = decodePaths(revisaveis);
  if (nomes.notUtf8.length) return recusa(REVIEW_REASONS.pathNotUtf8, { paths: nomes.notUtf8 });
  const paths = reviewedPaths(nomes.paths);
  // O caminho vem do git, que é de fora (SEC-2): validado antes de compor o caminho local da leitura.
  const inseguros = paths.filter((caminho) => !caminhoSeguro(caminho));
  if (inseguros.length) return recusa(REVIEW_REASONS.pathUnsafe, { paths: inseguros.map((caminho) => JSON.stringify(caminho)) });
  if (paths.length === 0) return recusa(REVIEW_REASONS.emptyDiff, { ref: flags.base });
  // O pedido ao revisor lista um caminho por linha (`buildPrompt`): caminho com quebra de linha
  // confundiria a lista (R1-P2). Recusado antes de qualquer chamada.
  const comQuebra = paths.filter((caminho) => caminho.includes("\n"));
  if (comQuebra.length) return recusa(REVIEW_REASONS.pathWithNewline, { paths: comQuebra.map((caminho) => JSON.stringify(caminho)) });
  const { proofPath, proof } = lerProva(path.join(repo, SPECS_DIR, slug), slug);
  if (proof.state === "invalid") return recusa(REVIEW_REASONS.proofUnreadable, { file: relativo(repo, proofPath), detail: proof.detail });
  const lidos = lerNoCommit(repo, head.commit, paths, git);
  if (!lidos.ok) return recusa(REVIEW_REASONS.notAGitRepo);
  // A cópia local tem de ser a do commit, byte a byte (R4-P3): o índice pode esconder a edição do `status`.
  const divergentes = worktreeDivergence(lidos.classified, lidos.objects, leiturasLocais(repo, lidos.classified, git));
  if (divergentes.length) return recusa(REVIEW_REASONS.worktreeDiffers, { paths: divergentes });
  const specSources = SPEC_SOURCES.flatMap((nome) => artifactFiles(repo, slug, nome))
    .map((absoluto) => ({ path: relativo(repo, absoluto), text: readFileSync(absoluto, "utf8") }));
  const guia = path.join(repo, GUIDE_PATH);
  const round = nextRound(proof);
  return {
    outcome: "ready", slug, reviewer, options: config.options[reviewer.id] ?? {},
    base: { ref: flags.base, commit: base.commit }, head: head.commit, paths, files: fileHashes(lidos.classified, lidos.objects),
    classified: lidos.classified, objects: lidos.objects,
    proofPath, proof, round, beyondFlow: round > RODADAS_DO_FLUXO, specSources,
    guide: existsSync(guia) ? { present: true, text: readFileSync(guia, "utf8") } : { present: false },
  };
}

// O pedido ao revisor para este alvo: a base vai pelo commit, e não pela ref, que pode andar.
export const promptFor = (plano, language) => buildPrompt({
  slug: plano.slug, base: plano.base.commit, files: plano.paths, specSources: plano.specSources.map((fonte) => fonte.path), language,
});

// As duas falhas comuns às três chamadas: binário ausente e processo que não iniciou.
export function judgeCall(resultado) {
  if (resultado.outcome === "not-found") return { ok: false, code: REVIEW_REASONS.notInstalled };
  if (resultado.outcome !== "exited") {
    return { ok: false, code: REVIEW_REASONS.reviewerFailed, status: `${resultado.outcome} (${resultado.code})`, detail: "" };
  }
  return { ok: true };
}

export function judgeVersion(reviewer, resultado) {
  const lida = resultado.status === 0 ? reviewer.versionFrom(resultado.stdout) : { found: false };
  return lida.found
    ? { ok: true, version: lida.version }
    : { ok: false, code: REVIEW_REASONS.reviewerFailed, status: String(resultado.status), detail: resultado.stderr };
}

export function judgeLogin(reviewer, resultado) {
  return reviewer.isLoggedIn(resultado)
    ? { ok: true }
    : { ok: false, code: REVIEW_REASONS.notLoggedIn, detail: `${resultado.stdout}${resultado.stderr}`.trim() };
}

function lerResposta(resultado) {
  if (!resultado.lastMessage.present) return { ok: false, field: "output-last-message" };
  try {
    return validateResponse(JSON.parse(resultado.lastMessage.text));
  } catch {
    return { ok: false, field: "json" };
  }
}

// A saída do `exec` (casos 8 a 10). A mensagem original repete o stderr e as linhas cruas dos eventos
// de falha do fluxo (a documentação não dá os campos deles).
// Ordem da DT-6: status, formato da resposta, eixo Spec sem fonte, sessão. Sem PRD nem spec, o pedido
// manda o revisor se abster no eixo Spec (R4-P5; resposta 6): declarar `reviewed` é resposta fora do
// formato, e a prova nunca diz que revisou o que não havia para revisar.
export function judgeExec(reviewer, resultado, specSources) {
  if (resultado.status !== 0) {
    const original = [resultado.stderr.trim(), ...reviewer.failureEventsFrom(resultado.stdout)].filter((linha) => linha !== "").join("\n");
    return { ok: false, code: REVIEW_REASONS.reviewerFailed, status: String(resultado.status), detail: original };
  }
  const resposta = lerResposta(resultado);
  if (!resposta.ok) return { ok: false, code: REVIEW_REASONS.responseInvalid, field: resposta.field };
  if (specSources.length === 0 && resposta.response.specAxis === "reviewed") {
    return { ok: false, code: REVIEW_REASONS.responseInvalid, field: "$.specAxis" };
  }
  const sessao = reviewer.sessionFrom(resultado.stdout);
  if (!sessao.found) return { ok: false, code: REVIEW_REASONS.sessionMissing };
  return { ok: true, response: resposta.response, session: sessao.session };
}

// Depois da chamada: o HEAD e a árvore têm de ser os do plano, senão o revisor pode ter lido outra
// coisa e nada é gravado (nem revisão, nem falha: o revisor não falhou).
export function unchangedSince(repo, plano, git) {
  const head = git.head(repo);
  const sujos = git.dirty(repo);
  if (!head.found || !sujos.ok || head.commit !== plano.head || reviewedPaths(sujos.files).length) {
    return { ok: false, code: REVIEW_REASONS.changedDuringReview };
  }
  // A mesma conferência byte a byte de antes da chamada (RN-6): pega a edição que o índice esconde.
  if (worktreeDivergence(plano.classified, plano.objects, leiturasLocais(repo, plano.classified, git)).length) {
    return { ok: false, code: REVIEW_REASONS.changedDuringReview };
  }
  return { ok: true };
}

// A espécie e o conteúdo de cada caminho no commit dado, pela árvore e pelos oids (R4-P1).
function lerNoCommit(repo, commit, paths, git, opcoes = {}) {
  const arvore = git.treeAt(repo, commit);
  if (!arvore.ok) return { ok: false };
  const especies = classifyPaths(paths, arvore.entries, opcoes);
  if (!especies.ok) return { ok: false };
  const { classified } = especies;
  const objetos = git.objects(repo, blobOids(classified));
  // Um blob da árvore que o git não devolve, ou devolve com outro tipo, é falha alta (DT-2): nunca hash
  // de conteúdo vazio ou de outro objeto no lugar dele.
  if (!objetos.ok || objetos.objects.some((objeto) => !objeto.found || objeto.type !== "blob")) return { ok: false };
  return { ok: true, classified, objects: objetos.objects };
}

// Uma consulta ao disco que pode perder a corrida com a troca de um componente do caminho: ENOENT,
// ENOTDIR, ELOOP e EINVAL viram `null` (o caminho mudou, o que diverge); qualquer outro erro sobe.
const MUDOU = new Set(["ENOENT", "ENOTDIR", "ELOOP", "EINVAL"]);
// A lookup the process has no permission for (R7-P1): the equality cannot be confirmed, so it diverges
// as `unreadable` instead of ending the review with an exception.
export const ACCESS_DENIED = Symbol("access-denied");
const DENIED = new Set(["EACCES", "EPERM"]);
export function seNaoMudou(consulta) {
  try {
    return consulta();
  } catch (error) {
    if (MUDOU.has(error.code)) return null;
    if (DENIED.has(error.code)) return ACCESS_DENIED;
    throw error;
  }
}

// Os ancestrais do caminho na cópia local: `clear` com a identidade (dispositivo e inode) de cada um,
// `absent` (algum não existe) ou `blocked` (algum é link, arquivo ou mudou no meio). Nada além deles é
// consultado antes desta resposta.
export function ancestrais(repo, caminho) {
  const partes = caminho.split("/");
  const ids = [];
  for (let fim = 1; fim < partes.length; fim += 1) {
    const ancestral = seNaoMudou(() => lstatSync(path.join(repo, ...partes.slice(0, fim)), { throwIfNoEntry: false }));
    if (ancestral === ACCESS_DENIED) return { state: "denied" };
    if (ancestral === undefined) return { state: "absent" };
    if (ancestral === null || !ancestral.isDirectory()) return { state: "blocked" };
    ids.push(`${ancestral.dev}:${ancestral.ino}`);
  }
  return { state: "clear", ids };
}

// Os mesmos ancestrais de antes, pela identidade: um ancestral trocado por OUTRO diretório não passa (R5-P1).
const mesmosAncestrais = (antes, repo, caminho) => {
  const depois = ancestrais(repo, caminho);
  return depois.state === "clear" && depois.ids.join("/") === antes.ids.join("/");
};

// A cópia local de um caminho, sem seguir link em nenhum componente (DT-5; SEC-2): se um ancestral não
// existe ou não é diretório de verdade, o caminho não existe na cópia local e nada é lido fora do
// repositório. Arquivo pelos bytes, link pelo alvo em bytes; um componente que muda no meio diverge.
export function lerCopiaLocal(repo, caminho) {
  const antes = ancestrais(repo, caminho);
  if (antes.state === "denied") return { kind: "unreadable" };
  if (antes.state !== "clear") return { kind: "absent" };
  const absoluto = path.join(repo, caminho);
  const estado = seNaoMudou(() => lstatSync(absoluto, { throwIfNoEntry: false }));
  if (estado === ACCESS_DENIED) return { kind: "unreadable" };
  if (estado === null) return { kind: "other" };
  if (estado === undefined) return { kind: "absent" };
  if (estado.isSymbolicLink()) {
    const alvo = seNaoMudou(() => readlinkSync(absoluto, { encoding: "buffer" }));
    if (alvo === ACCESS_DENIED) return { kind: "unreadable" };
    return alvo !== null && mesmosAncestrais(antes, repo, caminho) ? { kind: "link", content: alvo } : { kind: "other" };
  }
  if (estado.isFile()) return lerArquivoSemSeguir(repo, caminho, absoluto, estado, antes);
  return estado.isDirectory() ? { kind: "directory" } : { kind: "other" };
}

// Lê o arquivo pelo descritor aberto com `O_NOFOLLOW` e `O_NONBLOCK` (uma FIFO posta no lugar não trava a
// abertura), confere que é o mesmo do `lstat` (dispositivo e inode) e, depois da leitura, que o caminho
// ainda é esse arquivo e que os ancestrais são os mesmos de antes, pela identidade (SEC-2; R6-P1): um
// componente trocado no intervalo vira `other`, que diverge. Limite declarado: a API `fs` do Node 22 não
// tem abertura ancorada no diretório (`openat`, medido: `typeof fs.openat` é `undefined`), então um
// ancestral trocado e destrocado entre as duas conferências não é detectado.
export function lerArquivoSemSeguir(repo, caminho, absoluto, estado, antes) {
  const descritor = seNaoMudou(() => openSync(absoluto, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK));
  if (descritor === ACCESS_DENIED) return { kind: "unreadable" };
  if (descritor === null) return { kind: "other" };
  try {
    const aberto = fstatSync(descritor);
    if (!aberto.isFile() || aberto.dev !== estado.dev || aberto.ino !== estado.ino) return { kind: "other" };
    const content = readFileSync(descritor);
    const depois = seNaoMudou(() => lstatSync(absoluto, { throwIfNoEntry: false }));
    const mesmoArquivo = depois?.isFile() === true && depois.dev === estado.dev && depois.ino === estado.ino;
    return mesmoArquivo && mesmosAncestrais(antes, repo, caminho) ? { kind: "file", content } : { kind: "other" };
  } finally {
    closeSync(descritor);
  }
}

// O checkout de um submódulo (DT-5): o git, rodado na pasta, diz a raiz e o commit. As duas raízes
// aceitas são calculadas daqui, a partir do repositório e do caminho já validado, e a do git é comparada
// a elas como texto, sem consultar o disco nela (R5-S1): a pasta = checkout; o repositório pai = não
// inicializado (Q-3; medido: ali o `rev-parse` sobe até o pai); outra raiz ou falha do git = ilegível,
// que diverge. Antes do git (SEC-2), a pasta e cada ancestral têm de ser diretórios de verdade. Pasta
// ausente, com o caminho livre (checkout esparso, por exemplo), é não inicializado: o revisor só vê o
// ponteiro (Q-3).
function lerSubmodulo(repo, caminho, git) {
  const livre = ancestrais(repo, caminho);
  if (livre.state === "blocked" || livre.state === "denied") return { kind: "unreadable" };
  if (livre.state === "absent") return { kind: "uninitialized" };
  const pasta = seNaoMudou(() => lstatSync(path.join(repo, caminho), { throwIfNoEntry: false }));
  if (pasta === undefined) return { kind: "uninitialized" };
  if (pasta === null || pasta === ACCESS_DENIED || !pasta.isDirectory()) return { kind: "unreadable" };
  const lido = git.submoduleHead(repo, caminho);
  if (!lido.ok) return { kind: "unreadable" };
  const raizDoRepo = realpathSync(repo);
  if (lido.toplevel === path.join(raizDoRepo, caminho)) return { kind: "checkout", commit: lido.commit };
  return lido.toplevel === raizDoRepo ? { kind: "uninitialized" } : { kind: "unreadable" };
}

const leiturasLocais = (repo, classificados, git) => new Map(classificados.map((item) => [item.path,
  item.state === "submodule" ? lerSubmodulo(repo, item.path, git) : lerCopiaLocal(repo, item.path)]));

export const failureEntry = (plano, code, at) => ({ kind: "failure", round: plano.round, reviewer: plano.reviewer.id, at, code });

// A falha do revisor só vira entrada da prova com o HEAD e a árvore iguais aos do plano (R4-S2; DT-7):
// com a árvore mudada, nada é gravado, nem a falha, e ela deixa de ser base para uma dispensa.
export function failureOutcome(repo, plano, git, falha, at) {
  if (!unchangedSince(repo, plano, git).ok) return { outcome: "changed" };
  return { outcome: "record", entry: failureEntry(plano, falha.code, at) };
}

export function reviewEntry(plano, { version, session, response, at, language }) {
  const checked = checkCitations(response, { guide: plano.guide, specSources: plano.specSources, round: plano.round });
  const { model, effort } = plano.options;
  const entry = {
    kind: "review", round: plano.round, reviewer: plano.reviewer.id, provider: plano.reviewer.provider, version, session, at,
    language, base: plano.base.ref, baseCommit: plano.base.commit, head: plano.head,
    ...(model === undefined ? {} : { model }), ...(effort === undefined ? {} : { effort }),
    files: plano.files, specAxis: checked.specAxis, findings: checked.findings, suggestions: checked.suggestions,
  };
  return { entry, checked };
}

// Grava a entrada sem apagar as anteriores. Devolve o caminho relativo, para a cola o mostrar.
export function appendToProof(repo, plano, entry) {
  const prova = appendEntry(plano.proof, plano.slug, entry);
  writeFileSync(plano.proofPath, JSON.stringify(prova, null, 2) + "\n", "utf8");
  return relativo(repo, plano.proofPath);
}

export const proofFileOf = (repo, plano) => relativo(repo, plano.proofPath);

// A 4ª condição do `spec archive` (spec DT-13; RN-6, RN-7), como FATO para o `decide` do archive. Com a
// funcionalidade desligada devolve `off` sem ler a prova e sem chamar o git (RN-5): a saída do archive
// fica a de sempre. Ligada, julga pela última entrada decisiva da prova (`review` ou `waiver`); a
// `failure` não é prova. A revisão vale se os arquivos dela estão iguais no HEAD de agora (resposta 2).
export function archiveReviewFact(repo, slug, { coreDir, git }) {
  const config = readExternalReview(coreDir);
  if (!isEnabled(config)) return { state: "off" };
  const { proof } = lerProva(path.join(repo, SPECS_DIR, slug), slug);
  if (proof.state === "invalid") return { state: "invalid", detail: proof.detail };
  const decisiva = proof.state === "valid" ? lastDecisive(proof.proof) : { found: false };
  if (!decisiva.found) {
    const consent = config.reviewers.every((id) => readReviewConsent(coreDir, id).state === "given") ? "given" : "absent";
    return { state: "missing", consent };
  }
  const entrada = decisiva.entry;
  if (entrada.kind === "waiver") return { state: "waived", by: entrada.by, at: entrada.at, reason: entrada.reason };
  if (!config.reviewers.includes(entrada.reviewer)) return { state: "reviewer-not-configured", reviewer: entrada.reviewer, reviewers: config.reviewers };
  if (git === undefined || !git.isRepo(repo)) return { state: "unverifiable" };
  const head = git.head(repo);
  if (!head.found) return { state: "unverifiable" };
  const atuais = lerNoCommit(repo, head.commit, entrada.files.map((arquivo) => arquivo.path), git, { lossy: true });
  if (!atuais.ok) return { state: "unverifiable" };
  const mudados = staleFiles(entrada.files, fileHashes(atuais.classified, atuais.objects));
  return mudados.length ? { state: "stale", paths: mudados } : { state: "ok" };
}

// A dispensa de uma fatia (para a marca do `spec status --archived`). Sem prova, ou prova que não termina
// em dispensa, é `{ waived: false }`: projeto sem a funcionalidade não ganha campo nenhum (DT-11).
export function waiverOf(dir, slug) {
  const { proof } = lerProva(dir, slug);
  if (proof.state !== "valid") return { waived: false };
  const decisiva = lastDecisive(proof.proof);
  return decisiva.found && decisiva.entry.kind === "waiver" ? { waived: true } : { waived: false };
}

// A dispensa (DT-11; resposta 3c): só humana, com motivo, e só depois de uma falha DO REVISOR registrada
// como última entrada; não é atalho para quem não quer revisar. `by` são as iniciais da camada pessoal.
export function planWaiver(repo, { slug, flags, coreDir }) {
  const fatia = fatiaAtiva(repo, slug, flags);
  if (fatia.outcome === "refused") return fatia.code === REVIEW_REASONS.needsSlug ? recusa(REVIEW_REASONS.waiveNeedsSlug) : fatia;
  const reason = flags.reason;
  if (typeof reason !== "string" || reason.trim() === "") return recusa(REVIEW_REASONS.waiveNeedsReason);
  const iniciais = readInitials(coreDir);
  if (iniciais.state !== "recorded") return recusa(REVIEW_REASONS.waiveNeedsInitials);
  const { proofPath, proof } = lerProva(path.join(repo, SPECS_DIR, slug), slug);
  if (proof.state === "invalid") return recusa(REVIEW_REASONS.proofUnreadable, { file: relativo(repo, proofPath), detail: proof.detail });
  const ultima = proof.state === "valid" ? proof.proof.entries.at(-1) : undefined;
  if (ultima?.kind !== "failure") return recusa(REVIEW_REASONS.waiveNeedsFailure, { slug });
  return { outcome: "ready", slug, proofPath, proof, by: iniciais.initials, reason: reason.trim(), failure: ultima.code };
}

export const waiverEntry = (plano, at) => ({ kind: "waiver", by: plano.by, at, reason: plano.reason, failure: plano.failure });
