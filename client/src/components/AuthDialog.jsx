import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { ErrorNote } from './States.jsx';

/** Uses the native <dialog>, which traps focus and closes on Escape for free. */
export default function AuthDialog({ onDone, onClose }) {
  const ref = useRef(null);
  const [mode, setMode] = useState('login');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const signup = mode === 'signup';

  useEffect(() => { ref.current.showModal(); }, []);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      onDone(await api(`/auth/${mode}`, { body: Object.fromEntries(new FormData(event.target)) }));
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="auth-title">
      <form onSubmit={submit}>
        <h2 id="auth-title">{signup ? 'Create your account' : 'Log in'}</h2>
        {signup && (
          <label>Name<input name="name" required maxLength={40} autoComplete="nickname" /></label>
        )}
        <label>Email<input name="email" type="email" required autoComplete="email" /></label>
        <label>Password
          <input name="password" type="password" required minLength={6} autoComplete={signup ? 'new-password' : 'current-password'} />
        </label>
        <ErrorNote message={error} />
        <button type="submit" className="primary" disabled={busy}>{signup ? 'Create account' : 'Log in'}</button>
        <button type="button" onClick={() => { setMode(signup ? 'login' : 'signup'); setError(''); }}>
          {signup ? 'I already have an account' : 'I need an account'}
        </button>
        <button type="button" onClick={() => ref.current.close()}>Cancel</button>
      </form>
    </dialog>
  );
}
