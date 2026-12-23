import { WebSocket, WebSocketServer } from 'ws';

const REPLAY_BATCH = 500;
const MAX_BUFFERED_BYTES = 8 * 1024 * 1024; // a client this far behind is dropped and will reconnect with `since`

/**
 * WebSocket fan-out at /ws?matchId=<id>&since=<seq>[&channels=all]
 *
 * By default a socket receives only "ball" messages. channels=all adds commentary,
 * chat, leaderboard and summary messages, which the web app uses.
 */
export function createHub({ server, store, bus }) {
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 1024 });
  const rooms = new Map(); // matchId -> Set of sockets that have finished replay

  const roomFor = (matchId) => {
    if (!rooms.has(matchId)) rooms.set(matchId, new Set());
    return rooms.get(matchId);
  };

  const send = (ws, payload) => {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > MAX_BUFFERED_BYTES) ws.terminate();
    else ws.send(payload);
  };

  /**
   * Sends stored balls in batches, then joins the live room.
   * The last query and the join happen in the same synchronous block,
   * so no ball can slip between "replayed" and "live".
   */
  async function replayThenJoin(ws, matchId) {
    while (ws.readyState === WebSocket.OPEN) {
      const balls = store.ballsAfter(matchId, ws.lastSeq, REPLAY_BATCH);
      let flushed = Promise.resolve();
      balls.forEach((ball, i) => {
        const payload = JSON.stringify(ball);
        if (i < balls.length - 1) ws.send(payload);
        else flushed = new Promise((resolve) => ws.send(payload, () => resolve()));
      });
      if (balls.length) ws.lastSeq = balls.at(-1).seq;
      if (balls.length < REPLAY_BATCH) {
        roomFor(matchId).add(ws);
        return;
      }
      await flushed; // let the socket drain before loading the next batch
    }
  }

  bus.subscribe((matchId, message) => {
    const payload = JSON.stringify(message); // serialise once for every client
    for (const ws of roomFor(matchId)) {
      if (message.type !== 'ball') {
        if (ws.wantsAll) send(ws, payload);
        continue;
      }
      if (message.seq <= ws.lastSeq) continue; // already replayed
      if (message.seq > ws.lastSeq + 1) {
        // Pub/sub dropped or reordered something: fill the gap from the database, in order.
        for (const ball of store.ballsAfter(matchId, ws.lastSeq)) {
          if (ball.seq < message.seq) send(ws, JSON.stringify(ball));
        }
      }
      send(ws, payload);
      ws.lastSeq = message.seq;
    }
  });

  wss.on('connection', (ws, req) => {
    const params = new URL(req.url, 'http://localhost').searchParams;
    const matchId = params.get('matchId') ?? '';
    if (!store.match(matchId)) return ws.close(4004, 'Unknown match');

    const latest = store.lastBall(matchId)?.seq ?? 0;
    const since = params.get('since');
    // No `since` means "live only". A `since` from the future is clamped so the client isn't starved.
    ws.lastSeq = since === null ? latest : Math.min(Math.max(Number.parseInt(since, 10) || 0, 0), latest);
    ws.wantsAll = params.get('channels') === 'all';
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('error', () => ws.terminate());
    ws.on('close', () => roomFor(matchId).delete(ws));
    replayThenJoin(ws, matchId);
  });

  // Drop sockets that died without saying so (common on mobile networks).
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) { ws.terminate(); continue; }
      ws.isAlive = false;
      ws.ping();
    }
  }, 30_000);

  return {
    clientCount: () => wss.clients.size,
    close: () => {
      clearInterval(heartbeat);
      for (const ws of wss.clients) ws.terminate();
      wss.close();
    },
  };
}
