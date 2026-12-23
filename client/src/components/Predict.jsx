import { useEffect, useState } from 'react';
import { BUCKETS } from '../../../shared/cricket.js';
import { api } from '../api.js';
import SignInPrompt from './SignInPrompt.jsx';
import { ErrorNote, Loading } from './States.jsx';

export default function Predict({ token, onSignIn, onExpired, nextOver, leaderboard }) {
  const [mine, setMine] = useState(null);
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const overKey = nextOver && `${nextOver.game}-${nextOver.innings}-${nextOver.over}`;

  const fail = (err) => {
    if (err.status === 401) onExpired();
    setError(err.message);
  };

  // Re-read after each over starts and after scoring changes the leaderboard.
  useEffect(() => {
    if (!token) { setMine(null); return; }
    api('/matches/demo/predictions/me', { token }).then((d) => setMine(d.predictions)).catch(fail);
  }, [token, overKey, leaderboard]);

  useEffect(() => setError(''), [overKey]);

  async function predict(bucket) {
    setSending(true);
    setError('');
    try {
      const { prediction } = await api('/matches/demo/predictions', {
        token, body: { innings: nextOver.innings, over: nextOver.over, bucket },
      });
      setMine((list) => [prediction, ...(list ?? [])]);
    } catch (err) {
      fail(err);
    } finally {
      setSending(false);
    }
  }

  const isOpen = (p) => `${p.game}-${p.innings}-${p.over}` === overKey;
  const pick = mine?.find(isOpen);

  return (
    <section className="panel" aria-labelledby="predict-title">
      <h2 id="predict-title">Call the next over</h2>
      <p>How many runs will over {nextOver.over} of innings {nextOver.innings} go for? It locks when that over starts.</p>
      {!token && <SignInPrompt onSignIn={onSignIn} action="predict" />}
      {token && mine === null && !error && <Loading label="Loading your calls" />}
      {token && mine !== null && (
        <>
          <div className="buckets">
            {BUCKETS.map((bucket) => (
              <button key={bucket} type="button" aria-pressed={pick?.bucket === bucket}
                disabled={sending || Boolean(pick)} onClick={() => predict(bucket)}>
                <b>{bucket}</b> runs
              </button>
            ))}
          </div>
          {pick && <p role="status">Your call for over {pick.over} is in: {pick.bucket}.</p>}
          {mine.length === 0 && <p className="muted">10 points for the right range, 3 for the one next to it.</p>}
          <ul className="history">
            {mine.filter((p) => !isOpen(p)).slice(0, 4).map((p) => (
              <li key={`${p.game}-${p.innings}-${p.over}`}>
                <span>Over {p.over}, you said {p.bucket}</span>
                <b>
                  {p.status === 'scored' ? `${p.actualRuns} runs, +${p.points}` : p.status === 'void' ? 'Void' : 'In play'}
                </b>
              </li>
            ))}
          </ul>
        </>
      )}
      <ErrorNote message={error} />
    </section>
  );
}
