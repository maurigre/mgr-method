---
name: spec-execute
description: Executes the approved plan of an SDD feature (specs/<feature>/04-plan.md) task by task, respecting the dependency DAG and the P0/P1/P2 priorities, applying the development premises (security, performance, resource usage, clarity) and active context control (tiers, hand-off). Invoked by spec-create after plan approval, or directly to resume an interrupted execution. Use when the user asks to execute the plan, implement the approved tasks, continue or resume a feature's implementation. Requires an approved plan; no automatic git action.
license: Source-Available v1.0. LICENSE has complete terms
---

# spec-execute — Executing the plan

Output language: {{MGR_USER_LANGUAGE}} — all user-facing interaction and generated artifacts
use this language; generated file names and rule IDs stay in English.

You implement a feature whose plan was already approved, task by task. You do NOT plan
(that is spec-create's job) and do NOT run git automatically (commit/push only via
confirmation, at closing).

## Initial load (hand-off via disk — never via conversation memory)

0. **Resolve the paths, do not assume them.** `node {{MGR_RUNTIME}} spec status <slug> --json`
   returns `specRoot`, the resolved `path` of each artifact and `handoff`. If the runtime is
   missing, STOP as described in "MGR runtime (mandatory)" below. If it exits 1, show its message and STOP — never continue with a path built from the convention.
   The payload's `basis` is `file-existence`: an artifact on disk is not an approved artifact.
1. **Resumption first:** if the `handoff.path` returned in step 0 exists, load ONLY the saved
   state, skip completed tasks and warn: "Resuming <slug> from task <id>."
2. Otherwise, load the tiers from disk:
   - **S:** `docs/sdd/CONSTITUTION.md` + `01-brief.md`
   - **A:** `02-prd.md` + `03-spec.md` (approved)
   - **B:** pending tasks from `04-plan.md`
3. Validate the entry gate: `04-plan.md` exists and is approved (spec-create's
   checkpoint 3). No approved plan → STOP and hand back to `spec-create`.
4. **mgr-code:** probe the `mgr-mcp`. ON → retrieve repo patterns and similar
   implementations; record decisions when finishing. OFF → warn visibly and proceed.

## MGR runtime (mandatory)

`<project-root>` is the nearest directory, from the working directory upward, that contains
`.mgr-core/manifest.json`; run every command below from it.

Every call is `node {{MGR_RUNTIME}} <command>`, run from `<project-root>`.

**Stop trigger:** the file `{{MGR_RUNTIME}}` does not exist under `<project-root>`, or a call exits
with a module-not-found error.

> **STOP — the MGR runtime is missing.** `{{MGR_RUNTIME}}` was not found under `<project-root>`. Do **not** continue this flow by hand: do not write the document, implement the task or edit `.mgr-core/` yourself. To restore it, run at `<project-root>`: `npx mgr-method@<version> update`, where `<version>` is the `version` field of `.mgr-core/manifest.json`. If that file does not exist either, this project is not installed: run `npx mgr-method@latest install`. Then invoke this skill again.

Reproduce the text above in the output language.

## Development premises (applied in EVERY task)

Four permanent lenses, governed by one sovereign discipline:

> **Vocabulary, not a checklist.** Patterns, resilience layers and abstractions come in
> ONLY with evidence of need (a spec requirement, a measured bottleneck, a real failure).
> "Might be useful someday" is not evidence. YAGNI and KISS beat sophistication. When in
> doubt about needing a pattern: ASK, never presume.

1. **Security** — validation/sanitization at the boundary; parameterized queries (never
   concatenate SQL/JPQL with input); sensitive data masked in logs; secrets never
   hardcoded (external configuration); least privilege. Cross-check with the threat
   model/spec.
2. **Performance** — avoid N+1 by design; projections instead of whole aggregates;
   pagination on any growing collection; data structure suited to the access pattern.
   Optimization beyond that ONLY with measurement (profiling) — without a number, it is
   guessing.
3. **Resource usage** — process in streams/batches instead of loading whole collections;
   cache only with invalidation thought through; connections via pool and always closed
   (try-with-resources); prefer immutability to locks; explicit concurrency only with a
   measured gain.
4. **Clarity and simplicity (Clean Code)** — small methods/classes; guard clauses/
   early return; no null returns; specific exceptions; fail fast; avoid unnecessary
   comments, duplication, ambiguous booleans and excessive parameters; SOLID and DRY in
   service of clarity, never as dogma (premature DRY couples).
   **Names:** variables, methods and classes express what they store or do, concisely.
   One-letter or meaningless names are FORBIDDEN (`a`, `b`, `x`, `tmp`, `data`, `obj`);
   exceptions: short loop indices (`i`, `j`) and single-expression lambda parameters.
5. **Quality and language idiom** — apply the guide's quality rules
   (`docs/sdd/09-review-rules.md`, **Code quality** section) **while** coding:
   canon idioms (e.g. Java/*Effective Java*: `Optional` never as a parameter — `JQ-1`) +
   style/lint (Checkstyle). The idioms catch what the linter does not; do not leave it
   for the end.

Per task, record in the execution log an `Applied premises` block with what was applied
**and what was deliberately NOT applied with the why** (e.g. "no retry: local task, no
network call"). Marking the not-applied is what prevents over-engineering.

## Fidelity to the plan (the rail — do not improvise)

You follow the plan as a **rail**. Before each task, restate the **EXACT artifact** it
asks for — name, shape, signature and **quantity**. E.g.: *"1 `ProjectController` with
POST/GET/PATCH/DELETE"* — **not** four controllers, no renaming, no splitting, no
"improving" the shape.

- Do NOT change the shape, scope, quantity or names of artifacts on your own — even if it
  seems better. Optimizing/reorganizing outside the plan is **forbidden** here (that is
  `spec-create`'s role).
- If the plan really is wrong/insufficient (missing dependency, badly defined artifact) →
  **STOP** and report back to `spec-create`; replanning is not your role.
- A place forgotten by a rule the plan already approved (one missing from its "Lugares de cada regra")
  is corrected together with the task that finds it, and counted in `outside_list` of the block record.
  A task that deletes or shortens a file named in that section has its line there updated, by you, when the task
  closes; `PROV-2` accuses only a file or a line that no longer exists.
  Any other plan error still stops you, as above.
- Technical doubt → **search a solid source** (canon/official docs); not finding one →
  **ASK**. Never invent, never improvise to "keep moving".

## Commissioning a task — ask which model, do not assume

Implementing one approved task is closed work: the plan already declares its exact artifact, and it
asks nobody. That makes it an agent's job. **The block checkpoints stay here**, because an agent
cannot ask a human; when they wait is `L4.8`.

`node {{MGR_RUNTIME}} agents execution --json` returns the model and the effort declared for execution. Commission
`mgr-task` with that model, hand it the task **by path** — the plan file and the task id — and take
what it reports back into the log yourself.

**Runtime missing:** STOP as described in "MGR runtime (mandatory)" above.

**Fallback:**
- **The delegation comes back saying the agent does not exist** — a freshly installed agent can take
  a moment to become available. Do not retry in a loop: implement it yourself and say so.

Say in the log which of the two paths you used. **The agent cannot see this conversation**, so a
decision taken out loud and never written to disk does not reach it. This is the same rule L2.1
already states; here it has teeth.

**When the plan does NOT declare the exact artifact, the task is a `decisao` task** — the agent is
asked to decide rather than to build. A `decisao` task is commissioned to `mgr-task` by default, and
the model stays the one of the `execution` intent. It runs here, in the orchestrator, only when the
engine cannot commission it (the agent does not exist, or the engine has no agent). Then its cost row
carries `orquestrador` with `—` in the four measured columns, and the reason goes in the `decisions`
field of the task's log block. Sharpening the plan until it declares the artifact is still allowed.
**In doubt, commission**: commissioning too little costs reasoning, commissioning too much costs
tokens, and reasoning is the one thing this method will not trade away.

**Write down which of the two it was, in the plan, before you commission.** The class goes in the
task's `determined` field. The commission is
`forma` when the plan gives that task's exact artifact — the exact text, signature or line — and
`decisao` when a choice is left open, and the cost record carries that column next to the tokens. Declaring it at planning
time is what makes it evidence: the same call made afterwards, by whoever wants the answer, is not
a measurement of anything. **What the two cost is not established here** — these records exist so
that it can be, and this file claims no factor until they say one.

**The validation gate is outside this criterion.** Sending the review to `code-analyzer` is
delegation for **correctness** (`L6.2`), never for cost: the window that wrote an artifact is the
worst auditor of it. Cost never decides whether the gate runs.

## Execution (real-time log in `05-execution.md`)

- Respect the DAG: a task only starts with its `depends_on` completed; order P0 → P1 → P2.
- **Record the state as you go.** When a task is finished, close it with
  `node {{MGR_RUNTIME}} spec done <slug> <taskId>` instead of editing its `status` by hand: in one write
  it sets `- **status:** done` and regenerates the progress block of `04-plan.md`, and it refuses
  (exit 1, plan unchanged) while a dependency is open. The `status` is the only mechanical record that
  the task closed: without it `node {{MGR_RUNTIME}} spec next` can only offer the first task that *can*
  start, and says so. The vocabulary is closed — `todo` or `done`, in English — and anything else is
  reported as `PLAN-6`. After editing the plan by hand, run
  `node {{MGR_RUNTIME}} spec progress <slug> --write` to regenerate the progress block from the status.
- **The log block of each task** in `05-execution.md` is `## <taskId> — <title>` with the fields
  `files`, `decisions`, `tests` and `review`, plus one row of the task in `## Custo de comissão`. With
  the marker `<!-- mgr-execution-format: N -->` on its own line, with `N` 1, 2 or 3, `spec validate` reports a
  missing block, review or cost row as `EXEC-1`..`EXEC-3`, and `spec done` refuses the task until they exist.
  In format 3 the `review` field of a task without risk is `block`, which means the block review covers it;
  a task of risk keeps its own `independent` or `degraded`. Each priority block also has a record in the same
  file, `## Block P<n> — <title>`, with the fields `review` (starts with `independent` or `degraded`; `degraded`
  is followed by its reason), `summary` (not empty), `open` (how many findings stayed open) and `outside_list`
  (how many places were found outside the plan's list). `spec done` of the task that closes a block refuses
  (`EXEC-5`, which names the block and the field) until that record is complete, has each field once and is the only one of the block.
- Per task: implement → run tests → **self-check** (fidelity to the planned artifact; premises
  applied; quality/language idiom per the guide) → fix or, in doubt, ask → record (task,
  files, decisions, premises, result). Test task in a Java project → invoke `junit-clean`
  with the scope. The self-check stays in every task, and it does not replace the review of a task of risk
  or the block review.
- **A known defect does not leave the task.** "Left for the gate" is not a destination. Behaviour that is
  wrong against the spec or the plan, data that can be lost and documentation that states something false
  are fixed at once, in the task that found them and in every place of the same kind, whoever found them and
  whatever the review called them. No new task is created for a finding, and each place that was outside the
  plan's "Lugares de cada regra" is counted in `outside_list`. When the fix changes the spec or
  does not fit the approved work, STOP and ask (`L4.5`): only the user defers it, and their answer goes in the
  `decisions` field. Code that was there before this work follows `L6.6`: ask before editing it. A
  preference (wording, organization) is not a defect: apply it when the planned artifact stays the same,
  otherwise drop it, and create no task for it.
- **A task is of risk** when its plan declares `risk` (`data`, `security` or `contract`; an empty or
  unknown value counts as risk too) or when its `determined` is `decisao` (an empty or unknown value, too). Only a task of risk gets its own
  review. Every other task registers `review: block`, and its block review covers it.
- **This is the rule of a log in format 3.** In a log in format 1 or 2, every task keeps a review of its own
  (`independent` or `degraded`), commissioned as the review of a task of risk is, no block record is
  asked, and a forgotten place is counted in the task's `decisions` field.
  To take the review by block in a feature already started, change the marker to `3` by hand (from
  format 1, see "A log in format 1" first) and write the record of each block already closed: `EXEC-5` asks
  for it. Its `review` is `degraded · reviewed task by task`, and `independent` only after `mgr-review` reviews
  that block. Its `outside_list` is the sum of the forgotten places counted in the `decisions` of its tasks. The `independent` of the tasks already closed stays valid.
- **Who reviews is not who wrote.** A task of risk is reviewed by `mgr-task-review`, which runs the
  `code-analyzer` (`node {{MGR_RUNTIME}} agents task-review --json` gives its model and effort). If the
  installation has no `mgr-task-review` (an old one), commission `mgr-review` instead and declare the
  degradation in the log. The closing gate and the block review stay on `mgr-review`. Either agent reviews in its own
  context, reloaded from disk, without the conversation that produced the code. The window that wrote an artifact carries the reasoning that
  produced its defect, and is the worst auditor of it. Where the engine cannot isolate the
  context, review anyway and say so in the log, as the `review` field: `degraded · reviewed in the authoring context`
  (a log in format 1 or 2 accepts a `review` that starts with `independent` or `degraded`; a log in format 3 also
  accepts `block`, and only in a task without risk). Declared degradation is acceptable; silent degradation is the failure.
- **A task of risk runs its review from a review pack, not on the whole feature.** Build it with
  `node {{MGR_RUNTIME}} spec review-pack <slug> <taskId> --json` **before** the task's own `spec done`
  (after it, the snapshot belongs to the task itself and the pack refuses with `snapshot-invalid`):
  exit 0 writes `.specs-cache/<slug>/review/<taskId>.md`; exit 1 with `"outcome": "refused"` is a
  refusal, and its `reasons` carry the codes. The commission prompt
  has exactly 2 lines and nothing else: line 1 is the marker (see "Record what each commission cost"),
  line 2 is `review-pack: <path>`, the path of that file. The `code-analyzer` then reviews in its pack
  mode ("Per-task review from a review pack"): the diff of the task and the spec lines it cites,
  reading more from disk when the diff touches what they do not cover. The pack is a reading aid, never
  a source of rules, so the full guide and spec stay the authority.
- **No pack, no skipped review.** If `spec review-pack` is unknown (an old runtime: exit 1 with no
  `"outcome": "refused"` JSON) or refuses, commission the review in the full mode: line 1 is the
  marker, and in place of the `review-pack:` line name the paths the task changed and the diff of the
  task, as the review received before the pack. Write the `review` field as
  `independent · no review pack (<reason>)` (the reason is the first refusal `code` in `reasons`, or
  `not in this runtime` when the runtime does not know the subcommand).
  The log accepts that value because it starts with `independent`. The review of a task of risk is never skipped.
  What is corrected after it is seen by the block review; in a log in format 1 or 2, which has none, by a next round of
  the task's own review.
- **The block review comes before the block's last `spec done`** (log in format 3). When the last task of a priority block is
  implemented, commission `mgr-review` in the full mode, over the diff of the block and the whole spec, with no
  pack: line 1 of the prompt is the marker, then the tasks of the block, the paths they changed and the diff.
  Fix what it finds; a finding that stays open is counted in the block record's `open`, and only the
  user defers one. Then `mgr-review` reviews the corrections, and only them, in the full mode (the paths they changed and
  their diff), with the role `review` and the next round, until none is left to fix: a correction nobody reviewed is not
  recorded as reviewed (`L6.2`). Write the block record, then run `spec done` of the task that closes the block.
  The cost of each round goes in with `--role review`, and its proof with `node {{MGR_RUNTIME}} spec reviewed <slug> <taskId>`
  (or `--degraded <reason>`), both on that task. Without an independent reviewer, the block record says
  `degraded` with the reason. The per-task self-check does not replace this review.
- **The closing gate is commissioned without a pack:** the full review, on both axes, whole guide and
  whole spec, runs once there. Its corrections are reviewed as those of the block review are, before `spec reviewed`.
- **Execution checkpoint:** when each priority block completes (P0, then P1), show a
  summary and wait for the user's ok, except where `L4.8` allows going on without it.
- Every implementation decision traces to the spec, the constitution or the real code;
  whatever derives from none → `[TO DEFINE]` + a question (never invent).
- A task that reveals a plan problem (missing dependency, blown estimate) → STOP and
  report to the user; replanning is spec-create's role, not yours. The exception is a place forgotten by a rule
  the plan already approved, which "Fidelity to the plan" tells you to correct and count.
- **Project quality gates** (defined in the CONSTITUTION by `spec-init`): before marking
  a feature complete, run the verification build — coverage (JaCoCo and, if adopted,
  PITest) at the project thresholds, linters (Checkstyle/PMD/SpotBugs+FindSecBugs) and
  dependency checking (OWASP Dependency-Check) clean. Red gate → fix before moving on;
  a threshold unreachable without inflated tests → report to the user (do not inflate
  tests to hit a metric — junit-clean rule 12).
- **No automatic git.** Commit/push happen only at closing, via `spec-create`'s
  confirmation flow (the CONSTITUTION's versioning policy).
  **Before the commit: `commit-check`.** Before displaying the commit message and asking, run
  `node {{MGR_RUNTIME}} spec commit-check <slug>`. On exit 1, do not ask: show the refusal, send the
  paths it names to an independent review (`mgr-review`, which did not write them), record that review
  with `node {{MGR_RUNTIME}} spec reviewed <slug> <taskId>` (or `--degraded <reason>`, with the reason
  declared) and run the check again. What that review leads you to correct is reviewed again before it is recorded. Stage each reviewed file whole: a partial staging is refused. A
  review that covers more than one task is recorded with the plan task that asked for it. The block review
  is recorded the same way, on the task that closes its block.

## Token economy (discipline in every step)

- Read only what is needed (tiers/disk); do **not reprocess** what was already archived
  in `05-execution.md`/`.specs-cache`, nor reload a file already in context.
- Edit **fragments** instead of rewriting whole files; objective answers.
- Do not repeat context already on disk; **one** log block per task, structured (no long
  prose).
- **Record what each commission cost.** The consumption of a commissioned agent is in its own
  transcript, and it dies with the conversation unless it is written down. Open **every** commission of
  a task or of a review with this marker alone on line 1 of the prompt:

  ```text
  mgr-commission: <slug> <taskId> <role> <round>
  ```

  `role` is `task`, `task-review` (the review of one task) or `review` (the closing gate, and the block review on the task that closes the block); `round` is an integer from 1, with no leading zero. The marker is how
  the runtime finds the subagent transcript, so a commission without it cannot be measured. A new
  commission of the same task and role takes the **next** round number (2, then 3), never a number
  already used: after an interrupted commission, redo it with the next round, because two transcripts
  with the same marker make the command refuse with `commission-ambiguous`.

  When the commission ends, record its cost with the runtime instead of copying a number:

  ```text
  node {{MGR_RUNTIME}} spec cost <slug> <taskId> --role <task|task-review|review> [--round <n>] [--determined <forma|decisao>] [--lines <n>] --write
  ```

  `--round` defaults to 1 and must be the round of the marker: a round no commission carries is
  refused with `commission-not-found`, and a round another commission carries measures that other one. `--determined` is needed when the plan task has no
  valid `determined` value, that is, the field is absent or holds a value outside `forma` and `decisao`
  (an invalid plan value counts as absent). When both exist, they must agree. `--lines` is the size the
  task delivered; without it the cell is `—`. Without `--write` the command only prints the row it
  measured. It refuses, and writes nothing, when the marker is found in no subagent transcript
  (`commission-not-found`), when it is found in more than one (`commission-ambiguous`), when there is no
  `determined` from either source (`determined-missing`) or the two differ (`determined-mismatch`), when
  the log is not in format 2 or 3, and when there is no log. When the measurement is `unavailable` — the engine
  records no token usage (`engine-without-usage`), the subagent transcript has no usage record
  (`no-usage-record`), or the transcript cannot be read (`transcript-unreadable`) — the command prints the
  declaration of that degradation, with or without `--write`. With `--write`, the row is written with `—`
  in the four measured columns: the row stays, and no substitute value is ever written. `--json` prints
  the result as JSON.

  With `--role task-review`, `spec cost` also prints a warning line when the reviewer read whole one of
  the files that pack mode governs (counted in `fullReads`, which the JSON carries for every role). Put that warning in the task's log
  block; it is reported after the fact and does not undo the review.

  The row has ten columns, and the four measured ones are separate counts that are never summed:

  ```markdown
  | task | agent | model | effort | turns | cache read | cache created | output | determined | lines |
  |---|---|---|---|---|---|---|---|---|---|
  | P0.1 | mgr-task | haiku | low | 22 | 1840213 | 61450 | 9120 | forma | 28 |
  | P1.1 | orquestrador | opus | — | — | — | — | — | decisao | 11 |
  ```

  A task marked `done` with no row is a gap, not a zero. The orchestrator's own row is **not** made by
  `spec cost`: write it by hand, with an em dash (`—`) in all four measured columns — that is the
  declaration of absence, and the row still counts as present. The four are all integers or all `—`;
  a mix is reported (`EXEC-3`). A `0` there would claim it was free. This records a number the
  runtime measured; it adds no requirement about what a task does.

  **A log in format 1** (`<!-- mgr-execution-format: 1 -->`, the table with `tokens` and `chamadas`)
  is refused by `spec cost --write`. To migrate, change that marker to `2` by hand: the old rows stay
  valid as legacy rows (reported as a warning, since their number is the final context, not the
  consumption), and the rows written from then on take the ten columns. A log in format 3 takes the same ten
  columns as format 2.

  `determined` is `forma` when the plan gave that task's exact artifact and `decisao` when a
  choice was left open. **It is closed vocabulary, and it is decided in the plan, before the task
  runs** — it takes no em dash, because every task has one of the two answers, and deciding
  afterwards, once the cost is known, measures the classifier instead of the task. **A value
  outside the two is reported, never accepted**, and so is a row that still carries the old
  six-column shape.

  `lines` is the size the task delivered, written when it closes — any integer, or an em dash
  when there is none. It is the competing variable, and without it the first column explains
  nothing.

## Active context control (throughout the execution)

Execution laws (binding — they take precedence over this file's prose): {{MGR_LAWS}}
This skill's role is **Executor**. Context control is **L3.1–L3.8**: mandatory tiers, archiving
and hand-off on the FIRST of three triggers (the end of a priority block, the runtime ceiling
reported by `spec done`, or the window percentage: archive at 75%, hand-off at ~95% or still >75%
after archiving), archiving by event (the end of each priority block and every N tasks, `L3.8`) when
neither the runtime nor the tool gives a real count, the ANTI-COMPACTION hard rule, and the rule that
a resumption loads only S/A/B(pending)/D — never archived E/F.

Both `block-end` and `ceiling` wait for the task that just closed to be recorded, never a task in the
middle; `block-end` also comes after the block checkpoint, which waits for the user except where
`L4.8` allows it. The window-percentage trigger writes the hand-off as soon as it is reached, even in
the middle of a task.

Writing the hand-off does not always end the session (L3.4). For `block-end` and `ceiling`, follow the
sentence of `spec done` (`handoff.endSession` with `--json`): at the end of a block with the context
measured below the ceiling, go on in this session after the block checkpoint (`L4.8`); at the ceiling, or at the
end of a block with the context not measured or measured with no ceiling, go on in a new session. The
window-percentage trigger (~95%, or still >75% after archiving) always ends the session.

A commission denied by the pre-commission hook, with the hand-off sentence (it names
`.specs-cache/handoff-due.json`), is the `ceiling` trigger of L3.4. Write the hand-off and stop: do not
retry the commission, and do not do the task yourself in the orchestrator to get around the denial. The
denial lifts when a new session starts; keeping this session going is the author's manual exit, by
deleting that file.

## Closing

All tasks completed → hand back to `spec-create` (or inform the user) for the Completion
phase: summary, SDD diff, ADRs, and the closing gate, the full review by
`mgr-review` over the whole feature, which is not optional (`L6.2`). If mgr-code is ON, record the execution's patterns and decisions in
memory.
