<!-- mgr-execution-format: 3 -->
# Execution — <feature>

<!-- Real-time log, written while each task runs. The marker above declares the format: with it, the
     MGR runtime's `spec validate` checks that every task `done` in the plan has its block here, and a
     row in the cost table. A task without risk declares `review: block`; a task of risk (`risk` or
     `determined: decisao`; in both, an empty or unknown value counts too) declares its own review, `independent` or `degraded`. When every task of a
     block is `done`, the block's record (`## Block P<n> — <title>`) must carry `review`, `summary`,
     `open` and `outside_list`; `spec done` refuses the task that closes the block until it is complete, with each field once
     and no second record of the same block.
     The block heading, the field KEYS and the `## Custo de comissão` heading are format identity and
     stay as written; the VALUES, and the column header of the cost table, are written in the user's
     language (`spec cost --write` writes that header when it creates the table). `degraded` is only
     valid with the reason: the tool checks it in the record of the block, and in the block of a task it
     checks the first word only, so there writing the reason is on you. -->

## P0.1 — <title>
- **files:** <paths>
- **decisions:** <decisions taken, each with its source>
- **tests:** <result, with the command that produced it>
- **review:** block

## Block P0 — <title>
- **review:** independent · <reviewer> · <findings> (or: degraded · <reason>)
- **summary:** <behavior delivered by the block>
- **open:** <number of findings left open>
- **outside_list:** <number of places found outside the plan's list>

## Custo de comissão

| task | agent | model | effort | turns | cache read | cache created | output | determined | lines |
|---|---|---|---|---|---|---|---|---|---|
| P0.1 | <agent> | <model> | <effort> | <turns, or —> | <cache read, or —> | <cache created, or —> | <output, or —> | <forma or decisao> | <lines> |
