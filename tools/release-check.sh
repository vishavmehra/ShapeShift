#!/usr/bin/env bash
# Pre-release checks (secrets, what would be committed, the repo's own guards). Read only: it changes nothing, deploys nothing,
# calls no model and prints no secret value (the guards print file, line and rule; gitleaks runs with --redact; R13).
#   bash tools/release-check.sh              the checks below
#   bash tools/release-check.sh --release    also fail while a copy table is not reviewed (npm run check:release)
#   bash tools/release-check.sh --full       also run `npm run check` and the deploy tests (slow, heavy on the CPU)
# Exit 0 only when nothing FAILED. A SKIP is printed and counted, never hidden: read the summary line.
#   A  secrets: gitleaks over the full history and over exactly what would be committed; the repo's own guards (key literals,
#      H1 to H10, thresholds, file size); the pinned runtime hash; secret-looking file names anywhere in history
#   B  what git would commit: no Markdown but README.md, nothing under scratchpad/, no .dev.vars, .env, .pem or .key file,
#      staged or not, and every local .dev.vars is ignored
#   C  the release gate: reviewedBy and reviewedOn of every copy table
set -uo pipefail
cd "$(dirname "$0")/.."

RELEASE=0
FULL=0
for arg in "$@"; do
  case "$arg" in
    --release) RELEASE=1 ;;
    --full) FULL=1 ;;
    *) echo "usage: bash tools/release-check.sh [--release] [--full]"; exit 2 ;;
  esac
done

pass=0 fail=0 skip=0
log="$(mktemp)"
trap 'rm -f "$log"; [ -n "${export_dir:-}" ] && rm -rf "$export_dir"' EXIT
ok()   { echo "ok   $1"; pass=$((pass + 1)); }
bad()  { echo "FAIL $1"; fail=$((fail + 1)); }
na()   { echo "SKIP $1"; skip=$((skip + 1)); }
# step <label> <command...>: ok when the command exits 0; on failure show the last lines of its output (names only).
step() {
  local label="$1"; shift
  if "$@" >"$log" 2>&1; then ok "$label"; else bad "$label"; tail -n 15 "$log" | sed 's/^/       /'; fi
}
# none <label> <names>: ok when <names> is empty, else FAIL listing them (file names only).
none() {
  if [ -z "$2" ]; then ok "$1"; else bad "$1"; printf '%s\n' "$2" | head -n 15 | sed 's/^/       /'; fi
}

SECRET_NAMES='(^|/)(\.dev\.vars|\.env(\..+)?|signing\.key.*|[^/]+\.(pem|key))$'
NOT_EXAMPLE='\.example$'
MD_NAMES='\.(md|markdown)$'

echo "== state: branch $(git rev-parse --abbrev-ref HEAD), $(git rev-list --count main..HEAD 2>/dev/null || echo '?') commit(s) ahead of main, $(git status --short | wc -l | tr -d ' ') uncommitted path(s)"

echo "== A. secrets and guards"
for guard in check-hygiene check-hygiene-privacy check-thresholds check-headers check-filesize check-core-surface check-site-sources check-key-literals check-runtime-integrity; do
  step "node tools/$guard.mjs" node "tools/$guard.mjs"
done

gl=""
if command -v gitleaks >/dev/null 2>&1; then gl="gitleaks"
else for p in .cache/gitleaks/gitleaks.exe .cache/gitleaks/gitleaks; do [ -x "$p" ] && gl="$p" && break; done; fi
if [ -n "$gl" ]; then
  # VERIFY IN GITLEAKS 8.30.1: `git` and `dir` subcommands, --redact, --config, --exit-code (CI uses the same `git` line).
  step "gitleaks: full history ($("$gl" version 2>/dev/null | head -n 1))" "$gl" git --redact --no-banner --config .gitleaks.toml --exit-code 1 .
  # Exactly what `git add -A` would commit (tracked and untracked, not ignored), copied out so the ignored .dev.vars is not scanned.
  export_dir="$(mktemp -d)"
  # VERIFY IN GIT BASH: GNU tar reads a NUL-separated list with --null -T -.
  if git ls-files -z --cached --others --exclude-standard | tar --null -T - -cf - 2>/dev/null | tar -x -C "$export_dir" 2>/dev/null; then
    step "gitleaks: the tree that would be committed" "$gl" dir --redact --no-banner --config .gitleaks.toml --exit-code 1 "$export_dir"
  else
    bad "could not copy the would-be-committed tree for the gitleaks scan"
  fi
else
  na "gitleaks is not installed: the full-history scan did not run here. The CI job 'secrets' (ci.yml) runs it on the pushed branch; wait for it green before the merge to main. Binary: https://github.com/gitleaks/gitleaks/releases/tag/v8.30.1 (check the SHA-256 against the release's checksums file) into .cache/gitleaks/"
fi
none "history: no .dev.vars, .env, .pem, .key or signing key file was ever added" \
  "$(git log --all --name-only --pretty=format: | sort -u | grep -E "$SECRET_NAMES" | grep -v -E "$NOT_EXAMPLE")"

echo "== B. what git would commit"
staged="$(git diff --cached --name-only --diff-filter=ACMR)"
would="$(git ls-files --cached --others --exclude-standard)"
none "staged: no Markdown file but README.md" "$(printf '%s\n' "$staged" | grep -iE "$MD_NAMES" | grep -vx 'README.md')"
none "staged: nothing under scratchpad/" "$(printf '%s\n' "$staged" | grep -E '(^|/)scratchpad/')"
none "staged: no .dev.vars, .env, .pem or .key file" "$(printf '%s\n' "$staged" | grep -E "$SECRET_NAMES" | grep -v -E "$NOT_EXAMPLE")"
none "git add -A would add no Markdown file but README.md" "$(printf '%s\n' "$would" | grep -iE "$MD_NAMES" | grep -vx 'README.md')"
none "git add -A would add nothing under scratchpad/, docs/ or .claude/" "$(printf '%s\n' "$would" | grep -E '(^|/)(scratchpad|docs|\.claude)/|^CLAUDE\.md$')"
none "git add -A would add no secret file" "$(printf '%s\n' "$would" | grep -E "$SECRET_NAMES" | grep -v -E "$NOT_EXAMPLE")"
unignored=""
for f in $(find . -name '.dev.vars*' -not -name '*.example' -not -path './node_modules/*' -not -path './.git/*' 2>/dev/null); do
  git check-ignore -q "$f" || unignored="$unignored$f"$'\n'
done
none "every local .dev.vars file is git-ignored" "${unignored%$'\n'}"
none "no .dev.vars in a staged deploy folder (dist/deploy)" "$(find dist/deploy -name '.dev.vars*' -not -name '*.example' 2>/dev/null)"

echo "== C. release gate (copy tables reviewed)"
if [ "$RELEASE" -eq 1 ]; then step "npm run check:release" npm run --silent check:release
else
  node tools/check-release.mjs 2>&1 | tail -n 12 | sed 's/^/       /'
  na "the review gate was only reported: add --release to fail on a table that is still pending"
fi

if [ "$FULL" -eq 1 ]; then
  echo "== full"
  step "npm run check" npm run --silent check
  step "npm run test:deploy" npm run --silent test:deploy
fi

echo "== summary: $pass ok, $fail FAILED, $skip skipped"
[ "$fail" -eq 0 ]
