# Taskfile - Docs

## Features

Work tracking

- [x] The Kanban board is the default view (TUI opens on it; it's the web app's home page)
    - [x] Every task sits in a column: Backlog, To-do, In progress or Done
    - [x] Card detail view: title, description, column, priority and a sub-item checklist
- [x] Tasks have a title and a multi-line description

Core Features

- [x] Create todo items
- [x] Mark todo items as done
- [x] Edit a todo item
- [x] Remove todo items

Extra Productivity Features

- [x] Support for "sub-items" (a checklist on each card)
- [x] Support for viewing "daily snapshots" of tasks
- [x] Support for priority todo items
    - [x] Show a yellow asterisk (*) in front of them
    - [x] Place them at the top of the list

Removed for now (the board replaced them)

- Todo lists: several named lists, renaming and deleting them, the per-list checklist view, and the
  board's list filter and list picker. Databases keep their lists table, so nothing is lost: every
  task shows on the board, and old snapshots still show the lists they captured.

UI
    - [x] Message bar to show warning/error messages
    - [x] Progress Bar
        - [x] Show a progress bar for the percent completion across *all* todo items.
    - [x] Settings page
        - [x] Ability to set default width x height for window
    - [x] Keyboard focus navigation between sidebar and content (←/→ switch focus, ↑/↓ cycle pages or move selection depending on focus, Tab/Shift+Tab unchanged)

CI/CD

- [x] Run unit tests on every PR
- [x] Deploy to NPM (see [docs/deploy.md](./deploy.md))
    - [x] Make the project available to install via `npx` (`npx @rushinglabs/taskfile`)

- [x] Native installers: macOS `.pkg`, Debian `.deb`, Windows `.exe` (see [docs/installers.md](./installers.md))
    - [x] Script to build them locally (`npm run installers`)
    - [x] GitHub Action that builds, smoke-tests, and releases them (manual-run only for now; tag trigger disabled to save Actions minutes)
    - [] Code signing / notarization

- [x] Desktop app (Electron, `apps/desktop`): see [docs/desktop.md](./desktop.md)
    - [x] Tag-driven macOS release (`desktop-v*`) with a manual approval before publishing (see [docs/desktop-release.md](./desktop-release.md))
    - [x] Over-the-air updates from GitHub Releases, normal and pre-release, from Settings (see [docs/desktop-updates.md](./desktop-updates.md))
    - [] First signed release (needs the Apple credentials and GitHub environments from that doc)

- [x] Dependabot
    - [x] version updates
    - [x] malware alerts
- [x] Opengrep (`.github/workflows/opengrep.yml`)