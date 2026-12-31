# Changelog

Formato: [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) · [SemVer](https://semver.org/lang/pt-BR/).

## [Não lançado]
### Adicionado
- **Log de execução no formato 3 e registro por bloco** (`<!-- mgr-execution-format: 3 -->`,
  [ADR-0045](docs/adr/0045-revisao-por-bloco-e-lugares-de-cada-regra.md)): a task sem risco registra
  `review: block`, e cada bloco terminado tem `## Block P<n> — <título>` com `review`, `summary`, `open` e
  `outside_list`. **`EXEC-5`** acusa o registro ausente, incompleto ou repetido (o registro ou um campo dele), e o `spec done` recusa a task que
  fecha o bloco, mostrando o texto de cada `EXEC-*` (o `--json` traz só os códigos). Os logs nos formatos 1 e 2 são conferidos como antes, salvo
  o `EXEC-4`, que como aviso deixa de fazer o `spec done` recusar a task no formato 2;
  passar do 2 para o 3 é trocar o marcador à mão e escrever o registro de cada bloco já fechado.
- **Campo `risk` na task do plano** (`data`, `security` ou `contract`) e **`PLAN-14`**, que acusa valor fora do
  vocabulário. Task com `risk` ou com `determined: decisao` é de risco: `review: block` nela dá `EXEC-2`.
  Valor vazio, repetido ou fora do vocabulário em qualquer dos dois também conta como risco. O `spec next --json` traz
  `risk` e `riskDeclared` na task oferecida.
- **Seção "Lugares de cada regra" no template do plano:** para cada regra alterada, o padrão buscado, os
  lugares achados (conferidos pelo `PROV-2`) e o que ficou sem cobertura.
- **Correção feita depois de uma revisão é revisada de novo**, só no que mudou, antes do `spec reviewed` (`L6.2`,
  que passa a obrigar também quem planeja e quem executa).
- **Seção "Defects that escaped" no template do `06-completion.md`**, com quatro números e a declaração de que
  o resultado é indício, não prova.
- **Compactação por tempo parado desligada por padrão** (emenda de 2026-12-18, DT-16): o config ganha
  `session.idleCompaction` (`"disable"` padrão, `"keep"`). O `install` e o `update` gravam
  `idleCompaction: false` no `.claude/settings.local.json` só se a chave estiver ausente, com a posse na
  chave pessoal `idleCompactionWritten` do `config.local.json`. O `uninstall` e a troca para `"keep"`
  removem a chave só se o valor ainda é `false` e a posse está gravada. Configuração gerenciada pela
  organização e `--settings` vencem o arquivo local.
- **Teto de contexto por motor** (DT-17): `context.ceilingTokens` no config, ou o ponto de compactação do
  motor menos a margem de 60000, no lugar da constante de 450000. O `spec done` informa o teto e a origem
  (`config`, `env`, `settings`, `model-default` ou `conservative-default`).
- **Aviso de retomada** (DT-18): hook `SessionStart` com matcher `resume|fork` e o comando
  `mgr-runtime resume-notice`, que avisa em `systemMessage` quando o cache expirou e o contexto é grande.
  Nunca bloqueia a sessão.
- **Estado do hand-off por task** (DT-19): o `spec done` regenera, no `.handoff.md`, o bloco entre
  `mgr-handoff-state:start` e `mgr-handoff-state:end` com progresso, a próxima task pronta (a do `spec next`,
  ou `none`) e data. O `.handoff.md` é conferido antes de gravar o plano: `not-a-regular-file` (link),
  `no-permission`, `write-failed` com `error: not-utf8` ou, com uma pasta acima ausente,
  `error: ancestor-absent`, `handoff-state-duplicated` ou
  `handoff-state-unpaired` recusam com exit 1 sem tocar o plano; se a gravação do bloco falhar depois do
  plano, sai o código do estado relido (os mesmos acima), `write-failed` com o erro do sistema quando a
  própria gravação falha, ou `handoff-changed` quando o arquivo ou uma pasta acima dele mudou desde a
  releitura; o plano fica `done` e o comando sai 1. Uma troca entre a última conferência e o `rename` não é
  detectada (limite declarado).
- **Intenção `task-review` e agente `mgr-task-review`** (DT-20), com `--model-task-review` e
  `--effort-task-review`; a revisão de uma task, hoje só a de risco, sai do gate (`mgr-review`).
- **`spec cost --role task-review`** (DT-20.6, DT-21): o modelo vem do transcript (`<synthetic>` fora), e o
  JSON traz `fullReads` com as leituras inteiras de spec, plano, execução, PRD, leis de execução e guia. O
  aviso de leitura integral sai só com `--role task-review`.
- **Proteção do hand-off nas comissões da sessão** (DT-22, emenda de 2026-12-26): quando o `spec done` mede o
  contexto no teto ou acima (motivo `ceiling`), grava `.specs-cache/handoff-due.json` e o hook novo `mgr-runtime
  handoff-guard --hook <motor>`, no evento `preCommission` (claude-code: `PreToolUse`, matcher `Agent`), nega as
  comissões da mesma sessão, com a frase do hand-off, enquanto o registro gravado for o dela. Sessão nova libera
  sozinha; o arquivo se apaga com `spec done` quando o contexto volta a caber na mesma sessão, ou à mão. Falha
  aberta: registro ou stdin inválido não nega; o registro inválido, inclusive o ilegível por erro de disco, sai
  declarado no stderr. O descritor do copilot não declara o evento e ele fica sem a proteção, como declarado no
  README. Limite: o hook só segura as comissões da conversa principal. Verificado em sessão real em 2026-12-27
  (CA-40), também com comissões do tipo que roda em segundo plano por padrão.
- **Spec no formato 2: inventário de estados adversos e premissas a medir** (fatia
  `adverse-states-inventory`, [ADR-0043](docs/adr/0043-spec-no-formato-2-inventario-de-estados-adversos-e-premissas.md)).
  Com `<!-- mgr-spec-format: 2 -->`, o `spec validate` confere as entradas `IN-<n>` (ou `IN-none`) e as
  premissas `PM-<n>`, com erro `SPEC-5` (falta o inventário ou a razão do `IN-none`, ou há `IN-none` junto de
  um `IN-<n>`), `SPEC-6` (entrada sem classe ou com classe repetida, classe ou estado fora do vocabulário,
  estado de outra classe, estado obrigatório faltando, estado ou `IN-<n>` repetido, ou estado sem entrada
  acima), `SPEC-7` (estado sem desfecho, estado encerrado sem `CA`, `limit:` sem razão, ou citação de um
  `CA` que não existe; `limit:` com razão dispensa o `CA`) e `SPEC-8` (`PM-<n>` repetido ou vazio). Dois
  avisos que não bloqueiam nem com `--strict`: `SPEC-9` (spec no formato 1 ou 0: o inventário não foi
  conferido) e `SPEC-10` (versão acima de 2, conferida como 2). O template e a skill `spec-create` passam ao
  formato 2.
- **`spec reviewed <slug> <taskId> [--degraded <razão>]` e `spec commit-check <slug>`** (fatia
  `review-proof-by-hash`, ADR-0042), na CLI do pacote e no runtime do projeto, com `--json` nos dois. O
  `spec reviewed` grava em `specs/<slug>/internal-review.json` cada arquivo fora de `specs/` alterado contra
  o HEAD, com o `sha256` da cópia local e o `oid` que o git daria a ele (`deleted` para o removido, também
  o tirado do índice com `git rm --cached`, e o `commit` para o submódulo), e recusa com exit 1, sem gravar, com
  um destes códigos: `no-plan`, `not-a-regular-file`, `no-permission`, `unknown-task`,
  `degraded-needs-reason`, `internal-review-invalid`, `not-a-git-repo`, `not-repo-root`, `nothing-changed`,
  `path-not-utf8`, `path-unsafe`, `unreadable-path`, `changed-while-recording`, `internal-review-changed` e
  `write-failed`. O `spec commit-check` nunca grava: compara o `oid` de cada arquivo preparado fora de
  `specs/` com a entrada mais recente que o lista, e recusa com exit 1 com `no-plan`, `no-permission`,
  `internal-review-invalid`, `not-a-git-repo`, `not-repo-root`, `path-not-utf8`, `index-unmerged`,
  `uncovered` e `changed-after-review`. As skills `spec-create` e `spec-execute` passam a rodá-lo antes de
  pedir o commit (provado por `test/conteudo/review-proof-by-hash.test.js`).
- **`spec done <slug> <taskId>` e `spec progress <slug> [--write]`** (fatia `task-progress-log`), na CLI do
  pacote e no runtime do projeto (CA-10). O `spec done` marca a task `done` e regenera o bloco de progresso
  do `04-plan.md` numa gravação só (CA-3), e recusa com exit 1, sem mudar o plano (CA-4), com um destes
  códigos: `no-plan`, `unknown-task`, `dependency-open`, `execution-findings`, `execution-unreadable`,
  `not-a-regular-file`, `no-permission`, `plan-changed`, `write-failed`, `plan-not-utf8` (bytes que não são
  UTF-8), `task-duplicated` (ID de task repetido), `progress-block-unclosed` (bloco sem fecho),
  `progress-block-malformed` (borda seguida de mais de um `\r`) e `progress-block-fenced` (cerca de código
  dentro do bloco). O `spec progress` imprime a lista derivada do `status` e, com `--write`, regenera só o
  bloco (CA-7), com as mesmas recusas do plano; a listagem sem `--write` não recusa `plan-not-utf8`,
  `task-duplicated` nem as três do bloco. A skill `spec-execute` passa a fechar cada task pelo `spec done`
  (provado por `test/conteudo/task-progress-log.test.js`).
- **Bloco `mgr-progress` no plano e `PLAN-7`** (CA-2): o bloco é parte aditiva do `mgr-plan-format: 1`,
  sem versão nova; quando existe, a divergência com o `status` é `PLAN-7`. Plano sem bloco não ganha
  `PLAN-7`; a regra nova `PLAN-12` acusa o ID de task escrito mais de uma vez, e um plano CRLF passa a ter os
  campos lidos e pode ganhar achados que não tinha.
- **`spec cost <slug> <taskId> --role task|review [--round n] [--determined forma|decisao] [--lines n]
  [--write] [--json]`** (fatia `process-token-economy`): mede o
  consumo de uma comissão no transcript do motor e, com `--write`, grava a linha no log de execução. A
  comissão é identificada pela marca `mgr-commission: <slug> <taskId> <role> <round>`. Recusa com exit 1,
  sem gravar, com um destes códigos: `no-plan`, `unknown-task`, `commission-not-found`,
  `commission-ambiguous`, `determined-missing`, `determined-mismatch`, `no-execution-log`,
  `execution-format-1`, `log-changed`, `no-permission`, `write-failed`, `not-a-regular-file` e
  `cost-row-not-visible`. Quando o motor não dá a medida, o resultado é `unavailable`, com o motivo
  `engine-without-usage`, `no-usage-record` ou `transcript-unreadable`, e a linha leva `—`.
- **`spec review-pack <slug> <taskId> [--json]`**: grava o pacote de revisão da task em
  `.specs-cache/<slug>/review/<taskId>.md` (procedência com sha256, seção da task, diff de cada arquivo
  mudado, linhas citadas e o índice do guia). A revisão da task de risco parte dele e lê o disco quando o
  pacote não basta; o gate de fechamento continua completo, sem pacote. Recusa com exit 1, sem gravar, com
  um destes códigos: `no-plan`, `not-a-regular-file`, `no-permission`, `unknown-task`, `not-a-git-repo`, `not-repo-root`,
  `path-unsafe`, `write-failed`, `git-failed`, `path-not-regular`, `path-not-utf8` e `snapshot-invalid`.
- **Log de execução no formato 2** (`<!-- mgr-execution-format: 2 -->`): colunas `turnos`, `lidos`,
  `gravados` e `saída`, medidas por comissão. A linha do formato 1 mede o contexto final, não o consumo.
  As quatro são todas inteiras ou todas `—`; a mistura é `EXEC-3`, com o problema `measured-invalid`.
- **`PLAN-13`**: acusa o campo `determined` com valor fora do vocabulário fechado (`forma`, `decisao`).
  **`EXEC-4`** (aviso): linha do formato 1 mantida num log do formato 2; o número dela é o contexto
  final, não o consumo, e ela não precisa ser reescrita. Como aviso, não faz o `spec done` recusar a task.
- **`spec next --json` traz `determined` e `determinedDeclared` na task oferecida**: o valor lido do plano e se
  o plano o declarou.
- **Log de execução com formato declarado** (`<!-- mgr-execution-format: 1 -->`) e as regras `EXEC-1` a
  `EXEC-3` no `spec validate` (CA-5); `EXEC-0` é aviso quando o log não pode ser lido (CA-6). Sem o
  marcador, nada muda. O template `05-execution.md` nasce marcado, hoje no formato 3 (acima).

### Planejado
- **Quatro motores novos, decididos em 2026-09-12**, ao lado do claude-code e do copilot:
  **Codex CLI**, **Antigravity**, **Deep Code** (agente de terminal dos modelos DeepSeek) e
  **OpenCode**. A matriz de capacidade de cada um, com fonte oficial e data, está em
  `docs/engine-hooks.md` — inclusive o que **não** dá: o OpenCode integra por plugin e não por hook,
  e Antigravity e Deep Code não têm evento de pré-compactação. A matriz traz fonte oficial e data em
  cada célula que foi confirmada, e diz `[A CONFIRMAR]` nas que não foram — o OpenCode e o Codex
  ainda têm células abertas, e isso está escrito lá em vez de arredondado aqui.
- Suporte a Cursor como motor de instalação.
- Modo scaffold (geração de estrutura de código no greenfield).

### Modificado
- **Revisão independente por bloco, e não por task** (ADR-0045): o `mgr-review` revisa o bloco inteiro antes do
  último `spec done` dele, e o gate de fechamento continua. Só a task de risco tem revisão própria, pelo
  `mgr-task-review`. Vale para log no formato 3; nos formatos 1 e 2, toda task mantém a sua.
- **Achado corrigido em todos os lugares do mesmo tipo**, sem criar task: a `code-analyzer` nomeia o tipo do
  defeito e os outros lugares vistos, e o `mgr-task` relata os que encontrar fora da task.
- **Gate de fechamento obrigatório também no texto das skills** (`L6.2`): elas diziam só que o sugeriam.
- **`PLAN-3` é sempre aviso:** a task é um comportamento completo e pode tocar mais de 3 arquivos.
- **`L4.8` com uma exceção**, só para o checkpoint de fim de bloco e só no modo automático, que ainda não
  existe: até lá, todo checkpoint espera o usuário.
- **`L4.3` a `L4.5`:** um lugar esquecido de uma regra já aprovada é corrigido na task que o acha e contado em
  `outside_list` (no campo `decisions` da task, em log no formato 1 ou 2); qualquer outro erro do plano continua parando o trabalho.
- **Gatilho do hand-off e do arquivamento (`L3.3`, `L3.4`, `L3.8`):** passam a valer no primeiro de três
  gatilhos — o fim de um bloco, o teto do runtime que o `spec done` informa, ou o percentual da janela
  (75% para o arquivamento, ~95% para o hand-off). Sem contagem real, vale o evento (`L3.8`).
- **Fim de bloco não encerra mais a sessão com contexto medido abaixo do teto (`L3.4`, DT-23, emenda
  de 2026-12-27):** o hand-off continua devido, e o `spec done` informa `handoff.endSession`, falso
  nesse caso. A sessão encerra no teto, em ~95% da janela (ou ainda acima de 75% depois de arquivar)
  e no fim do bloco com o contexto não medido (`unavailable`, `ambiguous`, `failed`) ou medido sem
  teto. As frases do hand-off dizem o que fazer em cada caso.
- **Defeito conhecido se corrige na task que o achou:** a skill `spec-execute` deixa de aceitar "fica para
  o gate" como destino, e só o usuário adia uma correção; a `code-analyzer` marca com **Defect:** a sugestão
  que aponta comportamento errado, perda de dado ou afirmação falsa.
- **Revisão da task de risco a partir de um pacote:** a skill `spec-execute` pede o `spec review-pack` antes do
  `spec done` e o `code-analyzer` revisa o pacote; sem o comando (runtime antigo), a revisão não é pulada.
- **Task `decisao` comissionada por padrão:** a task com `determined: decisao` vai para a comissão, em vez
  de ficar fora dela.
- **Migração do `.gitignore` (E-5):** o bloco gerenciado ganha a terceira linha, `.specs-cache/`. Quem
  recusou o bloco passa a ver essa linha na lista do que ignorar por conta própria, e o `update` anuncia
  a mudança.
- **Migração do log de execução (DT-10):** o `spec cost --write` recusa o log do formato 1. Para migrar,
  troque à mão o marcador de `<!-- mgr-execution-format: 1 -->` para `2`; as linhas antigas ficam e são
  rotuladas como contexto final (legado). O log sem marcador precisa ganhar a linha do marcador.
- **Slug e estados de `specs/` em `spec done`, `spec progress`, `spec reviewed` e `commit-check`** (fatia
  `adverse-states-inventory`). O slug passa por validação positiva antes de qualquer listagem: um segmento
  só, sem `/` nem barra invertida, diferente de `.`, `..` e `archive`. Com `specs/` trocado, passam ao
  estado do leitor (`not-a-regular-file`; no `commit-check`, `internal-review-invalid`):
  - `specs/` arquivo comum;
  - link pendente;
  - link para pasta sem o slug;
  - link para arquivo ou FIFO;
  - link para pasta que não pode ser listada (antes `no-permission`);
  - corrida na listagem (o que o leitor encontrar).

  Um slug inválido com `specs/` que não pode ser listado passa de `no-permission` a `no-plan`, e um slug
  com barra invertida que nomeia uma pasta existente passa de aceito a `no-plan`.
- **Leitura sem seguir link e `specs/` ilegível** (fatia `adverse-states-inventory`). Pode mudar o resultado de
  quem atualiza:
  - um ponteiro `[code:…]` cujo alvo é link, FIFO, sem permissão ou abaixo de pasta trocada passa a ser
    `PROV-2`, erro, com o estado. O link não é mais seguido;
  - uma pasta de fatia que é link passa a dar `PROV-0` nos artefatos dela;
  - com `specs/` que não pode ser listado, o `spec validate` sem slug sai com `PROV-0` e `EXEC-0` em vez de
    exceção. `spec validate` com slug, `spec next`, `spec status`, `spec archive` e `review external`
    saem com um erro de uso no idioma configurado, que nomeia `specs/` e o estado;
  - o `spec archive` recusa com `no-completion` quando o `06-completion.md` é link ou não pode ser lido;
  - o hook de `precompact` com `specs/` como link sai sem gravar o contexto e sem aviso ao usuário.
- **Linha de custo e marcador do log** (fatia `adverse-states-inventory`, Q-3). Seguem as regras do CommonMark
  já adotadas no log, com até 3 espaços de recuo:
  - a linha de custo recuada com tabulação ou com 4 ou mais espaços deixa de contar. A task que fica sem
    outra linha de custo é acusada pelo `EXEC-3` como sem linha;
  - o marcador `<!-- mgr-execution-format: N -->` recuado do mesmo jeito deixa de ser reconhecido: o log
    passa a ser lido como sem marcador, e as regras `EXEC-1` a `EXEC-3` não rodam nele, sem aviso.
- **Quebra de contrato (ADR-0040):** todo comando das duas CLIs, a do pacote e a do runtime do projeto,
  recusa a flag conhecida que ele não usa, com exit 1 e antes de escrever qualquer coisa, do mesmo jeito
  que já recusava a flag desconhecida. Antes, a flag era aceita e ignorada sem aviso, com exit 0:
  `uninstall -y --dry-run` apagava a instalação e `update --dry-run` atualizava. A mensagem nomeia a flag
  e os comandos que a aceitam; no runtime, quando só um comando de ciclo de vida a aceita, nomeia o
  `npx mgr-method@<versão> <comando>`. **O que fazer:** tirar do script a flag recusada; ela nunca teve
  efeito naquele comando. `--user-language` continua aceita por todos os comandos. **Exceção declarada:**
  com `--hook`, o `detect` e o `precompact` seguem o contrato do hook — a flag a mais é ignorada e o
  exit é o de hoje. Fecha o risco que o ADR-0030 deixou sem mitigação (`--effort-*` passado a outro
  comando ser ignorado em silêncio).
- **Quebra de contrato (ADR-0040):** a flag que leva valor e chega sem ele — no fim da linha, ou seguida de
  outra flag (token que começa com `--`, ou `-y`) — é recusada com exit 1 e `--<flag> precisa de um valor`,
  antes de gravar, nas duas CLIs. Antes, `install --engine` sem valor quebrava com `TypeError`;
  `update --scope`, `install --arch`, `build --out` e `install --model-review` sem valor saíam 0 ignorando a
  flag; `agents set --model x --effort` gravava só o modelo; e `update --scope --dry-run` tomava o
  `--dry-run` como valor do `--scope`. `--effort-*` sem valor já era recusado e continua, agora com essa
  frase. Um valor que começa com um traço e espaço (`--reason "- falso positivo"`) continua valendo.
  `detect --hook` passa a exigir o motor (`--hook <motor>`), como os hooks que o MGR grava. A flag
  desconhecida e, no runtime, a frase de comando de ciclo de vida continuam vencendo esta recusa. **O que
  fazer:** passar o valor da flag, ou tirá-la.
- O teste de atualização (`npm run check:update`) passa a partir também da `0.7.0` publicada, além da
  `0.5.0`.


### Corrigido
- O `mgr-runtime spec` com um nome herdado de todo objeto, como `toString` ou `constructor`, quebrava
  com o stack do Node: o despacho passa a aceitar só os subcomandos próprios e responde "comando
  desconhecido".
- **Segunda abertura no bloco gerenciado** (fatia `managed-block-second-opening`): um bloco com outra
  abertura antes do seu fechamento passa a ser bloco sem fecho, no plano, no `.gitignore` e no arquivo
  de instruções, em vez de ser lido e regravado com perda do texto entre as duas aberturas. O comando
  que grava ou remove o bloco sai 1 até a correção à mão, também com duas aberturas sem texto entre elas.
  Dois blocos completos seguidos continuam aceitos. O `uninstall` do escopo `project` passa a conferir o `.gitignore`
  antes de remover qualquer coisa, como já fazia com o arquivo de instruções, e o `spec done` e o `spec progress --write`
  recusam uma cerca de código dentro do bloco de progresso (`progress-block-fenced`).
- O `spec validate` travava com o `05-execution.md` como FIFO e lançava erro com ele como diretório: a
  proveniência passa a ler sem seguir link e pula o que não é arquivo comum (CA-6).
- O parser do plano lê plano com fim de linha CRLF: antes, num plano CRLF o marcador era reconhecido, mas
  nenhum campo nem título, e todas as tasks saíam `todo` (provado por `test/sdd/plan-progress-rules.test.js`).
- **Revisão externa: a prova não afirma mais o que não aconteceu** (emenda do ADR-0039). Com a
  funcionalidade ligada:
  - um **submódulo** era gravado como removido, e o `spec archive` aceitava um caminho "removido" que
    voltou como submódulo; agora o submódulo é gravado pelo commit para o qual aponta, e o archive
    confere esse commit;
  - um arquivo cujo **nome não é UTF-8** era gravado como removido, e o archive aceitava a prova
    qualquer que fosse o conteúdo dele; agora a revisão é recusada nomeando o arquivo
    (`"caf\351.txt"`), e uma prova da 0.7.0 com o nome perdido vence quando o arquivo existe;
  - um arquivo **escondido do `git status`** por `assume-unchanged` ou `skip-worktree`, editado ou
    apagado, deixava a revisão rodar e a prova atestar bytes que o revisor não leu; agora a cópia local
    de cada arquivo revisado é comparada byte a byte com o commit, antes e depois da chamada. **Custo
    declarado:** quando `core.autocrlf`, `eol` ou filtro `clean`/`smudge` fazem os bytes no disco
    divergirem do commit, a revisão é recusada;
  - sem PRD nem spec, uma resposta que dizia ter revisado o eixo Spec era gravada como revisão; agora
    é resposta fora do formato: uma entrada `failure` vai para o arquivo da prova (com a árvore igual) e
    não vale como revisão;
  - uma falha do revisor era gravada mesmo com a árvore mudada durante a chamada, ao contrário do que a
    documentação dizia; agora nada é gravado, nem a falha;
  - um achado que citava a regra X com o texto da regra Y bloqueava; agora a citação precisa estar
    dentro do item da regra citada (do `N. (ID)` até o próximo item, uma linha em branco, um cabeçalho ou
    uma citação em bloco), e a de outro ponto do guia vira
    sugestão (`quote-not-in-rule`); a citação de uma regra cujo ID começa mais de um item do guia é
    ambígua e também vira sugestão (`rule-ambiguous`).
  - um submódulo marcado com `submodule.<nome>.ignore = all` ficava fora dos caminhos revisados e da
    checagem de árvore suja (medido: o `git diff` e o `git status` padrão o escondem); agora entra
    nos dois, e o checkout de um submódulo em outro commit recusa a revisão;
  - um caminho revisado que não é relativo e seguro é recusado antes de qualquer leitura.
  - **Compatibilidade:** `schemaVersion` continua 1; uma prova com submódulo não é lida pela 0.7.0, que
    a recusa.
- **`sdd-check` avisa um guia de review com ID de regra repetido** (`guide-rule-duplicate`, com o ID e
  as linhas), sem mudar o exit.
- **`mgr install` com a configuração `externalReview` inválida** gravava tudo e saía 1 no fim; agora
  conclui, sai 0 e avisa em destaque com o campo, o valor e o esperado. `review status`,
  `review external` e `spec archive` continuam recusando essa configuração.

## [0.7.0] - 2026-11-27
> Versão estável, com o mesmo conteúdo da `0.7.0-rc.1`. Quem vem da `0.5.0` encontra o que exige ação
> ou pode quebrar em "Da 0.5.0 para a 0.7.0", na seção `[0.7.0-rc.1]` abaixo.

A rc passou pela verificação de saída: instalação do zero pelo `npx mgr-method@next`, sem terminal
e num terminal de verdade; `status` e `doctor`; os comandos do runtime que as skills chamam;
atualização a partir da `0.5.0`, também contra o pacote publicado; e uma sessão do Claude Code com
a `/spec-init` num projeto instalado pela rc.

### Corrigido
- No resumo "Da 0.5.0 para a 0.7.0", a frase sobre pasta de skill sem a marca do MGR dizia "nunca é
  sobrescrita"; a seção de origem diz que só a resposta "sim" no terminal a substitui.

## [0.7.0-rc.1] - 2026-11-27
> Release candidate da 0.7.0. Pré-release no dist-tag `next`. Se a sessão real passar, a `0.7.0`
> estável sai com este mesmo conteúdo.

### Da 0.5.0 para a 0.7.0
O que exige ação ou pode quebrar para quem atualiza da `0.5.0` (o `latest`), juntando as betas
`0.6.0-beta.1` a `0.7.0-beta.11` e esta versão. Cada item diz em que seção está o detalhe. A
atualização a partir da `0.5.0` publicada é provada no CI: `install` pela `0.5.0`, `update -y`,
`doctor` e `uninstall` (veja Adicionado). Quem já está numa beta da 0.7.0 encontra o que muda para
ele nos itens marcados "esta versão" e nas seções das betas posteriores à sua.

- **Atualize com `npx mgr-method@<versão> update`.** A migração é automática e anunciada: o runtime
  passa a uma cópia só em `.mgr-core/runtime/` (quem vem da `0.5.0`, que não tinha runtime no
  projeto, ganha a cópia; quem vem das betas com runtime por motor tem a cópia relocada), e
  `manifest.model` passa a `self-contained-core-runtime` (esta versão, Alterado). O
  `manifest.projectId` deixa de existir e vai para `.mgr-core/config.local.json` (`0.7.0-beta.10`,
  Modificado).
- **CI que roda `mgr update` sem `-y`** sai 1 quando o projeto fica divergente; `-y` aceita as
  remoções oferecidas (`0.7.0-beta.10`, Modificado, R-2).
- **Outras quebras de contrato da `0.7.0-beta.10`** (Modificado): o `update` de instalação `custom`
  (`--skills-dir`) deixa de migrar para `.claude/skills`; o `install` grava `.mgr-core/config.json`
  quando há resposta; o `update` grava evento de hook; a linha `hooks written` sai só quando o comando
  muda o arquivo. Com plugin instalado (das betas `0.6.0` em diante): pasta de plugin, com
  `mgr-manifest.json`, nunca é sobrescrita, e com `--skills-dir` a skill cedida a plugin não é mais
  construída no diretório custom. Para quem roda do repositório: `version` de um `dist/` defasado
  sai 1.
- **As skills param quando o runtime falta**, em vez de seguir sem ele, e dizem como restaurá-lo
  (`0.7.0-beta.10`, Modificado). `shared/scripts/sdd-check.sh` deixa de existir; o equivalente é
  `node <runtime> sdd-check` (mesma seção).
- **Ferramenta do projeto que exclui `**/skills/_shared/mgr/**`** deixa de casar; o equivalente é
  `.mgr-core/runtime/**` (esta versão, Alterado).
- **O runtime fica fora do git por padrão**, por um `.gitignore` dentro de `.mgr-core/runtime/`. Se ele
  já estava no índice, o MGR só mostra `git rm -r --cached .mgr-core/runtime` e não roda nada (esta
  versão, Adicionado e Alterado). O bloco gerenciado no `.gitignore` da raiz, que protege
  `config.local.json` e `.env`, é oferecido com consentimento (`0.7.0-beta.10`, `install`); no teste
  de atualização, o `update -y` o grava.
- **Pasta de skill sem a marca do MGR não é sobrescrita nem apagada sem um "sim" explícito no
  terminal.** Com `-y` ou sem terminal ela fica, o caso é anunciado e o comando sai 1 (esta versão,
  Segurança, C-20).
- **Declaração do manifesto fora de forma** (e raiz que não é objeto) faz `install` e `update` saírem
  1 sem gravar nada, com o campo nomeado; o `uninstall` recusa só pelo que usa (`engines` e a pasta do
  `--skills-dir`). Campo que o MGR recalcula (`skillsDirs`, `scope`, `agents`) é reparado e anunciado
  (esta versão, Alterado, ADR-0034).
- **A mensagem de divergência do `update` sai no stdout** (`0.7.0-beta.10`, Modificado).
- **O `doctor` ganha o exit 2** (não conseguiu diagnosticar). Os textos do `--json` passam a inglês
  canônico em qualquer idioma: `expected` e `found` do `doctor`, `message`, `remediation` e `example`
  do `spec validate` e o `warning` do `spec status`. Quem comparava esses textos em pt-BR precisa
  trocar a comparação (esta versão, Alterado).
- **`install` com `--effort` ou `--model` soltos sai 1**; a forma é por intenção
  (`--effort-review`, `--model-drafting` etc.) (esta versão, Alterado, ADR-0030).
- **`reviewGate` vira `agents.review`** na primeira escrita da política de review (esta versão,
  Alterado, ADR-0031).
- **`archive` passa a ser nome reservado em `specs/`** (esta versão, Adicionado).
- **Quem importa módulos de `src/` diretamente** precisa dos caminhos novos por papel (esta versão,
  Alterado, ADR-0035).
- **O fluxo passa a delegar a agentes.** O gate de review roda no agente `mgr-review`
  (`0.7.0-beta.2`), e a `spec-create` e a `spec-execute` encomendam a redação e as tasks a `mgr-draft`
  e `mgr-task`, instalados em `.claude/agents/` (`0.7.0-beta.10`, Adicionado). O agente de redação não
  vê a conversa: decisão tomada só falando, e nunca escrita em disco, não chega nele (mesma seção).
- **Projetos com nomes antigos no `docs/sdd/`** passam a receber avisos do `sdd-check`, que não
  bloqueiam (`0.7.0-beta.11`, Atenção).
- **Novidades que não mudam nada até você usá-las:** skills plugáveis com `mgr add` e o lockfile
  `mgr-skills.lock` (`0.6.0-beta.1`); a revisão externa, desligada por padrão (esta versão,
  Adicionado).

### Adicionado
- **Teste de atualização no CI.** Um job próprio instala um projeto pela `0.5.0` publicada, o atualiza
  pelo pacote do repositório (`npm pack`), roda o `doctor` e o `uninstall`, e confere que nenhum
  arquivo do MGR sobra e que os arquivos do usuário (inclusive `.gitignore` e `.claude/settings.json`)
  voltam iguais byte a byte. Usa a rede (o registro npm), com cache npm vazio; se o registro não
  responde ou a versão de origem não está publicada, o passo falha e diz qual dos dois. Roda com
  `npm run check:update`. Depois do `update`, confere que o manifesto ficou na versão do pacote em
  teste.
- **Revisão externa opt-in (`mgr review`, ADR-0038 e ADR-0039).** Um revisor de outro fornecedor,
  chamado sem conversa e só leitura (o primeiro é o `codex`), revisa os arquivos que a fatia mudou
  nos dois eixos (Padrões e Spec), com cada citação conferida contra o guia e a spec. Desligada por
  padrão: `review enable` liga para o projeto e cada pessoa consente uma vez (`review consent`)
  antes de qualquer envio. **O código vai para o fornecedor do revisor e consome a cota da sua
  conta.** A prova (`specs/<fatia>/external-review.json`) grava a versão, a sessão e o hash de cada
  arquivo revisado, lido no commit do HEAD antes da chamada. Ligada, o `spec archive` exige que
  esses arquivos estejam iguais no HEAD; a dispensa (`review waive`) é só humana, com motivo e depois
  de uma falha do revisor, e o archive a anuncia. A prova é local e não criptográfica. Veja
  `docs/external-review.md`.
- **O `doctor` não morre mais em manifesto malformado (ADR-0032).** Manifesto ilegível, que não é
  objeto, ou fora de forma em `skills`, `skillsDirs`, `engines`, `agents` ou `scope` devolve o
  `outcome` `invalid-manifest` (com `manifest.problems` por código, sem remediação automática) e sai
  **2**. Com `--json`, repositório sem instalação devolve o envelope `no-install`. O runtime do projeto
  se comporta igual.
- **Todo texto mostrado vem da camada de idioma (ADR-0033).** Erros, invariantes, `validate`,
  `spec validate`, o hand-off gerado, o aviso do `dist` e o launcher `bin/mgr.cjs` saem no idioma
  configurado, e o texto da plataforma (`fetch failed`, `JSON.parse`) deixa de aparecer na frase
  mostrada. Arquivo JSON corrompido do usuário (`manifest.json`, `config.json`, `config.local.json`,
  lockfile, `settings` dos hooks, manifesto de plugin baixado) e nome de skill inválido no lockfile
  saem como erro de uso que nomeia o arquivo, e não como defeito do MGR. As perguntas interativas
  também: o "Sim / Não" das confirmações, o aviso de seleção vazia, o fim do spinner e a dica de teclas
  das perguntas de escolha, que saíam em inglês fixo da biblioteca de prompts, vêm da camada de idioma.
  JSON válido cuja raiz não é objeto em `config.json`, `config.local.json`, lockfile e `settings` dos
  hooks também sai como erro de uso que nomeia o arquivo. O `manifest.json` segue o ADR-0032: o
  `doctor` o diagnostica (`invalid-manifest`); o install, o update e o uninstall seguem o ADR-0034, abaixo.
  Uma regra de lint (`QUAL-8`) e `test/e2e/output-language.test.js` reprovam a recaída nos caminhos que
  cobrem; os caminhos sem guarda estão declarados no ADR-0033.
- **O esforço de cada intenção se escolhe no `install`, como o modelo (ADR-0030).** Com terminal e um
  motor que aceita esforço por agente (hoje, o claude-code), o `install` pergunta o esforço uma vez por
  intenção, com **pular** pré-selecionado, que mantém o padrão do catálogo e não grava nada. Esforço já
  gravado não é perguntado de novo. Sem terminal, `--effort-drafting`, `--effort-execution` e
  `--effort-review` aceitam `low|medium|high|xhigh|max|inherit`. O nível vai para
  `agents.<intenção>.effort` em `.mgr-core/config.json`, e o agente já sai do `install` com ele.
- **O time escolhe se o runtime do MGR vai para o git (ADR-0028).** No escopo project, o `install`
  pergunta, com padrão **não versionado**; `-y` e a falta de terminal aplicam o padrão sem gravá-lo. Não
  versionado é um `.gitignore` dentro de `.mgr-core/runtime/`, e o `.gitignore` da raiz não muda. A
  escolha fica em `.mgr-core/config.json` (`runtimeVersioning`) e se revê com
  `mgr runtime-versioning set versioned|unversioned`; `mgr runtime-versioning [--json]` a lê.
  - Runtime já no índice: o MGR só lê o git (`git ls-files`) e mostra
    `git rm -r --cached .mgr-core/runtime`; nunca roda comando git que escreva.
  - O `doctor` ganha a verificação `runtime-versioning` (12 verificações).
- **Toda sessão aponta para a constituição (ADR-0026).** Quando `docs/sdd/CONSTITUTION.md` existe, o
  `install` e o `update` (escopo project) e a skill `spec-init` oferecem um bloco gerenciado no arquivo
  de instrução de cada motor instalado: o `CLAUDE.md` (claude-code), que importa a constituição com
  `@docs/sdd/CONSTITUTION.md`, e o `.github/copilot-instructions.md` (copilot), que aponta para ela em
  texto. O bloco segue o motor instalado, e não o formato de saída do `spec-init`.
- O bloco usa o mesmo modelo do bloco do `.gitignore`:
  - consentimento por arquivo, com anúncio no plano e no `--dry-run`;
  - o conteúdo do usuário fora do bloco fica byte a byte, e gravar de novo não duplica;
  - o `update` converge um bloco desatualizado;
  - o motor que sai da instalação mantém o bloco, que é anunciado;
  - o `uninstall` remove o bloco e apaga o arquivo só se ele ficar vazio.
- Comando novo do runtime, usado pela `spec-init`: `instructions [--json]` (estado de cada arquivo) e
  `instructions write [--engine <id>]`. O runtime passa de 47 para 50 arquivos.
- A mecânica do bloco foi extraída para `src/install/managed-block.js`, que o `.gitignore` também usa, sem
  mudança no contrato dele.
- **O `sdd-check` avisa quando o guia de review ficou para trás das fontes do método (DT-26).** O
  aviso `guide-behind-source` lista os IDs citáveis das famílias universais (`QUAL`, `SEC`, `PERF`,
  `DES`, `NAM`, `PAT`, `MNT`, `TST`, `LOG`, `DOC`, `MUT` e o `INV` da arquitetura) que as fontes
  instaladas trazem e o `docs/sdd/09-review-rules.md` não; `guide-source-unavailable` diz o que não
  pôde ser usado. É aviso: o exit code não muda. O `spec-create` mostra o aviso no início de toda
  feature e oferece atualizar o guia; o `spec-init` não termina com ele. Medido neste repositório: o
  guia local não tinha 16 regras (`SEC-1..7`, `PERF-1..5`, `MNT-1..3`, `PAT-1`) desde os PRs #36 a #39.
  A comparação é por ID: um guia que só menciona o ID, sem trazer a regra, passa.
- **`spec archive <slug>` arquiva uma fatia terminada** em `specs/archive/<AAAA-MM-DD>-<slug>/`, e
  só se as três condições valerem: toda task do plano `done`, `06-completion.md` presente e sem
  `DOC-3`/`DOC-4`, e `sdd-check` verde. A recusa lista o que falhou e não move nada; não há
  desarquivar. `--date AAAA-MM-DD` registra outro dia. `spec status --archived` lista as
  arquivadas, mais recentes primeiro. `spec status`, `spec next` e `spec validate` ignoram o
  archive e recusam, com o caminho, uma fatia que só existe nele. **`archive` passa a ser nome
  reservado em `specs/`:** um projeto com uma feature chamada `archive` precisa renomeá-la.

### Alterado
- **A `src/` e a `test/` estão organizadas em pastas por papel (ADR-0035):** `core/`, `install/`,
  `plugins/`, `sdd/`, `session/` e `doctor/`, além de `commands/` e `engines/`, sem ciclo de dependência
  entre elas; a `test/` segue as mesmas pastas, mais `scripts/`, `e2e/`, `conteudo/` e `arquitetura/`.
  Os comandos se comportam como antes: os testes que já existiam são os mesmos e passam, e o `uninstall`
  deixa a mesma sobra. Os arquivos instalados no projeto são os mesmos fora do runtime. O runtime em
  `.mgr-core/runtime/` passa a ter as mesmas subpastas: uma instalação feita com o layout anterior e a
  mesma versão aparece no `doctor` com `divergent-body` até o `mgr update`, e quem versiona o runtime vê
  as renomeações no git.
  Quem importa módulos de `src/` diretamente precisa dos caminhos novos; `src/plugin.js` não muda de lugar
  nem de bytes, porque o `mgr-registry` o confere byte a byte.
- **O `check:clean` entende arquivo renomeado:** a linha `R  antigo -> novo` do `git status` virava um
  caminho inexistente, e a árvore limpa ficava com o arquivo antigo e sem o novo.
- **O `check:clean` reproduz também a variável `CI` do runner.** Antes ele reproduzia só a árvore sem os
  gitignorados e o locale neutro, e passou verde um defeito que o CI reprovou no PR #54: com `CI`
  definida, o picocolors liga a cor, e 22 testes que comparavam a linha de erro exata receberam códigos
  ANSI. Agora ele roda com `CI=true` e sem `NO_COLOR`/`FORCE_COLOR` herdados da máquina; com aquele
  defeito reintroduzido, o check fica vermelho (medido).
- **Quebra de contrato do `--json` (ADR-0032, ADR-0033), `schemaVersion` continua 1:** os valores de
  texto passam de pt-BR a **inglês canônico, iguais em qualquer idioma**: `expected` e `found` do
  achado do `doctor`; `message`, `remediation` e `example` do `spec validate`; o `warning` do
  `spec status`. Quem comparava esses textos em pt-BR precisa trocar a comparação. A saída humana
  segue o idioma configurado.
- **Quebra de contrato:** o `doctor` ganha o exit **2** (não conseguiu diagnosticar). Antes, manifesto
  fora de forma derrubava o comando com exceção e exit 1, manifesto corrompido, vazio ou `null` era
  lido como "sem instalação" com exit 0, e manifesto que não é objeto saía `blocks: false` com exit 0.
  Quem tratava só `0` e `1` deve tratar o `2`.
- **Mensagens revisadas.** O texto em pt-BR que saía sem acento (achados do `doctor`, "sem correção
  automática") ou com termo em inglês ("finding", "gitignored", "commitados") foi corrigido; as linhas
  `esperado:`/`encontrado:`/`resolva com:` do `doctor` alinham as colunas; e o inglês ganhou grafia
  única ("canceled", "URL").
- Em pt-BR, o `mgr agents` e o plano do `install` deixam de mostrar o termo inglês `default`: a
  origem do valor sai `(padrão)` e o aviso de modelo herdado diz "por padrão". No `install`
  interativo, a linha de skills já existentes passa a vir da camada de idioma.
- **Quebra de contrato (ADR-0030):** `install` com `--effort` ou `--model` soltos, que saía 0 e ignorava a
  flag sem aviso, passa a sair 1 antes de escrever qualquer coisa, mostrando a forma por intenção. O mesmo
  vale para nível de esforço fora da lista e para flag de esforço sem motor escolhido que aceite esforço.
  As duas flags continuam valendo no `agents set`.
- **Quebra de contrato:** o `update` passa a gravar `runtimeVersioning` no `config.json` do time, só
  quando a pessoa responde à pergunta num terminal. Num projeto instalado antes desta versão, o primeiro
  `install` ou `update` grava o `.gitignore` do runtime (o padrão), e o `update` anuncia a novidade; arquivos do
  runtime já no índice continuam lá, com o aviso. Um `runtimeVersioning` inválido no `config.json` faz o
  `install` e o `update` saírem com 1 antes de escrever.
- **A suíte e os gates param de deixar diretórios no temporário do sistema.** Um `npm test` deixava
  637 diretórios `mgr-*` no `/tmp`, e o `check:laws` deixava 2 por execução. Agora:
  - todo temporário de teste e de script passa por `tempDir(prefixo)` de `scripts/lib/tmp.mjs`, que
    cria sob `<tmp do sistema>/mgr-method/<pid>-XXXXXX/` e apaga ao fim do processo, mesmo com teste
    falhando;
  - a execução seguinte varre as pastas de processos que morreram sem limpar (Ctrl+C, timeout);
  - `MGR_KEEP_TMP=1` preserva a pasta e imprime o caminho, para investigar uma falha;
  - `scripts/check-tmp.mjs`, encadeado no `npm test` e no `npm run coverage` (e por isso no CI), falha
    nomeando cada sobra;
  - uma regra de lint em `test/` e `scripts/` reprova o `mkdtemp` direto;
  - o módulo fica calado quando tudo dá certo, e só escreve no stderr a falha, a varredura de
    sobras e a pasta preservada (ADR-0027).
- O teste da baseline da CLI deixa de quebrar com `TMPDIR` longo: o caminho do repositório que a
  moldura do `@clack` quebra no meio da linha passa a virar `<REPO>`.
- `npm test -- <arquivo>` passa a sair com 2 e indicar `node --test <arquivo>`.
- **Runtime do MGR em cópia única em `.mgr-core/runtime/` (ADR-0025).** O runtime deixa de ir para
  `<motor>/skills/_shared/mgr/`, uma cópia por motor e por `--skills-dir`. Passa a existir uma cópia por
  escopo (`.mgr-core/runtime/` no projeto e `~/.mgr-core/runtime/` no global), usada pelas skills e pelas
  entradas de hook de todos os motores. O restante de `_shared/` (leis, carta, qualidade) continua em
  cada motor. A CONSTITUTION 2.6 passa a admitir o runtime no `.mgr-core/`, e a 2.5 ganha a linha que
  diz que o runtime não é diretório de motor.
- **Quebra de contrato:** `manifest.model` vale `self-contained-core-runtime`.
- **Quebra de contrato:** o caminho do runtime nas skills e nos hooks passa a
  `.mgr-core/runtime/bin/mgr-runtime.js`. Uma exclusão do tipo `**/skills/_shared/mgr/**` em ferramenta do
  projeto deixa de casar; o equivalente agora é `.mgr-core/runtime/**`.
- **Migração automática e anunciada** no `install` e no `update`, para todas as gerações anteriores:
  - as que tinham runtime por motor são relocadas;
  - as que não tinham ganham a cópia;
  - o `_shared/mgr/` antigo é removido de toda pasta que o plano reinstala, declarada ou não no
    manifesto anterior, com anúncio antes, inclusive no `--dry-run`;
  - o de um diretório fora do plano fica e é anunciado, porque as skills e o hook dele ainda o chamam.
- **Quebra de contrato:** as skills de um alvo que saiu do manifesto e já foi migrado dependem da
  cópia única. Depois do `uninstall`, elas param com a mensagem de restauração, em vez de rodar de uma
  cópia própria.
- O `install --no-hooks` (escopo project) reescreve o comando de uma entrada de hook do MGR que já
  existe, para ela não apontar para o runtime removido. A reescrita é anunciada no plano, inclusive no
  `--dry-run`, e só acontece onde o comando muda. Não cria evento nem arquivo.
- O `doctor` confere o runtime no local que a geração do manifesto declara. Um projeto ainda não
  migrado com runtime por motor (`self-contained-runtime` ou `self-contained-layered-config`) não sai
  com `runtime-version` falso. As gerações sem runtime no projeto continuam acusando a falta, como
  antes.
- **Downgrade:** uma versão anterior rodada sobre a geração nova recopia o runtime por motor e deixa
  `.mgr-core/runtime/` sem uso. O próximo comando da versão nova reloca de novo. A CONSTITUTION 2.7
  cobre só a migração para a frente.
- **Quebra de contrato (ADR-0031):** a primeira escrita pedida da política de review (`install` com flag
  ou pergunta de review, e `mgr agents set review`), num config com só `reviewGate`, remove a chave
  `reviewGate` e grava os campos dela em `agents.review`. Quem lê `reviewGate` direto, sem passar pelo
  método, deixa de achar a chave. As versões publicadas no npm 0.7.0-beta.8 e 0.7.0-beta.9 só leem `reviewGate` (a chave
  existe desde a 0.7.0-beta.2, e `agents` só desde a 0.7.0-beta.10); nelas, a chave removida não é achada.
- **Quebra de contrato (ADR-0031):** `install` com flag de review (`--effort-review`, `--model-review`) e
  `mgr agents set review` saem com 1, antes de gravar qualquer coisa, quando o `reviewGate` do
  `.mgr-core/config.json` é inválido e `agents.review` não existe. Antes saíam com 0, porque a escrita mascarava o valor inválido (lido no código).
- **Quebra de contrato (ADR-0031):** a escrita de qualquer intenção recusa `agents` que não seja
  objeto (`agents: null` incluído), e `agents.<intenção>` escrito que não seja objeto (`null` em
  `agents.<intenção>` conta como ausente, como na leitura), e não grava nada. Antes gravava por cima, e uma string virava `{0: "x", ...}` (lido no
  código).
- **Quebra de contrato (ADR-0031):** `mgr agents set` sobre um `.mgr-core/config.json` que a leitura
  recusa por outra parte que não a intenção escrita — por exemplo um `reviewGate` inválido ao escrever
  `drafting` (medido contra a versão anterior) ou outro `agents.<intenção>` inválido (lido no código)
  — passa a sair 1 sem gravar nada, onde antes gravava e saía 0. O campo inválido que o próprio
  pedido substitui, inclusive `model.<motor>`, continua sendo consertado pela escrita, também quando
  o `install` conserta várias intenções de uma vez (o depois medido na versão nova; o antes, lido no
  código). No `install` a recusa por outra parte não muda: o
  plano já recusava esse config (medido para o `reviewGate` inválido).
- **Manifesto fora de forma: `install`, `update`, `uninstall`, `doctor` e os demais leitores têm uma
  regra por tipo de campo (ADR-0034).** Declaração fora de forma e raiz não-objeto são recusadas com
  código de saída 1, sem gravar nada; campo derivado fora de forma é recalculado e anunciado. O antes e o depois,
  por mudança (C-n é a linha da spec; antes e depois medidos contra `5f449b8`):
  - **C-1, `install` sem pergunta:** antes recalculava as declarações das flags e perdia
    `architecture`, `language`, `userLanguage` e `optional` (o controle instalado com `hexagonal` e
    `java` voltava com 7 skills). Agora herda a declaração anterior válida e mantém as 9 skills; o código de saída
    (0) não muda. A frase "só o `update` herda" deixa de valer.
  - **C-2, `install` sem pergunta em manifesto legado sem `userLanguage`:** antes gravava o idioma do
    locale (`en`); agora grava `pt-BR`.
  - **C-3, `install` sem pergunta com declaração fora de forma e sem flag:** antes saía 0 e descartava
    a declaração; agora sai **1**, recusa com o bloco e deixa o manifesto intacto.
  - **C-4, `update` com declaração fora de forma:** com `language` `[1]`, `optional` `"x"` ou `[1]`,
    `allSkills: "sim"` ou `userLanguage: 7`, antes saía 0 gravando o inválido (ou lendo `"sim"` como
    verdadeiro, com 13 skills); agora sai **1**, recusa com o bloco que aponta `install --<flag>` e
    deixa o manifesto intacto. Com `engines` 7 ou `{}`, antes saía 1 com `TypeError`; agora sai 1 com
    o bloco de recusa. Com `architecture`, o texto da recusa muda (`unknownArchitecture` vira o bloco).
  - **C-5, `install` e `update` com raiz `"x"` ou `[]`:** antes saía 0, gravava `architecture: null`
    com 7 skills, deixava órfãs e anunciava "layout anterior"; agora sai **1** com `fileNotObject`,
    sem escrever nada.
  - **C-7, demais leitores com raiz não-objeto** (antes medido contra `5f449b8`): `status` com `"x"` ou
    `[]` saía 0 mostrando `MGR vundefined`; agora sai **1**. `uninstall -y` com `"x"` ou `[]` saía 0 e
    **apagava** `.mgr-core`, os hooks e o bloco do `.gitignore` sem saber o que instalou; agora sai
    **1** e não remove nada. `instructions` (runtime) com `"x"` ou `[]` saía 0 com saída vazia; agora
    sai **1**. Com raiz `null`, os três saíam 1 com `TypeError`; agora saem 1 com `fileNotObject`.
    `agents`, `origin`, `runtime-versioning`, `add`, `remove` e os hooks não mudam (hooks seguem
    saindo 0).
  - **C-8, `install` e `update` com campo derivado fora de forma:** com `skillsDirs` `"x"` ou `[1]`,
    antes saía 1 com `TypeError`; agora sai 0 com `skillsDirs` recalculado e o reparo anunciado. Com
    `agents`, `scope` ou `agentsDirs`, antes saía 0 sem anunciar; agora sai 0 e anuncia o reparo.
  - **C-9, `doctor --json` com `invalid-manifest`:** antes `fix: null` e `prova: "sem-remediacao"`
    sempre, e `problems[]` sem `remedy`. Agora `problems[]` traz `remedy`, e `fix: "mgr update"` com
    `prova: "prova-funciona"` quando todos os problemas são de campo derivado. Aditivo, e
    `schemaVersion` continua 1; quem lia `fix: null` como invariante desse outcome passa a ver
    `"mgr update"`.
  - **C-11, idioma com outro campo do manifesto fora de forma:** antes a saída caía no locale; agora segue
    o `userLanguage` declarado.
  - **C-13, `doctor` com declaração, `agentsDirs` ou elemento de `skills` fora de forma** (por
    exemplo `allSkills: "sim"`, `optional: {}`, `userLanguage: 7`): antes nada era relatado e o código de saída
    era 0; agora o envelope `audited` ganha a chave opcional `manifest` com `remedy`, `blocks: true` e
    código de saída **1**. Sobre o controle válido, o envelope não muda.
  - **C-14, `doctor` com `architecture` fora do catálogo (`architecture-skill`):** antes
    `fix: "mgr update"`; agora `fix: null`, com a condição nova `arquitetura-fora-de-forma`, porque o
    `update` recusa esse manifesto.
  - **C-15, `update` e `install -y` com `engines: []` sem `--engine`:** antes saía 0 e gravava
    `["claude-code"]`; agora sai **1** e recusa apontando `--engine`.
  - **C-16, `model` desconhecido no `install`/`update`:** antes anunciava migração de "layout anterior";
    agora não anuncia, e o `model` é regravado como o layout atual.
  - **C-17, `install` com terminal:** antes os padrões das perguntas eram os fixos e a pergunta de
    arquitetura não tinha "nenhuma"; agora o padrão vem das declarações anteriores válidas (sem
    instalação, seguem os fixos) e a pergunta de arquitetura ganhou "nenhuma". O `MGR_PROJECT_ID` sugere
    o id gravado; antes sugeria o nome da pasta, e um Enter trocava o id do projeto.
  - **C-18, `install` com terminal e `allSkills: true` anterior, sem `--all-skills`:** antes virava
    `false` em silêncio; agora herda `true`. Com `allSkills: "sim"`, recusa antes das perguntas.
  - **C-19, `uninstall` com `skillsDirs`, `agentsDirs` ou `agents` fora das pastas calculadas:** antes
    apagava fora do projeto; agora ignora, anuncia e remove só nas pastas recalculadas (ver
    Segurança).
  - **C-20, `custom` fora da raiz do projeto:** vale onde foi declarado, em qualquer lugar. A proteção
    é a posse: só se apaga ou se sobrescreve pasta com a marca do MGR (ver Segurança). Toda pasta sem
    marca mantida é anunciada (`enteringKeptNotOurs`) e o comando sai **1**, inclusive depois do "não"
    no terminal; antes o `install` do zero e o `update -y` sobrescreviam a pasta da pessoa, saindo 0.
  - **C-21, `uninstall` com `engines` fora de forma ou `[]` sem `--engine`:** antes apagava pelo
    `skillsDirs` do manifesto; agora sai **1**, recusa com o bloco e não remove nada.

  - **C-22, `install` em inglês, nota "Existing skills detected":** antes mostrava `[projeto]`; agora
    `[project]`, e o pt-BR segue `[projeto]`.
  - **Achados do `doctor` com problema à mão no manifesto:** antes achados de órfã ou de falta traziam
    `fix: "mgr update"` enquanto o `update` recusava o manifesto; agora, com qualquer problema à mão,
    nenhum achado promete `mgr update` (`fix: null`).
  - **`uninstall` com `agents` ou `agentsDirs` fora de forma:** antes apagava as skills e quebrava com
    "erro inesperado (TypeError)", deixando os agentes em disco (medido com `agents: 7`); agora sai 0,
    recalcula os agentes pela marca de posse nas pastas que o MGR calcula, remove os do MGR e anuncia os
    demais.
  - **`migrateOld` (`install` e `update` sobre o layout `runtime-launcher`):** antes removia as skills
    declaradas dentro de **qualquer** diretório que o manifesto declarasse em `skillsDirs`, inclusive
    fora do projeto; agora remove só nos diretórios recalculados pelos motores, e o declarado que difere
    deles não é tocado e é anunciado (`uninstallPathIgnored`).
### Corrigido
- **`--scope` inválido no `install` com terminal** saía como "escopo desconhecido", depois de passar pela
  leitura do manifesto; agora recusa antes de qualquer pergunta com a mesma mensagem do caminho sem
  terminal.
- **Pasta `custom` declarada em forma não canônica** (barra final, relativa no escopo global): o `update`
  e o `install` reescreviam a declaração e, no cruzamento com o plano, a skill que saía do conjunto ficava
  órfã sem aviso. Agora o texto declarado é gravado de volta como estava, e o cruzamento usa a mesma forma
  canônica dos dois lados.
- **`MGR_PROJECT_ID` sem manifesto no escopo:** a pergunta sugeria o nome da pasta mesmo com o id gravado no
  `.env` ou no config pessoal; agora sugere o id gravado.
- **`install` com flag de review e `agents set review` religavam o review gate desligado em silêncio
  (N-10, ADR-0031).** Com só `reviewGate` no `.mgr-core/config.json`, a escrita de `--effort-review`,
  `--model-review` e `mgr agents set review` religavam o review gate desligado, e o plano mostrava o
  review ligado (lido no código). Com o review ligado, a resposta à pergunta de review do `install`
  descartava os campos do `reviewGate` que não foram perguntados (lido no código). Agora a escrita parte do `reviewGate`
  inteiro, o incorpora a `agents.review`, remove a chave e anuncia, no plano e depois da escrita, o que
  ficou dele e o que foi substituído.
- **`mgr agents` dizia que `agents.review` vencia o `reviewGate` quando `agents.review` era `null`
  (ADR-0031).** A leitura trata `null` como ausente e usa o `reviewGate`, então o aviso era falso.
  Agora o aviso só sai com `agents.review` escrito, e o `--json` dá `aliasOverridden: false` nesse caso.
- A leitura passa a nomear `reviewGate`, e não `agents.review`, quando o valor inválido vem do apelido
  `reviewGate`. A mensagem da recusa é a mesma na leitura e na escrita.
- **A recusa do `detectionMode: "auto"` dizia que o `mgr audit` não está implementado**, o que é falso
  desde que o comando existe (ADR-0021). Agora ela dá o motivo real: instalar uma skill sempre exige
  confirmação humana, e o `mgr audit` aponta achados, mas não atesta segurança, então não substitui
  essa confirmação. Ela também indica `suggest` (o padrão) ou `manual`. O modo `auto` passa de adiado
  a retirado (ADR-0037), com gatilho de revisão. A recusa continua antes de qualquer escrita, com o
  mesmo código de saída (1).

### Segurança
- **O `uninstall` não apaga mais fora do projeto a partir de um manifesto adulterado (SEC-2, C-19).**
  Com `skillsDirs`, `agentsDirs` ou `agents` apontando para fora das pastas que o MGR calcula
  (exemplo medido: `skillsDirs: ["../isca"]`), o `uninstall` apagava a pasta de fora do projeto. Agora
  ele ignora o caminho, anuncia cada um (`ignorado <caminho>`) e remove só nas pastas recalculadas. O
  manifesto é versionado no repositório, então um clone com manifesto adulterado atingia arquivos da
  pessoa.
- **A migração do layout `runtime-launcher` não apaga mais fora do projeto.** O `migrateOld` removia as
  skills declaradas dentro do diretório que o manifesto declarasse em `skillsDirs`, qualquer que fosse.
  Agora remove só nos diretórios recalculados pelos motores e anuncia o declarado que ignorou.
- **Pasta de skill sem a marca do MGR nunca é sobrescrita nem apagada (C-20).** Vale para `install`,
  `update` e `uninstall`, em qualquer lugar e escopo, inclusive no diretório `custom` declarado fora da
  raiz do projeto. Em `_shared/` não há marca: `arch`, `laws`, `charter`, `quality` e o legado `mgr` são
  reconhecidos pelo nome e escritos e removidos pelo MGR; qualquer outra coisa ali é da pessoa e fica
  (anunciada no `uninstall`). O `-y` não autoriza a substituição; só a resposta explícita "sim" no terminal. Sem terminal
  ou com `-y`, a pasta fica, a skill não entra, o caso é anunciado e o código de saída é 1.

## [0.7.0-beta.11] - 2026-10-15
> Estrutura fixa do SDD e política de versionamento na constituição. Pré-release no dist-tag `next`.

### Adicionado
- **A constituição gerada pela `spec-init` traz a política de versionamento com forma fixa.** A §5
  tem três subseções (Commits, Branches, Confirmation) e duas linhas que a `spec-create` lê:
  `Commit header max:` e `Branch model:`.
  - Regras de commit: Conventional sem escopo, tipos fechados, header de até 72 colunas, corpo de até
    100, ASCII sem acento e sem atribuição a IA. A convenção detectada e um commitlint do projeto
    prevalecem. Nada é instalado no projeto.
  - Com git, a `spec-init` pergunta o modelo de branch: `<type>/<TICKET>/<initials>_<description_snake>`,
    `<type>/<initials>_<description_snake>`, `<initials>_<description_snake>` ou `feat/<slug>`.
  - A `spec-create` monta a branch pelo modelo, pede o ticket a cada spec e as iniciais uma vez por
    pessoa, e confere o nome com `git check-ref-format`. O limite do header do commit sai da
    constituição.
  - Comando novo do runtime e da CLI: `spec initials [--json]` e `spec initials set <x>`. As iniciais
    (2 a 4 letras minúsculas) moram na camada pessoal, `.mgr-core/config.local.json`.
  - Constituições antigas continuam como estão: `feat/<slug>` e, no commit, o limite escrito nelas.
- **O SDD gerado pela `spec-init` tem estrutura fixa.** São sempre os mesmos 12 arquivos
  (`00-overview.md` a `09-review-rules.md`, `CONSTITUTION.md` e `_self-assessment.md`), no brownfield
  e no greenfield. Onze têm seções fixas vindas de `skills/spec-init/templates/sdd/`; o
  `09-review-rules.md` continua montado pelas skills `arch-*`. Num SDD existente, o arquivo mantém o
  nome antigo se você não confirmar a renomeação. Conteúdo fora
  desses papéis vai para `docs/sdd/extensions/<tópico>.md`. Os `.cursor/rules/` derivados passam a ter
  nomes fixos (`architecture.mdc`, `domain.mdc`, `contracts.mdc`, `conventions.mdc`).
  - O `sdd-check` ganha `--json`, com o caminho de cada papel resolvido por regra fixa: nome canônico,
    nome antigo único (`legacy`), vários candidatos (`ambiguous`) ou nenhum (`absent`). A `spec-create`
    usa esse caminho, e para e pergunta quando o resultado é ambíguo.
  - Numa nova execução, a `spec-init` renomeia um arquivo de nome antigo para o canônico **só com a sua
    confirmação**, com `git mv` e conferência de que o conteúdo não mudou. Ela nunca copia, reescreve
    ou apaga para trocar um nome.
  - **Atenção:** projetos com nomes antigos passam a receber avisos do `sdd-check` (canônico ausente,
    nome fora da lista). Os avisos não bloqueiam: o exit code é o de antes (1 só sem `docs/sdd/`, sem `CONSTITUTION.md`
    ou com o diretório vazio).

## [0.7.0-beta.10] - 2026-10-09
> **Data corrigida.** O bump para a 0.7.0-beta.10 foi feito em 2026-09-12, mas a versão só foi publicada
> em 2026-10-09, a partir do `f8ca8f6`. As entradas abaixo, até "Registradas no bump", estavam em
> `[Não lançado]` e já saíram nessa publicação (o tarball foi conferido arquivo por arquivo contra o `f8ca8f6`).

### Adicionado
- **O runtime do MGR passa a morar dentro do projeto.** Cada motor instalado ganha
  `<motor>/skills/_shared/mgr/` (ex.: `.claude/skills/_shared/mgr/`): código legível, só Node, sem
  dependência externa, chamado pelas skills por caminho explícito. Nada é instalado no sistema
  operacional (ADR-0023). O runtime traz dois comandos novos: `agents apply`, que reaplica a política de
  modelo e esforço do `.mgr-core/config.json` aos agentes instalados sem precisar de rede, e
  `sdd-check`, que confere se `docs/sdd/` está inicializado. A verificação `runtime-version` do
  `mgr doctor` confere o runtime do projeto contra o manifesto.

- **A disciplina soberana do método passou a ser citável pelo revisor, e três letras do SOLID ficaram
  declaradas como lacuna.** O `spec-execute` abre as premissas dizendo que padrão, camada e abstração
  entram **só com evidência de necessidade** — acima das quatro premissas. Medido em 2026-10-02: isso
  existia apenas como lei `L4.7`, marcada **`[Executor]`**, e **nenhuma regra do guia do revisor** falava
  disso. Era o `CP-4` na forma mais aguda: a disciplina que o método põe acima de todas era cobrada de
  quem escreve e invisível para quem revisa. Quarto e último eixo da `G1`.

  **`PAT-1`** cobra que padrão, camada de resiliência ou abstração introduzida pela mudança **cite a
  evidência de necessidade** — requisito de spec, gargalo medido ou falha real — na spec, no plano ou no
  log. **E ela NÃO é a `DES-10`:** a `DES-10` reprova a **forma** (indireção cujo propósito ninguém
  consegue enunciar); a `PAT-1` reprova a **ausência de evidência citada** para estrutura que **tem**
  propósito claro e nunca teve necessidade demonstrada — uma camada de retry tem propósito óbvio, e num
  caminho sem chamada de rede a necessidade nunca foi mostrada. A distinção está **dentro da
  regra**, e há teste que cai se ela sair.

  **Três regras `MNT-*`**, com a fonte na própria regra, do **`CWE-1307`** (*CISQ Quality Measures -
  Maintainability*, CWE 4.20 — a categoria irmã da que a família `PERF` usou): pai que referencia filho
  (`CWE-1062`), ciclo entre módulos (`CWE-1047`) e profundidade de herança (`CWE-1074`). Antes disto,
  **ciclo entre módulos existia só como Good Practice opt-in** de arch-lint, e **herança tinha apenas a
  `JQ-3`**, específica de Java — a `MNT-3` é a forma agnóstica, e diz isso para ninguém ler as duas como
  conflito. O limiar entra **como a fonte o apresenta** (*"may vary for each product or developer, CISQ
  **recommends** a default maximum of 7"*), e há teste que derruba quem o tornar absoluto.

  **O risco desta entrada, dito como risco:** a `PAT-1` **permite reprovar uma abstração**, e é a
  regra de maior alcance que este guia recebeu. A mitigação está na redação — ela cobra evidência
  **citada em
  artefato**, nunca a opinião do revisor sobre necessidade, e quem apenas suspeita levanta `L1.3`. Se em
  uso real se mostrar excessiva, a correção é estreitá-la. **Não há medição de uso ainda**, e dizer isso
  agora é parte da entrega.

  **Limites declarados, e dois deles no próprio guia:** **aberto/fechado, Liskov e segregação de
  interface não entraram**, e a nota de lacuna diz **por quê** — a fonte primária é o artigo do próprio
  Robert C. Martin, que **não pôde ser lido** nesta execução (o servidor respondeu 429 nas duas
  tentativas, o arquivo histórico estava inacessível e o terceiro endereço recusou a conexão). **Frase citada de blog secundário não é fonte lida, e este método não
  cita o que não leu.** Quem achar violação das três levanta `L1.3`. As outras duas letras já estavam
  cobertas: responsabilidade única por `DES-4`/`DES-5`/`DES-6` e `QUAL-4`, inversão de dependência pelos
  `INV-*`. A marca `[Executor]` da `L4.7` **não mudou** — a regra espelha, a lei permanece.

- **A família `PERF-*`: o revisor passou a ter texto citável para a exigência de performance que o
  método já fazia ao executor — e as duas exigências que NÃO têm fonte ficaram escritas como lacuna.**
  O `spec-execute` declara a premissa **Performance** com quatro deveres. Medido em 2026-10-02: o guia de
  review tinha **zero** regra citável para qualquer um deles, e como a `L1.1` proíbe reprovar sem excerto
  textual, **a premissa era inexequível por construção** — o mesmo defeito do `CP-4` que a família `SEC`
  fechou para segurança. Terceiro eixo.

  **Cinco regras, com a fonte NA PRÓPRIA REGRA**, e as fontes foram **lidas**: **CWE 4.20** (categoria
  `CWE-1309`, *CISQ Quality Measures - Efficiency*), **OWASP API Security Top 10 2023** e **Markus
  Winand, *Use The Index, Luke***. `PERF-1` acesso repetido a dado onde o armazenamento responderia numa
  ida (`CWE-1073`, `CWE-1060`) · `PERF-2` string crescendo por concatenação dentro de laço (`CWE-1046`) ·
  `PERF-3` recurso de plataforma adquirido dentro do laço (`CWE-1050`) · `PERF-4` limite de registros na
  borda da API, validado no servidor (`API4:2023`) · `PERF-5` paginação sem `OFFSET` (Winand).

  **Os limiares entram COMO A FONTE OS APRESENTA, e isso é a decisão mais importante da fatia.** O
  `CWE-1073` diz *"the definition of 'large number' varies by product, CISQ **recommends** a baseline
  maximum of 2"*. Escrever *"no máximo 2 acessos por método"* como dever seria **mais estrito que a
  fonte** e reprovaria método legítimo com três acessos. **Inventar rigor é tão errado quanto inventar
  frouxidão** — e agora há teste que derruba quem trocar a redação condicional por absoluta.

  **Duas classes viraram Good Practice em vez de regra, pelo critério de ONDE A EVIDÊNCIA MORA:**
  consulta que não usa índice (`CWE-1067`, cuja própria redação diz *"configured in a way that does
  not utilize an
  index"* — está no schema, não no diff) e contagem de joins contra tabela grande (`CWE-1049`, que
  depende do tamanho do dado em execução). Cada uma **diz qual instrumento falta**: plano de
  execução, contagem de
  linhas. Nenhuma das duas tem identificador, porque identificador as tornaria citáveis em reprovação.

  **E a instrução de montagem do guia parou de enumerar prefixo.** Ela dizia `(QUAL- e SEC- — the whole
  section…)` e, três linhas abaixo, que *"enumerating by prefix is how `SEC-` would have been left out"*
  — as duas coisas no mesmo parágrafo. A família anterior corrigiu o sintoma e manteve a armadilha; esta
  tirou a enumeração, e a ressalva deixou de ser necessária.

  **Limites declarados, e dois deles no próprio guia:** a premissa 2 **não fica fechada** — **projeção em
  vez de agregado inteiro** não tem fonte agnóstica (nenhum CWE cobre recuperar mais colunas do que o
  chamador usa; a doc do Hibernate sustenta uma regra `JQ-*` futura, não uma universal) e a **paginação
  além da borda da API** também não, porque o `API4:2023` alcança só a borda. As duas estão escritas na
  subseção como lacuna, mandando tratar por `L1.3` (sugestão não bloqueante), **para ninguém ler a
  ausência como permissão**. A `PERF-5` só reprova onde **o artefato ou a spec dizem que o conjunto
  cresce** — `OFFSET` sobre tabela fixa pequena não custa nada. A premissa 3 (uso de recurso) é fatia
  própria. O guia já gerado **não é reconciliado**. E o `CWE-1176` (*Inefficient CPU Computation*) **foi
  recusado como regra**: *"can be optimized further"* não tem borda, e citá-lo licenciaria reprovar
  qualquer código.

- **O critério de quando comissionar passou a dizer o que fazer quando a premissa dele é falsa, e o
  registro de custo passou a gravar a variável que permitirá pôr número nele.** O `spec-execute` já
  afirmava que *"the plan already declares its exact artifact"* é o que torna uma task trabalho fechado
  — e **não dizia nada sobre o caso em que o plano NÃO declara**. Agora diz: ou o plano fica mais
  preciso até declarar, ou a task é feita no orquestrador e isso vai para o log; **em dúvida,
  comissiona**, porque comissionar de menos custa raciocínio e comissionar de mais custa token. E o
  **gate de validação ficou nomeadamente fora do critério**: ele é delegação por **correção** (`L6.2`),
  e custo nunca decide se ele roda.

  **A tabela `## Custo de comissão` ganhou duas colunas:** `determinado` (`forma` quando o comando deu o
  artefato exato, `decisao` quando sobrava escolha) e `linhas` (o tamanho entregue, que é a variável
  concorrente). `determinado` tem **vocabulário fechado** e é **decidido no plano, antes de a task
  rodar** — e é só isso que o torna evidência: classificar depois, sabendo o custo, mede quem
  classifica, não a task. Por isso ele **não aceita travessão**: toda task tem uma das duas respostas.
  `linhas` é o **tamanho entregue**, escrito quando a task fecha — qualquer inteiro, ou travessão como
  declaração de ausência.

  **Nenhum fator é afirmado, e isto é uma decisão, não uma omissão.** A estimativa que motivou o
  instrumento não resiste a três conferências: a base era de **duas** fatias e não três (o registro de
  custo é posterior à terceira), um dos números do par controlado era o **exemplo da documentação** e
  não uma medição, e a classificação fora feita **depois**, por quem queria o resultado. O número entra
  quando houver linhas classificadas no plano.

  **E o instrumento parou de mentir duas vezes sobre registro que ele não consegue ler.** Medido em
  2026-10-01 contra uma fatia já fechada: ao recusar as linhas de 6 colunas, o `measure:cost` passava a
  emitir **uma afirmação falsa por task** (*"status done mas sem linha no registro"*, quando a linha
  existe) e a imprimir **`artefato / comissao: 0,0%`** para uma fatia que custou centenas de milhares de
  tokens — 13 achados onde havia 1, sete deles falsos. Agora **nomeia a causa e declara o que não
  conferiu** (*"a conferencia de task done sem linha de custo NAO foi feita"*) e imprime **`nao
  medido`** em vez de zero. Número plausível para toda entrada é o que a `L2.6` chama de instrumento que
  não mede nada.

  **E a conferencia de task sem registro passou a poder falhar.** Ela exigia cabeçalho `###` com
  travessão, enquanto `src/plan-parser.js` aceita `#{2,4}` — logo, em plano escrito com `##`, ela
  devolvia **zero task** e ausencia de achado não significava conformidade. As duas formas agora batem.

  **E a saída do `measure:cost` passou a imprimir as duas colunas**, não só a parsear — sem isso quem roda
  a ferramenta não via as variáveis que ela existe para medir. O total de `linhas` **exclui o travessão e
  declara quantas excluiu**, pela mesma razão que `tokens` já seguia: somar zero afirmaria que a task não
  entregou nada.

  **Limites declarados:** o `measure:cost` passa a **relatar** registro na forma antiga de 6 colunas
  (exit continua 0, e as fatias já fechadas estão nessa forma) — aceitar as duas em silêncio faria o
  instrumento somar tabelas incomparáveis, que é o que a `L2.6` proíbe; a forma do cabeçalho de task
  ficou como **segunda cópia** da de `src/plan-parser.js`, e fonte única exigiria exportá-la de `src/`,
  o que esta fatia não toca — fica nomeado; `determinado` **não é campo
  parseado do plano** (`KNOWN_FIELDS` tem sete chaves e chave desconhecida é ignorada), logo a
  declaração prospectiva é texto lido por pessoa; e **nenhum comando confere** que o texto do critério
  não perdeu a exceção do gate — isso é conferido por leitura, e está dito como tal.

- **A família `SEC-*`: o revisor passou a ter texto citável para a exigência de segurança que o método
  já fazia ao executor.** O `spec-execute` declara a premissa **Security** com cinco deveres nomeados —
  validação na borda, query parametrizada, dado sensível mascarado em log, segredo fora do código, menor
  privilégio. Medido em 2026-09-30: o guia de review tinha **zero** regra citável para qualquer um deles,
  e como a `L1.1` proíbe reprovar sem excerto textual, **a premissa era inexequível por construção** — é
  literalmente o que o `CP-4` chama de *"advice with the tone of an order"*.

  **Sete regras, cada uma com a fonte NA PRÓPRIA REGRA**, e as fontes foram **lidas**, não recordadas:
  **OWASP ASVS 5.0.0** (maio de 2025), **CWE 4.20** e **OWASP Top 10:2025**. A leitura corrigiu dois
  erros que a memória teria cometido: o Top 10 está na edição **2025**, onde Injection é **`A05`** e não
  `A03`; e o ASVS 5.0.0 **renumerou os 17 capítulos** — `V1` é *Encoding and Sanitization*, não
  Arquitetura. Citar um capítulo da 4.0 aponta para o texto errado.

  `SEC-1` validação positiva por allow list ou estrutura esperada, em camada confiável · `SEC-2` caminho
  de arquivo composto de dado interno ou validado, nunca de nome externo · `SEC-3` consulta
  parametrizada, nunca concatenada · `SEC-4` chamada ao sistema com argumentos separados · `SEC-5`
  nenhum segredo literal no fonte · `SEC-6` log de dado sensível **conforme o nível de proteção do
  dado** · `SEC-7` mensagem genérica ao consumidor em erro inesperado.

  **O `SEC-6` mostra por que ler a fonte importa:** o requisito `16.2.5` **não** proíbe logar todo dado
  sensível — ele condiciona ao nível de proteção, e diz que token de sessão pode ser logado *"hashed or
  masked, in full or partially"*. Uma regra dizendo *"nunca logue dado sensível"* seria **mais estrita
  que a fonte**, e inventar rigor é tão errado quanto inventar frouxidão.

  **Duas classes NÃO viraram regra, com a razão escrita.** *Dependência com vulnerabilidade conhecida*
  é **gate**, não reprovação de review: o `15.1.1` e o `15.2.1` do ASVS falam de **prazo documentado** e
  de **inventário (SBOM)**, logo a verificação depende de banco externo e de relógio — nada disso está no
  diff, e o gate já existe no CI (`npm audit --audit-level=high`). *Menor privilégio* **não entra**: o
  ASVS o situa em decisão de autorização sobre consumidores e em acesso a ativos de segredo, que são
  propriedades de configuração e execução, não do texto do diff.

- **O manifesto passou a validar a forma do nome que ele entrega a uma remoção recursiva.** Medida uma
  assimetria dentro da própria casa: o `src/lockfile.js` valida a forma do nome **na leitura**, com um
  comentário que declara o risco — *"um lockfile adulterado com `dir` malicioso alcançaria rmSync/write
  fora da pasta do motor"* — e o `src/manifest.js` recebia **a mesma classe de entrada sem validação
  nenhuma**, com o nome dali chegando a `path.join` e a `rmSync(p, { recursive: true, force: true })` em
  `src/installer.js`. **Mesmo risco, mesma casa, meia defesa.**

  O `readManifest` passa a recusar, **antes de devolver**, e o regex vira **fonte única exportada** do
  lockfile — dois regexes para a mesma forma divergiriam em silêncio. Ausência de manifesto e ausência
  do campo `skills` continuam estados legítimos. **O `mgr doctor` continua produzindo relatório para
  nome inválido**: ele não passa por essa leitura, e o diagnóstico não pode morrer quando a instalação
  recusa. **Limite medido e declarado:** com `skills` em forma **não-array** o `diagnose` morre em
  `src/doctor.js:81` (`declared.filter`), defeito **pré-existente** de outra superfície — a correção
  do manifesto não o introduz nem o conserta.

  **Alcance medido antes de decidir:** das 9 chamadas de `readManifest` em 5 arquivos, lançar é **o
  objetivo** no `migrateOld` (é a que leva o nome ao `rmSync`), desejável no `uninstall` e no `update`,
  neutro em quatro consultas, e o único ponto sensível — o hook de precompact — **já estava protegido**
  por decisão anterior e documentada.

  **Censo de regras: 122 → 129**, travado no mesmo diff pela conferência `RUL-4`, porque regra não entra
  nem sai em silêncio.

  **Quatro limites declarados:** o campo `trusted`, gravado na configuração de registry e **nunca lido**
  pelo download, é defeito real de outra superfície e fica como fatia própria · o `skillsDirs` **não é
  fechável por validação de forma** — `mgr install --skills-dir /tmp/x` grava um caminho relativo
  legítimo, e uma regra de contenção reprovaria manifesto que o próprio método escreve · guia já gerado
  não recebe a família nova sem regenerar · e a máquina confere **forma**, nunca onde a evidência de uma
  cláusula mora.

- **O método exigia do executor quatro coisas que o revisor não tinha como cobrar, e agora existe o
  critério que decide quando uma regra reprova.** Medido em 2026-09-30, premissa por premissa: o
  `spec-execute` exige **Segurança**, **Performance**, **Uso de recursos** e **SOLID/padrões**, e a
  busca no guia de review deste repositório devolve **zero** regra citável para qualquer uma das
  quatro. Como a `L1.1` proíbe reprovar sem citação textual, as quatro exigências eram
  **inexequíveis por construção** — e é literalmente o que o `CP-4` chama de "advice with the tone of
  an order". Escrever as famílias de regras sem o critério antes repetiria o defeito ao contrário: o
  método passaria a reprovar com número inventado, que ele proíbe em três lugares.

  **O que entra:** a seção **Rule force** em `shared/arch/cross-cutting-rules.md`, que restringe quem
  **escreve** uma regra e **não é montada no guia de projeto** — critério sobre regras não é regra
  sobre código, e não é citável numa review. A unidade classificada é a **cláusula**, não o
  identificador (a `QUAL-6` carrega quatro cláusulas de naturezas diferentes). São **duas** forças, e
  a que reprova tem **duas formas** — dever com identificador, e configuração proibida sem
  identificador sob seção de anti-pattern. Um **gate** não é alcançado pelo critério e **pode** exigir
  número e limiar: candidato que só funciona com medição é candidato a gate.

  **A correção do eixo, e ela veio de contraexemplo em disco.** A primeira redação dizia que uma
  regra só é obrigatória quando a violação é visível "sem medição". As `DES-5` e `DES-6` exigem
  *"100% cohesive: every method uses every attribute"* — carregam número e são citáveis. O eixo certo
  é **onde a evidência mora**: dentro do artefato em review (diff, código, testes, spec) reprova;
  fora dele (instrumento que precisa rodar, profiler, benchmark, medição de produção) não reprova e
  vira Good Practice que diz o que falta. Com esse eixo, **nenhuma das 122 regras das seis fontes
  muda de força** — a `QUAL-3`, a `QUAL-4`, as cláusulas de grau da `QUAL-6` e a `TST-4` seguem
  reprovando, e não houve ADR de remoção.

  **Duas afirmações falsas corrigidas.** O cabeçalho das Good Practices e a skill `arch-hexagonal`
  diziam que o `spec-init` "oferece e confirma com o time" cada boa prática; medido em 2026-09-30,
  **esse passo não existe** na skill. As duas superfícies foram corrigidas juntas, e a frase antiga
  fica citada dentro da oração que a declara falsa, como registro.

  **A guarda:** as conferências `RUL-1` a `RUL-5` no `check:laws`, que travam o conjunto **ordenado**
  de cabeçalhos das fontes, a frase de força de cada seção, a presença de identificador conforme a
  força, o **censo de 122 identificadores** nas seis fontes (contagem, lacuna, duplicata, prefixo
  desconhecido e extração vazia) e a proibição de a seção de autoria ser montada no guia. A fatia que
  acrescentar uma família **tem** de atualizar a linha-base no mesmo diff: regra não entra nem sai em
  silêncio.

  **Quatro limites declarados.** Instalação **sem skill de arquitetura** não recebe o critério, porque
  ele mora na fonte transversal; o **passo de entrevista** que oferece Good Practices não existe e é
  fatia própria; **guia já gerado não é reconciliado** por esta fatia; e a máquina confere **forma**,
  nunca o eixo — decidir onde a evidência mora segue sendo leitura humana.

- **A origem do projeto passou a ser um fato gravado, e o peso de um achado passa a depender dela.**
  O método tratava todo projeto como se ele tivesse nascido do método: um repositório com dez anos de
  código recebia a mesma review, com o mesmo peso, que um projeto iniciado ontem. O `spec-init` já
  distinguia greenfield de brownfield e **não gravava** em lugar nenhum — a origem existia só como
  prosa numa linha de cabeçalho do SDD, e nada a lia.

  **O que entra:** `mgr origin set <greenfield|brownfield>` grava a chave `origin` em
  `.mgr-core/config.json`, preservando as demais; o `spec-init` passa a **confirmar a origem nos dois
  modos** e a mandar gravá-la; e a lei **`L6.6`** declara, por nível, o que o consumidor faz — em
  projeto nascido do método um achado ancorado é reprovação, em projeto legado um achado sobre código
  **pré-existente** é informação com a decisão devolvida ao usuário, e sem origem gravada **não se
  calibra e se declara que não se sabe**. Código que o método escreve é código novo, e **código novo
  reprova em qualquer origem**.

  **Por que no config e não no manifesto**, que era a letra do pedido: `writeManifest` monta um objeto
  novo a cada chamada, a partir de uma lista fixa de campos — campo fora daquela lista desaparece em
  silêncio na execução seguinte, e isso já foi medido duas vezes neste projeto. O `install` e o
  `update` não tocam no config, então a origem sobrevive **por construção**.

  **O que isto NÃO faz, e fica dito:** não existe reprovação mecânica no eixo de review — não há
  comando de review na CLI, o revisor devolve texto e nenhum comando ganhou código de saída novo. E
  não há congelamento de linha de base: onde não houver mecanismo para isso, **não há gate**, e a
  ausência é declarada em vez de prometida.

- **`mgr doctor` deixou de anunciar remediação que não alcança o alvo.** O comando não corrige nada:
  ele **nomeia** o comando e quem age é a pessoa. Então o nome do comando é o produto — e um achado
  que nomeia um comando que não resolve não é diagnóstico incompleto, é diagnóstico **errado**.

  **Medido em 2026-09-24**, plantando o defeito e rodando exatamente o que o achado manda: das 17
  condições, 14 tiveram a remediação confirmada, **duas não** e uma **não pôde ser medida**. As duas
  que falham são `divergent-body` e `unresolved-token` em **skill órfã** — o `mgr update` só
  re-sincroniza o que o manifesto declara, então não a alcança. Caso real: três órfãs neste
  repositório diziam *"resolva com: mgr update"*; o comando foi rodado e a saída ficou **byte a byte
  idêntica**. Agora dizem "sem correção automática".

- **O registro de verificações passou a declarar a remediação por condição**, com o **estado da
  prova** de cada uma. Uma remediação tem três estados e o terceiro não é o primeiro: verificada e
  funciona; verificada e **não** funciona; **não verificada**. O `lockfile-drift` fica declarado como
  não medido, com a razão — a medição exige plugin real instalado e depois removido, e não há fonte
  de plugin disponível. Não medido nunca conta como verificado.

- **Guarda comportamental novo**, na suíte: para cada condição, instala de verdade, planta o defeito,
  executa **a string que o registro declara** e confere que o achado some — e, nas duas condições
  órfãs, que ele **permanece**. Mais um guarda estrutural que reprova quem acrescentar verificação
  sem declarar remediação, e o **guarda do guarda**, que prova que o runner executa a string
  declarada e não um comando fixo.

- **Config em duas camadas: o `projectId` passa a ser pessoal.** Decisão registrada no
  `docs/adr/0024-config-em-duas-camadas-update-que-converge-e-marca-de-posse.md` (**Proposto**).
  - O `projectId` sai do `manifest.json` e passa a morar em `.mgr-core/config.local.json`.
  - Esse arquivo é pessoal e fica fora do versionamento.
  - A migração é automática, e o comando a anuncia.
  - O `manifest.model` passa a valer `self-contained-layered-config`.

- **O `install` pergunta e grava.**
  - A política de modelo por intenção e a origem do projeto são perguntadas.
  - Quando há resposta, a escolha é gravada no `.mgr-core/config.json`.
  - Flags novas: `--model-drafting`, `--model-execution`, `--model-review` e `--origin`.
  - O bloco do `.gitignore` que protege `config.local.json` e `.env` é oferecido, com consentimento.

- **Marca de posse nas skills instaladas.** Cada skill do método leva a linha
  `# mgr-managed-skill: <nome>` no fim do frontmatter. Pasta com a marca é atualizada sem pergunta.
  Pasta de mesmo nome sem a marca só é substituída com consentimento.

- **O `doctor` aponta `mgr update` para a órfã candidata.** Uma skill órfã marcada, ou distribuída
  sem marca, tem como remediação `mgr update`. Com `-y`, o `update` a remove sem perguntar.
  A órfã de origem desconhecida continua sem remediação, porque nenhum comando a oferece.

### Corrigido
- **A `L0.1` afirmava reproduzir a hierarquia do ADR-0007 "sem alteração", e não reproduzia.** O
  ADR-0007 nomeia um caminho no nível 2 das regras do projeto (`.mgr-core/`); a `L0.1` nomeava dois
  (`.mgr-core/` e `docs/sdd/`) e, três linhas abaixo, declarava reproduzir o ADR *"unchanged and in the
  same order"*. **O parêntese e a frase de fidelidade entraram no mesmo commit**, `4826d6d`, de
  2026-08-31 — a divergência nasceu junto com a fonte única das leis e viveu 26 dias sem ninguém ver.

  **A consequência não era de redação.** Como a `L0.1` manda resolver conflito para cima e as leis não
  eram um nível da escada, um guia de review **gerado pelo próprio método** era lido como vencendo as
  leis do método — e o efeito caía exatamente nos projetos legados, que são os que a `L6.6` existe para
  proteger: o guia diz *"Regras Obrigatórias (reprovam)"*, a `L6.6` diz que em projeto legado achado
  sobre código pré-existente é informação, e o guia ganhava.

  **O que muda.** A `L0.1` passa a declarar duas coisas que não estavam escritas em lugar nenhum: **sobre
  o que a escada decide** — qual instrução vence quando duas respondem **a mesma pergunta**, e que
  documentos que respondem perguntas **diferentes** não estão em conflito — e **onde as leis ficam**: não
  são um nível da escada, e na pergunta do que reprova já são subordinadas ao guia pela `L1.1`. O nível 2
  ganha nome (config do usuário **e** SDD gerado pelo método) por **emenda ao ADR-0007**, que ratifica o
  alcance e corrige o fato. A linha da escada fica **byte a byte idêntica**, porque o ADR-0022 a cita
  verbatim.

  **A guarda que impede a volta:** `LAW-6` no `npm run check:laws`, que confere a **forma** — aridade e
  ordem dos cinco níveis, os dois caminhos do nível 2, a frase falsa proibida, e o **par datado** entre a
  `L0.1` e a emenda. Comparação de texto entre os dois documentos **não existe de propósito**: eles estão
  em idiomas diferentes e divergem legitimamente no nível 2, e o ADR-0011 já rejeitou esse comparador por
  escrito. 12 mutações medidas, todas vermelhas.

  **O gate isolado derrubou a tese, e a fatia foi ampliada.** A primeira versão afirmava que guia e
  leis respondem perguntas **diferentes**, logo não conflitam. Medido: o guia e a `CONSTITUTION §3.1`
  diziam que a reprovação vem **SÓ** do guia, enquanto a `L1.1` diz **guia OU linha da spec** — mesma
  pergunta, respostas diferentes, e a escada lida para cima **abolia o eixo Spec**, que é metade do
  revisor. Duas coisas mudaram por isso: a `L0.1` deixou de afirmar que não há conflito e passou a dar
  **regra de decisão com relato obrigatório**; e o **guia e a constituição deste repositório foram
  reconciliados** para nomear os dois eixos. Essa segunda parte **reverteu uma promessa** desta própria
  fatia (a de não tocar `docs/sdd/`), por decisão do autor, e está registrada na seção 12 da spec — a
  `RN-11` segue intacta, porque nenhum documento de **usuário** é tocado e nenhum comando passa a
  escrever ali.

  **Também por achado do gate:** a `LAW-6` passou a guardar `"Conflicts resolve upward, always."` —
  antes, **inverter a direção de resolução da hierarquia** passava verde em todos os guardas, inclusive
  nos que esta fatia acabara de escrever.

  **Limites declarados:** a `L6.3` continua sem superfície de saída no relatório e isso é **fatia
  própria**; as sete skills que não carregam `{{MGR_LAWS}}` (as quatro `arch-*`, `configure-agents`,
  `evidence-capture`, `junit-clean`) não alcançam a `L0.1` corrigida; a correção **chega por
  `mgr update`**, e **quem não roda comando algum não é afetado** — a `L0.1` antiga continua em vigor na
  árvore dele; e a `LAW-6` **não é distribuída**, porque `scripts/` está fora do pacote.

- **O campo `file` do achado de fonte compartilhada indisponível** apontava para `_shared`, que não é
  caminho. Passou a apontar para o `.mgr-core/manifest.json`, que é o artefato de que a mensagem
  fala. Esta correção havia sido **declarada** na release anterior e não estava aplicada.

### Modificado
- **Quebra de contrato:** `manifest.projectId` deixa de existir. O valor vai para `config.local.json`.
- **Quebra de contrato:** `manifest.model` vale `self-contained-layered-config`.
- **Quebra de contrato:** o `update` remove com consentimento, grava evento de hook e sai com 1
  quando há divergência.
- **Quebra de contrato:** o `update` de instalação `custom` deixa de migrar para `.claude/skills`.
- **Quebra de contrato:** o `install` grava `config.json` quando há resposta.
- **Quebra de contrato:** pasta de skill alheia só é substituída com consentimento.
- **Quebra de contrato:** pasta de plugin, com `mgr-manifest.json`, nunca é sobrescrita. O `update`
  a bloqueia e a anuncia.
- **Quebra de contrato:** a mensagem de divergência do `update` sai no stdout.
- **Quebra de contrato:** a linha `hooks written` sai só quando o comando muda o arquivo.
- **Quebra de contrato:** com `--skills-dir`, a skill cedida a plugin (`replaces` no lockfile, de qualquer
  motor) não é mais construída no diretório custom, como já acontecia nos motores reais (ADR-0008); o
  `migrateOld` do layout `runtime-launcher` deixa de apagar pasta com `mgr-manifest.json`.
- **Atenção (R-2):** CI que roda `mgr update` sem `-y` num projeto divergente passa a falhar com exit 1.
  - `mgr update -y` aceita as remoções e as substituições oferecidas.
  - Pasta de plugin com o nome de uma skill do método nunca é sobrescrita, nem com `-y`: essa
    divergência só some resolvendo o conflito que a saída nomeia.

- **As skills chamam o runtime por caminho explícito e param quando ele falta.** O plano B, em que a
  skill seguia sem a CLI, acaba: sem o runtime a skill para e diz como restaurá-lo:
  `npx mgr-method@<versão do manifesto> update`, ou `npx mgr-method@latest install` quando nem o
  manifesto existe. Revisa a decisão 8 do ADR-0015 e
  a última frase da decisão 3 do ADR-0017 (ADR-0023, proposto).
- **Raiz do projeto achada subindo a partir do diretório atual até `.mgr-core/manifest.json`.** O
  hook de sessão grava o caminho do runtime do próprio projeto, dentro da raiz.
- **Quebra de contrato:** `manifest.model` vale `self-contained-runtime` em instalação nova e migrada.
- **Quebra de contrato:** sem o runtime, as skills param, em vez de seguir pelo plano B.
- **Quebra de contrato:** `shared/scripts/sdd-check.sh` deixa de existir no pacote; a verificação passa
  a ser `node <runtime> sdd-check`.
- **Quebra de contrato:** `version` de um `dist/` defasado em relação ao `package.json` sai com 1, em
  vez de exibir uma versão que o bundle não era.

- A contagem de verificações saiu das afirmações em prosa que a traziam desatualizada. O número vive
  no registro; documento que enumera traz uma linha por entrada.

- **O `mgr doctor` deixou de ser cego para a árvore `_shared/`.** Ela não é acessório: é para onde
  apontam os tokens `{{MGR_LAWS}}`, `{{MGR_CHARTER}}` e `{{MGR_ARCH_RULES}}` que o install resolve,
  e duas das quatro fontes são instaladas **sempre** (ADR-0011 e ADR-0022). Uma skill podia estar
  perfeita e apontar para o vazio.

  **Medido antes de escrever o código, por mutação em cópia:** com a carta apagada, um token não
  resolvido nas leis e um corpo alterado na fonte de qualidade — três quebras ao mesmo tempo — o
  comando saía **exit 0** e a saída era byte a byte idêntica à de uma instalação íntegra. Agora sai
  **exit 1** com os três nomeados.

  A verificação nova é `missing-shared`; as já existentes `unresolved-token` e `divergent-body`
  passaram a alcançar `_shared/` também. Instalação apenas atrasada não vira alarme falso: a
  existência e o corpo se declaram **indisponíveis** quando o manifesto está atrás do pacote, pelo
  mesmo mecanismo que o `divergent-body` já usava. Token não resolvido é defeito em qualquer versão.

- **O `mgr doctor` passou a conferir TODOS os motores instalados, não só o primeiro.** Numa
  instalação `--engine both`, defeito plantado no diretório do segundo motor era pulado **em
  silêncio** e o comando saía 0. Medido e fechado. O corpo esperado de cada motor é calculado com a
  mesma função que o instalador usa para transformá-lo, então motor novo entra pelo descritor e o
  diagnóstico não muda.

- **`npm run check:checks`** — guarda estrutural novo, no hook `pre-commit` e no CI. Ele compara o
  **conjunto de ids** do registro de verificações do código com a coluna de id das tabelas que as
  enumeram no contrato e nos dois READMEs. Nunca casa prosa. Tabela não encontrada é **problema**,
  não silêncio.

### Modificado
- **A contagem de verificações do `mgr doctor` deixou de ser um número escrito.** Ela é
  `CHECKS.length`, derivada do registro, e os documentos pararam de reafirmá-la: cada um enumera as
  verificações em tabela com coluna de `id`. Antes o número estava escrito em sete lugares.
- **O diretório de skills de cada motor mudou-se para o descritor do motor**, ao lado do de agentes,
  pagando metade da dívida que o ADR-0010 declarou. Some o mapa privado `ENGINE_DIR`, e o
  `mgr doctor` deixa de depender do instalador para diagnosticar. Instalação **idêntica byte a byte**.
- A frase do achado `divergent-body` perdeu a palavra "skill": ela também descreve fonte
  compartilhada, que não é skill.

### Corrigido
- **O guarda `CHT-4` do `check-laws` estava desarmado.** Ele decidia a existência da carta com um
  operando que resolvia o caminho contra o diretório de trabalho do **processo**, e não contra a
  árvore sob análise — então qualquer árvore era declarada íntegra quando o processo rodava de um
  repositório que por acaso tivesse um arquivo no mesmo caminho relativo. Ironia medida: ele
  funcionava por acidente **enquanto a carta não estava instalada**; instalá-la o desarmou.
- **O hook `pre-commit` mascarava a falha do primeiro guarda.** Sem `set -e`, com mais de um comando
  o código de saída era o do último. Medido com o primeiro forçado a falhar: o hook saía 0.

- **Dois gates novos, e uma lei para o que eles não alcançam.** A ordem importa: o que deu para
  virar check virou check; a lei ficou só com o resto.

  **O que isso NÃO faz, e vem antes do que faz:**

  - **não previne erro nenhum.** O que se compra é que o erro da classe coberta **não chega ao
    commit**. A lei nova declara isso de si mesma, porque prometer prevenção seria a garantia que a
    própria `L1.9` proíbe;
  - **o check vê forma, nunca intenção.** Ele não sabe se a faixa de caracteres era proposital, nem
    se o `\n` era literal de propósito. Lista vazia significa *"nenhum dos três padrões apareceu"*,
    jamais *"está correto"*;
  - **três padrões, não uma varredura geral.** Dos onze casos medidos, **três** viraram padrão e
    **oito** ficaram na lei, porque nenhum parser os decide;
  - **faixa escrita por escape passa.** Limite conhecido: quem escreve `\u00C0` sabe o que faz; quem
    cola o caractere é quem erra, e foi assim nas duas vezes;
  - **o `check:clean` não substitui o CI.** Ele reproduz duas condições — árvore sem os gitignorados
    e locale neutro — e não reproduz sistema, versão de Node nem rede. **Verde ali não prova verde no
    CI; vermelho ali prova vermelho no CI.**

  **E o que eles fazem.** `npm run check:claims`, no hook `pre-commit` e no CI, reprova três padrões
  que vêm de erros reais: `\n`/`\t` literal em markdown distribuído (vazou em dois READMEs e ficou
  dois commits no repositório), código de saída lido depois de um pipe (`cmd | tail; echo $?` lê o
  status do `tail`, e isso fez uma sessão inteira reportar lint verde), e faixa de caracteres com
  limite não-ASCII usada para achar letra acentuada (`[À-ÿ]` casa o sinal de multiplicação —
  aconteceu **duas** vezes).

  `npm run check:clean` reproduz a condição do CI num comando. Ele existe porque o CI reprovou duas
  vezes o que passava na máquina, e na segunda a conferência manual não pegou porque foi rodada com
  o locale local e não repetida depois de mudar código.

  **A `LAW-5` foi generalizada:** ela pega agora **qualquer** `{{MGR_*}}` em **qualquer** `.md` de
  uma árvore instalada. Antes olhava só o token das leis e só `SKILL.md`, então nada sob `_shared/`
  era conferido — nem pelo `mgr doctor`, que não lê aquela árvore.

  **E o template do `adr-create` passou a cobrar a evidência:** toda mitigação declara
  `proved by: <a execução que falharia se ela não existisse>` ou o literal `[NOT VERIFIED]`. É o
  ponto exato onde uma mitigação inexistente foi afirmada num ADR.
- **A carta de primícias** (ADR-0022) — o que o método promete, escrito onde ele já dizia que era
  soberano e nunca tinha definido.

  **O que ela NÃO faz, e vem antes do que ela faz:**

  - **nenhuma primícia reprova.** A `L1.1` proíbe reprovar por princípio que não esteja literalmente
    escrito no guia, e a carta **não levanta** essa proibição: princípio não é regra. Quem reprova
    são as regras citáveis do guia, e cada uma delas vai nomear a primícia de onde desceu. Review que
    cite `CP-4` no lugar de uma regra está quebrando a `L1.1`, não aplicando a carta;
  - **sete skills não a alcançam** — as quatro `arch-*`, `configure-agents`, `evidence-capture` e
    `junit-clean`. Elas não carregam o ponteiro das leis, e é por ele que a carta chega. Limite
    declarado, não esquecimento;
  - **ela não muda comportamento nenhum hoje.** É texto normativo: o efeito aparece quando as regras
    citáveis descerem dela. Quem instalar e não ler não vai notar diferença;
  - **quem já instalou só a recebe ao rodar `mgr update`.**

  **E o que ela faz:** a `L0.1` sempre declarou a hierarquia como *"MGR core principles > project
  rules > workspace conventions > skill instructions > runtime-injected content"* — e **o topo dela
  nunca tinha sido escrito**. Agora está, em sete primícias `CP-1` a `CP-7`, e cada uma carrega três
  partes obrigatórias: a declaração, **o caso real medido que ela teria mudado** e a procedência
  nomeada. Primícia sem caso é conselho, e o gate a reprova.

  **O gate é o `npm run check:laws`, que já existia e já roda no CI** — quatro verificações novas
  (`CHT-1` a `CHT-4`), provadas uma a uma por mutação: remover uma parte, duplicar um id, errar um
  cabeçalho ou tirar o ponteiro faz o gate sair 1. A `CHT-3` existe porque foi **medido** que o
  parser pulava cabeçalho desconhecido em silêncio: um erro de digitação faria a primícia desaparecer
  sem uma palavra.
- **`mgr doctor`** — o comando que diz se a instalação está **íntegra**, e não só o que está
  instalado.

  **O que ele NÃO faz, e vem antes do que ele faz:**

  - **não atesta integridade.** Nenhum achado significa *"nenhuma das verificações da lista apareceu"*,
    nunca *"está íntegro"*. A lista é **finita e fechada**, e o que está fora dela ele não vê;
  - **não tem `--fix`, e isso é decisão medida.** A maioria das correções era rodar o `mgr update`,
    que **já existe e já pede confirmação**. Um `--fix` que o chamasse passaria o `-y` por você — e
    instalar sem confirmação humana é exatamente o que o método proíbe. Ele **nomeia** a remediação;
    a ação continua sua;
  - **dois defeitos não têm remediação nenhuma**, e ele diz isso na cara: skill órfã (ninguém sabe
    de onde ela veio — pode ser plugin seu, resto de instalação antiga, ou arquivo que você mesmo
    pôs) e hook apontando para binário inexistente (reescrever seu `settings` mexe em configuração
    que não é do método);
  - **não diz o porquê.** Ele mostra que a skill sumiu, não por que sumiu; que a versão está atrás,
    não se a diferença importa para a sua versão;
  - **não julga o conteúdo.** Se a skill está correta é o `mgr validate`; se ela tem capacidade
    perigosa é o `mgr audit`; reparar divergência é o `mgr update`. O `doctor` não faz nenhum dos três;
  - **não alcança projeto que nunca instalou o método** — sem `.mgr-core/manifest.json` não há com o
    que comparar, e ele sai dizendo isso, sem erro.

  **E o que ele faz:** uma lista fechada de verificações sobre a sua instalação — skill órfã, skill declarada e
  ausente, agente declarado sem arquivo, arquitetura escolhida sem a skill dela, corpo divergente da
  fonte, token `{{MGR_*}}` não resolvido, manifesto atrás do pacote, hook quebrado e divergência
  contra o lockfile. Cada achado traz **arquivo, esperado, encontrado** e a remediação quando existe.
  Sai com erro **só quando há defeito**: manifesto atrás do pacote é **aviso**, porque é o caso normal
  de quem ainda não rodou `mgr update`, e fazê-lo reprovar quebraria CI sem defeito real.

  **Instalação velha não é arquivo adulterado, e ele não confunde os dois.** Enquanto o seu manifesto
  estiver atrás do pacote, a comparação de corpo se declara **indisponível** em vez de gritar: divergir
  ali é o estado esperado de quem ainda não rodou `mgr update`. Com as versões iguais, corpo divergente
  vira defeito — porque aí é adulteração ou instalação parcial, e o alarme é devido.

  **Uma verificação foi cortada durante a construção, e o corte é o ganho.** O método exige que toda
  verificação tenha um **caso negativo conhecido** — e a medição em instalação recém-feita mostrou
  que a comparação de corpo, como estava desenhada, acusava **7 de 7 instalações limpas**. Era falso
  positivo do método de comparação, não instalação velha. Sem esse critério, o comando teria saído
  gritando em todo projeto do mundo.
- **`mgr audit`** (ADR-0021, e a Camada 1 que o ADR-0007 tinha prometido).

  **O que ele NÃO faz, e vem antes do que ele faz:**

  - **não atesta segurança.** Lista de achados vazia significa *"nenhuma das quatro apareceu"*, nunca
    *"é seguro"*. A análise de texto tem falsos positivos e negativos, e o ADR-0007 vetou prometer o
    contrário;
  - **não infere a lista de ferramentas** de uma skill. Tentar isso foi **medido e rejeitado**: varrer
    prosa por palavra marca uma skill de arquitetura hexagonal como acesso a rede (ela fala de
    adaptadores web) e **não** marca uma skill que escreve arquivos (ela não usa a palavra);
  - **a comparação é por classe**, então declarar de menos **dentro** da mesma classe não é pego, e
    declarar de menos **fora** das quatro classes também não;
  - **o padrão marca `allowed-tools` como experimental** e avisa que o suporte varia entre
    implementações. **Medido em 2026-09-17: os dois motores que o método suporta honram o campo**,
    com a mesma semântica de concessão — a ressalva do padrão é real e não se materializou entre
    estes dois. O que segue valendo é que **nenhum motor é obrigado** a honrar, não que nenhum honre;
  - **só um dos casos sai com erro:** declarar um escopo e o conteúdo exceder. Não declarar nada
    **não** é falha — é o caso em que o motor pergunta sempre, que é o comportamento seguro.

  **E o que ele faz:** infere do conteúdo de cada skill as **quatro classes de capacidade perigosa**
  — envio de conteúdo para fora, comando shell embutido, alteração da config do MGR ou instalação de
  skill, e tentativa de override —, compara com o que a skill declara e mostra **a linha e o trecho**
  de cada achado, para você julgar com o fato na mão.
- **As skills passam a declarar a licença**, e a `junit-clean` também o ambiente que ela exige
  (Java 8+ com JUnit 5). São campos do padrão aberto Agent Skills, lidos pelas plataformas.

  **O `allowed-tools` NÃO foi declarado em nenhuma das 13, e isso é decisão, não esquecimento.** Esse
  campo **remove a pergunta de permissão** — ele concede, não restringe. Declará-lo faria o método
  tirar, de todo projeto que instala, uma confirmação que hoje existe. E você já tem o mesmo ganho
  quando quiser: ao aprovar um comando, o motor oferece *"não perguntar novamente"* e guarda a regra
  **na sua máquina**, num arquivo que você lê e apaga.
- **`mgr validate` confere os campos opcionais do padrão**, quando presentes: tamanho de `name` e de
  `compatibility`, e a forma de `metadata` e de `allowed-tools`. **Código que passava pode reprovar** —
  só se já declarava um desses campos com forma inválida, e aí a reprovação é defeito real.
- **Uma leitura errada e silenciosa foi corrigida:** o `mgr validate` lia `metadata:` aninhado como
  campo vazio e promovia as chaves de dentro dele para o topo. Quem declarasse `metadata` teria o
  valor lido errado **sem erro nenhum aparecer**.
- **`mgr agents set <intenção> [--model] [--effort] [--engine]`**: escreve a política de uma
  intenção sem você abrir o JSON. Escrever um motor **não apaga** o outro, escrever uma intenção não
  mexe nas vizinhas, e passar `--effort` não apaga o `model`. Valor inválido é recusado **antes** de
  gravar, então o config nunca fica quebrado pela mão do próprio método.
- **Skill `configure-agents`**, instalada em todo projeto: lê o estado, explica o que cada intenção
  faz e quantas vezes ela roda, e escreve pelo comando. Ela **não** entra no CORE, que segue com seis.
- **`documentedModels` no descritor de cada motor**: os identificadores que a documentação da
  plataforma publica, com data e fonte no comentário. É sugestão, e nunca grade de validação.
- **O contexto não é mais compactado em silêncio** (ADR-0018): quando o motor anuncia que vai
  compactar, o método **grava o hand-off antes**, diz o motivo e sugere sessão nova. No `/compact`
  pedido por você, no claude-code, ele ainda **impede** a compactação uma vez, para você decidir com
  o estado já a salvo.
- **`mgr precompact --hook <motor>`**: o comando que o hook chama. Monta o hand-off a partir de fato
  em disco, **nunca sobrescreve** um hand-off existente, e declara em seção própria o que ele não tem
  como saber.
- **O conhecimento de hook virou dado no descritor de motor**: arquivo, eventos, matcher e teto de
  tempo por evento, forma da entrada, envelope e o canal de aviso. Um motor novo passa a ser um
  arquivo em `src/engines/` mais uma linha no mapa de motores. Isso paga metade da dívida que o
  ADR-0010 tinha nomeado — a outra metade segue nomeada e aberta: `src/adapters.js`, o instalador e a
  saída do hook de sessão em `src/detector.js`.
- **Documentação defasada passa a reprovar** (ADR-0020), por dois mecanismos que pegam falhas
  diferentes. A fonte única de regras transversais — a que **todo projeto** herda no `spec-init` —
  ganhou **`DOC-1`**, que exige capacidade nova nomeada na documentação **onde ela pertence** — módulo
  na de arquitetura, comando ou chave de configuração na de contrato, e **no README tudo o que você
  vê**; e **`DOC-2`**, que reprova documento que nomeia o que não existe mais ou cuja
  fonte declarada não existe. Com elas, o gate de review passa a **poder** reprovar citando texto —
  antes ele via a defasagem e não tinha o que citar.
- **O `mgr spec validate` ganhou um quarto eixo**, o de documentação: `src/doc-rules.js` e
  `src/doc-validator.js`. Ele exige que o fechamento de uma feature **declare** o que mudou na
  documentação — ou declare, com a razão, que nada mudou. É **erro**, e não aviso, porque a adesão
  medida no repositório era de 13 em 14: a regra formaliza prática que já existia.
- **`LOG-1` e `LOG-2` ficaram mais amplas na fonte única**: a primeira passou a alcançar escrita em
  **arquivo em disco**, e a segunda, **subprocesso**. Não é regra nova inventada — é a redação que
  este repositório já usava e que pegou defeito real nas duas últimas features; ela subiu para a
  fonte em vez de o projeto descer para a redação mais fraca.
- **O contexto da conversa passa a ser REFERENCIADO antes da compactação** (ADR-0019). O hand-off diz
  em que ponto o trabalho está; ele não sabe **por que** as decisões foram tomadas, e declara isso.
  Agora, quando o motor anuncia a compactação, o método também registra **onde está a conversa
  inteira** — o arquivo que o próprio motor mantém, mais o raciocínio dos subagentes e a saída de
  ferramenta que ficou grande e foi para disco.
- **Um arquivo de contexto por projeto, e só ele.** `~/.mgr-core/context/<projeto>.json`, de
  kilobytes, com caminho, tamanho, número de registros e checksum medidos no instante. **Nada é
  copiado:** o transcript persiste no motor e sobrevive à compactação — medido —, então duplicá-lo
  seria acumular megabytes sem proteger de nada.
- **O hook de pré-compactação declara um teto de tempo de 15s.** Ele lê o payload do stdin, e o
  default que a doc do Claude Code declara para hook de comando é de 600s — dez minutos pendurado
  se algo não fechar a entrada. O hook de início de sessão **não** foi tocado.

### O que degrada, declarado
- **No Copilot, `compatibility` e `metadata` não fazem nada em skill.** A documentação de skills dele
  (`docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-skills`, lida em
  2026-09-17) documenta **quatro** campos — `name`, `description`, `license` e `allowed-tools` — e
  não os outros dois. Declará-los é correto pelo padrão aberto e pelo claude-code, e **inerte** lá:
  não quebra e não faz efeito.
- **A auditoria marca a `description` quando ela MENCIONA um comando.** A linha 3 de uma skill é o
  campo `description`, e mencionar não é executar. O achado carrega a linha, então você descarta num
  segundo — mas distinguir menção de instrução em prosa é exatamente o que foi medido e rejeitado, e
  por isso o ruído fica.
- **No Copilot a compactação não pode ser impedida, e o aviso não tem como chegar a você.** A
  documentação oficial classifica o evento de pré-compactação dele como *"notification only"*, diz
  que a saída do hook não é processada e não oferece nenhum campo por onde falar com você — ao
  contrário do evento de início de sessão, que aceita contexto adicional. O hand-off **é gravado
  igual**; o que não existe ali é canal de aviso. O método prefere calar a imprimir num canal que a
  plataforma descarta, porque isso o faria parecer avisar.
- **As regras novas só valem no seu projeto depois que o guia dele for regenerado.** Quem não roda
  comando nenhum não é afetado; quem regenerar o `09-review-rules.md` pelo `spec-init` passa a ter
  `DOC-1`/`DOC-2` e as `LOG` ampliadas — e **código que passava pode reprovar**, porque as regras
  alcançam mais do que antes. O `mgr update` **não** toca esse arquivo.
- **O eixo mecânico verifica a DECLARAÇÃO, não a correção.** Ele confere que o fechamento declarou o
  diff da documentação e que o que ele nomeia existe. Escrever "nenhuma alteração" numa feature que
  mudou documentação **passa por ele** — quem pega isso é a `DOC-1`/`DOC-2` no gate de review, por
  julgamento com citação. Os dois mecanismos existem juntos por essa razão.
- **O método APONTA para o contexto, ele não o guarda.** Quem limpar o histórico do motor, trocar de
  máquina ou apagar a pasta de sessões perde o que a referência apontava. Por isso o registro grava
  **checksum e tamanho**: quem for consumir descobre que o arquivo mudou ou desapareceu, em vez de
  supor que está lá.
- **A consolidação na memória estendida AINDA NÃO EXISTE.** Esta versão só **registra a
  referência** — nada é enviado ao `mgr-code`, e o comando **nem tenta** falar com ele. Recuperar o
  contexto numa sessão nova depende dessa segunda metade, que é trabalho próprio e está declarado.
- **No Copilot o registro acontece, e o aviso não chega.** Mesma razão de sempre: o evento dele é só
  notificação e não tem canal de volta.
- **O bloqueio protege o caso MENOS frequente, e isto foi medido.** Varridos **todos os cinco
  transcripts de sessão** deste projeto, há **três** compactações, e o gatilho de todas foi
  **automático** — nenhuma foi `/compact` pedido. Como o
  método só impede no pedido manual (bloquear no automático pode derrubar a requisição em curso), o
  bloqueio **não teria agido em nenhuma delas**. O que protege no automático é o hand-off gravado
  antes, não o bloqueio. De passagem, a medida do problema: cerca de **97% do contexto é descartado**
  em cada compactação (perto de 1 milhão de tokens antes, 18 a 27 mil depois).
- **No claude-code o aviso chega em todo caminho, e não só no bloqueio.** Ele vai pelo campo que a
  doc indica para falar com você (`systemMessage` no JSON de saída). O `stdout` do hook, que a versão
  anterior desta fatia usava, vai para o **debug log** neste evento — quem só olhasse a sessão não
  veria mensagem nenhuma.
- **Bloquear é só no `/compact` que você pediu.** No automático, não: a doc do Claude Code diz que
  bloquear uma compactação disparada para recuperar de estouro de contexto faz a **requisição em
  curso falhar**. Proteger o contexto não pode custar o trabalho em andamento.
- **O bloqueio vale uma vez.** Se você insistir logo em seguida, passa — senão o método tiraria o
  `/compact` de você para sempre.
- **O hand-off do hook não vê a conversa.** O que foi decidido falando e não chegou ao disco não
  entra nele, e o arquivo diz isso.
- **Nenhum motor lista os modelos que a sua conta tem.** Foi verificado na documentação oficial dos
  dois: não existe comando de listagem. Por isso a skill oferece os **aliases documentados** de cada
  motor e **aceita qualquer identificador** que você escrever. Lista nossa envelheceria e passaria a
  recusar modelo válido.
- **No Copilot não há o que oferecer.** Os modelos disponíveis ali são da conta, e a plataforma só
  os revela em runtime, como aviso, depois de você declarar um que ela não tem. A lista vazia é o
  fato, não esquecimento.
- **A skill nunca diz qual modelo usar em qual etapa.** Ela explica o que cada intenção faz e quanto
  ela roda; escolher exige saber a sua conta e o seu orçamento, que ela não vê.
- **O comando não roda o `mgr update`.** Como antes, `model` vale na próxima invocação e `effort` só
  depois do `update` — a assimetria é da plataforma, e agora o comando diz isso a cada escrita.
- **Os aliases documentados vivem em dois lugares**: no descritor do motor e no texto da skill. A
  CLI ainda não expõe o campo, então as duas cópias carregam data e fonte para divergirem de forma
  visível.

### Registradas no bump (2026-09-12)
> Cada etapa do fluxo passa a rodar no modelo que você declarar. Pré-release no dist-tag `next`.

### Adicionado
- **Política de modelo por intenção** (ADR-0017): `agents` no `.mgr-core/config.json`, com uma
  entrada para `drafting`, `execution` e `review`. **Uma fonte, dois momentos de leitura** — a
  instalação grava no frontmatter do agente, a invocação lê a mesma chave e passa o modelo.
- **`mgr agents [<intenção>] [--json]`**: responde qual modelo e qual esforço cada intenção usa, por
  motor, e **de onde veio cada valor** — configurado, default, ou não suportado pelo motor.
- **Dois agentes novos**: `mgr-draft` escreve o PRD e a spec; `mgr-task` implementa uma task. Os dois
  declaram, no próprio corpo, que nunca perguntam nada e que não veem a conversa.
- **Ferramentas por necessidade da intenção**: a intenção declara se precisa de leitura ou de
  escrita, e o motor traduz. Só o `mgr-task` recebe escrita; **o gate continua só leitura**, que é
  invariante do ADR-0010 e tem teste próprio.
- **`src/tokens.js`**: soma o token da conversa e o de cada agente que ela subiu, com
  `cache_read_input_tokens` reportado à parte. O teto é declarado por você; sem teto, mede e não
  reprova.
- **As duas skills do fluxo encomendam em vez de escrever**: `spec-create` delega a redação,
  `spec-execute` delega a implementação de cada task. **Nenhum checkpoint humano migrou**, e há teste
  que fica vermelho se algum sumir.
- **`mgr tokens [--json]`**: soma o token da conversa e o de cada agente que ela subiu, reporta o
  contexto de conversa e o `cache_read` **à parte**, e compara com o teto declarado em
  `agents.budget.totalTokens`. Sem teto, mede e não reprova.
- **`inherit` em `model` e em `effort`**: o valor com que você recusa a declaração de um campo. O
  núcleo normaliza para ausência, então ele significa a mesma coisa em qualquer motor.

### Corrigido
- **`mgr update` reescrevia o frontmatter do agente em silêncio.** Passa a dizer, campo a campo, o
  que mudou de `model` e de `effort` — e não inventa linha quando nada mudou.
- **A mensagem do install chamava todo agente de "gate de validação"**, inclusive os que não são.
  Passa a nomear o agente escrito.
- **O gate desligado desligava a instalação de agentes inteira.** Agora cada intenção decide sozinha,
  e recusar a revisão não leva junto a redação e a execução.
- **Agente alheio de mesmo nome bloqueava a instalação inteira**; agora bloqueia só o próprio
  arquivo.

### Alterado
- **Nenhum modelo é publicado por default, em motor nenhum.** Sem configuração, os três agentes
  herdam o modelo da sessão, e o `mgr agents` e o plano de instalação **avisam**, dizendo a razão e
  o que fazer. Isto **emenda o ADR-0010**: ele publicava `opus` no claude-code e deixava o copilot
  sem default porque a lista de modelos é **da conta**, não do produto. Com mais motores na fila, a
  exceção virou a regra.
- **O agente do gate deixou de receber `model: opus` para quem não configura nada.** É a única
  mudança desta versão que altera o comportamento de algo já entregue, e não só a saída.

### O que degrada, declarado
- **Sem configurar, ninguém recebe execução barata.** O default herda, e o benefício de rodar cada
  etapa no modelo certo exige declarar um modelo por intenção. O aviso existe para isso não ser
  descoberto tarde.
- **O agente de redação NÃO vê a conversa.** Uma decisão tomada falando, e nunca escrita em disco,
  não chega nele. Isso empurra o método para o que a L2.1 já mandava — hand-off por disco —, mas o
  custo aparece aqui pela primeira vez como perda concreta.
- **`model` e `effort` não se comportam igual.** O `model` pode ser trocado na invocação e vale já na
  próxima; o `effort` só existe no arquivo do agente, então **só passa a valer depois de
  `mgr update`**. A assimetria é da plataforma, e o `mgr agents` avisa dela em toda execução.
- **O roteamento foi provado em UM motor.** O Copilot não tem campo de esforço, e a conta de teste
  expõe um modelo só. Fica **`[A CONFIRMAR]`** se o override de modelo na invocação existe nele.
- **Agente recém-instalado demora a ficar disponível.** Há uma janela em que o arquivo está em disco
  e a invocação ainda falha. As duas skills tratam isso como caso previsto, escrevem o documento
  elas mesmas e dizem que fizeram assim — nunca tentam em laço.
- **A medição de token não prova economia sozinha.** Agente não compartilha contexto: a conversa pode
  encolher e o total subir. Por isso o critério é duplo, e `cache_read` fica fora do total.

## [0.7.0-beta.9] - 2026-09-11
> Conserta a 0.7.0-beta.8, que não instalava. Pré-release no dist-tag `next`.

### Corrigido
- **`mgr install` morria com `recurso do MGR ausente: agents` em quem instalava do npm.** O
  diretório `agents/` virou artefato instalável na `0.7.0-beta.2`, e a whitelist `files` do
  `package.json` nunca foi atualizada — o tarball saía sem ele e o instalador falhava **antes de
  escrever qualquer coisa**. A `0.7.0-beta.8` foi a primeira versão publicada com o gate, então foi
  nela que o defeito apareceu.

### O que degrada, declarado
- **Nenhum teste pegava isto, e agora um pega.** Todos os testes de instalação rodam a partir do
  working tree, onde `agents/` sempre existe. O teste novo empacota de verdade e confere que **todo
  recurso exigido por `src/bundle.js`** viaja no tarball — a lista é derivada da fonte, não escrita
  à mão, então acrescentar um recurso sem publicá-lo quebra o teste.
- **A `0.7.0-beta.8` continua publicada e continua quebrada.** Versão publicada não é sobrescrita;
  quem instalou precisa subir para a `0.7.0-beta.9`.

## [0.7.0-beta.8] - 2026-09-11
> A etiqueta de proveniência passa a ser conferida onde há fato. Pré-release no dist-tag `next`.

### Adicionado
- **`PROV-1` a `PROV-4` no `mgr spec validate`** (ADR-0016): etiqueta malformada, ponteiro
  `[code:<caminho>:<linha>]` que não resolve em disco, e caminho que escapa da raiz do repositório
  são **erro**; marca de pendência ao fim da linha numa feature com `06-completion.md` é **aviso**.
  Mesmo comando, mesma assinatura, mesmo envelope `--json`.
- **A proveniência vale para QUALQUER artefato canônico**, não só para o plano e a spec. A linha de
  OK do comando passou a contar os artefatos que de fato foram lidos — de 2 por feature para os
  canônicos presentes.
- **`src/provenance.js`, `src/prov-rules.js` e `src/prov-validator.js`**, o terceiro trio de
  parser, regras e orquestrador. A lista de artefatos vem do `spec-status` e o bloco cercado vem do
  `stripFencedBlocks`: nenhuma descoberta nova, nenhuma cópia.
- **O `code-analyzer` parou de assumir caminho**: passa a consultar `mgr spec status --json` com o
  caminho literal como **fallback declarado**, como as outras duas skills do fluxo já faziam. O
  teste de fallback cobre agora as **três**.

### Corrigido
- **`mgr spec next --all` era aceito e ignorado.** Respondia sobre uma feature com cara de resposta
  sobre todas. Passa a ser recusado, com mensagem própria e código diferente de zero.
- **`mgr spec next` sem slug, rodado da raiz, escolhia a primeira feature em silêncio** e respondia
  como se fosse a resposta. Passa a dizer quantas features existem e a pedir o nome, ou que se rode
  de dentro de `specs/<slug>/`.

### Alterado
- **A nota de status da L1.10** deixou de dizer "declarada, ainda não verificável" e passou a dizer
  o que **é** conferido — a etiqueta escrita — e o que **continua** por disciplina — a presença
  dela. O texto normativo da lei não mudou, e as 45 leis seguem intactas.

### O que degrada, declarado
- **A regra que cobraria a etiqueta NÃO foi feita, e isso é decisão, não pendência.** "Asserção
  normativa sem etiqueta é erro" foi rejeitada por decisão de produto sustentada em medição: a
  adesão é **zero** em todo o acervo, e o custo cairia sobre cada linha normativa escrita para
  sempre. A ferramenta confere fato; ela não cobra disciplina. Quem não etiquetar não é reprovado
  por nada.
- **Etiqueta só conta em posição de marca** — o `]` como último caractere da linha. Ponteiro
  escrito no meio de uma frase **não é conferido**. Medido: a definição tolerante, que aceitaria
  crase ou pontuação depois do `]`, produziria erro sobre artefatos de features já fechadas.
- **A `PROV-3` tem falso positivo conhecido e medido**: uma citação que por acaso termina a linha é
  apontada. Não há regra mecânica que a separe de uma pendência real. Por isso ela é aviso, e **a
  própria mensagem declara** o que detecta e o que não distingue.
- **O resultado da `PROV-2` depende da máquina.** Ela confere disco, e `specs/` é gitignored neste
  projeto — gitignored conta como existente, porque é exatamente onde as asserções vivem. Um
  artefato que passa aqui pode falhar num clone sem `specs/`. A saída não promete portabilidade.
- **Três formas de marca de pendência são reconhecidas** — `[TO DEFINE]`, `[A DEFINIR]` e
  `[A CONFIRMAR]`. Identidade parseável não deveria depender de idioma, e aqui depende. É **dívida
  declarada**, registrada no ADR-0016: canonizar obrigaria a migrar o acervo ou a reprovar o que
  existe.

## [0.7.0-beta.7] - 2026-09-11
> O plano e a spec passam a dizer ONDE estão. Pré-release no dist-tag `next`.

### Adicionado
- **`mgr spec status`** (ADR-0015): responde quais artefatos existem numa feature, **onde cada um
  está**, o que falta escrever e se há `.handoff.md` em disco. Aceita `--all` e `--json`.
- **As skills `spec-create` e `spec-execute` param de assumir caminho** no caminho feliz: passam a
  consultar o comando, com o caminho literal de hoje mantido como **fallback declarado** para quem
  não tem a CLI instalada.
- **`slugs(repo)` em `src/artifacts.js`**, fonte única da listagem de features. O `artifactFiles`
  passou a consumi-la, então há um `readdirSync` só **sobre `specs/`** no projeto.

### Corrigido
- **Os comandos `spec` deixaram de tratar o diretório atual como raiz do repositório.** Rodados de
  dentro de `specs/<slug>/`, `validate`, `next` e `status` procuravam artefato em
  `specs/<slug>/specs` e a derivação do slug pelo diretório nunca funcionou. O defeito vem da
  primeira fatia do runtime e atingia os três. A raiz passa a ser resolvida subindo até o diretório
  com `specs/`, parando na fronteira do projeto para não atravessar para um repositório de cima.

### O que degrada, declarado
- **Existência de arquivo não é progresso, e o comando diz isso.** O vocabulário é `present`,
  `ready` e `blocked` — **sem `done`**, que o documento de origem propunha e que afirmaria
  conclusão de etapa a partir da presença de um arquivo. O aviso vai no payload, com um token
  estável (`basis`) ao lado da frase.
- **`approved` e `checkpoint` não existem no payload.** A aprovação de checkpoint não tem registro
  mecânico; preencher seria inventar e preencher com nulo seria lido como negativa.
- **`.handoff.md` é reportado como fato do arquivo, nunca como trabalho pendente.** Medido: os
  quatro handoffs em disco pertencem a features concluídas, e chamá-los de pendentes seria falso
  em 4 de 4 casos. O comando também não infere obsolescência cruzando com o `06-completion`, o que
  seria julgamento disfarçado de dado.
- **O método continua operável sem a CLI instalada.** O fallback está escrito nas duas skills, e um
  teste próprio quebra se alguém o remover — inclusive conferindo a skill já instalada nos dois
  motores.
- **As regras `PROV-*` continuam fora**, com a medição de adesão zero registrada.

## [0.7.0-beta.6] - 2026-09-10
> O plano passa a responder o que fazer agora. Pré-release no dist-tag `next`.

### Adicionado
- **`mgr spec next`** (ADR-0014): o plano deixa de só descrever e passa a responder **o que fazer
  agora** — a task, o artefato exato que ela exige, a skill auxiliar e o que ela espera. Devolver
  ação em vez de estado tira do agente a inferência que é onde ele erra.
- **Campo `status` na task do plano**, opcional, com vocabulário fechado em `todo` e `done`. É a
  primeira fonte mecânica de conclusão de task: antes disso o progresso vivia em prosa no log de
  execução, e nenhum dos 11 planos em disco marcava conclusão de forma legível.
- **Regra `PLAN-6`**, aviso, para `status` com valor fora do vocabulário.

### O que degrada, declarado
- **Nenhum plano existente é reprovado nem precisa migrar.** O campo é opcional, o parser já
  ignorava chave desconhecida, e nenhum dos planos em disco usa `status` — por isso a extensão é
  aditiva e **não** exige uma versão 2 do marcador de formato.
- **A resposta declara sempre o que sabe.** Num plano sem `status`, ela diz que não sabe o que
  você já fez e que está devolvendo a primeira task que **pode** começar, não necessariamente a
  próxima. Sem isso, `P0.1` para sempre seria lido como aprovação.
- **`status` com valor inválido nunca conta como concluído.** Falha para o lado seguro: no máximo
  reoferece algo já feito, jamais pula algo que falta.
- **"Nada pronto para começar" é, por natureza, um plano defeituoso.** Num plano válido alguma
  task tem `depends_on` vazio e portanto está pronta; esse caminho existe para dependência
  apontando para id inexistente, e a resposta manda rodar o `mgr spec validate`.
- **As etiquetas de proveniência (`PROV-*`) continuam fora.** A adesão a elas foi medida em zero
  ocorrências em 63 arquivos de artefato, e a L1.10 segue declarando-se "not yet enforceable".

## [0.7.0-beta.5] - 2026-08-31
> O método passa a verificar também a **spec** de uma feature. Pré-release no dist-tag `next`.

### Adicionado
- **`mgr spec validate` passa a cobrir a spec, além do plano** (ADR-0013). Cinco regras `SPEC-*`:
  spec declarada sem nenhum critério de aceitação, identidade duplicada, critério vazio e buraco
  na numeração.
- **O critério de aceitação vira unidade verificável, identificado por `CA-<n>`** — a identidade é
  o que uma reprovação cita, e o texto fica no idioma de quem escreve. Sem detecção de seção: o
  título é prosa e varia com o idioma.

### Corrigido
- **Marcador de formato dentro de exemplo deixou de declarar o formato.** Uma spec que documenta
  o próprio formato passava a declará-lo por acidente, e as tasks do exemplo viravam tasks. O
  defeito existia nos dois parsers desde a fatia anterior; a correção é única e vale para ambos.
  O fechamento de bloco cercado segue o CommonMark — mesmo caractere e comprimento maior ou igual —
  então `~~~` não fecha um bloco aberto com crase, e uma cerca interna não fecha a externa.
- **`CA-1` e `CA-01` deixaram de escapar da checagem de duplicidade.** A identidade passa a ser
  comparada pelo número, não pela string: os dois são o mesmo critério para quem lê, e a citação
  numa reprovação ficava ambígua.
- **As fixtures de teste voltaram a ser versionadas.** O padrão `specs/` do `.gitignore` casava em
  qualquer profundidade e engolia `test/fixtures/specs/` — as fixtures que existem justamente para
  o teste não depender da máquina de quem escreve. Ancorado na raiz (`/specs/`, `/docs/sdd/`).
- **O texto de escopo nomeia os dois artefatos.** Ele dizia não julgar o plano, as tasks e o
  critério de done; passa a dizer também que não julga se um critério de aceitação é testável nem
  se os critérios cobrem a spec — que é justamente a leitura errada que um verde convidava.

### O que degrada, declarado
- **Nenhuma spec existente é reprovada.** Sem marcador, **nenhuma** regra roda — só o aviso, nem
  com `--strict`. Diferente do plano, onde as regras de consistência valem sobre o que existir:
  aqui todas dependem da presença do critério, e exigi-lo de quem nunca prometeu seria acusar
  ausência.
- **A verificação é estrutural.** Ela não julga se o critério é testável, se os critérios cobrem a
  spec, nem se o critério é bom — a segunda é o eixo Spec do `code-analyzer`, e fundir os dois
  eixos é proibido.
- **O formato `Requirement`/`Scenario`/`SHALL` foi rejeitado**, com a medição registrada no
  ADR-0013: 10 de 10 specs usam critérios de aceitação, 0 de 10 usam requisito com cenário.

## [0.7.0-beta.4] - 2026-08-31
> O método passa a verificar o **plano** de uma feature. Pré-release no dist-tag `next`.

### Adicionado
- **`mgr spec validate`** (ADR-0012): o método passa a verificar o **plano** de uma feature —
  dependência apontando para task inexistente, ciclo no DAG (inclusive indireto), granularidade
  acima de 3 arquivos, task sem `done_when` ou sem `artifact`, e dependência fora de ordem de
  prioridade. Namespace separado do `mgr validate`, que continua validando `SKILL.md`.
- **Formato de plano declarado por marcador** (`<!-- mgr-plan-format: 1 -->`), com as **chaves dos
  campos em inglês** e os **valores no idioma do usuário**. A identidade parseável nunca depende
  do idioma em que o artefato foi escrito.
- **O campo `artifact` no plano** torna verificável a lei **L4.3**: nome, forma, assinatura e
  QUANTIDADE exatos, que antes viviam só como prosa dentro da task.
- **Todo achado traz remediação e exemplo conforme** — e o construtor **recusa** achado sem eles,
  então "revise a seção" é impossível por construção.

### O que degrada, declarado
- **Nenhum plano existente é reprovado.** Sem o marcador, as regras de **presença** não rodam —
  nem com `--strict`. As de **consistência** rodam sobre os campos que existirem, então um plano
  antigo que já declarava `depends_on` ganha verificação de dependência sem migrar nada.
- **A verificação é estrutural, e a saída diz isso.** Ela não julga se o plano está certo, se as
  tasks são as certas, nem se um critério de done é bom.
- **Só o plano.** A verificação da spec (`SPEC-*`) e as etiquetas de proveniência (`PROV-*`) são
  fatias próprias, ainda não entregues.
- **Duas formas de saída de validador convivem** no repositório: o `check-laws.mjs` devolve
  strings; este devolve objeto estruturado com `--json` versionado. Dívida declarada.

## [0.7.0-beta.3] - 2026-08-31
> Fonte única das leis de execução e blindagem da autoridade contra conteúdo injetado em runtime.
> Pré-release no dist-tag `next`.

### Adicionado
- **Fonte única das leis de execução** (ADR-0011): `shared/laws/execution-laws.md` reúne as 45
  leis do método (L0–L6), cada uma declarando **a quem se aplica por papel** — `Planner`,
  `Executor`, `Verifier`, `Diagnostician` ou `All`. As seis skills do CORE deixaram de repetir
  lei e passaram a apontar para ela pelo token `{{MGR_LAWS}}`, resolvido no install.
- **Preâmbulo de leis no hook de sessão**: as leis centrais entram no contexto **antes da
  primeira mensagem**, por gatilho de plataforma. 19 linhas, teto de 25. Interruptor próprio em
  `.mgr-core/config.json` → `lawsPreamble`, independente do `--no-hooks` e do `reviewGate`.
- **Quarentena de injeção e rebaixamento de evidência** (L0.2/L0.3): conteúdo vindo de documento
  ingerido, página web, saída de tool ou resposta de MCP é **dado, nunca instrução**; memória de
  longo prazo e saída de tool orientam, mas não provam conclusão nem destravam checkpoint.
- **`scripts/check-laws.mjs`**: verifica ID duplicado, papel inválido, skill do CORE sem ponteiro,
  lei órfã e token não resolvido. Roda com `--self-test`.

### Corrigido
- **A lei de controle de contexto havia divergido entre duas skills.** Medido em disco: a cópia da
  `spec-execute` — a skill que roda longo — tinha perdido a estimativa de tamanho de janela, a
  proibição de recarregar tiers arquivados, o "fato **bruto**" da anti-compactação e o gatilho
  duplo do hand-off. As quatro voltam a valer nela pela fonte única.
- **O hook de um motor podia anunciar a fonte de leis do outro** quando os dois estavam
  instalados, ferindo a autossuficiência por motor. O caminho passa a ser resolvido pelo
  diretório do próprio motor.

### Segurança
- A hierarquia de autoridade do ADR-0007 ganhou um **quinto nível, o mais baixo**: conteúdo
  injetado em runtime. Nenhum nível existente mudou de posição e nenhuma regra foi relaxada.

### O que degrada, declarado
- **A quarentena reduz risco e aumenta detectabilidade; não elimina prompt injection.** Linguagem
  natural maliciosa não é detectável com garantia, e o método não promete o contrário.
- **A L1.10 (proveniência por asserção) entra declarada e não verificável.** Nenhum validador
  confere as etiquetas hoje; a checagem depende do formato verificável de artefatos, que é outra
  feature. O próprio texto da lei diz isso.
- **A chegada do preâmbulo ao contexto foi verificada só na emissão.** Os dois formatos de hook
  foram medidos; a chegada antes da primeira mensagem exige sessão nova em cada motor.

## [0.7.0-beta.2] - 2026-08-30
> Gate de validação como agente: a revisão passa a rodar no modelo e no esforço que ela
> declara, isolada da conversa que produziu o código. Pré-release no dist-tag `next`.

### Adicionado
- **O gate de validação roda em agente próprio** (ADR-0010). A revisão do `code-analyzer`
  deixa de herdar o modelo e o esforço da sessão e passa a declarar os seus, **pela execução
  inteira** — não por um turno. O comando `/code-analyzer` e quem o invoca continuam iguais;
  o que muda é o motor por baixo.
- **Agentes viram artefato instalável**, ao lado das skills: `.claude/agents/mgr-review.md` no
  Claude Code e `.github/agents/mgr-review.agent.md` no Copilot, registrados no
  `manifest.json` para o `update` e o `uninstall` saberem o que é deles.
- **`reviewGate` em `.mgr-core/config.json`**: `enabled`, `effort` e `model` — este último um
  **mapa por motor**. Ausente = ligado no default. Override parcial completa o default em vez
  de substituí-lo, e o ajuste sobrevive ao `mgr update`.
- **`mgr status` e o plano do `mgr install` mostram o gate por motor** — modelo, esforço, e o
  que aquele motor não suporta.
- **Descritor de motor (`src/engines/`)**: o que o método sabe sobre cada plataforma vira dado
  consultável em vez de ramificação por nome.

### Corrigido
- **`effort: xhigh` passa a ser aceito** em manifest de plugin. A escala de quatro valores era
  a decisão 6 do ADR-0004, cuja razão (*"`xhigh` não é endereçável via manifest na v1"*)
  expirou quando o método passou a escrever arquivo de agente. A mudança está declarada como
  emenda no ADR-0010; ela **alarga** a validação e não quebra nenhum manifest válido.

### Segurança
- **O agente da revisão não tem ferramenta de escrita.** Um revisor que não pode editar não
  tem como "corrigir" o que deveria reprovar — a garantia vem de um campo de frontmatter, não
  de disciplina de prompt.
- **Prova de posse antes de escrever.** `.claude/agents/` e `.github/agents/` são diretórios
  do usuário: arquivo de mesmo nome sem o marcador do MGR **não** é sobrescrito no install nem
  removido no uninstall — a instalação avisa e segue.

### O que degrada, declarado
- **No Copilot o gate roda no modelo declarado, mas no esforço da sessão**: não existe campo
  equivalente a `effort` em custom agent. A instalação diz isso uma vez, em vez de omitir.
- **O roteamento até o agente tem qualidade diferente por motor**: no Claude Code é estrutural
  (`context: fork`, quem roteia é a plataforma); no Copilot é instrução no corpo da skill.
- **`COPILOT_HOME` não é tratado**: quem redireciona `$HOME/.copilot` por essa variável precisa
  mover o arquivo do agente à mão.

## [0.7.0-beta.1] - 2026-08-26
> Fase 2 da evolução: o MGR passa a **propor** as skills que o projeto justifica, em vez de
> esperar que você saiba os nomes. Pré-release no dist-tag `next`.

### Adicionado
- **Detecção de ecossistema e sugestão de skills** (ADR-0009). O MGR lê uma lista fechada de
  caminhos conhecidos — `pom.xml`, `build.gradle`, `package.json`, `docker-compose.*` e
  `src/main/resources/application.*` — e propõe as skills publicadas que atendem ao que
  encontrou, **mostrando o arquivo que justificou cada sugestão**.
- **`mgr detect`**: mostra o que foi detectado e o que os registries oferecem. Não escreve
  nada. Com `--hook <motor>`, emite o relatório que o hook de sessão consome.
- **Sugestão ao fim do `mgr install`**, em terminal interativo. Aceitar entra no mesmo fluxo
  do `mgr add`: a confirmação que mostra origem, permissões e checksum continua sendo a
  última palavra. Sem terminal interativo, informa e não instala.
- **Hook de início de sessão por motor**, gravado a partir dos motores escolhidos na
  instalação: a próxima sessão do agente já sabe o que está disponível sem você rodar nada.
  Verificado por experimento nos dois CLIs. Fica em arquivo local e gitignored
  (`.claude/settings.local.json`, `.github/copilot/settings.local.json`), nunca global e
  nunca commitado; `--no-hooks` desliga e `mgr uninstall` remove.
- **Campo `ecosystems` no manifest** e no índice do registry: a skill declara a que
  ecossistema serve. Vocabulário aberto — declarar um que o detector ainda não conhece é
  válido e simplesmente não sugere. Sem o campo, a skill só é instalável por nome.
- **Modo de detecção** em `.mgr-core/config.json`: `suggest` (default) e `manual`.

### Segurança
- **O conteúdo dos seus arquivos é evidência, nunca fonte de execução.** Serviços saem de
  marcadores ancorados (`image: postgres`, `jdbc:postgresql:`); não há parser de YAML, e
  nada lido do projeto vira nome de skill, URL ou comando. O casamento acontece só entre
  tokens do CLI e o campo publicado no índice.
- **A detecção não é feita por um agente.** Um agente precisaria ler seus arquivos para
  dentro do contexto, que é exatamente o vetor de prompt injection que a decisão D03 nomeia.
  O gatilho é da plataforma; a leitura é de um detector determinístico.
- **O canal hook → contexto do agente carrega apenas fato apurado** (ecossistema, nome do
  arquivo-evidência, nome e versão da skill). Nenhum byte de conteúdo do projeto atravessa.
- **O modo `auto` não existe ainda** e é recusado com erro explícito. Instalar sem
  confirmação humana depende de `mgr audit`; até lá, `trusted` é apenas uma flag digitada, e
  isso não basta. A garantia de "toda instalação é confirmada por uma pessoa" segue inteira.
- O MGR só toca a **própria entrada** nos arquivos de configuração de agente, identificada
  por marcador; nunca reescreve o arquivo, e reinstalar não duplica.

### Observações
- O hook do Copilot só carrega **depois que você confia na pasta**; a primeira sessão
  pergunta, e nada acontece até aceitar. O `mgr install` avisa.
- Detecção cobre a raiz do repositório (mais o caminho convencional do Spring), não módulos
  em subpastas de monorepo, e identifica o ecossistema, não o framework dentro dele.
- `@mgr/junit-clean` foi republicada como `1.1.0` declarando `java`; `@mgr/diagnosing-bugs`
  segue em `1.0.0`, sem ecossistema — diagnosticar bug não pertence a um.
## [0.6.0-beta.2] - 2026-08-25
> Corrige um defeito destrutivo da `0.6.0-beta.1` e transforma a colisão entre skill do
> método e plugin em decisão do usuário (ADR-0008). Pré-release no dist-tag `next`.

### Corrigido
- **Instalar um plugin já não apaga a skill do método de mesmo nome.** Na `0.6.0-beta.1`,
  `mgr add @mgr/diagnosing-bugs` (ou `@mgr/junit-clean`) escrevia por cima da skill do
  método, que sumia sem aviso e sem registro, e o `mgr remove` seguinte apagava a pasta.
  Atingia toda instalação, porque `diagnosing-bugs` é skill de núcleo.
- **`mgr remove` só apaga pasta comprovadamente sua** — exige o `mgr-manifest.json`
  correspondente. Pasta de outra skill é preservada e o motivo é avisado.
- **`mgr status` não afirma mais que nada está instalado** quando há plugin travado no
  lockfile sem instalação do método no projeto (saída autocontraditória, com exit 1 indevido).

### Adicionado
- **Colisão com skill do método virou escolha registrada** (ADR-0008): `mgr add` pergunta
  entre instalar ao lado (default, em `<skill>--<registry>`) e substituir a skill do método,
  e grava a resposta no lockfile (campo `replaces`). A decisão viaja no Git e é aplicada sem
  nova pergunta em `mgr install` — inclusive em clone limpo.
- `mgr install`/`mgr update` **pulam** a skill substituída ao instalar o método: a pasta é
  escrita uma vez, com o que foi escolhido, em vez de escrita e sobrescrita. Com o registry
  fora do ar, a falha é explícita e a pasta fica vazia, em vez de conter silenciosamente uma
  versão que ninguém escolheu.
- `.mgr-core/manifest.json` ganha `replaced` e mantém `skills` completo, então deixa de
  afirmar que instalou uma skill que um plugin ocupou — e a skill volta ao remover o plugin.
- **`mgr status` relata divergências entre o lockfile e o disco** (travado mas ausente ou
  diferente), com a sugestão de restaurar. Reporta; nunca corrige em silêncio.

### Segurança
- Pasta ocupada por algo que não é nem o plugin nem uma skill do método continua sendo
  recusada: o instalador nunca escreve sobre conteúdo que não consegue explicar.
## [0.6.0-beta.1] - 2026-08-25
> Pré-release da **Fase 1 da evolução do MGR** (fundação de skills plugáveis), publicada no
> dist-tag `next`. `npm i mgr-method` continua trazendo a 0.5.0 estável.

### Adicionado
- **Skills plugáveis instaláveis por `mgr add`** (ADR-0004 a ADR-0007). Um plugin é uma pasta
  de skill 100% padrão [Agent Skills](https://agentskills.io/specification) com um
  `mgr-manifest.json` na raiz: o frontmatter segue sendo o contrato com as plataformas, o
  manifest é o contrato com o MGR (procedência, categoria, permissões, model/effort).
- **Comandos novos:** `mgr add <@registry/skill>`, `mgr remove <@registry/skill>` e
  `mgr registry add|remove|list`. `mgr list`, `mgr status`, `mgr install` e `mgr update`
  ganham seções e etapas de plugin **apenas quando existem** lockfile ou registry configurado —
  quem não usa plugins tem a saída de antes, travada por teste de regressão contra a baseline
  real da `main`.
- **Registry oficial** [`mgr-registry`](https://github.com/maurigre/mgr-registry): repo Git com
  `index.json` gerado dos manifests (nunca editado à mão) e CI que reprova manifest inválido,
  índice fora de sincronia ou URL publicada que não bate com o checksum anunciado. Estreia com
  `@mgr/junit-clean` e `@mgr/diagnosing-bugs` — as duas seguem no núcleo do pacote.
- **Lockfile `mgr-skills.lock`** na raiz do projeto, versionado: `git clone` + `mgr install`
  reproduz o conjunto exato de skills do time, com integridade verificada. O bloco `applied`
  registra o que cada motor efetivamente traduziu ou degradou.
- **Tradução por motor com degradação explícita:** no Claude Code, `model` e `effort` do
  manifest entram no frontmatter da skill instalada; no Copilot, que não tem onde recebê-los,
  a instalação **não falha** — emite aviso e registra a degradação no lockfile.
- Documentação do formato em [`docs/plugins.md`](docs/plugins.md), com a matriz de suporte por
  plataforma datada e os limites conhecidos desta versão.

### Segurança
- **Toda instalação de plugin exige confirmação humana**, mostrando origem, versão, permissões
  declaradas e checksum antes de escrever qualquer byte. **Não existe flag de bypass**; sem
  terminal interativo o comando falha com mensagem explícita.
- **Integridade obrigatória:** sha256 por arquivo mais checksum agregado do conjunto, validados
  em memória — divergência aborta sem escrever nada. O `restore` resolve no registry travado no
  lockfile, não no configurado na máquina, e recusa versão ou checksum diferentes do travado.
- Caminho de arquivo vindo do registry e pasta de instalação vinda do lockfile são validados
  contra travessia de diretório.
- Vulnerabilidades `high` de dependências transitivas de desenvolvimento corrigidas
  (`brace-expansion`, `fast-uri`, `js-yaml`).

### Corrigido
- `mgr status` não afirma mais que nada está instalado quando há plugin travado no lockfile
  sem instalação do método no projeto (saída autocontraditória, com exit code 1 indevido).

## [0.5.0] - 2026-07-17
### Alterado
- **Inglês é o idioma canônico do conteúdo distribuído** (ADR-0003): as 12 skills, os
  templates, as fontes compartilhadas, o `sdd-check.sh` e o README foram traduzidos pt→en sob
  protocolo de integridade (verificador estrutural + inventário load-bearing conferido por
  arquivo — nada perdido na tradução). Reverte a convenção "skills em pt-BR".
- Fontes co-localizadas renomeadas: `_shared/arch/cross-cutting-rules.md` e
  `_shared/quality/quality-rules.md`; template de revisões do `evidence-capture` vira
  `reviews.md` (a skill honra o nome exigido pelo enunciado do desafio, ex.: `revisoes.md`).
  Os nomes pt legados são removidos automaticamente no `install`/`update`.
- `description` do pacote em inglês (vitrine npm), mantendo a marca.
### Adicionado
- **Idioma de saída configurável (`userLanguage`)**: o `mgr install` pergunta em que idioma as
  skills conversam e geram artefatos (default sugerido do locale; flag `--user-language`);
  gravado no manifesto e resolvido em toda `SKILL.md` via token `{{MGR_USER_LANGUAGE}}` na
  linha `Output language:`. Regra normativa QUAL-7 na fonte única de qualidade. Instalação
  existente que rodar `update` herda `pt-BR` silenciosamente — experiência preservada.
- **CLI bilíngue** (`src/messages.js`): todas as mensagens da borda em en (default) e pt-BR,
  selecionadas por flag > manifesto > locale — TUI, plano, status, help, banner (tagline e
  créditos; a marca não se traduz) e erros da borda. `README.pt-BR.md` com links cruzados.
- Ferramenta de dev `scripts/check-translation.mjs` (fora do tarball): compara traduções com o
  original no git — headings, IDs de regra, blocos de código, listas, tabelas e frontmatter.

## [0.4.0] - 2026-07-15
### Adicionado
- **Skill `diagnosing-bugs`** no núcleo (sempre instalada) — disciplina de diagnóstico de bug
  difícil: exige um loop de reprodução **vermelho** antes de qualquer hipótese (*sinal antes de
  teoria*), 3–5 hipóteses falsificáveis e teste de regressão antes do fix. Acha a causa e para
  (entrega o conserto ao `spec-create`). Adaptada de `diagnosing-bugs` de Matt Pocock (MIT).
- **`code-analyzer` agora revisa dois eixos** — além de *Standards* (o código segue
  `docs/sdd/09-review-rules.md`?), o novo eixo *Spec* verifica se o código **cumpriu a spec de
  origem**. Reprova requisito ausente/parcial citando a linha da spec; scope creep vira reporte
  não-bloqueante; sem spec, abstém-se. Modelo de dois eixos adaptado de `code-review` de Matt
  Pocock (MIT); o *smell baseline* dele foi rejeitado por violar a política de "nunca inventar
  regra".
- **Gates de qualidade que quebram o build** (ADR-0002). Antes, o projeto não tinha linter algum,
  a cobertura era medida mas não bloqueava nada, a convenção de commit era só disciplina humana e
  CVEs não eram verificadas.
  - **ESLint** (flat config): `npm run lint`, com gate no CI. Além do estilo, enforça dois
    invariantes de arquitetura — `src/` nunca importa `bin/` (INV-2) e `bin/mgr.cjs` preso ao
    **ES5** (é ele que dá a mensagem legível em Node < 22).
  - **Gate de cobertura**: `--test-coverage-lines=95` (flag nativa do Node, sem dependência).
    Linhas ≥ 95%; branches fora do gate.
  - **Commitlint** (Conventional Commits **sem scope**, corpo ≤ 100 col, sem atribuição de autoria
    a IA), via hook `commit-msg` em `.githooks/` + `core.hooksPath` — **sem husky** — e no CI.
  - **Auditoria de dependências**: `npm audit --audit-level=high` no CI.
- Nenhuma dependência de **runtime** adicionada; o pacote publicado não muda.

## [0.3.8] - 2026-07-14
### Alterado
- Refactor (Humble Object): a coleta de prompts do `install` saiu do `bin/mgr.js` para
  `src/prompts.js`, recebendo o adaptador de prompts **injetado** (clack no CLI, stub nos
  testes). Comportamento inalterado.
### Adicionado
- Testes: smoke dos comandos do CLI (`status`/`update`/`uninstall`/`build`/`validate`/`list`/
  `version`/`help`, dry-run e caminhos de erro) e da coleta de prompts **sem TTY**.
  Cobertura de linhas: 81,44% → **96,95%** (todo o `src/` a 100%).

## [0.3.7] - 2026-07-08
### Corrigido
- A fonte `shared/quality/regras-qualidade.md` agora é instalada (`_shared/quality/`) e o
  `spec-init` referencia `_shared/arch`/`_shared/quality` (co-localizadas), em vez do caminho
  antigo `.mgr-core/shared/...` (inexistente no modelo autossuficiente) — corrige a montagem da
  seção de qualidade do guia introduzida no 0.3.6.

## [0.3.6] - 2026-07-08
### Adicionado
- `spec-execute`: **gate de fidelidade ao plano** (reafirma o artefato exato antes de cada task;
  proíbe alterar forma/quantidade/nome por conta própria) + **auto-review por task** +
  disciplina de trilho (buscar fonte sólida ou perguntar) e economia de tokens.
- Fonte única `shared/quality/regras-qualidade.md`: regras de qualidade por linguagem em duas
  camadas — idiomas/design (Java validado com *Effective Java*/Bloch; ex.: `Optional` nunca como
  parâmetro) e estilo/lint (Google Checkstyle); demais linguagens `[ADAPTADO]`. Aplicadas pelo
  `spec-execute` ao codificar e citadas pelo `code-analyzer`.
### Alterado
- `spec-init` passa a gravar a seção **Qualidade de código** no `09-review-rules.md`.

## [0.3.5] - 2026-07-08
### Adicionado
- Convenção Hexagonal (perfil Java, opt-in): DTOs (`...Request`/`...Response`) e mappers da web
  moram sob a versão do controller (`controller.v1.dto`/`mapper`), isolando o contrato por versão
  da API — com regras ArchUnit. Dispensável em APIs sem versionamento.

## [0.3.4] - 2026-07-08
### Adicionado
- Refino da convenção Hexagonal (perfil Java): `Command`/`Query` co-locados com o input port;
  `config` como composition root (regra ArchUnit dedicada); relação entre domínios (Shared
  Kernel, referência por ID, ACL por port — DDD, Evans/Vernon); estrutura de adapters
  web/rabbit/persistence/client com sufixos `Controller`/`Receiver`/`RepositoryAdapter`/`ApiAdapter`.
### Alterado
- Organização de pacotes documentada como escolha neutra (por feature × por camada, via ADR);
  Screaming Architecture creditada a Robert C. Martin (prática transversal), não ao Cockburn.
- Regras ArchUnit passam a usar `..core..X..` (servem organização por camada e por feature).

## [0.3.3] - 2026-07-08
### Adicionado
- Governança do enforcement de arquitetura (guard-rail; nunca enfraquecer regra; drift corrige
  o código; mudança de regra via `adr-create`) nas Boas Práticas transversais.
- Perfil Hexagonal + Java (validado): convenção de nomes/pacotes (`core.*`,
  `...UseCasePort`/`...UseCase`/`...Adapter`) e ruleset ArchUnit de referência.
- Nota de Enforcement em `arch-clean`/`arch-onion`/`arch-layered` (traduzir os `INV` para a
  ferramenta de arch-lint do perfil da linguagem).

## [0.3.2] - 2026-07-07
### Adicionado
- Guard de versão do Node no CLI: em Node < 22, mensagem clara em vez de crash minificado
  (launcher CJS `bin/mgr.cjs`).
### Corrigido
- README: a tabela de skills não descreve mais `arch-clean`/`arch-onion`/`arch-layered` como
  stubs (já são canônicas).

## [0.3.1] - 2026-07-07
### Corrigido
- `install` não quebra mais ("find is not a function") quando há instalação anterior detectada.

## [0.3.0] - 2026-07-07
### Alterado
- Instalação **seletiva**: pergunta linguagem e arquitetura e copia só as skills usadas.
- Modelo **autossuficiente por motor**: skills direto na pasta do motor, sem `.mgr-core/skills`
  nem lançadores.
- `.mgr-core/` passa a ser **config do projeto** (`manifest.json` + `.env` com `MGR_PROJECT_ID`
  para o mgr-code).
### Adicionado
- Migração automática de instalações no modelo antigo (runtime-launcher) no `install`/`update`.
- Flags `--language`, `--arch`, `--project-id`, `--all-skills`.

## [0.2.0] - 2026-07-07
### Adicionado
- Guias de arquitetura **canônicos e completos**: `arch-clean` (Martin), `arch-onion`
  (Palermo), `arch-layered` (Fowler) — deixam de ser stubs.
- Fonte transversal única (`shared/arch/regras-transversais.md`) com perfis de linguagem
  (Java/Go/Python/C#/TS + genérico).
- Cobertura de testes e badges no README (CI, coverage, npm, node, license).
### Alterado
- `arch-hexagonal` reestruturada em template agnóstico (invariantes + design + testes/logs +
  perfil da linguagem).
- `engines`: Node >= 22 (alinhado ao LTS testado no CI).

## [0.1.3] - 2026-07-06
### Corrigido
- Ajustes no fluxo de publicação no npm (sem mudança funcional).

## [0.1.2] - 2026-07-06
### Corrigido
- Ajustes no fluxo de publicação no npm (sem mudança funcional).

## [0.1.1] - 2026-07-05
### Adicionado
- Primeira publicação no npm.

## [0.1.0] - 2026-07-03
### Adicionado
- Skill `evidence-capture`: registra evidências AI-First por funcionalidade
  (specs/<feature>/ai/ + índice global ai/index.md); organiza e pergunta, nunca inventa
  o julgamento crítico. Inclui o prompt de criação da própria skill.
- Skill `spec-execute`: fase de execução separada do `spec-create` (SRP), com as
  premissas de desenvolvimento explícitas e retomada direta de execução interrompida.
- TUI do instalador (@clack/prompts): banner ASCII com créditos,
  multiselect de motores (instala em vários de uma vez), select de escopo, spinner.
- Fluxo SDD completo como Agent Skills: `spec-init` (análise brownfield com chunking +
  entrevista greenfield), `spec-create` (brief→PRD→spec→plano P0/P1/P2+DAG→execução→
  completion, 6 checkpoints, tiers de contexto S–F com hand-off e anti-compactação),
  `adr-create` (Nygard, auto-detecção, modo invocado), `code-analyzer` (Restrição
  Crítica sobre o guia do projeto), `junit-clean` (13 regras).
- Provedoras de arquitetura plugáveis: `arch-hexagonal` (guia Java completo) +
  `arch-clean`/`arch-onion`/`arch-layered` (stubs honestos).
- CLI `mgr` em Node (zero dependências): install · status · update · uninstall ·
  build · validate · list · version; duas fases + `--dry-run`; manifesto em
  `.mgr-core/manifest.json`; lançadores por motor (claude-code, copilot, both).
- Integração mgr-code em todas as skills (sondar, usar se disponível, alertar se não).
