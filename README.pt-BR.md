# MGR — Método Governado por Rastreabilidade

> **English version:** [README.md](README.md) — the package's canonical documentation.

[![CI](https://img.shields.io/github/actions/workflow/status/maurigre/mgr-method/ci.yml?branch=main&label=CI&logo=github)](https://github.com/maurigre/mgr-method/actions/workflows/ci.yml)
[![coverage](https://img.shields.io/coveralls/github/maurigre/mgr-method?branch=main&logo=coveralls)](https://coveralls.io/github/maurigre/mgr-method?branch=main)
[![npm](https://img.shields.io/npm/v/mgr-method?logo=npm)](https://www.npmjs.com/package/mgr-method)
[![node](https://img.shields.io/node/v/mgr-method?logo=node.js&logoColor=white)](https://www.npmjs.com/package/mgr-method)
[![license](https://img.shields.io/badge/license-Source--Available-blue)](LICENSE)

Framework de **Specification-Driven Development (SDD)** para agentes de código:
um CLI instala um conjunto de Agent Skills que conduzem o
projeto do brief à entrega com checkpoints humanos, decisões rastreáveis (ADRs) e
review governado por regras do próprio projeto. Portável entre **Claude Code** e
**GitHub Copilot** (padrão aberto de Agent Skills), com integração opcional à memória
de longo prazo **mgr-code**.

O conteúdo das skills é mantido em **inglês** (fonte canônica única — ADR-0003), mas o
**idioma de saída** é seu: a instalação pergunta em que idioma as skills devem conversar
com você e gerar os artefatos (PRDs, specs, ADRs) — para times brasileiros, `pt-BR`.

## Instalação

```bash
npx mgr-method@latest install   # TUI: motores + escopo + linguagem + arquitetura + idioma de saída
```

> Use `@latest` para o `npx` sempre pegar a versão publicada mais recente (sem tag, ele
> pode reusar uma versão em cache). Para fixar uma versão: `npx mgr-method@0.3.0 install`.

Com terminal, a instalação também pergunta, por motor que aceita modelo, qual modelo cada intenção
(`drafting`, `execution`, `task-review`, `review`) usa, e a origem do projeto (`greenfield` ou `brownfield`); a resposta
padrão das duas é **pular**, e **nenhum modelo é sugerido**. `--model-drafting`, `--model-execution`,
`--model-task-review` e `--model-review` respondem a primeira sem terminal (valor solto quando um motor aceita modelo;
`motor=id[,motor=id]` quando dois aceitam), e `--origin greenfield|brownfield` responde a segunda.

Quando um motor escolhido aceita esforço por agente (hoje, o claude-code), a instalação também pergunta
o **esforço** de cada intenção, uma vez por intenção, com **pular** pré-selecionado: pular mantém o
padrão do catálogo (`drafting` high, `execution` low, `task-review` high, `review` max) e não grava nada. Sem terminal,
`--effort-drafting`, `--effort-execution`, `--effort-task-review` e `--effort-review` aceitam `low|medium|high|xhigh|max|inherit`
(ADR-0030). A instalação recusa, antes de escrever qualquer coisa, `--effort` ou `--model` soltos (são do
`agents set`), nível fora dessa lista e flag de esforço quando nenhum motor escolhido aceita esforço. A instalação e o `agents set` também recusam, antes de escrever qualquer coisa, um `reviewGate` inválido (quando `agents.review` não existe) e um `agents` que não seja objeto, um `agents.<intenção>` escrito que não seja objeto (`null` conta como ausente, como na leitura) ou um config resultante que a leitura recusaria; a escrita continua consertando o campo inválido que substitui. Quando o `reviewGate` é incorporado a `agents.review`, o plano avisa antes e a saída diz depois o que ficou e o que foi substituído.

A instalação é **seletiva**: o TUI pergunta os motores, o escopo, a **linguagem** e a
**arquitetura** do projeto, o **idioma de saída** (sugerido a partir da instalação anterior, ou do seu locale numa nova) e um
`MGR_PROJECT_ID`. Só as skills que o projeto usa são copiadas — o núcleo (`spec-init`,
`spec-create`, `spec-execute`, `adr-create`, `code-analyzer`, `diagnosing-bugs`), a skill
da arquitetura escolhida (ex.: `arch-hexagonal`) e os helpers da linguagem (ex.:
`junit-clean` em Java). A própria CLI fala `en` e `pt-BR`, seguindo a mesma preferência
(flag > manifesto > locale).

Não-interativo / ciclo de vida:

```bash
npx mgr-method install --engine claude-code --language java --arch hexagonal .
npx mgr-method install --engine copilot --arch clean --project-id nestapp-workspace .
npx mgr-method install --user-language pt-BR .   # skills, artefatos e saída do MGR em pt-BR
npx mgr-method install --all-skills .            # instala todas as skills (sem seleção)
npx mgr-method install --engine claude-code --model-review <id> --origin brownfield .   # um motor: valor solto
npx mgr-method install --engine claude-code,copilot --model-drafting claude-code=<id>,copilot=<id> .
npx mgr-method install --engine claude-code --effort-execution medium --effort-review max .
npx mgr-method install --dry-run
npx mgr-method status | update | uninstall
npx mgr-method origin set brownfield   # registra a origem do projeto; calibra a severidade da review
```

Cada comando aceita só as flags que usa. Qualquer outra flag conhecida é recusada com exit 1 antes de
gravar qualquer coisa, e a mensagem diz que comandos a aceitam (ADR-0040): o `--dry-run` só vale no
`install`, então `update --dry-run` ou `uninstall -y --dry-run` são recusados em vez de gravar. O
`--user-language` vale em todo comando. Os comandos de hook (`detect --hook`, `precompact --hook`, `resume-notice --hook`, `handoff-guard --hook`) são
a exceção declarada: seguem o contrato do hook. A flag que leva valor e chega sem ele — no fim da linha, ou
seguida de outra flag — é recusada do mesmo jeito (`--scope precisa de um valor`).

### Layout instalado

Cada motor é **autossuficiente**: o conteúdo completo das skills vai direto para a pasta do
motor (`.claude/skills/` ou `.github/skills/`), e nenhum motor aponta para a pasta de outro. O
`.mgr-core/` guarda a **config do projeto**, em duas camadas, e a cópia única do runtime do MGR:

```
.mgr-core/
├── config.json       # camada do TIME, versionada: política de modelo, origem, gate de review...
├── manifest.json     # camada do TIME, versionada: o que foi instalado (motores, skills, linguagem, arquitetura, userLanguage)
├── config.local.json # camada PESSOAL, fora do versionamento: projectId
├── .env              # camada PESSOAL, fora do versionamento: MGR_PROJECT_ID=<id>, usado pela memória estendida (mgr-code)
└── runtime/          # o runtime do MGR, uma cópia para todos os motores deste escopo: código legível, só Node, sem dependência externa, chamado pelas skills por caminho explícito; nada é instalado no sistema operacional
.claude/skills/       # as skills (única árvore de skills)
```

O `.gitignore` mantém a camada pessoal fora do repositório por um **bloco gerenciado** (delimitado por
`# >>> mgr-method ... >>>` e `# <<< mgr-method <<<`, com três linhas dentro: `.mgr-core/config.local.json`,
`.mgr-core/.env` e `.specs-cache/`, a última porque guarda cópias locais do código para a revisão de uma task
e os logs arquivados para fora do contexto). O `install` e o `update` oferecem gravá-lo (só no escopo project; `-y` aceita, e sem
terminal e sem `-y` o arquivo fica como estava), e o `uninstall` remove só esse bloco. Chave do time escrita
no `config.local.json` é **ignorada e avisada**, e chave desconhecida também; o mesmo vale para o
`projectId` escrito no `config.json`. Se uma das linhas literais do `.gitignore` `.mgr-core`, `.mgr-core/`,
`/.mgr-core`, `/.mgr-core/` ou `.mgr-core/config.json` ignora a config do time, o plano do install avisa que a
política de modelo e a origem não vão viajar com o repositório. Padrões glob e `!` não são avaliados, então a
ausência do aviso não prova que a config viaja.

**Toda sessão aponta para a constituição (ADR-0026).** O motor carrega só o próprio arquivo de instrução
no início da sessão, então uma sessão que nunca chama uma skill do MGR não saberia que a constituição
existe. Quando `docs/sdd/CONSTITUTION.md` existe, o `install` e o `update` (escopo project) e a skill
`spec-init` oferecem um **bloco gerenciado** no arquivo de instrução de cada motor instalado: o
`CLAUDE.md` para o claude-code, que importa a constituição com `@docs/sdd/CONSTITUTION.md` (ela entra em
toda sessão), e o `.github/copilot-instructions.md` para o copilot, que aponta para ela em texto. O bloco
diz também onde ficam os tiers do SDD (`docs/sdd/`) e as specs (`specs/<slug>/`). Ele é gravado com o seu
consentimento, um arquivo por vez (`-y` aceita; sem terminal e sem `-y` o arquivo fica como estava), o
seu conteúdo fora do bloco fica byte a byte, e gravar de novo nunca o duplica. A constituição continua em
`docs/sdd/`. Quando um motor sai da instalação, o bloco dele fica e é anunciado; o `uninstall` remove o
bloco e só apaga o arquivo se não havia mais nada nele.

> **Runtime no git: escolha do time (ADR-0028).** No escopo project, o `install` pergunta se o runtime vai
> para o git; o padrão é **não versionado**, e `-y` ou a falta de terminal aplicam o padrão sem gravá-lo.
> Não versionado é um `.gitignore` dentro de `.mgr-core/runtime/` que ignora a pasta; o `.gitignore` da
> raiz não é tocado. A escolha fica gravada em `.mgr-core/config.json` e pode ser revista a qualquer
> momento com `mgr runtime-versioning set versioned|unversioned` (`mgr runtime-versioning` a lê). Se o
> runtime já estiver no índice, o MGR só lê o git (`git ls-files`) e mostra
> `git rm -r --cached .mgr-core/runtime` para você rodar; ele nunca roda comando git que escreva. Com o
> runtime não versionado, o SonarQube, no comportamento padrão, o deixa fora da análise: "Your SonarQube analysis will
> automatically exclude files that are ignored by your source code control system"
> ([SonarQube Server 2026.4](https://docs.sonarsource.com/sonarqube-server/2026.4/project-administration/adjusting-analysis/setting-analysis-scope/other-adjustments),
> consultada em 2026-10-21). Um clone novo chega sem o runtime: rode o `update` antes das skills.
> Num projeto sem escolha gravada, o `update` anuncia a escolha; num terminal ele pergunta e grava a
> resposta em `.mgr-core/config.json`, e com `-y` ou sem terminal aplica o padrão sem gravá-lo. Um
> `runtimeVersioning` diferente de `versioned` e `unversioned` nesse arquivo faz o `install` e o `update`
> saírem com 1 antes de escrever qualquer coisa.

> **Um runtime por escopo (ADR-0025).** O runtime mora em `.mgr-core/runtime/`, uma cópia compartilhada
> por todos os motores e pela pasta do `--skills-dir` (no escopo global, `~/.mgr-core/runtime/`).
> Instalações no layout anterior (`<motor>/skills/_shared/mgr/`) são migradas pelo `install` e pelo
> `update`, com anúncio antes; a cópia antiga só sai das pastas que o plano reinstala.
> As skills chamam o runtime por caminho explícito. Se ele faltar, elas **param** e mostram o comando
> de restauração (`npx mgr-method@<versão> update`), em vez de seguir sem ele.
>
> O runtime atende só os comandos que as skills usam — `spec status|validate|next`, `spec status --archived`, `spec archive <slug> [--date AAAA-MM-DD]`, `spec done <slug> <taskId> [--json]`, `spec progress <slug> [--write] [--json]` (CA-10), `spec reviewed <slug> <taskId> [--degraded <motivo>] [--json]`, `spec commit-check <slug> [--json]`, `spec cost <slug> <taskId> --role task|review|task-review [--round n] [--determined forma|decisao] [--lines n] [--write] [--json]`, `spec review-pack <slug> <taskId> [--json]`, `review external <slug> --base <ref>`, `review status`, `agents`
> (`set`, `apply`), `origin set`, `spec initials [set <valor>]` (suas iniciais para nomes de branch, em `.mgr-core/config.local.json`), `origin [--json]` (lê a origem gravada: `recorded`, `absent` ou
> `invalid`, este último sai 1), `doctor`, `sdd-check [--json]`, `instructions [--json]` / `instructions write` (o bloco gerenciado acima), `detect`, `precompact`, `resume-notice`, `handoff-guard`, `version` — e recusa
> comando de ciclo de vida (`install`, `update`, `add`…), nomeando o `npx mgr-method@<versão>` a rodar
> no lugar. O `doctor` rodado pelo runtime declara `stale-install` e `divergent-body`
> **indisponíveis**: as fontes do pacote com que eles comparam não estão no projeto, então ele nomeia
> `npx mgr-method@<versão> doctor` para a conferência completa.
>
> **O `update` converge as entradas de hook do MGR.** O `update` troca o comando das entradas do próprio
> MGR (as que levam `mgr-session-hook`) no `settings.local.json` do motor para apontar ao runtime do
> projeto, e grava o evento de hook que falta — só em arquivo onde já existe entrada do MGR. Os dois são
> anunciados antes de qualquer escrita. As suas entradas mantêm o mesmo valor JSON; quando o MGR grava o
arquivo ele é reserializado, e quando nada muda ele nem é gravado. O `install --no-hooks` (escopo
project) nunca cria hook, mas reescreve o comando de uma entrada do MGR que já existe quando o runtime
mudou de lugar, anunciado antes no plano, para a entrada não apontar para um runtime removido.

Instalar para dois motores gera duas árvores independentes — apagar uma **não** afeta a
outra. Instalações no modelo antigo (runtime + `.mgr-core/skills` + lançadores) são
**migradas automaticamente** no `install`/`update` — inclusive o idioma: instalação
existente sem `userLanguage` herda `pt-BR` silenciosamente no `update`. Use `--skills-dir`
para forçar um diretório específico. O `uninstall` remove só o que o MGR criou, inclusive os seus blocos gerenciados; `docs/`,
`specs/` e código ficam intactos.

Toda skill do método instalada leva `# mgr-managed-skill: <nome>` como **última linha do frontmatter** (as de
plugin não): é a marca
de posse que deixa o `update` distinguir uma órfã que o método escreveu de uma pasta sua.

O `update` **converge** o projeto para o que a versão instalada seleciona. Ele traz a skill que a versão
seleciona e oferece a remoção do que saiu, **item a item, com "não" como padrão**:

- pasta órfã só é oferecida se leva a marca de posse ou tem nome que o pacote distribui; o resto (travada
  no `mgr-skills.lock`, com `mgr-manifest.json`, ou nome que o pacote não distribui) é listado como fora
  do alcance e nunca oferecido;
- pasta de skill sem a marca do MGR nunca é sobrescrita nem apagada pelo `install` ou `update`. Com `-y`
  ou sem terminal a pasta é mantida, uma linha avisa, e o comando sai com código 1; só um "sim" explícito
  em terminal a substitui. Pasta de plugin nunca é substituída;
- **sai com código 1 quando o projeto fica divergente** do que a versão decide: algo que você recusou, uma
  pasta sem a marca do MGR que foi mantida, ou uma skill que a versão seleciona e cuja pasta é de um
  plugin (essa fica mesmo com `-y`).
  Isso pode quebrar um job de CI que roda `update` sem `-y`, pois sem terminal nada é aceito e toda
  remoção ou substituição sobre a qual ele perguntaria conta como recusada;
- sem terminal e sem `-y`, nada é removido nem substituído; o `-y` remove as órfãs que o método escreveu,
  mas nunca substitui pasta sem a marca do MGR.

`install`, `update` e `uninstall` recusam uma declaração do manifesto fora de forma (ex.: `architecture`
fora do catálogo, `language` que não é texto): código 1, nada é gravado, e a mensagem nomeia o campo. O
`install` e o `update` apontam a flag que declara o valor (ex.: `--arch`); o `uninstall` recusa só pelo que
usa (`engines`, a pasta de `--skills-dir`). Campos que o MGR recalcula sozinho (ex.: `skillsDirs`, `scope`,
`agents`) são reparados e anunciados numa linha antes das demais mudanças, sem perguntar. O `uninstall`
imprime uma linha `ignorado …` para cada caminho declarado que deixa no disco (fora das pastas que ele calcula, ou
sem a marca do MGR).

Um `install` que deixa de declarar uma skill que o manifesto anterior declarava **reconcilia**: o
plano nomeia o que sai do conjunto declarado antes de qualquer escrita, a remoção só acontece com a
sua confirmação (ou `-y`), e o que você mantiver **continua declarado** — recusar nunca cria órfã.
O `install` e o `update` herdam as declarações do manifesto anterior; uma flag explícita vence o valor
herdado. Para mudar ou remover uma declaração, passe a flag (ex.: `install -y --arch layered`) ou
edite o campo para `null` no manifesto e rode `update -y`.

## O fluxo

```
spec-init  ─── uma vez ───►  docs/sdd/ + CONSTITUTION.md + 09-review-rules.md
                                  │   (constituição: revisão humana obrigatória)
spec-create ── por feature ──►  specs/<feature>/ 01-brief → 02-prd → 03-spec
                                  → 04-plan (P0/P1/P2 + DAG) → 05-execution → 06-completion
                                  │   checkpoints bloqueantes; sem commit automático
adr-create  ── quando há decisão arquitetural (invocada automaticamente)
diagnosing-bugs ─ bug difícil: loop de reprodução vermelho antes de qualquer hipótese
junit-clean ── tasks de teste Java (13 regras)
code-analyzer ─ review de 2 eixos, por bloco e no fim: Standards (guia DO projeto) + Spec (cumpriu o pedido?)
```

### As skills

| Skill | Papel |
|---|---|
| **Validação de artefato** | `mgr spec validate` verifica o **plano** e a **spec** de uma feature: dependência inexistente, ciclo no DAG, granularidade (mais de 3 arquivos numa task é aviso), `risk` fora do vocabulário, task sem critério de done, e spec sem critério de aceitação identificado. Formato declarado por marcador; **nada do que já existe é reprovado** (ADR-0012, ADR-0013). |
| **Caminho resolvido** | `mgr spec status` responde quais artefatos existem numa feature e **onde estão**, para a skill parar de montar caminho por convenção. O vocabulário não tem `done`: existência de arquivo não é conclusão de etapa, e o payload diz isso em `basis` e `warning` (ADR-0015). |
| **Fatia arquivada** | `archive` é nome reservado em `specs/`. `mgr spec archive <slug>` move uma fatia terminada para `specs/archive/<data>-<slug>/`, e só se toda task do plano estiver `done`, o `06-completion.md` existir e declarar o SDD sem `DOC-3`/`DOC-4`, e o `sdd-check` passar; com a revisão externa ligada, também uma quarta condição (abaixo). A recusa lista o que falhou e não move nada (ADR-0036). |
| **Revisão externa (opt-in)** | Desligada por padrão; o `mgr install` só mostra o estado dela e nunca a liga (uma configuração inválida ganha um aviso em destaque, e o install termina mesmo assim). `mgr review enable` / `disable` ligam ou desligam para o projeto, e cada pessoa consente uma vez (`mgr review consent`, desfeito pelo `revoke`); `mgr review set --model --effort` escolhe o modelo e o esforço do revisor. `mgr review external <slug> --base <ref>` faz um revisor de outro fornecedor (`codex`) revisar os arquivos mudados nos dois eixos, com cada citação conferida (um achado de Padrões no item da regra citada, um de Spec no PRD ou na spec que ele cita), e grava uma prova com o hash de cada arquivo e o commit de cada submódulo. Ela é recusada antes de enviar qualquer coisa quando a cópia local de um arquivo revisado difere do commit (mesmo que o git esconda a edição), quando um submódulo está em outro commit, ou quando um nome revisado não é UTF-8 ou não é um caminho relativo seguro. **O código vai para o fornecedor do revisor e consome a cota da sua conta.** Ligada, o `spec archive` também exige que essa prova bata com o HEAD, arquivo por arquivo e submódulo por submódulo. Com o revisor fora do ar, `mgr review waive <slug> --reason "<motivo>"` (uma pessoa, em terminal, depois de uma falha do revisor registrada) deixa a fatia ser arquivada: o `spec archive` anuncia e o `spec status --archived` marca. Veja [docs/external-review.md](docs/external-review.md). |
| **Um modelo por intenção** | O `mgr agents` responde qual modelo e qual esforço cada etapa do fluxo usa, e de onde veio cada valor. Redação, execução, revisão de uma task (`task-review`) e revisão (o fim de cada bloco e o gate de fechamento) são declaradas uma vez no `.mgr-core/config.json`; a instalação grava em cada agente e a invocação troca o modelo sem reinstalar. Mudar o esforço exige `mgr agents apply`, e o comando avisa (ADR-0017). |
| **Proveniência verificável** | O `mgr spec validate` também confere a etiqueta de proveniência que você escreveu: a forma dela, e se o ponteiro `[code:<caminho>:<linha>]` resolve em disco a partir da raiz do repositório. Ele nunca **cobra** etiqueta — a regra que cobraria foi rejeitada por medição, e nada do que já existe é reprovado (ADR-0016). |
| **Ação, não estado** | `mgr spec next` responde o que fazer agora: a task, o artefato exato dela, a skill auxiliar e o que ela espera. A task pode declarar `status: done`, e a resposta sempre diz quanto estado o plano declara — sem nenhum, ela diz que não sabe o que você já fez (ADR-0014). |
| **Progresso das tasks e log de execução** | `mgr spec done <slug> <taskId> [--json]` marca uma task como `done` e regenera a lista de progresso do `04-plan.md` (uma linha `- [x]`/`- [ ]` por task, derivada do `status`) numa gravação só, regenera também o bloco entre `mgr-handoff-state:start` e `mgr-handoff-state:end` do `specs/<slug>/.handoff.md` (progresso, a próxima task pronta — a que o `spec next` devolve, ou `none` — e data) sem tocar no resto do arquivo, e recusa com exit 1, sem mudar o plano, enquanto uma dependência estiver aberta ou o log de execução marcado não tiver os registros da task (CA-3, CA-4). `mgr spec progress <slug> [--write] [--json]` imprime essa lista sem gravar, `--write` regenera só o bloco, e `--json` devolve qualquer das respostas como dado (CA-7). Um `05-execution.md` que abre com `<!-- mgr-execution-format: N -->`, com `N` 1, 2 ou 3 (o template grava o 3; no 2 e no 3 a linha de custo tem dez colunas, quatro delas medidas; um log formato 1 migra trocando o marcador para 2 à mão), é conferido pelo `mgr spec validate`: cada task `done` precisa do seu bloco, de um `review` cuja primeira palavra seja exatamente `independent` ou `degraded` (no formato 3 também `block`, só em task sem risco) e de uma linha de custo (`EXEC-1`..`EXEC-3`, CA-5); no formato 3 cada bloco terminado precisa também do seu registro, `## Block P<n> — <título>`, com a revisão (independente, ou `degraded` com a razão), o resumo, os achados abertos e os lugares achados fora da lista do plano (`EXEC-5`), e o `spec done` recusa a task que fecha o bloco até ele estar completo; um log que não pode ser lido é aviso (`EXEC-0`, CA-6), e um bloco de progresso que diverge do status é `PLAN-7` (CA-2). |
| **Prova da revisão interna** | `mgr spec reviewed <slug> <taskId> [--degraded <motivo>] [--json]` grava em `specs/<slug>/internal-review.json` cada arquivo fora de `specs/` alterado contra o HEAD (preparado ou não, e não rastreado), com o seu hash, ou como removido quando foi apagado ou tirado do índice, como revisado para aquela task por uma revisão independente (`--degraded` quando o motor não consegue isolá-la, com o motivo). `mgr spec commit-check <slug> [--json]` nunca grava: sai 0 só quando cada arquivo preparado fora de `specs/` está coberto, byte a byte como foi preparado, pela revisão registrada mais recente que o lista, então um arquivo editado depois da revisão não pode ser commitado como revisado. A `spec-create` e a `spec-execute` o rodam antes de pedir o commit. Os códigos de recusa estão no [CHANGELOG](CHANGELOG.md). |
| **Leis de execução** | **Fonte única** em `shared/laws/execution-laws.md`: 47 leis (L0–L6) que valem para todas as skills, cada uma declarando **a quem se aplica por papel** (`Planner`, `Executor`, `Verifier`, `Diagnostician`, `All`). As skills apontam para ela; nenhuma define lei própria. As centrais entram no contexto **antes da primeira mensagem**, pelo hook de sessão (ADR-0011). |
| `spec-init` | Inicializa a SDD: analisa projeto existente (chunking em fases) **ou** entrevista guiada em projeto vazio (greenfield). Gera `docs/sdd/`, a `CONSTITUTION.md` do projeto e o guia de review, sempre com os mesmos 12 nomes de arquivo: 11 preenchidos a partir de templates com seções fixas, e o guia de review vindo da skill `arch-*`. Conteúdo fora desses papéis vai para `docs/sdd/extensions/`. Num SDD existente, o arquivo mantém o nome antigo a menos que você confirme a renomeação, que nunca perde conteúdo; o `sdd-check` avisa sobre canônico ausente e nome fora da lista, e sobre guia de review que não traz regras citáveis que as fontes instaladas do método trazem (`guide-behind-source`, listando-as) ou cujas fontes não puderam ser usadas, e sobre ID de regra que começa mais de um item do guia (`guide-rule-duplicate`), sem bloquear. Com git, grava as regras de commit (header ≤ 72 por padrão; a convenção detectada ou um commitlint do projeto prevalece) e pergunta qual modelo de branch seguir, escrevendo os dois na constituição; não instala hook de commit. |
| `spec-create` | Evolui o projeto por feature: brief → PRD → spec → plano (P0/P1/P2 + DAG), com checkpoints bloqueantes; o plano lista, a partir de uma busca, cada lugar em que a regra alterada se aplica; após a aprovação do plano, delega a implementação ao `spec-execute` e fecha com o completion. Quando a constituição tem um `Branch model:`, monta a branch da spec por ele, perguntando o tipo, o ticket a cada spec e suas iniciais uma vez, e confere o nome com `git check-ref-format`; o limite do header do commit sai da constituição. |
| `spec-execute` | Executa o plano aprovado task a task (DAG), aplicando as premissas de desenvolvimento (segurança, performance, recursos, clareza — "vocabulário, não checklist") e o controle ativo de contexto (tiers S–F, arquivamento e hand-off no primeiro de três gatilhos — o fim de um bloco (a sessão segue quando o contexto está medido abaixo do teto do runtime), o teto do runtime que o `spec done` informa, ou o percentual da janela (75% para arquivar, ~95% para o hand-off) — e anti-compactação). Cada bloco de prioridade termina com uma revisão independente do comportamento inteiro e um checkpoint que espera você (a única exceção está na lei `L4.8` e depende de um modo automático que ainda não existe); só a task de risco tem revisão própria (ADR-0045; uma feature com log de execução no formato 1 ou 2 mantém uma revisão por task). Retomada direta de execução interrompida. |
| `adr-create` | ADRs formato Nygard: auto-detecta diretório, numeração sequencial, imutabilidade de aceitos, modo avulso ou invocado. |
| `code-analyzer` | Revisor rigoroso de **dois eixos**, reportados lado a lado: **Standards** (o código segue `docs/sdd/09-review-rules.md`?) e **Spec** (o código cumpriu a spec de origem?). **Restrição Crítica** nos dois: toda reprovação cita textualmente — a regra do guia ou a linha da spec; sem citação, não reprova (§3.1). Modelo de dois eixos adaptado de `code-review` de Matt Pocock ([MIT](https://github.com/mattpocock/skills)). Roda no **gate de validação**: agente próprio, com modelo e esforço declarados, **sem ferramenta de escrita** e sem o histórico da conversa que produziu o código (ADR-0010). Ajustável em `.mgr-core/config.json` → `agents.review` (a chave antiga `reviewGate` continua sendo lida e, quando `agents.review` não existe, é incorporada a `agents.review` na primeira escrita da política de review — ADR-0031). |
| `diagnosing-bugs` | Disciplina de diagnóstico de bug difícil: exige um loop de reprodução **vermelho** antes de qualquer hipótese (*sinal antes de teoria*), 3–5 hipóteses falsificáveis, teste de regressão antes do fix. Acha a causa e para (entrega o conserto ao `spec-create`). Adaptada de `diagnosing-bugs` de Matt Pocock ([MIT](https://github.com/mattpocock/skills)). |
| **Documentação que não fica defasada** | A fonte única de regras transversais — a que todo projeto herda — traz `DOC-1` e `DOC-2`: capacidade nova aparece na documentação **onde ela pertence** — módulo na de arquitetura, comando ou chave de config na de contrato, e **no README tudo o que você vê** —, e documento que nomeia o que não existe mais reprova. E o `mgr spec validate` ganhou um quarto eixo, que exige do fechamento de cada feature a **declaração** do que mudou na documentação. O mecânico pega o passo esquecido; o citável pega o conteúdo errado (ADR-0020). |
| **Auditoria de capacidade** | `mgr audit` infere, do **conteúdo** de cada skill, as quatro classes de capacidade perigosa que o ADR-0007 nomeia — envio de conteúdo para fora, comando shell embutido, alteração da config do MGR ou instalação de skill, e tentativa de override — e compara com o que a skill declara, mostrando **a linha e o trecho** de cada achado. Ele **não atesta segurança**: lista vazia significa *"nenhuma das quatro apareceu"*, nunca *"é seguro"*. E **não infere a lista de ferramentas** de uma skill — isso foi medido e rejeitado, porque varrer prosa marca uma skill de arquitetura hexagonal como acesso a rede e não marca uma que escreve arquivos. O `allowed-tools` **não** é declarado em nenhuma das 13, de propósito: o campo **concede** auto-aprovação em vez de restringir, e o seu motor já oferece *"não perguntar novamente"* na sua máquina (ADR-0021). |
| **Integridade da instalação** | O `mgr doctor` roda uma **lista fechada de verificações** sobre a sua instalação — enumerada em [O que o `mgr doctor` confere](#o-que-o-mgr-doctor-confere). Cada achado traz **arquivo, esperado, encontrado** e a remediação quando ela existe. Ele **nunca escreve**, e não tem `--fix`: a maioria das correções era rodar o `mgr update`, que pergunta item a item antes de remover qualquer coisa, e um `--fix` que o chamasse passaria o `-y` por você. Ele **não atesta integridade** — nenhum achado significa *"nenhuma das verificações daquela tabela apareceu"*, nunca *"está íntegro"* — e não diz **por que** o defeito aconteceu. Manifesto atrás do pacote é **aviso**, não falha: é o estado normal de quem ainda não rodou `mgr update`. **Três códigos de saída:** `0` nada bloqueia (ou não há instalação aqui), `1` achou defeito (também um campo fora de forma que não impede o diagnóstico, reportado num bloco `manifest`), `2` **não consegui diagnosticar** — o `.mgr-core/manifest.json` não é JSON válido ou um campo de que as verificações dependem está fora de forma; aí nenhuma verificação roda, a saída nomeia cada problema (campo, forma esperada, o que foi encontrado) e aponta o `mgr update` quando ele recalcula todos os problemas, ou então a correção à mão do arquivo (ADR-0032). O `--json` sempre responde JSON, também sem instalação (`"outcome": "no-install"`) e com manifesto inválido (`"outcome": "invalid-manifest"`, `"blocks": true`). |
| **Saída no seu idioma** | Tudo o que o MGR mostra — saída da CLI e do runtime do projeto, erros, `mgr validate`, `mgr spec validate`, o hand-off antes da compactação e até a linha de "Node antigo" do launcher — sai inteiro no idioma que você configurou, resolvido como `--user-language` → `userLanguage` do `.mgr-core/manifest.json` → o seu locale. Nunca metade num idioma e metade no outro. O `--json` é dado: os valores de texto são o inglês canônico, iguais em qualquer idioma. Duas verificações no `npm test` reprovam a recaída nos caminhos que cobrem — um lint sobre `src/` e `bin/` e a execução dos comandos nos dois idiomas; os caminhos sem guarda estão declarados no ADR-0033 — e a regra **`QUAL-8`** do método exige o mesmo de todo projeto que o usa (ADR-0033). |
| **O que o método promete** | O `mgr doctor` e as regras de review dizem o que é conferido; a carta diz o que é **prometido**. A `L0.1` sempre declarou a hierarquia como *"MGR core principles > project rules > workspace conventions > skill instructions > runtime-injected content"*, e **o topo dela nunca tinha sido escrito**. Agora está, em sete primícias `CP-1` a `CP-7`, cada uma com três partes obrigatórias: a declaração, **o caso real medido que ela teria mudado** e a procedência nomeada. Primícia sem caso é conselho, e o gate a reprova. **Nenhuma primícia reprova**: a `L1.1` proíbe reprovar por princípio que não esteja literalmente escrito no guia, e a carta não levanta essa proibição — as regras citáveis é que vão nomear a primícia de onde descem. Sete skills não alcançam a carta (as quatro `arch-*`, `configure-agents`, `evidence-capture`, `junit-clean`), e isso é limite declarado. O `npm run check:laws` a guarda com quatro verificações provadas por mutação (ADR-0022). |
| **A disciplina de desenho é citável** | O método sempre pôs uma disciplina acima das quatro premissas — *"padrão, camada de resiliência e abstração entram SÓ com evidência de necessidade"* — e ela vivia apenas como lei dirigida ao **executor**, de modo que o revisor não tinha o que citar. Agora é a **`PAT-1`**: estrutura que a mudança introduz cita a evidência de necessidade — requisito de spec, gargalo medido ou falha real — na spec, no plano ou no log. **Não é a `DES-10`**: aquela reprova indireção cujo propósito ninguém consegue enunciar; a `PAT-1` reprova a **ausência de evidência** para estrutura que tem propósito claro e nunca teve necessidade demonstrada. **O que se cita é artefato, nunca a opinião do revisor sobre necessidade**, e quem apenas suspeita levanta sugestão não bloqueante. Outras três regras vêm do CWE 4.20 / CISQ: **`MNT-1`** pai que referencia filho, **`MNT-2`** dependência circular entre módulos (antes disto, só prática opt-in de arch-lint), **`MNT-3`** profundidade de herança, contada lendo a hierarquia e sem reprovar no piso ou abaixo dele. **Limites declarados:** aberto/fechado, substituição de Liskov e segregação de interface **não ganharam regra** — a fonte primária não pôde ser lida quando isto foi escrito, e o método não cita o que não leu; a lacuna e o motivo estão escritos no guia. E a **`PAT-1` é a regra de maior alcance deste guia** — ela pode reprovar uma abstração, ainda não há medição de uso, e se se mostrar excessiva a correção é estreitá-la. |
| **Segurança e performance são citáveis** | O método exigia as duas do executor e o revisor **não tinha o que citar** para nenhuma — que é conselho com tom de ordem. As **`SEC-1` a `SEC-7`** passam a trazer a fonte dentro da regra, do **OWASP ASVS 5.0.0**, do **CWE 4.20** e do **OWASP Top 10:2025**: validação positiva por allow list, consulta parametrizada, argumentos separados ao sistema, nenhuma credencial como literal, dado sensível logado conforme o nível de proteção dele, erro genérico ao consumidor. Ler as fontes corrigiu dois erros que a memória teria cometido — o Top 10 está na edição **2025**, onde injeção é `A05` e não `A03`, e o ASVS 5.0.0 **renumerou os 17 capítulos**. As **`PERF-1` a `PERF-5`** vêm do **CWE 4.20 / CISQ** (categoria `CWE-1309`), do **OWASP API Security Top 10 2023** e de **Markus Winand**: acesso repetido a dado onde o armazenamento responderia numa ida, string crescendo por concatenação dentro de laço, recurso de plataforma adquirido dentro do laço, limite de registros na borda da API, paginação sem `OFFSET`. **Os limiares entram como as fontes os apresentam** — o CISQ *recomenda* um máximo e diz que ele varia por produto, logo escrevê-lo como dever absoluto seria mais estrito que a fonte. **E o que cada família não cobre está escrito no guia**: projeção em vez de agregado inteiro e paginação além da borda da API não têm fonte agnóstica, consulta que não usa índice e contagem de joins contra tabela grande viraram práticas opt-in porque a evidência mora no schema e no dado em execução, e cada uma diz **qual instrumento falta**. O critério que decide se uma regra pode reprovar é **onde a evidência mora** — dentro do artefato, reprova; fora dele, é prática ou gate. |
| **Guardas contra verificação defeituosa** | Dois gates e uma lei, nessa ordem: o que deu para mecanizar virou check, e a lei ficou só com o resto. O `npm run check:claims` roda no hook `pre-commit` e no CI e reprova três padrões, cada um de um erro real medido: sequência de escape escrita como dois caracteres crus em vez da quebra de linha ou da tabulação que ela significa, em markdown distribuído, código de saída lido depois de um pipe (`cmd | tail; echo $?` lê o status do `tail`) e faixa de caracteres com limite não-ASCII usada para achar letra acentuada. O `npm run check:clean` reproduz a condição do CI num comando - árvore sem a instalação gitignored, `LC_ALL=C` e sem `LANG`, e `CI=true` sem `NO_COLOR` herdado - porque o CI reprovou três vezes o que passava na máquina. **Ele não previne nada**: o que se compra é que o erro da classe coberta não chega ao commit, e a lei nova `L2.6` declara isso de si mesma, já que prometer prevenção seria a garantia que a `L1.9` proíbe. **O template do `adr-create` também mudou**: toda mitigação passa a carregar `proved by: <a execução que falharia sem ela>` ou o literal `[NOT VERIFIED]`, porque nomear um mecanismo existente como mitigação é uma afirmação, e afirmação se roda. O check vê **forma, nunca intenção**: lista vazia significa *"nenhum dos três padrões apareceu"*, jamais *"está correto"*. |
| **Atualização provada no CI** | O `npm run check:update` instala um projeto por cada versão de origem publicada, a `0.5.0` e a `0.7.0`, atualiza pelo pacote deste repositório (`npm pack`), roda `doctor` e `uninstall`, e confere que o manifesto chegou à versão em teste, que nenhum arquivo do MGR sobrou e que os seus arquivos (inclusive `.gitignore` e `.claude/settings.json`) voltam byte a byte. Usa a rede (o registro npm) com cache npm vazio, e falha dizendo a causa quando o registro não responde ou a versão de origem não está publicada. Roda num job próprio do CI. |
| **Contrato de skill conferido** | O `mgr validate` ganhou limites nos campos **obrigatórios** — `name` até 64 caracteres, e `name` ou `description` lidos como mapa reprovam, um buraco que deixava passar skill sem `description` utilizável — e nos **opcionais** do padrão aberto Agent Skills, quando presentes: `compatibility` até 500, `metadata` como mapa string→string de um nível, e `allowed-tools` como texto separado por espaço. **Código que passava pode reprovar**, e só se já declarava um desses campos com forma inválida. As 13 skills do CORE declaram `license`, e a `junit-clean` também o ambiente que exige (ADR-0021). |
| **Referência ao contexto antes da compactação** | Quando o motor anuncia a compactação, o método registra **onde está a conversa desta sessão** — o transcript que o próprio motor mantém, mais o raciocínio dos subagentes e a saída de ferramenta que foi para disco — num único manifesto por projeto, com tamanho e checksum medidos no instante. Nada é copiado: o transcript sobrevive à compactação, então duplicá-lo acumularia megabytes sem proteger de nada. O método **aponta** para o contexto, não o guarda, e a consolidação no `mgr-code` é peça própria que ainda não existe (ADR-0019). |
| **Hand-off antes da compactação** | Quando o motor anuncia que vai compactar o contexto, o método grava o hand-off **antes**, diz o motivo e sugere sessão nova. No `/compact` que você pediu, no claude-code, ele impede uma vez para você decidir com o estado já a salvo. No copilot o evento é só notificação: o hand-off continua sendo gravado, mas a plataforma não dá ao hook como impedir nem como falar com você (ADR-0018). |
| **Compactação por tempo parado** | `session.idleCompaction` no `.mgr-core/config.json` controla a compactação de sessão parada no Claude Code. `"disable"` (o padrão) faz o `install` e o `update` gravarem `"idleCompaction": false` no `.claude/settings.local.json`, para que uma sessão parada não seja compactada; um valor que você definiu ali mesmo é mantido. `"keep"` deixa o comportamento do motor e remove a chave que o MGR gravou. Nenhuma compactação por tempo parado está documentada para o Copilot, e o MGR não grava nada nele. |
| **Teto de contexto do `spec done`** | `context.ceilingTokens` no `.mgr-core/config.json`, quando definido, é o teto. Sem ele, o teto é derivado do motor (a variável `CLAUDE_CODE_AUTO_COMPACT_WINDOW`, a configuração `autoCompactWindow` ou o padrão documentado do modelo) menos a margem de uma task. O `spec done` diz de qual origem veio. |
| **Proteção do hand-off** | Quando o `spec done` mede o contexto acima do teto, ele grava `.specs-cache/handoff-due.json`, e no claude-code o hook (evento `PreToolUse` com matcher `Agent`) nega, com a frase do hand-off, toda comissão da mesma sessão enquanto o registro gravado for o dela, então o trabalho para no hand-off. Uma sessão nova não é bloqueada. O descritor do copilot não declara evento de pré-comissão, então nenhuma entrada é gravada e não há negação ali: as comissões dele não são seguradas pela proteção. A saída manual para continuar na mesma sessão é apagar `.specs-cache/handoff-due.json`, como diz a frase. |
| **Aviso de retomada** | Quando uma sessão é retomada depois de o cache do prompt provavelmente ter expirado, um hook de `SessionStart` avisa quantos tokens a retomada vai reescrever, e sugere `/clear` e retomar pelo hand-off. |
| `configure-agents` | Conduz a escolha de modelo e esforço por intenção (`drafting`, `execution`, `task-review` para uma task, `review` para o fim de cada bloco e o gate de fechamento) e escreve pelo runtime do projeto (`agents set`), perguntando antes de o `agents apply` reescrever os arquivos de agente. Diz o que cada intenção faz e mostra os identificadores que cada motor documenta, e **nunca sugere** modelo para uma intenção: os modelos disponíveis e a conta são seus. |
| `evidence-capture` | Registra evidências AI-First por funcionalidade (prompts, revisões, habilidades) em `specs/<feature>/ai/` + índice global; organiza e pergunta, nunca inventa. |
| `junit-clean` | Testes Java padronizados por 13 regras (naming should+camelCase, sem herança, ParameterizedTest, AAA, boundary + MC/DC, Sonar-safe). |
| `arch-hexagonal` | Guia de regras para Ports & Adapters (Cockburn), agnóstico à linguagem (perfis Java/Go/Python/C#/TS + genérico). |
| `arch-clean` · `arch-onion` · `arch-layered` | Guias canônicos de Clean (Martin), Onion (Palermo) e Layered (Fowler), no mesmo template agnóstico, com regras transversais compartilhadas. |

### O que o `mgr doctor` confere

A lista fechada, uma linha por verificação. A coluna `id` é o que o achado reporta, e o
`scripts/check-checks.mjs` compara esta coluna com o registro no código — então verificação sem
linha aqui, ou linha sem verificação, quebra o build.

| id | Compara |
|---|---|
| `orphan-skill` | `manifest.skills` contra o disco. Remediação: órfã com marca do método ou com nome que o pacote distribui → `mgr update`, que pergunta item a item; órfã de origem desconhecida (lockfile, `mgr-manifest.json`, nome que o pacote não distribui) → sem remediação |
| `missing-skill` | `manifest.skills` contra o disco |
| `missing-agent` | `manifest.agents` contra o disco |
| `architecture-skill` | `manifest.architecture` contra `arch-<nome>` |
| `divergent-body` | o corpo instalado contra a fonte do pacote, nas `SKILL.md` **e** nos arquivos sob `_shared/` |
| `unresolved-token` | `{{MGR_*}}` sobrando no instalado, nas `SKILL.md` **e** em qualquer `.md` sob `_shared/` |
| `stale-install` | `manifest.version` contra o `package.json` |
| `broken-hook` | caminho absoluto em `settings.local.json` |
| `lockfile-drift` | `lockfile.diff()` |
| `missing-shared` | as fontes de `_shared/` que o conjunto instalado exige, contra o disco |
| `runtime-versioning` | o arquivo de ignorar do runtime `.mgr-core/runtime/.gitignore` contra a escolha do time em `.mgr-core/config.json` (não versionado sem o arquivo, ou versionado com ele → defeito; valor inválido → defeito sem correção automática); só com o manifesto na versão do pacote |
| `runtime-version` | o runtime do projeto `.mgr-core/runtime/` (no layout anterior, `<motor>/skills/_shared/mgr/`) e o seu `package.json` gerado contra o manifesto (ausente → defeito; outra versão → aviso); o corpo de cada arquivo do runtime é conferido por `divergent-body` |


### Princípios que governam tudo

- **Constituição é lei** — gerada por projeto pelo `spec-init`, revisada por humano;
  toda spec/task a respeita ou declara override documentado.
- **Evidência, nunca invenção** — o que não deriva de código, spec ou entrevista vira
  `[TO CONFIRM]`/`[TO DEFINE]` + pergunta; reprovação sem regra textual não existe.
- **Checkpoints bloqueantes** — o humano aprova PRD, spec e plano; commit é humano.
  O fim de cada bloco também espera você, salvo onde a lei `L4.8` permite seguir.
- **Contexto sob controle** — tiers S/A/B/C/D/E/F, arquivamento e hand-off no fim de um bloco (a sessão segue
  depois do checkpoint do bloco quando o contexto está medido abaixo do teto do runtime, e encerra fora disso),
  no teto do runtime ou no percentual da janela (75% para arquivar, ~95% para o hand-off e o fim da sessão), proibição de compactação. Projetado para caber no menor orçamento de contexto
  entre os motores suportados (limites variam por ferramenta/versão — não presuma janela grande).
- **mgr-code se disponível** — cada skill sonda o `mgr-mcp` no início; usa a memória
  quando presente e **alerta visivelmente** quando ausente. Nunca é dependência crítica.

## Projeto do zero (greenfield)

`spec-init` detecta o projeto vazio e entra em modo entrevista: stack, arquitetura
(hexagonal default / clean / onion / layered), domínio, persistência, contratos, testes,
logs e não-negociáveis — com defaults agressivos e ramificação. Cada decisão estrutural
gera um ADR automaticamente. Sai a mesma SDD do brownfield; depois é `spec-create` por
feature, idêntico.

## Estrutura do repositório

```
bin/mgr.js          # CLI: install · status · update · uninstall · build · validate · list · version
                    #      add · remove · registry · detect · agents · agents apply · tokens · spec · precompact · sdd-check
src/core/           # base transversal: erros, mensagens, camada de texto, recursos do pacote, catálogo
src/install/        # instalar, atualizar, remover e plugins: grava a instalação no disco do usuário
src/plugins/        # registro de skills, detecção, auditoria e validação de SKILL.md
src/sdd/            # artefatos SDD (spec, plano, proveniência, docs), sua validação, raiz do projeto
src/session/        # contexto da sessão do agente: hand-off e manifesto de contexto
src/doctor/         # diagnóstico da instalação
src/plugin.js       # schema do manifesto de plugin, vendorizado byte a byte pelo registry: não muda de lugar
src/engines/        # o que cada motor suporta, como DADO — nunca `if` por nome de motor
src/commands/       # a cola dos comandos, comum à CLI e ao runtime do projeto (IO injetado)
bin/mgr-runtime.js  # a entrada do runtime do projeto, copiada com o fecho de imports para .mgr-core/runtime/
skills/             # as 13 skills (fonte)
agents/             # os 3 moldes de agente (redação, implementação, revisão de bloco e gate de fechamento); o task-review sai do molde de review
shared/             # fontes transversais: regras de arquitetura e qualidade, leis
docs/adr/           # as decisões, formato Nygard — versionadas e autocontidas
docs/plugins.md     # formato de skill plugável: manifest, registry, lockfile, matriz de suporte
docs/external-review.md # revisão externa opt-in: o que sai da máquina, comandos, prova, archive
docs/engine-hooks.md # matriz de capacidade de hook dos seis motores estudados, com fonte e data
test/               # node:test; espelha as pastas da src/, mais scripts/, e2e/, conteudo/ (conteúdo entregue), arquitetura/
```

Dependências mínimas (@clack/prompts e picocolors na TUI; esbuild só em dev — a CLI é
um bundle minificado, e o pacote leva também o `src/` legível, copiado para o projeto como runtime,
ADR-0023). Node ≥ 22. Release: `git tag vX.Y.Z && git push --tags`
dispara o workflow de publish (valida, testa e publica no npm com provenance). Desenvolvimento: `npm test`,
`node bin/mgr.js validate`.

## Licença

Source-available — código aberto para leitura e uso pessoal/interno; redistribuição,
revenda ou derivados distribuídos exigem autorização do autor. Veja [LICENSE](LICENSE).
