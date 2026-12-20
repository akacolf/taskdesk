#!/usr/bin/env bash
# The Google Antigravity CLI (agy) for the Antigravity engine (server/antigravity.ts): one pinned version, its SHA-512
# checked, installed root-owned in the server's bin folder, so agy's own background updater cannot replace it (CLAUDE.md
# "Supply chain"). Run as root; install-server.sh calls it. Safe to run again (a no-op when that version is there).
# A newer version: it must be out for 3 days. The list is at <UPDATER>/releases (version + execution_id); the files are
# https://storage.googleapis.com/antigravity-public/antigravity-cli/<version>-<execution_id>/linux-x64/cli_linux_x64.tar.gz
# and the corresponding platform archives (see the vendor's platform manifests for their URL layout). The
# Last-Modified header is the release date. Change AGY_VERSION, AGY_BUILD and the SHA-512 of each archive.
set -euo pipefail
AGY_VERSION=1.5.32
AGY_BUILD=6473668667244544
OS=$(uname -s)
RAW_ARCH=$(uname -m)
case "$RAW_ARCH" in
  x86_64|amd64) ARCH=x64 ;;
  aarch64|arm64) ARCH=arm64 ;;
  *) echo "No pinned Antigravity CLI for $RAW_ARCH: the Antigravity engine stays off." >&2; exit 1 ;;
esac
case "$OS:$ARCH" in
  Linux:x64)
    FILE=linux-x64/cli_linux_x64.tar.gz
    SUM=f6ad9a71eaedf44327e9923336b5997566d2c42a960871b7dc900b38fd6a8087b37f5d2a69d155ef885292c76de655cd70d0c4c29c9e0f5592bb7f6895125545
    ;;
  Linux:arm64)
    FILE=linux-arm/cli_linux_arm64.tar.gz
    SUM=b70c88fcc428517080a2b3978b517a85bcbded6ce90d72feb7b377ee3561536fcb58a18e4a250cc853ca2ee06a338a592541c940ae51c905bf6beec41232ee16
    ;;
  Darwin:x64)
    FILE=darwin-x64/cli_mac_x64.tar.gz
    SUM=22b36c35b05a53ff6c1f5e3b9d078c9d8b868aba2d35130416baed8c66ec8d1105958cc2215453290f642bb080287da4a4858ba5ddcb94c114347c76b9212aa7
    ;;
  Darwin:arm64)
    FILE=darwin-arm/cli_mac_arm64.tar.gz
    SUM=deb377d78df310c2a03dfa93092bc56f20db4152a14d9eda9f81615334a2808f3869e27b4ddc63985dcabc23e88169f5b4a73db9aa26f9b93a3a3069dca09ec6
    ;;
  *) echo "No pinned Antigravity CLI for $OS $RAW_ARCH: the Antigravity engine stays off." >&2; exit 1 ;;
esac
if [ "$OS" = Darwin ]; then
  default_dest=/Library/TaskdeskServer/bin/agy
else
  default_dest=/usr/local/bin/agy
fi
DEST=${AGY_DEST:-$default_dest}
if [ -x "$DEST" ] && [ "$("$DEST" --version 2>/dev/null)" = "$AGY_VERSION" ]; then
  echo "Antigravity CLI $AGY_VERSION"
  exit 0
fi
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
curl -fsSL "https://storage.googleapis.com/antigravity-public/antigravity-cli/${AGY_VERSION}-${AGY_BUILD}/$FILE" -o "$tmp/agy.tar.gz"
if [ "$OS" = Darwin ]; then
  group=wheel
  echo "$SUM  $tmp/agy.tar.gz" | shasum -a 512 -c --status -
else
  group=root
  echo "$SUM  $tmp/agy.tar.gz" | sha512sum -c --quiet -
fi
tar -xzf "$tmp/agy.tar.gz" -C "$tmp" antigravity
if [ "$OS" = Darwin ] && [ -z "${AGY_DEST:-}" ]; then
  install -d -m 0755 -o root -g "$group" "$(dirname "$DEST")"
fi
install -m 0755 -o root -g "$group" "$tmp/antigravity" "$DEST"
echo "Antigravity CLI $("$DEST" --version) installed"
