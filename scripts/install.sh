#!/bin/sh
# Installs taskfile for the current user. No sudo, nothing outside your home directory.
#
#   curl -fsSL https://github.com/meddlin/taskfile/releases/latest/download/install.sh | sh
#
# Layout (the app updates itself in this same layout; see src/install.ts):
#   $TASKFILE_INSTALL_DIR/versions/<version>/{runtime,app}     default ~/.local/share/taskfile
#   $TASKFILE_INSTALL_DIR/current -> versions/<version>
#   $TASKFILE_BIN_DIR/taskfile                                  default ~/.local/bin
#
# Environment (all optional):
#   TASKFILE_VERSION       install this version instead of the latest, e.g. 0.3.0
#   TASKFILE_INSTALL_DIR   where to unpack versions
#   TASKFILE_BIN_DIR       where to put the `taskfile` launcher
#   TASKFILE_RELEASE_BASE  release URL prefix (default https://github.com/meddlin/taskfile/releases);
#                          used by the tests to install from local files
set -eu

BASE="${TASKFILE_RELEASE_BASE:-https://github.com/meddlin/taskfile/releases}"
ROOT="${TASKFILE_INSTALL_DIR:-$HOME/.local/share/taskfile}"
BIN_DIR="${TASKFILE_BIN_DIR:-$HOME/.local/bin}"

fail() {
  echo "taskfile install: $1" >&2
  exit 1
}

case "$(uname -s)" in
  Darwin) os=macos ;;
  Linux) os=linux ;;
  *) fail "unsupported OS $(uname -s). On Windows use the setup .exe from the releases page." ;;
esac

case "$(uname -m)" in
  arm64 | aarch64) arch=arm64 ;;
  x86_64 | amd64) arch=x64 ;;
  *) fail "unsupported architecture $(uname -m)" ;;
esac

if [ -n "${TASKFILE_VERSION:-}" ]; then
  release_url="$BASE/download/v$TASKFILE_VERSION"
else
  release_url="$BASE/latest/download"
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

echo "Looking up the latest release..."
curl -fsSL "$release_url/SHA256SUMS" -o "$tmp/SHA256SUMS" || fail "could not download SHA256SUMS from $release_url"

# SHA256SUMS lines look like: <hash>  taskfile-0.3.0-macos-arm64.tar.gz
line="$(grep -E "  taskfile-[0-9][0-9A-Za-z.+-]*-$os-$arch\.tar\.gz\$" "$tmp/SHA256SUMS" | head -n 1 || true)"
[ -n "$line" ] || fail "this release has no package for $os-$arch"
expected="${line%% *}"
name="${line##* }"
version="${name#taskfile-}"
version="${version%-$os-$arch.tar.gz}"

if command -v sha256sum >/dev/null 2>&1; then
  sha256() { sha256sum "$1" | cut -d ' ' -f 1; }
else
  sha256() { shasum -a 256 "$1" | cut -d ' ' -f 1; }
fi

echo "Downloading taskfile v$version ($os-$arch)..."
curl -fsSL "$release_url/$name" -o "$tmp/$name" || fail "download failed"
[ "$(sha256 "$tmp/$name")" = "$expected" ] || fail "checksum mismatch for $name; nothing was installed"

versions="$ROOT/versions"
mkdir -p "$versions" "$BIN_DIR"
partial="$versions/.$version.partial"
rm -rf "$partial"
mkdir "$partial"
tar -xzf "$tmp/$name" -C "$partial"
[ -x "$partial/runtime/node" ] && [ -f "$partial/app/dist/index.js" ] || {
  rm -rf "$partial"
  fail "the package is missing runtime/node or app/dist/index.js"
}
rm -rf "$versions/$version"
mv "$partial" "$versions/$version"

ln -sfn "versions/$version" "$ROOT/current"

# The launcher never changes between versions; it always runs whatever `current` points at.
cat > "$BIN_DIR/taskfile" <<EOF
#!/bin/sh
exec "$ROOT/current/runtime/node" "$ROOT/current/app/dist/index.js" "\$@"
EOF
chmod 755 "$BIN_DIR/taskfile"

echo "Installed taskfile v$version to $ROOT"
echo "Launcher: $BIN_DIR/taskfile"

case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) echo "Add $BIN_DIR to your PATH, e.g.:  echo 'export PATH=\"$BIN_DIR:\$PATH\"' >> ~/.profile" ;;
esac

for existing in /usr/local/bin/taskfile /usr/bin/taskfile; do
  [ -e "$existing" ] && echo "Note: $existing is a system-wide install and may take precedence on your PATH."
done
exit 0
