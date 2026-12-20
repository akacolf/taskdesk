#!/usr/bin/env bash
# An ACP agent for the acp engine (server/acpagents.ts) on a shared server: the version pinned in deploy/acp-agents.json
# (copied from the public ACP registry, out for at least 3 days; CLAUDE.md "Supply chain"), its archive's SHA-256 or
# the npm registry's integrity checked, installed root-owned in the server's agent library, so the agent's
# own updater cannot replace it and the run-as wrapper's mode acp-<agent> (deploy/taskdesk-as) starts exactly that
# file as the task's owner. Each person's sign-in stays in their own home. Run as root. Safe to run again (a no-op
# when that version is there).
# Run it from the root-owned deploy checkout, so the pin file it reads is the one root deploys (never a person's clone):
#   sudo /opt/taskdesk-deploy/scripts/install-acp-agent.sh <agent>      e.g. kiro, opencode, cursor, gemini,
#                                                                        github-copilot-cli, grok-build, pi-acp, goose, qwen-code
# Layout: <agent> is a link to .store/<agent>-<version>-<stamp>; a new version is built
# next to it and the link is swapped in one rename (atomic), one install at a time.
# A newer version: change its entry in deploy/acp-agents.json (version, published, the archive and sha256 per target or
# the npm versions and integrity) once it is out for 3 days, and `checked` to the day you looked; acpagents.test.ts
# checks the file.
# ACP_AGENTS_DEST (a folder) installs somewhere else without root (tests); ACP_AGENTS_NOW (YYYY-MM-DD) is "today".
set -euo pipefail
id=${1:-}
[[ $id =~ ^[a-z0-9][a-z0-9-]{0,39}$ ]] || { echo "usage: $0 <agent>   (an id of deploy/acp-agents.json)" >&2; exit 2; }
APP="$(cd "$(dirname "$0")/.." && pwd)"
PINS="$APP/deploy/acp-agents.json"
asroot=1
if [ -n "${ACP_AGENTS_DEST:-}" ]; then asroot=0; elif [ "$(id -u)" != 0 ]; then echo "Run as root (sudo $0 $id)." >&2; exit 1; fi
command -v node >/dev/null || { echo "node is missing" >&2; exit 1; }
case "$(uname -s)" in
  Linux) platform=linux; root_group=root; default_lib=/usr/local/lib/taskdesk-agents ;;
  Darwin) platform=darwin; root_group=wheel; default_lib=/Library/TaskdeskServer/agents ;;
  *) echo "No pinned agents for $(uname -s)" >&2; exit 1 ;;
esac
ROOTLIB=${ACP_AGENTS_DEST:-$default_lib}
case "$(uname -m)" in
  x86_64|amd64) TARGET=$platform-x86_64 ;;
  aarch64|arm64) TARGET=$platform-aarch64 ;;
  *) echo "No pinned agents for $(uname -m)" >&2; exit 1 ;;
esac

# The entry as shell-safe lines (node reads the repo's own file; every value is checked before it is used).
# shellcheck disable=SC2016  # node code, not shell
read_pin='const [file, id, target] = process.argv.slice(1);
const j = JSON.parse(require("node:fs").readFileSync(file, "utf8"));
const a = j.agents?.[id];
if (!a) { console.error(`No agent "${id}" in deploy/acp-agents.json`); process.exit(2); }
const out = (k, v) => console.log(`${k}\t${v ?? ""}`);
out("checked", j.checked); out("version", a.version); out("published", a.published); out("cmd", a.cmd);
const b = a.binary?.[target];
if (b) { out("archive", b.archive); out("sha256", b.sha256); }
for (const p of a.npm ?? []) out("npm", `${p.package}@${p.version} ${p.integrity}`);
for (const b of a.pathBins ?? []) out("pathbin", b);
for (const [n, v] of Object.entries(a.settings ?? {})) out("setting", `${n} ${JSON.stringify(v)}`);
if (a.brotli) out("brotli", a.brotli);'
version='' cmd='' published='' checked='' archive='' sha256='' brotli=''
NPM=() PATHBINS=() SETTINGS=()
while IFS=$'\t' read -r k v; do
  case "$k" in
    npm) NPM+=("$v") ;;
    pathbin) PATHBINS+=("$v") ;;
    setting) SETTINGS+=("$v") ;;
    version|cmd|published|checked|archive|sha256|brotli) printf -v "$k" '%s' "$v" ;;
  esac
done < <(node -e "$read_pin" "$PINS" "$id" "$TARGET")

[[ $version =~ ^[0-9][0-9A-Za-z.+-]{0,39}$ ]] || { echo "$id: bad version in the pin file" >&2; exit 1; }
[[ $cmd =~ ^[A-Za-z0-9._/-]{1,120}$ && $cmd != *..* && $cmd != /* ]] || { echo "$id: bad cmd in the pin file" >&2; exit 1; }
[[ $published =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] || { echo "$id: no release date pinned, so not installable yet (see its note in deploy/acp-agents.json)." >&2; exit 1; }
[[ $checked =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] || { echo "bad checked date in the pin file" >&2; exit 1; }
# Out for 3 days (the release date in the file, against today), and the pin checked no later than today.
today=${ACP_AGENTS_NOW:-$(date -u +%F)}
cutoff=$(node -e '
  const [id, version, today, published, checked] = process.argv.slice(1);
  const day = 86_400_000;
  const now = Date.parse(today), release = Date.parse(published), pin = Date.parse(checked);
  const age = Math.floor((now - release) / day);
  if (![now, release, pin].every(Number.isFinite)) { console.error("Invalid agent pin date"); process.exit(1); }
  if (age < 3) { console.error(`${id} ${version} is out for ${age} days only: wait until it is 3 days old.`); process.exit(1); }
  if (pin > now) { console.error(`the pin file is checked in the future (${checked})`); process.exit(1); }
  // npm: every package and dependency as it was 3 days before the pin was checked.
  console.log(new Date(pin - 3 * day).toISOString());
' "$id" "$version" "$today" "$published" "$checked")
for b in "${PATHBINS[@]+"${PATHBINS[@]}"}"; do
  [[ $b =~ ^[A-Za-z0-9._-]{1,40}$ && $b != .* ]] || { echo "$id: bad pathBins entry" >&2; exit 1; }
done
for setting in "${SETTINGS[@]+"${SETTINGS[@]}"}"; do
  s=${setting%% *}
  [[ $s =~ ^[A-Za-z0-9_-][A-Za-z0-9._-]{0,59}\.json$ ]] || { echo "$id: bad settings file name" >&2; exit 1; }
done

# One install at a time (two would swap the same link).
mkdir -p "$ROOTLIB"
[ "$asroot" = 0 ] || { chown "root:$root_group" "$ROOTLIB"; chmod 0755 "$ROOTLIB"; }
exec 9>>"$ROOTLIB/.install.lock"
if [ "$platform" = darwin ]; then lock=(/usr/bin/lockf -t 900); else lock=(flock -w 900); fi
"${lock[@]}" 9 || { echo "another install-acp-agent.sh runs: try again later" >&2; exit 1; }

LIB=$ROOTLIB/$id
# The same version with the same settings files: nothing to do (an install from before a settings file is made again).
same_settings() {
  local setting
  for setting in "${SETTINGS[@]+"${SETTINGS[@]}"}"; do
    [ "$(cat "$LIB/${setting%% *}" 2>/dev/null)" = "${setting#* }" ] || return 1
  done
}
owner() { if [ "$platform" = darwin ]; then stat -f %u "$1"; else stat -c %u "$1"; fi; }
if [ -x "$LIB/$cmd" ] && [ "$(cat "$LIB/.version" 2>/dev/null)" = "$version" ] && same_settings && { [ "$asroot" = 0 ] || [ "$(owner "$LIB/$cmd")" = 0 ]; }; then
  echo "$id $version"
  exit 0
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
new=$tmp/agent
mkdir -p "$new"

if [ -n "$archive" ]; then
  url=$archive sum=$sha256
  [[ $url =~ ^https://[A-Za-z0-9.-]+/[A-Za-z0-9._~/?=\&%+@-]+$ ]] || { echo "$id: bad archive address" >&2; exit 1; }
  [[ $sum =~ ^[0-9a-f]{64}$ ]] || { echo "$id: no sha256 pinned for $TARGET" >&2; exit 1; }
  curl -fsSL --proto '=https' --max-time 1800 "$url" -o "$tmp/download"
  if [ "$platform" = darwin ]; then
    actual=$(shasum -a 256 "$tmp/download")
    [ "${actual%% *}" = "$sum" ] || { echo "$id: archive checksum does not match the pin" >&2; exit 1; }
  else
    echo "$sum  $tmp/download" | sha256sum -c --quiet -
  fi
  # No member may leave the folder (absolute paths or ..).
  list() { case "$url" in *.zip) unzip -Z1 "$tmp/download" ;; *.tar.gz|*.tgz) tar -tzf "$tmp/download" ;; *.tar.bz2) tar -tjf "$tmp/download" ;; *.tar.xz) tar -tJf "$tmp/download" ;; *) echo plain ;; esac; }
  list >"$tmp/members"
  if grep -qE '(^/|(^|/)\.\.(/|$))' "$tmp/members"; then echo "$id: the archive has paths outside its folder" >&2; exit 1; fi
  case "$url" in
    *.zip) unzip -q "$tmp/download" -d "$new" ;;
    *.tar.gz|*.tgz) tar -xzf "$tmp/download" -C "$new" --no-same-owner --no-same-permissions ;;
    *.tar.bz2) tar -xjf "$tmp/download" -C "$new" --no-same-owner --no-same-permissions ;;
    *.tar.xz) tar -xJf "$tmp/download" -C "$new" --no-same-owner --no-same-permissions ;;
    # A plain binary (Muse): the file itself.
    *) install -m 0755 "$tmp/download" "$new/$cmd" ;;
  esac
  # A brotli-compressed command in the archive (npm platform packages like Grok's): unpacked to cmd (node's zlib).
  if [ -n "$brotli" ]; then
    br=$brotli
    [[ $br =~ ^[A-Za-z0-9._/-]{1,120}$ && $br != *..* && $br != /* ]] || { echo "$id: bad brotli path in the pin file" >&2; exit 1; }
    # Its real path (no folder of it a link out of the install) before anything reads or deletes it.
    brr=$(readlink -f -- "$new/$br") && [[ $brr == "$(readlink -f -- "$new")"/* ]] || { echo "$id: $br points out of the install" >&2; exit 1; }
    [ -f "$brr" ] && [ ! -L "$new/$br" ] || { echo "$id: $br is not in the archive" >&2; exit 1; }
    [ ! -e "$new/$cmd" ] || { echo "$id: $cmd is in the archive already" >&2; exit 1; }
    node -e 'const z=require("node:zlib"),f=require("node:fs");f.writeFileSync(process.argv[2],z.brotliDecompressSync(f.readFileSync(process.argv[1])),{mode:0o755,flag:"wx"})' "$brr" "$new/$cmd"
    chmod 0755 "$new/$cmd"
    rm -f -- "$brr"
  fi
elif [ "${#NPM[@]}" -gt 0 ]; then
  command -v npm >/dev/null || { echo "npm is missing" >&2; exit 1; }
  specs=()
  for line in "${NPM[@]}"; do
    spec=${line%% *} integrity=${line#* }
    [[ $spec =~ ^(@[a-z0-9._-]+/)?[a-z0-9._-]+@[0-9]+\.[0-9]+\.[0-9]+([-+][0-9A-Za-z.-]+)?$ ]] || { echo "$id: not an exact npm version: $spec" >&2; exit 1; }
    [[ $integrity =~ ^sha512-[A-Za-z0-9+/=]{40,}$ ]] || { echo "$id: no integrity pinned for $spec" >&2; exit 1; }
    got=$(npm view "$spec" dist.integrity 2>/dev/null)
    [ "$got" = "$integrity" ] || { echo "$id: $spec has integrity $got on the npm registry, pinned $integrity" >&2; exit 1; }
    # Its publish time on the registry, not only the date in the pin file: before the cutoff.
    at=$(npm view "$spec" time --json 2>/dev/null | node -e 'let d="";process.stdin.on("data",(c)=>(d+=c)).on("end",()=>{try{const t=JSON.parse(d)[process.argv[1]];if(typeof t==="string")console.log(t)}catch{}})' "${spec##*@}")
    node -e 'process.exit(Date.parse(process.argv[1]) < Date.parse(process.argv[2]) ? 0 : 1)' "$at" "$cutoff" || {
      echo "$id: $spec was published ${at:-at an unknown time}, not before $cutoff (3 days before the pin was checked)" >&2
      exit 1
    }
    specs+=("$spec")
  done
  # Exact versions; their dependencies only as they were 3 days before the pin was checked (--before), no install scripts.
  npm install --prefix "$new" --ignore-scripts --no-audit --no-fund --omit=dev --no-save --before="$cutoff" "${specs[@]}" >/dev/null
else
  echo "$id: nothing pinned for $TARGET (see deploy/acp-agents.json)" >&2
  exit 1
fi

[ -x "$new/$cmd" ] || { echo "$id: $cmd is not in what was installed" >&2; exit 1; }
# No link may point out of the install (an archive's or a package's): the wrapper trusts what is in the folder.
newr=$(readlink -f -- "$new")
while IFS= read -r -d '' l; do
  t=$(readlink -f -- "$l") && [[ $t == "$newr"/* ]] || {
    echo "$id: ${l#"$new"/} cannot be resolved within the install ($(readlink -- "$l"))" >&2
    exit 1
  }
done < <(find "$new" -type l -print0)
# A folder with only the commands that go on the agent's PATH (pi-acp starts `pi`), never all of node_modules/.bin.
if [ "${#PATHBINS[@]}" -gt 0 ]; then
  mkdir "$new/path"
  for b in "${PATHBINS[@]}"; do
    [ -x "$new/node_modules/.bin/$b" ] || { echo "$id: $b is not in what was installed" >&2; exit 1; }
    ln -s "../node_modules/.bin/$b" "$new/path/$b"
  done
fi
echo "$version" >"$new/.version"
# Settings files for the agent (the table's env names them; Gemini CLI's updater turns off only in a settings file).
for setting in "${SETTINGS[@]+"${SETTINGS[@]}"}"; do
  s=${setting%% *}
  [ ! -e "$new/$s" ] && [ ! -L "$new/$s" ] || { echo "$id: $s is in what was installed already" >&2; exit 1; }
  printf '%s\n' "${setting#* }" >"$new/$s"
done
if [ "$asroot" = 1 ]; then
  chown -R "root:$root_group" "$new"
fi
chmod -R go-w,a+rX "$new"
chmod 0755 "$new"
# The swap: the new version in .store, then the link moves to it in one rename. A turn that runs on the old version
# keeps it: the one before stays, older ones go.
store=$ROOTLIB/.store
mkdir -p "$store"
[ "$asroot" = 0 ] || { chown "root:$root_group" "$store"; chmod 0755 "$store"; }
rename() { node -e 'require("node:fs").renameSync(process.argv[1], process.argv[2])' "$1" "$2"; }
name=$id-$version-$(date -u +%Y%m%d%H%M%S)-$$
cp -a "$new" "$store/$name"
prev=
if [ -L "$LIB" ]; then
  prev=$(readlink -- "$LIB")
elif [ -e "$LIB" ]; then
  # An install from before the link (a plain folder): into the store first, once.
  prev=.store/$id-old-$$
  rename "$LIB" "$ROOTLIB/$prev"
fi
ln -s ".store/$name" "$ROOTLIB/.$id.link.$$"
rename "$ROOTLIB/.$id.link.$$" "$LIB"
for d in "$store/$id"-*; do
  [ -d "$d" ] || continue
  case "$d" in "$store/$name" | "$ROOTLIB/$prev") ;; *) rm -rf -- "$d" ;; esac
done
echo "$id $version installed in $LIB"
