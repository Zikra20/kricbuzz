import { Empty, Loading, Retry } from './States.jsx';

export default function Leaderboard({ rows, userId, status, onRetry }) {
  return (
    <section className="panel" aria-labelledby="board-title">
      <h2 id="board-title">Leaderboard</h2>
      {rows.length > 0 ? (
        <table>
          <thead><tr><th scope="col">Fan</th><th scope="col">Correct</th><th scope="col">Points</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.userId} className={r.userId === userId ? 'me' : undefined}>
                <th scope="row">{r.rank}. {r.name}</th>
                <td>{r.correct}/{r.played}</td>
                <td>{r.points}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : status === 'loading' ? (
        <Loading label="Loading leaderboard" />
      ) : status === 'error' ? (
        <Retry message="Leaderboard could not be loaded." onRetry={onRetry} />
      ) : (
        <Empty title="No points yet">Call an over to get your name on the table.</Empty>
      )}
    </section>
  );
}
