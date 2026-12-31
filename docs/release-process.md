# Release process

The checklist for every release after the [first self-updating release](./first-self-updating-release.md).
It covers: version bump, tag, build, sign, publish, verify. Background on the install layout and
signing is in [installers.md](./installers.md); versioning rules and npm publishing details are in
[deploy.md](./deploy.md).

A release produces, in this order: a version-bump PR, a git tag, native installers and
self-updating tarballs, a signed manifest, a GitHub Release, and (optionally) an npm publish.
Installed apps pick the release up through *Settings → Check for updates*, and new users get it via
`install.sh`; you don't notify anyone.

## One-time prerequisites (already done if you've released before)

- `~/secrets/taskfile-release-key.pem` exists (the private signing key; backup in your password
  manager). **Without it you cannot publish an update that installed apps will accept.**
- `gh auth status` is logged in; `npm whoami` works if you publish to npm.
- `brew install dpkg` (for the `.deb` files).

## The release, step by step

Replace `X.Y.Z` with the new version throughout.

### 1. Decide the bump

Patch for fixes, minor for backward-compatible features, major for breaking CLI changes
([semver rules](./deploy.md#versioning-semver-in-this-repo)). Because installed apps update
themselves, **be conservative with breaking changes**: anyone who clicks Install gets them.

Also check that anything that changes the on-disk layout or the update mechanism itself is
backward compatible with the *previous* version doing the updating (see
[Changing the update mechanism](#changing-the-update-mechanism) below).

### 2. Version-bump PR

```bash
git checkout main && git pull
git checkout -b release/vX.Y.Z
npm version <patch|minor|major> -m "chore: release v%s"
git push -u origin release/vX.Y.Z                 # branch only; do NOT push the tag yet
gh pr create --title "chore: release vX.Y.Z" --body "$(git log vPREVIOUS..HEAD --oneline)"
```

Wait for CI (unit tests, build) to pass, self-review, and merge with a merge commit.

### 3. Tag

```bash
git checkout main && git pull
git push origin vX.Y.Z
```

### 4. Build from the tag

```bash
git checkout vX.Y.Z
npm ci
find release -maxdepth 1 -type f -delete 2>/dev/null    # stale artifacts; keeps release/.cache

npm run installers -- --platform macos --arch all
npm run installers -- --platform linux --arch all
npm run installers -- --platform macos --arch all --format tarball --skip-compile
npm run installers -- --platform linux --arch all --format tarball --skip-compile
```

Always build from the tag, never from a working tree. The tarball's version, the manifest's version
and the tag must all be the same.

### 5. Sign and checksum

```bash
npm run sign-release -- --key ~/secrets/taskfile-release-key.pem
(cd release && shasum -a 256 *.pkg *.deb *.tar.gz > SHA256SUMS)      # add *.exe if present
ls -1 release
```

`sign-release` refuses to continue if the key doesn't match the one in `src/signing.ts`, or if any of
the four tarballs is missing. Don't work around either error: both mean installed apps would reject
or be unable to use the update.

### 6. Create a draft release and check it

```bash
gh release create vX.Y.Z --draft --title "vX.Y.Z" --generate-notes \
  release/*.pkg release/*.deb release/*.tar.gz \
  release/manifest.json release/manifest.json.sig release/SHA256SUMS \
  scripts/install.sh
gh release view vX.Y.Z --web
```

Assets checklist (13 files; 14 with the Windows `.exe`):

| Count | Files | Used by |
| --- | --- | --- |
| 2 | `taskfile-X.Y.Z-macos-{arm64,x64}.pkg` | people who download the installer |
| 2 | `taskfile_X.Y.Z_{amd64,arm64}.deb` | same |
| 4 | `taskfile-X.Y.Z-{macos,linux}-{arm64,x64}.tar.gz` | `install.sh` and in-app updates |
| 1 | `manifest.json` | in-app updates (signed list of tarball hashes) |
| 1 | `manifest.json.sig` | in-app updates (its signature) |
| 1 | `SHA256SUMS` | `install.sh` and the installer-download path |
| 1 | `install.sh` | the `curl … | sh` one-liner |

Also check: not marked **pre-release** (those are invisible to `install.sh` and in-app updates), the
tag is `vX.Y.Z`, and the notes read well.

### 7. Publish

```bash
gh release edit vX.Y.Z --draft=false
```

From this moment installed apps will offer the update. That's why steps 4 to 6 happen on a draft.

### 8. Verify the published release

Do both of these. They take a couple of minutes and catch the failures that matter.

**Fresh install** (what a new user does), in a throwaway home:

```bash
export TF=$(mktemp -d)
HOME="$TF" sh -c 'curl -fsSL https://github.com/meddlin/taskfile/releases/latest/download/install.sh | sh'
HOME="$TF" "$TF/.local/bin/taskfile" --version          # expect X.Y.Z
```

**Update from the previous version** (what an existing user does). On a machine with the self-updating
install of the *previous* release (a throwaway install from the last release is ideal; keep one around):

```bash
HOME="$PREV_TF" "$PREV_TF/.local/bin/taskfile"
# Settings (last row) -> Enter: "vX.Y.Z is available" -> Enter: "Updated to vX.Y.Z."
HOME="$PREV_TF" "$PREV_TF/.local/bin/taskfile" --version    # expect X.Y.Z
```

If either fails, see [Fixing a bad release](#fixing-a-bad-release).

### 9. npm (optional)

```bash
git checkout vX.Y.Z && npm ci
npm publish --dry-run --access public && npm publish --access public
git checkout main
npm view @rushinglabs/taskfile version
```

### 10. Clean up

```bash
git checkout main
rm -rf "$TF"
```

---

## Cheat sheet

```bash
# prep
git checkout main && git pull
git checkout -b release/vX.Y.Z && npm version minor -m "chore: release v%s"
git push -u origin release/vX.Y.Z && gh pr create ...        # merge it
git checkout main && git pull && git push origin vX.Y.Z

# build + sign (from the tag)
git checkout vX.Y.Z && npm ci && find release -maxdepth 1 -type f -delete
npm run installers -- --platform macos --arch all
npm run installers -- --platform linux --arch all
npm run installers -- --platform macos --arch all --format tarball --skip-compile
npm run installers -- --platform linux --arch all --format tarball --skip-compile
npm run sign-release -- --key ~/secrets/taskfile-release-key.pem
(cd release && shasum -a 256 *.pkg *.deb *.tar.gz > SHA256SUMS)

# publish
gh release create vX.Y.Z --draft --title "vX.Y.Z" --generate-notes \
  release/*.pkg release/*.deb release/*.tar.gz release/manifest.json release/manifest.json.sig release/SHA256SUMS scripts/install.sh
gh release edit vX.Y.Z --draft=false

# verify, then optionally: npm publish --access public
```

---

## Special cases

### Hotfix

Same process; branch from `main` (or from the tag, if `main` has unreleased work you don't want to
ship), use a patch bump. Installed apps treat any higher version as an update, so a hotfix reaches
everyone who checks.

### Pre-releases

Tags like `v1.0.0-rc.1` can be released with `--prerelease`, but **installed apps and `install.sh`
will not see them** (both follow GitHub's "latest" release). To test one, install it explicitly:

```bash
TASKFILE_VERSION=1.0.0-rc.1 sh scripts/install.sh      # or the curl one-liner with that env var
```

Anyone on a pre-release is updated to the next stable version by the normal flow, since a release
outranks its own pre-releases.

### Changing the update mechanism

The *old* code does the updating: version N's `applyUpdate` unpacks version N+1. So anything that
changes the tarball layout (`runtime/node`, `app/dist/index.js` must exist), the manifest format, the
`versions/` + `current` layout, or the signing key can strand installs. Rules:

- Keep the tarball layout and manifest format backward compatible, or ship the change in two
  releases (first teach the app to accept the new format, then switch the format).
- Never change the launcher contract (`exec <root>/current/runtime/node <root>/current/app/dist/index.js`):
  the launcher file lives outside `versions/` and isn't replaced by updates.
- Always test the update from the previous version (step 8) after touching `src/updater.ts`,
  `src/install.ts`, `src/signing.ts`, or the tarball packaging.

### Rotating or losing the signing key

- **Leaked key:** treat as an emergency. Anyone with it can ship an update that installed apps accept.
  Generate a new key with `npm run keygen -- --out ~/secrets/new-key.pem --force`, commit the new
  public key, and release. Apps built with the old key will reject the new signature, so existing
  users must re-run the `install.sh` one-liner once; announce that in the release notes. Delete the
  old key everywhere, including CI secrets.
- **Lost key** (no leak): same recovery. A new key means a one-time manual reinstall for everyone.
  This is why the key is in your password manager.
- **Routine rotation** isn't needed; there's no expiry.

### Adding a platform later (Windows)

Not supported yet. The update flow assumes a symlink and `tar`. When Windows support is added, a new
manifest key (`windows-x64`) and a tarball/zip need to be added to `sign-release`'s expected set
(`EXPECTED_TARBALL_KEYS` in `scripts/installers/release-signing.ts`). Until then, the `.exe` installer
is the only Windows option and the app tells Windows users to download it.

### Releasing from CI instead

[`release-installers.yml`](../.github/workflows/release-installers.yml) can build, smoke-test and
publish everything, including signing, but its tag trigger is disabled to save Actions minutes. To use
it manually: set the `TASKFILE_SIGNING_KEY` secret (`gh secret set TASKFILE_SIGNING_KEY <
~/secrets/taskfile-release-key.pem`), push the tag, then run the workflow from the tag in the Actions tab.
It smoke-tests `install.sh` and each installer on real runners, then creates the release. Without the
secret it still publishes, with a warning and **no signed manifest**, so installed apps can't update
from it. It does not publish to npm. You still need to do step 8 afterwards.

---

## Fixing a bad release

| Problem | Fix |
| --- | --- |
| A file is missing from the release | `gh release upload vX.Y.Z <file> --clobber` |
| Tarball rebuilt or replaced after signing | Re-run `sign-release`, then `gh release upload vX.Y.Z release/manifest.json release/manifest.json.sig release/SHA256SUMS --clobber` |
| Wrong build shipped (broken app) | Don't edit the release: ship a fixed patch version. Installed apps move forward to it; nothing in-app moves backward. |
| Broken release must come down immediately | `gh release edit vX.Y.Z --draft` hides it from `latest`, so apps and `install.sh` fall back to the previous release. Apps that already installed it need the fixed patch version; there's no remote rollback. |
| Someone needs to go back to an older version | `TASKFILE_VERSION=<old> sh install.sh` (the old versions stay available as release assets) |

Older versions on disk: an update keeps the new version and the one that was running, and deletes the
rest. So after two updates only the last two versions remain.

## Troubleshooting

Errors from `sign-release`, `install.sh`, and the in-app updater, with causes and fixes, are in the table
at the end of [first-self-updating-release.md](./first-self-updating-release.md#troubleshooting); it
applies to every release.
