// The demo match simulator. It keeps no state of its own: the next delivery is derived
// from the balls already stored, so a server restart carries on from the same spot.

const SQUADS = [
  ['A. Rane', 'V. Kulkarni', 'S. Iyengar', 'R. Bedi', 'K. Thakur', 'M. Qureshi', 'D. Pillai', 'N. Sandhu', 'J. Dsouza', 'P. Nair', 'T. Bhosale'],
  ['H. Menon', 'G. Reddy', 'F. Ansari', 'L. Varghese', 'C. Murthy', 'B. Gill', 'Y. Sastry', 'O. Fernandes', 'E. Rao', 'I. Chauhan', 'U. Das'],
];

// [outcome, relative weight]
const OUTCOMES = [
  [0, 33], [1, 34], [2, 9], [3, 1], [4, 11], [6, 5], ['wicket', 4.5], ['wide', 3], ['noball', 1],
];
const TOTAL_WEIGHT = OUTCOMES.reduce((sum, [, w]) => sum + w, 0);
const DISMISSALS = ['bowled', 'caught', 'caught', 'lbw', 'run out', 'stumped'];

function pick(rng) {
  let roll = rng() * TOTAL_WEIGHT;
  for (const [outcome, weight] of OUTCOMES) {
    roll -= weight;
    if (roll < 0) return outcome;
  }
  return 0;
}

/** Who is on strike, who is at the other end, and how many batters have been used. */
export function creaseAfter(balls, squad) {
  let striker = squad[0];
  let nonStriker = squad[1];
  let used = 2;
  for (const ball of balls) {
    if (ball.wicket) {
      striker = squad[used] ?? null;
      used += 1;
    }
    if (ball.runsOffBat % 2 === 1) [striker, nonStriker] = [nonStriker, striker];
    if (ball.overEnd) [striker, nonStriker] = [nonStriker, striker];
  }
  return { striker, nonStriker };
}

/** Five bowlers (the last five in the order) in rotation: exactly four overs each in a T20. */
const bowlerFor = (squad, over) => squad[6 + ((over - 1) % 5)];

/**
 * @param position   { game, innings } being played
 * @param balls      deliveries already stored for that innings
 * @param target     runs needed to win (second innings only)
 */
export function nextDelivery({ position, balls, target, oversPerInnings, rng = Math.random }) {
  const battingSide = position.innings === 1 ? 0 : 1;
  const batting = SQUADS[battingSide];
  const bowling = SQUADS[1 - battingSide];

  const legalBalls = balls.filter((b) => b.isLegal).length;
  const over = Math.floor(legalBalls / 6) + 1;
  const { striker, nonStriker } = creaseAfter(balls, batting);

  let outcome = pick(rng);
  // Never two extras in a row, so a legal ball always arrives on time.
  if ((outcome === 'wide' || outcome === 'noball') && balls.at(-1)?.isLegal === false) outcome = 0;

  const delivery = {
    over,
    ball: (legalBalls % 6) + 1,
    batter: striker,
    nonStriker,
    bowler: bowlerFor(bowling, over),
    runsOffBat: typeof outcome === 'number' ? outcome : 0,
    extraType: outcome === 'wide' || outcome === 'noball' ? outcome : null,
    extraRuns: outcome === 'wide' || outcome === 'noball' ? 1 : 0,
    wicket: outcome === 'wicket'
      ? { type: DISMISSALS[Math.floor(rng() * DISMISSALS.length)], playerOut: striker }
      : null,
    isLegal: outcome !== 'wide' && outcome !== 'noball',
  };
  if (outcome === 'noball') delivery.runsOffBat = [0, 1, 1, 4][Math.floor(rng() * 4)];

  const all = [...balls, delivery];
  const runs = all.reduce((sum, b) => sum + b.runsOffBat + b.extraRuns, 0);
  const wickets = all.filter((b) => b.wicket).length;
  const legalAfter = legalBalls + (delivery.isLegal ? 1 : 0);

  delivery.overEnd = delivery.isLegal && legalAfter % 6 === 0;
  delivery.inningsEnd = wickets === 10 || legalAfter === oversPerInnings * 6 || (target !== null && runs >= target);
  delivery.matchEnd = delivery.inningsEnd && position.innings === 2;
  return delivery;
}
