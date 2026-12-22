import { landingWeek } from './domain/cutoff.js';
import { openWeek } from './attendance.service.js';

/**
 * BR-07: the week an expense or an agreement recorded now goes into, opened if it does not exist
 * yet. After Friday's cutoff it is the next week, and the record is marked as late.
 */
export async function openLandingWeek(now: Date, context: { userId: string | null }) {
  const { weekStart, isLate } = landingWeek(now);
  const { week } = await openWeek(weekStart, {
    userId: context.userId,
    reason: 'Semana abierta por un registro',
  });
  return { weekId: week.id, isLate };
}
