import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import SignInPrompt from './SignInPrompt.jsx';
import { Empty, ErrorNote, Loading, Retry } from './States.jsx';

export default function Chat({ token, onSignIn, onExpired, messages, userId, status, onRetry }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const listRef = useRef(null);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages]);

  async function send(event) {
    event.preventDefault();
    if (!text.trim() || sending) return;
    setSending(true);
    setError('');
    try {
      await api('/matches/demo/chat', { token, body: { text } });
      setText('');
    } catch (err) {
      if (err.status === 401) onExpired();
      setError(err.message);
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="panel" aria-labelledby="chat-title">
      <h2 id="chat-title">Fan chat</h2>
      {messages.length > 0 ? (
        <ul className="chat" ref={listRef} role="log" aria-label="Chat messages" tabIndex={0}>
          {messages.map((m) => (
            <li key={m.id} className={m.userId === userId ? 'me' : undefined}>
              <b>{m.name}</b> {m.text}
            </li>
          ))}
        </ul>
      ) : status === 'loading' ? (
        <Loading label="Loading chat" />
      ) : status === 'error' ? (
        <Retry message="Chat could not be loaded." onRetry={onRetry} />
      ) : (
        <Empty title="Quiet in the stands">Start the conversation.</Empty>
      )}
      {token ? (
        <form className="row" onSubmit={send}>
          <label className="sr-only" htmlFor="chat-input">Your message</label>
          <input id="chat-input" value={text} maxLength={280} placeholder="Say something"
            onChange={(e) => setText(e.target.value)} />
          <button type="submit" className="primary" disabled={sending || !text.trim()}>Send</button>
        </form>
      ) : (
        <SignInPrompt onSignIn={onSignIn} action="chat" />
      )}
      <ErrorNote message={error} />
    </section>
  );
}
