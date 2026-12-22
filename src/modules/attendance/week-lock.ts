import type { PrismaTransaction } from '../../db/prisma.js';
import { AppError } from '../../core/errors.js';

/**
 * BR-09 under concurrency. Every write into a week takes a shared lock on the week's row before it
 * reads the week's status; closing takes the exclusive lock. So a save that began before the close
 * finishes first and is in the closure, and one that begins after it sees the week closed. Shared
 * locks do not block each other: two people saving at once never wait on one another.
 */
export async function shareWeekLock(tx: PrismaTransaction, weekId: string): Promise<void> {
  await tx.$executeRaw`SELECT 1 FROM "weeks" WHERE "id" = ${weekId}::uuid FOR SHARE`;
}

export async function exclusiveWeekLock(tx: PrismaTransaction, weekId: string): Promise<void> {
  await tx.$executeRaw`SELECT 1 FROM "weeks" WHERE "id" = ${weekId}::uuid FOR UPDATE`;
}

/**
 * The shared lock, then the week's status read under it: what every write into a week starts with.
 * A closed week refuses the write; corrections go to the next one as an adjustment (BR-09).
 */
export async function lockOpenWeek(tx: PrismaTransaction, weekId: string): Promise<void> {
  await shareWeekLock(tx, weekId);
  const week = await tx.week.findUnique({ where: { id: weekId }, select: { status: true } });
  if (!week) throw AppError.notFound('No encontramos esa semana.');
  if (week.status === 'closed') throw AppError.unprocessable('week_closed');
}
