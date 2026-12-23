# Krikbuzz Live

A real-time cricket match centre: live scoreboard, ball-by-ball feed, over predictions, leaderboard, moderated fan chat and "Ask the match".

React + Vite, Node + Express, `ws`, SQLite, plain JavaScript.

## Run it

Needs Node 20.12 or newer.

```bash
cp .env.example .env        # optional: add LLM_API_KEY, set the admin password
npm run setup               # installs server and client
npm run build               # builds the web app
npm start                   # http://localhost:4000
```

The demo match (`demo`) starts bowling immediately and loops forever.

For development with hot reload, run `npm run dev:server` and `npm run dev:client` in two terminals and open the Vite URL.

```bash
npm test                                            # unit + contract tests
node server/scripts/loadtest.js http://localhost:4000 50 20   # 50 clients for 20 s
docker compose up --build                           # two instances + Redis
```

### Tests

`npm test` runs the unit and contract suites with Node's built-in test runner. The contract suite exercises the real HTTP API and WebSocket, but the AI is **never** called for real: `createApp` accepts an injected `llmClient`, so tests pass a small fake (`{ enabled, complete }`). This covers an LLM `BLOCK` verdict returning HTTP 422, a model that never responds not delaying the ball broadcast, and unusable batch output falling back to templates.

### AI key

Get a free key from Google AI Studio (Gemini), Groq or OpenRouter, then set `LLM_PROVIDER` and `LLM_API_KEY`. Free limits and model names change often, so check the provider's limits page and set `LLM_MODEL` if the default is gone. Without a key the app still works: template commentary, word-list moderation, and data-only answers.

## Test logins

The app seeds no fan account. Two roles exist:

- **Fan** — open the app, choose **Sign in**, and create an account with any email and a password of 6 characters or more (or `POST /api/auth/signup` with `{ email, password, name }`). Fans can chat, predict an over and ask questions.
- **Admin** — set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `.env` before `npm start`; that account is created (or promoted) at boot and is the only role allowed to call `POST /api/matches/:id/simulate`. The example values in `.env.example` are `admin@example.com` / `change-this-password`.

There are no shared credentials: on a hosted demo, sign up with any email you like.

## Feature status

| Feature | Status |
|---|---|
| Live scoreboard + ball-by-ball feed over WebSocket | Built |
| Reconnect replay by `seq` (no missed balls) | Built |
| Over predictions + points leaderboard | Built |
| Moderated fan chat (word list + LLM; 422 on abuse, 429 on spam) | Built |
| "Ask the match" grounded answers + explicit refusals | Built |
| Batched, faithfulness-checked AI commentary | Built |
| Per-innings AI summary | Built |
| Installable PWA with an offline scorecard copy | Built |
| Voice "Ask the match" (Web Speech API) | Built (browser-dependent) |
| Wicket alerts in a background tab | Built (not server push) |
| Two-instance hub + Redis pub/sub | Built (demo only: `docker compose up`) |
| Postgres, multi-node scaling, Redis rate limits | Not built — seams only (`REDIS_URL`, `db.js`) |

## Architecture

```
React app ──HTTP──▶ Express API ──▶ SQLite
    ▲                   │              ▲
    │                   ▼              │
    └──WebSocket── Hub ◀── Bus ◀── Match service ◀── Simulator
                          (memory       │
                           or Redis)    └─▶ AI commentary / summary (async)
```

| Path | What it does |
|---|---|
| `shared/cricket.js` | Scorecard maths, prediction scoring, which over is open. Used by server and browser |
| `server/src/cricket/` | Simulator (stateless) and match service (store, score, publish) |
| `server/src/realtime/` | WebSocket hub and pub/sub bus |
| `server/src/ai/` | LLM client, commentary, moderation, ask, summary, number guard |
| `server/src/db.js` | All SQL |
| `client/src/useLiveMatch.js` | Snapshot, socket, reconnect and offline copy |

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the request/socket flows, the module map and the failure modes in detail.

## Database choice: SQLite

One file, no server to run, and real constraints (the primary key on predictions is what guarantees one per fan per over). Its synchronous driver also means "check, then write" and "replay, then subscribe" can't be interrupted inside one Node process. The limits: one writer at a time and one machine. For production scale, move to Postgres (only `db.js` changes, though its calls become async).

## API

| Method and path | Auth | Notes |
|---|---|---|
| `GET /api/health` | | `{ "status": "ok" }` |
| `POST /api/auth/signup`, `/login` | | `{ token, user }` |
| `GET /api/matches` | | `{ matches }` |
| `GET /api/matches/:id/balls?since=` | | `{ balls }` |
| `GET /api/matches/:id/state` | | current game, for first paint |
| `GET /api/matches/:id/leaderboard` | | `{ leaderboard }` |
| `POST /api/matches/:id/predictions` | fan | `{innings, over, bucket}` |
| `GET /api/matches/:id/predictions/me` | fan | your recent calls |
| `GET, POST /api/matches/:id/chat` | POST: fan | 422 abusive, 429 too fast |
| `POST /api/matches/:id/ask` | fan | `{ answer, source }` |
| `POST /api/matches/:id/simulate` | admin | `{ balls: 1..36 }` |

Admins have every fan permission.

### WebSocket

`/ws?matchId=demo&since=<seq>` sends **only** `ball` messages: every stored ball after `since`, then live ones. Leave out `since` for live only. Add `&channels=all` (the web app does) to also receive `commentary`, `chat`, `leaderboard` and `summary`.

### Decisions worth knowing

- `over` is 1-based in the API (`over: 1` is the first over). The feed displays the usual cricket notation (0.1 to 0.6).
- Only the next over is open for predictions. It locks when its first delivery (wide included) is stored. Overs cut short by an innings ending are void.
- The demo loops as numbered games, so `seq` only ever increases and over 1 of a new game is a new prediction.
- Commentary arrives after its ball, so a live ball has `commentary: null` and a replayed one includes it.

## How a reconnecting fan gets missed balls

1. Every ball is stored with a `seq` before it is published.
2. The client remembers the last `seq` it applied and reconnects with `since=<that>` (backoff with jitter, and immediately when the phone comes back online).
3. The hub sends stored balls after it in batches. When a batch comes back short, it adds the socket to the live room in the same synchronous block, so no ball can fall in between.
4. Each socket has its own cursor: duplicates are skipped, and if pub/sub ever skips a number the hub fills the gap from the database.

Chat and leaderboard are re-fetched after reconnecting. Each loads on its own: a panel shows a loading state, an error state with a **Retry** button if its fetch fails, and its empty state only after a successful load that returned nothing.

## How the AI is stopped from inventing stats

- **Common questions never reach the model.** Score, run rate, players, overs, target and extras are computed from the stored balls and written by code.
- **Out-of-scope questions** (predictions, history, weather and so on) are refused up front.
- **A question the data cannot answer is refused, not guessed.** The exact refusals are: a named player who is not in this innings, a named player's figures limited to a single over (the facts only hold per-over team totals), a player's wickets when that player has not bowled, and anything about partnerships. "Runs in over N" is answered from that over's stored balls, or refused if the over has not been bowled. Ordinary team questions ("How many runs have they scored?") still answer from the facts.
- **Other questions** send the computed facts to the model with instructions to use only those or reply `REFUSE`.
- **Output check:** an answer containing any number not present in the facts is discarded and replaced by a refusal. Commentary and summaries get the same check; commentary also can't claim a four, six or wicket that didn't happen.

Honest limit: on the free-form path, the check can't catch a real number attached to the wrong thing. Classifying the question into a fixed set of queries would close that, at the cost of flexibility.

Chat moderation runs a local word list, then the LLM. If the LLM is down it fails open (the word list still applies).

### Commentary batching

Commentary must not slow the feed, and free LLM tiers are rate limited, so balls are batched:

- A ball reaches fans instantly with `commentary: null`; the AI line follows separately.
- Balls are queued and flushed at most once every 6 seconds, up to 5 per call. One call asks for a JSON array of `{ seq, line }` and the model sees only each ball's own facts.
- Each returned line is checked with the faithfulness rules against *its own* ball. A missing, unfaithful, malformed or failed line is replaced by the template (`templateLine`), so every ball still gets a line.
- With no LLM key, no connected viewers, or the per-minute quota used up, the template is written immediately.

The app calls `commentator.close()` on shutdown to clear the pending batch timer.

## AI usage log

Every model call goes through one client, `llm.complete(system, user, { timeoutMs, maxTokens })`, and degrades to code when there is no key.

| Feature | Trigger | Model call | Guardrail / fallback |
|---|---|---|---|
| Commentary | After each ball, batched ≤ once / 6 s, ≤ 5 balls per call | 1 call, `maxTokens 800`, `timeout 6 s` | Each line checked by `isFaithful`; a missing, bad or failed line → `templateLine`. Skipped (template) with no key, no viewers, or the per-minute quota spent (`LLM_COMMENTARY_RPM`, default 10) |
| Chat moderation | Every chat message | 1 call, `timeout 4 s` | Local word list runs first and returns 422 without spending quota; an LLM `BLOCK` also returns 422; a model error **fails open** |
| Ask the match | Only free-form questions the code cannot answer from the facts | 1 call, `timeout 8 s` | `REFUSE`, or a number outside the facts → `REFUSAL`; with no key it answers from data only |
| Innings summary | Once, when an innings ends | 1 call, `timeout 8 s` | Number guard; otherwise the code-built headline (`source: template`) |

Quota guards: chat 5 / 10 s per user, Ask 10 / 60 s per user, commentary `LLM_COMMENTARY_RPM` per process. None of these calls are on the ball broadcast path.

## What breaks first at 100,000 fans

1. **Fan-out on one Node process.** 100k sockets sending a ball every few seconds exhausts one event loop and its memory. Fix: many stateless hub instances behind a load balancer, fed by Redis pub/sub (built in, set `REDIS_URL`). Each node handles perhaps 10-20k sockets; measure before trusting that.
2. **Reconnect storms.** A network blip makes everyone replay at once. Jitter is in place; next, cache the last few hundred balls in memory or Redis and cache scorecard snapshots at a CDN.
3. **Database reads and writes.** `/state`, leaderboard aggregation and prediction bursts between overs. Fix: Postgres with read replicas, a leaderboard kept in a Redis sorted set, settlement in a background worker.
4. **AI and chat.** Moderation calls per message exceed any free quota: queue them, use a small local classifier first, and sample or shard chat rooms.
5. **Rate limits are per process.** With several instances, move the counters to Redis.

The Docker Compose setup shares one SQLite file, which demonstrates the two-instance hub on one machine only.

## Deploy

The `Dockerfile` builds **one** image that serves the API, the WebSocket and the built web app on a single port (`4000`), so it needs no separate static host. It is a long-running Node server, so it must go on a host that supports WebSockets and long-lived processes — not a serverless/edge platform.

```bash
docker build -t krikbuzz-live .
docker run -p 4000:4000 --env-file .env -v krikbuzz-data:/data krikbuzz-live
```

Set `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` and `LLM_API_KEY` as environment variables in the host's dashboard. Point `DB_PATH` at a mounted volume (e.g. `/data/krikbuzz.db`) so data survives restarts. The app listens on `PORT` (default 4000) and answers `GET /api/health`.

Many free tiers have a temporary filesystem and sleep when idle: mount a disk and open the site before a demo to wake it. `docker-compose.yml` is only for demonstrating two hub instances + Redis on one machine.

## Bonus features

- Installable PWA; the last saved scorecard (up to one over old) opens offline.
- Voice "Ask the match" in browsers with speech recognition.
- Wicket notifications while the app is open in a background tab. This is not server push: nothing arrives once the app is closed.
