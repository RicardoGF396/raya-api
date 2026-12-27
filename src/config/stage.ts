import { existsSync, readFileSync } from 'node:fs';
import { parse } from 'dotenv';

/**
 * Which data a process is touching. Production is the real payroll; staging is a separate
 * Supabase project with fictional data, for trying things out (closing a week, wiping it all);
 * development is a database on this machine.
 *
 * `RAYA_ENV` says which. Unset means production: unless told otherwise, the data is real.
 */
export const STAGES = ['production', 'staging', 'development'] as const;
export type Stage = (typeof STAGES)[number];

export function stageFrom(value: string | undefined): Stage {
  if (value === undefined || value === '') return 'production';
  if ((STAGES as readonly string[]).includes(value)) return value as Stage;
  throw new Error(`RAYA_ENV must be one of ${STAGES.join(', ')}; got "${value}".`);
}

/// Scripts that wipe or fill the database run only where the data is disposable.
export function assertDisposable(stage: Stage, action: string): void {
  if (stage === 'production') {
    throw new Error(
      `Refusing to ${action}: this is the production database (RAYA_ENV is unset or "production"). ` +
        'Run the :staging script, whose .env.staging sets RAYA_ENV=staging.',
    );
  }
}

/**
 * A script pointed at another env file (`DOTENV_CONFIG_PATH=.env.staging`) must find every
 * connection setting in that file. Prisma also reads `.env` on its own, and `.env` is production:
 * a line missing from the staging file would be filled from there without a word.
 */
export function assertEnvFileHolds(keys: readonly string[], path = process.env.DOTENV_CONFIG_PATH): void {
  if (path === undefined || path === '' || path === '.env') return;
  if (!existsSync(path)) {
    throw new Error(`${path} does not exist. Copy ${path}.example and fill it in.`);
  }
  const values = parse(readFileSync(path));
  const missing = keys.filter((key) => !values[key]);
  if (missing.length > 0) {
    throw new Error(
      `${path} is missing ${missing.join(', ')}. Without them Prisma would use the ones in .env, which point at production.`,
    );
  }
}

/// What every connection to the database needs, staging or not.
export const CONNECTION_KEYS = ['RAYA_ENV', 'DATABASE_URL', 'DIRECT_URL', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY'] as const;
