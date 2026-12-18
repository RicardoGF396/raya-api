import { prisma } from '../../db/prisma.js';
import { logger } from '../../core/logger.js';

export async function checkDatabase(): Promise<'up' | 'down'> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return 'up';
  } catch (error) {
    logger.warn({ err: error }, 'database health check failed');
    return 'down';
  }
}
