#!/usr/bin/env bash
# Run the VoiceOver checks by hand on a Mac (docs/testing.md §8). Written for Vishav's MacBook.
#
#   bash tests/sr/run-on-mac.sh             run the five VoiceOver specs and compare with the saved transcripts
#   bash tests/sr/run-on-mac.sh --update    record the transcripts (SR_UPDATE=1). Only after you have listened to the
#                                           run, and never to turn a red run green (CLAUDE.md §13.4)
#   bash tests/sr/run-on-mac.sh --dry-run   print every step and run none of them (works on any OS)
#   bash tests/sr/run-on-mac.sh --yes       do not stop at the manual setup checklist (when it is already done)
#
# What it does, in order: (1) checks this is a Mac with Node 22, (2) installs what is missing, (3) walks you through
# the one-time VoiceOver permissions, (4) makes sure the hotel is being served on this machine, (5) runs the
# specs, (6) tells you where the transcripts are. VoiceOver will SPEAK, loudly, and take over the keyboard focus of the
# Safari window: leave the Mac alone until it ends (about 10 to 15 minutes), and turn the volume down first.
# CI does not run this on every push: the macOS job is workflow_dispatch only (tests/sr/ci/sr-macos.yml).
#
# Nothing here changes package.json, the lock file, the repository or system settings. It only prints what to do.
set -euo pipefail

DRY=0 UPDATE=0 YES=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY=1 ;;
    --update) UPDATE=1 ;;
    --yes) YES=1 ;;
    -h|--help) sed -n '2,16p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) echo "unknown option: $arg (try --help)" >&2; exit 2 ;;
  esac
done

cd "$(dirname "${BASH_SOURCE[0]}")/../.."   # the repository root: every path below is relative to it
say() { printf '\n== %s\n' "$*"; }
run() { printf '+ %s\n' "$*"; if [ "$DRY" -eq 0 ]; then "$@"; fi; }
# In a dry run a problem is a note; in a real run it stops here.
need() { if [ "$DRY" -eq 1 ]; then echo "  (dry run) would stop: $1"; else echo "STOP: $1" >&2; exit 1; fi; }

# ---- 1. This machine ------------------------------------------------------------------------------------------------
say "1. Checking this machine"
[ "$(uname -s)" = "Darwin" ] || need "VoiceOver runs on macOS only (this is $(uname -s)). Run this on the MacBook."
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
[ "$NODE_MAJOR" -ge 22 ] || need "Node 22 or newer is needed (found ${NODE_MAJOR}). Install it from nodejs.org or with nvm."

# ---- 2. Install -----------------------------------------------------------------------------------------------------
say "2. Installing"
run npm ci                                  # exact versions from package-lock.json
if [ ! -d node_modules/@guidepup/playwright ] || [ ! -d node_modules/@guidepup/guidepup ]; then
  echo "  The Guidepup packages are not installed. Install them once (this edits package.json and the lock file;"
  echo "  commit that change, or ask main to):"
  echo "      npm i -D @guidepup/guidepup @guidepup/playwright @guidepup/virtual-screen-reader"
  need "@guidepup/guidepup and @guidepup/playwright are not installed."
fi
run npx playwright install webkit           # the browser VoiceOver will read (needed once per Playwright version)
# The hotel's engine bundle is generated and not committed; build it when it is missing.
if [ ! -f sites/hotel/shapeshift/shapeshift.js ]; then
  run bash tools/fetch-upstream.sh .cache/agentic-web
  run npm run sites:build
fi

# ---- 3. VoiceOver permissions (once per Mac, by hand) -------------------------------------------------------------
say "3. VoiceOver setup (once per Mac). Do these in System Settings, then press Enter"
cat <<'STEPS'
  a. System Settings > Privacy & Security > Accessibility: switch ON the app you run this script from
     (Terminal, iTerm or Visual Studio Code). Quit and reopen that app afterwards.
  b. System Settings > Privacy & Security > Automation: when macOS asks, let that app control "System Events"
     and "VoiceOver". If you were not asked, run the tests once; the question appears on the first run.
  c. Open VoiceOver Utility (Spotlight: "VoiceOver Utility") > General: tick
     "Allow VoiceOver to be controlled with AppleScript".
  d. VoiceOver must be OFF when the run starts. If the VoiceOver Quick Start tutorial has never been closed,
     press Cmd+F5 once, close the tutorial, then press Cmd+F5 again to turn VoiceOver off.
  e. Quit Safari and any other browser you care about; the run opens its own window and VoiceOver speaks all of it.
  Optional, vendor shortcut: `npx @guidepup/setup` does a, b and c for you. It is NOT an approved dependency
  (docs/dependencies.md): ask Vishav before you run it, and do not add it to package.json.
STEPS
# VERIFY IN MACOS: the preference name below. It only reports; a wrong name prints "not found" and changes nothing.
if [ "$DRY" -eq 0 ]; then
  ENABLED="$(defaults read com.apple.VoiceOver4/default SCREnableAppleScript 2>/dev/null || echo "not found")"
  echo "  AppleScript control of VoiceOver (1 = on): ${ENABLED}"
fi
if [ "$YES" -eq 0 ] && [ "$DRY" -eq 0 ]; then read -r -p "  Press Enter when the steps are done (Ctrl+C to stop) " _; fi

# ---- 4. Serve the hotel ---------------------------------------------------------------------------------------------
# The same static server as the e2e suite (tests/support/serve.mjs); ports from tests/support/sites.ts.
say "4. Serving the hotel"
BASE="${SS_E2E_PORT_BASE:-8781}"
URL="http://127.0.0.1:${BASE}/"
SERVER_PID=""
stop_server() { if [ -n "$SERVER_PID" ]; then kill "$SERVER_PID" 2>/dev/null || true; fi; }
trap stop_server EXIT
if [ "$DRY" -eq 0 ] && curl -fsS -o /dev/null "$URL" 2>/dev/null; then
  echo "  The hotel is already served on ${URL}; using that one."
else
  printf '+ node tests/support/serve.mjs hotel=%s taxi=%s steward=%s &\n' "$BASE" "$((BASE + 1))" "$((BASE + 2))"
  if [ "$DRY" -eq 0 ]; then
    node tests/support/serve.mjs "hotel=${BASE}" "taxi=$((BASE + 1))" "steward=$((BASE + 2))" &
    SERVER_PID=$!
    for _ in $(seq 1 30); do curl -fsS -o /dev/null "$URL" 2>/dev/null && break; sleep 0.5; done
    curl -fsS -o /dev/null "$URL" || { echo "STOP: the hotel did not answer on ${URL}" >&2; exit 1; }
  fi
fi

# ---- 5. Run ---------------------------------------------------------------------------------------------------------
say "5. Running the VoiceOver specs (turn the volume down; do not touch the Mac until it ends)"
if [ "$UPDATE" -eq 1 ]; then export SR_UPDATE=1; echo "  SR_UPDATE=1: transcripts will be WRITTEN, not compared."; fi
STATUS=0
set +e
run npx playwright test -c tests/sr/playwright.sr.config.ts --project=voiceover   # same as: npm run sr
STATUS=$?
set -e

# ---- 6. Where things are --------------------------------------------------------------------------------------------
say "6. Results"
cat <<'WHERE'
  Saved transcripts (compared on every run; written only with --update):
      tests/sr/__transcripts__/<scenario>.<mode>.txt        one phrase per line, as VoiceOver spoke it
  What THIS run spoke (every test, pass or fail; look here when a comparison fails):
      .cache/sr/**/<scenario>.<mode>.actual.txt             (and in the Playwright report, under "Attachments")
  Diff after a run with --update:   git diff -- tests/sr/__transcripts__
  Listen first. A transcript is evidence only if a person heard the run and agrees with it. Commit a changed
  transcript with the reason in the message. Never use --update to make a red run green.
WHERE
if [ "$STATUS" -ne 0 ]; then echo; echo "The run FAILED (exit ${STATUS}). Read the first failure above, then the .actual.txt of that test."; fi
exit "$STATUS"
