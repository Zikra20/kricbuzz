import { createLimiter } from '../rateLimit.js';
import { usesOnlyKnownNumbers } from './guard.js';

const SYSTEM = `You are a lively cricket commentator. Write ONE sentence, at most 20 words, about this delivery.
Use only the fields in the JSON. Do not mention scores, totals, records or history. No emojis, no quotation marks.`;

/** The only data the model sees: this delivery, nothing else. */
const factsFor = (ball) => ({
  over: ball.over,
  ballOfOver: ball.ball,
  bowler: ball.bowler,
  batter: ball.batter,
  runsOffBat: ball.runsOffBat,
  extra: ball.extraType,
  wicket: ball.wicket,
});

export function templateLine(ball) {
  const { bowler, batter, runsOffBat, extraType, wicket } = ball;
  if (wicket) return `OUT! ${wicket.playerOut} is ${wicket.type}${wicket.type === 'run out' ? '' : `, bowled by ${bowler}`}.`;
  if (extraType === 'wide') return `${bowler} strays wide, and that's an extra run.`;
  if (extraType === 'noball') return `No ball from ${bowler}${runsOffBat ? `, and ${batter} cashes in` : ''}.`;
  if (runsOffBat === 6) return `SIX! ${batter} sends ${bowler} into the stands.`;
  if (runsOffBat === 4) return `FOUR! ${batter} finds the rope off ${bowler}.`;
  if (runsOffBat === 0) return `Dot ball. ${bowler} keeps ${batter} quiet.`;
  return `${batter} works ${bowler} away for ${runsOffBat === 1 ? 'a single' : `${runsOffBat} runs`}.`;
}

/** Rejects lines that claim something the ball doesn't show. */
export function isFaithful(line, ball) {
  if (line.length > 200) return false;
  if (/\bsix\b/i.test(line) && ball.runsOffBat !== 6) return false;
  if (/\bfour\b/i.test(line) && ball.runsOffBat !== 4) return false;
  if (!ball.wicket && /\b(wicket|bowled him|is out|OUT!|dismissed)\b/i.test(line)) return false;
  return usesOnlyKnownNumbers(line, factsFor(ball));
}

export function createCommentator({ llm, store, bus, perMinute, hasAudience }) {
  const budget = createLimiter(perMinute, 60_000);

  async function write(ball) {
    // Spend free-tier quota only when someone is watching.
    if (llm.enabled && hasAudience() && budget('commentary').allowed) {
      try {
        const line = await llm.complete(SYSTEM, JSON.stringify(factsFor(ball)), { timeoutMs: 4000 });
        if (isFaithful(line, ball)) return { commentary: line, source: 'ai' };
      } catch (err) {
        console.warn('Commentary fallback:', err.message);
      }
    }
    return { commentary: templateLine(ball), source: 'template' };
  }

  return {
    /** Fire and forget: the ball is already on its way to fans. */
    commentOn(ball) {
      write(ball)
        .then(({ commentary, source }) => {
          store.setCommentary(ball.matchId, ball.seq, commentary, source);
          bus.publish(ball.matchId, { type: 'commentary', seq: ball.seq, commentary, source });
        })
        .catch((err) => console.error('Commentary failed:', err.message));
    },
  };
}
