import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCardiumServer } from './app.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const port = Number(process.env.PORT ?? 4180);
const host = process.env.HOST ?? '0.0.0.0';
const dbPath = process.env.DB_PATH ?? resolve(process.cwd(), 'data', 'cardium.db');

const candidateStaticDirs = [
  process.env.STATIC_DIR ? resolve(process.env.STATIC_DIR) : '',
  resolve(__dirname, '../../frontend/dist'),
  resolve(process.cwd(), 'packages/frontend/dist'),
].filter(Boolean);

const staticDir = candidateStaticDirs.find((dir) => existsSync(dir));

async function main() {
  const server = await buildCardiumServer({
    dbPath,
    staticDir,
    enableBackgroundSync: true,
    logger: true,
  });

  const shutdown = async (signal: string) => {
    server.app.log.info(`Received ${signal}, shutting down Cardium server...`);
    await server.syncService.flush(3_000).catch(() => undefined);
    await server.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await server.app.listen({ port, host });
  console.log(`Cardium Address Book server listening on http://${host}:${port}`);
  console.log(`SQLite database: ${dbPath}`);
  if (staticDir) {
    console.log(`Serving static frontend from: ${staticDir}`);
  }
}

main().catch((err) => {
  console.error('Failed to start Cardium server:', err);
  process.exit(1);
});
