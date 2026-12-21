#!/usr/bin/env bash
# Fetches the pinned upstream agentic-web commit into <dir>: one shallow fetch of exactly the
# commit recorded in tools/runtime-integrity.json, detached, no submodules. CI uses it, and so
# can anyone who needs the reference clone (npm run conformance, sites/hotel/test/wiring.test.mjs).
#   bash tools/fetch-upstream.sh <dir>        then: export AGENTIC_WEB_CLONE=<dir>
# <dir> must be missing, empty, or already a checkout of the pinned commit. The clone is test input
# only: nothing from it is ever copied into the repository (CLAUDE.md §10).
set -euo pipefail

dir=${1:?usage: fetch-upstream.sh <dir>}
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
pin() { node -e 'process.stdout.write(String(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))[process.argv[2]] ?? ""))' "$root/tools/runtime-integrity.json" "$1"; }
sha=$(pin commit)
url=$(pin upstream)

[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo "tools/runtime-integrity.json: commit is not a 40-character SHA: '$sha'" >&2; exit 1; }
[[ "$url" =~ ^https://github\.com/[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]] || { echo "tools/runtime-integrity.json: upstream is not a plain github.com repository URL: '$url'" >&2; exit 1; }

if [ -d "$dir/.git" ] && [ "$(git -C "$dir" rev-parse HEAD 2>/dev/null || true)" = "$sha" ]; then
  echo "already at $sha: $dir"
  exit 0
fi
if [ -e "$dir" ] && [ -n "$(ls -A "$dir")" ]; then
  echo "refusing: $dir exists, is not empty and is not a checkout of $sha" >&2
  exit 1
fi

mkdir -p "$dir"
git -C "$dir" init -q
# Byte-exact files: a Windows autocrlf=true would rewrite line endings and break the hash checks.
git -C "$dir" config core.autocrlf false
git -C "$dir" fetch -q --depth 1 --no-recurse-submodules "$url" "$sha"
git -C "$dir" -c advice.detachedHead=false checkout -q --detach FETCH_HEAD
got=$(git -C "$dir" rev-parse HEAD)
[ "$got" = "$sha" ] || { echo "fetched $got, expected $sha" >&2; exit 1; }
echo "fetched $sha into $dir"
