import { useEffect, useReducer, useRef } from 'react';
import { api, storage } from './api.js';

const SILENCE_LIMIT_MS = 12_000; // balls arrive every few seconds, so this means the socket is dead

const initial = {
  status: 'loading', connection: 'connecting',
  match: null, balls: [], nextOver: null, summary: null, chat: [], leaderboard: [], savedAt: null,
};

const addChat = (chat, message) =>
  chat.some((m) => m.id === message.id) ? chat : [...chat, message].slice(-50);

function reducer(state, action) {
  switch (action.type) {
    case 'loaded':
      return { ...state, ...action.data, status: 'ready', savedAt: null };
    case 'saved':
      return { ...state, ...action.data, status: 'ready', connection: 'offline' };
    case 'failed':
      return state.status === 'ready' ? state : { ...state, status: 'error' };
    case 'connection':
      return { ...state, connection: action.value };
    case 'ball': {
      const { ball } = action;
      const sameGame = state.balls.at(-1)?.game === ball.game;
      return { ...state, balls: sameGame ? [...state.balls, ball] : [ball], nextOver: ball.nextOver };
    }
    case 'commentary':
      return {
        ...state,
        balls: state.balls.map((b) => (b.seq === action.seq ? { ...b, commentary: action.commentary, commentarySource: action.source } : b)),
      };
    case 'chat':
      return { ...state, chat: addChat(state.chat, action.message) };
    case 'leaderboard':
      return { ...state, leaderboard: action.leaderboard };
    case 'summary':
      return { ...state, summary: action.summary };
    default:
      return state;
  }
}

/**
 * Loads a snapshot, then follows the match over one WebSocket.
 * lastSeq is the replay cursor: every reconnect asks for everything after it.
 */
export function useLiveMatch(matchId, onBall) {
  const [state, dispatch] = useReducer(reducer, initial);
  const onBallRef = useRef(onBall);
  onBallRef.current = onBall;

  useEffect(() => {
    let socket;
    let retryTimer;
    let silenceTimer;
    let attempts = 0;
    let silences = 0;
    let lastSeq = null; // null until the first snapshot arrives
    let stopped = false;

    const refreshSideData = async () => {
      // Chat and leaderboard aren't replayed by sequence number, so re-read them after a gap.
      const [{ messages }, { leaderboard }] = await Promise.all([
        api(`/matches/${matchId}/chat`), api(`/matches/${matchId}/leaderboard`),
      ]);
      messages.forEach((message) => dispatch({ type: 'chat', message }));
      dispatch({ type: 'leaderboard', leaderboard });
    };

    const retry = () => {
      if (stopped) return;
      const delay = Math.min(8000, 500 * 2 ** attempts) * (0.5 + Math.random() / 2); // jitter spreads reconnects
      attempts += 1;
      retryTimer = setTimeout(lastSeq === null ? load : connect, delay);
    };

    const watchSilence = () => {
      clearTimeout(silenceTimer);
      silenceTimer = setTimeout(() => {
        silences += 1;
        // Silent even after reconnecting: the server's history was probably reset, so start over.
        if (silences > 1) lastSeq = null;
        socket.close();
      }, SILENCE_LIMIT_MS);
    };

    function connect() {
      clearTimeout(retryTimer);
      const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
      socket = new WebSocket(`${protocol}://${location.host}/ws?matchId=${matchId}&since=${lastSeq}&channels=all`);
      socket.onopen = () => {
        attempts = 0;
        dispatch({ type: 'connection', value: 'live' });
        watchSilence();
        refreshSideData().catch(() => {});
      };
      socket.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        if (message.type === 'ball') {
          silences = 0;
          watchSilence();
          if (message.seq <= lastSeq) return;
          lastSeq = message.seq;
          dispatch({ type: 'ball', ball: message });
          onBallRef.current?.(message);
        } else {
          dispatch(message);
        }
      };
      socket.onclose = () => {
        clearTimeout(silenceTimer);
        if (stopped) return;
        dispatch({ type: 'connection', value: navigator.onLine ? 'reconnecting' : 'offline' });
        retry();
      };
    }

    async function load() {
      try {
        const data = await api(`/matches/${matchId}/state`);
        if (stopped) return;
        lastSeq = data.lastSeq;
        dispatch({ type: 'loaded', data });
        connect();
      } catch {
        if (stopped) return;
        const saved = storage.get(`match:${matchId}`);
        dispatch(saved ? { type: 'saved', data: saved } : { type: 'failed' });
        retry();
      }
    }

    // Come back immediately when the phone regains network, rather than waiting out the backoff.
    const wake = () => {
      attempts = 0;
      if (lastSeq !== null && socket?.readyState === WebSocket.CLOSED) connect();
    };
    window.addEventListener('online', wake);
    load();

    return () => {
      stopped = true;
      clearTimeout(retryTimer);
      clearTimeout(silenceTimer);
      window.removeEventListener('online', wake);
      socket?.close();
    };
  }, [matchId]);

  // Keep a copy for offline viewing, refreshed once an over.
  const last = state.balls.at(-1);
  const saveKey = state.connection === 'live' && last ? `${last.game}-${last.innings}-${last.over}` : null;
  useEffect(() => {
    if (!saveKey) return;
    const { match, balls, nextOver, summary } = state;
    storage.set(`match:${matchId}`, { match, balls, nextOver, summary, savedAt: Date.now() });
  }, [saveKey]);

  return state;
}
