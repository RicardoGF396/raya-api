import 'dotenv/config';
import { z } from 'zod';
import { CONNECTION_KEYS, STAGES, assertEnvFileHolds, stageFrom } from './stage.js';

assertEnvFileHolds(CONNECTION_KEYS);

const booleanish = z
  .enum(['true', 'false'])
  .transform((value) => value === 'true')
  .optional();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /// Which data this is: production (the default), staging or development. See stage.ts.
  RAYA_ENV: z.enum(STAGES).optional(),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

  DATABASE_URL: z.string().min(1),
  DIRECT_URL: z.string().min(1).optional(),

  // Names match what the Supabase dashboard hands out.
  SUPABASE_URL: z.string().url(),
  /// Server-side key (sb_secret_...). Never reaches the browser.
  SUPABASE_SECRET_KEY: z.string().min(1),
  /// Defaults to the project's endpoint; the dashboard also gives it verbatim.
  SUPABASE_JWKS_URL: z.string().url().optional(),
  SIGNATURES_BUCKET: z.string().default('signatures'),
  /// The Supabase plan, for the space meter in the sidebar: its limits live in the usage module.
  SUPABASE_PLAN: z.enum(['free', 'pro']).default('free'),
  /// 32 random bytes, base64, that encrypt capture links so Normis can see them again (AES-256-GCM).
  /// Optional: without it links still work, they just cannot be shown after they are created.
  /// Generate with `openssl rand -base64 32`. Changing it makes the stored links unreadable.
  ACCESS_LINK_KEY: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z
      .string()
      .refine((value) => Buffer.from(value, 'base64').length === 32, 'Debe ser de 32 bytes en base64.')
      .optional(),
  ),

  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5173')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),
  SWAGGER_ENABLED: booleanish,
});

export type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  return parsed.data;
}

/// Test runs never reach Supabase; placeholders keep the app bootable.
const testDefaults: NodeJS.ProcessEnv = {
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/raya_test',
  SUPABASE_URL: 'https://test.supabase.co',
  SUPABASE_SECRET_KEY: 'sb_secret_test',
  // Fictional, for tests only: 32 zero bytes.
  ACCESS_LINK_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
};

if (process.env.NODE_ENV === 'test') {
  for (const [key, value] of Object.entries(testDefaults)) {
    process.env[key] ??= value;
  }
}

export const env = loadEnv();
export const isProduction = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';
/// Production unless RAYA_ENV says otherwise.
export const stage = stageFrom(env.RAYA_ENV);
