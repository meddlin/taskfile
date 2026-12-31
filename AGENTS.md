# Repository Guidelines

## Project Structure & Module Organization

This is an npm-workspaces monorepo: `apps/cli` is the command-line/TUI task manager
(`@rushinglabs/taskfile`, published to npm and packaged as native installers), `apps/web` is a
minimal web version (`@taskfile/web`: TanStack Start, Tailwind, shadcn/ui, SQLite via `node:sqlite`)
and `apps/desktop` is the Electron app that wraps the web app (`@taskfile/desktop`).
All paths below that start with `src/` or `scripts/` are relative to `apps/cli`. Run `npm install`,
`npm test` and `npm run build` from the repository root; they cover every workspace. The lockfile and
`LICENSE` live at the root.

The web app keeps its own store (`apps/web/src/server/store.ts`) with the same table layout as the
CLI's, so both can open one database file. `TASKFILE_DB` selects the file (default `~/.taskfile/tasks.db`) and wins over everything; otherwise the Settings page's choice (saved in `settings.json`, see `data-location.ts`), then `TASKFILE_DATA_DIR/tasks.db`.
Ports are never hardcoded: set `PORT` to choose one, otherwise a free port is picked (dev server:
`vite.config.ts`; production: `server.mjs`). `apps/web/Dockerfile` (build from the repo root) and
`docker-compose.yml` run it locally with `/data` bind-mounted from `./taskfile-data` (or `TASKFILE_DATA_DIR`) so tasks persist on the host; the host port comes from `TASKFILE_PORT` or Docker picks a free one.
8080 is only the container's internal port; `listen-message.mjs` makes the startup log print the host URL instead (compose passes `TASKFILE_PORT` in as `TASKFILE_PUBLISHED_PORT`).

The web app's home page (`apps/web/src/routes/index.tsx`) is the board: `?task=` opens a card's
detail drawer (`src/components/task-drawer.tsx`), where the title and description save on blur or
Ctrl/Cmd+Enter. `/board` and `/lists` (the removed list view) redirect to `/` for old links.

The web app's `/settings` page (`apps/web/src/routes/settings.tsx`) sets the color scheme and page
background and lets you move the database (`changeDataLocation` in `src/server/db.ts` copies it to a new file) and shows where it lives. Both preferences are per-browser (`localStorage`, applied
before first paint by inline init scripts: `src/lib/theme.ts`, `src/lib/background.ts`). Backgrounds are
CSS in `src/styles.css`, keyed by `html[data-background]` and reused as `.backdrop-*` for the previews;
add one by extending `BACKGROUND_OPTIONS` and adding a light and dark rule there. The board plays a soft
click when a card lands in another column (`src/lib/sound.ts`, synthesised with Web Audio, no audio files);
the Settings page's sound switch turns it off, also per-browser in `localStorage`. The database path
comes from `src/server/data-location.ts` (`TASKFILE_DB` or the default).

The desktop app (`apps/desktop`, see `docs/desktop.md`) runs the web app's production server inside
Electron's main process on a loopback port the OS picks, guarded by a per-launch token
(`src/main/guard.ts`), and loads it in a sandboxed `BrowserWindow`. `scripts/build.mjs` bundles that
server and its dependencies into `dist/main.mjs`, so it needs `npm run build -w @taskfile/web` first;
the root `workspaces` array is ordered cli, web, desktop for that reason (keep it). Electron is pinned
to an exact version because electron-builder cannot resolve a range in a hoisted workspace. Releases
are tag-driven (`desktop-v*`, `.github/workflows/release-desktop.yml`): build and sign on macOS in the
`release` environment, then the `publish` job waits for approval in `release-publish` before it creates
the GitHub Release. Setup and steps: `docs/desktop-release.md`.
Over-the-air updates (`docs/desktop-updates.md`) use `electron-updater` driven by `src/main/updates.ts`; because
the repo also holds CLI releases, `src/main/releaseFeed.ts` picks the newest `desktop-v*` GitHub release itself
(pre-releases only when the user opts in) and every release must carry its `*-mac.yml` feed and blockmaps. The
Settings page's updates section talks to the main process through `window.taskfileDesktop` (preload) and the
shared contract in `apps/web/src/lib/desktop-updates.ts`.

The CLI is a small TypeScript command-line task manager. `src/index.ts` defines the
Commander CLI and routes subcommands. Command handlers live in `src/commands/` (`add.ts`, `board.ts`,
`show.ts`, `edit.ts`, `status.ts` and `remove.ts`), while `src/store.ts` owns the SQLite persistence layer and shared `Task` type.
Tests are colocated with their subjects as `*.test.ts`/`*.test.tsx`. TypeScript builds into the
ignored `dist/` directory. The CLI stores runtime data outside the repository at
`~/.taskfile/tasks.db`; do not commit local databases or generated output.

Running `taskfile` with no subcommand launches an interactive TUI (falls back to `--help` output if
stdin isn't a TTY). It opens on the board page; the sidebar has just Board and Settings. The TUI lives
in `src/tui/` (`index.tsx` entry, `App.tsx` page/focus state and global keys, `BoardPage.tsx`,
`SettingsPage.tsx`) and is built with Ink/React — this
is why the project is `"type": "module"` with `NodeNext` module resolution (Ink v4+ is ESM-only) and
why relative imports need explicit `.js` extensions. TUI code calls `store.ts` functions directly
rather than the `commands/*.ts` wrappers, since those `console.log`/`console.error`, which would
corrupt Ink's full-screen render.

The app is a personal work tracker that works entirely from a Kanban board. Todo lists (several
named lists, the per-list checklist view, the board's list filter and picker) were removed for now.
The `lists` table and `tasks.listId` column stay so older databases and builds keep working: new
tasks go into their parent's list, or the first list, and the CLI's daily snapshots still group what
they captured by list (`loadLists`/`loadTasks` in the CLI store exist only for that). `Task` has no
`listId` in either app.
Every task has a title (the `text` column, kept for compatibility), a `description` and a `status`:
one of `backlog`, `todo`, `in-progress`, `done` (`src/board.ts` holds them and their parsing,
grouping and stepping helpers; `apps/web/src/server/board.ts` is a copy, keep them in sync). The status
is never null: both stores' `ensureSchema` files any task without one by its checkbox on every open,
which also covers tasks written by older builds sharing the file. The `done` column and the done
checkbox are kept in sync by `setStatus` and `toggleTask`. Board cards are top-level tasks and typed
cards (below); plain sub-items appear as a checklist on their parent's card (`groupByStatus`,
`subTaskProgress`, via `isCard`/`isChecklistItemOf` in `hierarchy.ts`).
CLI: `add <title> [-d text]`, `show <id>`, `edit <id> [--title] [--description]`,
`status <id> <status>`, `board`, `remove <id>`. TUI board page (`BoardPage.tsx`): `[`/`]` pick a column,
`,`/`.` move a card, `a` opens the new-card form for the selected column, `d` deletes,
`enter` opens the card detail (description, sub-items: `space` toggles, `s` adds, `x` deletes) and `e`
edits. Each column (`BoardColumn.tsx`) measures its free rows and draws only the cards that fit around the
selected one (`columnWindow.ts`), with a `↑3 ↓12 more` line when some are hidden.
The card detail (`CardDetail.tsx`) does the same when it is taller than the frame: the description, child
cards and sub-items share the free rows (`shareRows.ts`) and the sub-items scroll to the selected one.
The edit form (`EditTaskModal.tsx`) has a multi-line description field (`MultilineInput.tsx`,
pure editing logic in `textEditing.ts`): Enter adds a line break there, Tab changes field, Ctrl+S saves.

Cards can be typed as an epic, story or issue (`tasks.type`, null for plain tasks; types and
helpers in `hierarchy.ts`, mirrored in `apps/cli/src` and `apps/web/src/server`). The hierarchy
reuses `parentId`: a story may sit under an epic and an issue under a story, and typed children are
cards of their own rather than checklist items. The sub-item rules apply at every level (no
completing or deleting a parent with open children; reopening a child reopens its ancestors), and
any card, typed or not, can have a checklist. Typed cards are created with `addCard` (in both
stores): pick the type, optionally a parent, and the card lands in the selected column. Web: the type picker and parent select in the board's add box ("task" makes a plain
task, as before). TUI: `a` opens `NewCardModal.tsx` (Tab/↑/↓ between fields, ←/→ to change type
or parent); with an epic selected it starts as a story under it, with a story selected as an
issue under it, otherwise as a plain task. The card detail lists an epic's stories or a story's
issues. The plain `board` command labels cards but can't create them.

The Settings page can set a background image (PNG path, `src/tui/backgroundImage.ts`). `tui/index.tsx`
probes the terminal for the kitty graphics protocol before rendering; if supported, the image is
placed under the text (`z=-1`) by `BackgroundLayer.tsx`, otherwise a dimmed half-block (`▀`)
backdrop is drawn in the frame's empty space and a warning is shown.

Native installers (macOS `.pkg`, Debian `.deb`, Windows `.exe`) are built by `scripts/installers/`
(run `npm run installers`, output in the ignored `release/` directory) and, optionally, by
`.github/workflows/release-installers.yml` (manual-dispatch only for now; the tag trigger is
commented out to save Actions minutes). Releases are currently built and uploaded by hand — see
`docs/installers.md`.

The code is also on a self-hosted GitLab (`meddlin/taskfile`), whose `.gitlab-ci.yml` mirrors the
GitHub workflows: Linux Docker runner for build, tests, Opengrep and the `.deb`; the Mac shell runner
only for macOS builds (desktop package, `.pkg`). Releases stay on GitHub. When you change a workflow
in `.github/workflows`, make the same change in `.gitlab-ci.yml`; its header lists what isn't ported.

## Build, Test, and Development Commands

- `npm install` installs dependencies from `package-lock.json`; use Node.js 22.5 or newer.
- `npm run dev -- board` runs the TypeScript entry point directly with `ts-node`. Replace `board` with commands such as `add "Buy milk"` or `remove 1`.
- `npm run build` compiles production JavaScript into `dist/` using `tsc`.
- `node dist/index.js board` exercises the compiled CLI as users will receive it.
- `npm test` runs the complete Vitest suite once.

## Coding Style & Naming Conventions

Follow the existing TypeScript style: two-space indentation, double-quoted strings, semicolons, and
explicit return types for exported functions. Keep filenames and command names lowercase; use
`camelCase` for functions and variables and `PascalCase` for interfaces such as `Task`. Preserve
strict TypeScript compatibility. No formatter or linter is configured, so match neighboring code and
run the compiler before submitting changes.

## Testing Guidelines

Use Vitest with `describe`, `it`, and `expect`. Name tests `<module>.test.ts` and place them beside
the implementation. Tests that touch persistence must redirect `process.env.HOME` to a temporary
directory and clean it up in `afterEach`; never write to a developer's real `~/.taskfile`. Cover
both successful output and failure behavior, including `process.exitCode`. Run `npm test` and `npm
run build` before opening a pull request.

## Commit & Pull Request Guidelines

Recent commits use short, imperative summaries such as `Store tasks in a local SQLite database`.
Keep each commit focused and avoid committing `dist/`, `node_modules/`, or local task data. Pull
requests should explain the user-visible behavior, summarize implementation and tests, and link
relevant issues. Include terminal output examples when CLI messages or command syntax changes;
screenshots are generally unnecessary for this text-only application.


## Engineering Standards

### Testing

- Every new feature needs to have unit tests to accompany it. Tests should be meaningful, not slop.
- Consider when to create unit tests, regression tests, and integration tests.
- End-to-end testing should be reserved for large features in the application.

## Secure Coding

- GitHub Actions should be written using pinned commit SHAs. Use this convention to pin the actions to commit SHAs: 
<action>@<commit-sha> # <version>

### Writing Tests

Focus on meaningful unit tests, not slop. Focus on fewer tests that fit an explicit purpose rather
than tests for the sake of blind code coverage.

Integration tests need to be clearly documented.
