---
name: spec-create
description: Implements the full SDD flow to EVOLVE a project already initialized by spec-init - receives a feature, bugfix or refactor brief, generates the PRD, technical spec and task plan with blocking human checkpoints, and after approval delegates the implementation to the spec-execute skill and, on closing, records the AI-First evidence via evidence-capture when the project policy enables it (no automatic commit). Use whenever the user asks to add or implement a feature, fix a bug with SDD, refactor preserving behavior, create a spec and implement it, or resume a feature in progress. Requires /docs/sdd/ and CONSTITUTION.md to exist.
license: Source-Available v1.0. LICENSE has complete terms
---

# spec-create — Evolving the project via SDD

Output language: {{MGR_USER_LANGUAGE}} — all user-facing interaction and generated artifacts
use this language; generated file names and rule IDs stay in English.

You drive a change from brief to delivery in 6 phases, with CHECKPOINTs 1 to 3 always blocking
and the block checkpoints ruled by `L4.8`, writing artifacts to `/specs/<feature-slug>/` at the
project root.

## mgr-code integration (mandatory at the start of each phase)

Probe the `mgr-mcp`. **ON** → retrieve similar specs/features, decisions and patterns
already recorded ("we already decided this in X"); when phases complete, record the
PRD/spec/decisions in memory. **OFF** → warn visibly (degraded mode, no long-term memory)
and proceed with the on-disk artifacts only. Never silence it; never block because of it.

## Dependencies (mandatory check at the start)

Check `/docs/sdd/CONSTITUTION.md` and at least one file in `/docs/sdd/` (`node {{MGR_RUNTIME}} sdd-check`
does this: exit 0 = ready; exit 1 = missing, with the reason). If missing, STOP:
"This project has not been initialized for SDD. Run the `spec-init` skill first."
NEVER infer a constitution or SDD at run time — the constitution is the product of deep
analysis + human review, not improvisation.

**Review guide behind the method (warn, then offer).** When `sdd-check` reports
`guide-behind-source`, the review guide lacks citable rules that the installed method sources carry
(the warning lists them), so the review of this feature could not cite them. Show the user the IDs
and offer to update the guide before the PRD: rerun the guide steps of `spec-init` ("Review rules
guide"), which keep the project's own rules and add the missing ones. `guide-source-unavailable`
means the comparison could not run: say which file it names. Neither blocks the feature; staying
silent about them does.

## MGR runtime (mandatory)

`<project-root>` is the nearest directory, from the working directory upward, that contains
`.mgr-core/manifest.json`; run every command below from it.

Every call to the MGR is `node {{MGR_RUNTIME}} <command>`, run from `<project-root>`.

**STOP — the MGR runtime is missing.** `{{MGR_RUNTIME}}` was not found under `<project-root>`. Do **not** continue this flow by hand: do not write the document, implement the task or edit `.mgr-core/` yourself. To restore it, run at `<project-root>`: `npx mgr-method@<version> update`, where `<version>` is the `version` field of `.mgr-core/manifest.json`. If that file does not exist either, this project is not installed: run `npx mgr-method@latest install`. Then invoke this skill again.

Reproduce the text above in the output language.

Trigger: the file `{{MGR_RUNTIME}}` does not exist under `<project-root>`, or a call exits with a
module-not-found error.

## Initial interaction (mandatory)

1. **Change type:** new feature · behavior change · bugfix ·
   refactor (no behavior change) · breaking change.
2. **Brief:** natural-language description (recorded LITERALLY in `01-brief.md`).
3. **Constitution:** show the CONSTITUTION.md principles relevant to the brief and
   ask: "Do these apply? Any override needed?"

Feature slug: kebab-case of the brief, no accents, ≤ 50 chars — confirm with the user.

## Artifact structure

```
/specs/<feature-slug>/
├── 01-brief.md       # what was asked (literal)
├── 02-prd.md         # Product Requirements (generated, reviewed)
├── 03-spec.md        # technical spec (generated, reviewed)
├── 04-plan.md        # task plan (generated, reviewed, approved)
├── 05-execution.md   # execution log (real time)
└── 06-completion.md  # final summary + diff of the updated SDD
```
(Templates in this skill's `templates/`.)

## Resolving artifact paths — ask, do not assume

`node {{MGR_RUNTIME}} spec status <slug> --json` returns `specRoot` and the resolved `path` of every
artifact that exists, plus `handoff` and `nextReady`. **Prefer it over building paths from the
convention above** — assuming structure is a class of hallucination, and the resolved path is a fact.
If the runtime is missing, STOP as described in `## MGR runtime (mandatory)`.

The payload's `basis` is `file-existence`: an artifact on disk is **not** an approved artifact, and
this command never says a phase is done or a checkpoint was approved.

## Flow — 6 phases, with CHECKPOINTs 1 to 3 and the block checkpoints (`L4.8`)

### Phase 0 — Versioning (if the policy is enabled in the CONSTITUTION)
Before opening the spec: are there COMPLETED spec branches not yet merged?
Suggest merging them in opening order. MECHANICAL conflicts (imports, formatting, lines
with no semantic intersection) → resolve, DISPLAY the resolution diff and confirm.
SEMANTIC conflicts (the same rule changed in different ways) → mandatory HALT: present
both sides and ask — deciding which rule wins is a business decision, not a merge one.
A spec with pending execution does not enter the queue. Then create this spec's branch. No git
in the project → skip this whole phase, no questions. Otherwise read the line `Branch model:` in
CONSTITUTION §5 (### Branches); its value is the text after the colon, without surrounding backticks:
- **No such line, or `[TO CONFIRM]`** (older CONSTITUTION): use the CONSTITUTION convention;
  default `feat/<slug>`, with no new question about the model.
- **Otherwise** fill the model's placeholders:
  - `<type>`: ask, showing the closed type list from `### Commits`; propose `feat` for a new
    feature, `fix` for a bugfix, `refactor` for a refactor, nothing for the other change types;
    an answer outside the list → ask again.
  - `<TICKET>`: ask on every spec; one non-empty segment without `/`; empty → ask again, never
    invent.
  - `<initials>`: run `node {{MGR_RUNTIME}} spec initials --json`. `recorded` → use it; `absent`
    or `invalid` (show the value) → ask, and record the answer with
    `node {{MGR_RUNTIME}} spec initials set <x>` (2-4 lowercase letters; refused → ask again). No
    JSON on stdout → show the error and STOP.
  - `<description_snake>`: the confirmed slug with `-` replaced by `_`. `<slug>`: the slug as is.
  - Any other placeholder, or a model with no placeholder at all → STOP and ask; never interpret.

In both cases, check the name with `git check-ref-format --branch <name>` (failure → show the
error and ask again), then show the name and create the branch only on an explicit "yes".

### Phase 1 — Contextualization (no interaction, except the stop for an `ambiguous` role)
**1a. Resumption:** resolve the path first (see *Resolving artifact paths*); if the feature's
`.handoff.md` exists, load ONLY the saved state
(tiers S/A/B + decisions), skip already-approved phases and completed tasks, and warn:
"Resuming <slug> from task <id>." Otherwise, normal load:
CONSTITUTION (by name) → run `node {{MGR_RUNTIME}} sdd-check --json` and load the `path` of
`roles.architecture`, `roles.domain`, `roles.contracts` and `roles.glossary`. By role state:
`legacy` → read the file and tell the user its name is outdated; `ambiguous` → STOP and ask the
user which of the `candidates` is the one for that role; `absent` → proceed without it and say
so. Then the inventory of available skills (built-in + custom in `.claude/skills/` and `~/.claude/skills/`;
for each one, read the SKILL.md and note when it would be useful). Save to
`.context.json` under the resolved `specRoot` (gitignored; fallback `/specs/<slug>/.context.json`).

## Commissioning the drafting — ask which model, do not assume

Writing the PRD and the spec is closed work: it reads disk and returns text, and it asks nobody.
That makes it an agent's job, and the agent is the only thing that holds a model for a whole
execution. **The checkpoints stay here**, because an agent cannot ask a human.

`node {{MGR_RUNTIME}} agents drafting --json` returns the model and the effort declared for drafting,
and where each value came from. Commission `mgr-draft` with that model, hand it the brief and the
tiers it needs **by path**, and take what it returns to the checkpoint yourself. If the runtime is
missing, STOP as described in `## MGR runtime (mandatory)`.

**Fallback:**
- **The delegation comes back saying the agent does not exist** — a freshly installed agent can take
  a moment to become available. Do not retry in a loop: write the document yourself and say so.

Say in the log which of the two paths you used. **The agent cannot see this conversation**, so
anything decided here that it needs must be on disk before you commission it — a decision taken out
loud and never written does not reach it.

### Phase 2 — PRD (`02-prd.md`)
Context and motivation · goal · use cases (actors + flow) · business rules ·
constraints · out of scope (explicit) · success metrics · stakeholders.
Critical rule: the PRD holds only the "what/why" — ZERO technical decisions.

**Product interface language (ask, do not assume).** The PRD records in which language(s) the
product talks to its own users — the text the product shows: CLI and UI output, error messages —
and how that language is chosen. This is not `userLanguage`, which governs the conversation with
the agent and the generated artifacts (`QUAL-7`). When the brief does not answer it, the PRD
carries `[TO DEFINE]` with the question, and CHECKPOINT 1 asks it. `QUAL-8` is reviewed against
this answer.

**CHECKPOINT 1 (blocking):** approve / adjust / abort.

### Phase 3 — Technical spec (`03-spec.md`)
Solution overview · decisions and trade-offs · domain changes (schema) · database (DDL) ·
contracts (full request/response) · events · integrations · configuration · test impact ·
testable acceptance criteria. Every technical decision MUST respect the constitution OR
declare a justified override, cite the project pattern it follows, and flag breaking
changes.

**Format:** the spec opens with `<!-- mgr-spec-format: 2 -->` and each acceptance criterion is
identified as `CA-<n>` — the identity is what a reproval cites (L1.1); the text is written in the
user's language. Each external input the change reads is an `IN-<n> [<class>]` (several classes:
comma-separated), and under it each state its classes require is one list item,
`- **<class>/<state>:** <outcome> (CA-<n>)` or `- **<class>/<state>:** limit: <reason>`. A change
that reads no external input says `**IN-none:** <reason>`. Each premise about a third-party tool
with no source read is a `PM-<n>`, with the source to read or the command to run. Classes and states
are a closed vocabulary: `spec validate` names the unknown and the missing ones. A list item that
opens with `**<class>/<state>:**`, two words with no whitespace, `/`, `*` or `:`, joined by `/`, is reserved
for states: anywhere else it is reported as `SPEC-6`; a line that is already a criterion (`CA-<n>`) or an
input (`IN-<n>`) is not read as a state. Run `node {{MGR_RUNTIME}} spec validate`
before the checkpoint; it checks structure only, never whether a criterion is good.

**Architectural change detection (mandatory):** if the spec introduces a new communication
style, new persistence/messaging technology, new layering pattern, a public contract
break, or a new external dependency → propose an ADR and invoke `adr-create` in invoked
mode, passing context/decision/alternatives/consequences pre-filled from the spec. The ADR
references the spec and `06-completion.md` references the ADR back.
**CHECKPOINT 2 (blocking):** approve / adjust / abort.

### Phase 4 — Plan (`04-plan.md`)
Tasks organized by **priority P0 (blocking) / P1 (core) / P2 (complementary)** —
NEVER by fixed architectural layers. The order within each priority comes from the
**dependency DAG**: every task declares an explicit `depends_on`.
**Granularity:** task ≤ 30 min (target), ≤ 60 min (hard). A task is defined by the complete behavior it
delivers, not by its file count: a task that delivers a whole behavior may touch more than 3 files, and
`PLAN-3` reports that as a warning. Anything bigger than the time limits is split BEFORE the checkpoint.
**Format:** the plan opens with `<!-- mgr-plan-format: 1 -->` and each task declares its fields
with English keys — `priority`, `depends_on`, `files`, `artifact`, `done_when`, `helper_skill`
and the optional `status` (`todo` or `done`), which `node {{MGR_RUNTIME}} spec next` reads,
and the optional `determined` (`forma` when the task gives the exact artifact — the exact text,
signature or line — and `decisao` when a choice is left open; closed vocabulary, an identity like
`status`; any other value is `PLAN-13`, an error under the plan marker and a warning without it),
and the optional `risk` (`data`, `security` or `contract`, for a task that can lose user data, touches
security or permission, changes a public contract or an installed layout; any other value is `PLAN-14`,
an error under the plan marker and a warning without it).
A task is of risk when it declares `risk` or when its `determined` is `decisao` (in both, an empty or unknown value counts too); with the execution
log in format 3, the one of the template, only a task of risk gets its own review during execution.
The keys are the parseable identity; the values are written in the user's language. `artifact`
is the rail of L4.3: name, shape, signature and QUANTITY. Run `node {{MGR_RUNTIME}} spec validate` on the plan
before the checkpoint — it checks structure only, never judgement.
Each task lists: goal, files, dependencies, suggested helper
skill (`junit-clean` for Java test tasks, `code-analyzer` for review), and a done
criterion.
Before CHECKPOINT 3, every rule that the plan changes or creates is searched in the project, and the plan
gets the section "Lugares de cada regra" (template `04-plan.md`): for each rule, the search pattern, one
place per line ending in `[code:<path>:<line>]`, and what the search did not cover. A place that does not
exist fails `PROV-2`. A place forgotten by an approved rule is corrected in the execution and
counted as `L4.3` says.
**CHECKPOINT 3 (blocking):** approve plan / adjust / abort.

### Phase 5 — Execution (delegated to the `spec-execute` skill)
With the plan approved, invoke the `spec-execute` skill passing the slug. It loads the
tiers from disk (constitution, brief, spec, pending tasks), executes the DAG P0→P1→P2
with the development premises (security, performance, resources, clarity — vocabulary,
not a checklist), records `05-execution.md`, applies the checkpoints per priority block (`L4.8`),
runs the block review before the last `spec done` of each block (log in format 3), and applies the
context/hand-off control. **No automatic git** — commit/push only with explicit
confirmation (Phase 6).
Resuming an interrupted execution: invoke `spec-execute` directly, without going through
planning again.

### Phase 6 — Completion (`06-completion.md`)
Summary of what changed · tests (green?) · INCREMENTAL update of `/docs/sdd/` (diff)
· links to created ADRs · the four numbers of "Defects that escaped" · pending items.
**Before the commit: `commit-check`.** Before displaying the commit message and asking, run
`node {{MGR_RUNTIME}} spec commit-check <slug>`. On exit 1, do not ask: show the refusal, send the
paths it names to an independent review (`mgr-review`, which did not write them), record that review
with `node {{MGR_RUNTIME}} spec reviewed <slug> <taskId>` (or `--degraded <reason>`, with the reason
declared) and run the check again. What that review leads you to correct is reviewed again before it is recorded. Stage each reviewed file whole: a partial staging is refused. A
review that covers more than one task is recorded with the plan task that asked for it. The block
review is recorded the same way, on the task that closes its block.
**Commit (with confirmation, never automatic):**
if the policy is enabled, PREPARE the commit per the `### Commits` rules of the CONSTITUTION
(header limit from `Commit header max:` — absent or `[TO CONFIRM]`: the header limit written in
§5; more than one number or unclear → STOP and ask; none → 72; the what not the how), DISPLAY message + files and ASK; execute
only on an explicit "yes".
**Push (with confirmation and guards):** only the spec's branch; never force-push; first
display the checklist (gates green, convention ok, `git log origin/<branch>..<branch>` of
what goes up) and ask; diverged remote → halt; PR flow → suggest opening the PR.
**Final review (the closing gate, mandatory: `L6.2`):** commission the `code-analyzer` to `mgr-review`,
in the full mode, over the whole feature, before the human commit. What is corrected after it is reviewed again by
`mgr-review`, and only that, before `spec reviewed` (`L6.2`).
**AI-First evidence (conditional on the CONSTITUTION):** check the project policy.
`enabled` → invoke `evidence-capture` passing the slug (MANDATORY on every feature —
policy is not a per-case choice); it records `specs/<slug>/ai/`, updates `ai/index.md`,
and `06-completion.md` references the feature's `ai/`. `disabled` or absent → skip,
without asking again (changing the policy = editing the CONSTITUTION).
**Archive (only after the PR is merged, never before):** suggest `node {{MGR_RUNTIME}} spec archive <slug>` to archive the feature; the command refuses if the plan has an open task, if the completion does not declare the SDD, or if `sdd-check` fails.

## Active context control (Law of the flow — NEVER compact)

Execution laws (binding — they take precedence over this file's prose): {{MGR_LAWS}}
This skill's role is **Planner**. Context control is **L3.1–L3.8**: mandatory tiers, archiving
and hand-off on the first of three triggers (end of a block, the runtime ceiling reported by
`spec done`, or the window percentage: 75% / ~95%), and the ANTI-COMPACTION hard rule.
Writing the hand-off does not always end the session (L3.4): at the end of a block with the context
measured below the ceiling, the work goes on in this session after the block checkpoint
(`L4.8`); at the ceiling, at ~95% (or still >75% after archiving), or at the end of a block with
the context not measured or measured with no ceiling, it goes on in a new session.

(During Phase 5, the detailed control — archiving, hand-off, anti-compaction — is
driven by `spec-execute`; the laws above also apply while planning.)

## Behavior rules

1. **The constitution is law.** A violation requires an explicit documented override.
2. **CHECKPOINTs 1 to 3 are blocking.** Never skip; waiting for the answer is mandatory. The checkpoint
   at the end of a priority block follows `L4.8`.
3. **Security first** in every task: input validation, authn/authz, errors that leak no
   info, sanitization against injection, secrets never hardcoded.
4. **Good practices as the default:** SOLID, DRY without excess, null safety, immutability
   where it makes sense, consistent error handling.
5. **Patterns by necessity** — every use justified by the concrete problem.
6. **Custom skills take priority** when they cover the task.
7. **No automatic git action.** Commit and push exist ONLY via the versioning policy's
   confirmation flow (Phase 0/6); force-push and pushing to a protected branch, never.
8. **Fail early:** ambiguity in the brief → ask before the PRD; a hole in the PRD →
   ask before the spec. Asking costs less than redoing.
9. **Do not invent:** not derivable from the spec/code → `[TO DEFINE]` + a question at the
   checkpoint.
10. **Language:** the configured output language (the `Output language:` line above); if
    unresolved, the language of the existing CONSTITUTION/SDD.
11. **Priorities + DAG, never fixed layers.**
12. **Mandatory granularity** (≤30/60 min); a task is a complete behavior, and more than 3 files is a `PLAN-3` warning.
13. **Active context control, never compaction** — L3.1–L3.8 in {{MGR_LAWS}}.
