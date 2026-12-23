// Pure cricket rules, used by both the server and the browser so the two can never disagree.

export const BUCKETS = ['0-5', '6-10', '11+'];

export const ballRuns = (b) => b.runsOffBat + b.extraRuns;

/** 27 legal balls -> "4.3" */
export const formatOvers = (legalBalls) => `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;

export const runRate = (runs, legalBalls) =>
  legalBalls === 0 ? 0 : Math.round((runs * 600) / legalBalls) / 100;

export const emptyScore = (target = null) => ({
  runs: 0, wickets: 0, legalBalls: 0, overs: '0.0', runRate: 0, target,
});

/** Returns the score after one more delivery. Wides and no-balls add runs but not legal balls. */
export function applyBall(score, ball) {
  const runs = score.runs + ballRuns(ball);
  const wickets = score.wickets + (ball.wicket ? 1 : 0);
  const legalBalls = score.legalBalls + (ball.isLegal ? 1 : 0);
  return {
    runs, wickets, legalBalls,
    overs: formatOvers(legalBalls),
    runRate: runRate(runs, legalBalls),
    target: score.target,
  };
}

/** Full scorecard for the deliveries of ONE innings. */
export function summarise(balls) {
  let score = emptyScore(balls[0]?.score?.target ?? null);
  const batters = new Map();
  const bowlers = new Map();
  const overRuns = new Map();
  const extras = { wides: 0, noBalls: 0 };

  const batter = (name) => {
    if (!batters.has(name)) batters.set(name, { name, runs: 0, balls: 0, fours: 0, sixes: 0, out: null });
    return batters.get(name);
  };

  for (const ball of balls) {
    score = applyBall(score, ball);

    const bat = batter(ball.batter);
    batter(ball.nonStriker);
    bat.runs += ball.runsOffBat;
    if (ball.extraType !== 'wide') bat.balls += 1; // a wide is not a ball faced
    if (ball.runsOffBat === 4) bat.fours += 1;
    if (ball.runsOffBat === 6) bat.sixes += 1;
    if (ball.wicket) batter(ball.wicket.playerOut).out = ball.wicket.type;

    if (!bowlers.has(ball.bowler)) bowlers.set(ball.bowler, { name: ball.bowler, legalBalls: 0, runs: 0, wickets: 0 });
    const bowl = bowlers.get(ball.bowler);
    bowl.runs += ballRuns(ball);
    if (ball.isLegal) bowl.legalBalls += 1;
    if (ball.wicket && ball.wicket.type !== 'run out') bowl.wickets += 1; // run outs aren't the bowler's

    if (ball.extraType === 'wide') extras.wides += ball.extraRuns;
    if (ball.extraType === 'noball') extras.noBalls += ball.extraRuns;

    overRuns.set(ball.over, (overRuns.get(ball.over) ?? 0) + ballRuns(ball));
  }

  return {
    ...score,
    extras,
    batters: [...batters.values()],
    bowlers: [...bowlers.values()].map((b) => ({ ...b, overs: formatOvers(b.legalBalls) })),
    overRuns: [...overRuns].map(([over, runs]) => ({ over, runs })),
  };
}

export const bucketFor = (runs) => (runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+');

/** 10 for the right bucket, 3 for a neighbouring one, otherwise 0. */
export function pointsFor(predicted, actualRuns) {
  const distance = Math.abs(BUCKETS.indexOf(predicted) - BUCKETS.indexOf(bucketFor(actualRuns)));
  return distance === 0 ? 10 : distance === 1 ? 3 : 0;
}

/**
 * The only over fans may predict right now, given the latest ball of the match.
 * An over is "started" (locked) as soon as its first delivery is stored.
 */
export function nextOpenOver(last, oversPerInnings) {
  if (!last) return { game: 1, innings: 1, over: 1 };
  const inningsDone = last.inningsEnd || last.over === oversPerInnings;
  if (!inningsDone) return { game: last.game, innings: last.innings, over: last.over + 1 };
  return last.innings === 1
    ? { game: last.game, innings: 2, over: 1 }
    : { game: last.game + 1, innings: 1, over: 1 };
}
