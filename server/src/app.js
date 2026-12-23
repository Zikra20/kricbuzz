import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import express from 'express';
import { createCommentator } from './ai/commentary.js';
import { createLlm } from './ai/llm.js';
import { createSummariser } from './ai/summary.js';
import { createAuth } from './auth.js';
import { createMatchService } from './cricket/matchService.js';
import { createStore } from './db.js';
import { createBus } from './realtime/bus.js';
import { createHub } from './realtime/hub.js';
import { createRoutes } from './routes.js';

/** Wires the pieces together. Tests call this with an in-memory database. */
export async function createApp(config) {
  const app = express();
  const server = createServer(app);
  const store = createStore(config.dbPath, config.oversPerInnings);
  const bus = createBus(config.redisUrl);
  const hub = createHub({ server, store, bus });
  const llm = config.llmClient ?? createLlm(config.llm);
  const auth = createAuth({ store, config });
  const commentator = createCommentator({
    llm, store, bus,
    perMinute: config.llm.commentaryPerMinute,
    // With Redis, viewers may be connected to another instance that we can't count.
    hasAudience: () => Boolean(config.redisUrl) || hub.clientCount() > 0,
  });
  const summariser = createSummariser({ llm, store, bus });
  const matchService = createMatchService({ store, bus, commentator, summariser, rng: config.rng });
  await auth.seedAdmin();

  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin' });
    next();
  });
  app.use(express.json({ limit: '10kb' }));
  app.use('/api/auth', auth.router);
  app.use('/api', createRoutes({ store, auth, bus, llm, matchService }));
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

  // In production the API also serves the built web app, so there's one URL and no CORS.
  if (existsSync(config.clientDir)) {
    app.use(express.static(config.clientDir));
    app.get('/{*path}', (_req, res) => res.sendFile(join(config.clientDir, 'index.html')));
  }

  app.use((err, _req, res, _next) => {
    const status = err.status ?? 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 500 ? 'Something went wrong on our side' : err.message });
  });

  const stopSimulator = config.simulate ? matchService.startSimulator('demo', config.ballIntervalMs) : () => {};

  return {
    server,
    llm,
    matchService,
    async close() {
      stopSimulator();
      commentator.close();
      hub.close();
      await bus.close();
      await new Promise((resolve) => server.close(resolve));
      store.close();
    },
  };
}
