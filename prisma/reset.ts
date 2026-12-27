/**
 * Empties a disposable database (staging or development) so it can be seeded again: every table
 * of the app, its sequences (folios start again at G-0001) and nothing else. The migrations table
 * and Supabase's own schemas (auth: the people who sign in) are left alone.
 *
 * Signatures in Storage are not touched: their rows go, so nothing points at them any more.
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { CONNECTION_KEYS, assertDisposable, assertEnvFileHolds, stageFrom } from '../src/config/stage.js';

assertEnvFileHolds(CONNECTION_KEYS);
const stage = stageFrom(process.env.RAYA_ENV);
assertDisposable(stage, 'empty the database');
const prisma = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });

async function main() {
  const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (tables.length > 0) {
    const list = tables.map(({ tablename }) => `"public"."${tablename}"`).join(', ');
    await prisma.$executeRawUnsafe(`TRUNCATE ${list} RESTART IDENTITY CASCADE`);
  }
  // Sequences that no column owns (the expense folio) are not reset by RESTART IDENTITY.
  const sequences = await prisma.$queryRaw<Array<{ sequencename: string }>>`
    SELECT sequencename FROM pg_sequences WHERE schemaname = 'public'`;
  for (const { sequencename } of sequences) {
    await prisma.$executeRawUnsafe(`ALTER SEQUENCE "public"."${sequencename}" RESTART`);
  }
  console.warn(`Emptied ${tables.length} tables and reset ${sequences.length} sequences (${stage}).`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
