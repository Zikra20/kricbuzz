import { Router } from 'express';
import { nextOpenOver } from '../../shared/cricket.js';
import { ask } from './ai/ask.js';
import { isAbusive } from './ai/moderation.js';
import { HttpError } from './errors.js';
import { placePrediction } from './predictions.js';
import { createLimiter } from './rateLimit.js';

export function createRoutes({ store, auth, bus, llm, matchService }) {
  const router = Router();
  const chatLimit = createLimiter(5, 10_000);
  const askLimit = createLimiter(10, 60_000);

  const loadMatch = (req, _res, next, id) => {
    req.match = store.match(id);
    if (!req.match) throw new HttpError(404, 'No such match');
    next();
  };
  router.param('id', loadMatch);

  const cleanText = (value, max, label) => {
    const text = typeof value === 'string' ? value.trim() : '';
    if (!text || text.length > max) throw new HttpError(400, `${label} must be 1 to ${max} characters`);
    return text;
  };

  const limit = (limiter, req, res) => {
    const { allowed, retryAfterMs } = limiter(req.user.id);
    if (allowed) return;
    res.set('Retry-After', String(Math.ceil(retryAfterMs / 1000)));
    throw new HttpError(429, `Slow down. Try again in ${Math.ceil(retryAfterMs / 1000)}s`);
  };

  router.get('/health', (_req, res) => res.json({ status: 'ok' }));

  router.get('/matches', (_req, res) => res.json({ matches: store.matches() }));

  router.get('/matches/:id/balls', (req, res) => {
    const since = Number(req.query.since ?? 0);
    if (!Number.isInteger(since) || since < 0) throw new HttpError(400, 'since must be a whole number, 0 or more');
    res.json({ balls: store.ballsAfter(req.match.id, since) });
  });

  /** Everything the app needs for first paint: the current game only, not the whole endless history. */
  router.get('/matches/:id/state', (req, res) => {
    const last = store.lastBall(req.match.id);
    const balls = last
      ? [1, 2].flatMap((innings) => store.inningsBalls(req.match.id, last.game, innings))
      : [];
    res.json({
      match: req.match,
      balls,
      lastSeq: last?.seq ?? 0,
      nextOver: nextOpenOver(last, req.match.overs),
      summary: store.latestSummary(req.match.id),
    });
  });

  router.get('/matches/:id/leaderboard', (req, res) => {
    res.json({ leaderboard: store.leaderboard(req.match.id) });
  });

  router.get('/matches/:id/predictions/me', auth.requireUser, (req, res) => {
    res.json({ predictions: store.userPredictions(req.match.id, req.user.id) });
  });

  router.post('/matches/:id/predictions', auth.requireUser, (req, res) => {
    res.status(201).json({ prediction: placePrediction(store, req.match, req.user.id, req.body) });
  });

  router.get('/matches/:id/chat', (req, res) => res.json({ messages: store.recentChat(req.match.id) }));

  router.post('/matches/:id/chat', auth.requireUser, async (req, res) => {
    const text = cleanText(req.body?.text, 280, 'Message');
    limit(chatLimit, req, res); // before moderation, so spam can't burn LLM quota
    if (await isAbusive(llm, text)) throw new HttpError(422, 'That message breaks the chat rules and was not sent');
    const message = store.chatMessage(store.addChat(req.match.id, req.user.id, text));
    bus.publish(req.match.id, { type: 'chat', message });
    res.status(201).json({ message });
  });

  router.post('/matches/:id/ask', auth.requireUser, async (req, res) => {
    const question = cleanText(req.body?.question, 200, 'Question');
    limit(askLimit, req, res);
    res.json(await ask(llm, store, req.match, question));
  });

  router.post('/matches/:id/simulate', auth.requireRole('admin'), (req, res) => {
    const count = Number(req.body?.balls ?? 1);
    if (!Number.isInteger(count) || count < 1 || count > 36) throw new HttpError(400, 'balls must be 1 to 36');
    const balls = Array.from({ length: count }, () => matchService.bowl(req.match.id));
    res.json({ balls });
  });

  return router;
}
