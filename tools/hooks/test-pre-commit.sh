#!/usr/bin/env bash
# Proves tools/hooks/pre-commit. Every case runs in a throwaway repo under a temp dir, never in
# the real repository. A refusal only counts if the hook itself refused (output has BLOCKED or
# the integrity failure text), so an unrelated git error cannot make a case pass.
# Usage: bash tools/hooks/test-pre-commit.sh   (also: npm run test:hooks)
set -uo pipefail

real=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
tmp=$(mktemp -d)
trap 'cd "$real" && rm -rf "$tmp"' EXIT
pass=0
failed=0

good() { pass=$((pass + 1)); echo "  ok   $1"; }
bad() { failed=$((failed + 1)); echo "  FAIL $1"; sed 's/^/       | /' "$tmp/out" | head -8; }

fresh_repo() {
  rm -rf "$tmp/r" && mkdir "$tmp/r" && cd "$tmp/r" || exit 2
  case "$(pwd)" in "$tmp"/*) ;; *) echo "refusing to run outside $tmp"; exit 2 ;; esac
  git init -q -b main
  git config user.email hook-test@example.invalid
  git config user.name hook-test
  git config commit.gpgsign false
  git config core.autocrlf false
  mkdir -p tools/hooks
  cp "$real/tools/hooks/pre-commit" tools/hooks/pre-commit
  cp "$real/tools/check-runtime-integrity.mjs" tools/check-runtime-integrity.mjs
  chmod +x tools/hooks/pre-commit
  git config core.hooksPath tools/hooks
}

put() { mkdir -p "$(dirname "$1")" && printf '%s\n' "$2" > "$1"; }

# Pin whatever is in sites/hotel/runtime now, the way the vendoring step will.
pin() {
  local files
  files=$(node tools/check-runtime-integrity.mjs --generate sites/hotel/runtime) || exit 2
  printf '{"upstream":"https://example.invalid/agentic-web","commit":"%s","sourceDir":"runtime","files":%s}\n' \
    "0000000000000000000000000000000000000000" "$files" > tools/runtime-integrity.json
}

refused() { # name
  if git commit -q -m test >"$tmp/out" 2>&1; then echo "(commit succeeded)" > "$tmp/out"; bad "$1"
  elif grep -qE 'BLOCKED|integrity check failed' "$tmp/out"; then good "$1"
  else bad "$1 (refused, but not by the hook)"; fi
}
accepted() { # name
  if git commit -q -m test >"$tmp/out" 2>&1; then good "$1"; else bad "$1"; fi
}

echo "pre-commit hook cases (throwaway repos in $tmp)"

fresh_repo; put notes.md "x"; git add notes.md
refused "staged Markdown file is refused"

fresh_repo; put docs/design.md "x"; git add docs/design.md
refused "staged nested Markdown file is refused"

fresh_repo; put scratchpad/idea.txt "x"; git add -f scratchpad/idea.txt
refused "force-added scratchpad file is refused"

fresh_repo; put sites/hotel/runtime/engine.js "export const v = 1;"; git add sites/hotel/runtime/engine.js
refused "runtime file without integrity JSON is refused"

fresh_repo; put sites/hotel/runtime/engine.js "export const v = 1;"; pin
git add sites/hotel/runtime tools/runtime-integrity.json; rm tools/check-runtime-integrity.mjs
refused "runtime file without the integrity checker is refused"

fresh_repo; put sites/hotel/runtime/engine.js "export const v = 1;"; put sites/hotel/runtime/lib/util.js "export const u = 2;"; pin
git add sites/hotel/runtime tools/runtime-integrity.json
accepted "runtime files matching the generated integrity JSON are accepted"

put sites/hotel/runtime/engine.js "export const v = 'tampered';"; git add sites/hotel/runtime/engine.js
refused "a later edit to a pinned runtime file is refused"

fresh_repo; put sites/hotel/runtime/engine.js "export const v = 1;"; pin; put sites/hotel/runtime/extra.js "x"
git add sites/hotel/runtime tools/runtime-integrity.json
refused "an extra runtime file that is not in the pin is refused"

fresh_repo; put README.md "# SHAPESHIFT"; git add README.md
accepted "README.md is accepted"

fresh_repo; put packages/core/src/index.ts "export {};"; git add packages
accepted "a normal .ts file is accepted"

echo "pre-commit hook: $pass passed, $failed failed"
[ "$failed" -eq 0 ]
