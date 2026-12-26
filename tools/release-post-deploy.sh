#!/usr/bin/env bash
# Post-deploy checks against the LIVE Cloudflare Pages sites. It deploys nothing and sets no secret. The default run calls
# no model; --real adds the checks that spend provider calls from the shared daily cap, so run those once, early.
#   bash tools/release-post-deploy.sh [site ...]          default sites: hotel steward taxi
#       1  node deploy/stage.mjs <sites>                   offline: rebuilds dist/deploy/<site> from this commit, to compare with
#       2  node deploy/check-deployed-integrity.mjs <site> the pinned runtime files are served byte for byte (SHA-256)
#       3  node deploy/smoke.mjs <site>                    files, headers, health, origin and session checks (no model call)
#   bash tools/release-post-deploy.sh --real [site ...]   then, on the hotel only where it says so:
#       4  node deploy/smoke.mjs <site> --stage1           what the judges' Stage 1 does: one chat, one provider call per site
#       5  conformance/check_site.mjs <hotel origin>       the upstream Stage 1 check; needs CONFORMANCE_OTARI_API_KEY and CHROME in
#                                                          the environment (this script never reads a key file or prints a value)
#       6  npm run test:prod-smoke (chromium)              real bookings in the demo stores and real model calls, on the hotel
# Run from the commit that was deployed, after `npm run sites:build`. Exit 0 only when nothing FAILED; a SKIP is counted and printed.
# Checks 1 to 3 need the checkout, the clone .cache/agentic-web (bash tools/fetch-upstream.sh .cache/agentic-web) and nothing else.
set -uo pipefail
cd "$(dirname "$0")/.."

REAL=0
sites=()
for arg in "$@"; do
  case "$arg" in
    --real) REAL=1 ;;
    hotel|steward|taxi) sites+=("$arg") ;;
    *) echo "usage: bash tools/release-post-deploy.sh [--real] [hotel|steward|taxi ...]"; exit 2 ;;
  esac
done
[ "${#sites[@]}" -eq 0 ] && sites=(hotel steward taxi)

pass=0 fail=0 skip=0
log="$(mktemp)"
trap 'rm -f "$log"' EXIT
ok()  { echo "ok   $1"; pass=$((pass + 1)); }
bad() { echo "FAIL $1"; fail=$((fail + 1)); }
na()  { echo "SKIP $1"; skip=$((skip + 1)); }
step() {
  local label="$1"; shift
  if "$@" >"$log" 2>&1; then ok "$label"; else bad "$label"; tail -n 20 "$log" | sed 's/^/       /'; fi
}
origin_of() {
  node --input-type=module -e "
    import { pathToFileURL } from 'node:url';
    const { prodOrigins } = await import(pathToFileURL(process.cwd() + '/tools/lib/dev-origins.mjs'));
    process.stdout.write(prodOrigins()[process.argv[1]] ?? '');
  " "$1"
}

echo "== live checks for: ${sites[*]} (commit $(git rev-parse --short HEAD), $([ "$REAL" -eq 1 ] && echo 'with the checks that spend provider calls' || echo 'no model call'))"
step "stage the sites offline (node deploy/stage.mjs ${sites[*]})" node deploy/stage.mjs "${sites[@]}"
for s in "${sites[@]}"; do
  step "$s: pinned runtime files served byte for byte" node deploy/check-deployed-integrity.mjs "$s"
  step "$s: smoke (files, headers, health, origin, session)" node deploy/smoke.mjs "$s"
done

if [ "$REAL" -eq 1 ]; then
  echo "== checks that spend provider calls"
  for s in "${sites[@]}"; do
    step "$s: Stage 1 round trip (one chat)" node deploy/smoke.mjs "$s" --stage1
  done
  hotel="$(origin_of hotel)"
  clone=".cache/agentic-web/conformance/check_site.mjs"
  if [ -z "$hotel" ]; then bad "could not read the hotel's production origin (sites/steward/data/peers.json)"
  elif [ ! -f "$clone" ]; then na "upstream check_site.mjs missing: bash tools/fetch-upstream.sh .cache/agentic-web"
  elif [ -z "${CONFORMANCE_OTARI_API_KEY:-}" ] || [ -z "${CHROME:-}" ]; then
    na "upstream Stage 1 on $hotel not run: set CONFORMANCE_OTARI_API_KEY (from your local key file, never pasted) and CHROME (path to Chrome 120+) first"
  else
    # VERIFY IN RUNTIME: check_site.mjs takes <url> and --chrome <path> (deploy checklist B10); the key comes from its environment.
    step "upstream Stage 1 on $hotel (check_site.mjs)" node "$clone" "$hotel" --chrome "$CHROME"
  fi
  if [ -n "$hotel" ]; then
    # The taxi and the Steward origins are derived from the hotel's host name (tests/prod-smoke/support/targets.ts).
    step "prod-smoke on $hotel (chromium, real bookings and model calls)" \
      env BASE_URL="$hotel" SS_SMOKE_REAL=1 npm run --silent test:prod-smoke -- --project=chromium
  fi
fi

echo "== summary: $pass ok, $fail FAILED, $skip skipped"
[ "$fail" -eq 0 ]
