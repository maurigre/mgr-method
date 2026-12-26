// Hook de início de sessão por motor (ADR-0009). O gatilho é da plataforma; a detecção
// continua no CLI. A matriz foi verificada por EXPERIMENTO em 2026-08-25 — hook criado, sessão real
// aberta em cada CLI, agente interrogado sobre o que recebeu.
//
// ONDE ELA MORA AGORA: no descritor de cada motor, em `src/engines/` (ADR-0018). Arquivo, nome do
// evento, forma da entrada e envelope são DADO. Este módulo ficou com o comportamento — prova de
// posse, idempotência e remoção que preserva entrada alheia — e não sabe mais o nome de motor
// nenhum. Um motor novo é um arquivo em `src/engines/`, sem tocar aqui.
//
// Sempre project-local e não commitado: hook global rodaria em toda sessão de todo projeto,
// inclusive nos que não usam o MGR. E arquivo commitado mudaria o comportamento do agente
// para quem clonasse — as duas plataformas protegem justamente esse caso.
//
// O arquivo é do USUÁRIO, não do MGR: aqui só se toca a própria entrada, identificada pelo
// marcador. Nunca há reescrita do todo. É a mesma prova de posse que o `remove` de plugin usa.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { get as engineDescriptor, ids as engineIds } from "../engines/index.js";
import { RUNTIME_ENTRY } from "../core/catalog.js";
import { runtimeDir } from "./installer.js";
import { UsageError } from "../core/errors.js";
import {
  LOCAL_CONFIG_NAME, readIdleCompactionOwnership, writeIdleCompactionOwnership,
} from "../plugins/registry.js";

export const runtimeCommand = (scope, root) => `node "${path.join(runtimeDir(scope, root), ...RUNTIME_ENTRY)}"`;

// Comentário de shell inerte que torna a entrada do MGR inequívoca no arquivo do usuário.
export const HOOK_MARKER = "mgr-session-hook";

// The one builder of every MGR hook command: `<runtime> <subcommand> --hook <engine> # <marker>`. The four
// events differ only in the subcommand, so the shape lives here once. `subcommandOf` reads this same
// shape back: change both together.
const hookCommandOf = (subcommand) => (command, engine) =>
  `${command} ${subcommand} --hook ${engine} # ${HOOK_MARKER}`;

export const hookCommand = hookCommandOf("detect");
const precompactCommand = hookCommandOf("precompact");
const resumeCommand = hookCommandOf("resume-notice");
const preCommissionCommand = hookCommandOf("handoff-guard");

// O QUE cada motor quer vem do descritor (ADR-0018); o COMO continua aqui. Antes desta troca o
// módulo carregava dois mapas e um `if` por nome de motor, e acrescentar o segundo evento dobraria
// essa ramificação — é a dívida que o ADR-0010 nomeou e adiou.
//
// A recusa de motor desconhecido continua DESTE módulo, e de propósito: a mensagem diz em que
// operação o motor inválido apareceu, que é o que o usuário precisa para achar o erro. Isso não é
// ramificar por nome de motor — a lista vem de `engineIds()`, e não há literal de motor aqui.
const descritor = (engine) => {
  if (!engineIds().includes(engine)) {
    throw new UsageError("invalidSessionHookEngine", [engine, engineIds()]);
  }
  return engineDescriptor(engine);
};

const isOurs = (entry) => JSON.stringify(entry).includes(HOOK_MARKER);

const readSettings = (file) => {
  if (!existsSync(file)) return {};
  let settings;
  try {
    settings = JSON.parse(readFileSync(file, "utf8"));
  } catch (cause) {
    throw new UsageError("fileNotJson", [file], { cause });
  }
  if (settings === null || typeof settings !== "object" || Array.isArray(settings)) {
    throw new UsageError("fileNotObject", [file]);
  }
  return settings;
};

const writeSettings = (file, settings) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(settings, null, 2) + "\n", "utf8");
  return file;
};

export const hookFilePath = (engine, repo) => path.join(repo, ...descritor(engine).hookFile);

/**
 * The events the MGR writes, each with its command. Four events are considered, each with a fixed
 * subcommand:
 *   - `sessionStart` -> `detect`: always written.
 *   - `sessionResume` -> `resume-notice`: only where the engine declares the event.
 *   - compaction (`motor.compaction.event`) -> `precompact`: only where the engine declares it.
 *   - `preCommission` -> `handoff-guard`: only where the engine declares the event.
 * An engine that does not declare an event gets no entry for it: writing a hook on an event that does
 * not exist is writing into the user's configuration file for nothing.
 *
 * It takes the DESCRIPTOR, not the id, for the same reason that separated `decideFor` from `decide`:
 * the state "engine with no compaction event" (which antigravity and deep code will have) must be
 * assertable with a descriptor built by hand, instead of waiting for the first engine of that kind to
 * arrive. Resolving by id would make that branch unreachable, because an id only exists once registered.
 */
export const eventsFor = (motor, engine, command) => {
  const entradas = [{
    event: motor.hookEvents.sessionStart,
    matcher: motor.hookMatchers.sessionStart,
    timeout: motor.hookTimeouts.sessionStart,
    command: hookCommand(command, engine),
  }];
  if (motor.hookEvents.sessionResume) {
    entradas.push({
      event: motor.hookEvents.sessionResume,
      matcher: motor.hookMatchers.sessionResume,
      timeout: motor.hookTimeouts.sessionResume,
      command: resumeCommand(command, engine),
    });
  }
  if (motor.compaction.event) {
    entradas.push({
      event: motor.compaction.event,
      matcher: motor.hookMatchers.preCompact,
      timeout: motor.hookTimeouts.preCompact,
      command: precompactCommand(command, engine),
    });
  }
  if (motor.hookEvents.preCommission) {
    entradas.push({
      event: motor.hookEvents.preCommission,
      matcher: motor.hookMatchers.preCommission,
      timeout: motor.hookTimeouts.preCommission,
      command: preCommissionCommand(command, engine),
    });
  }
  return entradas;
};

const eventosDe = (engine, command) => eventsFor(descritor(engine), engine, command);

const unique = (list) => [...new Set(list)];

// Os eventos que o MGR grava neste motor, para a borda ANUNCIAR o que vai escrever. Sai daqui, e
// não da borda remontando a regra, porque quem sabe quais eventos o método usa é este módulo.
export const writtenEvents = (engine) => unique(eventosDe(engine, "").map(({ event }) => event));

const subcommandOf = (text) => /(\S+) --hook/.exec(text)?.[1];

// Two MGR entries can share one event (SessionStart: startup and resume|fork). Ownership stays the
// marker, and only then does the matcher tell the entries apart. When the user edited a matcher so
// that it equals none of the slots' matchers, the subcommand of the entry's command attributes it
// (the first slot when even that matches none), so a marked entry is never orphaned.
const isOwnerOf = (slots, slot, entry) => {
  if (!isOurs(entry)) return false;
  const sameEvent = slots.filter(({ event }) => event === slot.event);
  if (sameEvent.length < 2) return true;
  const matcher = entry.matcher ?? null;
  if (sameEvent.some((other) => (other.matcher ?? null) === matcher)) return (slot.matcher ?? null) === matcher;
  const subcommand = subcommandOf(JSON.stringify(entry));
  const target = sameEvent.find((other) => subcommandOf(other.command) === subcommand) ?? sameEvent[0];
  return target === slot;
};

const hasOwner = (slots, slot, hooks) =>
  Array.isArray(hooks?.[slot.event]) && hooks[slot.event].some((entry) => isOwnerOf(slots, slot, entry));

// Instala os hooks do motor. Idempotente: a entrada do MGR é substituída, nunca duplicada.
export function writeHook(engine, repo, { command }) {
  const motor = descritor(engine);
  const file = hookFilePath(engine, repo);
  const settings = readSettings(file);

  const hooks = { ...settings.hooks };
  const slots = eventosDe(engine, command);
  for (const slot of slots) {
    const { event, matcher, timeout, command: slotCommand } = slot;
    const kept = (hooks[event] || []).filter((entry) => !isOwnerOf(slots, slot, entry));
    hooks[event] = [...kept, motor.hookEntry(slotCommand, matcher, timeout)];
  }

  const atualizado = { ...settings, hooks };
  // O envelope é exigência da plataforma (hoje só o Copilot tem um); cada chave dele só é
  // acrescentada se o arquivo ainda não a tiver, para não sobrescrever a escolha de quem já usava o
  // arquivo.
  for (const [chave, valor] of Object.entries(motor.hookEnvelope ?? {})) {
    if (atualizado[chave] === undefined) atualizado[chave] = valor;
  }
  return writeSettings(file, atualizado);
}

// Substitui por `novo` toda string que carrega o marcador do MGR, em qualquer profundidade da entrada.
function trocar(valor, novo) {
  if (typeof valor === "string") return valor.includes(HOOK_MARKER) ? novo : valor;
  if (Array.isArray(valor)) return valor.map((item) => trocar(item, novo));
  if (valor && typeof valor === "object") {
    return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, trocar(v, novo)]));
  }
  return valor;
}

// Troca o comando das entradas do MGR que JÁ existem, e só dele (DT-13): matcher, timeout e
// envelope da própria entrada ficam, entrada alheia fica byte a byte, e evento ausente NÃO é criado
// (gravar evento novo é F2). A posse é provada pelo marcador, como no `removeHook`. Devolve o arquivo
// e os eventos reescritos, para a borda anunciar sem remontar a regra de posse.
export function rewriteOwnedHooks(engine, repo, { command }) {
  const file = hookFilePath(engine, repo);
  if (!existsSync(file)) return null;

  const settings = readSettings(file);
  const hooks = { ...settings.hooks };
  const events = [];
  const slots = eventosDe(engine, command);
  for (const slot of slots) {
    const { event, command: slotCommand } = slot;
    if (!hasOwner(slots, slot, hooks)) continue;
    hooks[event] = hooks[event].map((entry) => (isOwnerOf(slots, slot, entry) ? trocar(entry, slotCommand) : entry));
    events.push(event);
  }
  if (!events.length) return null;
  return { file: writeSettings(file, { ...settings, hooks }), events: unique(events) };
}

// The slots the MGR writes for this engine that the file ALREADY holds from the MGR. It is the ownership
// proof of `update` (DT-12): empty means "the MGR installed no hook here" (e.g. `--no-hooks`).
const ownedSlots = (engine, settings) => {
  const slots = eventosDe(engine, "");
  return slots.filter((slot) => hasOwner(slots, slot, settings.hooks));
};

// CÁLCULO PURO (L-5, X-25): o que o `syncOwnedHooks` faria, sem escrever nada, para o plano do `update`
// anunciar ANTES de gravar. `added` são os eventos que seriam acrescentados; `rewrite`, os eventos com
// entrada do MGR cujo comando vai MUDAR para `command` (vazio se `command` faltar). Sem arquivo ou sem
// entrada do MGR, nada a fazer.
export function planOwnedHooks(engine, repo, { command } = {}) {
  const file = hookFilePath(engine, repo);
  if (!existsSync(file)) return { added: [], rewrite: [] };
  const settings = readSettings(file);
  const owned = ownedSlots(engine, settings);
  if (!owned.length) return { added: [], rewrite: [] };
  const slots = eventosDe(engine, command ?? "");
  const rewrite = command === undefined ? [] : slots
    .filter((slot) => hasOwner(slots, slot, settings.hooks))
    .filter((slot) => settings.hooks[slot.event]
      .some((entry) => isOwnerOf(slots, slot, entry)
        && JSON.stringify(trocar(entry, slot.command)) !== JSON.stringify(entry)))
    .map(({ event }) => event);
  const added = slots.filter((slot) => !hasOwner(slots, slot, settings.hooks)).map(({ event }) => event);
  return { added: unique(added), rewrite: unique(rewrite) };
}

// Converge os hooks do `update` (DT-12): só mexe em arquivo onde o MGR já tem entrada. Reescreve o
// comando das entradas dele (via `rewriteOwnedHooks`) e acrescenta o evento que falta. Não usa
// `writeHook`, que recriaria hook numa instalação feita com `--no-hooks`.
export function syncOwnedHooks(engine, repo, { command }) {
  const motor = descritor(engine);
  const file = hookFilePath(engine, repo);
  if (!existsSync(file) || !ownedSlots(engine, readSettings(file)).length) {
    return { outcome: "no-owned-entry", file };
  }

  // `rewritten` lista só o evento cujo comando MUDOU (X-23): numa instalação já convergida a reescrita
  // é idêntica, e anunciá-la seria uma linha de diferença que não existe. Se nada muda (X-25), o arquivo
  // NÃO é regravado: a formatação de quem o editou fica como está.
  const { added, rewrite: rewritten } = planOwnedHooks(engine, repo, { command });
  if (!added.length && !rewritten.length) return { outcome: "synced", file, added, rewritten };

  if (rewritten.length) rewriteOwnedHooks(engine, repo, { command });
  const settings = readSettings(file);
  if (added.length) {
    const hooks = { ...settings.hooks };
    const slots = eventosDe(engine, command);
    for (const slot of slots) {
      if (hasOwner(slots, slot, settings.hooks)) continue;
      const { event, matcher, timeout, command: slotCommand } = slot;
      hooks[event] = [...(hooks[event] || []), motor.hookEntry(slotCommand, matcher, timeout)];
    }
    writeSettings(file, { ...settings, hooks });
  }
  return { outcome: "synced", file, added, rewritten };
}

const silent = () => {};

// LOG-1 through an injected adapter (Humble Object): `announce` is called right before and right after
// each persisted change, so this module never prints.
const persist = (announce, event, change) => {
  announce({ ...event, phase: "before" });
  change();
  announce({ ...event, phase: "after" });
};

const ownershipFile = (coreDir) => path.join(coreDir, LOCAL_CONFIG_NAME);

const setOwnership = (coreDir, written, announce) => persist(
  announce,
  { target: "ownership", action: written ? "write" : "remove", file: ownershipFile(coreDir) },
  () => writeIdleCompactionOwnership(coreDir, written),
);

// Writes the engine's `idleCompaction` key (DT-16) only when the key is absent: a user value, true or
// false, is never overwritten. Ownership is recorded by the caller.
export function writeIdleCompaction(engine, repo, announce = silent) {
  const spec = descritor(engine).idleCompaction;
  if (!spec) return { outcome: "not-applicable" };
  const file = hookFilePath(engine, repo);
  const settings = readSettings(file);
  if (Object.hasOwn(settings, spec.key)) return { outcome: "kept-user-value", file, key: spec.key };
  persist(
    announce,
    { target: "key", action: "write", file, key: spec.key },
    () => writeSettings(file, { ...settings, [spec.key]: spec.value }),
  );
  return { outcome: "written", file, key: spec.key };
}

// Removes the key only when the MGR owns it and the value is still the one it wrote. A file left empty
// is deleted, since the MGR is what created it.
export function removeIdleCompaction(engine, repo, owned, announce = silent) {
  const spec = descritor(engine).idleCompaction;
  if (!spec) return { outcome: "not-applicable" };
  const file = hookFilePath(engine, repo);
  const settings = readSettings(file);
  if (!Object.hasOwn(settings, spec.key)) return { outcome: "absent", file, key: spec.key };
  if (owned !== true || settings[spec.key] !== spec.value) return { outcome: "not-owned", file, key: spec.key };
  const rest = Object.fromEntries(Object.entries(settings).filter(([name]) => name !== spec.key));
  const fileDeleted = Object.keys(rest).length === 0;
  persist(
    announce,
    { target: "key", action: "remove", file, key: spec.key, fileDeleted },
    () => (fileDeleted ? rmSync(file, { force: true }) : writeSettings(file, rest)),
  );
  return { outcome: "removed", file, key: spec.key, fileDeleted };
}

const disableIdleCompaction = ({ engine, repo, coreDir, hooksOwned, announce }) => {
  if (!hooksOwned) return { outcome: "no-hooks" };
  const result = writeIdleCompaction(engine, repo, announce);
  if (result.outcome === "written") {
    setOwnership(coreDir, true, announce);
    return result;
  }
  const { value } = descritor(engine).idleCompaction;
  if (readIdleCompactionOwnership(coreDir) && readSettings(result.file)[result.key] === value) {
    return { ...result, outcome: "already-written" };
  }
  return result;
};

const keepIdleCompaction = ({ engine, repo, coreDir, announce }) => {
  const result = removeIdleCompaction(engine, repo, readIdleCompactionOwnership(coreDir), announce);
  if (result.outcome === "removed") setOwnership(coreDir, false, announce);
  return result;
};

// DT-16: applies the idle-compaction policy to one engine and records or clears the ownership. "disable"
// writes the key only where the MGR owns the hooks (`hooksOwned`); "keep" removes an owned key
// everywhere. Outcomes: not-applicable, no-hooks, written, already-written, kept-user-value, removed
// (`fileDeleted` when the file became empty), absent, not-owned.
export function applyIdleCompactionPolicy({ engine, repo, coreDir, policy, hooksOwned, announce = silent }) {
  if (!descritor(engine).idleCompaction) return { outcome: "not-applicable" };
  const apply = policy === "disable" ? disableIdleCompaction : keepIdleCompaction;
  return apply({ engine, repo, coreDir, hooksOwned, announce });
}

// Uninstall order (plan H-58): each owned key goes as under "keep", then the ownership is cleared, before
// the uninstall removes `.mgr-core`, where the ownership lives.
export function uninstallIdleCompaction({ engines, repo, coreDir, announce = silent }) {
  const results = engines.map((engine) => applyIdleCompactionPolicy({ engine, repo, coreDir, policy: "keep", announce }));
  if (readIdleCompactionOwnership(coreDir)) setOwnership(coreDir, false, announce);
  return results;
}

// Remove a entrada do MGR e devolve o arquivo ao que era. Contêiner que ficou vazio some;
// arquivo que sobrou sem nada além do envelope é apagado — foi o MGR que o criou.
export function removeHook(engine, repo) {
  const file = hookFilePath(engine, repo);
  if (!existsSync(file)) return null;

  const settings = readSettings(file);
  const hooks = { ...settings.hooks };
  // Remove a entrada do MGR de CADA evento que ele grava, e só dela. Contêiner que ficou vazio some.
  for (const { event } of eventosDe(engine, "")) {
    const restantes = (settings.hooks?.[event] || []).filter((entry) => !isOurs(entry));
    if (restantes.length) hooks[event] = restantes;
    else delete hooks[event];
  }

  const atualizado = { ...settings };
  if (Object.keys(hooks).length) atualizado.hooks = hooks;
  else delete atualizado.hooks;

  const doEnvelope = new Set(Object.keys(descritor(engine).hookEnvelope ?? {}));
  if (Object.keys(atualizado).every((chave) => doEnvelope.has(chave))) {
    rmSync(file, { force: true });
    return file;
  }
  return writeSettings(file, atualizado);
}
