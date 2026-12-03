<!-- mgr-execution-format: 1 -->
# Execution — <feature>

<!-- Real-time log, written while each task runs. The marker above declares the format: with it, the
     MGR runtime's `spec validate` checks that every task `done` in the plan has its block here, a
     `review` that starts with `independent` or `degraded`, and a row in the cost table; and `spec done`
     refuses a task until they exist. The block heading, the field KEYS, the `## Custo de comissão`
     heading and its 8 column names are format identity and stay as written; the VALUES are written
     in the user's language. `degraded` is only valid with the reason; the tool checks the first word
     only, so writing the reason is on you. -->

## P0.1 — <title>
- **files:** <paths>
- **decisions:** <decisions taken, each with its source>
- **tests:** <result, with the command that produced it>
- **review:** independent · <reviewer> · <findings> (or: degraded · <reason>)

## Custo de comissão

| task | agente | modelo | esforço | tokens | chamadas | determinado | linhas |
|---|---|---|---|---|---|---|---|
| P0.1 | <agent> | <model> | <effort> | <tokens, or — when not returned> | <calls, or —> | <forma or decisao> | <lines> |
