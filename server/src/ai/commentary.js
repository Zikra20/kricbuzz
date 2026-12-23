import { createLimiter } from '../rateLimit.js';
import { usesOnlyKnownNumbers } from './guard.js';

const SYSTEM = `You are a lively cricket commentator. The user message is a JSON array of deliveries.
For each delivery write ONE sentence, at most 20 words, about that delivery only.
Use only the fields of that delivery's own object. Do not mention scores, totals, records or history.
No emojis, no quotation marks.
Reply with a JSON array only, one object per delivery in the same order: [{"seq": <the delivery's seq>, "line": "<your sentence>"}].`;

/** Batch window: at most one LLM call per this period. */
export const BATCH_MS = 6_000;
/** Balls per LLM call. One call covers up to this many deliveries. */
export const BATCH_SIZE = 5;

/** The only data the model sees: each delivery's own facts, nothing else. */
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

/** Pulls {"seq", "line"} pairs out of model output, tolerating prose around the JSON. */
export function parseLines(raw) {
  const lines = new Map();
  if (typeof raw !== 'string') return lines;
  const start = raw.indexOf('[');
  const end = raw.lastIndexOf(']');
  if (start === -1 || end === -1 || end < start) return lines;
  let parsed;
  try {
    parsed = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return lines;
  }
  if (!Array.isArray(parsed)) return lines;
  for (const item of parsed) {
    if (item && Number.isInteger(item.seq) && typeof item.line === 'string') {
      lines.set(item.seq, item.line.trim());
    }
  }
  return lines;
}

export function createCommentator({ llm, store, bus, perMinute, hasAudience, batchMs = BATCH_MS }) {
  const budget = createLimiter(perMinute, 60_000);
  const queue = [];
  let timer = null;
  let closed = false;

  const publish = (ball, commentary, source) => {
    store.setCommentary(ball.matchId, ball.seq, commentary, source);
    bus.publish(ball.matchId, { type: 'commentary', seq: ball.seq, commentary, source });
  };
  const useTemplate = (ball) => publish(ball, templateLine(ball), 'template');

  function schedule() {
    if (closed || timer || !queue.length) return;
    timer = setTimeout(flush, batchMs);
  }

  /** Sends up to BATCH_SIZE queued balls in one call; anything unanswered falls back to templates. */
  async function flush() {
    timer = null;
    if (closed) return;
    const batch = queue.splice(0, BATCH_SIZE);
    if (!batch.length) return;

    // No model, no audience, or no quota left: everyone still gets a line right away.
    if (!llm.enabled || !hasAudience() || !budget('commentary').allowed) {
      batch.forEach(useTemplate);
      schedule();
      return;
    }

    try {
      const payload = JSON.stringify(batch.map((ball) => ({ seq: ball.seq, ...factsFor(ball) })));
      const raw = await llm.complete(SYSTEM, payload, { timeoutMs: 6000, maxTokens: 800 });
      const lines = parseLines(raw);
      for (const ball of batch) {
        const line = lines.get(ball.seq);
        if (typeof line === 'string' && line && isFaithful(line, ball)) publish(ball, line, 'ai');
        else useTemplate(ball);
      }
    } catch (err) {
      console.warn('Commentary fallback:', err.message);
      batch.forEach(useTemplate);
    }
    schedule();
  }

  return {
    /** Fire and forget: the ball is already on its way to fans. */
    commentOn(ball) {
      // Match the old behaviour exactly when there's no model or nobody watching.
      if (!llm.enabled || !hasAudience()) {
        useTemplate(ball);
        return;
      }
      queue.push(ball);
      schedule();
    },
    close() {
      closed = true;
      clearTimeout(timer);
      timer = null;
    },
  };
}
