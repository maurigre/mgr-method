# ADR-0043: Spec no formato 2: inventário de estados adversos e premissas a medir

Date: 2026-12-24
Deciders: Mauri Reis

## Status

Proposed

## Context

Na fatia arquivada `robustez-revisao-externa`, a spec não dizia o que acontece nos estados adversos das entradas externas que a mudança lê, e os defeitos que vieram daí só apareceram na revisão externa (PRD-mãe `specs/process-guardrails/02-prd.md:57-61`):
- **L-1:** 7 achados de estado do disco não previsto;
- **L-2:** 6 achados de saída malformada de processo externo;
- **L-3:** um achado de ambiente herdado por subprocesso;
- **L-4:** achados de corrida entre conferência e uso;
- **L-5:** duas premissas sobre ferramenta de terceiro marcadas `[A CONFIRMAR na P0]` que nunca foram medidas.

Hoje a spec só tem identidade para o critério de aceite (`CA-n`, `src/sdd/spec-parser.js:3-7`). Nada pede o inventário das entradas, e nada conta uma premissa como pendente.

O ADR-0013 criou o marcador da spec já versionado, e o gatilho de revisão dele é exatamente "uma segunda versão do formato de spec" (`docs/adr/0013-*.md:110-111`).

**Reference:** Technical spec at specs/adverse-states-inventory/03-spec.md.

## Decision

- **`mgr-spec-format: 2`.** O parser da spec passa a reconhecer, pelo ID e sem detectar seção:
  - `**IN-<n> [<classe>]:**`, com um item `<classe>/<estado>` por estado: o desfecho com `CA-n`, ou `limit: <razão>`;
  - `**IN-none:** <razão>`, quando a mudança não lê entrada externa;
  - `**PM-<n>:**` para cada premissa a medir.
- **Vocabulário fechado** `ADVERSE_STATES`, exportado do parser e usado como fonte única pela regra, pelas mensagens e pelos testes: `process-output`, `disk`, `environment` e `race`, cada classe com os seus estados obrigatórios.
- **Regras, só com versão ≥ 2 e todas como erro:**
  - `SPEC-5`: falta o inventário ou a razão do `IN-none`, ou há `IN-none` junto de um `IN-<n>`;
  - `SPEC-6`: entrada sem classe ou com classe repetida, classe ou estado fora do vocabulário, estado de outra classe, estado obrigatório faltando, estado ou `IN-<n>` repetido, ou estado sem entrada acima;
  - `SPEC-7`: estado sem desfecho, estado encerrado sem `CA`, `limit:` sem razão, ou citação de um `CA` inexistente;
  - `SPEC-8`: `PM-n` repetido ou vazio.
- **Avisos que não bloqueiam nem com `--strict`:**
  - `SPEC-9`: spec em formato 1 ou 0 (o inventário não foi conferido);
  - `SPEC-10`: versão acima de 2.
- **Fora daqui:** a completude do inventário e "desfecho por exceção não prevista" continuam julgamento do gate de revisão.

## Alternatives Considered

- **Marcador novo em vez de nova versão:** rejeitada, porque o ADR-0013 reservou a versão do marcador para isso (`:110-111`).
- **Exigir o formato 2 de toda spec, inclusive das existentes:** rejeitada pela CONSTITUTION §2.7 ("quem não roda comando algum não pode ser afetado"). A spec em formato 1 recebe um aviso, e não um erro.

## Consequences

### Positive
- A ausência do desfecho de um estado adverso vira um achado citável antes do código, e não um achado da revisão externa depois dele.
- A premissa a medir ganha identidade, que a fatia seguinte poderá cobrar no log de execução.

### Negative
- Toda spec em formato 1 passa a mostrar o aviso `SPEC-9` no `spec validate`.
- Escrever uma spec nova custa o inventário de cada entrada externa.

### Risks and Mitigations
- **Risk:** o aviso `SPEC-9` passar a reprovar specs legadas com `--strict`. — **Mitigation:** `SPEC-9` e `SPEC-10` entram em `STRICT_EXEMPT`. — **proved by:** `test/sdd/spec-format-2.test.js:292-304`, `should not block in strict mode on SPEC-9 alone` e `on SPEC-10 alone` (CA-3), e `test/sdd/findings.test.js:94` (`STRICT_EXEMPT`); tirar o `SPEC-9` do `STRICT_EXEMPT` deixa vermelho o primeiro (mutação registrada na P1.8 do log da fatia).
- **Risk:** inventário preenchido só na forma, sem desfecho real. — **Mitigation:** a forma é mecânica (`SPEC-5..7`), e a completude fica com o gate de revisão (fatia D). — **proved by:** [NOT VERIFIED] (o gate da fatia D ainda não existe).
