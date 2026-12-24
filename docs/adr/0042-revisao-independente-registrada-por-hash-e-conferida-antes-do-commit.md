# ADR-0042: Revisão independente registrada por hash e conferida antes do commit

Date: 2026-12-03
Deciders: Mauri Reis

## Status

Proposed

## Context

A correção de um achado era commitada sem revisão independente. Nas rodadas 2 a 7 da fatia arquivada `robustez-revisao-externa`, 15 de 32 achados do revisor externo caíram em linhas escritas por correções da rodada anterior, commitadas sem revisão independente (`specs/process-guardrails/01-brief.md:22`). A única conferência por hash que o método tem é a condição da revisão externa no `spec archive` (`src/sdd/archive.js:90-102`): ela só existe com o revisor externo ligado e só roda depois do merge. Na fatia A do `process-guardrails` (`task-progress-log`), as rodadas externas se repetiram três vezes (`specs/task-progress-log/06-completion.md`).

O commit do método só acontece pelo fluxo de confirmação das skills (L4.8), e o método não instala hook de git em projeto nenhum.

**Reference:** Technical spec at specs/review-proof-by-hash/03-spec.md.

## Decision

- **Prova interna:** `specs/<slug>/internal-review.json` registra, para cada caminho alterado contra o HEAD fora de `specs/`, o estado e a identidade do conteúdo:
  - `present`, com o `sha256` dos bytes do disco e o `oid` que o git daria ao arquivo;
  - `deleted`;
  - `submodule`, com o `commit`.
- **`spec reviewed <slug> <taskId> [--degraded <razão>]`** grava uma entrada nova. Uma revisão que cobre mais de uma task é registrada com a task do plano que a pediu.
  - As recusas são dado, e o texto sai nos dois idiomas.
  - Uma prova inválida nunca é sobrescrita.
  - A gravação relê antes de trocar o arquivo e entra por `rename`, pelo mesmo `replaceFile` que o `spec done` passa a usar.
- **`spec commit-check <slug>`** só lê:
  - compara o `oid` de cada caminho preparado fora de `specs/` com a entrada mais recente que o cobre;
  - recusa com exit 1 nomeando os caminhos `uncovered`, `changed-after-review` e `index-unmerged`.
- **As skills `spec-create` (Fase 6) e `spec-execute`** rodam o `commit-check` antes de mostrar a mensagem de commit e perguntar. Com exit 1, não perguntam e mandam revisar.
- **O git só é alcançado pela borda injetada** (`bin/review-io.js`), com leituras apenas. Nenhum comando escreve no git.

## Alternatives Considered

- **Hook `pre-commit` de git instalado pelo MGR:** o git admite um único `core.hooksPath`, e um projeto com hook próprio teria conflito. Além disso, `--no-verify` o contorna (o ADR-0002 o chama de conveniência, `:56-58`), e escrever em `.git/` seria uma superfície de instalação nova, com migração, `uninstall` e `doctor` (CONSTITUTION §2.7). O `commit-check` é a fonte única; um hook futuro seria uma linha que o chama.
- **Hook `PreToolUse` do motor sobre o `git commit`:** os descritores de motor declaram só `SessionStart` e `PreCompact` (`src/engines/claude-code.js:10`, `:67`). Seria um evento novo e só num motor, e o copilot ficaria de fora.
- **Conferir só no `spec archive`:** foi o que deixou as rodadas 6 a 9 rodarem sobre a `main`; a conferência chega depois do merge.
- **Comparar só o `sha256` dos bytes do disco:** com `core.autocrlf`, `eol` ou filtro `clean`, os bytes preparados diferem dos do disco, e o `commit-check` recusaria uma revisão válida. Por isso a comparação é pelo `oid`.

## Consequences

### Positive
- Uma correção não vai ao commit sem um registro de revisão que descreva exatamente os bytes preparados.
- A conferência é mecânica e roda antes do commit, e não depois do merge.

### Negative
- O fluxo de commit ganha um passo: revisar, registrar com `spec reviewed` e só então commitar. Uma edição depois da revisão pede nova revisão.
- Um `internal-review.json` por fatia, em `specs/`, que é local neste projeto.

### Risks and Mitigations
- **Risk:** um commit feito fora do fluxo do método, à mão ou por um agente sem a skill, não é interceptado, porque não há hook. — **Mitigation:** o passo do `commit-check` nas duas skills, que são o único caminho de commit do método (L4.8), e o limite declarado aqui. — **proved by:** `test/conteudo/review-proof-by-hash.test.js`, que afirma o passo do `commit-check` no texto das duas skills; com a frase tirada de uma delas, o teste fica vermelho. Ele prova o texto das skills, e não que um commit é interceptado: o commit feito fora delas continua sem interceptação, como diz o risco.
- **Risk:** um registro `reviewer: mgr-review` é afirmação do orquestrador, e não prova de que a revisão rodou. — **Mitigation:** o bloco do log da task cita o resultado da revisão (DT-6 do `process-guardrails`). — **proved by:** [NOT VERIFIED].
- **Risk:** o arquivo preparado diferir do revisado (edição depois do `add`, preparação parcial). — **Mitigation:** o `commit-check` compara o `oid` do índice com o registrado. — **proved by:** `test/sdd/internal-review.test.js` (com o `sha256` comparado no lugar do `oid`, ou com o estágio do índice ignorado, o teste fica vermelho), `test/commands/spec-commit-check.test.js` e `test/commands/spec-commit-check-git-states.test.js`. Este último roda um `git add -p` de verdade, que prepara só um de dois trechos, e uma edição depois do `add`; os dois dão `changed-after-review`, e com a resposta que prepara os dois trechos a linha fica vermelha.
- **Risk:** limites declarados que o `commit-check` não pega: mudança só de modo (mesmo `oid`); troca do arquivo entre a releitura e o `rename` da gravação; troca e destroca entre as duas leituras do `spec reviewed` (o desfecho é uma recusa falsa, nunca uma aprovação falsa). — **Mitigation:** declarados aqui e na spec. — **proved by:** [NOT VERIFIED].
