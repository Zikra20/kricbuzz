import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { loadConfig } from './config.js';

const envFile = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const config = loadConfig();
const app = await createApp(config);

app.server.listen(config.port, () => {
  console.log(`Krikbuzz Live on http://localhost:${config.port}`);
  console.log(app.llm.enabled
    ? `AI: ${config.llm.model}`
    : 'AI: no LLM_API_KEY set. Using template commentary, word-list moderation and data-only answers.');
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    await app.close();
    process.exit(0);
  });
}
