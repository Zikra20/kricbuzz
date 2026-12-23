// Opens many WebSocket clients against a running server and reports delivery delay.
// Usage: node server/scripts/loadtest.js [url] [clients] [seconds]
import WebSocket from 'ws';

const [url = 'http://localhost:4000', count = '50', seconds = '20'] = process.argv.slice(2);
const wsUrl = `${url.replace(/^http/, 'ws')}/ws?matchId=demo`;
const arrivals = new Map(); // seq -> arrival times
const delays = [];

const sockets = Array.from({ length: Number(count) }, () => {
  const ws = new WebSocket(wsUrl);
  ws.on('message', (data) => {
    const message = JSON.parse(data);
    const now = Date.now();
    if (!arrivals.has(message.seq)) arrivals.set(message.seq, []);
    arrivals.get(message.seq).push(now);
    delays.push(now - message.ts); // includes any clock difference between the two machines
  });
  ws.on('error', (err) => console.error(err.message));
  return ws;
});

setTimeout(() => {
  sockets.forEach((ws) => ws.close());
  // Ignore the first and last ball, which some sockets may miss while joining or leaving.
  const complete = [...arrivals.values()].slice(1, -1);
  if (!complete.length) {
    console.error('No balls received. Is the server running with the simulator on?');
    process.exit(1);
  }
  const missed = complete.filter((times) => times.length < Number(count)).length;
  const spread = Math.max(...complete.map((t) => Math.max(...t) - Math.min(...t)));
  delays.sort((a, b) => a - b);
  console.log(`clients: ${count}, balls: ${complete.length}, balls missed by someone: ${missed}`);
  console.log(`p50 delay: ${delays[Math.floor(delays.length / 2)]} ms, max delay: ${delays.at(-1)} ms`);
  console.log(`largest first-to-last client spread: ${spread} ms`);
  process.exit(missed === 0 ? 0 : 1);
}, Number(seconds) * 1000);
