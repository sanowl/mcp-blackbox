#!/usr/bin/env bash
set -uo pipefail

cd "$(dirname "$0")/.."

pids=()

shutdown() {
  echo
  echo "stopping"
  for pid in "${pids[@]:-}"; do
    [ -n "$pid" ] && kill "$pid" 2>/dev/null
  done
  wait 2>/dev/null
  exit 0
}

trap shutdown INT TERM

echo "starting the recording proxy on http://localhost:3011"
(cd goapi && go run ./cmd/blackbox) &
pids+=($!)

sleep 3

echo "starting the dashboard on http://localhost:3000"
(cd web && npm run dev) &
pids+=($!)

echo
echo "dashboard  http://localhost:3000"
echo "api        http://localhost:3011/health"
echo "press ctrl-c to stop both"
echo

wait
