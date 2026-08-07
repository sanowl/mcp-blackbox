.PHONY: help check setup db dev api web test build clean

PSQL := $(shell command -v psql 2>/dev/null || echo /opt/homebrew/opt/postgresql@16/bin/psql)

help:
	@echo "mcp-blackbox"
	@echo
	@echo "  make check    see what is missing before anything else"
	@echo "  make setup    create the database, env files and install web deps"
	@echo "  make dev      run the proxy (:3011) and the dashboard (:3000)"
	@echo
	@echo "  make api      run only the proxy"
	@echo "  make web      run only the dashboard"
	@echo "  make test     run the Go test suite"
	@echo "  make build    build the proxy binary into goapi/bin"

check:
	@bash scripts/preflight.sh

db:
	@$(PSQL) postgres -c "CREATE USER mcpblackbox WITH PASSWORD 'mcpblackbox';" 2>/dev/null || true
	@$(PSQL) postgres -c "CREATE DATABASE mcpblackbox OWNER mcpblackbox;" 2>/dev/null || true
	@echo "database ready: postgres://mcpblackbox:mcpblackbox@localhost:5432/mcpblackbox"

setup: db
	@test -f goapi/.env || cp goapi/.env.example goapi/.env
	@test -f web/.env.local || cp web/.env.local.example web/.env.local
	@cd web && npm install --silent
	@echo "setup complete — run: make dev"

dev:
	@bash scripts/dev.sh

api:
	@cd goapi && go run ./cmd/blackbox

web:
	@cd web && npm run dev

test:
	@cd goapi && go test ./... -count=1

build:
	@cd goapi && $(MAKE) build

clean:
	@cd goapi && $(MAKE) clean
