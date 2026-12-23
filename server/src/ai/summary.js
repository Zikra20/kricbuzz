import { summarise } from '../../../shared/cricket.js';
import { usesOnlyKnownNumbers } from './guard.js';

const SYSTEM = `Write a headline of at most 25 words for a cricket innings, using only the facts given.
Do not add numbers, names or events that are not in the facts.`;

/** Three highlights computed from the balls: top batter, best bowler, biggest over. */
export function highlightsFor(balls) {
  const card = summarise(balls);
  const bat = [...card.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
  const bowl = [...card.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  const over = [...card.overRuns].sort((a, b) => b.runs - a.runs)[0];
  return {
    total: `${card.runs}/${card.wickets} in ${card.overs} overs`,
    highlights: [
      `${bat.name} top-scored with ${bat.runs} off ${bat.balls} balls.`,
      `${bowl.name} was the pick of the bowlers with ${bowl.wickets}/${bowl.runs} from ${bowl.overs} overs.`,
      `The biggest over was over ${over.over}, worth ${over.runs} runs.`,
    ],
  };
}

export function createSummariser({ llm, store, bus }) {
  async function build(ball, balls) {
    const facts = { team: ball.battingTeam, ...highlightsFor(balls) };
    let headline = `${facts.team} finish on ${facts.total}.`;
    let source = 'template';
    if (llm.enabled) {
      try {
        const line = await llm.complete(SYSTEM, JSON.stringify(facts), { timeoutMs: 8000 });
        if (usesOnlyKnownNumbers(line, facts)) { headline = line; source = 'ai'; }
      } catch (err) {
        console.warn('Summary fallback:', err.message);
      }
    }
    const summary = { game: ball.game, innings: ball.innings, ...facts, headline, source };
    store.saveSummary(ball.matchId, ball.game, ball.innings, summary);
    bus.publish(ball.matchId, { type: 'summary', summary });
  }

  return {
    summarise(ball, balls) {
      build(ball, balls).catch((err) => console.error('Summary failed:', err.message));
    },
  };
}
