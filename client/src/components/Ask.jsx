import { useState } from 'react';
import { api } from '../api.js';
import SignInPrompt from './SignInPrompt.jsx';
import { Empty, ErrorNote, Loading } from './States.jsx';

const SUGGESTIONS = ['Who is the top scorer?', 'What is the run rate?', 'How is this over going?'];
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

export default function Ask({ token, onSignIn, onExpired }) {
  const [question, setQuestion] = useState('');
  const [answers, setAnswers] = useState([]);
  const [pending, setPending] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState('');

  async function ask(value) {
    const q = value.trim();
    if (!q || pending) return;
    setPending(true);
    setError('');
    try {
      const { answer } = await api('/matches/demo/ask', { token, body: { question: q } });
      setAnswers((list) => [{ q, answer, id: Date.now() }, ...list].slice(0, 5));
      setQuestion('');
    } catch (err) {
      if (err.status === 401) onExpired();
      setError(err.message);
    } finally {
      setPending(false);
    }
  }

  function speak() {
    const recognition = new SpeechRecognition();
    recognition.lang = 'en-IN';
    recognition.onresult = (e) => ask(e.results[0][0].transcript);
    recognition.onerror = () => setError('Voice input did not work. Type your question instead.');
    recognition.onend = () => setListening(false);
    setListening(true);
    recognition.start();
  }

  return (
    <section className="panel" aria-labelledby="ask-title">
      <h2 id="ask-title">Ask the match</h2>
      {!token ? (
        <SignInPrompt onSignIn={onSignIn} action="ask questions" />
      ) : (
        <>
          <div className="suggestions">
            {SUGGESTIONS.map((s) => <button key={s} type="button" onClick={() => ask(s)}>{s}</button>)}
          </div>
          <form className="row" onSubmit={(e) => { e.preventDefault(); ask(question); }}>
            <label className="sr-only" htmlFor="ask-input">Your question about the match</label>
            <input id="ask-input" value={question} maxLength={200} placeholder="How many sixes so far?"
              onChange={(e) => setQuestion(e.target.value)} />
            {SpeechRecognition && (
              <button type="button" onClick={speak} disabled={listening} aria-label="Ask by voice">
                {listening ? 'Listening' : 'Speak'}
              </button>
            )}
            <button type="submit" className="primary" disabled={pending || !question.trim()}>Ask</button>
          </form>
          <div aria-live="polite">
            {pending && <Loading label="Checking the scorebook" />}
            {answers.length === 0 && !pending && (
              <Empty title="Answers come from this match only">Scores, players, overs and rates.</Empty>
            )}
            {answers.map((a) => (
              <div className="answer" key={a.id}><p className="muted">{a.q}</p><p>{a.answer}</p></div>
            ))}
          </div>
        </>
      )}
      <ErrorNote message={error} />
    </section>
  );
}
