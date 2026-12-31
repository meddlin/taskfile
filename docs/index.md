# Taskfile - Docs

## Features

Core Features

- [x] Create todo items
- [x] Mark todo items as done
- [x] Edit a todo item
- [x] Remove todo items

Extra Productivity Features

- [x] Support for "sub-items"
- [x] Support for different lists of todos
    - [x] Ability to rename lists
- [x] Support for viewing "daily snapshots" of todo lists
- [x] Support for priority todo items
    - [x] Show a yellow asterisk (*) in front of them
    - [x] Place them at the top of the list

UI
    - [x] Message bar to show warning/error messages
    - [x] Progress Bar
        - [x] Show a progress bar for the percent completion across *all* todo items.
    - [x] Settings page
        - [x] Ability to set default width x height for window
    - [x] Keyboard focus navigation between sidebar and content (←/→ switch focus, ↑/↓ cycle pages or move selection depending on focus, Tab/Shift+Tab unchanged)

CI/CD

- [x] Run unit tests on every PR
- [] Deploy to NPM (see [docs/deploy.md](./deploy.md))
    - [] Make the project available to install via `npx`

- [x] Native installers: macOS `.pkg`, Debian `.deb`, Windows `.exe` (see [docs/installers.md](./installers.md))
    - [x] Script to build them locally (`npm run installers`)
    - [x] GitHub Action that builds, smoke-tests, and releases them (manual-run only for now; tag trigger disabled to save Actions minutes)
    - [] Code signing / notarization (Apple Developer ID for the `.pkg`; not needed for the self-updating install)

- [x] Self-updating install for macOS/Linux (`install.sh`, no sudo) and in-app updates from Settings
    - [x] Ed25519-signed release manifest verified by the app (`npm run keygen`, `npm run sign-release`)
    - [] First release published with it and the update loop verified (see [docs/first-self-updating-release.md](./first-self-updating-release.md))
    - [] Windows support
    - Ongoing releases: [docs/release-process.md](./release-process.md)

- [x] Dependabot
    - [x] version updates
    - [x] malware alerts
- [x] CodeQL