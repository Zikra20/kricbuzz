import { applyBall, ballRuns, emptyScore, nextOpenOver } from '../../../shared/cricket.js';
import { settlePredictions } from '../predictions.js';
import { nextDelivery } from './simulator.js';

/** Which game and innings the NEXT delivery belongs to. */
function nextPosition(last) {
  if (!last) return { game: 1, innings: 1 };
  if (last.matchEnd) return { game: last.game + 1, innings: 1 };
  if (last.inningsEnd) return { game: last.game, innings: 2 };
  return { game: last.game, innings: last.innings };
}

export function createMatchService({ store, bus, commentator, summariser, rng }) {
  /**
   * Bowls one delivery: store it, score predictions, then publish.
   * Commentary and summaries are started afterwards and never awaited, so the AI can't slow the feed.
   */
  function bowl(matchId) {
    const match = store.match(matchId);

    const { ball, inningsBalls, leaderboardChanged } = store.transaction(() => {
      const last = store.lastBall(matchId);
      const position = nextPosition(last);
      const previous = store.inningsBalls(matchId, position.game, position.innings);

      let target = null;
      if (position.innings === 2) {
        target = previous[0]?.score.target ?? last.score.runs + 1;
      }

      const delivery = nextDelivery({ position, balls: previous, target, oversPerInnings: match.overs, rng });
      const score = applyBall(previous.at(-1)?.score ?? emptyScore(target), delivery);
      const ball = {
        type: 'ball',
        matchId,
        seq: (last?.seq ?? 0) + 1,
        ...position,
        ...delivery,
        runs: ballRuns(delivery),
        battingTeam: match.teams[position.innings - 1],
        score,
        ts: Date.now(),
      };
      ball.nextOver = nextOpenOver(ball, match.overs);
      store.insertBall(ball);

      const inningsBalls = [...previous, ball];
      const leaderboardChanged = settlePredictions(store, ball, inningsBalls);
      return { ball, inningsBalls, leaderboardChanged };
    });

    bus.publish(matchId, { ...ball, commentary: null, commentarySource: null });
    if (leaderboardChanged) bus.publish(matchId, { type: 'leaderboard', leaderboard: store.leaderboard(matchId) });

    commentator.commentOn(ball);
    if (ball.inningsEnd) summariser.summarise(ball, inningsBalls);
    return ball;
  }

  /** Endless demo loop. After a wide or no-ball the re-bowl comes quickly. */
  function startSimulator(matchId, intervalMs) {
    let timer;
    const tick = () => {
      let delay = intervalMs;
      try {
        if (!bowl(matchId).isLegal) delay = Math.min(400, intervalMs);
      } catch (err) {
        console.error('Simulator error:', err);
      }
      timer = setTimeout(tick, delay);
    };
    timer = setTimeout(tick, intervalMs);
    return () => clearTimeout(timer);
  }

  return { bowl, startSimulator };
}
