import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BUCKETS, applyBall, bucketFor, emptyScore, formatOvers, nextOpenOver, pointsFor, summarise } from '../../shared/cricket.js';
import { REFUSAL, answerFromFacts } from '../src/ai/ask.js';
import { createCommentator, isFaithful, templateLine } from '../src/ai/commentary.js';
import { nextDelivery } from '../src/cricket/simulator.js';
import { createStore } from '../src/db.js';
import { placePrediction, settlePredictions } from '../src/predictions.js';
import { createLimiter } from '../src/rateLimit.js';

const ball = (extra = {}) => ({
  batter: 'A', nonStriker: 'B', bowler: 'X', over: 1, ball: 1,
  runsOffBat: 0, extraRuns: 0, extraType: null, wicket: null, isLegal: true, ...extra,
});
const wide = ball({ extraType: 'wide', extraRuns: 1, isLegal: false });
const noBallFour = ball({ extraType: 'noball', extraRuns: 1, runsOffBat: 4, isLegal: false });

test('wides and no-balls add runs but not legal balls', () => {
  const score = [ball({ runsOffBat: 2 }), wide, noBallFour].reduce(applyBall, emptyScore());
  assert.equal(score.runs, 8);
  assert.equal(score.legalBalls, 1);
  assert.equal(score.overs, '0.1');
});

test('overs and run rate are computed from legal balls', () => {
  assert.equal(formatOvers(27), '4.3');
  const nine = Array.from({ length: 9 }, () => ball({ runsOffBat: 1 }));
  assert.equal(nine.reduce(applyBall, emptyScore()).runRate, 6);
});

test('batter and bowler figures follow cricket rules', () => {
  const card = summarise([wide, noBallFour, ball({ wicket: { type: 'run out', playerOut: 'A' } })]);
  const a = card.batters.find((b) => b.name === 'A');
  assert.equal(a.balls, 2, 'a wide is not a ball faced');
  assert.equal(a.runs, 4);
  assert.equal(card.bowlers[0].wickets, 0, 'run outs are not credited to the bowler');
  assert.equal(card.bowlers[0].runs, 6);
});

test('prediction scoring: 10 exact, 3 adjacent, 0 otherwise', () => {
  assert.deepEqual([0, 5, 6, 10, 11, 36].map(bucketFor), ['0-5', '0-5', '6-10', '6-10', '11+', '11+']);
  assert.deepEqual(BUCKETS.map((b) => pointsFor(b, 3)), [10, 3, 0]);
  assert.deepEqual(BUCKETS.map((b) => pointsFor(b, 8)), [3, 10, 3]);
});

test('the open over is always the next one, across innings and games', () => {
  assert.deepEqual(nextOpenOver(null, 20), { game: 1, innings: 1, over: 1 });
  assert.deepEqual(nextOpenOver({ game: 1, innings: 1, over: 3 }, 20), { game: 1, innings: 1, over: 4 });
  assert.deepEqual(nextOpenOver({ game: 1, innings: 1, over: 20 }, 20), { game: 1, innings: 2, over: 1 });
  assert.deepEqual(nextOpenOver({ game: 1, innings: 2, over: 7, inningsEnd: true }, 20), { game: 2, innings: 1, over: 1 });
});

test('predictions lock when the over starts, are one per fan, and settle after it', () => {
  const store = createStore(':memory:', 20);
  const match = store.match('demo');
  const userId = store.createUser({ email: 'a@b.co', passwordHash: 'x', name: 'A', role: 'fan' });
  placePrediction(store, match, userId, { innings: 1, over: 1, bucket: '6-10' });
  assert.throws(() => placePrediction(store, match, userId, { innings: 1, over: 1, bucket: '0-5' }), { status: 409 });

  const balls = Array.from({ length: 6 }, (_, i) => ball({ matchId: 'demo', seq: i + 1, game: 1, innings: 1, runsOffBat: 1, overEnd: i === 5 }));
  store.insertBall(balls[0]);
  const other = store.createUser({ email: 'c@d.co', passwordHash: 'x', name: 'C', role: 'fan' });
  assert.throws(() => placePrediction(store, match, other, { innings: 1, over: 1, bucket: '0-5' }), { status: 409 });

  assert.equal(settlePredictions(store, balls[5], balls), true);
  assert.equal(store.leaderboard('demo')[0].points, 10);
  store.close();
});

test('rate limit allows 5 messages in any 10 seconds', () => {
  const limit = createLimiter(5, 10_000);
  for (let i = 0; i < 5; i++) assert.equal(limit('u', i * 100).allowed, true);
  assert.equal(limit('u', 600).allowed, false);
  assert.equal(limit('other', 600).allowed, true);
  assert.equal(limit('u', 10_001).allowed, true, 'the first hit has expired');
});

test('simulator: a full match has legal overs and never two extras in a row', () => {
  let balls = [];
  let previousLegal = true;
  do {
    const d = nextDelivery({ position: { game: 1, innings: 1 }, balls, target: null, oversPerInnings: 20 });
    assert.ok(d.batter && d.bowler);
    assert.ok(d.isLegal || previousLegal);
    previousLegal = d.isLegal;
    balls.push(d);
  } while (!balls.at(-1).inningsEnd);
  const card = summarise(balls);
  assert.ok(card.legalBalls === 120 || card.wickets === 10);
  assert.ok(card.bowlers.every((b) => b.legalBalls <= 24), 'no bowler exceeds four overs');
});

test('AI commentary that claims something the ball does not show is rejected', () => {
  const dot = ball({ over: 3, ball: 2 });
  assert.equal(isFaithful('A blocks it solidly.', dot), true);
  assert.equal(isFaithful('A smashes a six!', dot), false);
  assert.equal(isFaithful('That is his 50th run.', dot), false);
  assert.ok(templateLine(dot).includes('Dot ball'));
});

/** Runs the commentator with a fake model and collects what it publishes for each ball. */
async function commentate(llm, balls) {
  const recorded = [];
  const store = { setCommentary: (_matchId, seq, commentary, source) => recorded.push({ seq, commentary, source }) };
  const bus = { publish: () => {} };
  const commentator = createCommentator({ llm, store, bus, perMinute: 60, hasAudience: () => true, batchMs: 5 });
  balls.forEach((b) => commentator.commentOn(b));
  await new Promise((resolve) => setTimeout(resolve, 40));
  commentator.close();
  return recorded;
}

test('batched commentary falls back to templates when the model output is not usable JSON', async () => {
  const llm = { enabled: true, complete: async () => 'Sorry, I cannot help with that.' };
  const balls = Array.from({ length: 5 }, (_, i) => ball({ matchId: 'demo', seq: i + 1 }));
  const recorded = await commentate(llm, balls);
  assert.equal(recorded.length, 5);
  assert.ok(recorded.every((r) => r.source === 'template'), 'every ball still gets a line');
});

test('batched commentary keeps faithful lines and replaces unfaithful ones with the template', async () => {
  const dot = ball({ matchId: 'demo', seq: 1, over: 3, ball: 2 });
  const six = ball({ matchId: 'demo', seq: 2, over: 3, ball: 3, runsOffBat: 6 });
  const llm = {
    enabled: true,
    complete: async () => JSON.stringify([
      { seq: 1, line: 'That is a huge six!' }, // a dot ball can never be a six
      { seq: 2, line: 'Six! Into the stands.' },
    ]),
  };
  const recorded = await commentate(llm, [dot, six]);
  assert.equal(recorded.find((r) => r.seq === 1).source, 'template');
  assert.equal(recorded.find((r) => r.seq === 1).commentary, templateLine(dot));
  assert.equal(recorded.find((r) => r.seq === 2).source, 'ai');
});

test('ask: recognised questions are answered from facts, unknown ones are not guessed', () => {
  const facts = { batters: [{ name: 'A. Rane', runs: 31, balls: 20, fours: 3, sixes: 1, out: null }], bowlers: [], runRate: 8.4 };
  assert.match(answerFromFacts('Who is the top scorer?', facts), /A\. Rane .*31 runs off 20 balls/);
  assert.match(answerFromFacts('current run rate', facts), /8\.4/);
  assert.equal(answerFromFacts('What is your favourite colour?', facts), null);
});

const askFacts = () => ({
  innings: 1, battingTeam: 'India', teams: ['India', 'Australia'],
  runs: 45, wickets: 1, overs: '5.0', runRate: 9,
  ballsLeft: 90, target: null, runsNeeded: null, requiredRunRate: null,
  extras: { wides: 2, noBalls: 1 },
  atTheCrease: ['A. Rane', 'B. Kumar'], bowling: 'X. Singh',
  currentOver: { over: 5, runs: 8, wickets: 0, complete: true },
  previousOver: { over: 4, runs: 6, wickets: 0, complete: true },
  overFigures: [
    { over: 1, runs: 5, wickets: 0, complete: true },
    { over: 2, runs: 9, wickets: 1, complete: true },
  ],
  batters: [{ name: 'A. Rane', runs: 31, balls: 20, fours: 3, sixes: 1, out: null }],
  bowlers: [{ name: 'X. Singh', wickets: 1, runs: 12, overs: 2 }],
});

test('ask: a player who is not in this innings is refused, not guessed', () => {
  assert.equal(answerFromFacts('How many runs has Sachin scored?', askFacts()), REFUSAL);
});

test('ask: a player limited to one over is refused (facts only carry over totals)', () => {
  assert.equal(answerFromFacts('runs by Rane in the last over', askFacts()), REFUSAL);
});

test('ask: wickets of a player who has not bowled are refused', () => {
  assert.equal(answerFromFacts('How many wickets has Rane taken?', askFacts()), REFUSAL);
});

test('ask: partnerships are refused', () => {
  assert.equal(answerFromFacts('What is the current partnership?', askFacts()), REFUSAL);
});

test('ask: "runs in over N" is answered from that over\'s balls, or refused if not bowled', () => {
  assert.equal(answerFromFacts('how many runs in over 2?', askFacts()), 'Over 2 went for 9 runs with 1 wicket.');
  assert.equal(answerFromFacts('how many runs in over 9?', askFacts()), REFUSAL);
});

test('ask: team questions still work', () => {
  assert.equal(answerFromFacts('How many runs have they scored?', askFacts()), 'India are 45/1 after 5.0 overs.');
});
