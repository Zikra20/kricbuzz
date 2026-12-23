import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const fromRoot = (path) => fileURLToPath(new URL(`../../${path}`, import.meta.url));

// Free-tier providers that all speak the OpenAI chat-completions format.
const PROVIDERS = {
  gemini: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.5-flash-lite' },
  groq: { baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b' },
  openrouter: { baseUrl: 'https://openrouter.ai/api/v1', model: 'openrouter/free' },
};

export function loadConfig(overrides = {}) {
  const env = process.env;
  const provider = PROVIDERS[env.LLM_PROVIDER] ? env.LLM_PROVIDER : 'gemini';

  if (env.NODE_ENV === 'production' && !env.JWT_SECRET) {
    throw new Error('JWT_SECRET must be set in production');
  }

  return {
    port: Number(env.PORT || 4000),
    dbPath: env.DB_PATH || fromRoot('server/data/krikbuzz.db'),
    clientDir: fromRoot('client/dist'),
    jwtSecret: env.JWT_SECRET || randomBytes(32).toString('hex'),
    adminEmail: env.ADMIN_EMAIL,
    adminPassword: env.ADMIN_PASSWORD,
    redisUrl: env.REDIS_URL,
    simulate: env.SIMULATOR !== 'off',
    ballIntervalMs: Number(env.BALL_INTERVAL_MS || 2400),
    oversPerInnings: Number(env.OVERS_PER_INNINGS || 20),
    llm: {
      apiKey: env.LLM_API_KEY || '',
      baseUrl: env.LLM_BASE_URL || PROVIDERS[provider].baseUrl,
      model: env.LLM_MODEL || PROVIDERS[provider].model,
      commentaryPerMinute: Number(env.LLM_COMMENTARY_RPM || 10),
    },
    ...overrides,
  };
}
