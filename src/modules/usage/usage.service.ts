import { prisma } from '../../db/prisma.js';
import { env } from '../../config/env.js';

/**
 * How much of the Supabase plan the system uses, so Normis sees it coming before a limit does.
 * Supabase does not expose the plan to the database, so its limits are written here and the plan
 * is chosen with SUPABASE_PLAN. Figures from supabase.com/pricing.
 */

const MB = 1024 * 1024;
const GB = 1024 * MB;

export const PLAN_LIMITS = {
  free: { databaseBytes: 500 * MB, storageBytes: 1 * GB },
  pro: { databaseBytes: 8 * GB, storageBytes: 100 * GB },
} as const;

export type Plan = keyof typeof PLAN_LIMITS;

export interface UsageMeter {
  usedBytes: number;
  limitBytes: number;
}

export interface UsageView {
  plan: Plan;
  /// Everything in Postgres: payroll, attendance, history.
  database: UsageMeter;
  /// Files in Supabase Storage, the signatures above all.
  storage: UsageMeter & { files: number };
  measuredAt: string;
}

export async function getUsage(): Promise<UsageView> {
  const plan = env.SUPABASE_PLAN;
  const limits = PLAN_LIMITS[plan];
  const [database, storage] = await Promise.all([
    prisma.$queryRaw<Array<{ bytes: bigint }>>`
      SELECT pg_database_size(current_database()) AS bytes`,
    // Every bucket counts towards the plan, not only the signatures'.
    prisma.$queryRaw<Array<{ files: bigint; bytes: bigint | null }>>`
      SELECT count(*) AS files, sum((metadata->>'size')::bigint) AS bytes FROM storage.objects`,
  ]);
  return {
    plan,
    database: { usedBytes: Number(database[0]?.bytes ?? 0n), limitBytes: limits.databaseBytes },
    storage: {
      usedBytes: Number(storage[0]?.bytes ?? 0n),
      limitBytes: limits.storageBytes,
      files: Number(storage[0]?.files ?? 0n),
    },
    measuredAt: new Date().toISOString(),
  };
}
