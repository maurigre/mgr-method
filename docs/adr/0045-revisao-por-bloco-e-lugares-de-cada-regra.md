# ADR-0045: Revisão independente por bloco, lugares de cada regra e exceção ao checkpoint de bloco

Date: 2026-12-31
Deciders: Mauri Reis

## Status

Proposed

## Context

A revisão independente de toda task, exigida pela `spec-execute` e cobrada pelo `EXEC-2` do formato 2 do log, foi medida numa fatia com 52 tasks revisadas (`specs/process-token-economy/evidence/uc6-medicao-3.md`, resumida na emenda de 2026-12-26 do ADR-0044):

- A revisão por task achou 0,17 defeito por task, contra 2,1 na base de comparação.
- 8 problemas passaram pelas revisões de task: 6 apareceram na revisão externa e 2 no gate de fechamento. Os 6 da revisão externa viraram tasks novas.

A hipótese, não medida, é que o defeito escapa porque a task entrega um pedaço do comportamento e a revisão só vê esse pedaço. A medição não isola a causa: o pacote restrito, o esforço menor do revisor e o tamanho das tasks mudaram juntos.

O método também não exigia que o plano listasse todos os lugares que usam uma regra alterada, e o limite de 3 arquivos por task (`PLAN-3`, erro em plano com marcador) empurrava o plano a dividir um comportamento em pedaços.

A `L4.8` manda esperar o usuário em todo checkpoint. O modo automático de continuidade, a entregar na Parte 2 da mesma feature, precisa de uma exceção, e ela tem de ser decidida antes de existir código que a use.

**Reference:** Technical spec at specs/continuidade-de-sessao/03-spec.md.

## Decision

1. **A task é um comportamento completo.** Mais de 3 arquivos passa a dar `PLAN-3` como aviso, em todo plano. O trilho do artefato (`L4.3`) continua.
2. **O plano lista os lugares de cada regra.** Para cada regra alterada, a seção "Lugares de cada regra" traz o padrão buscado, os lugares achados, cada um com `[code:<caminho>:<linha>]` conferido pelo `PROV-2`, e o que ficou sem cobertura. Um lugar esquecido de uma regra aprovada é corrigido na task que o acha e contado em `outside_list` (`L4.3`). Qualquer outro erro do plano continua parando o trabalho (`L4.4`).
3. **A revisão independente é do bloco.** Antes do último `spec done` de cada bloco de prioridade, o `mgr-review` revisa em modo completo o diff do bloco contra a spec inteira. O gate de fechamento continua. O que se corrige depois de uma revisão é revisado de novo, só no que mudou, antes da prova (ADR-0042).
4. **Só a task de risco tem revisão própria.** É de risco a task que declara `risk` (`data`, `security` ou `contract`) ou cujo `determined` é `decisao`. Ela segue com o `mgr-task-review` e o pacote. O valor de `risk` fora do vocabulário dá `PLAN-14`, o de `determined` dá `PLAN-13`, e nos dois casos a task conta como de risco até ser corrigida.
5. **O log de execução ganha o formato 3.** A task sem risco registra `review: block`, e cada bloco fechado tem `## Block P<n> — <título>` com `review`, `summary`, `open` e `outside_list`. Registro ausente ou incompleto dá `EXEC-5`, e o `spec done` recusa a task que fecha o bloco. A tabela de custo é a do formato 2. Os logs nos formatos 1 e 2 são conferidos como antes, com uma exceção: o `EXEC-4`, que é aviso, deixa de fazer o `spec done` recusar a task no formato 2. Neles toda task mantém a revisão própria.
6. **O achado é corrigido na hora**, em todos os lugares do mesmo tipo, sem criar task. Só o usuário adia uma correção, e o adiamento é contado em `open`.
7. **A medida de qualidade passa a ser o defeito que escapa** para o gate de fechamento e para a revisão externa, no lugar de achados por task. O `06-completion.md` traz os quatro números e a declaração de que o resultado é indício, não prova.
8. **A `L4.8` ganha uma exceção, só para o checkpoint de fim de bloco.** Ele não espera o usuário quando três condições valem, lidas do disco: modo automático ligado pelo usuário e válido para a pasta; registro do bloco com `independent` e `open: 0`; e `summary` gravado. Condição que não pôde ser conferida não vale. PRD, spec, plano, commit e push sempre esperam. Hoje o runtime não tem o modo automático, então a exceção nunca se aplica.

**O que esta decisão emenda:**

- **ADR-0010:** o gate de validação passa a ter três usos: a revisão do bloco, o gate de fechamento e, pelo `mgr-task-review`, a task de risco.
- **ADR-0012:** a granularidade estourada (`PLAN-3`) deixa de ser erro em plano com marcador e passa a aviso.
- **ADR-0041:** o log ganha o formato 3 e o `EXEC-5`; o `EXEC-2` aceita `block` no formato 3, em task sem risco.
- **ADR-0044:** a revisão por pacote e o `mgr-task-review` ficam para a task de risco, e a medida da CA-31 (achados por task revisada) é substituída pela do item 7.

## Alternatives Considered

- **Mudar as regras só na prosa:** a revisão por task é cobrada pelo `EXEC-2` do formato 2, então a prosa contradiria o validador.
- **Afrouxar o formato 2:** logs existentes passariam a ser julgados por outra regra (CONSTITUTION §2.7).
- **Manter o `PLAN-3` como erro:** o número de arquivos não prova que a task tem dois comportamentos, e o erro obrigaria a dividir uma task que entrega um só.

## Consequences

### Positive
- A revisão vê o comportamento inteiro do bloco, e não um pedaço por task.
- O runtime recusa fechar um bloco sem o registro da revisão dele.
- Fechar um log de formato 3 com pendência mostra o texto de cada `EXEC-*`, e não só o código.

### Negative
- Um defeito de task sem risco só é visto por revisor independente no fim do bloco, quando outras tasks já podem depender dele.
- A classificação de risco é julgamento do planejador, conferido só na aprovação do plano.
- A conferência do registro é de forma: o runtime não sabe se a revisão foi forte nem se a busca cobriu tudo.

### Risks and Mitigations
- **Risk:** um bloco fecha sem a revisão registrada. — **Mitigation:** o `spec done` recusa e o `spec validate` acusa `EXEC-5`. — **proved by:** `test/commands/spec-done-progress.test.js`, `test/sdd/execution-rules.test.js`.
- **Risk:** uma task de risco passa com `review: block`. — **Mitigation:** o `EXEC-2` recusa e diz por que ela é de risco. — **proved by:** `test/sdd/execution-rules.test.js`.
- **Risk:** as condições da exceção à `L4.8` divergirem entre lei e skills. — **Mitigation:** o texto existe só na lei, e um teste recusa a cópia. — **proved by:** `test/conteudo/planning-rules.test.js`.
- **Risk:** a revisão por bloco não reduzir os defeitos que escapam. — **Mitigation:** os quatro números do `06-completion.md` de cada feature. — **proved by:** [NOT VERIFIED] (nenhuma feature foi medida sob esta regra).
