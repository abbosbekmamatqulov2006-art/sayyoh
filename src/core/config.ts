import 'dotenv/config';

export const config = {
  mode: (process.env.MODE ?? 'all') as 'api' | 'bot' | 'all',
  port: Number(process.env.PORT ?? 3000),
  publicBaseUrl: process.env.PUBLIC_BASE_URL ?? 'http://localhost:3000',
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://sayyoh:sayyoh@localhost:5432/sayyoh',
  adminToken: process.env.ADMIN_TOKEN ?? '',
  telegramToken: process.env.TELEGRAM_BOT_TOKEN ?? '',
  anthropicKey: process.env.ANTHROPIC_API_KEY ?? '',
  anthropicModel: process.env.ANTHROPIC_MODEL ?? 'claude-sonnet-5-5',
};
