# mcp-blackbox goapi

A Go implementation of the mcp-blackbox backend: a recording proxy for MCP servers that forwards every call to the real server and stores the full request/response pair.

This is the only backend. The `web/` dashboard talks to it directly.

## What it does beyond forwarding

- **Decodes JSON-RPC.** Every trace records the method, id, tool name, batch size, notification flag, and any error code — so you can filter by "every failing `tools/call` on `search_docs`" instead of grepping payloads.
- **Records streams frame by frame.** SSE responses are relayed to the caller as they arrive and captured in parallel; each frame is stored with the millisecond it landed, so a slow stream is visible as a timeline rather than one blob.
- **Redacts before storing.** Authorization headers, tokens, passwords and API keys are replaced with `[redacted]` on the way into Postgres. Key order in the payload is preserved, so a redacted trace still reads like the original. Extra keys and paths are configurable.
- **Fingerprints failures.** Error messages are normalised (uuids, urls, timestamps, numbers → placeholders) and hashed, so a thousand instances of the same failure group into one issue with a count and a first/last seen.
- **Tracks tool drift.** Successive `tools/list` responses are compared; removed tools, newly required parameters, and changed parameter types are flagged as breaking.
- **Refuses to be an SSRF gadget.** Target URLs are checked at registration and again at dial time against the resolved IP, so a public hostname that resolves to `169.254.169.254` still gets blocked.

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/health`, `/livez`, `/readyz` | liveness and database readiness |
| `GET` `POST` | `/targets` | list and register targets |
| `GET` `PATCH` `DELETE` | `/targets/{id}` | read, rename/retarget, delete (deletes its traces) |
| `GET` | `/targets/{id}/stats?window=24h` | volume, error rate, p50/p95/p99 latency, top methods and tools, time series |
| `GET` | `/targets/{id}/issues` | failures grouped by fingerprint, most frequent first |
| `GET` | `/targets/{id}/tools` | current tool catalogue, previous catalogue, and the drift between them |
| `GET` | `/targets/{id}/conformance` | recorded `tools/call` traffic checked against the advertised inputSchema/outputSchema |
| `GET` | `/traces` | filter by `targetId`, `status`, `method`, `tool`, `sessionId`, `fingerprint`, `pinned`, `toolFailed`, `q`, `since`, keyset page with `before`/`beforeId`; `fields=summary` omits bodies, headers and frames |
| `GET` `DELETE` | `/traces/{id}` | read or delete one trace |
| `POST` `DELETE` | `/traces/{id}/pin` | pin or unpin (pinned traces survive retention forever) |
| `GET` | `/traces/{id}/diff?against={otherId}` | structural JSON diff of two calls' requests and responses |
| `POST` | `/traces/{id}/replay` | re-fire a recorded call at its target or an override URL and diff the response |
| `GET` | `/traces/{id}/replays` | replay history for one call |
| `POST` | `/mcp` | mcp-blackbox exposed as an MCP server — query the trace store from an agent |
| `GET` | `/ws`, `/socket.io/` | live trace feed, optionally filtered with `?targetId=` |
| `GET` `POST` `DELETE` | `/t/{targetId}`, `/t/{targetId}/{path...}` | the recording proxy |

`/socket.io/` implements the Engine.IO v4 websocket transport that `socket.io-client` uses, which is what the dashboard connects with. `/ws` is a plain WebSocket that emits `{"event":..., "data":...}` for anything that isn't socket.io.

## Schema conformance

`GET /targets/{id}/conformance` pairs the target's advertised tool contract with the traffic that actually flowed through the proxy, and reports:

- arguments that violate the declared `inputSchema` — missing required properties, wrong types, undeclared properties when `additionalProperties: false`, enum/range/length/pattern breaches
- `structuredContent` results that violate a declared `outputSchema`
- tools called but never advertised
- tools advertised but never called

The validator covers the JSON Schema subset MCP tools use in practice: `type`, `required`, `properties`, `additionalProperties`, `items`, `enum`, `const`, numeric bounds, string length and pattern, and `allOf`/`anyOf`/`oneOf`. `$ref` is skipped rather than guessed at.

## Replay

`POST /traces/{id}/replay` re-fires a recorded call and diffs the new response against what was captured. Optional body: `{"targetUrl": "https://staging...", "headers": {"Authorization": "Bearer ..."}}`.

Recorded credentials were redacted on the way in, so supply a fresh `Authorization` header at replay time. The comparison is redacted-against-redacted, so a rotating token does not read as a difference.

## Using mcp-blackbox from an agent

`POST /mcp` speaks MCP. Point a client at it and the trace store becomes queryable: `list_targets`, `search_traces`, `get_trace`, `list_failures`, `tool_drift`, `schema_violations`, `target_stats`. An agent whose tool call just failed can ask why.

## Run it

```bash
brew services start postgresql
psql postgres -c "CREATE USER mcpblackbox WITH PASSWORD 'mcpblackbox';"
psql postgres -c "CREATE DATABASE mcpblackbox OWNER mcpblackbox;"

cd goapi
cp .env.example .env
make run                      # http://localhost:3011
```

The schema is created on boot with `CREATE TABLE IF NOT EXISTS` plus `ADD COLUMN IF NOT EXISTS` per column, under a Postgres advisory lock, so starting several instances at once is safe and an existing database is adopted rather than clobbered.

Point the dashboard at it with `NEXT_PUBLIC_API_URL=http://localhost:3011` in `web/.env.local`, then register a target and point your MCP client at the `/t/{targetId}` URL it gives back.

## Configuration

Everything is environment driven; see `.env.example`. `DATABASE_URL` is the only required value. Notable ones:

- `API_KEY` — when set, the control endpoints require it via `X-API-Key`, `Authorization: Bearer`, or `?apiKey=` for websockets. The `/t/` proxy path stays open, since MCP clients carry their own credentials for the target.
- `ALLOW_PRIVATE_TARGETS` — off by default. Turn it on to record an MCP server running on localhost.
- `REDACT_KEYS` / `REDACT_PATHS` — extra key names and dotted paths (`params.arguments.query`, `**.ssn`) to redact on top of the defaults.
- `MAX_CAPTURED_BYTES` — how much of a response is stored. The caller always receives the whole thing; only the stored copy is capped, and the trace is marked `truncated`.
- `TRACES_KEPT_PER_TARGET` — non-pinned traces beyond this many per target are pruned every `RETENTION_SWEEP_INTERVAL_MS`.

## Retention

A single `DELETE` with a window function prunes non-pinned traces beyond the newest N per target. The sweep is guarded by a Postgres advisory lock, so running several API instances does not mean several concurrent sweeps — no Redis or job queue is involved.

## Tests

```bash
make test                     # everything that needs no database
make test-db                  # adds the store tests against TEST_DATABASE_URL
```

The store tests skip themselves unless `TEST_DATABASE_URL` is set. Everything else — the proxy (against a live upstream `httptest` server, including SSE streaming, timeouts, redaction and blocked private addresses), the Engine.IO handshake (against a real websocket client), JSON-RPC decoding, SSE parsing, fingerprinting, diffing, drift detection and URL validation — runs with no external services.

## Known limits

- **No replay and no webhooks.** Both existed in the NestJS backend this replaced and were not ported. Replay re-fired a captured request at a target and diffed the result; webhooks delivered signed alerts on new errors and breaking drift. The dashboard's "compare" pane covers part of what replay was for — it diffs two calls that already happened — but nothing here re-fires a request or pushes an alert outward.
- Redaction is configured per process (`REDACT_KEYS` / `REDACT_PATHS`), not per target.
- A trace is written when the exchange finishes. A deliberately long-lived `GET` stream will not appear in the dashboard until it closes.
- The live feed is per-instance. Behind a load balancer, a dashboard connected to instance A will not see traces recorded by instance B, though both are stored and visible on refresh.
- Bodies are stored after redaction, not encrypted at rest.
