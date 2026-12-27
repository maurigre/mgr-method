# ADR-0044: Medição de contexto e consumo no transcript, e revisão de task por pacote do runtime

Date: 2026-12-10
Deciders: Mauri Reis

## Status

Proposed

## Context

A linha de base medida em 2026-12-04 (`specs/process-token-economy/evidence/`, sessão de 2026-12-01 a 2026-12-04) mostrou três defeitos do processo de execução:

- **O contexto da conversa principal chegou a 860.390 tokens**, com 10 compactações. O hand-off só dispara por porcentagem da janela (`L3.3` aos 75%, `L3.4` aos ~95%), e com a janela de 1M nada dispara antes de cerca de 750k. Cada turno relê o contexto inteiro: em 2026-12-03 a média foi de 449.797 tokens lidos do cache por turno, 1,91 vez a de 2026-12-02.
- **As revisões de task leram arquivos inteiros**: o guia (12 leituras, 485.520 caracteres), a spec, o plano e o log. A "revisão restrita" que a `spec-execute` pede desde `1c635cc` (o diff da task e as linhas citadas) não tinha mecanismo, e o insumo dependia da redação do prompt do orquestrador.
- **O registro de custo anotou o contexto final**, cerca de 190k por revisão, e não o consumo. A revisão da P1.10, por exemplo, leu 8.549.971 tokens do cache em 52 turnos.

O método já lê o transcript do motor para referenciá-lo (ADR-0019), mas não o usa como medida. Layout medido no Linux em 2026-12-10, sobre os transcripts da máquina do autor: no Claude Code, os transcripts de um projeto ficam em `<raiz de configuração>/projects/<raiz do projeto com `/`, espaço, `(`, `)` e letras não ASCII trocados por `-`>`, e a raiz de configuração é `~/.claude` ou o valor de `CLAUDE_CONFIG_DIR` (documentação oficial de variáveis de ambiente). `.` e `_` não apareceram em nenhum projeto medido. A qualidade não pode degradar: a revisão independente por task (`L6.2`) e a reprovação só com citação textual (§3.1) ficam, e o gate de fechamento continua completo.

**Reference:** Technical spec at specs/process-token-economy/03-spec.md.

## Decision

1. **O runtime lê o `usage` do transcript do motor** para duas medidas: o contexto atual da conversa principal (último registro `assistant`) e o consumo de cada comissão (soma por turno, com lidos do cache, gravados no cache e saída em categorias separadas, nunca somadas). O conhecimento de layout do transcript fica no descritor do motor (`src/engines/claude-code.js`). Motor sem transcript declara a degradação e nunca anota um valor substituto. A sessão atual é a de `mtime` mais recente; dúvida vira o estado `ambiguous`.
2. **O arquivamento e o hand-off disparam** no fim do bloco de prioridade ou ao passar de um teto absoluto de contexto, o que vier primeiro. O teto é 450.000 tokens, provisório, numa constante do núcleo, revisto depois da medição de aceite. Os gatilhos por porcentagem da janela continuam como reserva. O sinal sai do `spec done`, sem chamada nova.
3. **A revisão de task recebe um pacote montado pelo runtime a partir do disco** (`spec review-pack`): o diff desde o snapshot que o `spec done` da task anterior gravou, a seção da task no plano, as linhas que definem os IDs citados e o índice do guia, sem texto de regra. O revisor lê do guia as seções aplicáveis e lista com o motivo as que não leu. O gate de fechamento continua completo e sem pacote.
4. **O log de execução ganha o formato 2**, com as quatro colunas medidas (turnos, lidos, gravados, saída), gravadas pelo `spec cost` a partir de um marcador na primeira linha do prompt da comissão. O formato 1 continua válido, e as linhas de 8 colunas num log formato 2 são legado declarado (`EXEC-4`).

O modelo e o esforço do gate não mudam.

## Alternatives Considered

- **Hand-off só a cada N tasks (`L3.8`):** o N seria arbitrário, e a medição liga o custo ao tamanho do contexto (a média por turno quase dobrou no dia de 860k), não ao número de tasks.
- **Estimar o contexto por caractere (`L3.3`):** a estimativa mede arquivos, não a conversa, e o transcript tem a contagem real.
- **Gravar o `transcript_path` pelo hook `SessionStart`:** mexe no hook de sessão, que o método evita tocar, e o campo no payload desse evento não foi confirmado.
- **Recortar o guia por tipo de arquivo no pacote:** seria uma segunda fonte de conhecimento sobre as regras, que pode excluir uma regra aplicável em silêncio (RN-3 e RN-10 do PRD).
- **Manter o guia inteiro na revisão de task:** preserva o resto da economia, mas anula a maior leitura medida.
- **`git diff --no-index` na borda:** exige caminhos no argv e um código de saída não verificado; o diff puro no núcleo (Myers, 1986) é testável sem processo.
- **Comando `--begin` explícito por task:** custa um turno a mais por task, e cada turno relê o contexto inteiro.
- **Reescrever as linhas do formato 1:** o consumo delas não pode ser recalculado se o transcript não existir mais.

## Consequences

### Positive
- O insumo da revisão de task passa a ser reproduzível do disco e independente da redação de quem comissiona.
- O registro de custo passa a bater com a régua `measure-session.sh`.
- O contexto principal ganha teto mecânico.

### Negative
- O método passa a depender do layout de transcript do Claude Code, com pontos ainda a confirmar (diretório do projeto, campo `cwd`, deduplicação por `message.id`), sondados na primeira task do plano.
- A revisão de task passa a depender de o revisor ler as seções aplicáveis pelo índice.
- `.specs-cache/` passa a guardar cópias de arquivos do projeto e entra no bloco gerenciado do `.gitignore` do usuário.

### Risks and Mitigations
- **Risk:** escolher a sessão errada e disparar (ou não) o hand-off pelo contexto de outra conversa. — **Mitigation:** dois transcripts modificados na mesma janela viram o estado `ambiguous`, e o gatilho volta ao fim do bloco. — **proved by:** [NOT VERIFIED] (a provar pelo CA-3).
- **Risk:** o revisor ler um pacote velho, montado antes de uma correção. — **Mitigation:** sha256 de cada fonte no cabeçalho do pacote; hash divergente manda ler do disco. — **proved by:** [NOT VERIFIED] (a provar pelo CA-14).
- **Risk:** o revisor deixar de ler uma seção aplicável do guia e perder um achado. — **Mitigation:** toda seção não lida é listada com o motivo; o gate de fechamento roda completo; a perda é medida no aceite da fatia. — **proved by:** [NOT VERIFIED] (a provar pelo CA-18 e pelo CA-31, em sessão real).
- **Risk:** projeto com runtime antigo, sem `spec review-pack`. — **Mitigation:** a revisão roda no modo completo e o log declara `independent · no review pack (motivo)`. — **proved by:** [NOT VERIFIED] (a provar pelo CA-19).
- **Risk:** cópias de código em `.specs-cache/` commitadas por engano. — **Mitigation:** `.specs-cache/` no bloco gerenciado do `.gitignore`, entregue pelo `update`. — **proved by:** [NOT VERIFIED] (a provar pelo CA-32).

## Emenda de 2026-12-18

### Context

A primeira sessão real no processo novo (UC-6, `specs/process-token-economy/evidence/uc6-medicao.md`) reprovou dois critérios:

- **CA-30 falhou:** houve 1 compactação automática, com `preTokens: 291734`, abaixo do teto provisório de 450.000. O hand-off por teto não foi exercido.
- **CA-31 falhou:** por task revisada, lidos do cache ×2,226, gravados ×1,266 e saída ×1,344.

A mesma evidência mostra duas causas de compactação. Oito compactações vieram depois de exatamente 54 minutos sem turno, com qualquer tamanho (224.364 a 861.718 tokens). E, em dezembro, 5 de 5 compactações por tamanho ficaram entre 367.251 e 370.237 tokens, abaixo do teto de 450.000. O crescimento por task no UC-6 foi de cerca de 57.285 tokens. O autor aprovou o desenho abaixo em 2026-12-17. O texto das CA-29, CA-30 e CA-31 não muda; a emenda muda o mecanismo, e a P3.22 mede de novo.

### Decision

1. **DT-16: compactação por tempo parado desligada no Claude Code.** `session.idleCompaction` no `.mgr-core/config.json`, com `"disable"` (padrão) e `"keep"`. O `install` e o `update` gravam `idleCompaction: false` em `.claude/settings.local.json` só se a chave estiver ausente. A posse fica em `.mgr-core/config.local.json` como a chave pessoal de topo `idleCompactionWritten` (plano H-57: `session` é do time). O `uninstall` e a troca para `"keep"` removem a chave só se o valor ainda é `false` e a posse está gravada (plano H-58: a remoção vem antes do `installer.uninstall`, e o `update` só grava onde achou entrada do MGR).
2. **DT-17: teto por motor, no lugar da constante 450.000.** `ceilingFor` resolve a cada medição: `context.ceilingTokens` do config; senão o ponto de compactação P do motor menos a margem de 60.000 (`TASK_MARGIN_TOKENS`, o crescimento médio medido de 57.285 arredondado para cima). Com a janela padrão de 400K, P é 367.000 e o teto é 307.000. Margem que não cabe abaixo de P dá o próprio P (plano H-51). Modelo ausente ou desconhecido usa P = 200.000, o menor ponto documentado. O modelo vem do `message.model` do último registro `assistant`. O `spec done` informa o teto e a origem (`config`, `env`, `settings`, `model-default` ou `conservative-default`). Motor sem medição não tem teto.
3. **DT-18: aviso ao retomar com cache expirado.** Segunda entrada de `SessionStart`, matcher `resume|fork`, comando `mgr-runtime resume-notice`. Avisa quando `prompt_cache_likely_expired` é verdadeiro e `context_tokens` chega ao mínimo (200.000, ou o valor válido de `CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS`). Sai por `systemMessage`, sem bloquear, sempre com exit 0. O comando lê o texto cru do stdin por um leitor que mora em `bin/hook-io.js` (plano H-54 e H-64).
4. **DT-19: o hand-off acompanha cada task.** O `spec done` regenera no `.handoff.md` o bloco entre `mgr-handoff-state:start` e `mgr-handoff-state:end` (progresso, a próxima task pronta do `spec next` ou `none`, data); o resto do arquivo não muda.
5. **DT-20: revisão por task em intenção própria.** `INTENTS` ganha `task-review`, com o agente `mgr-task-review` (mesmo corpo do `mgr-review`, só `name` e `description` mudam), `--model-task-review` e `--effort-task-review`. O gate continua no `mgr-review`. O `spec cost --role task-review` tira o modelo do transcript, com `<synthetic>` fora da célula (plano H-50 e H-56). Instalação antiga cai no `mgr-review`, com a degradação declarada.
6. **DT-21: o pacote substitui as leituras do disco.** O modo pacote proíbe ler inteiros `03-spec.md`, `04-plan.md`, `05-execution.md`, `02-prd.md`, `execution-laws.md` e o guia de revisão (seis arquivos). O `spec cost` conta essas leituras sem `offset` e sem `limit` em `fullReads`, e o aviso sai só com `--role task-review` (plano H-56).

**Fontes literais** (lidas em 2026-12-17, citadas na spec):

- `code.claude.com/docs/en/model-config.md#default-auto-compact-thresholds`: "Current models with a native 1M window compact near 400K tokens by default or later in some cases." e "On `auto` at 400K, compaction runs at about 367K tokens."
- `env-vars.md`, `CLAUDE_CODE_AUTO_COMPACT_WINDOW`: "Set the auto-compact window, which is how full the context gets before compaction, to a token count of `100000` or more".
- `settings-reference.md#idlecompaction`: "Idle compaction [compacts] a long conversation that you've stepped away from."; com `false`, "Claude Code doesn't compact while your session is idle or automatically on resume"; "The key requires Claude Code v2.1.290 or later."
- `hooks.md`, `SessionStart`: "Your hook can use them to report what resuming a stale conversation costs before the first request, for example in a `systemMessage`."
- `settings.md`: managed, depois linha de comando, depois `.claude/settings.local.json`, depois `.claude/settings.json`, depois `~/.claude/settings.json`.

### Alternatives Considered

- **`DISABLE_AUTO_COMPACT`:** rejeitada porque desliga também a compactação por tamanho (DT-16.4), que é a última defesa depois do teto.
- **Manter o teto fixo de 450.000:** rejeitado porque fica acima do ponto de compactação por tamanho medido, cerca de 367K (`evidence/uc6-medicao.md`: 5 de 5 compactações de dezembro entre 367.251 e 370.237). O hand-off por teto não dispara antes dela.
- **Teto fixo menor, sem ler o motor:** rejeitado porque a janela muda com o modelo e com `CLAUDE_CODE_AUTO_COMPACT_WINDOW`, ambos documentados.
- **Ler o `/autocompact` salvo por modelo:** a documentação não diz onde ele fica. O `context.ceilingTokens` é o meio de alinhar o teto.

### Consequences

- **Positive:** a compactação por perda no tempo parado deixa de acontecer por padrão no Claude Code v2.1.290 ou mais novo, a versão em que a chave `idleCompaction` existe. O teto acompanha o ponto de compactação do modelo. A retomada com cache expirado é avisada antes do primeiro pedido. Uma sessão nova retoma pelo disco a qualquer momento (L3.4).
- **Negative:** o método passa a escrever uma chave no `.claude/settings.local.json` do usuário, com posse rastreada. O `spec done` ganha mais uma gravação por task. O modo pacote é instrução, e a conferência só acusa a leitura integral depois do fato; um `Read` com `offset: 1` e sem `limit` escapa da contagem.
- **Open limit:** a configuração gerenciada pela organização e o `--settings` vencem o `settings.local.json` (`settings.md`), e o `doctor` não confere esse caso. Voltar a um terminal aberto, sem `--resume`, não dispara o `SessionStart`; o `UserPromptSubmit` cobriria, mas só foi lido em resumo da página: [A CONFIRMAR]. A página do VS Code sobre compactação do Copilot não pôde ser lida: [A CONFIRMAR].

## Emenda de 2026-12-26 (DT-22)

### Context

A terceira medição (`specs/process-token-economy/evidence/uc6-medicao-3.md`) mostrou 5 compactações por tamanho na sessão `a4cf020f`. Antes de cada uma, o último `spec done` já media o contexto acima do teto (320837, 329160, 339799, 358777 e 362878, contra 307000). O aviso se perdeu: o orquestrador filtrou a saída das 52 chamadas do `spec done`. Código de saída não resolve, porque depois de pipe o código é o do último comando (L2.6). O autor aprovou o desenho em 2026-12-26.

### Decision

1. **DT-22: a proteção do hand-off nega as comissões da sessão.** Quando o `spec done` mede o contexto e o hand-off está devido pelo motivo `ceiling`, grava `.specs-cache/handoff-due.json` (`schemaVersion`, `slug`, `task`, `session`, `tokens`, `ceiling`). O `block-end` não entra, porque o checkpoint do bloco já para e espera o autor. Quando o contexto medido volta a caber, o `spec done` apaga o registro se ele for da mesma sessão.
2. **Hook `handoff-guard --hook <motor>` no evento `preCommission`.** No Claude Code, `PreToolUse` com matcher `Agent` e timeout 15. Nega com `permissionDecision: "deny"` quando o registro é válido e é da mesma sessão. Outra sessão passa, então uma sessão nova libera sozinha.
3. **Falha aberta e declarada.** Stdin ou registro inválido não nega; o registro inválido sai numa linha do stderr. O hook sai 0 sempre.
4. **Copilot sem a proteção**, por não declarar `preCommission`. Declarado no README.

**Fontes.** Código: `src/session/handoff-due.js`, `src/session/handoff-guard.js`, `src/engines/claude-code.js` (evento, matcher e timeout). Documentação: `https://code.claude.com/docs/en/hooks`, lida em 2026-12-26 para o `PreToolUse`, `permissionDecision` e `permissionDecisionReason`.

### Alternatives Considered

- **Filtrar a saída ou confiar no código de saída do `spec done`:** rejeitado pela própria evidência. O filtro é do orquestrador, e o pipe troca o código de saída.
- **Negar também no `block-end`:** rejeitado. Negar depois do checkpoint impediria o autor de seguir na mesma sessão quando ele decide seguir.

### Consequences

- **Positive:** as comissões da mesma sessão são negadas com a frase do hand-off, enquanto o registro gravado for o dela, mesmo quando a saída do `spec done` foi filtrada. Sessão nova libera. Verificado em sessão real em 2026-12-27 (CA-40): com o contexto em 320755 de 307000 tokens e a saída do `spec done` filtrada, as duas comissões seguintes foram negadas, e a sessão nova comissionou normalmente. Nas duas sessões, com a proteção instalada, a conversa principal não compactou (CA-30).
- **Negative:** o copilot fica sem a proteção. O hook só segura comissões, e o orquestrador ainda pode trabalhar sozinho até a compactação. O `spec done` ganha uma gravação ou uma remoção extra quando o contexto está acima ou volta a caber. Quando o contexto cabe, o `spec done` de outra sessão não apaga o registro de uma sessão antiga (`clearHandoffDue` só apaga o da mesma sessão): ele não nega nada na sessão nova e fica no disco até ser apagado à mão ou substituído pelo registro que um `spec done` gravar ao atingir o teto.
- **Limits:** o `PreToolUse` negou comissões do tipo que roda em segundo plano por padrão; `run_in_background: true` explícito não foi observado. A proteção alcança só a conversa principal: o revisor do gate de fechamento compactou nas duas fatias medidas em 2026-12-27.
- **Not met:** a CA-31 falha na cláusula dos achados (0,17 por task revisada contra 2,1 da base, em 52 tasks), com o consumo em queda nas três categorias. A falha fica declarada; em 2026-12-27 o autor recusou tratá-la numa fatia própria. Em resposta, as skills `spec-execute` e `code-analyzer` deixam de aceitar que um defeito conhecido seja adiado para o gate; o efeito dessa regra não foi medido.

## Emenda de 2026-12-27 (DT-23)

### Context

Na fatia `managed-block-second-opening`, a sessão `9ef1cf77` pediu sessão nova depois de um bloco de 3 tasks, com o contexto em 154.580 tokens e o teto em 307.000. O autor recusou ("Isso não e pratico"). A regra vinha da D-3, que não olha o tamanho do bloco: o fim de cada bloco de prioridade encerrava a sessão, medido o contexto ou não. O autor aprovou o desenho em 2026-12-27.

Medido nos transcripts das sessões principais em 2026-12-27: uma sessão nova grava de 35.000 a 45.000 tokens de cache no primeiro turno, e de 76.000 a 135.000 até o turno 20 (sessões `7be95b38`, `4b0c8782`, `a4cf020f` e `9ef1cf77`; os números até o turno 20 incluem trabalho útil). Turno é uma chamada ao modelo na conversa principal. A sessão `9ef1cf77` fechou o bloco de 3 tasks em 22 turnos. Preço de tabela do Opus 5.5 e 5.6 lido em 2026-12-27 (`https://platform.claude.com/docs/en/about-claude/pricing`): gravação de 1 hora a US$ 8 e leitura a US$ 0,20 por milhão de tokens.

Estimativa (não medida): a 155.000 tokens, trocar de sessão só se paga depois de dezenas de turnos. A conta usa os preços acima.

### Decision

1. **DT-23: o fim do bloco grava o hand-off e só encerra a sessão sem medição.** A regra do `spec done` passa a ser a da tabela abaixo.

| Situação no `spec done` | Hand-off gravado | Encerra a sessão |
|---|---|---|
| Fim do bloco, contexto medido abaixo do teto | sim | **não** |
| Teto atingido, com ou sem fim do bloco | sim | sim |
| Fim do bloco, contexto não medido (`unavailable`, `ambiguous`, `failed`) ou medido sem teto | sim | sim, como antes |

2. **Campo `endSession`.** `handoffDecision` devolve o booleano `endSession`: verdadeiro com o motivo `ceiling`, ou com `block-end` quando não há contexto `measured` com teto inteiro. `due`, `reasons` e `block` não mudam. No `--json`, o campo sai dentro de `handoff`. Na saída humana, a frase do hand-off diz o que fazer: seguir nesta sessão depois do checkpoint (contexto medido abaixo do teto), ou seguir numa sessão nova.
3. **O checkpoint do bloco continua bloqueante.** Muda só a troca de sessão.
4. **A proteção da DT-22 não muda.** Continua só com o motivo `ceiling`, como na seção de 2026-12-26.
5. **O gatilho por porcentagem da janela (~95%) não muda.**

### Alternatives Considered

- **Tirar o `block-end` dos motivos:** rejeitado. O hand-off gravado por bloco protege o trabalho se a sessão cair, e sem o motivo ele deixaria de ser gravado no fim do bloco.
- **Um segundo limite, menor que o teto, para encerrar a sessão no fim do bloco:** rejeitado. Não há medição que indique o valor.

### Consequences

- **Positive:** o fim do bloco deixa de obrigar uma sessão nova quando o contexto medido cabe no teto. O hand-off continua gravado por bloco.
- **Negative:** a sessão mais longa relê mais contexto por turno, e o efeito sobre o custo e a qualidade não foi medido. Esse é o limite declarado da emenda.
- **Open limit:** a regra depende da medição do contexto. Com `unavailable`, `ambiguous` ou `failed`, ou com o contexto medido sem teto, o fim do bloco continua encerrando a sessão, como antes.
