import { PrismaClient } from '@prisma/client';
import { env, isProduction } from '../config/env.js';

declare global {
   
  var __rayaPrisma: PrismaClient | undefined;
}

/// Reused across warm serverless invocations so the Supabase pooler is not flooded.
export const prisma: PrismaClient =
  globalThis.__rayaPrisma ??
  new PrismaClient({
    // Explicit, so the URL is the validated one and never one Prisma finds in .env by itself.
    datasourceUrl: env.DATABASE_URL,
    log: env.LOG_LEVEL === 'debug' ? ['query', 'warn', 'error'] : ['warn', 'error'],
  });

if (!isProduction) {
  globalThis.__rayaPrisma = prisma;
}

export type PrismaTransaction = Parameters<Parameters<PrismaClient['$transaction']>[0]>[0];
