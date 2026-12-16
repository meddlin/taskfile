# Taskfile

A personal work tracker: a small Kanban board (Backlog, To-do, In progress, Done) for your own work,
in the terminal, the browser or a desktop app. Every task has a title and a description, and can
have a checklist of sub-items. Runnable via `npx`.

## Install

Download the installer for your platform from the
[latest release](https://github.com/meddlin/taskfile/releases/latest) — no Node.js required:

- **macOS**: `taskfile-<version>-macos-arm64.pkg` (Apple Silicon) or `…-macos-x64.pkg` (Intel)
- **Debian/Ubuntu**: `sudo apt install ./taskfile_<version>_amd64.deb` (or `_arm64.deb`)
- **Windows**: `taskfile-<version>-windows-x64-setup.exe`

Then run `taskfile`. Details, uninstall steps, and how to build installers yourself are in
[docs/installers.md](docs/installers.md). Or use npm, below.

## Usage

Run `taskfile` with no arguments to open the interactive board. Or use the commands:

```bash
npx @rushinglabs/taskfile add "Fix login timeout" -d "Users get logged out after 5 minutes idle."
npx @rushinglabs/taskfile board              # every column and its cards
npx @rushinglabs/taskfile status 1 in-progress
npx @rushinglabs/taskfile show 1             # title, column, description, sub-items
npx @rushinglabs/taskfile edit 1 --description "Repro: idle for 5 minutes, then refresh."
npx @rushinglabs/taskfile list               # the first list as a checklist
npx @rushinglabs/taskfile remove 1
```

## Web app

`apps/web` is a minimal web version (TanStack Start, Tailwind, shadcn/ui, SQLite). This repo is an
npm-workspaces monorepo: the CLI lives in `apps/cli`, the web app in `apps/web` and the Electron
desktop app in `apps/desktop`.

```bash
npm install
npm run dev:web          # starts on a free port (printed at startup); PORT=4321 npm run dev:web to choose
```

### Run with Docker Compose

Requires Docker with the Compose plugin. Run these from the repository root (the image is built from
there using `apps/web/Dockerfile`).

1. Start the app, choosing a host port with `TASKFILE_PORT`:

   ```bash
   TASKFILE_PORT=4321 docker compose up --build
   ```

   Then open <http://127.0.0.1:4321>. The port is bound to `127.0.0.1` (IPv4 loopback), so it is only
   reachable from your machine; use that address rather than `localhost`, which some browsers resolve
   to IPv6 `::1` first. `8080` in the container's log is the port *inside* the container, not one you
   can open.

2. Or omit `TASKFILE_PORT` and let Docker pick a free port, then look it up:

   ```bash
   docker compose up --build
   docker compose port web 8080
   ```

   Open the address it prints (e.g. `127.0.0.1:53211`).

3. Add `-d` to run in the background, and stop it with:

   ```bash
   docker compose down
   ```

Data is stored in the `taskfile-data` Docker volume, so it survives restarts. `docker compose down`
keeps it; `docker compose down -v` deletes it.

Locally the web app uses the same database as the CLI (`~/.taskfile/tasks.db`); override with `TASKFILE_DB`.

## Desktop app

`apps/desktop` is an Electron app: the web app in a native window, on the same database as the CLI.
Build and develop it with the commands in [docs/desktop.md](docs/desktop.md); releases (signed,
notarized, approved by hand before they are published) are described in
[docs/desktop-release.md](docs/desktop-release.md).

```bash
npm run dev:desktop
```

## Development

```bash
npm install
```

### Running commands against the dev instance

There are a few ways to run the CLI locally while developing, without publishing anything.

**Option 1: `ts-node` (no build step)**

Runs the TypeScript source directly — fastest way to iterate:

```bash
npm run dev -- add "Buy milk"
npm run dev -- list
npm run dev -- remove 1
```

This starts the TUI via the development build.
```bash
npm run dev --
```

**Option 2: build once, run compiled output**

Matches what actually ships:

```bash
npm run build
node dist/index.js add "Buy milk"
node dist/index.js list
node dist/index.js remove 1
```

**Option 3: `npm link` (test the real `taskfile` command)**

Simulates installing the package globally, so you can run it as `taskfile` from anywhere, the same way `npx` would invoke it:

```bash
npm run build
npm link
taskfile add "Buy milk"
taskfile list
```

When you're done, remove the link with:

```bash
npm unlink -g @rushinglabs/taskfile
```

Tasks are stored at `~/.taskfile/tasks.db` regardless of which option you use.

### Running tests

```bash
npm test
```
