# ADR-0043: Medição de contexto e consumo no transcript, e revisão de task por pacote do runtime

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
