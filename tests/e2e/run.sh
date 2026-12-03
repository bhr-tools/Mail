#!/bin/sh
# Runs the browser tests against throwaway instances of the current code
# (sample mail served from memory): the smoke test on one account, the
# layout of the search filters on several. Python, Playwright and Chromium
# come from nixpkgs. Screenshots go to tests/e2e/out.
set -eu
cd "$(dirname "$0")/../.."
mkdir -p tests/e2e/out
tmp=$(mktemp -d)
pid=
trap 'kill $pid 2>/dev/null || true; rm -rf "$tmp"' EXIT

go build -tags e2e -o "$tmp/mail" ./cmd/server

python=$(nix build --no-link --print-out-paths --impure --expr \
  'let p = import (builtins.getFlake "nixpkgs") {}; in p.python3.withPackages (ps: [ ps.playwright ])')
browsers=$(nix build --no-link --print-out-paths --impure --expr \
  'let p = import (builtins.getFlake "nixpkgs") {}; in p.playwright-driver.browsers')

# run <script> [accounts]: a fresh instance, then the script against it.
run() {
  rm -rf "$tmp/data"
  MAIL_E2E_ACCOUNTS="${2:-}" "$tmp/mail" -port 18090 -data-dir "$tmp/data" >"$tmp/server.log" 2>&1 &
  pid=$!
  sleep 1
  PLAYWRIGHT_BROWSERS_PATH="$browsers" BASE_URL=http://localhost:18090 OUT=tests/e2e/out \
    "$python/bin/python3" -I "tests/e2e/$1" || { cat "$tmp/server.log"; exit 1; }
  kill $pid; wait $pid 2>/dev/null || true
}

if [ "${1:-}" != layout ]; then run smoke.py; fi
run layout.py "perso:Perso,inp:INP,aen7:AEN7"
