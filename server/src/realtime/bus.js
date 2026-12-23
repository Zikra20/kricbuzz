import Redis from 'ioredis';

/**
 * Carries messages from whoever produced them to every server instance.
 * Without REDIS_URL it is a direct function call; with it, Redis pub/sub.
 */
export function createBus(redisUrl) {
  let handler = () => {};
  if (!redisUrl) {
    return {
      subscribe: (fn) => { handler = fn; },
      publish: (matchId, message) => handler(matchId, message),
      close: async () => {},
    };
  }

  const pub = new Redis(redisUrl);
  const sub = new Redis(redisUrl);
  for (const client of [pub, sub]) client.on('error', (err) => console.error('Redis:', err.message));
  sub.subscribe('krikbuzz');
  sub.on('message', (_channel, raw) => {
    const { matchId, message } = JSON.parse(raw);
    handler(matchId, message);
  });

  return {
    subscribe: (fn) => { handler = fn; },
    publish: (matchId, message) => {
      pub.publish('krikbuzz', JSON.stringify({ matchId, message }))
        .catch((err) => console.error('Redis publish failed:', err.message));
    },
    close: async () => { pub.disconnect(); sub.disconnect(); },
  };
}
