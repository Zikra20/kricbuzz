import { useCallback, useState } from 'react';
import { api, storage } from './api.js';
import Ask from './components/Ask.jsx';
import AuthDialog from './components/AuthDialog.jsx';
import Chat from './components/Chat.jsx';
import Feed from './components/Feed.jsx';
import Leaderboard from './components/Leaderboard.jsx';
import Predict from './components/Predict.jsx';
import Scoreboard from './components/Scoreboard.jsx';
import Scorecard from './components/Scorecard.jsx';
import { Empty, ErrorNote, Loading } from './components/States.jsx';
import WicketAlerts, { notifyWicket } from './components/WicketAlerts.jsx';
import { useLiveMatch } from './useLiveMatch.js';

const TABS = [['live', 'Live'], ['card', 'Scorecard'], ['predict', 'Predict'], ['chat', 'Chat'], ['ask', 'Ask']];

export default function App() {
  const [session, setSession] = useState(() => storage.get('session'));
  const [authOpen, setAuthOpen] = useState(false);
  const [tab, setTab] = useState('live');
  const [announcement, setAnnouncement] = useState('');
  const [adminError, setAdminError] = useState('');

  const signIn = useCallback((next) => {
    storage.set('session', next);
    setSession(next);
    setAuthOpen(false);
  }, []);
  const signOut = useCallback(() => signIn(null), [signIn]);

  // Screen readers hear the moments that matter, not every single ball.
  const onBall = useCallback((ball) => {
    const { runs, wickets, overs } = ball.score;
    if (ball.wicket) {
      setAnnouncement(`Wicket. ${ball.wicket.playerOut}, ${ball.wicket.type}. ${runs} for ${wickets}.`);
      notifyWicket(ball);
    } else if (ball.runsOffBat >= 4) {
      setAnnouncement(`${ball.runsOffBat === 6 ? 'Six' : 'Four'} by ${ball.batter}. ${runs} for ${wickets}.`);
    } else if (ball.overEnd) {
      setAnnouncement(`End of over ${ball.over}. ${runs} for ${wickets} after ${overs} overs.`);
    }
  }, []);

  const live = useLiveMatch('demo', onBall);
  const signedIn = { token: session?.token, onSignIn: () => setAuthOpen(true), onExpired: signOut };

  async function bowlOver() {
    setAdminError('');
    try {
      await api('/matches/demo/simulate', { token: session.token, body: { balls: 6 } });
    } catch (err) {
      setAdminError(err.message);
    }
  }

  return (
    <>
      <a className="skip" href="#main">Skip to match</a>
      <header className="topbar">
        <p className="brand">Krikbuzz Live</p>
        <div className="topbar-actions">
          <WicketAlerts />
          {session ? (
            <>
              <span className="who">{session.user.name}</span>
              <button type="button" className="ghost" onClick={signOut}>Log out</button>
            </>
          ) : (
            <button type="button" className="ghost" onClick={() => setAuthOpen(true)}>Log in</button>
          )}
        </div>
      </header>

      <main id="main">
        {live.status === 'loading' && <Loading label="Loading the match" />}
        {live.status === 'error' && <ErrorNote message="The match could not be loaded. Trying again shortly." />}
        {live.status === 'ready' && (
          <>
            <Scoreboard match={live.match} balls={live.balls} connection={live.connection} savedAt={live.savedAt} compact={tab !== 'live'} />
            {session?.user.role === 'admin' && (
              <p className="admin">
                <button type="button" onClick={bowlOver}>Bowl 6 balls now</button> {adminError}
              </p>
            )}
            {live.balls.length === 0 ? (
              <Empty title="Waiting for the first ball">The scoreboard fills in as soon as play starts.</Empty>
            ) : null}
            <div className="columns" data-tab={tab}>
              <div className="column">
                <div className="pane" data-pane="live"><Feed balls={live.balls} /></div>
                <div className="pane" data-pane="card"><Scorecard match={live.match} balls={live.balls} summary={live.summary} /></div>
              </div>
              <div className="column">
                <div className="pane" data-pane="predict">
                  <Predict {...signedIn} nextOver={live.nextOver} leaderboard={live.leaderboard} />
                  <Leaderboard rows={live.leaderboard} status={live.leaderboardStatus} onRetry={live.retryLeaderboard} userId={session?.user.id} />
                </div>
              </div>
              <div className="column">
                <div className="pane" data-pane="ask"><Ask {...signedIn} /></div>
                <div className="pane" data-pane="chat"><Chat {...signedIn} messages={live.chat} status={live.chatStatus} onRetry={live.retryChat} userId={session?.user.id} /></div>
              </div>
            </div>
          </>
        )}
      </main>

      <nav className="tabbar" aria-label="Match sections">
        {TABS.map(([id, label]) => (
          <button key={id} type="button" aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </nav>

      <p className="sr-only" role="status">{announcement}</p>
      {authOpen && <AuthDialog onDone={signIn} onClose={() => setAuthOpen(false)} />}
    </>
  );
}
