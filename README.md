# mcp-blackbox

A recording proxy for MCP servers. Point your MCP client at mcp-blackbox instead of the real server, and it forwards every call while capturing the full request and response. Errors are pinned and kept forever; everything else is pruned to a budget of 200 calls per target, spent on covering as many distinct kinds of call as possible rather than on the most recent ones.

It's the companion to [fleetwatch](https://github.com/DIYA73/fleetwatch): fleetwatch answers "is it up right now", mcp-blackbox answers "what actually happened when it broke."

## How it works

- Register a target: the real URL of the MCP server you want recorded.
- mcp-blackbox gives you back a proxy URL (`/t/:targetId`) — point your MCP client there instead.
- Every call is forwarded to the real server, and the full request/response pair is stored.
- A call counts as an error if the connection fails, times out, the HTTP status isn't 2xx, or the response carries a JSON-RPC `error`. Error traces are pinned immediately and never auto-deleted.
- A scheduled sweep (every 5 minutes by default) prunes non-pinned traces down to `TRACES_KEPT_PER_TARGET` per target — by coverage, not by recency. See below.
- A body larger than `MAX_CAPTURED_BYTES` (1mb by default) is stored as a marker holding its real size and its opening bytes, rather than in full. `truncated` on the trace says it happened.
- The dashboard shows live traces per target over WebSocket, and lets you drill into any call's full JSON.

Every exchange is decoded into its JSON-RPC facts at record time — method, id, tool name, error code, session, batch size — and stored as indexed columns, so traces are queryable instead of opaque:

```
GET /traces?targetId=…&method=tools/call&tool=search_*&status=error
GET /traces?targetId=…&sessionId=…&toolFailed=true
```

`toolFailed` is worth knowing about: a `tools/call` can come back HTTP 200 with a clean JSON-RPC result that carries `isError: true`. Neither the status code nor the error envelope shows it, so it is recorded separately.

## Retention spends its budget on coverage

Keeping the newest N per target is the obvious policy and the wrong objective. A target that makes ten thousand routine health checks and three interesting calls spends its whole budget on the health checks, and the sweep deletes the only example of the thing you would have wanted to look at.

So the budget buys coverage instead. Every non-pinned trace is ranked within its own shape — method, tool, status, tool-failure — and the budget is spent depth-first across shapes: the newest of every shape before the second-newest of any shape. That retains `min(budget, distinct shapes)` shapes, the most any selection of that size can retain, and recency stays the tie-break so the ordinary case still keeps the newest. It is not a heuristic: when every element covers exactly one shape, greedy maximum-coverage reduces to precisely this round robin.

The policy exists twice — as `select-survivors.ts`, which is readable, and as the SQL in `prune-query.ts`, which is what runs. `prune-query.pg.spec.ts` runs both against generated data and requires them to agree, so the readable one earns its keep as an oracle instead of being a second thing to maintain. It needs a Postgres: CI provides one, and locally it reads `TEST_DATABASE_URL` or `DATABASE_URL`.

Verified end to end: registered a target, proxied a real success and a real failure through it, confirmed both were captured correctly and only the failure was pinned.

## Run it locally (Mac, using your existing Homebrew Postgres/Redis)

Same Postgres and Redis you already run for fleetwatch — just a different database.

```bash
brew services start postgresql
brew services start redis

psql postgres -c "CREATE USER mcpblackbox WITH PASSWORD 'mcpblackbox';"
psql postgres -c "CREATE DATABASE mcpblackbox OWNER mcpblackbox;"

cd api
cp .env.example .env
npm install
npm run start:dev             # http://localhost:3011
```

Then in a new terminal tab:

```bash
cd ../web
cp .env.local.example .env.local
npm install
npm run dev                   # http://localhost:3000
```

Prefer containers? `docker-compose up -d` from the repo root starts Postgres on port 5433 and Redis on port 6380 (different from fleetwatch's compose file, so both can run at once) — update `api/.env` to match those ports if you go this route.

## What's stubbed for v1

- No auth yet — fine for local/personal use.
- `synchronize: true` on TypeORM creates tables automatically for local dev. Swap for real migrations before production.
- Request/response bodies are redacted before they are stored — anything whose key looks like a credential (`authorization`, `password`, `token`, `apiKey`, `secret`, …) becomes `[redacted]`. Add your own with `REDACT_KEYS=customerRef,internalId` and `REDACT_PATHS=params.arguments.query,**.ssn` (`*` matches one segment, `**` any depth). Redaction is key-name based, so a secret in a field named something innocuous still lands in Postgres.

## Stack

NestJS, TypeORM, BullMQ, Postgres, Redis, Socket.IO — Next.js, Tailwind.
