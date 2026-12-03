# ADR-0041: Log de execução com formato declarado, e o status da task escrito pelo runtime com a lista de progresso derivada

Date: 2026-12-02
Deciders: Mauri Reis

## Status

Accepted

## Context

O registro do que cada task fez não tinha quem o conferisse. Na fatia `robustez-revisao-externa`,
12 de 29 tasks `done` ficaram sem linha de custo, e não houve nenhuma revisão por task registrada; o
único gate interno registrado foi o do fechamento (`specs/process-guardrails/02-prd.md:74`, `:81`).
O `status` de cada task era editado à mão, e o plano não mostrava o conjunto do que já estava feito. O
autor pediu que cada task concluída recebesse um "check de realizado" visível no plano
(`specs/process-guardrails/02-prd.md:293`).

O ADR-0014 fixou o `status` como fonte única do estado da task, com vocabulário fechado (`todo` e
`done`), e rejeitou subir a versão do marcador do plano porque a mudança era aditiva.

**Reference:** Technical spec at specs/task-progress-log/03-spec.md.

## Decision

- **O log de execução declara o formato** por `<!-- mgr-execution-format: 1 -->`, sozinho numa linha.
  Com ele, o `spec validate` confere, para cada task `done` do plano: o bloco `## <taskId> — <título>`
  (`EXEC-1`), um `review` cuja primeira palavra é exatamente `independent` ou `degraded` (`EXEC-2`) e a linha da task em
  `## Custo de comissão` (`EXEC-3`), todos erro. Sem o marcador, ou sem o log, nenhum `EXEC-*`. O log que
  não pode ser lido (diretório, link, FIFO, sem permissão, pasta acima trocada) é `EXEC-0`, aviso com o
  caminho e o estado, não isento do `--strict`.
- **O plano ganha o bloco `mgr-progress`**, derivado do `status` (uma linha `- [x]`/`- [ ]` por task), como
  parte aditiva do `mgr-plan-format: 1`, sem versão nova. Quando o bloco existe, `PLAN-7` acusa a
  divergência com o `status`, na severidade da família de consistência. Plano sem bloco tem os mesmos
  achados de antes.
- **O runtime escreve o `status`.** `spec done <slug> <taskId>` marca a task `done` e regenera o bloco
  numa gravação só: lê o plano sem seguir link, relê e compara byte a byte antes de gravar, grava num
  temporário na mesma pasta e entra por `rename`. Recusa, sem gravar, com dependência aberta, com os
  `EXEC-1..3` da task no log marcado e com o log ilegível. `spec progress <slug> [--write]` mostra a lista
  e, com `--write`, regenera só o bloco. Os dois comandos rodam na CLI do pacote e no runtime do projeto.

## Alternatives Considered

- **`[x]` como fonte, sem `status`:** quebra o vocabulário fechado do ADR-0014 e a `PLAN-6`.
- **`[x]` escrito à mão no cabeçalho da task:** seriam duas fontes editadas à mão, a divergência que se
  quer evitar, e mudaria a forma do cabeçalho de task que o parser reconhece.
- **`mgr-plan-format: 2` para o bloco:** a mudança é aditiva, o mesmo critério pelo qual o ADR-0014
  rejeitou a versão 2; e as fatias seguintes mudariam o significado de um formato já entregue.
- **Recusar o `spec done` sem o log marcado:** seria retroativo sobre os logs existentes, que não
  prometeram o formato (CONSTITUTION §2.7).

## Consequences

### Positive
- A task fechada pelo `spec done` tem o registro conferido no momento em que fecha, e o plano mostra o
  conjunto do que está feito.
- O log em formato 1 não muda de significado quando as fatias seguintes subirem a versão.

### Negative
- O `status` passa a ter um escritor no runtime, além da edição à mão, que continua válida.
- Os campos e os títulos de um plano CRLF passam a ser lidos (antes, só o marcador era reconhecido, e todas
  as tasks saíam `todo`), e um plano CRLF pode ganhar achados que não tinha. O log CRLF também passa a ser
  lido (antes, nenhum bloco).

### Risks and Mitigations
- **Risco:** o plano mudar entre a leitura e a gravação. — **Mitigação:** releitura byte a byte antes de
  gravar, que recusa com `plan-changed`. — **proved by:** `test/sdd/plan-progress-disk.test.js` e
  `test/commands/spec-done-progress.test.js` (plano editado entre a leitura e a gravação); o primeiro fica
  vermelho com a comparação retirada (mutação registrada no log da fatia). **Limite declarado:** a troca entre a releitura e o `rename` não é detectada
  [NOT VERIFIED].
- **Risco:** o bloco divergir do `status` por edição à mão. — **Mitigação:** `PLAN-7` no `spec validate`
  e `spec progress --write`. — **proved by:** `test/sdd/plan-progress-rules.test.js` (`PLAN-7`) e
  `test/commands/spec-done-progress.test.js` (`--write` deixa o `spec validate` sem `PLAN-7`).
- **Risco:** o comando seguir um link e gravar fora do repositório. — **Mitigação:** leitura sem seguir
  link em nenhum componente do caminho, e o slug aceito só se estiver em `specs/`. — **proved by:** os
  casos de link, ancestral trocado e slug com `..` em `test/sdd/plan-progress-disk.test.js`.

## Emenda de 2026-12-02 — revisão externa, rodada 3 (task-progress-log, spec §18)

A Decision diz "Plano sem bloco tem os mesmos achados de antes", e a Negative diz que um plano CRLF pode
ganhar achados que não tinha. As duas frases se contradiziam (R3-S1). Valem assim:

- **Plano sem bloco não ganha `PLAN-7`.** Os achados de um plano sem bloco mudam em três casos: a leitura
  CRLF, declarada em Negative; a regra nova `PLAN-12` (ID de task escrito mais de uma vez; `PLAN-8` a
  `PLAN-11` estão reservados pela spec do `process-guardrails`); e o marcador de formato escrito em várias
  linhas, que deixou de declarar o formato (R1-P4): o plano ganha `PLAN-0`, perde `PLAN-4`, e a
  consistência passa a aviso.
- **A escrita recusa, sem gravar, mais estados do plano:** `progress-block-unclosed` (bloco aberto sem
  fecho), `plan-not-utf8` (bytes que não voltam iguais da decodificação), `task-duplicated` (ID repetido) e
  `progress-block-malformed` (borda seguida de mais de um `\r`), além dos que a Decision lista.
- **A releitura distingue permissão de troca:** sem permissão é `no-permission`; trocado é `plan-changed`.
