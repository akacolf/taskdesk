#!/usr/bin/env bash
# The upgrade path of the server upgrade smoke (scripts/smoke-server-upgrade.mjs --resolve, resolveUpgrade), by the
# updater's own rules in update-channel.sh. Usage: smoke-upgrade-path.sh <update-channel.sh> <checkout> <beta tag> [<stable tag>]
# Prints {"stable","baseline","candidate","releaseBranch"} as JSON, or a reason on stderr and exits 1.
set -euo pipefail
# shellcheck source=scripts/update-channel.sh
. "$1"; dir="$2"; beta="$3"; stable="${4:-}"
g() { git -c safe.directory="$dir" -c safe.directory="$dir/.git" -C "$dir" "$@"; }
[[ "$beta" =~ ^v([0-9]+[.][0-9]+[.][0-9]+)-beta[.][0-9]+$ ]] || { echo "Expected a beta service tag, not $beta" >&2; exit 1; }
beta_v="${BASH_REMATCH[1]}"
[[ -z "$stable" || "$stable" =~ ^v[0-9]+[.][0-9]+[.][0-9]+$ ]] || { echo "Expected a stable service tag, not $stable" >&2; exit 1; }
candidate="$(g rev-parse -q --verify "refs/tags/$beta^{commit}")" || { echo "No tag $beta" >&2; exit 1; }
if [ -z "$stable" ]; then
  # The last stable before this beta: the newest vX.Y.Z below the beta's version, on whichever branch it was cut.
  stable="$(g tag -l 'v*' | while read -r t; do
    if [[ "$t" =~ ^v([0-9]+[.][0-9]+[.][0-9]+)$ ]] && td_version_gt "$beta_v" "${BASH_REMATCH[1]}"; then echo "$t"; fi
  done | td_newest_release)"
  [ -n "$stable" ] || { echo "No stable service tag older than $beta" >&2; exit 1; }
fi
baseline="$(g rev-parse -q --verify "refs/tags/$stable^{commit}")" || { echo "No tag $stable" >&2; exit 1; }
trunk="$(g symbolic-ref --quiet --short refs/remotes/origin/HEAD 2>/dev/null | sed 's#^origin/##' || true)"
[ -n "$trunk" ] || trunk=master
trunk_ref="refs/remotes/origin/$trunk"
g rev-parse -q --verify "$trunk_ref" >/dev/null || trunk_ref="refs/heads/$trunk"
if g merge-base --is-ancestor "$baseline" "$trunk_ref" 2>/dev/null; then
  release=false
elif td_on_release_branch g "$baseline"; then
  release=true
else
  echo "$stable is neither on $trunk nor on a release/X.Y branch" >&2; exit 1
fi
[ "$baseline" != "$candidate" ] || { echo "$stable and $beta are the same commit: nothing to upgrade" >&2; exit 1; }
td_update_is_forward g "$baseline" "$candidate" || { echo "$stable → $beta would go back: the updater never does that" >&2; exit 1; }
printf '{"stable":"%s","baseline":"%s","candidate":"%s","releaseBranch":%s}\n' "$stable" "$baseline" "$candidate" "$release"
