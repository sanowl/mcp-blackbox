#!/usr/bin/env bash
set -uo pipefail

DB_URL="${DATABASE_URL:-postgres://mcpblackbox:mcpblackbox@localhost:5432/mcpblackbox}"
ok=0

say() { printf '  %s %s\n' "$1" "$2"; }

echo "checking prerequisites"

if command -v go >/dev/null 2>&1; then
  say "ok  " "go $(go version | awk '{print $3}')"
else
  say "MISS" "go — install with: brew install go"
  ok=1
fi

if command -v node >/dev/null 2>&1; then
  say "ok  " "node $(node --version)"
else
  say "MISS" "node — install with: brew install node"
  ok=1
fi

if command -v psql >/dev/null 2>&1 || [ -x /opt/homebrew/opt/postgresql@16/bin/psql ]; then
  say "ok  " "postgres client found"
else
  say "MISS" "postgres — install with: brew install postgresql@16 && brew services start postgresql@16"
  ok=1
fi

if command -v pg_isready >/dev/null 2>&1 && pg_isready -q 2>/dev/null; then
  say "ok  " "postgres is accepting connections"
elif [ -x /opt/homebrew/opt/postgresql@16/bin/pg_isready ] && /opt/homebrew/opt/postgresql@16/bin/pg_isready -q 2>/dev/null; then
  say "ok  " "postgres is accepting connections"
else
  say "MISS" "postgres is not running — start it with: brew services start postgresql@16"
  ok=1
fi

if [ ! -f goapi/.env ]; then
  say "MISS" "goapi/.env — create it with: make setup"
  ok=1
else
  say "ok  " "goapi/.env"
fi

if [ ! -f web/.env.local ]; then
  say "MISS" "web/.env.local — create it with: make setup"
  ok=1
else
  say "ok  " "web/.env.local"
fi

if [ ! -d web/node_modules ]; then
  say "MISS" "web/node_modules — install with: make setup"
  ok=1
else
  say "ok  " "web dependencies"
fi

echo
if [ "$ok" -eq 0 ]; then
  echo "all good — run: make dev"
else
  echo "fix the MISS lines above, then run: make setup"
fi

exit "$ok"
