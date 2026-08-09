# mcp-blackbox

A recording proxy for MCP servers. Point your MCP client at mcp-blackbox instead of the real server, and it forwards every call while capturing the full request and response. Errors are pinned and kept forever; everything else is pruned to a budget of 200 calls per target, spent on covering as many distinct kinds of call as possible rather than on the most recent ones.

It's the companion to [fleetwatch](https://github.com/DIYA73/fleetwatch): fleetwatch answers "is it up right now", mcp-blackbox answers "what actually happened when it broke."

## How it works

- Register a target: the real URL of the MCP server you want recorded.
- mcp-blackbox gives you back a proxy URL (`/t/:targetId`) — point your MCP client there instead. Anything addressed under it (`/t/:targetId/messages`) is relayed to the matching path on the target, so the two-endpoint HTTP+SSE transport and servers with sibling paths work too.
- Every call is forwarded to the real server, and the full request/response pair is stored.
- The request is forwarded as the bytes that arrived. A recorder that parses and re-serialises a body sends the target a request the client never made — `1.0` becomes `1`, a 64-bit id loses precision, a duplicate key collapses — and then records the version it invented rather than the one that was sent. Payloads up to `MAX_BODY_SIZE` (25mb by default) are relayed, so a tool returning a document is not rejected by the recorder.
- A streamed (SSE) response is stored frame by frame, each with the millisecond it arrived at, alongside `ttfbMs` — time to the first byte, as distinct from `latencyMs`, which is time to the headers. A tool that takes eight seconds because its first frame took seven and one that takes eight seconds throughout are different failures, and a single body cannot tell them apart. `MAX_FRAMES_PER_TRACE` bounds the array by keeping both ends of the stream; `frameCount` says how many there really were.
- A call counts as an error if the connection fails, times out, the HTTP status isn't 2xx, or the response carries a JSON-RPC `error`. Error traces are pinned immediately and never auto-deleted.
- A scheduled sweep (every 5 minutes by default) prunes non-pinned traces down to `TRACES_KEPT_PER_TARGET` per target — by coverage, not by recency. See below.
- A body larger than `MAX_CAPTURED_BYTES` (1mb by default) is stored as a marker holding its real size and its opening bytes, rather than in full. `truncated` on the trace says it happened.
- The dashboard shows live traces per target over WebSocket, and lets you drill into any call's full JSON.

Every exchange is decoded into its JSON-RPC facts at record time — method, id, tool name, error code, session, batch size — and stored as indexed columns, so traces are queryable instead of opaque:

```
GET /traces?targetId=…&method=tools/call&tool=search_*&status=error
GET /traces?targetId=…&sessionId=…&toolFailed=true
```

Failures are also fingerprinted — the volatile parts of an error message (ids, numbers, urls, timestamps) are collapsed and the rest hashed with the method, tool and error code, so a target failing the same way ten thousand times is one incident with a count rather than ten thousand rows:

```
GET /traces/fingerprints?targetId=…      # grouped, most frequent first
GET /traces?targetId=…&fingerprint=…     # drill into one group
```

`toolFailed` is worth knowing about: a `tools/call` can come back HTTP 200 with a clean JSON-RPC result that carries `isError: true`. Neither the status code nor the error envelope shows it, so it is recorded separately.

<<<<<<< HEAD
## Recording a stdio server

The proxy covers Streamable HTTP, which is one of MCP's two transports and not the common one: most servers today are subprocesses a client launches and talks to over a pipe. There is no URL to point at a proxy, so instead the client launches the wrapper and the wrapper launches the server.

```bash
cd stdio && npm install && npm run build

# in your MCP client's config, replace
#   node my-server.js
# with
node stdio/dist/cli.js --target <targetId> -- node my-server.js
```

It sits between the two pipes and copies bytes across, keeping a copy to read. Requests are paired with their responses by JSON-RPC id — in both directions, because a server asks the client things too (sampling, roots, elicitation) and those failing matters as much. Notifications are recorded immediately, since nothing will ever answer them. A request still open when the server exits is recorded as a failure, because that is the call the server died on and it is the most useful row in the store.

Two rules shape everything else. **stdout carries the protocol**, so nothing but relayed bytes is ever written there — every message for a human goes to stderr. And **the recording must not break the recording**: reporting is fire-and-forget and bounded, so a blackbox that is down costs traces and nothing else. The wrapper says how many it recorded, failed to send, or dropped when it exits.

Traces arrive through `POST /targets/:id/traces` and get the same decoding, redaction, fingerprinting and retention as proxied ones. They carry `transport: 'stdio'` and no HTTP status — there was no HTTP exchange, and a status invented there would be read as one that happened. Filter with `/traces?transport=stdio`.

## Reading what you recorded

```
GET /traces/fingerprints?targetId=…          # failures grouped into incidents
GET /targets/:id/stats?windowMinutes=60      # p50/p95/p99, error rate, per tool
GET /targets/:id/sessions                    # which conversations happened
POST /traces/:id/replay                      # send it again, diff the answer
```

**Fingerprints** group repeated failures. A target failing the same way ten thousand times is one incident with a count, not ten thousand rows to scroll past — the volatile parts of the message (ids, urls, timings, numbers) are normalised away before hashing, so the same problem hashes the same however its wording drifts.

**Stats** are computed in Postgres, including the percentiles. One caveat travels with the numbers, in the payload as well as here: they describe *retained* traces. Retention prunes for coverage rather than recency, so a window longer than the retention horizon over-represents rare calls, failures included. Inside the window where nothing has been pruned yet, the numbers are exact.

**Sessions** are the index into a correlation that already existed and was unreachable: `/traces?sessionId=…` could always pull back a whole conversation, but only if you already knew which session to ask about.

**Replay** sends a recorded request at its target again and says what changed:

```
POST /traces/:id/replay
{ "ignorePaths": ["**.requestId"], "record": false }
```

A trace answers "what happened". A replay answers "does it still happen" — the question you have after a server upgrade, or when a failure was intermittent and you need to know whether it is fixed. It also makes the trace store a regression corpus of real captured traffic.

It really does call the target, so it happens only when asked, one trace at a time, never as part of recording. It dials the path the call was originally made against, not the target's base. Two limits worth knowing: a replay refuses by default when the stored request was redacted, because sending `[redacted]` where a token used to be produces a 401 that says nothing about the target (pass `allowRedacted`, or supply the real value in `headers`), and because only the decoded body was stored, a replay re-serialises it — so it is a close approximation rather than the same bytes.
=======
## Retention spends its budget on coverage

Keeping the newest N per target is the obvious policy and the wrong objective. A target that makes ten thousand routine health checks and three interesting calls spends its whole budget on the health checks, and the sweep deletes the only example of the thing you would have wanted to look at.

So the budget buys coverage instead. Every non-pinned trace is ranked within its own shape — method, tool, status, tool-failure — and the budget is spent depth-first across shapes: the newest of every shape before the second-newest of any shape. That retains `min(budget, distinct shapes)` shapes, the most any selection of that size can retain, and recency stays the tie-break so the ordinary case still keeps the newest. It is not a heuristic: when every element covers exactly one shape, greedy maximum-coverage reduces to precisely this round robin.

The policy exists twice — as `select-survivors.ts`, which is readable, and as the SQL in `prune-query.ts`, which is what runs. `prune-query.pg.spec.ts` runs both against generated data and requires them to agree, so the readable one earns its keep as an oracle instead of being a second thing to maintain. It needs a Postgres: CI provides one, and locally it reads `TEST_DATABASE_URL` or `DATABASE_URL`.
>>>>>>> retention-and-storage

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

Recording an MCP server that runs on your own machine — which is most of them — needs `ALLOW_PRIVATE_TARGETS=true` in `api/.env`. Without it the dial-time guard refuses loopback and private addresses, because a reachable blackbox with open target registration is otherwise a request forger pointed at its own network. Targets that authenticate with a header of their own (`x-api-key`, a tenant header) need it named in `FORWARD_HEADERS`; the MCP transport headers are always relayed.

Then in a new terminal tab:

```bash
cd ../web
cp .env.local.example .env.local
npm install
npm run dev                   # http://localhost:3000
```

Prefer containers? `docker-compose up -d` from the repo root starts Postgres on port 5433 and Redis on port 6380 (different from fleetwatch's compose file, so both can run at once) — update `api/.env` to match those ports if you go this route.

## Auth

Set `BLACKBOX_API_KEY` and the management API and the live trace feed both require it — `Authorization: Bearer <key>`, `X-API-Key: <key>`, or `?apiKey=<key>` for the WebSocket handshake, compared in constant time. Leave it unset and everything stays open, which is fine for local use; the API logs a warning at startup so it is not a silent default.

The `/t/:targetId` proxy is never guarded. It is addressed by an unguessable target id and carries the caller's own credentials for the real MCP server, so putting a second key in front of it would mean every MCP client needs blackbox's key to make a call it is already authenticated for.

## What's stubbed for v1
- `synchronize: true` on TypeORM creates tables automatically for local dev. Swap for real migrations before production.
- Request/response bodies are redacted before they are stored — anything whose key looks like a credential (`authorization`, `password`, `token`, `apiKey`, `secret`, …) becomes `[redacted]`. Add your own with `REDACT_KEYS=customerRef,internalId` and `REDACT_PATHS=params.arguments.query,**.ssn` (`*` matches one segment, `**` any depth). Redaction is key-name based, so a secret in a field named something innocuous still lands in Postgres.

## Stack

NestJS, TypeORM, BullMQ, Postgres, Redis, Socket.IO — Next.js, Tailwind.
