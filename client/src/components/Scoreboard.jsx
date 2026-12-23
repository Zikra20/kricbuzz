import { summarise } from '../../../shared/cricket.js';
import BallChip from './BallChip.jsx';

const CONNECTION = { live: 'Live', connecting: 'Connecting', reconnecting: 'Reconnecting', offline: 'Offline' };

/** Digits on separate plates, like a hand-operated ground scoreboard. */
function Plates({ value }) {
  return [...String(value)].map((digit, i) => <span className="plate" key={i} aria-hidden="true">{digit}</span>);
}

export default function Scoreboard({ match, balls, connection, savedAt, compact }) {
  const latest = balls.at(-1);
  const innings = latest ? balls.filter((b) => b.innings === latest.innings) : [];
  const card = summarise(innings);
  const thisOver = latest ? innings.filter((b) => b.over === latest.over) : [];
  const batter = (name) => card.batters.find((b) => b.name === name);
  const bowler = card.bowlers.find((b) => b.name === latest?.bowler);

  let chase = null;
  if (card.target !== null) {
    const needed = card.target - card.runs;
    const left = match.overs * 6 - card.legalBalls;
    if (needed <= 0) chase = `${latest.battingTeam} have won the match`;
    else if (latest.inningsEnd) chase = needed === 1 ? 'Match tied' : `${match.teams[0]} won by ${needed - 1} runs`;
    else chase = `Need ${needed} from ${left} balls`;
  }

  return (
    <section className={compact ? 'board compact' : 'board'} aria-label="Scoreboard">
      <div className="board-head">
        <h1>{match.teams[0]} v {match.teams[1]}</h1>
        <span className={`signal signal-${connection}`} role="status">{CONNECTION[connection]}</span>
      </div>
      {savedAt && <p className="board-note">Saved scorecard from {new Date(savedAt).toLocaleTimeString()}</p>}

      <p className="batting">{latest?.battingTeam ?? match.teams[0]} batting</p>
      <div className="score">
        <p className="total">
          <span className="sr-only">{card.runs} runs for {card.wickets} wickets</span>
          <Plates value={card.runs} />
          <span className="slash" aria-hidden="true">/</span>
          <Plates value={card.wickets} />
        </p>
        <dl className="figures">
          <div><dt>Overs</dt><dd>{card.overs}<small>/{match.overs}</small></dd></div>
          <div><dt>Run rate</dt><dd>{card.runRate.toFixed(2)}</dd></div>
          {card.target !== null && <div><dt>Target</dt><dd>{card.target}</dd></div>}
        </dl>
      </div>
      {chase && <p className="chase">{chase}</p>}

      {latest && (
        <>
          <ul className="crease">
            {[latest.batter, latest.nonStriker].map((name, i) => (
              <li key={name ?? i}>
                <span>{name}{i === 0 && <span aria-label="on strike"> *</span>}</span>
                <b>{batter(name)?.runs ?? 0} <small>({batter(name)?.balls ?? 0})</small></b>
              </li>
            ))}
            <li className="bowler">
              <span>{latest.bowler}</span>
              <b>{bowler?.wickets}/{bowler?.runs} <small>({bowler?.overs})</small></b>
            </li>
          </ul>
          <div className="over-strip">
            <span>Over {latest.over}</span>
            {thisOver.map((b) => <BallChip key={b.seq} ball={b} />)}
          </div>
        </>
      )}
    </section>
  );
}
