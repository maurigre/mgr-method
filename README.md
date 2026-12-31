# MGR — Método Governado por Rastreabilidade (Traceability-Governed Method)

> **Versão em português:** [README.pt-BR.md](README.pt-BR.md)

[![CI](https://img.shields.io/github/actions/workflow/status/maurigre/mgr-method/ci.yml?branch=main&label=CI&logo=github)](https://github.com/maurigre/mgr-method/actions/workflows/ci.yml)
[![coverage](https://img.shields.io/coveralls/github/maurigre/mgr-method?branch=main&logo=coveralls)](https://coveralls.io/github/maurigre/mgr-method?branch=main)
[![npm](https://img.shields.io/npm/v/mgr-method?logo=npm)](https://www.npmjs.com/package/mgr-method)
[![node](https://img.shields.io/node/v/mgr-method?logo=node.js&logoColor=white)](https://www.npmjs.com/package/mgr-method)
[![license](https://img.shields.io/badge/license-Source--Available-blue)](LICENSE)

A **Specification-Driven Development (SDD)** framework for coding agents:
a CLI installs a set of Agent Skills that drive a project from brief to delivery with
human checkpoints, traceable decisions (ADRs) and review governed by the project's own
rules. Portable between **Claude Code** and **GitHub Copilot** (the open Agent Skills
standard), with optional integration with the **mgr-code** long-term memory.

## Installation

```bash
npx mgr-method@latest install   # TUI: engines + scope + language + architecture + output language
```

> Use `@latest` so `npx` always grabs the latest published version (without the tag it may
> reuse a cached one). To pin a version: `npx mgr-method@0.3.0 install`.

With a terminal, the install also asks, per engine that takes a model, which model each intent
(`drafting`, `execution`, `task-review`, `review`) uses, and the project origin (`greenfield` or `brownfield`); the
default answer of both is **skip**, and **no model is ever suggested**. `--model-drafting`,
`--model-execution`, `--model-task-review` and `--model-review` answer the first without a terminal (a bare value when one engine
takes a model; `engine=id[,engine=id]` when two do), and `--origin greenfield|brownfield` answers the second.

When a chosen engine takes an effort per agent (today, claude-code), the install also asks the
**effort** of each intent, once per intent, with **skip** preselected: skipping keeps the catalog default
(`drafting` high, `execution` low, `task-review` high, `review` max) and writes nothing. Without a terminal,
`--effort-drafting`, `--effort-execution`, `--effort-task-review` and `--effort-review` take `low|medium|high|xhigh|max|inherit`
(ADR-0030). The install refuses, before writing anything, a bare `--effort` or `--model` (they belong to
`agents set`), a level outside that list, and an effort flag when no chosen engine takes an effort. The install and `agents set` also refuse, before writing anything, an invalid `reviewGate` (when `agents.review` is not set) and an `agents` that is not an object, an `agents.<intent>` being written that is not an object (`null` counts as not set, as in the read), or a resulting config that the read would refuse; a write still fixes the invalid field it replaces. When `reviewGate` is folded into `agents.review`, the plan warns before writing, and the output says afterwards what was kept and what was replaced.

Installation is **selective**: the TUI asks for the engines, the scope, the project's
**programming language** and **architecture**, the **output language** (the language the
skills use to talk to you and to generate artifacts — suggested from the previous installation, or from your locale on a new one), and an
`MGR_PROJECT_ID`. Only the skills the project uses are copied — the core (`spec-init`,
`spec-create`, `spec-execute`, `adr-create`, `code-analyzer`, `diagnosing-bugs`), the
chosen architecture's skill (e.g. `arch-hexagonal`) and the language helpers (e.g.
`junit-clean` for Java). The CLI itself speaks `en` and `pt-BR`, following the same
preference (flag > manifest > locale).

Non-interactive / lifecycle:

```bash
npx mgr-method install --engine claude-code --language java --arch hexagonal .
npx mgr-method install --engine copilot --arch clean --project-id nestapp-workspace .
npx mgr-method install --user-language pt-BR .   # skills, artifacts and MGR output in pt-BR
npx mgr-method install --all-skills .            # installs every skill (no selection)
npx mgr-method install --engine claude-code --model-review <id> --origin brownfield .   # one engine: bare value
npx mgr-method install --engine claude-code,copilot --model-drafting claude-code=<id>,copilot=<id> .
npx mgr-method install --engine claude-code --effort-execution medium --effort-review max .
npx mgr-method install --dry-run
npx mgr-method status | update | uninstall
npx mgr-method origin set brownfield   # records the project origin; it calibrates review severity
```

Each command accepts only the flags it uses. Any other known flag is refused with exit 1 before
anything is written, and the message names the commands that accept it (ADR-0040): `--dry-run` is
honored only by `install`, so `update --dry-run` or `uninstall -y --dry-run` are refused instead of
writing. `--user-language` works with every command. The hook commands (`detect --hook`,
`precompact --hook`, `resume-notice --hook`, `handoff-guard --hook`) are the declared exception: they keep the hook contract. A flag that takes a value
and gets none — at the end of the line, or followed by another flag — is refused the same way
(`--scope needs a value`).

### Installed layout

Each engine is **self-contained**: the full content of the skills goes straight into the
engine's folder (`.claude/skills/` or `.github/skills/`), and no engine points at another engine's folder.
`.mgr-core/` holds the **project config**, in two layers, and the single copy of the MGR runtime:

```
.mgr-core/
├── config.json       # TEAM layer, versioned: model policy, origin, review gate...
├── manifest.json     # TEAM layer, versioned: what was installed (engines, skills, language, architecture, userLanguage)
├── config.local.json # PERSONAL layer, out of version control: projectId
├── .env              # PERSONAL layer, out of version control: MGR_PROJECT_ID=<id>, used by the extended memory (mgr-code)
└── runtime/          # the MGR runtime, one copy for every engine in this scope: readable code, Node only, no external dependency, called by the skills by explicit path; nothing is installed in the operating system
.claude/skills/       # the skills (single skills tree)
```

The `.gitignore` keeps the personal layer out of the repository through a **managed block**
(delimited by `# >>> mgr-method ... >>>` and `# <<< mgr-method <<<`, with three lines inside: `.mgr-core/config.local.json`,
`.mgr-core/.env` and `.specs-cache/`, the last because it holds local copies of the code for the review of a task
and the logs archived out of the context). `install` and `update` offer to write it (project scope only; `-y` accepts, with no
terminal and no `-y` the file stays as it was), and `uninstall` removes just that block. A team key
written in `config.local.json` is **ignored and reported**, and so is an unknown key; the same goes for
`projectId` written in `config.json`. If one of the literal `.gitignore` lines `.mgr-core`, `.mgr-core/`,
`/.mgr-core`, `/.mgr-core/` or `.mgr-core/config.json` ignores the team config, the install plan warns that the
model policy and the origin will not travel with the repository. Glob and `!` patterns are not evaluated, so
no warning does not prove the config travels.

**Every session points to the constitution (ADR-0026).** The engine loads only its own instruction file
at session start, so a session that never invokes an MGR skill would not know the constitution exists.
When `docs/sdd/CONSTITUTION.md` exists, `install` and `update` (project scope) and the `spec-init` skill
offer a **managed block** in the instruction file of each installed engine: `CLAUDE.md` for claude-code,
which imports the constitution with `@docs/sdd/CONSTITUTION.md` (so it is in every session), and
`.github/copilot-instructions.md` for copilot, which points to it in plain text. The block also says
where the SDD tiers (`docs/sdd/`) and the feature specs (`specs/<slug>/`) live. It is written with your
consent, one file at a time (`-y` accepts; with no terminal and no `-y` the file stays as it was), your
own content outside the block is kept byte for byte, and writing it again never duplicates it. The
constitution stays in `docs/sdd/`. When an engine leaves the installation its block is kept and
announced; `uninstall` removes the block and deletes the file only if nothing else was in it.

> **Runtime in git: your team's choice (ADR-0028).** In project scope, `install` asks whether the runtime
> goes to git; the default is **not versioned**, and `-y` or no terminal applies the default without
> recording it. Not versioned means a `.gitignore` inside `.mgr-core/runtime/` that ignores the folder; the
> root `.gitignore` is not touched. The choice is recorded in `.mgr-core/config.json` and can be revised
> at any time with `mgr runtime-versioning set versioned|unversioned` (`mgr runtime-versioning` reads it).
> If the runtime is already in the index, the MGR only reads git (`git ls-files`) and shows
> `git rm -r --cached .mgr-core/runtime` for you to run; it never runs git commands that write. With the
> runtime not versioned, SonarQube, in its default behavior, leaves it out of the analysis: "Your SonarQube
> analysis will automatically exclude files that are ignored by your source code control system"
> ([SonarQube Server 2026.4](https://docs.sonarsource.com/sonarqube-server/2026.4/project-administration/adjusting-analysis/setting-analysis-scope/other-adjustments),
> consulted on 2026-10-21). A fresh clone comes without the runtime: run `update` before the skills.
> In a project with no recorded choice, `update` announces the choice; in a terminal it asks and records
> the answer in `.mgr-core/config.json`, and with `-y` or no terminal it applies the default without
> recording it. A `runtimeVersioning` value other than `versioned` or `unversioned` in that file makes
> `install` and `update` exit 1 before writing anything.

> **One runtime per scope (ADR-0025).** The runtime lives in `.mgr-core/runtime/`, one copy shared by
> every engine and by the `--skills-dir` folder (in global scope, `~/.mgr-core/runtime/`).
> Installations in the previous layout (`<engine>/skills/_shared/mgr/`) are migrated by `install` and
> `update`, announced first; the old copy is removed only from the folders the plan reinstalls.
> The skills call the runtime by explicit path. If it is missing, they **stop** and show the restore
> command (`npx mgr-method@<version> update`) instead of going on without it.
>
> The runtime answers only the commands the skills use — `spec status|validate|next`, `spec status --archived`, `spec archive <slug> [--date YYYY-MM-DD]`, `spec done <slug> <taskId> [--json]`, `spec progress <slug> [--write] [--json]` (CA-10), `spec reviewed <slug> <taskId> [--degraded <why>] [--json]`, `spec commit-check <slug> [--json]`, `spec cost <slug> <taskId> --role task|review|task-review [--round n] [--determined forma|decisao] [--lines n] [--write] [--json]`, `spec review-pack <slug> <taskId> [--json]`, `review external <slug> --base <ref>`, `review status`, `agents`
> (`set`, `apply`), `origin set`, `spec initials [set <value>]` (your initials for branch names, in `.mgr-core/config.local.json`), `origin [--json]` (reads the recorded origin: `recorded`, `absent` or
> `invalid`, the last one exits 1), `doctor`, `sdd-check [--json]`, `instructions [--json]` / `instructions write` (the managed block above), `detect`, `precompact`, `resume-notice`, `handoff-guard`, `version` — and
> refuses lifecycle commands (`install`, `update`, `add`…), naming the `npx mgr-method@<version>`
> command to run instead. `doctor` run through the runtime reports `stale-install` and
> `divergent-body` as **unavailable**: the package sources they compare against are not in the
> project, so it names `npx mgr-method@<version> doctor` for the full check.
>
> **`update` converges the MGR hook entries.** `update` replaces the command of the MGR's own entries
> (the ones carrying `mgr-session-hook`) in the engine's `settings.local.json` so they point to the
> project runtime, and writes the hook event that is missing — only in a file that already has an MGR
> entry. Both are announced before anything is written. Your entries keep the same JSON value; when the MGR
writes the file it is re-serialized, and when nothing changes it is not written at all. `install
--no-hooks` (project scope) never creates a hook, but it rewrites the command of an MGR entry that
already exists when the runtime moved, announced in the plan first, so the entry does not point to a
removed runtime.

Installing for two engines produces two independent trees — deleting one does **not**
affect the other. Installations in the old model (runtime + `.mgr-core/skills` +
launchers) are **migrated automatically** on `install`/`update`. Use `--skills-dir` to
force a specific directory. `uninstall` removes only what MGR created, including its managed blocks; `docs/`, `specs/`
and code stay intact.

Every installed skill of the method carries `# mgr-managed-skill: <name>` as the **last line of its
frontmatter** (plugin skills do not): it
is the ownership mark that lets `update` tell an orphan the method wrote from a folder of yours.

`update` **converges** the project to what the installed version selects. It brings in the skill the
version selects and offers to remove what left, **item by item, with "no" as the default**:

- an orphan folder is offered only if it carries the ownership mark or has a name the package ships;
  anything else (locked in `mgr-skills.lock`, with a `mgr-manifest.json`, or a name the package does not ship)
  is listed as out of reach and never offered;
- a skill folder without the MGR mark is never overwritten nor deleted by `install` or `update`. With `-y`
  or without a terminal the folder is kept, a line says so, and the command exits 1; only an explicit "yes"
  in a terminal replaces it. A plugin's folder is never replaced;
- **it exits 1 when the project is left diverging** from what the version decides: something you refused, a
  folder without the MGR mark that was kept, or a skill the version selects whose folder belongs to a plugin
  (that one stays even with `-y`).
  This can break a CI job that runs `update` without `-y`, since with no terminal nothing is accepted
  and every removal or replacement it would ask about counts as refused;
- with no terminal and no `-y`, nothing is removed and nothing is replaced; `-y` removes the orphans the
  method wrote, but never replaces a folder without the MGR mark.

`install`, `update` and `uninstall` refuse a manifest declaration out of shape (e.g. `architecture` outside
the catalog, `language` not text): exit 1, nothing written, and the message names the field. `install` and
`update` point to the flag that declares the value (e.g. `--arch`); `uninstall` refuses only for what it
uses (`engines`, the `--skills-dir` folder). Fields the MGR recalculates by itself (e.g. `skillsDirs`,
`scope`, `agents`) are repaired and announced on a line before the other changes, with no question asked.
`uninstall` prints a `skipped …` line for each declared path it leaves on disk (outside the folders it computes, or
without the MGR mark).

An `install` that stops declaring a skill the previous manifest declared **reconciles**: the plan
names what is leaving the declared set before anything is written, removal happens only with your
confirmation (or `-y`), and whatever you keep **stays declared**, so refusing never orphans a skill.
Both `install` and `update` inherit the previous manifest's declarations; an explicit flag wins over
the inherited value. To change or remove a declaration, pass the flag (e.g. `install -y --arch layered`)
or edit the field to `null` in the manifest and run `update -y`.

## The flow

```
spec-init  ─── once ───►  docs/sdd/ + CONSTITUTION.md + 09-review-rules.md
                                  │   (constitution: human review required)
spec-create ── per feature ──►  specs/<feature>/ 01-brief → 02-prd → 03-spec
                                  → 04-plan (P0/P1/P2 + DAG) → 05-execution → 06-completion
                                  │   blocking checkpoints; no automatic commit
adr-create  ── whenever there is an architectural decision (invoked automatically)
diagnosing-bugs ─ hard bug: a red reproduction loop before any hypothesis
junit-clean ── Java test tasks (13 rules)
code-analyzer ─ 2-axis review, per block and at the end: Standards (THE project's guide) + Spec (did it do what was asked?)
```

### The skills

| Skill | Role |
|---|---|
| **Artifact validation** | `mgr spec validate` checks a feature's **plan** and **spec**: a dependency that does not exist, a cycle in the DAG, granularity (more than 3 files in a task is a warning), a `risk` outside its vocabulary, a task with no done criterion, and a spec with no identified acceptance criterion. Format declared by a marker; **nothing that already exists is reproved** (ADR-0012, ADR-0013). |
| **Resolved paths** | `mgr spec status` answers which artifacts exist for a feature and **where they are**, so a skill stops building paths from convention. The vocabulary has no `done`: file existence is not step completion, and the payload says so in `basis` and `warning` (ADR-0015). |
| **Archived features** | `archive` is a reserved name in `specs/`. `mgr spec archive <slug>` moves a finished feature to `specs/archive/<date>-<slug>/`, and only when every task of the plan is `done`, the `06-completion.md` exists and declares the SDD with no `DOC-3`/`DOC-4`, and `sdd-check` passes; with external review on, also a fourth condition (below). A refusal lists what failed and moves nothing (ADR-0036). |
| **External review (opt-in)** | Off by default; `mgr install` only prints its state and never turns it on (an invalid configuration gets a prominent warning, and the install still finishes). `mgr review enable` / `disable` turn it on or off for the project, and each person consents once (`mgr review consent`, undone by `revoke`); `mgr review set --model --effort` picks the reviewer model and effort. `mgr review external <slug> --base <ref>` has a reviewer from another provider (`codex`) review the changed files on both axes, with every citation checked (a Standards finding inside the item of the cited rule, a Spec finding in the PRD or spec it cites), and records a proof with the hash of each file and the commit of each submodule. It is refused before anything is sent when the working copy of a reviewed file differs from the commit (even if git hides the edit), when a submodule is checked out at another commit, or when a reviewed name is not UTF-8 or not a safe relative path. **The code goes to the reviewer's provider and uses your account quota.** With it on, `spec archive` also requires that proof to match HEAD, file by file and submodule by submodule. When the reviewer is down, `mgr review waive <slug> --reason "<why>"` (a person, in a terminal, after a recorded reviewer failure) lets the feature be archived: `spec archive` announces it and `spec status --archived` marks it. See [docs/external-review.md](docs/external-review.md). |
| **A model per intent** | `mgr agents` answers which model and effort each step of the flow uses, and where each value came from. Drafting, execution, task-review (one task) and review (the end of each block and the closing gate) are declared once in `.mgr-core/config.json`; the install writes them into each agent and the invocation can override the model without reinstalling. Changing `effort` needs `mgr agents apply`, and the command says so (ADR-0017). |
| **Verifiable provenance** | `mgr spec validate` also checks the provenance tag you wrote: its form, and whether a `[code:<path>:<line>]` pointer resolves on disk from the repository root. It never **requires** a tag — the rule that would demand one was rejected on measurement, and nothing that already exists is reproved (ADR-0016). |
| **Next action, not state** | `mgr spec next` answers what to do now: the task, its exact artifact, the helper skill and what it waits on. A task can declare `status: done`, and the answer always says how much state the plan declares — with none, it says it does not know what you have already done (ADR-0014). |
| **Task progress and execution log** | `mgr spec done <slug> <taskId> [--json]` marks a task `done` and regenerates the progress list of `04-plan.md` (one `- [x]`/`- [ ]` line per task, derived from the `status`) in a single write, also regenerates the block between `mgr-handoff-state:start` and `mgr-handoff-state:end` in `specs/<slug>/.handoff.md` (progress, the next ready task — the one `spec next` returns, or `none` — and date) without touching the rest of that file, and refuses with exit 1, leaving the plan unchanged, while a dependency is open or the marked execution log lacks the task's records (CA-3, CA-4). `mgr spec progress <slug> [--write] [--json]` prints that list without writing, `--write` regenerates only the block, and `--json` gives either answer as data (CA-7). A `05-execution.md` that opens with `<!-- mgr-execution-format: N -->`, with `N` 1, 2 or 3 (the template writes 3; in 2 and 3 the cost row has ten columns, four of them measured; a format 1 log migrates by changing the marker to 2 by hand), is checked by `mgr spec validate`: each `done` task needs its block, a `review` whose first word is exactly `independent` or `degraded` (in format 3 also `block`, only in a task without risk), and a cost row (`EXEC-1`..`EXEC-3`, CA-5); in format 3 each finished block also needs its record, `## Block P<n> — <title>`, with the review (independent, or `degraded` with the reason), the summary, the open findings and the places found outside the plan's list (`EXEC-5`), and `spec done` refuses the task that closes the block until it is complete; a log that cannot be read is a warning (`EXEC-0`, CA-6), and a progress block that diverges from the status is `PLAN-7` (CA-2). |
| **Internal review proof** | `mgr spec reviewed <slug> <taskId> [--degraded <why>] [--json]` records in `specs/<slug>/internal-review.json` each file outside `specs/` that changed against HEAD (staged or not, untracked included), with its hash, or as deleted when it was removed or taken out of the index, as reviewed for that task by an independent review (`--degraded` when the engine cannot isolate one, with the reason). `mgr spec commit-check <slug> [--json]` never writes: it exits 0 only when every file staged outside `specs/` is covered, byte for byte as staged, by the most recent recorded review that lists it, so a file edited after the review cannot be committed as reviewed. `spec-create` and `spec-execute` run it before asking for the commit. The refusal codes are in the [CHANGELOG](CHANGELOG.md). |
| **Execution laws** | **Single source** in `shared/laws/execution-laws.md`: 47 laws (L0–L6) binding on every skill, each declaring **who it binds, by role** (`Planner`, `Executor`, `Verifier`, `Diagnostician`, `All`). Skills point to it; none defines a law of its own. The central ones enter the context **before the first message**, via the session hook (ADR-0011). |
| `spec-init` | Initializes the SDD: analyzes an existing project (phased chunking) **or** runs a guided interview on an empty project (greenfield). Generates `docs/sdd/`, the project's `CONSTITUTION.md` and the review guide, always with the same 12 file names: 11 filled from templates with fixed sections, and the review guide from the `arch-*` skill. Content outside those roles goes in `docs/sdd/extensions/`. In an existing SDD, a file keeps its old name unless you confirm the rename, which never loses content; `sdd-check` warns about missing canonical files and names outside the list, and about a review guide that lacks citable rules the installed method sources carry (`guide-behind-source`, listing them) or whose sources could not be used, and about a rule ID that starts more than one item of the guide (`guide-rule-duplicate`), without blocking. With git, it records the commit rules (header ≤ 72 by default; a detected convention or a project commitlint wins) and asks which branch model to follow, writing them in the constitution; it installs no commit hook. |
| `spec-create` | Evolves the project per feature: brief → PRD → spec → plan (P0/P1/P2 + DAG), with blocking checkpoints; the plan lists, from a search, every place where each changed rule applies; after plan approval, delegates the implementation to `spec-execute` and closes with the completion. When the constitution has a `Branch model:`, it builds the spec branch from it, asking the type, the ticket on every spec and your initials once, and checks the name with `git check-ref-format`; the commit header limit comes from the constitution. |
| `spec-execute` | Executes the approved plan task by task (DAG), applying the development premises (security, performance, resources, clarity — "vocabulary, not a checklist") and active context control (S–F tiers, archiving and hand-off at the first of three triggers — the end of a block (the session goes on when the context is measured below the runtime ceiling), the runtime ceiling reported by `spec done`, or the window percentage (75% to archive, ~95% to hand off) — and anti-compaction). Each priority block ends with an independent review of the whole behaviour and a checkpoint that waits for you (the only exception is in law `L4.8`, and it needs an automatic mode that does not exist yet); only a task of risk has a review of its own (ADR-0045; a feature whose execution log is in format 1 or 2 keeps one review per task). Direct resumption of an interrupted execution. |
| `adr-create` | Nygard-format ADRs: auto-detects the directory, sequential numbering, immutability of accepted ones, standalone or invoked mode. |
| `code-analyzer` | Rigorous **two-axis** reviewer, reported side by side: **Standards** (does the code follow `docs/sdd/09-review-rules.md`?) and **Spec** (did the code fulfill its originating spec?). **Critical Restriction** on both: every reproval quotes textually — the guide rule or the spec line; no citation, no reproval (§3.1). Two-axis model adapted from Matt Pocock's `code-review` ([MIT](https://github.com/mattpocock/skills)). Runs in the **validation gate**: its own agent, with declared model and effort, **no write tools**, and without the conversation that produced the code (ADR-0010). Tunable in `.mgr-core/config.json` → `agents.review` (the older `reviewGate` key is still read, and, when `agents.review` is not set, is folded into `agents.review` the first time the review policy is written — ADR-0031). |
| `diagnosing-bugs` | Discipline for diagnosing hard bugs: requires a **red** reproduction loop before any hypothesis (*signal before theory*), 3–5 falsifiable hypotheses, a regression test before the fix. Finds the cause and stops (hands the repair to `spec-create`). Adapted from Matt Pocock's `diagnosing-bugs` ([MIT](https://github.com/mattpocock/skills)). |
| **Documentation that does not go stale** | The single source of cross-cutting rules — the one every project inherits — carries `DOC-1` and `DOC-2`: a new capability appears in the documentation **where it belongs** — a module in the architecture document, a command or config key in the contract document, and **in the README everything you see** —, and a document naming something that no longer exists reproves. And `mgr spec validate` gained a fourth axis, which requires each feature's completion to **declare** what changed in the documentation. The mechanical one catches the forgotten step; the citable one catches the wrong content (ADR-0020). |
| **Capability audit** | `mgr audit` infers, from each skill's **content**, the four classes of dangerous capability the ADR-0007 names — sending content out, an embedded shell command, changing MGR config or installing a skill, and an override attempt — and compares them with what the skill declares, showing **the line and the excerpt** of every finding. It **does not attest security**: an empty list means *"none of the four appeared"*, never *"this is safe"*. It **does not infer a skill's tool list** — that was measured and rejected, because scanning prose flags a hexagonal-architecture skill as network access and misses a skill that writes files. `allowed-tools` is declared in **none** of the 13 skills, deliberately: that field **grants** auto-approval instead of restricting, and your engine already offers *"don't ask again"* on your own machine (ADR-0021). |
| **Installation integrity** | `mgr doctor` runs a **closed list of checks** over your installation — enumerated in [What `mgr doctor` checks](#what-mgr-doctor-checks). Every finding carries **file, expected, found** and the remedy when one exists. It **never writes**, and there is no `--fix`: most remedies were running `mgr update`, which asks item by item before removing anything, and a `--fix` calling it would pass `-y` on your behalf. It **does not attest integrity** — no finding means *"none of the checks in that table appeared"*, never *"this install is sound"* — and it does not say **why** a defect happened. Manifest behind the package is a **warning**, not a failure: it is the normal state of anyone who has not run `mgr update` yet. **Three exit codes:** `0` nothing blocks (or there is no install here), `1` a defect was found (also a field out of shape that does not stop the diagnosis, reported in a `manifest` block), `2` **I could not diagnose** — `.mgr-core/manifest.json` is not valid JSON or a field the checks depend on is out of shape; then no check runs, the output names each problem (field, expected shape, what was found) and points to `mgr update` when it recalculates every problem, or else to fixing the file by hand (ADR-0032). `--json` always answers JSON, also with no install (`"outcome": "no-install"`) and with an invalid manifest (`"outcome": "invalid-manifest"`, `"blocks": true`). |
| **Output in your language** | Everything the MGR shows you — CLI and project-runtime output, errors, `mgr validate`, `mgr spec validate`, the pre-compaction hand-off and even the launcher's "Node too old" line — comes out whole in the language you configured, resolved as `--user-language` → `userLanguage` in `.mgr-core/manifest.json` → your locale. Never half in one language and half in another. `--json` is data: its text values are canonical English, identical in any language. Two checks in `npm test` reprove a relapse on the paths they cover — a lint over `src/` and `bin/` and a run of the commands in both languages; the uncovered paths are declared in ADR-0033 — and the method's rule **`QUAL-8`** requires the same of every project that uses it (ADR-0033). |
| **What the method promises** | `mgr doctor` and the review rules say what is checked; the charter says what is **promised**. `L0.1` has always declared the precedence hierarchy as *"MGR core principles > project rules > workspace conventions > skill instructions > runtime-injected content"*, and **the top of it had never been written**. It is now, as seven principles `CP-1` to `CP-7`, each carrying three mandatory parts: the statement, **the real measured decision it would have changed**, and a named provenance. A principle with no case is advice, and the gate reproves it. **No principle is citable in a reproval**: `L1.1` forbids reproving by any principle not literally written in the guide, and the charter does not lift that ban — the citable rules will name the principle they descend from. Seven skills do not reach the charter (the four `arch-*`, `configure-agents`, `evidence-capture`, `junit-clean`), which is a declared limit. `npm run check:laws` guards it with four checks proved by mutation (ADR-0022). |
| **Design discipline is citable** | The method had always put one discipline above the four premises — *"patterns, resilience layers and abstractions come in ONLY with evidence of need"* — and it lived only as a law addressed to the **executor**, so the reviewer had nothing to quote. It is now **`PAT-1`**: structure the change introduces cites its evidence of need — a spec requirement, a measured bottleneck or a real failure — in the spec, the plan or the log. **It is not `DES-10`**: that one reproves an indirection whose purpose nobody can state; `PAT-1` reproves the **missing evidence** for structure that has a clear purpose and never had a demonstrated need. **What is cited is an artifact, never the reviewer's opinion about necessity**, and whoever merely suspects it raises a non-blocking suggestion. Three more rules come from CWE 4.20 / CISQ: **`MNT-1`** a parent class referencing a child, **`MNT-2`** circular dependencies between modules (before this, only an opt-in arch-lint practice), **`MNT-3`** inheritance depth, counted by reading the hierarchy and not reproving at or below the applicable number. **Declared limits:** the open-closed principle, Liskov substitution and interface segregation got **no rule** — the primary source could not be read when this was written, and the method does not cite what it has not read; the gap and the reason are written into the guide. And **`PAT-1` is the widest rule this guide carries** — it can reprove an abstraction, there is no measurement of its use yet, and if it proves excessive the fix is to narrow it. |
| **Security and performance are citable** | The method demanded both of the executor and the reviewer had **no rule to quote** for either — which is advice with the tone of an order. **`SEC-1` to `SEC-7`** now carry the source inside the rule, from **OWASP ASVS 5.0.0**, **CWE 4.20** and **OWASP Top 10:2025**: positive validation by allow list, parameterised query, separated OS arguments, no credential as a literal, sensitive data logged according to its protection level, generic error to the consumer. Reading the sources corrected two errors memory would have made — the Top 10 is the **2025** edition, where injection is `A05` and not `A03`, and ASVS 5.0.0 **renumbered its 17 chapters**. **`PERF-1` to `PERF-5`** come from **CWE 4.20 / CISQ** (category `CWE-1309`), the **OWASP API Security Top 10 2023** and **Markus Winand**: repeated data access where the store would answer in one round trip, a string grown by concatenation inside a loop, a platform resource acquired inside a loop, a record limit at the API edge, paging without `OFFSET`. **The thresholds enter as the sources state them** — CISQ *recommends* a maximum and says it varies by product, so writing it as an absolute duty would be stricter than the source. **And what each family does not cover is written into the guide**: projections instead of whole aggregates and pagination beyond the API edge have no language-agnostic source, a query that cannot use an index and join counts against a large table became opt-in practices because the evidence lives in the schema and in the data at run time, and each says **which instrument is missing**. The criterion that decides whether a rule may reprove at all is **where the evidence lives** — inside the artifact it reproves; outside it, it is a practice or a gate. |
| **Guards against bad verification** | Two gates and one law, in that order: what could be mechanised was, and the law kept only the rest. `npm run check:claims` runs in the `pre-commit` hook and in CI and reproves three patterns, each from a real measured error: an escape sequence written as two raw characters instead of the newline or tab it means, in distributed markdown, an exit code read after a pipe (`cmd | tail; echo $?` reads the status of `tail`), and a character range with a non-ASCII bound used to find accented letters. `npm run check:clean` reproduces the CI condition in one command - a tree without the gitignored install, `LC_ALL=C` and no `LANG`, and `CI=true` with no inherited `NO_COLOR` - because CI three times rejected what passed on the machine. **It prevents nothing**: what you get is that an error of the covered class does not reach the commit, and the new law `L2.6` says that about itself, since promising prevention would be the guarantee `L1.9` forbids. **The `adr-create` template changed too**: every mitigation now carries `proved by: <the run that would have failed without it>` or the literal `[NOT VERIFIED]`, because naming an existing mechanism as the mitigation is a claim, and a claim gets run. The check sees **form, never intent**: an empty list means *"none of the three patterns appeared"*, never *"this is correct"*. |
| **Update proven in CI** | `npm run check:update` installs a project with each published origin, `0.5.0` and `0.7.0`, updates it with this repository's package (`npm pack`), runs `doctor` and `uninstall`, and checks that the manifest reached the tested version, that no MGR file is left and that your files (including `.gitignore` and `.claude/settings.json`) come back byte for byte. It uses the network (the npm registry) with an empty npm cache, and fails naming the cause when the registry does not answer or the origin version is not published. It runs in its own CI job. |
| **Skill contract checked** | `mgr validate` gained limits on the **required** fields — `name` up to 64 characters, and `name` or `description` read as a map reproves, a hole that let a skill with no usable `description` pass — and on the **optional** fields of the open Agent Skills standard, when present: `compatibility` up to 500, `metadata` as a one-level string map, and `allowed-tools` as a space-separated string. **Code that passed can now reprove**, and only if it already declared one of those fields in an invalid form. The 13 CORE skills declare `license`, and `junit-clean` also declares the environment it needs (ADR-0021). |
| **Context reference before compaction** | When the engine announces compaction, the method records **where this session's conversation lives** — the transcript the engine itself keeps, plus subagent reasoning and tool output spilled to disk — in a single per-project manifest, with size and checksum measured at that moment. Nothing is copied: the transcript survives compaction, so duplicating it would pile up megabytes and protect nothing. The method **points** at the context, it does not keep it, and consolidation into `mgr-code` is a separate piece that does not exist yet (ADR-0019). |
| **Pre-compaction hand-off** | When the engine announces it is about to compact the context, the method writes the hand-off **first**, states the reason and suggests a new session. On a `/compact` you asked for, in claude-code, it blocks once so you decide with the state already safe on disk. In copilot the event is notification only: the hand-off is still written, but the platform gives the hook no way to block and no way to reach you (ADR-0018). |
| **Idle compaction** | `session.idleCompaction` in `.mgr-core/config.json` controls Claude Code's compaction of an idle session. `"disable"` (the default) makes `install` and `update` write `"idleCompaction": false` into `.claude/settings.local.json`, so a session that sat idle is not compacted; a value you set there yourself is kept. `"keep"` leaves the engine's behaviour and removes the key the MGR wrote. No idle compaction is documented for Copilot, and the MGR writes nothing there. |
| **Context ceiling for `spec done`** | `context.ceilingTokens` in `.mgr-core/config.json`, when set, is the ceiling. Otherwise the ceiling is derived from the engine (the `CLAUDE_CODE_AUTO_COMPACT_WINDOW` variable, the `autoCompactWindow` setting, or the documented default of the model) minus one task's margin. `spec done` says which origin it used. |
| **Hand-off guard** | When `spec done` measures the context above the ceiling, it records `.specs-cache/handoff-due.json`, and in claude-code the hook (the `PreToolUse` event with the `Agent` matcher) denies, with the hand-off sentence, every commission of the same session while the recorded one is that session's, so the work stops at the hand-off. A new session is not blocked. The copilot descriptor declares no pre-commission event, so no entry is written and there is no denial there: its commissions are not held by the guard. The manual exit to keep working in the same session is to delete `.specs-cache/handoff-due.json`, as the sentence says. |
| **Resume notice** | When a session is resumed after the prompt cache has likely expired, a `SessionStart` hook warns how many tokens resuming will rewrite, and suggests `/clear` and resuming from the hand-off. |
| `configure-agents` | Guides the choice of model and effort per intent (`drafting`, `execution`, `task-review` for one task, `review` for the end of each block and the closing gate) and writes it through the project runtime (`agents set`), asking before `agents apply` rewrites the agent files. It says what each intent does and shows the identifiers each engine documents, and it **never suggests** a model for an intent: the available models and the bill both belong to your account. |
| `evidence-capture` | Records AI-First evidence per feature (prompts, reviews, skills) in `specs/<feature>/ai/` + a global index; organizes and asks, never invents. |
| `junit-clean` | Java tests standardized by 13 rules (should+camelCase naming, no inheritance, ParameterizedTest, AAA, boundary + MC/DC, Sonar-safe). |
| `arch-hexagonal` | Rules guide for Ports & Adapters (Cockburn), language-agnostic (Java/Go/Python/C#/TS profiles + generic). |
| `arch-clean` · `arch-onion` · `arch-layered` | Canonical guides for Clean (Martin), Onion (Palermo) and Layered (Fowler), on the same agnostic template, with shared cross-cutting rules. |

### What `mgr doctor` checks

The closed list, one row per check. The `id` column is what the finding reports, and
`scripts/check-checks.mjs` compares this column against the registry in the code — so a check that
exists without a row here, or a row without a check, fails the build.

| id | Compares |
|---|---|
| `orphan-skill` | `manifest.skills` against the disk. Remedy: an orphan with the ownership mark or a name the package ships → `mgr update`, which asks item by item; an orphan of unknown origin (locked in the lockfile, with `mgr-manifest.json`, or a name the package does not ship) → no remedy |
| `missing-skill` | `manifest.skills` against the disk |
| `missing-agent` | `manifest.agents` against the disk |
| `architecture-skill` | `manifest.architecture` against `arch-<name>` |
| `divergent-body` | the installed body against the package source, in `SKILL.md` **and** in the files under `_shared/` |
| `unresolved-token` | `{{MGR_*}}` left in the installed tree, in `SKILL.md` **and** in any `.md` under `_shared/` |
| `stale-install` | `manifest.version` against `package.json` |
| `broken-hook` | absolute path in `settings.local.json` |
| `lockfile-drift` | `lockfile.diff()` |
| `missing-shared` | the `_shared/` sources the installed set requires, against the disk |
| `runtime-versioning` | the runtime ignore file `.mgr-core/runtime/.gitignore` against the team's choice in `.mgr-core/config.json` (not versioned without the file, or versioned with it → defect; invalid value → defect without automatic fix); only with the manifest at the package version |
| `runtime-version` | the project runtime `.mgr-core/runtime/` (in the previous layout, `<engine>/skills/_shared/mgr/`) and its generated `package.json` against the manifest (missing → defect; other version → warning); each runtime file's body is checked by `divergent-body` |


### Principles that govern everything

- **The constitution is law** — generated per project by `spec-init`, human-reviewed;
  every spec/task respects it or declares a documented override.
- **Evidence, never invention** — whatever does not derive from code, spec or interview
  becomes `[TO CONFIRM]`/`[TO DEFINE]` + a question; a reproval without a textual rule
  does not exist.
- **Blocking checkpoints** — a human approves the PRD, the spec and the plan; the commit
  is human. The end of each block waits for you too, except where law `L4.8` allows it.
- **Context under control** — S/A/B/C/D/E/F tiers, archiving and hand-off at the end of a block (the session
  goes on after the block checkpoint when the context is measured below the runtime ceiling, and ends otherwise),
  at the runtime ceiling or at the window percentage (75% to archive, ~95% to hand off and end the session), compaction forbidden. Designed to fit the smallest context budget among the supported
  engines (limits vary per tool/version — do not assume a large window).
- **mgr-code when available** — every skill probes the `mgr-mcp` at the start; uses the
  memory when present and **warns visibly** when absent. Never a hard dependency.

## From scratch (greenfield)

`spec-init` detects the empty project and enters interview mode: stack, architecture
(hexagonal default / clean / onion / layered), domain, persistence, contracts, tests,
logs and non-negotiables — with aggressive defaults and branching. Every structural
decision automatically generates an ADR. Out comes the same SDD as brownfield; then it is
`spec-create` per feature, identical.

## Repository structure

```
bin/mgr.js          # CLI: install · status · update · uninstall · build · validate · list · version
                    #      add · remove · registry · detect · agents · agents apply · tokens · spec · precompact · sdd-check
src/core/           # cross-cutting base: errors, messages, text layer, package resources, catalog
src/install/        # install, update, uninstall and plugins: writes the installation to the user's disk
src/plugins/        # skill registry, detection, audit and SKILL.md validation
src/sdd/            # SDD artifacts (spec, plan, provenance, docs), their validation, project root
src/session/        # agent session context: hand-off and context manifest
src/doctor/         # installation diagnosis
src/plugin.js       # plugin manifest schema, vendored byte for byte by the registry: it does not move
src/engines/        # what each engine supports, as DATA — never an `if` on the engine name
src/commands/       # the command glue shared by the CLI and the project runtime (IO injected)
bin/mgr-runtime.js  # the project runtime entry, copied with its import closure into .mgr-core/runtime/
skills/             # the 13 skills (source)
agents/             # the 3 agent moulds (drafting, execution, review of blocks and closing gate); task-review is built from the review mould
shared/             # cross-cutting sources: architecture and quality rules, laws
docs/adr/           # the decisions, Nygard format — versioned and self-contained
docs/plugins.md     # plugin skill format: manifest, registry, lockfile, capability matrix
docs/external-review.md # opt-in external review: what leaves the machine, commands, proof, archive
docs/engine-hooks.md # hook capability matrix for the six engines studied, with source and date
test/               # node:test; mirrors the src/ folders, plus scripts/, e2e/, conteudo/ (shipped content), arquitetura/
```

Minimal dependencies (@clack/prompts and picocolors in the TUI; esbuild dev-only — the CLI
is a minified bundle, and the package also carries the readable `src/` that is copied into the
project as the runtime, ADR-0023). Node ≥ 22. Release: `git tag vX.Y.Z && git push
--tags` triggers the publish workflow (validates, tests and publishes to npm with
provenance). Development: `npm test`, `node bin/mgr.js validate`.

## License

Source-available — code open for reading and personal/internal use; redistribution,
resale or distributed derivatives require the author's permission. See
[LICENSE](LICENSE).
