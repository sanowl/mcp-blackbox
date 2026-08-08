# mcp-blackbox

A recording proxy for MCP servers. Point your MCP client at mcp-blackbox instead of the real server, and it forwards every call while capturing what actually happened — decoded at the protocol level, not just as opaque HTTP.

It's the companion to [fleetwatch](https://github.com/DIYA73/fleetwatch): fleetwatch answers "is it up right now", mcp-blackbox answers "what actually happened when it broke."

## How it works

- Register a target: the real URL of the MCP server you want recorded.
- mcp-blackbox gives you back a proxy URL (`/t/:targetId`) — point your MCP client there instead.
- POST, GET and DELETE are all relayed, so Streamable HTTP sessions work end to end. `Authorization`, `Mcp-Session-Id` and `Mcp-Protocol-Version` pass through both directions; `Accept` is always sent as `application/json, text/event-stream`.
- SSE responses stream to the client as they arrive and are captured frame by frame with per-frame timings.
- Every exchange is decoded into its JSON-RPC facts — method, id, tool name, error code, session — and indexed, so the dashboard can answer real questions instead of showing a list of blobs.

## What it captures

**Protocol-level decoding.** Each trace carries `rpcMethod`, `toolName`, `rpcId`, `errorCode` and `sessionId` as indexed columns. A `tools/call` that returns a normal result carrying `isError: true` is recorded as a failure — a tool failure the HTTP status will never tell you about.

**Session grouping.** `Mcp-Session-Id` is captured from both directions and indexed, so a whole session — initialize → tools/list → calls → teardown — can be pulled back with `GET /traces?sessionId=`. When something breaks, the session is the unit you actually care about.

**Structural diff and replay.** Any two traces can be diffed field by field. Any recorded call can be re-fired at its target or at staging, and the new response diffed against what was captured — your real traffic becomes a regression check.

**Schema conformance.** The advertised `inputSchema` is checked against the arguments that actually flowed through: missing required properties, wrong types, undeclared properties, and tools called but never advertised.

**Queryable from an agent.** mcp-blackbox is itself an MCP server at `/mcp`, so an agent whose tool call just failed can ask what happened.

**Tool-schema drift.** Every `tools/list` response is snapshotted. When the contract changes the diff is recorded and classified: a removed tool, a newly required parameter or a changed parameter type is breaking; a new optional parameter or a reworded description is not.

**Error fingerprinting.** Failures are normalised — ids, numbers, urls and timestamps collapsed — and grouped, so ten thousand identical timeouts become one incident with a count and a first/last-seen rather than ten thousand rows.

**Latency stats.** p50/p95/p99 and error rate per method and per tool.

**Redaction.** `Authorization`, cookies and any key that looks like a credential are redacted before anything is written to Postgres, preserving key order so a redacted trace still reads like the original. Extra keys and JSON paths are configured per process with `REDACT_KEYS` / `REDACT_PATHS`, using `*` for one segment and `**` for any depth.

## Retention

Non-pinned traces beyond the newest 200 per target are pruned by a sweep every 5 minutes. Failures are pinned the moment they're recorded, so they are never pruned. The sweep is a single `DELETE` guarded by a Postgres advisory lock, so running several instances doesn't mean several concurrent sweeps.

## Security

- The management API is guarded by `API_KEY` when set — `X-API-Key`, `Authorization: Bearer`, or `?apiKey=` for websockets, compared in constant time. Proxy routes are never guarded: they're addressed by an unguessable target id, and MCP clients carry their own credentials for the target.
- Registering a target pointing at a loopback, RFC1918, link-local, CGNAT or cloud-metadata address is refused unless `ALLOW_PRIVATE_TARGETS=true`. The resolved IP is checked again at dial time, so a public hostname that resolves to a private address is still blocked.
- The schema is created with idempotent `CREATE TABLE IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS` under an advisory lock. Nothing is ever dropped automatically.

## Run it locally

Everything is driven from the repo root. There is no `package.json` at the root — the dashboard lives in `web/`, the backend in `goapi/`.

```bash
brew install postgresql@16 && brew services start postgresql@16   # once
brew install go node                                              # once

make check    # tells you exactly what is still missing
make setup    # creates the database, the env files, installs web deps
make dev      # proxy on :3011, dashboard on :3000
```

`make check` is safe to run at any time and names the fix for anything it can't find. `make dev` runs both processes and stops both on ctrl-c; `make api` and `make web` run them separately.

No Redis is needed. `docker-compose up -d` starts Postgres on port 5433 instead if you'd rather not run it natively — point `DATABASE_URL` in `goapi/.env` at that port if you do.

Then register a target in the dashboard and point your MCP client at the `/t/{targetId}` URL it shows you.

## API

| Route | Purpose |
| --- | --- |
| `POST GET DELETE /t/:targetId` · `/t/:targetId/*` | the proxy itself |
| `GET /traces?targetId=&method=&tool=&status=&sessionId=&fingerprint=&q=&pinned=&since=&before=&beforeId=&limit=` | filtered, keyset-paged trace list |
| `GET DELETE /traces/:id` | full trace · delete |
| `POST DELETE /traces/:id/pin` | pin · unpin |
| `GET /traces/:id/diff?against=:otherId` | structural diff of two calls |
| `GET POST /targets` · `GET PATCH DELETE /targets/:id` | manage targets |
| `GET /targets/:id/stats?window=24h` | latency percentiles, error rate, top methods and tools, time series |
| `GET /targets/:id/issues` | failures grouped by fingerprint |
| `GET /targets/:id/tools` | current contract, previous contract, and the drift between them |
| `GET /targets/:id/conformance` | recorded calls checked against the advertised tool schemas |
| `POST /traces/:id/replay` · `GET /traces/:id/replays` | re-fire a recorded call and diff it |
| `POST /mcp` | mcp-blackbox as an MCP server, for querying from an agent |
| `GET /ws` · `GET /socket.io/` | live trace feed |
| `GET /health` · `/livez` · `/readyz` | liveness and database readiness |

## Not here yet

Outbound webhooks. Nothing pushes an alert when a new error or a breaking drift appears — you poll `/targets/{id}/issues` or watch the live feed.

## Stack

Go, pgx, Postgres — Next.js, Tailwind. Deploys as a single static binary; see `goapi/`.
