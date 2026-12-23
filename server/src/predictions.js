import { BUCKETS, ballRuns, nextOpenOver, pointsFor } from '../../shared/cricket.js';
import { HttpError } from './errors.js';

/** Stores a fan's call for the next over. Runs synchronously, so no ball can arrive between check and insert. */
export function placePrediction(store, match, userId, { innings, over, bucket } = {}) {
  if (!Number.isInteger(innings) || !Number.isInteger(over)) throw new HttpError(400, 'innings and over must be numbers');
  if (!BUCKETS.includes(bucket)) throw new HttpError(400, `bucket must be one of ${BUCKETS.join(', ')}`);

  return store.transaction(() => {
    const open = nextOpenOver(store.lastBall(match.id), match.overs);
    if (innings !== open.innings || over !== open.over) {
      throw new HttpError(409, `That over is locked or not open yet. Open now: innings ${open.innings}, over ${open.over}`);
    }
    const prediction = { matchId: match.id, userId, game: open.game, innings, over, bucket };
    try {
      store.addPrediction(prediction);
    } catch (err) {
      if (String(err.code).startsWith('SQLITE_CONSTRAINT')) throw new HttpError(409, 'You already predicted this over');
      throw err;
    }
    return { game: open.game, innings, over, bucket, status: 'open' };
  });
}

/**
 * Called with each stored ball, inside the same transaction.
 * Returns true when the leaderboard may have changed.
 */
export function settlePredictions(store, ball, inningsBalls) {
  const { matchId, game, innings, over } = ball;
  let changed = false;

  if (ball.overEnd) {
    const runs = inningsBalls.filter((b) => b.over === over).reduce((sum, b) => sum + ballRuns(b), 0);
    for (const p of store.openPredictions(matchId, game, innings, over)) {
      store.scorePrediction(matchId, p.userId, game, innings, over, pointsFor(p.bucket, runs), runs);
      changed = true;
    }
  }
  // Overs cut short, or never bowled, can't be scored fairly.
  if (ball.inningsEnd) store.voidPredictions(matchId, game, innings);

  return changed;
}
