import { useState } from 'react';
import { summarise } from '../../../shared/cricket.js';
import { Empty } from './States.jsx';

export default function Scorecard({ match, balls, summary }) {
  const [chosen, setChosen] = useState(null); // null follows the innings being played
  const playing = balls.at(-1)?.innings ?? 1;
  const innings = chosen !== null && chosen <= playing ? chosen : playing;
  const card = summarise(balls.filter((b) => b.innings === innings));
  const tallest = Math.max(1, ...card.overRuns.map((o) => o.runs));

  return (
    <section className="panel" aria-labelledby="card-title">
      <h2 id="card-title">Scorecard</h2>
      <div className="switch" role="group" aria-label="Innings">
        {[1, 2].map((n) => (
          <button key={n} type="button" disabled={n > playing} aria-pressed={innings === n} onClick={() => setChosen(n)}>
            {match.teams[n - 1]}
          </button>
        ))}
      </div>

      {card.batters.length === 0 ? (
        <Empty title="Innings not started">Figures appear after the first ball.</Empty>
      ) : (
        <>
          <p><b>{card.runs}/{card.wickets}</b> in {card.overs} overs. Extras: {card.extras.wides} wides, {card.extras.noBalls} no-balls.</p>
          <table>
            <thead><tr><th scope="col">Batter</th><th scope="col">R</th><th scope="col">B</th><th scope="col">4s</th><th scope="col">6s</th></tr></thead>
            <tbody>
              {card.batters.map((b) => (
                <tr key={b.name}>
                  <th scope="row">{b.name}<small>{b.out ?? 'not out'}</small></th>
                  <td>{b.runs}</td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <table>
            <thead><tr><th scope="col">Bowler</th><th scope="col">O</th><th scope="col">R</th><th scope="col">W</th></tr></thead>
            <tbody>
              {card.bowlers.map((b) => (
                <tr key={b.name}><th scope="row">{b.name}</th><td>{b.overs}</td><td>{b.runs}</td><td>{b.wickets}</td></tr>
              ))}
            </tbody>
          </table>
          <h3>Runs in each over</h3>
          <ol className="manhattan">
            {card.overRuns.map((o) => (
              <li key={o.over} aria-label={`Over ${o.over}: ${o.runs} runs`} title={`Over ${o.over}: ${o.runs} runs`}>
                <span style={{ height: `${(o.runs / tallest) * 100}%` }} />
              </li>
            ))}
          </ol>
        </>
      )}

      {summary && (
        <div className="summary">
          <h3>Innings summary</h3>
          <p>{summary.headline}</p>
          <ul>{summary.highlights.map((line) => <li key={line}>{line}</li>)}</ul>
        </div>
      )}
    </section>
  );
}
