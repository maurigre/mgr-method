<!-- mgr-plan-format: 1 -->
# Plan — <feature>

<!-- Tasks by priority + DAG. A task delivers one complete behavior; ≤30 min target (≤60 hard).
     More than 3 files in a task is a PLAN-3 warning, not an error.
     `risk` is optional: `data`, `security` or `contract`. A task with `risk`, or with `determined: decisao`
     (in both, an empty or unknown value counts too),
     is of risk and gets its own review in execution; every other task is covered by its block review.
     The marker above declares the format: with it, the MGR runtime's `spec validate` (see the `spec-create` skill) checks presence too.
     Field KEYS stay in English (they are the parseable identity); the VALUES are written in
     the user's language.
     `status` is optional and its vocabulary is closed: `todo` or `done`, in English, because
     here the value IS identity. Absent means `todo`. Close a task with the MGR runtime's
     `spec done <slug> <taskId>` instead of editing its status by hand: it sets `- **status:** done`
     and regenerates the progress block, and the MGR runtime's `spec next` (see the `spec-create` skill)
     then tells you what to do next instead of guessing.
     The progress block (the `mgr-progress` borders, one `- [x]`/`- [ ]` line per task) is derived
     from the status and written only by `spec done` and `spec progress <slug> --write`; never edit
     it by hand. A plan without it is valid.
     Both examples below start at `todo` on purpose: a template that shipped a task pre-marked
     `done` would make the MGR runtime's `spec next` SKIP work nobody did. -->

## P0 — Blocking
### P0.1 — <title, in the user's language>
- **priority:** P0
- **depends_on:** []
- **files:** [<path>, <path>]
- **artifact:** <name, shape, signature and QUANTITY — the rail>
- **done_when:** <observable criterion>
- **helper_skill:** <junit-clean | code-analyzer | none>
- **determined:** forma
- **status:** todo

## P1 — Core
### P1.1 — <title>
- **priority:** P1
- **depends_on:** [P0.1]
- **files:** [<path>]
- **artifact:** <name, shape, signature and QUANTITY>
- **done_when:** <observable criterion>
- **determined:** decisao
- **status:** todo

## P2 — Complementary

## Lugares de cada regra

<!-- This heading is format identity and stays as written, in any language.
     One block per rule the plan changes or creates. Search the project before the checkpoint,
     and write the places the search found: one per line, each ending in [code:<path>:<line>].
     "Not covered" names what the search did not reach (e.g. installed copies, which change only with `update`).
     Shape of each block:
     ### the rule, by its ID in the PRD and its name
     - **Pattern searched:** the pattern and the paths
     - the place, what it says or changes, then its label
     - **Not covered:** what the search did not reach, or "nothing" -->
