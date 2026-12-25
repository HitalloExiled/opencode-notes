# opencode-notes

Plugin e skill de **memória de longa duração curada** para o
[OpenCode](https://opencode.ai) (V2). O plugin expõe as operações de memória
como tools tipadas no namespace `notes` — decisões, problemas resolvidos,
configurações e snippets, com ciclo de confiança
(`confirm`/`dispute`/`retract`) e histórico completo de versões — e um painel
lateral (Psychoscript) no app desktop. As tools leem e gravam o SQLite
diretamente (sem CLI externa); o painel fala com o plugin servidor por RPC e
nunca abre o banco. O skill (`skills/notes/SKILL.md`) documenta a camada
completa para os agentes.

O plugin é autocontido: nenhum import de fora do diretório (só
`@opencode/plugin`, `@opencode/schema`, `effect` e `zod`, instalados pelo
próprio `package.json`), e nenhum dado é escrito dentro do repo — o banco vive
em `~/.local/share/opencode/memory/notes.db` (ou `$NOTES_DB`).

## Instalação

```bash
git clone git@github.com:HitalloExiled/opencode-notes.git
cd opencode-notes
npm install
mkdir -p ~/.config/opencode/plugins
ln -sfn "$PWD" ~/.config/opencode/plugins/notes
ln -sfn "$PWD/skills/notes/SKILL.md" ~/.config/opencode/skills/notes/SKILL.md
```

Reinicie o OpenCode (ou aguarde o hot-reload). O plugin não precisa de CLI
externa: ele abre `notes.db` com o `node:sqlite` embutido no runtime
(in-process, síncrono, com FTS5) — no processo Bun das tools e no processo do
servidor da RPC. O painel desktop fala com essa RPC (`opencode.notes`) e nunca
abre o banco. O skill é opcional (o plugin funciona sem ele), mas é ele que
ensina os agentes quando e como registrar notas.

> Pré-publicação: enquanto o plugin não está publicado, o fluxo acima é o
> caminho de instalação. O repo `opencode-tools` consome este projeto como
> **git submodule** em `plugins/notes` e faz os dois symlinks via `setup.sh`
> (que também roda o `npm install` dentro dele).

## O que o plugin faz

1. **Registra fatos duráveis** (`add`) com categoria, tags, autor e scope por
   campo: `scope` (`global`/`all` por padrão, `machine` ou `project`) e, quando
   `scope` for `project`, o array `projects` com um ou mais caminhos absolutos
   (sem espaços; a nota pode estar ligada a vários projetos). O
   formato legado (`Scope:` na primeira linha do conteúdo ou `project:<nome>`
   em `scope`) não é mais aceito. Notas `#problem` são validadas: sem
   Sintoma/Causa/Solução não são salvas.
2. **Ciclo de confiança** — `confirm` re-verifica (a nota continua valendo),
   `dispute` marca como suspeita sem reescrever, `retract` esconde sem apagar;
   `history`/`restore` guardam e recuperam cada versão anterior de
   `update`/`restore`. Nada é deletado.
3. **Busca e inspeção** — `search` (FTS5 quando disponível, senão `LIKE`),
   `view` (nota completa, inclusive retraídas), `doctor` (diagnóstico do
   subsistema).
4. **Painel lateral (desktop)** — escopado ao **projeto da sessão**: mostra
   apenas as notas com aquele projeto em `projects` (globais e de máquina ficam
   para o overlay), com busca, retraídas, categoria e tag, detalhe com revisões
   e as ações (salvar, editar, confirmar, questionar, retirar, fixar). A lista
   é dividida em **Fixadas** e **Outras notas** — sem agrupamento por projeto e
   sem filtro de projeto/escopo. O painel abre pelo comando da paleta
   (`mod+shift+n`), pelo "+" da side region ou pela entrada no menu de projeto
   (`session.location.menu`); o formulário de nova/editar nota é um dialog
   compartilhado com o overlay.
5. **Overlay global** — um dialog em tela cheia com o mesmo corpo do painel
   (mesmos filtros, cartões e agrupamento, sem segunda implementação), mas
   listando todas as notas agrupadas por projeto (fixadas primeiro dentro de
   cada projeto). Abre pelo pill na linha de título da timeline
   (`session.header`, sem contador — a contagem morreu com o pill antigo) e do
   header do próprio overlay abre a tela de configurações de injeção. O overlay
   escolhe o próprio servidor (persistido no store `overlay-server`, sobrevive
   a janelas e reinícios), com fallback para o servidor atual da janela.
6. **Injeta o próprio contexto da camada** — no início da sessão (e de novo se
   o diretório mudar) o plugin publica um bloco `<notes-context>` com as notas
   fixadas (escopo máquina, global e o projeto correspondente; corpo limitado)
   e um índice curto com a contagem por categoria e alguns títulos, para o
   agente saber o que existe sem carregar os corpos. Junto vai a
   `NOTES_ROUTING_RULE`, a regra de roteamento **desta** camada. O bloco é
   renderizado uma vez por sessão e reenviado byte a byte (cache de prefixo);
   o hook `compaction` reenvia o mesmo bloco em cache + a regra, para o request
   de compactação reaproveitar o prefixo em vez de re-prefilar tudo;
   quando uma nota fixada entra ou sai do conjunto injetado da sessão (pin,
   unpin, retirada, mudança de escopo ou mudança de config), o bloco é re-renderizado e o agente
   recebe uma mensagem sintética avisando da mudança. O plugin `memory` não lê
   `notes.db` nem menciona notas.

## Variáveis de ambiente

| Variável | Efeito | Default |
|---|---|---|
| `NOTES_DB` | caminho do banco (útil para trabalho isolado) | `$XDG_DATA_HOME/opencode/memory/notes.db` |

## Configuração de injeção

Os limites de injeção do `<notes-context>` não são env vars: são configurados
na tela global de notas (engrenagem no header do overlay) e salvos na tabela
`note_settings` do banco. Cada sessão resolve a config do seu escopo:

| Config | Efeito | Default |
|---|---|---|
| Notas globais (`inject.global`) | cota de notas fixadas de escopo global/máquina (`0` desliga o grupo) | `12` |
| Notas de projeto (`inject.project`) | cota default de notas fixadas de escopo projeto (`0` desliga o grupo) | `12` |
| Overrides por projeto (`inject.project:<caminho>`) | cota de um projeto específico; o caminho mais específico vence o default | — |
| Títulos do índice (`inject.index`) | quantos títulos o índice lista (`0` desliga) | `6` |
| Tamanho do bloco (`inject.max`) | teto de caracteres do bloco (mínimo `501`) | `6000` |

Mudar a config reflete imediatamente nas sessões abertas: o hook compara a
config resolvida da sessão a cada request e re-renderiza o bloco quando ela
muda; se a mudança faz uma nota entrar ou sair do conjunto injetado, o agente
recebe uma mensagem sintética avisando. O bloco permanece byte-estável entre
requests (o cache de prefixo é preservado — o `compaction` reenvia o mesmo
bloco em cache + a regra).

## Comandos

`/pin <id>` e `/unpin <id>` fixam/desfixam uma nota; o bloco injetado é
recalculado na próxima sessão.

### Nomes e permissões

- **Code Mode:** `tools.notes.add`, `tools.notes.search`, ... (12 tools; grupo
  `notes` no catálogo). `add`, `search`, `pin` e `unpin` são marcados como
  `pinned` no catálogo, então continuam visíveis mesmo quando o orçamento do
  namespace se esgota (o resumo lista primeiro as assinaturas mais curtas).
- **Sessões regulares:** nomes efetivos `notes_add`, `notes_search`, ... — os
  mesmos de antes do refactor de namespace, então as regras de permissão
  existentes (`resource: "notes_add"` etc. no `opencode.jsonc`) continuam
  valendo sem mudança.

Mecânica: `Plugin.define` + `ctx.tool.transform` com `editor.namespace({name:
"notes"})` (só rotula o grupo no catálogo) e, por tool,
`options: { namespace: "notes" }` (é isto que prefixa o nome qualificado no
Code Mode). Schemas de entrada em zod (o `input` do SDK aceita
StandardSchemaV1); cada tool retorna `{content, metadata}`.

### Segurança

- Valores vão como parâmetros SQL (nunca interpolados): o conteúdo da nota não
  é interpretado — aspas, `;`, `$(...)`, emoji e novas linhas ficam literais.
- Nenhum comando destrutivo é exposto: `retract` só esconde (reversível),
  `restore` recupera versões.

## Skill

`skills/notes/SKILL.md` (name `notes`) é o contrato de uso da camada para os
agentes: quando registrar (problemas resolvidos com Sintoma/Causa/Solução —
obrigatório antes de fechar tarefa, decisões, configs, snippets), o ciclo de
confiança (`confirm`/`dispute`/`retract`), o `update` como último recurso com
histórico reversível, convenções (categorias, `scope` + `projects`, tags, autor),
backup do arquivo SQLite e a regra de escrever as notas em inglês. O
`opencode-tools` expõe o skill via symlink
`~/.config/opencode/skills/notes/SKILL.md` (o `setup.sh` faz o link a partir
do submodule).

## Desenvolvimento

```bash
npm install
bun run typecheck        # tsc --noEmit (root *.ts + src/server/**)
bun run typecheck:gui    # tsc -p src/gui/tsconfig.json --noEmit (src/gui/**)
bun run gui:build        # esbuild → gui/dist/init.js (bundle CJS único)
bun test test
```

A GUI é TypeScript em `src/gui/*.ts`, bundleada pelo **esbuild** em
`gui/dist/init.js` (gitignored) — o único compilador do GUI; não há `tsc` emit
nem vite. O painel lê e escreve via RPC `opencode.notes` (o bundle não abre o
banco).
