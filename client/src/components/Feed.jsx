import BallChip from './BallChip.jsx';
import { Empty } from './States.jsx';

export default function Feed({ balls }) {
  const recent = balls.slice(-60).reverse(); // newest first; older balls live in the scorecard

  return (
    <section className="panel" aria-labelledby="feed-title">
      <h2 id="feed-title">Ball by ball</h2>
      {recent.length === 0 ? (
        <Empty title="No balls yet">Each delivery appears here as it is bowled.</Empty>
      ) : (
        <ol className="feed">
          {recent.map((b) => (
            <li key={b.seq} className={b.wicket ? 'is-wicket' : undefined}>
              <span className="over-no">{b.over - 1}.{b.ball}</span>
              <BallChip ball={b} />
              <div>
                <p>{b.commentary ?? `${b.bowler} to ${b.batter}`}</p>
                <small>
                  {b.score.runs}/{b.score.wickets}
                  {b.commentarySource === 'ai' && ', AI commentary'}
                </small>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
