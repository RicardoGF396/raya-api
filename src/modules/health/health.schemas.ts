import { z } from 'zod';

export const healthResponseSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  version: z.string(),
  environment: z.string(),
  /// Which data this API serves: the web shows a banner unless it is production.
  stage: z.enum(['production', 'staging', 'development']),
  database: z.enum(['up', 'down']),
  /// Present only when the request carries a valid Supabase session.
  user: z
    .object({ id: z.string(), email: z.string().optional() })
    .nullable(),
  timestamp: z.string(),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;
