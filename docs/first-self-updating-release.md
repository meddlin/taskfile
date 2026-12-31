# First release with self-updating installs

A step-by-step runbook for getting from the current state of the repo to the first published
release that uses the per-user, self-updating install, and proving that the update loop works.
You only do this once. For every release after it, use [release-process.md](./release-process.md).

Background on what's being shipped is in [installers.md](./installers.md#self-updating-install). The
short version: the app lives under `~/.local/share/taskfile/versions/<v>/`, a `current` symlink
points at the active version, and *Settings → Check for updates* downloads a new version, verifies
it against an ed25519-signed manifest, and flips the symlink. No `sudo` anywhere.

## Where things stand today

- All the code is written and tested but **uncommitted**, on the branch
  `claude/over-the-air-updates-18ea1f` (in the worktree you're reading this from).
- `src/signing.ts` has an **empty** public key (`RELEASE_PUBLIC_KEY = ""`). Until you generate a
  key (step 1), a build of the app refuses to install any update, on purpose.
- The latest published version is `0.2.2`. No machine has the self-updating layout yet, so nothing
  can update itself until a release containing this code is published *and* installed through
  `install.sh`.
- The release is therefore a two-stage proof: **0.3.0** is the first release that *can* update;
  **0.3.1** is the first release that *does* (step 14). You won't have confidence in the loop until
  you've seen 0.3.0 update to 0.3.1 with your own eyes.

## What you need before starting

| Need | Check |
| --- | --- |
| Node.js 22.5+ and `npm ci` working | `node -v` |
| GitHub CLI authenticated, with push + release rights on `meddlin/taskfile` | `gh auth status` |
| macOS (for the `.pkg`; also builds the Linux tarballs and, with `dpkg`, the `.deb`s) | `uname` |
| `dpkg` for the `.deb` files (skip the `.deb`s if you don't want to ship them) | `brew install dpkg` |
| A password manager for the signing key | — |
| npm publish access, if you publish to npm | `npm whoami` (see [deploy.md](./deploy.md#prerequisites-one-time-setup)) |
| ~15 minutes the first time, mostly downloading Node.js archives | — |

Windows: there is no self-updating install for Windows yet. If you have a Windows machine, you can
still build the `.exe` the old way and attach it (step 9); otherwise skip it.

---

## Part 1: Set up signing and land the code

### 1. Generate the release signing key

The signing key is what makes in-app updates trustworthy: the public half is compiled into every
build, and only the private half can produce a manifest that those builds will accept.

```bash
mkdir -p ~/secrets && chmod 700 ~/secrets
npm run keygen -- --out ~/secrets/taskfile-release-key.pem
```

This writes the private key (mode 0600) and rewrites one line of `src/signing.ts` with the matching
public key. The command refuses to write inside the repo and refuses to overwrite a key.

**Immediately back the private key up:**

- Paste the full contents of `~/secrets/taskfile-release-key.pem` into your password manager as a
  secure note (it's a few lines starting with `-----BEGIN PRIVATE KEY-----`).
- Optionally keep an encrypted copy elsewhere.

Why this matters: if you lose the key, every installed copy of the app can never be updated in place
again (they only trust this one public key); you would have to ask users to re-run `install.sh`. If
the key leaks, anyone can publish an update that installed apps will accept. Never commit it. The
repo's `.gitignore` already excludes `*.pem` as a safety net.

**Done when:** `git diff src/signing.ts` shows `RELEASE_PUBLIC_KEY` changed from `""` to a ~60
character base64 string, and the key is in your password manager.

### 2. (Optional) Give CI the key

Skip this if you'll cut releases locally, which is what the docs assume. If you want the manual
release workflow to sign for you:

```bash
gh secret set TASKFILE_SIGNING_KEY < ~/secrets/taskfile-release-key.pem
```

### 3. Run the full checks

From the repo root, on the feature branch:

```bash
npm ci
npm test
npm run build
```

**Done when:** all tests pass (186+) and the build prints no errors.

### 4. Dry-run the whole release pipeline locally

This builds real tarballs, signs them, installs one into a throwaway home directory with the real
`install.sh`, and verifies the signature using the *installed app's own embedded key*. It catches
nearly every release mistake without publishing anything.

```bash
# Build all four tarballs (macOS ones first so dist/ is compiled; Linux ones are cross-built)
rm -rf release
npm run installers -- --platform macos --arch all --format tarball
npm run installers -- --platform linux --arch all --format tarball --skip-compile

# Sign the manifest (refuses if the key doesn't match src/signing.ts or a tarball is missing)
npm run sign-release -- --key ~/secrets/taskfile-release-key.pem

# Lay the files out the way GitHub serves "latest" and point install.sh at them
rel=$(mktemp -d); mkdir -p "$rel/latest/download"
cp release/*.tar.gz release/manifest.json release/manifest.json.sig scripts/install.sh "$rel/latest/download/"
(cd release && shasum -a 256 *.tar.gz > "$rel/latest/download/SHA256SUMS")

# Install into a throwaway home and run it
export TF_HOME=$(mktemp -d)
HOME="$TF_HOME" TASKFILE_RELEASE_BASE="file://$rel" sh scripts/install.sh
HOME="$TF_HOME" "$TF_HOME/.local/bin/taskfile" --version

# Verify the signature with the installed app's embedded public key
"$TF_HOME/.local/share/taskfile/current/runtime/node" --input-type=module -e '
import { readFileSync } from "node:fs";
import { verifyManifest } from "'"$TF_HOME"'/.local/share/taskfile/current/app/dist/signing.js";
const m = verifyManifest(readFileSync(process.argv[1]), readFileSync(process.argv[2], "utf8"));
console.log("signature OK for v" + m.version + ": " + Object.keys(m.assets).join(", "));
' release/manifest.json release/manifest.json.sig
```

**Done when:** the install succeeds, `--version` prints the current `package.json` version, and the
last command prints `signature OK for v… : linux-arm64, linux-x64, macos-arm64, macos-x64`.

Clean up: `rm -rf release "$TF_HOME" "$rel"`.

If anything fails here, see [Troubleshooting](#troubleshooting) — and don't go further.

### 5. Commit and open the feature PR

```bash
git status                       # review: no *.pem, no release/, no dist/
git diff src/signing.ts          # confirm only the public key line changed
git add -A
git commit -m "Add in-app updates and a self-updating per-user install"
git push -u origin claude/over-the-air-updates-18ea1f
gh pr create --title "Add in-app updates and a self-updating per-user install" --body "..."
```

Per [AGENTS.md](../AGENTS.md), the PR description should explain the user-visible behavior
(Settings → Check for updates; the new `install.sh` install), summarize implementation and tests,
and call out that `src/signing.ts` now contains the release public key. Splitting this into a few
commits is fine and nicer for review (updater, install layout, release tooling, docs); one PR is
enough.

CI (unit tests + build) runs on the PR. Merge it with a merge commit, as this repo does for
everything else.

```bash
git checkout main && git pull
```

**Done when:** the feature is on `main`, with the public key committed.

> The public key must be on `main` **before** you build any release artifacts. Apps ship with
> whichever key was in the source when they were built.

---

## Part 2: Cut 0.3.0

This follows the general [release process](./release-process.md), with the extra checks that
matter the first time. Version 0.3.0 (a minor bump) because this adds a feature.

### 6. Version-bump PR

```bash
git checkout main && git pull
git checkout -b release/v0.3.0
npm version minor -m "chore: release v%s"     # 0.2.2 -> 0.3.0; commits and tags locally
git push -u origin release/v0.3.0              # push the branch only, NOT the tag yet
gh pr create --title "chore: release v0.3.0" --body "..."
```

Put a summary in the body: `git log v0.2.2..HEAD --oneline`. Merge it, then:

```bash
git checkout main && git pull
git push origin v0.3.0                         # now push the tag
```

**Done when:** `git describe --tags` on `main` says `v0.3.0` and the tag is on GitHub.

### 7. Build everything from the tag

Build from exactly what's tagged, in a clean state, so the artifacts match the release.

```bash
git checkout v0.3.0
npm ci
find release -maxdepth 1 -type f -delete 2>/dev/null   # clear stale artifacts, keep release/.cache (downloaded Node archives)

# Native installers (still shipped for people who prefer them)
npm run installers -- --platform macos --arch all
npm run installers -- --platform linux --arch all              # needs dpkg: brew install dpkg

# Self-updating tarballs: all four, because sign-release refuses a partial set
npm run installers -- --platform macos --arch all --format tarball --skip-compile
npm run installers -- --platform linux --arch all --format tarball --skip-compile
```

(Windows `.exe`: build it on a Windows machine per [installers.md](./installers.md#cutting-a-release-by-hand)
and copy it into `release/`, or skip it.)

### 8. Sign the manifest, write checksums

```bash
npm run sign-release -- --key ~/secrets/taskfile-release-key.pem
(cd release && shasum -a 256 *.pkg *.deb *.tar.gz > SHA256SUMS)     # add *.exe if you have one
ls -1 release
```

**Done when**, `ls release` shows exactly (plus `.cache` and optionally the `.exe`):

```
SHA256SUMS
manifest.json
manifest.json.sig
taskfile-0.3.0-linux-arm64.tar.gz
taskfile-0.3.0-linux-x64.tar.gz
taskfile-0.3.0-macos-arm64.pkg
taskfile-0.3.0-macos-arm64.tar.gz
taskfile-0.3.0-macos-x64.pkg
taskfile-0.3.0-macos-x64.tar.gz
taskfile_0.3.0_amd64.deb
taskfile_0.3.0_arm64.deb
```

and `cat release/manifest.json` shows `"version": "0.3.0"` with four entries.

### 9. Create the release as a draft

A draft is invisible to users and to `releases/latest`, so you can inspect it before anyone, including
`install.sh`, can see it.

```bash
gh release create v0.3.0 --draft --title "v0.3.0" --generate-notes \
  release/*.pkg release/*.deb release/*.tar.gz \
  release/manifest.json release/manifest.json.sig release/SHA256SUMS \
  scripts/install.sh
```

Then open the draft on GitHub (`gh release view v0.3.0 --web`) and check:

- [ ] 13 assets attached (14 with the `.exe`): 2 `.pkg`, 2 `.deb`, 4 `.tar.gz`, `manifest.json`,
      `manifest.json.sig`, `SHA256SUMS`, `install.sh`.
- [ ] The generated notes look right. Edit them to mention the new install method and in-app
      updates; a good place to put the install one-liner (below).
- [ ] The tag is `v0.3.0` and it's **not** marked pre-release. (Pre-releases are ignored by
      `releases/latest`, so neither `install.sh` nor the in-app check would ever see them.)

Suggested text for the release notes:

> **New: self-updating install (macOS & Linux, no sudo).**
> `curl -fsSL https://github.com/meddlin/taskfile/releases/latest/download/install.sh | sh`
> then use Settings → Check for updates. Details in docs/installers.md.

### 10. Publish the release

Click **Publish release** on the draft (or `gh release edit v0.3.0 --draft=false`).

**Done when:** `https://github.com/meddlin/taskfile/releases/latest` shows v0.3.0.

### 11. Verify the real, public release

This is the first time the pipeline touches GitHub, so test it as a stranger would, in a throwaway
home directory:

```bash
export TF=$(mktemp -d)
HOME="$TF" sh -c 'curl -fsSL https://github.com/meddlin/taskfile/releases/latest/download/install.sh | sh'
HOME="$TF" "$TF/.local/bin/taskfile" --version          # expect 0.3.0

# Check the published manifest's signature using the installed app's embedded key
cd "$(mktemp -d)"
curl -fsSLO https://github.com/meddlin/taskfile/releases/download/v0.3.0/manifest.json
curl -fsSLO https://github.com/meddlin/taskfile/releases/download/v0.3.0/manifest.json.sig
"$TF/.local/share/taskfile/current/runtime/node" --input-type=module -e '
import { readFileSync } from "node:fs";
import { verifyManifest } from "'"$TF"'/.local/share/taskfile/current/app/dist/signing.js";
const m = verifyManifest(readFileSync("manifest.json"), readFileSync("manifest.json.sig", "utf8"));
console.log("signature OK for v" + m.version);
'
cd -
```

Keep `$TF` around: you'll use this exact install in step 14 to watch it update.

Also confirm the old paths still work: the `.pkg` and `.deb` are unchanged in behavior, and
`taskfile --version` from an existing system install still works (it just can't self-update).

**Done when:** `--version` prints `0.3.0` and the signature check prints `signature OK for v0.3.0`.

### 12. Publish to npm (if you publish there)

Unchanged from [deploy.md](./deploy.md#5-publish-to-npm):

```bash
git checkout v0.3.0
npm ci
npm publish --dry-run --access public
npm publish --access public
git checkout main
```

npm installs can't self-update. After this release the app tells them to run
`npm install -g @rushinglabs/taskfile` when Settings finds a newer version.

---

## Part 3: Prove the update loop and move your own machine

### 13. Update the project docs

The README already shows the new install command. Tick the box in [index.md](./index.md) for the
self-updating install if you haven't, and note anything that surprised you in this process by editing
this document: the next person to do a release (probably you, in six months) benefits most.

### 14. Release 0.3.1 and watch the install update itself

You can't test an update without a newer version to update to, so cut a small real release next.
Anything is fine: a bug fix, a doc correction, a dependency bump. Follow
[release-process.md](./release-process.md) for **0.3.1**, then, on the throwaway install from step 11:

```bash
HOME="$TF" "$TF/.local/bin/taskfile"
```

In the TUI: go to **Settings** (Tab, or ↑/↓ with the sidebar focused), move down to the last row, and:

1. Press **Enter**: it should say `v0.3.1 is available (you have v0.3.0)` and the row becomes
   `Install v0.3.1`.
2. Press **Enter** again: it should progress to `Updated to v0.3.1. Restart taskfile to use it.`
3. Quit (`q`) and verify:

```bash
HOME="$TF" "$TF/.local/bin/taskfile" --version        # 0.3.1
ls -l "$TF/.local/share/taskfile"                     # current -> versions/0.3.1
ls "$TF/.local/share/taskfile/versions"               # 0.3.0 and 0.3.1 (0.3.0 is pruned by the *next* update)
```

**Done when:** the version flipped to 0.3.1 without any `sudo` or password prompt. The loop is
proven. Only now can you tell people the feature works.

If step 1 or 2 shows an error instead, the message names the problem; see
[Troubleshooting](#troubleshooting).

### 15. Move your own machine to the self-updating install

You currently have a system-wide `.pkg` install (`/usr/local/bin/taskfile`). That one will always
say "download and run `sudo installer`". To switch, remove it and install the new way; your tasks
live in `~/.taskfile` and are untouched:

```bash
sudo rm -rf /usr/local/lib/taskfile /usr/local/bin/taskfile
sudo pkgutil --forget com.rushinglabs.taskfile
curl -fsSL https://github.com/meddlin/taskfile/releases/latest/download/install.sh | sh
```

Make sure `~/.local/bin` is on your `PATH` (the installer prints the line to add if it isn't; for
zsh: `echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc`), open a new terminal, and check
`which taskfile` is `~/.local/bin/taskfile`.

---

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `keygen`: "src/signing.ts already has a public key" | A key is already embedded. Don't `--force` unless you intend to rotate (it strands installs built with the old key); see [release-process.md](./release-process.md#rotating-or-losing-the-signing-key). |
| `keygen`: "Write the private key outside the repository" | `--out` was inside the repo. Use `~/secrets/…`. |
| `sign-release`: "src/signing.ts has no public key yet" | Run step 1, and make sure that change is in the commit you're building from. |
| `sign-release`: "private key doesn't match the public key in src/signing.ts" | You're signing with a different key than the one the app was built with, or you're building from a checkout that predates the key. Fix before shipping: apps would reject the update. |
| `sign-release`: "Missing tarballs for …" | Build all four (step 7). `--allow-partial` exists but strands the missing platforms. |
| `sign-release`: "No taskfile-X-…tar.gz files" | The tarball version doesn't match `package.json`: you built before bumping, or from the wrong checkout. `find release -maxdepth 1 -type f -delete` and rebuild from the tag. |
| `install.sh`: "no package for macos-arm64" | `SHA256SUMS` lacks the tarball lines. Regenerate with `*.tar.gz` included (step 8) and `gh release upload v0.3.0 release/SHA256SUMS --clobber`. |
| `install.sh`: "checksum mismatch" | A tarball was rebuilt after `SHA256SUMS` was written. Rebuild checksums, re-sign, re-upload everything that changed with `--clobber`. |
| App: "This release has no signed manifest" | `manifest.json` / `.sig` weren't uploaded. `gh release upload v0.3.0 release/manifest.json release/manifest.json.sig --clobber`. |
| App: "Release manifest signature is invalid" | Manifest was edited or re-generated after signing, or signed with a different key. Re-run `sign-release` and re-upload both files. |
| App: "This build has no release signing key configured" | That build was made before step 1. It can never self-update; users must re-run `install.sh` from a release built after the key was committed. |
| App: "Checksum mismatch … discarded" | The tarball on GitHub differs from the signed manifest (re-uploaded after signing). Re-run `sign-release` and upload `manifest.json*` again. |
| App says up to date but a newer release exists | The newer release is a draft or pre-release. In-app updates and `install.sh` only see the latest *published, non-pre-release* release. |
| After install, `taskfile: command not found` | `~/.local/bin` isn't on `PATH` (the installer printed the fix), or you haven't opened a new terminal. |
| `taskfile` still runs the old version after switching machines | An old system install is earlier on `PATH`: `which -a taskfile`. Remove it (step 15). |
