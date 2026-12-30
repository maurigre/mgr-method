<!-- mgr-execution-format: 2 -->
# Execution — <feature>

<!-- Real-time log, written while each task runs. The marker above declares the format: with it, the
     MGR runtime's `spec validate` checks that every task `done` in the plan has its block here, a
     `review` that starts with `independent` or `degraded`, and a row in the cost table; and `spec done`
     refuses a task until they exist. The block heading, the field KEYS and the `## Custo de comissão`
     heading are format identity and stay as written; the VALUES, and the column header of the cost
     table, are written in the user's language (`spec cost --write` writes that header when it creates
     the table). `degraded` is only valid with the reason; the tool checks the first word only, so
     writing the reason is on you. -->

## P0.1 — <title>
- **files:** <paths>
- **decisions:** <decisions taken, each with its source>
- **tests:** <result, with the command that produced it>
- **review:** independent · <reviewer> · <findings> (or: degraded · <reason>)

## Custo de comissão

| task | agent | model | effort | turns | cache read | cache created | output | determined | lines |
|---|---|---|---|---|---|---|---|---|---|
| P0.1 | <agent> | <model> | <effort> | <turns, or —> | <cache read, or —> | <cache created, or —> | <output, or —> | <forma or decisao> | <lines> |
