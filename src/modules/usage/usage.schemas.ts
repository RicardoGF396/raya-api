import { z } from 'zod';

const meter = z.object({
  usedBytes: z.number().int().nonnegative(),
  limitBytes: z.number().int().positive(),
});

export const usageSchema = z.object({
  plan: z.enum(['free', 'pro']).describe('El plan de Supabase, según SUPABASE_PLAN'),
  database: meter.describe('Lo que ocupa la base de datos'),
  storage: meter
    .extend({ files: z.number().int().nonnegative() })
    .describe('Archivos guardados, sobre todo firmas'),
  measuredAt: z.string(),
});
