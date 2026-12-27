import 'dotenv/config';
import { defineConfig } from 'prisma/config';
import { assertEnvFileHolds } from './src/config/stage.js';

// `DOTENV_CONFIG_PATH=.env.staging prisma migrate deploy` must not fall back to .env (production).
assertEnvFileHolds(['RAYA_ENV', 'DATABASE_URL', 'DIRECT_URL']);

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    seed: 'tsx prisma/seed.ts',
  },
});
