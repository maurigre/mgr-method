# ADR-0039: Revisão externa por subprocesso de CLI de terceiro, com ficha como dado e prova por hash no HEAD

Date: 2026-11-26
Deciders: Mauri Reis

## Status

Accepted

> Aceito pelo autor em 2026-11-26, depois do merge das fatias 3a (PR #63) e 3b (PR #64).

## Context

O revisor interno (`mgr-review`) roda no mesmo motor e no mesmo fornecedor que implementou a fatia. O
K13 do ADR-0036 pede um revisor de outro fornecedor, plugável e conferido mecanicamente. O ADR-0038
traz isso para a 0.7.0 como funcionalidade opt-in. Falta decidir como o MGR chama esse revisor, como
prova que a revisão aconteceu e sobre o quê, e como o archive confere a prova.

Os fatos medidos sobre o primeiro revisor estão no brief e no log da fatia:
- o `codex exec` roda sem conversa, em modo só leitura, obriga a resposta a seguir um JSON Schema e
  emite um fluxo de eventos com o id da sessão (`thread.started`, `thread_id`);
- o modo de review do `codex` não tem saída em formato fixo.

**Reference:** Technical spec at specs/revisor-externo/03-spec.md.

## Decision

- **Ficha como dado.** Cada revisor é uma ficha em `src/reviewers/`. Ela diz como chamá-lo sem conversa
  e só leitura, como extrair a versão e a sessão e como conferir se está instalado e logado. A
  primeira ficha é a do `codex`.
- **Subprocesso na borda.** `bin/review-io.js` roda o revisor e o `git` com `spawnSync`, argv separado
  e `shell: false`. Nenhum arquivo de `src/` usa `child_process`.
- **Decisão no núcleo.** `src/sdd/review-run.js` decide e persiste (gate R1, INV-5). A cola só traduz
  códigos em mensagens, escreve o log e devolve o exit.
- **Ativação no time, consentimento na pessoa.** A ativação fica em `.mgr-core/config.json` e o
  consentimento em `.mgr-core/config.local.json`. Ligar, consentir e dispensar exigem confirmação em
  terminal, sem flag de bypass (ADR-0007, Camada 4).
- **A prova** é `specs/<fatia>/external-review.json`. Ela traz a lista de arquivos revisados e o sha256
  do conteúdo de cada um, **lido antes da chamada e fixado no commit do HEAD**. Depois da chamada, o
  HEAD e a árvore são conferidos; se mudaram, nada é gravado.
- **Citação obrigatória.** Um achado só bloqueia com citação literal de regra do guia ou de linha da
  spec, conferida no texto. O que não confere vira sugestão.
- **A 4ª condição no archive** vale só com a funcionalidade ligada: os arquivos da última revisão têm
  de estar iguais no HEAD de agora.
- **A dispensa** é só humana, com motivo e iniciais, e só depois de uma falha do revisor registrada.
- **A suíte nunca alcança o revisor real.** Ela é bloqueada por construção: um `codex` que só falha
  fica na frente do PATH, pré-carregado nos scripts `test` e `coverage`.

## Alternatives Considered

- **`codex review`:** rejeitado porque não tem saída em formato fixo (brief, fatos medidos), e sem
  formato fixo não há conferência mecânica.
- **Hash de um patch único:** rejeitado porque, depois do merge, o diff da fatia contra a base fica
  vazio e o hash não provaria nada (PRD, resposta 2).
- **Ativação pessoal:** rejeitada porque a exigência do archive é do time (PRD, resposta 13).
- **Flag para pular a confirmação:** rejeitada pelo ADR-0007, Camada 4.

## Consequences

### Positive
- Outro fornecedor revisa a fatia, e cada achado chega conferido contra uma fonte citável.
- Plugar outro revisor é escrever uma ficha.
- A prova continua válida depois do merge, porque confere conteúdo de arquivo, não um diff.

### Negative
- O código sai da máquina a cada revisão, e cada revisão consome a cota de quem a roda.
- A prova é local e não criptográfica (RN-28): não impede adulteração deliberada nem desligar a
  funcionalidade para escapar da 4ª condição.
- Os limites declarados em `docs/external-review.md`:
  - outra fatia que mude os mesmos arquivos antes do archive vence a prova;
  - duas revisões simultâneas da mesma fatia não são suportadas (decisão do autor, rodada 2);
  - a citação é conferida em qualquer ponto do guia, não só no item da regra (a estreitar na 0.8.0).

### Risks and Mitigations
- **Risk:** a ficha divergir do CLI numa versão nova do `codex`. — **Mitigation:** a prova grava a
  versão que o revisor informa, e o argv é conferido exatamente. — **proved by:**
  `test/reviewers/codex.test.js` e o teste "should send exactly the argv of the reviewer sheet to the fake codex" de
  `test/commands/review.test.js`.
- **Risk:** a prova afirmar conteúdo que o revisor não viu. — **Mitigation:** hashes lidos antes da
  chamada e fixados no commit; conferência de HEAD e árvore depois. — **proved by:**
  `test/commands/review.test.js` ("should record nothing when the working tree changes while the
  reviewer runs") e a mutação registrada no log da fatia.
- **Risk:** um teste enviar código para fora. — **Mitigation:** o bloqueio do `codex` real por
  construção. — **proved by:** `test/arquitetura/sem-codex-real.test.js`, com as mutações registradas
  no log da fatia.
- **Risk:** o archive aceitar uma revisão vencida. — **Mitigation:** a 4ª condição confere os arquivos
  no HEAD. — **proved by:** `test/commands/spec-archive-revisao.test.js` (prova vencida recusada) e a
  mutação "sem conferir HEAD" registrada no log.

## Emenda de 2026-11-28 — robustez da prova

Achados da rodada 4 do revisor externo sobre a própria fatia, mandados pelo autor para a 0.8.0, e o
R2-P3, adiado na rodada 2. Cada um foi **reproduzido antes de ser corrigido**, com teste vermelho
contra o código da 0.7.0 (fatia `robustez-revisao-externa`, 2026-11-27).

1. **A prova registra a espécie de cada caminho, lida na árvore do commit.** O "A prova" da Decision
   passa a dizer: o sha256 do conteúdo de cada **arquivo**, o commit apontado por cada **submódulo** e
   os caminhos que a fatia **removeu**, tudo lido no commit do HEAD antes da chamada. Medido: a 0.7.0
   gravava como removido até o submódulo cujo commit estava no próprio repositório, porque só `blob`
   contava como presente. A 4ª condição confere a espécie: um "removido" que volta, como arquivo ou
   submódulo, e um submódulo com outro ponteiro vencem a prova.
2. **A cópia local de cada arquivo revisado é comparada byte a byte com o commit, antes e depois da
   chamada.** O `git status` deixa de ser a referência: `assume-unchanged` e `skip-worktree` escondem a
   edição dele (medido). Custo aceito pelo autor: quando `core.autocrlf`, `eol` ou filtro
   `clean`/`smudge` fazem os bytes no disco divergirem do commit, a revisão é recusada.
3. **Nome de arquivo que não é UTF-8 é recusado**, nomeado na forma com escape do git: a prova guarda o
   caminho como texto e não o grava fielmente (medido: a ida e volta do nome por UTF-8 não preserva os
   bytes).
4. **Com o HEAD ou a árvore mudados durante a chamada, nada é gravado, nem a falha do revisor.** A frase
   "se mudaram, nada é gravado" da Decision valia para a revisão e não para a falha, que a 0.7.0
   gravava antes de conferir a árvore.
5. **Sem PRD nem spec, a resposta que diz ter revisado o eixo Spec é fora do formato.**
6. **Submódulo entra sempre, e o checkout dele é conferido.** O `git diff` e o `git status` rodam com
   `--ignore-submodules=none`: medido em 2026-11-29, com `submodule.<nome>.ignore = all` o `diff`
   padrão não lista o submódulo e o `status` padrão esconde o checkout em outro commit. O núcleo
   confere o commit do checkout contra o gravado, porque `skip-worktree` no submódulo o esconde até com
   a opção (medido). O `rev-parse --show-toplevel HEAD` roda na pasta do submódulo, e o núcleo compara
   a raiz devolvida: na própria pasta é checkout; no repositório pai é não inicializado, que conta como
   igual (num não inicializado o git sobe até o pai, medido); outra raiz ou falha diverge.
7. **Caminho revisado que não é relativo e seguro é recusado** antes de compor o caminho local (SEC-2),
   e a leitura da cópia local não segue link em nenhum componente: um ancestral que é link ou arquivo
   faz o caminho contar como ausente, e nada fora do repositório é lido. Só os pares `blob` com modo de
   arquivo, executável ou link e `commit` com `160000` existem; outro par, cabeçalho incompleto da
   árvore ou do `cat-file` (oid diferente do pedido, campo a mais, tamanho que não é decimal, sem quebra
   depois do conteúdo) ou objeto que não é `blob` falham alto (`not-a-git-repo`), nunca viram
   "removido". Um caminho removido aceita só ausência ou diretório na cópia local; arquivo, link ou
   entrada especial (FIFO) divergem. A pasta de um submódulo e seus ancestrais têm de ser diretórios de
   verdade antes de o git rodar nela. No archive, um caminho de prova da 0.7.0 achado só pela
   decodificação com perda vence a prova: o conteúdo do outro nome nunca confirma a identidade.
8. **A citação é conferida no item da regra citada** (o "Citação obrigatória" da Decision): do
   `N. (ID)` ao item seguinte, a uma linha em branco, a um cabeçalho ou a uma citação em bloco. O
   limite "a citação é conferida em qualquer ponto do guia, não só no item da regra", das Consequences,
   deixa de valer.
   Um ID que começa mais de um item torna a regra **ambígua**: a citação dela não bloqueia
   (`rule-ambiguous`), pela mesma razão da `SPEC-2` ("Duas coisas diferentes com o mesmo nome quebram a
   citação"), e o `sdd-check` aponta o ID e as linhas (`guide-rule-duplicate`) para a correção na
   origem. Os padrões do item seguem o CommonMark: cabeçalho e citação em bloco encerram o item com até
   3 espaços de recuo.

`schemaVersion` continua 1: a mudança da prova só acrescenta a espécie `submodule`, e as provas da
0.7.0 seguem legíveis. A 0.7.0 recusa uma prova nova que tenha submódulo.

- **Risk:** a prova atestar bytes que o revisor não leu, por uma edição escondida do `git status`. —
  **Mitigation:** comparação byte a byte antes e depois da chamada. — **proved by:**
  `test/commands/review.test.js` (`assume-unchanged` e `skip-worktree`, editado e apagado, e o modo
  `edita-revisado` do falso, o submódulo com `ignore = all` e com `skip-worktree`) e as mutações
  "sem comparar a cópia local", "diff/status sem `--ignore-submodules=none`" e "submódulo nunca
  diverge" registradas no log da fatia.
- **Risk:** a prova afirmar "removido" para algo que existe. — **Mitigation:** espécie pela árvore e
  recusa do nome que não é UTF-8. — **proved by:** `test/commands/review.test.js` e
  `test/commands/spec-archive-revisao.test.js` (submódulo dentro e fora do repositório, ponteiro
  alterado, submódulo removido, prova da 0.7.0 com o nome perdido), com as mutações do log.
- **Risk:** um achado bloquear citando o texto de outra regra. — **Mitigation:** citação no item. —
  **proved by:** `test/sdd/external-review.test.js` (sobre as fontes de regras que o pacote distribui,
  `shared/` e `skills/arch-*`) e as mutações do log, inclusive "sem `rule-ambiguous`".
