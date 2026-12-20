#!/usr/bin/env bash
# The Codex CLI for the OpenAI Codex engine on a shared server: the binary that Dreamshift's own lockfile pins
# (@openai/codex, a dependency of @openai/codex-sdk; pnpm's minimumReleaseAge applies, CLAUDE.md "Supply chain"),
# copied root-owned to the server's bin folder, so every person runs the same version as themselves through the run-as
# wrapper (deploy/taskdesk-as, mode codex) and Codex's own updater cannot replace it. Each person's ChatGPT sign-in
# stays their own ~/.codex. Run as root after `pnpm install` in the app folder; install-server.sh calls it.
# Safe to run again (a no-op when the same binary is there).
#   scripts/install-codex.sh [APP]   (default: the folder this script is in, one up)
set -euo pipefail
APP=${1:-"$(cd "$(dirname "$0")/.." && pwd)"}
os=$(uname -s)
arch=$(uname -m)
case "$os:$arch" in
  Linux:x86_64|Linux:amd64) TRIPLE=x86_64-unknown-linux-musl; PACKAGE=linux-x64 ;;
  Linux:aarch64|Linux:arm64) TRIPLE=aarch64-unknown-linux-musl; PACKAGE=linux-arm64 ;;
  Darwin:x86_64|Darwin:amd64) TRIPLE=x86_64-apple-darwin; PACKAGE=darwin-x64 ;;
  Darwin:arm64|Darwin:aarch64) TRIPLE=aarch64-apple-darwin; PACKAGE=darwin-arm64 ;;
  *) echo "No Codex CLI for $os $arch" >&2; exit 1 ;;
esac
# Follow the same dependency links as the SDK, including pnpm's platform-specific optional dependency.
vendor=$(node -e '
  const {realpathSync} = require("node:fs");
  const {createRequire} = require("node:module");
  const path = require("node:path");
  const [app, platform, triple] = process.argv.slice(1);
  try {
    const sdkManifest = realpathSync(path.resolve(app, "node_modules/@openai/codex-sdk/package.json"));
    const fromSdk = createRequire(sdkManifest);
    const fromCodex = createRequire(fromSdk.resolve("@openai/codex/package.json"));
    const platformJson = fromCodex.resolve(`@openai/codex-${platform}/package.json`);
    console.log(path.join(path.dirname(platformJson), "vendor", triple));
  } catch (error) {
    if (error.code !== "MODULE_NOT_FOUND" && error.code !== "ENOENT") throw error;
  }
' "$APP" "$PACKAGE" "$TRIPLE")
[ -n "$vendor" ] && [ -x "$vendor/bin/codex" ] || { echo "The Codex CLI is not in $APP/node_modules (pnpm install first)." >&2; exit 1; }
# The binary needs its helpers next to it (vendor/<triple>/bin, codex-resources): the whole folder goes, root-owned,
# into a folder per content hash; the codex command is a link that moves to it in one step (no moment without it).
if [ "$os" = Darwin ]; then
  group=wheel
  default_dest=/Library/TaskdeskServer/bin/codex
  default_lib=/Library/TaskdeskServer/codex
  sum=(shasum -a 256)
  owner=(stat -f %u)
else
  group=root
  default_dest=/usr/local/bin/codex
  default_lib=/usr/local/lib/taskdesk-codex
  sum=(sha256sum)
  owner=(stat -c %u)
fi
DEST=${CODEX_DEST:-$default_dest}
ROOTLIB=${CODEX_LIB:-$default_lib}
hash=$(cd "$vendor" && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 "${sum[@]}" | "${sum[@]}" | cut -c1-16)
LIB=$ROOTLIB/$hash
if [ -x "$LIB/bin/codex" ] && [ "$(readlink "$DEST" 2>/dev/null)" = "$LIB/bin/codex" ] && [ "$("${owner[@]}" "$LIB/bin/codex")" = 0 ]; then
  echo "Codex CLI $("$DEST" --version 2>/dev/null | head -1)"
  exit 0
fi
install -d -m 0755 -o root -g "$group" "$ROOTLIB"
if [ "$os" = Darwin ] && [ -z "${CODEX_DEST:-}" ]; then
  install -d -m 0755 -o root -g "$group" "$(dirname "$DEST")"
fi
rm -rf "$LIB.new"
cp -a "$vendor" "$LIB.new"
chown -R "root:$group" "$LIB.new"
chmod -R go-w,a+rX "$LIB.new"
rm -rf "$LIB"
mv "$LIB.new" "$LIB"
ln -sfn "$LIB/bin/codex" "$DEST.new"
node -e 'require("node:fs").renameSync(process.argv[1], process.argv[2])' "$DEST.new" "$DEST"
# Older versions: gone once the link points here (a turn that started on one keeps its open files).
for d in "$ROOTLIB"/*; do [ "$d" = "$LIB" ] || rm -rf "$d"; done
echo "Codex CLI $("$DEST" --version 2>/dev/null | head -1) installed"
