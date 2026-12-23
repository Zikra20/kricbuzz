import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import WebSocket from 'ws';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

let app;
let base;
let fan;
let admin;

before(async () => {
  app = await createApp(loadConfig({
    dbPath: ':memory:',
    simulate: false,
    redisUrl: undefined,
    adminEmail: 'admin@test.dev',
    adminPassword: 'admin-pass',
    llm: { apiKey: '', commentaryPerMinute: 0 },
  }));
  await new Promise((resolve) => app.server.listen(0, resolve));
  base = `http://localhost:${app.server.address().port}`;
});
after(() => app.close());

async function call(path, { token, body, method = body ? 'POST' : 'GET' } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

const bowl = (n) => call('/api/matches/demo/simulate', { token: admin, body: { balls: n } });

/** A throwaway app that uses a supplied fake model instead of the real HTTP client. */
async function standaloneApp(llmClient) {
  const instance = await createApp(loadConfig({
    dbPath: ':memory:', simulate: false, redisUrl: undefined,
    adminEmail: 'admin@test.dev', adminPassword: 'admin-pass',
    llm: { apiKey: '', commentaryPerMinute: 0 }, llmClient,
  }));
  await new Promise((resolve) => instance.server.listen(0, resolve));
  return { instance, url: `http://localhost:${instance.server.address().port}` };
}

async function callOn(url, path, { token, body, method = body ? 'POST' : 'GET' } = {}) {
  const res = await fetch(url + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

/** Opens a socket and collects messages until `count` have arrived. */
function listen(query, count) {
  const ws = new WebSocket(`${base.replace('http', 'ws')}/ws?${query}`);
  const messages = [];
  const done = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`got ${messages.length} of ${count}`)), 2000);
    ws.on('message', (data) => {
      messages.push(JSON.parse(data));
      if (messages.length === count) { clearTimeout(timer); resolve(messages); }
    });
  });
  const open = new Promise((resolve) => ws.on('open', resolve));
  return { ws, open, done };
}

test('health', async () => {
  assert.deepEqual((await call('/api/health')).body, { status: 'ok' });
});

test('signup and login return a token; role cannot be self-assigned', async () => {
  const signup = await call('/api/auth/signup', { body: { email: 'fan@test.dev', password: 'secret1', name: 'Fan', role: 'admin' } });
  assert.equal(signup.status, 201);
  assert.equal(signup.body.user.role, 'fan');
  assert.ok(!('password_hash' in signup.body.user));

  const login = await call('/api/auth/login', { body: { email: 'fan@test.dev', password: 'secret1' } });
  assert.equal(login.status, 200);
  fan = login.body.token;
  admin = (await call('/api/auth/login', { body: { email: 'admin@test.dev', password: 'admin-pass' } })).body.token;
  assert.equal((await call('/api/auth/login', { body: { email: 'fan@test.dev', password: 'nope' } })).status, 401);
});

test('simulate is admin only', async () => {
  const path = '/api/matches/demo/simulate';
  assert.equal((await call(path, { body: {} })).status, 401);
  assert.equal((await call(path, { token: fan, body: {} })).status, 403);
  assert.equal((await bowl(1)).status, 200);
});

test('matches and balls since a sequence number', async () => {
  assert.equal((await call('/api/matches')).body.matches[0].id, 'demo');
  await bowl(9);
  const { balls } = (await call('/api/matches/demo/balls?since=4')).body;
  assert.deepEqual(balls.map((b) => b.seq), [5, 6, 7, 8, 9, 10]);
  assert.ok(balls.every((b) => b.type === 'ball' && b.commentary));
});

test('websocket replays missed balls in order, then streams live ones', async () => {
  const client = listen('matchId=demo&since=6', 7);
  await client.open;
  await bowl(3);
  const messages = await client.done;
  assert.deepEqual(messages.map((m) => m.seq), [7, 8, 9, 10, 11, 12, 13]);
  assert.ok(messages.every((m) => m.type === 'ball'));
  client.ws.close();
});

test('50 clients all receive a ball within one second', async () => {
  const clients = Array.from({ length: 50 }, () => listen('matchId=demo', 1));
  await Promise.all(clients.map((c) => c.open));
  const start = performance.now();
  await bowl(1);
  await Promise.all(clients.map((c) => c.done));
  assert.ok(performance.now() - start < 1000);
  clients.forEach((c) => c.ws.close());
});

test('predictions: open over accepted once, locked overs rejected', async () => {
  const { nextOver } = (await call('/api/matches/demo/state')).body;
  const body = { innings: nextOver.innings, over: nextOver.over, bucket: '6-10' };
  const path = '/api/matches/demo/predictions';
  assert.equal((await call(path, { body })).status, 401);
  assert.equal((await call(path, { token: fan, body })).status, 201);
  assert.equal((await call(path, { token: fan, body })).status, 409);
  assert.equal((await call(path, { token: fan, body: { ...body, over: body.over - 1 } })).status, 409);
  assert.equal((await call(path, { token: fan, body: { ...body, bucket: '12' } })).status, 400);

  await bowl(18); // finishes the predicted over
  const { leaderboard } = (await call('/api/matches/demo/leaderboard')).body;
  assert.equal(leaderboard[0].name, 'Fan');
  assert.equal(leaderboard[0].played, 1);
});

test('chat: abuse is 422, sixth message in ten seconds is 429', async () => {
  const say = (text) => call('/api/matches/demo/chat', { token: fan, body: { text } });
  assert.equal((await say('What a shot!')).status, 201);
  assert.equal((await say('you are an idiot')).status, 422);
  for (let i = 0; i < 3; i++) assert.equal((await say(`come on ${i}`)).status, 201);
  assert.equal((await say('one too many')).status, 429);
});

test('ask returns grounded answers and refuses the unanswerable', async () => {
  const askIt = (question) => call('/api/matches/demo/ask', { token: fan, body: { question } });
  const { balls } = (await call('/api/matches/demo/balls?since=0')).body;
  const score = balls.at(-1).score;
  assert.ok((await askIt('What is the score?')).body.answer.includes(`${score.runs}/${score.wickets}`));
  assert.match((await askIt('Who will win?')).body.answer, /can only answer/);
});

test('chat: an LLM BLOCK verdict is answered with 422', async () => {
  const { instance, url } = await standaloneApp({ enabled: true, complete: async () => 'BLOCK' });
  try {
    const { body } = await callOn(url, '/api/auth/login', { body: { email: 'admin@test.dev', password: 'admin-pass' } });
    // "fool" is not in the word list, so only the model can block it.
    const res = await callOn(url, '/api/matches/demo/chat', { token: body.token, body: { text: 'you are a fool' } });
    assert.equal(res.status, 422);
  } finally {
    await instance.close();
  }
});

test('a slow LLM does not delay the ball broadcast', async () => {
  const slow = { enabled: true, complete: () => new Promise(() => {}) }; // never resolves
  const { instance, url } = await standaloneApp(slow);
  try {
    const { body } = await callOn(url, '/api/auth/login', { body: { email: 'admin@test.dev', password: 'admin-pass' } });
    const ws = new WebSocket(`${url.replace('http', 'ws')}/ws?matchId=demo`);
    await new Promise((resolve) => ws.on('open', resolve));
    const ball = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('no ball broadcast within one second')), 1000);
      ws.on('message', (data) => {
        const message = JSON.parse(data);
        if (message.type === 'ball') { clearTimeout(timer); resolve(message); }
      });
    });
    const start = performance.now();
    assert.equal((await callOn(url, '/api/matches/demo/simulate', { token: body.token, body: { balls: 1 } })).status, 200);
    await ball;
    assert.ok(performance.now() - start < 1000, 'the ball arrived without waiting for the model');
    ws.close();
  } finally {
    await instance.close();
  }
});
