import { buildServer } from './api/server.js';
import { createBot } from './bot/bot.js';
import { config } from './core/config.js';
import { closePool } from './core/db.js';

async function main() {
  const stops: (() => Promise<unknown>)[] = [];

  if (config.mode === 'api' || config.mode === 'all') {
    const app = await buildServer();
    await app.listen({ port: config.port, host: '0.0.0.0' });
    stops.push(() => app.close());
  }

  if (config.mode === 'bot' || config.mode === 'all') {
    if (!config.telegramToken) {
      console.warn('[bot] TELEGRAM_BOT_TOKEN berilmagan — bot ishga tushmadi');
    } else {
      const bot = createBot();
      await bot.api.setMyCommands([
        { command: 'start', description: 'Boshlash' },
        { command: 'help', description: 'Yordam' },
      ]);
      bot.start({ onStart: (me) => console.log(`[bot] @${me.username} ishga tushdi`) });
      stops.push(() => bot.stop());
    }
  }

  const shutdown = async () => {
    for (const s of stops) await s().catch(() => {});
    await closePool();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
