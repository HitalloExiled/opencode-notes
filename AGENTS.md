# AGENTS.md — working on `opencode-notes`

Agent-facing operating notes: how to build, typecheck and test the plugin.
Read `README.md` for product docs and `skills/notes/SKILL.md` for the notes
data model. This file is about *working in the repo*.

## What this is

`opencode-notes` is a self-contained OpenCode (V2) plugin:

- **Tools** — curated long-term memory under the `notes` namespace
  (`notes.add`, `notes.search`, `notes.confirm`, …). Defined in `notes.ts`,
  registered in `index.ts`.
- **GUI** — a Psychoscript side panel (`./gui-experimental`): a single CJS
  bundle (`gui/dist/init.js`) built by **esbuild** from `src/gui/*.ts`. The
  window registers a side panel, a palette command (`mod+shift+n`), a
  fullscreen overlay dialog, the add/edit form dialog, the injection-settings
  dialog and two slots (the location-menu entry, the sidebar section entry); it talks to
  the server plugin's `opencode.notes` RPC and never opens the DB.
- **Skill** — `skills/notes/SKILL.md` (optional; teaches agents when/how to
  record notes).

Everything reads/writes a single SQLite DB **directly** via `node:sqlite`
(in-process, synchronous, FTS5) — in the server process only (tools and RPC
handlers). There is **no external CLI**.

## Repo layout

```
index.ts                 registers the notes.* tools (Plugin.define + ctx.tool.transform),
                         the <notes-context> hook, the RPC service and the /pin, /unpin commands
notes.ts                 tool definitions (add/update/search/confirm/dispute/retract/
                         history/restore/view/pin/unpin/doctor)
commands.ts              /pin and /unpin slash commands (notes-only)
src/server/              server code — consumed by Bun as TypeScript (no build)
  contract.ts            the opencode.notes RPC contract (types + Schema)
  api.ts                 row-to-contract mapping for the RPC handlers
  rpc.ts                 server RPC handlers
  inject.ts              <notes-context> session injection, NOTES_ROUTING_RULE,
                         and the pinned-change notice (session.synthetic)
  store.ts               SHARED data layer: node:sqlite, schema v10, migrations, FTS5.
                         Used by BOTH the tools and the RPC handlers. DB path + all SQL live here.
src/gui/                 GUI TypeScript SOURCES — esbuild compiles; the loader
                         never sees these (outside the psychoscript folder)
  init.ts                ./gui-experimental entry → defineWindow (ESM + module.exports)
  body.ts                the shared UI body (panel + overlay: filters, cards, actions, listing)
  form.ts                the add/edit form dialog (shared by both surfaces)
  settings.ts            the injection-settings dialog
  rpc.ts                 Server.RpcAsync client (rpcId opencode.notes)
  filters.ts             pure filter/display logic (no host deps)
  types.d.ts             ambient contract declarations
  tsconfig.json          typecheck:gui config (module Preserve + Bundler)
  package.json           { "type": "commonjs" } — esbuild classifies the GUI as CJS
gui/                     Psychoscript folder — the loader sees ONLY this
  plugin.toml            manifest (contract 1.21, entry dist/init.js, store overlay-server)
  dist/init.js           BUILT CJS bundle (gitignored) — the only JS the loader loads
  locales/br.json        PT-BR copy
  locales/en.json        EN-US copy (fallback)
test/                    bun tests
```

## Hard rules (do not violate)

These are standing constraints, not suggestions:

- **UI copy is PT-BR; code is English.** Every visible string lives in
  `gui/locales/br.json` + `gui/locales/en.json` and is read through `I18n.T`.
- **Every message the plugin displays — UI copy, toasts and synthetic/session
  messages — must exist in PT-BR and EN-US, with EN-US as the fallback.** This
  covers product strings only; agent chat replies follow the user's language
  and are not duplicated per locale. Code and identifiers stay English. Never
  hardcode a displayed string in a single language.
- **Never read OpenCode's `opencode.db` directly.** The GUI sources app data
  (the project list) from the official server APIs only (`Server.RequestAsync`
  against `/api/project`) — raw DB reads are unreliable.
- **The GUI never opens notes.db.** All GUI data goes through the server
  plugin's RPC (`opencode.notes`); the DB is opened in the server process only.
- **Do not write data inside the repo.** All DB writes go to `notes.db` (see
  "Live paths").
- **One notes UI, two surfaces.** `createNotesBody` (`src/gui/body.ts`) owns
  load, filters, cards, actions, pagination and the grouped listing; the panel
  and the overlay only differ in mode and data origin (the overlay binds its
  own persisted server, the panel the routed session's). Never duplicate
  filter/list/card logic in the dialogs: the form and settings are separate
  contributions, not a second listing. Panel-only affordances are the
  "current project" toggle and attaching a note to the composer.
- **The panel is scoped to the routed project.** It lists only notes with
  `scope === "project"` whose `projects` include the session's project path;
  global/machine notes live in the global overlay. The panel therefore has no
  project or scope filter (search, pinned-only, category, tag and retracted
  remain).
- **The notes list is ordered, and sections come from the page.** `orderNotes`
  (pure, in `src/gui/filters.ts`) sorts the global overlay by project (pinned
  first inside each, others last) and the panel by pinned/recency;
  `sectionKeyOf` gives the header key. The renderer paginates the ordered list
  and opens a header when the key changes between two consecutive items, so
  pagination and sections never disagree. A multi-project note belongs to its
  first path only, so it never repeats.
- **The location-menu entry is a slot, not a counter pill.** The entry
  (`session.location.menu` slot) shows no counter — the count machinery died
  with the old titlebar pill. The sidebar section entry (`sidebar.section` slot)
  opens the overlay and also carries no counter. (`sidebar.header` renders a
  single entry on the host — measured on desktop 2.6.7 — so plugin entries live
  in the section group.)
- **Tool descriptions fit the Code Mode catalog budget.** The catalog truncates
  a description around 119 characters, so keep it ≤110 with the load-bearing
  sentence first; parameter descriptions stay ≤6 words.
  `test/descriptions.test.ts` enforces both.
- **Multi-project model:** plain-FK join tables (`note_projects`,
  `note_revision_projects`), **no `ON DELETE CASCADE`**. On delete, drop the
  join children **before** the parent (in this build `foreign_keys` defaults ON).
- **Scope invariant:** when `scope !== "project"`, the note's project refs are
  cleared (revision snapshots keep their historical set).
- **Schema is v10.** Migrations are idempotent and run inside a transaction
  (a failure never leaves the DB half-migrated). `PRAGMA user_version` tracks
  the version. Never hand-edit `notes.db` schema; add a new `MIGRATION_0NN`
  and bump `SCHEMA_VERSION`.

## GUI contract (Psychoscript)

The GUI sources are **ESM** (`src/gui/*.ts`) with typed named imports, bundled
by esbuild into the single CJS `gui/dist/init.js` the Psychoscript VM loads.
The entry keeps the contract shape — it ends with `module.exports =
defineWindow(...)`: the host reads `module.exports` directly (`verify_module_half`
reads `module.exports.__half`, with no `.default` unwrap — an `export default`
entry breaks the load). Host modules are named imports (external in the bundle
→ bare `require`, no interop wrapper). The view/input types are ambient
(`src/gui/types.d.ts` + `@opencode/plugin/gui-experimental/opencode.d.ts`),
mirrored from the server contract so the bundle stays self-contained — the GUI
never imports `src/server/contract.ts` (it pulls `effect` + `@opencode/schema`,
which the VM lacks).

The GUI has **no `opencode-shared` dependency**: the Psychoscript contract has
no DOM access, so the Solid kit (ScrollNav, MultiSelect, shared states) does
not apply here — the combo popovers are custom `renderComboPopover` content and
scrolling uses `ui.virtualList` windowing.

Non-negotiables:

- only theme tokens (`Color` semantic tokens); no raw hex.
- controls from the named `ui.*` imports; never a text action in a raw element.
- every visible string in `gui/locales/br.json` + `gui/locales/en.json` (PT-BR +
  EN-US fallback), read through `I18n.T` with named `{{arg}}` placeholders.
- named imports shadow nothing: a parameter or local named like an imported
  builder (`row`, `col`, `text`, …) HIDES the import — rename the parameter
  (this bit during the port: `overrides.map((o, row) => row(...))`).

## Build / typecheck / test

Run from the plugin directory (`plugins/notes/`):

```bash
npm install                    # once
bun run typecheck                # tsc --noEmit → root *.ts + src/server/**
bun run typecheck:gui            # tsc -p src/gui/tsconfig.json --noEmit → src/gui/**
bun run gui:build                # esbuild bundle → gui/dist/init.js (single CJS file)
bun test test
```

`gui:build` runs `rm -rf gui/dist && esbuild src/gui/init.ts --bundle --platform=node
--format=cjs --target=es2022 --outfile=gui/dist/init.js --external:@opencode/plugin
--external:@opencode/ui --log-level=warning`. esbuild is the only GUI compiler —
there is no `tsc` emit and no vite. The plugin tsconfig `include`s the root
`*.ts` and `src/server/**` only — the server typecheck must not pull the GUI
sources, which need the contract ambient declarations. `src/gui/package.json`
(`{ "type": "commonjs" }`) makes esbuild classify the GUI sources as CJS so
`module.exports` is the real global.

`bun test test` runs the plugin's own tests; from the parent `opencode-tools/`
run `bun test plugins/notes/test` (the parent's `test` script runs all plugins).

Tests (7 files, ~147 tests):

- `test/store.test.ts` — the data layer (CRUD, schema, migrations, FK order).
- `test/filters.test.ts` — pure `src/gui/filters.ts` logic; reaches the GUI
  module through `require` (the server typecheck never pulls the GUI sources,
  so the shapes are mirrored locally).
- `test/notes.test.ts` — the tool layer.
- `test/rpc.test.ts` — the RPC handlers over a throwaway DB.
- `test/doctor.test.ts` — the doctor diagnostics.
- `test/inject.test.ts` — the `<notes-context>` injection contract.
- `test/descriptions.test.ts` — the tool-description budget.

No e2e. Keep new UI logic in pure, testable functions (`src/gui/filters.ts`
pattern).

## Hot reload (the dev loop)

The running OpenCode service watches this plugin. The GUI sources live in
`src/gui/`, OUTSIDE the psychoscript folder (`gui/`), so editing them does NOT
trigger a reload — only the rebuilt bundle (`gui/dist/init.js`) does. The loop:

```
edit src/gui/*.ts  →  bun run typecheck:gui  →  bun run gui:build  →  service reloads the bundle
```

Confirm in `~/.local/share/opencode/log/opencode.log`:
- `"loading plugin" ... plugins/notes` = reloaded OK.
- Any `level=ERROR`/`WARN` after the rebuild = something broke — read it.

The server half (`index.ts`/root `*.ts`/`src/server/**`) needs a service
restart to pick up changes. Changing the GUI entry structure (`plugin.toml`
`entry`, the bundle layout) needs a **desktop restart** — hot-reload and the
trust dialog do not pick up a new entry.

## Validating in the desktop

The desktop + devtools is an acceptance and timing tool, not a logic-verification
tool. The full procedure and the when-worth-it rule live in the parent repo
(`README.md` § "Subir o OpenCode desktop para validar UI"; `AGENTS.md` §
"Validating plugin UI in the OpenCode desktop"). Worth the setup when the change
is temporal/live or touches the plugin ↔ app-shell integration (panel
registration, palette, slots, pills, dialogs); for notes CRUD, injection and
compaction contract logic the test suite proves the behavior faster. Remember:
panels open from the command palette (`Ctrl+K`) or the side-region "+", never
from the session "More options" menu, and synthetic key events do not fire the
app keymap.

## Git workflow (two-part)

`plugins/notes` is a **git submodule** (its own repo, `opencode-notes`); the
parent `opencode-tools` tracks the pointer.

Never commit on `main`: `git switch -c <type>/<slug>` from an up-to-date `main`,
commit on the branch, and merge only after the user approves (`git merge
--no-ff`). Delete the branch once merged (local and `origin`) — no dead branches.

1. Commit on the **submodule** branch first (`plugins/notes`, origin
   `opencode-notes`).
2. On approval, merge/push `main` here, delete the branch; then bump the pointer
   on a **parent** branch (`git add plugins/notes`), re-pointing at this repo's
   new `main` tip, and merge/push the parent last.

Stable milestones are tagged as `v0.*.*` (annotated, pushed to `opencode-notes`).
See `git tag -l`.

## Live paths (debugging)

| Thing | Path |
|---|---|
| Notes DB | `~/.local/share/opencode/memory/notes.db` (override: `$NOTES_DB`) |
| OpenCode DB (sessions/projects) | `~/.local/share/opencode/opencode.db` — **context only, do NOT read directly** |
| OpenCode log | `~/.local/share/opencode/log/opencode.log` |
| Plugin install (symlink) | `~/.config/opencode/plugins/notes` → this repo |
| Skill symlink | `~/.config/opencode/skills/notes/SKILL.md` |

Point `$NOTES_DB` at a throwaway file to exercise the DB without touching the
real one.

## Quick checklist for a change

1. Edit the code (keep UI strings in `gui/locales/*.json`; keep logic testable).
2. `bun run typecheck:gui` (and `bun run typecheck` if you touched tools/server).
3. `bun run gui:build` if you touched the GUI.
4. Confirm a clean reload in the opencode log.
5. Run `bun test plugins/notes/test` from the parent if logic/DB changed.
6. Commit on a submodule branch, bump the pointer on a parent branch; merge both
   only after the user approves, deleting each branch.