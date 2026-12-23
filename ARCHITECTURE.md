# Architecture

Krikbuzz Live is a real-time cricket match centre. This document explains how the pieces fit together: the runtime components, the request and socket flows, the ball lifecycle, the AI grounding layer, the data model, and how the system behaves under load. For run/build instructions and the API table, see [README.md](./README.md).

## Goals and constraints

- **Plain JavaScript, no build step on the server.** ES modules (`"type": "module"`), Node 20.12+.
- **The live feed never waits for the AI.** Commentary, summaries and moderation are side effects, never on the critical path of a ball broadcast.
- **Numbers are never invented.** Anything the user sees as a statistic is either computed in code, or checked against the code's numbers before it is shown.
- **One process runs the whole app.** A snapshot HTTP API, a WebSocket hub and a pub/sub bus in one Node server; SQLite for storage.

## Tech stack

| Layer | Choice |
|---|---|
| Web app | React 19 + Vite 7 |
| Server | Node + Express 5 |
| Realtime | `ws` WebSocket server + a memory/Redis pub/sub bus |
| Storage | SQLite via `better-sqlite3` (synchronous) |
| Auth | `jsonwebtoken` + `bcryptjs` |
| AI | Any OpenAI-compatible chat-completions endpoint (Gemini / Groq / OpenRouter) |

## Repository layout

```
shared/cricket.js            Scorecard maths, prediction scoring, "which over is open"
server/
  src/index.js               Entry point: load .env, build the app, listen, handle signals
  src/app.js                 Wires store, bus, hub, llm, auth, routes, commentator, match service
  src/config.js              Env parsing + provider defaults
  src/routes.js              All HTTP routes
  src/auth.js                Signup/login, JWT middleware, admin seeding
  src/db.js                  All SQL (the only place that would change for Postgres)
  src/rateLimit.js           Sliding-window limiter
  src/predictions.js         Place and settle over predictions
  src/cricket/simulator.js   Stateless next-delivery generator
  src/cricket/matchService.js Bowl = store + score + publish, then fire off commentary
  src/realtime/hub.js        WebSocket fan-out at /ws
  src/realtime/bus.js        Memory bus or Redis pub/sub
  src/ai/llm.js              LLM HTTP client
  src/ai/commentary.js       Batched, faithfulness-checked ball commentary
  src/ai/moderation.js       Word list + LLM "is this abusive?"
  src/ai/ask.js              Grounded "Ask the match"
  src/ai/summary.js          Innings headline
  src/ai/guard.js            "Uses only numbers it was given"
  test/                      unit.test.js, contract.test.js
  scripts/loadtest.js        WebSocket load generator
client/
  src/useLiveMatch.js        Snapshot + socket + reconnect + offline copy (one reducer)
  src/api.js                 fetch wrapper + localStorage helpers
  src/App.jsx                Layout and tab wiring
  src/components/            Scoreboard, Feed, Scorecard, Predict, Chat, Leaderboard, Ask, States…
```

## Runtime topology

```
                         ┌──────────────────────────────────────────┐
   Browser  ──HTTP─────▶ │ Express (/api) ──▶ routes.js ──▶ db.js    │
   (React)               │        │                                  │
      ▲                  │        └──▶ matchService.bowl()           │
      │                  │                     │                     │
      │                  │                     ▼                     │
      └──WebSocket───────│──── hub.js ◀──── bus.js ◀── publish       │
        /ws?matchId=…    │     (fan-out)      (memory or Redis)      │
                         │                     ▲                     │
                         │   commentator.js ───┘ (async, off-path)   │
                         │   moderation.js / ask.js / summary.js     │
                         └──────────────────────────────────────────┘
```

The bus is the seam between "who produced a message" and "who delivers it". With one instance it is a direct function call; with `REDIS_URL` set it becomes Redis pub/sub, so several stateless hub instances share the same stream.

## Server boot sequence

`createApp(config)` ([app.js](server/src/app.js)) builds everything in order:

1. `createStore(config.dbPath, config.oversPerInnings)` — opens SQLite, applies the schema, seeds the `demo` match.
2. `createBus(config.redisUrl)` and `createHub({ server, store, bus })` — the WebSocket server attaches to the same HTTP `server`.
3. `createLlm(config.llm)` — unless a `config.llmClient` was injected (tests do this).
4. `createAuth({ store, config })`, `createCommentator(...)`, `createSummariser(...)`, `createMatchService(...)`.
5. `await auth.seedAdmin()` — creates the admin account in production.
6. Express middleware: security headers, `express.json`, `/api/auth`, `/api`, a JSON 404, and (in production) the built client from `client/dist`.
7. If `SIMULATOR` is on, `matchService.startSimulator('demo', ballIntervalMs)` begins the endless demo loop.

`close()` stops the simulator and the commentator timer, closes the hub, the bus, the HTTP server and the store.

## HTTP request flow

- Routes live in [routes.js](server/src/routes.js): each one resolves the match, applies auth/role middleware and rate limits, then reads or writes through the store.
- Errors are thrown as `HttpError(status, message)` and rendered by one Express error handler as `{ "error": message }`. A 500 never leaks internals.
- Reads (`/state`, `/balls`, `/leaderboard`, `/chat`) come straight from SQLite. Writes (predictions, chat, simulate) go through the store and then publish over the bus.

## WebSocket protocol and replay

The hub ([hub.js](server/src/realtime/hub.js)) serves `/ws?matchId=<id>&since=<seq>[&channels=all]`.

- **Default channels:** a socket receives only `ball` messages.
- **`channels=all`** (what the web app uses) also receives `commentary`, `chat`, `leaderboard` and `summary`.
- **`since`:**

  - omitted → live only (the socket's cursor starts at the latest stored `seq`);
  - present → replay every stored ball after it, then stream live ones.

Replay and the switch to live happen in the same synchronous block: the hub pages through `ballsAfter()` in batches of 500, and only when a batch comes back short does it add the socket to the room. Because `better-sqlite3` is synchronous and Node is single-threaded, no ball can slip into the gap between "replayed" and "live".

Two safety features:

- Per-socket cursor: duplicates are skipped, and if pub/sub skips a number the hub back-fills the gap from the database before sending.
- Backpressure: a socket that falls more than 8 MB behind is terminated; it reconnects with its `since` cursor and catches up cleanly. A 30 s ping/pong heartbeat drops dead mobile sockets.

## Ball lifecycle (the hot path)

`matchService.bowl()` ([matchService.js](server/src/cricket/matchService.js)) is deliberately short:

1. In one **synchronous transaction**: read the last ball, decide position (game/innings/over), generate the delivery, apply it to the score, insert it, settle any predictions for a completed over.
2. `bus.publish(matchId, ball)` — fans get it immediately.
3. If the leaderboard changed, publish a `leaderboard` message.
4. `commentator.commentOn(ball)` — **not awaited**.
5. If the innings ended, `summariser.summarise(ball, inningsBalls)` — **not awaited**.

Steps 4–5 are fire-and-forget, so a slow or hanging model can never delay the ball.

## AI layer

All model access goes through `llm.complete(system, user, { timeoutMs, maxTokens })` ([llm.js](server/src/ai/llm.js)). Everything degrades gracefully when there is no key.

### Commentary (batched)

[commentary.js](server/src/ai/commentary.js) queues balls and flushes at most once every 6 seconds, up to 5 per call:

- The model receives only each ball's own facts and must reply with a JSON array `[{ seq, line }]`.
- Each line is validated with `isFaithful(line, ball)` against **its own** ball (no invented four/six/wicket, no number it wasn't given).
- Any missing, unfaithful, malformed or failed line falls back to `templateLine(ball)`.
- With no LLM key, no viewers, or the per-minute quota spent, the template is written immediately.
- `close()` clears the pending timer on shutdown.

### Moderation

[moderation.js](server/src/ai/moderation.js) runs a local word list first (always works, no quota), then asks the model. The word-list hit returns 422 without spending AI quota. An LLM `BLOCK` verdict also returns 422. If the model errors, moderation **fails open** — the word list has already run.

### Ask the match (grounding)

[ask.js](server/src/ai/ask.js) tries to answer from data before any model call:

1. **Out-of-scope** questions (predictions, history, weather…) are refused up front.
2. **Recognised questions** (score, run rate, top scorer, overs, target, extras, and "runs in over N" from that over's stored balls) are computed in code.
3. **Questions the data cannot answer are refused, not guessed:** a player not in this innings, a player's figures limited to one over, wickets for a player who has not bowled, and partnerships.
4. Everything else goes to the model with the facts and must not use a number outside them (`usesOnlyKnownNumbers`), or it is replaced by a refusal.

### Summary

[summary.js](server/src/ai/summary.js) builds three highlights from the balls (top batter, best bowler, biggest over) and asks for a short headline, checked by the same number guard.

## Data model

One file, synchronous driver, real constraints ([db.js](server/src/db.js)):

| Table | Key | Notes |
|---|---|---|
| `users` | `id` | `role` is `fan` or `admin`; passwords are bcrypt hashes |
| `matches` | `id` | Seeded with `demo` |
| `balls` | `(match_id, seq)` | Full ball as JSON in `data`, plus `commentary` + `commentary_source` written later |
| `predictions` | `(match_id, user_id, game, innings, over)` | The primary key **is** the "one prediction per fan per over" rule |
| `chat` | `id` | Joined to `users` for the display name |
| `summaries` | `(match_id, game, innings)` | Cached innings headline |

`seq` increases forever across the looping demo games; over 1 of a new game is a fresh prediction window.

## Client architecture

[useLiveMatch.js](client/src/useLiveMatch.js) owns one reducer and one WebSocket:

- **States:** overall `loading | ready | error`, a `connection` flag (`connecting | live | reconnecting | offline`), and **separate** `chatStatus` / `leaderboardStatus`.
- **Snapshot then socket:** fetch `/state`, then open the socket with `since=<lastSeq>`.
- **Reconnect:** exponential backoff with jitter, immediate retry via the `online` event, and a 12 s silence watchdog that reconnects (and resets the cursor if the server looks reset).
- **Chat and leaderboard** are re-fetched on every (re)connect, each with its own loading/error state and a **Retry** function the panels call. A panel shows its empty state only after a successful load that returned nothing.
- **Offline copy:** once an over, the latest `{ match, balls, nextOver, summary }` is saved to `localStorage` and shown if the first load fails.

## Configuration

[config.js](server/src/config.js) reads env (loaded from `.env` by `index.js`) and applies provider defaults. Key variables: `PORT`, `JWT_SECRET` (required in production), `ADMIN_EMAIL` / `ADMIN_PASSWORD`, `LLM_PROVIDER` / `LLM_API_KEY` / `LLM_MODEL` / `LLM_COMMENTARY_RPM`, `SIMULATOR`, `BALL_INTERVAL_MS`, `OVERS_PER_INNINGS`, `DB_PATH`, `REDIS_URL`. See [.env.example](./.env.example).

## Testing strategy

`npm test` runs two suites with Node's built-in runner:

- **`unit.test.js`** — scorecard maths, prediction scoring, the simulator, rate limiting, commentary faithfulness and batching fallbacks, and each Ask refusal case.
- **`contract.test.js`** — the real HTTP API and WebSocket end to end: health, auth, role enforcement, replay, a 50-client fan-out, prediction locking, chat moderation and rate limits, Ask.

The AI is never called for real: `createApp` accepts `config.llmClient`, so tests inject a small fake `{ enabled, complete }`. This is how "LLM `BLOCK` → 422", "a model that never responds still broadcasts the ball", and "bad batch output → templates" are tested deterministically.

## Trade-offs

Deliberate choices, and what each one costs:

| Choice | Why | The cost accepted |
|---|---|---|
| SQLite via `better-sqlite3` (synchronous) | Zero-ops; the `predictions` primary key *is* the "one per fan per over" rule; a sync driver makes "check-then-write" and "replay-then-subscribe" atomic in one process | One writer and one machine; multi-instance means Postgres (only `db.js` changes, its calls become async) |
| Commentary batched every 6 s, up to 5 balls | Protects free LLM quotas and keeps the AI off the feed's critical path | A line can lag its ball by up to 6 s; the ball itself is never delayed |
| Answer from computed facts; LLM only for the rest | Every number a user sees is computed in code, not generated | The number guard can't catch a *correct* number attached to the wrong thing; a fixed-query classifier would close that at the cost of flexibility |
| Moderation fails open | Chat stays usable during an LLM outage | A clever abusive message can slip through while the model is down (the word list still applies) |
| Replay-then-live in one synchronous block | No ball can fall into the gap between catch-up and live | Correctness is tied to Node's single thread and the synchronous driver |
| `seq` grows forever across looping demo games | Reconnect cursors stay monotonic; over 1 of a new game is a fresh prediction window | Unbounded ball history; `/state` serves only the current game |
| One image serves API + WS + static | One URL, no CORS, one deploy target | Static assets can't move to a CDN without splitting the build |
| In-memory rate limits | Simple, no extra dependency | Per process; several instances need the counters in Redis |
| No seeded fan account | Nothing to leak; signup is open | A reviewer must create an account first (see README "Test logins") |

## Scaling and failure modes

Single process, but several seams are built for scale:

- **Fan-out:** many stateless hub instances behind a load balancer, fed by the same Redis pub/sub (`REDIS_URL`). Each node handles ~10–20k sockets; measure before trusting it.
- **Reconnect storms:** jitter is in place; next, cache recent balls / scorecard snapshots at a CDN.
- **Database:** `/state`, leaderboard aggregation and per-over prediction bursts. Move to Postgres with replicas, a Redis sorted-set leaderboard, and a background settlement worker.
- **AI and chat:** moderation per message will exceed free quotas — queue, pre-filter locally, and shard rooms.
- **Rate limits are per process.** Move the counters to Redis when running multiple instances.

`docker-compose.yml` shares one SQLite file and is only a demonstration of two hubs on one machine.

## Deployment

The [Dockerfile](./Dockerfile) builds **one** image that serves the API, the WebSocket and the built web app on a single port (`4000`). It must run on a host that supports **WebSockets and long-running processes** — not serverless/edge. Set `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `LLM_API_KEY` in the host's dashboard and point `DB_PATH` at a mounted volume so data survives restarts. `GET /api/health` returns `{ "status": "ok" }`.
