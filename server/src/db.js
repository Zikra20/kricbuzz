import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('fan', 'admin'))
);
CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  team_a TEXT NOT NULL,
  team_b TEXT NOT NULL,
  overs INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS balls (
  match_id TEXT NOT NULL REFERENCES matches(id),
  seq INTEGER NOT NULL,
  game INTEGER NOT NULL,
  innings INTEGER NOT NULL,
  data TEXT NOT NULL,
  commentary TEXT,
  commentary_source TEXT,
  PRIMARY KEY (match_id, seq)
);
CREATE INDEX IF NOT EXISTS balls_by_innings ON balls (match_id, game, innings, seq);
CREATE TABLE IF NOT EXISTS predictions (
  match_id TEXT NOT NULL REFERENCES matches(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  game INTEGER NOT NULL,
  innings INTEGER NOT NULL,
  over INTEGER NOT NULL,
  bucket TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  points INTEGER NOT NULL DEFAULT 0,
  actual_runs INTEGER,
  PRIMARY KEY (match_id, user_id, game, innings, over)  -- one prediction per fan per over
);
CREATE TABLE IF NOT EXISTS chat (
  id INTEGER PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS summaries (
  match_id TEXT NOT NULL,
  game INTEGER NOT NULL,
  innings INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (match_id, game, innings)
);
`;

/** All SQL lives here, so swapping SQLite for Postgres touches only this file (and its callers' sync calls). */
export function createStore(path, oversPerInnings) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 3000');
  db.exec(SCHEMA);
  db.prepare('INSERT OR IGNORE INTO matches VALUES (?, ?, ?, ?, ?)')
    .run('demo', 'Monsoon League, live demo', 'Mumbai Monsoon', 'Chennai Tides', oversPerInnings);

  const toBall = (row) => ({
    ...JSON.parse(row.data),
    commentary: row.commentary,
    commentarySource: row.commentary_source,
  });
  const toMatch = (m) => m && ({ id: m.id, title: m.title, teams: [m.team_a, m.team_b], overs: m.overs, status: 'live' });

  return {
    close: () => db.close(),
    transaction: (fn) => db.transaction(fn).immediate(),

    matches: () => db.prepare('SELECT * FROM matches').all().map(toMatch),
    match: (id) => toMatch(db.prepare('SELECT * FROM matches WHERE id = ?').get(id)),

    createUser: ({ email, passwordHash, name, role }) =>
      db.prepare('INSERT INTO users (email, password_hash, name, role) VALUES (?, ?, ?, ?)')
        .run(email, passwordHash, name, role).lastInsertRowid,
    userByEmail: (email) => db.prepare('SELECT * FROM users WHERE email = ?').get(email),
    userById: (id) => db.prepare('SELECT id, email, name, role FROM users WHERE id = ?').get(id),
    makeAdmin: (id, passwordHash) =>
      db.prepare("UPDATE users SET role = 'admin', password_hash = ? WHERE id = ?").run(passwordHash, id),

    insertBall: (ball) =>
      db.prepare('INSERT INTO balls (match_id, seq, game, innings, data) VALUES (?, ?, ?, ?, ?)')
        .run(ball.matchId, ball.seq, ball.game, ball.innings, JSON.stringify(ball)),
    lastBall: (matchId) => {
      const row = db.prepare('SELECT * FROM balls WHERE match_id = ? ORDER BY seq DESC LIMIT 1').get(matchId);
      return row ? toBall(row) : null;
    },
    ballsAfter: (matchId, since, limit = -1) =>
      db.prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq LIMIT ?')
        .all(matchId, since, limit).map(toBall),
    inningsBalls: (matchId, game, innings) =>
      db.prepare('SELECT * FROM balls WHERE match_id = ? AND game = ? AND innings = ? ORDER BY seq')
        .all(matchId, game, innings).map(toBall),
    setCommentary: (matchId, seq, text, source) =>
      db.prepare('UPDATE balls SET commentary = ?, commentary_source = ? WHERE match_id = ? AND seq = ?')
        .run(text, source, matchId, seq),

    addPrediction: (p) =>
      db.prepare(`INSERT INTO predictions (match_id, user_id, game, innings, over, bucket)
                  VALUES (@matchId, @userId, @game, @innings, @over, @bucket)`).run(p),
    openPredictions: (matchId, game, innings, over) =>
      db.prepare(`SELECT user_id AS userId, bucket FROM predictions
                  WHERE match_id = ? AND game = ? AND innings = ? AND over = ? AND status = 'open'`)
        .all(matchId, game, innings, over),
    scorePrediction: (matchId, userId, game, innings, over, points, actualRuns) =>
      db.prepare(`UPDATE predictions SET status = 'scored', points = ?, actual_runs = ?
                  WHERE match_id = ? AND user_id = ? AND game = ? AND innings = ? AND over = ?`)
        .run(points, actualRuns, matchId, userId, game, innings, over),
    voidPredictions: (matchId, game, innings) =>
      db.prepare(`UPDATE predictions SET status = 'void'
                  WHERE match_id = ? AND game = ? AND innings = ? AND status = 'open'`)
        .run(matchId, game, innings),
    userPredictions: (matchId, userId) =>
      db.prepare(`SELECT game, innings, over, bucket, status, points, actual_runs AS actualRuns
                  FROM predictions WHERE match_id = ? AND user_id = ?
                  ORDER BY game DESC, innings DESC, over DESC LIMIT 8`).all(matchId, userId),
    leaderboard: (matchId) =>
      db.prepare(`SELECT u.id AS userId, u.name, SUM(p.points) AS points,
                         SUM(p.points = 10) AS correct, COUNT(*) AS played
                  FROM predictions p JOIN users u ON u.id = p.user_id
                  WHERE p.match_id = ? AND p.status = 'scored'
                  GROUP BY u.id ORDER BY points DESC, correct DESC, u.id LIMIT 50`)
        .all(matchId).map((row, i) => ({ rank: i + 1, ...row })),

    addChat: (matchId, userId, text) =>
      db.prepare('INSERT INTO chat (match_id, user_id, text, created_at) VALUES (?, ?, ?, ?)')
        .run(matchId, userId, text, Date.now()).lastInsertRowid,
    chatMessage: (id) =>
      db.prepare(`SELECT c.id, c.text, c.created_at AS createdAt, u.id AS userId, u.name
                  FROM chat c JOIN users u ON u.id = c.user_id WHERE c.id = ?`).get(id),
    recentChat: (matchId) =>
      db.prepare(`SELECT c.id, c.text, c.created_at AS createdAt, u.id AS userId, u.name
                  FROM chat c JOIN users u ON u.id = c.user_id
                  WHERE c.match_id = ? ORDER BY c.id DESC LIMIT 50`).all(matchId).reverse(),

    saveSummary: (matchId, game, innings, summary) =>
      db.prepare('INSERT OR REPLACE INTO summaries VALUES (?, ?, ?, ?)')
        .run(matchId, game, innings, JSON.stringify(summary)),
    latestSummary: (matchId) => {
      const row = db.prepare('SELECT data FROM summaries WHERE match_id = ? ORDER BY game DESC, innings DESC LIMIT 1')
        .get(matchId);
      return row ? JSON.parse(row.data) : null;
    },
  };
}
