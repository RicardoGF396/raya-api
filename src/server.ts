import { app } from './app.js';
import { env } from './config/env.js';
import { logger } from './core/logger.js';
import { prisma } from './db/prisma.js';

const server = app.listen(env.PORT, () => {
  logger.info(`raya-api listening on http://localhost:${env.PORT} (${env.NODE_ENV})`);
  logger.info(`docs at http://localhost:${env.PORT}/api/docs`);
});

async function shutdown(signal: string) {
  logger.info({ signal }, 'shutting down');
  server.close();
  await prisma.$disconnect();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
